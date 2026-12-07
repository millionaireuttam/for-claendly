import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Zap, Plus, Trash2, MoreHorizontal, Pencil, Copy, ArrowUp, ArrowDown, X, ChevronDown, Check, AlertTriangle, Flag,
} from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../App.jsx';
import { useClickOutside } from '../components/Layout.jsx';
import {
  TRIGGERS, ACTIONS, RECIPES, VARIABLES, CONDITION_FIELDS, OPERATORS, needsValue, conditionText, renderSample, blankWorkflow, fmtDuration,
} from '../workflowTemplates.js';

const uid = () => Math.random().toString(36).slice(2, 10);
const UNITS = [{ v: 1, l: 'minutes' }, { v: 60, l: 'hours' }, { v: 1440, l: 'days' }];
const splitOffset = (m) => (m && m % 1440 === 0 ? [m / 1440, 1440] : m && m % 60 === 0 ? [m / 60, 60] : [m || 0, 1]);

/* ============================== small pieces ============================== */

function Connector({ color = '#94a3b8', onAdd, title = 'Add action here' }) {
  return (
    <div className="flow-connector" style={{ '--c': color }}>
      <div className="flow-line" />
      {onAdd && <button className="flow-add" title={title} onClick={onAdd}><Plus size={14} /></button>}
      <div className="flow-line" />
      <div className="flow-arrow" />
    </div>
  );
}

