import { describe, it, expect } from 'vitest';
import {
  toMinor, parseDecimal, formatMoney, convertMinor,
  addMonths, isoWeek, parseDate, daysInMonth,
  summarizeMonth, accountBalances, validateTx, spendingPace, weekConsumption, type LedgerTx,
  limitFor, budgetLine, crossedThreshold,
  netWorth, bucketForAccount,
  healthScore, type HealthInput,
  compound, mortgage, requiredMonthly, monthsToTarget, monteCarlo, wealthProjection, financialIndependence,
  detectSubscriptions, merchantKey,
  safeToSpend, goalProgress, evaluatePurchase, goalRealism,
  buildReport, type OnboardingAnswers,
  investPlan, replayPosition, valuePosition, concentration,
  progressiveTax, ES_SAVINGS_SCALE, estimateSavingsTax, washSaleFlags,
  parseCSV, detectColumns, mapRows, fingerprint, isProbableDuplicate, toCSV,
} from '../src/index.ts';

const tx = (p: Partial<LedgerTx> & Pick<LedgerTx, 'kind' | 'date'>): LedgerTx => ({ amount: 1000, baseAmount: p.amount ?? 1000, ...p });

describe('money', () => {
  it('parses Spanish and English decimals', () => {
    expect(parseDecimal('1.234,56')).toBe(1234.56);
    expect(parseDecimal('1,234.56')).toBe(1234.56);
    expect(parseDecimal('-12,5')).toBe(-12.5);
    expect(parseDecimal('€ 3,20')).toBe(3.2);
    expect(parseDecimal('(45,00)')).toBe(-45);
    expect(parseDecimal('1.234.567')).toBe(1234567);
    expect(parseDecimal('abc')).toBeNull();
  });
  it('stores minor units without float drift', () => {
    expect(toMinor('0,1') + toMinor('0,2')).toBe(30);
    expect(toMinor(19.99)).toBe(1999);
    expect(toMinor('1500', 'JPY')).toBe(1500);
    expect(toMinor(-2.005)).toBe(-201);
  });
  it('converts between currencies with different exponents', () => {
    expect(convertMinor(10000, 'EUR', 'USD', 1.08)).toBe(10800);
    expect(convertMinor(10000, 'EUR', 'JPY', 160.5)).toBe(16050);
    expect(convertMinor(16050, 'JPY', 'EUR', 1 / 160.5)).toBe(10000);
    expect(convertMinor(500, 'EUR', 'EUR', 999)).toBe(500);
    expect(() => convertMinor(1, 'EUR', 'USD', 0)).toThrow();
  });
  it('formats in Spanish locale', () => {
    expect(formatMoney(123456)).toMatch(/1\.234,56\s€/);
  });
});

describe('dates', () => {
  it('adds months clamping end of month', () => {
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2025-12-15', 2)).toBe('2026-02-15');
  });
  it('computes ISO weeks', () => {
    expect(isoWeek('2026-01-01')).toMatchObject({ year: 2026, week: 1, monday: '2025-12-29' });
    expect(isoWeek('2027-01-01')).toMatchObject({ year: 2026, week: 53 });
  });
  it('parses bank date formats', () => {
    expect(parseDate('05/03/2026')).toBe('2026-03-05');
    expect(parseDate('5-3-26')).toBe('2026-03-05');
    expect(parseDate('2026-03-05T10:00')).toBe('2026-03-05');
    expect(parseDate('31/02/2026')).toBeNull();
    expect(daysInMonth('2026-02')).toBe(28);
  });
});

