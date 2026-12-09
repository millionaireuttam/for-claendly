import { Router } from 'express';
import { q } from './db.js';
import { requireAuth } from './auth.js';

/* =====================================================================
 * Payment gateways: each host connects their own Razorpay / Stripe /
 * PayPal / Cashfree / PhonePe account with their API keys. Keys are
 * stored only on this server and never sent back in full. "Check" makes
 * a harmless read-only call to the gateway to prove the keys work.
 * ===================================================================== */

const r = Router();
r.use(requireAuth);

const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const mask = (s) => (s ? `••••••••${String(s).slice(-4)}` : '');
const isMasked = (v) => typeof v === 'string' && v.startsWith('••••');
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'AED'];

/** Fields per gateway. secret: never returned in full. optional: may be blank. */
export const GATEWAYS = {
  razorpay: {
    name: 'Razorpay',
    fields: [
      { key: 'key_id', label: 'Key ID', pattern: /^rzp_(test|live)_\w+$/, hint: 'Starts with rzp_test_ or rzp_live_' },
      { key: 'key_secret', label: 'Key Secret', secret: true },
      { key: 'webhook_secret', label: 'Webhook secret', secret: true, optional: true },
    ],
    modeFrom: (c) => (c.key_id?.startsWith('rzp_live_') ? 'live' : 'test'),
  },
  stripe: {
    name: 'Stripe',
    fields: [
      { key: 'publishable_key', label: 'Publishable key', pattern: /^pk_(test|live)_\w+$/, hint: 'Starts with pk_test_ or pk_live_' },
      { key: 'secret_key', label: 'Secret key', secret: true, pattern: /^(sk|rk)_(test|live)_\w+$/, hint: 'Starts with sk_ (or rk_ for a restricted key)' },
      { key: 'webhook_secret', label: 'Webhook signing secret', secret: true, optional: true, pattern: /^whsec_\w+$/, hint: 'Starts with whsec_' },
    ],
    modeFrom: (c) => (/_live_/.test(c.secret_key || '') ? 'live' : 'test'),
  },
  paypal: {
    name: 'PayPal',
    fields: [
      { key: 'client_id', label: 'Client ID' },
      { key: 'client_secret', label: 'Client secret', secret: true },
    ],
  },
  cashfree: {
    name: 'Cashfree',
    fields: [
      { key: 'app_id', label: 'App ID (Client ID)' },
      { key: 'secret_key', label: 'Secret key', secret: true },
    ],
  },
  phonepe: {
    name: 'PhonePe',
    fields: [
      { key: 'client_id', label: 'Client ID' },
      { key: 'client_secret', label: 'Client secret', secret: true },
      { key: 'client_version', label: 'Client version', pattern: /^\d+$/, hint: 'A number, usually 1' },
    ],
  },
};

const creds = (a) => { try { return JSON.parse(a.credentials || '{}'); } catch { return {}; } };

const out = (a) => {
  const g = GATEWAYS[a.provider];
  const c = creds(a);
  const shown = {};
  for (const f of g?.fields || []) shown[f.key] = f.secret ? mask(c[f.key]) : c[f.key] || '';
  return {
    id: a.id, label: a.label, provider: a.provider, mode: a.mode, currency: a.currency, credentials: shown,
    account_name: a.account_name, status: a.status, status_message: a.status_message, is_default: !!a.is_default, created_at: a.created_at,
  };
};
const own = async (req) => q.get('SELECT * FROM payment_accounts WHERE id = ? AND user_id = ?', req.params.id, req.user.id);

