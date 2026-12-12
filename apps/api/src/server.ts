import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const prod = process.env.NODE_ENV === 'production';
const { app } = await buildApp({
  // Production: DATABASE_URL (Postgres, e.g. Neon). Without it: embedded Postgres in a local folder.
  databaseUrl: process.env.DATABASE_URL || undefined,
  dbPath: process.env.FINORA_DB ?? join(here, '../../../data/finora-pg'),
  webDir: process.env.FINORA_WEB_DIR ?? join(here, '../../web/dist'),
  secureCookies: prod && process.env.FINORA_INSECURE_COOKIES !== '1',
  logger: true,
});
if (prod && !process.env.DATABASE_URL) {
  app.log.warn('DATABASE_URL no está definida: se usa un Postgres embebido local. En un servidor sin disco persistente los datos se perderán al reiniciar.');
}
const port = Number(process.env.PORT ?? 8787);
app.listen({ port, host: process.env.HOST ?? '0.0.0.0' }).catch((e: unknown) => { console.error(e); process.exit(1); });
