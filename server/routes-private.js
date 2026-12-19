import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { q } from './db.js';
import { hashPassword, verifyPassword, signToken, requireAuth, publicUser } from './auth.js';
import { isValidTz } from './tz.js';
import { seedNewUser, insertWorkflow } from './seed.js';
import { resolveSmtp, resolveWa } from './notify.js';
import { parseWorkflow, rescheduleWorkflow, onBookingCancelled, processDueMessages, validateFlow, sendTestStep } from './workflows.js';
import { onSignup, onLogin, onLoginFailed, onProfileChanged, supabaseStatus } from './supabase.js';
import { background } from './bg.js';
import { phoneOtpEnabled, normalizePhone, maskPhone, sendCode, verifyCode } from './phone-otp.js';
import { emailResetEnabled, sendResetEmail, userForToken, closeResets, accountForPhone, maskEmail } from './password-reset.js';
import { normalizeForm, formFor } from './forms.js';
import { confirmEmailEnabled, sendConfirmEmail, confirmByToken } from './email-confirm.js';

/** After a sign-up: ask the new user to confirm their email (sent after the response, never blocks sign-up). */
async function askToConfirm(user) {
  if (!confirmEmailEnabled()) return user;
  await q.run('UPDATE users SET email_confirmed = 0 WHERE id = ?', user.id);
  const fresh = { ...user, email_confirmed: 0 };
  background(() => sendConfirmEmail(fresh, { welcome: true }), 'confirm-email');
  return fresh;
}

export const RESERVED = new Set(['app', 'api', 'login', 'signup', 'd', 'booking', 'assets', 'admin', 'static']);
const slugify = (s) => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const int = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);

const r = Router();

/* ---------------- Auth ---------------- */
r.post('/auth/signup', async (req, res) => {
  const { name, email, password, timezone } = req.body || {};
  if (!name?.trim() || !email?.includes('@') || !password || password.length < 6)
    return bad(res, 'Name, a valid email and a password of at least 6 characters are required.');
  const em = email.trim().toLowerCase();
  if (await q.get('SELECT 1 FROM users WHERE email = ?', em)) return bad(res, 'An account with this email already exists.');
  let base = slugify(req.body.username || name) || 'user';
  if (RESERVED.has(base)) base += '-1';
  let username = base, i = 1;
  while (await q.get('SELECT 1 FROM users WHERE username = ?', username)) username = `${base}-${++i}`;
  const tz = isValidTz(timezone) ? timezone : 'UTC';
  const { id } = await q.run('INSERT INTO users (name, email, password_hash, username, timezone) VALUES (?, ?, ?, ?, ?)',
    name.trim(), em, hashPassword(password), username, tz);
  await seedNewUser(id);
  let user = await q.get('SELECT * FROM users WHERE id = ?', id);
  if (confirmEmailEnabled()) {
    // the account opens only after the link in the email is clicked
    await q.run('UPDATE users SET email_confirmed = 0 WHERE id = ?', id);
    user = { ...user, email_confirmed: 0 };
    await onSignup(user, password, req);
    let sent = true;
    try { await sendConfirmEmail(user, { welcome: true }); } catch (e) { sent = false; console.error('[confirm-email] email failed:', e.message); }
    return res.json({
      pending: true, email: em,
      message: sent ? `We've sent a link to ${em}. Click it to confirm your email, then log in.`
        : `Your account is created, but we couldn't send the confirmation email just now. Tap "Resend link" in a minute.`,
    });
  }
  await onSignup(user, password, req);
  res.json({ token: signToken(user), user: publicUser(user) });
});

r.post('/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  const user = await q.get('SELECT * FROM users WHERE email = ?', String(email || '').trim().toLowerCase());
  if (user && !user.password_hash && user.login_phone) {
    await onLoginFailed(email, 'phone_only_account', req);
    return bad(res, 'This account signs in with a code sent to your phone. Choose "Phone number" above.', 401);
  }
  if (!user || !verifyPassword(String(password || ''), user.password_hash)) {
    await onLoginFailed(email, user ? 'wrong_password' : 'unknown_email', req);
    return bad(res, 'Invalid email or password.', 401);
  }
  if (Number(user.email_confirmed) === 0 && user.login_phone == null && confirmEmailEnabled()) {
    await onLoginFailed(email, 'email_not_confirmed', req);
    return res.status(403).json({ error: `Please confirm your email first. We sent a link to ${user.email} — click it, then log in.`, unconfirmed: true });
  }
  await onLogin(user, String(password), req);
  res.json({ token: signToken(user), user: publicUser(user) });
});

