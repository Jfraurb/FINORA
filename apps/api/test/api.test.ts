import { describe, it, expect, beforeAll } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { FastifyInstance } from 'fastify';

const TODAY = '2026-03-20';
let app: FastifyInstance;

beforeAll(async () => {
  // TEST_DATABASE_URL runs the suite against a real Postgres server (wiped first);
  // otherwise it uses embedded Postgres in memory.
  const url = process.env.TEST_DATABASE_URL;
  if (url) {
    const pg = (await import('pg')).default;
    const c = new pg.Client({ connectionString: url });
    await c.connect(); await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await c.end();
  }
  ({ app } = await buildApp(url ? { databaseUrl: url, today: () => TODAY } : { dbPath: ':memory:', today: () => TODAY }));
  await app.ready();
});

class Client {
  cookie = '';
  async req(method: string, url: string, body?: unknown, extra: Record<string, string> = {}) {
    const res = await app.inject({
      method: method as any, url, payload: body as any,
      headers: { cookie: this.cookie, 'x-finora-request': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extra },
    });
    const set = res.headers['set-cookie'];
    if (set) this.cookie = (Array.isArray(set) ? set[0] : set).split(';')[0];
    let json: any = null;
    try { json = res.json(); } catch { /* binary */ }
    return { status: res.statusCode, json, raw: res };
  }
  get = (u: string) => this.req('GET', u);
  post = (u: string, b: unknown = {}) => this.req('POST', u, b);
  put = (u: string, b: unknown) => this.req('PUT', u, b);
  del = (u: string, b?: unknown) => this.req('DELETE', u, b);
}

const E = (x: number) => Math.round(x * 100);
const answers = {
  economic: { age: 30, occupation: 'Empleado', country: 'ES', currency: 'EUR', incomeSource: 'Nómina', monthlyIncome: E(2000), incomeType: 'fixed', additionalIncome: 0, payFrequency: 'monthly' },
  expenses: { housing: E(700), food: E(300), transport: E(100), leisure: E(100), subscriptions: E(30), shopping: E(100), travel: 0, education: 0, other: E(50) },
  patrimony: { bank: E(1000), cash: 0, savingsAccount: E(3000), deposits: 0, stocks: 0, etf: E(2000), funds: 0, crypto: 0, realEstate: 0, otherAssets: 0, debts: E(500), monthlyDebtPayment: E(50) },
  saving: { capacity: E(400), monthlyTarget: E(300), annualTarget: 0, emergencyFund: E(3000), personalGoals: '' },
  investing: { willing: 'yes', amount: E(100), capacity: E(150), experience: 1, knowledge: 1, horizonYears: 10, tolerance: 2, lossCapacity: 1, liquidityNeed: 2 },
  goals: ['save', 'invest'],
};

async function newUser(email: string) {
  const c = new Client();
  const r = await c.post('/api/auth/register', { email, password: 'contraseña123', name: 'Test' });
  expect(r.status).toBe(200);
  return c;
}

