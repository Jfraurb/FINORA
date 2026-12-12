/**
 * Financial simulators. All results are hypothetical: they assume the inputs
 * given (returns, fees, inflation) and never present them as guaranteed.
 * Amounts in these functions are in major units (e.g. euros) for readability.
 */

export interface CompoundInput {
  initial: number;
  monthly: number;
  annualReturn: number; // e.g. 0.05 (gross, before fees)
  annualFee: number; // e.g. 0.002 (TER / custody), charged monthly on balance
  inflation: number; // e.g. 0.02
  years: number;
  monthlyGrowth?: number; // annual growth of the monthly contribution, e.g. 0.02
}

export interface YearPoint {
  year: number;
  contributed: number;
  fees: number;
  nominal: number;
  real: number; // in today's money
  gains: number; // nominal − contributed
}

export function compound(inp: CompoundInput): YearPoint[] {
  const rm = Math.pow(1 + inp.annualReturn, 1 / 12) - 1;
  const fm = inp.annualFee / 12;
  let bal = inp.initial, contributed = inp.initial, fees = 0, monthly = inp.monthly;
  const out: YearPoint[] = [{ year: 0, contributed, fees: 0, nominal: bal, real: bal, gains: 0 }];
  for (let y = 1; y <= inp.years; y++) {
    for (let m = 0; m < 12; m++) {
      bal += monthly; contributed += monthly;
      bal *= 1 + rm;
      const fee = bal * fm; bal -= fee; fees += fee;
    }
    monthly *= 1 + (inp.monthlyGrowth ?? 0);
    const real = bal / Math.pow(1 + inp.inflation, y);
    out.push({ year: y, contributed: r2(contributed), fees: r2(fees), nominal: r2(bal), real: r2(real), gains: r2(bal - contributed) });
  }
  return out;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Months needed to reach `target` from `current` saving `monthly` at `annualReturn`. null if unreachable. */
export function monthsToTarget(current: number, target: number, monthly: number, annualReturn = 0): number | null {
  if (current >= target) return 0;
  if (monthly <= 0 && annualReturn <= 0) return null;
  const rm = Math.pow(1 + annualReturn, 1 / 12) - 1;
  let bal = current;
  for (let m = 1; m <= 1200; m++) {
    bal = bal * (1 + rm) + monthly;
    if (bal >= target) return m;
  }
  return null;
}

/** Monthly contribution required to go from `current` to `target` in `months`. */
export function requiredMonthly(current: number, target: number, months: number, annualReturn = 0): number {
  if (months <= 0) return Math.max(0, target - current);
  const rm = Math.pow(1 + annualReturn, 1 / 12) - 1;
  if (rm === 0) return Math.max(0, (target - current) / months);
  const fvCurrent = current * Math.pow(1 + rm, months);
  const factor = (Math.pow(1 + rm, months) - 1) / rm;
  return Math.max(0, (target - fvCurrent) / factor);
}

export interface MortgageResult {
  payment: number;
  totalPaid: number;
  totalInterest: number;
  schedule: Array<{ year: number; interest: number; principal: number; balance: number }>;
}

/** French amortisation (cuota constante), the standard system in Spain. */
export function mortgage(principal: number, annualRate: number, years: number): MortgageResult {
  const n = Math.round(years * 12);
  const r = annualRate / 12;
  const payment = r === 0 ? principal / n : (principal * r) / (1 - Math.pow(1 + r, -n));
  let bal = principal, totalInterest = 0;
  const schedule: MortgageResult['schedule'] = [];
  let yi = 0, yp = 0;
  for (let k = 1; k <= n; k++) {
    const interest = bal * r;
    const princ = payment - interest;
    bal -= princ; totalInterest += interest; yi += interest; yp += princ;
    if (k % 12 === 0 || k === n) {
      schedule.push({ year: Math.ceil(k / 12), interest: r2(yi), principal: r2(yp), balance: r2(Math.max(0, bal)) });
      yi = 0; yp = 0;
    }
  }
  return { payment: r2(payment), totalPaid: r2(payment * n), totalInterest: r2(totalInterest), schedule };
}

export interface FIResult {
  target: number;
  yearsToFI: number | null;
  series: YearPoint[];
}

/** Financial independence: target = annual expenses / safe withdrawal rate. Values in today's money (real return). */
export function financialIndependence(p: { current: number; monthlySaving: number; annualExpenses: number; withdrawalRate: number; realReturn: number }): FIResult {
  const target = p.annualExpenses / p.withdrawalRate;
  const months = monthsToTarget(p.current, target, p.monthlySaving, p.realReturn);
  const years = months == null ? null : Math.ceil((months / 12) * 10) / 10;
  const series = compound({ initial: p.current, monthly: p.monthlySaving, annualReturn: p.realReturn, annualFee: 0, inflation: 0, years: Math.min(60, Math.ceil(years ?? 40)) });
  return { target: r2(target), yearsToFI: years, series };
}

/** Deterministic PRNG (mulberry32) so probabilistic projections are reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand: () => number): number {
  let u = 0; while (u === 0) u = rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Monte Carlo projection with annual log-normal returns. Returns percentiles
 * (p10, p50, p90) of the nominal value per year. Only meaningful as a range.
 */
export function monteCarlo(p: { initial: number; monthly: number; meanReturn: number; volatility: number; annualFee: number; years: number; runs?: number; seed?: number }) {
  const runs = p.runs ?? 1000;
  const rand = rng(p.seed ?? 42);
  const mu = Math.log(1 + p.meanReturn) - (p.volatility ** 2) / 2;
  const paths: number[][] = Array.from({ length: p.years + 1 }, () => []);
  for (let i = 0; i < runs; i++) {
    let bal = p.initial;
    paths[0].push(bal);
    for (let y = 1; y <= p.years; y++) {
      const ret = Math.exp(mu + p.volatility * normal(rand)) - 1;
      // Contributions spread through the year earn on average half the annual return.
      bal = bal * (1 + ret) * (1 - p.annualFee) + p.monthly * 12 * (1 + ret / 2);
      paths[y].push(bal);
    }
  }
  return paths.map((vals, year) => {
    vals.sort((a, b) => a - b);
    const q = (x: number) => r2(vals[Math.min(vals.length - 1, Math.floor(x * vals.length))]);
    return { year, p10: q(0.1), p50: q(0.5), p90: q(0.9) };
  });
}

export const PROJECTION_SCENARIOS = {
  prudent: { label: 'Prudente', annualReturn: 0.02, note: 'Rentabilidad similar a renta fija / monetario a largo plazo.' },
  intermediate: { label: 'Intermedio', annualReturn: 0.045, note: 'Cartera mixta diversificada.' },
  optimistic: { label: 'Optimista', annualReturn: 0.07, note: 'Renta variable global diversificada; implica caídas temporales importantes.' },
} as const;
export type ScenarioKey = keyof typeof PROJECTION_SCENARIOS;

export interface WealthProjectionInput {
  netWorth: number; // starting net worth
  investedShare: number; // 0..1 share of net worth that is invested
  monthlySaving: number; // saved and kept in cash
  monthlyInvesting: number; // invested monthly
  cashReturn: number; // e.g. 0.01
  annualFee: number;
  inflation: number;
  taxRateOnGains: number; // applied to cumulative gains for the "after tax if liquidated" figure
  years: number;
  incomeChanges?: Array<{ year: number; monthlyDelta: number }>; // change in monthly saving from that year
  extraordinary?: Array<{ year: number; amount: number }>; // one-off expense (positive) at end of year
}

export function wealthProjection(inp: WealthProjectionInput, investReturn: number) {
  let cash = inp.netWorth * (1 - inp.investedShare);
  let inv = inp.netWorth * inp.investedShare;
  let invContrib = inv, cashContrib = cash, fees = 0;
  let monthlySaving = inp.monthlySaving;
  const rmI = Math.pow(1 + investReturn, 1 / 12) - 1;
  const rmC = Math.pow(1 + inp.cashReturn, 1 / 12) - 1;
  const out: Array<{ year: number; contributed: number; returns: number; fees: number; nominal: number; real: number; afterTax: number }> = [];
  out.push({ year: 0, contributed: r2(inp.netWorth), returns: 0, fees: 0, nominal: r2(inp.netWorth), real: r2(inp.netWorth), afterTax: r2(inp.netWorth) });
  for (let y = 1; y <= inp.years; y++) {
    for (const c of inp.incomeChanges ?? []) if (c.year === y) monthlySaving += c.monthlyDelta;
    for (let m = 0; m < 12; m++) {
      cash = cash * (1 + rmC) + monthlySaving; cashContrib += monthlySaving;
      inv = (inv + inp.monthlyInvesting) * (1 + rmI); invContrib += inp.monthlyInvesting;
      const f = inv * (inp.annualFee / 12); inv -= f; fees += f;
    }
    for (const e of inp.extraordinary ?? []) if (e.year === y) { cash -= e.amount; cashContrib -= e.amount; }
    const nominal = cash + inv;
    const contributed = cashContrib + invContrib;
    const gains = Math.max(0, nominal - contributed);
    out.push({
      year: y, contributed: r2(contributed), returns: r2(nominal - contributed + fees), fees: r2(fees),
      nominal: r2(nominal), real: r2(nominal / Math.pow(1 + inp.inflation, y)), afterTax: r2(nominal - gains * inp.taxRateOnGains),
    });
  }
  return out;
}

/** Sensitivity: final nominal value for each return in `returns` (other inputs fixed). */
export function sensitivity(inp: WealthProjectionInput, returns: number[]) {
  return returns.map((r) => ({ annualReturn: r, final: wealthProjection(inp, r).at(-1)!.nominal }));
}
