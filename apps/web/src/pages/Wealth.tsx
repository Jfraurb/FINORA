import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as core from '@finora/core';
import { api, money, pct, fmtDate, base, toMajor } from '../api';
import { useApi, useRefresh, useAction, Modal, Field, Loading, Empty, Badge, Seg, Stat, Progress, SourceBadge } from '../ui';
import { LineChart, HBars, ScoreRing, DataTable } from '../charts';
import { useMe } from '../main';

type Tab = 'resumen' | 'cuentas' | 'activos' | 'deudas' | 'divisas' | 'salud';

export default function Wealth() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'resumen';
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="topbar"><h1>Patrimonio</h1></div>
      <Seg value={tab} onChange={(t) => setSp({ tab: t })} options={[['resumen', 'Resumen'], ['cuentas', 'Cuentas'], ['activos', 'Activos'], ['deudas', 'Deudas'], ['divisas', 'Divisas'], ['salud', 'Salud']]} />
      {tab === 'resumen' && <Summary />}
      {tab === 'cuentas' && <Accounts />}
      {tab === 'activos' && <Assets />}
      {tab === 'deudas' && <Liabilities />}
      {tab === 'divisas' && <Fx />}
      {tab === 'salud' && <Health />}
    </div>
  );
}

const compact = (v: number) => money(Math.round(v * 10 ** core.exponent(base())), base(), { compact: true });

function Summary() {
  const { tick } = useRefresh();
  const { data: w } = useApi<any>('/api/wealth', [tick]);
  const { data: evo } = useApi<any>('/api/evolution', [tick]);
  const { data: goals } = useApi<any>('/api/goals', [tick]);
  const [adding, setAdding] = useState(false);
  const act = useAction();
  if (!w) return <Loading />;
  const buckets = Object.entries(w.buckets as Record<string, number>).filter(([, v]) => v !== 0);
  const months = evo?.months.slice(-24) ?? [];
  return (
    <>
      <div className="hero">
        <div className="small" style={{ opacity: 0.8 }}>Patrimonio neto</div>
        <div className="num" style={{ fontSize: 34, fontWeight: 700 }}>{money(w.netWorth)}</div>
        <div className="row small" style={{ gap: 16, opacity: 0.9 }}><span>Activos {money(w.assetsTotal)}</span><span>Deudas {money(w.liabilitiesTotal)}</span></div>
      </div>
      {w.unvalued.length > 0 && <div className="banner warn">Sin valorar por falta de tipo de cambio: {w.unvalued.join(', ')}. Regístralo en Divisas; FINORA no inventa tipos.</div>}
      {w.positions.some((p: any) => p.atCost) && <div className="banner info">Algunas inversiones se valoran a precio de coste porque no tienen precio registrado.</div>}
      <div className="card"><h2>Composición</h2>{buckets.length ? <HBars items={buckets.map(([k, v]) => ({ label: core.WEALTH_BUCKET_LABEL[k as core.WealthBucket], value: v, sub: w.assetsTotal ? pct(v / w.assetsTotal, 0) : undefined }))} format={(v) => money(v)} color="var(--series-1)" /> : <Empty title="Sin activos registrados" />}</div>
      {months.length > 1 && <div className="card"><h2>Evolución</h2>
        <LineChart labels={months.map((m: any) => core.monthLabel(m.month, true))} series={[{ name: 'Patrimonio neto', color: 'var(--series-1)', values: months.map((m: any) => toMajor(m.netWorth)) }, { name: 'Liquidez', color: 'var(--series-2)', values: months.map((m: any) => toMajor(m.liquidity)) }]} format={compact} />
        <details><summary className="small">Ver datos</summary><DataTable labels={months.map((m: any) => core.monthLabel(m.month, true))} series={[{ name: 'Patrimonio neto', color: '', values: months.map((m: any) => toMajor(m.netWorth)) }, { name: 'Liquidez', color: '', values: months.map((m: any) => toMajor(m.liquidity)) }, { name: 'Invertido', color: '', values: months.map((m: any) => toMajor(m.invested)) }]} format={compact} /></details>
      </div>}
      <div className="row between"><h2 style={{ margin: 0 }}>Objetivos patrimoniales</h2><button className="btn sm primary" onClick={() => setAdding(true)}>Nuevo objetivo</button></div>
      {goals && (goals.wealth.length === 0 ? <div className="card"><Empty title="Sin objetivos patrimoniales">Por ejemplo: alcanzar 100.000 € de patrimonio neto o 50.000 € invertidos.</Empty></div> :
        <div className="grid md2">{goals.wealth.map((g: any) => <div key={g.id} className="card">
          <div className="row between"><h2 style={{ margin: 0 }}>{g.name}</h2><Badge tone={g.realism.verdict === 'realista' ? 'ok' : g.realism.verdict === 'no realista' ? 'bad' : g.realism.verdict === 'exigente' ? 'warn' : undefined}>{g.realism.verdict}</Badge></div>
          <div className="faint">{({ net_worth: 'Patrimonio neto', liquidity: 'Liquidez', invested: 'Patrimonio invertido' } as any)[g.measure]}{g.target_date ? ` · antes del ${fmtDate(g.target_date)}` : ''}</div>
          <div className="row between small" style={{ marginTop: 10 }}><span className="num"><b>{money(g.current)}</b> de {money(g.target)}</span><span>{pct(g.progress.pct, 0)}</span></div>
          <div style={{ margin: '6px 0' }}><Progress value={g.progress.pct} /></div>
          {g.progress.requiredMonthly != null && <div className="faint">Necesitas aumentar {money(g.progress.requiredMonthly)}/mes · tu ahorro medio: {money(goals.monthlySavingCapacity)}/mes</div>}
          {g.progress.estimatedDate && <div className="faint">A tu ritmo actual: {fmtDate(g.progress.estimatedDate)}</div>}
          <button className="btn sm danger" style={{ marginTop: 8 }} onClick={() => confirm('¿Eliminar objetivo?') && act(() => api(`/api/goals/wealth/${g.id}`, { method: 'DELETE' }), 'Eliminado')}>Eliminar</button>
        </div>)}</div>)}
      {adding && <WealthGoalModal onClose={() => setAdding(false)} />}
    </>
  );
}