describe('auth & security', () => {
  it('rejects weak passwords and requires authentication', async () => {
    const c = new Client();
    expect((await c.post('/api/auth/register', { email: 'weak@x.es', password: 'corta' })).status).toBe(400);
    expect((await c.get('/api/dashboard')).status).toBe(401);
  });
  it('blocks state-changing requests without the CSRF header', async () => {
    const c = await newUser('csrf@x.es');
    const r = await c.req('POST', '/api/accounts', { name: 'X', type: 'current' }, { 'x-finora-request': '' });
    expect(r.status).toBe(403);
  });
  it('logs in and out', async () => {
    await newUser('login@x.es');
    const c = new Client();
    expect((await c.post('/api/auth/login', { email: 'login@x.es', password: 'mal' })).status).toBe(401);
    expect((await c.post('/api/auth/login', { email: 'LOGIN@x.es', password: 'contraseña123' })).status).toBe(200);
    expect((await c.get('/api/auth/me')).json.user.email).toBe('login@x.es');
    await c.post('/api/auth/logout');
    expect((await c.get('/api/accounts')).status).toBe(401);
  });
  it('isolates data between users', async () => {
    const a = await newUser('a@x.es');
    const b = await newUser('b@x.es');
    const acc = (await a.post('/api/accounts', { name: 'Privada', type: 'current', openingBalance: 100 })).json.id;
    const tx = (await a.post('/api/transactions', { date: TODAY, kind: 'expense', concept: 'Secreto', amount: 5, accountId: acc })).json.id;
    expect((await b.get('/api/accounts')).json.accounts).toHaveLength(0);
    expect((await b.get('/api/transactions')).json.transactions).toHaveLength(0);
    expect((await b.put(`/api/transactions/${tx}`, { date: TODAY, kind: 'expense', concept: 'Hack', amount: 1 })).status).toBe(404);
    expect((await b.del(`/api/transactions/${tx}`)).status).toBe(404);
    expect((await b.post('/api/transactions', { date: TODAY, kind: 'expense', concept: 'X', amount: 1, accountId: acc })).status).toBe(404);
  });
});

describe('onboarding feeds the app', () => {
  it('creates profile, accounts, budgets, assets, debts and goals', async () => {
    const c = await newUser('onb@x.es');
    const r = await c.put('/api/profile', answers);
    expect(r.status).toBe(200);
    expect(r.json.report.savingCapacity).toBe(E(620));
    const accounts = (await c.get('/api/accounts')).json.accounts;
    expect(accounts.map((a: any) => a.name)).toEqual(['Cuenta principal', 'Cuenta remunerada']);
    const w = (await c.get('/api/wealth')).json;
    expect(w.netWorth).toBe(E(1000 + 3000 + 2000 - 500));
    const budget = (await c.get('/api/budget')).json;
    expect(budget.totalBudget).toBe(E(1380));
    const goals = (await c.get('/api/goals')).json;
    expect(goals.savings.find((g: any) => g.kind === 'emergency').target).toBe(E(1100 * 3));
    // Re-submitting does not duplicate accounts.
    await c.put('/api/profile', { ...answers, expenses: { ...answers.expenses, housing: E(750) } });
    expect((await c.get('/api/accounts')).json.accounts).toHaveLength(2);
    expect((await c.get('/api/budget')).json.totalBudget).toBe(E(1430));
  });
});

