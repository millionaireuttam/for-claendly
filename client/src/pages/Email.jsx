import { useEffect, useState } from 'react';
import { Mail, Plus, Star, Trash2, Pencil, Send, RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from '../api.js';
import { useAuth, useToast } from '../App.jsx';

const STATUS = {
  connected: <span className="badge green">Connected</span>,
  error: <span className="badge red">Error</span>,
  unverified: <span className="badge amber">Not verified</span>,
};

const ZOHO_REGIONS = [
  { v: 'in', l: 'India (zoho.in)' }, { v: 'com', l: 'US / Global (zoho.com)' }, { v: 'eu', l: 'Europe (zoho.eu)' },
  { v: 'com.au', l: 'Australia (zoho.com.au)' }, { v: 'jp', l: 'Japan (zoho.jp)' },
];
const ZEPTO_REGIONS = [{ v: 'in', l: 'India (zeptomail.in)' }, { v: 'com', l: 'US / Global (zeptomail.com)' }, { v: 'eu', l: 'Europe (zeptomail.eu)' }];

export const PROVIDERS = {
  zoho_mail: {
    name: 'Zoho Mail', sub: 'Mailbox SMTP',
    preset: (region = 'in', pro = false) => ({ host: `${pro ? 'smtppro' : 'smtp'}.zoho.${region}`, port: 465, secure: true }),
    userHint: 'Your full Zoho email address',
    passHint: 'Zoho password, or an App-Specific Password if 2-factor auth is on (Zoho Accounts → Security → App Passwords)',
    steps: [
      'Log in to Zoho Mail → Settings → Mail Accounts → enable IMAP/POP/SMTP access if it is turned off.',
      'If you use 2-factor authentication, create an App-Specific Password at accounts.zoho.in → Security → App Passwords.',
      'Pick your data-centre region below. Use "custom domain (smtppro)" if your address is on your own domain via Zoho Workplace.',
    ],
  },
  zeptomail: {
    name: 'Zoho ZeptoMail', sub: 'Transactional email',
    preset: (region = 'in') => ({ host: `smtp.zeptomail.${region}`, port: 465, secure: true, username: 'emailapikey' }),
    userHint: 'Always "emailapikey"',
    passHint: 'The SMTP password / Send Mail token from ZeptoMail → Mail Agents → SMTP',
    steps: [
      'In ZeptoMail, add and verify your sending domain (DNS SPF + DKIM).',
      'Open Mail Agents → your agent → SMTP, and copy the password (Send Mail token).',
      'The "From" address must be on your verified domain.',
    ],
  },
  gmail: {
    name: 'Gmail', sub: 'Google Workspace',
    preset: () => ({ host: 'smtp.gmail.com', port: 465, secure: true }),
    userHint: 'Your Gmail address', passHint: 'A 16-character App Password (Google Account → Security → App passwords)', steps: [],
  },
  outlook: {
    name: 'Outlook / 365', sub: 'Microsoft',
    preset: () => ({ host: 'smtp.office365.com', port: 587, secure: false }),
    userHint: 'Your Microsoft 365 address', passHint: 'Password or app password (SMTP AUTH must be enabled for the mailbox)', steps: [],
  },
  custom: {
    name: 'Other SMTP', sub: 'SendGrid, SES, Brevo…',
    preset: () => ({}), userHint: 'SMTP username', passHint: 'SMTP password / API key', steps: [],
  },
};

const emptyForm = { label: '', provider: 'zoho_mail', host: 'smtp.zoho.in', port: 465, secure: true, username: '', password: '', from_name: '', from_email: '', reply_to: '' };

function AccountForm({ initial, onClose, onSaved }) {
  const { user } = useAuth();
  const [f, setF] = useState(initial || { ...emptyForm, from_name: user.name });
  const [region, setRegion] = useState(() => (f.host.match(/zoho\.(.+)$|zeptomail\.(.+)$/)?.slice(1).find(Boolean)) || 'in');
  const [pro, setPro] = useState(f.host.startsWith('smtppro'));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const p = PROVIDERS[f.provider];
  const inp = (k) => ({ value: f[k] ?? '', onChange: (e) => setF({ ...f, [k]: e.target.value }) });

  const choose = (provider, rg = region, isPro = pro) => {
    const pr = PROVIDERS[provider];
    const regions = provider === 'zeptomail' ? ZEPTO_REGIONS : ZOHO_REGIONS;
    const r2 = regions.some((x) => x.v === rg) ? rg : 'in';
    setRegion(r2); setPro(isPro);
    setF((cur) => ({
      ...cur, provider, ...pr.preset(r2, isPro),
      username: provider === 'zeptomail' ? 'emailapikey' : cur.username === 'emailapikey' ? '' : cur.username,
    }));
  };

  const save = async (e) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const a = await api(initial?.id ? `/email-accounts/${initial.id}` : '/email-accounts', { method: initial?.id ? 'PUT' : 'POST', body: f });
      onSaved(a);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <h2 style={{ marginBottom: 14 }}>{initial?.id ? 'Edit email sender' : 'Connect an email sender'}</h2>
        {err && <div className="error-box">{err}</div>}
        <div className="provider-grid">
          {Object.entries(PROVIDERS).map(([k, v]) => (
            <button type="button" key={k} className={`provider${f.provider === k ? ' on' : ''}`} onClick={() => choose(k)}>
              <b>{v.name}</b><span>{v.sub}</span>
            </button>
          ))}
        </div>
        {p.steps.length > 0 && <ol className="steps">{p.steps.map((s) => <li key={s}>{s}</li>)}</ol>}

        {(f.provider === 'zoho_mail' || f.provider === 'zeptomail') && (
          <div className="grid-2">
            <div className="field"><label className="label">Data-centre region</label>
              <select className="select" value={region} onChange={(e) => choose(f.provider, e.target.value)}>
                {(f.provider === 'zeptomail' ? ZEPTO_REGIONS : ZOHO_REGIONS).map((r) => <option key={r.v} value={r.v}>{r.l}</option>)}
              </select>
            </div>
            {f.provider === 'zoho_mail' && (
              <div className="field"><label className="label">Address type</label>
                <select className="select" value={pro ? 'pro' : 'personal'} onChange={(e) => choose('zoho_mail', region, e.target.value === 'pro')}>
                  <option value="personal">@zoho / personal (smtp)</option>
                  <option value="pro">Custom domain – Zoho Workplace (smtppro)</option>
                </select>
              </div>
            )}
          </div>
        )}

        <div className="field"><label className="label">Sender name (internal)</label><input className="input" {...inp('label')} placeholder="e.g. Support mailbox" required /></div>
        <div className="grid-3">
          <div className="field" style={{ gridColumn: 'span 2' }}><label className="label">SMTP host</label><input className="input" {...inp('host')} required /></div>
          <div className="field"><label className="label">Port</label>
            <select className="select" value={`${f.port}|${f.secure ? 1 : 0}`} onChange={(e) => { const [port, s] = e.target.value.split('|'); setF({ ...f, port: +port, secure: s === '1' }); }}>
              <option value="465|1">465 (SSL)</option>
              <option value="587|0">587 (STARTTLS)</option>
              <option value="25|0">25</option>
              <option value="2525|0">2525</option>
            </select>
          </div>
        </div>
        <div className="grid-2">
          <div className="field"><label className="label">SMTP username</label><input className="input" {...inp('username')} autoComplete="off" required /><div className="hint">{p.userHint}</div></div>
          <div className="field"><label className="label">SMTP password</label><input className="input" type="password" {...inp('password')} autoComplete="new-password" required /><div className="hint">{p.passHint}</div></div>
        </div>
        <div className="grid-2">
          <div className="field"><label className="label">"From" name</label><input className="input" {...inp('from_name')} placeholder="Shown to recipients" /></div>
          <div className="field"><label className="label">"From" email</label><input className="input" type="email" {...inp('from_email')} required /></div>
        </div>
        <div className="field"><label className="label">Reply-to (optional)</label><input className="input" type="email" {...inp('reply_to')} /></div>
        <div className="row">
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Checking connection…' : initial?.id ? 'Save & re-check' : 'Connect'}</button>
        </div>
      </form>
    </div>
  );
}

