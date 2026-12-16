/* Sends Slotly's login data to Supabase.
 *
 * Slotly's own login stays in charge: nothing here can block or slow down a
 * sign-up or login. Each event is saved locally first (supabase_outbox) and
 * uploaded in the background, so if Supabase is unreachable or paused nothing
 * is lost; it is retried with backoff.
 *
 * What Supabase receives (via the `slotly-auth` Edge Function):
 *  - every account, in Authentication > Users (+ the `profiles` table),
 *    with the same password once the person signs up or logs in;
 *  - every sign-up, login and failed login, in the `login_events` table;
 *  - event types, bookings and workflow messages, in the `event_types`,
 *    `bookings` and `messages` tables (SQLite triggers queue every change).
 *    The cloud app (Postgres) skips that copy: its tables are already in
 *    Supabase, in the `slotly_app` schema.
 * Passwords are only ever sent over HTTPS to Supabase Auth (which hashes them);
 * they are never written to disk here. */
import { randomUUID } from 'node:crypto';
import { q, sqliteDb, dialect } from './db.js';
import { background } from './bg.js';

const BASE = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SECRET = (process.env.SUPABASE_FUNCTION_SECRET || '').trim();
const FN_URL = `${BASE}/functions/v1/slotly-auth`;
const MAX_ATTEMPTS = 15;

export const supabaseEnabled = () => !!(BASE && SECRET);

