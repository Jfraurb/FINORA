/**
 * FINORA FINANCIAL HEALTH SCORE (0–100). Orientative, not a credit rating.
 *
 * Methodology — six dimensions, each scored 0–100 only when the data needed
 * for it exists. Missing dimensions are reported as `null` and excluded; the
 * overall score is a weighted mean of the available dimensions, and it is only
 * published when at least 4 of 6 dimensions (and ≥ 70 % of total weight) are
 * available. Otherwise the evaluation is marked incomplete and no total is given.
 *
 * Fairness: targets are relative to the user's own essential spending and
 * income stability, not to absolute amounts, so low incomes are not penalised
 * for being low, and variable incomes get a larger (not harsher) buffer target.
 */

export type HealthDimension = 'liquidity' | 'saving' | 'debt' | 'stability' | 'emergency' | 'diversification';

export const HEALTH_LABEL: Record<HealthDimension, string> = {
  liquidity: 'Liquidez', saving: 'Capacidad de ahorro', debt: 'Endeudamiento',
  stability: 'Estabilidad financiera', emergency: 'Fondo de emergencia', diversification: 'Diversificación patrimonial',
};

export const HEALTH_WEIGHTS: Record<HealthDimension, number> = {
  liquidity: 0.15, saving: 0.2, debt: 0.2, stability: 0.15, emergency: 0.2, diversification: 0.1,
};

export const HEALTH_METHODOLOGY: Record<HealthDimension, string> = {
  liquidity: 'Liquidez disponible frente a pagos previstos de los próximos 30 días y deuda de tarjetas. Cobertura ≥ 2× = 100.',
  saving: 'Tasa de ahorro media (ingresos − consumo) / ingresos de los últimos meses, comparada con un objetivo adaptado: entre el 5 % y el 20 % según el peso de tus gastos esenciales. Alcanzar tu objetivo = 100.',
  debt: 'Si hay cuotas mensuales registradas: cuotas / ingresos (≤ 15 % = 100, ≥ 50 % = 0). Si no, deuda total / activos totales (0 % = 100, ≥ 80 % = 0).',
  stability: 'Proporción de los últimos meses (mín. 3) en los que los ingresos cubrieron el consumo.',
  emergency: 'Meses de gastos esenciales cubiertos por la liquidez, frente a 3 meses (ingresos fijos) o 6 meses (ingresos variables).',
  diversification: 'Concentración (índice Herfindahl) entre clases de activo. Solo se evalúa cuando el patrimonio supera 6 meses de gastos; antes, priorizar el fondo de emergencia es lo correcto.',
};

export interface HealthInput {
  liquid: number; // liquid balances, base minor units
  upcoming30d: number; // scheduled payments next 30 days
  cardDebt: number; // revolving debt outstanding
  monthlyIncome: number[]; // recent complete months, oldest → newest
  monthlyConsumption: number[]; // same months
  essentialMonthly: number | null; // essential spending per month (budget or actual)
  incomeVariable: boolean;
  monthlyDebtPayments: number | null; // null when unknown
  totalAssets: number;
  totalLiabilities: number;
  assetClasses: Record<string, number>; // positive values per class
}

export interface HealthResult {
  total: number | null;
  complete: boolean;
  dimensions: Record<HealthDimension, number | null>;
  positives: string[];
  problems: string[];
  recommendations: string[];
  missing: string[];
}

const clamp = (x: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));
const lerp = (x: number, x0: number, x1: number) => clamp(((x - x0) / (x1 - x0)) * 100); // x0→0, x1→100

