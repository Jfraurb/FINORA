import { useState } from 'react';
import { api } from '../api';
import { Field } from '../ui';

export default function AuthPage({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await api(`/api/auth/${mode}`, { body: mode === 'login' ? { email, password } : { email, password, name } });
      onDone();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const demo = async () => { setBusy(true); try { await api('/api/demo/start', { body: {} }); onDone(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return (
    <div className="auth">
      <div style={{ width: '100%', maxWidth: 420 }}>
        <div className="logo">FINORA</div>
        <div className="slogan">Your money. Your future.</div>
        <form className="card col" onSubmit={submit}>
          <div className="seg"><button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>Entrar</button><button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>Crear cuenta</button></div>
          {mode === 'register' && <Field label="Nombre"><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>}
          <Field label="Email"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></Field>
          <Field label="Contraseña" hint={mode === 'register' ? 'Mínimo 10 caracteres, con letras y números.' : undefined}>
            <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </Field>
          {mode === 'register' && <label className="check small"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />Acepto el tratamiento de mis datos financieros para prestar el servicio (RGPD). Puedo exportarlos o eliminarlos en cualquier momento.</label>}
          {error && <div className="banner bad">{error}</div>}
          <button className="btn primary" disabled={busy || (mode === 'register' && !consent)}>{mode === 'login' ? 'Entrar' : 'Crear cuenta'}</button>
          <div className="faint" style={{ textAlign: 'center' }}>o</div>
          <button type="button" className="btn" onClick={demo} disabled={busy}>Probar la demo con datos ficticios</button>
        </form>
      </div>
    </div>
  );
}