describe('ledger rules', () => {
  const txs: LedgerTx[] = [
    tx({ kind: 'income', date: '2026-03-01', amount: 200000, accountId: 1 }),
    tx({ kind: 'expense', date: '2026-03-02', amount: 50000, accountId: 1, categoryId: 10 }),
    tx({ kind: 'refund', date: '2026-03-05', amount: 5000, accountId: 1, categoryId: 10 }),
    tx({ kind: 'transfer', date: '2026-03-06', amount: 30000, accountId: 1, toAccountId: 2 }),
    tx({ kind: 'saving', date: '2026-03-07', amount: 20000, accountId: 1, toAccountId: 2 }),
    tx({ kind: 'investment', date: '2026-03-08', amount: 10000, accountId: 1, toAccountId: 3 }),
    tx({ kind: 'dividend', date: '2026-03-09', amount: 1500, accountId: 3 }),
    tx({ kind: 'expense', date: '2026-04-01', amount: 99999, accountId: 1 }),
  ];
  it('never counts transfers, saving or investment as income or consumption', () => {
    const s = summarizeMonth(txs, '2026-03');
    expect(s.income).toBe(201500);
    expect(s.expenses).toBe(45000); // 500 − 50 refund
    expect(s.saving).toBe(20000);
    expect(s.investment).toBe(10000);
    expect(s.transfers).toBe(30000);
    expect(s.realSaving).toBe(156500);
    expect(s.unallocated).toBe(126500);
    expect(s.byCategory.get(10)).toBe(45000);
    expect(s.savingsRate).toBeCloseTo(156500 / 201500);
  });
  it('keeps balances consistent: internal moves net to zero', () => {
    const b = accountBalances([{ id: 1, openingBalance: 0 }, { id: 2, openingBalance: 0 }, { id: 3, openingBalance: 0 }], txs, '2026-03-31');
    expect(b.get(1)).toBe(200000 - 50000 + 5000 - 30000 - 20000 - 10000);
    expect(b.get(2)).toBe(50000);
    expect(b.get(3)).toBe(11500);
    const total = [...b.values()].reduce((a, v) => a + v, 0);
    expect(total).toBe(201500 - 45000); // total change = income − consumption
  });
  it('credits the converted amount on cross-currency transfers', () => {
    const b = accountBalances([{ id: 1, openingBalance: 100000 }, { id: 2, openingBalance: 0 }],
      [tx({ kind: 'transfer', date: '2026-01-01', amount: 10000, accountId: 1, toAccountId: 2, toAmount: 10750 })]);
    expect(b.get(1)).toBe(90000);
    expect(b.get(2)).toBe(10750);
  });
  it('validates movements', () => {
    expect(validateTx(tx({ kind: 'transfer', date: '2026-01-01', accountId: 1 }))).toHaveLength(1);
    expect(validateTx(tx({ kind: 'transfer', date: '2026-01-01', accountId: 1, toAccountId: 1 })).length).toBeGreaterThan(0);
    expect(validateTx(tx({ kind: 'expense', date: '2026-01-01', amount: 0, baseAmount: 0 })).length).toBeGreaterThan(0);
    expect(validateTx(tx({ kind: 'expense', date: '2026-01-01', toAccountId: 2, accountId: 1 })).length).toBeGreaterThan(0);
  });
  it('computes pace and projection', () => {
    const p = spendingPace(30000, '2026-03', '2026-03-10', 62000);
    expect(p.daysElapsed).toBe(10);
    expect(p.avgDaily).toBe(3000);
    expect(p.projectedMonthEnd).toBe(93000);
    expect(p.paceIndex).toBeCloseTo((30000 / 62000) / (10 / 31));
    expect(spendingPace(30000, '2026-02', '2026-03-10').daysElapsed).toBe(28);
  });
  it('computes weekly consumption for the ISO week', () => {
    expect(weekConsumption(txs, '2026-03-04', 10)).toBe(45000);
  });
});

