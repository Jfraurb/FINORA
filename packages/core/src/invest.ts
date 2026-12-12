/**
 * FINURA INVEST — educational allocation scenarios and portfolio maths.
 *
 * Regulatory boundary (spec §11): scenarios are expressed by ASSET CLASS,
 * never as specific products (ISIN/ticker). Personalised recommendations on
 * concrete instruments require an authorised investment-services structure
 * (in Spain, CNMV-registered EAF/ESI or agent) and are out of scope here.
 */
import type { RiskProfile } from './profile.ts';

export interface AllocationLine {
  assetClass: string;
  pct: number;
  amount: number; // minor units per month
  why: string;
  risk: string;
  typicalCost: string; // orientative range for the instrument type
}

export interface AllocationScenario {
  key: 'conservative' | 'balanced' | 'dynamic';
  label: string;
  horizon: string;
  expectedVolatility: string;
  lines: AllocationLine[];
  compatible: boolean;
  incompatibleReason?: string;
}

export interface InvestDecision {
  investNow: boolean;
  amount: number; // monthly amount FINURA would work with
  reasons: string[];
  scenarios: AllocationScenario[];
}

const CLASSES = {
  cash: { name: 'Liquidez remunerada / monetario', risk: 'Riesgo muy bajo; la inflación puede reducir su valor real.', cost: 'Habitualmente 0–0,3 % anual' },
  bonds: { name: 'Renta fija de calidad (gobiernos y empresas, global cubierta en EUR)', risk: 'Sensible a subidas de tipos de interés y a riesgo de crédito.', cost: 'Fondos/ETF indexados: ~0,05–0,3 % anual' },
  equity: { name: 'Renta variable global indexada', risk: 'Caídas del 30–50 % posibles en crisis; requiere horizonte largo.', cost: 'Fondos/ETF indexados: ~0,05–0,4 % anual' },
  em: { name: 'Renta variable de mercados emergentes', risk: 'Mayor volatilidad, riesgo divisa y político.', cost: 'Fondos/ETF indexados: ~0,1–0,5 % anual' },
  reit: { name: 'Inmobiliario cotizado (REITs)', risk: 'Correlacionado con bolsa y tipos de interés.', cost: '~0,1–0,5 % anual' },
  gold: { name: 'Oro', risk: 'No genera rentas; volatilidad alta en algunos periodos.', cost: 'ETC: ~0,1–0,4 % anual' },
} as const;

type ClassKey = keyof typeof CLASSES;
const MIXES: Record<AllocationScenario['key'], { label: string; horizon: string; vol: string; minYears: number; mix: Partial<Record<ClassKey, number>>; why: Partial<Record<ClassKey, string>> }> = {
  conservative: {
    label: 'Conservador', horizon: '2–5 años', vol: 'Baja (≈ 3–6 % anual)', minYears: 2,
    mix: { cash: 30, bonds: 50, equity: 20 },
    why: { cash: 'Colchón y estabilidad.', bonds: 'Núcleo estable con rentabilidad moderada.', equity: 'Pequeña exposición al crecimiento a largo plazo.' },
  },
  balanced: {
    label: 'Equilibrado', horizon: '5–10 años', vol: 'Media (≈ 8–12 % anual)', minYears: 5,
    mix: { bonds: 40, equity: 50, em: 5, gold: 5 },
    why: { bonds: 'Amortigua caídas de la bolsa.', equity: 'Motor de crecimiento diversificado.', em: 'Diversificación geográfica adicional.', gold: 'Descorrelación en crisis.' },
  },
  dynamic: {
    label: 'Dinámico', horizon: '10+ años', vol: 'Alta (≈ 14–18 % anual)', minYears: 10,
    mix: { bonds: 10, equity: 75, em: 10, reit: 5 },
    why: { bonds: 'Pequeño estabilizador.', equity: 'Núcleo de crecimiento global.', em: 'Exposición a economías en crecimiento.', reit: 'Exposición inmobiliaria sin comprar inmuebles.' },
  },
};

const PROFILE_MAX: Record<RiskProfile, AllocationScenario['key']> = {
  conservador: 'conservative', moderado: 'conservative', equilibrado: 'balanced', dinámico: 'dynamic',
};
const ORDER: AllocationScenario['key'][] = ['conservative', 'balanced', 'dynamic'];

