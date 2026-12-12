import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as core from '@finora/core';
import { api, money, pct, fmtDate, base, toMajor } from '../api';
import { useApi, useRefresh, useAction, Modal, Field, Loading, Empty, Badge, Progress, Seg, Stat } from '../ui';
import { GroupedBars } from '../charts';
import { useMe } from '../main';
import { TxForm } from './Movements';

type Tab = 'budget' | 'goals' | 'calendar' | 'subs' | 'history';

export default function Budget() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'budget';
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="topbar"><h1>Presupuesto</h1></div>
      <Seg value={tab} onChange={(t) => setSp({ tab: t })} options={[['budget', 'Límites'], ['goals', 'Ahorro'], ['calendar', 'Calendario'], ['subs', 'Suscripciones'], ['history', 'Evolución']]} />
      {tab === 'budget' && <Limits />}
      {tab === 'goals' && <Goals />}
      {tab === 'calendar' && <Calendar />}
      {tab === 'subs' && <Subscriptions />}
      {tab === 'history' && <History />}
    </div>
  );
}

const tone = (s: core.BudgetState) => (s === 'exceeded' ? 'bad' : s === 'warn90' || s === 'warn80' ? 'warn' : undefined);

function Limits() {
  const { today } = useMe();
  const { tick } = useRefresh();
  const [month, setMonth] = useState(core.monthOf(today));
  const { data: b } = useApi<any>(`/api/budget?month=${month}`, [tick]);
  const [edit, setEdit] = useState<any>(null);
  const [newCat, setNewCat] = useState(false);
  if (!b) return <Loading />;
  const groups = core.BUDGET_GROUPS.filter((g) => b.lines.some((l: any) => l.group === g));
  return (
    <>
      <div className="row between"><div className="row"><button className="btn sm" onClick={() => setMonth(core.shiftMonth(month, -1))} aria-label="Mes anterior">‹</button><b className="small">{core.monthLabel(month)}</b><button className="btn sm" onClick={() => setMonth(core.shiftMonth(month, 1))} aria-label="Mes siguiente">›</button></div>
        <button className="btn sm" onClick={() => setNewCat(true)}>Nueva categoría</button></div>
      <div className="grid g2 g4">
        <Stat label="Presupuesto" value={money(b.totalBudget)} sub={b.plannedIncome ? `Ingresos previstos ${money(b.plannedIncome)}` : undefined} />
        <Stat label="Gastado" value={money(b.totalSpent)} sub={b.totalBudget ? `${pct(b.totalSpent / b.totalBudget, 0)} consumido` : undefined} />
        <Stat label="Restante" value={money(b.remaining)} tone={b.remaining != null && b.remaining < 0 ? 'neg' : undefined} />
        <Stat label="Proyección" value={money(b.pace.projectedMonthEnd)} sub={`Media ${money(b.pace.avgDaily)}/día`} tone={b.totalBudget && b.pace.projectedMonthEnd > b.totalBudget ? 'neg' : undefined} />
      </div>
      {b.uncategorized > 0 && <div className="banner info">{money(b.uncategorized)} en gastos sin categoría no se asignan a ningún límite.</div>}
      {groups.map((g) => {
        const lines = b.lines.filter((l: any) => l.group === g);
        const G = b.byGroup[g];
        return <div className="card" key={g}>
          <div className="row between"><h2 style={{ margin: 0 }}>{core.BUDGET_GROUP_LABEL[g]}</h2><span className="small num muted">{money(G.spent)}{G.budget ? ` / ${money(G.budget)}` : ''}</span></div>
          <div className="list">{lines.map((l: any) => <div key={l.categoryId} className="item click" onClick={() => setEdit(l)} role="button" tabIndex={0}>
            <div className="grow">
              <div className="row between"><b className="small">{l.name}</b><span className="num small">{money(l.spent)}{l.budget != null && <span className="faint"> / {money(l.budget)}</span>}</span></div>
              {l.budget != null && <div style={{ margin: '6px 0 4px' }}><Progress value={l.pctUsed} tone={tone(l.state)} /></div>}
              <div className="row between faint">
                <span>{l.budget == null ? 'Sin límite' : l.remaining >= 0 ? `Quedan ${money(l.remaining)}` : `Desviación +${money(l.deviation)}`}{l.weekly != null && ` · Semana ${money(l.weekSpent)} / ${money(l.weekly)}`}</span>
                {l.state !== 'none' && l.state !== 'ok' && <Badge tone={tone(l.state)}>{core.BUDGET_STATE_LABEL[l.state as core.BudgetState]}</Badge>}
              </div>
            </div>
          </div>)}</div>
        </div>;
      })}
      {edit && <LimitModal line={edit} month={month} onClose={() => setEdit(null)} />}
      {newCat && <CategoryModal onClose={() => setNewCat(false)} />}
    </>
  );
}

