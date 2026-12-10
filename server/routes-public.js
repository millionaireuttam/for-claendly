import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { q } from './db.js';
import { computeSlots } from './slots.js';
import { isValidTz } from './tz.js';
import { onBookingCreated, onBookingCancelled, onBookingRescheduled, processDueMessages, parseWorkflow, workflowAppliesTo, LOCATION_LABELS } from './workflows.js';
import { userIdFromRequest } from './auth.js';
import { background } from './bg.js';
import { formFor, readAnswers } from './forms.js';

const r = Router();
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

const hostInfo = (u) => ({ name: u.name, username: u.username, timezone: u.timezone, welcome_message: u.welcome_message });

async function requiresPhone(et) {
  return (await q.all('SELECT * FROM workflows WHERE user_id = ? AND active = 1', et.user_id))
    .map(parseWorkflow)
    .filter((w) => workflowAppliesTo(w, et.id))
    .some((w) => w.steps.some((s) => s.type === 'send_whatsapp' && (s.config?.recipient || 'invitee') === 'invitee'));
}

const eventInfo = async (et) => ({
  id: et.id, name: et.name, slug: et.slug, description: et.description, duration: et.duration, kind: et.kind,
  max_invitees: et.max_invitees, location_type: et.location_type, location_label: LOCATION_LABELS[et.location_type],
  location_value: ['in_person', 'phone'].includes(et.location_type) ? et.location_value : '',
  color: et.color, requires_phone: await requiresPhone(et), form: formFor(et),
  redirect_url: et.redirect_url || null,
});

r.get('/u/:username', async (req, res) => {
  const u = await q.get('SELECT * FROM users WHERE username = ?', req.params.username);
  if (!u) return bad(res, 'Page not found', 404);
  const events = await q.all('SELECT * FROM event_types WHERE user_id = ? AND active = 1 ORDER BY id', u.id);
  res.json({ host: hostInfo(u), events: await Promise.all(events.map(eventInfo)) });
});

r.get('/u/:username/:slug', async (req, res) => {
  const u = await q.get('SELECT * FROM users WHERE username = ?', req.params.username);
  const et = u && (await q.get('SELECT * FROM event_types WHERE user_id = ? AND slug = ? AND active = 1', u.id, req.params.slug));
  if (!et) return bad(res, 'This event is not available.', 404);
  res.json({ host: hostInfo(u), event: await eventInfo(et) });
});

r.get('/s/:token', async (req, res) => {
  const link = await q.get('SELECT * FROM single_use_links WHERE token = ?', req.params.token);
  if (!link) return bad(res, 'This link is invalid.', 404);
  if (link.booking_id) return bad(res, 'This single-use link has already been used.', 410);
  const et = await q.get('SELECT * FROM event_types WHERE id = ?', link.event_type_id);
  const u = await q.get('SELECT * FROM users WHERE id = ?', et.user_id);
  res.json({ host: hostInfo(u), event: await eventInfo(et) });
});

r.get('/event/:id/slots', async (req, res) => {
  const et = await q.get('SELECT * FROM event_types WHERE id = ?', req.params.id);
  if (!et) return bad(res, 'Not found', 404);
  const host = await q.get('SELECT * FROM users WHERE id = ?', et.user_id);
  const from = Date.parse(req.query.from), to = Date.parse(req.query.to);
  if (!from || !to || to <= from || to - from > 62 * 86400000) return bad(res, 'Invalid range');
  // when rescheduling, the booking being moved must not block its own neighbouring slots
  const moving = req.query.reschedule
    ? await q.get(`SELECT id FROM bookings WHERE cancel_token = ? AND event_type_id = ? AND status = 'confirmed'`, String(req.query.reschedule), et.id)
    : null;
  res.json(await computeSlots(et, host, from, to, { excludeBookingId: moving?.id }));
});

