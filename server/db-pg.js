/* Postgres driver for the cloud app (Vercel + Supabase).
 *
 * Same `q` API as the SQLite driver: the app writes SQLite-style SQL with `?`
 * placeholders and this turns it into Postgres SQL:
 *   ?            -> $1, $2 …
 *   IS NOT ?     -> IS DISTINCT FROM $n   (null-safe "not equal")
 *   INSERT …     -> INSERT … RETURNING id (so q.run() can return the new id)
 * Tables live in their own schema (slotly_app); the connection's role has it as
 * its search_path, so queries use plain table names. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';

const NO_ID_TABLES = new Set(['supabase_state']);
const cache = new Map();

/** SQLite-style SQL -> Postgres SQL (placeholders outside quotes only). */
export function translate(sql) {
  const hit = cache.get(sql);
  if (hit) return hit;
  let out = '', n = 0, quote = null;
  const src = sql.replace(/\bIS\s+NOT\s+\?/gi, 'IS DISTINCT FROM ?');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote) { out += ch; if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    out += ch === '?' ? `$${++n}` : ch;
  }
  const m = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(out);
  if (m && !NO_ID_TABLES.has(m[1].toLowerCase()) && !/\bRETURNING\b/i.test(out)) out += ' RETURNING id';
  cache.set(sql, out);
  return out;
}

const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

/** Connection backends: node-postgres (production) or PGlite (local tests). */
async function nodePostgres(url) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));   // bigint (COUNT, SUM)
  pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // numeric
  // Supabase's pooler presents its own CA; keep TLS but don't pin the chain
  const u = new URL(url);
  u.searchParams.delete('sslmode');
  u.searchParams.delete('supa');
  const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
  const pool = new pg.Pool({
    connectionString: u.toString(),
    ssl: local ? false : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX) || 5,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 10000,
  });
  pool.on('error', (e) => console.error('[db] idle client error:', e.message));
  try { const { attachDatabasePool } = await import('@vercel/functions'); attachDatabasePool(pool); } catch { /* not on Vercel */ }
  return {
    query: (text, params, client) => (client || pool).query(text, params),
    connect: async () => {
      const c = await pool.connect();
      return { client: c, release: () => c.release() };
    },
  };
}

async function pglite(dir) {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite(dir);
  await db.exec('CREATE SCHEMA IF NOT EXISTS slotly_app; SET search_path TO slotly_app;');
  // one connection: a transaction must not interleave with other requests
  let chain = Promise.resolve();
  const norm = (r) => ({ rows: r.rows, rowCount: r.affectedRows ?? r.rows.length });
  return {
    query: async (text, params, client) => {
      if (client) return norm(await db.query(text, params));
      const prev = chain; let done;
      chain = new Promise((res) => { done = res; });
      await prev;
      try { return norm(await db.query(text, params)); } finally { done(); }
    },
    connect: async () => {
      const prev = chain; let done;
      chain = new Promise((res) => { done = res; });
      await prev;
      return { client: db, release: done };
    },
    exec: (sql) => db.exec(sql),
  };
}

export async function createPgDriver() {
  const url = process.env.DATABASE_URL;
  const backend = process.env.PGLITE_DIR ? await pglite(process.env.PGLITE_DIR) : await nodePostgres(url);
  if (process.env.PGLITE_DIR) await backend.exec(readFileSync(new URL('./pg-schema.sql', import.meta.url), 'utf8'));

  const als = new AsyncLocalStorage();
  const exec = async (sql, params) => backend.query(translate(sql), params.map(clean), als.getStore());

  return {
    dialect: 'postgres',
    get: async (sql, ...p) => (await exec(sql, p)).rows[0],
    all: async (sql, ...p) => (await exec(sql, p)).rows,
    run: async (sql, ...p) => {
      const r = await exec(sql, p);
      return { changes: r.rowCount ?? 0, id: r.rows?.[0]?.id ?? null };
    },
    tx: async (fn) => {
      if (als.getStore()) return fn(); // already inside a transaction
      const { client, release } = await backend.connect();
      try {
        await backend.query('BEGIN', [], client);
        const out = await als.run(client, fn);
        await backend.query('COMMIT', [], client);
        return out;
      } catch (e) {
        await backend.query('ROLLBACK', [], client).catch(() => {});
        throw e;
      } finally { release(); }
    },
    /** Serialise transactions that share a key (e.g. bookings of one host). Only inside q.tx(). */
    lock: async (key) => { if (als.getStore()) await exec('SELECT pg_advisory_xact_lock(?)', [Number(key) || 0]); },
  };
}
