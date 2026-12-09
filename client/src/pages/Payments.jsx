import { useEffect, useState } from 'react';
import { CreditCard, Plus, Star, Trash2, Pencil, RefreshCw, ShieldCheck, ExternalLink } from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../App.jsx';

const STATUS = {
  connected: <span className="badge green">Connected</span>,
  error: <span className="badge red">Error</span>,
  unverified: <span className="badge amber">Not verified</span>,
};

/** Brand colour, short tagline and where to find the keys, per gateway. */
export const GATEWAY_INFO = {
  razorpay: {
    color: '#0c2451', sub: 'UPI, cards, netbanking · India',
    link: 'https://dashboard.razorpay.com/app/website-app-settings/api-keys',
    steps: [
      'Log in to the Razorpay Dashboard → Account & Settings → API Keys → Generate Key.',
      'Use Test Mode keys (rzp_test_…) to try things out, Live Mode keys (rzp_live_…) to collect real money.',
      'Webhook secret is optional: the secret you set under Account & Settings → Webhooks.',
    ],
  },
  stripe: {
    color: '#635bff', sub: 'Cards, wallets · worldwide',
    link: 'https://dashboard.stripe.com/apikeys',
    steps: [
      'Stripe Dashboard → Developers → API keys.',
      'Copy the Publishable key (pk_…) and reveal the Secret key (sk_…). Turn on "Test mode" in the dashboard for test keys.',
      'Webhook signing secret (whsec_…) is optional: Developers → Webhooks → your endpoint.',
    ],
  },
  paypal: {
    color: '#003087', sub: 'PayPal & cards · worldwide',
    link: 'https://developer.paypal.com/dashboard/applications',
    steps: [
      'developer.paypal.com → Apps & Credentials. Choose Sandbox (testing) or Live at the top.',
      'Create an app (or open the default one) and copy its Client ID and Secret.',
      'Pick the same mode below as the tab you copied the keys from.',
    ],
  },
  cashfree: {
    color: '#6933d3', sub: 'UPI, cards, netbanking · India',
    link: 'https://merchant.cashfree.com/merchants/pg/developers/api-keys',
    steps: [
      'Cashfree Merchant Dashboard → Payment Gateway → Developers → API Keys.',
      'Switch between Test and Production at the top, then copy the App ID and Secret Key.',
      'Pick the same environment below.',
    ],
  },
  phonepe: {
    color: '#5f259f', sub: 'UPI · India',
    link: 'https://business.phonepe.com/',
    steps: [
      'PhonePe Business dashboard → Developer Settings → API Keys.',
      'Copy the Client ID, Client Secret and Client Version (usually 1).',
      'Sandbox credentials come from PhonePe after you request test access; pick the matching mode below.',
    ],
  },
};
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'AED'];

function AccountForm({ gateways, initial, preset, onClose, onSaved }) {
  const [f, setF] = useState(() => initial
    ? { label: initial.label, provider: initial.provider, mode: initial.mode, currency: initial.currency, credentials: { ...initial.credentials } }
    : { label: '', provider: preset || 'razorpay', mode: 'test', currency: 'INR', credentials: preset === 'phonepe' ? { client_version: '1' } : {} });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const g = gateways[f.provider];
  const info = GATEWAY_INFO[f.provider];

  const save = async (e) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const a = await api(initial ? `/payment-accounts/${initial.id}` : '/payment-accounts', { method: initial ? 'PUT' : 'POST', body: f });
      onSaved(a);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save} style={{ width: 620 }}>
        <h2 style={{ marginBottom: 14 }}>{initial ? `Edit ${g.name}` : 'Connect a payment gateway'}</h2>
        {err && <div className="error-box">{err}</div>}
        {!initial && (
          <div className="provider-grid">
            {Object.entries(gateways).map(([k, v]) => (
              <button type="button" key={k} className={`provider${f.provider === k ? ' on' : ''}`}
                onClick={() => setF({ ...f, provider: k, credentials: k === 'phonepe' ? { client_version: '1' } : {} })}>
                <b style={{ color: GATEWAY_INFO[k].color }}>{v.name}</b><span>{GATEWAY_INFO[k].sub}</span>
              </button>
            ))}
          </div>
        )}
        <ol className="steps">{info.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        <a className="small" href={info.link} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginBottom: 14 }}>
          Open {g.name} dashboard <ExternalLink size={12} />
        </a>

        <div className="grid-2">
          <div className="field"><label className="label">Name (internal)</label>
            <input className="input" value={f.label} placeholder={`e.g. ${g.name} – main account`} onChange={(e) => setF({ ...f, label: e.target.value })} />
          </div>
          <div className="field"><label className="label">Currency</label>
            <select className="select" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
        </div>
        {!g.auto_mode && (
          <div className="field"><label className="label">Mode</label>
            <div className="seg">
              <button type="button" className={f.mode !== 'live' ? 'on' : ''} onClick={() => setF({ ...f, mode: 'test' })}>Test / Sandbox</button>
              <button type="button" className={f.mode === 'live' ? 'on' : ''} onClick={() => setF({ ...f, mode: 'live' })}>Live</button>
            </div>
          </div>
        )}
        {g.fields.map((fd) => (
          <div key={fd.key} className="field">
            <label className="label">{fd.label}{fd.optional ? ' (optional)' : ''}</label>
            <input className="input" type={fd.secret ? 'password' : 'text'} autoComplete={fd.secret ? 'new-password' : 'off'} spellCheck={false}
              required={!fd.optional && !(initial && fd.secret)} value={f.credentials[fd.key] ?? ''}
              onFocus={(e) => fd.secret && String(e.target.value).startsWith('••••') && setF({ ...f, credentials: { ...f.credentials, [fd.key]: '' } })}
              onChange={(e) => setF({ ...f, credentials: { ...f.credentials, [fd.key]: e.target.value } })} />
            {fd.hint && <div className="hint">{fd.hint}</div>}
            {initial && fd.secret && <div className="hint">Leave as is to keep the saved value.</div>}
          </div>
        ))}
        {g.auto_mode && <div className="hint" style={{ marginTop: -6, marginBottom: 12 }}>Test or live mode is detected from the keys.</div>}
        <div className="row">
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Checking keys…' : initial ? 'Save & re-check' : 'Connect'}</button>
        </div>
      </form>
    </div>
  );
}