function LimitModal({ line, month, onClose }: { line: any; month: string; onClose: () => void }) {
  const [monthly, setMonthly] = useState(line.budget != null ? String(toMajor(line.budget)).replace('.', ',') : '');
  const [weekly, setWeekly] = useState(line.weekly != null ? String(toMajor(line.weekly)).replace('.', ',') : '');
  const [from, setFrom] = useState(month);
  const [group, setGroup] = useState(line.group);
  const act = useAction();
  const save = async () => {
    const ok = await act(async () => {
      await api(`/api/budget/${line.categoryId}`, { method: 'PUT', body: { monthly: monthly || null, weekly: weekly || null, effectiveFrom: from } });
      if (group !== line.group) await api(`/api/categories/${line.categoryId}`, { method: 'PUT', body: { group } });
      return true;
    }, 'Presupuesto guardado');
    if (ok) onClose();
  };
  const archive = async () => { if (await act(() => api(`/api/categories/${line.categoryId}`, { method: 'PUT', body: { archived: true } }), 'Categoría archivada')) onClose(); };
  return (
    <Modal title={line.name} onClose={onClose}>
      <div className="form">
        <Field label="Límite mensual"><input inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="Sin límite" /></Field>
        <Field label="Límite semanal"><input inputMode="decimal" value={weekly} onChange={(e) => setWeekly(e.target.value)} placeholder="Opcional" /></Field>
        <Field label="Aplicar desde" hint="Los meses anteriores conservan su presupuesto."><input type="month" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Clasificación"><select value={group} onChange={(e) => setGroup(e.target.value)}>{core.BUDGET_GROUPS.map((g) => <option key={g} value={g}>{core.BUDGET_GROUP_LABEL[g]}</option>)}</select></Field>
        <p className="faint full">Recibirás alertas al alcanzar el 80 %, 90 % y 100 %.</p>
        <div className="full row between"><button className="btn danger" onClick={archive}>Archivar categoría</button><button className="btn primary" onClick={save}>Guardar</button></div>
      </div>
    </Modal>
  );
}

export function CategoryModal({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ name: '', kind: 'expense', group: 'other' });
  const act = useAction();
  return (
    <Modal title="Nueva categoría" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/categories', { body: f }), 'Categoría creada')) onClose(); }}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Tipo"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="expense">Gasto</option><option value="income">Ingreso</option></select></Field>
        {f.kind === 'expense' && <Field label="Clasificación"><select value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })}>{core.BUDGET_GROUPS.map((g) => <option key={g} value={g}>{core.BUDGET_GROUP_LABEL[g]}</option>)}</select></Field>}
        <div className="full right"><button className="btn primary">Crear</button></div>
      </form>
    </Modal>
  );
}

function Goals() {
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/goals', [tick]);
  const [adding, setAdding] = useState(false);
  const [contrib, setContrib] = useState<any>(null);
  const act = useAction();
  if (!data) return <Loading />;
  return (
    <>
      <div className="row between"><span className="muted small">Capacidad de ahorro mensual media: <b className="num">{money(data.monthlySavingCapacity)}</b></span><button className="btn sm primary" onClick={() => setAdding(true)}>Nuevo objetivo</button></div>
      {data.savings.length === 0 && <Empty title="Sin objetivos de ahorro" />}
      <div className="grid md2">{data.savings.map((g: any) => <div key={g.id} className="card">
        <div className="row between"><h2 style={{ margin: 0 }}>{g.name}</h2>{g.achieved_at ? <Badge tone="ok">Cumplido</Badge> : g.progress.onTrack === false ? <Badge tone="warn">Fuera de plazo</Badge> : g.progress.onTrack ? <Badge tone="ok">En plazo</Badge> : null}</div>
        <div className="row between small" style={{ marginTop: 10 }}><span className="num"><b>{money(g.current)}</b> de {money(g.target)}</span><span>{pct(g.progress.pct, 0)}</span></div>
        <div style={{ margin: '6px 0 10px' }}><Progress value={g.progress.pct} /></div>
        <div className="faint">{g.account_id ? 'Sigue el saldo de su cuenta vinculada.' : 'Aportaciones registradas manualmente.'}</div>
        <div className="faint">Falta {money(g.progress.gap)}{g.target_date ? ` · fecha objetivo ${fmtDate(g.target_date)}` : ''}</div>
        {g.progress.requiredMonthly != null && <div className="faint">Aportación necesaria: <b>{money(g.progress.requiredMonthly)}/mes</b> ({g.realism.verdict})</div>}
        {g.progress.estimatedDate && <div className="faint">A tu ritmo ({money(g.monthly_contribution)}/mes) lo alcanzarías el {fmtDate(g.progress.estimatedDate)}</div>}
        <div className="row" style={{ marginTop: 10 }}>{!g.account_id && <button className="btn sm" onClick={() => setContrib(g)}>Añadir aportación</button>}<button className="btn sm danger" onClick={() => confirm('¿Eliminar objetivo?') && act(() => api(`/api/goals/savings/${g.id}`, { method: 'DELETE' }), 'Eliminado')}>Eliminar</button></div>
      </div>)}</div>
      {adding && <GoalModal onClose={() => setAdding(false)} />}
      {contrib && <ContributionModal goal={contrib} onClose={() => setContrib(null)} />}
    </>
  );
}