describe('movements, balances and budgets', () => {
  let c: Client, main: number, sav: number, food: number;
  beforeAll(async () => {
    c = await newUser('mov@x.es');
    await c.put('/api/profile', answers);
    const accs = (await c.get('/api/accounts')).json.accounts;
    main = accs.find((a: any) => a.name === 'Cuenta principal').id;
    sav = accs.find((a: any) => a.name === 'Cuenta remunerada').id;
    food = (await c.get('/api/categories')).json.categories.find((x: any) => x.name === 'Alimentación').id;
  });

  it('transfers and savings do not count as income or expense', async () => {
    const salary = (await c.get('/api/categories')).json.categories.find((x: any) => x.name === 'Nómina').id;
    expect((await c.post('/api/transactions', { date: '2026-03-01', kind: 'income', concept: 'Nómina', amount: '2.000,00', accountId: main, categoryId: salary })).status).toBe(200);
    expect((await c.post('/api/transactions', { date: '2026-03-03', kind: 'expense', concept: 'Supermercado', amount: 100, accountId: main, categoryId: food })).status).toBe(200);
    expect((await c.post('/api/transactions', { date: '2026-03-04', kind: 'saving', concept: 'A la remunerada', amount: 300, accountId: main, toAccountId: sav })).status).toBe(200);
    expect((await c.post('/api/transactions', { date: '2026-03-05', kind: 'transfer', concept: 'Movimiento interno', amount: 50, accountId: sav, toAccountId: main })).status).toBe(200);
    const d = (await c.get('/api/dashboard?month=2026-03')).json;
    expect(d.kpis.income).toBe(E(2000));
    expect(d.kpis.expenses).toBe(E(100));
    expect(d.kpis.savingContrib).toBe(E(300));
    expect(d.kpis.realSaving).toBe(E(1900));
    const accs = (await c.get('/api/accounts')).json.accounts;
    expect(accs.find((a: any) => a.id === main).balance).toBe(E(1000 + 2000 - 100 - 300 + 50));
    expect(accs.find((a: any) => a.id === sav).balance).toBe(E(3000 + 300 - 50));
  });

  it('rejects categories that do not match the movement type', async () => {
    const r = await c.post('/api/transactions', { date: TODAY, kind: 'income', concept: 'X', amount: 1, accountId: main, categoryId: food });
    expect(r.status).toBe(400);
    expect((await c.post('/api/transactions', { date: TODAY, kind: 'transfer', concept: 'X', amount: 1, accountId: main })).status).toBe(400);
  });

  it('detects probable duplicates and allows forcing', async () => {
    const body = { date: '2026-03-03', kind: 'expense', concept: 'SUPERMERCADO 1234', amount: 100, accountId: main, categoryId: food };
    const r = await c.post('/api/transactions', body);
    expect(r.status).toBe(409);
    expect(r.json.duplicates).toHaveLength(1);
    expect((await c.post('/api/transactions', { ...body, force: true })).status).toBe(200);
  });

  it('raises 80/90/100 % budget alerts once each', async () => {
    // Food budget 300 €; already 200 spent (100 + forced duplicate).
    await c.post('/api/transactions', { date: '2026-03-10', kind: 'expense', concept: 'Mercado', amount: 45, accountId: main, categoryId: food });
    let n = (await c.get('/api/notifications')).json.notifications.filter((x: any) => x.dedupe_key.startsWith('budget:' + food));
    expect(n.map((x: any) => x.dedupe_key)).toEqual([`budget:${food}:2026-03:80`]);
    await c.post('/api/transactions', { date: '2026-03-11', kind: 'expense', concept: 'Frutería', amount: 60, accountId: main, categoryId: food });
    n = (await c.get('/api/notifications')).json.notifications.filter((x: any) => x.dedupe_key.startsWith('budget:' + food));
    // Jumping from 80 % to over 100 % raises only the 100 % alert (no noise).
    expect(n.map((x: any) => x.dedupe_key).sort()).toEqual([`budget:${food}:2026-03:100`, `budget:${food}:2026-03:80`]);
    await c.get('/api/notifications');
    expect((await c.get('/api/notifications')).json.notifications.filter((x: any) => x.dedupe_key.startsWith('budget:' + food))).toHaveLength(2);
  });

  it('keeps past budgets when a future budget changes', async () => {
    await c.put(`/api/budget/${food}`, { monthly: 500, effectiveFrom: '2026-04' });
    expect((await c.get('/api/budget?month=2026-03')).json.lines.find((l: any) => l.categoryId === food).budget).toBe(E(300));
    expect((await c.get('/api/budget?month=2026-04')).json.lines.find((l: any) => l.categoryId === food).budget).toBe(E(500));
  });

  it('records an audit trail with before/after values', async () => {
    const tx = (await c.get('/api/transactions?q=Frutería')).json.transactions[0];
    await c.put(`/api/transactions/${tx.id}`, { date: tx.date, kind: 'expense', concept: 'Frutería Norte', amount: 61, accountId: main, categoryId: food });
    const log = (await c.get('/api/audit?entity=transaction')).json.logs[0];
    expect(log.action).toBe('update');
    expect(JSON.parse(log.before_json).amount).toBe(E(60));
    expect(JSON.parse(log.after_json).amount).toBe(E(61));
  });

  it('reconciles balances with an explicit adjustment', async () => {
    const r = (await c.post(`/api/accounts/${main}/reconcile`, { balance: 2000, adjust: false })).json;
    expect(r.diff).toBe(E(2000) - r.computed);
    const adj = (await c.post(`/api/accounts/${main}/reconcile`, { balance: 2000, adjust: true })).json;
    expect(adj.adjusted).toBe(true);
    expect((await c.get('/api/accounts')).json.accounts.find((a: any) => a.id === main).balance).toBe(E(2000));
  });
});

