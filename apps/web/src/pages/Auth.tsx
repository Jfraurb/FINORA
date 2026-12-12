import { useState } from 'react';
import { api } from '../api';
import { Field } from '../ui';

type Mode = 'login' | 'register' | 'recover' | 'reset';

/** Shows a recovery code once, with copy/download, and asks the user to confirm they kept it. */
export function RecoveryCodeView({ code, onDone, doneLabel = 'Continuar' }: { code: string; onDone: () => void; doneLabel?: string }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch { setCopied(false); } };
  const download = () => {
    const blob = new Blob([`Código de recuperación de FINORA\n\n${code}\n\nGuárdalo en un lugar seguro. Sirve una sola vez para restablecer tu contraseña.\n`], { type: 'text/plain' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'finora-codigo-recuperacion.txt'; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      <h2 style={{ margin: 0 }}>Tu código de recuperación</h2>
      <p className="muted small" style={{ margin: 0 }}>Si olvidas la contraseña, con este código podrás crear una nueva. Solo se muestra ahora: guárdalo en tu gestor de contraseñas o en un lugar seguro.</p>
      <div className="recovery-code" aria-label="Código de recuperación">{code}</div>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn sm" onClick={copy}>{copied ? 'Copiado' : 'Copiar'}</button>
        <button type="button" className="btn sm" onClick={download}>Descargar .txt</button>
      </div>
      <label className="check small"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />Lo he guardado en un lugar seguro</label>
      <button type="button" className="btn primary" disabled={!saved} onClick={onDone}>{doneLabel}</button>
    </div>
  );
}

export default function AuthPage({ onDone, emailRecovery }: { onDone: () => void; emailRecovery: boolean }) {
  const resetToken = new URLSearchParams(location.search).get('reset');
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCode, setNewCode] = useState<string | null>(null);

  const go = (m: Mode) => { setMode(m); setError(null); setInfo(null); };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null); setInfo(null);
    try { await fn(); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const finish = () => { if (resetToken) history.replaceState(null, '', '/'); onDone(); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (mode === 'login') { await api('/api/auth/login', { body: { email, password } }); onDone(); }
      else if (mode === 'register') { const r = await api('/api/auth/register', { body: { email, password, name } }); setNewCode(r.recoveryCode); }
      else if (mode === 'recover') { const r = await api('/api/auth/recover', { body: { email, code, password } }); setNewCode(r.recoveryCode); }
      else if (mode === 'reset') { const r = await api('/api/auth/reset', { body: { token: resetToken, password } }); setNewCode(r.recoveryCode); }
    });
  };
  const sendLink = () => run(async () => {
    if (!email) throw new Error('Escribe tu email.');
    const r = await api('/api/auth/forgot', { body: { email } });
    setInfo(r.message);
  });
  const demo = () => run(async () => { await api('/api/demo/start', { body: {} }); onDone(); });

  if (newCode) {
    return (
      <div className="auth"><div style={{ width: '100%', maxWidth: 420 }}>
        <div className="logo">FINORA</div>
        {mode !== 'register' && <div className="banner ok" style={{ marginBottom: 12 }}>Contraseña cambiada. Hemos cerrado la sesión en los demás dispositivos.</div>}
        <div className="card"><RecoveryCodeView code={newCode} onDone={finish} doneLabel={mode === 'register' ? 'Empezar' : 'Entrar en FINORA'} /></div>
      </div></div>
    );
  }

  const pwField = (label: string, isNew: boolean) => (
    <Field label={label} hint={isNew ? 'Mínimo 10 caracteres, con letras y números.' : undefined}>
      <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={isNew ? 'new-password' : 'current-password'} />
    </Field>
  );

  return (
    <div className="auth">
      <div style={{ width: '100%', maxWidth: 420 }}>
        <div className="logo">FINORA</div>
        <div className="slogan">Your money. Your future.</div>
        <form className="card col" onSubmit={submit}>
          {(mode === 'login' || mode === 'register') && <>
            <div className="seg"><button type="button" className={mode === 'login' ? 'on' : ''} onClick={() => go('login')}>Entrar</button><button type="button" className={mode === 'register' ? 'on' : ''} onClick={() => go('register')}>Crear cuenta</button></div>
            {mode === 'register' && <Field label="Nombre"><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>}
            <Field label="Email"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></Field>
            {pwField('Contraseña', mode === 'register')}
            {mode === 'login' && <button type="button" className="link-btn" onClick={() => go('recover')}>¿Has olvidado tu contraseña?</button>}
            {mode === 'register' && <label className="check small"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />Acepto el tratamiento de mis datos financieros para prestar el servicio (RGPD). Puedo exportarlos o eliminarlos en cualquier momento.</label>}
            {error && <div className="banner bad">{error}</div>}
            <button className="btn primary" disabled={busy || (mode === 'register' && !consent)}>{mode === 'login' ? 'Entrar' : 'Crear cuenta'}</button>
            <div className="faint" style={{ textAlign: 'center' }}>o</div>
            <button type="button" className="btn" onClick={demo} disabled={busy}>Probar la demo con datos ficticios</button>
          </>}

          {mode === 'recover' && <>
            <h2 style={{ margin: 0 }}>Recuperar el acceso</h2>
            <Field label="Email"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></Field>
            {emailRecovery && <>
              <button type="button" className="btn" onClick={sendLink} disabled={busy}>Enviarme un enlace por email</button>
              {info && <div className="banner ok">{info}</div>}
              <div className="faint" style={{ textAlign: 'center' }}>o usa tu código de recuperación</div>
            </>}
            <Field label="Código de recuperación" hint="Te lo mostramos al crear la cuenta (formato XXXX-XXXX-XXXX-XXXX-XXXX).">
              <input required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" />
            </Field>
            {pwField('Nueva contraseña', true)}
            {error && <div className="banner bad">{error}</div>}
            <button className="btn primary" disabled={busy}>Cambiar contraseña</button>
            <details className="faint small"><summary style={{ cursor: 'pointer' }}>No tengo el código</summary>
              <p style={{ margin: '6px 0 0' }}>
                {emailRecovery ? 'Usa el enlace por email de arriba. ' : 'La recuperación por email aún no está activada en este servidor. '}
                Si tienes la sesión abierta en otro dispositivo, entra en Ajustes → Cuenta y genera un código nuevo.
                Si no, no podemos comprobar que la cuenta es tuya desde aquí: ponte en contacto con quien administra este servicio.
              </p>
            </details>
            <button type="button" className="link-btn" onClick={() => go('login')}>‹ Volver a entrar</button>
          </>}

          {mode === 'reset' && <>
            <h2 style={{ margin: 0 }}>Nueva contraseña</h2>
            {pwField('Nueva contraseña', true)}
            {error && <div className="banner bad">{error}</div>}
            <button className="btn primary" disabled={busy}>Guardar contraseña</button>
            <button type="button" className="link-btn" onClick={() => { history.replaceState(null, '', '/'); go('login'); }}>‹ Volver a entrar</button>
          </>}
        </form>
      </div>
    </div>
  );
}
