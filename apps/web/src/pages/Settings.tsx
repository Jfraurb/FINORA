import { useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import * as core from '@finora/core';
import { api, money, toMajor, fmtDateTime, download, base } from '../api';
import { useApi, useRefresh, useAction, useToast, Field, Loading, Empty, Badge, Seg } from '../ui';
import { useMe, setTheme } from '../main';

type Tab = 'alertas' | 'ajustes' | 'informes' | 'datos' | 'cuenta' | 'iphone' | 'ayuda';

export default function Settings() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'alertas';
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="topbar"><h1>Ajustes y ayuda</h1></div>
      <Seg value={tab} onChange={(t) => setSp({ tab: t })} options={[['alertas', 'Alertas'], ['ajustes', 'Preferencias'], ['informes', 'Informes'], ['datos', 'Datos'], ['cuenta', 'Cuenta'], ['iphone', 'iPhone'], ['ayuda', 'Cómo usar']]} />
      {tab === 'alertas' && <Alerts />}
      {tab === 'ajustes' && <Prefs />}
      {tab === 'informes' && <Reports />}
      {tab === 'datos' && <Data />}
      {tab === 'cuenta' && <AccountTab />}
      {tab === 'iphone' && <IPhone />}
      {tab === 'ayuda' && <Help />}
    </div>
  );
}

function Alerts() {
  const { tick } = useRefresh();
  const { data } = useApi<any>('/api/notifications', [tick]);
  const act = useAction();
  if (!data) return <Loading />;
  return (
    <>
      <div className="row between"><span className="muted small">{data.unread} sin leer</span>{data.unread > 0 && <button className="btn sm" onClick={() => act(() => api('/api/notifications/read', { body: {} }))}>Marcar todo como leído</button>}</div>
      <div className="card">{data.notifications.length === 0 ? <Empty title="No hay alertas">Te avisaremos al llegar al 80, 90 y 100 % de un presupuesto, ante saldos bajos, pagos próximos y más.</Empty> :
        <div className="list">{data.notifications.map((n: any) => <div key={n.id} className="item click" role="button" tabIndex={0} style={{ opacity: n.read_at ? 0.6 : 1 }} onClick={() => !n.read_at && act(() => api('/api/notifications/read', { body: { ids: [n.id] } }))}>
          <Badge tone={n.severity === 'critical' ? 'bad' : n.severity === 'warning' ? 'warn' : n.severity === 'success' ? 'ok' : 'info'}>{({ critical: 'Crítico', warning: 'Atención', success: 'Bien', info: 'Info' } as any)[n.severity]}</Badge>
          <div className="grow"><b className="small">{n.title}</b><div className="faint">{n.body}</div><div className="faint">{fmtDateTime(n.created_at + 'Z')}</div></div>
          {!n.read_at && <span className="sr-only">Sin leer</span>}
        </div>)}</div>}</div>
      <p className="faint">Las notificaciones push en el móvil necesitan la app nativa (pendiente). Aquí ves todas las alertas generadas.</p>
    </>
  );
}

const NOTIFY_LABEL: Record<string, string> = { budget: 'Presupuestos (80/90/100 %)', lowBalance: 'Saldo por debajo del mínimo', upcoming: 'Pagos y cobros próximos', categoryIncrease: 'Subidas de gasto por categoría', goals: 'Objetivos en riesgo o cumplidos', subscriptions: 'Suscripciones y subidas de precio', investments: 'Inversiones (concentración, precios antiguos)' };

