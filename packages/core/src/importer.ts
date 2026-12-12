/**
 * CSV/Excel import helpers: parsing, column mapping, validation and duplicate
 * detection (spec §28). Excel files are converted to rows by the API and then
 * go through the same pipeline.
 */
import { parseDate, diffDays, type ISODate } from './dates.ts';
import { parseDecimal } from './money.ts';
import { merchantKey } from './subscriptions.ts';
import { TX_KINDS, type TxKind } from './ledger.ts';

/** RFC-4180 CSV parser with delimiter auto-detection (; , or tab). */
export function parseCSV(text: string, delimiter?: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = delimiter ?? ([';', ',', '\t'].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]);
  const rows: string[][] = [];
  let row: string[] = [], field = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export function toCSV(rows: Array<Array<string | number | null | undefined>>, delim = ';'): string {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v);
    return /[";\n\r,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(esc).join(delim)).join('\r\n');
}

export type ImportField = 'date' | 'concept' | 'amount' | 'debit' | 'credit' | 'category' | 'kind' | 'notes' | 'paymentMethod' | 'currency';

const SYNONYMS: Record<ImportField, string[]> = {
  date: ['fecha', 'date', 'f. valor', 'fecha valor', 'fecha operacion', 'fecha operación', 'f. operacion', 'booking date'],
  concept: ['concepto', 'descripcion', 'descripción', 'description', 'concept', 'detalle', 'movimiento', 'beneficiario', 'payee'],
  amount: ['importe', 'amount', 'cantidad', 'valor', 'importe eur', 'importe (€)'],
  debit: ['cargo', 'debe', 'debit', 'gasto', 'salida'],
  credit: ['abono', 'haber', 'credit', 'ingreso', 'entrada'],
  category: ['categoria', 'categoría', 'category'],
  kind: ['tipo', 'type', 'tipo de movimiento'],
  notes: ['notas', 'notes', 'observaciones', 'comentario'],
  paymentMethod: ['metodo de pago', 'método de pago', 'payment method', 'medio de pago'],
  currency: ['divisa', 'moneda', 'currency'],
};

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/** Finds the header row (first row matching ≥2 known fields) and maps columns. */
export function detectColumns(rows: string[][]): { headerRow: number; map: Partial<Record<ImportField, number>> } | null {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const map: Partial<Record<ImportField, number>> = {};
    rows[r].forEach((cell, idx) => {
      const n = norm(cell);
      for (const [field, syn] of Object.entries(SYNONYMS) as Array<[ImportField, string[]]>) {
        if (map[field] === undefined && syn.some((s) => norm(s) === n)) map[field] = idx;
      }
    });
    if (map.date !== undefined && (map.amount !== undefined || map.debit !== undefined || map.credit !== undefined)) return { headerRow: r, map };
  }
  return null;
}

export interface ImportRow {
  line: number;
  date: ISODate;
  concept: string;
  amount: number; // signed major units as found (negative = outflow)
  kind: TxKind;
  category?: string;
  notes?: string;
  paymentMethod?: string;
  currency?: string;
}

const KIND_WORDS: Record<string, TxKind> = {
  ingreso: 'income', income: 'income', gasto: 'expense', expense: 'expense', transferencia: 'transfer', transfer: 'transfer',
  ahorro: 'saving', saving: 'saving', inversion: 'investment', investment: 'investment', dividendo: 'dividend', dividend: 'dividend',
  devolucion: 'refund', refund: 'refund', reembolso: 'refund',
};

export function mapRows(rows: string[][], headerRow: number, map: Partial<Record<ImportField, number>>): { valid: ImportRow[]; errors: Array<{ line: number; error: string }> } {
  const valid: ImportRow[] = [];
  const errors: Array<{ line: number; error: string }> = [];
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r];
    const get = (f: ImportField) => (map[f] !== undefined ? (row[map[f]!] ?? '').trim() : '');
    const line = r + 1;
    const date = parseDate(get('date'));
    if (!date) { errors.push({ line, error: `Fecha no reconocida: "${get('date')}"` }); continue; }
    let amount: number | null = null;
    if (map.amount !== undefined) amount = parseDecimal(get('amount'));
    else {
      const d = get('debit') ? parseDecimal(get('debit')) : 0;
      const c = get('credit') ? parseDecimal(get('credit')) : 0;
      if (d === null || c === null) amount = null; else amount = (c ?? 0) - Math.abs(d ?? 0);
    }
    if (amount === null || amount === 0) { errors.push({ line, error: 'Importe vacío o no válido' }); continue; }
    const concept = get('concept') || '(sin concepto)';
    const explicitKind = KIND_WORDS[norm(get('kind'))];
    let kind: TxKind = explicitKind ?? (amount > 0 ? 'income' : 'expense');
    if (!TX_KINDS.includes(kind)) kind = amount > 0 ? 'income' : 'expense';
    valid.push({ line, date, concept, amount, kind, category: get('category') || undefined, notes: get('notes') || undefined, paymentMethod: get('paymentMethod') || undefined, currency: get('currency') || undefined });
  }
  return { valid, errors };
}

/** Stable fingerprint used to reject exact duplicates (same account, date, amount and merchant). */
export function fingerprint(t: { accountId?: number | null; date: string; amount: number; concept: string }): string {
  return [t.accountId ?? '-', t.date, Math.abs(Math.round(t.amount)), merchantKey(t.concept) || t.concept.toLowerCase().trim()].join('|');
}

/**
 * Probable duplicate: same account and absolute amount within ±2 days and the
 * same merchant key (or one side lacks a concept). Bank booking dates often
 * differ by a day or two from the date the user typed in manually.
 */
export function isProbableDuplicate(
  a: { accountId?: number | null; date: string; amount: number; concept: string },
  b: { accountId?: number | null; date: string; amount: number; concept: string },
): boolean {
  if ((a.accountId ?? null) !== (b.accountId ?? null)) return false;
  if (Math.abs(a.amount) !== Math.abs(b.amount)) return false;
  if (Math.abs(diffDays(a.date, b.date)) > 2) return false;
  const ka = merchantKey(a.concept), kb = merchantKey(b.concept);
  if (!ka || !kb) return true;
  return ka === kb || ka.includes(kb) || kb.includes(ka);
}
