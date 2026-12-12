/**
 * Initial financial test (spec §3). Answers are stored as-is and can be
 * edited later; this module derives the personalised report from them.
 * Amounts are minor units in the user's base currency.
 */

export const EXPENSE_FIELDS = ['housing', 'food', 'transport', 'leisure', 'subscriptions', 'shopping', 'travel', 'education', 'other'] as const;
export type ExpenseField = (typeof EXPENSE_FIELDS)[number];
export const EXPENSE_FIELD_LABEL: Record<ExpenseField, string> = {
  housing: 'Vivienda', food: 'Alimentación', transport: 'Transporte', leisure: 'Ocio', subscriptions: 'Suscripciones',
  shopping: 'Compras', travel: 'Viajes', education: 'Formación', other: 'Otros',
};
export const EXPENSE_FIELD_GROUP: Record<ExpenseField, 'essential' | 'leisure' | 'habits' | 'other'> = {
  housing: 'essential', food: 'essential', transport: 'essential', leisure: 'leisure', subscriptions: 'habits',
  shopping: 'habits', travel: 'leisure', education: 'other', other: 'other',
};

export const PATRIMONY_FIELDS = ['bank', 'cash', 'savingsAccount', 'deposits', 'stocks', 'etf', 'funds', 'crypto', 'realEstate', 'otherAssets', 'debts'] as const;
export type PatrimonyField = (typeof PATRIMONY_FIELDS)[number];
export const PATRIMONY_FIELD_LABEL: Record<PatrimonyField, string> = {
  bank: 'Cuentas bancarias', cash: 'Efectivo', savingsAccount: 'Cuentas remuneradas', deposits: 'Depósitos', stocks: 'Acciones',
  etf: 'ETF', funds: 'Fondos', crypto: 'Criptomonedas', realEstate: 'Inmuebles', otherAssets: 'Otros activos', debts: 'Deudas',
};

export const GOALS = ['save', 'invest', 'home', 'vehicle', 'travel', 'wealth', 'fi', 'retirement'] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABEL: Record<Goal, string> = {
  save: 'Ahorrar', invest: 'Invertir', home: 'Comprar vivienda', vehicle: 'Comprar vehículo', travel: 'Viajar',
  wealth: 'Construir patrimonio', fi: 'Independencia financiera', retirement: 'Preparar la jubilación',
};

export interface OnboardingAnswers {
  economic: {
    age: number; occupation: string; country: string; currency: string; incomeSource: string;
    monthlyIncome: number; incomeType: 'fixed' | 'variable' | 'mixed'; additionalIncome: number; payFrequency: 'monthly' | 'biweekly' | 'weekly' | 'irregular';
  };
  expenses: Record<ExpenseField, number>;
  patrimony: Record<PatrimonyField, number> & { monthlyDebtPayment: number };
  saving: { capacity: number; monthlyTarget: number; annualTarget: number; emergencyFund: number; personalGoals: string };
  investing: {
    willing: 'yes' | 'maybe' | 'no'; amount: number; capacity: number;
    experience: 0 | 1 | 2 | 3; // none, basic, intermediate, advanced
    knowledge: 0 | 1 | 2 | 3;
    horizonYears: number;
    tolerance: 0 | 1 | 2 | 3; // reaction to a 20 % drop: sell all, sell part, hold, buy more
    lossCapacity: 0 | 1 | 2 | 3; // max acceptable loss: 0 %, 10 %, 25 %, 40 %+
    liquidityNeed: 0 | 1 | 2; // high, medium, low
  };
  goals: Goal[];
}

export type RiskProfile = 'conservador' | 'moderado' | 'equilibrado' | 'dinámico';

export interface FinancialReport {
  monthlyIncome: number;
  monthlyExpenses: number;
  essentialExpenses: number;
  savingCapacity: number;
  savingsRate: number | null;
  assets: number;
  liabilities: number;
  netWorth: number;
  liquidity: number;
  liquidityMonths: number | null;
  debtRatio: number | null; // liabilities / assets
  debtToIncome: number | null; // monthly payments / income
  emergencyTarget: number;
  emergencyCovered: number; // 0..1
  investmentCapacity: number; // monthly
  riskScore: number; // 0..100 from the questionnaire
  riskProfile: RiskProfile;
  riskCappedBy: string | null; // when financial capacity limits the questionnaire profile
  profileLabel: string;
  priorityGoals: Goal[];
  notes: string[];
}

const PROFILES: RiskProfile[] = ['conservador', 'moderado', 'equilibrado', 'dinámico'];

