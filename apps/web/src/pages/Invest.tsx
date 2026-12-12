import { useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as core from '@finora/core';
import { api, ApiError, money, moneyMajor, pct, fmtDate, fmtDateTime, base, download } from '../api';
import { useApi, useRefresh, useAction, useToast, Modal, Field, Loading, Empty, Badge, Seg, Stat, SourceBadge } from '../ui';
import { LineChart, HBars, DataTable } from '../charts';
import { useMe } from '../main';

type Tab = 'cartera' | 'ai' | 'plan' | 'life' | 'sim' | 'tax';

export const ASSET_CLASS_LABEL: Record<string, string> = {
  stock: 'Acciones', etf: 'ETF', fund: 'Fondos', bond: 'Renta fija', crypto: 'Criptoactivos', reit: 'Inmobiliario cotizado', commodity: 'Materias primas', deposit: 'Depósitos', other: 'Otros',
};
const num = (s: string) => (s.trim() === '' ? undefined : core.parseDecimal(s) ?? NaN);

export default function Invest() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'cartera';
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="topbar"><h1>Inversión</h1></div>
      <Seg value={tab} onChange={(t) => setSp({ tab: t })} options={[['cartera', 'Cartera'], ['ai', 'FINORA AI'], ['plan', 'Invest'], ['life', 'Life'], ['sim', 'Simuladores'], ['tax', 'Tax']]} />
      {tab === 'cartera' && <Portfolio />}
      {tab === 'ai' && <Assistant />}
      {tab === 'plan' && <Plan />}
      {tab === 'life' && <Life />}
      {tab === 'sim' && <Simulators />}
      {tab === 'tax' && <Tax />}
    </div>
  );
}

// ─── Portfolio ─────────────────────────────────────────────────────────
function Portfolio() {
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/portfolio', [tick]);
  const [adding, setAdding] = useState(false);
  const [op, setOp] = useState<any>(null);
  const [price, setPrice] = useState<any>(null);
  const [open, setOpen] = useState<number | null>(null);
  const act = useAction();
  if (!data) return <Loading />;
  const t = data.totals;
  const unreal = t.value - t.invested;
  const byClass = Object.entries(data.concentration.byClass as Record<string, number>);
  return (
    <>
      <div className="banner info"><span>Datos de mercado: integración pendiente. Los precios que ves los has introducido tú y se marcan como <b>manuales</b>; sin precio, la posición se valora a coste.</span></div>
      <div className="grid g2 g4">
        <Stat label="Valor actual" value={moneyMajor(t.value)} />
        <Stat label="Capital invertido" value={moneyMajor(t.invested)} />
        <Stat label="Plusvalía latente" value={moneyMajor(unreal, base(), { signed: true })} tone={unreal < 0 ? 'neg' : unreal > 0 ? 'pos' : undefined} sub={t.invested ? pct(unreal / t.invested) : undefined} />
        <Stat label="Realizado + dividendos" value={moneyMajor(t.realized + t.dividends, base(), { signed: true })} sub={`Comisiones ${moneyMajor(t.fees)}`} />
      </div>
      {data.concentration.warnings.map((w: string) => <div key={w} className="banner warn">Concentración: {w}</div>)}
      <div className="row between"><h2 style={{ margin: 0 }}>Posiciones</h2><button className="btn sm primary" onClick={() => setAdding(true)}>Nueva posición</button></div>
      {data.positions.length === 0 ? <div className="card"><Empty title="Aún no tienes posiciones">Añade un fondo, ETF, acción u otro activo y registra tus compras.</Empty></div> :
        <div className="card"><div className="list">{data.positions.map((p: any) => {
          const v = p.valuation; const s = p.state;
          return <div key={p.id}>
            <div className="item click" role="button" tabIndex={0} onClick={() => setOpen(open === p.id ? null : p.id)}>
              <div className="grow"><b className="small">{p.name}</b>
                <div className="faint">{ASSET_CLASS_LABEL[p.assetClass]}{p.ticker ? ` · ${p.ticker}` : ''}{p.isin ? ` · ${p.isin}` : ''} · {s ? `${+s.units.toFixed(6)} uds` : '—'} · {p.currency}</div>
                <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
                  {p.error && <Badge tone="bad">{p.error}</Badge>}
                  {p.quote ? <Badge tone={p.quote.status === 'manual' ? 'warn' : 'info'}>{p.quote.status === 'manual' ? 'Precio manual' : p.quote.status} · {fmtDateTime(p.quote.asOf)}</Badge> : s?.units > 0 && <Badge>Sin precio · valorado a coste</Badge>}
                  {p.quote && !p.fx && <Badge tone="warn">Falta tipo de cambio {p.currency}/{base()}</Badge>}
                  <SourceBadge source={p.source} />
                </div>
              </div>
              <div className="right"><div className="num">{money(p.valueBaseMinor)}</div>
                {v && <div className={`num small ${v.unrealized < 0 ? 'neg' : 'pos'}`}>{moneyMajor(v.unrealized, base(), { signed: true })} ({pct(v.unrealizedPct)})</div>}</div>
            </div>
            {open === p.id && <div style={{ padding: '4px 4px 14px' }}>
              {s && <div className="grid g2 g4" style={{ marginBottom: 10 }}>
                <Stat label="Coste medio" value={moneyMajor(s.avgCost)} sub="por unidad, incl. comisiones" />
                <Stat label="Coste abierto" value={moneyMajor(s.investedBase)} />
                <Stat label="Rentab. del activo" value={pct(v?.assetReturnPct)} sub="en su divisa" />
                <Stat label="Efecto divisa" value={v?.fxEffectBase == null ? '—' : moneyMajor(v.fxEffectBase, base(), { signed: true })} />
              </div>}
              <div className="row wrap" style={{ marginBottom: 8 }}>
                <button className="btn sm primary" onClick={() => setOp(p)}>Registrar operación</button>
                <button className="btn sm" onClick={() => setPrice(p)}>Actualizar precio manual</button>
                <button className="btn sm danger" onClick={() => confirm(`¿Eliminar ${p.name} y todas sus operaciones?`) && act(() => api(`/api/portfolio/positions/${p.id}`, { method: 'DELETE' }), 'Posición eliminada')}>Eliminar</button>
              </div>
              <div className="table-wrap"><table className="t"><thead><tr><th>Fecha</th><th>Tipo</th><th className="num">Unidades</th><th className="num">Precio</th><th className="num">Importe</th><th className="num">Comisión</th><th className="num">Cambio</th><th></th></tr></thead>
                <tbody>{p.txs.map((x: any) => <tr key={x.id}><td>{fmtDate(x.date)}</td><td>{OP_LABEL[x.type]}</td><td className="num">{x.units || '—'}</td><td className="num">{x.price ? money(Math.round(x.price * 10 ** core.exponent(p.currency)), p.currency) : '—'}</td>
                  <td className="num">{x.amount != null ? money(Math.round(x.amount * 10 ** core.exponent(p.currency)), p.currency) : '—'}</td><td className="num">{x.fee || '—'}</td><td className="num">{x.fxRate}</td>
                  <td><button className="btn sm" aria-label="Eliminar operación" onClick={() => confirm('¿Eliminar esta operación?') && act(() => api(`/api/portfolio/transactions/${x.id}`, { method: 'DELETE' }), 'Operación eliminada')}>✕</button></td></tr>)}</tbody></table></div>
              {s?.realized.length > 0 && <p className="faint">Ventas: {s.realized.map((g: any) => `${fmtDate(g.date)} ${moneyMajor(g.gainBase, base(), { signed: true })}`).join(' · ')} (FIFO)</p>}
            </div>}
          </div>;
        })}</div></div>}
      {byClass.length > 0 && <div className="card"><h2>Distribución por clase</h2><HBars items={byClass.map(([c, v]) => ({ label: ASSET_CLASS_LABEL[c] ?? c, value: v, sub: pct(v / data.concentration.total, 0) }))} format={(v) => money(v)} color="var(--series-1)" /></div>}
      <div className="card"><h2>Conexión con brókers</h2><p className="muted small">Integración pendiente. Cuando esté disponible se hará por API oficial de solo lectura u OAuth: FINORA nunca te pedirá la contraseña del bróker ni ejecutará órdenes. Mientras tanto registra operaciones a mano o importa un CSV.</p></div>
      {adding && <PositionModal onClose={() => setAdding(false)} />}
      {op && <OpModal pos={op} onClose={() => setOp(null)} />}
      {price && <PriceModal pos={price} onClose={() => setPrice(null)} />}
    </>
  );
}

