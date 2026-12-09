import { q, newStepId } from './db.js';
import { fmt, zonedParts, zonedToUtc } from './tz.js';
import { resolveSmtp, resolveWa, sendEmail, sendWhatsApp } from './notify.js';
import { answersText } from './forms.js';

/* =====================================================================
 * Workflow engine
 *  - A workflow = one or more TRIGGERS + an ordered list of STEPS.
 *  - Triggers: Event booked / Meeting cancelled / Meeting rescheduled.
 *    Each trigger says which event types it is for.
 *  - When a trigger fires for a booking, a "run" is created right away.
 *    Timing ("24h before the event") is done with a Wait-until step.
 *  - The scheduler executes each run's steps in order. Timing steps park the
 *    run until a later time; a Condition that fails stops it.
 *      Delay        – a fixed duration (20 minutes, 2 days…)
 *      Before event – X before the meeting starts (or ends)
 *      After event  – X after the meeting ends (or starts)
 *      Wait until   – a clock time: 9:00 AM on the meeting day / N days before
 *                     or after it / the next 9:00 AM / a specific date
 *  - Runs for a booking that gets cancelled are cancelled too
 *    (except runs started by the "Meeting cancelled" trigger).
 *  - When a booking is rescheduled, runs waiting on a step tied to the meeting
 *    time move to the new time, and "Meeting rescheduled" workflows start.
 * ===================================================================== */

export const APP_URL = () => (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');

export const TRIGGER_TYPES = ['on_booking', 'on_cancel', 'on_reschedule'];
const TRIGGER_LABEL = { on_booking: 'Event booked', on_cancel: 'Meeting cancelled', on_reschedule: 'Meeting rescheduled' };
export const STEP_TYPES = ['send_whatsapp', 'send_email', 'delay', 'wait_before', 'wait_after', 'wait_until', 'condition', 'webhook'];
const WAIT_TYPES = ['wait_before', 'wait_after', 'wait_until'];
const DAY_MODES = ['meeting_day', 'before_meeting', 'after_meeting', 'next', 'date'];
const MEETING_DAYS = ['meeting_day', 'before_meeting', 'after_meeting'];
/** Does this step's moment depend on the meeting time (so it moves when the meeting is rescheduled)? */
const movesWithMeeting = (step) =>
  step?.type === 'wait_before' || step?.type === 'wait_after' || (step?.type === 'wait_until' && MEETING_DAYS.includes(step.config?.day || 'meeting_day'));

/** Old "Wait until X before/after the event" steps (relative offsets) became "Before event" / "After event". */
export function upgradeWaitStep(s) {
  const c = s?.config || {};
  if (s?.type !== 'wait_until' || c.time || !(c.direction || c.anchor)) return s;
  const after = c.direction === 'after';
  return {
    ...s, type: after ? 'wait_after' : 'wait_before',
    config: { amount: Number(c.amount) || 0, unit: c.unit || 'hours', anchor: c.anchor || (after ? 'event_end' : 'event_start'), if_passed: c.if_passed === 'stop' ? 'stop' : 'continue' },
  };
}
const UNIT_MS = { minutes: 60000, hours: 3600000, days: 86400000 };
const PASSED_GRACE_MS = 5 * 60000; // a Wait-until moment counts as "already passed" after 5 minutes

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
    answers: answersText(booking.answers),
    cancel_link: `${APP_URL()}/booking/${booking.cancel_token}`,
    reschedule_link: `${APP_URL()}/booking/${booking.cancel_token}/reschedule`,
    previous_event_date: booking.previous_start_utc
      ? fmt(booking.previous_start_utc, tz, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '',
    previous_event_time: booking.previous_start_utc ? fmt(booking.previous_start_utc, tz, { hour: 'numeric', minute: '2-digit' }) : '',
    booking_page: `${APP_URL()}/${host.username}/${et.slug}`,
  };
}

