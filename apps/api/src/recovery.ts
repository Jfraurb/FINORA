/**
 * Account recovery.
 *
 * 1. Recovery code (always available): a random code shown once at sign-up (or when
 *    regenerated in Ajustes → Cuenta). Only its SHA-256 is stored. ~99 bits of entropy,
 *    so a fast hash is enough; attempts are throttled anyway. One use: a recovery
 *    rotates it and shows a new one.
 * 2. Email link (optional): only active when an email provider is configured
 *    (RESEND_API_KEY + MAIL_FROM + APP_URL). Tokens are single-use, expire in 1 hour
 *    and only their hash is stored. The links are built from APP_URL, never from the
 *    request's Host header (which an attacker could forge).
 */
import { randomBytes, randomInt, createHash } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function newRecoveryCode(): string {
  const chars = Array.from({ length: 20 }, () => ALPHABET[randomInt(ALPHABET.length)]);
  return chars.join('').match(/.{4}/g)!.join('-');
}

/** Accepts the code with or without dashes/spaces, in any case. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const hashCode = (code: string) => sha256(`finora-recovery:${normalizeCode(code)}`);

export const newResetToken = () => randomBytes(32).toString('base64url');

// ─── Email ────────────────────────────────────────────────────────────────
export interface Mailer { send(msg: { to: string; subject: string; text: string; html: string }): Promise<void> }

/** Resend (resend.com) over its HTTP API. Requires a verified sending domain. */
export function mailerFromEnv(env = process.env): { mailer: Mailer; appUrl: string } | null {
  const key = env.RESEND_API_KEY, from = env.MAIL_FROM, appUrl = env.APP_URL;
  if (!key || !from || !appUrl) return null;
  return {
    appUrl: appUrl.replace(/\/+$/, ''),
    mailer: {
      async send(msg) {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
        });
        if (!r.ok) throw new Error(`Email provider error ${r.status}`);
      },
    },
  };
}

export function resetEmail(link: string) {
  const text = `Hemos recibido una solicitud para restablecer tu contraseña de FINORA.\n\n`
    + `Abre este enlace (caduca en 1 hora y solo se puede usar una vez):\n${link}\n\n`
    + `Si no lo has pedido tú, ignora este mensaje: tu contraseña no cambiará.`;
  const html = `<p>Hemos recibido una solicitud para restablecer tu contraseña de <b>FINORA</b>.</p>`
    + `<p><a href="${link}">Restablecer contraseña</a></p>`
    + `<p>El enlace caduca en 1 hora y solo se puede usar una vez.</p>`
    + `<p style="color:#667">Si no lo has pedido tú, ignora este mensaje: tu contraseña no cambiará.</p>`;
  return { subject: 'Restablecer tu contraseña de FINORA', text, html };
}
