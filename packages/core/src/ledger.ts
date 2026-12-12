/**
 * Ledger rules — the single source of truth for how each movement affects
 * income, consumption, savings, investment and account balances.
 *
 * Rules (spec §5, §32):
 *  - Transfers between own accounts are never income nor expense.
 *  - Contributions to savings and investment are never consumption.
 *  - Refunds reduce the consumption of their category (they are not income).
 *  - Dividends are income and also investment return.
 *  - Every aggregate is computed in the user's base currency from `baseAmount`,
 *    which is fixed at the rate recorded when the movement was registered.
 */
import { monthOf, type ISODate, type YearMonth, daysInMonth, isoWeek } from './dates.ts';

export const TX_KINDS = ['income', 'expense', 'transfer', 'saving', 'investment', 'dividend', 'refund'] as const;
export type TxKind = (typeof TX_KINDS)[number];

export const TX_KIND_LABEL: Record<TxKind, string> = {
  income: 'Ingreso',
  expense: 'Gasto',
  transfer: 'Transferencia',
  saving: 'Ahorro',
  investment: 'Inversión',
  dividend: 'Dividendo',
  refund: 'Devolución',
};

/** Kinds that move money from one own account to another (need a destination). */
export const INTERNAL_KINDS: TxKind[] = ['transfer', 'saving', 'investment'];

export interface LedgerTx {
  id?: number | string;
  date: ISODate;
  kind: TxKind;
  /** Positive amount in the source account currency (minor units). */
  amount: number;
  /** Positive amount in the user's base currency (minor units). */
  baseAmount: number;
  accountId?: number | null;
  /** Destination account for transfer / saving / investment. */
  toAccountId?: number | null;
  /** Amount credited in the destination account currency (cross-currency transfers). */
  toAmount?: number | null;
  categoryId?: number | null;
  /** Calendar item this movement settles, if any (prevents double-counting). */
  scheduledPaymentId?: number | null;
}

export interface FlowEffect {
  income: number;
  consumption: number; // net of refunds
  saving: number;
  investment: number;
  transfer: number;
}

/** How a single movement affects the monthly flows, in base currency. */
export function flowEffect(tx: Pick<LedgerTx, 'kind' | 'baseAmount'>): FlowEffect {
  const a = Math.abs(tx.baseAmount);
  const e: FlowEffect = { income: 0, consumption: 0, saving: 0, investment: 0, transfer: 0 };
  switch (tx.kind) {
    case 'income':
    case 'dividend': e.income = a; break;
    case 'expense': e.consumption = a; break;
    case 'refund': e.consumption = -a; break;
    case 'saving': e.saving = a; break;
    case 'investment': e.investment = a; break;
    case 'transfer': e.transfer = a; break;
  }
  return e;
}

/** Balance deltas per account (in each account's own currency). */
export function balanceEffects(tx: LedgerTx): Array<{ accountId: number; delta: number }> {
  const out: Array<{ accountId: number; delta: number }> = [];
  const a = Math.abs(tx.amount);
  if (tx.accountId == null) return out;
  switch (tx.kind) {
    case 'income':
    case 'dividend':
    case 'refund':
      out.push({ accountId: tx.accountId, delta: a });
      break;
    case 'expense':
      out.push({ accountId: tx.accountId, delta: -a });
      break;
    case 'transfer':
    case 'saving':
    case 'investment':
      out.push({ accountId: tx.accountId, delta: -a });
      if (tx.toAccountId != null) out.push({ accountId: tx.toAccountId, delta: Math.abs(tx.toAmount ?? tx.amount) });
      break;
  }
  return out;
}

export function accountBalances(
  accounts: Array<{ id: number; openingBalance: number }>,
  txs: LedgerTx[],
  upTo?: ISODate,
): Map<number, number> {
  const bal = new Map<number, number>();
  for (const a of accounts) bal.set(a.id, a.openingBalance);
  for (const tx of txs) {
    if (upTo && tx.date > upTo) continue;
    for (const { accountId, delta } of balanceEffects(tx)) {
      if (bal.has(accountId)) bal.set(accountId, bal.get(accountId)! + delta);
    }
  }
  return bal;
}

