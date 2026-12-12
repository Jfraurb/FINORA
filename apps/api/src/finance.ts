/**
 * Finance service: loads a user's data once and derives every indicator from
 * the same ledger with @finura/core. All modules (dashboard, budgets,
 * evolution, health, AI, reports) read from here — one source of truth.
 */
import * as core from '@finura/core';
import type { LedgerTx, YearMonth, ISODate } from '@finura/core';
import type { DB, Row } from './db.ts';

export interface Tx extends LedgerTx {
  id: number; concept: string; currency: string; fxRate: number | null; fxSource: string | null;
  paymentMethod: string | null; notes: string | null; source: string; categoryName?: string | null;
}

export interface FxQuote { rate: number; date: string; source: string; inverse: boolean }

export class Finance {
  readonly base: string;
  readonly user: Row;
  private _txs?: Tx[];
  private _accounts?: Row[];
  private _categories?: Row[];
  private _limits?: core.BudgetLimitVersion[];
  private _settings?: Row;

  constructor(readonly db: DB, readonly userId: number, readonly asOf: ISODate = core.today()) {
    this.user = db.get('SELECT * FROM users WHERE id = ?', userId)!;
    this.base = this.user.base_currency;
  }

  get settings(): Row {
    return (this._settings ??= this.db.get('SELECT * FROM settings WHERE user_id = ?', this.userId) ?? {
      min_balance: 0, emergency_months: 3, income_variable: 0, monthly_saving_target: 0, monthly_income_expected: 0, notify_json: '{}',
    });
  }

  get accounts(): Row[] {
    return (this._accounts ??= this.db.all('SELECT * FROM accounts WHERE user_id = ? ORDER BY archived, id', this.userId));
  }

  get categories(): Row[] {
    return (this._categories ??= this.db.all('SELECT * FROM categories WHERE user_id = ? ORDER BY kind, grp, name', this.userId));
  }

  get limits(): core.BudgetLimitVersion[] {
    return (this._limits ??= this.db.all('SELECT * FROM budget_limits WHERE user_id = ?', this.userId).map((r) => ({
      categoryId: r.category_id, effectiveFrom: r.effective_from, monthly: r.monthly, weekly: r.weekly,
    })));
  }

  get txs(): Tx[] {
    return (this._txs ??= this.db.all(
      `SELECT t.*, c.name AS category_name FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = ? ORDER BY t.date, t.id`, this.userId,
    ).map(rowToTx));
  }

  // ─── FX ────────────────────────────────────────────────────────────────
  /** Latest recorded rate on or before `date` (user-entered or provider). Never invented. */
  fx(from: string, to: string, date: ISODate = this.asOf): FxQuote | null {
    if (from === to) return { rate: 1, date, source: 'identity', inverse: false };
    const q = (b: string, c: string) => this.db.get(
      `SELECT rate, date, source FROM currency_rates WHERE base = ? AND quote = ? AND date <= ? AND (user_id IS NULL OR user_id = ?)
       ORDER BY date DESC, (user_id IS NULL) ASC, id DESC LIMIT 1`, b, c, date, this.userId);
    const direct = q(from, to);
    if (direct) return { rate: direct.rate, date: direct.date, source: direct.source, inverse: false };
    const inv = q(to, from);
    if (inv) return { rate: 1 / inv.rate, date: inv.date, source: inv.source, inverse: true };
    return null;
  }

  toBase(minor: number, currency: string, date: ISODate = this.asOf): number | null {
    const r = this.fx(currency, this.base, date);
    return r ? core.convertMinor(minor, currency, this.base, r.rate) : null;
  }

  // ─── Balances & net worth ─────────────────────────────────────────────
  /** Cash effects of investment operations on their linked broker cash account. */
  private investmentCashTx(upTo: ISODate): LedgerTx[] {
    const rows = this.db.all(
      `SELECT it.*, p.account_id, p.currency AS pcur, a.currency AS acur FROM investment_transactions it
       JOIN investment_positions p ON p.id = it.position_id JOIN accounts a ON a.id = p.account_id
       WHERE it.user_id = ? AND it.date <= ?`, this.userId, upTo);
    const out: LedgerTx[] = [];
    for (const r of rows) {
      let gross = 0, kind: core.TxKind | null = null;
      if (r.type === 'buy') { gross = r.units * r.price + r.fee; kind = 'expense'; }
      else if (r.type === 'sell') { gross = r.units * r.price - r.fee; kind = 'income'; }
      else if (r.type === 'dividend') { gross = (r.amount ?? 0) - (r.withholding ?? 0); kind = 'income'; }
      else if (r.type === 'fee') { gross = r.amount ?? r.fee; kind = 'expense'; }
      if (!kind || gross <= 0) continue;
      const inAcc = r.acur === r.pcur ? gross : r.acur === this.base ? gross * r.fx_rate : null;
      if (inAcc == null) continue;
      const minor = core.toMinor(inAcc, r.acur);
      // Only balance effects are used from these synthetic entries — never flows.
      out.push({ date: r.date, kind, amount: minor, baseAmount: minor, accountId: r.account_id });
    }
    return out;
  }

