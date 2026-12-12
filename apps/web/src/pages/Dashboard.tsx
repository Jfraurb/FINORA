import { useState } from 'react';
import { Link } from 'react-router-dom';
import * as core from '@finora/core';
import { money, pct, toMajor, base } from '../api';
import { useApi, useRefresh, Loading, ErrorBox, Stat, Progress, Badge, Empty } from '../ui';
import { LineChart, GroupedBars, HBars, ScoreRing } from '../charts';
import { ASSET_CLASS_LABEL } from './Invest';
import { useMe } from '../main';
import { PendingRecurring } from './Recurring';

export default function Dashboard() {
  const { today } = useMe();
  const [month, setMonth] = useState(core.monthOf(today));
  const { tick } = useRefresh();
  const { data: d, error } = useApi<any>(`/api/dashboard?month=${month}`, [tick]);
  const { data: ins } = useApi<any>('/api/ai/insights', [tick]);
  if (error) return <ErrorBox error={error} />;
  if (!d) return <Loading />;
  const k = d.kpis;
  const compact = (v: number) => money(v, base(), { compact: true });
  const labels = d.evolution.map((e: any) => core.monthLabel(e.month, true));
  const sts = k.safeToSpend;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="topbar">
        <h1>Inicio</h1>
        <div className="row">
          <button className="btn sm" onClick={() => setMonth(core.shiftMonth(month, -1))} aria-label="Mes anterior">‹</button>
          <b className="small" style={{ minWidth: 110, textAlign: 'center' }}>{core.monthLabel(month)}</b>
          <button className="btn sm" onClick={() => setMonth(core.shiftMonth(month, 1))} disabled={month >= core.monthOf(today)} aria-label="Mes siguiente">›</button>
        </div>
      </div>

      <div className="grid lg3">
        <div className="card hero">
          <div className="faint">Patrimonio neto</div>
          <div className="big num">{money(k.netWorth)}</div>
          <div className="muted small">{money(k.assets)} en activos · {money(k.liabilities)} en deudas</div>
          {d.unvalued.length > 0 && <div className="faint small" style={{ marginTop: 6 }}>Sin valorar (falta tipo de cambio): {d.unvalued.join(', ')}</div>}
          <div className="row wrap" style={{ marginTop: 14, gap: 18 }}>
            <div><div className="faint">Liquidez</div><b className="num">{money(k.liquidity)}</b></div>
            <div><div className="faint">Invertido</div><b className="num">{money(d.buckets.invested)}</b></div>
            <div><div className="faint">Inmobiliario</div><b className="num">{money(d.buckets.real_estate)}</b></div>
          </div>
        </div>
        <div className="card">
          <h3>Dinero seguro para gastar</h3>
          <div className="value num" style={{ fontSize: 28, fontWeight: 700 }}>{money(sts.daily)}<span className="faint"> / día</span></div>
          <div className="muted small num">{money(sts.weekly)} esta semana · {money(sts.available)} hasta fin de mes ({sts.daysLeft} días)</div>
          <div className="faint" style={{ marginTop: 8 }}>{sts.limitedBy === 'budget' ? 'Limitado por tu presupuesto restante.' : 'Tras pagos pendientes, aportaciones planificadas y tu reserva mínima.'}</div>
          <details className="faint" style={{ marginTop: 6 }}><summary style={{ cursor: 'pointer' }}>Cómo se calcula</summary>{sts.breakdown.map((b: any) => <div key={b.label} className="row between"><span>{b.label}</span><span className="num">{money(b.amount, base(), { signed: true })}</span></div>)}</details>
        </div>
      </div>

      <PendingRecurring />

      <div className="grid g2 g4">
        <Stat label="Ingresos" value={money(k.income)} />
        <Stat label="Gastos" value={money(k.expenses)} sub={k.budget ? `de ${money(k.budget)} presupuestados` : 'Sin presupuesto'} />
        <Stat label="Ahorro real" value={money(k.realSaving)} tone={k.realSaving < 0 ? 'neg' : undefined} sub={`Tasa de ahorro ${pct(k.savingsRate)}`} />
        <Stat label="Presupuesto restante" value={money(k.budgetRemaining)} tone={k.budgetRemaining != null && k.budgetRemaining < 0 ? 'neg' : undefined} sub={k.budgetUsedPct != null ? `${pct(k.budgetUsedPct, 0)} consumido` : undefined} />
        <Stat label="Capital invertido" value={money(k.investedCost)} sub={k.portfolioAtCost ? 'Alguna posición sin precio: valorada a coste' : `Valor ${money(k.portfolioValue)}`} />
        <Stat label="Rentabilidad cartera" value={pct(k.portfolioReturn)} tone={k.portfolioReturn == null ? undefined : k.portfolioReturn >= 0 ? 'pos' : 'neg'} sub="No realizada, sobre coste" />
        <Stat label="Gasto medio diario" value={money(k.avgDaily)} sub={d.isCurrent ? `Proyección fin de mes ${money(k.projectedMonthEnd)}` : `${k.daysElapsed} días`} />
        <Stat label="Ahorro acumulado" value={money(k.cumulativeSaving)} sub="Últimos 12 meses" />
      </div>

      {k.budget > 0 && <div className="card">
        <div className="row between"><h3 style={{ margin: 0 }}>Presupuesto consumido</h3><span className="num small">{money(k.expenses)} / {money(k.budget)}</span></div>
        <div style={{ margin: '10px 0 6px' }}><Progress value={k.budgetUsedPct ?? 0} tone={k.budgetUsedPct >= 1 ? 'bad' : k.budgetUsedPct >= 0.8 ? 'warn' : undefined} /></div>
        {d.isCurrent && k.paceIndex != null && <div className="faint">Ritmo de gasto: {k.paceIndex > 1.05 ? <span className="neg">{pct(k.paceIndex - 1, 0)} más rápido de lo previsto</span> : k.paceIndex < 0.95 ? <span className="pos">por debajo de lo previsto</span> : 'acorde al presupuesto'} · día {k.daysElapsed} de {k.daysInMonth}</div>}
      </div>}

      <div className="grid md2">
        <div className="card"><h2>Evolución patrimonial</h2>
          {d.evolution.length > 1 ? <LineChart labels={labels} series={[{ name: 'Patrimonio neto', color: 'var(--series-1)', values: d.evolution.map((e: any) => toMajor(e.netWorth)) }]} format={(v) => compact(Math.round(v * 100))} /> : <p className="faint">La evolución aparecerá cuando tengas al menos dos meses de datos.</p>}
        </div>
        <div className="card"><h2>Ingresos y gastos</h2>
          {d.evolution.length < 2 ? <p className="faint">La evolución aparecerá cuando tengas al menos dos meses de datos.</p> : <GroupedBars labels={labels} series={[{ name: 'Ingresos', color: 'var(--series-1)', values: d.evolution.map((e: any) => toMajor(e.income)) }, { name: 'Gastos', color: 'var(--series-2)', values: d.evolution.map((e: any) => toMajor(e.expenses)) }]} format={(v) => compact(Math.round(v * 100))} />}
        </div>
        <div className="card"><h2>Gastos por categoría</h2>
          {d.byCategory.length ? <HBars items={d.byCategory.slice(0, 8).map((c: any) => ({ label: c.name, value: c.amount, sub: k.expenses ? pct(c.amount / k.expenses, 0) : undefined }))} format={(v) => money(v)} /> : <Empty title="Sin gastos este mes"><Link to="/gastos">Registrar un gasto</Link></Empty>}
        </div>
        <div className="card"><h2>Distribución del patrimonio</h2>
          <HBars items={Object.entries(d.buckets).filter(([, v]) => (v as number) > 0).map(([b, v]) => ({ label: core.WEALTH_BUCKET_LABEL[b as core.WealthBucket], value: v as number, sub: k.assets ? pct((v as number) / k.assets, 0) : undefined }))} format={(v) => money(v)} color="var(--series-1)" />
          {Object.keys(d.allocation).length > 0 && <><h3 style={{ marginTop: 16 }}>Distribución de inversiones</h3>
            <HBars items={Object.entries(d.allocation).map(([c, v]) => ({ label: ASSET_CLASS_LABEL[c] ?? c, value: v as number }))} format={(v) => money(v)} color="var(--series-1)" /></>}
        </div>
        <div className="card"><h2>Evolución del ahorro</h2>
          {d.evolution.length < 2 ? <p className="faint">La evolución aparecerá cuando tengas al menos dos meses de datos.</p> : <LineChart labels={labels} series={[{ name: 'Ahorro acumulado', color: 'var(--series-1)', values: d.evolution.map((e: any) => toMajor(e.cumulativeSaving)) }]} format={(v) => compact(Math.round(v * 100))} />}
        </div>
        <div className="card">
          <div className="row between"><h2>Salud financiera</h2><Link className="btn sm" to="/patrimonio?tab=salud">Detalle</Link></div>
          <div className="row" style={{ gap: 18 }}>
            <ScoreRing value={k.health.total} />
            <div className="col" style={{ gap: 6 }}>
              {!k.health.complete && <Badge tone="warn">Evaluación incompleta</Badge>}
              <div className="small">Fondo de emergencia: <b>{k.emergencyCoverage == null ? '—' : pct(Math.min(1, k.emergencyCoverage), 0)}</b></div>
              <div className="faint">Objetivo {money(k.emergencyTarget)}</div>
              <div className="faint">Orientativo. No es una calificación de solvencia.</div>
            </div>
          </div>
        </div>
      </div>

      {ins && ins.insights.length > 0 && <div className="card">
        <div className="row between"><h2>FINORA AI · lo más importante</h2><Link to="/inversion?tab=ai" className="btn sm">Preguntar</Link></div>
        <div className="list">{ins.insights.slice(0, 6).map((i: any, n: number) => <div key={n} className="item"><Badge tone={i.severity === 'critical' ? 'bad' : i.severity === 'warning' ? 'warn' : i.severity === 'success' ? 'ok' : 'info'}>{i.severity === 'critical' ? 'Crítico' : i.severity === 'warning' ? 'Atención' : i.severity === 'success' ? 'Bien' : 'Info'}</Badge><div className="grow"><b className="small">{i.title}</b><div className="faint">{i.detail}</div></div></div>)}</div>
      </div>}

      <div className="card"><div className="row between"><h2>Cuentas</h2><Link to="/patrimonio" className="btn sm">Gestionar</Link></div>
        <div className="list">{d.accounts.map((a: any) => <div className="item" key={a.id}><div className="avatar">{a.name.slice(0, 2).toUpperCase()}</div><div className="grow"><b className="small">{a.name}</b><div className="faint">{core.ACCOUNT_TYPE_LABEL[a.type as core.AccountType]} · {a.source === 'bank' ? 'Sincronizada' : 'Manual'}</div></div><div className={`num right ${a.balance < 0 ? 'neg' : ''}`}>{money(a.balance, a.currency)}{a.currency !== base() && <div className="faint">{a.baseValue == null ? 'sin tipo de cambio' : money(a.baseValue)}</div>}</div></div>)}</div>
      </div>
    </div>
  );
}
