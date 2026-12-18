/* SQLite driver for the local app (data/slotly.db). Creates/upgrades the tables on start. */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { newStepId } from './ids.js';

export function createSqliteDriver() {
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.DB_PATH || join(root, 'data', 'slotly.db');
mkdirSync(dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  phone TEXT,
  welcome_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS availability (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL,          -- 0 = Sunday ... 6 = Saturday
  start_time TEXT NOT NULL,          -- 'HH:MM' in user's timezone
  end_time TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS event_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  duration INTEGER NOT NULL DEFAULT 30,
  kind TEXT NOT NULL DEFAULT 'one_on_one',   -- one_on_one | group
  max_invitees INTEGER NOT NULL DEFAULT 1,
  location_type TEXT NOT NULL DEFAULT 'google_meet',
  location_value TEXT,
  color TEXT NOT NULL DEFAULT '#8247f5',
  buffer_before INTEGER NOT NULL DEFAULT 0,
  buffer_after INTEGER NOT NULL DEFAULT 0,
  min_notice_minutes INTEGER NOT NULL DEFAULT 240,
  max_days_ahead INTEGER NOT NULL DEFAULT 60,
  slot_interval INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, slug)
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type_id INTEGER NOT NULL REFERENCES event_types(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_name TEXT NOT NULL,
  invitee_email TEXT NOT NULL,
  invitee_phone TEXT,
  invitee_timezone TEXT,
  notes TEXT,
  start_utc TEXT NOT NULL,
  end_utc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed',  -- confirmed | cancelled
  cancel_token TEXT NOT NULL UNIQUE,
  cancel_reason TEXT,
  cancelled_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bookings_user_start ON bookings(user_id, start_utc);

CREATE TABLE IF NOT EXISTS single_use_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  event_type_id INTEGER NOT NULL REFERENCES event_types(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workflows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  trigger TEXT NOT NULL,             -- on_booking | before_event | after_event | on_cancel
  offset_minutes INTEGER NOT NULL DEFAULT 0,
  channel TEXT NOT NULL,             -- email | whatsapp
  recipient TEXT NOT NULL DEFAULT 'invitee',  -- invitee | host
  apply_all INTEGER NOT NULL DEFAULT 1,
  event_type_ids TEXT NOT NULL DEFAULT '[]',
  email_subject TEXT,
  email_body TEXT,
  wa_mode TEXT NOT NULL DEFAULT 'template',   -- template | text
  wa_template_name TEXT,
  wa_template_lang TEXT DEFAULT 'en_US',
  wa_params TEXT NOT NULL DEFAULT '[]',
  wa_text TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scheduled_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workflow_id INTEGER REFERENCES workflows(id) ON DELETE SET NULL,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  recipient_address TEXT,
  send_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | sending | sent | simulated | failed | cancelled | skipped
  error TEXT,
  preview TEXT,
  provider_id TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sched_due ON scheduled_messages(status, send_at);

CREATE TABLE IF NOT EXISTS integrations (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  smtp_host TEXT, smtp_port INTEGER, smtp_secure INTEGER DEFAULT 0,
  smtp_user TEXT, smtp_pass TEXT, smtp_from TEXT,
  wa_phone_number_id TEXT, wa_access_token TEXT, wa_api_version TEXT, wa_business_account_id TEXT
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS whatsapp_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  phone_number_id TEXT NOT NULL,
  waba_id TEXT,
  access_token TEXT NOT NULL,
  api_version TEXT NOT NULL DEFAULT 'v21.0',
  display_phone TEXT,
  verified_name TEXT,
  quality_rating TEXT,
  status TEXT NOT NULL DEFAULT 'unverified',   -- connected | error | unverified
  status_message TEXT,
  templates_json TEXT NOT NULL DEFAULT '[]',
  templates_synced_at TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS email_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'custom',     -- zoho_mail | zeptomail | gmail | outlook | custom
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 465,
  secure INTEGER NOT NULL DEFAULT 1,
  username TEXT NOT NULL,
  password TEXT NOT NULL,
  from_name TEXT,
  from_email TEXT NOT NULL,
  reply_to TEXT,
  status TEXT NOT NULL DEFAULT 'unverified',
  status_message TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Payment gateways a host connects (Razorpay, Stripe, PayPal, Cashfree, PhonePe). Keys stay on this server.
db.exec(`
CREATE TABLE IF NOT EXISTS payment_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  provider TEXT NOT NULL,                 -- razorpay | stripe | paypal | cashfree | phonepe
  mode TEXT NOT NULL DEFAULT 'test',      -- test | live
  credentials TEXT NOT NULL DEFAULT '{}', -- JSON of the provider's keys
  currency TEXT NOT NULL DEFAULT 'INR',
  account_name TEXT,
  status TEXT NOT NULL DEFAULT 'unverified',
  status_message TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// --- lightweight migrations for columns added after the first release ---
function addColumn(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('event_types', 'availability_mode', `TEXT NOT NULL DEFAULT 'default'`); // default | custom
addColumn('event_types', 'weekly_hours', `TEXT NOT NULL DEFAULT '[]'`);            // [{weekday,start_time,end_time}]
addColumn('event_types', 'date_overrides', `TEXT NOT NULL DEFAULT '[]'`);          // [{date:'YYYY-MM-DD', ranges:[{start_time,end_time}]}]
addColumn('event_types', 'date_range_start', 'TEXT');                               // 'YYYY-MM-DD' or null
addColumn('event_types', 'date_range_end', 'TEXT');
addColumn('workflows', 'wa_account_id', 'INTEGER');
addColumn('workflows', 'email_account_id', 'INTEGER');

// Move credentials saved in the old single "integrations" row into the new account tables.
for (const r of db.prepare('SELECT * FROM integrations').all()) {
  if (r.smtp_host && !db.prepare('SELECT 1 FROM email_accounts WHERE user_id = ?').get(r.user_id)) {
    db.prepare(`INSERT INTO email_accounts (user_id, label, provider, host, port, secure, username, password, from_email, is_default)
                VALUES (?, 'My SMTP', 'custom', ?, ?, ?, ?, ?, ?, 1)`)
      .run(r.user_id, r.smtp_host, r.smtp_port || 587, r.smtp_secure || 0, r.smtp_user || '', r.smtp_pass || '', r.smtp_from || r.smtp_user || '');
  }
  if (r.wa_phone_number_id && r.wa_access_token && !db.prepare('SELECT 1 FROM whatsapp_accounts WHERE user_id = ?').get(r.user_id)) {
    db.prepare(`INSERT INTO whatsapp_accounts (user_id, label, phone_number_id, waba_id, access_token, api_version, is_default)
                VALUES (?, 'My WhatsApp', ?, ?, ?, ?, 1)`)
      .run(r.user_id, r.wa_phone_number_id, r.wa_business_account_id, r.wa_access_token, r.wa_api_version || 'v21.0');
  }
  db.prepare('DELETE FROM integrations WHERE user_id = ?').run(r.user_id);
}

/* ---------- Multi-step workflows (trigger → actions) ---------- */
db.exec(`
CREATE TABLE IF NOT EXISTS workflow_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',  -- scheduled | waiting | running | completed | stopped | cancelled | failed
  next_step_id TEXT,
  next_run_at TEXT,
  log TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_due ON workflow_runs(status, next_run_at);
CREATE INDEX IF NOT EXISTS idx_runs_booking ON workflow_runs(booking_id);
`);
addColumn('workflows', 'triggers', 'TEXT');   // [{type, offset_minutes}]
addColumn('workflows', 'steps', 'TEXT');      // [{id, type, config}]
addColumn('scheduled_messages', 'run_id', 'INTEGER');
addColumn('scheduled_messages', 'step_config', 'TEXT');
addColumn('scheduled_messages', 'delivery_status', 'TEXT');   // from WhatsApp webhook: sent | delivered | read | failed
addColumn('scheduled_messages', 'delivery_updated_at', 'TEXT');
addColumn('whatsapp_accounts', 'source', `TEXT NOT NULL DEFAULT 'manual'`); // manual | embedded_signup

/* ---------- Supabase login-data sync (server/supabase.js) ---------- */
addColumn('users', 'supabase_id', 'TEXT');         // id in Supabase Authentication > Users
addColumn('users', 'supabase_pw_hash', 'TEXT');    // local password_hash at the last password sync (detects changes)
addColumn('users', 'supabase_synced_at', 'TEXT');
db.exec(`
CREATE TABLE IF NOT EXISTS supabase_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                       -- user | event | row
  payload TEXT NOT NULL,                    -- never contains passwords
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_outbox_due ON supabase_outbox(status, next_attempt_at);
CREATE TABLE IF NOT EXISTS supabase_state (key TEXT PRIMARY KEY, value TEXT);
`);

/** Convert a single-action workflow (first release) into trigger + steps. */
function legacyToFlow(w) {
  const params = (() => { try { return JSON.parse(w.wa_params || '[]'); } catch { return []; } })();
  const step = w.channel === 'email'
    ? { id: newStepId(), type: 'send_email', config: { recipient: w.recipient || 'invitee', account_id: w.email_account_id || null, subject: w.email_subject || '', body: w.email_body || '' } }
    : { id: newStepId(), type: 'send_whatsapp', config: {
        recipient: w.recipient || 'invitee', account_id: w.wa_account_id || null, mode: w.wa_mode || 'template',
        template_name: w.wa_template_name || '', template_lang: w.wa_template_lang || 'en_US', params, header_params: [], text: w.wa_text || '' } };
  return { triggers: [{ type: w.trigger, offset_minutes: w.offset_minutes || 0 }], steps: [step] };
}

for (const w of db.prepare('SELECT * FROM workflows WHERE triggers IS NULL OR steps IS NULL').all()) {
  const flow = legacyToFlow(w);
  db.prepare('UPDATE workflows SET triggers = ?, steps = ? WHERE id = ?').run(JSON.stringify(flow.triggers), JSON.stringify(flow.steps), w.id);
  // Pending reminders from the old engine become scheduled runs of the new engine.
  for (const m of db.prepare(`SELECT * FROM scheduled_messages WHERE workflow_id = ? AND status = 'pending' AND run_id IS NULL`).all(w.id)) {
    db.prepare(`INSERT INTO workflow_runs (workflow_id, booking_id, user_id, trigger_type, status, next_step_id, next_run_at)
                VALUES (?, ?, ?, ?, 'scheduled', ?, ?)`).run(w.id, m.booking_id, m.user_id, w.trigger, flow.steps[0].id, m.send_at);
    db.prepare('DELETE FROM scheduled_messages WHERE id = ?').run(m.id);
  }
}

/* ---------- Rescheduling ---------- */
addColumn('bookings', 'previous_start_utc', 'TEXT');                   // start time before the latest reschedule
addColumn('bookings', 'rescheduled_at', 'TEXT');
addColumn('bookings', 'reschedule_count', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'rescheduled_by', 'TEXT');                       // invitee | host
addColumn('bookings', 'reschedule_reason', 'TEXT');

/* ---------- Booking form: questions per event, answers per booking (server/forms.js) ---------- */
addColumn('event_types', 'booking_form', 'TEXT');   // JSON [{id,type,label,required,options,...}]; NULL = default form
addColumn('bookings', 'answers', 'TEXT');           // JSON [{id,label,type,value}]
addColumn('event_types', 'redirect_url', 'TEXT');  // optional: send invitees here after they book
addColumn('users', 'email_confirmed', 'INTEGER'); // NULL never asked, 0 waiting for the link, 1 confirmed
addColumn('users', 'login_phone', 'TEXT');        // verified phone (E.164) for phone sign-up / login
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_login_phone ON users(login_phone)');
// "Forgot password?" links (only a hash of the token is stored)
db.exec(`
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(user_id);

CREATE TABLE IF NOT EXISTS email_confirmations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_confirmations_user ON email_confirmations(user_id);
`);

/* ---------- Triggers: Event booked / Meeting cancelled / Meeting rescheduled ----------
 * Each trigger now says which event types it is for ({all_events, event_type_ids}).
 * The old "Before event starts" / "After event ends" triggers become
 * "Event booked" + a first "Wait until" step with the same timing. */
const TIME_TRIGGERS = ['before_event', 'after_event'];
const asAmount = (min) => (min && min % 1440 === 0 ? [min / 1440, 'days'] : min && min % 60 === 0 ? [min / 60, 'hours'] : [min || 0, 'minutes']);
const waitStepFor = (t) => {
  const [amount, unit] = asAmount(t.offset_minutes || 0);
  return t.type === 'before_event'
    ? { id: newStepId(), type: 'wait_before', config: { anchor: 'event_start', amount, unit, if_passed: 'stop' } } // old behaviour: skipped if booked too late
    : { id: newStepId(), type: 'wait_after', config: { anchor: 'event_end', amount, unit, if_passed: 'continue' } };
};
const legacyTriggerName = (t) => `${asAmount(t.offset_minutes || 0).join(' ')} ${t.type === 'before_event' ? 'before' : 'after'}`;

for (const w of db.prepare('SELECT * FROM workflows').all()) {
  const triggers = (() => { try { return JSON.parse(w.triggers || '[]'); } catch { return []; } })();
  const steps = (() => { try { return JSON.parse(w.steps || '[]'); } catch { return []; } })();
  if (triggers.length && triggers.every((t) => !TIME_TRIGGERS.includes(t.type) && typeof t.all_events === 'boolean')) continue;

  const ids = (() => { try { return JSON.parse(w.event_type_ids || '[]'); } catch { return []; } })();
  const scope = { all_events: !!w.apply_all, event_type_ids: w.apply_all ? [] : ids };
  const plain = triggers.filter((t) => !TIME_TRIGGERS.includes(t.type)).map((t) => ({ type: t.type, ...scope }));
  const timed = triggers.filter((t) => TIME_TRIGGERS.includes(t.type));
  const booked = { type: 'on_booking', ...scope, apply_to_existing: true };
  const variants = [];
  if (!timed.length) variants.push({ triggers: plain.length ? plain : [{ type: 'on_booking', ...scope }], steps });
  else if (!plain.length && timed.length === 1) variants.push({ triggers: [booked], steps: [waitStepFor(timed[0]), ...steps] });
  else {
    // mixed / several timed triggers: one workflow each (the first keeps this workflow's id and step ids)
    if (plain.length) variants.push({ triggers: plain, steps });
    timed.forEach((t, i) => {
      const own = !plain.length && i === 0;
      const copy = own ? steps : steps.map((s) => ({ ...s, id: newStepId(), config: JSON.parse(JSON.stringify(s.config || {})) }));
      variants.push({ triggers: [booked], steps: [waitStepFor(t), ...copy], suffix: own ? '' : ` (${legacyTriggerName(t)})` });
    });
  }
  variants.forEach((v, i) => {
    if (i === 0) {
      db.prepare(`UPDATE workflows SET triggers = ?, steps = ?, trigger = ?, apply_all = 1, event_type_ids = '[]' WHERE id = ?`)
        .run(JSON.stringify(v.triggers), JSON.stringify(v.steps), v.triggers[0].type, w.id);
    } else {
      db.prepare(`INSERT INTO workflows (user_id, name, trigger, channel, triggers, steps, apply_all, event_type_ids, active)
                  VALUES (?, ?, ?, ?, ?, ?, 1, '[]', ?)`)
        .run(w.user_id, `${w.name}${v.suffix || ''}`.slice(0, 120), v.triggers[0].type, w.channel, JSON.stringify(v.triggers), JSON.stringify(v.steps), w.active);
    }
  });
}

/* ---------- Timing steps ----------
 * "Wait until X before/after the event" is now two actions, "Before event" and "After event";
 * "Wait until" itself now means a clock time (9:00 AM on the meeting day…). Step ids stay the same,
 * so runs that are waiting keep their place. */
for (const w of db.prepare('SELECT id, steps FROM workflows').all()) {
  let steps;
  try { steps = JSON.parse(w.steps || '[]'); } catch { continue; }
  let changed = false;
  const next = steps.map((st) => {
    const c = st?.config || {};
    if (st?.type !== 'wait_until' || c.time || !(c.direction || c.anchor)) return st;
    changed = true;
    const after = c.direction === 'after';
    return {
      ...st, type: after ? 'wait_after' : 'wait_before',
      config: { amount: Number(c.amount) || 0, unit: c.unit || 'hours', anchor: c.anchor || (after ? 'event_end' : 'event_start'), if_passed: c.if_passed === 'stop' ? 'stop' : 'continue' },
    };
  });
  if (changed) db.prepare('UPDATE workflows SET steps = ? WHERE id = ?').run(JSON.stringify(next), w.id);
}

const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

// Async like the Postgres driver. A transaction's callback must only await q calls:
// those resolve at once here, so no other request can run in the middle of it.
let inTx = false;
return {
  dialect: 'sqlite',
  db,
  get: async (sql, ...p) => db.prepare(sql).get(...p.map(clean)),
  all: async (sql, ...p) => db.prepare(sql).all(...p.map(clean)),
  run: async (sql, ...p) => {
    const r = db.prepare(sql).run(...p.map(clean));
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  },
  tx: async (fn) => {
    if (inTx) return fn();
    db.exec('BEGIN');
    inTx = true;
    try {
      const out = await fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    } finally { inTx = false; }
  },
  lock: async () => {}, // one writer at a time already
};
}
