/**
 * Data access layer — PostgreSQL everywhere.
 *  - Production: a real Postgres server (`DATABASE_URL`, e.g. a free Neon database).
 *  - Local development and tests: PGlite, the same Postgres engine embedded in-process
 *    (persisted to a folder, or in memory for tests). One SQL dialect, no drift.
 *
 * Queries use `?` placeholders (converted to $1, $2…). Transactions follow the async
 * call chain via AsyncLocalStorage, so nested `tx()` calls join the outer one.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export type Row = Record<string, any>;
export type Param = string | number | bigint | boolean | null | Uint8Array;

interface Exec { query(sql: string, params: Param[]): Promise<{ rows: Row[]; affected: number }> }
interface Driver extends Exec {
  /** Runs fn with a connection dedicated to one transaction. */
  transaction<T>(fn: (conn: Exec) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** Runs a multi-statement script (schema). */
  script(sql: string): Promise<void>;
}

/** `?` → `$n`, skipping quoted strings. */
export function toPg(sql: string): string {
  let n = 0, out = '', quote: string | null = null;
  for (const ch of sql) {
    if (quote) { if (ch === quote) quote = null; out += ch; continue; }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    out += ch === '?' ? `$${++n}` : ch;
  }
  return out;
}

// int8 (COUNT, BIGINT columns) and numeric (SUM of BIGINT) come back as text by default.
// Amounts are minor units well below 2^53, so numbers are exact.
const toNum = (v: string) => (v == null ? v : Number(v));

async function pgDriver(url: string): Promise<Driver> {
  const pg = (await import('pg')).default;
  pg.types.setTypeParser(20, toNum);
  pg.types.setTypeParser(1700, toNum);
  const local = /localhost|127\.0\.0\.1/.test(url);
  const pool = new pg.Pool({
    connectionString: url, max: Number(process.env.DATABASE_POOL ?? 5),
    ssl: local || /sslmode=disable/.test(url) ? undefined : { rejectUnauthorized: process.env.DATABASE_SSL_INSECURE !== '1' },
    idleTimeoutMillis: 30000,
  });
  pool.on('error', (e) => console.error('[db] idle client error', e.message));
  const wrap = (c: { query: (s: string, p: Param[]) => Promise<any> }): Exec => ({
    async query(sql, params) { const r = await c.query(sql, params); return { rows: r.rows, affected: r.rowCount ?? 0 }; },
  });
  return {
    ...wrap(pool),
    async transaction(fn) {
      const c = await pool.connect();
      // One connection runs one query at a time: queue parallel queries (Promise.all) made inside the transaction.
      let queue: Promise<unknown> = Promise.resolve();
      const serial = { query: (sql: string, p: Param[]) => { const r = queue.then(() => c.query(sql, p)); queue = r.catch(() => {}); return r; } };
      try {
        await c.query('BEGIN');
        const r = await fn(wrap(serial));
        await c.query('COMMIT');
        return r;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
      finally { c.release(); }
    },
    async script(sql) { await pool.query(sql); },
    close: () => pool.end(),
  };
}

async function pgliteDriver(dir: string | null): Promise<Driver> {
  const { PGlite, types } = await import('@electric-sql/pglite');
  if (dir) mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir ?? undefined, { parsers: { [types.INT8]: toNum, [types.NUMERIC]: toNum } });
  const wrap = (c: { query: (s: string, p: Param[]) => Promise<any> }): Exec => ({
    async query(sql, params) { const r = await c.query(sql, params); return { rows: r.rows, affected: r.affectedRows ?? 0 }; },
  });
  return {
    ...wrap(db),
    transaction: (fn) => db.transaction((t) => fn(wrap(t))),
    async script(sql) { await db.exec(sql); },
    close: () => db.close(),
  };
}

export class DB {
  private als = new AsyncLocalStorage<Exec>();
  private constructor(private driver: Driver, readonly kind: 'postgres' | 'pglite') {}

  /**
   * `url` set → Postgres server. Otherwise PGlite at `path` (a folder), or in memory with ':memory:'.
   */
  static async open(opts: { url?: string; path?: string }): Promise<DB> {
    const driver = opts.url ? await pgDriver(opts.url)
      : await pgliteDriver(!opts.path || opts.path === ':memory:' ? null : opts.path);
    const db = new DB(driver, opts.url ? 'postgres' : 'pglite');
    await driver.script(readFileSync(join(here, 'schema.sql'), 'utf8'));
    return db;
  }

  private exec(): Exec { return this.als.getStore() ?? this.driver; }

  async all<T = Row>(sql: string, ...params: Param[]): Promise<T[]> {
    return (await this.exec().query(toPg(sql), params.map(norm))).rows as T[];
  }
  async get<T = Row>(sql: string, ...params: Param[]): Promise<T | undefined> {
    return (await this.all<T>(sql, ...params))[0];
  }
  async run(sql: string, ...params: Param[]): Promise<{ changes: number }> {
    return { changes: (await this.exec().query(toPg(sql), params.map(norm))).affected };
  }
  /** Runs `fn` atomically; nested calls join the outer transaction. */
  async tx<T>(fn: () => Promise<T>): Promise<T> {
    if (this.als.getStore()) return fn();
    return this.driver.transaction((conn) => this.als.run(conn, fn));
  }
  /** Insert helper: keys of `data` must be trusted column names. Returns the new id. */
  async insert(table: string, data: Record<string, Param | undefined>): Promise<number> {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const hasId = table !== 'sessions' && table !== 'settings' && table !== 'profiles';
    const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})${hasId ? ' RETURNING id' : ''}`;
    const r = await this.all(sql, ...keys.map((k) => data[k] as Param));
    return hasId ? Number(r[0].id) : 0;
  }
  /** Multi-row insert in one statement (rows must share the same keys). */
  async insertMany(table: string, rows: Record<string, Param | undefined>[]): Promise<void> {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      if (!chunk.length) return;
      const keys = Object.keys(chunk[0]);
      const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES ${chunk.map(() => `(${keys.map(() => '?').join(',')})`).join(',')}`;
      await this.run(sql, ...chunk.flatMap((r) => keys.map((k) => (r[k] ?? null) as Param)));
    }
  }
  async update(table: string, id: number, userId: number, data: Record<string, Param | undefined>): Promise<number> {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    if (!keys.length) return 0;
    const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND user_id = ?`;
    return (await this.run(sql, ...keys.map((k) => data[k] as Param), id, userId)).changes;
  }
  close() { return this.driver.close(); }
}

/** booleans → 0/1 to match the INTEGER flag columns. */
const norm = (v: Param): Param => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v);

/** SQL expression for "now" in the stored text format (UTC, 'YYYY-MM-DD HH:MM:SS'). */
export const NOW = 'finora_now()';

export async function audit(db: DB, p: { userId: number; entity: string; entityId?: number | null; action: string; before?: unknown; after?: unknown; actor?: string; source?: string }) {
  await db.insert('audit_logs', {
    user_id: p.userId, entity: p.entity, entity_id: p.entityId ?? null, action: p.action,
    before_json: p.before === undefined ? null : JSON.stringify(p.before),
    after_json: p.after === undefined ? null : JSON.stringify(p.after),
    actor: p.actor ?? 'user', source: p.source ?? 'manual',
  });
}
