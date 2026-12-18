/* "Forgot password?" — reset by an emailed link or by a code sent to the phone.
 *
 * Email: a one-time link (random token, only its SHA-256 is stored), valid for 30 minutes,
 * sent from the platform mailbox (SMTP_* in the environment). Each new link cancels older ones.
 * Phone: handled in the routes with the same SMS code flow as phone login (phone-otp.js). */
import { randomBytes, createHash } from 'node:crypto';
import { q } from './db.js';
import { sendEmail } from './notify.js';
import { APP_URL } from './workflows.js';
import { normalizePhone } from './phone-otp.js';

const LINK_MINUTES = 30;
const RESEND_SECONDS = 60;
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');

/** The platform mailbox used for account emails, or null when none is set up. */
export function platformSmtp() {
  const env = process.env;
  if (!env.SMTP_HOST) return null;
  return { host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE === 'true', user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.SMTP_FROM || env.SMTP_USER };
}
export const emailResetEnabled = () => !!platformSmtp();

export const siteUrl = () => (process.env.PUBLIC_URL || APP_URL()).replace(/\/+$/, '');

/** "riya@example.com" -> "r***@example.com" */
export const maskEmail = (e) => { const [u, d] = String(e).split('@'); return `${u.slice(0, 1)}***@${d}`; };

/** Email a reset link to this user. Returns false when one was sent less than a minute ago. */
export async function sendResetEmail(user) {
  const last = await q.get('SELECT created_at FROM password_resets WHERE user_id = ? ORDER BY id DESC LIMIT 1', user.id);
  if (last && Date.now() - Date.parse(last.created_at) < RESEND_SECONDS * 1000) return false;
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  await q.run('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL', now.toISOString(), user.id);
  await q.run('INSERT INTO password_resets (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)',
    user.id, sha(token), new Date(now.getTime() + LINK_MINUTES * 60000).toISOString(), now.toISOString());
  const link = `${siteUrl()}/reset-password?token=${token}`;
  const first = String(user.name || '').split(' ')[0] || 'there';
  const text = `Hi ${first},\n\nSomeone (hopefully you) asked to reset the password for your Slotly account (${user.email}).\n\n`
    + `Choose a new password here:\n${link}\n\nThis link works once and expires in ${LINK_MINUTES} minutes.\n`
    + `If you didn't ask for this, you can ignore this email — your password stays the same.\n\n— Slotly`;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#0a2540;max-width:520px">
<p>Hi ${esc(first)},</p>
<p>Someone (hopefully you) asked to reset the password for your Slotly account (${esc(user.email)}).</p>
<p><a href="${link}" style="display:inline-block;background:#006bff;color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:bold">Choose a new password</a></p>
<p style="color:#5b6b82;font-size:13px">This link works once and expires in ${LINK_MINUTES} minutes. If the button doesn't work, copy this link:<br>${esc(link)}</p>
<p style="color:#5b6b82;font-size:13px">If you didn't ask for this, you can ignore this email — your password stays the same.</p></div>`;
  await sendEmail(platformSmtp(), { to: user.email, subject: 'Reset your Slotly password', text, html });
  return true;
}

/** The user a reset link belongs to, if the link is still valid. */
export async function userForToken(token) {
  if (!/^[\w-]{20,100}$/.test(String(token || ''))) return null;
  const row = await q.get('SELECT * FROM password_resets WHERE token_hash = ?', sha(token));
  if (!row || row.used_at || Date.parse(row.expires_at) < Date.now()) return null;
  return q.get('SELECT * FROM users WHERE id = ?', row.user_id);
}

/** Use up every open link of this user (after a successful reset). */
export const closeResets = (userId) =>
  q.run('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL', new Date().toISOString(), userId);

/** The account a phone number belongs to: its verified login phone, otherwise the one account
 *  whose WhatsApp number is that phone (null when none, or when several share it). */
export async function accountForPhone(phone) {
  const byLogin = await q.get('SELECT * FROM users WHERE login_phone = ?', phone);
  if (byLogin) return byLogin;
  const digits = phone.replace(/\D/g, '');
  const rows = (await q.all('SELECT * FROM users WHERE phone IS NOT NULL AND phone != ?', ''))
    .filter((u) => normalizePhone(u.phone) === phone || u.phone.replace(/\D/g, '') === digits);
  return rows.length === 1 ? rows[0] : null;
}
