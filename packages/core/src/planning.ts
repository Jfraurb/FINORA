/**
 * Safe-to-spend, goals and purchase decisions (spec §8, §14, §23, §27).
 */
import { daysInMonth, diffDays, monthOf, type ISODate } from './dates.ts';
import { requiredMonthly, monthsToTarget } from './simulators.ts';

export interface SafeToSpendInput {
  asOf: ISODate;
  liquid: number; // current liquid balances (minor)
  /** Scheduled payments still pending until month end, NOT yet registered as transactions. */
  pendingPayments: number;
  /** Planned savings/investment contributions for this month still to be made. */
  pendingContributions: number;
  /** Minimum balance / reserve that must not be touched. */
  reserve: number;
  /** Expected income still to arrive this month (only counted if the user opts in). */
  expectedIncome?: number;
  /** Remaining variable budget this month, if budgets exist. */
  remainingBudget?: number | null;
}

export interface SafeToSpend {
  available: number; // for the rest of the month
  daily: number;
  weekly: number;
  daysLeft: number;
  limitedBy: 'liquidity' | 'budget';
  breakdown: Array<{ label: string; amount: number }>;
}

/**
 * Money that can be spent without touching reserves, pending payments or goals.
 * Each pending item is subtracted once; already-registered payments are already
 * reflected in `liquid` and must not be included in `pendingPayments`.
 */
export function safeToSpend(i: SafeToSpendInput): SafeToSpend {
  const dim = daysInMonth(monthOf(i.asOf));
  const daysLeft = dim - Number(i.asOf.slice(8, 10)) + 1; // today included
  const byLiquidity = i.liquid + (i.expectedIncome ?? 0) - i.pendingPayments - i.pendingContributions - i.reserve;
  let available = Math.max(0, byLiquidity);
  let limitedBy: SafeToSpend['limitedBy'] = 'liquidity';
  if (i.remainingBudget != null && i.remainingBudget < available) {
    available = Math.max(0, i.remainingBudget);
    limitedBy = 'budget';
  }
  const daily = Math.floor(available / daysLeft);
  const breakdown = [
    { label: 'Liquidez actual', amount: i.liquid },
    ...(i.expectedIncome ? [{ label: 'Ingresos previstos', amount: i.expectedIncome }] : []),
    { label: 'Pagos pendientes', amount: -i.pendingPayments },
    { label: 'Aportaciones planificadas', amount: -i.pendingContributions },
    { label: 'Reserva mínima', amount: -i.reserve },
  ];
  return { available, daily, weekly: Math.min(available, daily * 7), daysLeft, limitedBy, breakdown };
}

export interface GoalProgress {
  target: number;
  current: number;
  gap: number;
  pct: number;
  requiredMonthly: number | null; // to meet target date
  estimatedDate: ISODate | null; // at current monthly pace
  monthsLeft: number | null;
  onTrack: boolean | null;
}

export function goalProgress(p: { target: number; current: number; targetDate?: ISODate | null; monthlyContribution?: number; asOf: ISODate; annualReturn?: number }): GoalProgress {
  const gap = Math.max(0, p.target - p.current);
  const pct = p.target > 0 ? Math.min(1, Math.max(0, p.current / p.target)) : 0;
  let monthsLeft: number | null = null, req: number | null = null;
  if (p.targetDate) {
    monthsLeft = Math.max(0, Math.round(diffDays(p.asOf, p.targetDate) / 30.44));
    req = Math.round(requiredMonthly(p.current, p.target, monthsLeft, p.annualReturn ?? 0));
  }
  let estimatedDate: ISODate | null = null;
  if (gap === 0) estimatedDate = p.asOf;
  else if (p.monthlyContribution && p.monthlyContribution > 0) {
    const m = monthsToTarget(p.current, p.target, p.monthlyContribution, p.annualReturn ?? 0);
    if (m != null) {
      const d = new Date(p.asOf + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + m);
      estimatedDate = d.toISOString().slice(0, 10);
    }
  }
  const onTrack = req == null ? null : gap === 0 ? true : (p.monthlyContribution ?? 0) >= req;
  return { target: p.target, current: p.current, gap, pct, requiredMonthly: req, estimatedDate, monthsLeft, onTrack };
}

