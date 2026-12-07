import { Fragment, useEffect, useState } from 'react';
import { Store, MessageCircle, Webhook, Copy, CheckCircle2, XCircle } from 'lucide-react';
import { api, fmt } from '../../api.js';
import { useAuth, useToast } from '../../App.jsx';

const VERTICAL_LABELS = {
  UNDEFINED: 'Not set', OTHER: 'Other', AUTO: 'Automotive', BEAUTY: 'Beauty, spa & salon', APPAREL: 'Clothing & apparel', EDU: 'Education',
  ENTERTAIN: 'Entertainment', EVENT_PLAN: 'Event planning', FINANCE: 'Finance & banking', GROCERY: 'Food & grocery', GOVT: 'Public service',
  HOTEL: 'Hotel & lodging', HEALTH: 'Medical & health', NONPROFIT: 'Non-profit', PROF_SERVICES: 'Professional services', RETAIL: 'Shopping & retail',
  TRAVEL: 'Travel & transportation', RESTAURANT: 'Restaurant', NOT_A_BIZ: 'Not a business',
};

export function Profile({ account }) {
  const toast = useToast();
  const [p, setP] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!account) return;
    setP(null); setErr('');
    api(`/whatsapp-accounts/${account.id}/profile`)
      .then((d) => setP({ ...d, websites: [...(d.websites || []), '', ''].slice(0, 2) }))
      .catch((e) => setErr(e.message));
  }, [account?.id]);
  if (!account) return <div className="panel empty"><Store /><div>Connect a WhatsApp number first.</div></div>;
  if (err) return <div className="error-box">Could not load the business profile: {err}</div>;
  if (!p) return <div className="muted">Loading profile from Meta…</div>;
  const inp = (k) => ({ value: p[k] || '', onChange: (e) => setP({ ...p, [k]: e.target.value }) });
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await api(`/whatsapp-accounts/${account.id}/profile`, { method: 'PUT', body: p }); toast('Business profile updated on WhatsApp'); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <form className="grid-2" style={{ alignItems: 'start' }} onSubmit={save}>
      <div className="panel panel-pad">
        <div className="field"><label className="label">About <span className="muted small">({(p.about || '').length}/139)</span></label><input className="input" maxLength={139} {...inp('about')} /></div>
        <div className="field"><label className="label">Description</label><textarea className="textarea" maxLength={512} {...inp('description')} /></div>
        <div className="field"><label className="label">Category</label>
          <select className="select" {...inp('vertical')}>{(p.verticals || Object.keys(VERTICAL_LABELS)).map((v) => <option key={v} value={v}>{VERTICAL_LABELS[v] || v}</option>)}</select>
        </div>
        <div className="field"><label className="label">Address</label><input className="input" {...inp('address')} /></div>
        <div className="field"><label className="label">Email</label><input className="input" type="email" {...inp('email')} /></div>
        {p.websites.map((w, i) => (
          <div key={i} className="field"><label className="label">Website {i + 1}</label>
            <input className="input" value={w} placeholder="https://" onChange={(e) => setP({ ...p, websites: p.websites.map((x, j) => (j === i ? e.target.value : x)) })} />
          </div>
        ))}
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
      </div>
      <div className="panel panel-pad" style={{ textAlign: 'center' }}>
        <div className="muted small" style={{ fontWeight: 700, textTransform: 'uppercase', marginBottom: 14 }}>How customers see you</div>
        {p.profile_picture_url ? <img src={p.profile_picture_url} alt="" style={{ width: 90, height: 90, borderRadius: '50%', objectFit: 'cover' }} />
          : <span className="avatar lg" style={{ width: 90, height: 90, fontSize: 32 }}>{(account.verified_name || account.label)[0]}</span>}
        <h3 style={{ margin: '10px 0 2px' }}>{account.verified_name || account.label}</h3>
        <div className="muted small">{account.display_phone}</div>
        <div className="small" style={{ marginTop: 6 }}>{p.about}</div>
        <div className="muted small" style={{ marginTop: 14, textAlign: 'left', whiteSpace: 'pre-wrap' }}>{p.description}</div>
        <div className="hint" style={{ marginTop: 16 }}>The profile photo and display name are changed in Meta WhatsApp Manager.</div>
      </div>
    </form>
  );
}

const MSG_BADGE = { sent: 'green', simulated: 'amber', failed: 'red', skipped: '', sending: 'blue', cancelled: '' };

