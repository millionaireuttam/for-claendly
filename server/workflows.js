import { q, newStepId } from './db.js';
import { fmt } from './tz.js';
import { resolveSmtp, resolveWa, sendEmail, sendWhatsApp } from './notify.js';

/* =====================================================================
 * Workflow engine
 *  - A workflow = one or more TRIGGERS + an ordered list of STEPS.
 *  - When a trigger fires for a booking, a "run" is created
 *    (immediately, or scheduled for e.g. "24h before the event").
 *  - The scheduler executes each run's steps in order. Delay / Wait-until
 *    steps park the run until a later time; a Condition that fails stops it.
 *  - Runs for a booking that gets cancelled are cancelled too
 *    (except runs started by the "Event cancelled" trigger).
 * ===================================================================== */

export const APP_URL = () => (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');

export const TRIGGER_TYPES = ['on_booking', 'before_event', 'after_event', 'on_cancel'];
export const STEP_TYPES = ['send_whatsapp', 'send_email', 'delay', 'wait_until', 'condition', 'webhook'];
const TIME_TRIGGERS = ['before_event', 'after_event'];
const UNIT_MS = { minutes: 60000, hours: 3600000, days: 86400000 };

export const LOCATION_LABELS = {
  google_meet: 'Google Meet', zoom: 'Zoom', phone: 'Phone call', in_person: 'In person', custom: 'Web conference',
};

export function locationText(et) {
  const label = LOCATION_LABELS[et.location_type] || 'Online';
  return et.location_value ? `${label}: ${et.location_value}` : label;
}

const J = (s, d = []) => { try { return JSON.parse(s ?? '') ?? d; } catch { return d; } };

export const parseWorkflow = (w) => w && {
  ...w,
  active: !!w.active,
  apply_all: !!w.apply_all,
  event_type_ids: J(w.event_type_ids),
  triggers: J(w.triggers),
  steps: J(w.steps),
};

export function buildVars(booking, et, host, recipient = 'invitee') {
  const tz = recipient === 'host' ? host.timezone : booking.invitee_timezone || host.timezone;
  return {
    invitee_name: booking.invitee_name,
    invitee_first_name: booking.invitee_name.split(' ')[0],
    invitee_email: booking.invitee_email,
    invitee_phone: booking.invitee_phone || '',
    event_name: et.name,
    event_duration: `${et.duration} min`,
    event_date: fmt(booking.start_utc, tz, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    event_time: fmt(booking.start_utc, tz, { hour: 'numeric', minute: '2-digit' }),
    event_end_time: fmt(booking.end_utc, tz, { hour: 'numeric', minute: '2-digit' }),
    timezone: tz,
    location: locationText(et),
    host_name: host.name,
    host_email: host.email,
    notes: booking.notes || '',
    cancel_link: `${APP_URL()}/booking/${booking.cancel_token}`,
    booking_page: `${APP_URL()}/${host.username}/${et.slug}`,
  };
}

export const render = (tpl, vars) => String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in vars ? vars[k] : m));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function emailHtml(text) {
  const body = esc(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>');
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#0a2540;max-width:560px">${body}</div>`;
}

const appliesTo = (w, eventTypeId) => w.apply_all || w.event_type_ids.includes(eventTypeId);

function loadContext(bookingId) {
  const booking = q.get('SELECT * FROM bookings WHERE id = ?', bookingId);
  if (!booking) return null;
  const et = q.get('SELECT * FROM event_types WHERE id = ?', booking.event_type_id);
  const host = q.get('SELECT * FROM users WHERE id = ?', booking.user_id);
  return { booking, et, host };
}

/* --------------------------- creating runs --------------------------- */

function triggerTime(t, booking) {
  const off = (t.offset_minutes || 0) * 60000;
  if (t.type === 'before_event') return Date.parse(booking.start_utc) - off;
  if (t.type === 'after_event') return Date.parse(booking.end_utc) + off;
  return Date.now();
}

function createRun(w, booking, trigger) {
  if (!w.steps.length) return;
  const at = triggerTime(trigger, booking);
  // A "before" trigger whose moment already passed (e.g. booked 1h before a 24h reminder) is skipped.
  if (trigger.type === 'before_event' && at < Date.now() - 60000) return;
  q.run(
    `INSERT INTO workflow_runs (workflow_id, booking_id, user_id, trigger_type, status, next_step_id, next_run_at)
     VALUES (?, ?, ?, ?, 'scheduled', ?, ?)`,
    w.id, booking.id, w.user_id, trigger.type, w.steps[0].id, new Date(at).toISOString()
  );
}

function fireTriggers(bookingId, types) {
  const ctx = loadContext(bookingId);
  if (!ctx) return;
  const wfs = q.all('SELECT * FROM workflows WHERE user_id = ? AND active = 1', ctx.host.id)
    .map(parseWorkflow)
    .filter((w) => appliesTo(w, ctx.et.id));
  for (const w of wfs) for (const t of w.triggers.filter((x) => types.includes(x.type))) createRun(w, ctx.booking, t);
}

export function onBookingCreated(bookingId) {
  fireTriggers(bookingId, ['on_booking', 'before_event', 'after_event']);
}

export function onBookingCancelled(bookingId) {
  q.run(`UPDATE workflow_runs SET status = 'cancelled', updated_at = ? WHERE booking_id = ? AND status IN ('scheduled','waiting') AND trigger_type != 'on_cancel'`,
    new Date().toISOString(), bookingId);
  q.run(`UPDATE scheduled_messages SET status = 'cancelled' WHERE booking_id = ? AND status = 'pending'`, bookingId);
  fireTriggers(bookingId, ['on_cancel']);
}

/** After a workflow is saved/toggled: rebuild its not-yet-started time-based runs for upcoming bookings. */
export function rescheduleWorkflow(workflowId) {
  const w = parseWorkflow(q.get('SELECT * FROM workflows WHERE id = ?', workflowId));
  if (!w) return;
  q.run(`DELETE FROM workflow_runs WHERE workflow_id = ? AND status = 'scheduled' AND trigger_type IN ('before_event','after_event')`, w.id);
  if (!w.active) {
    q.run(`UPDATE workflow_runs SET status = 'cancelled', updated_at = ? WHERE workflow_id = ? AND status IN ('scheduled','waiting')`, new Date().toISOString(), w.id);
    return;
  }
  const timeTriggers = w.triggers.filter((t) => TIME_TRIGGERS.includes(t.type));
  if (!timeTriggers.length || !w.steps.length) return;
  const upcoming = q.all(`SELECT * FROM bookings WHERE user_id = ? AND status = 'confirmed' AND end_utc > ?`, w.user_id, new Date().toISOString());
  for (const b of upcoming) {
    if (!appliesTo(w, b.event_type_id)) continue;
    for (const t of timeTriggers) {
      // don't re-fire a trigger whose run already started/finished for this booking
      const started = q.get(`SELECT 1 FROM workflow_runs WHERE workflow_id = ? AND booking_id = ? AND trigger_type = ? AND status != 'scheduled'`, w.id, b.id, t.type);
      if (!started && triggerTime(t, b) > Date.now()) createRun(w, b, t);
    }
  }
}

/* ----------------------------- executing ----------------------------- */

function recipientAddress(cfg, channel, ctx) {
  if (cfg.recipient === 'custom') return (cfg.to || '').trim() || null;
  const host = cfg.recipient === 'host';
  if (channel === 'email') return host ? ctx.host.email : ctx.booking.invitee_email;
  return host ? ctx.host.phone : ctx.booking.invitee_phone;
}

export function renderStep(step, ctx) {
  const vars = buildVars(ctx.booking, ctx.et, ctx.host, step.config.recipient === 'host' ? 'host' : 'invitee');
  const c = step.config;
  if (step.type === 'send_email') {
    const text = render(c.body, vars);
    return { subject: render(c.subject, vars), text, html: emailHtml(text) };
  }
  if (c.mode === 'text') return { text: render(c.text, vars) };
  return {
    template: c.template_name, lang: c.template_lang,
    params: (c.params || []).map((p) => render(p, vars)),
    headerParams: (c.header_params || []).map((p) => render(p, vars)),
  };
}

async function runSendStep(run, step, ctx, w) {
  const channel = step.type === 'send_email' ? 'email' : 'whatsapp';
  const address = recipientAddress(step.config, channel, ctx);
  const now = new Date().toISOString();
  const { id: msgId } = q.run(
    `INSERT INTO scheduled_messages (user_id, workflow_id, booking_id, run_id, channel, recipient_address, send_at, status, step_config)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ctx.host.id, w.id, ctx.booking.id, run.id, channel, address, now, address ? 'sending' : 'skipped', JSON.stringify(step)
  );
  if (!address) {
    const err = `No ${channel === 'email' ? 'email address' : 'WhatsApp number'} for ${step.config.recipient || 'invitee'}`;
    q.run(`UPDATE scheduled_messages SET error = ? WHERE id = ?`, err, msgId);
    return { ok: false, note: `Skipped: ${err}` };
  }
  const content = renderStep(step, ctx);
  const preview = channel === 'email'
    ? `Subject: ${content.subject}\n\n${content.text}`
    : content.template
      ? `Template "${content.template}" (${content.lang})${content.headerParams.length ? ` header: ${JSON.stringify(content.headerParams)}` : ''} params: ${JSON.stringify(content.params)}`
      : content.text;
  try {
    const r = channel === 'email'
      ? await sendEmail(resolveSmtp(ctx.host.id, step.config.account_id), { to: address, ...content })
      : await sendWhatsApp(resolveWa(ctx.host.id, step.config.account_id), { to: address, ...content });
    q.run(`UPDATE scheduled_messages SET status = ?, provider_id = ?, preview = ?, sent_at = ? WHERE id = ?`,
      r.simulated ? 'simulated' : 'sent', r.id || null, preview, new Date().toISOString(), msgId);
    if (r.simulated) console.log(`[workflow] SIMULATED ${channel} -> ${address}\n${preview}\n`);
    return { ok: true, note: `${r.simulated ? 'Simulated' : 'Sent'} ${channel} to ${address}` };
  } catch (e) {
    q.run(`UPDATE scheduled_messages SET status = 'failed', error = ?, preview = ?, sent_at = ? WHERE id = ?`, e.message, preview, new Date().toISOString(), msgId);
    console.error(`[workflow] FAILED ${channel} -> ${address}: ${e.message}`);
    return { ok: false, note: `Failed ${channel} to ${address}: ${e.message}` };
  }
}

function evalCondition(c, ctx) {
  const b = ctx.booking;
  const val = {
    invitee_phone: b.invitee_phone || '',
    invitee_email: b.invitee_email || '',
    notes: b.notes || '',
    event_type: String(b.event_type_id),
    event_kind: ctx.et.kind,
    invitee_timezone: b.invitee_timezone || '',
  }[c.field] ?? '';
  const v = String(val).toLowerCase();
  const target = String(c.value ?? '').toLowerCase();
  switch (c.operator) {
    case 'exists': return v.trim() !== '';
    case 'not_exists': return v.trim() === '';
    case 'equals': return v === target;
    case 'not_equals': return v !== target;
    case 'contains': return v.includes(target);
    case 'not_contains': return !v.includes(target);
    default: return true;
  }
}

function waitUntilTime(c, booking) {
  const anchor = c.anchor === 'event_end' ? Date.parse(booking.end_utc) : Date.parse(booking.start_utc);
  const off = (Number(c.amount) || 0) * (UNIT_MS[c.unit] || 60000);
  return c.direction === 'after' ? anchor + off : anchor - off;
}

async function runWebhook(step, ctx, w, run) {
  const vars = buildVars(ctx.booking, ctx.et, ctx.host, 'invitee');
  const payload = {
    event: 'slotly.workflow', workflow: { id: w.id, name: w.name }, trigger: run.trigger_type,
    booking: {
      id: ctx.booking.id, status: ctx.booking.status, start_utc: ctx.booking.start_utc, end_utc: ctx.booking.end_utc,
      invitee_name: ctx.booking.invitee_name, invitee_email: ctx.booking.invitee_email, invitee_phone: ctx.booking.invitee_phone,
      invitee_timezone: ctx.booking.invitee_timezone, notes: ctx.booking.notes,
    },
    event_type: { id: ctx.et.id, name: ctx.et.name, slug: ctx.et.slug, kind: ctx.et.kind, duration: ctx.et.duration },
    host: { name: ctx.host.name, email: ctx.host.email },
    variables: vars,
  };
  try {
    const res = await fetch(step.config.url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Slotly-Webhook/1.0' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
    });
    return { ok: res.ok, note: `Webhook ${step.config.url} → HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, note: `Webhook ${step.config.url} failed: ${e.message}` };
  }
}