/* ---------------- Phone sign-up / login (one-time code by SMS) ---------------- */
// which sign-in methods this server offers (the login and sign-up pages ask)
r.get('/auth/options', (req, res) => res.json({ phone: phoneOtpEnabled(), email_reset: emailResetEnabled() }));

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const phoneUser = (p) => q.get('SELECT * FROM users WHERE login_phone = ?', p);

/** Step 1: text a code. Body: { mode: 'signup' | 'login', phone, email? } */
r.post('/auth/phone/start', async (req, res) => {
  if (!phoneOtpEnabled()) return bad(res, 'Signing in with a phone number is not available right now.');
  const { mode, email } = req.body || {};
  const phone = normalizePhone(req.body?.phone);
  if (!phone) return bad(res, 'Enter your mobile number with the country code, e.g. +91 98765 43210.');
  const existing = await phoneUser(phone);
  if (mode === 'reset') {
    if (!await accountForPhone(phone)) return bad(res, 'No account uses this number. Try resetting with your email instead.', 404);
  } else if (mode === 'login' && !existing) return bad(res, 'No account uses this number yet. Sign up first, or log in with your email.', 404);
  else if (mode !== 'login') {
    if (existing) return bad(res, 'This number already has an account. Log in instead.');
    if (email && await q.get('SELECT 1 FROM users WHERE email = ?', String(email).trim().toLowerCase()))
      return bad(res, 'An account with this email already exists. Log in instead.');
  }
  try {
    await sendCode(phone);
    res.json({ sent: true, phone, shown: maskPhone(phone) });
  } catch (e) {
    if (e.detail) console.error('[phone-otp] send failed:', e.detail);
    bad(res, e.message, e.status || 400);
  }
});

/** Step 2: check the code, then sign up or log in.
 *  Body: { mode, phone, code } + for sign-up { name, email, timezone } */
