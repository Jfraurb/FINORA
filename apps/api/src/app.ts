import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fstatic from '@fastify/static';
import { z, ZodError } from 'zod';
import { existsSync } from 'node:fs';
import * as core from '@finora/core';
import { DB, audit, type Row } from './db.ts';
import { Finance, nextOccurrence, rowToTx } from './finance.ts';
import {
  hashPassword, verifyPassword, passwordProblem, createSession, destroySession, setSessionCookie, requireUser,
  SESSION_COOKIE, throttled, recordFailure, clearFailures, sessionUser,
} from './auth.ts';
import { answersSchema, applyOnboarding, ensureDefaultCategories } from './onboarding.ts';
import { evaluateAlerts, goalCurrent } from './alerts.ts';
import { buildFacts, ask, aiConfigured } from './ai.ts';
import { integrations } from './providers.ts';
import { readSpreadsheet, transactionsXlsx, reportXlsx, reportPdf, genericXlsx } from './files.ts';
import { seedDemo } from './seedDemo.ts';
import { newRecoveryCode, hashCode, newResetToken, sha256, mailerFromEnv, resetEmail, type Mailer } from './recovery.ts';
import { RECURRING_MODES, dueOccurrences, processAuto, registerOccurrence, skipOccurrence } from './recurring.ts';

export interface AppOptions {
  /** Email provider for password reset links; defaults to the environment (off when not configured). */
  mail?: { mailer: Mailer; appUrl: string } | null;
  dbPath?: string; databaseUrl?: string; webDir?: string; today?: () => string; secureCookies?: boolean; logger?: boolean }

class HttpError extends Error { constructor(public status: number, message: string, public extra?: object) { super(message); } }
const bad = (msg: string, extra?: object) => new HttpError(400, msg, extra);
const notFound = () => new HttpError(404, 'No encontrado');

const ym = z.string().regex(/^\d{4}-\d{2}$/);
const isoDate = z.string().refine(core.isISODate, 'Fecha no válida (AAAA-MM-DD)');
const decimal = z.union([z.number(), z.string()]);
const id = z.coerce.number().int().positive();
const currency = z.enum(core.SUPPORTED_CURRENCIES as [string, ...string[]]);