describe('budgets', () => {
  const versions = [
    { categoryId: 1, effectiveFrom: '2026-01', monthly: 30000, weekly: 7000 },
    { categoryId: 1, effectiveFrom: '2026-04', monthly: 40000, weekly: null },
  ];
  it('keeps history when future budgets change', () => {
    expect(limitFor(versions, 1, '2026-03')?.monthly).toBe(30000);
    expect(limitFor(versions, 1, '2026-04')?.monthly).toBe(40000);
    expect(limitFor(versions, 1, '2025-12')).toBeNull();
  });
  it('classifies states at 80/90/100 %', () => {
    expect(budgetLine(10000, 7900).state).toBe('ok');
    expect(budgetLine(10000, 8000).state).toBe('warn80');
    expect(budgetLine(10000, 9000).state).toBe('warn90');
    expect(budgetLine(10000, 10000).state).toBe('exceeded');
    expect(budgetLine(10000, 12000).deviation).toBe(2000);
    expect(budgetLine(null, 500).state).toBe('none');
    expect(crossedThreshold(10000, 9500)).toBe(0.9);
    expect(crossedThreshold(10000, 100)).toBeNull();
  });
});

describe('net worth', () => {
  it('is assets minus liabilities, overdrafts become liabilities', () => {
    const nw = netWorth([
      { bucket: bucketForAccount('current'), baseValue: 500000 },
      { bucket: bucketForAccount('credit_card'), baseValue: -30000 },
      { bucket: 'invested', baseValue: 1000000 },
      { bucket: 'real_estate', baseValue: 20000000 },
      { bucket: 'debt', baseValue: 15000000 },
      { bucket: 'invested', baseValue: null, label: 'AAPL sin tipo de cambio' },
    ]);
    expect(nw.assets).toBe(21500000);
    expect(nw.liabilities).toBe(15030000);
    expect(nw.netWorth).toBe(6470000);
    expect(nw.buckets.liquidity).toBe(500000);
    expect(nw.unvalued).toEqual(['AAPL sin tipo de cambio']);
  });
});

describe('health score', () => {
  const base: HealthInput = {
    liquid: 900000, upcoming30d: 100000, cardDebt: 0, monthlyIncome: [250000, 250000, 250000], monthlyConsumption: [180000, 190000, 170000],
    essentialMonthly: 120000, incomeVariable: false, monthlyDebtPayments: 0, totalAssets: 1500000, totalLiabilities: 0, assetClasses: { liquidity: 900000, invested: 600000 },
  };
  it('returns a complete score with all data', () => {
    const r = healthScore(base);
    expect(r.complete).toBe(true);
    expect(r.total).toBeGreaterThan(70);
    expect(r.dimensions.emergency).toBe(100);
  });
  it('does not invent a score when data is missing', () => {
    const r = healthScore({ ...base, monthlyIncome: [], monthlyConsumption: [], essentialMonthly: null, upcoming30d: 0, monthlyDebtPayments: null, totalAssets: 0, totalLiabilities: 0, assetClasses: {} });
    expect(r.complete).toBe(false);
    expect(r.total).toBeNull();
    expect(r.missing.length).toBeGreaterThan(2);
  });
  it('adapts the saving target to essential spending (low incomes not penalised)', () => {
    // Low income, 85 % essential: adapted target is 7.5 % (not 20 %); saving 7.5 % scores 100.
    const low = healthScore({ ...base, monthlyIncome: [100000, 100000, 100000], monthlyConsumption: [92500, 92500, 92500], essentialMonthly: 85000 });
    expect(low.dimensions.saving).toBe(100);
    // Higher income, low essentials: saving 6 % is below its 20 % target.
    const high = healthScore({ ...base, monthlyIncome: [500000, 500000, 500000], monthlyConsumption: [470000, 470000, 470000], essentialMonthly: 100000 });
    expect(high.dimensions.saving!).toBeLessThan(50);
  });
  it('asks a bigger buffer of variable incomes', () => {
    const fixed = healthScore({ ...base, liquid: 360000 });
    const variable = healthScore({ ...base, liquid: 360000, incomeVariable: true });
    expect(fixed.dimensions.emergency).toBe(100);
    expect(variable.dimensions.emergency).toBe(50);
  });
});

