import { Router } from 'express';
import { q } from './db.js';
import { requireAuth } from './auth.js';
import {
  waAccountToWa, emailAccountToSmtp, fetchPhoneInfo, fetchTemplates, verifySmtp, sendEmail, sendWhatsApp,
} from './notify.js';

const r = Router();
r.use(requireAuth);

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const mask = (s) => (s ? `••••••••${String(s).slice(-4)}` : '');
const isMasked = (v) => typeof v === 'string' && v.startsWith('••••');

async function ensureDefault(table, userId) {
  if (!(await q.get(`SELECT 1 FROM ${table} WHERE user_id = ? AND is_default = 1`, userId))) {
    const first = await q.get(`SELECT id FROM ${table} WHERE user_id = ? ORDER BY id LIMIT 1`, userId);
    if (first) await q.run(`UPDATE ${table} SET is_default = 1 WHERE id = ?`, first.id);
  }
}

async function setDefault(table, userId, id) {
  await q.tx(async () => {
    await q.run(`UPDATE ${table} SET is_default = 0 WHERE user_id = ?`, userId);
    await q.run(`UPDATE ${table} SET is_default = 1 WHERE id = ? AND user_id = ?`, id, userId);
  });
}

/* ============================ WhatsApp (WABA) ============================ */

const waOut = async (a) => ({
  id: a.id, label: a.label, phone_number_id: a.phone_number_id, waba_id: a.waba_id || '', api_version: a.api_version,
  access_token: mask(a.access_token), display_phone: a.display_phone, verified_name: a.verified_name,
  quality_rating: a.quality_rating, source: a.source, status: a.status, status_message: a.status_message, is_default: !!a.is_default,
  templates: JSON.parse(a.templates_json || '[]'), templates_synced_at: a.templates_synced_at, created_at: a.created_at,
  workflows: (await q.get('SELECT COUNT(*) AS n FROM workflows WHERE wa_account_id = ?', a.id)).n,
});
const ownWa = async (req) => q.get('SELECT * FROM whatsapp_accounts WHERE id = ? AND user_id = ?', req.params.id, req.user.id);

/** Verify the number and (if WABA ID present) pull templates; store results on the row. */
async function refreshWa(id) {
  const a = await q.get('SELECT * FROM whatsapp_accounts WHERE id = ?', id);
  const wa = waAccountToWa(a);
  try {
    const info = await fetchPhoneInfo(wa);
    await q.run(`UPDATE whatsapp_accounts SET status='connected', status_message=NULL, display_phone=?, verified_name=?, quality_rating=? WHERE id=?`,
      info.display_phone_number || null, info.verified_name || null, info.quality_rating || null, id);
  } catch (e) {
    await q.run(`UPDATE whatsapp_accounts SET status='error', status_message=? WHERE id=?`, e.message, id);
    return;
  }
  if (a.waba_id) {
    try {
      const templates = await fetchTemplates(wa);
      await q.run(`UPDATE whatsapp_accounts SET templates_json=?, templates_synced_at=? WHERE id=?`, JSON.stringify(templates), new Date().toISOString(), id);
    } catch (e) {
      await q.run(`UPDATE whatsapp_accounts SET status_message=? WHERE id=?`, `Connected, but templates could not be loaded: ${e.message}`, id);
    }
  }
}

function waFields(b, cur = {}) {
  const f = {
    label: (b.label ?? cur.label ?? '').trim(),
    phone_number_id: String(b.phone_number_id ?? cur.phone_number_id ?? '').trim(),
    waba_id: String(b.waba_id ?? cur.waba_id ?? '').trim() || null,
    access_token: isMasked(b.access_token) || b.access_token === undefined ? cur.access_token : String(b.access_token).trim(),
    api_version: (b.api_version || cur.api_version || 'v21.0').trim(),
  };
  if (!f.label) throw new Error('Give this account a name.');
  if (!/^\d{6,}$/.test(f.phone_number_id)) throw new Error('Phone number ID should be the numeric ID from Meta (not the phone number).');
  if (f.waba_id && !/^\d{6,}$/.test(f.waba_id)) throw new Error('WhatsApp Business Account ID should be numeric.');
  if (!f.access_token) throw new Error('Access token is required.');
  return f;
}

