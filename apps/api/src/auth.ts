import { randomBytes, scrypt as _scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.ts';

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const SESSION_COOKIE = 'finora_session';
const SESSION_DAYS = 30;

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64, PARAMS);
  return `scrypt$${PARAMS.N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const key = Buffer.from(keyB64, 'base64');
  const derived = await scrypt(pw, Buffer.from(saltB64, 'base64'), key.length, { ...PARAMS, N: Number(n) });
  return derived.length === key.length && timingSafeEqual(derived, key);
}

/** Password policy: ≥ 10 chars with letters and digits (NIST 800-63B favours length over complexity). */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) return 'La contraseña debe combinar letras y números.';
  return null;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Creates a session; only a hash of the token is stored server-side. */
export async function createSession(db: DB, userId: number, userAgent?: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  await db.insert('sessions', { token_hash: sha256(token), user_id: userId, expires_at: expires, user_agent: userAgent?.slice(0, 200) ?? null });
  return token;
}

export async function sessionUser(db: DB, token: string | undefined): Promise<number | null> {
  if (!token) return null;
  const s = await db.get('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?', sha256(token));
  if (!s) return null;
  if (s.expires_at < new Date().toISOString()) { await db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token)); return null; }
  return s.user_id;
}

export async function destroySession(db: DB, token: string | undefined) {
  if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: SESSION_DAYS * 86400 });
}

/** Simple in-memory login throttle: 8 failures per email+IP per 15 minutes. */
const failures = new Map<string, { n: number; until: number }>();
export function throttled(key: string): boolean {
  const f = failures.get(key);
  return !!f && f.n >= 8 && f.until > Date.now();
}
export function recordFailure(key: string) {
  const f = failures.get(key);
  if (!f || f.until < Date.now()) failures.set(key, { n: 1, until: Date.now() + 15 * 60000 });
  else f.n++;
}
export function clearFailures(key: string) { failures.delete(key); }

declare module 'fastify' {
  interface FastifyRequest { userId: number }
}

export function requireUser(db: DB) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const uid = await sessionUser(db, req.cookies[SESSION_COOKIE]);
    if (!uid) return reply.code(401).send({ error: 'No autenticado' });
    req.userId = uid;
  };
}
