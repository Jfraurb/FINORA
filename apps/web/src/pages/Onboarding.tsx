import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as core from '@finora/core';
import { api, money, pct, setBase } from '../api';
import { Field, useToast } from '../ui';

type Money = string;
interface Form {
  economic: { age: string; occupation: string; country: string; currency: string; incomeSource: string; monthlyIncome: Money; incomeType: 'fixed' | 'variable' | 'mixed'; additionalIncome: Money; payFrequency: 'monthly' | 'biweekly' | 'weekly' | 'irregular' };
  expenses: Record<core.ExpenseField, Money>;
  patrimony: Record<core.PatrimonyField, Money> & { monthlyDebtPayment: Money };
  saving: { capacity: Money; monthlyTarget: Money; annualTarget: Money; emergencyFund: Money; personalGoals: string };
  investing: { willing: 'yes' | 'maybe' | 'no'; amount: Money; capacity: Money; experience: number; knowledge: number; horizonYears: string; tolerance: number; lossCapacity: number; liquidityNeed: number };
  goals: core.Goal[];
}

const blank = (): Form => ({
  economic: { age: '', occupation: '', country: 'ES', currency: 'EUR', incomeSource: 'Nómina', monthlyIncome: '', incomeType: 'fixed', additionalIncome: '', payFrequency: 'monthly' },
  expenses: Object.fromEntries(core.EXPENSE_FIELDS.map((f) => [f, ''])) as any,
  patrimony: { ...(Object.fromEntries(core.PATRIMONY_FIELDS.map((f) => [f, ''])) as any), monthlyDebtPayment: '' },
  saving: { capacity: '', monthlyTarget: '', annualTarget: '', emergencyFund: '', personalGoals: '' },
  investing: { willing: 'maybe', amount: '', capacity: '', experience: 0, knowledge: 0, horizonYears: '5', tolerance: 1, lossCapacity: 1, liquidityNeed: 1 },
  goals: [],
});

const STEPS = ['Datos económicos', 'Gastos mensuales', 'Patrimonio', 'Ahorro', 'Inversión', 'Objetivos'];