describe('simulators', () => {
  it('compound interest with zero return equals contributions', () => {
    const s = compound({ initial: 1000, monthly: 100, annualReturn: 0, annualFee: 0, inflation: 0, years: 5 });
    expect(s.at(-1)!.nominal).toBe(7000);
    expect(s.at(-1)!.gains).toBe(0);
  });
  it('compound interest matches closed form for a lump sum', () => {
    const s = compound({ initial: 10000, monthly: 0, annualReturn: 0.05, annualFee: 0, inflation: 0.02, years: 10 });
    expect(s.at(-1)!.nominal).toBeCloseTo(10000 * 1.05 ** 10, 0);
    expect(s.at(-1)!.real).toBeCloseTo((10000 * 1.05 ** 10) / 1.02 ** 10, 0);
  });
  it('fees reduce the final value', () => {
    const a = compound({ initial: 10000, monthly: 200, annualReturn: 0.06, annualFee: 0, inflation: 0, years: 20 }).at(-1)!;
    const b = compound({ initial: 10000, monthly: 200, annualReturn: 0.06, annualFee: 0.015, inflation: 0, years: 20 }).at(-1)!;
    expect(b.nominal).toBeLessThan(a.nominal);
    expect(b.fees).toBeGreaterThan(0);
  });
  it('mortgage payment (French system)', () => {
    const m = mortgage(150000, 0.03, 25);
    expect(m.payment).toBeCloseTo(711.32, 1);
    expect(m.schedule.at(-1)!.balance).toBeCloseTo(0, 0);
    expect(m.totalInterest).toBeCloseTo(m.totalPaid - 150000, 0);
  });
  it('required monthly and months to target are consistent', () => {
    const req = requiredMonthly(1000, 10000, 24, 0.03);
    const m = monthsToTarget(1000, 10000, req + 0.01, 0.03);
    expect(m).toBe(24);
    expect(requiredMonthly(0, 1200, 12)).toBe(100);
    expect(monthsToTarget(0, 1000, 0, 0)).toBeNull();
  });
  it('financial independence target uses the withdrawal rate', () => {
    expect(financialIndependence({ current: 0, monthlySaving: 1000, annualExpenses: 24000, withdrawalRate: 0.04, realReturn: 0.03 }).target).toBe(600000);
  });
  it('monte carlo is reproducible and ordered', () => {
    const a = monteCarlo({ initial: 10000, monthly: 100, meanReturn: 0.05, volatility: 0.15, annualFee: 0.002, years: 10, runs: 500, seed: 7 });
    const b = monteCarlo({ initial: 10000, monthly: 100, meanReturn: 0.05, volatility: 0.15, annualFee: 0.002, years: 10, runs: 500, seed: 7 });
    expect(a).toEqual(b);
    expect(a[10].p10).toBeLessThan(a[10].p50);
    expect(a[10].p50).toBeLessThan(a[10].p90);
  });
  it('wealth projection applies extraordinary expenses and inflation', () => {
    const base = { netWorth: 10000, investedShare: 0, monthlySaving: 100, monthlyInvesting: 0, cashReturn: 0, annualFee: 0, inflation: 0.02, taxRateOnGains: 0.19, years: 2 };
    const r = wealthProjection(base, 0.05);
    expect(r.at(-1)!.nominal).toBe(12400);
    const r2 = wealthProjection({ ...base, extraordinary: [{ year: 1, amount: 1000 }] }, 0.05);
    expect(r2.at(-1)!.nominal).toBe(11400);
    expect(r.at(-1)!.real).toBeCloseTo(12400 / 1.02 ** 2, 1);
  });
});

