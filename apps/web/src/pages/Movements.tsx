import { useMemo, useState } from 'react';
import * as core from '@finora/core';
import { api, ApiError, download, money, fmtDate, base } from '../api';
import { useApi, useRefresh, useAction, useToast, Modal, Field, Loading, Empty, Badge, SourceBadge, Seg } from '../ui';
import { useMe } from '../main';

const KIND_TONE: Record<core.TxKind, 'ok' | 'info' | undefined> = { income: 'ok', dividend: 'ok', refund: 'ok', expense: undefined, transfer: 'info', saving: 'info', investment: 'info' };
const METHODS = ['Tarjeta', 'Efectivo', 'Transferencia', 'Domiciliación', 'Bizum', 'Otro'];

export function TxForm({ tx, onClose, preset }: { tx?: any; onClose: () => void; preset?: Partial<any> }) {
  const { today } = useMe();
  const { data: accs } = useApi<any>('/api/accounts');
  const { data: cats } = useApi<any>('/api/categories');
  const toast = useToast();
  const { bump } = useRefresh();
  const [f, setF] = useState<any>(() => tx ? {
    date: tx.date, kind: tx.kind, concept: tx.concept, categoryId: tx.categoryId ?? '', amount: String(core.fromMinor(tx.amount, tx.currency)).replace('.', ','),
    accountId: tx.accountId ?? '', toAccountId: tx.toAccountId ?? '', toAmount: tx.toAmountMinor ? String(tx.toAmountMinor / 100).replace('.', ',') : '', fxRate: tx.fxSource === 'manual' ? String(tx.fxRate) : '',
    paymentMethod: tx.paymentMethod ?? '', notes: tx.notes ?? '',
  } : { date: today, kind: 'expense', concept: '', categoryId: '', amount: '', accountId: '', toAccountId: '', toAmount: '', fxRate: '', paymentMethod: 'Tarjeta', notes: '', ...preset });
  const [dups, setDups] = useState<any[] | null>(null);
  const [need, setNeed] = useState<{ fx?: boolean; to?: boolean }>({});
  const [busy, setBusy] = useState(false);
  const readOnly = tx && (tx.source === 'bank' || tx.source === 'broker');
  const accounts = (accs?.accounts ?? []).filter((a: any) => !a.archived);
  if (!f.accountId && accounts.length && !tx) setTimeout(() => setF((p: any) => p.accountId ? p : { ...p, accountId: accounts[0].id }));
  const acc = accounts.find((a: any) => a.id === Number(f.accountId));
  const to = accounts.find((a: any) => a.id === Number(f.toAccountId));
  const internal = core.INTERNAL_KINDS.includes(f.kind);
  const catKind = ['expense', 'refund'].includes(f.kind) ? 'expense' : ['income', 'dividend'].includes(f.kind) ? 'income' : null;
  const catList = (cats?.categories ?? []).filter((c: any) => c.kind === catKind && !c.archived);
  const showFx = need.fx || (acc && acc.currency !== base());
  const showTo = need.to || (to && acc && to.currency !== acc.currency);
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));

  const save = async (force = false) => {
    setBusy(true);
    const body = readOnly ? { categoryId: f.categoryId ? Number(f.categoryId) : null, notes: f.notes || null } : {
      date: f.date, kind: f.kind, concept: f.concept, amount: f.amount, categoryId: catKind && f.categoryId ? Number(f.categoryId) : null,
      accountId: f.accountId ? Number(f.accountId) : null, toAccountId: internal && f.toAccountId ? Number(f.toAccountId) : null,
      toAmount: showTo && f.toAmount ? f.toAmount : null, fxRate: showFx && f.fxRate ? Number(String(f.fxRate).replace(',', '.')) : null,
      paymentMethod: f.paymentMethod || null, notes: f.notes || null, scheduledPaymentId: preset?.scheduledPaymentId ?? null, force,
    };
    try {
      await api(tx ? `/api/transactions/${tx.id}` : '/api/transactions', { method: tx ? 'PUT' : 'POST', body });
      toast(tx ? 'Movimiento actualizado' : 'Movimiento registrado'); bump(); onClose();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setDups(e.data.duplicates);
      else if (e instanceof ApiError && (e.data?.needFx || e.data?.needToAmount)) { setNeed({ fx: e.data.needFx, to: e.data.needToAmount }); toast((e as Error).message, true); }
      else toast((e as Error).message, true);
    } finally { setBusy(false); }
  };
  const del = async () => { if (!confirm('¿Eliminar este movimiento?')) return; await api(`/api/transactions/${tx.id}`, { method: 'DELETE' }).then(() => { toast('Eliminado'); bump(); onClose(); }).catch((e) => toast(e.message, true)); };

  return (
    <Modal title={tx ? 'Editar movimiento' : 'Nuevo movimiento'} onClose={onClose}>
      {readOnly && <div className="banner info" style={{ marginBottom: 10 }}>Dato confirmado por {tx.source === 'bank' ? 'el banco' : 'el bróker'}: solo puedes cambiar la categoría y las notas.</div>}
      {!readOnly && <div className="seg" style={{ marginBottom: 12 }}>{(['expense', 'income', 'transfer', 'saving', 'investment', 'refund', 'dividend'] as core.TxKind[]).map((k) => <button key={k} className={f.kind === k ? 'on' : ''} onClick={() => set('kind', k)}>{core.TX_KIND_LABEL[k]}</button>)}</div>}
      {internal && <p className="faint" style={{ marginTop: 0 }}>{f.kind === 'transfer' ? 'Entre tus propias cuentas: no cuenta como ingreso ni gasto.' : 'Aportación: no cuenta como consumo. Indica la cuenta destino si la tienes registrada.'}</p>}
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label={`Importe${acc ? ` (${acc.currency})` : ''}`}><input required inputMode="decimal" placeholder="0,00" value={f.amount} disabled={readOnly} onChange={(e) => set('amount', e.target.value)} autoFocus={!tx} /></Field>
        <Field label="Fecha"><input type="date" required value={f.date} disabled={readOnly} onChange={(e) => set('date', e.target.value)} /></Field>
        <Field label="Concepto" full><input required maxLength={140} value={f.concept} disabled={readOnly} onChange={(e) => set('concept', e.target.value)} /></Field>
        {catKind && <Field label="Categoría"><select value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}><option value="">Sin categoría</option>{catList.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label={internal ? 'Cuenta origen' : 'Cuenta'}><select value={f.accountId} disabled={readOnly} onChange={(e) => set('accountId', e.target.value)}><option value="">— Sin cuenta —</option>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></Field>
        {internal && <Field label="Cuenta destino"><select value={f.toAccountId} disabled={readOnly} onChange={(e) => set('toAccountId', e.target.value)}><option value="">{f.kind === 'transfer' ? 'Selecciona…' : '— Externa / no registrada —'}</option>{accounts.filter((a: any) => a.id !== Number(f.accountId)).map((a: any) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></Field>}
        {showTo && <Field label={`Importe recibido (${to?.currency ?? ''})`} hint="El importe real abonado por tu banco tras el cambio."><input inputMode="decimal" value={f.toAmount} onChange={(e) => set('toAmount', e.target.value)} /></Field>}
        {showFx && <Field label={`Tipo de cambio ${acc?.currency ?? ''}→${base()}`} hint="1 unidad de la divisa = X en tu moneda principal. Déjalo vacío para usar el último tipo registrado."><input inputMode="decimal" value={f.fxRate} disabled={readOnly} onChange={(e) => set('fxRate', e.target.value)} /></Field>}
        {!internal && <Field label="Método de pago"><select value={f.paymentMethod} disabled={readOnly} onChange={(e) => set('paymentMethod', e.target.value)}><option value="">—</option>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></Field>}
        <Field label="Descripción / notas" full><textarea value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        {dups && <div className="banner warn full col" style={{ alignItems: 'stretch' }}>
          <b>Posible duplicado</b>
          {dups.map((d) => <div key={d.id} className="small">{fmtDate(d.date)} · {d.concept} · {money(d.amount, d.currency)}</div>)}
          <div className="row"><button type="button" className="btn sm" onClick={onClose}>Descartar</button><button type="button" className="btn sm primary" onClick={() => save(true)}>Guardar igualmente</button></div>
        </div>}
        <div className="full row between">
          {tx ? <button type="button" className="btn danger" onClick={del}>Eliminar</button> : <span />}
          <button className="btn primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const { data: accs } = useApi<any>('/api/accounts');
  const { data: cats } = useApi<any>('/api/categories');
  const [accountId, setAccountId] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const act = useAction();
  const toast = useToast();
  const upload = async (file: File) => {
    const form = new FormData();
    if (accountId) form.append('accountId', accountId);
    form.append('file', file);
    setBusy(true);
    try { const p = await api('/api/import/preview', { form }); p.rows = p.rows.map((r: any) => ({ ...r, include: !r.duplicate })); setPreview(p); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  const commit = async () => {
    const r = await act(() => api('/api/import/commit', { body: { filename: preview.filename, accountId: preview.accountId, rows: preview.rows, errors: preview.errors.length } }));
    if (r) { toast(`${r.imported} movimientos importados · ${r.duplicates} omitidos`); onClose(); }
  };
  const setRow = (i: number, k: string, v: any) => setPreview((p: any) => ({ ...p, rows: p.rows.map((r: any, j: number) => (j === i ? { ...r, [k]: v } : r)) }));
  return (
    <Modal title="Importar movimientos" onClose={onClose}>
      {!preview ? <div className="col">
        <p className="muted" style={{ margin: 0 }}>CSV o Excel (.xlsx) de tu banco. FINORA detecta columnas como Fecha, Concepto, Importe o Cargo/Abono, valida cada fila y marca posibles duplicados antes de guardar.</p>
        <Field label="Cuenta a la que pertenecen"><select value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">— Sin cuenta —</option>{accs?.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="Archivo"><input type="file" accept=".csv,.xlsx,text/csv" disabled={busy} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></Field>
      </div> : <div className="col">
        <div className="row wrap"><Badge tone="ok">{preview.rows.filter((r: any) => r.include).length} a importar</Badge><Badge tone="warn">{preview.rows.filter((r: any) => r.duplicate).length} posibles duplicados</Badge>{preview.errors.length > 0 && <Badge tone="bad">{preview.errors.length} filas con errores</Badge>}</div>
        {preview.errors.length > 0 && <details className="faint"><summary>Ver errores</summary>{preview.errors.map((e: any) => <div key={e.line}>Línea {e.line}: {e.error}</div>)}</details>}
        <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}><table className="t"><thead><tr><th></th><th>Fecha</th><th>Concepto</th><th>Tipo</th><th>Categoría</th><th className="num">Importe</th></tr></thead><tbody>
          {preview.rows.map((r: any, i: number) => <tr key={i} style={{ opacity: r.include ? 1 : 0.5 }}>
            <td><input type="checkbox" checked={r.include} onChange={(e) => setRow(i, 'include', e.target.checked)} aria-label="Incluir" /></td>
            <td>{r.date}</td><td>{r.concept}{r.duplicateReason && <div className="faint">{r.duplicateReason}</div>}</td>
            <td><select className="input" value={r.kind} onChange={(e) => setRow(i, 'kind', e.target.value)}>{(['income', 'expense', 'refund', 'saving', 'investment', 'dividend'] as core.TxKind[]).map((k) => <option key={k} value={k}>{core.TX_KIND_LABEL[k]}</option>)}</select></td>
            <td><select className="input" value={r.categoryId ?? ''} onChange={(e) => setRow(i, 'categoryId', e.target.value ? Number(e.target.value) : null)}><option value="">—</option>{cats?.categories.filter((c: any) => c.kind === (['expense', 'refund'].includes(r.kind) ? 'expense' : 'income')).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td>
            <td className="num">{r.amount.toLocaleString('es-ES', { minimumFractionDigits: 2 })}</td></tr>)}
        </tbody></table></div>
        <div className="row between"><button className="btn" onClick={() => setPreview(null)}>Otro archivo</button><button className="btn primary" onClick={commit}>Importar</button></div>
      </div>}
    </Modal>
  );
}

export default function Movements() {
  const { today } = useMe();
  const { tick } = useRefresh();
  const [month, setMonth] = useState(core.monthOf(today));
  const [kind, setKind] = useState('');
  const [cat, setCat] = useState('');
  const [acc, setAcc] = useState('');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [scope, setScope] = useState<'month' | 'all'>('month');
  const qs = new URLSearchParams({ ...(scope === 'month' ? { month } : {}), ...(kind ? { kind } : {}), ...(cat ? { categoryId: cat } : {}), ...(acc ? { accountId: acc } : {}), ...(q ? { q } : {}) }).toString();
  const { data, loading } = useApi<any>(`/api/transactions?${qs}`, [tick]);
  const { data: cats } = useApi<any>('/api/categories', [tick]);
  const { data: accs } = useApi<any>('/api/accounts', [tick]);
  const toast = useToast();
  const groups = useMemo(() => {
    const g = new Map<string, any[]>();
    for (const t of data?.transactions ?? []) { if (!g.has(t.date)) g.set(t.date, []); g.get(t.date)!.push(t); }
    return [...g.entries()];
  }, [data]);
  const totals = useMemo(() => {
    let inc = 0, exp = 0;
    for (const t of data?.transactions ?? []) { const e = core.flowEffect(t); inc += e.income; exp += e.consumption; }
    return { inc, exp };
  }, [data]);
  const sign = (t: any) => (['income', 'dividend', 'refund'].includes(t.kind) ? '+' : ['expense'].includes(t.kind) ? '−' : '');

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="topbar"><h1>Gastos</h1>
        <div className="row"><button className="btn sm" onClick={() => setImporting(true)}>Importar</button>
          <button className="btn sm" onClick={() => download('/api/export/transactions?format=xlsx', 'finora-movimientos.xlsx').catch((e) => toast(e.message, true))}>Excel</button>
          <button className="btn sm" onClick={() => download('/api/export/transactions?format=csv', 'finora-movimientos.csv').catch((e) => toast(e.message, true))}>CSV</button></div>
      </div>
      <div className="card col">
        <div className="row wrap">
          <Seg value={scope} onChange={setScope} options={[['month', 'Mes'], ['all', 'Todo']]} />
          {scope === 'month' && <div className="row"><button className="btn sm" onClick={() => setMonth(core.shiftMonth(month, -1))} aria-label="Mes anterior">‹</button><b className="small">{core.monthLabel(month)}</b><button className="btn sm" onClick={() => setMonth(core.shiftMonth(month, 1))} aria-label="Mes siguiente">›</button></div>}
        </div>
        <div className="form">
          <Field label="Buscar"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Concepto o nota" /></Field>
          <Field label="Tipo"><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Todos</option>{core.TX_KINDS.map((k) => <option key={k} value={k}>{core.TX_KIND_LABEL[k]}</option>)}</select></Field>
          <Field label="Categoría"><select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas</option>{cats?.categories.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Cuenta"><select value={acc} onChange={(e) => setAcc(e.target.value)}><option value="">Todas</option>{accs?.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        </div>
        <div className="row small"><span>Ingresos <b className="num pos">{money(totals.inc)}</b></span><span>Consumo <b className="num">{money(totals.exp)}</b></span><span className="faint">Transferencias, ahorro e inversión no cuentan como consumo.</span></div>
      </div>
      <div className="card">
        {loading && !data ? <Loading /> : groups.length === 0 ? <Empty title="No hay movimientos">Pulsa + para registrar el primero o importa un extracto.</Empty> :
          groups.map(([date, txs]) => <div key={date}>
            <div className="faint" style={{ padding: '10px 2px 2px', fontWeight: 600 }}>{fmtDate(date)}</div>
            <div className="list">{txs.map((t: any) => <div key={t.id} className="item click" onClick={() => setEdit(t)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setEdit(t)}>
              <div className="avatar">{(t.categoryName ?? core.TX_KIND_LABEL[t.kind as core.TxKind]).slice(0, 2).toUpperCase()}</div>
              <div className="grow"><div className="ellipsis"><b className="small">{t.concept}</b></div>
                <div className="faint ellipsis">{t.categoryName ?? core.TX_KIND_LABEL[t.kind as core.TxKind]}{t.accountName ? ` · ${t.accountName}` : ''}{t.toAccountName ? ` → ${t.toAccountName}` : ''}{t.paymentMethod ? ` · ${t.paymentMethod}` : ''}</div></div>
              <div className="right"><div className={`num ${['income', 'dividend', 'refund'].includes(t.kind) ? 'pos' : ''}`}>{sign(t)}{money(t.amount, t.currency)}</div>
                <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>{KIND_TONE[t.kind as core.TxKind] && <Badge tone={KIND_TONE[t.kind as core.TxKind]}>{core.TX_KIND_LABEL[t.kind as core.TxKind]}</Badge>}{t.source !== 'manual' && <SourceBadge source={t.source} />}</div>
                {t.currency !== base() && <div className="faint num">{money(t.baseAmount)} @ {t.fxRate?.toFixed(4)}</div>}</div>
            </div>)}</div>
          </div>)}
      </div>
      <button className="fab" onClick={() => setAdding(true)} aria-label="Añadir movimiento">+</button>
      {adding && <TxForm onClose={() => setAdding(false)} />}
      {edit && <TxForm tx={edit} onClose={() => setEdit(null)} />}
      {importing && <ImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}