export function investPlan(p: {
  requestedMonthly: number;
  investmentCapacity: number;
  emergencyCovered: number; // 0..1
  highInterestDebt: boolean;
  horizonYears: number;
  riskProfile: RiskProfile;
}): InvestDecision {
  const reasons: string[] = [];
  let investNow = true;
  if (p.emergencyCovered < 1) { investNow = false; reasons.push(`Tu fondo de emergencia está al ${Math.round(p.emergencyCovered * 100)} %. Completarlo es la prioridad antes de asumir riesgo de mercado.`); }
  if (p.highInterestDebt) { investNow = false; reasons.push('Tienes deuda con interés alto: amortizarla suele ofrecer una "rentabilidad" segura superior a la esperada de invertir.'); }
  if (p.investmentCapacity <= 0) { investNow = false; reasons.push('Tu capacidad de inversión mensual calculada es 0.'); }
  if (p.horizonYears < 2) { investNow = false; reasons.push('Con un horizonte inferior a 2 años, la liquidez o los depósitos son más adecuados que los mercados.'); }
  const amount = Math.max(0, Math.min(p.requestedMonthly, p.investmentCapacity));
  if (investNow && amount < p.requestedMonthly) reasons.push(`Ajustamos la cantidad a tu capacidad: ${amount / 100} en lugar de ${p.requestedMonthly / 100} al mes.`);
  const maxIdx = ORDER.indexOf(PROFILE_MAX[p.riskProfile]);
  const scenarios: AllocationScenario[] = ORDER.map((key, i) => {
    const m = MIXES[key];
    const lines: AllocationLine[] = (Object.entries(m.mix) as Array<[ClassKey, number]>).map(([c, pct]) => ({
      assetClass: CLASSES[c].name, pct, amount: Math.round((amount * pct) / 100), why: m.why[c] ?? '', risk: CLASSES[c].risk, typicalCost: CLASSES[c].cost,
    }));
    // Fix rounding so lines add up exactly to the amount.
    const diff = amount - lines.reduce((s, l) => s + l.amount, 0);
    if (lines.length) lines[0].amount += diff;
    let incompatibleReason: string | undefined;
    if (i > maxIdx) incompatibleReason = `Supera tu perfil de riesgo (${p.riskProfile}).`;
    else if (p.horizonYears < m.minYears) incompatibleReason = `Requiere un horizonte de al menos ${m.minYears} años.`;
    else if (!investNow) incompatibleReason = 'Hoy FINURA recomienda no invertir todavía.';
    return { key, label: m.label, horizon: m.horizon, expectedVolatility: m.vol, lines, compatible: !incompatibleReason, incompatibleReason };
  });
  if (investNow) reasons.push('Estos escenarios son educativos y se expresan por clase de activo. No constituyen asesoramiento personalizado sobre productos concretos.');
  return { investNow, amount: investNow ? amount : 0, reasons, scenarios };
}

// ─── Portfolio maths ────────────────────────────────────────────────────────

export type InvTxType = 'buy' | 'sell' | 'dividend' | 'fee' | 'split';
export interface InvTx {
  id?: number;
  date: string;
  type: InvTxType;
  units: number; // for split: ratio (e.g. 2 for 2:1)
  price: number; // per unit, asset currency, major units
  fee: number; // asset currency, major units
  /** Exchange rate asset currency → base currency at the trade date (1 if same). */
  fxRate: number;
  amount?: number; // dividend gross / fee amount in asset currency
  withholding?: number; // dividend withholding tax in asset currency
}

export interface Lot { date: string; units: number; costBase: number /* base currency, incl. fees */ }

export interface RealizedGain {
  date: string; units: number; proceedsBase: number; costBase: number; gainBase: number; acquiredDates: string[];
}

export interface PositionState {
  units: number;
  lots: Lot[];
  investedBase: number; // cost basis of open units (base currency)
  avgCost: number; // per unit in base currency (weighted average of open lots)
  realized: RealizedGain[];
  realizedTotal: number;
  dividendsGross: number; // base
  withholding: number; // base
  fees: number; // base
}

/**
 * Replays investment transactions using FIFO lots, the method required by the
 * Spanish IRPF for homogeneous securities (art. 37.2 LIRPF). Fees are added to
 * acquisition cost and deducted from transfer value.
 */