function GoalModal({ onClose }: { onClose: () => void }) {
  const { data: accs } = useApi<any>('/api/accounts');
  const [f, setF] = useState({ name: '', kind: 'other', period: 'custom', target: '', targetDate: '', monthlyContribution: '', accountId: '' });
  const act = useAction();
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  return (
    <Modal title="Nuevo objetivo de ahorro" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/goals/savings', { body: { ...f, targetDate: f.targetDate || null, accountId: f.accountId ? Number(f.accountId) : null, monthlyContribution: f.monthlyContribution || 0 } }), 'Objetivo creado')) onClose(); }}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Para"><select value={f.kind} onChange={(e) => set('kind', e.target.value)}><option value="emergency">Fondo de emergencia</option><option value="purchase">Compra</option><option value="home">Vivienda</option><option value="travel">Viaje</option><option value="other">Otro</option></select></Field>
        <Field label="Periodo"><select value={f.period} onChange={(e) => set('period', e.target.value)}><option value="monthly">Mensual</option><option value="annual">Anual</option><option value="custom">Personalizado</option></select></Field>
        <Field label="Cantidad objetivo"><input required inputMode="decimal" value={f.target} onChange={(e) => set('target', e.target.value)} /></Field>
        <Field label="Fecha objetivo"><input type="date" value={f.targetDate} onChange={(e) => set('targetDate', e.target.value)} /></Field>
        <Field label="Aportación mensual prevista"><input inputMode="decimal" value={f.monthlyContribution} onChange={(e) => set('monthlyContribution', e.target.value)} /></Field>
        <Field label="Cuenta vinculada" hint="Si eliges una, el progreso es su saldo real."><select value={f.accountId} onChange={(e) => set('accountId', e.target.value)}><option value="">Ninguna (aportaciones manuales)</option>{accs?.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <div className="full right"><button className="btn primary">Crear</button></div>
      </form>
    </Modal>
  );
}

function ContributionModal({ goal, onClose }: { goal: any; onClose: () => void }) {
  const { today } = useMe();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const act = useAction();
  return (
    <Modal title={`Aportación a ${goal.name}`} onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api(`/api/goals/savings/${goal.id}/contributions`, { body: { amount, date } }), 'Aportación registrada')) onClose(); }}>
        <Field label="Importe"><input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Fecha"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <p className="faint full">Esto solo registra el progreso del objetivo; no mueve dinero entre cuentas.</p>
        <div className="full right"><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}