export function MessageLog() {
  const { user } = useAuth();
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    const load = () => api('/whatsapp/messages').then(setD);
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  if (!d) return null;
  const tiles = [['Total', d.stats.total], ['Sent', d.stats.sent], ['Delivered', d.stats.delivered], ['Read', d.stats.read], ['Failed', d.stats.failed], ['Simulated', d.stats.simulated]];
  return (
    <>
      <div className="stat-row">
        {tiles.map(([l, v]) => <div key={l} className="stat-tile"><span>{l}</span><b>{v}</b></div>)}
      </div>
      <div className="panel">
        {!d.messages.length ? <div className="empty"><MessageCircle /><div>No WhatsApp messages yet.</div></div> : (
          <table className="table">
            <thead><tr><th>Time</th><th>To</th><th>Workflow</th><th>Meeting</th><th>Status</th><th>Delivery</th></tr></thead>
            <tbody>
              {d.messages.map((m) => (
                <Fragment key={m.id}>
                  <tr onClick={() => setOpen(open === m.id ? null : m.id)} style={{ cursor: 'pointer' }}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmt(m.sent_at || m.send_at, user.timezone, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                    <td className="small">{m.recipient_address || '—'}</td>
                    <td className="small">{m.workflow_name || '—'}</td>
                    <td className="small">{m.event_name} · {m.invitee_name}</td>
                    <td><span className={`badge ${MSG_BADGE[m.status] || ''}`}>{m.status}</span></td>
                    <td className="small">{m.delivery_status ? <span className={`badge ${m.delivery_status === 'failed' ? 'red' : 'green'}`}>{m.delivery_status}</span> : <span className="muted">—</span>}</td>
                  </tr>
                  {open === m.id && (m.preview || m.error) && (
                    <tr><td colSpan={6} style={{ background: '#fafcff' }}>
                      {m.error && <div className="error-box" style={{ marginBottom: 8 }}>{m.error}</div>}
                      <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit', fontSize: 13 }}>{m.preview}</pre>
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        <div className="hint" style={{ padding: '10px 16px' }}>Delivered / Read statuses appear once the webhook is set up (Setup tab).</div>
      </div>
    </>
  );
}

export function Setup() {
  const toast = useToast();
  const [info, setInfo] = useState(null);
  const [cfg, setCfg] = useState(null);
  useEffect(() => { api('/whatsapp/webhook-info').then(setInfo); api('/whatsapp/embedded-config').then(setCfg); }, []);
  if (!info || !cfg) return null;
  const Check = ({ ok, children }) => (
    <div className="row small" style={{ gap: 8, padding: '6px 0' }}>{ok ? <CheckCircle2 size={16} color="var(--success)" /> : <XCircle size={16} color="var(--danger)" />} {children}</div>
  );
  const local = /localhost|127\.0\.0\.1/.test(info.callback_url);
  return (
    <div className="grid-2" style={{ alignItems: 'start' }}>
      <div className="panel panel-pad">
        <div className="section-title"><Webhook size={16} /> Delivery webhook</div>
        <p className="muted small" style={{ marginTop: 0 }}>Lets Meta report <b>delivered</b>, <b>read</b> and <b>failed</b> statuses back to Slotly.</p>
        <label className="label">Callback URL</label>
        <div className="row"><input className="input" readOnly value={info.callback_url} />
          <button className="icon-btn" onClick={() => { navigator.clipboard?.writeText(info.callback_url); toast('Copied'); }}><Copy size={16} /></button></div>
        {local && <div className="warn-box" style={{ marginTop: 10 }}>Meta can't reach <b>localhost</b>. Deploy Slotly to a public HTTPS domain (or use a tunnel such as ngrok / Cloudflare Tunnel) and set <code>PUBLIC_URL</code> in <code>.env</code>.</div>}
        <ol className="steps" style={{ marginTop: 12 }}>
          <li>Set <code>WA_WEBHOOK_VERIFY_TOKEN</code> (any secret string) in <code>.env</code> and restart.</li>
          <li>Meta app → WhatsApp → <b>Configuration</b> → Webhook → Edit: paste the callback URL and the same verify token.</li>
          <li>Under webhook fields, subscribe to <b>messages</b>.</li>
        </ol>
        <Check ok={info.verify_token_set}>Verify token configured</Check>
        <Check ok={info.signature_check}>Signature check (META_APP_SECRET) enabled</Check>
      </div>
      <div className="panel panel-pad">
        <div className="section-title">Platform setup checklist</div>
        <Check ok={cfg.enabled}>Embedded Signup ("Apply with Facebook") {cfg.enabled ? 'enabled' : `— missing ${cfg.missing.join(', ')}`}</Check>
        <Check ok={info.verify_token_set}>Delivery webhook token</Check>
        <ol className="steps" style={{ marginTop: 12 }}>
          <li>Your Meta app must be a <b>WhatsApp Tech Provider</b> (business verification + app review) for other businesses to sign up through you.</li>
          <li>Each customer pays Meta directly for conversations via the payment method on their WhatsApp Business Account.</li>
          <li>Reminders are business-initiated, so they must use <b>approved templates</b> (Templates tab).</li>
        </ol>
      </div>
    </div>
  );
}
