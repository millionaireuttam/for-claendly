import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { q } from './db.js';
import { computeSlots } from './slots.js';
import { isValidTz } from './tz.js';
import { onBookingCreated, onBookingCancelled, processDueMessages, parseWorkflow, LOCATION_LABELS } from './workflows.js';

const r = Router();
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

const hostInfo = (u) => ({ name: u.name, username: u.username, timezone: u.timezone, welcome_message: u.welcome_message });

function requiresPhone(et) {
  return q
    .all('SELECT * FROM workflows WHERE user_id = ? AND active = 1', et.user_id)
    .map(parseWorkflow)
    .filter((w) => w.apply_all || w.event_type_ids.includes(et.id))
    .some((w) => w.steps.some((s) => s.type === 'send_whatsapp' && (s.config?.recipient || 'invitee') === 'invitee'));
}

const eventInfo = (et) => ({
  id: et.id, name: et.name, slug: et.slug, description: et.description, duration: et.duration, kind: et.kind,
  max_invitees: et.max_invitees, location_type: et.location_type, location_label: LOCATION_LABELS[et.location_type],
  location_value: ['in_person', 'phone'].includes(et.location_type) ? et.location_value : '',
  color: et.color, requires_phone: requiresPhone(et),
});

r.get('/u/:username', (req, res) => {
  const u = q.get('SELECT * FROM users WHERE username = ?', req.params.username);
  if (!u) return bad(res, 'Page not found', 404);
  const events = q.all('SELECT * FROM event_types WHERE user_id = ? AND active = 1 ORDER BY id', u.id);
  res.json({ host: hostInfo(u), events: events.map(eventInfo) });
});

r.get('/u/:username/:slug', (req, res) => {
  const u = q.get('SELECT * FROM users WHERE username = ?', req.params.username);
  const et = u && q.get('SELECT * FROM event_types WHERE user_id = ? AND slug = ? AND active = 1', u.id, req.params.slug);
  if (!et) return bad(res, 'This event is not available.', 404);
  res.json({ host: hostInfo(u), event: eventInfo(et) });
});

r.get('/s/:token', (req, res) => {
  const link = q.get('SELECT * FROM single_use_links WHERE token = ?', req.params.token);
  if (!link) return bad(res, 'This link is invalid.', 404);
  if (link.booking_id) return bad(res, 'This single-use link has already been used.', 410);
  const et = q.get('SELECT * FROM event_types WHERE id = ?', link.event_type_id);
  const u = q.get('SELECT * FROM users WHERE id = ?', et.user_id);
  res.json({ host: hostInfo(u), event: eventInfo(et) });
});

r.get('/event/:id/slots', (req, res) => {
  const et = q.get('SELECT * FROM event_types WHERE id = ?', req.params.id);
  if (!et) return bad(res, 'Not found', 404);
  const host = q.get('SELECT * FROM users WHERE id = ?', et.user_id);
  const from = Date.parse(req.query.from), to = Date.parse(req.query.to);
  if (!from || !to || to <= from || to - from > 62 * 86400000) return bad(res, 'Invalid range');
  res.json(computeSlots(et, host, from, to));
});

r.post('/event/:id/book', (req, res) => {
  const et = q.get('SELECT * FROM event_types WHERE id = ?', req.params.id);
  if (!et) return bad(res, 'Not found', 404);
  const host = q.get('SELECT * FROM users WHERE id = ?', et.user_id);
  const { start, name, email, phone, notes, timezone, token } = req.body || {};

  let link = null;
  if (token) {
    link = q.get('SELECT * FROM single_use_links WHERE token = ? AND event_type_id = ?', token, et.id);
    if (!link || link.booking_id) return bad(res, 'This single-use link is no longer valid.', 410);
  } else if (!et.active) return bad(res, 'This event is not available.', 404);

  if (!name?.trim() || !/^\S+@\S+\.\S+$/.test(email || '')) return bad(res, 'Please enter your name and a valid email.');
  if (requiresPhone(et) && (phone || '').replace(/\D/g, '').length < 8)
    return bad(res, 'Please enter your WhatsApp number with country code.');

  const t = Date.parse(start);
  if (!t) return bad(res, 'Invalid time');

  try {
    const booking = q.tx(() => {
      // re-validate inside the transaction so concurrent requests can't double-book
      const ok = computeSlots(et, host, t, t + 1).some((s) => Date.parse(s.start) === t);
      if (!ok) throw new Error('Sorry, that time is no longer available. Please pick another slot.');
      if (et.kind === 'group' && q.get(
        `SELECT 1 FROM bookings WHERE event_type_id = ? AND start_utc = ? AND status = 'confirmed' AND lower(invitee_email) = lower(?)`,
        et.id, new Date(t).toISOString(), email.trim()))
        throw new Error('You are already registered for this session.');
      const cancel_token = randomBytes(16).toString('base64url');
      const { id } = q.run(
        `INSERT INTO bookings (event_type_id, user_id, invitee_name, invitee_email, invitee_phone, invitee_timezone, notes, start_utc, end_utc, cancel_token)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        et.id, host.id, name.trim(), email.trim().toLowerCase(), phone?.trim() || null,
        isValidTz(timezone) ? timezone : host.timezone, notes || null,
        new Date(t).toISOString(), new Date(t + et.duration * 60000).toISOString(), cancel_token);
      if (link) q.run('UPDATE single_use_links SET booking_id = ? WHERE id = ?', id, link.id);
      return q.get('SELECT * FROM bookings WHERE id = ?', id);
    });
    onBookingCreated(booking.id);
    processDueMessages(); // send "on booking" confirmations right away
    res.json({ id: booking.id, start_utc: booking.start_utc, end_utc: booking.end_utc, cancel_token: booking.cancel_token });
  } catch (e) {
    bad(res, e.message, 409);
  }
});

r.get('/booking/:token', (req, res) => {
  const b = q.get('SELECT * FROM bookings WHERE cancel_token = ?', req.params.token);
  if (!b) return bad(res, 'Booking not found', 404);
  const et = q.get('SELECT * FROM event_types WHERE id = ?', b.event_type_id);
  const u = q.get('SELECT * FROM users WHERE id = ?', b.user_id);
  res.json({
    booking: { invitee_name: b.invitee_name, start_utc: b.start_utc, end_utc: b.end_utc, status: b.status, invitee_timezone: b.invitee_timezone },
    event: eventInfo(et), host: hostInfo(u),
  });
});

r.post('/booking/:token/cancel', (req, res) => {
  const b = q.get(`SELECT * FROM bookings WHERE cancel_token = ?`, req.params.token);
  if (!b) return bad(res, 'Booking not found', 404);
  if (b.status !== 'confirmed') return bad(res, 'This booking is already cancelled.');
  q.run(`UPDATE bookings SET status = 'cancelled', cancel_reason = ?, cancelled_by = 'invitee' WHERE id = ?`, req.body?.reason || null, b.id);
  onBookingCancelled(b.id);
  processDueMessages();
  res.json({ ok: true });
});

export default r;