const STEP_LABEL = {
  send_whatsapp: 'Send WhatsApp', send_email: 'Send email', delay: 'Delay', wait_until: 'Wait until', condition: 'Condition', webhook: 'Webhook',
};

async function processRun(run) {
  const now = () => new Date().toISOString();
  const log = J(run.log);
  const save = (fields) => {
    const keys = Object.keys(fields);
    q.run(`UPDATE workflow_runs SET ${keys.map((k) => `${k} = ?`).join(', ')}, log = ?, updated_at = ? WHERE id = ?`,
      ...Object.values(fields), JSON.stringify(log), now(), run.id);
  };
  const note = (step, text, ok = true) => log.push({ at: now(), step: step ? STEP_LABEL[step.type] : 'Run', text, ok });

  q.run(`UPDATE workflow_runs SET status = 'running', updated_at = ? WHERE id = ?`, now(), run.id);
  const w = parseWorkflow(q.get('SELECT * FROM workflows WHERE id = ?', run.workflow_id));
  const ctx = loadContext(run.booking_id);
  if (!w || !ctx) return save({ status: 'cancelled', next_run_at: null });
  if (!w.active) { note(null, 'Workflow is turned off'); return save({ status: 'cancelled', next_run_at: null }); }

  let idx = w.steps.findIndex((s) => s.id === run.next_step_id);
  if (idx < 0) { note(null, 'Step no longer exists in the workflow — run ended'); return save({ status: 'completed', next_run_at: null }); }

  for (; idx < w.steps.length; idx++) {
    const step = w.steps[idx];
    const nextId = w.steps[idx + 1]?.id || null;
    const status = q.get('SELECT status FROM bookings WHERE id = ?', ctx.booking.id)?.status;
    if (run.trigger_type !== 'on_cancel' && status !== 'confirmed') {
      note(null, 'Booking was cancelled — remaining steps skipped');
      return save({ status: 'cancelled', next_run_at: null });
    }

    if (step.type === 'delay') {
      const ms = (Number(step.config.amount) || 0) * (UNIT_MS[step.config.unit] || 60000);
      if (!nextId) { note(step, 'Last step is a delay — nothing left to do'); break; }
      note(step, `Waiting ${step.config.amount} ${step.config.unit}`);
      return save({ status: 'waiting', next_step_id: nextId, next_run_at: new Date(Date.now() + ms).toISOString() });
    }

    if (step.type === 'wait_until') {
      const at = waitUntilTime(step.config, ctx.booking);
      if (at > Date.now() + 1000 && nextId) {
        note(step, `Waiting until ${new Date(at).toISOString()}`);
        return save({ status: 'waiting', next_step_id: nextId, next_run_at: new Date(at).toISOString() });
      }
      note(step, 'Time already reached — continuing');
      continue;
    }

    if (step.type === 'condition') {
      const ok = evalCondition(step.config, ctx);
      note(step, ok ? 'Condition met — continuing' : 'Condition not met — workflow stopped', ok);
      if (!ok) return save({ status: 'stopped', next_run_at: null, next_step_id: null });
      continue;
    }

    const r = step.type === 'webhook' ? await runWebhook(step, ctx, w, run) : await runSendStep(run, step, ctx, w);
    note(step, r.note, r.ok);
    // persist progress after every side-effecting step so a crash never repeats it
    save({ status: 'running', next_step_id: nextId });
  }
  save({ status: 'completed', next_step_id: null, next_run_at: null });
}

