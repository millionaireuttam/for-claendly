import { useState } from 'react';
import { MessageCircle, Plus, RefreshCw, Star, Trash2, Pencil, Send, ShieldCheck, Phone, KeyRound } from 'lucide-react';
import Facebook from '../../components/FacebookIcon.jsx';
import { api } from '../../api.js';
import { useAuth, useToast } from '../../App.jsx';

export const STATUS = {
  connected: <span className="badge green">Connected</span>,
  error: <span className="badge red">Error</span>,
  unverified: <span className="badge amber">Not verified</span>,
};

const emptyForm = { label: '', phone_number_id: '', waba_id: '', access_token: '', api_version: 'v21.0' };

export function AccountForm({ initial, onClose, onSaved }) {
  const [f, setF] = useState(initial || emptyForm);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const inp = (k) => ({ value: f[k] ?? '', onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  const save = async (e) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const a = await api(initial?.id ? `/whatsapp-accounts/${initial.id}` : '/whatsapp-accounts', { method: initial?.id ? 'PUT' : 'POST', body: f });
      onSaved(a);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={save}>
        <h2 style={{ marginBottom: 6 }}>{initial?.id ? 'Edit WhatsApp account' : 'Connect an existing WhatsApp API number'}</h2>
        <p className="muted small" style={{ marginTop: 0 }}>For numbers already set up in Meta. New to WhatsApp API? Use <b>Apply with Facebook</b> instead.</p>
        {!initial?.id && (
          <ol className="steps">
            <li>In <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">Meta for Developers</a> → your app → <b>WhatsApp → API Setup</b>, copy the <b>Phone number ID</b> and <b>WhatsApp Business Account ID</b>.</li>
            <li>In <a href="https://business.facebook.com/settings/system-users" target="_blank" rel="noreferrer">Business Settings → System users</a>, generate a <b>permanent token</b> with <code>whatsapp_business_messaging</code> and <code>whatsapp_business_management</code>.</li>
          </ol>
        )}
        {err && <div className="error-box">{err}</div>}
        <div className="field"><label className="label">Account name</label><input className="input" {...inp('label')} placeholder="e.g. Main business number" required /></div>
        <div className="grid-2">
          <div className="field"><label className="label">Phone number ID</label><input className="input" {...inp('phone_number_id')} placeholder="1234567890123456" required /></div>
          <div className="field"><label className="label">WhatsApp Business Account ID</label><input className="input" {...inp('waba_id')} placeholder="needed for templates" /></div>
        </div>
        <div className="field"><label className="label">Permanent access token</label><input className="input" type="password" autoComplete="off" {...inp('access_token')} placeholder="EAAG…" required /></div>
        <div className="field" style={{ width: 160 }}><label className="label">Graph API version</label><input className="input" {...inp('api_version')} /></div>
        <div className="row">
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Verifying with Meta…' : initial?.id ? 'Save & re-verify' : 'Connect'}</button>
        </div>
      </form>
    </div>
  );
}

function TestForm({ account, onClose }) {
  const { user } = useAuth();
  const approved = account.templates.filter((t) => t.status === 'APPROVED');
  const [to, setTo] = useState(user.phone || '');
  const [tpl, setTpl] = useState(approved[0] ? `${approved[0].name}|${approved[0].language}` : 'hello_world|en_US');
  const [params, setParams] = useState([]);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [name, lang] = tpl.split('|');
  const meta = approved.find((t) => t.name === name && t.language === lang);
  const count = meta?.param_count || 0;
  const send = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api(`/whatsapp-accounts/${account.id}/test`, { method: 'POST', body: { to, template: name, lang, params: params.slice(0, count) } });
      setMsg({ ok: `Sent "${name}" to ${to}.` });
    } catch (e) { setMsg({ err: e.message }); } finally { setBusy(false); }
  };
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={send}>
        <h2 style={{ marginBottom: 14 }}>Send a test from {account.display_phone || account.label}</h2>
        {msg?.ok && <div className="ok-box">{msg.ok}</div>}
        {msg?.err && <div className="error-box">{msg.err}</div>}
        <div className="field"><label className="label">Recipient WhatsApp number (with country code)</label><input className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="919876543210" required /></div>
        <div className="field">
          <label className="label">Template</label>
          <select className="select" value={tpl} onChange={(e) => { setTpl(e.target.value); setParams([]); }}>
            {!approved.some((t) => t.name === 'hello_world') && <option value="hello_world|en_US">hello_world (en_US)</option>}
            {approved.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language})</option>)}
          </select>
          {meta?.body && <div className="preview-bubble" style={{ marginTop: 8 }}>{meta.body}</div>}
        </div>
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="field"><label className="label">{`{{${i + 1}}}`}</label>
            <input className="input" value={params[i] || ''} onChange={(e) => { const p = [...params]; p[i] = e.target.value; setParams(p); }} required />
          </div>
        ))}
        <div className="row"><div className="spacer" /><button type="button" className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-primary" disabled={busy}><Send /> {busy ? 'Sending…' : 'Send test'}</button></div>
      </form>
    </div>
  );
}