function WealthGoalModal({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ name: '', measure: 'net_worth', target: '', targetDate: '' });
  const act = useAction();
  return (
    <Modal title="Nuevo objetivo patrimonial" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/goals/wealth', { body: { ...f, targetDate: f.targetDate || null } }), 'Objetivo creado')) onClose(); }}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Medida"><select value={f.measure} onChange={(e) => setF({ ...f, measure: e.target.value })}><option value="net_worth">Patrimonio neto</option><option value="liquidity">Liquidez</option><option value="invested">Patrimonio invertido</option></select></Field>
        <Field label="Objetivo"><input required inputMode="decimal" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} /></Field>
        <Field label="Fecha objetivo"><input type="date" value={f.targetDate} onChange={(e) => setF({ ...f, targetDate: e.target.value })} /></Field>
        <div className="full right"><button className="btn primary">Crear</button></div>
      </form>
    </Modal>
  );
}

// ─── Accounts ──────────────────────────────────────────────────────────
function Accounts() {
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/accounts', [tick]);
  const [edit, setEdit] = useState<any>(null);
  const [rec, setRec] = useState<any>(null);
  if (!data) return <Loading />;
  const active = data.accounts.filter((a: any) => !a.archived);
  const archived = data.accounts.filter((a: any) => a.archived);
  return (
    <>
      <div className="row between"><span className="muted small">Saldos calculados a partir del saldo inicial y tus movimientos.</span><button className="btn sm primary" onClick={() => setEdit({})}>Nueva cuenta</button></div>
      <div className="card"><div className="list">{active.map((a: any) => <div key={a.id} className="item">
        <div className="grow"><b className="small">{a.name}</b><div className="faint">{core.ACCOUNT_TYPE_LABEL[a.type as core.AccountType]}{a.institution ? ` · ${a.institution}` : ''} · {a.currency}</div>
          <div className="row wrap" style={{ gap: 4, marginTop: 4 }}><SourceBadge source={a.source} />{a.currency !== base() && (a.fx ? <Badge>1 {a.currency} = {a.fx.rate} {base()} · {fmtDate(a.fx.date)}</Badge> : <Badge tone="warn">Sin tipo de cambio</Badge>)}</div></div>
        <div className="right"><div className={`num ${a.balance < 0 ? 'neg' : ''}`}>{money(a.balance, a.currency)}</div>{a.currency !== base() && <div className="faint num">{money(a.baseValue)}</div>}
          <div className="row" style={{ gap: 4, marginTop: 4, justifyContent: 'flex-end' }}><button className="btn sm" onClick={() => setRec(a)}>Conciliar</button><button className="btn sm" onClick={() => setEdit(a)}>Editar</button></div></div>
      </div>)}</div></div>
      {archived.length > 0 && <details className="card"><summary className="small">Archivadas ({archived.length})</summary><div className="list">{archived.map((a: any) => <div key={a.id} className="item"><span className="grow small">{a.name}</span><span className="num">{money(a.balance, a.currency)}</span><button className="btn sm" onClick={() => setEdit(a)}>Editar</button></div>)}</div></details>}
      <div className="card"><h2>Conexión bancaria (Open Banking)</h2><p className="muted small">Integración pendiente. Se hará a través de un proveedor autorizado PSD2 con tu consentimiento explícito, acceso de solo lectura y renovación cada 180 días. FINORA nunca te pedirá ni guardará tus claves bancarias. Mientras tanto, registra movimientos a mano o importa el extracto en CSV/Excel desde Gastos.</p></div>
      {edit && <AccountModal acc={edit} onClose={() => setEdit(null)} />}
      {rec && <ReconcileModal acc={rec} onClose={() => setRec(null)} />}
    </>
  );
}