r.post('/event/:id/book', async (req, res) => {
  const et = await q.get('SELECT * FROM event_types WHERE id = ?', req.params.id);
  if (!et) return bad(res, 'Not found', 404);
  const host = await q.get('SELECT * FROM users WHERE id = ?', et.user_id);
  const { start, timezone, token } = req.body || {};

  let link = null;
  if (token) {
    link = await q.get('SELECT * FROM single_use_links WHERE token = ? AND event_type_id = ?', token, et.id);
    if (!link || link.booking_id) return bad(res, 'This single-use link is no longer valid.', 410);
  } else if (!et.active) return bad(res, 'This event is not available.', 404);

  let filled;
  try { filled = readAnswers(et, req.body, { requiresPhone: await requiresPhone(et) }); } catch (e) { return bad(res, e.message); }
  const { name, email, phone, notes } = filled;

  const t = Date.parse(start);
  if (!t) return bad(res, 'Invalid time');

  try {
    const booking = await q.tx(async () => {
      // re-validate inside the transaction so concurrent requests can't double-book
      await q.lock(host.id);
      const ok = (await computeSlots(et, host, t, t + 1)).some((s) => Date.parse(s.start) === t);
      if (!ok) throw new Error('Sorry, that time is no longer available. Please pick another slot.');
      if (et.kind === 'group' && await q.get(
        `SELECT 1 FROM bookings WHERE event_type_id = ? AND start_utc = ? AND status = 'confirmed' AND lower(invitee_email) = lower(?)`,
        et.id, new Date(t).toISOString(), email.trim()))
        throw new Error('You are already registered for this session.');
      const cancel_token = randomBytes(16).toString('base64url');
      const { id } = (await q.run(
        `INSERT INTO bookings (event_type_id, user_id, invitee_name, invitee_email, invitee_phone, invitee_timezone, notes, start_utc, end_utc, cancel_token, answers)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        et.id, host.id, name.trim(), email.trim().toLowerCase(), phone?.trim() || null,
        isValidTz(timezone) ? timezone : host.timezone, notes || null,
        new Date(t).toISOString(), new Date(t + et.duration * 60000).toISOString(), cancel_token, JSON.stringify(filled.answers)));
      if (link) await q.run('UPDATE single_use_links SET booking_id = ? WHERE id = ?', id, link.id);
      return await q.get('SELECT * FROM bookings WHERE id = ?', id);
    });
    await onBookingCreated(booking.id);
    background(processDueMessages, 'workflow'); // send "on booking" confirmations right away
    res.json({ id: booking.id, start_utc: booking.start_utc, end_utc: booking.end_utc, cancel_token: booking.cancel_token });
  } catch (e) {
    bad(res, e.message, 409);
  }
});

r.get('/booking/:token', async (req, res) => {
  const b = await q.get('SELECT * FROM bookings WHERE cancel_token = ?', req.params.token);
  if (!b) return bad(res, 'Booking not found', 404);
  const et = await q.get('SELECT * FROM event_types WHERE id = ?', b.event_type_id);
  const u = await q.get('SELECT * FROM users WHERE id = ?', b.user_id);
  res.json({
    booking: {
      invitee_name: b.invitee_name, start_utc: b.start_utc, end_utc: b.end_utc, status: b.status, invitee_timezone: b.invitee_timezone,
      previous_start_utc: b.previous_start_utc, reschedule_count: b.reschedule_count,
      can_reschedule: b.status === 'confirmed' && Date.parse(b.start_utc) > Date.now(),
    },
    event: await eventInfo(et), host: hostInfo(u),
  });
});

r.post('/booking/:token/reschedule', async (req, res) => {
  const b = await q.get('SELECT * FROM bookings WHERE cancel_token = ?', req.params.token);
  if (!b) return bad(res, 'Booking not found', 404);
  if (b.status !== 'confirmed') return bad(res, 'This meeting was cancelled, so it can no longer be rescheduled.');
  if (Date.parse(b.start_utc) <= Date.now()) return bad(res, 'This meeting has already started.');
  const et = await q.get('SELECT * FROM event_types WHERE id = ?', b.event_type_id);
  const host = await q.get('SELECT * FROM users WHERE id = ?', b.user_id);
  const t = Date.parse(req.body?.start);
  if (!t) return bad(res, 'Invalid time');
  if (t === Date.parse(b.start_utc)) return bad(res, 'Pick a different time from your current one.');
  // the host rescheduling from their own browser is recorded as the host
  const by = userIdFromRequest(req) === b.user_id ? 'host' : 'invitee';
  try {
    await q.tx(async () => {
      await q.lock(host.id);
      const ok = (await computeSlots(et, host, t, t + 1, { excludeBookingId: b.id })).some((s) => Date.parse(s.start) === t);
      if (!ok) throw new Error('Sorry, that time is no longer available. Please pick another slot.');
      await q.run(`UPDATE bookings SET previous_start_utc = start_utc, start_utc = ?, end_utc = ?, rescheduled_at = ?,
                reschedule_count = reschedule_count + 1, rescheduled_by = ?, reschedule_reason = ? WHERE id = ?`,
        new Date(t).toISOString(), new Date(t + et.duration * 60000).toISOString(), new Date().toISOString(),
        by, String(req.body?.reason || '').trim().slice(0, 500) || null, b.id);
    });
  } catch (e) { return bad(res, e.message, 409); }
  await onBookingRescheduled(b.id);
  background(processDueMessages, 'workflow'); // send "Meeting rescheduled" messages right away
  const nb = await q.get('SELECT * FROM bookings WHERE id = ?', b.id);
  res.json({ ok: true, start_utc: nb.start_utc, end_utc: nb.end_utc, previous_start_utc: nb.previous_start_utc, rescheduled_by: by });
});

r.post('/booking/:token/cancel', async (req, res) => {
  const b = await q.get(`SELECT * FROM bookings WHERE cancel_token = ?`, req.params.token);
  if (!b) return bad(res, 'Booking not found', 404);
  if (b.status !== 'confirmed') return bad(res, 'This booking is already cancelled.');
  await q.run(`UPDATE bookings SET status = 'cancelled', cancel_reason = ?, cancelled_by = 'invitee' WHERE id = ?`, req.body?.reason || null, b.id);
  await onBookingCancelled(b.id);
  background(processDueMessages, 'workflow');
  res.json({ ok: true });
});

export default r;
