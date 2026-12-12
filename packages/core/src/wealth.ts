/**
 * Net worth = Assets − Liabilities (spec §9).
 * Every item is valued in the base currency by the caller, using a recorded
 * exchange rate; items with no rate are reported as unvalued, never guessed.
 */

export const ACCOUNT_TYPES = ['current', 'savings', 'cash', 'deposit', 'investment', 'credit_card'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  current: 'Cuenta corriente', savings: 'Cuenta remunerada', cash: 'Efectivo', deposit: 'Depósito',
  investment: 'Cuenta de inversión (efectivo en bróker)', credit_card: 'Tarjeta de crédito',
};

export const ASSET_TYPES = ['stock', 'etf', 'fund', 'crypto', 'bond', 'real_estate', 'vehicle', 'pension', 'other'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];
export const ASSET_TYPE_LABEL: Record<AssetType, string> = {
  stock: 'Acciones', etf: 'ETF', fund: 'Fondos', crypto: 'Criptomonedas', bond: 'Renta fija',
  real_estate: 'Inmuebles', vehicle: 'Vehículos', pension: 'Planes de pensiones', other: 'Otros activos',
};

export const LIABILITY_TYPES = ['mortgage', 'loan', 'credit', 'other'] as const;
export type LiabilityType = (typeof LIABILITY_TYPES)[number];
export const LIABILITY_TYPE_LABEL: Record<LiabilityType, string> = {
  mortgage: 'Hipoteca', loan: 'Préstamo', credit: 'Crédito / tarjeta', other: 'Otras deudas',
};

export type WealthBucket = 'liquidity' | 'term' | 'invested' | 'real_estate' | 'other';
export const WEALTH_BUCKET_LABEL: Record<WealthBucket, string> = {
  liquidity: 'Liquidez', term: 'Depósitos a plazo', invested: 'Patrimonio invertido', real_estate: 'Patrimonio inmobiliario', other: 'Otros activos',
};

/**
 * Accounts carry a signed balance. A negative balance (overdraft, credit card
 * spending) is counted as a liability by netWorth(), so cards map to liquidity.
 */
export function bucketForAccount(t: AccountType): WealthBucket {
  switch (t) {
    case 'current': case 'savings': case 'cash': case 'credit_card': return 'liquidity';
    case 'deposit': return 'term';
    case 'investment': return 'invested';
  }
}

export function bucketForAsset(t: AssetType): WealthBucket {
  switch (t) {
    case 'stock': case 'etf': case 'fund': case 'crypto': case 'bond': case 'pension': return 'invested';
    case 'real_estate': return 'real_estate';
    default: return 'other';
  }
}

export interface WealthItem {
  bucket: WealthBucket | 'debt';
  /** Value in base currency (minor). For debts: outstanding amount as a positive number. null = no exchange rate. */
  baseValue: number | null;
  label?: string;
}

export interface NetWorth {
  assets: number;
  liabilities: number;
  netWorth: number;
  buckets: Record<WealthBucket, number>;
  unvalued: string[];
}

export function netWorth(items: WealthItem[]): NetWorth {
  const buckets: Record<WealthBucket, number> = { liquidity: 0, term: 0, invested: 0, real_estate: 0, other: 0 };
  let assets = 0, liabilities = 0;
  const unvalued: string[] = [];
  for (const it of items) {
    if (it.baseValue == null) { unvalued.push(it.label ?? '¿?'); continue; }
    if (it.bucket === 'debt') {
      liabilities += Math.max(0, it.baseValue);
    } else {
      // A negative current-account balance (overdraft) is a liability, not negative liquidity.
      if (it.baseValue < 0) liabilities += -it.baseValue;
      else { assets += it.baseValue; buckets[it.bucket] += it.baseValue; }
    }
  }
  return { assets, liabilities, netWorth: assets - liabilities, buckets, unvalued };
}