export default function Payments() {
  const toast = useToast();
  const [gateways, setGateways] = useState(null);
  const [list, setList] = useState(null);
  const [form, setForm] = useState(null); // {} = new, account = edit
  const [busy, setBusy] = useState(null);
  const load = () => api('/payment-accounts').then(setList);
  useEffect(() => { api('/payment-gateways').then(setGateways); load(); }, []);

  const act = async (id, fn, okMsg) => {
    setBusy(id);
    try { await fn(); if (okMsg) toast(okMsg); await load(); } catch (e) { toast(e.message); } finally { setBusy(null); }
  };
  // keys are checked on save, so keep a re-checked card's own result for the toast
  const recheck = (a) => act(a.id, async () => {
    const r = await api(`/payment-accounts/${a.id}/verify`, { method: 'POST' });
    toast(r.status === 'connected' ? `${gateways[a.provider].name} keys work` : 'Keys check failed — see the error');
  });

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-title"><CreditCard color="var(--blue)" /> Payments</div>
        <button className="btn btn-primary" disabled={!gateways} onClick={() => setForm({})}><Plus /> Connect gateway</button>
      </div>
      <div className="info-box">
        Connect your own payment gateway with its API keys so money from paid bookings goes <b>straight to your account</b>.
        You can connect several (e.g. Razorpay for India and Stripe for international); the <b>default</b> one is used unless you choose another.
        Start with <b>test</b> keys, then add <b>live</b> keys when you are ready.
      </div>

      {gateways && (
        <div className="pay-gateways">
          {Object.entries(gateways).map(([k, g]) => {
            const n = (list || []).filter((a) => a.provider === k).length;
            return (
              <button key={k} className="pay-gateway" onClick={() => setForm({ provider: k })} style={{ '--c': GATEWAY_INFO[k].color }}>
                <span className="pay-logo">{g.name[0]}</span>
                <span style={{ flex: 1, textAlign: 'left' }}><b>{g.name}</b><span className="muted small">{GATEWAY_INFO[k].sub}</span></span>
                {n ? <span className="badge green">{n} added</span> : <span className="small" style={{ color: 'var(--blue)', fontWeight: 600 }}>Connect</span>}
              </button>
            );
          })}
        </div>
      )}

      <div className="section-title">Connected accounts</div>
      {list && !list.length && (
        <div className="panel empty">
          <CreditCard />
          <div style={{ fontWeight: 700, color: 'var(--text)' }}>No payment gateway connected yet</div>
          <div className="small" style={{ margin: '6px 0 14px' }}>Pick a gateway above and paste its API keys.</div>
        </div>
      )}
      <div className="card-list">
        {(list || []).map((a) => (
          <div key={a.id} className="acct-card">
            <div className="acct-head">
              <div className="pay-logo" style={{ '--c': GATEWAY_INFO[a.provider]?.color }}>{gateways?.[a.provider]?.name[0]}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <b style={{ fontSize: 15 }}>{a.label}</b>
                  {STATUS[a.status]}
                  <span className={`badge ${a.mode === 'live' ? 'green' : 'amber'}`}>{a.mode === 'live' ? 'Live' : 'Test'}</span>
                  {a.is_default && <span className="badge blue"><Star size={10} /> Default</span>}
                </div>
                <div className="muted small" style={{ marginTop: 3 }}>{gateways?.[a.provider]?.name} · {a.currency}{a.account_name ? ` · ${a.account_name}` : ''}</div>
              </div>
              {!a.is_default && <button className="btn btn-sm" onClick={() => act(a.id, () => api(`/payment-accounts/${a.id}/default`, { method: 'POST' }), 'Default gateway updated')}><Star /> Make default</button>}
              <button className="btn btn-sm" disabled={busy === a.id} onClick={() => recheck(a)}><RefreshCw /> Check keys</button>
              <button className="icon-btn" title="Edit" onClick={() => setForm(a)}><Pencil size={16} /></button>
              <button className="icon-btn" title="Remove" onClick={() => confirm(`Remove "${a.label}"? Its keys will be deleted from Slotly.`) && act(a.id, () => api(`/payment-accounts/${a.id}`, { method: 'DELETE' }), 'Gateway removed')}><Trash2 size={16} /></button>
            </div>
            {a.status_message && <div className="error-box" style={{ marginTop: 12, marginBottom: 0 }}>{a.status_message}</div>}
            <div className="acct-meta">
              {gateways?.[a.provider]?.fields.map((fd) => (
                <div key={fd.key}><span>{fd.label}</span><code>{a.credentials[fd.key] || '—'}</code></div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="hint row" style={{ marginTop: 18, gap: 6 }}><ShieldCheck size={14} /> Keys are stored only on your Slotly server (not synced anywhere) and secrets are never shown again in full.</div>

      {form && gateways && (
        <AccountForm gateways={gateways} initial={form.id ? form : null} preset={form.provider}
          key={form.id || form.provider || 'new'}
          onClose={() => setForm(null)}
          onSaved={(a) => { setForm(null); load(); toast(a.status === 'connected' ? `${gateways[a.provider].name} connected` : 'Saved — but the key check failed, see the error'); }} />
      )}
    </div>
  );
}