  balances(upTo: ISODate = this.asOf) {
    const accs = this.accounts.filter((a) => a.opening_date <= upTo);
    const map = core.accountBalances(
      accs.map((a) => ({ id: a.id, openingBalance: a.opening_balance })),
      [...this.txs, ...this.investmentCashTx(upTo)], upTo,
    );
    return accs.map((a) => {
      const balance = map.get(a.id) ?? 0;
      const fx = this.fx(a.currency, this.base, upTo);
      return {
        id: a.id, name: a.name, type: a.type as core.AccountType, currency: a.currency, archived: !!a.archived, source: a.source,
        institution: a.institution, balance, baseValue: fx ? core.convertMinor(balance, a.currency, this.base, fx.rate) : null, fx,
        syncedBalance: a.synced_balance, syncedAt: a.synced_at,
        reconciliationDiff: a.synced_balance != null ? balance - a.synced_balance : null,
      };
    });
  }

  private latestBy(table: string, fk: string, valueCol: string, upTo: ISODate) {
    return this.db.all(
      `SELECT x.${fk} AS ref, x.${valueCol} AS value, x.date, x.source FROM ${table} x
       WHERE x.user_id = ? AND x.date <= ? AND x.id = (SELECT y.id FROM ${table} y WHERE y.${fk} = x.${fk} AND y.date <= ? ORDER BY y.date DESC, y.id DESC LIMIT 1)`,
      this.userId, upTo, upTo,
    );
  }

  assetsAt(upTo: ISODate = this.asOf) {
    const vals = new Map(this.latestBy('asset_valuations', 'asset_id', 'value', upTo).map((v) => [v.ref, v]));
    return this.db.all('SELECT * FROM assets WHERE user_id = ? AND archived = 0', this.userId).map((a) => {
      const v = vals.get(a.id);
      const value = v?.value ?? null;
      return { id: a.id, name: a.name, type: a.type as core.AssetType, currency: a.currency, value, valuedAt: v?.date ?? null, source: v?.source ?? null,
        baseValue: value == null ? null : this.toBase(value, a.currency, upTo), notes: a.notes };
    }).filter((a) => a.value != null);
  }

  liabilitiesAt(upTo: ISODate = this.asOf) {
    const bals = new Map(this.latestBy('liability_balances', 'liability_id', 'outstanding', upTo).map((v) => [v.ref, v]));
    return this.db.all('SELECT * FROM liabilities WHERE user_id = ? AND archived = 0', this.userId).map((l) => {
      const b = bals.get(l.id);
      const outstanding = b?.value ?? null;
      return { id: l.id, name: l.name, type: l.type as core.LiabilityType, currency: l.currency, interestRate: l.interest_rate, monthlyPayment: l.monthly_payment,
        outstanding, asOf: b?.date ?? null, baseValue: outstanding == null ? null : this.toBase(outstanding, l.currency, upTo) };
    }).filter((l) => l.outstanding != null);
  }