function Menu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(useCallback(() => setOpen(false), []));
  return (
    <div className="menu-wrap" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label="Step options"><MoreHorizontal size={18} /></button>
      {open && (
        <div className="menu">
          {items.filter(Boolean).map((it) => (
            <button key={it.label} className={it.danger ? 'danger' : ''} disabled={it.disabled} style={it.disabled ? { opacity: 0.4 } : undefined}
              onClick={() => { setOpen(false); it.onClick(); }}>
              <it.icon /> {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Picker({ title, groups, onPick, onClose }) {
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 560 }}>
        <div className="row" style={{ marginBottom: 14 }}>
          <h2 style={{ flex: 1 }}>{title}</h2>
          <button className="icon-btn" onClick={onClose}><X size={18} /></button>
        </div>
        {Object.entries(groups).map(([group, list]) => (
          <div key={group} style={{ marginBottom: 14 }}>
            <div className="muted small" style={{ fontWeight: 700, textTransform: 'uppercase', marginBottom: 8 }}>{group}</div>
            <div className="picker-grid">
              {list.map(([key, meta]) => (
                <button key={key} className="picker-item" onClick={() => onPick(key)}>
                  <span className="picker-icon" style={{ background: `${meta.color}1a`, color: meta.color }}><meta.icon size={18} /></span>
                  <span><b>{meta.label}</b><span className="muted small">{meta.help}</span></span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function VarChips({ onInsert }) {
  return (
    <div className="field">
      <label className="label">Insert variable <span className="muted small">(click to insert at the cursor)</span></label>
      <div className="vars">
        {VARIABLES.map((v) => (
          <span key={v} className="var-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => onInsert(`{{${v}}}`)}>{`{{${v}}}`}</span>
        ))}
      </div>
    </div>
  );
}

/* ============================== drawers ============================== */

function TriggerEditor({ trigger, onChange }) {
  const [amount, unit] = splitOffset(trigger.offset_minutes);
  const timed = trigger.type === 'before_event' || trigger.type === 'after_event';
  return (
    <>
      <div className="field">
        <label className="label">Trigger</label>
        <select className="select" value={trigger.type} onChange={(e) => onChange({ ...trigger, type: e.target.value })}>
          {Object.entries(TRIGGERS).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
        </select>
      </div>
      {timed && (
        <div className="row">
          <div className="field" style={{ width: 100 }}>
            <label className="label">{trigger.type === 'before_event' ? 'How long before' : 'How long after'}</label>
            <input className="input" type="number" min={0} value={amount} onChange={(e) => onChange({ ...trigger, offset_minutes: Math.max(0, +e.target.value) * unit })} />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label className="label">&nbsp;</label>
            <select className="select" value={unit} onChange={(e) => onChange({ ...trigger, offset_minutes: amount * +e.target.value })}>
              {UNITS.map((u) => <option key={u.v} value={u.v}>{u.l}</option>)}
            </select>
          </div>
        </div>
      )}
      <div className="info-box">
        {trigger.type === 'on_booking' && 'Runs immediately when someone books one of the selected event types.'}
        {trigger.type === 'before_event' && `Runs ${fmtDuration(trigger.offset_minutes)} before each booked event starts. If someone books later than that, this trigger is skipped for them.`}
        {trigger.type === 'after_event' && `Runs ${trigger.offset_minutes ? `${fmtDuration(trigger.offset_minutes)} after` : 'when'} each event ends.`}
        {trigger.type === 'on_cancel' && 'Runs when the invitee or you cancel a booking.'}
        {' '}If a booking is cancelled, any unfinished run of this workflow stops automatically (except the cancel trigger).
      </div>
    </>
  );
}

function RecipientFields({ c, set, channel }) {
  return (
    <div className="grid-2">
      <div className="field">
        <label className="label">Send to</label>
        <select className="select" value={c.recipient || 'invitee'} onChange={(e) => set({ recipient: e.target.value })}>
          <option value="invitee">Invitee</option>
          <option value="host">Host (me)</option>
          <option value="custom">Custom {channel === 'email' ? 'email' : 'number'}</option>
        </select>
      </div>
      {c.recipient === 'custom' && (
        <div className="field">
          <label className="label">{channel === 'email' ? 'Email address' : 'WhatsApp number'}</label>
          <input className="input" value={c.to || ''} onChange={(e) => set({ to: e.target.value })} placeholder={channel === 'email' ? 'team@company.com' : '919876543210'} />
        </div>
      )}
    </div>
  );
}

function AccountSelect({ accounts, value, onChange, show, link, kind }) {
  const def = accounts.find((a) => a.is_default);
  return (
    <div className="field">
      <label className="label">Send from</label>
      <select className="select" value={value || ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{def ? `Default — ${show(def)}` : 'Platform default / simulated'}</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{show(a)}{a.status !== 'connected' ? ' (not verified)' : ''}</option>)}
      </select>
      {!accounts.length && <div className="hint">No {kind} connected — messages will be simulated. <Link to={link}>Connect one</Link>.</div>}
    </div>
  );
}

function StepEditor({ step, onChange, events, waAccounts, emailAccounts }) {
  const c = step.config;
  const set = (patch) => onChange({ ...step, config: { ...c, ...patch } });
  const focused = useRef(null);
  const track = (key, index) => ({ onFocus: (e) => (focused.current = { key, index, el: e.target }) });
  const insert = (token) => {
    const f = focused.current;
    if (!f) return navigator.clipboard?.writeText(token);
    const cur = f.index === undefined ? c[f.key] || '' : c[f.key][f.index] || '';
    const pos = f.el.selectionStart ?? cur.length;
    const next = cur.slice(0, pos) + token + cur.slice(f.el.selectionEnd ?? pos);
    if (f.index === undefined) set({ [f.key]: next });
    else set({ [f.key]: c[f.key].map((p, i) => (i === f.index ? next : p)) });
    requestAnimationFrame(() => { f.el.focus(); f.el.setSelectionRange(pos + token.length, pos + token.length); });
  };

  if (step.type === 'send_email') {
    return (
      <>
        <RecipientFields c={c} set={set} channel="email" />
        <AccountSelect accounts={emailAccounts} value={c.account_id} onChange={(v) => set({ account_id: v })} kind="email sender" link="/app/email"
          show={(a) => `${a.label} <${a.from_email}>`} />
        <div className="field"><label className="label">Subject</label><input className="input" value={c.subject || ''} onChange={(e) => set({ subject: e.target.value })} {...track('subject')} /></div>
        <div className="field"><label className="label">Body</label><textarea className="textarea" style={{ minHeight: 180 }} value={c.body || ''} onChange={(e) => set({ body: e.target.value })} {...track('body')} /></div>
        <VarChips onInsert={insert} />
        <label className="label">Preview</label>
        <div className="preview-mail"><b>{renderSample(c.subject)}</b><hr style={{ border: 'none', borderTop: '1px solid var(--border-soft)' }} />{renderSample(c.body)}</div>
      </>
    );
  }

  if (step.type === 'send_whatsapp') {
    const acct = waAccounts.find((a) => a.id === Number(c.account_id)) || waAccounts.find((a) => a.is_default);
    const approved = (acct?.templates || []).filter((t) => t.status === 'APPROVED');
    const tpl = approved.find((t) => t.name === c.template_name && t.language === c.template_lang);
    const pick = (val) => {
      const t = approved.find((x) => `${x.name}|${x.language}` === val);
      if (!t) return;
      set({
        template_name: t.name, template_lang: t.language,
        params: Array.from({ length: t.param_count }, (_, i) => c.params?.[i] ?? ''),
        header_params: Array.from({ length: t.header_param_count || 0 }, (_, i) => c.header_params?.[i] ?? ''),
      });
    };
    const fill = (text, values) => String(text || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (m, n) => renderSample(values?.[n - 1]) || m);
    return (
      <>
        <RecipientFields c={c} set={set} channel="whatsapp" />
        <AccountSelect accounts={waAccounts} value={c.account_id} onChange={(v) => set({ account_id: v })} kind="WhatsApp number" link="/app/whatsapp"
          show={(a) => `${a.label}${a.display_phone ? ` (${a.display_phone})` : ''}`} />
        <div className="field">
          <div className="seg">
            <button type="button" className={c.mode !== 'text' ? 'on' : ''} onClick={() => set({ mode: 'template' })}>Approved template</button>
            <button type="button" className={c.mode === 'text' ? 'on' : ''} onClick={() => set({ mode: 'text' })}>Free-form text</button>
          </div>
        </div>
        {c.mode === 'text' ? (
          <>
            <div className="warn-box">Free-form text is only delivered if the person messaged your number in the last 24 hours. Use a template for reminders.</div>
            <div className="field"><label className="label">Message</label><textarea className="textarea" value={c.text || ''} onChange={(e) => set({ text: e.target.value })} {...track('text')} /></div>
            <VarChips onInsert={insert} />
            <div className="wa-bg"><div className="preview-bubble">{renderSample(c.text)}</div></div>
          </>
        ) : (
          <>
            {approved.length > 0 ? (
              <div className="field">
                <label className="label">Template</label>
                <select className="select" value={`${c.template_name}|${c.template_lang}`} onChange={(e) => pick(e.target.value)}>
                  <option value="|">— choose an approved template —</option>
                  {!tpl && c.template_name && <option value={`${c.template_name}|${c.template_lang}`}>{c.template_name} ({c.template_lang}) — not found</option>}
                  {approved.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} ({t.language})</option>)}
                </select>
                <div className="hint"><Link to="/app/whatsapp?tab=templates">Manage templates</Link></div>
              </div>
            ) : (
              <>
                <div className="info-box">No approved templates loaded for this number yet. Create them on the <Link to="/app/whatsapp?tab=templates">WABA → Templates</Link> page, or type the exact name below.</div>
                <div className="grid-2">
                  <div className="field"><label className="label">Template name</label><input className="input" value={c.template_name || ''} onChange={(e) => set({ template_name: e.target.value })} placeholder="appointment_reminder" /></div>
                  <div className="field"><label className="label">Language</label><input className="input" value={c.template_lang || ''} onChange={(e) => set({ template_lang: e.target.value })} placeholder="en_US" /></div>
                </div>
              </>
            )}
            {(c.header_params || []).map((p, i) => (
              <div key={`h${i}`} className="field"><label className="label">Header {`{{${i + 1}}}`}</label>
                <input className="input" value={p} {...track('header_params', i)} onChange={(e) => set({ header_params: c.header_params.map((x, j) => (j === i ? e.target.value : x)) })} />
              </div>
            ))}
            {(c.params || []).map((p, i) => (
              <div key={i} className="row" style={{ marginBottom: 8 }}>
                <span className="muted" style={{ width: 44, fontFamily: 'monospace' }}>{`{{${i + 1}}}`}</span>
                <input className="input" value={p} {...track('params', i)} onChange={(e) => set({ params: c.params.map((x, j) => (j === i ? e.target.value : x)) })} />
                {!tpl && <button type="button" className="icon-btn" onClick={() => set({ params: c.params.filter((_, j) => j !== i) })}><X size={16} /></button>}
              </div>
            ))}
            {!tpl && <button type="button" className="btn btn-sm" style={{ marginBottom: 14 }} onClick={() => set({ params: [...(c.params || []), ''] })}><Plus /> Add variable</button>}
            <VarChips onInsert={insert} />
            {tpl && (
              <>
                <label className="label">Preview</label>
                <div className="wa-bg"><div className="preview-bubble">
                  {tpl.header && <div style={{ fontWeight: 700, marginBottom: 4 }}>{fill(tpl.header, c.header_params)}</div>}
                  {fill(tpl.body, c.params)}
                  {tpl.footer && <div className="muted small" style={{ marginTop: 6 }}>{tpl.footer}</div>}
                  {tpl.buttons?.map((b) => <div key={b.text} className="wa-btn">{b.text}</div>)}
                </div></div>
              </>
            )}
          </>
        )}
      </>
    );
  }

  if (step.type === 'delay') {
    return (
      <>
        <div className="row">
          <div className="field" style={{ width: 110 }}><label className="label">Wait for</label>
            <input className="input" type="number" min={1} value={c.amount} onChange={(e) => set({ amount: Math.max(1, +e.target.value) })} />
          </div>
          <div className="field" style={{ flex: 1 }}><label className="label">&nbsp;</label>
            <select className="select" value={c.unit} onChange={(e) => set({ unit: e.target.value })}>
              <option value="minutes">minutes</option><option value="hours">hours</option><option value="days">days</option>
            </select>
          </div>
        </div>
        <div className="info-box">The workflow pauses here, then continues with the next step.</div>
      </>
    );
  }

  if (step.type === 'wait_until') {
    return (
      <>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="field" style={{ width: 90 }}><label className="label">Amount</label>
            <input className="input" type="number" min={0} value={c.amount} onChange={(e) => set({ amount: Math.max(0, +e.target.value) })} />
          </div>
          <div className="field" style={{ width: 120 }}><label className="label">&nbsp;</label>
            <select className="select" value={c.unit} onChange={(e) => set({ unit: e.target.value })}>
              <option value="minutes">minutes</option><option value="hours">hours</option><option value="days">days</option>
            </select>
          </div>
          <div className="field" style={{ width: 110 }}><label className="label">&nbsp;</label>
            <select className="select" value={c.direction} onChange={(e) => set({ direction: e.target.value })}>
              <option value="before">before</option><option value="after">after</option>
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}><label className="label">&nbsp;</label>
            <select className="select" value={c.anchor} onChange={(e) => set({ anchor: e.target.value })}>
              <option value="event_start">event starts</option><option value="event_end">event ends</option>
            </select>
          </div>
        </div>
        <div className="info-box">Pauses until that moment. If it has already passed, the workflow continues immediately.</div>
      </>
    );
  }

  if (step.type === 'condition') {
    return (
      <>
        <div className="field"><label className="label">Continue only if</label>
          <select className="select" value={c.field} onChange={(e) => set({ field: e.target.value, value: '' })}>
            {Object.entries(CONDITION_FIELDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="field">
          <select className="select" value={c.operator} onChange={(e) => set({ operator: e.target.value })}>
            {Object.entries(OPERATORS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        {needsValue(c.operator) && (
          <div className="field">
            {c.field === 'event_type' ? (
              <select className="select" value={c.value} onChange={(e) => set({ value: e.target.value })}>
                <option value="">— choose event —</option>
                {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            ) : c.field === 'event_kind' ? (
              <select className="select" value={c.value} onChange={(e) => set({ value: e.target.value })}>
                <option value="one_on_one">One-on-one</option><option value="group">Group</option>
              </select>
            ) : (
              <input className="input" value={c.value || ''} onChange={(e) => set({ value: e.target.value })} placeholder="value" />
            )}
          </div>
        )}
        <div className="info-box"><b>{conditionText(c, events)}</b> → continue. Otherwise the workflow stops for that booking.</div>
      </>
    );
  }

  if (step.type === 'webhook') {
    return (
      <>
        <div className="field"><label className="label">Webhook URL</label>
          <input className="input" value={c.url || ''} onChange={(e) => set({ url: e.target.value })} placeholder="https://hooks.zapier.com/…" />
        </div>
        <div className="info-box">
          Sends a <code>POST</code> with JSON: <code>workflow</code>, <code>trigger</code>, <code>booking</code> (invitee name, email, phone, times),
          <code> event_type</code>, <code>host</code> and all <code>variables</code>. Works with Zapier, Make, n8n, Pabbly or your own CRM.
        </div>
      </>
    );
  }
  return null;
}

/* ============================== main page ============================== */

export default function WorkflowBuilder() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const isNew = id === 'new';
  const nav = useNavigate();
  const toast = useToast();
  const [wf, setWf] = useState(null);
  const [events, setEvents] = useState([]);
  const [waAccounts, setWaAccounts] = useState([]);
  const [emailAccounts, setEmailAccounts] = useState([]);
  const [sel, setSel] = useState(null);          // {kind:'trigger'|'step', index}
  const [picker, setPicker] = useState(null);    // {kind:'action', at} | {kind:'trigger'}
  const [etOpen, setEtOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const etRef = useClickOutside(useCallback(() => setEtOpen(false), []));

  useEffect(() => {
    api('/event-types').then(setEvents);
    api('/whatsapp-accounts').then(setWaAccounts).catch(() => {});
    api('/email-accounts').then(setEmailAccounts).catch(() => {});
    if (isNew) {
      const recipe = RECIPES.find((r) => r.key === sp.get('recipe'));
      setWf({ ...blankWorkflow(), ...(recipe ? recipe.build() : {}) });
      setDirty(!!recipe);
      if (!recipe) setPicker({ kind: 'action', at: 0 });
    } else {
      api(`/workflows/${id}`).then(setWf).catch((e) => setErr(e.message));
    }
  }, [id, isNew, sp]);

  if (!wf) return <div className="page">{err && <div className="error-box">{err}</div>}</div>;

  const update = (patch) => { setWf((w) => ({ ...w, ...patch })); setDirty(true); };
  const setStep = (i, step) => update({ steps: wf.steps.map((s, j) => (j === i ? step : s)) });
  const setTrigger = (i, t) => update({ triggers: wf.triggers.map((x, j) => (j === i ? t : x)) });
  const addStep = (type, at) => {
    const steps = [...wf.steps];
    steps.splice(at, 0, { id: uid(), type, config: ACTIONS[type].defaults() });
    update({ steps });
    setPicker(null);
    setSel({ kind: 'step', index: at });
  };
  const moveStep = (i, d) => {
    const steps = [...wf.steps];
    [steps[i], steps[i + d]] = [steps[i + d], steps[i]];
    update({ steps });
    setSel(null);
  };
  const removeStep = (i) => { update({ steps: wf.steps.filter((_, j) => j !== i) }); setSel(null); };
  const duplicateStep = (i) => {
    const steps = [...wf.steps];
    steps.splice(i + 1, 0, { ...wf.steps[i], id: uid(), config: structuredClone(wf.steps[i].config) });
    update({ steps });
  };

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const saved = await api(isNew ? '/workflows' : `/workflows/${id}`, { method: isNew ? 'POST' : 'PUT', body: wf });
      setWf(saved); setDirty(false);
      toast('Workflow saved');
      if (isNew) nav(`/app/workflows/${saved.id}`, { replace: true });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const actionGroups = Object.entries(ACTIONS).reduce((g, [k, m]) => ({ ...g, [m.group]: [...(g[m.group] || []), [k, m]] }), {});
  const selected = sel?.kind === 'step' ? wf.steps[sel.index] : sel?.kind === 'trigger' ? wf.triggers[sel.index] : null;
  const etLabel = wf.apply_all ? 'All event types' : `${wf.event_type_ids.length} event type${wf.event_type_ids.length === 1 ? '' : 's'}`;

  return (
    <div className="builder">
      {/* ---------- top bar ---------- */}
      <div className="builder-top">
        <Link to="/app/workflows" className="icon-btn" title="Back to workflows"><ArrowLeft size={18} /></Link>
        <input className="builder-name" value={wf.name} onChange={(e) => update({ name: e.target.value })} aria-label="Workflow name" />
        {dirty && <span className="badge amber">Unsaved</span>}
        <div className="spacer" />
        <div className="menu-wrap" ref={etRef}>
          <button className="btn btn-sm" onClick={() => setEtOpen((o) => !o)}>Applies to: {etLabel} <ChevronDown size={14} /></button>
          {etOpen && (
            <div className="menu" style={{ minWidth: 260, padding: 10 }}>
              <label className="row small" style={{ gap: 8, marginBottom: 8 }}>
                <input type="checkbox" checked={wf.apply_all} onChange={(e) => update({ apply_all: e.target.checked })} /> All event types (incl. future)
              </label>
              {!wf.apply_all && events.map((ev) => (
                <label key={ev.id} className="row small" style={{ gap: 8, padding: '4px 0' }}>
                  <input type="checkbox" checked={wf.event_type_ids.includes(ev.id)}
                    onChange={(e) => update({ event_type_ids: e.target.checked ? [...wf.event_type_ids, ev.id] : wf.event_type_ids.filter((x) => x !== ev.id) })} />
                  <span style={{ width: 9, height: 9, borderRadius: 5, background: ev.color }} /> {ev.name}
                </label>
              ))}
            </div>
          )}
        </div>
        <label className="row small" style={{ gap: 8 }}>
          <span className="switch"><input type="checkbox" checked={!!wf.active} onChange={(e) => update({ active: e.target.checked })} /><span /></span>
          {wf.active ? 'Active' : 'Off'}
        </label>
        <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
      {err && <div className="error-box" style={{ margin: '12px 20px 0' }}><AlertTriangle size={14} /> {err}</div>}

      <div className="builder-body">
        {/* ---------- canvas ---------- */}
        <div className="flow-canvas" onClick={() => setSel(null)}>
          <div className="flow">
            <div className="trigger-bar" onClick={(e) => e.stopPropagation()}>
              <span className="trigger-title"><Zap size={14} /> TRIGGERS <span className="trigger-count">{wf.triggers.length}</span></span>
              <span className="trigger-sep" />
              <div className="trigger-chips">
                {wf.triggers.map((t, i) => {
                  const m = TRIGGERS[t.type];
                  return (
                    <div key={i} className={`trigger-chip${sel?.kind === 'trigger' && sel.index === i ? ' on' : ''}`} onClick={() => setSel({ kind: 'trigger', index: i })}>
                      <m.icon size={14} color={m.color} />
                      <span>{m.label}</span>
                      {(t.type === 'before_event' || t.type === 'after_event') && <span className="muted small">· {fmtDuration(t.offset_minutes)}</span>}
                      {wf.triggers.length > 1 && (
                        <button className="chip-x" title="Remove trigger"
                          onClick={(e) => { e.stopPropagation(); update({ triggers: wf.triggers.filter((_, j) => j !== i) }); setSel(null); }}>
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <button className="trigger-plus" title="Add trigger" onClick={() => setPicker({ kind: 'trigger' })}><Plus size={16} /></button>
            </div>

            {wf.steps.length === 0 ? (
              <>
                <Connector />
                <button className="flow-empty" onClick={(e) => { e.stopPropagation(); setPicker({ kind: 'action', at: 0 }); }}>
                  <Plus size={18} /> Add your first action
                </button>
              </>
            ) : (
              <>
                <Connector color={ACTIONS[wf.steps[0].type].color} onAdd={(e) => { setPicker({ kind: 'action', at: 0 }); }} />
                {wf.steps.map((s, i) => {
                  const m = ACTIONS[s.type];
                  const next = wf.steps[i + 1];
                  const isSel = sel?.kind === 'step' && sel.index === i;
                  return (
                    <div key={s.id} className="flow-item">
                      <div className={`flow-card${isSel ? ' on' : ''}`} style={{ '--c': m.color }}
                        onClick={(e) => { e.stopPropagation(); setSel({ kind: 'step', index: i }); }}>
                        <span className="flow-card-icon"><m.icon size={18} /></span>
                        <div className="flow-card-text">
                          <b>{m.label}</b>
                          <span>{s.type === 'condition' ? conditionText(s.config, events) : m.summary(s.config)}</span>
                        </div>
                        <Menu items={[
                          { label: 'Edit', icon: Pencil, onClick: () => setSel({ kind: 'step', index: i }) },
                          { label: 'Duplicate', icon: Copy, onClick: () => duplicateStep(i) },
                          { label: 'Move up', icon: ArrowUp, onClick: () => moveStep(i, -1), disabled: i === 0 },
                          { label: 'Move down', icon: ArrowDown, onClick: () => moveStep(i, 1), disabled: i === wf.steps.length - 1 },
                          { label: 'Delete', icon: Trash2, onClick: () => removeStep(i), danger: true },
                        ]} />
                      </div>
                      <Connector color={next ? ACTIONS[next.type].color : '#94a3b8'} onAdd={() => setPicker({ kind: 'action', at: i + 1 })} />
                    </div>
                  );
                })}
                <div className="flow-end"><Flag size={13} /> End</div>
              </>
            )}
          </div>
        </div>

        {/* ---------- settings drawer ---------- */}
        {selected && (
          <aside className="flow-drawer">
            <div className="row" style={{ marginBottom: 16 }}>
              {sel.kind === 'step' ? (() => { const m = ACTIONS[selected.type]; return (
                <span className="picker-icon" style={{ background: `${m.color}1a`, color: m.color }}><m.icon size={18} /></span>); })()
                : <span className="picker-icon" style={{ background: '#fff4d6', color: '#b26b00' }}><Zap size={18} /></span>}
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 16 }}>{sel.kind === 'step' ? ACTIONS[selected.type].label : 'Trigger'}</div>
                <div className="muted small">{sel.kind === 'step' ? `Step ${sel.index + 1} of ${wf.steps.length}` : TRIGGERS[selected.type].describe(selected)}</div>
              </div>
              <button className="icon-btn" onClick={() => setSel(null)}><X size={18} /></button>
            </div>
            {sel.kind === 'trigger'
              ? <TriggerEditor trigger={selected} onChange={(t) => setTrigger(sel.index, t)} />
              : <StepEditor key={selected.id} step={selected} onChange={(s) => setStep(sel.index, s)} events={events} waAccounts={waAccounts} emailAccounts={emailAccounts} />}
            <div className="row" style={{ marginTop: 20, borderTop: '1px solid var(--border-soft)', paddingTop: 14 }}>
              {sel.kind === 'step'
                ? <button className="btn btn-sm btn-danger" onClick={() => removeStep(sel.index)}><Trash2 /> Delete step</button>
                : wf.triggers.length > 1 && <button className="btn btn-sm btn-danger" onClick={() => { update({ triggers: wf.triggers.filter((_, j) => j !== sel.index) }); setSel(null); }}><Trash2 /> Remove trigger</button>}
              <div className="spacer" />
              <button className="btn btn-sm btn-primary" onClick={() => setSel(null)}><Check /> Done</button>
            </div>
          </aside>
        )}
      </div>

      {picker?.kind === 'action' && (
        <Picker title="Add an action" groups={actionGroups} onClose={() => setPicker(null)} onPick={(type) => addStep(type, picker.at)} />
      )}
      {picker?.kind === 'trigger' && (
        <Picker title="Add a trigger" groups={{ 'Booking events': Object.entries(TRIGGERS).map(([k, t]) => [k, { ...t, help: t.describe({ offset_minutes: 60 }) }]) }}
          onClose={() => setPicker(null)}
          onPick={(type) => {
            update({ triggers: [...wf.triggers, { type, offset_minutes: type === 'before_event' ? 60 : 0 }] });
            setPicker(null);
            setSel({ kind: 'trigger', index: wf.triggers.length });
          }} />
      )}
    </div>
  );
}