function AccountModal({ acc, onClose }: { acc: any; onClose: () => void }) {
  const { today } = useMe();
  const isNew = !acc.id;
  const [f, setF] = useState({ name: acc.name ?? '', type: acc.type ?? 'current', currency: acc.currency ?? base(), institution: acc.institution ?? '', openingBalance: '', openingDate: today });
  const act = useAction();
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body: any = { name: f.name, type: f.type, currency: f.currency, institution: f.institution || null };
    if (isNew) { body.openingBalance = f.openingBalance || 0; body.openingDate = f.openingDate; }
    if (await act(() => api(isNew ? '/api/accounts' : `/api/accounts/${acc.id}`, { method: isNew ? 'POST' : 'PUT', body }), 'Cuenta guardada')) onClose();
  };
  return (
    <Modal title={isNew ? 'Nueva cuenta' : acc.name} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Tipo"><select value={f.type} onChange={(e) => set('type', e.target.value)}>{core.ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{core.ACCOUNT_TYPE_LABEL[t]}</option>)}</select></Field>
        <Field label="Divisa"><select value={f.currency} onChange={(e) => set('currency', e.target.value)}>{Object.keys(core.CURRENCY_EXPONENT).map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Entidad"><input value={f.institution} onChange={(e) => set('institution', e.target.value)} /></Field>
        {isNew && <><Field label="Saldo inicial" hint="Para tarjetas, la deuda en negativo."><input inputMode="decimal" value={f.openingBalance} onChange={(e) => set('openingBalance', e.target.value)} /></Field>
          <Field label="Fecha del saldo inicial"><input type="date" value={f.openingDate} onChange={(e) => set('openingDate', e.target.value)} /></Field></>}
        <div className="full row between">
          {!isNew ? <div className="row"><button type="button" className="btn" onClick={async () => { if (await act(() => api(`/api/accounts/${acc.id}`, { method: 'PUT', body: { archived: !acc.archived } }), acc.archived ? 'Cuenta restaurada' : 'Cuenta archivada')) onClose(); }}>{acc.archived ? 'Restaurar' : 'Archivar'}</button>
            <button type="button" className="btn danger" onClick={async () => { if (confirm('¿Eliminar la cuenta? Solo es posible si no tiene movimientos.') && await act(() => api(`/api/accounts/${acc.id}`, { method: 'DELETE' }), 'Cuenta eliminada')) onClose(); }}>Eliminar</button></div> : <span />}
          <button className="btn primary">Guardar</button>
        </div>
      </form>
    </Modal>
  );
}

