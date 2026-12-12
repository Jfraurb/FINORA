/**
 * Budgets. Limits are versioned by the month they take effect, so changing a
 * future budget never rewrites the history of past months (spec §7.D).
 */
import type { YearMonth } from './dates.ts';

export const BUDGET_GROUPS = ['essential', 'leisure', 'habits', 'unexpected', 'other'] as const;
export type BudgetGroup = (typeof BUDGET_GROUPS)[number];
export const BUDGET_GROUP_LABEL: Record<BudgetGroup, string> = {
  essential: 'Esenciales', leisure: 'Ocio', habits: 'Hábitos', unexpected: 'Imprevistos', other: 'Otros',
};

export interface BudgetLimitVersion {
  categoryId: number;
  effectiveFrom: YearMonth;
  monthly: number | null; // minor units, base currency
  weekly: number | null;
}

/** The limit that applies to `month`: the latest version effective on or before it. */
export function limitFor(versions: BudgetLimitVersion[], categoryId: number, month: YearMonth): BudgetLimitVersion | null {
  let best: BudgetLimitVersion | null = null;
  for (const v of versions) {
    if (v.categoryId !== categoryId || v.effectiveFrom > month) continue;
    if (!best || v.effectiveFrom > best.effectiveFrom) best = v;
  }
  return best;
}

export const ALERT_THRESHOLDS = [0.8, 0.9, 1] as const;
export type BudgetState = 'none' | 'ok' | 'warn80' | 'warn90' | 'exceeded';
export const BUDGET_STATE_LABEL: Record<BudgetState, string> = {
  none: 'Sin límite', ok: 'En curso', warn80: '80 % alcanzado', warn90: '90 % alcanzado', exceeded: 'Superado',
};

export interface BudgetLine {
  budget: number | null;
  spent: number;
  remaining: number | null;
  pctUsed: number | null; // 0..n
  deviation: number | null; // spent − budget (positive = over)
  state: BudgetState;
}

export function budgetLine(budget: number | null, spent: number): BudgetLine {
  if (budget == null || budget <= 0) {
    return { budget: budget ?? null, spent, remaining: null, pctUsed: null, deviation: null, state: 'none' };
  }
  const pct = spent / budget;
  const state: BudgetState = pct >= 1 ? 'exceeded' : pct >= 0.9 ? 'warn90' : pct >= 0.8 ? 'warn80' : 'ok';
  return { budget, spent, remaining: budget - spent, pctUsed: pct, deviation: spent - budget, state };
}

/** Highest threshold crossed (0.8 / 0.9 / 1) or null. Used to raise each alert only once. */
export function crossedThreshold(budget: number, spent: number): number | null {
  if (!(budget > 0)) return null;
  let hit: number | null = null;
  for (const t of ALERT_THRESHOLDS) if (spent >= budget * t) hit = t;
  return hit;
}
