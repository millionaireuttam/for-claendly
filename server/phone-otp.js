/* Phone sign-up / login with a one-time code.
 *
 * Supabase Auth creates and checks the code; the SMS itself is delivered by whatever
 * Supabase uses for phone auth (here: MyOTP.App through the "Send SMS" auth hook).
 * Slotly only asks Supabase to send a code and then to verify it, using the project's
 * publishable (public) key, so no SMS-provider secret ever lives in this app.
 * Once Supabase confirms the code, Slotly signs the person in with its own session. */

const BASE = () => (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const KEY = () => (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

export const phoneOtpEnabled = () => !!(BASE() && KEY());

/** "+91 98765-43210" -> "+919876543210"; null when it isn't a full international number. */
export function normalizePhone(raw) {
  let s = String(raw ?? '').trim().replace(/[\s().-]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}

/** "+919876543210" -> "+91 ••••••3210" (for messages, so full numbers don't end up in logs or toasts). */
export const maskPhone = (p) => `${p.slice(0, 3)} ••••••${p.slice(-4)}`;

async function auth(path, body, token) {
  let res;
  try {
    res = await fetch(`${BASE()}/auth/v1/${path}`, {
      method: 'POST',
      headers: { apikey: KEY(), 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    throw new Error('Could not reach the sign-in service. Please try again in a moment.');
  }
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

const msgOf = (d) => String(d?.msg || d?.message || d?.error_description || d?.error || '');

/** Ask Supabase to text a code to `phone` (E.164). Throws a readable error. */
export async function sendCode(phone) {
  const r = await auth('otp', { phone, create_user: true, channel: 'sms' });
  if (r.ok) return;
  const m = msgOf(r.data);
  if (r.status === 429 || /seconds|rate limit|too many/i.test(m)) {
    const wait = m.match(/after (\d+) seconds?/i)?.[1];
    throw Object.assign(new Error(wait ? `Please wait ${wait} seconds before asking for another code.` : 'Too many codes requested. Please wait a few minutes and try again.'), { status: 429 });
  }
  if (/invalid.*phone|phone.*invalid/i.test(m)) throw new Error('That phone number looks invalid. Include the country code, e.g. +91 98765 43210.');
  if (/provider|sms|hook/i.test(m)) throw Object.assign(new Error("We couldn't send the code right now. Please try again shortly."), { status: 502, detail: m });
  throw Object.assign(new Error("We couldn't send the code. Please try again."), { status: 502, detail: m });
}

/** Check the code. Returns { supabase_id, phone } of the verified Supabase user, or throws. */
export async function verifyCode(phone, code) {
  const r = await auth('verify', { type: 'sms', phone, token: code });
  if (!r.ok || !r.data?.user?.id) {
    const m = msgOf(r.data);
    if (r.status === 429) throw Object.assign(new Error('Too many attempts. Please wait a few minutes and try again.'), { status: 429 });
    // Supabase says 'Token has expired or is invalid' for both, so the message covers both
    throw Object.assign(new Error('That code is wrong or has expired. Check the SMS, or tap Resend code.'), { status: 400, wrongCode: true, detail: m });
  }
  // Slotly keeps its own session; end the Supabase one right away (best effort)
  if (r.data.access_token) auth('logout?scope=local', {}, r.data.access_token).catch(() => {});
  return { supabase_id: r.data.user.id, phone: `+${String(r.data.user.phone || phone).replace(/^\+/, '')}` };
}