describe('subscriptions', () => {
  it('detects monthly subscriptions and price increases', () => {
    const subs = detectSubscriptions([
      { date: '2026-01-05', concept: 'COMPRA TARJ. STREAMFLIX 1234', amount: 1299, accountId: 1 },
      { date: '2026-02-05', concept: 'COMPRA TARJ. STREAMFLIX 5678', amount: 1299, accountId: 1 },
      { date: '2026-03-06', concept: 'Streamflix', amount: 1399, accountId: 1 },
      { date: '2026-03-10', concept: 'Supermercado Sol', amount: 5432 },
      { date: '2026-03-17', concept: 'Supermercado Sol', amount: 2210 },
      { date: '2026-03-18', concept: 'Supermercado Sol', amount: 8000 },
    ], '2026-03-20');
    expect(subs).toHaveLength(1);
    expect(subs[0].periodicity).toBe('monthly');
    expect(subs[0].priceIncrease).toEqual({ from: 1299, to: 1399 });
    expect(subs[0].annualCost).toBe(1399 * 12);
    expect(subs[0].nextDate >= '2026-03-20').toBe(true);
  });
  it('normalises merchants', () => {
    expect(merchantKey('PAGO RECIBO GYM-FIT 12/03')).toBe('gym fit');
  });
});

describe('planning', () => {
  it('safe to spend subtracts each obligation once and splits by days', () => {
    const s = safeToSpend({ asOf: '2026-03-22', liquid: 200000, pendingPayments: 50000, pendingContributions: 30000, reserve: 20000 });
    expect(s.available).toBe(100000);
    expect(s.daysLeft).toBe(10);
    expect(s.daily).toBe(10000);
    expect(s.weekly).toBe(70000);
  });
  it('safe to spend respects remaining budget and never goes negative', () => {
    expect(safeToSpend({ asOf: '2026-03-22', liquid: 200000, pendingPayments: 0, pendingContributions: 0, reserve: 0, remainingBudget: 5000 })).toMatchObject({ available: 5000, limitedBy: 'budget' });
    expect(safeToSpend({ asOf: '2026-03-22', liquid: 1000, pendingPayments: 5000, pendingContributions: 0, reserve: 0 }).available).toBe(0);
  });
  it('goal progress', () => {
    const g = goalProgress({ target: 1200000, current: 300000, targetDate: '2027-03-01', monthlyContribution: 50000, asOf: '2026-03-01' });
    expect(g.pct).toBeCloseTo(0.25);
    expect(g.gap).toBe(900000);
    expect(g.requiredMonthly).toBe(75000);
    expect(g.onTrack).toBe(false);
    expect(g.estimatedDate).toBe('2027-09-01');
    expect(goalRealism(75000, 100000).verdict).toBe('exigente');
  });
  it('purchase evaluation', () => {
    const ok = evaluatePurchase({ price: 50000, liquid: 1500000, pendingPayments: 0, essentialMonthly: 120000, emergencyMonthsTarget: 3, monthlySavingCapacity: 60000, netWorth: 3000000, monthlyIncome: 250000, investReturn: 0.05 });
    expect(ok.verdict).toBe('asumible');
    const bad = evaluatePurchase({ price: 120000, liquid: 100000, pendingPayments: 0, essentialMonthly: 120000, emergencyMonthsTarget: 3, monthlySavingCapacity: 0, netWorth: 100000, monthlyIncome: 150000, investReturn: 0.05 });
    expect(bad.verdict).toBe('no recomendable');
    expect(bad.liquidAfter).toBe(-20000);
  });
});

const answers = (o: Partial<OnboardingAnswers> = {}): OnboardingAnswers => ({
  economic: { age: 32, occupation: 'Empleado', country: 'ES', currency: 'EUR', incomeSource: 'Nómina', monthlyIncome: 250000, incomeType: 'fixed', additionalIncome: 0, payFrequency: 'monthly' },
  expenses: { housing: 80000, food: 30000, transport: 10000, leisure: 15000, subscriptions: 3000, shopping: 10000, travel: 5000, education: 2000, other: 5000 },
  patrimony: { bank: 500000, cash: 10000, savingsAccount: 200000, deposits: 0, stocks: 0, etf: 300000, funds: 0, crypto: 0, realEstate: 0, otherAssets: 0, debts: 100000, monthlyDebtPayment: 15000 },
  saving: { capacity: 80000, monthlyTarget: 50000, annualTarget: 600000, emergencyFund: 600000, personalGoals: '' },
  investing: { willing: 'yes', amount: 20000, capacity: 30000, experience: 2, knowledge: 2, horizonYears: 15, tolerance: 2, lossCapacity: 2, liquidityNeed: 2 },
  goals: ['invest', 'home'],
  ...o,
});