r.get('/whatsapp-accounts', async (req, res) => {
  res.json(await Promise.all((await q.all('SELECT * FROM whatsapp_accounts WHERE user_id = ? ORDER BY is_default DESC, id', req.user.id)).map(waOut)));
});

r.post('/whatsapp-accounts', async (req, res) => {
  let f;
  try { f = waFields(req.body || {}); } catch (e) { return bad(res, e.message); }
  const { id } = await q.run(
    `INSERT INTO whatsapp_accounts (user_id, label, phone_number_id, waba_id, access_token, api_version) VALUES (?, ?, ?, ?, ?, ?)`,
    req.user.id, f.label, f.phone_number_id, f.waba_id, f.access_token, f.api_version);
  await ensureDefault('whatsapp_accounts', req.user.id);
  await refreshWa(id);
  res.json(await waOut(await q.get('SELECT * FROM whatsapp_accounts WHERE id = ?', id)));
});

r.put('/whatsapp-accounts/:id', async (req, res) => {
  const cur = await ownWa(req);
  if (!cur) return bad(res, 'Not found', 404);
  let f;
  try { f = waFields(req.body || {}, cur); } catch (e) { return bad(res, e.message); }
  await q.run(`UPDATE whatsapp_accounts SET label=?, phone_number_id=?, waba_id=?, access_token=?, api_version=?, status='unverified' WHERE id=?`,
    f.label, f.phone_number_id, f.waba_id, f.access_token, f.api_version, cur.id);
  await refreshWa(cur.id);
  res.json(await waOut(await q.get('SELECT * FROM whatsapp_accounts WHERE id = ?', cur.id)));
});

r.post('/whatsapp-accounts/:id/refresh', async (req, res) => {
  const cur = await ownWa(req);
  if (!cur) return bad(res, 'Not found', 404);
  await refreshWa(cur.id);
  res.json(await waOut(await q.get('SELECT * FROM whatsapp_accounts WHERE id = ?', cur.id)));
});

r.post('/whatsapp-accounts/:id/default', async (req, res) => {
  if (!(await ownWa(req))) return bad(res, 'Not found', 404);
  await setDefault('whatsapp_accounts', req.user.id, req.params.id);
  res.json({ ok: true });
});

r.post('/whatsapp-accounts/:id/test', async (req, res) => {
  const cur = await ownWa(req);
  if (!cur) return bad(res, 'Not found', 404);
  const { to, template = 'hello_world', lang = 'en_US', params = [] } = req.body || {};
  if ((to || '').replace(/\D/g, '').length < 8) return bad(res, 'Enter the recipient number with country code.');
  try {
    const r2 = await sendWhatsApp(waAccountToWa(cur), { to, template, lang, params });
    res.json({ ok: true, id: r2.id });
  } catch (e) { bad(res, e.message); }
});

r.delete('/whatsapp-accounts/:id', async (req, res) => {
  const cur = await ownWa(req);
  if (!cur) return bad(res, 'Not found', 404);
  await q.run('UPDATE workflows SET wa_account_id = NULL WHERE wa_account_id = ?', cur.id);
  await q.run('DELETE FROM whatsapp_accounts WHERE id = ?', cur.id);
  await ensureDefault('whatsapp_accounts', req.user.id);
  res.json({ ok: true });
});

/* ================================ Email ================================ */

