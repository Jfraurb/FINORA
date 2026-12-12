import { formatMoney, exponent } from '@finora/core';

export class ApiError extends Error {
  constructor(public status: number, message: string, public data: any) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Finora-Request': '1' };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  const res = await fetch(path, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, credentials: 'same-origin' });
  const isJson = res.headers.get('content-type')?.includes('json');
  const data = isJson ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Error ${res.status}`, data);
  return data as T;
}

/** Download a server-generated file (CSV, XLSX, PDF, JSON). */
export async function download(path: string, filename: string) {
  const res = await fetch(path, { credentials: 'same-origin' });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'No se pudo descargar');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

let BASE = 'EUR';
export const setBase = (c: string) => { BASE = c; };
export const base = () => BASE;
export const money = (minor: number | null | undefined, cur = BASE, o: { signed?: boolean; compact?: boolean } = {}) =>
  minor == null ? '—' : formatMoney(minor, cur, o);
/** Major-unit (e.g. euros) number → formatted. */
export const moneyMajor = (major: number | null | undefined, cur = BASE, o: { signed?: boolean; compact?: boolean } = {}) =>
  major == null ? '—' : formatMoney(Math.round(major * 10 ** exponent(cur)), cur, o);
export const toMajor = (minor: number, cur = BASE) => minor / 10 ** exponent(cur);
export const pct = (x: number | null | undefined, d = 1) => (x == null || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(d).replace('.', ',')} %`);
export const fmtDate = (iso: string) => new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtDateTime = (iso: string) => new Date(iso.replace(' ', 'T') + (iso.includes('Z') || iso.length <= 10 ? '' : '')).toLocaleString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