r.post('/auth/phone/verify', async (req, res) => {
  if (!phoneOtpEnabled()) return bad(res, 'Signing in with a phone number is not available right now.');
  const b = req.body || {};
  const signup = b.mode !== 'login';
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\s/g, '');
  if (!phone) return bad(res, 'Enter your mobile number with the country code.');
  if (!/^\d{4,8}$/.test(code)) return bad(res, 'Enter the code from the SMS.');
  const em = String(b.email || '').trim().toLowerCase();
  if (signup) {
    // check the form before using up the code
    if (!b.name?.trim()) return bad(res, 'Enter your full name.');
    if (!EMAIL_RE.test(em)) return bad(res, 'Enter a valid email — booking notifications are sent there.');
    if (await q.get('SELECT 1 FROM users WHERE email = ?', em)) return bad(res, 'An account with this email already exists. Log in instead.');
    if (await phoneUser(phone)) return bad(res, 'This number already has an account. Log in instead.');
  } else if (!await phoneUser(phone)) {
    return bad(res, 'No account uses this number yet. Sign up first.', 404);
  }

  let v;
  try { v = await verifyCode(phone, code); } catch (e) {
    if (e.wrongCode) await onLoginFailed(null, `phone_code_${signup ? 'signup' : 'login'}`, req);
    return bad(res, e.message, e.status || 400);
  }

  if (!signup) {
    const user = await phoneUser(phone);
    await onLogin(user, null, req, { method: 'phone' });
    return res.json({ token: signToken(user), user: publicUser(user) });
  }
  try {
    let base = slugify(b.name) || 'user';
    if (RESERVED.has(base)) base += '-1';
    let username = base, i = 1;
    while (await q.get('SELECT 1 FROM users WHERE username = ?', username)) username = `${base}-${++i}`;
    const tz = isValidTz(b.timezone) ? b.timezone : 'UTC';
    // no password: this account signs in with a code sent to its phone (or sets a password later)
    const { id } = await q.run(
      'INSERT INTO users (name, email, password_hash, username, timezone, phone, login_phone, supabase_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      b.name.trim(), em, '', username, tz, phone, phone, v.supabase_id);
    await seedNewUser(id);
    const user = await askToConfirm(await q.get('SELECT * FROM users WHERE id = ?', id));
    await onSignup(user, null, req, { method: 'phone' });
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (e) {
    // two sign-ups racing for the same number / email
    if (/unique|duplicate/i.test(e.message)) return bad(res, 'This number or email already has an account. Log in instead.');
    throw e;
  }
});

/* ---------------- Forgot password ---------------- */
const PASSWORD_RULE = 'Choose a password of at least 6 characters.';

/** Email a reset link. Same answer whether or not the email has an account. */
r.post('/auth/forgot', async (req, res) => {
  if (!emailResetEnabled()) return bad(res, 'Resetting by email is not available right now. Reset with your phone number instead.', 503);
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return bad(res, 'Enter the email you signed up with.');
  const user = await q.get('SELECT * FROM users WHERE email = ?', email);
  if (user) {
    try { await sendResetEmail(user); } catch (e) {
      console.error('[password-reset] email failed:', e.message);
      return bad(res, "We couldn't send the email right now. Please try again in a few minutes.", 502);
    }
  }
  res.json({ ok: true, message: `If an account uses ${email}, we've emailed it a link to choose a new password. It expires in 30 minutes.` });
});

/** Is this reset link still good? (the reset page asks before showing the form) */
r.get('/auth/reset/check', async (req, res) => {
  const user = await userForToken(req.query.token);
  user ? res.json({ ok: true, email: maskEmail(user.email) }) : bad(res, 'This reset link has expired or was already used. Ask for a new one.', 410);
});

/** Set the new password from an emailed link; signs the person in. */
r.post('/auth/reset', async (req, res) => {
  const { token, password } = req.body || {};
  if (!password || String(password).length < 6) return bad(res, PASSWORD_RULE);
  const user = await userForToken(token);
  if (!user) return bad(res, 'This reset link has expired or was already used. Ask for a new one.', 410);
  await q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(String(password)), user.id);
  if (Number(user.email_confirmed) === 0) await q.run('UPDATE users SET email_confirmed = 1 WHERE id = ?', user.id); // the link proved the email
  await closeResets(user.id);
  const fresh = await q.get('SELECT * FROM users WHERE id = ?', user.id);
  await onLogin(fresh, String(password), req, { method: 'password_reset' });
  res.json({ token: signToken(fresh), user: publicUser(fresh) });
});

/** Set a new password with a code sent to the phone (start with POST /auth/phone/start, mode 'reset'). */
r.post('/auth/phone/reset', async (req, res) => {
  if (!phoneOtpEnabled()) return bad(res, 'Resetting with a phone number is not available right now.');
  const b = req.body || {};
  const phone = normalizePhone(b.phone);
  const code = String(b.code || '').replace(/\s/g, '');
  if (!phone) return bad(res, 'Enter your mobile number with the country code.');
  if (!/^\d{4,8}$/.test(code)) return bad(res, 'Enter the code from the SMS.');
  if (!b.password || String(b.password).length < 6) return bad(res, PASSWORD_RULE);
  const user = await accountForPhone(phone);
  if (!user) return bad(res, 'No account uses this number.', 404);
  try { await verifyCode(phone, code); } catch (e) {
    if (e.wrongCode) await onLoginFailed(user.email, 'phone_code_reset', req);
    return bad(res, e.message, e.status || 400);
  }
  await q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(String(b.password)), user.id);
  // the number is now proven: it can be used to log in too (unless another account already does)
  if (!user.login_phone && !await phoneUser(phone)) await q.run('UPDATE users SET login_phone = ? WHERE id = ?', phone, user.id);
  await closeResets(user.id);
  const fresh = await q.get('SELECT * FROM users WHERE id = ?', user.id);
  await onLogin(fresh, String(b.password), req, { method: 'password_reset' });
  res.json({ token: signToken(fresh), user: publicUser(fresh) });
});

