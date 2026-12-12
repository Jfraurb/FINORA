import { z } from 'zod';
import * as core from '@finora/core';
import { audit, type DB } from './db.ts';

const money = z.number().int().min(0).max(1e13);
const lvl = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);

export const answersSchema = z.object({
  economic: z.object({
    age: z.number().int().min(16).max(110), occupation: z.string().max(80), country: z.string().max(2), currency: z.enum(core.SUPPORTED_CURRENCIES as [string, ...string[]]),
    incomeSource: z.string().max(80), monthlyIncome: money, incomeType: z.enum(['fixed', 'variable', 'mixed']), additionalIncome: money,
    payFrequency: z.enum(['monthly', 'biweekly', 'weekly', 'irregular']),
  }),
  expenses: z.object(Object.fromEntries(core.EXPENSE_FIELDS.map((f) => [f, money])) as Record<core.ExpenseField, typeof money>),
  patrimony: z.object({ ...Object.fromEntries(core.PATRIMONY_FIELDS.map((f) => [f, money])) as Record<core.PatrimonyField, typeof money>, monthlyDebtPayment: money }),
  saving: z.object({ capacity: money, monthlyTarget: money, annualTarget: money, emergencyFund: money, personalGoals: z.string().max(500) }),
  investing: z.object({
    willing: z.enum(['yes', 'maybe', 'no']), amount: money, capacity: money, experience: lvl, knowledge: lvl, horizonYears: z.number().min(0).max(60),
    tolerance: lvl, lossCapacity: lvl, liquidityNeed: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  }),
  goals: z.array(z.enum(core.GOALS)).max(8),
});

const EXPENSE_CAT: Record<core.ExpenseField, { name: string; grp: core.BudgetGroup; color: string }> = {
  housing: { name: 'Vivienda', grp: 'essential', color: '#1E3A5F' },
  food: { name: 'Alimentación', grp: 'essential', color: '#2D6A4F' },
  transport: { name: 'Transporte', grp: 'essential', color: '#40916C' },
  leisure: { name: 'Ocio', grp: 'leisure', color: '#7B61FF' },
  subscriptions: { name: 'Suscripciones', grp: 'habits', color: '#B5838D' },
  shopping: { name: 'Compras', grp: 'habits', color: '#E09F3E' },
  travel: { name: 'Viajes', grp: 'leisure', color: '#3A86FF' },
  education: { name: 'Formación', grp: 'other', color: '#6C757D' },
  other: { name: 'Otros gastos', grp: 'other', color: '#8D99AE' },
};
export const INCOME_CATS = ['Nómina', 'Ingresos adicionales', 'Dividendos e intereses', 'Otros ingresos'];

export async function ensureDefaultCategories(db: DB, userId: number) {
  const rows: Array<[string, string, string, string | null]> = [
    ...Object.values(EXPENSE_CAT).map((c) => [c.name, 'expense', c.grp, c.color] as [string, string, string, string | null]),
    ['Imprevistos', 'expense', 'unexpected', '#D62828'],
    ...INCOME_CATS.map((n) => [n, 'income', 'other', null] as [string, string, string, string | null]),
  ];
  await db.run(`INSERT INTO categories (user_id, name, kind, grp, color) VALUES ${rows.map(() => '(?,?,?,?,?)').join(',')}
    ON CONFLICT (user_id, name, kind) DO NOTHING`, ...rows.flatMap(([name, kind, grp, color]) => [userId, name, kind, grp, color]));
}