describe('onboarding report', () => {
  it('computes the financial profile', () => {
    const r = buildReport(answers());
    expect(r.monthlyExpenses).toBe(160000);
    expect(r.essentialExpenses).toBe(120000);
    expect(r.savingCapacity).toBe(90000);
    expect(r.netWorth).toBe(910000);
    expect(r.emergencyTarget).toBe(360000);
    expect(r.emergencyCovered).toBe(1);
    expect(r.investmentCapacity).toBe(72000);
    expect(r.riskProfile).toBe('dinámico');
    expect(r.priorityGoals).toEqual(['home', 'invest']);
  });
  it('caps the risk profile by financial capacity', () => {
    const r = buildReport(answers({ patrimony: { ...answers().patrimony, bank: 50000, savingsAccount: 0, cash: 0 } }));
    expect(r.riskProfile).toBe('conservador');
    expect(r.riskCappedBy).toMatch(/fondo de emergencia/);
    expect(r.investmentCapacity).toBe(0);
    expect(r.priorityGoals[0]).toBe('save');
  });
});

describe('invest', () => {
  it('recommends not investing yet without an emergency fund', () => {
    const p = investPlan({ requestedMonthly: 20000, investmentCapacity: 0, emergencyCovered: 0.4, highInterestDebt: false, horizonYears: 10, riskProfile: 'conservador' });
    expect(p.investNow).toBe(false);
    expect(p.scenarios.every((s) => !s.compatible)).toBe(true);
  });
  it('allocates exactly the amount and flags scenarios above the profile', () => {
    const p = investPlan({ requestedMonthly: 20000, investmentCapacity: 50000, emergencyCovered: 1, highInterestDebt: false, horizonYears: 8, riskProfile: 'equilibrado' });
    expect(p.investNow).toBe(true);
    for (const s of p.scenarios) expect(s.lines.reduce((a, l) => a + l.amount, 0)).toBe(20000);
    expect(p.scenarios.find((s) => s.key === 'balanced')!.compatible).toBe(true);
    expect(p.scenarios.find((s) => s.key === 'dynamic')!.compatible).toBe(false);
  });
  it('replays positions with FIFO and fees in cost basis', () => {
    const st = replayPosition([
      { date: '2025-01-10', type: 'buy', units: 10, price: 100, fee: 5, fxRate: 1 },
      { date: '2025-06-10', type: 'buy', units: 10, price: 120, fee: 5, fxRate: 1 },
      { date: '2026-01-10', type: 'sell', units: 15, price: 130, fee: 5, fxRate: 1 },
      { date: '2026-02-01', type: 'dividend', units: 0, price: 0, fee: 0, fxRate: 1, amount: 10, withholding: 1.9 },
    ]);
    // cost: lot1 1005 + half of lot2 602.5 = 1607.5 ; proceeds 1950 − 5 = 1945
    expect(st.realized[0].costBase).toBe(1607.5);
    expect(st.realized[0].gainBase).toBe(337.5);
    expect(st.units).toBe(5);
    expect(st.investedBase).toBe(602.5);
    expect(st.dividendsGross).toBe(10);
    expect(st.fees).toBe(15);
    expect(() => replayPosition([{ date: '2025-01-01', type: 'sell', units: 1, price: 1, fee: 0, fxRate: 1 }])).toThrow();
  });
  it('separates asset return from currency effect', () => {
    const st = replayPosition([{ date: '2025-01-01', type: 'buy', units: 10, price: 100, fee: 0, fxRate: 0.9 }]);
    const v = valuePosition(st, 110, 0.85, 100, 0.9);
    expect(v.marketValueBase).toBe(935);
    expect(v.unrealized).toBe(35);
    expect(v.assetReturnPct).toBeCloseTo(0.1);
    expect(v.fxEffectBase).toBe(-55);
  });
  it('detects concentration', () => {
    expect(concentration([{ name: 'A', assetClass: 'stock', value: 80 }, { name: 'B', assetClass: 'etf', value: 20 }]).warnings.length).toBeGreaterThan(0);
  });
});