export default function Onboarding({ onDone, edit }: { onDone?: () => void; edit?: boolean }) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState<Form>(blank());
  const [report, setReport] = useState<core.FinancialReport | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const nav = useNavigate();
  const cur = f.economic.currency;

  useEffect(() => {
    if (!edit) return;
    api('/api/profile').then((p) => {
      if (!p.answers) return;
      const a = p.answers as core.OnboardingAnswers; const c = a.economic.currency;
      const m = (x: number) => (x ? String(core.fromMinor(x, c)).replace('.', ',') : '');
      setF({
        economic: { ...a.economic, age: String(a.economic.age), monthlyIncome: m(a.economic.monthlyIncome), additionalIncome: m(a.economic.additionalIncome) },
        expenses: Object.fromEntries(Object.entries(a.expenses).map(([k, v]) => [k, m(v)])) as any,
        patrimony: Object.fromEntries(Object.entries(a.patrimony).map(([k, v]) => [k, m(v as number)])) as any,
        saving: { ...a.saving, capacity: m(a.saving.capacity), monthlyTarget: m(a.saving.monthlyTarget), annualTarget: m(a.saving.annualTarget), emergencyFund: m(a.saving.emergencyFund) },
        investing: { ...a.investing, amount: m(a.investing.amount), capacity: m(a.investing.capacity), horizonYears: String(a.investing.horizonYears) },
        goals: a.goals,
      });
    });
  }, [edit]);

  const toAnswers = (): core.OnboardingAnswers => {
    const m = (s: string) => { const v = s.trim() ? core.parseDecimal(s) : 0; if (v == null || v < 0) throw new Error(`Importe no válido: "${s}"`); return core.toMinor(v, cur); };
    const mm = <K extends string>(o: Record<K, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, m(v as string)])) as Record<K, number>;
    return {
      economic: { ...f.economic, age: Number(f.economic.age), monthlyIncome: m(f.economic.monthlyIncome), additionalIncome: m(f.economic.additionalIncome) },
      expenses: mm(f.expenses),
      patrimony: mm(f.patrimony) as any,
      saving: { ...f.saving, capacity: m(f.saving.capacity), monthlyTarget: m(f.saving.monthlyTarget), annualTarget: m(f.saving.annualTarget), emergencyFund: m(f.saving.emergencyFund) },
      investing: { ...f.investing, amount: m(f.investing.amount), capacity: m(f.investing.capacity), horizonYears: Number(f.investing.horizonYears) || 0 } as any,
      goals: f.goals,
    };
  };

  const validStep = () => {
    if (step === 0) return Number(f.economic.age) >= 16 && f.economic.monthlyIncome.trim() !== '';
    return true;
  };

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api('/api/profile', { method: 'PUT', body: toAnswers() });
      setBase(cur);
      setReport(r.report);
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };

  const set = <S extends keyof Form>(s: S, k: string, v: unknown) => setF((p) => ({ ...p, [s]: { ...(p[s] as any), [k]: v } }));
  const M = (s: 'economic' | 'expenses' | 'patrimony' | 'saving' | 'investing', k: string, label: string, hint?: string) => (
    <Field label={label} hint={hint}><input inputMode="decimal" placeholder="0" value={(f[s] as any)[k]} onChange={(e) => set(s, k, e.target.value)} /></Field>
  );
  const Lvl = (k: 'experience' | 'knowledge' | 'tolerance' | 'lossCapacity' | 'liquidityNeed', label: string, opts: string[]) => (
    <Field label={label} full><div className="chips">{opts.map((o, i) => <button type="button" key={o} className={`chip ${f.investing[k] === i ? 'on' : ''}`} onClick={() => set('investing', k, i)}>{o}</button>)}</div></Field>
  );

  if (report) return <Report report={report} currency={cur} onContinue={() => { onDone?.(); if (edit) nav('/'); }} />;

  return (
    <div style={{ maxWidth: 640, margin: '0 auto' }}>
      <div className="topbar"><div><div className="brand">FINO<b>RA</b></div><h1>{edit ? 'Tu perfil financiero' : 'Test financiero inicial'}</h1></div></div>
      <p className="muted">Tus respuestas configuran presupuestos, cuentas, patrimonio y objetivos. Podrás modificarlas cuando quieras. Las cantidades son mensuales y en {cur}.</p>
      <div className="steps" aria-label={`Paso ${step + 1} de ${STEPS.length}`}>{STEPS.map((s, i) => <i key={s} className={i <= step ? 'on' : ''} />)}</div>
      <div className="card">
        <h2>{String.fromCharCode(65 + step)}. {STEPS[step]}</h2>
        <div className="form">
          {step === 0 && <>
            <Field label="Edad"><input inputMode="numeric" value={f.economic.age} onChange={(e) => set('economic', 'age', e.target.value)} /></Field>
            <Field label="Ocupación"><input value={f.economic.occupation} onChange={(e) => set('economic', 'occupation', e.target.value)} /></Field>
            <Field label="País de residencia"><select value={f.economic.country} onChange={(e) => set('economic', 'country', e.target.value)}>
              {[['ES', 'España'], ['PT', 'Portugal'], ['FR', 'Francia'], ['DE', 'Alemania'], ['IT', 'Italia'], ['GB', 'Reino Unido'], ['US', 'Estados Unidos'], ['MX', 'México'], ['AR', 'Argentina'], ['OT', 'Otro']].map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></Field>
            <Field label="Moneda principal" hint={edit ? 'Solo se puede cambiar mientras no haya movimientos.' : undefined}><select value={f.economic.currency} onChange={(e) => set('economic', 'currency', e.target.value)}>{core.SUPPORTED_CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Fuente de ingresos"><select value={f.economic.incomeSource} onChange={(e) => set('economic', 'incomeSource', e.target.value)}>{['Nómina', 'Autónomo', 'Empresa propia', 'Pensión', 'Rentas', 'Prestación', 'Estudiante', 'Otra'].map((x) => <option key={x}>{x}</option>)}</select></Field>
            {M('economic', 'monthlyIncome', 'Ingresos mensuales netos')}
            <Field label="Tipo de ingresos"><select value={f.economic.incomeType} onChange={(e) => set('economic', 'incomeType', e.target.value)}><option value="fixed">Fijos</option><option value="variable">Variables</option><option value="mixed">Mixtos</option></select></Field>
            {M('economic', 'additionalIncome', 'Ingresos adicionales (mensual)')}
            <Field label="Frecuencia de cobro"><select value={f.economic.payFrequency} onChange={(e) => set('economic', 'payFrequency', e.target.value)}><option value="monthly">Mensual</option><option value="biweekly">Quincenal</option><option value="weekly">Semanal</option><option value="irregular">Irregular</option></select></Field>
          </>}
          {step === 1 && core.EXPENSE_FIELDS.map((k) => <div key={k}>{M('expenses', k, core.EXPENSE_FIELD_LABEL[k])}</div>)}
          {step === 2 && <>
            {core.PATRIMONY_FIELDS.map((k) => <div key={k}>{M('patrimony', k, k === 'debts' ? 'Deudas pendientes (total)' : core.PATRIMONY_FIELD_LABEL[k])}</div>)}
            {M('patrimony', 'monthlyDebtPayment', 'Cuotas de deuda al mes')}
            <p className="faint full">Los saldos se registran como saldo inicial de tus cuentas, nunca como ingresos.</p>
          </>}
          {step === 3 && <>
            {M('saving', 'capacity', 'Capacidad de ahorro estimada')}
            {M('saving', 'monthlyTarget', 'Objetivo de ahorro mensual')}
            {M('saving', 'annualTarget', 'Objetivo de ahorro anual')}
            {M('saving', 'emergencyFund', 'Fondo de emergencia actual')}
            <Field label="Objetivos personales" full><textarea value={f.saving.personalGoals} onChange={(e) => set('saving', 'personalGoals', e.target.value)} /></Field>
          </>}
          {step === 4 && <>
            <Field label="¿Quieres invertir?" full><div className="chips">{([['yes', 'Sí'], ['maybe', 'Quizás'], ['no', 'No']] as const).map(([v, l]) => <button type="button" key={v} className={`chip ${f.investing.willing === v ? 'on' : ''}`} onClick={() => set('investing', 'willing', v)}>{l}</button>)}</div></Field>
            {M('investing', 'amount', 'Cantidad que deseas invertir al mes')}
            {M('investing', 'capacity', 'Cantidad que podrías invertir sin apuros')}
            <Field label="Horizonte temporal (años)"><input inputMode="numeric" value={f.investing.horizonYears} onChange={(e) => set('investing', 'horizonYears', e.target.value)} /></Field>
            {Lvl('experience', 'Experiencia invirtiendo', ['Ninguna', 'Básica', 'Media', 'Avanzada'])}
            {Lvl('knowledge', 'Conocimientos financieros', ['Ninguno', 'Básicos', 'Medios', 'Avanzados'])}
            {Lvl('tolerance', 'Si tu inversión cae un 20 %…', ['Vendo todo', 'Vendo una parte', 'Mantengo', 'Compro más'])}
            {Lvl('lossCapacity', 'Pérdida temporal máxima que podrías asumir', ['0 %', '10 %', '25 %', '40 % o más'])}
            {Lvl('liquidityNeed', 'Necesidad de disponer del dinero', ['Alta', 'Media', 'Baja'])}
          </>}
          {step === 5 && <Field label="Selecciona tus objetivos" full><div className="chips">{core.GOALS.map((g) => <button type="button" key={g} className={`chip ${f.goals.includes(g) ? 'on' : ''}`} onClick={() => setF((p) => ({ ...p, goals: p.goals.includes(g) ? p.goals.filter((x) => x !== g) : [...p.goals, g] }))}>{core.GOAL_LABEL[g]}</button>)}</div></Field>}
        </div>
        <div className="row between" style={{ marginTop: 18 }}>
          <button className="btn" onClick={() => setStep((s) => s - 1)} disabled={step === 0}>Atrás</button>
          {step < STEPS.length - 1
            ? <button className="btn primary" onClick={() => setStep((s) => s + 1)} disabled={!validStep()}>Continuar</button>
            : <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Calculando…' : 'Ver mi informe'}</button>}
        </div>
      </div>
    </div>
  );
}

function Report({ report: r, currency, onContinue }: { report: core.FinancialReport; currency: string; onContinue: () => void }) {
  const m = (x: number) => money(x, currency);
  return (
    <div style={{ maxWidth: 720, margin: '0 auto' }} className="col">
      <div className="card hero">
        <div className="faint">Tu perfil financiero</div>
        <div className="big">{r.profileLabel}</div>
        <div className="muted">Perfil de riesgo: <b style={{ color: '#fff' }}>{r.riskProfile}</b> · Puntuación del cuestionario {r.riskScore}/100</div>
        {r.riskCappedBy && <div className="faint" style={{ marginTop: 6 }}>Ajustado por capacidad financiera: {r.riskCappedBy}</div>}
      </div>
      <div className="grid g2 g4">
        <div className="card stat"><div className="label">Capacidad de ahorro</div><div className={`value num ${r.savingCapacity < 0 ? 'neg' : ''}`}>{m(r.savingCapacity)}</div><div className="sub">{pct(r.savingsRate)} de tus ingresos</div></div>
        <div className="card stat"><div className="label">Patrimonio neto</div><div className="value num">{m(r.netWorth)}</div><div className="sub">{m(r.assets)} activos · {m(r.liabilities)} deudas</div></div>
        <div className="card stat"><div className="label">Liquidez</div><div className="value num">{m(r.liquidity)}</div><div className="sub">{r.liquidityMonths ?? '—'} meses de gastos</div></div>
        <div className="card stat"><div className="label">Endeudamiento</div><div className="value num">{pct(r.debtRatio)}</div><div className="sub">Cuotas: {pct(r.debtToIncome)} de ingresos</div></div>
        <div className="card stat"><div className="label">Fondo de emergencia</div><div className="value num">{pct(r.emergencyCovered, 0)}</div><div className="sub">Objetivo {m(r.emergencyTarget)}</div></div>
        <div className="card stat"><div className="label">Capacidad de inversión</div><div className="value num">{m(r.investmentCapacity)}</div><div className="sub">al mes, tras priorizar tu colchón</div></div>
        <div className="card stat"><div className="label">Ingresos</div><div className="value num">{m(r.monthlyIncome)}</div></div>
        <div className="card stat"><div className="label">Gastos</div><div className="value num">{m(r.monthlyExpenses)}</div><div className="sub">{m(r.essentialExpenses)} esenciales</div></div>
      </div>
      <div className="card">
        <h2>Objetivos prioritarios</h2>
        <ol>{r.priorityGoals.map((g) => <li key={g}>{core.GOAL_LABEL[g]}</li>)}</ol>
        {r.notes.map((n) => <div key={n} className="banner warn" style={{ marginTop: 8 }}>{n}</div>)}
        <p className="faint">Este informe es orientativo y se basa en los datos que has declarado. Se actualizará con tus movimientos reales.</p>
        <button className="btn primary" onClick={onContinue}>Ir a mi panel</button>
      </div>
    </div>
  );
}
