/**
 * Recurring payment detector (spec §21). Purely statistical: groups expenses
 * by normalised merchant, then looks for a stable interval and amount.
 * A detection is a suggestion; FINORA never claims a service was cancelled.
 */
import { addDays, diffDays, type ISODate } from './dates.ts';

export type Periodicity = 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export const PERIOD_LABEL: Record<Periodicity, string> = { weekly: 'Semanal', monthly: 'Mensual', quarterly: 'Trimestral', yearly: 'Anual' };
const PERIODS: Array<{ p: Periodicity; days: number; tol: number; perMonth: number }> = [
  { p: 'weekly', days: 7, tol: 2, perMonth: 52 / 12 },
  { p: 'monthly', days: 30.44, tol: 4, perMonth: 1 },
  { p: 'quarterly', days: 91.3, tol: 8, perMonth: 1 / 3 },
  { p: 'yearly', days: 365.25, tol: 15, perMonth: 1 / 12 },
];

export interface SubTxInput { id?: number | string; date: ISODate; concept: string; amount: number; accountId?: number | null }

export interface DetectedSubscription {
  key: string;
  name: string;
  periodicity: Periodicity;
  amount: number; // last amount, minor
  lastDate: ISODate;
  nextDate: ISODate;
  monthlyCost: number;
  annualCost: number;
  occurrences: number;
  accountId: number | null;
  priceIncrease: { from: number; to: number } | null;
  confidence: number; // 0..1
  txIds: Array<number | string>;
}

/** Normalise a bank concept to a merchant key: lowercase, no digits/refs/punctuation, no generic words. */
export function merchantKey(concept: string): string {
  return concept
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\b(compra|pago|recibo|cargo|adeudo|tarjeta|tarj|tarjeta credito|card|transaccion|contactless|payment|www|com|es|sepa|domiciliacion|domiciliado|tpv|en|de|ref)\b/g, ' ')
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function detectSubscriptions(txs: SubTxInput[], asOf?: ISODate): DetectedSubscription[] {
  const groups = new Map<string, SubTxInput[]>();
  for (const t of txs) {
    const k = merchantKey(t.concept);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  }
  const out: DetectedSubscription[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => (a.date < b.date ? -1 : 1));
    const yearlyCandidate = list.length >= 2;
    if (list.length < 3 && !yearlyCandidate) continue;
    const intervals = list.slice(1).map((t, i) => diffDays(list[i].date, t.date)).filter((d) => d > 0);
    if (intervals.length === 0) continue;
    const med = median(intervals);
    const period = PERIODS.find((p) => Math.abs(med - p.days) <= p.tol);
    if (!period) continue;
    if (period.p !== 'yearly' && list.length < 3) continue; // need ≥3 charges unless yearly
    const regular = intervals.filter((d) => Math.abs(d - period.days) <= period.tol * 1.5).length / intervals.length;
    const amounts = list.map((t) => t.amount);
    const medAmt = median(amounts);
    const stable = amounts.filter((a) => Math.abs(a - medAmt) <= medAmt * 0.25).length / amounts.length;
    const confidence = Math.round(regular * stable * Math.min(1, list.length / 4) * 100) / 100;
    if (regular < 0.6 || stable < 0.6) continue;
    const last = list[list.length - 1];
    const prev = list[list.length - 2];
    const priceIncrease = prev && last.amount > prev.amount * 1.02 ? { from: prev.amount, to: last.amount } : null;
    let next = addDays(last.date, Math.round(period.days));
    if (asOf) while (next < asOf) next = addDays(next, Math.round(period.days));
    out.push({
      key, name: titleCase(key), periodicity: period.p, amount: last.amount, lastDate: last.date, nextDate: next,
      monthlyCost: Math.round(last.amount * period.perMonth), annualCost: Math.round(last.amount * period.perMonth * 12),
      occurrences: list.length, accountId: last.accountId ?? null, priceIncrease, confidence, txIds: list.map((t) => t.id!).filter((x) => x != null),
    });
  }
  return out.sort((a, b) => b.annualCost - a.annualCost);
}

/** Possible duplicates: two detected services with the same amount and period (e.g. two streaming plans). */
export function possibleDuplicateSubscriptions(subs: DetectedSubscription[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < subs.length; i++)
    for (let j = i + 1; j < subs.length; j++)
      if (subs[i].periodicity === subs[j].periodicity && subs[i].amount === subs[j].amount) pairs.push([subs[i].key, subs[j].key]);
  return pairs;
}

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