function fields(b, cur = null) {
  const provider = cur ? cur.provider : b.provider;
  const g = GATEWAYS[provider];
  if (!g) throw new Error('Choose a payment gateway.');
  const old = cur ? creds(cur) : {};
  const c = {};
  for (const f of g.fields) {
    const v = b.credentials?.[f.key];
    c[f.key] = f.secret && (isMasked(v) || v === undefined) ? old[f.key] || '' : String(v ?? old[f.key] ?? '').trim();
    if (!c[f.key] && !f.optional) throw new Error(`${f.label} is required.`);
    if (c[f.key] && f.pattern && !f.pattern.test(c[f.key])) throw new Error(`${f.label} doesn't look right${f.hint ? ` (${f.hint})` : ''}.`);
  }
  const mode = g.modeFrom ? g.modeFrom(c) : b.mode === 'live' ? 'live' : 'test';
  if (provider === 'stripe' && !c.publishable_key.includes(`_${mode}_`)) throw new Error('Publishable key and secret key must both be test keys or both be live keys.');
  const label = String(b.label ?? cur?.label ?? '').trim() || `${g.name} (${mode})`;
  const currency = CURRENCIES.includes(b.currency) ? b.currency : cur?.currency || 'INR';
  return { label: label.slice(0, 80), provider, mode, currency, credentials: JSON.stringify(c) };
}

/* ----------------------------- key checks ----------------------------- */

const basic = (u, p) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
async function call(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(12000) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 200) }; }
  return { status: res.status, ok: res.ok, data };
}
const why = (d) => d?.error?.description || d?.error?.message || d?.error_description || d?.message || d?.error || 'unknown error';

/** Returns { account_name? } when the keys work; throws a readable error when they don't. */
async function checkKeys(a) {
  const c = creds(a);
  const live = a.mode === 'live';
  switch (a.provider) {
    case 'razorpay': {
      const r1 = await call('https://api.razorpay.com/v1/payments?count=1', { headers: { Authorization: basic(c.key_id, c.key_secret) } });
      if (r1.ok) return {};
      throw new Error(r1.status === 401 ? 'Razorpay rejected the Key ID / Key Secret.' : `Razorpay: ${why(r1.data)}`);
    }
    case 'stripe': {
      const auth = { Authorization: `Bearer ${c.secret_key}` };
      const r1 = await call('https://api.stripe.com/v1/account', { headers: auth });
      if (r1.ok) {
        const d = r1.data || {};
        return { account_name: d.settings?.dashboard?.display_name || d.business_profile?.name || d.email || null };
      }
      if (r1.status === 401) throw new Error('Stripe rejected the secret key.');
      const r2 = await call('https://api.stripe.com/v1/balance', { headers: auth }); // restricted keys may not read the account
      if (r2.ok) return {};
      throw new Error(`Stripe: ${why(r2.data)}`);
    }
    case 'paypal': {
      const host = live ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
      const r1 = await call(`${host}/v1/oauth2/token`, {
        method: 'POST', headers: { Authorization: basic(c.client_id, c.client_secret), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials',
      });
      if (r1.ok && r1.data?.access_token) return { account_name: r1.data.app_id || null };
      throw new Error(r1.status === 401 ? `PayPal rejected the Client ID / secret for ${live ? 'live' : 'sandbox'} mode.` : `PayPal: ${why(r1.data)}`);
    }
    case 'cashfree': {
      const host = live ? 'https://api.cashfree.com' : 'https://sandbox.cashfree.com';
      const r1 = await call(`${host}/pg/orders/slotly_key_check`, {
        headers: { 'x-client-id': c.app_id, 'x-client-secret': c.secret_key, 'x-api-version': '2023-08-01' },
      });
      if (r1.ok || r1.status === 404) return {}; // 404 "order not found" = the keys were accepted
      throw new Error(r1.status === 401 || r1.status === 403 ? `Cashfree rejected the App ID / secret for ${live ? 'production' : 'sandbox'}.` : `Cashfree: ${why(r1.data)}`);
    }
    case 'phonepe': {
      const url = live ? 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token' : 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token';
      const r1 = await call(url, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: c.client_id, client_version: c.client_version, client_secret: c.client_secret, grant_type: 'client_credentials' }).toString(),
      });
      if (r1.ok && r1.data?.access_token) return {};
      throw new Error(r1.status === 400 || r1.status === 401 ? `PhonePe rejected the client credentials for ${live ? 'production' : 'sandbox'}.` : `PhonePe: ${why(r1.data)}`);
    }
    default:
      throw new Error('Unknown gateway');
  }
}