  portfolio(upTo: ISODate = this.asOf) {
    const positions = this.db.all('SELECT * FROM investment_positions WHERE user_id = ? ORDER BY name', this.userId);
    return positions.map((p) => {
      const txs = this.db.all('SELECT * FROM investment_transactions WHERE position_id = ? AND date <= ? ORDER BY date, id', p.id, upTo).map((t) => ({
        id: t.id, date: t.date, type: t.type, units: t.units, price: t.price, fee: t.fee, fxRate: t.fx_rate, amount: t.amount ?? undefined, withholding: t.withholding ?? undefined,
      })) as core.InvTx[];
      let state: core.PositionState | null = null, error: string | null = null;
      try { state = core.replayPosition(txs); } catch (e) { error = (e as Error).message; }
      const quote = this.db.get(
        `SELECT * FROM market_quotes WHERE position_id = ? AND as_of <= ? ORDER BY as_of DESC, id DESC LIMIT 1`, p.id, `${upTo}T23:59:59`);
      const fxNow = this.fx(p.currency, this.base, upTo);
      const buys = txs.filter((t) => t.type === 'buy');
      const bu = buys.reduce((s, t) => s + t.units, 0);
      const avgPriceAsset = bu > 0 ? buys.reduce((s, t) => s + t.units * t.price, 0) / bu : undefined;
      const avgFx = bu > 0 ? buys.reduce((s, t) => s + t.units * t.fxRate, 0) / bu : undefined;
      let valuation: core.Valuation | null = null;
      if (state && quote && fxNow) valuation = core.valuePosition(state, quote.price, fxNow.rate, avgPriceAsset, avgFx);
      const valueBase = state ? (valuation ? valuation.marketValueBase : state.investedBase) : 0;
      return {
        id: p.id, name: p.name, ticker: p.ticker, isin: p.isin, market: p.market, assetClass: p.asset_class, currency: p.currency, accountId: p.account_id ?? null,
        source: p.source, state, error, quote: quote ? { price: quote.price, asOf: quote.as_of, source: quote.source, status: quote.status, currency: quote.currency, timezone: quote.timezone } : null,
        fx: fxNow, valuation, valueBaseMinor: Math.round(valueBase * 10 ** core.exponent(this.base)),
        valuedAtCost: !valuation, txs,
      };
    });
  }

  netWorthAt(upTo: ISODate = this.asOf) {
    const accounts = this.balances(upTo).filter((a) => !a.archived || a.balance !== 0);
    const assets = this.assetsAt(upTo);
    const liabilities = this.liabilitiesAt(upTo);
    const positions = this.portfolio(upTo).filter((p) => p.state && p.state.units > 0);
    const items: core.WealthItem[] = [
      ...accounts.map((a) => ({ bucket: core.bucketForAccount(a.type), baseValue: a.baseValue, label: a.name })),
      ...assets.map((a) => ({ bucket: core.bucketForAsset(a.type), baseValue: a.baseValue, label: a.name })),
      ...positions.map((p) => ({ bucket: 'invested' as const, baseValue: p.valueBaseMinor, label: p.name })),
      ...liabilities.map((l) => ({ bucket: 'debt' as const, baseValue: l.baseValue, label: l.name })),
    ];
    const nw = core.netWorth(items);
    const investedCost = positions.reduce((s, p) => s + Math.round((p.state?.investedBase ?? 0) * 10 ** core.exponent(this.base)), 0);
    return { ...nw, accounts, assetItems: assets, liabilityItems: liabilities, positions, investedCost };
  }

  liquidNow(): number {
    return this.balances().filter((a) => core.bucketForAccount(a.type) === 'liquidity' && a.baseValue != null)
      .reduce((s, a) => s + (a.baseValue as number), 0);
  }

  // ─── Flows & budgets ──────────────────────────────────────────────────
  month(month: YearMonth) { return core.summarizeMonth(this.txs, month); }

  budget(month: YearMonth) {
    const s = this.month(month);
    const weekRef = core.monthOf(this.asOf) === month ? this.asOf : `${month}-${String(core.daysInMonth(month)).padStart(2, '0')}`;
    const expenseCats = this.categories.filter((c) => c.kind === 'expense');
    const lines = expenseCats.map((c) => {
      const lim = core.limitFor(this.limits, c.id, month);
      const spent = s.byCategory.get(c.id) ?? 0;
      const line = core.budgetLine(lim?.monthly ?? null, spent);
      const weekSpent = core.weekConsumption(this.txs, weekRef, c.id);
      return {
        categoryId: c.id, name: c.name, group: c.grp as core.BudgetGroup, color: c.color, archived: !!c.archived, ...line,
        weekly: lim?.weekly ?? null, weekSpent, weekLine: core.budgetLine(lim?.weekly ?? null, weekSpent), effectiveFrom: lim?.effectiveFrom ?? null,
      };
    }).filter((l) => !l.archived || l.spent !== 0 || l.budget != null);
    const uncategorized = s.byCategory.get(null) ?? 0;
    const totalBudget = lines.reduce((a, l) => a + (l.budget ?? 0), 0);
    const totalSpent = s.expenses;
    const budgetedSpent = lines.filter((l) => l.budget != null).reduce((a, l) => a + l.spent, 0);
    const byGroup: Record<string, { budget: number; spent: number }> = {};
    for (const l of lines) {
      byGroup[l.group] ??= { budget: 0, spent: 0 };
      byGroup[l.group].budget += l.budget ?? 0; byGroup[l.group].spent += l.spent;
    }
    return { month, lines, uncategorized, totalBudget, totalSpent, budgetedSpent, remaining: totalBudget > 0 ? totalBudget - totalSpent : null, byGroup, summary: s };
  }