/** Saves the questionnaire and propagates it to the rest of the app. Idempotent on re-submission. */
export async function applyOnboarding(db: DB, userId: number, answers: core.OnboardingAnswers, asOf = core.today()) {
  const report = core.buildReport(answers);
  const month = core.monthOf(asOf);
  return await db.tx(async () => {
    const existing = await db.get('SELECT * FROM profiles WHERE user_id = ?', userId);
    const now = new Date().toISOString();
    if (existing) {
      await db.run('UPDATE profiles SET answers_json = ?, report_json = ?, updated_at = ? WHERE user_id = ?', JSON.stringify(answers), JSON.stringify(report), now, userId);
    } else {
      await db.insert('profiles', { user_id: userId, answers_json: JSON.stringify(answers), report_json: JSON.stringify(report), completed_at: now, updated_at: now });
    }
    await db.run('UPDATE users SET base_currency = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM transactions WHERE user_id = ?)', answers.economic.currency, userId, userId);
    const cur = (await db.get('SELECT base_currency FROM users WHERE id = ?', userId))!.base_currency as string;

    await db.run(`INSERT INTO settings (user_id, emergency_months, income_variable, monthly_saving_target, monthly_income_expected) VALUES (?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET emergency_months = excluded.emergency_months, income_variable = excluded.income_variable,
      monthly_saving_target = excluded.monthly_saving_target, monthly_income_expected = excluded.monthly_income_expected`,
      userId, answers.economic.incomeType === 'fixed' ? 3 : 6, answers.economic.incomeType === 'fixed' ? 0 : 1, answers.saving.monthlyTarget,
      answers.economic.monthlyIncome + answers.economic.additionalIncome);

    await ensureDefaultCategories(db, userId);
    // Budgets: a new version effective this month; past months keep their limits.
    for (const f of core.EXPENSE_FIELDS) {
      const cat = await db.get('SELECT id FROM categories WHERE user_id = ? AND name = ? AND kind = ?', userId, EXPENSE_CAT[f].name, 'expense');
      if (!cat) continue;
      const amount = answers.expenses[f] || null;
      await db.run(`INSERT INTO budget_limits (user_id, category_id, effective_from, monthly) VALUES (?,?,?,?)
        ON CONFLICT(category_id, effective_from) DO UPDATE SET monthly = excluded.monthly`, userId, cat.id, month, amount);
    }

    if (!existing) {
      // Initial balances become opening balances: they are not income.
      const p = answers.patrimony;
      const acc = async (name: string, type: string, bal: number) => {
        if (bal <= 0 && type !== 'current') return null;
        const id = await db.insert('accounts', { user_id: userId, name, type, currency: cur, opening_balance: bal, opening_date: asOf, source: 'manual' });
        await audit(db, { userId, entity: 'account', entityId: id, action: 'create', after: { name, type, opening_balance: bal }, source: 'onboarding' });
        return id;
      };
      await acc('Cuenta principal', 'current', p.bank);
      await acc('Efectivo', 'cash', p.cash);
      const savingsId = await acc('Cuenta remunerada', 'savings', p.savingsAccount);
      await acc('Depósitos', 'deposit', p.deposits);
      const assets: Array<[number, string, core.AssetType]> = [
        [p.stocks, 'Acciones (declarado)', 'stock'], [p.etf, 'ETF (declarado)', 'etf'], [p.funds, 'Fondos (declarado)', 'fund'],
        [p.crypto, 'Criptomonedas (declarado)', 'crypto'], [p.realEstate, 'Inmuebles (declarado)', 'real_estate'], [p.otherAssets, 'Otros activos (declarado)', 'other'],
      ];
      for (const [v, name, type] of assets) {
        if (v <= 0) continue;
        const id = await db.insert('assets', { user_id: userId, name, type, currency: cur, notes: 'Valor declarado en el test inicial. Actualízalo o sustitúyelo por posiciones detalladas.' });
        await db.insert('asset_valuations', { user_id: userId, asset_id: id, date: asOf, value: v, source: 'manual' });
      }
      if (p.debts > 0) {
        const id = await db.insert('liabilities', { user_id: userId, name: 'Deudas declaradas', type: 'loan', currency: cur, monthly_payment: p.monthlyDebtPayment || null });
        await db.insert('liability_balances', { user_id: userId, liability_id: id, date: asOf, outstanding: p.debts, source: 'manual' });
      }
      if (report.emergencyTarget > 0) {
        await db.insert('savings_goals', {
          user_id: userId, name: 'Fondo de emergencia', kind: 'emergency', period: 'custom', target: report.emergencyTarget,
          account_id: savingsId, monthly_contribution: answers.saving.monthlyTarget,
        });
      }
      if (answers.saving.annualTarget > 0) {
        await db.insert('savings_goals', { user_id: userId, name: `Ahorro anual ${asOf.slice(0, 4)}`, kind: 'other', period: 'annual', target: answers.saving.annualTarget, target_date: `${asOf.slice(0, 4)}-12-31`, monthly_contribution: answers.saving.monthlyTarget });
      }
    }
    await audit(db, { userId, entity: 'profile', action: existing ? 'update' : 'create', after: report, source: 'onboarding' });
    return report;
  });
}
