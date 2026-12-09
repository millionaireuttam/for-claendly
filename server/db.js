/* Database access for the whole app: `q.get / q.all / q.run / q.tx` (all async).
 * Local app: SQLite file (data/slotly.db). Cloud (Vercel): Postgres on Supabase, when DATABASE_URL is set. */
import { newStepId } from './ids.js';

const usePg = !!(process.env.DATABASE_URL || process.env.PGLITE_DIR);
export const q = usePg
  ? await (await import('./db-pg.js')).createPgDriver()
  : (await import('./db-sqlite.js')).createSqliteDriver();

export const dialect = q.dialect;
/** The raw SQLite handle (local app only), for SQLite triggers. */
export const sqliteDb = q.db || null;
export { newStepId };