describe('multi-currency', () => {
  it('requires a recorded or explicit exchange rate and never invents one', async () => {
    const c = await newUser('fx@x.es');
    const usd = (await c.post('/api/accounts', { name: 'USD', type: 'current', currency: 'USD', openingBalance: 1000, openingDate: '2026-01-01' })).json.id;
    const eur = (await c.post('/api/accounts', { name: 'EUR', type: 'current', openingBalance: 0, openingDate: '2026-01-01' })).json.id;
    let w = (await c.get('/api/wealth')).json;
    expect(w.unvalued).toEqual(['USD']);
    const r = await c.post('/api/transactions', { date: '2026-03-01', kind: 'expense', concept: 'Hotel NY', amount: 100, accountId: usd });
    expect(r.status).toBe(400);
    expect(r.json.needFx).toBe(true);
    expect((await c.post('/api/transactions', { date: '2026-03-01', kind: 'expense', concept: 'Hotel NY', amount: 100, accountId: usd, fxRate: 0.9 })).status).toBe(200);
    await c.post('/api/fx', { base: 'EUR', quote: 'USD', rate: 1.25, date: '2026-02-01' });
    w = (await c.get('/api/wealth')).json;
    expect(w.unvalued).toEqual([]);
    expect(w.accounts.find((a: any) => a.id === usd).baseValue).toBe(E(900 / 1.25)); // inverse rate used, 900 USD left
    // Cross-currency transfer needs the amount actually credited by the bank.
    const t = await c.post('/api/transactions', { date: '2026-03-02', kind: 'transfer', concept: 'Cambio', amount: 100, accountId: usd, toAccountId: eur });
    expect(t.json.needToAmount).toBe(true);
    expect((await c.post('/api/transactions', { date: '2026-03-02', kind: 'transfer', concept: 'Cambio', amount: 100, accountId: usd, toAccountId: eur, toAmount: 78.5 })).status).toBe(200);
    const accs = (await c.get('/api/accounts')).json.accounts;
    expect(accs.find((a: any) => a.id === eur).balance).toBe(E(78.5));
    const d = (await c.get('/api/dashboard?month=2026-03')).json;
    expect(d.kpis.expenses).toBe(E(90)); // 100 USD @0.9 recorded at entry
    expect(d.kpis.income).toBe(0); // transfer is not income
  });
});

describe('calendar & safe-to-spend', () => {
  it('does not subtract a scheduled payment twice once it is registered', async () => {
    const c = await newUser('sts@x.es');
    const acc = (await c.post('/api/accounts', { name: 'Principal', type: 'current', openingBalance: 1000, openingDate: '2026-01-01' })).json.id;
    await c.post('/api/calendar', { name: 'Gimnasio', kind: 'expense', amount: 40, accountId: acc, nextDate: '2026-03-25', frequency: 'monthly' });
    let s = (await c.get('/api/safe-to-spend')).json;
    expect(s.available).toBe(E(960));
    await c.post('/api/transactions', { date: '2026-03-24', kind: 'expense', concept: 'Gimnasio', amount: 40, accountId: acc });
    s = (await c.get('/api/safe-to-spend')).json;
    expect(s.available).toBe(E(960)); // balance −40, pending −0
    expect(s.daysLeft).toBe(12);
  });
});