/* ---------------- Confirm email ---------------- */
/** "Resend link" on the sign-up / login page. Same answer whether or not the email has a waiting account. */
r.post('/auth/confirm-email/resend', async (req, res) => {
  if (!confirmEmailEnabled()) return bad(res, 'Sending emails is not set up on this site yet.', 503);
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return bad(res, 'Enter the email you signed up with.');
  const user = await q.get('SELECT * FROM users WHERE email = ?', email);
  if (user && Number(user.email_confirmed) === 0) {
    try { await sendConfirmEmail(user); } catch (e) {
      console.error('[confirm-email] email failed:', e.message);
      return bad(res, "We couldn't send the email right now. Please try again in a few minutes.", 502);
    }
  }
  res.json({ ok: true, message: `If ${email} is waiting for confirmation, we've sent a new link. It can take a minute to arrive — check spam too.` });
});

/** The link from the sign-up email. Works without being logged in. */
r.post('/auth/confirm-email', async (req, res) => {
  const user = await confirmByToken(req.body?.token);
  if (!user) return bad(res, 'This confirmation link has expired or was replaced by a newer one. Log in and tap "Resend confirmation link" to get a new one.', 410);
  res.json({ ok: true, email: maskEmail(user.email), user_id: user.id });
});

r.use(requireAuth);

/** "Resend" in the app's reminder. */
r.post('/me/confirm-email', async (req, res) => {
  if (Number(req.user.email_confirmed) === 1) return res.json({ ok: true, already: true });
  if (!confirmEmailEnabled()) return bad(res, 'Sending emails is not set up on this site yet.', 503);
  let sent;
  try { sent = await sendConfirmEmail(req.user); } catch (e) {
    console.error('[confirm-email] email failed:', e.message);
    return bad(res, "We couldn't send the email right now. Please try again in a few minutes.", 502);
  }
  if (!sent) return bad(res, 'We just sent one. Please wait a minute before asking again.', 429);
  res.json({ ok: true, message: `We sent a new link to ${req.user.email}.` });
});

/* ---------------- Profile ---------------- */
r.get('/me', async (req, res) => res.json(publicUser(req.user)));

r.put('/me', async (req, res) => {
  const { name, timezone, phone, welcome_message } = req.body || {};
  let username = slugify(req.body.username || req.user.username);
  if (!username || RESERVED.has(username)) return bad(res, 'That URL is not available.');
  if (username !== req.user.username && await q.get('SELECT 1 FROM users WHERE username = ?', username))
    return bad(res, 'That URL is already taken.');
  if (timezone && !isValidTz(timezone)) return bad(res, 'Invalid timezone.');
  await q.run('UPDATE users SET name = ?, username = ?, timezone = ?, phone = ?, welcome_message = ? WHERE id = ?',
    name?.trim() || req.user.name, username, timezone || req.user.timezone, phone || null, welcome_message || null, req.user.id);
  await onProfileChanged(req.user.id);
  res.json(publicUser(await q.get('SELECT * FROM users WHERE id = ?', req.user.id)));
});

/* ---------------- Availability ---------------- */
r.get('/availability', async (req, res) => {
  res.json({
    timezone: req.user.timezone,
    rules: await q.all('SELECT weekday, start_time, end_time FROM availability WHERE user_id = ? ORDER BY weekday, start_time', req.user.id),
  });
});

r.put('/availability', async (req, res) => {
  const { rules = [], timezone } = req.body || {};
  const re = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
  for (const x of rules) {
    if (!(x.weekday >= 0 && x.weekday <= 6) || !re.test(x.start_time) || !re.test(x.end_time) || x.start_time >= x.end_time)
      return bad(res, 'Each time range needs a valid start before its end.');
  }
  if (timezone && !isValidTz(timezone)) return bad(res, 'Invalid timezone.');
  await q.tx(async () => {
    await q.run('DELETE FROM availability WHERE user_id = ?', req.user.id);
    for (const x of rules) await q.run('INSERT INTO availability (user_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)', req.user.id, x.weekday, x.start_time, x.end_time);
    if (timezone) await q.run('UPDATE users SET timezone = ? WHERE id = ?', timezone, req.user.id);
  });
  res.json({ ok: true });
});

