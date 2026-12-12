/**
 * DEMO ENVIRONMENT — fictitious data, clearly labelled (is_demo = 1, a banner
 * in every screen, "(demo)" sources on prices and rates). Each visitor gets an
 * isolated throwaway user that is deleted after 24 h.
 */
import { randomBytes } from 'node:crypto';
import * as core from '@finora/core';
import { DB } from './db.ts';
import { applyOnboarding } from './onboarding.ts';
import { hashPassword } from './auth.ts';

export async function seedDemo(db: DB, asOf = core.today()): Promise<number> {
  const dayAgo = new Date(Date.now() - 86400000).toISOString().slice(0, 19).replace('T', ' ');
  await db.run('DELETE FROM users WHERE is_demo = 1 AND created_at < ?', dayAgo);
  const email = `demo-${randomBytes(6).toString('hex')}@demo.finora.invalid`;
  const uid = await db.insert('users', { email, password_hash: await hashPassword(randomBytes(24).toString('hex')), name: 'Usuario Demo', is_demo: 1 });
  const start = core.addMonths(`${core.monthOf(asOf)}-01`, -6);
  const E = (eur: number) => Math.round(eur * 100);

  await applyOnboarding(db, uid, {
    economic: { age: 31, occupation: 'Ingeniera (ficticio)', country: 'ES', currency: 'EUR', incomeSource: 'Nómina', monthlyIncome: E(2400), incomeType: 'fixed', additionalIncome: E(150), payFrequency: 'monthly' },
    expenses: { housing: E(850), food: E(320), transport: E(90), leisure: E(160), subscriptions: E(45), shopping: E(120), travel: E(100), education: E(30), other: E(60) },
    patrimony: { bank: E(3200), cash: E(120), savingsAccount: E(5200), deposits: 0, stocks: 0, etf: 0, funds: E(1800), crypto: 0, realEstate: 0, otherAssets: 0, debts: E(4200), monthlyDebtPayment: E(180) },
    saving: { capacity: E(500), monthlyTarget: E(400), annualTarget: E(4800), emergencyFund: E(5200), personalGoals: 'Viaje a Japón (ficticio)' },
    investing: { willing: 'yes', amount: E(150), capacity: E(200), experience: 1, knowledge: 2, horizonYears: 15, tolerance: 2, lossCapacity: 2, liquidityNeed: 2 },
    goals: ['save', 'invest', 'travel', 'wealth'],
  }, start);

  const acc = Object.fromEntries((await db.all('SELECT id, name FROM accounts WHERE user_id = ?', uid)).map((a) => [a.name, a.id]));
  const cat = Object.fromEntries((await db.all('SELECT id, name FROM categories WHERE user_id = ?', uid)).map((c) => [c.name, c.id]));
  const broker = await db.insert('accounts', { user_id: uid, name: 'Bróker (demo)', type: 'investment', currency: 'EUR', opening_balance: 0, opening_date: start });
  const card = await db.insert('accounts', { user_id: uid, name: 'Tarjeta de crédito', type: 'credit_card', currency: 'EUR', opening_balance: 0, opening_date: start });
  const usd = await db.insert('accounts', { user_id: uid, name: 'Cuenta USD', type: 'current', currency: 'USD', opening_balance: 25000, opening_date: start });
  await db.insert('currency_rates', { user_id: uid, base: 'USD', quote: 'EUR', rate: 0.92, date: start, source: 'manual: demo (ficticio)' });

  const rand = core.rng(20260101);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const txRows: Record<string, string | number | null>[] = [];
  const tx = (date: string, kind: core.TxKind, concept: string, eur: number, o: { cat?: string; acc?: number; to?: number; method?: string } = {}) => {
    if (date > asOf) return;
    const amount = E(eur);
    txRows.push({
      user_id: uid, date, kind, concept, category_id: o.cat ? cat[o.cat] : null, amount, currency: 'EUR', base_amount: amount,
      account_id: o.acc ?? acc['Cuenta principal'], to_account_id: o.to ?? null, payment_method: o.method ?? (kind === 'expense' ? 'Tarjeta' : null), source: 'manual',
      fingerprint: core.fingerprint({ accountId: o.acc ?? acc['Cuenta principal'], date, amount, concept }), notes: 'Dato ficticio de demostración',
    });
  };
  const d = (m: string, day: number) => `${m}-${String(Math.min(day, core.daysInMonth(m))).padStart(2, '0')}`;
  for (const m of core.monthRange(core.monthOf(start), core.monthOf(asOf))) {
    tx(d(m, 1), 'income', 'Nómina Empresa Ficticia S.L.', 2400, { cat: 'Nómina', method: 'Transferencia' });
    tx(d(m, 2), 'expense', 'Alquiler vivienda', 850, { cat: 'Vivienda', method: 'Transferencia' });
    tx(d(m, 5), 'expense', 'Recibo luz', r(38, 62), { cat: 'Vivienda', method: 'Domiciliación' });
    tx(d(m, 6), 'expense', 'STREAMPLUS SUSCRIPCION', m >= core.shiftMonth(core.monthOf(asOf), -1) ? 13.99 : 12.99, { cat: 'Suscripciones', method: 'Domiciliación' });
    tx(d(m, 8), 'expense', 'GIMNASIO VITAL', 34.9, { cat: 'Suscripciones', method: 'Domiciliación' });
    tx(d(m, 12), 'expense', 'MUSICBOX PREMIUM', 10.99, { cat: 'Suscripciones', method: 'Tarjeta', acc: card });
    for (let w = 0; w < 4; w++) tx(d(m, 3 + w * 7), 'expense', ['Supermercado Sol', 'Mercado Central', 'Supermercado Sol', 'Frutería Norte'][w], r(48, 95), { cat: 'Alimentación' });
    tx(d(m, 10), 'expense', 'Abono transporte', 40, { cat: 'Transporte' });
    tx(d(m, 18), 'expense', 'Gasolinera', r(25, 55), { cat: 'Transporte' });
    tx(d(m, 14), 'expense', 'Restaurante La Plaza', r(28, 70), { cat: 'Ocio', acc: card });
    tx(d(m, 22), 'expense', 'Cine y cena', r(20, 60), { cat: 'Ocio' });
    tx(d(m, 16), 'expense', 'Tienda de ropa', r(30, 140), { cat: 'Compras', acc: card });
    tx(d(m, 25), 'transfer', 'Pago tarjeta de crédito', r(110, 160), { to: card, method: 'Transferencia' });
    tx(d(m, 3), 'saving', 'Traspaso a cuenta remunerada', 300, { to: acc['Cuenta remunerada'], method: 'Transferencia' });
    tx(d(m, 4), 'investment', 'Aportación a bróker', 150, { to: broker, method: 'Transferencia' });
    if (m.endsWith('-03') || m.endsWith('-09') || rand() < 0.15) tx(d(m, 20), 'expense', 'Reparación imprevista', r(60, 180), { cat: 'Imprevistos' });
    if (rand() < 0.4) tx(d(m, 27), 'income', 'Venta segunda mano', r(20, 90), { cat: 'Ingresos adicionales', method: 'Bizum' });
  }
  // A refund and a cross-currency transfer, to exercise the ledger rules.
  tx(d(core.shiftMonth(core.monthOf(asOf), -2), 19), 'refund', 'Devolución tienda de ropa', 39.95, { cat: 'Compras', acc: card });

  await db.insertMany('transactions', txRows);

  // Calendar
  const next = (day: number) => { let x = d(core.monthOf(asOf), day); if (x < asOf) x = d(core.shiftMonth(core.monthOf(asOf), 1), day); return x; };
  await db.insert('scheduled_payments', { user_id: uid, name: 'Alquiler vivienda', kind: 'expense', amount: E(850), account_id: acc['Cuenta principal'], category_id: cat['Vivienda'], next_date: next(2), frequency: 'monthly' });
  await db.insert('scheduled_payments', { user_id: uid, name: 'Nómina', kind: 'income', amount: E(2400), account_id: acc['Cuenta principal'], category_id: cat['Nómina'], next_date: next(1), frequency: 'monthly' });
  // Recurring examples: one already due and waiting for confirmation, one automatic.
  await db.insert('scheduled_payments', { user_id: uid, name: 'Cuota comunidad (demo)', kind: 'expense', amount: E(45), account_id: acc['Cuenta principal'], category_id: cat['Vivienda'], next_date: core.addDays(asOf, -2), frequency: 'monthly', mode: 'confirm' });
  await db.insert('scheduled_payments', { user_id: uid, name: 'Aportación mensual al ahorro', kind: 'saving', amount: E(300), account_id: acc['Cuenta principal'], to_account_id: acc['Cuenta remunerada'], next_date: d(core.shiftMonth(core.monthOf(asOf), 1), 3), frequency: 'monthly', mode: 'auto' });
  await db.insert('scheduled_payments', { user_id: uid, name: 'Seguro del coche (anual)', kind: 'expense', amount: E(380), account_id: acc['Cuenta principal'], next_date: core.addDays(asOf, 9), frequency: 'yearly' });

  // Portfolio with manual, labelled demo prices.
  const etf = await db.insert('investment_positions', { user_id: uid, name: 'ETF renta variable global (demo)', ticker: 'DEMO1', asset_class: 'etf', currency: 'EUR', account_id: broker });
  const bond = await db.insert('investment_positions', { user_id: uid, name: 'Fondo renta fija (demo)', asset_class: 'fund', currency: 'EUR', account_id: broker });
  const us = await db.insert('investment_positions', { user_id: uid, name: 'Acción EE. UU. (demo)', ticker: 'DEMO2', asset_class: 'stock', currency: 'USD' });
  let p = 100;
  for (const m of core.monthRange(core.monthOf(start), core.monthOf(asOf))) {
    const date = d(m, 5); if (date > asOf) break;
    p *= 1 + r(-0.03, 0.045);
    await db.insert('investment_transactions', { user_id: uid, position_id: etf, date, type: 'buy', units: Math.round((100 / p) * 1e4) / 1e4, price: Math.round(p * 100) / 100, fee: 0, fx_rate: 1 });
    await db.insert('investment_transactions', { user_id: uid, position_id: bond, date, type: 'buy', units: Math.round((48 / 10.2) * 1e4) / 1e4, price: 10.2, fee: 0, fx_rate: 1 });
  }
  await db.insert('investment_transactions', { user_id: uid, position_id: us, date: start, type: 'buy', units: 6, price: 150, fee: 1, fx_rate: 0.92 });
  await db.insert('investment_transactions', { user_id: uid, position_id: us, date: core.addDays(asOf, -40), type: 'dividend', units: 0, price: 0, fee: 0, fx_rate: 0.92, amount: 4.2, withholding: 0.63 });
  const q = (pos: number, price: number, cur: string) => db.insert('market_quotes', { user_id: uid, position_id: pos, price, currency: cur, as_of: `${asOf}T09:00:00`, timezone: 'Europe/Madrid', source: 'manual: demo (ficticio)', status: 'manual' });
  await q(etf, Math.round(p * 1.01 * 100) / 100, 'EUR'); await q(bond, 10.31, 'EUR'); await q(us, 163.4, 'USD');
  await db.run("UPDATE assets SET name = 'Fondos (declarado, demo)' WHERE user_id = ?", uid);
  await db.insert('wealth_goals', { user_id: uid, name: 'Alcanzar 25.000 € de patrimonio', measure: 'net_worth', target: E(25000), target_date: core.addMonths(asOf, 24) });
  await db.insert('savings_goals', { user_id: uid, name: 'Viaje (demo)', kind: 'travel', target: E(2500), target_date: core.addMonths(asOf, 8), monthly_contribution: E(150) });
  await db.run(`UPDATE settings SET min_balance = ? WHERE user_id = ?`, E(300), uid);
  return uid;
}