function PinForm({ account, onClose }) {
  const toast = useToast();
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api(`/whatsapp-accounts/${account.id}/register`, { method: 'POST', body: { pin } });
      toast('Number registered for Cloud API'); onClose();
    } catch (e) { setErr(e.message); }
  };
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" style={{ width: 440 }} onSubmit={submit}>
        <h2 style={{ marginBottom: 6 }}>Register number</h2>
        <p className="muted small" style={{ marginTop: 0 }}>Needed once for a new number before it can send messages. Choose a 6-digit two-step verification PIN (or enter the existing one).</p>
        {err && <div className="error-box">{err}</div>}
        <div className="field"><input className="input" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="123456" required /></div>
        <div className="row"><div className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Register</button></div>
      </form>
    </div>
  );
}

function OtherNumbers({ account, onChanged }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const load = () => { setErr(''); api(`/whatsapp-accounts/${account.id}/phone-numbers`).then(setRows).catch((e) => setErr(e.message)); };
  if (rows === null && !err) return <button className="btn-link small" onClick={load}><Phone size={12} /> Show all numbers in this WABA</button>;
  if (err) return <div className="error-box small">{err}</div>;
  return (
    <table className="table tpl-table" style={{ marginTop: 8 }}>
      <thead><tr><th>Number</th><th>Display name</th><th>Name status</th><th>Quality</th><th>Limit</th><th /></tr></thead>
      <tbody>{rows.map((n) => (
        <tr key={n.id}>
          <td><b>{n.display_phone_number}</b></td><td>{n.verified_name}</td>
          <td className="small">{n.name_status || '—'}</td><td className="small">{n.quality_rating || '—'}</td>
          <td className="small">{n.messaging_limit_tier || '—'}</td>
          <td>{n.connected ? <span className="badge green">Connected</span> : (
            <button className="btn btn-sm" onClick={async () => {
              try { await api(`/whatsapp-accounts/${account.id}/phone-numbers/${n.id}/connect`, { method: 'POST' }); toast('Number connected'); onChanged(); load(); }
              catch (e) { toast(e.message); }
            }}>Connect</button>)}
          </td>
        </tr>
      ))}</tbody>
    </table>
  );
}