function Calendar() {
  const { today } = useMe();
  const { tick } = useRefresh();
  const { data } = useApi<any>(`/api/calendar?from=${today}&to=${core.addDays(today, 60)}`, [tick]);
  const [adding, setAdding] = useState(false);
  const [pay, setPay] = useState<any>(null);
  const act = useAction();
  if (!data) return <Loading />;
  const items = [
    ...data.occurrences.map((o: any) => ({ ...o, type: 'scheduled' })),
    ...data.subscriptions.map((s: any) => ({ ...s, type: 'sub' })),
    ...data.goals.map((g: any) => ({ ...g, type: 'goal' })),
  ].sort((a, b) => (a.date < b.date ? -1 : 1));
  const LBL: Record<string, string> = { income: 'Cobro', expense: 'Pago', saving: 'Aportación ahorro', investment: 'Aportación inversión' };
  return (
    <>
      <div className="row between"><span className="muted small">Próximos 60 días</span><button className="btn sm primary" onClick={() => setAdding(true)}>Nuevo recordatorio</button></div>
      <div className="card">{items.length === 0 ? <Empty title="Nada programado" /> : <div className="list">{items.map((it, i) => <div key={i} className="item">
        <div className="avatar">{it.date.slice(8)}</div>
        <div className="grow"><b className="small">{it.name}</b><div className="faint">{fmtDate(it.date)} · {it.type === 'sub' ? 'Suscripción (estimado por patrón)' : it.type === 'goal' ? 'Fecha objetivo' : LBL[it.kind]}</div></div>
        <div className="right"><div className={`num ${it.kind === 'income' ? 'pos' : ''}`}>{money(it.amount)}</div>
          {it.type === 'scheduled' && (it.alreadyRegistered ? <Badge tone="ok">Registrado</Badge> : <button className="btn sm" onClick={() => setPay(it)}>Registrar</button>)}</div>
      </div>)}</div>}</div>
      <div className="card"><h2>Recordatorios configurados</h2><div className="list">{data.items.map((s: any) => <div key={s.id} className="item"><div className="grow"><b className="small">{s.name}</b><div className="faint">{LBL[s.kind]} · {({ once: 'Una vez', weekly: 'Semanal', monthly: 'Mensual', quarterly: 'Trimestral', yearly: 'Anual' } as any)[s.frequency]} · aviso {s.remind_days_before} días antes</div></div><span className="num">{money(s.amount)}</span><button className="btn sm danger" onClick={() => confirm('¿Eliminar?') && act(() => api(`/api/calendar/${s.id}`, { method: 'DELETE' }), 'Eliminado')}>✕</button></div>)}</div></div>
      {adding && <ScheduleModal onClose={() => setAdding(false)} />}
      {pay && <TxForm onClose={() => setPay(null)} preset={{ date: pay.date <= today ? pay.date : today, kind: pay.kind, concept: pay.name, amount: String(toMajor(pay.amount)).replace('.', ','), accountId: pay.accountId ?? '', scheduledPaymentId: pay.id }} />}
    </>
  );
}