  /** Planned monthly income: expected income setting, or the onboarding report. */
  plannedIncome(): number {
    return this.settings.monthly_income_expected || 0;
  }

  evolution(from: YearMonth, to: YearMonth) {
    let cumulative = 0;
    return core.monthRange(from, to).map((m) => {
      const b = this.budget(m);
      const end = `${m}-${String(core.daysInMonth(m)).padStart(2, '0')}` as ISODate;
      const nw = this.netWorthAt(end < this.asOf ? end : this.asOf);
      cumulative += b.summary.realSaving;
      return {
        month: m, income: b.summary.income, expenses: b.summary.expenses, budget: b.totalBudget, deviation: b.totalBudget > 0 ? b.summary.expenses - b.totalBudget : null,
        realSaving: b.summary.realSaving, savingContrib: b.summary.saving, investmentContrib: b.summary.investment, savingsRate: b.summary.savingsRate,
        cumulativeSaving: cumulative, netWorth: nw.netWorth, liquidity: nw.buckets.liquidity, invested: nw.buckets.invested, txCount: b.summary.txCount,
      };
    });
  }

  firstMonth(): YearMonth {
    const t = this.txs[0]?.date;
    const a = this.accounts.map((x) => x.opening_date).sort()[0];
    const cands = [t, a].filter(Boolean) as string[];
    return cands.length ? core.monthOf(cands.sort()[0]) : core.monthOf(this.asOf);
  }

  // ─── Calendar & safe-to-spend ─────────────────────────────────────────
  scheduled(): Row[] {
    return this.db.all('SELECT * FROM scheduled_payments WHERE user_id = ? AND active = 1 ORDER BY next_date', this.userId);
  }