function ReconcileModal({ acc, onClose }: { acc: any; onClose: () => void }) {
  const [bal, setBal] = useState('');
  const [r, setR] = useState<any>(null);
  const act = useAction();
  const check = async (adjust: boolean) => {
    const res = await act(() => api(`/api/accounts/${acc.id}/reconcile`, { body: { balance: bal, adjust } }), adjust ? 'Ajuste registrado' : undefined);
    if (res) { setR(res); if (adjust) onClose(); }
  };
  return (
    <Modal title={`Conciliar ${acc.name}`} onClose={onClose}>
      <div className="form">
        <Field label="Saldo real que ves en tu banco" full><input inputMode="decimal" value={bal} onChange={(e) => { setBal(e.target.value); setR(null); }} /></Field>
        <div className="full right"><button className="btn" disabled={!bal} onClick={() => check(false)}>Comparar</button></div>
        {r && <div className="full">
          <div className="list"><div className="item"><span className="grow">Saldo calculado por FINORA</span><span className="num">{money(r.computed, acc.currency)}</span></div>
            <div className="item"><span className="grow">Saldo real</span><span className="num">{money(r.real, acc.currency)}</span></div>
            <div className="item"><b className="grow">Diferencia</b><b className={`num ${r.diff !== 0 ? 'neg' : 'pos'}`}>{money(r.diff, acc.currency, { signed: true })}</b></div></div>
          {r.diff === 0 ? <p className="small pos">Todo cuadra.</p> : <>
            <p className="small">Revisa si falta algún movimiento. Si prefieres, registra un ajuste visible y auditado por la diferencia (no se sobrescribe ningún dato).</p>
            <div className="right"><button className="btn primary" onClick={() => check(true)}>Registrar ajuste de {money(Math.abs(r.diff), acc.currency)}</button></div></>}
        </div>}
      </div>
    </Modal>
  );
}

// ─── Assets ────────────────────────────────────────────────────────────
function Assets() {
  const { tick } = useRefresh();
  const { data: w } = useApi<any>('/api/wealth', [tick]);
  const [adding, setAdding] = useState(false);
  const [val, setVal] = useState<any>(null);
  const act = useAction();
  if (!w) return <Loading />;
  return (
    <>
      <div className="row between"><span className="muted small">Inmuebles, vehículos, planes de pensiones y otros bienes. Las inversiones con operaciones se gestionan en Inversión.</span><button className="btn sm primary" onClick={() => setAdding(true)}>Nuevo activo</button></div>
      {w.assets.length === 0 ? <div className="card"><Empty title="Sin activos registrados" /></div> : <div className="card"><div className="list">{w.assets.map((a: any) => <details key={a.id} className="help">
        <summary><div className="row between grow"><span><b className="small">{a.name}</b><span className="faint"> · {core.ASSET_TYPE_LABEL[a.type as core.AssetType]}</span></span><span className="num">{a.baseValue == null ? <Badge tone="warn">Sin tipo de cambio</Badge> : money(a.baseValue)}</span></div></summary>
        <div className="faint">Última valoración: {a.valuations[0] ? `${money(a.valuations[0].value, a.currency)} el ${fmtDate(a.valuations[0].date)} (${a.valuations[0].source === 'manual' ? 'manual' : a.valuations[0].source})` : '—'}</div>
        {a.valuations.length > 1 && <ul className="faint">{a.valuations.slice(1, 8).map((v: any) => <li key={v.id}>{fmtDate(v.date)}: {money(v.value, a.currency)}</li>)}</ul>}
        <div className="row" style={{ marginTop: 8 }}><button className="btn sm" onClick={() => setVal(a)}>Nueva valoración</button><button className="btn sm danger" onClick={() => confirm('¿Archivar este activo? Su historial se conserva.') && act(() => api(`/api/assets/${a.id}`, { method: 'DELETE' }), 'Activo archivado')}>Archivar</button></div>
      </details>)}</div></div>}
      {adding && <AssetModal onClose={() => setAdding(false)} />}
      {val && <ValueModal title={`Valoración · ${val.name}`} path={`/api/assets/${val.id}/valuations`} field="value" onClose={() => setVal(null)} />}
    </>
  );
}

