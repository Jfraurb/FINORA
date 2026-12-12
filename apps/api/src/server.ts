import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const prod = process.env.NODE_ENV === 'production';
const { app } = buildApp({
  dbPath: process.env.FINORA_DB ?? join(here, '../../../data/finora.db'),
  webDir: process.env.FINORA_WEB_DIR ?? join(here, '../../web/dist'),
  secureCookies: prod && process.env.FINORA_INSECURE_COOKIES !== '1',
  logger: true,
});
const port = Number(process.env.PORT ?? 8787);
app.listen({ port, host: process.env.HOST ?? '0.0.0.0' }).catch((e) => { console.error(e); process.exit(1); });
