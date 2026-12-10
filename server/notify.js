import nodemailer from 'nodemailer';
import { q } from './db.js';

/* ------------------------------------------------------------------ *
 * Resolve which sender to use:                                        *
 *   1. the account picked on the workflow                             *
 *   2. the user's default account                                     *
 *   3. platform-wide credentials from .env                            *
 *   4. null  → message is "simulated" (rendered + logged, not sent)   *
 * ------------------------------------------------------------------ */

export const emailAccountToSmtp = (a) => ({
  host: a.host, port: a.port, secure: !!a.secure, user: a.username, pass: a.password,
  from: a.from_name ? `"${a.from_name.replace(/"/g, '')}" <${a.from_email}>` : a.from_email,
  replyTo: a.reply_to || undefined, source: 'account', label: a.label,
});

export const waAccountToWa = (a) => ({
  phoneNumberId: a.phone_number_id, token: a.access_token, version: a.api_version, wabaId: a.waba_id,
  source: 'account', label: a.label,
});

export async function resolveSmtp(userId, accountId) {
  const a = (accountId && await q.get('SELECT * FROM email_accounts WHERE id = ? AND user_id = ?', accountId, userId))
    || await q.get('SELECT * FROM email_accounts WHERE user_id = ? ORDER BY is_default DESC, id LIMIT 1', userId);
  if (a) return emailAccountToSmtp(a);
  const env = process.env;
  if (env.SMTP_HOST) {
    return { host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE === 'true', user: env.SMTP_USER,
      pass: env.SMTP_PASS, from: env.SMTP_FROM || env.SMTP_USER, source: 'platform', label: 'Platform email' };
  }
  return null;
}

export async function resolveWa(userId, accountId) {
  const a = (accountId && await q.get('SELECT * FROM whatsapp_accounts WHERE id = ? AND user_id = ?', accountId, userId))
    || await q.get('SELECT * FROM whatsapp_accounts WHERE user_id = ? ORDER BY is_default DESC, id LIMIT 1', userId);
  if (a) return waAccountToWa(a);
  const env = process.env;
  if (env.WA_PHONE_NUMBER_ID && env.WA_ACCESS_TOKEN) {
    return { phoneNumberId: env.WA_PHONE_NUMBER_ID, token: env.WA_ACCESS_TOKEN, version: env.WA_API_VERSION,
      wabaId: env.WA_BUSINESS_ACCOUNT_ID, source: 'platform', label: 'Platform WhatsApp' };
  }
  return null;
}

/* ---------------------------- Email ---------------------------- */

const transport = (smtp) => nodemailer.createTransport({
  host: smtp.host,
  port: Number(smtp.port) || 587,
  secure: !!smtp.secure,
  auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
  connectionTimeout: 15000,
});

export async function verifySmtp(smtp) {
  await transport(smtp).verify();
}

/** `icalEvent` (optional): { method, filename, content } - a calendar invite recipients can add with one click. */
export async function sendEmail(smtp, { to, subject, text, html, icalEvent }) {
  if (!smtp) return { simulated: true };
  const info = await transport(smtp).sendMail({ from: smtp.from || smtp.user, replyTo: smtp.replyTo, to, subject, text, html, ...(icalEvent ? { icalEvent } : {}) });
  return { id: info.messageId };
}

/* --------------------------- WhatsApp --------------------------- */

export const normalizePhone = (p) => (p || '').replace(/[^\d]/g, '');

export async function graph(wa, path, init = {}) {
  const res = await fetch(`https://graph.facebook.com/${wa.version || 'v21.0'}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${wa.token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.error_user_msg || data?.error?.message || `WhatsApp API error ${res.status}`);
  return data;
}

/** Check the phone number ID + token and return the number's public details. */
export function fetchPhoneInfo(wa) {
  return graph(wa, `${wa.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`);
}

/** List message templates of a WhatsApp Business Account. */
export async function fetchTemplates(wa) {
  if (!wa.wabaId) throw new Error('Add your WhatsApp Business Account ID to load templates.');
  const out = [];
  let path = `${wa.wabaId}/message_templates?fields=id,name,language,status,category,components,rejected_reason&limit=100`;
  for (let i = 0; path && i < 10; i++) {
    const data = await graph(wa, path);
    out.push(...(data.data || []));
    const next = data.paging?.next;
    path = next ? next.replace(/^https:\/\/graph\.facebook\.com\/[^/]+\//, '') : null;
  }
  const countVars = (t) => new Set((t.match(/\{\{\s*(\d+)\s*\}\}/g) || []).map((m) => m.replace(/\D/g, ''))).size;
  return out.map((t) => {
    const comp = (type) => t.components?.find((c) => c.type === type);
    const header = comp('HEADER');
    const body = comp('BODY')?.text || '';
    return {
      id: t.id, name: t.name, language: t.language, status: t.status, category: t.category,
      rejected_reason: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null,
      header_format: header?.format || null, header: header?.text || '',
      header_param_count: header?.format === 'TEXT' ? countVars(header.text || '') : 0,
      body, param_count: countVars(body),
      footer: comp('FOOTER')?.text || '',
      buttons: (comp('BUTTONS')?.buttons || []).map((x) => ({ type: x.type, text: x.text, url: x.url, phone_number: x.phone_number })),
    };
  });
}

/**
 * Send a WhatsApp message through the Meta Cloud API.
 * Business-initiated messages (reminders) must use an approved template;
 * free-form text only delivers inside the 24h customer-service window.
 */
export async function sendWhatsApp(wa, { to, template, lang, params, headerParams, text }) {
  if (!wa) return { simulated: true };
  const body = template
    ? {
        messaging_product: 'whatsapp',
        to: normalizePhone(to),
        type: 'template',
        template: {
          name: template,
          language: { code: lang || 'en_US' },
          components: [
            ...(headerParams?.length ? [{ type: 'header', parameters: headerParams.map((t) => ({ type: 'text', text: String(t) })) }] : []),
            ...(params?.length ? [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: String(t) })) }] : []),
          ],
        },
      }
    : { messaging_product: 'whatsapp', to: normalizePhone(to), type: 'text', text: { body: text } };
  const data = await graph(wa, `${wa.phoneNumberId}/messages`, { method: 'POST', body: JSON.stringify(body) });
  return { id: data.messages?.[0]?.id };
}