  /** Occurrences of scheduled items in [from, to], skipping those already registered as transactions. */
  occurrences(from: ISODate, to: ISODate) {
    const out: Array<{ id: number; name: string; kind: string; amount: number; date: ISODate; accountId: number | null; alreadyRegistered: boolean }> = [];
    for (const s of this.scheduled()) {
      let d = s.next_date as ISODate;
      let guard = 0;
      while (d <= to && guard++ < 400) {
        if (d >= from) {
          const registered = this.txs.some((t) => (t.scheduledPaymentId === s.id && t.date === d) || (
            Math.abs(t.amount) === s.amount && Math.abs(core.diffDays(t.date, d)) <= 3 && (s.account_id == null || t.accountId === s.account_id) &&
            ((s.kind === 'income' && t.kind === 'income') || (s.kind !== 'income' && t.kind === s.kind))));
          out.push({ id: s.id, name: s.name, kind: s.kind, amount: s.amount, date: d, accountId: s.account_id, alreadyRegistered: registered });
        }
        if (s.frequency === 'once') break;
        d = nextOccurrence(d, s.frequency);
      }
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  safeToSpend() {
    const month = core.monthOf(this.asOf);
    const end = `${month}-${String(core.daysInMonth(month)).padStart(2, '0')}`;
    const occ = this.occurrences(this.asOf, end).filter((o) => !o.alreadyRegistered);
    // Movements already registered with a future date have not touched balances yet:
    // subtract them once here (their calendar occurrence is already marked as registered).
    const futureOut = this.txs.filter((t) => t.date > this.asOf && t.date <= end && ['expense', 'saving', 'investment'].includes(t.kind))
      .reduce((s, t) => s + t.baseAmount, 0);
    const pendingPayments = occ.filter((o) => o.kind === 'expense').reduce((s, o) => s + o.amount, 0) + futureOut;
    const scheduledContrib = occ.filter((o) => o.kind === 'saving' || o.kind === 'investment').reduce((s, o) => s + o.amount, 0);
    const m = this.month(month);
    const targetLeft = Math.max(0, (this.settings.monthly_saving_target ?? 0) - m.saving - m.investment);
    const pendingContributions = Math.max(scheduledContrib, targetLeft);
    const b = this.budget(month);
    const r = core.safeToSpend({
      asOf: this.asOf, liquid: this.liquidNow(), pendingPayments, pendingContributions, reserve: this.settings.min_balance ?? 0,
      remainingBudget: b.totalBudget > 0 ? b.totalBudget - b.totalSpent - pendingPayments : null,
    });
    return { ...r, pendingItems: occ };
  }

  // ─── Health ───────────────────────────────────────────────────────────
  health() {
    const cur = core.monthOf(this.asOf);
    const first = this.firstMonth();
    const months = core.monthRange(core.shiftMonth(cur, -6), core.shiftMonth(cur, -1)).filter((m) => m >= first && this.month(m).txCount > 0);
    const sums = months.map((m) => this.month(m));
    const nw = this.netWorthAt();
    const b = this.budget(cur);
    const essentialBudget = b.byGroup.essential?.budget ?? 0;
    const essentialActual = months.length ? sums.reduce((s, m) => s + this.essentialSpent(m.month), 0) / months.length : 0;
    const essential = essentialBudget > 0 ? essentialBudget : essentialActual > 0 ? essentialActual : null;
    const in30 = core.addDays(this.asOf, 30);
    const upcoming = this.occurrences(this.asOf, in30).filter((o) => !o.alreadyRegistered && o.kind === 'expense').reduce((s, o) => s + o.amount, 0);
    const cardDebt = nw.accounts.filter((a) => a.type === 'credit_card' && (a.baseValue ?? 0) < 0).reduce((s, a) => s - (a.baseValue as number), 0);
    const debtPayments = nw.liabilityItems.some((l) => l.monthlyPayment != null) ? nw.liabilityItems.reduce((s, l) => s + (l.monthlyPayment ?? 0), 0) : (nw.liabilityItems.length ? null : 0);
    const r = core.healthScore({
      liquid: nw.buckets.liquidity, upcoming30d: upcoming, cardDebt,
      monthlyIncome: sums.map((m) => m.income), monthlyConsumption: sums.map((m) => m.expenses),
      essentialMonthly: essential, incomeVariable: !!this.settings.income_variable,
      monthlyDebtPayments: debtPayments, totalAssets: nw.assets, totalLiabilities: nw.liabilities,
      assetClasses: { ...nw.buckets },
    });
    return { ...r, monthsUsed: months, methodology: core.HEALTH_METHODOLOGY, weights: core.HEALTH_WEIGHTS };
  }

  essentialSpent(month: YearMonth): number {
    const ess = new Set(this.categories.filter((c) => c.grp === 'essential').map((c) => c.id));
    const s = this.month(month);
    let t = 0;
    for (const [k, v] of s.byCategory) if (k != null && ess.has(k)) t += v;
    return t;
  }

  subscriptions() {
    const detected = core.detectSubscriptions(
      this.txs.filter((t) => t.kind === 'expense').map((t) => ({ id: t.id, date: t.date, concept: t.concept, amount: t.baseAmount, accountId: t.accountId ?? null })),
      this.asOf,
    );
    const status = new Map(this.db.all('SELECT key, status, note FROM subscriptions WHERE user_id = ?', this.userId).map((r) => [r.key, r]));
    const accName = new Map(this.accounts.map((a) => [a.id, a.name]));
    return {
      items: detected.map((d) => ({ ...d, status: status.get(d.key)?.status ?? 'detected', note: status.get(d.key)?.note ?? null, accountName: d.accountId ? accName.get(d.accountId) ?? null : null }))
        .filter((d) => d.status !== 'ignored'),
      duplicates: core.possibleDuplicateSubscriptions(detected),
    };
  }
}

export function nextOccurrence(d: ISODate, freq: string): ISODate {
  switch (freq) {
    case 'weekly': return core.addDays(d, 7);
    case 'monthly': return core.addMonths(d, 1);
    case 'quarterly': return core.addMonths(d, 3);
    case 'yearly': return core.addMonths(d, 12);
    default: return core.addDays(d, 36500);
  }
}

export function rowToTx(r: Row): Tx {
  return {
    id: r.id, date: r.date, kind: r.kind, amount: r.amount, baseAmount: r.base_amount, accountId: r.account_id, toAccountId: r.to_account_id,
    toAmount: r.to_amount, categoryId: r.category_id, concept: r.concept, currency: r.currency, fxRate: r.fx_rate, fxSource: r.fx_source,
    paymentMethod: r.payment_method, notes: r.notes, source: r.source, categoryName: r.category_name ?? null,
    scheduledPaymentId: r.scheduled_payment_id ?? null,
  };
}