function Prefs() {
  const { tick } = useRefresh();
  const { data: s } = useApi<any>('/api/settings', [tick]);
  if (!s) return <Loading />;
  return <PrefsForm s={s} />;
}
function PrefsForm({ s }: { s: any }) {
  const maj = (m: number) => (m ? String(toMajor(m)).replace('.', ',') : '');
  const [f, setF] = useState({ minBalance: maj(s.min_balance), emergencyMonths: String(s.emergency_months), incomeVariable: !!s.income_variable, monthlySavingTarget: maj(s.monthly_saving_target), monthlyIncomeExpected: maj(s.monthly_income_expected), notify: s.notify as Record<string, boolean> });
  const [theme, setT] = useState(localStorage.getItem('finora-theme') ?? 'auto');
  const act = useAction();
  const minor = (v: string) => { const x = core.parseDecimal(v || '0'); return x == null ? 0 : core.toMinor(x, base()); };
  const save = () => act(() => api('/api/settings', { method: 'PUT', body: { minBalance: minor(f.minBalance), emergencyMonths: Number(f.emergencyMonths) || 3, incomeVariable: f.incomeVariable, monthlySavingTarget: minor(f.monthlySavingTarget), monthlyIncomeExpected: minor(f.monthlyIncomeExpected), notify: f.notify } }), 'Preferencias guardadas');
  return (
    <>
      <div className="card form">
        <h2 className="full" style={{ margin: 0 }}>Planificación</h2>
        <Field label="Saldo mínimo de seguridad" hint="Se reserva en «Disponible seguro»."><input inputMode="decimal" value={f.minBalance} onChange={(e) => setF({ ...f, minBalance: e.target.value })} /></Field>
        <Field label="Meses de fondo de emergencia"><input type="number" min={1} max={24} value={f.emergencyMonths} onChange={(e) => setF({ ...f, emergencyMonths: e.target.value })} /></Field>
        <Field label="Objetivo de ahorro mensual"><input inputMode="decimal" value={f.monthlySavingTarget} onChange={(e) => setF({ ...f, monthlySavingTarget: e.target.value })} /></Field>
        <Field label="Ingresos mensuales previstos"><input inputMode="decimal" value={f.monthlyIncomeExpected} onChange={(e) => setF({ ...f, monthlyIncomeExpected: e.target.value })} /></Field>
        <label className="check full"><input type="checkbox" checked={f.incomeVariable} onChange={(e) => setF({ ...f, incomeVariable: e.target.checked })} /> Mis ingresos son variables (autónomo, comisiones…)</label>
        <h2 className="full" style={{ margin: '8px 0 0' }}>Alertas</h2>
        {Object.keys(NOTIFY_LABEL).map((k) => <label key={k} className="check full"><input type="checkbox" checked={f.notify[k] !== false} onChange={(e) => setF({ ...f, notify: { ...f.notify, [k]: e.target.checked } })} /> {NOTIFY_LABEL[k]}</label>)}
        <div className="full right"><button className="btn primary" onClick={save}>Guardar</button></div>
      </div>
      <div className="card"><h2>Apariencia</h2><Seg value={theme} onChange={(t) => { setT(t); setTheme(t === 'auto' ? null : (t as 'light' | 'dark')); }} options={[['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Oscuro']]} /></div>
      <div className="card"><h2>Perfil financiero</h2><p className="muted small">Repite o modifica el test inicial. Tus movimientos y presupuestos anteriores no se borran.</p><Link className="btn" to="/perfil">Revisar mi test financiero</Link></div>
    </>
  );
}

