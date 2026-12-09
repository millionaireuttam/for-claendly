import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { q } from './db.js';
import { requireAuth } from './auth.js';
import { graph, waAccountToWa, fetchTemplates, fetchPhoneInfo } from './notify.js';

/* =====================================================================
 * WhatsApp Business management (Meta Cloud API)
 *  - Embedded Signup: the "Apply / connect with Facebook" popup
 *  - Message templates: create, delete, sync
 *  - Phone numbers on a WABA, business profile, message log
 *  - Webhook for delivery statuses (sent → delivered → read)
 * ===================================================================== */

const API_VERSION = () => process.env.WA_API_VERSION || 'v21.0';
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

export const webhookRouter = Router();
const r = Router();
r.use(requireAuth);

const ownWa = async (req, id = req.params.id) => q.get('SELECT * FROM whatsapp_accounts WHERE id = ? AND user_id = ?', id, req.user.id);
function needWaba(res, a) {
  if (!a) { bad(res, 'Account not found', 404); return false; }
  if (!a.waba_id) { bad(res, 'This number has no WhatsApp Business Account ID. Edit it and add the WABA ID first.'); return false; }
  return true;
}

async function syncTemplates(id) {
  const a = await q.get('SELECT * FROM whatsapp_accounts WHERE id = ?', id);
  const templates = await fetchTemplates(waAccountToWa(a));
  await q.run('UPDATE whatsapp_accounts SET templates_json = ?, templates_synced_at = ? WHERE id = ?', JSON.stringify(templates), new Date().toISOString(), id);
  return templates;
}

/* ---------------------------- Embedded Signup ---------------------------- */

r.get('/whatsapp/embedded-config', async (req, res) => {
  const { META_APP_ID, META_APP_SECRET, META_CONFIG_ID } = process.env;
  res.json({
    enabled: !!(META_APP_ID && META_APP_SECRET && META_CONFIG_ID),
    appId: META_APP_ID || null,
    configId: META_CONFIG_ID || null,
    apiVersion: API_VERSION(),
    missing: ['META_APP_ID', 'META_APP_SECRET', 'META_CONFIG_ID'].filter((k) => !process.env[k]),
  });
});

/**
 * Finish Embedded Signup: the browser popup returns a short-lived `code` plus the
 * WABA ID + phone number ID the customer picked. We exchange the code for a
 * business integration token, subscribe our app to the WABA (for webhooks),
 * register the number for Cloud API, and save it as a connected account.
 */
