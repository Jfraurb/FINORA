import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import * as core from '@finura/core';

/** Reads the first worksheet of an .xlsx into string rows (dates → YYYY-MM-DD). */
export async function readSpreadsheet(buf: Buffer): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const out: string[] = [];
    for (let c = 1; c <= row.cellCount; c++) {
      const v = row.getCell(c).value as any;
      if (v instanceof Date) out.push(v.toISOString().slice(0, 10));
      else if (v && typeof v === 'object' && 'result' in v) out.push(String(v.result ?? ''));
      else if (v && typeof v === 'object' && 'richText' in v) out.push(v.richText.map((t: any) => t.text).join(''));
      else if (typeof v === 'number') out.push(String(v));
      else out.push(v == null ? '' : String(v));
    }
    rows.push(out);
  });
  return rows;
}

const NAVY = 'FF0B1F3A', EMERALD = 'FF10B981';

function styleHeader(ws: ExcelJS.Worksheet) {
  const h = ws.getRow(1);
  h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.columns.forEach((c) => { c.width = 16; });
}

export async function genericXlsx(name: string, header: string[], rows: Array<Array<string | number | null>>) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FINURA';
  const ws = wb.addWorksheet(name.slice(0, 30));
  ws.addRow(header);
  for (const r of rows) ws.addRow(r.map((v) => (typeof v === 'string' && /^-?\d+,\d+$/.test(v) ? Number(v.replace(',', '.')) : v)));
  styleHeader(ws);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const transactionsXlsx = (header: string[], rows: Array<Array<string | number | null>>) => genericXlsx('Movimientos', header, rows);

type Report = any;

export async function reportXlsx(r: Report) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FINURA';
  const e = core.exponent(r.base);
  const m = (x: number | null) => (x == null ? null : x / 10 ** e);
  const s = wb.addWorksheet('Resumen');
  s.addRow(['Concepto', `Importe (${r.base})`]);
  s.addRows([
    ['Ingresos', m(r.totals.income)], ['Gastos', m(r.totals.expenses)], ['Ahorro real', m(r.totals.realSaving)],
    ['Aportado a ahorro', m(r.totals.savingContrib)], ['Aportado a inversión', m(r.totals.investmentContrib)], ['Presupuesto', m(r.totals.budget)],
    ['Patrimonio inicial', m(r.netWorth.start)], ['Patrimonio final', m(r.netWorth.end)], ['Variación patrimonio', m(r.netWorth.change)],
    ['Cartera: coste', r.portfolio.invested], ['Cartera: valor', r.portfolio.value], ['Cartera: no realizado', r.portfolio.unrealized], ['Cartera: realizado en el periodo', r.portfolio.realized],
  ]);
  styleHeader(s); s.getColumn(1).width = 32;
  const c = wb.addWorksheet('Categorías');
  c.addRow(['Categoría', 'Grupo', 'Presupuesto', 'Gastado', 'Desviación']);
  for (const x of r.categories) c.addRow([x.name, x.group, m(x.budget), m(x.spent), m(x.deviation)]);
  styleHeader(c);
  const ev = wb.addWorksheet('Evolución');
  ev.addRow(['Mes', 'Ingresos', 'Gastos', 'Presupuesto', 'Desviación', 'Ahorro real', 'Patrimonio neto']);
  for (const x of r.months_detail) ev.addRow([x.month, m(x.income), m(x.expenses), m(x.budget), m(x.deviation), m(x.realSaving), m(x.netWorth)]);
  styleHeader(ev);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function reportPdf(r: Report, who: { name: string; demo: boolean }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Informe FINURA ${r.key}`, Author: 'FINURA' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const fmt = (x: number) => core.formatMoney(x, r.base);
    const label = r.period === 'month' ? core.monthLabel(r.key) : r.period === 'quarter' ? `Trimestre ${r.key}` : `Año ${r.key}`;
    doc.rect(0, 0, doc.page.width, 90).fill('#0B1F3A');
    doc.fill('#FFFFFF').fontSize(22).font('Helvetica-Bold').text('FINURA', 48, 30);
    doc.fontSize(10).font('Helvetica').text('Your money. Your future.', 48, 58);
    doc.fontSize(12).text(`Informe financiero · ${label}`, 300, 38, { width: 250, align: 'right' });
    doc.fill('#111827').moveDown(4);
    doc.y = 110;
    if (who.demo) { doc.fill('#B45309').fontSize(10).text('ENTORNO DE DEMOSTRACIÓN — DATOS FICTICIOS', { align: 'center' }); doc.fill('#111827').moveDown(0.5); }
    doc.fontSize(9).fill('#6B7280').text(`${who.name || ''} · Generado el ${new Date(r.generatedAt).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })}`).fill('#111827').moveDown();
    const row = (k: string, v: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(11).text(k, 48, y, { width: 300 });
      doc.text(v, 350, y, { width: 197, align: 'right' }); doc.moveDown(0.3);
    };
    const h = (t: string) => { doc.moveDown(0.6).font('Helvetica-Bold').fontSize(13).fill('#0B1F3A').text(t, 48).fill('#111827').moveDown(0.3); };
    h('Resumen');
    row('Ingresos', fmt(r.totals.income)); row('Gastos', fmt(r.totals.expenses)); row('Ahorro real', fmt(r.totals.realSaving), true);
    row('Tasa de ahorro', r.totals.income > 0 ? `${((r.totals.realSaving / r.totals.income) * 100).toFixed(1)} %` : '—');
    row('Aportado a ahorro', fmt(r.totals.savingContrib)); row('Aportado a inversión', fmt(r.totals.investmentContrib));
    row('Presupuesto del periodo', fmt(r.totals.budget)); row('Desviación', r.totals.budget ? fmt(r.totals.expenses - r.totals.budget) : '—');
    h('Patrimonio');
    row('Inicio del periodo', fmt(r.netWorth.start)); row('Final del periodo', fmt(r.netWorth.end)); row('Variación', fmt(r.netWorth.change), true);
    h('Gastos por categoría');
    for (const c of r.categories.slice(0, 18)) row(`${c.name}${c.budget ? ` (pres. ${fmt(c.budget)})` : ''}`, `${fmt(c.spent)}${c.deviation != null && c.deviation > 0 ? `  +${fmt(c.deviation)}` : ''}`);
    h('Inversiones');
    const e = 10 ** core.exponent(r.base);
    row('Capital aportado (coste)', fmt(Math.round(r.portfolio.invested * e))); row('Valor', fmt(Math.round(r.portfolio.value * e)));
    row('Resultado no realizado', fmt(Math.round(r.portfolio.unrealized * e))); row('Resultado realizado en el periodo', fmt(Math.round(r.portfolio.realized * e)));
    if (r.portfolio.atCost) doc.fontSize(8).fill('#6B7280').text('Algunas posiciones sin precio registrado se valoran a coste.').fill('#111827');
    doc.moveDown(2).fontSize(8).fill('#6B7280').text('Informe generado a partir de los datos registrados en FINURA. Las valoraciones con precios manuales o estimados se indican como tales. No constituye asesoramiento financiero ni fiscal.', { align: 'left' });
    doc.end();
  });
}