class SyncError extends Error {
  constructor(message, { status = 0, code = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    // network errors, outages, paused projects and setup mistakes are worth retrying
    this.retry = !status || status >= 500 || [401, 403, 404, 408, 429].includes(status);
  }
}

async function callFn(action, payload = {}, timeoutMs = 10000) {
  let res;
  try {
    res = await fetch(FN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-slotly-secret': SECRET },
      body: JSON.stringify({ action, ...payload }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new SyncError(`Supabase unreachable: ${e.cause?.code || e.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SyncError(data.message || data.error || `HTTP ${res.status}`, { status: res.status, code: data.error });
  return data;
}

const nowIso = () => new Date().toISOString();
const userPayload = (u) => ({
  slotly_id: u.id, supabase_id: u.supabase_id || null, email: u.email, name: u.name, username: u.username, timezone: u.timezone,
});
const clientIp = (req) => (req?.ip || req?.socket?.remoteAddress || '').replace(/^::ffff:/, '') || null;

/* ---------- local outbox ---------- */
async function enqueue(kind, payload) {
  const json = JSON.stringify(payload);
  if (kind === 'user' && await q.get(`SELECT 1 FROM supabase_outbox WHERE kind = 'user' AND status = 'pending' AND payload = ?`, json)) return;
  await q.run('INSERT INTO supabase_outbox (kind, payload, next_attempt_at) VALUES (?, ?, ?)', kind, json, nowIso());
}

async function enqueueEvent(event, { user = null, email = null, success = true, reason = null, req = null }) {
  await enqueue('event', {
    uid: randomUUID(), event, success, reason,
    email: (user?.email || email || '').toLowerCase() || null,
    slotly_user_id: user?.id ?? null,
    supabase_id: user?.supabase_id || null,
    ip: clientIp(req),
    user_agent: req?.headers?.['user-agent'] || null,
    at: nowIso(),
  });
}

const markDone = async (row) => q.run('DELETE FROM supabase_outbox WHERE id = ?', row.id);
async function markFailed(row, err) {
  const attempts = row.attempts + 1;
  const giveUp = !err.retry || attempts >= MAX_ATTEMPTS;
  const waitMin = Math.min(2 ** attempts, 360); // 2, 4, 8 … minutes, at most 6 hours
  await q.run(`UPDATE supabase_outbox SET attempts = ?, last_error = ?, status = ?, next_attempt_at = ? WHERE id = ?`,
    attempts, String(err.message).slice(0, 300), giveUp ? 'failed' : 'pending',
    new Date(Date.now() + waitMin * 60000).toISOString(), row.id);
}

/** Create/update the person's Supabase account. With `password`, also set it there
 *  (only when it changed since the last successful sync). */
async function syncUser(userId, password) {
  const u = await q.get('SELECT * FROM users WHERE id = ?', userId);
  if (!u) return null;
  const sendPw = !!password && u.supabase_pw_hash !== u.password_hash;
  const r = await callFn('upsert_user', { user: userPayload(u), ...(sendPw ? { password } : {}) });
  await q.run(`UPDATE users SET supabase_id = ?, supabase_synced_at = ?, supabase_pw_hash = ? WHERE id = ?`,
    r.supabase_id, nowIso(), sendPw && r.password_synced ? u.password_hash : u.supabase_pw_hash, u.id);
  return await q.get('SELECT * FROM users WHERE id = ?', userId);
}

/* ---------- app data: event types, bookings, messages ---------- */
const BATCH = 500;
const toIso = (v) => (!v ? null : /(Z|[+-]\d\d:?\d\d)$/i.test(v) ? v : `${String(v).replace(' ', 'T')}Z`);
const inList = (ids) => ids.map(() => '?').join(',');
// local table -> Supabase table, how to read rows, and how to shape them
const ROW_TABLES = {
  event_types: {
    remote: 'event_types',
    load: (ids) => q.all('SELECT * FROM event_types WHERE id IN (' + inList(ids) + ')', ...ids),
    map: (e) => ({
      slotly_id: e.id, slotly_user_id: e.user_id, name: e.name, slug: e.slug, description: e.description,
      duration_minutes: e.duration, kind: e.kind, max_invitees: e.max_invitees, location_type: e.location_type,
      location_value: e.location_value, color: e.color, active: !!e.active, created_at: toIso(e.created_at),
    }),
  },
  bookings: {
    remote: 'bookings',
    load: (ids) => q.all('SELECT b.*, et.name AS event_name FROM bookings b LEFT JOIN event_types et ON et.id = b.event_type_id ' +
                         'WHERE b.id IN (' + inList(ids) + ')', ...ids),
    map: (b) => ({
      slotly_id: b.id, slotly_user_id: b.user_id, event_type_slotly_id: b.event_type_id, event_name: b.event_name,
      invitee_name: b.invitee_name, invitee_email: b.invitee_email, invitee_phone: b.invitee_phone,
      invitee_timezone: b.invitee_timezone, notes: b.notes, start_at: toIso(b.start_utc), end_at: toIso(b.end_utc),
      status: b.status, cancel_reason: b.cancel_reason, cancelled_by: b.cancelled_by, created_at: toIso(b.created_at),
      previous_start_at: toIso(b.previous_start_utc), rescheduled_at: toIso(b.rescheduled_at),
      reschedule_count: b.reschedule_count || 0, rescheduled_by: b.rescheduled_by || null, reschedule_reason: b.reschedule_reason || null,
      answers: (() => { try { return JSON.parse(b.answers || '[]'); } catch { return []; } })(),
    }),
  },
  scheduled_messages: {
    remote: 'messages',
    load: (ids) => q.all('SELECT m.*, w.name AS workflow_name FROM scheduled_messages m LEFT JOIN workflows w ON w.id = m.workflow_id ' +
                         'WHERE m.id IN (' + inList(ids) + ')', ...ids),
    map: (m) => ({
      slotly_id: m.id, slotly_user_id: m.user_id, booking_slotly_id: m.booking_id, workflow_name: m.workflow_name,
      channel: m.channel, recipient: m.recipient_address, status: m.status, delivery_status: m.delivery_status,
      scheduled_for: toIso(m.send_at), sent_at: toIso(m.sent_at), error: m.error,
      preview: m.preview ? String(m.preview).slice(0, 4000) : null, created_at: toIso(m.created_at),
    }),
  },
};
const LOCAL_BY_REMOTE = Object.fromEntries(Object.entries(ROW_TABLES).map(([local, t]) => [t.remote, local]));

/** SQLite triggers put every insert/update/delete of these tables into the outbox. */
function setRowTriggers(on) {
  const db = sqliteDb;
  for (const [local, t] of Object.entries(ROW_TABLES)) {
    for (const op of ['insert', 'update', 'delete']) {
      const name = 'sb_' + local + '_' + op;
      if (!on) { db.exec('DROP TRIGGER IF EXISTS ' + name); continue; }
      const ref = op === 'delete' ? 'OLD' : 'NEW';
      db.exec('CREATE TRIGGER IF NOT EXISTS ' + name + ' AFTER ' + op.toUpperCase() + ' ON ' + local + ' BEGIN ' +
        "INSERT INTO supabase_outbox (kind, payload, next_attempt_at) " +
        "VALUES ('row', json_object('table', '" + t.remote + "', 'id', " + ref + ".id), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;");
    }
  }
}

/** First connection: queue everything that already exists. */
async function backfillRowsOnce() {
  if (await q.get("SELECT 1 FROM supabase_state WHERE key = 'rows_backfilled'")) return;
  await q.tx(async () => {
    for (const [local, t] of Object.entries(ROW_TABLES)) {
      await q.run("INSERT INTO supabase_outbox (kind, payload, next_attempt_at) SELECT 'row', json_object('table', ?, 'id', id), ? FROM " + local,
        t.remote, nowIso());
    }
    await q.run("INSERT INTO supabase_state (key, value) VALUES ('rows_backfilled', ?)", nowIso());
  });
}

async function flushRows(rows) {
  const byTable = new Map();
  for (const r of rows) {
    const { table, id } = JSON.parse(r.payload);
    if (!byTable.has(table)) byTable.set(table, { outbox: [], ids: new Set() });
    byTable.get(table).outbox.push(r);
    byTable.get(table).ids.add(id);
  }
  for (const [remote, { outbox, ids }] of byTable) {
    const t = ROW_TABLES[LOCAL_BY_REMOTE[remote]];
    if (!t) { for (const r of outbox) await markDone(r); continue; }
    try {
      const idList = [...ids];
      const found = await t.load(idList);
      const present = new Set(found.map((x) => x.id));
      await callFn('sync_rows', { table: remote, rows: found.map(t.map), deletes: idList.filter((id) => !present.has(id)) });
      for (const r of outbox) await markDone(r);
    } catch (e) {
      for (const r of outbox) await markFailed(r, e);
      if (!e.status) return false; // unreachable
    }
  }
  return true;
}

let flushing = false, again = false;
/** Upload whatever is waiting in the outbox. Safe to call any time. */
export async function flushOutbox() {
  if (!supabaseEnabled()) return;
  if (flushing) { again = true; return; }
  flushing = true;
  try {
    let more;
    do { again = false; more = await flushOnce(); } while (again || more);
  } finally { flushing = false; }
}

async function flushOnce() {
  const due = await q.all("SELECT * FROM supabase_outbox WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY id LIMIT " + BATCH, nowIso());
  if (!due.length) return false;
  // accounts first, so the rows and events that follow can be linked to them
  for (const row of due.filter((r) => r.kind === 'user')) {
    try { await syncUser(JSON.parse(row.payload).user_id); await markDone(row); }
    catch (e) { await markFailed(row, e); if (!e.status) return false; } // unreachable: try again later
  }
  if (!(await flushRows(due.filter((r) => r.kind === 'row')))) return false;
  const events = due.filter((r) => r.kind === 'event');
  if (events.length) {
    try {
      await callFn('log_events', { events: events.map((r) => JSON.parse(r.payload)) });
      for (const r of events) await markDone(r);
    } catch (e) { for (const r of events) await markFailed(r, e); return false; }
  }
  return due.length === BATCH; // more may be waiting
}


/* ---------- hooks called by the auth routes ---------- */
export async function onSignup(user, password, req, { method = null } = {}) {
  if (!supabaseEnabled()) return;
  await enqueueEvent('signup', { user, req, reason: method });
  background(async () => {
    try { await syncUser(user.id, password); }
    catch (e) { await enqueue('user', { user_id: user.id }); throw e; } // the account appears later; password syncs at next login
    finally { await flushOutbox(); }
  }, 'supabase');
}

/** `password` is null for a login with a phone code (Supabase already recorded that sign-in itself). */
export async function onLogin(user, password, req, { method = null } = {}) {
  if (!supabaseEnabled()) return;
  await enqueueEvent('login', { user, req, reason: method });
  background(async () => {
    try {
      let u = user;
      if (!u.supabase_id || (password && u.supabase_pw_hash !== u.password_hash)) u = await syncUser(user.id, password);
      // a real Supabase sign-in, so "Last signed in" in Authentication > Users is correct
      if (password && u?.supabase_id && u.supabase_pw_hash === u.password_hash) await callFn('sign_in', { email: u.email, password });
    } catch (e) {
      if (!user.supabase_id) await enqueue('user', { user_id: user.id });
      throw e;
    } finally { await flushOutbox(); }
  }, 'supabase');
}

export async function onLoginFailed(email, reason, req) {
  if (!supabaseEnabled()) return;
  await enqueueEvent('login_failed', { email: String(email || '').trim().toLowerCase().slice(0, 320) || null, success: false, reason, req });
  background(flushOutbox, 'supabase');
}

/** Name, URL or timezone changed in Slotly. */
export async function onProfileChanged(userId) {
  if (!supabaseEnabled()) return;
  await enqueue('user', { user_id: userId });
  background(flushOutbox, 'supabase');
}

/* ---------- status + startup ---------- */
/** What a signed-in person may see: whether sync is on and whether their own account is in Supabase. */
export function supabaseStatus(user) {
  if (!supabaseEnabled()) return { enabled: false };
  return { enabled: true, account_synced: !!user.supabase_id, synced_at: user.supabase_synced_at || null };
}

/** Totals for the server log. */
async function outboxSummary() {
  const c = await q.get(`SELECT SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed FROM supabase_outbox`);
  const u = await q.get('SELECT COUNT(*) AS total, SUM(CASE WHEN supabase_id IS NOT NULL THEN 1 ELSE 0 END) AS synced FROM users');
  return `${u.synced || 0}/${u.total} accounts in Supabase, ${c.pending || 0} uploads waiting, ${c.failed || 0} failed`;
}

/** Accounts made before Supabase was connected (or whose first upload failed for good) get queued. */
async function queueUnsyncedUsers() {
  for (const u of await q.all('SELECT id FROM users WHERE supabase_id IS NULL')) await enqueue('user', { user_id: u.id });
}

/** Local server: mirror rows with SQLite triggers and upload every 30 seconds. */
export async function startSupabaseSync() {
  if (dialect === 'sqlite') setRowTriggers(supabaseEnabled()); // nothing is queued while Supabase is off
  if (!supabaseEnabled()) return;
  if (dialect === 'sqlite') await backfillRowsOnce();
  await queueUnsyncedUsers();
  background(flushOutbox, 'supabase');
  setInterval(() => background(flushOutbox, 'supabase'), 30000).unref();
  console.log(`[supabase] sending login data to ${BASE} (${await outboxSummary()})`);
}

/** Cloud app: called by the cron job. Retries uploads that are due. */
export async function supabaseCronTick() {
  if (!supabaseEnabled()) return { enabled: false };
  await queueUnsyncedUsers();
  await flushOutbox();
  return { enabled: true, status: await outboxSummary() };
}
