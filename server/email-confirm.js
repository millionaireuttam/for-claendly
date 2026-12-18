/* "Confirm your email" — sent when someone signs up (email or phone sign-up).
 *
 * The account works right away; until the link is clicked the app shows a reminder with "Resend".
 * users.email_confirmed: NULL = never asked (accounts from before this feature, or no mailbox set up),
 * 0 = waiting for the click, 1 = confirmed. Links last 3 days; only a SHA-256 of the token is stored. */
import { randomBytes, createHash } from 'node:crypto';
import { q } from './db.js';
import { sendEmail } from './notify.js';
import { platformSmtp, siteUrl } from './password-reset.js';

const LINK_HOURS = 72;
const RESEND_SECONDS = 60;
const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Can this server send confirmation emails? (same platform mailbox as password resets) */
export const confirmEmailEnabled = () => !!platformSmtp();

/** Email a confirmation link. `welcome` = first email after sign-up (adds a short welcome).
 *  Returns false when one was sent less than a minute ago. */
export async function sendConfirmEmail(user, { welcome = false } = {}) {
  const last = await q.get('SELECT created_at FROM email_confirmations WHERE user_id = ? ORDER BY id DESC LIMIT 1', user.id);
  if (last && Date.now() - Date.parse(last.created_at) < RESEND_SECONDS * 1000) return false;
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  await q.run('UPDATE email_confirmations SET used_at = ? WHERE user_id = ? AND used_at IS NULL', now.toISOString(), user.id);
  await q.run('INSERT INTO email_confirmations (user_id, email, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
    user.id, user.email, sha(token), new Date(now.getTime() + LINK_HOURS * 3600000).toISOString(), now.toISOString());

  const site = siteUrl();
  const link = `${site}/confirm-email?token=${token}`;
  const first = String(user.name || '').split(' ')[0] || 'there';
  const intro = welcome
    ? `Welcome to Slotly! Your account is ready. Please confirm that ${user.email} is your email address, so booking notifications and password resets reach you.`
    : `Please confirm that ${user.email} is the email address for your Slotly account.`;
  const text = `Hi ${first},\n\n${intro}\n\nConfirm your email:\n${link}\n\n`
    + `This link expires in ${LINK_HOURS / 24} days.\n`
    + (welcome ? `Your booking page: ${site}/${user.username}\n\n` : '\n')
    + `If you didn't create a Slotly account, you can ignore this email.\n\n— Slotly`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#0a2540;max-width:520px">
<p>Hi ${esc(first)},</p>
<p>${esc(intro)}</p>
<p><a href="${link}" style="display:inline-block;background:#006bff;color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:bold">Confirm my email</a></p>
${welcome ? `<p>Your booking page: <a href="${site}/${esc(user.username)}">${esc(site.replace(/^https?:\/\//, ''))}/${esc(user.username)}</a></p>` : ''}
<p style="color:#5b6b82;font-size:13px">This link expires in ${LINK_HOURS / 24} days. If the button doesn't work, copy this link:<br>${esc(link)}</p>
<p style="color:#5b6b82;font-size:13px">If you didn't create a Slotly account, you can ignore this email.</p></div>`;
  await sendEmail(platformSmtp(), {
    to: user.email, subject: welcome ? 'Welcome to Slotly — please confirm your email' : 'Confirm your email for Slotly', text, html,
  });
  return true;
}

/** Mark the email confirmed from a link. Returns the user, or null when the link is bad / expired /
 *  used, or the account's email changed since it was sent. */
export async function confirmByToken(token) {
  if (!/^[\w-]{20,100}$/.test(String(token || ''))) return null;
  const row = await q.get('SELECT * FROM email_confirmations WHERE token_hash = ?', sha(token));
  if (!row) return null;
  const user = await q.get('SELECT * FROM users WHERE id = ?', row.user_id);
  if (!user || user.email !== row.email) return null;
  if (Number(user.email_confirmed) === 1) return user;            // clicked again: already done
  if (row.used_at || Date.parse(row.expires_at) < Date.now()) return null;
  const now = new Date().toISOString();
  await q.run('UPDATE email_confirmations SET used_at = ? WHERE user_id = ? AND used_at IS NULL', now, user.id);
  await q.run('UPDATE users SET email_confirmed = 1 WHERE id = ?', user.id);
  return { ...user, email_confirmed: 1 };
}