export default function Email() {
  const { user } = useAuth();
  const toast = useToast();
  const [list, setList] = useState(null);
  const [form, setForm] = useState(null);
  const [testTo, setTestTo] = useState(user.email);
  const [busy, setBusy] = useState(null);
  const load = () => api('/email-accounts').then(setList);
  useEffect(() => { load(); }, []);

  const act = async (id, fn, okMsg) => {
    setBusy(id);
    try { await fn(); if (okMsg) toast(okMsg); await load(); } catch (e) { toast(e.message); } finally { setBusy(null); }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-title"><Mail color="var(--blue)" /> Email</div>
        <button className="btn btn-primary" onClick={() => setForm({})}><Plus /> Connect email</button>
      </div>
      <div className="info-box">
        Connect your own mailbox so reminders come <b>from your address</b>. Zoho Mail and Zoho ZeptoMail are pre-configured — just pick your region and paste your SMTP password.
        The <b>default</b> sender is used by workflows unless a workflow picks another.
      </div>

      {list && !list.length && (
        <div className="panel empty">
          <Mail />
          <div style={{ fontWeight: 700, color: 'var(--text)' }}>No email sender connected yet</div>
          <div className="small" style={{ margin: '6px 0 14px' }}>Until you connect one, emails are simulated (logged in Workflows → Activity, not delivered).</div>
          <button className="btn btn-primary" onClick={() => setForm({})}><Plus /> Connect Zoho / SMTP</button>
        </div>
      )}

      {list?.length > 0 && (
        <div className="row" style={{ marginBottom: 14 }}>
          <span className="small muted">Send test emails to</span>
          <input className="input" style={{ width: 280 }} value={testTo} onChange={(e) => setTestTo(e.target.value)} />
        </div>
      )}

      <div className="card-list">
        {(list || []).map((a) => (
          <div key={a.id} className="acct-card">
            <div className="acct-head">
              <div className="wf-icon email"><Mail size={20} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row" style={{ gap: 8 }}>
                  <b style={{ fontSize: 15 }}>{a.label}</b>
                  {STATUS[a.status]}
                  {a.is_default && <span className="badge blue"><Star size={10} /> Default</span>}
                </div>
                <div className="muted small" style={{ marginTop: 3 }}>{a.from_name ? `${a.from_name} <${a.from_email}>` : a.from_email} · {PROVIDERS[a.provider]?.name}</div>
              </div>
              {!a.is_default && <button className="btn btn-sm" onClick={() => act(a.id, () => api(`/email-accounts/${a.id}/default`, { method: 'POST' }), 'Default sender updated')}><Star /> Make default</button>}
              <button className="btn btn-sm" disabled={busy === a.id} onClick={() => act(a.id, () => api(`/email-accounts/${a.id}/verify`, { method: 'POST' }), 'Connection re-checked')}><RefreshCw /> Check</button>
              <button className="btn btn-sm" disabled={busy === a.id} onClick={() => act(a.id, () => api(`/email-accounts/${a.id}/test`, { method: 'POST', body: { to: testTo } }), `Test email sent to ${testTo}`)}><Send /> Test</button>
              <button className="icon-btn" title="Edit" onClick={() => setForm(a)}><Pencil size={16} /></button>
              <button className="icon-btn" title="Remove" onClick={() => confirm(`Remove "${a.label}"? Workflows using it will fall back to your default sender.`) && act(a.id, () => api(`/email-accounts/${a.id}`, { method: 'DELETE' }), 'Sender removed')}><Trash2 size={16} /></button>
            </div>
            {a.status_message && <div className="error-box" style={{ marginTop: 12, marginBottom: 0 }}>{a.status_message}</div>}
            <div className="acct-meta">
              <div><span>SMTP server</span>{a.host}:{a.port} {a.secure ? '(SSL)' : '(STARTTLS)'}</div>
              <div><span>Username</span>{a.username}</div>
              <div><span>Password</span>{a.password}</div>
              <div><span>Reply-to</span>{a.reply_to || '—'}</div>
              <div><span>Used by workflows</span>{a.workflows}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="hint row" style={{ marginTop: 18, gap: 6 }}><ShieldCheck size={14} /> Passwords are stored on your server and never shown again in full.</div>

      {form && <AccountForm initial={form.id ? form : null} onClose={() => setForm(null)}
        onSaved={(a) => { setForm(null); load(); toast(a.status === 'connected' ? 'Email sender connected' : 'Saved — but the connection check failed, see the error'); }} />}
    </div>
  );
}