function ScheduleModal({ onClose }: { onClose: () => void }) {
  const { today } = useMe();
  const { data: accs } = useApi<any>('/api/accounts');
  const [f, setF] = useState({ name: '', kind: 'expense', amount: '', nextDate: today, frequency: 'monthly', remindDaysBefore: 2, accountId: '' });
  const act = useAction();
  const set = (k: string, v: any) => setF({ ...f, [k]: v });
  return (
    <Modal title="Nuevo recordatorio" onClose={onClose}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/api/calendar', { body: { ...f, accountId: f.accountId ? Number(f.accountId) : null, remindDaysBefore: Number(f.remindDaysBefore) } }), 'Guardado')) onClose(); }}>
        <Field label="Nombre" full><input required value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Recibo del seguro, nómina…" /></Field>
        <Field label="Tipo"><select value={f.kind} onChange={(e) => set('kind', e.target.value)}><option value="expense">Pago / recibo</option><option value="income">Cobro / ingreso</option><option value="saving">Aportación a ahorro</option><option value="investment">Aportación a inversión</option></select></Field>
        <Field label="Importe"><input required inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field>
        <Field label="Próxima fecha"><input type="date" value={f.nextDate} onChange={(e) => set('nextDate', e.target.value)} /></Field>
        <Field label="Frecuencia"><select value={f.frequency} onChange={(e) => set('frequency', e.target.value)}><option value="once">Una vez</option><option value="weekly">Semanal</option><option value="monthly">Mensual</option><option value="quarterly">Trimestral</option><option value="yearly">Anual</option></select></Field>
        <Field label="Avisar días antes"><input type="number" min={0} max={30} value={f.remindDaysBefore} onChange={(e) => set('remindDaysBefore', e.target.value)} /></Field>
        <Field label="Cuenta"><select value={f.accountId} onChange={(e) => set('accountId', e.target.value)}><option value="">—</option>{accs?.accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <div className="full right"><button className="btn primary">Guardar</button></div>
      </form>
    </Modal>
  );
}

function Subscriptions() {
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/subscriptions', [tick]);
  const act = useAction();
  if (!data) return <Loading />;
  const active = data.items.filter((s: any) => s.status !== 'marked_cancelled');
  const monthly = active.reduce((s: number, x: any) => s + x.monthlyCost, 0);
  const setStatus = (key: string, status: string) => act(() => api(`/api/subscriptions/${encodeURIComponent(key)}`, { method: 'PUT', body: { status } }), 'Actualizado');
  return (
    <>
      <div className="grid g2"><Stat label="Coste mensual estimado" value={money(monthly)} /><Stat label="Coste anual estimado" value={money(monthly * 12)} /></div>
      <div className="banner info">Detectadas por la periodicidad de tus movimientos. "Marcar como cancelada" solo registra tu decisión: FINORA no puede cancelar servicios por ti.</div>
      {data.duplicates.length > 0 && <div className="banner warn">Posibles servicios duplicados: {data.duplicates.map((d: string[]) => d.join(' y ')).join('; ')}</div>}
      <div className="card">{data.items.length === 0 ? <Empty title="No se detectan pagos recurrentes">Se necesitan al menos 3 cargos periódicos (o 2 anuales).</Empty> : <div className="list">{data.items.map((s: any) => <div key={s.key} className="item">
        <div className="grow"><b className="small">{s.name}</b>
          <div className="faint">{core.PERIOD_LABEL[s.periodicity as core.Periodicity]} · último {fmtDate(s.lastDate)} · próximo ≈ {fmtDate(s.nextDate)}{s.accountName ? ` · ${s.accountName}` : ''}</div>
          <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>{s.priceIncrease && <Badge tone="warn">Subida {money(s.priceIncrease.from)} → {money(s.priceIncrease.to)}</Badge>}{s.status === 'reviewed' && <Badge tone="ok">Revisada</Badge>}{s.status === 'marked_cancelled' && <Badge>Marcada como cancelada</Badge>}<Badge>{s.occurrences} cargos</Badge></div>
        </div>
        <div className="right"><div className="num">{money(s.amount)}</div><div className="faint num">{money(s.annualCost)}/año</div>
          <select className="input" style={{ marginTop: 4, minHeight: 34, padding: '4px 8px', fontSize: 13 }} value={s.status} onChange={(e) => setStatus(s.key, e.target.value)} aria-label="Estado"><option value="detected">Detectada</option><option value="reviewed">Revisada</option><option value="marked_cancelled">Cancelada por mí</option><option value="ignored">No es suscripción</option></select></div>
      </div>)}</div>}</div>
    </>
  );
}

function History() {
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/evolution', [tick]);
  const [view, setView] = useState<'months' | 'years'>('months');
  if (!data) return <Loading />;
  const m = data.months.slice(-12);
  return (
    <>
      <div className="card"><h2>Ingresos frente a gastos</h2>
        <GroupedBars labels={m.map((x: any) => core.monthLabel(x.month, true))} series={[{ name: 'Ingresos', color: 'var(--series-1)', values: m.map((x: any) => toMajor(x.income)) }, { name: 'Gastos', color: 'var(--series-2)', values: m.map((x: any) => toMajor(x.expenses)) }]} format={(v) => money(Math.round(v * 100), base(), { compact: true })} />
      </div>
      <Seg value={view} onChange={setView} options={[['months', 'Mensual'], ['years', 'Anual']]} />
      <div className="card table-wrap"><table className="t"><thead><tr><th>{view === 'months' ? 'Mes' : 'Año'}</th><th className="num">Ingresos</th><th className="num">Presupuesto</th><th className="num">Gastos</th><th className="num">Desviación</th><th className="num">Ahorro real</th><th className="num">Patrimonio</th></tr></thead>
        <tbody>{(view === 'months' ? [...data.months].reverse() : [...data.years].reverse()).map((r: any) => <tr key={r.month ?? r.year}>
          <td>{r.month ? core.monthLabel(r.month) : r.year}</td><td className="num">{money(r.income)}</td><td className="num">{money(r.budget)}</td><td className="num">{money(r.expenses)}</td>
          <td className={`num ${r.deviation > 0 ? 'neg' : ''}`}>{r.month ? (r.deviation == null ? '—' : money(r.deviation, base(), { signed: true })) : r.budget ? money(r.expenses - r.budget, base(), { signed: true }) : '—'}</td>
          <td className={`num ${r.realSaving < 0 ? 'neg' : ''}`}>{money(r.realSaving)}</td><td className="num">{money(r.netWorth ?? r.netWorthEnd)}</td></tr>)}</tbody></table>
        <p className="faint">Cada mes conserva el presupuesto que tenía vigente, aunque cambies los futuros.</p></div>
    </>
  );
}