function AssetModal({ onClose }: { onClose: () => void }) {
  const { today } = useMe();
  const [f, setF] = useState({ name: '', type: 'real_estate', currency: base(), value: '', date: today, notes: '' });
  const act = useAction();
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  return (
    <Modal title="Nuevo activo" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/assets', { body: { ...f, notes: f.notes || null } }), 'Activo creado')) onClose(); }}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Tipo"><select value={f.type} onChange={(e) => set('type', e.target.value)}>{core.ASSET_TYPES.map((t) => <option key={t} value={t}>{core.ASSET_TYPE_LABEL[t]}</option>)}</select></Field>
        <Field label="Divisa"><select value={f.currency} onChange={(e) => set('currency', e.target.value)}>{Object.keys(core.CURRENCY_EXPONENT).map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Valor estimado"><input required inputMode="decimal" value={f.value} onChange={(e) => set('value', e.target.value)} /></Field>
        <Field label="Fecha de la valoración"><input type="date" value={f.date} onChange={(e) => set('date', e.target.value)} /></Field>
        <Field label="Notas" full><input value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        <div className="full right"><button className="btn primary">Crear</button></div>
      </form>
    </Modal>
  );
}

function ValueModal({ title, path, field, onClose }: { title: string; path: string; field: string; onClose: () => void }) {
  const { today } = useMe();
  const [v, setV] = useState('');
  const [d, setD] = useState(today);
  const act = useAction();
  return (
    <Modal title={title} onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api(path, { body: { [field]: v, date: d } }), 'Guardado')) onClose(); }}>
        <Field label={field === 'value' ? 'Valor' : 'Pendiente'}><input required inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /></Field>
        <Field label="Fecha"><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></Field>
        <p className="faint full">Se añade al historial; las valoraciones anteriores se conservan.</p>
        <div className="full right"><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}

// ─── Liabilities ───────────────────────────────────────────────────────
function Liabilities() {
  const { tick } = useRefresh();
  const { data: w } = useApi<any>('/api/wealth', [tick]);
  const [adding, setAdding] = useState(false);
  const [bal, setBal] = useState<any>(null);
  const act = useAction();
  if (!w) return <Loading />;
  const cards = w.accounts.filter((a: any) => a.type === 'credit_card' && a.balance < 0);
  return (
    <>
      <div className="row between"><span className="muted small">Hipotecas, préstamos y otras deudas. Las tarjetas con saldo negativo cuentan automáticamente.</span><button className="btn sm primary" onClick={() => setAdding(true)}>Nueva deuda</button></div>
      <div className="card"><div className="list">
        {w.liabilities.map((l: any) => <details key={l.id} className="help">
          <summary><div className="row between grow"><span><b className="small">{l.name}</b><span className="faint"> · {core.LIABILITY_TYPE_LABEL[l.type as core.LiabilityType]}{l.interest_rate != null ? ` · ${String(l.interest_rate).replace('.', ',')} %` : ''}</span></span><span className="num neg">{l.baseValue == null ? '—' : money(l.baseValue)}</span></div></summary>
          <div className="faint">{l.monthly_payment != null ? `Cuota ${money(l.monthly_payment, l.currency)}/mes · ` : 'Sin cuota registrada · '}saldo a {l.balances[0] ? fmtDate(l.balances[0].date) : '—'}</div>
          {l.balances.length > 1 && <ul className="faint">{l.balances.slice(1, 8).map((b: any) => <li key={b.id}>{fmtDate(b.date)}: {money(b.outstanding, l.currency)}</li>)}</ul>}
          <div className="row" style={{ marginTop: 8 }}><button className="btn sm" onClick={() => setBal(l)}>Actualizar saldo pendiente</button><button className="btn sm danger" onClick={() => confirm('¿Archivar esta deuda?') && act(() => api(`/api/liabilities/${l.id}`, { method: 'DELETE' }), 'Deuda archivada')}>Archivar</button></div>
        </details>)}
        {cards.map((a: any) => <div key={`c${a.id}`} className="item"><span className="grow small"><b>{a.name}</b> <span className="faint">· tarjeta</span></span><span className="num neg">{money(-a.balance, a.currency)}</span></div>)}
        {w.liabilities.length === 0 && cards.length === 0 && <Empty title="Sin deudas registradas" />}
      </div></div>
      {adding && <LiabilityModal onClose={() => setAdding(false)} />}
      {bal && <ValueModal title={`Saldo pendiente · ${bal.name}`} path={`/api/liabilities/${bal.id}/balances`} field="outstanding" onClose={() => setBal(null)} />}
    </>
  );
}