const emailOut = async (a) => ({
  id: a.id, label: a.label, provider: a.provider, host: a.host, port: a.port, secure: !!a.secure, username: a.username,
  password: mask(a.password), from_name: a.from_name || '', from_email: a.from_email, reply_to: a.reply_to || '',
  status: a.status, status_message: a.status_message, is_default: !!a.is_default, created_at: a.created_at,
  workflows: (await q.get('SELECT COUNT(*) AS n FROM workflows WHERE email_account_id = ?', a.id)).n,
});
const ownEmail = async (req) => q.get('SELECT * FROM email_accounts WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
const PROVIDERS = ['zoho_mail', 'zeptomail', 'gmail', 'outlook', 'custom'];

function emailFields(b, cur = {}) {
  const f = {
    label: (b.label ?? cur.label ?? '').trim(),
    provider: PROVIDERS.includes(b.provider) ? b.provider : cur.provider || 'custom',
    host: (b.host ?? cur.host ?? '').trim(),
    port: Number(b.port ?? cur.port) || 465,
    secure: (b.secure ?? cur.secure) ? 1 : 0,
    username: (b.username ?? cur.username ?? '').trim(),
    password: isMasked(b.password) || b.password === undefined ? cur.password : String(b.password),
    from_name: (b.from_name ?? cur.from_name ?? '').trim() || null,
    from_email: (b.from_email ?? cur.from_email ?? '').trim(),
    reply_to: (b.reply_to ?? cur.reply_to ?? '').trim() || null,
  };
  if (!f.label) throw new Error('Give this sender a name.');
  if (!f.host) throw new Error('SMTP host is required.');
  if (!f.username || !f.password) throw new Error('SMTP username and password are required.');
  if (!/^\S+@\S+\.\S+$/.test(f.from_email)) throw new Error('A valid "From" email address is required.');
  return f;
}

async function verifyEmail(id) {
  const a = await q.get('SELECT * FROM email_accounts WHERE id = ?', id);
  try {
    await verifySmtp(emailAccountToSmtp(a));
    await q.run(`UPDATE email_accounts SET status='connected', status_message=NULL WHERE id=?`, id);
  } catch (e) {
    await q.run(`UPDATE email_accounts SET status='error', status_message=? WHERE id=?`, e.message, id);
  }
}

r.get('/email-accounts', async (req, res) => {
  res.json(await Promise.all((await q.all('SELECT * FROM email_accounts WHERE user_id = ? ORDER BY is_default DESC, id', req.user.id)).map(emailOut)));
});

r.post('/email-accounts', async (req, res) => {
  let f;
  try { f = emailFields(req.body || {}); } catch (e) { return bad(res, e.message); }
  const cols = Object.keys(f);
  const { id } = await q.run(`INSERT INTO email_accounts (user_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`, req.user.id, ...Object.values(f));
  await ensureDefault('email_accounts', req.user.id);
  await verifyEmail(id);
  res.json(await emailOut(await q.get('SELECT * FROM email_accounts WHERE id = ?', id)));
});

r.put('/email-accounts/:id', async (req, res) => {
  const cur = await ownEmail(req);
  if (!cur) return bad(res, 'Not found', 404);
  let f;
  try { f = emailFields(req.body || {}, cur); } catch (e) { return bad(res, e.message); }
  await q.run(`UPDATE email_accounts SET ${Object.keys(f).map((k) => `${k} = ?`).join(', ')}, status='unverified' WHERE id = ?`, ...Object.values(f), cur.id);
  await verifyEmail(cur.id);
  res.json(await emailOut(await q.get('SELECT * FROM email_accounts WHERE id = ?', cur.id)));
});

r.post('/email-accounts/:id/verify', async (req, res) => {
  const cur = await ownEmail(req);
  if (!cur) return bad(res, 'Not found', 404);
  await verifyEmail(cur.id);
  res.json(await emailOut(await q.get('SELECT * FROM email_accounts WHERE id = ?', cur.id)));
});

r.post('/email-accounts/:id/default', async (req, res) => {
  if (!(await ownEmail(req))) return bad(res, 'Not found', 404);
  await setDefault('email_accounts', req.user.id, req.params.id);
  res.json({ ok: true });
});

r.post('/email-accounts/:id/test', async (req, res) => {
  const cur = await ownEmail(req);
  if (!cur) return bad(res, 'Not found', 404);
  const to = req.body?.to || req.user.email;
  try {
    await sendEmail(emailAccountToSmtp(cur), {
      to, subject: 'Slotly test email',
      text: `This is a test from your "${cur.label}" sender. Your email integration works!`,
      html: `<p>This is a test from your <b>${cur.label.replace(/</g, '&lt;')}</b> sender. Your email integration works!</p>`,
    });
    res.json({ ok: true });
  } catch (e) { bad(res, e.message); }
});

r.delete('/email-accounts/:id', async (req, res) => {
  const cur = await ownEmail(req);
  if (!cur) return bad(res, 'Not found', 404);
  await q.run('UPDATE workflows SET email_account_id = NULL WHERE email_account_id = ?', cur.id);
  await q.run('DELETE FROM email_accounts WHERE id = ?', cur.id);
  await ensureDefault('email_accounts', req.user.id);
  res.json({ ok: true });
});

export default r;