async function verify(id) {
  const a = await q.get('SELECT * FROM payment_accounts WHERE id = ?', id);
  try {
    const info = await checkKeys(a);
    await q.run(`UPDATE payment_accounts SET status = 'connected', status_message = NULL, account_name = COALESCE(?, account_name) WHERE id = ?`, info.account_name || null, id);
  } catch (e) {
    const msg = e.name === 'TimeoutError' || /fetch failed/i.test(e.message) ? `Could not reach ${GATEWAYS[a.provider].name}. Check your internet connection and try again.` : e.message;
    await q.run(`UPDATE payment_accounts SET status = 'error', status_message = ? WHERE id = ?`, msg, id);
  }
}

async function ensureDefault(userId) {
  if (await q.get('SELECT 1 FROM payment_accounts WHERE user_id = ? AND is_default = 1', userId)) return;
  const first = await q.get('SELECT id FROM payment_accounts WHERE user_id = ? ORDER BY id LIMIT 1', userId);
  if (first) await q.run('UPDATE payment_accounts SET is_default = 1 WHERE id = ?', first.id);
}

/* ------------------------------- routes ------------------------------- */

r.get('/payment-gateways', async (req, res) => {
  res.json(Object.fromEntries(Object.entries(GATEWAYS).map(([k, g]) => [k, {
    name: g.name, auto_mode: !!g.modeFrom,
    fields: g.fields.map(({ key, label, secret, optional, hint }) => ({ key, label, secret: !!secret, optional: !!optional, hint: hint || null })),
  }])));
});

r.get('/payment-accounts', async (req, res) => {
  res.json(await Promise.all((await q.all('SELECT * FROM payment_accounts WHERE user_id = ? ORDER BY is_default DESC, id', req.user.id)).map(out)));
});

r.post('/payment-accounts', async (req, res) => {
  let f;
  try { f = fields(req.body || {}); } catch (e) { return bad(res, e.message); }
  const { id } = await q.run(`INSERT INTO payment_accounts (user_id, label, provider, mode, currency, credentials) VALUES (?, ?, ?, ?, ?, ?)`,
    req.user.id, f.label, f.provider, f.mode, f.currency, f.credentials);
  await ensureDefault(req.user.id);
  await verify(id);
  res.json(await out(await q.get('SELECT * FROM payment_accounts WHERE id = ?', id)));
});

r.put('/payment-accounts/:id', async (req, res) => {
  const cur = await own(req);
  if (!cur) return bad(res, 'Not found', 404);
  let f;
  try { f = fields(req.body || {}, cur); } catch (e) { return bad(res, e.message); }
  await q.run(`UPDATE payment_accounts SET label = ?, mode = ?, currency = ?, credentials = ?, status = 'unverified' WHERE id = ?`,
    f.label, f.mode, f.currency, f.credentials, cur.id);
  await verify(cur.id);
  res.json(await out(await q.get('SELECT * FROM payment_accounts WHERE id = ?', cur.id)));
});

r.post('/payment-accounts/:id/verify', async (req, res) => {
  const cur = await own(req);
  if (!cur) return bad(res, 'Not found', 404);
  await verify(cur.id);
  res.json(await out(await q.get('SELECT * FROM payment_accounts WHERE id = ?', cur.id)));
});

r.post('/payment-accounts/:id/default', async (req, res) => {
  if (!(await own(req))) return bad(res, 'Not found', 404);
  await q.tx(async () => {
    await q.run('UPDATE payment_accounts SET is_default = 0 WHERE user_id = ?', req.user.id);
    await q.run('UPDATE payment_accounts SET is_default = 1 WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  });
  res.json({ ok: true });
});

r.delete('/payment-accounts/:id', async (req, res) => {
  const cur = await own(req);
  if (!cur) return bad(res, 'Not found', 404);
  await q.run('DELETE FROM payment_accounts WHERE id = ?', cur.id);
  await ensureDefault(req.user.id);
  res.json({ ok: true });
});

export default r;
