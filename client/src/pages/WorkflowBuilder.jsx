import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Zap, Plus, Trash2, MoreHorizontal, Pencil, Copy, ArrowUp, ArrowDown, X, Check, AlertTriangle, Flag, Layers, AlarmClock,
  Send, CircleCheck, CircleX, GitMerge,
} from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../App.jsx';
import { useClickOutside } from '../components/Layout.jsx';
import {
  TRIGGERS, ACTIONS, RECIPES, VARIABLES, CONDITION_FIELDS, OPERATORS, needsValue, conditionText, renderSample, blankWorkflow,
  newTrigger, triggerEvents, describeTrigger, time12, WAIT_DAYS, waitUntilText, operatorsFor, WEEKDAYS,
} from '../workflowTemplates.js';

const uid = () => Math.random().toString(36).slice(2, 10);
const triggerReady = (t) => t.all_events || (t.event_type_ids || []).length > 0;

/* If / Else: a branch step is followed by its YES steps (then_count), then its NO steps (else_count). */
const pathKey = (side) => (side === 'yes' ? 'then_count' : 'else_count');
const pathLen = (s, side) => Number(s.config?.[pathKey(side)]) || 0;
/** For each step: null, or { at: index of its If / Else, side: 'yes' | 'no' }. */
function lanesOf(steps) {
  const lanes = steps.map(() => null);
  steps.forEach((s, at) => {
    if (s.type !== 'branch') return;
    const yes = pathLen(s, 'yes'), no = pathLen(s, 'no');
    for (let k = at + 1; k <= at + yes + no && k < steps.length; k++) lanes[k] = { at, side: k <= at + yes ? 'yes' : 'no' };
  });
  return lanes;
}
const sameLane = (a, b) => (!a && !b) || (!!a && !!b && a.at === b.at && a.side === b.side);
/** Change the length of an If / Else path by d. */
const resizePath = (steps, lane, d) => steps.map((s, j) => (j === lane.at
  ? { ...s, config: { ...s.config, [pathKey(lane.side)]: Math.max(0, pathLen(s, lane.side) + d) } } : s));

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

function IfPassedField({ value, onChange }) {
  return (
    <div className="field"><label className="label">If that moment has already passed</label>
      <select className="select" value={value === 'stop' ? 'stop' : 'continue'} onChange={(e) => onChange(e.target.value)}>
        <option value="stop">Stop the workflow (skip the rest)</option>
        <option value="continue">Continue with the next step right away</option>
      </select>
    </div>
  );
}

function QuickPicks({ items, isOn, onPick }) {
  return (
    <div className="quick-picks">
      {items.map((it) => (
        <button key={it.label} type="button" className={`quick-pick${isOn(it) ? ' on' : ''}`} onClick={() => onPick(it)}>{it.label}</button>
      ))}
    </div>
  );
}

const BEFORE_PICKS = [{ label: '15 min', amount: 15, unit: 'minutes' }, { label: '1 hour', amount: 1, unit: 'hours' },
  { label: '24 hours', amount: 24, unit: 'hours' }, { label: '2 days', amount: 2, unit: 'days' }];
const AFTER_PICKS = [{ label: 'Right away', amount: 0, unit: 'minutes' }, { label: '1 hour', amount: 1, unit: 'hours' },
  { label: '1 day', amount: 1, unit: 'days' }, { label: '1 week', amount: 7, unit: 'days' }];
const TIME_PICKS = ['08:00', '09:00', '12:00', '17:00', '19:00'];
const todayIso = () => new Date().toLocaleDateString('en-CA');

/** Custom booking form questions across the host's events (for "Answer to a question" rules). */
const formQuestions = (events) => events.flatMap((e) => (e.booking_form || [])
  .filter((q) => !q.builtin).map((q) => ({ id: q.id, label: q.label, type: q.type, options: q.options || [], event: e.name })));