describe('import / export / reports', () => {
  it('previews, de-duplicates and commits a CSV, and can undo it', async () => {
    const c = await newUser('imp@x.es');
    await c.put('/api/profile', answers);
    const acc = (await c.get('/api/accounts')).json.accounts[0].id;
    const csv = 'Fecha;Concepto;Importe;Categoría\n01/03/2026;Nómina;2000,00;Nómina\n02/03/2026;Supermercado Sol;-54,20;Alimentación\n02/03/2026;Supermercado Sol;-54,20;Alimentación\nmal;x;1;\n';
    const boundary = '----finora';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="accountId"\r\n\r\n${acc}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="banco.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`;
    const res = await app.inject({ method: 'POST', url: '/api/import/preview', payload, headers: { cookie: c.cookie, 'x-finora-request': '1', 'content-type': `multipart/form-data; boundary=${boundary}` } });
    const prev = res.json();
    expect(res.statusCode).toBe(200);
    expect(prev.rows).toHaveLength(3);
    expect(prev.errors).toHaveLength(1);
    expect(prev.rows[2].duplicate).toBe(true);
    expect(prev.rows[1].categoryId).not.toBeNull();
    const rows = prev.rows.map((r: any) => ({ ...r, include: !r.duplicate }));
    const commit = (await c.post('/api/import/commit', { filename: 'banco.csv', accountId: acc, rows, errors: 1 })).json;
    expect(commit).toMatchObject({ imported: 2, duplicates: 1 });
    // Re-importing the same file imports nothing.
    const again = (await c.post('/api/import/commit', { filename: 'banco.csv', accountId: acc, rows: rows.map((r: any) => ({ ...r, include: true })) })).json;
    expect(again.imported).toBe(0);
    const txs = (await c.get('/api/transactions?source=import')).json.transactions;
    expect(txs).toHaveLength(2);
    const csvOut = await c.get('/api/export/transactions?format=csv');
    expect(csvOut.raw.body).toContain('Supermercado Sol');
    const xlsx = await c.get('/api/export/transactions?format=xlsx');
    expect(xlsx.raw.rawPayload.subarray(0, 2).toString()).toBe('PK');
    const rep = (await c.get('/api/reports?period=month&key=2026-03')).json;
    expect(rep.totals.income).toBe(E(2000));
    const pdf = await c.get('/api/reports/export?period=quarter&key=2026-Q1&format=pdf');
    expect(pdf.raw.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    expect((await c.del(`/api/import/batches/${commit.batch}`)).json.deleted).toBe(2);
  });
});

describe('portfolio & tax', () => {
  it('values positions, blocks overselling and reports FIFO gains', async () => {
    const c = await newUser('inv@x.es');
    const pid = (await c.post('/api/portfolio/positions', { name: 'ETF Mundo', isin: 'IE00B4L5Y983', assetClass: 'etf', currency: 'EUR' })).json.id;
    await c.post(`/api/portfolio/positions/${pid}/transactions`, { date: '2025-01-10', type: 'buy', units: 10, price: 100, fee: 2 });
    await c.post(`/api/portfolio/positions/${pid}/transactions`, { date: '2025-06-10', type: 'buy', units: 10, price: 80, fee: 2 });
    expect((await c.post(`/api/portfolio/positions/${pid}/transactions`, { date: '2026-02-01', type: 'sell', units: 25, price: 90 })).status).toBe(400);
    expect((await c.post(`/api/portfolio/positions/${pid}/transactions`, { date: '2026-02-01', type: 'sell', units: 10, price: 90, fee: 1 })).status).toBe(200);
    let p = (await c.get('/api/portfolio')).json;
    expect(p.positions[0].valuedAtCost).toBe(true);
    await c.post(`/api/portfolio/positions/${pid}/price`, { price: 95, asOf: '2026-03-19T17:30' });
    p = (await c.get('/api/portfolio')).json;
    expect(p.positions[0].quote.status).toBe('manual');
    expect(p.positions[0].valuation.marketValueBase).toBe(950);
    const tax = (await c.get('/api/tax?year=2026')).json;
    expect(tax.sales[0].gainBase).toBe(899 - 1002); // FIFO: first lot (1002 cost) sold for 899 net
    expect(tax.estimate.grossTax).toBe(0);
    expect(tax.disclaimer).toMatch(/no es una liquidación oficial/i);
  });
});

describe('health, AI, life, invest', () => {
  it('reports incomplete health instead of inventing a score', async () => {
    const c = await newUser('health@x.es');
    const h = (await c.get('/api/health')).json;
    expect(h.complete).toBe(false);
    expect(h.total).toBeNull();
  });
  it('answers questions from real data without an AI key', async () => {
    const c = await newUser('ai@x.es');
    await c.put('/api/profile', answers);
    const r = (await c.post('/api/ai/ask', { question: '¿Cuánto patrimonio tengo?' })).json;
    expect(r.engine).toBe('rules');
    expect(r.answer).toContain('5.500,00');
  });
  it('evaluates purchases and recommends not investing without emergency fund', async () => {
    const c = await newUser('life@x.es');
    await c.put('/api/profile', { ...answers, patrimony: { ...answers.patrimony, bank: E(500), savingsAccount: 0 } });
    const life = (await c.post('/api/life/evaluate', { price: 1200 })).json;
    expect(life.verdict).toBe('no recomendable');
    const plan = (await c.post('/api/invest/plan', { monthly: 200 })).json;
    expect(plan.investNow).toBe(false);
  });
});

describe('demo & GDPR', () => {
  it('creates an isolated, labelled demo user', async () => {
    const c = new Client();
    expect((await c.post('/api/demo/start')).status).toBe(200);
    const me = (await c.get('/api/auth/me')).json.user;
    expect(me.is_demo).toBe(true);
    const d = (await c.get('/api/dashboard')).json;
    expect(d.kpis.income).toBeGreaterThan(0);
    const subs = (await c.get('/api/subscriptions')).json.items;
    expect(subs.some((s: any) => s.priceIncrease)).toBe(true);
    const h = (await c.get('/api/health')).json;
    expect(h.complete).toBe(true);
  });
  it('exports everything and deletes the account', async () => {
    const c = await newUser('gdpr@x.es');
    await c.put('/api/profile', answers);
    const exp = (await c.get('/api/me/export')).json;
    expect(exp.accounts.length).toBeGreaterThan(0);
    expect(JSON.stringify(exp)).not.toContain('password_hash');
    expect((await c.del('/api/me', { password: 'contraseña123', confirm: 'ELIMINAR' })).status).toBe(200);
    expect((await c.get('/api/accounts')).status).toBe(401);
  });
});

describe('recurring movements', () => {
  it('asks for confirmation oldest-first, registers once and can skip', async () => {
    const c = await newUser('rec@x.es');
    const acc = (await c.post('/api/accounts', { name: 'Principal', type: 'current', openingBalance: 1000, openingDate: '2025-12-01' })).json.id;
    const cat = (await c.post('/api/categories', { name: 'Deporte', kind: 'expense', group: 'other' })).json.id;
    expect(cat).toBeGreaterThan(0);
    const sid = (await c.post('/api/calendar', { name: 'Gimnasio', kind: 'expense', amount: '30', accountId: acc, categoryId: cat, nextDate: '2026-01-15', frequency: 'monthly', mode: 'confirm' })).json.id;
    let due = (await c.get('/api/recurring')).json.due;
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ scheduledId: sid, date: '2026-01-15', more: 2, amount: 3000 });
    // Not the oldest: rejected (only the shown occurrence can be confirmed).
    expect((await c.post(`/api/recurring/${sid}/confirm`, { date: '2026-02-15' })).status).toBe(409);
    expect((await c.post(`/api/recurring/${sid}/confirm`, { date: '2026-01-15', amount: '32,50' })).status).toBe(200);
    expect((await c.post(`/api/recurring/${sid}/confirm`, { date: '2026-01-15' })).status).toBe(409);
    const txs = (await c.get('/api/transactions')).json.transactions;
    expect(txs.filter((t: any) => t.concept === 'Gimnasio')).toHaveLength(1);
    expect(txs[0]).toMatchObject({ amount: 3250, categoryId: cat, accountId: acc, scheduledPaymentId: sid });
    due = (await c.get('/api/recurring')).json.due;
    expect(due[0]).toMatchObject({ date: '2026-02-15', more: 1 });
    expect((await c.post(`/api/recurring/${sid}/skip`, { date: '2026-02-15' })).status).toBe(200);
    due = (await c.get('/api/recurring')).json.due;
    expect(due[0]).toMatchObject({ date: '2026-03-15', more: 0 });
    // A movement already registered by other means (import, manual) is recognised.
    await c.post('/api/transactions', { date: '2026-03-16', kind: 'expense', concept: 'GYM CUOTA', amount: 30, accountId: acc, categoryId: cat });
    expect((await c.get('/api/recurring')).json.due).toHaveLength(0);
  });

  it('registers automatic items once, with a notification, and leaves non-base currencies for review', async () => {
    const c = await newUser('auto@x.es');
    const acc = (await c.post('/api/accounts', { name: 'Principal', type: 'current', openingBalance: 1000, openingDate: '2025-12-01' })).json.id;
    const sav = (await c.post('/api/accounts', { name: 'Ahorro', type: 'savings', openingDate: '2025-12-01' })).json.id;
    const usd = (await c.post('/api/accounts', { name: 'USD', type: 'current', currency: 'USD', openingDate: '2025-12-01' })).json.id;
    expect((await c.post('/api/calendar', { name: 'Ahorro mensual', kind: 'saving', amount: 100, accountId: acc, toAccountId: acc, nextDate: '2026-02-01', frequency: 'monthly', mode: 'auto' })).status).toBe(400);
    expect((await c.post('/api/calendar', { name: 'Ahorro mensual', kind: 'saving', amount: 100, accountId: acc, toAccountId: sav, nextDate: '2026-02-01', frequency: 'monthly', mode: 'auto' })).status).toBe(200);
    await c.post('/api/calendar', { name: 'Pago en dólares', kind: 'expense', amount: 10, accountId: usd, nextDate: '2026-03-01', frequency: 'once', mode: 'auto' });
    const [r1, r2] = await Promise.all([c.get('/api/recurring'), c.get('/api/dashboard')]);
    expect(r1.status).toBe(200); expect(r2.status).toBe(200);
    await c.get('/api/recurring');
    const txs = (await c.get('/api/transactions')).json.transactions.filter((t: any) => t.concept === 'Ahorro mensual');
    expect(txs.map((t: any) => t.date).sort()).toEqual(['2026-02-01', '2026-03-01']);
    expect(txs[0]).toMatchObject({ kind: 'saving', accountId: acc, toAccountId: sav, source: 'recurring' });
    const accounts = (await c.get('/api/accounts')).json.accounts;
    expect(accounts.find((a: any) => a.id === sav).balance).toBe(20000);
    const due = (await c.get('/api/recurring')).json.due;
    expect(due).toHaveLength(1);
    expect(due[0].name).toBe('Pago en dólares');
    expect(due[0].needsForm).toMatch(/USD/);
    const notes = (await c.get('/api/notifications')).json.notifications.filter((n: any) => n.type === 'recurring');
    expect(notes).toHaveLength(2);
  });
});