function LiabilityModal({ onClose }: { onClose: () => void }) {
  const { today } = useMe();
  const [f, setF] = useState({ name: '', type: 'loan', currency: base(), outstanding: '', interestRate: '', monthlyPayment: '', date: today });
  const act = useAction();
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  return (
    <Modal title="Nueva deuda" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/liabilities', { body: { ...f, interestRate: f.interestRate ? core.parseDecimal(f.interestRate) : null, monthlyPayment: f.monthlyPayment || null } }), 'Deuda creada')) onClose(); }}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Tipo"><select value={f.type} onChange={(e) => set('type', e.target.value)}>{core.LIABILITY_TYPES.map((t) => <option key={t} value={t}>{core.LIABILITY_TYPE_LABEL[t]}</option>)}</select></Field>
        <Field label="Divisa"><select value={f.currency} onChange={(e) => set('currency', e.target.value)}>{Object.keys(core.CURRENCY_EXPONENT).map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Pendiente de pago"><input required inputMode="decimal" value={f.outstanding} onChange={(e) => set('outstanding', e.target.value)} /></Field>
        <Field label="Interés anual (%)"><input inputMode="decimal" value={f.interestRate} onChange={(e) => set('interestRate', e.target.value)} /></Field>
        <Field label="Cuota mensual"><input inputMode="decimal" value={f.monthlyPayment} onChange={(e) => set('monthlyPayment', e.target.value)} /></Field>
        <Field label="Fecha del saldo"><input type="date" value={f.date} onChange={(e) => set('date', e.target.value)} /></Field>
        <div className="full right"><button className="btn primary">Crear</button></div>
      </form>
    </Modal>
  );
}

// ─── FX ────────────────────────────────────────────────────────────────
function Fx() {
  const { today } = useMe();
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/fx', [tick]);
  const [f, setF] = useState({ base: 'USD', quote: base(), rate: '', date: today, source: '' });
  const act = useAction();
  if (!data) return <Loading />;
  const curs = Object.keys(core.CURRENCY_EXPONENT);
  return (
    <>
      <div className="banner info">Proveedor automático de tipos de cambio: integración pendiente. Registra el tipo que aplicó tu banco o bróker (o uno oficial, como el del BCE) con su fecha y fuente. FINORA nunca inventa tipos: sin tipo registrado, el importe se muestra como "sin valorar".</div>
      <form className="card form" onSubmit={async (e) => { e.preventDefault(); const r = core.parseDecimal(f.rate); if (!r) return; if (await act(() => api('/api/fx', { body: { ...f, rate: r, source: f.source || 'manual' } }), 'Tipo registrado')) setF({ ...f, rate: '', source: '' }); }}>
        <Field label="1 unidad de"><select value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })}>{curs.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="equivale a (divisa)"><select value={f.quote} onChange={(e) => setF({ ...f, quote: e.target.value })}>{curs.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Tipo"><input required inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} placeholder="0,9234" /></Field>
        <Field label="Fecha"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Fuente" full><input value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} placeholder="BCE, extracto del banco…" maxLength={60} /></Field>
        <div className="full right"><button className="btn primary">Registrar</button></div>
      </form>
      <div className="card table-wrap">{data.rates.length === 0 ? <Empty title="Sin tipos registrados" /> :
        <table className="t"><thead><tr><th>Fecha</th><th>Par</th><th className="num">Tipo</th><th>Fuente</th><th></th></tr></thead>
          <tbody>{data.rates.map((r: any) => <tr key={r.id}><td>{fmtDate(r.date)}</td><td>{r.base}/{r.quote}</td><td className="num">{r.rate}</td><td>{r.source}</td><td>{r.user_id != null && <button className="btn sm" aria-label="Eliminar tipo" onClick={() => confirm('¿Eliminar este tipo?') && act(() => api(`/api/fx/${r.id}`, { method: 'DELETE' }), 'Eliminado')}>✕</button>}</td></tr>)}</tbody></table>}</div>
    </>
  );
}

