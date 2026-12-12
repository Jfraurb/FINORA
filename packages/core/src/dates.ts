/** Date helpers working on ISO calendar dates (YYYY-MM-DD) with no timezone drift. */

export type ISODate = string; // YYYY-MM-DD
export type YearMonth = string; // YYYY-MM

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isISODate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function toUTC(date: ISODate): Date {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Fecha no válida: ${date}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

export function fromUTC(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function today(tz = 'Europe/Madrid'): ISODate {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function monthOf(date: ISODate): YearMonth {
  return date.slice(0, 7);
}

export function daysInMonth(month: YearMonth): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays(date: ISODate, n: number): ISODate {
  const d = toUTC(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUTC(d);
}

/** Add months clamping the day to the end of the target month (31 Jan + 1M = 28/29 Feb). */
export function addMonths(date: ISODate, n: number): ISODate {
  const [y, m, d] = date.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const ym = `${ny}-${String(nm).padStart(2, '0')}`;
  const day = Math.min(d, daysInMonth(ym));
  return `${ym}-${String(day).padStart(2, '0')}`;
}

export function shiftMonth(month: YearMonth, n: number): YearMonth {
  return addMonths(`${month}-01`, n).slice(0, 7);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(b).getTime() - toUTC(a).getTime()) / 86400000);
}

export function monthRange(from: YearMonth, to: YearMonth): YearMonth[] {
  const out: YearMonth[] = [];
  let cur = from;
  while (cur <= to) { out.push(cur); cur = shiftMonth(cur, 1); }
  return out;
}

/** ISO-8601 week: returns { year, week } and the Monday that starts it. */
export function isoWeek(date: ISODate): { year: number; week: number; monday: ISODate; sunday: ISODate } {
  const d = toUTC(date);
  const dow = (d.getUTCDay() + 6) % 7; // Monday=0
  const monday = new Date(d); monday.setUTCDate(d.getUTCDate() - dow);
  const thursday = new Date(monday); thursday.setUTCDate(monday.getUTCDate() + 3);
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Monday = new Date(jan4); jan4Monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
  const week = 1 + Math.round((monday.getTime() - jan4Monday.getTime()) / (7 * 86400000));
  const sunday = new Date(monday); sunday.setUTCDate(monday.getUTCDate() + 6);
  return { year, week, monday: fromUTC(monday), sunday: fromUTC(sunday) };
}

/** Parse common bank date formats: YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YY. */
export function parseDate(raw: string): ISODate | null {
  const s = raw.trim();
  if (isISODate(s.slice(0, 10)) && /^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (!m) return null;
  let y = +m[3];
  if (m[3].length === 2) y += y >= 70 ? 1900 : 2000;
  const iso = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isISODate(iso) ? iso : null;
}

const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export function monthLabel(month: YearMonth, short = false): string {
  const [y, m] = month.split('-').map(Number);
  const name = MONTHS_ES[m - 1];
  return short ? `${name.slice(0, 3)} ${String(y).slice(2)}` : `${name[0].toUpperCase()}${name.slice(1)} ${y}`;
}
