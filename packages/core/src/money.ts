/**
 * Money primitives. All amounts are stored as integers in the currency's
 * minor unit (cents for EUR, yen for JPY) to avoid floating-point drift.
 */

export const CURRENCY_EXPONENT: Record<string, number> = {
  EUR: 2, USD: 2, GBP: 2, CHF: 2, JPY: 0, CAD: 2, AUD: 2,
  SEK: 2, NOK: 2, DKK: 2, PLN: 2, CZK: 2, HUF: 2, MXN: 2, BRL: 2,
  CNY: 2, HKD: 2, SGD: 2, NZD: 2, KRW: 0, INR: 2, ZAR: 2, TRY: 2,
};

export const SUPPORTED_CURRENCIES = Object.keys(CURRENCY_EXPONENT);

export function exponent(currency: string): number {
  const e = CURRENCY_EXPONENT[currency.toUpperCase()];
  if (e === undefined) throw new Error(`Divisa no soportada: ${currency}`);
  return e;
}

/** Round half away from zero (commercial rounding). */
export function roundHalfAway(x: number): number {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

/**
 * Parse a decimal amount into minor units. Accepts numbers, "1234.56",
 * Spanish "1.234,56", "1234,5", "-12", "€ 3,20".
 */
export function toMinor(value: number | string, currency = 'EUR'): number {
  const e = exponent(currency);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Importe no válido');
    return roundHalfAway(value * 10 ** e);
  }
  const n = parseDecimal(value);
  if (n === null) throw new Error(`Importe no válido: "${value}"`);
  return roundHalfAway(n * 10 ** e);
}

/** Parse human decimal strings in Spanish or English notation. Returns null if invalid. */
export function parseDecimal(raw: string): number | null {
  let s = raw.trim().replace(/[\s€$£¥]|EUR|USD|GBP/gi, '');
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  if (s.endsWith('-')) { negative = !negative; s = s.slice(0, -1); }
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    // Whichever comes last is the decimal separator.
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma > -1) {
    // Spanish locale: a single comma is the decimal separator ("12,5").
    // Several commas can only be thousands separators ("1,234,567").
    if (s.split(',').length > 2) s = s.replace(/,/g, '');
    else s = s.replace(',', '.');
  } else if (lastDot > -1) {
    const parts = s.split('.');
    if (parts.length > 2) s = s.replace(/\./g, ''); // "1.234.567"
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return negative ? -n : n;
}

export function fromMinor(minor: number, currency = 'EUR'): number {
  return minor / 10 ** exponent(currency);
}

export function formatMoney(minor: number, currency = 'EUR', opts: { locale?: string; signed?: boolean; compact?: boolean } = {}): string {
  const e = exponent(currency);
  const fmt = new Intl.NumberFormat(opts.locale ?? 'es-ES', {
    style: 'currency', currency,
    minimumFractionDigits: opts.compact ? 0 : e,
    maximumFractionDigits: opts.compact ? 0 : e,
    signDisplay: opts.signed ? 'exceptZero' : 'auto',
    useGrouping: true,
  });
  return fmt.format(minor / 10 ** e);
}

/**
 * Convert an amount between currencies.
 * `rate` = units of `to` per 1 unit of `from` (e.g. EUR→USD 1.08).
 */
export function convertMinor(minor: number, from: string, to: string, rate: number): number {
  if (from.toUpperCase() === to.toUpperCase()) return minor;
  if (!(rate > 0)) throw new Error('Tipo de cambio no válido');
  const major = minor / 10 ** exponent(from);
  return roundHalfAway(major * rate * 10 ** exponent(to));
}

export function sum(values: number[]): number {
  let s = 0;
  for (const v of values) s += v;
  return s;
}

/** Ratio helper that never divides by zero. */
export function ratio(a: number, b: number): number | null {
  return b === 0 ? null : a / b;
}