describe('account recovery', () => {
  it('resets the password with the one-time recovery code and rotates it', async () => {
    const c = new Client();
    const r = await c.post('/api/auth/register', { email: 'Olvido@X.es', password: 'contraseña123' });
    const code: string = r.json.recoveryCode;
    expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);
    expect((await c.get('/api/auth/me')).json.user.has_recovery).toBe(true);
    const other = new Client();
    expect((await other.post('/api/auth/recover', { email: 'olvido@x.es', code: 'AAAA-BBBB-CCCC-DDDD-EEEE', password: 'nueva12345a' })).status).toBe(400);
    const ok = await other.post('/api/auth/recover', { email: 'OLVIDO@x.es', code: code.toLowerCase().replace(/-/g, ' '), password: 'nueva12345a' });
    expect(ok.status).toBe(200);
    expect(ok.json.recoveryCode).not.toBe(code);
    expect((await other.get('/api/accounts')).status).toBe(200);
    expect((await c.get('/api/accounts')).status).toBe(401); // old sessions signed out
    // The used code no longer works; the old password neither.
    expect((await new Client().post('/api/auth/recover', { email: 'olvido@x.es', code, password: 'otra123456a' })).status).toBe(400);
    expect((await new Client().post('/api/auth/login', { email: 'olvido@x.es', password: 'contraseña123' })).status).toBe(401);
    expect((await new Client().post('/api/auth/login', { email: 'olvido@x.es', password: 'nueva12345a' })).status).toBe(200);
    // Regenerating requires the password.
    expect((await other.post('/api/me/recovery-code', { password: 'mal' })).status).toBe(400);
    const regen = await other.post('/api/me/recovery-code', { password: 'nueva12345a' });
    expect(regen.json.recoveryCode).toMatch(/^[A-Z2-9-]{24}$/);
  });

  it('throttles recovery attempts', async () => {
    await newUser('fuerza@x.es');
    const c = new Client();
    for (let i = 0; i < 8; i++) await c.post('/api/auth/recover', { email: 'fuerza@x.es', code: 'X', password: 'nueva12345a' });
    expect((await c.post('/api/auth/recover', { email: 'fuerza@x.es', code: 'X', password: 'nueva12345a' })).status).toBe(429);
  });

  it('keeps email reset off without a provider, and works with one', async () => {
    expect((await new Client().get('/api/auth/me')).json.emailRecovery).toBe(false);
    expect((await new Client().post('/api/auth/forgot', { email: 'a@x.es' })).status).toBe(404);

    const sent: Array<{ to: string; text: string }> = [];
    const { app: mailApp } = await buildApp({ dbPath: ':memory:', today: () => TODAY, mail: { appUrl: 'https://finora.example', mailer: { send: async (m) => { sent.push(m); } } } });
    const call = (url: string, body: unknown) => mailApp.inject({ method: 'POST', url, payload: body as any, headers: { 'x-finora-request': '1', 'content-type': 'application/json' } });
    await call('/api/auth/register', { email: 'mail@x.es', password: 'contraseña123' });
    const unknown = await call('/api/auth/forgot', { email: 'nadie@x.es' });
    const known = await call('/api/auth/forgot', { email: 'MAIL@x.es' });
    expect(unknown.json()).toEqual(known.json()); // never reveals whether the email exists
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('mail@x.es');
    const token = sent[0].text.match(/reset=([\w-]+)/)![1];
    expect(sent[0].text).toContain('https://finora.example/?reset=');
    expect((await call('/api/auth/reset', { token, password: 'corta' })).statusCode).toBe(400);
    expect((await call('/api/auth/reset', { token, password: 'nuevaclave123' })).statusCode).toBe(200);
    expect((await call('/api/auth/reset', { token, password: 'otraclave123' })).statusCode).toBe(400); // single use
    expect((await call('/api/auth/login', { email: 'mail@x.es', password: 'nuevaclave123' })).statusCode).toBe(200);
    await mailApp.close();
  });
});

describe('password change', () => {
  it('keeps the current session and closes the others', async () => {
    const a = await newUser('cambio@x.es');
    const b = new Client();
    await b.post('/api/auth/login', { email: 'cambio@x.es', password: 'contraseña123' });
    expect((await a.post('/api/me/password', { current: 'contraseña123', next: 'otraclave1234' })).status).toBe(200);
    expect((await a.get('/api/accounts')).status).toBe(200);
    expect((await b.get('/api/accounts')).status).toBe(401);
  });
});