export const render = (tpl, vars) => String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => (k in vars ? vars[k] : m));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function emailHtml(text) {
  const body = esc(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>');
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#0a2540;max-width:560px">${body}</div>`;
}

/** Does this trigger cover bookings of that event type? */
export const triggerApplies = (t, eventTypeId) => !!t.all_events || (t.event_type_ids || []).map(Number).includes(Number(eventTypeId));
/** Does any trigger of the workflow cover that event type? */
export const workflowAppliesTo = (w, eventTypeId) => w.triggers.some((t) => triggerApplies(t, eventTypeId));

async function loadContext(bookingId) {
  const booking = await q.get('SELECT * FROM bookings WHERE id = ?', bookingId);
  if (!booking) return null;
  const et = await q.get('SELECT * FROM event_types WHERE id = ?', booking.event_type_id);
  const host = await q.get('SELECT * FROM users WHERE id = ?', booking.user_id);
  return { booking, et, host };
}

/* --------------------------- creating runs --------------------------- */

async function createRun(w, booking, type) {
  if (!w.steps.length) return;
  await q.run(
    `INSERT INTO workflow_runs (workflow_id, booking_id, user_id, trigger_type, status, next_step_id, next_run_at)
     VALUES (?, ?, ?, ?, 'scheduled', ?, ?)`,
    w.id, booking.id, w.user_id, type, w.steps[0].id, new Date().toISOString()
  );
}

async function fireTrigger(bookingId, type) {
  const ctx = await loadContext(bookingId);
  if (!ctx) return;
  const wfs = (await q.all('SELECT * FROM workflows WHERE user_id = ? AND active = 1', ctx.host.id)).map(parseWorkflow);
  for (const w of wfs) {
    // one run per workflow, even if several of its triggers match
    if (w.triggers.some((t) => t.type === type && triggerApplies(t, ctx.et.id))) await createRun(w, ctx.booking, type);
  }
}

export async function onBookingCreated(bookingId) {
  await fireTrigger(bookingId, 'on_booking');
}

export async function onBookingCancelled(bookingId) {
  await q.run(`UPDATE workflow_runs SET status = 'cancelled', updated_at = ? WHERE booking_id = ? AND status IN ('scheduled','waiting') AND trigger_type != 'on_cancel'`,
    new Date().toISOString(), bookingId);
  await q.run(`UPDATE scheduled_messages SET status = 'cancelled' WHERE booking_id = ? AND status = 'pending'`, bookingId);
  await fireTrigger(bookingId, 'on_cancel');
}

/** The booking moved to a new time: move waiting reminders, then start "Meeting rescheduled" workflows. */
export async function onBookingRescheduled(bookingId) {
  const ctx = await loadContext(bookingId);
  if (!ctx) return;
  const nowIso = new Date().toISOString();
  const runs = await q.all(`SELECT * FROM workflow_runs WHERE booking_id = ? AND status IN ('scheduled','waiting') AND trigger_type != 'on_cancel'`, bookingId);
  for (const run of runs) {
    const w = parseWorkflow(await q.get('SELECT * FROM workflows WHERE id = ?', run.workflow_id));
    const idx = w ? w.steps.findIndex((s) => s.id === run.next_step_id) : -1;
    const waitStep = idx > 0 ? w.steps[idx - 1] : null;
    if (!movesWithMeeting(waitStep)) continue; // only waits tied to the meeting time move with it
    const at = waitTime(waitStep, ctx);
    const log = J(run.log);
    if (at < Date.now() - PASSED_GRACE_MS && waitStep.config.if_passed === 'stop') {
      log.push({ at: nowIso, step: STEP_LABEL[waitStep.type], text: 'Meeting rescheduled — that time has already passed, workflow stopped', ok: true });
      await q.run(`UPDATE workflow_runs SET status = 'stopped', next_run_at = NULL, log = ?, updated_at = ? WHERE id = ?`, JSON.stringify(log), nowIso, run.id);
      continue;
    }
    const next = new Date(Math.max(at, Date.now())).toISOString();
    log.push({ at: nowIso, step: STEP_LABEL[waitStep.type], text: `Meeting rescheduled — now waiting until ${next}`, ok: true });
    await q.run(`UPDATE workflow_runs SET next_run_at = ?, log = ?, updated_at = ? WHERE id = ?`, next, JSON.stringify(log), nowIso, run.id);
  }
  await fireTrigger(bookingId, 'on_reschedule');
}

/** Workflow switched back on: "Event booked" runs that were paused by switching it off pick up where
 *  they stopped (for meetings still upcoming), with their waits recalculated against the meeting time. */
async function reviveRuns(w) {
  const nowIso = new Date().toISOString();
  const runs = await q.all(
    `SELECT r.* FROM workflow_runs r JOIN bookings b ON b.id = r.booking_id
      WHERE r.workflow_id = ? AND r.status = 'cancelled' AND r.trigger_type = 'on_booking' AND r.next_step_id IS NOT NULL
        AND b.status = 'confirmed' AND b.start_utc > ?`, w.id, nowIso);
  for (const run of runs) {
    if (!w.triggers.some((t) => t.type === 'on_booking')) break;
    const idx = w.steps.findIndex((s) => s.id === run.next_step_id);
    if (idx < 0) continue;
    const ctx = await loadContext(run.booking_id);
    if (!ctx) continue;
    const prev = w.steps[idx - 1];
    let next = Math.max(Date.parse(run.next_run_at) || 0, Date.now());
    if (WAIT_TYPES.includes(prev?.type)) {
      const at = waitTime(prev, ctx);
      if (at < Date.now() - PASSED_GRACE_MS && prev.config.if_passed === 'stop') continue; // that reminder's moment is gone
      next = Math.max(at, Date.now());
    }
    const log = J(run.log);
    log.push({ at: nowIso, step: 'Workflow', text: 'Workflow turned back on — continuing', ok: true });
    await q.run(`UPDATE workflow_runs SET status = ?, next_run_at = ?, log = ?, updated_at = ? WHERE id = ?`,
      idx > 0 ? 'waiting' : 'scheduled', new Date(next).toISOString(), JSON.stringify(log), nowIso, run.id);
  }
}

/** After a workflow is saved/toggled. Off: stop its unfinished runs. On: resume paused runs, and if an
 *  "Event booked" trigger is set to also cover meetings already booked, start runs for upcoming bookings that have none. */
export async function rescheduleWorkflow(workflowId) {
  const w = parseWorkflow(await q.get('SELECT * FROM workflows WHERE id = ?', workflowId));
  if (!w) return;
  if (!w.active) {
    await q.run(`UPDATE workflow_runs SET status = 'cancelled', updated_at = ? WHERE workflow_id = ? AND status IN ('scheduled','waiting')`, new Date().toISOString(), w.id);
    return;
  }
  await reviveRuns(w);
  const backfill = w.triggers.filter((t) => t.type === 'on_booking' && t.apply_to_existing);
  if (!backfill.length || !w.steps.length) return;
  const upcoming = await q.all(`SELECT * FROM bookings WHERE user_id = ? AND status = 'confirmed' AND start_utc > ?`, w.user_id, new Date().toISOString());
  for (const b of upcoming) {
    if (!backfill.some((t) => triggerApplies(t, b.event_type_id))) continue;
    if (await q.get('SELECT 1 FROM workflow_runs WHERE workflow_id = ? AND booking_id = ?', w.id, b.id)) continue;
    await createRun(w, b, 'on_booking');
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
  const { id: msgId } = (await q.run(
    `INSERT INTO scheduled_messages (user_id, workflow_id, booking_id, run_id, channel, recipient_address, send_at, status, step_config)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ctx.host.id, w.id, ctx.booking.id, run.id, channel, address, now, address ? 'sending' : 'skipped', JSON.stringify(step)
  ));
  if (!address) {
    const err = `No ${channel === 'email' ? 'email address' : 'WhatsApp number'} for ${step.config.recipient || 'invitee'}`;
    await q.run(`UPDATE scheduled_messages SET error = ? WHERE id = ?`, err, msgId);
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
      ? await sendEmail(await resolveSmtp(ctx.host.id, step.config.account_id), { to: address, ...content })
      : await sendWhatsApp(await resolveWa(ctx.host.id, step.config.account_id), { to: address, ...content });
    await q.run(`UPDATE scheduled_messages SET status = ?, provider_id = ?, preview = ?, sent_at = ? WHERE id = ?`,
      r.simulated ? 'simulated' : 'sent', r.id || null, preview, new Date().toISOString(), msgId);
    if (r.simulated) console.log(`[workflow] SIMULATED ${channel} -> ${address}\n${preview}\n`);
    return { ok: true, note: `${r.simulated ? 'Simulated' : 'Sent'} ${channel} to ${address}` };
  } catch (e) {
    await q.run(`UPDATE scheduled_messages SET status = 'failed', error = ?, preview = ?, sent_at = ? WHERE id = ?`, e.message, preview, new Date().toISOString(), msgId);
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

/** The moment (ms) a timing step lets the run continue. `now` matters only for "the next 9:00 AM". */
function waitTime(step, ctx, now = Date.now()) {
  const c = step.config || {};
  const b = ctx.booking;
  if (step.type === 'wait_before' || step.type === 'wait_after') {
    const anchor = c.anchor || (step.type === 'wait_before' ? 'event_start' : 'event_end');
    const at = anchor === 'event_end' ? Date.parse(b.end_utc) : Date.parse(b.start_utc);
    const off = (Number(c.amount) || 0) * (UNIT_MS[c.unit] || 60000);
    return step.type === 'wait_before' ? at - off : at + off;
  }
  // wait_until: a clock time in the invitee's (or host's) time zone
  const tz = (c.tz === 'host' ? ctx.host.timezone : b.invitee_timezone) || ctx.host.timezone || 'UTC';
  const [hh, mm] = String(c.time || '09:00').split(':').map(Number);
  const dayOf = (ts) => { const p = zonedParts(new Date(ts), tz); return [p.year, p.month, p.day]; };
  const plusDays = ([y, m, d], n) => { const t = new Date(Date.UTC(y, m - 1, d + n)); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
  const at = ([y, m, d]) => zonedToUtc(y, m, d, hh, mm, tz);
  const meeting = dayOf(Date.parse(b.start_utc));
  switch (c.day) {
    case 'date': return at(String(c.date).split('-').map(Number));
    case 'next': { const today = dayOf(now); const t = at(today); return t > now ? t : at(plusDays(today, 1)); }
    case 'before_meeting': return at(plusDays(meeting, -(Number(c.days) || 1)));
    case 'after_meeting': return at(plusDays(meeting, Number(c.days) || 1));
    default: return at(meeting);
  }
}

async function runWebhook(step, ctx, w, run) {
  const vars = buildVars(ctx.booking, ctx.et, ctx.host, 'invitee');
  const payload = {
    event: 'slotly.workflow', workflow: { id: w.id, name: w.name }, trigger: run.trigger_type,
    booking: {
      id: ctx.booking.id, status: ctx.booking.status, start_utc: ctx.booking.start_utc, end_utc: ctx.booking.end_utc,
      invitee_name: ctx.booking.invitee_name, invitee_email: ctx.booking.invitee_email, invitee_phone: ctx.booking.invitee_phone,
      invitee_timezone: ctx.booking.invitee_timezone, notes: ctx.booking.notes,
      previous_start_utc: ctx.booking.previous_start_utc || null, reschedule_count: ctx.booking.reschedule_count || 0,
      cancel_reason: ctx.booking.cancel_reason || null,
      answers: J(ctx.booking.answers),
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
  send_whatsapp: 'Send WhatsApp', send_email: 'Send email', delay: 'Delay', wait_before: 'Before event', wait_after: 'After event',
  wait_until: 'Wait until', condition: 'Condition', webhook: 'Webhook',
};

async function processRun(run) {
  const now = () => new Date().toISOString();
  const log = J(run.log);
  const save = async (fields) => {
    const keys = Object.keys(fields);
    await q.run(`UPDATE workflow_runs SET ${keys.map((k) => `${k} = ?`).join(', ')}, log = ?, updated_at = ? WHERE id = ?`,
      ...Object.values(fields), JSON.stringify(log), now(), run.id);
  };
  const note = (step, text, ok = true) => log.push({ at: now(), step: step ? STEP_LABEL[step.type] : 'Run', text, ok });

  // claim the run; if another scheduler tick already took it, leave it alone
  const claim = await q.run(`UPDATE workflow_runs SET status = 'running', updated_at = ? WHERE id = ? AND status IN ('scheduled','waiting')`, now(), run.id);
  if (!claim.changes) return;
  const w = parseWorkflow(await q.get('SELECT * FROM workflows WHERE id = ?', run.workflow_id));
  const ctx = await loadContext(run.booking_id);
  if (!w || !ctx) return await save({ status: 'cancelled', next_run_at: null });
  if (!w.active) { note(null, 'Workflow is turned off'); return await save({ status: 'cancelled', next_run_at: null }); }

  let idx = w.steps.findIndex((s) => s.id === run.next_step_id);
  if (idx < 0) { note(null, 'Step no longer exists in the workflow — run ended'); return await save({ status: 'completed', next_run_at: null }); }

  for (; idx < w.steps.length; idx++) {
    const step = w.steps[idx];
    const nextId = w.steps[idx + 1]?.id || null;
    const status = (await q.get('SELECT status FROM bookings WHERE id = ?', ctx.booking.id))?.status;
    if (run.trigger_type !== 'on_cancel' && status !== 'confirmed') {
      note(null, 'Booking was cancelled — remaining steps skipped');
      return await save({ status: 'cancelled', next_run_at: null });
    }

    if (step.type === 'delay') {
      const ms = (Number(step.config.amount) || 0) * (UNIT_MS[step.config.unit] || 60000);
      if (!nextId) { note(step, 'Last step is a delay — nothing left to do'); break; }
      note(step, `Waiting ${step.config.amount} ${step.config.unit}`);
      return await save({ status: 'waiting', next_step_id: nextId, next_run_at: new Date(Date.now() + ms).toISOString() });
    }

    if (WAIT_TYPES.includes(step.type)) {
      const at = waitTime(step, ctx);
      if (at > Date.now() + 1000 && nextId) {
        note(step, `Waiting until ${new Date(at).toISOString()}`);
        return await save({ status: 'waiting', next_step_id: nextId, next_run_at: new Date(at).toISOString() });
      }
      if (step.config.if_passed === 'stop' && at < Date.now() - PASSED_GRACE_MS) {
        note(step, 'That time had already passed — workflow stopped');
        return await save({ status: 'stopped', next_run_at: null, next_step_id: null });
      }
      note(step, 'Time already reached — continuing');
      continue;
    }

    if (step.type === 'condition') {
      const ok = evalCondition(step.config, ctx);
      note(step, ok ? 'Condition met — continuing' : 'Condition not met — workflow stopped', ok);
      if (!ok) return await save({ status: 'stopped', next_run_at: null, next_step_id: null });
      continue;
    }

    const r = step.type === 'webhook' ? await runWebhook(step, ctx, w, run) : await runSendStep(run, step, ctx, w);
    note(step, r.note, r.ok);
    // persist progress after every side-effecting step so a crash never repeats it
    await save({ status: 'running', next_step_id: nextId });
  }
  await save({ status: 'completed', next_step_id: null, next_run_at: null });
}

async function processBatch() {
  const due = await q.all(
    `SELECT * FROM workflow_runs WHERE status IN ('scheduled','waiting') AND next_run_at <= ? ORDER BY next_run_at LIMIT 50`,
    new Date().toISOString()
  );
  for (const run of due) {
    try { await processRun(run); } catch (e) {
      console.error(`[workflow] run ${run.id} crashed:`, e);
      await q.run(`UPDATE workflow_runs SET status = 'failed', updated_at = ? WHERE id = ?`, new Date().toISOString(), run.id);
    }
  }
  return due.length === 50; // more may be due
}

let current = null, again = false;
/** Run every workflow step that is due. Calls while a pass is going join it (and trigger one more pass). */
export function processDueMessages() {
  if (current) { again = true; return current; }
  current = (async () => {
    try {
      let more;
      do { again = false; more = await processBatch(); } while (again || more);
    } finally { current = null; }
  })();
  return current;
}

/** Runs/messages left half-done by a crash (or a cloud function that timed out) pick up again.
 *  `olderThanMs`: only those untouched for that long (0 = all, used when the local server starts). */
export async function recoverStuck(olderThanMs = 0) {
  const nowIso = new Date().toISOString();
  const before = new Date(Date.now() - olderThanMs).toISOString();
  await q.run(`UPDATE workflow_runs SET status = 'waiting', next_run_at = ? WHERE status = 'running' AND COALESCE(updated_at, created_at) <= ?`, nowIso, before);
  await q.run(`UPDATE scheduled_messages SET status = 'failed', error = 'Interrupted before it finished sending' WHERE status = 'sending' AND send_at <= ?`, before);
}

/** Local server: check for due steps every 15 seconds. (The cloud app is woken by a cron job instead.) */
export async function startScheduler() {
  await recoverStuck(0);
  processDueMessages().catch((e) => console.error('[workflow]', e));
  setInterval(() => processDueMessages().catch((e) => console.error('[workflow]', e)), 15000);
}

/* ----------------------------- validation ----------------------------- */

/** `ownEventIds`: the user's event type ids; trigger choices are limited to these. */
export function validateFlow(triggers, steps, ownEventIds = null) {
  if (!Array.isArray(triggers) || !triggers.length) throw new Error('Add at least one trigger.');
  if (!Array.isArray(steps) || !steps.length) throw new Error('Add at least one action.');
  if (steps.length > 40) throw new Error('A workflow can have at most 40 steps.');
  const own = ownEventIds && new Set(ownEventIds.map(Number));
  const cleanTriggers = triggers.map((t) => {
    if (!TRIGGER_TYPES.includes(t.type)) throw new Error('Unknown trigger.');
    const all = !!t.all_events;
    const ids = all ? [] : [...new Set((Array.isArray(t.event_type_ids) ? t.event_type_ids : []).map(Number))]
      .filter((id) => Number.isInteger(id) && (!own || own.has(id)));
    if (!all && !ids.length) throw new Error(`Trigger "${TRIGGER_LABEL[t.type]}": choose which event it is for.`);
    return { type: t.type, all_events: all, event_type_ids: ids, ...(t.type === 'on_booking' && t.apply_to_existing ? { apply_to_existing: true } : {}) };
  });
  const seen = new Set();
  const cleanSteps = steps.map(upgradeWaitStep).map((s, i) => {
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
      case 'wait_before':
      case 'wait_after': {
        const before = s.type === 'wait_before';
        if (!(Number(c.amount) >= 0) || !UNIT_MS[c.unit]) throw new Error(`${n} (${before ? 'Before' : 'After'} event): enter how long ${before ? 'before' : 'after'}.`);
        c.amount = Number(c.amount);
        if (!['event_start', 'event_end'].includes(c.anchor)) c.anchor = before ? 'event_start' : 'event_end';
        c.if_passed = ['stop', 'continue'].includes(c.if_passed) ? c.if_passed : before ? 'stop' : 'continue';
        break;
      }
      case 'wait_until':
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time || '')) throw new Error(`${n} (Wait until): pick a time.`);
        if (!DAY_MODES.includes(c.day)) c.day = 'meeting_day';
        c.days = Math.min(60, Math.max(1, Math.round(Number(c.days) || 1)));
        if (c.day === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(c.date || '') || Number.isNaN(Date.parse(c.date)))) throw new Error(`${n} (Wait until): pick a date.`);
        c.tz = c.tz === 'host' ? 'host' : 'invitee';
        c.if_passed = c.if_passed === 'continue' ? 'continue' : 'stop';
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
