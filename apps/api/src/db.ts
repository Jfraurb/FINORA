import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export type Row = Record<string, any>;

export class DB {
  readonly raw: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.raw.exec(readFileSync(join(here, 'schema.sql'), 'utf8'));
  }
  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }
  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }
  run(sql: string, ...params: SQLInputValue[]) {
    const r = this.raw.prepare(sql).run(...params);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }
  /** Runs `fn` atomically; nested calls join the outer transaction. */
  private depth = 0;
  tx<T>(fn: () => T): T {
    if (this.depth > 0) { this.depth++; try { return fn(); } finally { this.depth--; } }
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try { const r = fn(); this.raw.exec('COMMIT'); return r; }
    catch (e) { this.raw.exec('ROLLBACK'); throw e; }
    finally { this.depth = 0; }
  }
  /** Insert helper: keys of `data` must be trusted column names. */
  insert(table: string, data: Record<string, SQLInputValue | undefined>): number {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
    return this.run(sql, ...keys.map((k) => data[k] as SQLInputValue)).id;
  }
  update(table: string, id: number, userId: number, data: Record<string, SQLInputValue | undefined>): number {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    if (!keys.length) return 0;
    const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND user_id = ?`;
    return this.run(sql, ...keys.map((k) => data[k] as SQLInputValue), id, userId).changes;
  }
}

export function audit(db: DB, p: { userId: number; entity: string; entityId?: number | null; action: string; before?: unknown; after?: unknown; actor?: string; source?: string }) {
  db.insert('audit_logs', {
    user_id: p.userId, entity: p.entity, entity_id: p.entityId ?? null, action: p.action,
    before_json: p.before === undefined ? null : JSON.stringify(p.before),
    after_json: p.after === undefined ? null : JSON.stringify(p.after),
    actor: p.actor ?? 'user', source: p.source ?? 'manual',
  });
}
