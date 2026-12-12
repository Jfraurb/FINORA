/**
 * Smart alerts (spec §14). Each alert has a dedupe key so it is raised once
 * per event; users can switch each type off in settings.
 */
import * as core from '@finora/core';
import type { DB, Row } from './db.ts';
import { Finance } from './finance.ts';

type Sev = 'info' | 'warning' | 'critical' | 'success';

export async function evaluateAlerts(db: DB, userId: number, asOf = core.today()): Promise<number> {
  const f = await Finance.load(db, userId, asOf);
  const prefs = JSON.parse(f.settings.notify_json || '{}');
  const on = (k: string) => prefs[k] !== false;
  const cur = f.base;
  const fmt = (m: number) => core.formatMoney(m, cur);
  let created = 0;
  const pending: Array<[string, Sev, string, string, string]> = [];
  const push = (type: string, severity: Sev, key: string, title: string, body: string) => { pending.push([type, severity, key, title, body]); };
  const month = core.monthOf(asOf);

  if (on('budget')) {
    const b = f.budget(month);
    for (const l of b.lines) {
      if (l.budget == null) continue;
      const t = core.crossedThreshold(l.budget, l.spent);
      if (t == null) continue;
      const pct = Math.round(t * 100);
      push('budget', t >= 1 ? 'critical' : 'warning', `budget:${l.categoryId}:${month}:${pct}`,
        t >= 1 ? `Presupuesto superado: ${l.name}` : `${l.name}: ${pct} % del presupuesto`,
        `Llevas ${fmt(l.spent)} de ${fmt(l.budget)} este mes.`);
    }
    if (b.totalBudget > 0) {
      const t = core.crossedThreshold(b.totalBudget, b.totalSpent);
      if (t != null) push('budget', t >= 1 ? 'critical' : 'warning', `budget:total:${month}:${Math.round(t * 100)}`,
        `Presupuesto mensual al ${Math.round(t * 100)} %`, `Has consumido ${fmt(b.totalSpent)} de ${fmt(b.totalBudget)}.`);
    }
  }

  if (on('lowBalance') && f.settings.min_balance > 0) {
    for (const a of f.balances()) {
      if (a.archived || core.bucketForAccount(a.type) !== 'liquidity' || a.type === 'credit_card') continue;
      if (a.baseValue != null && a.baseValue < f.settings.min_balance)
        push('lowBalance', 'warning', `low:${a.id}:${asOf}`, `Saldo bajo en ${a.name}`, `El saldo (${core.formatMoney(a.balance, a.currency)}) está por debajo de tu mínimo de ${fmt(f.settings.min_balance)}.`);
    }
  }

  if (on('upcoming')) {
    const sched = new Map(f.scheduled().map((s) => [s.id, s]));
    for (const o of f.occurrences(asOf, core.addDays(asOf, 7))) {
      const s = sched.get(o.id);
      if (o.alreadyRegistered || !s || core.diffDays(asOf, o.date) > s.remind_days_before) continue;
      push('upcoming', 'info', `upcoming:${o.id}:${o.date}`, o.kind === 'income' ? `Cobro previsto: ${o.name}` : `Pago próximo: ${o.name}`, `${fmt(o.amount)} el ${o.date}.`);
    }
    const sts = f.safeToSpend();
    if (sts.available === 0 && sts.limitedBy === 'liquidity') push('liquidity', 'critical', `liquidity:${month}`, 'Riesgo de falta de liquidez', 'Tus pagos pendientes y reservas superan tu liquidez disponible este mes.');
  }

  if (on('categoryIncrease')) {
    const prev = [1, 2, 3].map((k) => f.month(core.shiftMonth(month, -k)));
    if (prev.every((p) => p.txCount > 0)) {
      const cur = f.month(month);
      const pace = core.spendingPace(0, month, asOf);
      for (const c of f.categories.filter((c) => c.kind === 'expense')) {
        const avg = prev.reduce((s, p) => s + (p.byCategory.get(c.id) ?? 0), 0) / 3;
        const spent = cur.byCategory.get(c.id) ?? 0;
        if (avg > 0 && pace.daysElapsed >= 10 && spent > avg * 1.3 && spent - avg > 2000)
          push('categoryIncrease', 'warning', `incr:${c.id}:${month}`, `Aumento en ${c.name}`, `Llevas ${fmt(spent)} frente a una media de ${fmt(Math.round(avg))} en los 3 meses anteriores.`);
      }
    }
  }

  if (on('goals')) {
    for (const g of await db.all('SELECT * FROM savings_goals WHERE user_id = ? AND achieved_at IS NULL', userId)) {
      if (await goalCurrent(db, f, g) >= g.target) {
        await db.run('UPDATE savings_goals SET achieved_at = ? WHERE id = ?', asOf, g.id);
        push('goals', 'success', `goal:${g.id}`, `¡Objetivo cumplido: ${g.name}!`, `Has alcanzado ${fmt(g.target)}.`);
      }
    }
  }

  if (on('subscriptions')) {
    for (const s of f.subscriptions().items) {
      if (s.priceIncrease) push('subscriptions', 'warning', `subprice:${s.key}:${s.lastDate}`, `Subida de precio: ${s.name}`, `Ha pasado de ${fmt(s.priceIncrease.from)} a ${fmt(s.priceIncrease.to)}.`);
      if (s.status === 'detected' && core.diffDays(asOf, s.nextDate) <= 3 && core.diffDays(asOf, s.nextDate) >= 0)
        push('subscriptions', 'info', `subnext:${s.key}:${s.nextDate}`, `Próximo cobro estimado: ${s.name}`, `${fmt(s.amount)} hacia el ${s.nextDate} (estimación por patrón).`);
    }
  }

  if (on('investments')) {
    for (const p of f.portfolio()) {
      const q = await db.all('SELECT price, as_of FROM market_quotes WHERE position_id = ? ORDER BY as_of DESC, id DESC LIMIT 2', p.id);
      if (q.length === 2 && q[1].price > 0) {
        const ch = q[0].price / q[1].price - 1;
        if (Math.abs(ch) >= 0.1) push('investments', 'warning', `inv:${p.id}:${q[0].as_of}`, `${p.name}: ${ch > 0 ? '+' : ''}${(ch * 100).toFixed(1)} %`, `Variación significativa respecto al precio anterior registrado.`);
      }
    }
  }
  if (pending.length) {
    const r = await db.all(`INSERT INTO notifications (user_id, type, severity, title, body, dedupe_key) VALUES
      ${pending.map(() => '(?,?,?,?,?,?)').join(',')} ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id`,
      ...pending.flatMap(([type, severity, key, title, body]) => [userId, type, severity, title, body, key]));
    created = r.length;
  }
  return created;
}

export async function goalCurrent(db: DB, f: Finance, g: Row): Promise<number> {
  if (g.account_id) {
    const a = f.balances().find((x) => x.id === g.account_id);
    return a?.baseValue ?? 0;
  }
  return (await db.get('SELECT COALESCE(SUM(amount),0) AS s FROM goal_contributions WHERE goal_id = ?', g.id))!.s;
}
