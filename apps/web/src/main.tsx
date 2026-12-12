import { StrictMode, useEffect, useState, createContext, useContext } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Navigate, Route, Routes, Link } from 'react-router-dom';
import './styles.css';
import { api, setBase } from './api';
import { Icon, RefreshProvider, ToastProvider, useApi, useRefresh } from './ui';
import AuthPage from './pages/Auth';
import Onboarding from './pages/Onboarding';
import Dashboard from './pages/Dashboard';
import Movements from './pages/Movements';
import Budget from './pages/Budget';
import Invest from './pages/Invest';
import Wealth from './pages/Wealth';
import Settings from './pages/Settings';

export interface Me { id: number; email: string; name: string; base_currency: string; is_demo: boolean; onboarded: boolean; has_recovery: boolean }
const MeCtx = createContext<{ me: Me; today: string; aiConfigured: boolean; reloadMe: () => void } | null>(null);
export const useMe = () => useContext(MeCtx)!;

// Theme: system by default, user override persisted locally.
function applyTheme(t: string | null) {
  const dark = t === 'dark' || (!t && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0a111b' : '#0B1F3A');
}
applyTheme(localStorage.getItem('finora-theme'));
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(localStorage.getItem('finora-theme')));
export function setTheme(t: 'light' | 'dark' | null) { if (t) localStorage.setItem('finora-theme', t); else localStorage.removeItem('finora-theme'); applyTheme(t); }

const NAV = [
  { to: '/', label: 'Inicio', icon: Icon.home },
  { to: '/gastos', label: 'Gastos', icon: Icon.spend },
  { to: '/presupuesto', label: 'Presupuesto', icon: Icon.budget },
  { to: '/inversion', label: 'Inversión', icon: Icon.invest },
  { to: '/patrimonio', label: 'Patrimonio', icon: Icon.wealth },
];

function Bell() {
  const { tick } = useRefresh();
  const { data } = useApi<{ unread: number }>('/api/notifications', [tick]);
  return <Link to="/ajustes?tab=alertas" className="btn ghost sm" aria-label={`Alertas${data?.unread ? `: ${data.unread} sin leer` : ''}`} style={{ position: 'relative' }}>
    <Icon.bell />{!!data?.unread && <span className="badge bad" style={{ position: 'absolute', top: -2, right: -4, padding: '0 6px' }}>{data.unread}</span>}
  </Link>;
}

function Shell() {
  const { me } = useMe();
  return (
    <div className="app">
      <nav className="sidebar" aria-label="Principal">
        <div className="brand">FINO<b>RA</b></div>
        {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/'}><n.icon />{n.label}</NavLink>)}
        <div className="spacer" />
        <NavLink to="/ajustes"><Icon.gear />Ajustes</NavLink>
      </nav>
      <main className="main">
        <div className="row between" style={{ marginBottom: 6 }}>
          <span className="brand" aria-hidden>FINO<b>RA</b></span>
          <div className="row" style={{ gap: 4 }}><Bell /><Link to="/ajustes" className="btn ghost sm" aria-label="Ajustes" title="Ajustes"><Icon.gear /></Link></div>
        </div>
        {me.is_demo && <div className="banner demo" style={{ marginBottom: 12 }}><b>Entorno de demostración.</b> Todos los datos son ficticios y se eliminan en 24 h. <Link to="/ajustes?tab=cuenta">Salir</Link></div>}
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/gastos" element={<Movements />} />
          <Route path="/presupuesto" element={<Budget />} />
          <Route path="/inversion" element={<Invest />} />
          <Route path="/patrimonio" element={<Wealth />} />
          <Route path="/ajustes" element={<Settings />} />
          <Route path="/perfil" element={<Onboarding edit />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
      <nav className="tabbar" aria-label="Principal">
        {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/'}><n.icon /><span>{n.label}</span></NavLink>)}
      </nav>
    </div>
  );
}

function Root() {
  const [state, setState] = useState<{ me: Me | null; today: string; aiConfigured: boolean; emailRecovery: boolean } | null>(null);
  const load = () => api('/api/auth/me').then((r) => { if (r.user) setBase(r.user.base_currency); setState({ me: r.user, today: r.today, aiConfigured: r.aiConfigured, emailRecovery: !!r.emailRecovery }); }).catch(() => setState({ me: null, today: '', aiConfigured: false, emailRecovery: false }));
  useEffect(() => { load(); }, []);
  if (!state) return <div className="auth"><div className="logo">FINORA</div></div>;
  if (!state.me) return <AuthPage onDone={load} emailRecovery={state.emailRecovery} />;
  const ctx = { me: state.me, today: state.today, aiConfigured: state.aiConfigured, reloadMe: load };
  return (
    <MeCtx.Provider value={ctx}>
      {state.me.onboarded ? <Shell /> : <div className="main"><Onboarding onDone={load} /></div>}
    </MeCtx.Provider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><ToastProvider><RefreshProvider><Root /></RefreshProvider></ToastProvider></BrowserRouter></StrictMode>,
);