describe('tax (Spain, estimates)', () => {
  it('applies the progressive savings scale', () => {
    expect(progressiveTax(6000, ES_SAVINGS_SCALE[2025])).toBe(1140);
    expect(progressiveTax(10000, ES_SAVINGS_SCALE[2025])).toBe(1140 + 840);
    expect(progressiveTax(400000, ES_SAVINGS_SCALE[2025])).toBeCloseTo(1140 + 9240 + 34500 + 27000 + 30000);
  });
  it('offsets losses against income up to 25 %', () => {
    const r = estimateSavingsTax({ year: 2025, gainsLosses: -1000, capitalIncome: 2000, withholdings: 0, foreignWithholding: 0 });
    expect(r.base).toBe(1500);
    expect(r.pendingLossesCarryForward.gains).toBe(-500);
    expect(estimateSavingsTax({ year: 2031, gainsLosses: 0, capitalIncome: 0, withholdings: 0, foreignWithholding: 0 }).scaleAssumed).toBe(true);
  });
  it('flags loss sales repurchased within two months', () => {
    expect(washSaleFlags([{ date: '2025-03-01', gain: -100 }], [{ date: '2025-04-15' }])).toEqual(['2025-03-01']);
    expect(washSaleFlags([{ date: '2025-03-01', gain: -100 }], [{ date: '2025-07-15' }])).toEqual([]);
  });
});

describe('import', () => {
  const csv = 'Extracto cuenta\nFecha;Concepto;Importe;Categoría\n01/03/2026;"NÓMINA; EMPRESA";2.500,00;\n02/03/2026;Supermercado;-45,30;Alimentación\nxx;Malo;1;\n03/03/2026;Vacío;;';
  it('parses, maps and validates bank CSV files', () => {
    const rows = parseCSV(csv);
    const det = detectColumns(rows)!;
    expect(det.headerRow).toBe(1);
    const { valid, errors } = mapRows(rows, det.headerRow, det.map);
    expect(valid).toHaveLength(2);
    expect(valid[0]).toMatchObject({ date: '2026-03-01', amount: 2500, kind: 'income', concept: 'NÓMINA; EMPRESA' });
    expect(valid[1]).toMatchObject({ amount: -45.3, kind: 'expense', category: 'Alimentación' });
    expect(errors).toHaveLength(2);
  });
  it('supports separate debit/credit columns', () => {
    const rows = parseCSV('Date,Description,Debit,Credit\n2026-01-02,Coffee,3.50,\n2026-01-03,Salary,,1000');
    const det = detectColumns(rows)!;
    const { valid } = mapRows(rows, det.headerRow, det.map);
    expect(valid.map((v) => v.amount)).toEqual([-3.5, 1000]);
  });
  it('detects duplicates', () => {
    const a = { accountId: 1, date: '2026-03-02', amount: 4530, concept: 'COMPRA TARJ SUPERMERCADO SOL 1234' };
    const b = { accountId: 1, date: '2026-03-03', amount: -4530, concept: 'Supermercado Sol' };
    expect(isProbableDuplicate(a, b)).toBe(true);
    expect(isProbableDuplicate(a, { ...b, date: '2026-03-08' })).toBe(false);
    expect(isProbableDuplicate(a, { ...b, accountId: 2 })).toBe(false);
    expect(fingerprint(a)).toBe(fingerprint({ ...a, concept: 'compra tarj supermercado sol 9999' }));
  });
  it('writes CSV safely', () => {
    expect(toCSV([['a;b', 'c"d']])).toBe('﻿"a;b";"c""d"');
  });
});