function Reports() {
  const { today } = useMe();
  const [period, setPeriod] = useState<'month' | 'quarter' | 'year'>('month');
  const [key, setKey] = useState(core.monthOf(today));
  const toast = useToast();
  const keys = period === 'month' ? Array.from({ length: 24 }, (_, i) => core.shiftMonth(core.monthOf(today), -i)).map((m) => [m, core.monthLabel(m)])
    : period === 'quarter' ? Array.from({ length: 8 }, (_, i) => { const m = core.shiftMonth(core.monthOf(today), -3 * i); const q = Math.ceil(Number(m.slice(5)) / 3); return [`${m.slice(0, 4)}-Q${q}`, `${q}º trimestre ${m.slice(0, 4)}`]; })
      : Array.from({ length: 5 }, (_, i) => { const y = String(Number(today.slice(0, 4)) - i); return [y, y]; });
  const { data: r } = useApi<any>(`/api/reports?period=${period}&key=${key}`, [period, key]);
  const dl = (fmt: 'pdf' | 'xlsx') => download(`/api/reports/export?period=${period}&key=${key}&format=${fmt}`, `finora-informe-${key}.${fmt}`).then(() => toast('Informe descargado')).catch((e) => toast(e.message, true));
  return (
    <>
      <div className="card form">
        <Field label="Periodo"><select value={period} onChange={(e) => { const p = e.target.value as any; setPeriod(p); setKey(p === 'month' ? core.monthOf(today) : p === 'year' ? today.slice(0, 4) : `${today.slice(0, 4)}-Q${Math.ceil(Number(today.slice(5, 7)) / 3)}`); }}><option value="month">Mensual</option><option value="quarter">Trimestral</option><option value="year">Anual</option></select></Field>
        <Field label="Cuál"><select value={key} onChange={(e) => setKey(e.target.value)}>{keys.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <div className="full row"><button className="btn primary" onClick={() => dl('pdf')}>Descargar PDF</button><button className="btn" onClick={() => dl('xlsx')}>Descargar Excel</button></div>
      </div>
      {r && <div className="card"><h2>Vista previa</h2><div className="list">
        <div className="item"><span className="grow">Ingresos</span><span className="num">{money(r.totals?.income)}</span></div>
        <div className="item"><span className="grow">Gastos</span><span className="num">{money(r.totals?.expenses)}</span></div>
        <div className="item"><span className="grow">Ahorro real</span><span className="num">{money(r.totals?.realSaving)}</span></div>
        <div className="item"><span className="grow">Patrimonio al cierre</span><span className="num">{money(r.netWorth?.end)}</span></div>
      </div></div>}
    </>
  );
}

function Data() {
  const { tick } = useRefresh();
  const { data: b } = useApi<any>('/api/import/batches', [tick]);
  const { data: audit } = useApi<any>('/api/audit?limit=60', [tick]);
  const { data: integ } = useApi<any>('/api/integrations');
  const act = useAction();
  const toast = useToast();
  const exp = (what: string, fmt: string) => download(`/api/export/${what}?format=${fmt}`, `finora-${what}.${fmt}`).catch((e) => toast(e.message, true));
  const EXPORTS: Array<[string, string]> = [['transactions', 'Movimientos'], ['budgets', 'Presupuestos (con historial)'], ['portfolio', 'Cartera'], ['networth', 'Patrimonio'], ['tax', 'Fiscal']];
  return (
    <>
      <div className="card"><h2>Exportar</h2><div className="list">{EXPORTS.map(([k, l]) => <div key={k} className="item"><span className="grow small">{l}</span><button className="btn sm" onClick={() => exp(k, 'xlsx')}>Excel</button><button className="btn sm" onClick={() => exp(k, 'csv')}>CSV</button></div>)}</div>
        <p className="faint">Para importar un extracto bancario ve a Gastos → Importar.</p></div>
      <div className="card"><h2>Importaciones</h2>{!b ? <Loading /> : b.batches.length === 0 ? <p className="faint">Aún no has importado archivos.</p> :
        <div className="list">{b.batches.map((x: any) => <div key={x.id} className="item"><div className="grow"><b className="small">{x.filename}</b><div className="faint">{fmtDateTime(x.created_at + 'Z')} · {x.rows_imported} importados · {x.rows_duplicates} duplicados omitidos</div></div>
          <button className="btn sm danger" onClick={() => confirm(`¿Deshacer la importación de ${x.filename}? Se eliminarán sus ${x.rows_imported} movimientos.`) && act(() => api(`/api/import/batches/${x.id}`, { method: 'DELETE' }), 'Importación deshecha')}>Deshacer</button></div>)}</div>}</div>
      <div className="card"><h2>Integraciones</h2>{!integ ? <Loading /> : <div className="list">{integ.integrations.map((i: any) => <details key={i.key} className="help">
        <summary><div className="row between grow"><span className="small"><b>{i.name}</b> <span className="faint">· {i.area} · fase {i.phase}</span></span><Badge tone={i.status === 'active' ? 'ok' : undefined}>{i.status === 'active' ? 'Activa' : i.status === 'not_configured' ? 'Sin configurar' : 'Pendiente'}</Badge></div></summary>
        <p>{i.description}</p><p><b>Opciones:</b> {i.candidates.join(', ')}</p><p><b>Requisitos:</b> {i.requirements.join('; ')}</p></details>)}</div>}</div>
      <div className="card table-wrap"><h2>Registro de cambios</h2>{!audit ? <Loading /> : <table className="t"><thead><tr><th>Fecha</th><th>Origen</th><th>Elemento</th><th>Acción</th></tr></thead>
        <tbody>{audit.logs.map((l: any) => <tr key={l.id}><td>{fmtDateTime(l.at + 'Z')}</td><td>{l.actor}{l.source !== 'manual' ? ` (${l.source})` : ''}</td><td>{l.entity}{l.entity_id ? ` #${l.entity_id}` : ''}</td><td>{l.action}</td></tr>)}</tbody></table>}</div>
    </>
  );
}

function AccountTab() {
  const { me, reloadMe } = useMe();
  const [name, setName] = useState(me.name);
  const [pw, setPw] = useState({ current: '', next: '' });
  const [del, setDel] = useState({ password: '', confirm: '' });
  const act = useAction();
  const toast = useToast();
  const logout = async () => { await api('/api/auth/logout', { body: {} }).catch(() => null); reloadMe(); };
  return (
    <>
      {me.is_demo && <div className="banner warn"><span>Estás en el <b>entorno demo</b> con datos ficticios. Se elimina automáticamente en 24 horas. Para usar FINORA con tus datos, cierra sesión y crea una cuenta.</span></div>}
      <div className="card form">
        <h2 className="full" style={{ margin: 0 }}>Tus datos</h2>
        <Field label="Nombre"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Correo"><input value={me.email} disabled /></Field>
        <Field label="Divisa base"><input value={me.base_currency} disabled /></Field>
        <div className="full row between"><button className="btn" onClick={logout}>Cerrar sesión</button><button className="btn primary" onClick={() => act(() => api('/api/me', { method: 'PUT', body: { name } }), 'Guardado').then(reloadMe)}>Guardar</button></div>
      </div>
      {!me.is_demo && <form className="card form" onSubmit={async (e) => { e.preventDefault(); const r = await act(() => api('/api/me/password', { body: pw }), 'Contraseña cambiada'); if (r) setPw({ current: '', next: '' }); }}>
        <h2 className="full" style={{ margin: 0 }}>Cambiar contraseña</h2>
        <Field label="Actual"><input type="password" autoComplete="current-password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
        <Field label="Nueva" hint="Mínimo 10 caracteres con letras y números."><input type="password" autoComplete="new-password" required value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
        <p className="faint full">Se cerrarán tus otras sesiones abiertas.</p>
        <div className="full right"><button className="btn primary">Cambiar</button></div>
      </form>}
      <div className="card"><h2>Privacidad (RGPD)</h2>
        <p className="muted small">Tus datos se usan solo para prestarte el servicio. No se venden ni se ceden. Puedes descargarlos todos (derecho de portabilidad) o eliminar tu cuenta (derecho de supresión) en cualquier momento.</p>
        <button className="btn" onClick={() => download('/api/me/export', 'finora-mis-datos.json').catch((e) => toast(e.message, true))}>Descargar todos mis datos</button>
      </div>
      <form className="card form" onSubmit={async (e) => { e.preventDefault(); if (del.confirm !== 'ELIMINAR') return; const r = await act(() => api('/api/me', { method: 'DELETE', body: { password: del.password || undefined, confirm: 'ELIMINAR' } })); if (r) { toast('Cuenta eliminada'); reloadMe(); } }}>
        <h2 className="full neg" style={{ margin: 0 }}>Eliminar cuenta</h2>
        <p className="faint full">Se borrarán de forma definitiva tu cuenta y todos tus datos financieros. No se puede deshacer.</p>
        {!me.is_demo && <Field label="Contraseña"><input type="password" autoComplete="current-password" required value={del.password} onChange={(e) => setDel({ ...del, password: e.target.value })} /></Field>}
        <Field label="Escribe ELIMINAR para confirmar"><input value={del.confirm} onChange={(e) => setDel({ ...del, confirm: e.target.value })} /></Field>
        <div className="full right"><button className="btn danger" disabled={del.confirm !== 'ELIMINAR'}>Eliminar definitivamente</button></div>
      </form>
    </>
  );
}

function IPhone() {
  return (
    <>
      <div className="card"><h2>Configurar mi iPhone</h2>
        <p className="small">Hoy puedes usar FINORA en el iPhone como aplicación web:</p>
        <ol className="small" style={{ paddingLeft: 18 }}><li>Abre FINORA en Safari.</li><li>Pulsa el botón Compartir.</li><li>Elige «Añadir a pantalla de inicio».</li></ol>
        <p className="small">Se abrirá a pantalla completa, con su icono, y respeta el modo oscuro del sistema.</p></div>
      <div className="card"><h2>Funciones nativas · pendientes</h2>
        <p className="muted small">Estas funciones requieren una app nativa de iOS (SwiftUI, WidgetKit y App Intents). No están disponibles todavía y FINORA no las simula desde la web:</p>
        <ul className="small" style={{ paddingLeft: 18 }}>
          <li>Widgets pequeño, mediano y grande (disponible seguro, presupuesto, patrimonio).</li>
          <li>Atajos y Siri: «Añade 12 € en comida».</li>
          <li>Controles de pantalla de bloqueo y Centro de control.</li>
          <li>Notificaciones push de alertas.</li>
          <li>Face ID para abrir la app.</li>
          <li>Escáner de tickets con la cámara.</li>
        </ul>
        <p className="faint">La API de FINORA ya expone los datos que necesitarán (disponible seguro, presupuesto, alta de movimientos), así que la app nativa no requerirá cambios en el servidor.</p></div>
    </>
  );
}

function Help() {
  const H: Array<[string, string[]]> = [
    ['Primeros pasos', ['Completa el test inicial: crea tus cuentas, presupuestos y objetivos de partida.', 'Registra tus movimientos con el botón + o importa el extracto del banco (CSV/Excel) desde Gastos.', 'Revisa Inicio cada semana: disponible seguro, presupuesto consumido y alertas.']],
    ['Tipos de movimiento', ['Ingreso y Gasto: entran y salen de tu patrimonio.', 'Transferencia: entre tus propias cuentas. No es ingreso ni gasto.', 'Ahorro e Inversión: aportaciones que mueves a cuentas de ahorro o inversión. No cuentan como consumo.', 'Reembolso: devuelve dinero de un gasto y reduce el consumo de su categoría.', 'Dividendo/Interés: rendimientos de tu patrimonio.']],
    ['Presupuestos', ['Cada categoría tiene un límite mensual y, opcionalmente, semanal.', 'Al cambiar un límite eliges desde qué mes aplica: los meses anteriores conservan el suyo.', 'Recibirás alertas al 80 %, 90 % y 100 %.', 'Agrupa las categorías en Esenciales, Ocio, Hábitos, Imprevistos y Otros.']],
    ['Disponible seguro', ['Es tu liquidez menos los pagos pendientes del mes, las aportaciones previstas y tu saldo mínimo de seguridad, limitado por el presupuesto que te queda.']],
    ['Patrimonio', ['Patrimonio neto = activos − deudas.', 'Las cuentas en otra divisa se convierten con el último tipo registrado; si no hay tipo, aparecen como «sin valorar».', 'Las inversiones sin precio registrado se valoran a coste.']],
    ['Inversiones e impuestos', ['Registra compras, ventas, dividendos, comisiones y splits. Las ventas se calculan por FIFO.', 'Los precios son manuales hasta que se conecte un proveedor de mercado.', 'FINORA TAX es una estimación orientativa, no una liquidación oficial.']],
    ['Conciliación', ['En Patrimonio → Cuentas pulsa «Conciliar», escribe el saldo real del banco y comprueba la diferencia. Si no encuentras el movimiento que falta, puedes registrar un ajuste visible.']],
    ['Equivalencia con la hoja Control Financiero', ['PANEL → Inicio · GASTOS → Gastos · PRESUPUESTO → Presupuesto · EVOLUCIÓN → Presupuesto → Evolución · CÓMO USAR → esta ayuda.']],
  ];
  return <div className="card">{H.map(([t, items]) => <details key={t} className="help"><summary>{t}</summary><ul>{items.map((i) => <li key={i}>{i}</li>)}</ul></details>)}</div>;
}