/* ---------------- Event types ---------------- */
const LOCATIONS = ['google_meet', 'zoom', 'phone', 'in_person', 'custom'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const asArr = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? JSON.parse(v || '[]') : []);
function checkRanges(ranges, where) {
  const out = [];
  for (const x of ranges) {
    if (!TIME_RE.test(x.start_time) || !TIME_RE.test(x.end_time) || x.start_time >= x.end_time)
      throw new Error(`${where}: each time range needs a start before its end.`);
    out.push({ start_time: x.start_time, end_time: x.end_time });
  }
  return out;
}
export const parseEvent = (e) => e && {
  ...e,
  weekly_hours: asArr(e.weekly_hours),
  date_overrides: asArr(e.date_overrides),
  booking_form: formFor(e),
};

/** Optional page to send invitees to after they book: a full http(s) link, or null. */
function redirectUrl(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { u = null; }
  if (!u || !['http:', 'https:'].includes(u.protocol) || (!u.hostname.includes('.') && u.hostname !== 'localhost') || s.length > 2000)
    throw new Error('Redirect URL: enter a full link starting with https://');
  return u.href;
}

async function eventFields(body, userId, id) {
  const b = body || {};
  if (!b.name?.trim()) throw new Error('Event name is required.');
  const slug = slugify(b.slug || b.name);
  if (!slug) throw new Error('A valid URL slug is required.');
  if (await q.get('SELECT 1 FROM event_types WHERE user_id = ? AND slug = ? AND id != ?', userId, slug, id || 0))
    throw new Error('You already have an event with this URL.');
  const kind = b.kind === 'group' ? 'group' : 'one_on_one';
  const duration = int(b.duration, 30);
  if (duration < 5 || duration > 720) throw new Error('Duration must be between 5 and 720 minutes.');
  return {
    name: b.name.trim(), slug, description: b.description || '', duration, kind,
    max_invitees: kind === 'group' ? Math.max(2, int(b.max_invitees, 10)) : 1,
    location_type: LOCATIONS.includes(b.location_type) ? b.location_type : 'google_meet',
    location_value: b.location_value || '', color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#8247f5',
    buffer_before: Math.max(0, int(b.buffer_before)), buffer_after: Math.max(0, int(b.buffer_after)),
    min_notice_minutes: Math.max(0, int(b.min_notice_minutes, 240)), max_days_ahead: Math.max(1, int(b.max_days_ahead, 60)),
    slot_interval: b.slot_interval ? Math.max(5, int(b.slot_interval)) : null,
    active: b.active === undefined ? 1 : b.active ? 1 : 0,
    booking_form: JSON.stringify(normalizeForm(b.booking_form)),
    redirect_url: redirectUrl(b.redirect_url),
    ...availabilityFields(b),
  };
}

function availabilityFields(b) {
  const mode = b.availability_mode === 'custom' ? 'custom' : 'default';
  const weekly = asArr(b.weekly_hours)
    .filter((x) => x.weekday >= 0 && x.weekday <= 6)
    .map((x) => ({ weekday: Number(x.weekday), ...checkRanges([x], 'Weekly hours')[0] }));
  if (mode === 'custom' && !weekly.length && !asArr(b.date_overrides).some((o) => o.ranges?.length))
    throw new Error('Add at least one available day or date for this event.');
  const seen = new Set();
  const overrides = asArr(b.date_overrides).map((o) => {
    if (!DATE_RE.test(o.date)) throw new Error('Date overrides need a valid date.');
    if (seen.has(o.date)) throw new Error(`${o.date} is listed twice in date-specific hours.`);
    seen.add(o.date);
    return { date: o.date, ranges: checkRanges(o.ranges || [], o.date) };
  }).sort((a, z) => a.date.localeCompare(z.date));
  const rs = DATE_RE.test(b.date_range_start || '') ? b.date_range_start : null;
  const re = DATE_RE.test(b.date_range_end || '') ? b.date_range_end : null;
  if (rs && re && rs > re) throw new Error('The date range end must be after its start.');
  return {
    availability_mode: mode, weekly_hours: JSON.stringify(weekly), date_overrides: JSON.stringify(overrides),
    date_range_start: rs, date_range_end: re,
  };
}

const ownEvent = async (req) => q.get('SELECT * FROM event_types WHERE id = ? AND user_id = ?', req.params.id, req.user.id);