r.post('/whatsapp/embedded-signup', async (req, res) => {
  const { code, waba_id, phone_number_id, pin, label } = req.body || {};
  const { META_APP_ID, META_APP_SECRET } = process.env;
  if (!META_APP_ID || !META_APP_SECRET) return bad(res, 'Embedded Signup is not configured on this server.');
  if (!code || !/^\d+$/.test(waba_id || '') || !/^\d+$/.test(phone_number_id || ''))
    return bad(res, 'Signup did not return a WhatsApp Business Account and phone number. Please finish all steps in the popup.');

  const v = API_VERSION();
  let token;
  try {
    const url = `https://graph.facebook.com/${v}/oauth/access_token?client_id=${encodeURIComponent(META_APP_ID)}`
      + `&client_secret=${encodeURIComponent(META_APP_SECRET)}&code=${encodeURIComponent(code)}`;
    const data = await fetch(url).then((x) => x.json());
    if (!data.access_token) throw new Error(data.error?.message || 'Could not exchange the signup code');
    token = data.access_token;
  } catch (e) { return bad(res, `Meta token exchange failed: ${e.message}`); }

  const wa = { token, version: v, phoneNumberId: phone_number_id, wabaId: waba_id };
  const notes = [];
  try { await graph(wa, `${waba_id}/subscribed_apps`, { method: 'POST' }); } catch (e) { notes.push(`Webhook subscription: ${e.message}`); }
  if (pin) {
    if (!/^\d{6}$/.test(pin)) return bad(res, 'The two-step verification PIN must be 6 digits.');
    try {
      await graph(wa, `${phone_number_id}/register`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', pin }) });
    } catch (e) { notes.push(`Number registration: ${e.message}`); }
  }

  let info = {};
  try { info = await fetchPhoneInfo(wa); } catch (e) { notes.push(e.message); }
  const existing = await q.get('SELECT id FROM whatsapp_accounts WHERE user_id = ? AND phone_number_id = ?', req.user.id, phone_number_id);
  let id;
  if (existing) {
    id = existing.id;
    await q.run(`UPDATE whatsapp_accounts SET waba_id=?, access_token=?, api_version=?, source='embedded_signup' WHERE id=?`, waba_id, token, v, id);
  } else {
    const isFirst = !(await q.get('SELECT 1 FROM whatsapp_accounts WHERE user_id = ?', req.user.id));
    id = (await q.run(
      `INSERT INTO whatsapp_accounts (user_id, label, phone_number_id, waba_id, access_token, api_version, source, is_default)
       VALUES (?, ?, ?, ?, ?, ?, 'embedded_signup', ?)`,
      req.user.id, (label || info.verified_name || 'WhatsApp Business').slice(0, 80), phone_number_id, waba_id, token, v,
      isFirst ? 1 : 0)).id;
  }
  await q.run(`UPDATE whatsapp_accounts SET status=?, status_message=?, display_phone=?, verified_name=?, quality_rating=? WHERE id=?`,
    info.display_phone_number ? 'connected' : 'error', notes.join(' · ') || null,
    info.display_phone_number || null, info.verified_name || null, info.quality_rating || null, id);
  try { await syncTemplates(id); } catch { /* templates are optional at this point */ }
  res.json({ id, notes });
});

/* ------------------------------- Templates ------------------------------- */

r.post('/whatsapp-accounts/:id/templates/sync', async (req, res) => {
  const a = await ownWa(req);
  if (!needWaba(res, a)) return;
  try { res.json(await syncTemplates(a.id)); } catch (e) { bad(res, e.message); }
});

const VAR_RE = /\{\{\s*(\d+)\s*\}\}/g;
const varNums = (t) => [...String(t || '').matchAll(VAR_RE)].map((m) => Number(m[1]));
function checkVars(text, examples, where) {
  const nums = [...new Set(varNums(text))].sort((x, y) => x - y);
  nums.forEach((n, i) => { if (n !== i + 1) throw new Error(`${where}: variables must be numbered {{1}}, {{2}}, … in order.`); });
  if (nums.length && (!Array.isArray(examples) || examples.slice(0, nums.length).some((e) => !String(e || '').trim())))
    throw new Error(`${where}: Meta requires a sample value for every variable.`);
  return nums.length;
}

r.post('/whatsapp-accounts/:id/templates', async (req, res) => {
  const a = await ownWa(req);
  if (!needWaba(res, a)) return;
  const b = req.body || {};
  try {
    const name = String(b.name || '').trim();
    if (!/^[a-z0-9_]{1,512}$/.test(name)) throw new Error('Template name: use only lowercase letters, numbers and underscores.');
    if (!['UTILITY', 'MARKETING', 'AUTHENTICATION'].includes(b.category)) throw new Error('Choose a category.');
    if (!b.language) throw new Error('Choose a language.');
    if (!b.body?.trim()) throw new Error('Body text is required.');
    if (b.body.length > 1024) throw new Error('Body text can be at most 1024 characters.');
    const components = [];
    if (b.header?.trim()) {
      if (b.header.length > 60) throw new Error('Header can be at most 60 characters.');
      const n = checkVars(b.header, b.header_examples, 'Header');
      if (n > 1) throw new Error('Header can contain only one variable ({{1}}).');
      components.push({ type: 'HEADER', format: 'TEXT', text: b.header.trim(), ...(n ? { example: { header_text: [b.header_examples[0]] } } : {}) });
    }
    const nb = checkVars(b.body, b.body_examples, 'Body');
    components.push({ type: 'BODY', text: b.body.trim(), ...(nb ? { example: { body_text: [b.body_examples.slice(0, nb).map(String)] } } : {}) });
    if (b.footer?.trim()) {
      if (b.footer.length > 60) throw new Error('Footer can be at most 60 characters.');
      components.push({ type: 'FOOTER', text: b.footer.trim() });
    }
    const buttons = (b.buttons || []).filter((x) => x.text?.trim()).map((x) => {
      if (x.type === 'URL') {
        if (!/^https?:\/\/\S+$/.test(x.url || '')) throw new Error(`Button "${x.text}": enter a valid URL.`);
        return { type: 'URL', text: x.text.trim(), url: x.url.trim() };
      }
      if (x.type === 'PHONE_NUMBER') {
        if ((x.phone_number || '').replace(/\D/g, '').length < 8) throw new Error(`Button "${x.text}": enter a phone number with country code.`);
        return { type: 'PHONE_NUMBER', text: x.text.trim(), phone_number: x.phone_number.trim() };
      }
      return { type: 'QUICK_REPLY', text: x.text.trim() };
    });
    if (buttons.length > 10) throw new Error('At most 10 buttons.');
    if (buttons.length) components.push({ type: 'BUTTONS', buttons });

    const created = await graph(waAccountToWa(a), `${a.waba_id}/message_templates`, {
      method: 'POST', body: JSON.stringify({ name, language: b.language, category: b.category, components }),
    });
    let templates = [];
    try { templates = await syncTemplates(a.id); } catch { /* ignore */ }
    res.json({ id: created.id, status: created.status, templates });
  } catch (e) { bad(res, e.message); }
});

r.delete('/whatsapp-accounts/:id/templates/:name', async (req, res) => {
  const a = await ownWa(req);
  if (!needWaba(res, a)) return;
  try {
    await graph(waAccountToWa(a), `${a.waba_id}/message_templates?name=${encodeURIComponent(req.params.name)}`, { method: 'DELETE' });
    res.json(await syncTemplates(a.id));
  } catch (e) { bad(res, e.message); }
});

/* ---------------------------- Phone numbers ---------------------------- */

r.get('/whatsapp-accounts/:id/phone-numbers', async (req, res) => {
  const a = await ownWa(req);
  if (!needWaba(res, a)) return;
  try {
    const data = await graph(waAccountToWa(a),
      `${a.waba_id}/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating,code_verification_status,name_status,messaging_limit_tier,status,platform_type`);
    const mine = new Set(await q.all('SELECT phone_number_id FROM whatsapp_accounts WHERE user_id = ?', req.user.id).map((x) => x.phone_number_id));
    res.json((data.data || []).map((n) => ({ ...n, connected: mine.has(n.id) })));
  } catch (e) { bad(res, e.message); }
});

/** Add another number from the same WABA as its own sender (shares the token). */
r.post('/whatsapp-accounts/:id/phone-numbers/:pnid/connect', async (req, res) => {
  const a = await ownWa(req);
  if (!needWaba(res, a)) return;
  if (await q.get('SELECT 1 FROM whatsapp_accounts WHERE user_id = ? AND phone_number_id = ?', req.user.id, req.params.pnid))
    return bad(res, 'This number is already connected.');
  const wa = { ...waAccountToWa(a), phoneNumberId: req.params.pnid };
  try {
    const info = await fetchPhoneInfo(wa);
    const { id } = await q.run(
      `INSERT INTO whatsapp_accounts (user_id, label, phone_number_id, waba_id, access_token, api_version, source, status,
         display_phone, verified_name, quality_rating, templates_json, templates_synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?, ?, ?)`,
      req.user.id, info.verified_name || info.display_phone_number, req.params.pnid, a.waba_id, a.access_token, a.api_version, a.source,
      info.display_phone_number, info.verified_name, info.quality_rating, a.templates_json, a.templates_synced_at);
    res.json({ id });
  } catch (e) { bad(res, e.message); }
});

r.post('/whatsapp-accounts/:id/register', async (req, res) => {
  const a = await ownWa(req);
  if (!a) return bad(res, 'Not found', 404);
  if (!/^\d{6}$/.test(req.body?.pin || '')) return bad(res, 'Enter a 6-digit PIN.');
  try {
    await graph(waAccountToWa(a), `${a.phone_number_id}/register`, { method: 'POST', body: JSON.stringify({ messaging_product: 'whatsapp', pin: req.body.pin }) });
    res.json({ ok: true });
  } catch (e) { bad(res, e.message); }
});

/* --------------------------- Business profile --------------------------- */

const PROFILE_FIELDS = 'about,address,description,email,profile_picture_url,websites,vertical';
const VERTICALS = ['UNDEFINED', 'OTHER', 'AUTO', 'BEAUTY', 'APPAREL', 'EDU', 'ENTERTAIN', 'EVENT_PLAN', 'FINANCE', 'GROCERY', 'GOVT',
  'HOTEL', 'HEALTH', 'NONPROFIT', 'PROF_SERVICES', 'RETAIL', 'TRAVEL', 'RESTAURANT', 'NOT_A_BIZ'];

r.get('/whatsapp-accounts/:id/profile', async (req, res) => {
  const a = await ownWa(req);
  if (!a) return bad(res, 'Not found', 404);
  try {
    const data = await graph(waAccountToWa(a), `${a.phone_number_id}/whatsapp_business_profile?fields=${PROFILE_FIELDS}`);
    res.json({ ...(data.data?.[0] || {}), verticals: VERTICALS });
  } catch (e) { bad(res, e.message); }
});

r.put('/whatsapp-accounts/:id/profile', async (req, res) => {
  const a = await ownWa(req);
  if (!a) return bad(res, 'Not found', 404);
  const b = req.body || {};
  if ((b.about || '').length > 139) return bad(res, '"About" can be at most 139 characters.');
  if ((b.description || '').length > 512) return bad(res, 'Description can be at most 512 characters.');
  const websites = (b.websites || []).map((w) => String(w).trim()).filter(Boolean).slice(0, 2);
  if (websites.some((w) => !/^https?:\/\//.test(w))) return bad(res, 'Websites must start with http:// or https://');
  try {
    await graph(waAccountToWa(a), `${a.phone_number_id}/whatsapp_business_profile`, {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp', about: b.about || undefined, address: b.address || undefined,
        description: b.description || undefined, email: b.email || undefined, websites,
        vertical: VERTICALS.includes(b.vertical) ? b.vertical : undefined,
      }),
    });
    res.json({ ok: true });
  } catch (e) { bad(res, e.message); }
});

/* ------------------------------ Message log ------------------------------ */

r.get('/whatsapp/messages', async (req, res) => {
  const rows = await q.all(
    `SELECT m.id, m.recipient_address, m.status, m.delivery_status, m.delivery_updated_at, m.error, m.preview, m.sent_at, m.send_at,
            w.name AS workflow_name, b.invitee_name, e.name AS event_name
       FROM scheduled_messages m LEFT JOIN workflows w ON w.id = m.workflow_id
       JOIN bookings b ON b.id = m.booking_id JOIN event_types e ON e.id = b.event_type_id
      WHERE m.user_id = ? AND m.channel = 'whatsapp' ORDER BY m.send_at DESC LIMIT 300`, req.user.id);
  const count = (fn) => rows.filter(fn).length;
  res.json({
    stats: {
      total: rows.length,
      sent: count((m) => m.status === 'sent'),
      delivered: count((m) => ['delivered', 'read'].includes(m.delivery_status)),
      read: count((m) => m.delivery_status === 'read'),
      failed: count((m) => m.status === 'failed' || m.delivery_status === 'failed'),
      simulated: count((m) => m.status === 'simulated'),
    },
    messages: rows,
  });
});

r.get('/whatsapp/webhook-info', async (req, res) => {
  res.json({
    callback_url: `${(process.env.PUBLIC_URL || process.env.APP_URL || 'http://localhost:4000').replace(/\/$/, '')}/api/webhooks/whatsapp`,
    verify_token_set: !!process.env.WA_WEBHOOK_VERIFY_TOKEN,
    signature_check: !!process.env.META_APP_SECRET,
  });
});

/* =============================== Webhook =============================== */
// Configure in Meta App → WhatsApp → Configuration → Webhook (subscribe to "messages").

webhookRouter.get('/webhooks/whatsapp', async (req, res) => {
  const token = process.env.WA_WEBHOOK_VERIFY_TOKEN;
  if (token && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === token) {
    return res.status(200).send(String(req.query['hub.challenge'] || ''));
  }
  res.sendStatus(403);
});

webhookRouter.post('/webhooks/whatsapp', async (req, res) => {
  const secret = process.env.META_APP_SECRET;
  if (secret) {
    const sig = String(req.headers['x-hub-signature-256'] || '');
    const expected = 'sha256=' + createHmac('sha256', secret).update(req.rawBody || Buffer.from('')).digest('hex');
    if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return res.sendStatus(401);
  }
  // update first, then acknowledge (a cloud function may stop as soon as it has answered)
  try {
    for (const entry of req.body?.entry || []) {
      for (const change of entry.changes || []) {
        for (const st of change.value?.statuses || []) {
          await q.run(`UPDATE scheduled_messages SET delivery_status = ?, delivery_updated_at = ?, error = COALESCE(?, error) WHERE provider_id = ?`,
            st.status, new Date(Number(st.timestamp) * 1000 || Date.now()).toISOString(),
            st.errors?.[0] ? `${st.errors[0].title || ''} ${st.errors[0].message || ''}`.trim() : null, st.id);
        }
      }
    }
  } catch (e) { console.error('[webhook] whatsapp', e); }
  res.sendStatus(200);
});

export default r;
