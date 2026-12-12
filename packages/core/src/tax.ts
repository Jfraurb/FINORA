/**
 * FINURA TAX — ESTIMATES ONLY. Not an official settlement (liquidación) and
 * not a substitute for a tax adviser. Rules are versioned by fiscal year and
 * by residence; only Spain (state scale of the "base del ahorro") is modelled.
 */

export interface TaxBracket { upTo: number | null; rate: number }

/**
 * Escala del ahorro (estatal + autonómica combinada), Ley 35/2006 art. 66 y 76,
 * modificada por la Ley 7/2024 para ejercicios desde 2025.
 */
export const ES_SAVINGS_SCALE: Record<number, TaxBracket[]> = {
  2023: [{ upTo: 6000, rate: 0.19 }, { upTo: 50000, rate: 0.21 }, { upTo: 200000, rate: 0.23 }, { upTo: 300000, rate: 0.27 }, { upTo: null, rate: 0.28 }],
  2024: [{ upTo: 6000, rate: 0.19 }, { upTo: 50000, rate: 0.21 }, { upTo: 200000, rate: 0.23 }, { upTo: 300000, rate: 0.27 }, { upTo: null, rate: 0.28 }],
  2025: [{ upTo: 6000, rate: 0.19 }, { upTo: 50000, rate: 0.21 }, { upTo: 200000, rate: 0.23 }, { upTo: 300000, rate: 0.27 }, { upTo: null, rate: 0.30 }],
};

export function scaleFor(year: number): { year: number; brackets: TaxBracket[]; assumed: boolean } {
  if (ES_SAVINGS_SCALE[year]) return { year, brackets: ES_SAVINGS_SCALE[year], assumed: false };
  const known = Object.keys(ES_SAVINGS_SCALE).map(Number).sort((a, b) => a - b);
  const fallback = year > known.at(-1)! ? known.at(-1)! : known[0];
  return { year: fallback, brackets: ES_SAVINGS_SCALE[fallback], assumed: true };
}

/** Progressive tax on a base (major units). */
export function progressiveTax(base: number, brackets: TaxBracket[]): number {
  if (base <= 0) return 0;
  let tax = 0, prev = 0;
  for (const b of brackets) {
    const top = b.upTo ?? Infinity;
    if (base > prev) tax += (Math.min(base, top) - prev) * b.rate;
    prev = top;
    if (base <= top) break;
  }
  return Math.round(tax * 100) / 100;
}

export interface SavingsBaseInput {
  year: number;
  gainsLosses: number; // net capital gains/losses from transfers (ganancias y pérdidas patrimoniales)
  capitalIncome: number; // dividends + interest (rendimientos del capital mobiliario), gross
  withholdings: number; // retenciones ya practicadas (España)
  foreignWithholding: number; // retenciones en origen (doble imposición — deducción limitada)
}

/**
 * Simplified integration of the savings base (art. 49 LIRPF): each block nets
 * internally; a negative balance in one block offsets up to 25 % of the other.
 * Carry-forward of losses from previous years is NOT modelled (flagged).
 */
export function estimateSavingsTax(i: SavingsBaseInput) {
  let gl = i.gainsLosses, ci = i.capitalIncome;
  if (gl < 0 && ci > 0) { const off = Math.min(-gl, ci * 0.25); ci -= off; gl += off; }
  else if (ci < 0 && gl > 0) { const off = Math.min(-ci, gl * 0.25); gl -= off; ci += off; }
  const base = Math.max(0, gl) + Math.max(0, ci);
  const s = scaleFor(i.year);
  const gross = progressiveTax(base, s.brackets);
  // Double-taxation deduction: limited to the Spanish tax on that income; approximate with the lowest marginal rate.
  const dd = Math.min(i.foreignWithholding, Math.max(0, i.capitalIncome) * s.brackets[0].rate);
  const due = Math.round((gross - dd - i.withholdings) * 100) / 100;
  return {
    base: Math.round(base * 100) / 100, grossTax: gross, doubleTaxDeduction: Math.round(dd * 100) / 100, withholdings: i.withholdings,
    resultToPayOrRefund: due, pendingLossesCarryForward: { gains: Math.min(0, gl), income: Math.min(0, ci) },
    scaleYear: s.year, scaleAssumed: s.assumed,
    caveats: [
      'Estimación orientativa, no es una liquidación oficial.',
      'No incluye pérdidas pendientes de ejercicios anteriores ni la regla anti-aplicación de pérdidas por recompra en 2 meses (art. 33.5 LIRPF).',
      'Fondos de inversión traspasados, planes de pensiones, criptoactivos y operaciones corporativas pueden tener tratamientos específicos.',
      ...(s.assumed ? [`No hay escala registrada para ${i.year}; se usa la de ${s.year}.`] : []),
    ],
  };
}

/** Flags a sale with a loss followed by a repurchase of the same security within 2 months (art. 33.5.f LIRPF). */
export function washSaleFlags(sales: Array<{ date: string; gain: number }>, buys: Array<{ date: string }>): string[] {
  const out: string[] = [];
  const ms = 61 * 86400000;
  for (const s of sales) {
    if (s.gain >= 0) continue;
    const t = Date.parse(s.date);
    if (buys.some((b) => Math.abs(Date.parse(b.date) - t) <= ms)) out.push(s.date);
  }
  return out;
}
