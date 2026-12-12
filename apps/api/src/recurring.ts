/**
 * Recurring movements built on scheduled_payments.
 *  - mode 'remind'  → calendar reminder only (nothing is registered).
 *  - mode 'confirm' → when the date arrives it appears in "Pendientes de confirmar";
 *                     the user confirms (registers it), edits it first, or skips it.
 *  - mode 'auto'    → registered automatically on its date, with a notification and
 *                     full audit trail; the user can edit or delete it like any movement.
 *
 * Every registration advances next_date with a compare-and-set, so an occurrence
 * can never be registered twice (concurrent requests, retries, re-opened tabs).
 * An occurrence that already matches a movement (e.g. a bank import) is not
 * registered again: it is only marked as handled.
 */
import * as core from '@finora/core';
import type { ISODate } from '@finora/core';
import { audit, type DB, type Row } from './db.ts';
import { Finance, nextOccurrence } from './finance.ts';

export const RECURRING_MODES = ['remind', 'confirm', 'auto'] as const;
export type RecurringMode = (typeof RECURRING_MODES)[number];

export interface DueItem {
  scheduledId: number; name: string; concept: string; kind: string; amount: number; date: ISODate; mode: RecurringMode;
  accountId: number | null; toAccountId: number | null; categoryId: number | null;
  /** Set when it cannot be registered in one click (the user must complete it in the form). */
  needsForm: string | null;
}

/** Why an occurrence cannot be registered as is (null = it can). */
function blocker(f: Finance, s: Row): string | null {
  const acc = s.account_id != null ? f.accounts.find((a) => a.id === s.account_id) : null;
  if (s.account_id != null && !acc) return 'La cuenta asociada ya no existe.';
  if (acc && acc.currency !== f.base) return `La cuenta está en ${acc.currency}: indica el importe y el tipo de cambio.`;
  const to = s.to_account_id != null ? f.accounts.find((a) => a.id === s.to_account_id) : null;
  if (to && to.currency !== f.base) return `La cuenta destino está en ${to.currency}: indica el importe recibido.`;
  if (to && acc && to.id === acc.id) return 'El origen y el destino son la misma cuenta.';
  return null;
}

/**
 * The oldest unregistered occurrence due on or before `asOf` for each confirm/auto item,
 * with how many more are pending behind it. Handling them oldest-first keeps it simple:
 * confirming one shows the next.
 */
export function dueOccurrences(f: Finance, asOf: ISODate): Array<DueItem & { more: number }> {
  const out: Array<DueItem & { more: number }> = [];
  for (const s of f.scheduled()) {
    if ((s.mode !== 'confirm' && s.mode !== 'auto') || s.next_date > asOf) continue;
    const pending = f.occurrences(s.next_date, asOf).filter((o) => o.id === s.id && !o.alreadyRegistered);
    if (!pending.length) continue;
    out.push({
      scheduledId: s.id, name: s.name, concept: s.concept || s.name, kind: s.kind, amount: s.amount, date: pending[0].date, mode: s.mode,
      accountId: s.account_id ?? null, toAccountId: s.to_account_id ?? null, categoryId: s.category_id ?? null, needsForm: blocker(f, s),
      more: pending.length - 1,
    });
  }
  return out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.scheduledId - y.scheduledId));
}

/** Marks the occurrence on `date` as handled. Returns false if someone else already did. */
export async function advance(db: DB, s: Row, date: ISODate): Promise<boolean> {
  const next = nextOccurrence(date, s.frequency);
  const r = await db.run('UPDATE scheduled_payments SET next_date = ?, active = ? WHERE id = ? AND next_date = ? AND active = 1',
    s.frequency === 'once' ? s.next_date : next, s.frequency === 'once' ? 0 : 1, s.id, s.next_date);
  return r.changes === 1;
}

/** Registers one occurrence as a movement (amount in minor units of the base currency). */
export async function registerOccurrence(db: DB, f: Finance, s: Row, date: ISODate, opts: { amount?: number; actor: 'user' | 'system' }): Promise<number | null> {
  return db.tx(async () => {
    const fresh = await db.get('SELECT * FROM scheduled_payments WHERE id = ? AND user_id = ?', s.id, f.userId);
    if (!fresh || !fresh.active || fresh.next_date > date) return null; // already handled
    if (!(await advance(db, fresh, date))) return null;
    const amount = opts.amount ?? fresh.amount;
    const kind = fresh.kind as core.TxKind;
    const accountId = fresh.account_id ?? null;
    const toAccountId = kind === 'saving' || kind === 'investment' ? fresh.to_account_id ?? null : null;
    const category = ['expense', 'income'].includes(kind) ? fresh.category_id ?? null : null;
    const concept = (fresh.concept || fresh.name) as string;
    const errs = core.validateTx({ date, kind, amount, baseAmount: amount, accountId, toAccountId });
    if (errs.length) throw new Error(errs.join(' '));
    const row = {
      user_id: f.userId, date, kind, concept, category_id: category, amount, currency: f.base, base_amount: amount,
      account_id: accountId, to_account_id: toAccountId, scheduled_payment_id: fresh.id,
      source: opts.actor === 'system' ? 'recurring' : 'manual',
      notes: opts.actor === 'system' ? 'Registrado automáticamente (movimiento recurrente)' : null,
      fingerprint: core.fingerprint({ accountId, date, amount, concept }),
    };
    const id = await db.insert('transactions', row);
    await audit(db, { userId: f.userId, entity: 'transaction', entityId: id, action: 'create', after: row, actor: opts.actor, source: 'recurring' });
    return id;
  });
}

/** Skips an occurrence without registering anything (audited). */
export async function skipOccurrence(db: DB, userId: number, s: Row, date: ISODate): Promise<boolean> {
  if (s.next_date > date) return false;
  const ok = await advance(db, s, date);
  if (ok) await audit(db, { userId, entity: 'scheduled_payment', entityId: s.id, action: 'skip', after: { date } });
  return ok;
}

/**
 * Registers every due occurrence of 'auto' items, oldest first (at most 24 per item, to
 * catch up after a long absence without flooding). Occurrences that already match a
 * movement are only marked as handled. Items that need user input stay pending.
 */
export async function processAuto(db: DB, userId: number, asOf: ISODate): Promise<number> {
  const f = await Finance.load(db, userId, asOf);
  let done = 0;
  for (const s of f.scheduled()) {
    if (s.mode !== 'auto' || s.next_date > asOf) continue;
    let cur = s, n = 0;
    for (const o of f.occurrences(s.next_date, asOf).filter((x) => x.id === s.id)) {
      if (n >= 24) break;
      if (o.alreadyRegistered) {
        if (!(await advance(db, cur, o.date))) break;
      } else {
        if (blocker(f, cur)) break;
        let id: number | null = null;
        try { id = await registerOccurrence(db, f, cur, o.date, { actor: 'system' }); } catch { break; }
        if (!id) break;
        done++; n++;
        await db.run(`INSERT INTO notifications (user_id, type, severity, title, body, dedupe_key) VALUES (?,?,?,?,?,?)
          ON CONFLICT (user_id, dedupe_key) DO NOTHING`, userId, 'recurring', 'info', `Registrado automáticamente: ${s.name}`,
          `${core.formatMoney(s.amount, f.base)} con fecha ${o.date}. Puedes editarlo o eliminarlo en Gastos.`, `auto:${s.id}:${o.date}`);
      }
      if (s.frequency === 'once') break;
      cur = { ...cur, next_date: nextOccurrence(o.date, s.frequency) };
    }
  }
  return done;
}