export function healthScore(inp: HealthInput): HealthResult {
  const d: Record<HealthDimension, number | null> = {
    liquidity: null, saving: null, debt: null, stability: null, emergency: null, diversification: null,
  };
  const positives: string[] = [], problems: string[] = [], recs: string[] = [], missing: string[] = [];
  const months = Math.min(inp.monthlyIncome.length, inp.monthlyConsumption.length);
  const incomeSum = inp.monthlyIncome.slice(-months).reduce((a, b) => a + b, 0);
  const consSum = inp.monthlyConsumption.slice(-months).reduce((a, b) => a + b, 0);
  const avgCons = months > 0 ? consSum / months : 0;
  const essential = inp.essentialMonthly ?? (avgCons > 0 ? avgCons : null);

  // Liquidity
  const obligations = inp.upcoming30d + inp.cardDebt;
  if (obligations > 0) {
    d.liquidity = lerp(inp.liquid / obligations, 0, 2);
  } else if (essential && essential > 0) {
    d.liquidity = lerp(inp.liquid / essential, 0, 1); // no scheduled payments: one month of essentials = 100
  } else missing.push('Registra pagos previstos o gastos para evaluar la liquidez.');

  // Saving capacity
  if (months >= 1 && incomeSum > 0) {
    const rate = (incomeSum - consSum) / incomeSum;
    const essentialShare = essential ? Math.min(1, (essential * months) / incomeSum) : 0.5;
    const target = Math.max(0.05, Math.min(0.2, (1 - essentialShare) * 0.5));
    d.saving = lerp(rate, 0, target);
    if (rate >= target) positives.push(`Tasa de ahorro del ${(rate * 100).toFixed(1)} %, por encima de tu objetivo adaptado (${(target * 100).toFixed(0)} %).`);
    else if (rate < 0) { problems.push('Estás consumiendo más de lo que ingresas.'); recs.push('Revisa las categorías con mayor desviación y ajusta presupuestos hasta volver a un ahorro positivo.'); }
    else recs.push(`Intenta acercar tu tasa de ahorro al ${(target * 100).toFixed(0)} % (ahora ${(rate * 100).toFixed(1)} %).`);
  } else missing.push('Registra al menos un mes de ingresos y gastos para evaluar la capacidad de ahorro.');

  // Debt
  if (inp.monthlyDebtPayments != null && months >= 1 && incomeSum > 0) {
    const dti = inp.monthlyDebtPayments / (incomeSum / months);
    d.debt = 100 - lerp(dti, 0.15, 0.5);
    if (dti > 0.35) { problems.push(`Las cuotas de deuda suponen el ${(dti * 100).toFixed(0)} % de tus ingresos.`); recs.push('Prioriza amortizar la deuda con mayor tipo de interés.'); }
  } else if (inp.totalAssets > 0 || inp.totalLiabilities > 0) {
    const r = inp.totalAssets > 0 ? inp.totalLiabilities / inp.totalAssets : 1;
    d.debt = 100 - lerp(r, 0, 0.8);
    if (inp.totalLiabilities === 0) positives.push('No tienes deudas registradas.');
    else if (r > 0.5) problems.push(`Tu deuda equivale al ${(r * 100).toFixed(0)} % de tus activos.`);
  } else missing.push('Registra tus cuentas y deudas para evaluar el endeudamiento.');

  // Stability
  if (months >= 3) {
    let covered = 0;
    for (let i = 0; i < months; i++) if (inp.monthlyIncome[inp.monthlyIncome.length - months + i] >= inp.monthlyConsumption[inp.monthlyConsumption.length - months + i]) covered++;
    d.stability = (covered / months) * 100;
    if (covered === months) positives.push(`Tus ingresos cubrieron el consumo en los ${months} últimos meses.`);
    else problems.push(`En ${months - covered} de los últimos ${months} meses el consumo superó a los ingresos.`);
  } else missing.push('La estabilidad se evalúa con al menos 3 meses de historial.');

  // Emergency fund
  if (essential && essential > 0) {
    const target = inp.incomeVariable ? 6 : 3;
    const cover = inp.liquid / essential;
    d.emergency = lerp(cover, 0, target);
    if (cover >= target) positives.push(`Tu liquidez cubre ${cover.toFixed(1)} meses de gastos esenciales.`);
    else recs.push(`Construye un fondo de emergencia de ${target} meses de gastos esenciales (ahora ${cover.toFixed(1)}).`);
  } else missing.push('Define tus gastos esenciales para evaluar el fondo de emergencia.');

  // Diversification
  const classValues = Object.values(inp.assetClasses).filter((v) => v > 0);
  const total = classValues.reduce((a, b) => a + b, 0);
  if (essential && total > essential * 6 && classValues.length > 0) {
    const hhi = classValues.reduce((a, v) => a + (v / total) ** 2, 0);
    d.diversification = clamp(((1 - hhi) / 0.6) * 100); // HHI 0.4 (≈3 balanced classes) → 100
    if (hhi > 0.7) recs.push('Tu patrimonio está muy concentrado en una sola clase de activo.');
  }

  const available = (Object.keys(d) as HealthDimension[]).filter((k) => d[k] !== null);
  const weight = available.reduce((a, k) => a + HEALTH_WEIGHTS[k], 0);
  const complete = available.length >= 4 && weight >= 0.7;
  const totalScore = complete ? Math.round(available.reduce((a, k) => a + (d[k] as number) * HEALTH_WEIGHTS[k], 0) / weight) : null;
  for (const k of available) d[k] = Math.round(d[k] as number);
  return { total: totalScore, complete, dimensions: d, positives, problems, recommendations: recs, missing };
}