r.get('/event-types', async (req, res) => {
  res.json((await q.all(
    `SELECT e.*, (SELECT COUNT(*) FROM bookings b WHERE b.event_type_id = e.id AND b.status = 'confirmed' AND b.start_utc > ?) AS upcoming_count
       FROM event_types e WHERE e.user_id = ? ORDER BY e.created_at, e.id`, new Date().toISOString(), req.user.id)).map(parseEvent));
});

r.get('/event-types/:id', async (req, res) => {
  const et = await ownEvent(req);
  et ? res.json(parseEvent(et)) : bad(res, 'Not found', 404);
});

r.post('/event-types', async (req, res) => {
  try {
    const f = await eventFields(req.body, req.user.id);
    const cols = Object.keys(f);
    const { id } = await q.run(`INSERT INTO event_types (user_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`, req.user.id, ...Object.values(f));
    res.json(parseEvent(await q.get('SELECT * FROM event_types WHERE id = ?', id)));
  } catch (e) { bad(res, e.message); }
});

r.put('/event-types/:id', async (req, res) => {
  const et = await ownEvent(req);
  if (!et) return bad(res, 'Not found', 404);
  try {
    const f = await eventFields({ ...et, ...req.body }, req.user.id, et.id);
    await q.run(`UPDATE event_types SET ${Object.keys(f).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(f), et.id);
    res.json(parseEvent(await q.get('SELECT * FROM event_types WHERE id = ?', et.id)));
  } catch (e) { bad(res, e.message); }
});

r.post('/event-types/:id/duplicate', async (req, res) => {
  const et = await ownEvent(req);
  if (!et) return bad(res, 'Not found', 404);
  let slug = `${et.slug}-copy`, i = 1;
  while (await q.get('SELECT 1 FROM event_types WHERE user_id = ? AND slug = ?', req.user.id, slug)) slug = `${et.slug}-copy-${++i}`;
  const { id: _id, created_at, ...rest } = et;
  const f = { ...rest, name: `${et.name} (copy)`, slug };
  const cols = Object.keys(f);
  const { id } = await q.run(`INSERT INTO event_types (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...Object.values(f));
  res.json(parseEvent(await q.get('SELECT * FROM event_types WHERE id = ?', id)));
});

r.delete('/event-types/:id', async (req, res) => {
  const et = await ownEvent(req);
  if (!et) return bad(res, 'Not found', 404);
  await q.run('DELETE FROM event_types WHERE id = ?', et.id);
  res.json({ ok: true });
});

/* ---------------- Single-use links ---------------- */
r.post('/event-types/:id/single-use-links', async (req, res) => {
  const et = await ownEvent(req);
  if (!et) return bad(res, 'Not found', 404);
  const token = randomBytes(9).toString('base64url');
  await q.run('INSERT INTO single_use_links (token, event_type_id, user_id) VALUES (?, ?, ?)', token, et.id, req.user.id);
  res.json({ token });
});

r.get('/single-use-links', async (req, res) => {
  res.json(await q.all(
    `SELECT l.*, e.name AS event_name, e.duration, e.color, b.invitee_name
       FROM single_use_links l JOIN event_types e ON e.id = l.event_type_id
       LEFT JOIN bookings b ON b.id = l.booking_id
      WHERE l.user_id = ? ORDER BY l.id DESC`, req.user.id));
});

r.delete('/single-use-links/:id', async (req, res) => {
  await q.run('DELETE FROM single_use_links WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  res.json({ ok: true });
});

/* ---------------- Meetings ---------------- */
r.get('/bookings', async (req, res) => {
  const now = new Date().toISOString();
  const scope = req.query.scope || 'upcoming';
  const where = {
    upcoming: `b.status = 'confirmed' AND b.end_utc >= ?`,
    past: `b.status = 'confirmed' AND b.end_utc < ?`,
    cancelled: `b.status = 'cancelled' AND CAST(? AS TEXT) IS NOT NULL`,
  }[scope] || `b.status = 'confirmed' AND b.end_utc >= ?`;
  const order = scope === 'upcoming' ? 'ASC' : 'DESC';
  res.json(await q.all(
    `SELECT b.*, e.name AS event_name, e.color, e.kind, e.duration, e.location_type, e.location_value, e.max_invitees
       FROM bookings b JOIN event_types e ON e.id = b.event_type_id
      WHERE b.user_id = ? AND ${where} ORDER BY b.start_utc ${order} LIMIT 500`, req.user.id, now));
});

r.get('/bookings/:id/messages', async (req, res) => {
  const msgs = await q.all(
    `SELECT m.*, w.name AS workflow_name FROM scheduled_messages m LEFT JOIN workflows w ON w.id = m.workflow_id
      WHERE m.booking_id = ? AND m.user_id = ? ORDER BY m.send_at`, req.params.id, req.user.id);
  // upcoming workflow runs (reminders not sent yet)
  const runs = (await q.all(
    `SELECT r.id, r.status, r.next_run_at AS send_at, w.name AS workflow_name FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id
      WHERE r.booking_id = ? AND r.user_id = ? AND r.status IN ('scheduled','waiting') ORDER BY r.next_run_at`, req.params.id, req.user.id))
    .map((x) => ({ ...x, id: `run-${x.id}`, channel: 'workflow' }));
  res.json([...msgs, ...runs].sort((a, b) => String(a.send_at).localeCompare(String(b.send_at))));
});

r.post('/bookings/:id/cancel', async (req, res) => {
  const b = await q.get(`SELECT * FROM bookings WHERE id = ? AND user_id = ? AND status = 'confirmed'`, req.params.id, req.user.id);
  if (!b) return bad(res, 'Booking not found', 404);
  await q.run(`UPDATE bookings SET status = 'cancelled', cancel_reason = ?, cancelled_by = 'host' WHERE id = ?`, req.body?.reason || null, b.id);
  await onBookingCancelled(b.id);
  background(processDueMessages, 'workflow');
  res.json({ ok: true });
});

/* ---------------- Contacts ---------------- */
r.get('/contacts', async (req, res) => {
  res.json(await q.all(
    `SELECT MAX(invitee_email) AS email, MAX(invitee_name) AS name, MAX(invitee_phone) AS phone,
            MAX(invitee_timezone) AS timezone, COUNT(*) AS meetings,
            SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
            MAX(start_utc) AS last_meeting
       FROM bookings WHERE user_id = ? GROUP BY lower(invitee_email) ORDER BY last_meeting DESC`, req.user.id));
});

/* ---------------- Workflows (trigger → actions) ---------------- */
async function workflowBody(b, userId) {
  if (!b?.name?.trim()) throw new Error('Give the workflow a name.');
  const ownEvents = (await q.all('SELECT id FROM event_types WHERE user_id = ?', userId)).map((e) => e.id);
  const { triggers, steps } = validateFlow(b.triggers, b.steps, ownEvents);
  const firstSend = steps.find((s) => s.type === 'send_email' || s.type === 'send_whatsapp');
  return {
    name: b.name.trim().slice(0, 120), triggers, steps,
    // which event types a workflow covers now lives on each trigger
    apply_all: true, event_type_ids: [],
    active: b.active === undefined ? true : !!b.active,
    // legacy NOT NULL columns kept in sync
    trigger: triggers[0].type, channel: firstSend?.type === 'send_whatsapp' ? 'whatsapp' : 'email',
  };
}

const ownWorkflow = async (req) => q.get('SELECT * FROM workflows WHERE id = ? AND user_id = ?', req.params.id, req.user.id);

r.get('/workflows', async (req, res) => {
  const rows = await q.all(
    `SELECT w.*, (SELECT COUNT(*) FROM scheduled_messages m WHERE m.workflow_id = w.id AND m.status IN ('sent','simulated')) AS sent_count,
            (SELECT COUNT(*) FROM workflow_runs r WHERE r.workflow_id = w.id AND r.status IN ('scheduled','waiting')) AS pending_count,
            (SELECT COUNT(*) FROM workflow_runs r WHERE r.workflow_id = w.id) AS run_count
       FROM workflows w WHERE w.user_id = ? ORDER BY w.id`, req.user.id);
  res.json(rows.map(parseWorkflow));
});

r.get('/workflows/activity', async (req, res) => {
  res.json(await q.all(
    `SELECT m.*, w.name AS workflow_name, b.invitee_name, b.start_utc, e.name AS event_name
       FROM scheduled_messages m
       LEFT JOIN workflows w ON w.id = m.workflow_id
       JOIN bookings b ON b.id = m.booking_id JOIN event_types e ON e.id = b.event_type_id
      WHERE m.user_id = ? ORDER BY m.send_at DESC LIMIT 300`, req.user.id));
});

r.get('/workflows/runs', async (req, res) => {
  const wf = req.query.workflow_id ? Number(req.query.workflow_id) : null;
  res.json((await q.all(
    `SELECT r.*, w.name AS workflow_name, b.invitee_name, b.start_utc, e.name AS event_name
       FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id
       JOIN bookings b ON b.id = r.booking_id JOIN event_types e ON e.id = b.event_type_id
      WHERE r.user_id = ? AND (CAST(? AS INTEGER) IS NULL OR r.workflow_id = ?)
      ORDER BY CASE WHEN r.status IN ('scheduled','waiting') THEN 0 ELSE 1 END, COALESCE(r.updated_at, r.created_at) DESC LIMIT 300`,
    req.user.id, wf, wf)).map((x) => ({ ...x, log: JSON.parse(x.log || '[]') })));
});

r.get('/workflows/:id', async (req, res) => {
  const w = await ownWorkflow(req);
  w ? res.json(parseWorkflow(w)) : bad(res, 'Not found', 404);
});

// send one email / WhatsApp step to yourself, to check it before it goes to invitees
r.post('/workflows/test-step', async (req, res) => {
  try { res.json(await sendTestStep(req.user, req.body?.step)); } catch (e) { bad(res, e.message); }
});

r.post('/workflows', async (req, res) => {
  try {
    const id = await insertWorkflow(req.user.id, await workflowBody(req.body, req.user.id));
    await rescheduleWorkflow(id);
    res.json(parseWorkflow(await q.get('SELECT * FROM workflows WHERE id = ?', id)));
  } catch (e) { bad(res, e.message); }
});

r.put('/workflows/:id', async (req, res) => {
  const w = await ownWorkflow(req);
  if (!w) return bad(res, 'Not found', 404);
  try {
    const f = await workflowBody({ ...parseWorkflow(w), ...req.body }, req.user.id);
    await q.run(`UPDATE workflows SET name=?, triggers=?, steps=?, apply_all=?, event_type_ids=?, active=?, trigger=?, channel=? WHERE id=?`,
      f.name, JSON.stringify(f.triggers), JSON.stringify(f.steps), f.apply_all ? 1 : 0, JSON.stringify(f.event_type_ids),
      f.active ? 1 : 0, f.trigger, f.channel, w.id);
    await rescheduleWorkflow(w.id);
    res.json(parseWorkflow(await q.get('SELECT * FROM workflows WHERE id = ?', w.id)));
  } catch (e) { bad(res, e.message); }
});

r.post('/workflows/:id/duplicate', async (req, res) => {
  const w = parseWorkflow(await ownWorkflow(req));
  if (!w) return bad(res, 'Not found', 404);
  const id = await insertWorkflow(req.user.id, { ...w, name: `${w.name} (copy)`, active: false });
  res.json(parseWorkflow(await q.get('SELECT * FROM workflows WHERE id = ?', id)));
});

r.delete('/workflows/:id', async (req, res) => {
  const w = await ownWorkflow(req);
  if (!w) return bad(res, 'Not found', 404);
  await q.run('DELETE FROM workflows WHERE id = ?', w.id); // runs cascade
  res.json({ ok: true });
});

/* ---------------- Integrations status (WABA + Email pages live in routes-accounts.js) ---------------- */
r.get('/integrations/status', async (req, res) => {
  const smtp = await resolveSmtp(req.user.id), wa = await resolveWa(req.user.id);
  res.json({
    email: smtp ? { source: smtp.source, label: smtp.label } : null,
    whatsapp: wa ? { source: wa.source, label: wa.label } : null,
    email_accounts: (await q.get('SELECT COUNT(*) AS n FROM email_accounts WHERE user_id = ?', req.user.id)).n,
    whatsapp_accounts: (await q.get('SELECT COUNT(*) AS n FROM whatsapp_accounts WHERE user_id = ?', req.user.id)).n,
    supabase: supabaseStatus(req.user),
  });
});

export default r;