/** Is a wealth/savings goal realistic given the monthly saving capacity? */
export function goalRealism(required: number | null, monthlyCapacity: number): { verdict: 'realista' | 'exigente' | 'no realista' | 'sin datos'; share: number | null } {
  if (required == null || monthlyCapacity <= 0) return { verdict: monthlyCapacity <= 0 && required ? 'no realista' : 'sin datos', share: null };
  const share = required / monthlyCapacity;
  return { verdict: share <= 0.6 ? 'realista' : share <= 1 ? 'exigente' : 'no realista', share };
}

export interface PurchaseInput {
  price: number;
  liquid: number;
  pendingPayments: number;
  essentialMonthly: number;
  emergencyMonthsTarget: number;
  monthlySavingCapacity: number;
  netWorth: number;
  monthlyIncome: number;
  investReturn: number; // assumption for opportunity cost
  monthlySavingGoal?: number;
}

export interface PurchaseVerdict {
  verdict: 'asumible' | 'con precaución' | 'no recomendable';
  liquidAfter: number;
  emergencyMonthsAfter: number | null;
  emergencyBreached: boolean;
  monthsToRecover: number | null;
  pctOfNetWorth: number | null;
  pctOfMonthlyIncome: number | null;
  opportunityCost: Array<{ years: number; value: number }>;
  reasons: string[];
}

/** FINURA LIFE — objective evaluation of a purchase. Amounts in minor units. */
export function evaluatePurchase(p: PurchaseInput): PurchaseVerdict {
  const reasons: string[] = [];
  const liquidAfter = p.liquid - p.pendingPayments - p.price;
  const emergencyNeed = p.essentialMonthly * p.emergencyMonthsTarget;
  const emergencyMonthsAfter = p.essentialMonthly > 0 ? Math.max(0, liquidAfter) / p.essentialMonthly : null;
  const emergencyBreached = p.essentialMonthly > 0 && liquidAfter < emergencyNeed;
  const monthsToRecover = p.monthlySavingCapacity > 0 ? Math.ceil((p.price / p.monthlySavingCapacity) * 10) / 10 : null;
  const opportunityCost = [5, 10, 20].map((y) => ({ years: y, value: Math.round(p.price * Math.pow(1 + p.investReturn, y)) }));
  let score = 0;
  if (liquidAfter < 0) { score += 3; reasons.push('No tienes liquidez suficiente tras cubrir los pagos pendientes.'); }
  else if (emergencyBreached) { score += 2; reasons.push(`La compra dejaría tu fondo de emergencia por debajo de ${p.emergencyMonthsTarget} meses de gastos esenciales.`); }
  else reasons.push('Tu fondo de emergencia seguiría intacto.');
  if (monthsToRecover == null) { score += 2; reasons.push('Ahora mismo no tienes capacidad de ahorro mensual para recuperar este gasto.'); }
  else if (monthsToRecover > 6) { score += 1; reasons.push(`Necesitarías ${monthsToRecover} meses de ahorro para recuperarlo.`); }
  else reasons.push(`Recuperarías el importe en ${monthsToRecover} ${monthsToRecover === 1 ? 'mes' : 'meses'} de ahorro.`);
  const pctNW = p.netWorth > 0 ? p.price / p.netWorth : null;
  if (pctNW != null && pctNW > 0.1) { score += 1; reasons.push(`Supone el ${(pctNW * 100).toFixed(1)} % de tu patrimonio neto.`); }
  if (p.monthlySavingGoal && p.monthlySavingCapacity - p.price < p.monthlySavingGoal && p.price > p.monthlySavingCapacity - p.monthlySavingGoal) {
    reasons.push('Este mes no alcanzarías tu objetivo de ahorro si la pagas de una vez.');
  }
  const verdict = score >= 3 ? 'no recomendable' : score >= 1 ? 'con precaución' : 'asumible';
  return {
    verdict, liquidAfter, emergencyMonthsAfter: emergencyMonthsAfter == null ? null : Math.round(emergencyMonthsAfter * 10) / 10,
    emergencyBreached, monthsToRecover, pctOfNetWorth: pctNW, pctOfMonthlyIncome: p.monthlyIncome > 0 ? p.price / p.monthlyIncome : null,
    opportunityCost, reasons,
  };
}