// ─── Health ────────────────────────────────────────────────────────────
function Health() {
  const { tick } = useRefresh();
  const { data: h } = useApi<any>('/api/health', [tick]);
  if (!h) return <Loading />;
  const dims = Object.keys(h.dimensions) as core.HealthDimension[];
  return (
    <>
      <div className="card row" style={{ gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
        <ScoreRing value={h.total} />
        <div className="grow"><h2 style={{ margin: 0 }}>Salud financiera</h2>
          {h.complete ? <p className="muted small">Puntuación orientativa basada en {h.monthsUsed.length} meses de datos. No es una calificación crediticia.</p> :
            <p className="small"><Badge tone="warn">Evaluación incompleta</Badge> Faltan datos para dar una puntuación fiable: {h.missing.join(' ')}</p>}</div>
      </div>
      <div className="card"><h2>Dimensiones</h2><div className="list">{dims.map((d) => <div key={d} className="item"><div className="grow">
        <div className="row between"><b className="small">{h.labels[d]} <span className="faint">· peso {Math.round(h.weights[d] * 100)} %</span></b><span className="num small">{h.dimensions[d] == null ? 'Sin datos' : Math.round(h.dimensions[d])}</span></div>
        {h.dimensions[d] != null && <div style={{ margin: '6px 0' }}><Progress value={h.dimensions[d] / 100} tone={h.dimensions[d] < 40 ? 'bad' : h.dimensions[d] < 70 ? 'warn' : undefined} /></div>}
        <div className="faint">{h.methodology[d]}</div></div></div>)}</div></div>
      <div className="grid md2">
        {h.positives.length > 0 && <div className="card"><h2>Puntos fuertes</h2><ul className="small" style={{ paddingLeft: 18 }}>{h.positives.map((x: string) => <li key={x}>{x}</li>)}</ul></div>}
        {h.problems.length > 0 && <div className="card"><h2>A mejorar</h2><ul className="small" style={{ paddingLeft: 18 }}>{h.problems.map((x: string) => <li key={x}>{x}</li>)}</ul></div>}
      </div>
      {h.recommendations.length > 0 && <div className="card"><h2>Recomendaciones</h2><ol className="small" style={{ paddingLeft: 18 }}>{h.recommendations.map((x: string) => <li key={x}>{x}</li>)}</ol></div>}
      {h.history.filter((x: any) => x.total != null).length > 1 && <div className="card"><h2>Histórico</h2>
        <LineChart labels={h.history.filter((x: any) => x.total != null).map((x: any) => core.monthLabel(x.month, true))} series={[{ name: 'Puntuación', color: 'var(--series-1)', values: h.history.filter((x: any) => x.total != null).map((x: any) => x.total) }]} format={(v) => String(Math.round(v))} area={false} /></div>}
    </>
  );
}