export function validateTx(tx: LedgerTx): string[] {
  const errors: string[] = [];
  if (!(tx.amount > 0)) errors.push('El importe debe ser mayor que cero.');
  if (!(tx.baseAmount > 0)) errors.push('El importe en divisa principal debe ser mayor que cero.');
  if (tx.kind === 'transfer') {
    if (tx.accountId == null || tx.toAccountId == null) errors.push('Una transferencia necesita cuenta de origen y de destino.');
  }
  if (tx.toAccountId != null && tx.accountId === tx.toAccountId) errors.push('El origen y el destino no pueden ser la misma cuenta.');
  if (!INTERNAL_KINDS.includes(tx.kind) && tx.toAccountId != null) errors.push('Solo transferencias, ahorro e inversión admiten cuenta de destino.');
  return errors;
}

export interface MonthSummary {
  month: YearMonth;
  income: number;
  expenses: number; // net consumption (expenses − refunds)
  saving: number; // contributions moved to savings
  investment: number; // contributions moved to investments
  transfers: number; // informational only
  /** Ahorro real = ingresos − consumo. Money not consumed, wherever it sits. */
  realSaving: number;
  /** Dinero disponible del mes = ingresos − consumo − aportaciones a ahorro e inversión. */
  unallocated: number;
  savingsRate: number | null;
  byCategory: Map<number | null, number>; // consumption per category
  txCount: number;
}

export function summarizeMonth(txs: LedgerTx[], month: YearMonth): MonthSummary {
  const s: MonthSummary = {
    month, income: 0, expenses: 0, saving: 0, investment: 0, transfers: 0,
    realSaving: 0, unallocated: 0, savingsRate: null, byCategory: new Map(), txCount: 0,
  };
  for (const tx of txs) {
    if (monthOf(tx.date) !== month) continue;
    s.txCount++;
    const e = flowEffect(tx);
    s.income += e.income;
    s.expenses += e.consumption;
    s.saving += e.saving;
    s.investment += e.investment;
    s.transfers += e.transfer;
    if (e.consumption !== 0) {
      const k = tx.categoryId ?? null;
      s.byCategory.set(k, (s.byCategory.get(k) ?? 0) + e.consumption);
    }
  }
  s.realSaving = s.income - s.expenses;
  s.unallocated = s.income - s.expenses - s.saving - s.investment;
  s.savingsRate = s.income > 0 ? s.realSaving / s.income : null;
  return s;
}

export interface SpendingPace {
  daysInMonth: number;
  daysElapsed: number;
  avgDaily: number;
  projectedMonthEnd: number;
  /** >1 means spending faster than the budget allows for the elapsed time. */
  paceIndex: number | null;
}

/**
 * Pace of spending. `asOf` decides how many days have elapsed: a past month is
 * complete, a future month has 0 elapsed days.
 */
export function spendingPace(expenses: number, month: YearMonth, asOf: ISODate, budget?: number): SpendingPace {
  const dim = daysInMonth(month);
  const cur = monthOf(asOf);
  const elapsed = month < cur ? dim : month > cur ? 0 : Number(asOf.slice(8, 10));
  const avgDaily = elapsed > 0 ? Math.round(expenses / elapsed) : 0;
  const projected = elapsed > 0 ? Math.round((expenses / elapsed) * dim) : 0;
  const paceIndex = budget && budget > 0 && elapsed > 0 ? (expenses / budget) / (elapsed / dim) : null;
  return { daysInMonth: dim, daysElapsed: elapsed, avgDaily, projectedMonthEnd: projected, paceIndex };
}

/** Consumption for a category within the ISO week containing `date`. */
export function weekConsumption(txs: LedgerTx[], date: ISODate, categoryId?: number | null): number {
  const { monday, sunday } = isoWeek(date);
  let total = 0;
  for (const tx of txs) {
    if (tx.date < monday || tx.date > sunday) continue;
    if (categoryId !== undefined && (tx.categoryId ?? null) !== categoryId) continue;
    total += flowEffect(tx).consumption;
  }
  return total;
}
