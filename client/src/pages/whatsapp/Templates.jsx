import { useRef, useState } from 'react';
import { Plus, RefreshCw, Trash2, X, FileText, Search, Copy } from 'lucide-react';
import { api, fmt } from '../../api.js';
import { useAuth, useToast } from '../../App.jsx';

const TPL_STATUS = { APPROVED: 'green', PENDING: 'amber', IN_APPEAL: 'amber', REJECTED: 'red', PAUSED: 'amber', DISABLED: 'red' };
const LANGS = [
  ['en_US', 'English (US)'], ['en_GB', 'English (UK)'], ['en', 'English'], ['hi', 'Hindi'], ['mr', 'Marathi'], ['gu', 'Gujarati'],
  ['ta', 'Tamil'], ['te', 'Telugu'], ['bn', 'Bengali'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['pa', 'Punjabi'], ['ur', 'Urdu'],
  ['ar', 'Arabic'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['pt_BR', 'Portuguese (BR)'], ['id', 'Indonesian'],
];
const CATEGORIES = {
  UTILITY: 'Utility — booking confirmations, reminders, updates',
  MARKETING: 'Marketing — offers, re-engagement, promotions',
  AUTHENTICATION: 'Authentication — one-time passcodes',
};
const STARTERS = [
  { name: 'appointment_reminder', category: 'UTILITY', header: 'Session reminder', body: 'Hi {{1}}, this is a reminder that your {{2}} is on {{3}} at {{4}}. Reply if you need to reschedule.', examples: ['Priya', 'Onboarding Call', 'Monday, Dec 7', '10:00 AM'], footer: 'Sent via Slotly' },
  { name: 'booking_confirmation', category: 'UTILITY', header: '', body: 'Hi {{1}}, your {{2}} on {{3}} at {{4}} is confirmed. See you then!', examples: ['Priya', 'Onboarding Call', 'Monday, Dec 7', '10:00 AM'], footer: '' },
  { name: 'session_followup', category: 'UTILITY', header: '', body: 'Hi {{1}}, thanks for attending {{2}}! Book your next session here: {{3}}', examples: ['Priya', 'Onboarding Call', 'https://slotly.app/bill'], footer: '' },
];
const varCount = (t) => new Set([...String(t || '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1])).size;

function TemplateBuilder({ account, onClose, onCreated }) {
  const [f, setF] = useState({ name: '', category: 'UTILITY', language: 'en_US', header: '', header_example: '', body: '', footer: '', buttons: [] });
  const [examples, setExamples] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef(null);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const nBody = varCount(f.body);
  const nHeader = varCount(f.header);

  const addVar = () => {
    const el = bodyRef.current;
    const token = `{{${nBody + 1}}}`;
    const pos = el?.selectionStart ?? f.body.length;
    set('body', f.body.slice(0, pos) + token + f.body.slice(el?.selectionEnd ?? pos));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(pos + token.length, pos + token.length); });
  };
  const useStarter = (s) => { setF((p) => ({ ...p, name: s.name, category: s.category, header: s.header, body: s.body, footer: s.footer })); setExamples(s.examples); };
  const fill = (text, ex) => String(text || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (m, n) => ex[n - 1] || m);

  const submit = async (e) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const r = await api(`/whatsapp-accounts/${account.id}/templates`, {
        method: 'POST',
        body: { ...f, body_examples: examples.slice(0, nBody), header_examples: nHeader ? [f.header_example] : [] },
      });
      onCreated(r);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" style={{ width: 960 }} onSubmit={submit}>
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 style={{ flex: 1 }}>New message template</h2>
          <button type="button" className="icon-btn" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="row small" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
          <span className="muted">Start from:</span>
          {STARTERS.map((s) => <button type="button" key={s.name} className="var-chip" onClick={() => useStarter(s)}>{s.name}</button>)}
        </div>
        {err && <div className="error-box">{err}</div>}
        <div className="tpl-builder">
          <div>
            <div className="grid-3">
              <div className="field" style={{ gridColumn: 'span 3' }}><label className="label">Template name</label>
                <input className="input" value={f.name} onChange={(e) => set('name', e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))} placeholder="appointment_reminder" required />
                <div className="hint">Lowercase letters, numbers and underscores only.</div>
              </div>
            </div>
            <div className="grid-2">
              <div className="field"><label className="label">Category</label>
                <select className="select" value={f.category} onChange={(e) => set('category', e.target.value)}>
                  {Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              <div className="field"><label className="label">Language</label>
                <select className="select" value={f.language} onChange={(e) => set('language', e.target.value)}>
                  {LANGS.map(([k, l]) => <option key={k} value={k}>{l} ({k})</option>)}
                </select>
              </div>
            </div>
            <div className="field"><label className="label">Header <span className="muted small">(optional, max 60 chars, one variable allowed)</span></label>
              <input className="input" maxLength={60} value={f.header} onChange={(e) => set('header', e.target.value)} placeholder="Session reminder" />
              {nHeader > 0 && <input className="input" style={{ marginTop: 6 }} value={f.header_example} onChange={(e) => set('header_example', e.target.value)} placeholder="Sample value for {{1}} in header" required />}
            </div>
            <div className="field">
              <div className="row"><label className="label" style={{ flex: 1 }}>Body</label>
                <button type="button" className="btn btn-sm" onClick={addVar}><Plus /> Add variable</button></div>
              <textarea ref={bodyRef} className="textarea" style={{ minHeight: 130 }} maxLength={1024} value={f.body} onChange={(e) => set('body', e.target.value)}
                placeholder="Hi {{1}}, your {{2}} is on {{3}} at {{4}}." required />
              <div className="hint">{f.body.length}/1024 · Use {'{{1}}'}, {'{{2}}'}… for values filled in by workflows (name, event, date…).</div>
            </div>
            {nBody > 0 && (
              <div className="field">
                <label className="label">Sample values <span className="muted small">(Meta reviews these)</span></label>
                {Array.from({ length: nBody }, (_, i) => (
                  <div key={i} className="row" style={{ marginBottom: 6 }}>
                    <span className="muted" style={{ width: 40, fontFamily: 'monospace' }}>{`{{${i + 1}}}`}</span>
                    <input className="input" value={examples[i] || ''} onChange={(e) => { const x = [...examples]; x[i] = e.target.value; setExamples(x); }} required />
                  </div>
                ))}
              </div>
            )}
            <div className="field"><label className="label">Footer <span className="muted small">(optional)</span></label>
              <input className="input" maxLength={60} value={f.footer} onChange={(e) => set('footer', e.target.value)} placeholder="Reply STOP to opt out" />
            </div>
            <div className="field">
              <div className="row"><label className="label" style={{ flex: 1 }}>Buttons <span className="muted small">(optional)</span></label>
                <select className="select" style={{ width: 200 }} value="" onChange={(e) => e.target.value && set('buttons', [...f.buttons, { type: e.target.value, text: '' }])}>
                  <option value="">+ Add button…</option>
                  <option value="QUICK_REPLY">Quick reply</option>
                  <option value="URL">Visit website</option>
                  <option value="PHONE_NUMBER">Call phone number</option>
                </select>
              </div>
              {f.buttons.map((b, i) => (
                <div key={i} className="row" style={{ marginTop: 6 }}>
                  <span className="badge" style={{ width: 90, justifyContent: 'center' }}>{b.type === 'QUICK_REPLY' ? 'Reply' : b.type === 'URL' ? 'URL' : 'Call'}</span>
                  <input className="input" maxLength={25} placeholder="Button text" value={b.text} onChange={(e) => set('buttons', f.buttons.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
                  {b.type === 'URL' && <input className="input" placeholder="https://…" value={b.url || ''} onChange={(e) => set('buttons', f.buttons.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />}
                  {b.type === 'PHONE_NUMBER' && <input className="input" placeholder="+91…" value={b.phone_number || ''} onChange={(e) => set('buttons', f.buttons.map((x, j) => (j === i ? { ...x, phone_number: e.target.value } : x)))} />}
                  <button type="button" className="icon-btn" onClick={() => set('buttons', f.buttons.filter((_, j) => j !== i))}><X size={16} /></button>
                </div>
              ))}
            </div>
          </div>
          <div>
            <label className="label">Preview</label>
            <div className="wa-phone">
              <div className="wa-phone-head">{account.verified_name || account.label}</div>
              <div className="wa-bg" style={{ borderRadius: 0, minHeight: 300 }}>
                <div className="preview-bubble" style={{ background: '#fff' }}>
                  {f.header && <div style={{ fontWeight: 700, marginBottom: 4 }}>{fill(f.header, [f.header_example])}</div>}
                  {f.body ? fill(f.body, examples) : <span className="muted">Your message body…</span>}
                  {f.footer && <div className="muted small" style={{ marginTop: 6 }}>{f.footer}</div>}
                  <div className="muted" style={{ fontSize: 10, textAlign: 'right' }}>10:00</div>
                </div>
                {f.buttons.filter((b) => b.text).map((b, i) => <div key={i} className="wa-btn">{b.text}</div>)}
              </div>
            </div>
            <div className="hint" style={{ marginTop: 8 }}>Meta usually reviews templates within minutes, sometimes up to 24 hours.</div>
          </div>
        </div>
        <div className="row" style={{ marginTop: 16 }}>
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit for review'}</button>
        </div>
      </form>
    </div>
  );
}

export default function Templates({ account, reload }) {
  const { user } = useAuth();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  if (!account) return <div className="panel empty"><FileText /><div>Connect a WhatsApp number first.</div></div>;

  const sync = async () => {
    setBusy(true);
    try { await api(`/whatsapp-accounts/${account.id}/templates/sync`, { method: 'POST' }); await reload(); toast('Templates synced from Meta'); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  const remove = async (t) => {
    if (!confirm(`Delete template "${t.name}" (all languages) from Meta? Workflow steps using it will stop sending.`)) return;
    try { await api(`/whatsapp-accounts/${account.id}/templates/${encodeURIComponent(t.name)}`, { method: 'DELETE' }); await reload(); toast('Template deleted'); }
    catch (e) { toast(e.message); }
  };
  const list = account.templates.filter((t) => t.name.includes(q.toLowerCase()) && (!status || t.status === status));

  return (
    <>
      {!account.waba_id && <div className="warn-box">Add the WhatsApp Business Account ID to this number (Numbers tab → edit) to manage templates.</div>}
      <div className="toolbar">
        <div className="search"><Search /><input className="input" placeholder="Search templates" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className="pill-select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.keys(TPL_STATUS).map((s) => <option key={s}>{s}</option>)}
        </select>
        <div className="spacer" />
        {account.templates_synced_at && <span className="muted small">Synced {fmt(account.templates_synced_at, user.timezone, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>}
        <button className="btn btn-sm" onClick={sync} disabled={busy || !account.waba_id}><RefreshCw /> {busy ? 'Syncing…' : 'Sync'}</button>
        <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)} disabled={!account.waba_id}><Plus /> Create template</button>
      </div>
      <div className="panel">
        {!list.length ? (
          <div className="empty"><FileText /><div>{account.templates.length ? 'No templates match.' : 'No templates yet. Create one and submit it for Meta review.'}</div></div>
        ) : (
          <table className="table">
            <thead><tr><th>Name</th><th>Category</th><th>Language</th><th>Status</th><th>Content</th><th /></tr></thead>
            <tbody>
              {list.map((t) => (
                <tr key={`${t.name}|${t.language}`}>
                  <td><b>{t.name}</b><div className="muted small">{t.param_count} variable(s)</div></td>
                  <td className="small">{t.category}</td>
                  <td className="small">{t.language}</td>
                  <td>
                    <span className={`badge ${TPL_STATUS[t.status] || ''}`}>{t.status}</span>
                    {t.rejected_reason && <div className="small" style={{ color: 'var(--danger)', marginTop: 4 }}>{t.rejected_reason}</div>}
                  </td>
                  <td className="small" style={{ maxWidth: 380 }}>
                    {t.header && <b>{t.header}<br /></b>}
                    <span className="muted">{t.body}</span>
                    {t.buttons?.length > 0 && <div style={{ marginTop: 4 }}>{t.buttons.map((b) => <span key={b.text} className="badge" style={{ marginRight: 4 }}>{b.text}</span>)}</div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="icon-btn" title="Copy name" onClick={() => { navigator.clipboard?.writeText(t.name); toast('Name copied'); }}><Copy size={15} /></button>
                    <button className="icon-btn" title="Delete" onClick={() => remove(t)}><Trash2 size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && <TemplateBuilder account={account} onClose={() => setCreating(false)}
        onCreated={async (r) => { setCreating(false); await reload(); toast(`Template submitted — status: ${r.status || 'PENDING'}`); }} />}
    </>
  );
}