export function buildReport(a: OnboardingAnswers): FinancialReport {
  const income = a.economic.monthlyIncome + a.economic.additionalIncome;
  const expenses = Object.values(a.expenses).reduce((s, v) => s + (v || 0), 0);
  const essential = (Object.keys(a.expenses) as ExpenseField[]).filter((k) => EXPENSE_FIELD_GROUP[k] === 'essential').reduce((s, k) => s + (a.expenses[k] || 0), 0);
  const p = a.patrimony;
  const liquidity = p.bank + p.cash + p.savingsAccount;
  const assets = liquidity + p.deposits + p.stocks + p.etf + p.funds + p.crypto + p.realEstate + p.otherAssets;
  const liabilities = p.debts;
  const savingCapacity = income - expenses;
  const variable = a.economic.incomeType !== 'fixed';
  const emergencyMonths = variable ? 6 : 3;
  const emergencyTarget = essential * emergencyMonths;
  const emergencyCurrent = liquidity;
  const emergencyCovered = emergencyTarget > 0 ? Math.min(1, emergencyCurrent / emergencyTarget) : 1;
  const notes: string[] = [];

  // Questionnaire risk score (willingness + knowledge)
  const iv = a.investing;
  const horizonPts = iv.horizonYears >= 10 ? 3 : iv.horizonYears >= 5 ? 2 : iv.horizonYears >= 2 ? 1 : 0;
  const raw = iv.experience + iv.knowledge + horizonPts + iv.tolerance + iv.lossCapacity + iv.liquidityNeed * 1.5;
  const riskScore = Math.round((raw / 18) * 100);
  let idx = riskScore >= 70 ? 3 : riskScore >= 50 ? 2 : riskScore >= 30 ? 1 : 0;

  // Financial capacity caps willingness (never the other way round).
  let cappedBy: string | null = null;
  const cap = (max: number, why: string) => { if (idx > max) { idx = max; cappedBy = why; } };
  if (savingCapacity <= 0) cap(0, 'Tu capacidad de ahorro actual no es positiva.');
  if (emergencyCovered < 0.5) cap(0, 'Tu fondo de emergencia cubre menos de la mitad del objetivo.');
  else if (emergencyCovered < 1) cap(1, 'Tu fondo de emergencia aún no está completo.');
  if (iv.horizonYears < 3) cap(1, 'Tu horizonte temporal es inferior a 3 años.');
  const dti = income > 0 ? p.monthlyDebtPayment / income : null;
  if (dti != null && dti > 0.4) cap(0, 'Tus cuotas de deuda superan el 40 % de tus ingresos.');
  if (iv.willing === 'no') cap(0, 'Has indicado que no deseas invertir.');

  // Investment capacity: what is left after building the emergency fund.
  let investmentCapacity = 0;
  if (savingCapacity > 0) {
    if (emergencyCovered >= 1) investmentCapacity = Math.round(savingCapacity * 0.8);
    else if (emergencyCovered >= 0.5) investmentCapacity = Math.round(savingCapacity * 0.3);
    if (iv.willing === 'no') investmentCapacity = 0;
  }
  if (investmentCapacity === 0 && iv.willing !== 'no') notes.push('Prioriza completar tu fondo de emergencia antes de invertir.');
  if (iv.amount > investmentCapacity && iv.amount > 0) notes.push('La cantidad que deseas invertir supera tu capacidad estimada; FINORA trabajará con la cifra prudente.');
  if (savingCapacity < 0) notes.push('Tus gastos declarados superan tus ingresos: revisa los presupuestos.');

  const order: Goal[] = [];
  if (emergencyCovered < 1 && !a.goals.includes('save')) order.push('save');
  const weight: Record<Goal, number> = { save: 1, home: 2, vehicle: 3, travel: 4, invest: 5, wealth: 6, retirement: 7, fi: 8 };
  order.push(...[...a.goals].sort((x, y) => weight[x] - weight[y]));
  const priorityGoals = [...new Set(order)];

  const rate = income > 0 ? savingCapacity / income : null;
  const profileLabel = rate == null ? 'Sin ingresos declarados'
    : rate < 0 ? 'Gasto superior a ingresos'
    : rate < 0.1 ? 'Ahorro ajustado'
    : rate < 0.2 ? 'Ahorrador moderado'
    : 'Ahorrador sólido';

  return {
    monthlyIncome: income, monthlyExpenses: expenses, essentialExpenses: essential, savingCapacity, savingsRate: rate,
    assets, liabilities, netWorth: assets - liabilities, liquidity,
    liquidityMonths: expenses > 0 ? Math.round((liquidity / expenses) * 10) / 10 : null,
    debtRatio: assets > 0 ? liabilities / assets : liabilities > 0 ? null : 0, debtToIncome: dti,
    emergencyTarget, emergencyCovered, investmentCapacity, riskScore, riskProfile: PROFILES[idx], riskCappedBy: cappedBy,
    profileLabel, priorityGoals, notes,
  };
}