/** Field + rule + value, shared by Condition and If / Else. */
function RuleFields({ c, set, events, lead }) {
  const questions = formQuestions(events);
  const ops = operatorsFor(c.field);
  const op = ops.includes(c.operator) ? c.operator : ops[0];
  const question = questions.find((q) => q.id === c.question);
  const changeField = (field) => set({
    field, operator: operatorsFor(field)[0], question: undefined, question_label: undefined,
    value: { first_booking: 'yes', weekday: 'Monday', event_kind: 'one_on_one', hours_until: '24', reschedule_count: '0' }[field] ?? '',
  });
  const valueInput = () => {
    if (c.field === 'event_type') return (
      <select className="select" value={c.value} onChange={(e) => set({ value: e.target.value })}>
        <option value="">— choose event —</option>
        {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
      </select>);
    if (c.field === 'event_kind') return (
      <select className="select" value={c.value} onChange={(e) => set({ value: e.target.value })}>
        <option value="one_on_one">One-on-one</option><option value="group">Group</option>
      </select>);
    if (c.field === 'weekday') return (
      <select className="select" value={c.value} onChange={(e) => set({ value: e.target.value })}>
        {WEEKDAYS.map((d) => <option key={d}>{d}</option>)}
      </select>);
    if (['hours_until', 'reschedule_count'].includes(c.field)) return (
      <div className="row" style={{ gap: 8 }}>
        <input className="input" type="number" min="0" style={{ width: 120 }} value={c.value ?? ''} onChange={(e) => set({ value: e.target.value })} />
        <span className="muted small">{c.field === 'hours_until' ? 'hours (checked when this step runs)' : 'times'}</span>
      </div>);
    if (question?.options.length && ['equals', 'not_equals', 'contains', 'not_contains'].includes(op)) return (
      <select className="select" value={c.value} onChange={(e) => set({ value: e.target.value })}>
        <option value="">— choose an option —</option>
        {question.options.map((o) => <option key={o}>{o}</option>)}
      </select>);
    return <input className="input" value={c.value || ''} onChange={(e) => set({ value: e.target.value })} placeholder="value" />;
  };
  return (
    <>
      <div className="field"><label className="label">{lead}</label>
        <select className="select" value={c.field} onChange={(e) => changeField(e.target.value)}>
          {Object.entries(CONDITION_FIELDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {c.field === 'answer' && (
        <div className="field"><label className="label">Question</label>
          <select className="select" value={c.question || ''}
            onChange={(e) => { const q = questions.find((x) => x.id === e.target.value); set({ question: q?.id || '', question_label: q?.label || '', value: '' }); }}>
            <option value="">— choose a question —</option>
            {questions.map((q) => <option key={`${q.event}-${q.id}`} value={q.id}>{q.label} ({q.event})</option>)}
          </select>
          {!questions.length && <div className="hint">No custom questions yet — add them in an event type's <b>Booking form</b>.</div>}
          {question?.type === 'checkbox' && <div className="hint">Ticked = "is not empty", not ticked = "is empty".</div>}
        </div>
      )}
      {c.field === 'first_booking' ? (
        <div className="field">
          <select className="select" value={c.value === 'no' ? 'no' : 'yes'} onChange={(e) => set({ operator: 'equals', value: e.target.value })}>
            <option value="yes">Yes — this is their first booking with you</option>
            <option value="no">No — they have booked with you before</option>
          </select>
        </div>
      ) : (
        <>
          <div className="field">
            <select className="select" value={op} onChange={(e) => set({ operator: e.target.value })}>
              {ops.map((o) => <option key={o} value={o}>{OPERATORS[o]}</option>)}
            </select>
          </div>
          {needsValue(op) && <div className="field">{valueInput()}</div>}
        </>
      )}
    </>
  );
}

/** Sending hours, retries, calendar invite and "Send test" for email / WhatsApp steps. */
function SendOptions({ step, set, channel }) {
  const c = step.config;
  const w = c.send_window || {};
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const setWin = (patch) => set({ send_window: { start: '09:00', end: '20:00', tz: 'invitee', days: 'all', ...w, ...patch } });
  const test = async () => {
    setBusy(true);
    try {
      const r = await api('/workflows/test-step', { method: 'POST', body: { step } });
      toast(r.simulated ? `Test simulated (no ${channel === 'email' ? 'email' : 'WhatsApp'} sender connected) — would go to ${r.to}` : `Test sent to ${r.to}`);
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="send-options">
      <div className="send-options-title">Sending options</div>
      <label className="row check-line">
        <span className="switch"><input type="checkbox" checked={!!w.enabled} onChange={(e) => setWin({ enabled: e.target.checked })} /><span /></span>
        Only send during set hours
      </label>
      {w.enabled && (
        <>
          <div className="grid-2">
            <div className="field"><label className="label">From</label>
              <input className="input" type="time" value={w.start || '09:00'} onChange={(e) => setWin({ start: e.target.value })} /></div>
            <div className="field"><label className="label">Until</label>
              <input className="input" type="time" value={w.end || '20:00'} onChange={(e) => setWin({ end: e.target.value })} /></div>
          </div>
          <div className="grid-2">
            <div className="field"><label className="label">Time zone</label>
              <select className="select" value={w.tz === 'host' ? 'host' : 'invitee'} onChange={(e) => setWin({ tz: e.target.value })}>
                <option value="invitee">Invitee's time</option><option value="host">My time</option>
              </select></div>
            <div className="field"><label className="label">Days</label>
              <select className="select" value={w.days === 'weekdays' ? 'weekdays' : 'all'} onChange={(e) => setWin({ days: e.target.value })}>
                <option value="all">Every day</option><option value="weekdays">Weekdays only (Mon–Fri)</option>
              </select></div>
          </div>
          <div className="hint" style={{ marginTop: -6, marginBottom: 12 }}>
            If this step is reached outside {time12(w.start || '09:00')}–{time12(w.end || '20:00')}, the message waits and goes out when the hours open — no more 2 AM messages.
          </div>
        </>
      )}
      <div className="field"><label className="label">If sending fails</label>
        <select className="select" value={Number(c.retries) || 0} onChange={(e) => set({ retries: Number(e.target.value) })}>
          <option value={0}>Don't try again</option>
          <option value={1}>Try again once (10 minutes later)</option>
          <option value={2}>Try again up to 2 times</option>
          <option value={3}>Try again up to 3 times</option>
        </select>
      </div>
      {channel === 'email' && (
        <label className="row check-line" style={{ alignItems: 'flex-start' }}>
          <input type="checkbox" checked={!!c.attach_ics} onChange={(e) => set({ attach_ics: e.target.checked })} style={{ marginTop: 3 }} />
          <span>Attach a calendar invite (.ics)<span className="hint" style={{ display: 'block', marginTop: 2 }}>
            Invitees add the meeting to Google, Outlook or Apple Calendar in one click. Sent after a reschedule it updates the time; after a cancellation it removes the meeting.</span></span>
        </label>
      )}
      <div className="row" style={{ marginTop: 12 }}>
        <button type="button" className="btn btn-sm" onClick={test} disabled={busy}><Send /> {busy ? 'Sending…' : 'Send test to me'}</button>
        <span className="hint" style={{ margin: 0 }}>Goes to {channel === 'email' ? 'your email' : 'your WhatsApp number'}, filled in with your latest booking.</span>
      </div>
    </div>
  );
}

/* ============================== drawers ============================== */

function TriggerEditor({ trigger, onChange, events, usedTypes }) {
  const ids = trigger.event_type_ids || [];
  const ready = triggerReady(trigger);
  const toggle = (id) => onChange({ ...trigger, all_events: false, event_type_ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] });
  return (
    <>
      <div className="field">
        <label className="label">When this happens</label>
        <div className="trig-options">
          {Object.entries(TRIGGERS).map(([k, t]) => {
            const taken = k !== trigger.type && usedTypes.includes(k);
            return (
              <button key={k} type="button" disabled={taken} title={taken ? 'Already a trigger of this workflow' : ''}
                className={`trig-option${trigger.type === k ? ' on' : ''}`} style={{ '--c': t.color }}
                onClick={() => onChange({ ...trigger, type: k, ...(k !== 'on_booking' ? { apply_to_existing: undefined } : {}) })}>
                <span className="trig-option-icon"><t.icon size={16} /></span>
                <span><b>{t.label}</b><span className="muted small">{t.help}</span></span>
                {trigger.type === k && <Check size={16} className="trig-option-check" />}
              </button>
            );
          })}
        </div>
      </div>

      <div className={`field which-event${ready ? '' : ' need'}`}>
        <label className="label">Which event is this for?</label>
        {!ready && <div className="which-hint"><AlertTriangle size={14} /> Choose the event (or events) this trigger should watch.</div>}
        <div className="event-pick">
          <label className={`event-pick-row${trigger.all_events ? ' on' : ''}`}>
            <input type="checkbox" checked={!!trigger.all_events}
              onChange={(e) => onChange({ ...trigger, all_events: e.target.checked, event_type_ids: [] })} />
            <span className="event-pick-dot all"><Layers size={11} /></span>
            <span className="event-pick-name"><b>All event types</b><span className="muted small">Including ones you create later</span></span>
          </label>
          {events.map((ev) => (
            <label key={ev.id} className={`event-pick-row${!trigger.all_events && ids.includes(ev.id) ? ' on' : ''}`}>
              <input type="checkbox" checked={!trigger.all_events && ids.includes(ev.id)} onChange={() => toggle(ev.id)} />
              <span className="event-pick-dot" style={{ background: ev.color }} />
              <span className="event-pick-name">
                <b>{ev.name}</b>
                <span className="muted small">{ev.duration} min · {ev.kind === 'group' ? 'Group' : 'One-on-one'}{ev.active ? '' : ' · off'}</span>
              </span>
            </label>
          ))}
          {!events.length && <div className="muted small" style={{ padding: 10 }}>You have no event types yet. <Link to="/app/scheduling">Create one</Link>.</div>}
        </div>
      </div>

      {trigger.type === 'on_booking' && (
        <label className="row small" style={{ gap: 8, alignItems: 'flex-start', marginBottom: 14 }}>
          <input type="checkbox" style={{ marginTop: 3 }} checked={!!trigger.apply_to_existing}
            onChange={(e) => onChange({ ...trigger, apply_to_existing: e.target.checked || undefined })} />
          <span>Also start for meetings that are already booked<br />
            <span className="muted">Useful for reminders: when this workflow is switched on, upcoming meetings get it too.</span></span>
        </label>
      )}
      <div className="info-box">{TRIGGERS[trigger.type].info}</div>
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
        <SendOptions step={step} set={set} channel="email" />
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
        <SendOptions step={step} set={set} channel="whatsapp" />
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

  if (step.type === 'wait_before' || step.type === 'wait_after') {
    const before = step.type === 'wait_before';
    const anchor = c.anchor || (before ? 'event_start' : 'event_end');
    return (
      <>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="field" style={{ width: 120 }}><label className="label">How long {before ? 'before' : 'after'}</label>
            <input className="input" type="number" min={0} value={c.amount} onChange={(e) => set({ amount: Math.max(0, +e.target.value) })} />
          </div>
          <div className="field" style={{ width: 120 }}><label className="label">&nbsp;</label>
            <select className="select" value={c.unit} onChange={(e) => set({ unit: e.target.value })}>
              <option value="minutes">minutes</option><option value="hours">hours</option><option value="days">days</option>
            </select>
          </div>
        </div>
        <QuickPicks items={before ? BEFORE_PICKS : AFTER_PICKS}
          isOn={(it) => Number(c.amount) === it.amount && (c.unit === it.unit || it.amount === 0)}
          onPick={(it) => set({ amount: it.amount, unit: it.unit })} />
        <div className="field"><label className="label">{before ? 'Before' : 'After'} the event…</label>
          <select className="select" value={anchor} onChange={(e) => set({ anchor: e.target.value })}>
            <option value="event_start">starts</option>
            <option value="event_end">ends</option>
          </select>
        </div>
        <IfPassedField value={c.if_passed ?? (before ? 'stop' : 'continue')} onChange={(v) => set({ if_passed: v })} />
        <div className="info-box">
          Waits until <b>{ACTIONS[step.type].summary({ ...c, anchor }).toLowerCase()}</b>, then continues with the next step.
          {' '}If the meeting is rescheduled, this moves to the new time automatically.
          {before && (c.if_passed ?? 'stop') === 'stop' ? ' Someone who books later than this gets no message from the steps below.' : ''}
        </div>
      </>
    );
  }

  if (step.type === 'wait_until') {
    const day = c.day || 'meeting_day';
    const days = Number(c.days) || 1;
    return (
      <>
        <div className="field">
          <label className="label">Time</label>
          <div className="time-pick">
            <AlarmClock size={22} />
            <input className="input time-input" type="time" value={c.time || '09:00'} onChange={(e) => e.target.value && set({ time: e.target.value })} />
          </div>
          <QuickPicks items={TIME_PICKS.map((t) => ({ label: time12(t), t }))} isOn={(it) => (c.time || '09:00') === it.t} onPick={(it) => set({ time: it.t })} />
        </div>
        <div className="field"><label className="label">On</label>
          <select className="select" value={day} onChange={(e) => set({ day: e.target.value, ...(e.target.value === 'date' && !c.date ? { date: todayIso() } : {}) })}>
            {Object.entries(WAIT_DAYS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        {(day === 'before_meeting' || day === 'after_meeting') && (
          <div className="row" style={{ alignItems: 'center' }}>
            <div className="field" style={{ width: 90 }}>
              <input className="input" type="number" min={1} max={60} value={days} onChange={(e) => set({ days: Math.min(60, Math.max(1, +e.target.value || 1)) })} />
            </div>
            <div className="field muted small" style={{ flex: 1 }}>day{days > 1 ? 's' : ''} {day === 'before_meeting' ? 'before' : 'after'} the meeting</div>
          </div>
        )}
        {day === 'date' && (
          <div className="field"><label className="label">Date</label>
            <input className="input" type="date" min={todayIso()} value={c.date || ''} onChange={(e) => set({ date: e.target.value })} />
          </div>
        )}
        <div className="field"><label className="label">Time zone</label>
          <select className="select" value={c.tz === 'host' ? 'host' : 'invitee'} onChange={(e) => set({ tz: e.target.value })}>
            <option value="invitee">Invitee's time zone</option>
            <option value="host">My time zone</option>
          </select>
        </div>
        {day !== 'next' && <IfPassedField value={c.if_passed ?? 'stop'} onChange={(v) => set({ if_passed: v })} />}
        <div className="info-box">
          Waits until <b>{waitUntilText({ ...c, day, days })}</b>, then continues with the next step.
          {day === 'next' && ' That is today if the time has not passed yet when this step is reached, otherwise tomorrow.'}
          {['meeting_day', 'before_meeting', 'after_meeting'].includes(day) && ' If the meeting is rescheduled, this moves with it.'}
        </div>
      </>
    );
  }

  if (step.type === 'condition') {
    return (
      <>
        <RuleFields c={c} set={set} events={events} lead="Continue only if" />
        <div className="info-box"><b>{conditionText(c, events)}</b> → continue. Otherwise the workflow stops for that booking.
          Want different steps instead of stopping? Use <b>If / Else</b>.</div>
      </>
    );
  }

  if (step.type === 'branch') {
    const yes = Number(c.then_count) || 0, no = Number(c.else_count) || 0;
    return (
      <>
        <RuleFields c={c} set={set} events={events} lead="Check whether" />
        <div className="branch-sum">
          <div className="branch-sum-path yes"><CircleCheck size={15} /> <b>YES</b> · {yes} step{yes === 1 ? '' : 's'}</div>
          <div className="branch-sum-path no"><CircleX size={15} /> <b>NO</b> · {no} step{no === 1 ? '' : 's'}</div>
        </div>
        <div className="info-box">
          <b>{conditionText(c, events)}</b> → the <b>YES</b> path runs, otherwise the <b>NO</b> path. Afterwards the workflow continues
          with the steps below both paths. Add steps to a path with its <b>+ Add step</b> button on the canvas.
        </div>
      </>
    );
  }

  if (step.type === 'stop') {
    return <div className="info-box">The workflow ends here for this booking — nothing after this step runs. Handy at the end of an <b>If / Else</b> path.</div>;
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
        <div className="field"><label className="label">If the URL doesn't answer with success</label>
          <select className="select" value={Number(c.retries) || 0} onChange={(e) => set({ retries: Number(e.target.value) })}>
            <option value={0}>Don't try again</option>
            <option value={1}>Try again once (10 minutes later)</option>
            <option value={2}>Try again up to 2 times</option>
            <option value={3}>Try again up to 3 times</option>
          </select>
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
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/event-types').then(setEvents);
    api('/whatsapp-accounts').then(setWaAccounts).catch(() => {});
    api('/email-accounts').then(setEmailAccounts).catch(() => {});
    if (isNew) {
      const recipe = RECIPES.find((r) => r.key === sp.get('recipe'));
      setWf({ ...blankWorkflow(), ...(recipe ? recipe.build() : {}) });
      setDirty(!!recipe);
      // start with the trigger: pick one, then say which event it is for
      if (recipe) setSel({ kind: 'trigger', index: 0 });
      else setPicker({ kind: 'trigger' });
    } else {
      api(`/workflows/${id}`).then(setWf).catch((e) => setErr(e.message));
    }
  }, [id, isNew, sp]);

  if (!wf) return <div className="page">{err && <div className="error-box">{err}</div>}</div>;

  const update = (patch) => { setWf((w) => ({ ...w, ...patch })); setDirty(true); };
  const setStep = (i, step) => update({ steps: wf.steps.map((s, j) => (j === i ? step : s)) });
  const setTrigger = (i, t) => update({ triggers: wf.triggers.map((x, j) => (j === i ? t : x)) });
  const lanes = lanesOf(wf.steps);
  // `lane`: add the step into that If / Else path
  const addStep = (type, at, lane = null) => {
    let steps = [...wf.steps];
    steps.splice(at, 0, { id: uid(), type, config: ACTIONS[type].defaults() });
    if (lane) steps = resizePath(steps, lane, 1);
    update({ steps });
    setPicker(null);
    setSel({ kind: 'step', index: at });
  };
  // steps move only within their own path, and never across an If / Else block
  const canMove = (i, d) => {
    const j = i + d;
    return j >= 0 && j < wf.steps.length && wf.steps[i].type !== 'branch' && wf.steps[j].type !== 'branch' && sameLane(lanes[i], lanes[j]);
  };
  const moveStep = (i, d) => {
    const steps = [...wf.steps];
    [steps[i], steps[i + d]] = [steps[i + d], steps[i]];
    update({ steps });
    setSel(null);
  };
  const removeStep = (i) => {
    let steps = wf.steps.filter((_, j) => j !== i);
    if (lanes[i]) steps = resizePath(steps, lanes[i], -1);
    if (wf.steps[i].type === 'branch' && pathLen(wf.steps[i], 'yes') + pathLen(wf.steps[i], 'no') > 0) toast('If / Else removed — the steps in its paths were kept');
    update({ steps });
    setSel(null);
  };
  const duplicateStep = (i) => {
    let steps = [...wf.steps];
    steps.splice(i + 1, 0, { ...wf.steps[i], id: uid(), config: structuredClone(wf.steps[i].config) });
    if (lanes[i]) steps = resizePath(steps, lanes[i], 1);
    update({ steps });
  };

  const save = async () => {
    setErr('');
    const missing = wf.triggers.findIndex((t) => !triggerReady(t));
    if (!wf.triggers.length) { setPicker({ kind: 'trigger' }); return setErr('Choose a trigger first.'); }
    if (missing >= 0) {
      setSel({ kind: 'trigger', index: missing });
      return setErr(`Trigger "${TRIGGERS[wf.triggers[missing].type].label}": choose which event it is for.`);
    }
    setBusy(true);
    try {
      const saved = await api(isNew ? '/workflows' : `/workflows/${id}`, { method: isNew ? 'POST' : 'PUT', body: wf });
      setWf(saved); setDirty(false);
      toast('Workflow saved');
      if (isNew) nav(`/app/workflows/${saved.id}`, { replace: true });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  // an If / Else can't go inside another If / Else path
  const actionGroups = (inLane) => Object.entries(ACTIONS)
    .filter(([k]) => !(inLane && k === 'branch'))
    .reduce((g, [k, m]) => ({ ...g, [m.group]: [...(g[m.group] || []), [k, m]] }), {});
  const selected = sel?.kind === 'step' ? wf.steps[sel.index] : sel?.kind === 'trigger' ? wf.triggers[sel.index] : null;
  const card = (s, i) => {
    const m = ACTIONS[s.type];
    const isSel = sel?.kind === 'step' && sel.index === i;
    return (
      <div className={`flow-card${isSel ? ' on' : ''}`} style={{ '--c': m.color }}
        onClick={(e) => { e.stopPropagation(); setSel({ kind: 'step', index: i }); }}>
        <span className="flow-card-icon"><m.icon size={18} /></span>
        <div className="flow-card-text">
          <b>{m.label}</b>
          <span>{s.type === 'condition' ? conditionText(s.config, events)
            : s.type === 'branch' ? conditionText(s.config, events) : m.summary(s.config)}</span>
        </div>
        <Menu items={[
          { label: 'Edit', icon: Pencil, onClick: () => setSel({ kind: 'step', index: i }) },
          s.type !== 'branch' && { label: 'Duplicate', icon: Copy, onClick: () => duplicateStep(i) },
          { label: 'Move up', icon: ArrowUp, onClick: () => moveStep(i, -1), disabled: !canMove(i, -1) },
          { label: 'Move down', icon: ArrowDown, onClick: () => moveStep(i, 1), disabled: !canMove(i, 1) },
          { label: 'Delete', icon: Trash2, onClick: () => removeStep(i), danger: true },
        ]} />
      </div>
    );
  };

  /** The step list, with each If / Else drawn as two side-by-side paths. */
  const renderFlow = () => {
    const out = [];
    const colorOf = (k) => (wf.steps[k] ? ACTIONS[wf.steps[k].type].color : '#94a3b8');
    for (let i = 0; i < wf.steps.length; i++) {
      const s = wf.steps[i];
      if (s.type !== 'branch') {
        out.push(
          <div key={s.id} className="flow-item">
            {card(s, i)}
            <Connector color={colorOf(i + 1)} onAdd={() => setPicker({ kind: 'action', at: i + 1 })} />
          </div>
        );
        continue;
      }
      const yes = pathLen(s, 'yes'), no = pathLen(s, 'no');
      const path = (side, from, count) => {
        const lane = { at: i, side };
        return (
          <div className={`branch-lane ${side}`}>
            <div className="branch-lane-head">
              {side === 'yes' ? <><CircleCheck size={14} /> YES</> : <><CircleX size={14} /> NO</>}
              <span>{side === 'yes' ? 'rule met' : 'otherwise'}</span>
            </div>
            {count > 0 && <Connector color={colorOf(from)} onAdd={() => setPicker({ kind: 'action', at: from, lane })} title={`Add a step at the top of the ${side.toUpperCase()} path`} />}
            {Array.from({ length: count }, (_, k) => from + k).filter((k) => k < wf.steps.length).map((k) => (
              <div key={wf.steps[k].id} className="flow-item">
                {card(wf.steps[k], k)}
                {k < from + count - 1 && <Connector color={colorOf(k + 1)} onAdd={() => setPicker({ kind: 'action', at: k + 1, lane })} />}
              </div>
            ))}
            <button className={`branch-add ${side}`} onClick={(e) => { e.stopPropagation(); setPicker({ kind: 'action', at: from + count, lane }); }}>
              <Plus size={13} /> Add step{count ? '' : ` to ${side.toUpperCase()}`}
            </button>
            {count === 0 && <div className="branch-empty">Nothing here — continues below</div>}
          </div>
        );
      };
      const end = i + yes + no;
      out.push(
        <div key={s.id} className="flow-item">
          {card(s, i)}
          <div className="branch-split"><div className="flow-line" /></div>
          <div className="branch-lanes">
            {path('yes', i + 1, yes)}
            {path('no', i + yes + 1, no)}
          </div>
          <div className="branch-join"><GitMerge size={13} /> Paths join</div>
          <Connector color={colorOf(end + 1)} onAdd={() => setPicker({ kind: 'action', at: end + 1 })} />
        </div>
      );
      i = end;
    }
    return out;
  };

  const usedTypes = wf.triggers.map((t) => t.type);
  const freeTypes = Object.keys(TRIGGERS).filter((k) => !usedTypes.includes(k));
  const removeTrigger = (i) => { update({ triggers: wf.triggers.filter((_, j) => j !== i) }); setSel(null); };

  return (
    <div className="builder">
      {/* ---------- top bar ---------- */}
      <div className="builder-top">
        <Link to="/app/workflows" className="icon-btn" title="Back to workflows"><ArrowLeft size={18} /></Link>
        <input className="builder-name" value={wf.name} onChange={(e) => update({ name: e.target.value })} aria-label="Workflow name" />
        {dirty && <span className="badge amber">Unsaved</span>}
        <div className="spacer" />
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
                  const ev = triggerEvents(t, events);
                  return (
                    <div key={i} className={`trigger-chip${sel?.kind === 'trigger' && sel.index === i ? ' on' : ''}${ev ? '' : ' warn'}`}
                      onClick={() => setSel({ kind: 'trigger', index: i })} title={describeTrigger(t, events)}>
                      <m.icon size={14} color={m.color} />
                      <span>{m.label}</span>
                      {ev ? <span className="muted small">· {ev}</span> : <span className="chip-warn"><AlertTriangle size={12} /> choose event</span>}
                      <button className="chip-x" title="Remove trigger" onClick={(e) => { e.stopPropagation(); removeTrigger(i); }}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })}
                {!wf.triggers.length && (
                  <button className="trigger-empty" onClick={() => setPicker({ kind: 'trigger' })}><Plus size={14} /> Choose a trigger</button>
                )}
              </div>
              {wf.triggers.length > 0 && freeTypes.length > 0 && (
                <button className="trigger-plus" title="Add trigger" onClick={() => setPicker({ kind: 'trigger' })}><Plus size={16} /></button>
              )}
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
                <Connector color={ACTIONS[wf.steps[0].type].color} onAdd={() => setPicker({ kind: 'action', at: 0 })} />
                {renderFlow()}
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
                <div className="muted small">{sel.kind === 'step' ? `Step ${sel.index + 1} of ${wf.steps.length}` : describeTrigger(selected, events)}</div>
              </div>
              <button className="icon-btn" onClick={() => setSel(null)}><X size={18} /></button>
            </div>
            {sel.kind === 'trigger'
              ? <TriggerEditor trigger={selected} onChange={(t) => setTrigger(sel.index, t)} events={events} usedTypes={usedTypes} />
              : <StepEditor key={selected.id} step={selected} onChange={(s) => setStep(sel.index, s)} events={events} waAccounts={waAccounts} emailAccounts={emailAccounts} />}
            <div className="row" style={{ marginTop: 20, borderTop: '1px solid var(--border-soft)', paddingTop: 14 }}>
              {sel.kind === 'step'
                ? <button className="btn btn-sm btn-danger" onClick={() => removeStep(sel.index)}><Trash2 /> Delete step</button>
                : <button className="btn btn-sm btn-danger" onClick={() => removeTrigger(sel.index)}><Trash2 /> Remove trigger</button>}
              <div className="spacer" />
              <button className="btn btn-sm btn-primary" disabled={sel.kind === 'trigger' && !triggerReady(selected)}
                title={sel.kind === 'trigger' && !triggerReady(selected) ? 'Choose which event first' : ''}
                onClick={() => { setSel(null); if (sel.kind === 'trigger' && !wf.steps.length) setPicker({ kind: 'action', at: 0 }); }}>
                <Check /> Done
              </button>
            </div>
          </aside>
        )}
      </div>

      {picker?.kind === 'action' && (
        <Picker title={picker.lane ? `Add a step to the ${picker.lane.side.toUpperCase()} path` : 'Add an action'} groups={actionGroups(!!picker.lane)}
          onClose={() => setPicker(null)} onPick={(type) => addStep(type, picker.at, picker.lane)} />
      )}
      {picker?.kind === 'trigger' && (
        <Picker title={wf.triggers.length ? 'Add another trigger' : 'Start this workflow when…'}
          groups={{ 'Booking events': freeTypes.map((k) => [k, TRIGGERS[k]]) }}
          onClose={() => setPicker(null)}
          onPick={(type) => {
            update({ triggers: [...wf.triggers, newTrigger(type)] });
            setPicker(null);
            setSel({ kind: 'trigger', index: wf.triggers.length }); // the drawer then asks which event
          }} />
      )}
    </div>
  );
}