const OP_LABEL: Record<string, string> = { buy: 'Compra', sell: 'Venta', dividend: 'Dividendo', fee: 'Comisión', split: 'Split' };

function PositionModal({ onClose }: { onClose: () => void }) {
  const { data: accs } = useApi<any>('/api/accounts');
  const [f, setF] = useState({ name: '', ticker: '', isin: '', market: '', assetClass: 'etf', currency: base(), accountId: '' });
  const act = useAction();
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  return (
    <Modal title="Nueva posición" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/portfolio/positions', { body: { ...f, isin: f.isin.toUpperCase() || null, accountId: f.accountId ? Number(f.accountId) : null } }), 'Posición creada')) onClose(); }}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Fondo indexado global…" /></Field>
        <Field label="Clase"><select value={f.assetClass} onChange={(e) => set('assetClass', e.target.value)}>{Object.entries(ASSET_CLASS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Divisa"><select value={f.currency} onChange={(e) => set('currency', e.target.value)}>{Object.keys(core.CURRENCY_EXPONENT).map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Ticker"><input value={f.ticker} onChange={(e) => set('ticker', e.target.value)} /></Field>
        <Field label="ISIN" hint="Necesario para la estimación fiscal."><input value={f.isin} onChange={(e) => set('isin', e.target.value)} maxLength={12} /></Field>
        <Field label="Mercado"><input value={f.market} onChange={(e) => set('market', e.target.value)} /></Field>
        <Field label="Cuenta de bróker" hint="Si la eliges, compras y ventas mueven su efectivo."><select value={f.accountId} onChange={(e) => set('accountId', e.target.value)}><option value="">Ninguna</option>{accs?.accounts.filter((a: any) => a.type === 'investment').map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <div className="full right"><button className="btn primary">Crear</button></div>
      </form>
    </Modal>
  );
}

function OpModal({ pos, onClose }: { pos: any; onClose: () => void }) {
  const { today } = useMe();
  const [f, setF] = useState({ type: 'buy', date: today, units: '', price: '', fee: '', amount: '', withholding: '', fxRate: '' });
  const [needFx, setNeedFx] = useState(false);
  const act = useAction();
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  const foreign = pos.currency !== base();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body: any = { date: f.date, type: f.type, units: num(f.units) ?? 0, price: num(f.price) ?? 0, fee: num(f.fee) ?? 0 };
    if (f.amount) body.amount = num(f.amount); if (f.withholding) body.withholding = num(f.withholding); if (f.fxRate) body.fxRate = num(f.fxRate);
    if (Object.values(body).some((v) => typeof v === 'number' && Number.isNaN(v))) { alert('Revisa los números introducidos.'); return; }
    const ok = await act(async () => {
      try { await api(`/api/portfolio/positions/${pos.id}/transactions`, { body }); return true; }
      catch (err) { if (err instanceof ApiError && err.data?.needFx) setNeedFx(true); throw err; }
    }, 'Operación registrada');
    if (ok) onClose();
  };
  const t = f.type;
  return (
    <Modal title={`Operación · ${pos.name}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Field label="Tipo"><select value={t} onChange={(e) => set('type', e.target.value)}>{Object.entries(OP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Fecha"><input type="date" required value={f.date} onChange={(e) => set('date', e.target.value)} /></Field>
        {(t === 'buy' || t === 'sell' || t === 'split') && <Field label={t === 'split' ? 'Ratio (2 = 2×1)' : 'Unidades'}><input required inputMode="decimal" value={f.units} onChange={(e) => set('units', e.target.value)} /></Field>}
        {(t === 'buy' || t === 'sell') && <Field label={`Precio por unidad (${pos.currency})`}><input required inputMode="decimal" value={f.price} onChange={(e) => set('price', e.target.value)} /></Field>}
        {(t === 'dividend' || t === 'fee') && <Field label={`Importe bruto (${pos.currency})`}><input required inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field>}
        {t === 'dividend' && <Field label="Retención en origen"><input inputMode="decimal" value={f.withholding} onChange={(e) => set('withholding', e.target.value)} /></Field>}
        {(t === 'buy' || t === 'sell') && <Field label={`Comisión (${pos.currency})`}><input inputMode="decimal" value={f.fee} onChange={(e) => set('fee', e.target.value)} /></Field>}
        {foreign && t !== 'split' && <Field label={`Tipo de cambio ${pos.currency}→${base()}`} hint={needFx ? 'No hay un tipo registrado para esa fecha: indica el que aplicó tu bróker.' : 'Opcional si ya tienes un tipo registrado para esa fecha.'}><input required={needFx} inputMode="decimal" value={f.fxRate} onChange={(e) => set('fxRate', e.target.value)} /></Field>}
        <p className="faint full">Las ventas se calculan por FIFO (art. 37.2 LIRPF). Las comisiones forman parte del coste de adquisición.</p>
        <div className="full right"><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}

function PriceModal({ pos, onClose }: { pos: any; onClose: () => void }) {
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');
  const act = useAction();
  return (
    <Modal title={`Precio manual · ${pos.name}`} onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); const p = num(price); if (!p || Number.isNaN(p)) return; if (await act(() => api(`/api/portfolio/positions/${pos.id}/price`, { body: { price: p, note: note || undefined } }), 'Precio guardado')) onClose(); }}>
        <Field label={`Precio (${pos.currency})`}><input required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Fuente (opcional)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Extracto del bróker…" maxLength={60} /></Field>
        <p className="faint full">Se guardará con la fecha y hora actuales y se mostrará siempre como precio manual, nunca como cotización en tiempo real.</p>
        <div className="full right"><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}

// ─── FINORA AI ─────────────────────────────────────────────────────────
function Assistant() {
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/ai/insights', [tick]);
  const [msgs, setMsgs] = useState<Array<{ me: boolean; text: string; note?: string; engine?: string }>>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const send = async (question: string) => {
    if (question.trim().length < 2 || busy) return;
    setMsgs((m) => [...m, { me: true, text: question }]); setQ(''); setBusy(true);
    try { const r = await api('/api/ai/ask', { body: { question } }); setMsgs((m) => [...m, { me: false, text: r.answer, note: r.note, engine: r.engine }]); }
    catch (e) { toast((e as Error).message, true); }
    finally { setBusy(false); }
  };
  const SUGG = ['¿Cuánto puedo gastar este mes?', '¿En qué estoy gastando más?', '¿Voy a cumplir mis objetivos?', '¿Debería invertir ya?', '¿Tengo suscripciones que revisar?'];
  return (
    <>
      <div className="card">
        <div className="row between"><h2 style={{ margin: 0 }}>FINORA AI</h2><Badge tone={data?.aiConfigured ? 'ok' : undefined}>{data?.aiConfigured ? 'Modelo de lenguaje activo' : 'Análisis automático (sin modelo de lenguaje)'}</Badge></div>
        <p className="faint">Responde con tus datos registrados. No ejecuta operaciones, no recomienda productos concretos y no sustituye a un asesor.</p>
        <div className="chat" style={{ margin: '12px 0' }} aria-live="polite">
          {msgs.length === 0 && <div className="msg ai">Hola. Pregúntame por tus gastos, presupuesto, objetivos o patrimonio.</div>}
          {msgs.map((m, i) => <div key={i} className={`msg ${m.me ? 'me' : 'ai'}`}>{m.text}{m.note && <div className="faint" style={{ marginTop: 6 }}>{m.note}</div>}</div>)}
          {busy && <div className="msg ai faint">Analizando…</div>}
        </div>
        <div className="chips" style={{ marginBottom: 10 }}>{SUGG.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); send(q); }}><input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Escribe tu pregunta…" maxLength={1000} aria-label="Pregunta" /><button className="btn primary" disabled={busy}>Enviar</button></form>
      </div>
      <div className="card"><h2>Observaciones</h2>{!data ? <Loading /> : data.insights.length === 0 ? <Empty title="Sin observaciones por ahora" /> :
        <div className="list">{data.insights.map((i: any, n: number) => <div key={n} className="item"><Badge tone={i.severity === 'critical' ? 'bad' : i.severity === 'warning' ? 'warn' : i.severity === 'success' ? 'ok' : 'info'}>{({ critical: 'Crítico', warning: 'Atención', success: 'Bien', info: 'Info' } as any)[i.severity]}</Badge><div className="grow"><b className="small">{i.title}</b><div className="faint">{i.detail}</div></div></div>)}</div>}</div>
    </>
  );
}

// ─── FINORA INVEST ─────────────────────────────────────────────────────
function Plan() {
  const [monthly, setMonthly] = useState('');
  const [years, setYears] = useState('');
  const [r, setR] = useState<any>(null);
  const act = useAction();
  const run = async (e: FormEvent) => {
    e.preventDefault();
    const res = await act(() => api('/api/invest/plan', { body: { monthly, horizonYears: years ? Number(years) : undefined } }));
    if (res) setR(res);
  };
  return (
    <>
      <div className="banner info"><span>FINORA INVEST trabaja con <b>clases de activo</b> y escenarios educativos. Las recomendaciones sobre productos concretos solo pueden darlas entidades autorizadas (en España, registradas en la CNMV); esa integración está pendiente.</span></div>
      <form className="card form" onSubmit={run}>
        <Field label="¿Cuánto querrías invertir al mes?"><input required inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></Field>
        <Field label="Horizonte (años)" hint="Vacío: el de tu test."><input type="number" min={0} max={60} value={years} onChange={(e) => setYears(e.target.value)} /></Field>
        <div className="full right"><button className="btn primary">Ver escenarios</button></div>
      </form>
      {r && <>
        <div className={`banner ${r.investNow ? 'ok' : 'warn'}`}><div><b>{r.investNow ? `Puedes plantearte invertir ${money(r.amount)} al mes.` : 'Hoy FINORA recomienda no invertir todavía.'}</b><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{r.reasons.map((x: string) => <li key={x}>{x}</li>)}</ul></div></div>
        <div className="grid md2">{r.scenarios.map((s: any) => <div key={s.key} className="card" style={{ opacity: s.compatible ? 1 : 0.65 }}>
          <div className="row between"><h2 style={{ margin: 0 }}>{s.label}</h2>{s.compatible ? <Badge tone="ok">Compatible</Badge> : <Badge>{s.incompatibleReason}</Badge>}</div>
          <div className="faint">Horizonte {s.horizon} · volatilidad {s.expectedVolatility}</div>
          <div className="list" style={{ marginTop: 8 }}>{s.lines.map((l: any) => <div key={l.assetClass} className="item"><div className="grow"><b className="small">{l.pct} % · {l.assetClass}</b><div className="faint">{l.why} {l.risk}</div><div className="faint">Coste típico: {l.typicalCost}</div></div>{r.investNow && <span className="num small">{money(l.amount)}</span>}</div>)}</div>
        </div>)}</div>
      </>}
    </>
  );
}

// ─── FINORA LIFE ───────────────────────────────────────────────────────
function Life() {
  const [price, setPrice] = useState('');
  const [desc, setDesc] = useState('');
  const [ret, setRet] = useState('5');
  const [r, setR] = useState<any>(null);
  const act = useAction();
  const run = async (e: FormEvent) => {
    e.preventDefault();
    const res = await act(() => api('/api/life/evaluate', { body: { price, description: desc || undefined, investReturn: Number(ret.replace(',', '.')) / 100 } }));
    if (res) setR(res);
  };
  const tone = r?.verdict === 'asumible' ? 'ok' : r?.verdict === 'con precaución' ? 'warn' : 'bad';
  return (
    <>
      <form className="card form" onSubmit={run}>
        <h2 className="full" style={{ margin: 0 }}>¿Me lo puedo permitir?</h2>
        <Field label="Qué quieres comprar"><input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Portátil, viaje, coche…" /></Field>
        <Field label="Precio"><input required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Rentabilidad alternativa supuesta (% anual)" hint="Para estimar el coste de oportunidad."><input inputMode="decimal" value={ret} onChange={(e) => setRet(e.target.value)} /></Field>
        <div className="full right"><button className="btn primary">Evaluar</button></div>
      </form>
      {r && <div className="card">
        <div className="row between"><h2 style={{ margin: 0 }}>{desc || 'Compra'} · {money(r.inputs.price)}</h2><Badge tone={tone as any}>{r.verdict}</Badge></div>
        <div className="grid g2 g4" style={{ marginTop: 12 }}>
          <Stat label="Liquidez después" value={money(r.liquidAfter)} tone={r.liquidAfter < 0 ? 'neg' : undefined} />
          <Stat label="Fondo de emergencia" value={r.emergencyMonthsAfter == null ? '—' : `${r.emergencyMonthsAfter.toFixed(1).replace('.', ',')} meses`} tone={r.emergencyBreached ? 'neg' : undefined} />
          <Stat label="Meses para recuperarlo" value={r.monthsToRecover == null ? '—' : r.monthsToRecover.toFixed(1).replace('.', ',')} />
          <Stat label="% de tu patrimonio" value={pct(r.pctOfNetWorth)} sub={`${pct(r.pctOfMonthlyIncome, 0)} de un mes de ingresos`} />
        </div>
        <p className="small">{r.withinSafeToSpend ? `Cabe en tu disponible seguro de este mes (${money(r.inputs.safeToSpend)}).` : `Supera tu disponible seguro de este mes (${money(r.inputs.safeToSpend)}).`}</p>
        <ul className="small" style={{ paddingLeft: 18 }}>{r.reasons.map((x: string) => <li key={x}>{x}</li>)}</ul>
        <h3>Coste de oportunidad si se invirtiera al {ret} %</h3>
        <div className="row wrap">{r.opportunityCost.map((o: any) => <Stat key={o.years} label={`En ${o.years} años`} value={money(o.value)} />)}</div>
        <p className="faint">Basado en {r.basedOnMonths} meses con datos. El coste de oportunidad es una hipótesis, no una rentabilidad garantizada.</p>
      </div>}
    </>
  );
}

// ─── Simulators (computed locally with the same engine as the server) ─
type Sim = 'proj' | 'compound' | 'goal' | 'fi' | 'mortgage' | 'vs' | 'mc';
function Simulators() {
  const [s, setS] = useState<Sim>('proj');
  return (
    <>
      <Seg value={s} onChange={setS} options={[['proj', 'Patrimonio'], ['compound', 'Interés compuesto'], ['goal', 'Ahorro'], ['vs', 'Ahorrar vs invertir'], ['fi', 'Independencia'], ['mortgage', 'Hipoteca'], ['mc', 'Probabilístico']]} />
      {s === 'proj' && <Projection />}
      {s === 'compound' && <CompoundSim />}
      {s === 'goal' && <GoalSim />}
      {s === 'vs' && <SaveVsInvest />}
      {s === 'fi' && <FISim />}
      {s === 'mortgage' && <MortgageSim />}
      {s === 'mc' && <MonteCarloSim />}
      <p className="faint">Simulaciones con hipótesis constantes. Los resultados reales variarán; rentabilidades pasadas no garantizan rentabilidades futuras.</p>
    </>
  );
}

function useNums<T extends Record<string, string>>(init: T) {
  const [v, setV] = useState(init);
  const n = (k: keyof T) => { const x = core.parseDecimal(v[k] || '0'); return x == null || Number.isNaN(x) ? 0 : x; };
  const input = (k: keyof T, label: string, hint?: string) => <Field label={label} hint={hint}><input inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>;
  return { n, input };
}
const fmtE = (x: number) => moneyMajor(x, base(), { compact: true });
const yearsLabels = (pts: Array<{ year: number }>) => pts.map((p) => `Año ${p.year}`);

function Projection() {
  const { data: facts } = useApi<any>('/api/ai/insights');
  const f = facts?.facts;
  if (!f) return <Loading />;
  return <ProjectionInner nw={f.netWorth.total / 10 ** core.exponent(base())} invested={f.netWorth.buckets.invested / 10 ** core.exponent(base())} saving={Math.max(0, f.avgMonthlySaving) / 10 ** core.exponent(base())} />;
}
function ProjectionInner({ nw, invested, saving }: { nw: number; invested: number; saving: number }) {
  const { n, input } = useNums({ nw: String(Math.round(nw)), share: nw > 0 ? String(Math.round((invested / nw) * 100)) : '0', saving: String(Math.round(saving / 2)), investing: String(Math.round(saving / 2)), years: '20', cash: '1', fee: '0,3', infl: '2', tax: '21', extraYear: '', extraAmt: '' });
  const [scen, setScen] = useState<core.ScenarioKey>('intermediate');
  const inp: core.WealthProjectionInput = { netWorth: n('nw'), investedShare: Math.min(1, n('share') / 100), monthlySaving: n('saving'), monthlyInvesting: n('investing'), cashReturn: n('cash') / 100, annualFee: n('fee') / 100, inflation: n('infl') / 100, taxRateOnGains: n('tax') / 100, years: Math.min(60, Math.max(1, Math.round(n('years')))),
    extraordinary: n('extraYear') > 0 && n('extraAmt') > 0 ? [{ year: Math.round(n('extraYear')), amount: n('extraAmt') }] : [] };
  const all = (Object.keys(core.PROJECTION_SCENARIOS) as core.ScenarioKey[]).map((k) => ({ k, ...core.PROJECTION_SCENARIOS[k], pts: core.wealthProjection(inp, core.PROJECTION_SCENARIOS[k].annualReturn) }));
  const sel = all.find((a) => a.k === scen)!;
  const sens = core.sensitivity(inp, [0, 0.02, 0.04, 0.06, 0.08]);
  const last = sel.pts.at(-1)!;
  return (
    <>
      <div className="card form">
        {input('nw', 'Patrimonio inicial', 'Tu patrimonio neto actual registrado')}{input('share', '% invertido actualmente')}
        {input('saving', 'Ahorro mensual en liquidez')}{input('investing', 'Inversión mensual')}
        {input('years', 'Años')}{input('cash', 'Rentabilidad de la liquidez (%)')}
        {input('fee', 'Comisiones anuales (%)')}{input('infl', 'Inflación (%)')}
        {input('tax', 'Tipo fiscal sobre ganancias (%)', 'Aproximado, si se liquidara todo')}
        {input('extraYear', 'Gasto extraordinario: año')}{input('extraAmt', 'Gasto extraordinario: importe')}
      </div>
      <Seg value={scen} onChange={setScen} options={all.map((a) => [a.k, `${a.label} ${pct(a.annualReturn)}`])} />
      <div className="card">
        <p className="faint" style={{ marginTop: 0 }}>{sel.note}</p>
        <div className="grid g2 g4">
          <Stat label={`Nominal en ${inp.years} años`} value={fmtE(last.nominal)} />
          <Stat label="En euros de hoy" value={fmtE(last.real)} sub="Descontada la inflación" />
          <Stat label="Aportado" value={fmtE(last.contributed)} />
          <Stat label="Tras impuestos" value={fmtE(last.afterTax)} sub={`Comisiones ${fmtE(last.fees)}`} />
        </div>
        <LineChart labels={yearsLabels(sel.pts)} series={[{ name: 'Nominal', color: 'var(--series-1)', values: sel.pts.map((p) => p.nominal) }, { name: 'Real (euros de hoy)', color: 'var(--series-2)', values: sel.pts.map((p) => p.real) }]} format={fmtE} />
      </div>
      <div className="card table-wrap"><h2>Comparativa de escenarios</h2><table className="t"><thead><tr><th>Escenario</th><th className="num">Rentab.</th><th className="num">Nominal</th><th className="num">Real</th><th className="num">Tras impuestos</th></tr></thead>
        <tbody>{all.map((a) => { const l = a.pts.at(-1)!; return <tr key={a.k}><td>{a.label}</td><td className="num">{pct(a.annualReturn)}</td><td className="num">{fmtE(l.nominal)}</td><td className="num">{fmtE(l.real)}</td><td className="num">{fmtE(l.afterTax)}</td></tr>; })}</tbody></table>
        <h3>Sensibilidad a la rentabilidad</h3>
        <HBars items={sens.map((x) => ({ label: pct(x.annualReturn, 0), value: x.final }))} format={fmtE} color="var(--series-1)" />
      </div>
    </>
  );
}

function CompoundSim() {
  const { n, input } = useNums({ initial: '1000', monthly: '200', ret: '5', fee: '0,3', infl: '2', years: '20', growth: '0' });
  const pts = core.compound({ initial: n('initial'), monthly: n('monthly'), annualReturn: n('ret') / 100, annualFee: n('fee') / 100, inflation: n('infl') / 100, years: Math.min(60, Math.max(1, Math.round(n('years')))), monthlyGrowth: n('growth') / 100 });
  const l = pts.at(-1)!;
  const series = [{ name: 'Valor', color: 'var(--series-1)', values: pts.map((p) => p.nominal) }, { name: 'Aportado', color: 'var(--series-2)', values: pts.map((p) => p.contributed) }];
  return (
    <>
      <div className="card form">{input('initial', 'Capital inicial')}{input('monthly', 'Aportación mensual')}{input('ret', 'Rentabilidad anual bruta (%)')}{input('fee', 'Comisiones anuales (%)')}{input('infl', 'Inflación (%)')}{input('years', 'Años')}{input('growth', 'Subida anual de la aportación (%)')}</div>
      <div className="card"><div className="grid g2 g4"><Stat label="Valor final" value={fmtE(l.nominal)} /><Stat label="Aportado" value={fmtE(l.contributed)} /><Stat label="Rendimientos" value={fmtE(l.gains)} /><Stat label="En euros de hoy" value={fmtE(l.real)} sub={`Comisiones pagadas ${fmtE(l.fees)}`} /></div>
        <LineChart labels={yearsLabels(pts)} series={series} format={fmtE} />
        <details><summary className="small">Ver datos</summary><DataTable labels={yearsLabels(pts)} series={series} format={fmtE} /></details></div>
    </>
  );
}

function GoalSim() {
  const { n, input } = useNums({ current: '0', target: '10000', months: '24', monthly: '300', ret: '0' });
  const req = core.requiredMonthly(n('current'), n('target'), Math.round(n('months')), n('ret') / 100);
  const m = core.monthsToTarget(n('current'), n('target'), n('monthly'), n('ret') / 100);
  return (
    <>
      <div className="card form">{input('current', 'Ahorro actual')}{input('target', 'Objetivo')}{input('months', 'Plazo (meses)')}{input('monthly', 'Puedo ahorrar al mes')}{input('ret', 'Rentabilidad anual (%)', '0 si es una cuenta sin remunerar')}</div>
      <div className="grid g2"><Stat label={`Necesitas ahorrar al mes para llegar en ${Math.round(n('months'))} meses`} value={moneyMajor(req)} /><Stat label={`Con ${moneyMajor(n('monthly'))}/mes llegarías en`} value={m == null ? 'No se alcanza' : `${m} meses`} /></div>
    </>
  );
}

function SaveVsInvest() {
  const { n, input } = useNums({ monthly: '300', years: '15', cash: '1,5', ret: '5', fee: '0,3', infl: '2' });
  const years = Math.min(60, Math.max(1, Math.round(n('years'))));
  const a = core.compound({ initial: 0, monthly: n('monthly'), annualReturn: n('cash') / 100, annualFee: 0, inflation: n('infl') / 100, years });
  const b = core.compound({ initial: 0, monthly: n('monthly'), annualReturn: n('ret') / 100, annualFee: n('fee') / 100, inflation: n('infl') / 100, years });
  return (
    <>
      <div className="card form">{input('monthly', 'Cantidad mensual')}{input('years', 'Años')}{input('cash', 'Interés de la cuenta (%)')}{input('ret', 'Rentabilidad esperada invirtiendo (%)')}{input('fee', 'Comisiones de la inversión (%)')}{input('infl', 'Inflación (%)')}</div>
      <div className="card"><div className="grid g2"><Stat label="Ahorrando" value={fmtE(a.at(-1)!.nominal)} sub={`Real: ${fmtE(a.at(-1)!.real)}`} /><Stat label="Invirtiendo" value={fmtE(b.at(-1)!.nominal)} sub={`Real: ${fmtE(b.at(-1)!.real)}`} /></div>
        <LineChart labels={yearsLabels(a)} series={[{ name: 'Invirtiendo', color: 'var(--series-1)', values: b.map((p) => p.nominal) }, { name: 'Ahorrando', color: 'var(--series-2)', values: a.map((p) => p.nominal) }]} format={fmtE} />
        <p className="faint">Invertir implica volatilidad: en periodos cortos el valor puede quedar por debajo de lo aportado.</p></div>
    </>
  );
}

function FISim() {
  const { n, input } = useNums({ current: '20000', monthly: '500', expenses: '24000', wr: '3,5', real: '3' });
  const r = core.financialIndependence({ current: n('current'), monthlySaving: n('monthly'), annualExpenses: n('expenses'), withdrawalRate: Math.max(0.005, n('wr') / 100), realReturn: n('real') / 100 });
  return (
    <>
      <div className="card form">{input('current', 'Patrimonio invertible actual')}{input('monthly', 'Ahorro e inversión mensual')}{input('expenses', 'Gasto anual deseado')}{input('wr', 'Tasa de retirada (%)', 'Prudente: 3–4 %')}{input('real', 'Rentabilidad real anual (%)', 'Ya descontada la inflación')}</div>
      <div className="card"><div className="grid g2"><Stat label="Patrimonio necesario" value={fmtE(r.target)} sub="En euros de hoy" /><Stat label="Años estimados" value={r.yearsToFI == null ? 'No se alcanza' : String(r.yearsToFI).replace('.', ',')} /></div>
        <LineChart labels={yearsLabels(r.series)} series={[{ name: 'Patrimonio', color: 'var(--series-1)', values: r.series.map((p) => p.nominal) }, { name: 'Objetivo', color: 'var(--series-2)', values: r.series.map(() => r.target) }]} format={fmtE} area={false} /></div>
    </>
  );
}

function MortgageSim() {
  const { n, input } = useNums({ price: '250000', down: '50000', rate: '3', years: '30', income: '3000' });
  const principal = Math.max(0, n('price') - n('down'));
  const r = principal > 0 && n('years') > 0 ? core.mortgage(principal, n('rate') / 100, n('years')) : null;
  const effort = r && n('income') > 0 ? r.payment / n('income') : null;
  return (
    <>
      <div className="card form">{input('price', 'Precio de la vivienda')}{input('down', 'Entrada aportada')}{input('rate', 'Tipo de interés anual (%)')}{input('years', 'Plazo (años)')}{input('income', 'Ingresos netos mensuales del hogar')}</div>
      {r && <div className="card"><div className="grid g2 g4"><Stat label="Cuota mensual" value={moneyMajor(r.payment)} /><Stat label="Intereses totales" value={fmtE(r.totalInterest)} /><Stat label="Total pagado" value={fmtE(r.totalPaid)} /><Stat label="Esfuerzo sobre ingresos" value={pct(effort)} tone={effort != null && effort > 0.35 ? 'neg' : undefined} sub="Recomendable < 30–35 %" /></div>
        <p className="faint">Sistema francés (cuota constante). No incluye impuestos de compra (ITP/IVA, AJD), notaría, registro, tasación ni seguros: suelen sumar un 10–12 % del precio.</p>
        <LineChart labels={r.schedule.map((s) => `Año ${s.year}`)} series={[{ name: 'Capital pendiente', color: 'var(--series-1)', values: r.schedule.map((s) => s.balance) }]} format={fmtE} /></div>}
    </>
  );
}

function MonteCarloSim() {
  const { n, input } = useNums({ initial: '10000', monthly: '300', ret: '6', vol: '15', fee: '0,3', years: '20' });
  const res = useMemo(() => core.monteCarlo({ initial: n('initial'), monthly: n('monthly'), meanReturn: n('ret') / 100, volatility: Math.max(0, n('vol') / 100), annualFee: n('fee') / 100, years: Math.min(50, Math.max(1, Math.round(n('years')))), runs: 1000, seed: 7 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [n('initial'), n('monthly'), n('ret'), n('vol'), n('fee'), n('years')]);
  const l = res.at(-1)!;
  return (
    <>
      <div className="card form">{input('initial', 'Capital inicial')}{input('monthly', 'Aportación mensual')}{input('ret', 'Rentabilidad media anual (%)')}{input('vol', 'Volatilidad anual (%)')}{input('fee', 'Comisiones (%)')}{input('years', 'Años')}</div>
      <div className="card"><div className="grid g2 g4"><Stat label="Escenario desfavorable (p10)" value={fmtE(l.p10)} /><Stat label="Escenario mediano (p50)" value={fmtE(l.p50)} /><Stat label="Escenario favorable (p90)" value={fmtE(l.p90)} /><Stat label="Aportado" value={fmtE(n('initial') + n('monthly') * 12 * (res.length - 1))} /></div>
        <LineChart labels={yearsLabels(res)} series={[{ name: 'Mediana (p50)', color: 'var(--series-1)', values: res.map((p) => p.p50) }, { name: 'Desfavorable (p10)', color: 'var(--series-2)', values: res.map((p) => p.p10) }]} format={fmtE} area={false} />
        <p className="faint">1.000 simulaciones con rentabilidades anuales aleatorias (log-normales). 1 de cada 10 simulaciones acaba por debajo de p10. Es un rango orientativo, no una predicción.</p></div>
    </>
  );
}

// ─── FINORA TAX ────────────────────────────────────────────────────────
function Tax() {
  const { today } = useMe();
  const { tick } = useRefresh();
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const { data: t } = useApi<any>(`/api/tax?year=${year}`, [tick, year]);
  const [rec, setRec] = useState(false);
  const toast = useToast();
  if (!t) return <Loading />;
  const e = t.estimate;
  return (
    <>
      <div className="row between"><div className="row"><button className="btn sm" onClick={() => setYear(year - 1)} aria-label="Año anterior">‹</button><b>Ejercicio {year}</b><button className="btn sm" onClick={() => setYear(year + 1)} aria-label="Año siguiente">›</button></div>
        <button className="btn sm" onClick={() => download(`/api/export/tax?format=xlsx&year=${year}`, `finora-fiscal-${year}.xlsx`).catch((x) => toast(x.message, true))}>Exportar Excel</button></div>
      <div className="banner warn">{t.disclaimer}</div>
      {t.residence !== 'ES' && <div className="banner info">Tu residencia fiscal indicada no es España: esta estimación usa la normativa española y puede no aplicarte.</div>}
      <div className="grid g2 g4">
        <Stat label="Ganancias / pérdidas realizadas" value={moneyMajor(t.economic.realized, base(), { signed: true })} tone={t.economic.realized < 0 ? 'neg' : undefined} />
        <Stat label="Dividendos brutos" value={moneyMajor(t.economic.dividends)} />
        <Stat label="Intereses registrados" value={moneyMajor(t.economic.interestRegistered)} />
        <Stat label="Base del ahorro estimada" value={moneyMajor(e.base)} />
      </div>
      <div className="card">
        <h2>Estimación IRPF · base del ahorro</h2>
        <div className="list">
          <div className="item"><span className="grow">Cuota íntegra (escala {e.scaleYear}{e.scaleAssumed ? ', supuesta' : ''})</span><span className="num">{moneyMajor(e.grossTax)}</span></div>
          <div className="item"><span className="grow">Deducción por doble imposición internacional (aprox.)</span><span className="num">−{moneyMajor(e.doubleTaxDeduction)}</span></div>
          <div className="item"><span className="grow">Retenciones practicadas en España</span><span className="num">−{moneyMajor(e.withholdings)}</span></div>
          <div className="item"><b className="grow">Resultado estimado {e.resultToPayOrRefund >= 0 ? 'a pagar' : 'a devolver'}</b><b className="num">{moneyMajor(Math.abs(e.resultToPayOrRefund))}</b></div>
        </div>
        {(e.pendingLossesCarryForward.gains < 0 || e.pendingLossesCarryForward.income < 0) && <p className="small">Pérdidas compensables en los 4 ejercicios siguientes: {moneyMajor(-(e.pendingLossesCarryForward.gains + e.pendingLossesCarryForward.income))}.</p>}
        <ul className="faint" style={{ paddingLeft: 18 }}>{e.caveats.map((c: string) => <li key={c}>{c}</li>)}</ul>
      </div>
      {t.pendingInfo.length > 0 && <div className="banner warn"><div><b>Información pendiente</b><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{t.pendingInfo.map((x: string) => <li key={x}>{x}</li>)}</ul></div></div>}
      <div className="card table-wrap"><h2>Ventas (FIFO)</h2>{t.sales.length === 0 ? <Empty title="Sin ventas en este ejercicio" /> :
        <table className="t"><thead><tr><th>Fecha</th><th>Valor</th><th className="num">Unidades</th><th className="num">Transmisión</th><th className="num">Adquisición</th><th className="num">Resultado</th><th></th></tr></thead>
          <tbody>{t.sales.map((s: any, i: number) => <tr key={i}><td>{fmtDate(s.date)}</td><td>{s.position}</td><td className="num">{s.units}</td><td className="num">{moneyMajor(s.proceedsBase)}</td><td className="num">{moneyMajor(s.costBase)}</td><td className={`num ${s.gainBase < 0 ? 'neg' : 'pos'}`}>{moneyMajor(s.gainBase, base(), { signed: true })}</td><td>{s.washSale && <Badge tone="warn">Recompra en 2 meses</Badge>}</td></tr>)}</tbody></table>}</div>
      <div className="card table-wrap"><h2>Dividendos</h2>{t.dividends.length === 0 ? <Empty title="Sin dividendos registrados" /> :
        <table className="t"><thead><tr><th>Fecha</th><th>Valor</th><th className="num">Bruto</th><th className="num">Retención</th><th>Origen</th></tr></thead>
          <tbody>{t.dividends.map((d: any, i: number) => <tr key={i}><td>{fmtDate(d.date)}</td><td>{d.position}</td><td className="num">{moneyMajor(d.gross)}</td><td className="num">{moneyMajor(d.withholding)}</td><td>{d.foreign ? 'Extranjero' : 'España'}</td></tr>)}</tbody></table>}</div>
      <div className="card"><div className="row between"><h2 style={{ margin: 0 }}>Registros fiscales</h2><button className="btn sm" onClick={() => setRec(true)}>Añadir</button></div>
        {t.recordedPayments.length === 0 ? <p className="faint">Registra impuestos pagados, retenciones o intereses que no estén en tus movimientos.</p> :
          <div className="list">{t.recordedPayments.map((r: any) => <div key={r.id} className="item"><div className="grow"><b className="small">{r.description}</b><div className="faint">{fmtDate(r.date)} · {TAXREC[r.kind]}{r.pending_info ? ' · falta información' : ''}</div></div><span className="num">{money(r.amount)}</span></div>)}</div>}</div>
      {rec && <TaxRecordModal year={year} onClose={() => setRec(false)} />}
    </>
  );
}
const TAXREC: Record<string, string> = { tax_paid: 'Impuesto pagado', withholding: 'Retención', interest: 'Intereses', corporate_action: 'Operación corporativa', other: 'Otro' };

function TaxRecordModal({ year, onClose }: { year: number; onClose: () => void }) {
  const { today } = useMe();
  const [f, setF] = useState({ kind: 'withholding', description: '', amount: '', date: today.startsWith(String(year)) ? today : `${year}-12-31`, pendingInfo: false });
  const act = useAction();
  return (
    <Modal title={`Registro fiscal ${year}`} onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/tax/records', { body: { ...f, year } }), 'Registro guardado')) onClose(); }}>
        <Field label="Tipo"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(TAXREC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Fecha"><input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Descripción" full><input required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Importe"><input required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={f.pendingInfo} onChange={(e) => setF({ ...f, pendingInfo: e.target.checked })} /> Falta información</label>
        <div className="full right"><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}