export async function buildApp(opts: AppOptions): Promise<{ app: FastifyInstance; db: DB }> {
  const db = await DB.open({ url: opts.databaseUrl, path: opts.dbPath });
  const today = opts.today ?? (() => core.today());
  const mail = opts.mail === undefined ? mailerFromEnv() : opts.mail;
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 5 * 1024 * 1024, trustProxy: true });
  app.register(cookie);
  app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' · ') });
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message, ...err.extra });
    const status = (err as any).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? 'Error interno' : (err as Error).message });
  });

  // Security headers + CSRF: state-changing API calls must carry X-Finora-Request
  // (cross-site forms cannot set it; cross-origin fetch would need a CORS preflight we never grant).
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    if (req.url.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-finora-request'] !== '1') {
      return reply.code(403).send({ error: 'Petición no permitida' });
    }
  });

  const auth = requireUser(db);
  const F = async (req: FastifyRequest) => await Finance.load(db, req.userId, today());
  const own = async (table: string, rowId: number, userId: number): Promise<Row> => {
    const r = await db.get(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`, rowId, userId);
    if (!r) throw notFound();
    return r;
  };
  const after = async (userId: number) => { try { await evaluateAlerts(db, userId, today()); } catch (e) { app.log.warn(e); } };

  // ─── Auth & account ──────────────────────────────────────────────────
  app.post('/api/auth/register', async (req, reply) => {
    const b = z.object({ email: z.string().email().max(200), password: z.string().max(200), name: z.string().max(80).default('') }).parse(req.body);
    const problem = passwordProblem(b.password);
    if (problem) throw bad(problem);
    b.email = b.email.trim().toLowerCase();
    if (await db.get('SELECT 1 FROM users WHERE email = ?', b.email)) throw new HttpError(409, 'Ya existe una cuenta con ese email.');
    const recoveryCode = newRecoveryCode();
    const uid = await db.insert('users', { email: b.email, password_hash: await hashPassword(b.password), name: b.name, recovery_hash: hashCode(recoveryCode) });
    await db.insert('settings', { user_id: uid });
    await audit(db, { userId: uid, entity: 'user', entityId: uid, action: 'register' });
    setSessionCookie(reply, await createSession(db, uid, req.headers['user-agent']), !!opts.secureCookies);
    // Shown once; only its hash is stored.
    return { ok: true, recoveryCode };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const b = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(req.body);
    const key = `${b.email.toLowerCase()}|${req.ip}`;
    if (throttled(key)) throw new HttpError(429, 'Demasiados intentos. Inténtalo en 15 minutos.');
    const u = await db.get('SELECT * FROM users WHERE email = lower(?) AND is_demo = 0', b.email.trim());
    if (!u || !(await verifyPassword(b.password, u.password_hash))) { recordFailure(key); throw new HttpError(401, 'Email o contraseña incorrectos.'); }
    clearFailures(key);
    await audit(db, { userId: u.id, entity: 'user', entityId: u.id, action: 'login' });
    setSessionCookie(reply, await createSession(db, u.id, req.headers['user-agent']), !!opts.secureCookies);
    return { ok: true };
  });

  // ─── Account recovery ────────────────────────────────────────────────
  const newPasswordAndSession = async (uid: number, password: string, req: FastifyRequest, reply: any, how: string) => {
    const p = passwordProblem(password); if (p) throw bad(p);
    const recoveryCode = newRecoveryCode();
    await db.tx(async () => {
      await db.run('UPDATE users SET password_hash = ?, recovery_hash = ? WHERE id = ?', await hashPassword(password), hashCode(recoveryCode), uid);
      await db.run('DELETE FROM sessions WHERE user_id = ?', uid); // sign out everywhere
      await db.run('UPDATE password_resets SET used_at = finora_now() WHERE user_id = ? AND used_at IS NULL', uid);
      await audit(db, { userId: uid, entity: 'user', entityId: uid, action: 'password_reset', after: { via: how } });
    });
    setSessionCookie(reply, await createSession(db, uid, req.headers['user-agent']), !!opts.secureCookies);
    return { ok: true, recoveryCode };
  };
  const recoveryFail = () => new HttpError(400, 'El email o el código de recuperación no son correctos.');

  app.post('/api/auth/recover', async (req, reply) => {
    const b = z.object({ email: z.string().max(200), code: z.string().max(60), password: z.string().max(200) }).parse(req.body);
    const email = b.email.trim().toLowerCase();
    const keys = [`recover|${email}|${req.ip}`, `recover|${email}`];
    if (keys.some(throttled)) throw new HttpError(429, 'Demasiados intentos. Inténtalo en 15 minutos.');
    const u = await db.get('SELECT id, recovery_hash FROM users WHERE email = ? AND is_demo = 0', email);
    if (!u || !u.recovery_hash || u.recovery_hash !== hashCode(b.code)) { keys.forEach(recordFailure); throw recoveryFail(); }
    keys.forEach(clearFailures);
    return newPasswordAndSession(u.id, b.password, req, reply, 'recovery_code');
  });

  app.post('/api/auth/forgot', async (req) => {
    if (!mail) throw new HttpError(404, 'La recuperación por email no está activada en este servidor.');
    const b = z.object({ email: z.string().max(200) }).parse(req.body);
    const email = b.email.trim().toLowerCase();
    const key = `forgot|${req.ip}`;
    if (throttled(key)) throw new HttpError(429, 'Demasiadas solicitudes. Inténtalo en 15 minutos.');
    recordFailure(key); recordFailure(`forgot|${email}`);
    const generic = { ok: true, message: 'Si existe una cuenta con ese email, recibirás un enlace para restablecer la contraseña.' };
    if (throttled(`forgot|${email}`)) return generic; // don't let anyone flood a mailbox
    const u = await db.get('SELECT id FROM users WHERE email = ? AND is_demo = 0', email);
    if (!u) return generic; // same answer: never reveal whether an email is registered
    const token = newResetToken();
    await db.insert('password_resets', { user_id: u.id, token_hash: sha256(token), expires_at: new Date(Date.now() + 3600_000).toISOString() });
    try { await mail.mailer.send({ to: email, ...resetEmail(`${mail.appUrl}/?reset=${token}`) }); }
    catch (e) { app.log.error(e); throw new HttpError(502, 'No se ha podido enviar el email. Inténtalo más tarde.'); }
    return generic;
  });

  app.post('/api/auth/reset', async (req, reply) => {
    const b = z.object({ token: z.string().max(200), password: z.string().max(200) }).parse(req.body);
    const r = await db.get('SELECT * FROM password_resets WHERE token_hash = ?', sha256(b.token));
    if (!r || r.used_at || r.expires_at < new Date().toISOString()) throw bad('El enlace no es válido o ha caducado. Solicita uno nuevo.');
    return newPasswordAndSession(r.user_id, b.password, req, reply, 'email');
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await destroySession(db, req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  /** Separate demo environment: a throwaway user with clearly labelled fictitious data. */
  app.post('/api/demo/start', async (req, reply) => {
    const uid = await seedDemo(db, today());
    setSessionCookie(reply, await createSession(db, uid, req.headers['user-agent']), !!opts.secureCookies);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const uid = await sessionUser(db, req.cookies[SESSION_COOKIE]);
    if (!uid) return { user: null, emailRecovery: !!mail };
    const u = (await db.get('SELECT id, email, name, base_currency, timezone, is_demo, created_at, recovery_hash IS NOT NULL AS has_recovery FROM users WHERE id = ?', uid))!;
    const profile = await db.get('SELECT completed_at FROM profiles WHERE user_id = ?', uid);
    return { user: { ...u, is_demo: !!u.is_demo, onboarded: !!profile }, today: today(), aiConfigured: aiConfigured(), emailRecovery: !!mail };
  });

  app.register(async (api) => {
    api.addHook('preHandler', auth);

    api.put('/api/me', async (req) => {
      const b = z.object({ name: z.string().max(80).optional(), timezone: z.string().max(60).optional() }).parse(req.body);
      await db.run('UPDATE users SET name = COALESCE(?, name), timezone = COALESCE(?, timezone) WHERE id = ?', b.name ?? null, b.timezone ?? null, req.userId);
      return { ok: true };
    });

    api.post('/api/me/password', async (req) => {
      const b = z.object({ current: z.string(), next: z.string().max(200) }).parse(req.body);
      const u = (await db.get('SELECT * FROM users WHERE id = ?', req.userId))!;
      if (!(await verifyPassword(b.current, u.password_hash))) throw bad('La contraseña actual no es correcta.');
      const p = passwordProblem(b.next); if (p) throw bad(p);
      await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(b.next), req.userId);
      await db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', req.userId, sha256(req.cookies[SESSION_COOKIE] ?? '')); // keep this one
      await audit(db, { userId: req.userId, entity: 'user', entityId: req.userId, action: 'password_change' });
      return { ok: true };
    });

    /** New recovery code (invalidates the previous one). Shown once. */
    api.post('/api/me/recovery-code', async (req) => {
      const b = z.object({ password: z.string().max(200) }).parse(req.body);
      const u = (await db.get('SELECT * FROM users WHERE id = ?', req.userId))!;
      if (u.is_demo) throw bad('La cuenta demo no tiene recuperación.');
      if (!(await verifyPassword(b.password, u.password_hash))) throw bad('La contraseña no es correcta.');
      const recoveryCode = newRecoveryCode();
      await db.run('UPDATE users SET recovery_hash = ? WHERE id = ?', hashCode(recoveryCode), req.userId);
      await audit(db, { userId: req.userId, entity: 'user', entityId: req.userId, action: 'recovery_code_regenerated' });
      return { recoveryCode };
    });

    /** GDPR: full export (art. 20) */
    api.get('/api/me/export', async (req, reply) => {
      const tables = ['users', 'profiles', 'settings', 'accounts', 'categories', 'budget_limits', 'transactions', 'savings_goals', 'goal_contributions', 'wealth_goals',
        'assets', 'asset_valuations', 'liabilities', 'liability_balances', 'currency_rates', 'investment_positions', 'investment_transactions', 'market_quotes',
        'scheduled_payments', 'subscriptions', 'notifications', 'import_batches', 'tax_records', 'audit_logs'];
      const out: Record<string, unknown> = { exported_at: new Date().toISOString(), format: 'FINORA export v1' };
      for (const t of tables) {
        out[t] = t === 'users' ? await db.all('SELECT id, email, name, base_currency, timezone, created_at FROM users WHERE id = ?', req.userId)
          : await db.all(`SELECT * FROM ${t} WHERE user_id = ?`, req.userId);
      }
      await audit(db, { userId: req.userId, entity: 'user', action: 'export_all' });
      reply.header('Content-Disposition', 'attachment; filename="finora-export.json"');
      return out;
    });

    /** GDPR: erasure (art. 17). Cascades to every table. */
    api.delete('/api/me', async (req, reply) => {
      const b = z.object({ password: z.string().optional(), confirm: z.literal('ELIMINAR') }).parse(req.body);
      const u = (await db.get('SELECT * FROM users WHERE id = ?', req.userId))!;
      if (!u.is_demo && !(b.password && (await verifyPassword(b.password, u.password_hash)))) throw bad('Contraseña incorrecta.');
      await db.run('DELETE FROM users WHERE id = ?', req.userId);
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return { ok: true };
    });

    // ─── Onboarding / profile ──────────────────────────────────────────
    api.get('/api/profile', async (req) => {
      const p = await db.get('SELECT * FROM profiles WHERE user_id = ?', req.userId);
      return p ? { answers: JSON.parse(p.answers_json), report: JSON.parse(p.report_json), completedAt: p.completed_at, updatedAt: p.updated_at } : { answers: null, report: null };
    });
    api.put('/api/profile', async (req) => {
      const answers = answersSchema.parse(req.body) as core.OnboardingAnswers;
      const report = await applyOnboarding(db, req.userId, answers, today());
      await after(req.userId);
      return { report };
    });
    api.post('/api/profile/preview', async (req) => ({ report: core.buildReport(answersSchema.parse(req.body) as core.OnboardingAnswers) }));

    // ─── Settings ──────────────────────────────────────────────────────
    api.get('/api/settings', async (req) => {
      const s = (await F(req)).settings;
      return { ...s, notify: JSON.parse(s.notify_json || '{}') };
    });
    api.put('/api/settings', async (req) => {
      const b = z.object({
        minBalance: z.number().int().min(0).optional(), emergencyMonths: z.number().int().min(1).max(24).optional(), incomeVariable: z.boolean().optional(),
        monthlySavingTarget: z.number().int().min(0).optional(), monthlyIncomeExpected: z.number().int().min(0).optional(), notify: z.record(z.boolean()).optional(),
      }).parse(req.body);
      const before = await db.get('SELECT * FROM settings WHERE user_id = ?', req.userId);
      await db.run('INSERT INTO settings (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING', req.userId);
      await db.run(`UPDATE settings SET min_balance = COALESCE(?, min_balance), emergency_months = COALESCE(?, emergency_months), income_variable = COALESCE(?, income_variable),
        monthly_saving_target = COALESCE(?, monthly_saving_target), monthly_income_expected = COALESCE(?, monthly_income_expected), notify_json = COALESCE(?, notify_json) WHERE user_id = ?`,
        b.minBalance ?? null, b.emergencyMonths ?? null, b.incomeVariable == null ? null : Number(b.incomeVariable), b.monthlySavingTarget ?? null, b.monthlyIncomeExpected ?? null,
        b.notify ? JSON.stringify(b.notify) : null, req.userId);
      await audit(db, { userId: req.userId, entity: 'settings', action: 'update', before, after: b });
      await after(req.userId);
      return { ok: true };
    });

    // ─── Accounts ──────────────────────────────────────────────────────
    api.get('/api/accounts', async (req) => ({ accounts: (await F(req)).balances(), base: (await F(req)).base }));
    const accountBody = z.object({
      name: z.string().min(1).max(80), type: z.enum(core.ACCOUNT_TYPES), currency: currency.optional(),
      openingBalance: decimal.default(0), openingDate: isoDate.optional(), institution: z.string().max(80).optional().nullable(),
    });
    api.post('/api/accounts', async (req) => {
      const b = accountBody.parse(req.body);
      const f = (await F(req));
      const cur = b.currency ?? f.base;
      const newId = await db.insert('accounts', { user_id: req.userId, name: b.name, type: b.type, currency: cur, opening_balance: core.toMinor(b.openingBalance, cur), opening_date: b.openingDate ?? today(), institution: b.institution ?? null });
      await audit(db, { userId: req.userId, entity: 'account', entityId: newId, action: 'create', after: b });
      return { id: newId };
    });
    api.put('/api/accounts/:id', async (req) => {
      const aid = id.parse((req.params as any).id);
      const before = await own('accounts', aid, req.userId);
      const b = accountBody.partial().extend({ archived: z.boolean().optional() }).parse(req.body);
      if (b.currency && b.currency !== before.currency && await db.get('SELECT 1 FROM transactions WHERE account_id = ? OR to_account_id = ? LIMIT 1', aid, aid)) throw bad('No se puede cambiar la divisa de una cuenta con movimientos.');
      const cur = b.currency ?? before.currency;
      await db.update('accounts', aid, req.userId, {
        name: b.name, type: b.type, currency: b.currency, institution: b.institution === undefined ? undefined : b.institution,
        opening_balance: b.openingBalance === undefined ? undefined : core.toMinor(b.openingBalance, cur), opening_date: b.openingDate,
        archived: b.archived === undefined ? undefined : Number(b.archived),
      });
      await audit(db, { userId: req.userId, entity: 'account', entityId: aid, action: 'update', before, after: b });
      return { ok: true };
    });
    api.delete('/api/accounts/:id', async (req) => {
      const aid = id.parse((req.params as any).id);
      const before = await own('accounts', aid, req.userId);
      if (await db.get('SELECT 1 FROM transactions WHERE account_id = ? OR to_account_id = ? LIMIT 1', aid, aid)) throw bad('La cuenta tiene movimientos: archívala en lugar de eliminarla para conservar el historial.');
      await db.run('DELETE FROM accounts WHERE id = ? AND user_id = ?', aid, req.userId);
      await audit(db, { userId: req.userId, entity: 'account', entityId: aid, action: 'delete', before });
      return { ok: true };
    });
    /** Reconciliation: record the real balance seen in the bank and get the difference. */
    api.post('/api/accounts/:id/reconcile', async (req) => {
      const aid = id.parse((req.params as any).id);
      const acc = await own('accounts', aid, req.userId);
      const b = z.object({ balance: decimal, adjust: z.boolean().default(false) }).parse(req.body);
      const real = core.toMinor(b.balance, acc.currency);
      const f = (await F(req));
      const computed = f.balances().find((a) => a.id === aid)!.balance;
      const diff = real - computed;
      if (b.adjust && diff !== 0) {
        // Adjustment is an explicit, audited movement — never a silent overwrite.
        const kind = diff > 0 ? 'income' : 'expense';
        const base = acc.currency === f.base ? Math.abs(diff) : f.toBase(Math.abs(diff), acc.currency);
        if (base == null) throw bad('Registra un tipo de cambio para esta divisa antes de ajustar.');
        const txId = await db.insert('transactions', { user_id: req.userId, date: today(), kind, concept: 'Ajuste de conciliación', amount: Math.abs(diff), currency: acc.currency, base_amount: base, account_id: aid, source: 'manual', notes: `Saldo real ${core.formatMoney(real, acc.currency)}; calculado ${core.formatMoney(computed, acc.currency)}` });
        await audit(db, { userId: req.userId, entity: 'transaction', entityId: txId, action: 'reconcile_adjust', after: { diff } });
      }
      return { computed, real, diff, adjusted: b.adjust && diff !== 0 };
    });

    // ─── Categories & budgets ──────────────────────────────────────────
    api.get('/api/categories', async (req) => ({ categories: (await F(req)).categories }));
    api.post('/api/categories', async (req) => {
      const b = z.object({ name: z.string().min(1).max(60), kind: z.enum(['expense', 'income']), group: z.enum(core.BUDGET_GROUPS).default('other'), color: z.string().max(9).optional() }).parse(req.body);
      if (await db.get('SELECT 1 FROM categories WHERE user_id = ? AND name = ? AND kind = ?', req.userId, b.name, b.kind)) throw new HttpError(409, 'Ya existe una categoría con ese nombre.');
      const cid = await db.insert('categories', { user_id: req.userId, name: b.name, kind: b.kind, grp: b.group, color: b.color ?? null });
      await audit(db, { userId: req.userId, entity: 'category', entityId: cid, action: 'create', after: b });
      return { id: cid };
    });
    api.put('/api/categories/:id', async (req) => {
      const cid = id.parse((req.params as any).id);
      const before = await own('categories', cid, req.userId);
      const b = z.object({ name: z.string().min(1).max(60).optional(), group: z.enum(core.BUDGET_GROUPS).optional(), color: z.string().max(9).optional(), archived: z.boolean().optional() }).parse(req.body);
      await db.update('categories', cid, req.userId, { name: b.name, grp: b.group, color: b.color, archived: b.archived === undefined ? undefined : Number(b.archived) });
      await audit(db, { userId: req.userId, entity: 'category', entityId: cid, action: 'update', before, after: b });
      return { ok: true };
    });
    api.delete('/api/categories/:id', async (req) => {
      const cid = id.parse((req.params as any).id);
      const before = await own('categories', cid, req.userId);
      if (await db.get('SELECT 1 FROM transactions WHERE category_id = ? LIMIT 1', cid)) throw bad('La categoría tiene movimientos: archívala para conservar el historial.');
      await db.run('DELETE FROM categories WHERE id = ?', cid);
      await audit(db, { userId: req.userId, entity: 'category', entityId: cid, action: 'delete', before });
      return { ok: true };
    });

    api.get('/api/budget', async (req) => {
      const q = z.object({ month: ym.optional() }).parse(req.query);
      const f = (await F(req));
      const month = q.month ?? core.monthOf(today());
      const b = f.budget(month);
      return { ...b, summary: { ...b.summary, byCategory: undefined }, pace: core.spendingPace(b.totalSpent, month, today(), b.totalBudget || undefined), income: b.summary.income, plannedIncome: f.plannedIncome() };
    });
    /** Sets the limit from `effectiveFrom` onward. Earlier months keep their own versions. */
    api.put('/api/budget/:categoryId', async (req) => {
      const cid = id.parse((req.params as any).categoryId);
      const cat = await own('categories', cid, req.userId);
      if (cat.kind !== 'expense') throw bad('Solo las categorías de gasto tienen presupuesto.');
      const b = z.object({ monthly: decimal.nullable(), weekly: decimal.nullable().optional(), effectiveFrom: ym.optional() }).parse(req.body);
      const base = (await F(req)).base;
      const from = b.effectiveFrom ?? core.monthOf(today());
      const monthly = b.monthly == null || b.monthly === '' ? null : core.toMinor(b.monthly, base);
      const weekly = b.weekly == null || b.weekly === '' ? null : core.toMinor(b.weekly, base);
      const before = await db.get('SELECT * FROM budget_limits WHERE category_id = ? AND effective_from = ?', cid, from);
      await db.run(`INSERT INTO budget_limits (user_id, category_id, effective_from, monthly, weekly) VALUES (?,?,?,?,?)
        ON CONFLICT(category_id, effective_from) DO UPDATE SET monthly = excluded.monthly, weekly = excluded.weekly`, req.userId, cid, from, monthly, weekly);
      await audit(db, { userId: req.userId, entity: 'budget_limit', entityId: cid, action: before ? 'update' : 'create', before, after: { from, monthly, weekly } });
      await after(req.userId);
      return { ok: true };
    });

    // ─── Transactions ──────────────────────────────────────────────────
    const txBody = z.object({
      date: isoDate, kind: z.enum(core.TX_KINDS), concept: z.string().min(1).max(140), categoryId: id.nullable().optional(),
      amount: decimal, currency: currency.optional(), accountId: id.nullable().optional(), toAccountId: id.nullable().optional(),
      toAmount: decimal.nullable().optional(), fxRate: z.number().positive().nullable().optional(), paymentMethod: z.string().max(40).nullable().optional(),
      notes: z.string().max(1000).nullable().optional(), scheduledPaymentId: id.nullable().optional(), force: z.boolean().optional(),
    });

    async function buildTx(userId: number, b: z.infer<typeof txBody>, preloaded?: Finance) {
      const f = preloaded ?? await Finance.load(db, userId, today());
      const mine = (rows: Row[], rid: number) => { const r = rows.find((x) => x.id === rid); if (!r) throw notFound(); return r; };
      const acc = b.accountId ? mine(f.accounts, b.accountId) : null;
      const to = b.toAccountId ? mine(f.accounts, b.toAccountId) : null;
      if (b.categoryId) {
        const c = mine(f.categories, b.categoryId);
        const want = ['expense', 'refund'].includes(b.kind) ? 'expense' : ['income', 'dividend'].includes(b.kind) ? 'income' : null;
        if (want && c.kind !== want) throw bad(`La categoría "${c.name}" no corresponde a un movimiento de tipo ${core.TX_KIND_LABEL[b.kind].toLowerCase()}.`);
        if (!want) throw bad('Las transferencias, ahorro e inversión no llevan categoría de gasto.');
      }
      const cur = acc?.currency ?? b.currency ?? f.base;
      if (acc && b.currency && b.currency !== acc.currency) throw bad(`La cuenta "${acc.name}" está en ${acc.currency}.`);
      const amount = core.toMinor(b.amount, cur);
      if (amount <= 0) throw bad('El importe debe ser mayor que cero. Usa el tipo de movimiento para indicar entrada o salida.');
      let base = amount, fxRate: number | null = null, fxSource: string | null = null, fxAt: string | null = null;
      if (cur !== f.base) {
        if (b.fxRate) { fxRate = b.fxRate; fxSource = 'manual'; fxAt = b.date; }
        else {
          const q = f.fx(cur, f.base, b.date);
          if (!q) throw bad(`No hay tipo de cambio ${cur}/${f.base} registrado para esa fecha. Indica el tipo aplicado.`, { needFx: true });
          fxRate = q.rate; fxSource = q.source; fxAt = q.date;
        }
        base = core.convertMinor(amount, cur, f.base, fxRate);
      }
      let toAmount: number | null = null;
      if (to) {
        if (to.currency !== cur) {
          if (b.toAmount == null) throw bad(`La cuenta destino está en ${to.currency}: indica el importe recibido (el que aplicó tu banco).`, { needToAmount: true });
          toAmount = core.toMinor(b.toAmount, to.currency);
        } else toAmount = null;
      }
      const ledger: core.LedgerTx = { date: b.date, kind: b.kind, amount, baseAmount: base, accountId: acc?.id ?? null, toAccountId: to?.id ?? null, toAmount };
      const errs = core.validateTx(ledger);
      if (errs.length) throw bad(errs.join(' '));
      return {
        user_id: userId, date: b.date, kind: b.kind, concept: b.concept.trim(), category_id: b.categoryId ?? null, amount, currency: cur, base_amount: base,
        fx_rate: fxRate, fx_source: fxSource, fx_at: fxAt, account_id: acc?.id ?? null, to_account_id: to?.id ?? null, to_amount: toAmount,
        payment_method: b.paymentMethod ?? null, notes: b.notes ?? null, scheduled_payment_id: b.scheduledPaymentId ?? null,
        fingerprint: core.fingerprint({ accountId: acc?.id ?? null, date: b.date, amount, concept: b.concept }),
      };
    }

    async function findDuplicates(userId: number, t: { account_id: number | null; date: string; amount: number; concept: string }, excludeId?: number) {
      return (await db.all('SELECT * FROM transactions WHERE user_id = ? AND amount = ? AND date BETWEEN ? AND ? AND id != ?', userId, t.amount, core.addDays(t.date, -2), core.addDays(t.date, 2), excludeId ?? 0))
        .filter((r) => core.isProbableDuplicate({ accountId: r.account_id, date: r.date, amount: r.amount, concept: r.concept }, { accountId: t.account_id, date: t.date, amount: t.amount, concept: t.concept }));
    }

    api.get('/api/transactions', async (req) => {
      const q = z.object({
        month: ym.optional(), from: isoDate.optional(), to: isoDate.optional(), kind: z.enum(core.TX_KINDS).optional(), categoryId: id.optional(),
        accountId: id.optional(), q: z.string().max(80).optional(), source: z.string().max(20).optional(), limit: z.coerce.number().int().min(1).max(5000).default(500),
      }).parse(req.query);
      const where = ['t.user_id = ?']; const params: any[] = [req.userId];
      if (q.month) { where.push("substr(t.date,1,7) = ?"); params.push(q.month); }
      if (q.from) { where.push('t.date >= ?'); params.push(q.from); }
      if (q.to) { where.push('t.date <= ?'); params.push(q.to); }
      if (q.kind) { where.push('t.kind = ?'); params.push(q.kind); }
      if (q.categoryId) { where.push('t.category_id = ?'); params.push(q.categoryId); }
      if (q.accountId) { where.push('(t.account_id = ? OR t.to_account_id = ?)'); params.push(q.accountId, q.accountId); }
      if (q.source) { where.push('t.source = ?'); params.push(q.source); }
      if (q.q) { where.push('(t.concept ILIKE ? OR t.notes ILIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
      const rows = await db.all(`SELECT t.*, c.name AS category_name, a.name AS account_name, ta.name AS to_account_name FROM transactions t
        LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN accounts a ON a.id = t.account_id LEFT JOIN accounts ta ON ta.id = t.to_account_id
        WHERE ${where.join(' AND ')} ORDER BY t.date DESC, t.id DESC LIMIT ?`, ...params, q.limit);
      return { transactions: rows.map((r) => ({ ...rowToTx(r), accountName: r.account_name, toAccountName: r.to_account_name, toAmountMinor: r.to_amount, createdAt: r.created_at })) };
    });

    api.post('/api/transactions', async (req, reply) => {
      const b = txBody.parse(req.body);
      const row = await buildTx(req.userId, b);
      const dups = await findDuplicates(req.userId, row);
      if (dups.length && !b.force) return reply.code(409).send({ error: 'Posible movimiento duplicado.', duplicates: dups.map(rowToTx) });
      const txId = await db.tx(async () => {
        const newId = await db.insert('transactions', { ...row, source: 'manual' });
        if (b.scheduledPaymentId) {
          const s = await own('scheduled_payments', b.scheduledPaymentId, req.userId);
          const next = nextOccurrence(b.date > s.next_date ? b.date : s.next_date, s.frequency);
          await db.run('UPDATE scheduled_payments SET next_date = ?, active = ? WHERE id = ?', next, s.frequency === 'once' ? 0 : 1, s.id);
        }
        await audit(db, { userId: req.userId, entity: 'transaction', entityId: newId, action: 'create', after: row });
        return newId;
      });
      await after(req.userId);
      return { id: txId };
    });

    api.put('/api/transactions/:id', async (req, reply) => {
      const tid = id.parse((req.params as any).id);
      const before = await own('transactions', tid, req.userId);
      if (before.source === 'bank' || before.source === 'broker') {
        // Confirmed external data: only classification fields are editable.
        const b = z.object({ categoryId: id.nullable().optional(), notes: z.string().max(1000).nullable().optional(), kind: z.enum(['income', 'expense', 'transfer', 'refund', 'saving', 'investment', 'dividend']).optional() }).parse(req.body);
        await db.update('transactions', tid, req.userId, { category_id: b.categoryId, notes: b.notes, kind: b.kind, updated_at: new Date().toISOString() });
        await audit(db, { userId: req.userId, entity: 'transaction', entityId: tid, action: 'update', before, after: b });
        return { ok: true };
      }
      const b = txBody.parse(req.body);
      const row = await buildTx(req.userId, b);
      const dups = await findDuplicates(req.userId, row, tid);
      if (dups.length && !b.force) return reply.code(409).send({ error: 'Posible movimiento duplicado.', duplicates: dups.map(rowToTx) });
      const { user_id: _u, ...rest } = row;
      await db.update('transactions', tid, req.userId, { ...rest, updated_at: new Date().toISOString() });
      await audit(db, { userId: req.userId, entity: 'transaction', entityId: tid, action: 'update', before, after: row });
      await after(req.userId);
      return { ok: true };
    });

    api.delete('/api/transactions/:id', async (req) => {
      const tid = id.parse((req.params as any).id);
      const before = await own('transactions', tid, req.userId);
      await db.run('DELETE FROM transactions WHERE id = ? AND user_id = ?', tid, req.userId);
      await audit(db, { userId: req.userId, entity: 'transaction', entityId: tid, action: 'delete', before });
      return { ok: true };
    });

    // ─── Dashboard / evolution / health ────────────────────────────────
    api.get('/api/dashboard', async (req) => {
      const q = z.object({ month: ym.optional() }).parse(req.query);
      if (await processAuto(db, req.userId, today())) await after(req.userId);
      const f = (await F(req));
      const month = q.month ?? core.monthOf(today());
      const b = f.budget(month);
      const nw = f.netWorthAt();
      const pace = core.spendingPace(b.totalSpent, month, today(), b.totalBudget || undefined);
      const evolution = f.evolution(core.shiftMonth(month, -11) < f.firstMonth() ? f.firstMonth() : core.shiftMonth(month, -11), month);
      const portfolio = nw.positions;
      const invested = nw.investedCost;
      const portfolioValue = portfolio.reduce((s, p) => s + p.valueBaseMinor, 0);
      const health = f.health();
      const sts = f.safeToSpend();
      const ess = b.byGroup.essential?.budget || 0;
      const essential = ess || Math.round(evolution.slice(0, -1).reduce((s, e) => s + e.expenses, 0) / Math.max(1, evolution.length - 1));
      const emergencyTarget = essential * (f.settings.emergency_months || 3);
      const catName = new Map(f.categories.map((c) => [c.id, c]));
      const byCategory = [...b.summary.byCategory.entries()].filter(([, v]) => v > 0)
        .map(([k, v]) => ({ categoryId: k, name: k == null ? 'Sin categoría' : catName.get(k)?.name ?? '¿?', color: k == null ? null : catName.get(k)?.color, amount: v })).sort((a, b) => b.amount - a.amount);
      const allocation: Record<string, number> = {};
      for (const p of portfolio) allocation[p.assetClass] = (allocation[p.assetClass] ?? 0) + p.valueBaseMinor;
      return {
        month, base: f.base, isCurrent: month === core.monthOf(today()),
        kpis: {
          netWorth: nw.netWorth, assets: nw.assets, liabilities: nw.liabilities, liquidity: nw.buckets.liquidity,
          income: b.summary.income, expenses: b.summary.expenses, realSaving: b.summary.realSaving, savingContrib: b.summary.saving, investmentContrib: b.summary.investment,
          unallocated: b.summary.unallocated, savingsRate: b.summary.savingsRate, budget: b.totalBudget, budgetRemaining: b.remaining,
          budgetUsedPct: b.totalBudget > 0 ? b.totalSpent / b.totalBudget : null,
          investedCost: invested, portfolioValue, portfolioReturn: invested > 0 ? (portfolioValue - invested) / invested : null,
          portfolioAtCost: portfolio.some((p) => p.valuedAtCost),
          cumulativeSaving: evolution.at(-1)?.cumulativeSaving ?? 0,
          avgDaily: pace.avgDaily, projectedMonthEnd: pace.projectedMonthEnd, paceIndex: pace.paceIndex, daysElapsed: pace.daysElapsed, daysInMonth: pace.daysInMonth,
          safeToSpend: sts, emergencyTarget, emergencyCoverage: emergencyTarget > 0 ? nw.buckets.liquidity / emergencyTarget : null,
          health: { total: health.total, complete: health.complete },
        },
        buckets: nw.buckets, unvalued: nw.unvalued, byCategory, allocation, evolution,
        accounts: nw.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.balance, currency: a.currency, baseValue: a.baseValue, source: a.source })),
      };
    });

    api.get('/api/evolution', async (req) => {
      const f = (await F(req));
      const q = z.object({ from: ym.optional(), to: ym.optional() }).parse(req.query);
      const to = q.to ?? core.monthOf(today());
      const from = q.from ?? f.firstMonth();
      if (core.monthRange(from, to).length > 240) throw bad('Rango demasiado amplio.');
      const months = f.evolution(from, to);
      const years: Record<string, any> = {};
      for (const m of months) {
        const y = m.month.slice(0, 4);
        years[y] ??= { year: y, income: 0, expenses: 0, budget: 0, realSaving: 0, savingContrib: 0, investmentContrib: 0, netWorthEnd: 0 };
        const Y = years[y];
        Y.income += m.income; Y.expenses += m.expenses; Y.budget += m.budget; Y.realSaving += m.realSaving; Y.savingContrib += m.savingContrib; Y.investmentContrib += m.investmentContrib; Y.netWorthEnd = m.netWorth;
      }
      return { months, years: Object.values(years) };
    });

    api.get('/api/health', async (req) => {
      const f = (await F(req));
      const h = f.health();
      const month = core.monthOf(today());
      await db.run(`INSERT INTO financial_health_scores (user_id, month, total, complete, dimensions_json) VALUES (?,?,?,?,?)
        ON CONFLICT(user_id, month) DO UPDATE SET total = excluded.total, complete = excluded.complete, dimensions_json = excluded.dimensions_json, computed_at = finora_now()`,
        req.userId, month, h.total, Number(h.complete), JSON.stringify(h.dimensions));
      const history = await db.all('SELECT month, total, complete FROM financial_health_scores WHERE user_id = ? ORDER BY month', req.userId);
      return { ...h, history, labels: core.HEALTH_LABEL };
    });

    api.get('/api/safe-to-spend', async (req) => (await F(req)).safeToSpend());

    // ─── Savings goals ─────────────────────────────────────────────────
    api.get('/api/goals', async (req) => {
      const f = (await F(req));
      const report = await db.get('SELECT report_json FROM profiles WHERE user_id = ?', req.userId);
      const capacity = report ? (JSON.parse(report.report_json) as core.FinancialReport).savingCapacity : 0;
      const savings = await Promise.all((await db.all('SELECT * FROM savings_goals WHERE user_id = ? ORDER BY achieved_at IS NOT NULL, id', req.userId)).map(async (g) => {
        const current = await goalCurrent(db, f, g);
        const prog = core.goalProgress({ target: g.target, current, targetDate: g.target_date, monthlyContribution: g.monthly_contribution, asOf: today() });
        return { ...g, current, progress: prog, realism: core.goalRealism(prog.requiredMonthly, capacity),
          contributions: g.account_id ? [] : await db.all('SELECT * FROM goal_contributions WHERE goal_id = ? ORDER BY date DESC, id DESC', g.id) };
      }));
      const nw = f.netWorthAt();
      const evo = f.evolution(core.shiftMonth(core.monthOf(today()), -11) < f.firstMonth() ? f.firstMonth() : core.shiftMonth(core.monthOf(today()), -11), core.monthOf(today()));
      const avgSaving = evo.length > 1 ? evo.slice(0, -1).reduce((s, m) => s + m.realSaving, 0) / (evo.length - 1) : capacity;
      const wealth = (await db.all('SELECT * FROM wealth_goals WHERE user_id = ? ORDER BY id', req.userId)).map((g) => {
        const current = g.measure === 'liquidity' ? nw.buckets.liquidity : g.measure === 'invested' ? nw.buckets.invested : nw.netWorth;
        const prog = core.goalProgress({ target: g.target, current, targetDate: g.target_date, monthlyContribution: Math.max(0, Math.round(avgSaving)), asOf: today() });
        const history = evo.map((m) => ({ month: m.month, value: g.measure === 'liquidity' ? m.liquidity : g.measure === 'invested' ? m.invested : m.netWorth }));
        return { ...g, current, progress: prog, realism: core.goalRealism(prog.requiredMonthly, Math.round(avgSaving)), history };
      });
      return { savings, wealth, monthlySavingCapacity: Math.round(avgSaving) };
    });
    const goalBody = z.object({
      name: z.string().min(1).max(80), kind: z.enum(['emergency', 'purchase', 'home', 'travel', 'other']).default('other'), period: z.enum(['monthly', 'annual', 'custom']).default('custom'),
      target: decimal, accountId: id.nullable().optional(), targetDate: isoDate.nullable().optional(), monthlyContribution: decimal.default(0),
    });
    api.post('/api/goals/savings', async (req) => {
      const b = goalBody.parse(req.body); const base = (await F(req)).base;
      if (b.accountId) await own('accounts', b.accountId, req.userId);
      const gid = await db.insert('savings_goals', { user_id: req.userId, name: b.name, kind: b.kind, period: b.period, target: core.toMinor(b.target, base), account_id: b.accountId ?? null, target_date: b.targetDate ?? null, monthly_contribution: core.toMinor(b.monthlyContribution, base) });
      await audit(db, { userId: req.userId, entity: 'savings_goal', entityId: gid, action: 'create', after: b });
      return { id: gid };
    });
    api.put('/api/goals/savings/:id', async (req) => {
      const gid = id.parse((req.params as any).id); const before = await own('savings_goals', gid, req.userId);
      const b = goalBody.partial().parse(req.body); const base = (await F(req)).base;
      await db.update('savings_goals', gid, req.userId, { name: b.name, kind: b.kind, period: b.period, target: b.target === undefined ? undefined : core.toMinor(b.target, base),
        account_id: b.accountId === undefined ? undefined : b.accountId, target_date: b.targetDate === undefined ? undefined : b.targetDate,
        monthly_contribution: b.monthlyContribution === undefined ? undefined : core.toMinor(b.monthlyContribution, base), achieved_at: null });
      await audit(db, { userId: req.userId, entity: 'savings_goal', entityId: gid, action: 'update', before, after: b });
      await after(req.userId);
      return { ok: true };
    });
    api.delete('/api/goals/savings/:id', async (req) => {
      const gid = id.parse((req.params as any).id); const before = await own('savings_goals', gid, req.userId);
      await db.run('DELETE FROM savings_goals WHERE id = ?', gid);
      await audit(db, { userId: req.userId, entity: 'savings_goal', entityId: gid, action: 'delete', before });
      return { ok: true };
    });
    /** Contribution bookkeeping for goals not linked to an account (does not move money). */
    api.post('/api/goals/savings/:id/contributions', async (req) => {
      const gid = id.parse((req.params as any).id); const g = await own('savings_goals', gid, req.userId);
      if (g.account_id) throw bad('Este objetivo sigue el saldo de su cuenta: registra un movimiento de ahorro hacia esa cuenta.');
      const b = z.object({ date: isoDate, amount: decimal, note: z.string().max(200).optional() }).parse(req.body);
      const cid = await db.insert('goal_contributions', { user_id: req.userId, goal_id: gid, date: b.date, amount: core.toMinor(b.amount, (await F(req)).base), note: b.note ?? null });
      await audit(db, { userId: req.userId, entity: 'goal_contribution', entityId: cid, action: 'create', after: b });
      await after(req.userId);
      return { id: cid };
    });
    const wealthGoalBody = z.object({ name: z.string().min(1).max(80), measure: z.enum(['net_worth', 'liquidity', 'invested']).default('net_worth'), target: decimal, targetDate: isoDate.nullable().optional() });
    api.post('/api/goals/wealth', async (req) => {
      const b = wealthGoalBody.parse(req.body);
      const gid = await db.insert('wealth_goals', { user_id: req.userId, name: b.name, measure: b.measure, target: core.toMinor(b.target, (await F(req)).base), target_date: b.targetDate ?? null });
      await audit(db, { userId: req.userId, entity: 'wealth_goal', entityId: gid, action: 'create', after: b });
      return { id: gid };
    });
    api.delete('/api/goals/wealth/:id', async (req) => {
      const gid = id.parse((req.params as any).id); const before = await own('wealth_goals', gid, req.userId);
      await db.run('DELETE FROM wealth_goals WHERE id = ?', gid);
      await audit(db, { userId: req.userId, entity: 'wealth_goal', entityId: gid, action: 'delete', before });
      return { ok: true };
    });

    // ─── Patrimony: assets, liabilities, FX ────────────────────────────
    api.get('/api/wealth', async (req) => {
      const f = (await F(req));
      const nw = f.netWorthAt();
      const assets = await Promise.all((await db.all('SELECT * FROM assets WHERE user_id = ? AND archived = 0 ORDER BY type, name', req.userId)).map(async (a) => ({
        ...a, valuations: await db.all('SELECT * FROM asset_valuations WHERE asset_id = ? ORDER BY date DESC, id DESC', a.id),
        baseValue: nw.assetItems.find((x) => x.id === a.id)?.baseValue ?? null,
      })));
      const liabilities = await Promise.all((await db.all('SELECT * FROM liabilities WHERE user_id = ? AND archived = 0 ORDER BY name', req.userId)).map(async (l) => ({
        ...l, balances: await db.all('SELECT * FROM liability_balances WHERE liability_id = ? ORDER BY date DESC, id DESC', l.id),
        baseValue: nw.liabilityItems.find((x) => x.id === l.id)?.baseValue ?? null,
      })));
      return {
        base: f.base, netWorth: nw.netWorth, assetsTotal: nw.assets, liabilitiesTotal: nw.liabilities, buckets: nw.buckets, unvalued: nw.unvalued,
        accounts: nw.accounts, assets, liabilities, positions: nw.positions.map((p) => ({ id: p.id, name: p.name, value: p.valueBaseMinor, atCost: p.valuedAtCost })),
      };
    });
    const assetBody = z.object({ name: z.string().min(1).max(80), type: z.enum(core.ASSET_TYPES), currency: currency.optional(), notes: z.string().max(500).nullable().optional(), value: decimal, date: isoDate.optional() });
    api.post('/api/assets', async (req) => {
      const b = assetBody.parse(req.body); const cur = b.currency ?? (await F(req)).base;
      const aid = await db.tx(async () => {
        const x = await db.insert('assets', { user_id: req.userId, name: b.name, type: b.type, currency: cur, notes: b.notes ?? null });
        await db.insert('asset_valuations', { user_id: req.userId, asset_id: x, date: b.date ?? today(), value: core.toMinor(b.value, cur), source: 'manual' });
        return x;
      });
      await audit(db, { userId: req.userId, entity: 'asset', entityId: aid, action: 'create', after: b });
      return { id: aid };
    });
    api.post('/api/assets/:id/valuations', async (req) => {
      const aid = id.parse((req.params as any).id); const a = await own('assets', aid, req.userId);
      const b = z.object({ value: decimal, date: isoDate.optional() }).parse(req.body);
      const vid = await db.insert('asset_valuations', { user_id: req.userId, asset_id: aid, date: b.date ?? today(), value: core.toMinor(b.value, a.currency), source: 'manual' });
      await audit(db, { userId: req.userId, entity: 'asset_valuation', entityId: vid, action: 'create', after: b });
      return { id: vid };
    });
    api.delete('/api/assets/:id', async (req) => {
      const aid = id.parse((req.params as any).id); const before = await own('assets', aid, req.userId);
      await db.run('UPDATE assets SET archived = 1 WHERE id = ?', aid);
      await audit(db, { userId: req.userId, entity: 'asset', entityId: aid, action: 'archive', before });
      return { ok: true };
    });
    const liabBody = z.object({ name: z.string().min(1).max(80), type: z.enum(core.LIABILITY_TYPES), currency: currency.optional(), interestRate: z.number().min(0).max(100).nullable().optional(), monthlyPayment: decimal.nullable().optional(), outstanding: decimal, date: isoDate.optional() });
    api.post('/api/liabilities', async (req) => {
      const b = liabBody.parse(req.body); const cur = b.currency ?? (await F(req)).base;
      const lid = await db.tx(async () => {
        const x = await db.insert('liabilities', { user_id: req.userId, name: b.name, type: b.type, currency: cur, interest_rate: b.interestRate ?? null, monthly_payment: b.monthlyPayment == null || b.monthlyPayment === '' ? null : core.toMinor(b.monthlyPayment, cur) });
        await db.insert('liability_balances', { user_id: req.userId, liability_id: x, date: b.date ?? today(), outstanding: core.toMinor(b.outstanding, cur), source: 'manual' });
        return x;
      });
      await audit(db, { userId: req.userId, entity: 'liability', entityId: lid, action: 'create', after: b });
      return { id: lid };
    });
    api.post('/api/liabilities/:id/balances', async (req) => {
      const lid = id.parse((req.params as any).id); const l = await own('liabilities', lid, req.userId);
      const b = z.object({ outstanding: decimal, date: isoDate.optional() }).parse(req.body);
      const bid = await db.insert('liability_balances', { user_id: req.userId, liability_id: lid, date: b.date ?? today(), outstanding: core.toMinor(b.outstanding, l.currency), source: 'manual' });
      await audit(db, { userId: req.userId, entity: 'liability_balance', entityId: bid, action: 'create', after: b });
      return { id: bid };
    });
    api.delete('/api/liabilities/:id', async (req) => {
      const lid = id.parse((req.params as any).id); const before = await own('liabilities', lid, req.userId);
      await db.run('UPDATE liabilities SET archived = 1 WHERE id = ?', lid);
      await audit(db, { userId: req.userId, entity: 'liability', entityId: lid, action: 'archive', before });
      return { ok: true };
    });

    api.get('/api/fx', async (req) => ({ rates: await db.all('SELECT * FROM currency_rates WHERE user_id = ? OR user_id IS NULL ORDER BY date DESC, id DESC LIMIT 300', req.userId), base: (await F(req)).base }));
    api.post('/api/fx', async (req) => {
      const b = z.object({ base: currency, quote: currency, rate: z.number().positive(), date: isoDate, source: z.string().max(60).default('manual') }).parse(req.body);
      if (b.base === b.quote) throw bad('Las divisas deben ser distintas.');
      const rid = await db.insert('currency_rates', { user_id: req.userId, base: b.base, quote: b.quote, rate: b.rate, date: b.date, source: b.source === 'manual' ? 'manual' : `manual: ${b.source}` });
      await audit(db, { userId: req.userId, entity: 'currency_rate', entityId: rid, action: 'create', after: b });
      return { id: rid };
    });
    api.delete('/api/fx/:id', async (req) => {
      const rid = id.parse((req.params as any).id); const before = await own('currency_rates', rid, req.userId);
      await db.run('DELETE FROM currency_rates WHERE id = ? AND user_id = ?', rid, req.userId);
      await audit(db, { userId: req.userId, entity: 'currency_rate', entityId: rid, action: 'delete', before });
      return { ok: true };
    });

    // ─── Calendar ──────────────────────────────────────────────────────
    api.get('/api/calendar', async (req) => {
      const f = (await F(req));
      const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
      const from = q.from ?? today(); const to = q.to ?? core.addDays(from, 60);
      const subs = f.subscriptions().items.filter((s) => s.status === 'detected' || s.status === 'reviewed').filter((s) => s.nextDate >= from && s.nextDate <= to)
        .map((s) => ({ name: s.name, date: s.nextDate, amount: s.amount, kind: 'subscription', estimated: true }));
      const goals = (await db.all('SELECT name, target_date AS date, target AS amount FROM savings_goals WHERE user_id = ? AND target_date BETWEEN ? AND ?', req.userId, from, to)).map((g) => ({ ...g, kind: 'goal' }));
      return { items: f.scheduled(), occurrences: f.occurrences(from, to), subscriptions: subs, goals };
    });
    const schedBody = z.object({
      name: z.string().min(1).max(80), kind: z.enum(['income', 'expense', 'saving', 'investment']), amount: decimal, accountId: id.nullable().optional(), categoryId: id.nullable().optional(),
      toAccountId: id.nullable().optional(), concept: z.string().max(140).nullable().optional(), mode: z.enum(RECURRING_MODES).default('remind'),
      nextDate: isoDate, frequency: z.enum(['once', 'weekly', 'monthly', 'quarterly', 'yearly']), remindDaysBefore: z.number().int().min(0).max(30).default(2), active: z.boolean().default(true),
    });
    /** Ownership and coherence of the accounts/category a recurring item points to. */
    const checkSched = async (userId: number, b: Partial<z.infer<typeof schedBody>>, kind: string) => {
      if (b.accountId) await own('accounts', b.accountId, userId);
      if (b.toAccountId) {
        await own('accounts', b.toAccountId, userId);
        if (kind !== 'saving' && kind !== 'investment') throw bad('Solo el ahorro y la inversión llevan cuenta de destino.');
        if (b.toAccountId === b.accountId) throw bad('El origen y el destino no pueden ser la misma cuenta.');
      }
      if (b.categoryId) {
        const c = await own('categories', b.categoryId, userId);
        if (c.kind !== (kind === 'income' ? 'income' : 'expense') || (kind !== 'income' && kind !== 'expense')) throw bad(`La categoría "${c.name}" no corresponde a este tipo.`);
      }
    };
    api.post('/api/calendar', async (req) => {
      const b = schedBody.parse(req.body);
      await checkSched(req.userId, b, b.kind);
      const sid = await db.insert('scheduled_payments', { user_id: req.userId, name: b.name, kind: b.kind, amount: core.toMinor(b.amount, (await F(req)).base), account_id: b.accountId ?? null, category_id: b.categoryId ?? null, to_account_id: b.toAccountId ?? null, concept: b.concept || null, mode: b.mode, next_date: b.nextDate, frequency: b.frequency, remind_days_before: b.remindDaysBefore, active: Number(b.active) });
      await audit(db, { userId: req.userId, entity: 'scheduled_payment', entityId: sid, action: 'create', after: b });
      await after(req.userId);
      return { id: sid };
    });
    api.put('/api/calendar/:id', async (req) => {
      const sid = id.parse((req.params as any).id); const before = await own('scheduled_payments', sid, req.userId);
      const b = schedBody.partial().parse(req.body);
      await checkSched(req.userId, b, b.kind ?? before.kind);
      await db.update('scheduled_payments', sid, req.userId, { name: b.name, kind: b.kind, amount: b.amount === undefined ? undefined : core.toMinor(b.amount, (await F(req)).base), account_id: b.accountId, category_id: b.categoryId, to_account_id: b.toAccountId, concept: b.concept === undefined ? undefined : b.concept || null, mode: b.mode, next_date: b.nextDate, frequency: b.frequency, remind_days_before: b.remindDaysBefore, active: b.active === undefined ? undefined : Number(b.active) });
      await audit(db, { userId: req.userId, entity: 'scheduled_payment', entityId: sid, action: 'update', before, after: b });
      return { ok: true };
    });
    // ─── Recurring movements: pending confirmation ─────────────────────
    api.get('/api/recurring', async (req) => {
      if (await processAuto(db, req.userId, today())) await after(req.userId);
      return { due: dueOccurrences(await F(req), today()) };
    });
    const occBody = z.object({ date: isoDate, amount: decimal.optional() });
    api.post('/api/recurring/:id/confirm', async (req, reply) => {
      const sid = id.parse((req.params as any).id); const s = await own('scheduled_payments', sid, req.userId);
      const b = occBody.parse(req.body);
      const f = await F(req);
      const item = dueOccurrences(f, today()).find((d) => d.scheduledId === sid && d.date === b.date);
      if (!item) return reply.code(409).send({ error: 'Este movimiento ya está registrado u omitido.' });
      if (item.needsForm) throw bad(item.needsForm);
      const amount = b.amount === undefined ? undefined : core.toMinor(b.amount, f.base);
      if (amount !== undefined && amount <= 0) throw bad('El importe debe ser mayor que cero.');
      const txId = await registerOccurrence(db, f, s, b.date, { amount, actor: 'user' });
      if (!txId) return reply.code(409).send({ error: 'Este movimiento ya está registrado u omitido.' });
      await after(req.userId);
      return { id: txId };
    });
    api.post('/api/recurring/:id/skip', async (req, reply) => {
      const sid = id.parse((req.params as any).id); const s = await own('scheduled_payments', sid, req.userId);
      const b = occBody.parse(req.body);
      const item = dueOccurrences(await F(req), today()).find((d) => d.scheduledId === sid && d.date === b.date);
      if (!item || !(await skipOccurrence(db, req.userId, s, b.date))) return reply.code(409).send({ error: 'Este movimiento ya está registrado u omitido.' });
      return { ok: true };
    });

    api.delete('/api/calendar/:id', async (req) => {
      const sid = id.parse((req.params as any).id); const before = await own('scheduled_payments', sid, req.userId);
      await db.run('DELETE FROM scheduled_payments WHERE id = ?', sid);
      await audit(db, { userId: req.userId, entity: 'scheduled_payment', entityId: sid, action: 'delete', before });
      return { ok: true };
    });

    // ─── Subscriptions ─────────────────────────────────────────────────
    api.get('/api/subscriptions', async (req) => (await F(req)).subscriptions());
    api.put('/api/subscriptions/:key', async (req) => {
      const key = z.string().min(1).max(120).parse((req.params as any).key);
      const b = z.object({ status: z.enum(['detected', 'reviewed', 'marked_cancelled', 'ignored']), note: z.string().max(300).nullable().optional() }).parse(req.body);
      await db.run(`INSERT INTO subscriptions (user_id, key, status, note) VALUES (?,?,?,?) ON CONFLICT(user_id, key) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = finora_now()`, req.userId, key, b.status, b.note ?? null);
      await audit(db, { userId: req.userId, entity: 'subscription', action: 'status', after: { key, ...b } });
      return { ok: true };
    });

    // ─── Notifications ─────────────────────────────────────────────────
    api.get('/api/notifications', async (req) => {
      await evaluateAlerts(db, req.userId, today());
      return { notifications: await db.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100', req.userId),
        unread: (await db.get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', req.userId))!.n };
    });
    api.post('/api/notifications/read', async (req) => {
      const b = z.object({ ids: z.array(id).optional() }).parse(req.body ?? {});
      if (b.ids?.length) await db.run(`UPDATE notifications SET read_at = finora_now() WHERE user_id = ? AND id IN (${b.ids.map(() => '?').join(',')})`, req.userId, ...b.ids);
      else await db.run(`UPDATE notifications SET read_at = finora_now() WHERE user_id = ? AND read_at IS NULL`, req.userId);
      return { ok: true };
    });

    // ─── Portfolio ─────────────────────────────────────────────────────
    api.get('/api/portfolio', async (req) => {
      const f = (await F(req));
      const positions = f.portfolio();
      const open = positions.filter((p) => p.state && p.state.units > 0);
      const conc = core.concentration(open.map((p) => ({ name: p.name, assetClass: p.assetClass, value: p.valueBaseMinor })));
      const report = await db.get('SELECT report_json FROM profiles WHERE user_id = ?', req.userId);
      return { base: f.base, positions, concentration: conc, profile: report ? JSON.parse(report.report_json) : null,
        totals: {
          invested: open.reduce((s, p) => s + (p.state?.investedBase ?? 0), 0), value: open.reduce((s, p) => s + p.valueBaseMinor, 0) / 10 ** core.exponent(f.base),
          realized: positions.reduce((s, p) => s + (p.state?.realizedTotal ?? 0), 0), dividends: positions.reduce((s, p) => s + (p.state?.dividendsGross ?? 0), 0),
          fees: positions.reduce((s, p) => s + (p.state?.fees ?? 0), 0),
        } };
    });
    const posBody = z.object({ name: z.string().min(1).max(80), ticker: z.string().max(20).nullable().optional(), isin: z.string().regex(/^[A-Z]{2}[A-Z0-9]{9}\d$/, 'ISIN no válido').nullable().optional().or(z.literal('')),
      market: z.string().max(40).nullable().optional(), assetClass: z.enum(['stock', 'etf', 'fund', 'bond', 'crypto', 'reit', 'commodity', 'deposit', 'other']), currency, accountId: id.nullable().optional() });
    api.post('/api/portfolio/positions', async (req) => {
      const b = posBody.parse(req.body);
      if (b.accountId) await own('accounts', b.accountId, req.userId);
      const pid = await db.insert('investment_positions', { user_id: req.userId, name: b.name, ticker: b.ticker || null, isin: b.isin || null, market: b.market || null, asset_class: b.assetClass, currency: b.currency, account_id: b.accountId ?? null } as any);
      await audit(db, { userId: req.userId, entity: 'position', entityId: pid, action: 'create', after: b });
      return { id: pid };
    });
    api.delete('/api/portfolio/positions/:id', async (req) => {
      const pid = id.parse((req.params as any).id); const before = await own('investment_positions', pid, req.userId);
      await db.run('DELETE FROM investment_positions WHERE id = ?', pid);
      await audit(db, { userId: req.userId, entity: 'position', entityId: pid, action: 'delete', before });
      return { ok: true };
    });
    api.post('/api/portfolio/positions/:id/transactions', async (req) => {
      const pid = id.parse((req.params as any).id); const p = await own('investment_positions', pid, req.userId);
      const b = z.object({ date: isoDate, type: z.enum(['buy', 'sell', 'dividend', 'fee', 'split']), units: z.number().min(0).default(0), price: z.number().min(0).default(0),
        fee: z.number().min(0).default(0), fxRate: z.number().positive().optional(), amount: z.number().min(0).optional(), withholding: z.number().min(0).optional() }).parse(req.body);
      const f = (await F(req));
      let fxRate = b.fxRate ?? null;
      if (p.currency === f.base) fxRate = 1;
      if (fxRate == null) { const q = f.fx(p.currency, f.base, b.date); if (!q) throw bad(`Indica el tipo de cambio ${p.currency}/${f.base} aplicado en la operación.`, { needFx: true }); fxRate = q.rate; }
      if ((b.type === 'buy' || b.type === 'sell') && (b.units <= 0 || b.price <= 0)) throw bad('Indica unidades y precio.');
      if ((b.type === 'dividend' || b.type === 'fee') && !(b.amount && b.amount > 0)) throw bad('Indica el importe.');
      if (b.type === 'split' && !(b.units > 0)) throw bad('Indica el ratio del split (p. ej. 2 para 2×1).');
      // Validate the whole history (e.g. no selling more than owned) before saving.
      const existing = f.portfolio().find((x) => x.id === pid)!.txs;
      try { core.replayPosition([...existing, { date: b.date, type: b.type, units: b.units, price: b.price, fee: b.fee, fxRate, amount: b.amount, withholding: b.withholding, id: 1e12 }]); }
      catch (e) { throw bad((e as Error).message); }
      const tid = await db.insert('investment_transactions', { user_id: req.userId, position_id: pid, date: b.date, type: b.type, units: b.units, price: b.price, fee: b.fee, fx_rate: fxRate, amount: b.amount ?? null, withholding: b.withholding ?? null });
      await audit(db, { userId: req.userId, entity: 'investment_transaction', entityId: tid, action: 'create', after: b });
      return { id: tid };
    });
    api.delete('/api/portfolio/transactions/:id', async (req) => {
      const tid = id.parse((req.params as any).id); const before = await own('investment_transactions', tid, req.userId);
      const f = (await F(req));
      const rest = f.portfolio().find((x) => x.id === before.position_id)!.txs.filter((t) => t.id !== tid);
      try { core.replayPosition(rest); } catch (e) { throw bad(`No se puede eliminar: ${(e as Error).message}`); }
      await db.run('DELETE FROM investment_transactions WHERE id = ?', tid);
      await audit(db, { userId: req.userId, entity: 'investment_transaction', entityId: tid, action: 'delete', before });
      return { ok: true };
    });
    /** Manual price. Always stored and displayed with status "manual" — never as a market quote. */
    api.post('/api/portfolio/positions/:id/price', async (req) => {
      const pid = id.parse((req.params as any).id); const p = await own('investment_positions', pid, req.userId);
      const b = z.object({ price: z.number().positive(), asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/).optional(), note: z.string().max(60).optional() }).parse(req.body);
      const qid = await db.insert('market_quotes', { user_id: req.userId, position_id: pid, symbol: p.ticker ?? p.isin, price: b.price, currency: p.currency, as_of: b.asOf ?? new Date().toISOString().slice(0, 19), timezone: 'Europe/Madrid', market: p.market, source: b.note ? `manual: ${b.note}` : 'manual', status: 'manual' });
      await audit(db, { userId: req.userId, entity: 'market_quote', entityId: qid, action: 'create', after: b, source: 'manual' });
      await after(req.userId);
      return { id: qid };
    });

    api.post('/api/invest/plan', async (req) => {
      const b = z.object({ monthly: decimal, horizonYears: z.number().min(0).max(60).optional() }).parse(req.body);
      const f = (await F(req));
      const p = await db.get('SELECT * FROM profiles WHERE user_id = ?', req.userId);
      if (!p) throw bad('Completa el test financiero para generar escenarios adaptados a ti.');
      const report = JSON.parse(p.report_json) as core.FinancialReport;
      const answers = JSON.parse(p.answers_json) as core.OnboardingAnswers;
      const nw = f.netWorthAt();
      const emergencyCovered = report.emergencyTarget > 0 ? Math.min(1, nw.buckets.liquidity / report.emergencyTarget) : 1;
      const highInterestDebt = nw.liabilityItems.some((l) => (l.interestRate ?? 0) >= 7) || nw.accounts.some((a) => a.type === 'credit_card' && (a.balance ?? 0) < 0);
      return core.investPlan({ requestedMonthly: core.toMinor(b.monthly, f.base), investmentCapacity: report.investmentCapacity, emergencyCovered, highInterestDebt,
        horizonYears: b.horizonYears ?? answers.investing.horizonYears, riskProfile: report.riskProfile });
    });

    // ─── FINORA LIFE ───────────────────────────────────────────────────
    api.post('/api/life/evaluate', async (req) => {
      const b = z.object({ price: decimal, description: z.string().max(120).optional(), investReturn: z.number().min(0).max(0.2).default(0.05) }).parse(req.body);
      const f = (await F(req));
      const month = core.monthOf(today());
      const nw = f.netWorthAt();
      const sts = f.safeToSpend();
      const pending = sts.pendingItems.filter((o) => o.kind === 'expense').reduce((s, o) => s + o.amount, 0);
      const evo = f.evolution(core.shiftMonth(month, -6) < f.firstMonth() ? f.firstMonth() : core.shiftMonth(month, -6), core.shiftMonth(month, -1));
      const report = await db.get('SELECT report_json FROM profiles WHERE user_id = ?', req.userId);
      const rep = report ? JSON.parse(report.report_json) as core.FinancialReport : null;
      const withData = evo.filter((e) => e.txCount > 0);
      const avgSaving = withData.length ? withData.reduce((s, e) => s + e.realSaving, 0) / withData.length : rep?.savingCapacity ?? 0;
      const avgIncome = withData.length ? withData.reduce((s, e) => s + e.income, 0) / withData.length : rep?.monthlyIncome ?? 0;
      const essential = f.budget(month).byGroup.essential?.budget || rep?.essentialExpenses || 0;
      const price = core.toMinor(b.price, f.base);
      const result = core.evaluatePurchase({ price, liquid: nw.buckets.liquidity, pendingPayments: pending, essentialMonthly: essential, emergencyMonthsTarget: f.settings.emergency_months || 3,
        monthlySavingCapacity: Math.round(avgSaving), netWorth: nw.netWorth, monthlyIncome: Math.round(avgIncome), investReturn: b.investReturn, monthlySavingGoal: f.settings.monthly_saving_target || undefined });
      return { ...result, inputs: { price, liquid: nw.buckets.liquidity, pending, essential, monthlySaving: Math.round(avgSaving), netWorth: nw.netWorth, safeToSpend: sts.available },
        withinSafeToSpend: price <= sts.available, basedOnMonths: withData.length };
    });

    // ─── Tax ───────────────────────────────────────────────────────────
    api.get('/api/tax', async (req) => {
      const q = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }).parse(req.query);
      const year = q.year ?? Number(today().slice(0, 4));
      const f = (await F(req));
      const positions = f.portfolio(`${year}-12-31`);
      const sales: any[] = [], dividends: any[] = [], pendingInfo: string[] = [];
      for (const p of positions) {
        if (p.error) pendingInfo.push(`${p.name}: ${p.error}`);
        for (const g of p.state?.realized ?? []) if (g.date.startsWith(String(year))) {
          const buys = p.txs.filter((t) => t.type === 'buy');
          const wash = core.washSaleFlags([{ date: g.date, gain: g.gainBase }], buys);
          sales.push({ position: p.name, isin: p.isin, assetClass: p.assetClass, ...g, washSale: wash.length > 0 });
        }
        for (const t of p.txs.filter((t) => t.type === 'dividend' && t.date.startsWith(String(year))))
          dividends.push({ position: p.name, isin: p.isin, date: t.date, gross: (t.amount ?? 0) * t.fxRate, withholding: (t.withholding ?? 0) * t.fxRate, foreign: p.currency !== f.base || (p.isin && !p.isin.startsWith('ES')) });
        if (!p.isin && p.txs.length) pendingInfo.push(`${p.name}: falta ISIN (necesario para el modelo 100/720).`);
        if (p.currency !== f.base && p.txs.some((t) => t.fxRate === 1)) pendingInfo.push(`${p.name}: hay operaciones en ${p.currency} con tipo de cambio 1; revisa el tipo aplicado.`);
      }
      const interest = f.txs.filter((t) => t.kind === 'dividend' && t.date.startsWith(String(year))).reduce((s, t) => s + t.baseAmount, 0) / 10 ** core.exponent(f.base);
      const gains = sales.reduce((s, x) => s + x.gainBase, 0);
      const divGross = dividends.reduce((s, d) => s + d.gross, 0);
      const foreignWh = dividends.filter((d) => d.foreign).reduce((s, d) => s + d.withholding, 0);
      const spanishWh = dividends.filter((d) => !d.foreign).reduce((s, d) => s + d.withholding, 0);
      const est = core.estimateSavingsTax({ year, gainsLosses: gains, capitalIncome: divGross + interest, withholdings: spanishWh, foreignWithholding: foreignWh });
      const paid = await db.all('SELECT * FROM tax_records WHERE user_id = ? AND year = ?', req.userId, year);
      return {
        year, base: f.base, residence: (await db.get("SELECT answers_json::jsonb #>> '{economic,country}' AS c FROM profiles WHERE user_id = ?", req.userId))?.c ?? 'ES',
        economic: { realized: gains, dividends: divGross, interestRegistered: interest },
        sales, dividends, estimate: est, recordedPayments: paid, pendingInfo,
        disclaimer: 'Estimación orientativa basada en tus registros. No es una liquidación oficial ni sustituye a un asesor fiscal. La normativa aplicable depende de tu residencia fiscal y del ejercicio.',
      };
    });
    api.post('/api/tax/records', async (req) => {
      const b = z.object({ year: z.number().int(), kind: z.enum(['tax_paid', 'withholding', 'interest', 'corporate_action', 'other']), description: z.string().min(1).max(200), amount: decimal, date: isoDate, pendingInfo: z.boolean().default(false) }).parse(req.body);
      const rid = await db.insert('tax_records', { user_id: req.userId, year: b.year, kind: b.kind, description: b.description, amount: core.toMinor(b.amount, (await F(req)).base), date: b.date, pending_info: Number(b.pendingInfo) });
      await audit(db, { userId: req.userId, entity: 'tax_record', entityId: rid, action: 'create', after: b });
      return { id: rid };
    });

    // ─── AI ────────────────────────────────────────────────────────────
    api.get('/api/ai/insights', async (req) => {
      const facts = await buildFacts(db, req.userId, today());
      return { insights: facts.insights, facts, aiConfigured: aiConfigured() };
    });
    api.post('/api/ai/ask', async (req) => {
      const b = z.object({ question: z.string().min(2).max(1000) }).parse(req.body);
      const facts = await buildFacts(db, req.userId, today());
      const r = await ask(b.question, facts);
      await audit(db, { userId: req.userId, entity: 'ai', action: 'ask', after: { question: b.question, engine: r.engine }, actor: 'ai', source: 'ai' });
      return r;
    });

    // ─── Import / export / reports ─────────────────────────────────────
    api.post('/api/import/preview', async (req) => {
      const file = await req.file();
      if (!file) throw bad('Sube un archivo CSV o Excel.');
      const buf = await file.toBuffer();
      const rows = /\.xlsx$/i.test(file.filename) ? await readSpreadsheet(buf) : core.parseCSV(buf.toString('utf8'));
      const det = core.detectColumns(rows);
      if (!det) throw bad('No se reconocen las columnas. El archivo necesita al menos "Fecha" e "Importe" (o "Cargo"/"Abono").');
      const { valid, errors } = core.mapRows(rows, det.headerRow, det.map);
      const accountId = Number((file.fields as any).accountId?.value) || null;
      if (accountId) await own('accounts', accountId, req.userId);
      const f = (await F(req));
      const cats = f.categories;
      const seen = new Set<string>();
      const preview = valid.map((r) => {
        const minor = core.toMinor(Math.abs(r.amount), f.base);
        const fp = core.fingerprint({ accountId, date: r.date, amount: minor, concept: r.concept });
        const dupInFile = seen.has(fp); seen.add(fp);
        const dupExisting = f.txs.some((t) => core.isProbableDuplicate({ accountId: t.accountId, date: t.date, amount: t.amount, concept: t.concept }, { accountId, date: r.date, amount: minor, concept: r.concept }));
        const wantKind = ['expense', 'refund'].includes(r.kind) ? 'expense' : 'income';
        const cat = r.category ? cats.find((c) => c.name.toLowerCase() === r.category!.toLowerCase() && c.kind === wantKind) : null;
        return { ...r, amount: Math.abs(r.amount), categoryId: cat?.id ?? null, duplicate: dupInFile || dupExisting, duplicateReason: dupInFile ? 'Repetido en el archivo' : dupExisting ? 'Ya existe un movimiento similar' : null };
      });
      return { filename: file.filename, accountId, columns: det.map, rows: preview, errors, totalRows: rows.length - det.headerRow - 1 };
    });
    api.post('/api/import/commit', async (req) => {
      const b = z.object({ filename: z.string().max(200), accountId: id.nullable(), rows: z.array(z.object({
        date: isoDate, concept: z.string().min(1).max(140), amount: z.number().positive(), kind: z.enum(core.TX_KINDS), categoryId: id.nullable().optional(),
        notes: z.string().max(1000).nullable().optional(), paymentMethod: z.string().max(40).nullable().optional(), include: z.boolean().default(true) })).max(5000), skipped: z.number().int().default(0), errors: z.number().int().default(0) }).parse(req.body);
      if (b.accountId) await own('accounts', b.accountId, req.userId);
      const result = await db.tx(async () => {
        const batch = await db.insert('import_batches', { user_id: req.userId, filename: b.filename, account_id: b.accountId, rows_total: b.rows.length + b.errors, rows_errors: b.errors });
        let imported = 0, dups = 0;
        const f = await Finance.load(db, req.userId, today());
        const seen = new Set((await db.all('SELECT fingerprint FROM transactions WHERE user_id = ? AND fingerprint IS NOT NULL', req.userId)).map((x) => x.fingerprint));
        const rows: Record<string, any>[] = [];
        for (const r of b.rows) {
          if (!r.include) { dups++; continue; }
          const row = await buildTx(req.userId, { date: r.date, kind: r.kind === 'transfer' && !b.accountId ? 'expense' : r.kind, concept: r.concept, categoryId: r.categoryId ?? null, amount: r.amount, accountId: b.accountId, notes: r.notes ?? null, paymentMethod: r.paymentMethod ?? null }, f);
          if (seen.has(row.fingerprint)) { dups++; continue; }
          seen.add(row.fingerprint);
          rows.push({ ...row, source: 'import', import_batch_id: batch });
          imported++;
        }
        await db.insertMany('transactions', rows);
        await db.run('UPDATE import_batches SET rows_imported = ?, rows_duplicates = ? WHERE id = ?', imported, dups, batch);
        await audit(db, { userId: req.userId, entity: 'import_batch', entityId: batch, action: 'import', after: { filename: b.filename, imported, dups }, source: 'import', actor: 'import' });
        return { batch, imported, duplicates: dups };
      });
      await after(req.userId);
      return result;
    });
    api.get('/api/import/batches', async (req) => ({ batches: await db.all('SELECT * FROM import_batches WHERE user_id = ? ORDER BY id DESC', req.userId) }));
    api.delete('/api/import/batches/:id', async (req) => {
      const bid = id.parse((req.params as any).id); await own('import_batches', bid, req.userId);
      const n = (await db.run('DELETE FROM transactions WHERE user_id = ? AND import_batch_id = ?', req.userId, bid)).changes;
      await db.run('DELETE FROM import_batches WHERE id = ?', bid);
      await audit(db, { userId: req.userId, entity: 'import_batch', entityId: bid, action: 'undo_import', after: { deleted: n } });
      return { deleted: n };
    });

    api.get('/api/export/:what', async (req, reply) => {
      const what = z.enum(['transactions', 'budgets', 'portfolio', 'networth', 'tax']).parse((req.params as any).what);
      const q = z.object({ format: z.enum(['csv', 'xlsx']).default('csv'), year: z.coerce.number().optional() }).parse(req.query);
      const f = (await F(req));
      const fmt = (m: number | null) => (m == null ? '' : (m / 10 ** core.exponent(f.base)).toFixed(core.exponent(f.base)).replace('.', ','));
      let header: string[] = [], rows: Array<Array<string | number | null>> = [];
      if (what === 'transactions') {
        header = ['Fecha', 'Tipo', 'Concepto', 'Categoría', 'Importe', 'Divisa', `Importe ${f.base}`, 'Tipo de cambio', 'Fuente TC', 'Cuenta', 'Cuenta destino', 'Método de pago', 'Notas', 'Origen', 'Mes', 'Semana ISO'];
        const acc = new Map(f.accounts.map((a) => [a.id, a.name]));
        rows = [...f.txs].reverse().map((t) => [t.date, core.TX_KIND_LABEL[t.kind], t.concept, t.categoryName ?? '', (t.amount / 10 ** core.exponent(t.currency)).toFixed(core.exponent(t.currency)).replace('.', ','), t.currency, fmt(t.baseAmount), t.fxRate ?? '', t.fxSource ?? '',
          t.accountId ? acc.get(t.accountId) ?? '' : '', t.toAccountId ? acc.get(t.toAccountId) ?? '' : '', t.paymentMethod ?? '', t.notes ?? '', t.source, t.date.slice(0, 7), `${core.isoWeek(t.date).year}-W${String(core.isoWeek(t.date).week).padStart(2, '0')}`]);
      } else if (what === 'budgets') {
        header = ['Categoría', 'Grupo', 'Vigente desde', `Mensual ${f.base}`, `Semanal ${f.base}`];
        const cat = new Map(f.categories.map((c) => [c.id, c]));
        rows = f.limits.map((l) => [cat.get(l.categoryId)?.name ?? '', core.BUDGET_GROUP_LABEL[cat.get(l.categoryId)?.grp as core.BudgetGroup] ?? '', l.effectiveFrom, fmt(l.monthly), fmt(l.weekly)]);
      } else if (what === 'portfolio') {
        header = ['Posición', 'Ticker', 'ISIN', 'Clase', 'Divisa', 'Unidades', `Coste ${f.base}`, `Valor ${f.base}`, 'Precio', 'Fecha precio', 'Tipo de precio', 'Fuente'];
        rows = f.portfolio().map((p) => [p.name, p.ticker, p.isin, p.assetClass, p.currency, p.state?.units ?? '', p.state?.investedBase ?? '', p.valueBaseMinor / 10 ** core.exponent(f.base), p.quote?.price ?? '', p.quote?.asOf ?? '', p.quote?.status ?? 'sin precio (a coste)', p.quote?.source ?? '']);
      } else if (what === 'networth') {
        header = ['Mes', `Patrimonio neto ${f.base}`, 'Liquidez', 'Invertido', 'Ingresos', 'Gastos', 'Ahorro real', 'Ahorro acumulado'];
        rows = f.evolution(f.firstMonth(), core.monthOf(today())).map((m) => [m.month, fmt(m.netWorth), fmt(m.liquidity), fmt(m.invested), fmt(m.income), fmt(m.expenses), fmt(m.realSaving), fmt(m.cumulativeSaving)]);
      } else {
        const year = q.year ?? Number(today().slice(0, 4));
        header = ['Ejercicio', 'Posición', 'Fecha venta', 'Unidades', `Valor transmisión ${f.base}`, `Valor adquisición ${f.base}`, `Ganancia/pérdida ${f.base}`, 'Fechas de adquisición (FIFO)'];
        for (const p of f.portfolio(`${year}-12-31`)) for (const g of p.state?.realized ?? []) if (g.date.startsWith(String(year)))
          rows.push([year, p.name + (p.isin ? ` (${p.isin})` : ''), g.date, g.units, g.proceedsBase, g.costBase, g.gainBase, g.acquiredDates.join(' ')]);
      }
      await audit(db, { userId: req.userId, entity: 'export', action: `export_${what}`, after: { format: q.format } });
      if (q.format === 'xlsx') {
        reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        reply.header('Content-Disposition', `attachment; filename="finora-${what}.xlsx"`);
        return reply.send(what === 'transactions' ? await transactionsXlsx(header, rows) : await genericXlsx(what, header, rows));
      }
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="finora-${what}.csv"`);
      return core.toCSV([header, ...rows]);
    });

    function periodMonths(period: string, key: string): string[] {
      if (period === 'month') return [ym.parse(key)];
      if (period === 'quarter') {
        const m = /^(\d{4})-Q([1-4])$/.exec(key); if (!m) throw bad('Trimestre no válido (AAAA-Qn).');
        const start = `${m[1]}-${String((+m[2] - 1) * 3 + 1).padStart(2, '0')}`;
        return core.monthRange(start, core.shiftMonth(start, 2));
      }
      if (!/^\d{4}$/.test(key)) throw bad('Año no válido.');
      return core.monthRange(`${key}-01`, `${key}-12`);
    }
    function buildReport(f: Finance, period: string, key: string) {
      const months = periodMonths(period, key).filter((m) => m <= core.monthOf(today()));
      if (!months.length) throw bad('El periodo aún no ha empezado.');
      const evo = f.evolution(months[0], months.at(-1)!);
      const catName = new Map(f.categories.map((c) => [c.id, c]));
      const cats = new Map<number | null, { budget: number; spent: number }>();
      for (const m of months) for (const l of f.budget(m).lines) {
        const c = cats.get(l.categoryId) ?? { budget: 0, spent: 0 };
        c.budget += l.budget ?? 0; c.spent += l.spent; cats.set(l.categoryId, c);
      }
      const startNW = f.netWorthAt(core.addDays(`${months[0]}-01`, -1)).netWorth;
      const end = evo.at(-1)!;
      const port = f.portfolio(); const open = port.filter((p) => p.state && p.state.units > 0);
      const inv = open.reduce((s, p) => s + (p.state?.investedBase ?? 0), 0);
      const val = open.reduce((s, p) => s + p.valueBaseMinor, 0) / 10 ** core.exponent(f.base);
      return {
        period, key, months, base: f.base, generatedAt: new Date().toISOString(),
        totals: { income: evo.reduce((s, m) => s + m.income, 0), expenses: evo.reduce((s, m) => s + m.expenses, 0), realSaving: evo.reduce((s, m) => s + m.realSaving, 0),
          savingContrib: evo.reduce((s, m) => s + m.savingContrib, 0), investmentContrib: evo.reduce((s, m) => s + m.investmentContrib, 0), budget: evo.reduce((s, m) => s + m.budget, 0) },
        netWorth: { start: startNW, end: end.netWorth, change: end.netWorth - startNW },
        categories: [...cats.entries()].map(([k, v]) => ({ name: catName.get(k as number)?.name ?? 'Sin categoría', group: core.BUDGET_GROUP_LABEL[catName.get(k as number)?.grp as core.BudgetGroup] ?? '', ...v, deviation: v.budget ? v.spent - v.budget : null }))
          .filter((c) => c.spent || c.budget).sort((a, b) => b.spent - a.spent),
        months_detail: evo,
        portfolio: { invested: inv, value: val, unrealized: val - inv, realized: port.reduce((s, p) => s + (p.state?.realized.filter((g) => months.includes(g.date.slice(0, 7))).reduce((a, g) => a + g.gainBase, 0) ?? 0), 0), atCost: open.some((p) => p.valuedAtCost) },
      };
    }
    api.get('/api/reports', async (req) => {
      const q = z.object({ period: z.enum(['month', 'quarter', 'year']), key: z.string() }).parse(req.query);
      return buildReport((await F(req)), q.period, q.key);
    });
    api.get('/api/reports/export', async (req, reply) => {
      const q = z.object({ period: z.enum(['month', 'quarter', 'year']), key: z.string(), format: z.enum(['pdf', 'xlsx']) }).parse(req.query);
      const r = buildReport((await F(req)), q.period, q.key);
      const u = (await db.get('SELECT name, is_demo FROM users WHERE id = ?', req.userId))!;
      await db.insert('financial_reports', { user_id: req.userId, period: q.period, period_key: q.key, format: q.format });
      await audit(db, { userId: req.userId, entity: 'report', action: 'export', after: q });
      if (q.format === 'pdf') {
        reply.header('Content-Type', 'application/pdf');
        reply.header('Content-Disposition', `attachment; filename="finora-informe-${q.key}.pdf"`);
        return reply.send(await reportPdf(r, { name: u.name, demo: !!u.is_demo }));
      }
      reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      reply.header('Content-Disposition', `attachment; filename="finora-informe-${q.key}.xlsx"`);
      return reply.send(await reportXlsx(r));
    });

    api.get('/api/audit', async (req) => {
      const q = z.object({ entity: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query);
      const rows = q.entity ? await db.all('SELECT * FROM audit_logs WHERE user_id = ? AND entity = ? ORDER BY id DESC LIMIT ?', req.userId, q.entity, q.limit)
        : await db.all('SELECT * FROM audit_logs WHERE user_id = ? ORDER BY id DESC LIMIT ?', req.userId, q.limit);
      return { logs: rows };
    });

    api.get('/api/integrations', async () => ({ integrations: integrations() }));
    api.post('/api/categories/defaults', async (req) => { await ensureDefaultCategories(db, req.userId); return { ok: true }; });
  });

  // ─── Static web app ──────────────────────────────────────────────────
  if (opts.webDir && existsSync(opts.webDir)) {
    app.register(fstatic, { root: opts.webDir });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || /\.[a-z0-9]+(\?|$)/i.test(req.url)) return reply.code(404).send({ error: 'No encontrado' });
      return reply.sendFile('index.html');
    });
  }
  return { app, db };
}