export default function Numbers({ list, reload, onApply }) {
  const toast = useToast();
  const [form, setForm] = useState(null);
  const [test, setTest] = useState(null);
  const [pin, setPin] = useState(null);
  const [busy, setBusy] = useState(null);

  const act = async (id, fn, okMsg) => {
    setBusy(id);
    try { await fn(); if (okMsg) toast(okMsg); await reload(); } catch (e) { toast(e.message); } finally { setBusy(null); }
  };

  return (
    <>
      {list && !list.length && (
        <div className="panel empty">
          <MessageCircle />
          <div style={{ fontWeight: 700, color: 'var(--text)', fontSize: 16 }}>Get WhatsApp Business API in minutes</div>
          <div className="small" style={{ margin: '6px auto 16px', maxWidth: 520 }}>
            Apply through Meta's official signup: log in with Facebook, create or pick your Business Manager and WhatsApp Business Account,
            and verify your phone number. It's then connected here automatically.
          </div>
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="btn btn-primary" onClick={onApply}><Facebook /> Apply with Facebook</button>
            <button className="btn" onClick={() => setForm({})}><Plus /> I already have API credentials</button>
          </div>
        </div>
      )}
      {list?.length > 0 && (
        <div className="row" style={{ marginBottom: 12 }}>
          <span className="muted small">Your <b>default</b> number sends workflow messages unless a step picks another.</span>
          <div className="spacer" />
          <button className="btn btn-sm" onClick={() => setForm({})}><Plus /> Connect manually</button>
        </div>
      )}

      <div className="card-list">
        {(list || []).map((a) => (
          <div key={a.id} className="acct-card">
            <div className="acct-head">
              <div className="wf-icon whatsapp"><MessageCircle size={20} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <b style={{ fontSize: 15 }}>{a.label}</b>
                  {STATUS[a.status]}
                  {a.is_default && <span className="badge blue"><Star size={10} /> Default</span>}
                  {a.source === 'embedded_signup' && <span className="badge"><Facebook size={10} /> Signed up via Meta</span>}
                </div>
                <div className="muted small" style={{ marginTop: 3 }}>{a.display_phone || 'Number not verified yet'}{a.verified_name ? ` · ${a.verified_name}` : ''}</div>
              </div>
              {!a.is_default && <button className="btn btn-sm" onClick={() => act(a.id, () => api(`/whatsapp-accounts/${a.id}/default`, { method: 'POST' }), 'Default number updated')}><Star /> Make default</button>}
              <button className="btn btn-sm" disabled={busy === a.id} onClick={() => act(a.id, () => api(`/whatsapp-accounts/${a.id}/refresh`, { method: 'POST' }), 'Status & templates refreshed')}>
                <RefreshCw /> {busy === a.id ? 'Syncing…' : 'Sync'}
              </button>
              <button className="btn btn-sm" disabled={a.status !== 'connected'} onClick={() => setTest(a)}><Send /> Test</button>
              <button className="icon-btn" title="Register number (PIN)" onClick={() => setPin(a)}><KeyRound size={16} /></button>
              <button className="icon-btn" title="Edit" onClick={() => setForm(a)}><Pencil size={16} /></button>
              <button className="icon-btn" title="Remove" onClick={() => confirm(`Remove "${a.label}"? Workflow steps using it fall back to your default number.`) && act(a.id, () => api(`/whatsapp-accounts/${a.id}`, { method: 'DELETE' }), 'Account removed')}><Trash2 size={16} /></button>
            </div>
            {a.status_message && <div className={a.status === 'error' ? 'error-box' : 'warn-box'} style={{ marginTop: 12, marginBottom: 0 }}>{a.status_message}</div>}
            <div className="acct-meta">
              <div><span>Phone number ID</span>{a.phone_number_id}</div>
              <div><span>WABA ID</span>{a.waba_id || '—'}</div>
              <div><span>Quality rating</span>{a.quality_rating || '—'}</div>
              <div><span>Templates</span>{a.templates.filter((t) => t.status === 'APPROVED').length} approved / {a.templates.length}</div>
              <div><span>Token</span>{a.access_token}</div>
            </div>
            {a.waba_id && a.status === 'connected' && <div style={{ marginTop: 12 }}><OtherNumbers account={a} onChanged={reload} /></div>}
          </div>
        ))}
      </div>

      <div className="hint row" style={{ marginTop: 18, gap: 6 }}><ShieldCheck size={14} /> Tokens are stored on your server and never shown again in full.</div>

      {form && <AccountForm initial={form.id ? form : null} onClose={() => setForm(null)}
        onSaved={(a) => { setForm(null); reload(); toast(a.status === 'connected' ? 'WhatsApp number connected' : 'Saved — but verification failed, see the error'); }} />}
      {test && <TestForm account={test} onClose={() => setTest(null)} />}
      {pin && <PinForm account={pin} onClose={() => setPin(null)} />}
    </>
  );
}