let running = false;
export async function processDueMessages() {
  if (running) return;
  running = true;
  try {
    const due = q.all(
      `SELECT * FROM workflow_runs WHERE status IN ('scheduled','waiting') AND next_run_at <= ? ORDER BY next_run_at LIMIT 50`,
      new Date().toISOString()
    );
    for (const run of due) {
      try { await processRun(run); } catch (e) {
        console.error(`[workflow] run ${run.id} crashed:`, e);
        q.run(`UPDATE workflow_runs SET status = 'failed', updated_at = ? WHERE id = ?`, new Date().toISOString(), run.id);
      }
    }
  } finally {
    running = false;
  }
}

export function startScheduler() {
  // Recover after a crash/restart: runs mid-execution resume at their saved step.
  q.run(`UPDATE workflow_runs SET status = 'waiting', next_run_at = ? WHERE status = 'running'`, new Date().toISOString());
  q.run(`UPDATE scheduled_messages SET status = 'failed', error = 'Interrupted by a server restart' WHERE status = 'sending'`);
  processDueMessages();
  setInterval(processDueMessages, 15000);
}

/* ----------------------------- validation ----------------------------- */

export function validateFlow(triggers, steps) {
  if (!Array.isArray(triggers) || !triggers.length) throw new Error('Add at least one trigger.');
  if (!Array.isArray(steps) || !steps.length) throw new Error('Add at least one action.');
  if (steps.length > 40) throw new Error('A workflow can have at most 40 steps.');
  const cleanTriggers = triggers.map((t) => {
    if (!TRIGGER_TYPES.includes(t.type)) throw new Error('Unknown trigger.');
    return { type: t.type, offset_minutes: TIME_TRIGGERS.includes(t.type) ? Math.max(0, Math.round(Number(t.offset_minutes) || 0)) : 0 };
  });
  const seen = new Set();
  const cleanSteps = steps.map((s, i) => {
    const n = `Step ${i + 1}`;
    if (!STEP_TYPES.includes(s.type)) throw new Error(`${n}: unknown action.`);
    const c = s.config || {};
    const id = s.id && !seen.has(s.id) ? String(s.id).slice(0, 20) : newStepId();
    seen.add(id);
    switch (s.type) {
      case 'send_email':
        if (!c.subject?.trim() || !c.body?.trim()) throw new Error(`${n} (Send email): subject and body are required.`);
        if (c.recipient === 'custom' && !/^\S+@\S+\.\S+$/.test(c.to || '')) throw new Error(`${n} (Send email): enter a valid email address.`);
        break;
      case 'send_whatsapp':
        if (c.mode === 'text' ? !c.text?.trim() : !c.template_name?.trim()) throw new Error(`${n} (Send WhatsApp): choose a template or write a message.`);
        if (c.recipient === 'custom' && (c.to || '').replace(/\D/g, '').length < 8) throw new Error(`${n} (Send WhatsApp): enter a valid phone number.`);
        break;
      case 'delay':
        if (!(Number(c.amount) > 0) || !UNIT_MS[c.unit]) throw new Error(`${n} (Delay): enter a duration.`);
        break;
      case 'wait_until':
        if (!(Number(c.amount) >= 0) || !UNIT_MS[c.unit]) throw new Error(`${n} (Wait until): enter a time.`);
        break;
      case 'condition':
        if (!c.field || !c.operator) throw new Error(`${n} (Condition): choose a field and rule.`);
        break;
      case 'webhook':
        if (!/^https?:\/\/\S+$/.test(c.url || '')) throw new Error(`${n} (Webhook): enter a valid URL.`);
        break;
    }
    return { id, type: s.type, config: c };
  });
  return { triggers: cleanTriggers, steps: cleanSteps };
}