export function replayPosition(txs: InvTx[]): PositionState {
  const sorted = [...txs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.id ?? 0) - (b.id ?? 0)));
  const lots: Lot[] = [];
  const realized: RealizedGain[] = [];
  let dividends = 0, withholding = 0, fees = 0;
  for (const t of sorted) {
    switch (t.type) {
      case 'buy': {
        const cost = (t.units * t.price + t.fee) * t.fxRate;
        lots.push({ date: t.date, units: t.units, costBase: cost });
        fees += t.fee * t.fxRate;
        break;
      }
      case 'sell': {
        let remaining = t.units;
        const available = lots.reduce((s, l) => s + l.units, 0);
        if (remaining > available + 1e-9) throw new Error(`Venta de ${t.units} unidades con solo ${available} disponibles (${t.date}).`);
        const proceeds = (t.units * t.price - t.fee) * t.fxRate;
        fees += t.fee * t.fxRate;
        let cost = 0; const dates: string[] = [];
        while (remaining > 1e-9) {
          const lot = lots[0];
          const take = Math.min(lot.units, remaining);
          const c = lot.costBase * (take / lot.units);
          cost += c; lot.costBase -= c; lot.units -= take; remaining -= take; dates.push(lot.date);
          if (lot.units <= 1e-9) lots.shift();
        }
        realized.push({ date: t.date, units: t.units, proceedsBase: r2(proceeds), costBase: r2(cost), gainBase: r2(proceeds - cost), acquiredDates: [...new Set(dates)] });
        break;
      }
      case 'dividend':
        dividends += (t.amount ?? 0) * t.fxRate;
        withholding += (t.withholding ?? 0) * t.fxRate;
        break;
      case 'fee':
        fees += (t.amount ?? t.fee) * t.fxRate;
        break;
      case 'split':
        for (const l of lots) l.units *= t.units;
        break;
    }
  }
  const units = lots.reduce((s, l) => s + l.units, 0);
  const invested = lots.reduce((s, l) => s + l.costBase, 0);
  return {
    units: r6(units), lots, investedBase: r2(invested), avgCost: units > 0 ? invested / units : 0,
    realized, realizedTotal: r2(realized.reduce((s, g) => s + g.gainBase, 0)), dividendsGross: r2(dividends), withholding: r2(withholding), fees: r2(fees),
  };
}

export interface Valuation {
  marketValueBase: number;
  unrealized: number;
  unrealizedPct: number | null;
  /** Return of the asset in its own currency vs. the effect of the exchange rate. */
  assetReturnPct: number | null;
  fxEffectBase: number | null;
}

/**
 * Splits the unrealised result into asset performance and currency effect.
 * avgPriceAsset = average purchase price in asset currency; avgFx = average rate used.
 */
export function valuePosition(state: PositionState, price: number, fxNow: number, avgPriceAsset?: number, avgFx?: number): Valuation {
  const mv = state.units * price * fxNow;
  const unrealized = mv - state.investedBase;
  let assetReturnPct: number | null = null, fxEffect: number | null = null;
  if (avgPriceAsset && avgFx) {
    assetReturnPct = price / avgPriceAsset - 1;
    fxEffect = state.units * price * (fxNow - avgFx);
  }
  return { marketValueBase: r2(mv), unrealized: r2(unrealized), unrealizedPct: state.investedBase > 0 ? unrealized / state.investedBase : null, assetReturnPct, fxEffectBase: fxEffect == null ? null : r2(fxEffect) };
}

/** Concentration warnings: any position > 25 % or any class > 70 % of the portfolio. */
export function concentration(positions: Array<{ name: string; assetClass: string; value: number }>) {
  const total = positions.reduce((s, p) => s + p.value, 0);
  const warnings: string[] = [];
  if (total <= 0) return { total, warnings, byClass: {} as Record<string, number> };
  for (const p of positions) if (p.value / total > 0.25 && positions.length > 1) warnings.push(`${p.name} representa el ${Math.round((p.value / total) * 100)} % de tu cartera.`);
  const byClass: Record<string, number> = {};
  for (const p of positions) byClass[p.assetClass] = (byClass[p.assetClass] ?? 0) + p.value;
  for (const [c, v] of Object.entries(byClass)) if (v / total > 0.7 && Object.keys(byClass).length > 0 && positions.length > 1) warnings.push(`La clase "${c}" concentra el ${Math.round((v / total) * 100)} % de la cartera.`);
  return { total, warnings, byClass };
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
