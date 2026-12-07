import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.DB_PATH || join(root, 'data', 'slotly.db');
mkdirSync(dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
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

export const newStepId = () => randomUUID().slice(0, 8);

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

const clean = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);

export const q = {
  get: (sql, ...p) => db.prepare(sql).get(...p.map(clean)),
  all: (sql, ...p) => db.prepare(sql).all(...p.map(clean)),
  run: (sql, ...p) => {
    const r = db.prepare(sql).run(...p.map(clean));
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  },
  tx: (fn) => {
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  },
};
