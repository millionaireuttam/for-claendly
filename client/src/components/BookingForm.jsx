import { useState } from 'react';
import {
  Type, AlignLeft, Mail, Phone, Hash, SquareCheck, ListChecks, CircleDot, SquareChevronDown, Calendar, Link2,
  ArrowUp, ArrowDown, Copy, Trash2, Lock, Plus, X, Eye, ClipboardList,
} from 'lucide-react';

/* Booking form: the questions an invitee answers for one event (server: server/forms.js). */

export const FIELD_TYPES = {
  short_text: { label: 'Short answer', icon: Type },
  long_text: { label: 'Paragraph', icon: AlignLeft },
  email: { label: 'Email', icon: Mail },
  phone: { label: 'Phone number', icon: Phone },
  number: { label: 'Number', icon: Hash },
  checkbox: { label: 'Checkbox (yes / no)', icon: SquareCheck, hidden: true },
  checkboxes: { label: 'Checkboxes (pick many)', icon: ListChecks },
  radio: { label: 'Radio buttons (pick one)', icon: CircleDot },
  dropdown: { label: 'Dropdown', icon: SquareChevronDown },
  date: { label: 'Date', icon: Calendar },
  url: { label: 'Link / URL', icon: Link2 },
};
const CHOICE = ['checkboxes', 'radio', 'dropdown'];
const BUILTIN_NOTE = {
  name: 'Always asked: the invitee’s name.',
  email: 'Always asked: confirmations go to this address.',
  phone: 'Saved as the invitee’s WhatsApp number, used by WhatsApp reminders.',
  notes: 'Saved as the meeting notes ({{notes}} in messages).',
};

export const defaultForm = () => [
  { id: 'name', builtin: 'name', type: 'short_text', label: 'Name', required: true },
  { id: 'email', builtin: 'email', type: 'email', label: 'Email', required: true },
  { id: 'phone', builtin: 'phone', type: 'phone', label: 'WhatsApp number', required: false, placeholder: '+91 98765 43210' },
  { id: 'notes', builtin: 'notes', type: 'long_text', label: 'Please share anything that will help prepare for our meeting.', required: false },
];
const newId = () => Math.random().toString(36).slice(2, 10);
const LOCKED = (q) => q.builtin === 'name' || q.builtin === 'email';

/** Custom questions only (what the "Booking form" button counts). */
export const customCount = (form) => (form || []).filter((q) => !q.builtin).length;

/* ------------------------------- the form ------------------------------- */

/** Renders the questions. `values`: { name, email, phone, notes, answers: { [id]: value } }. */
export function FormFields({ form, values, onChange, requiresPhone = false, preview = false }) {
  const list = form?.length ? form : defaultForm();
  const get = (q) => (q.builtin ? values[q.builtin] : values.answers?.[q.id]);
  const set = (q, v) => onChange(q.builtin ? { ...values, [q.builtin]: v } : { ...values, answers: { ...values.answers, [q.id]: v } });
  const hasPhone = list.some((q) => q.builtin === 'phone');
  const fields = !hasPhone && requiresPhone
    ? [...list.slice(0, 2), { id: 'phone', builtin: 'phone', type: 'phone', label: 'WhatsApp number', required: true, placeholder: '+91 98765 43210' }, ...list.slice(2)]
    : list;

  return fields.map((q) => {
    const required = q.required || (q.builtin === 'phone' && requiresPhone);
    const v = get(q);
    const label = <label className="label">{q.label} {required ? '*' : q.builtin === 'phone' ? '(optional)' : ''}</label>;
    const common = { required: required && !preview, placeholder: q.placeholder || '' };
    let input;
    switch (q.type) {
      case 'long_text':
        input = <textarea className="textarea" {...common} value={v || ''} onChange={(e) => set(q, e.target.value)} />; break;
      case 'checkbox':
        return (
          <div className="field" key={q.id}>
            <label className="check-row"><input type="checkbox" required={common.required} checked={!!v} onChange={(e) => set(q, e.target.checked)} /> <span>{q.label}{required ? ' *' : ''}</span></label>
          </div>
        );
      case 'checkboxes': {
        const arr = Array.isArray(v) ? v : [];
        input = (
          <div className="choice-list">
            {q.options.map((o) => (
              <label key={o} className="check-row">
                <input type="checkbox" checked={arr.includes(o)} onChange={(e) => set(q, e.target.checked ? [...arr, o] : arr.filter((x) => x !== o))} /> <span>{o}</span>
              </label>
            ))}
          </div>
        );
        break;
      }
      case 'radio':
        input = (
          <div className="choice-list">
            {q.options.map((o) => (
              <label key={o} className="check-row">
                <input type="radio" name={`q-${q.id}`} required={common.required} checked={v === o} onChange={() => set(q, o)} /> <span>{o}</span>
              </label>
            ))}
          </div>
        );
        break;
      case 'dropdown':
        input = (
          <select className="select" required={common.required} value={v || ''} onChange={(e) => set(q, e.target.value)}>
            <option value="">{q.placeholder || 'Select…'}</option>
            {q.options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        );
        break;
      default: {
        const type = { email: 'email', phone: 'tel', number: 'number', date: 'date', url: 'url' }[q.type] || 'text';
        input = <input className="input" type={type} step={q.type === 'number' ? 'any' : undefined} {...common} value={v || ''} onChange={(e) => set(q, e.target.value)} />;
      }
    }
    return (
      <div className="field" key={q.id}>
        {label}
        {input}
        {q.builtin === 'phone' && <div className="hint">Include country code. We'll send your reminders on WhatsApp.</div>}
      </div>
    );
  });
}

/* ------------------------------ the builder ------------------------------ */

function QuestionCard({ q, i, total, onChange, onMove, onCopy, onRemove }) {
  const T = FIELD_TYPES[q.type] || FIELD_TYPES.short_text;
  const set = (k, v) => onChange({ ...q, [k]: v });
  const opts = q.options || [];
  return (
    <div className="q-card">
      <div className="q-head">
        <span className="q-type"><T.icon size={14} /> {q.builtin ? 'Built-in' : T.label}</span>
        <div className="spacer" />
        <button type="button" className="icon-btn" title="Move up" disabled={i === 0 || LOCKED(q)} onClick={() => onMove(-1)}><ArrowUp size={15} /></button>
        <button type="button" className="icon-btn" title="Move down" disabled={i === total - 1 || LOCKED(q)} onClick={() => onMove(1)}><ArrowDown size={15} /></button>
        {!q.builtin && <button type="button" className="icon-btn" title="Duplicate" onClick={onCopy}><Copy size={15} /></button>}
        {LOCKED(q)
          ? <span className="icon-btn" title="Name and email are always asked"><Lock size={15} /></span>
          : <button type="button" className="icon-btn" title="Remove" onClick={onRemove}><Trash2 size={15} /></button>}
      </div>
      <div className="field" style={{ marginBottom: 10 }}>
        <input className="input" value={q.label} placeholder="Write your question" onChange={(e) => set('label', e.target.value)} />
      </div>
      {!q.builtin && (
        <div className="field" style={{ marginBottom: 10 }}>
          <select className="select" value={q.type} onChange={(e) => {
            const type = e.target.value;
            onChange({ ...q, type, options: CHOICE.includes(type) ? (opts.length ? opts : ['Option 1', 'Option 2']) : undefined });
          }}>
            {Object.entries(FIELD_TYPES).filter(([k, t]) => !t.hidden || k === q.type).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
          </select>
        </div>
      )}
      {CHOICE.includes(q.type) && (
        <div className="q-options">
          {opts.map((o, k) => (
            <div key={k} className="row" style={{ gap: 6 }}>
              {q.type === 'checkboxes' ? <SquareCheck size={15} className="muted" /> : q.type === 'radio' ? <CircleDot size={15} className="muted" /> : <span className="muted small" style={{ width: 15 }}>{k + 1}.</span>}
              <input className="input" value={o} onChange={(e) => set('options', opts.map((x, j) => (j === k ? e.target.value : x)))} placeholder={`Option ${k + 1}`} />
              <button type="button" className="icon-btn" disabled={opts.length < 2} onClick={() => set('options', opts.filter((_, j) => j !== k))} title="Remove option"><X size={15} /></button>
            </div>
          ))}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => set('options', [...opts, `Option ${opts.length + 1}`])}><Plus /> Add option</button>
        </div>
      )}
      {['short_text', 'long_text', 'email', 'phone', 'number', 'url', 'dropdown'].includes(q.type) && !LOCKED(q) && (
        <div className="field" style={{ marginBottom: 10 }}>
          <input className="input" value={q.placeholder || ''} placeholder={q.type === 'dropdown' ? 'Placeholder (e.g. Select…)' : 'Placeholder text (optional)'} onChange={(e) => set('placeholder', e.target.value)} />
        </div>
      )}
      <div className="row" style={{ gap: 8 }}>
        {LOCKED(q) ? <span className="muted small">{BUILTIN_NOTE[q.builtin]}</span> : (
          <>
            <label className="row small" style={{ gap: 8 }}>
              <span className="switch"><input type="checkbox" checked={!!q.required} onChange={(e) => set('required', e.target.checked)} /><span /></span>
              Required
            </label>
            {q.builtin && <span className="muted small">· {BUILTIN_NOTE[q.builtin]}</span>}
          </>
        )}
      </div>
    </div>
  );
}

/** Edit the questions of one event. Changes apply when the event is saved. */
export function BookingFormModal({ form, eventName, requiresPhone, onApply, onClose }) {
  const [list, setList] = useState(() => (form?.length ? form : defaultForm()).map((q) => ({ ...q, options: q.options ? [...q.options] : undefined })));
  const [values, setValues] = useState({ name: '', email: '', phone: '', notes: '', answers: {} });
  const [err, setErr] = useState('');
  const update = (i, q) => setList((l) => l.map((x, j) => (j === i ? q : x)));
  const move = (i, d) => setList((l) => {
    const j = i + d;
    if (j < 0 || j >= l.length || LOCKED(l[j])) return l;
    const c = [...l]; [c[i], c[j]] = [c[j], c[i]]; return c;
  });
  const add = (type) => setList((l) => [...l, {
    id: newId(), type, label: '', required: false, ...(CHOICE.includes(type) ? { options: ['Option 1', 'Option 2'] } : {}),
  }]);
  const missing = ['phone', 'notes'].filter((b) => !list.some((q) => q.builtin === b));

  const apply = () => {
    const bad = list.findIndex((q) => !q.label.trim() || (CHOICE.includes(q.type) && !q.options?.some((o) => o.trim())));
    if (bad >= 0) { setErr(`Question ${bad + 1}: ${!list[bad].label.trim() ? 'write the question' : 'add at least one option'}.`); return; }
    onApply(list.map((q) => ({ ...q, label: q.label.trim(), ...(q.options ? { options: q.options.map((o) => o.trim()).filter(Boolean) } : {}) })));
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal form-modal">
        <div className="row" style={{ marginBottom: 4 }}>
          <h2 style={{ margin: 0 }}><ClipboardList size={20} /> Booking form</h2>
          <div className="spacer" />
          <button type="button" className="icon-btn" onClick={onClose}><X size={18} /></button>
        </div>
        <p className="muted" style={{ marginTop: 4 }}>
          Questions invitees answer when they book {eventName ? <b>{eventName}</b> : 'this event'}. Only this event uses them.
        </p>
        {err && <div className="error-box">{err}</div>}
        <div className="form-builder">
          <div>
            {list.map((q, i) => (
              <QuestionCard key={q.id} q={q} i={i} total={list.length}
                onChange={(nq) => { setErr(''); update(i, nq); }}
                onMove={(d) => move(i, d)}
                onCopy={() => setList((l) => [...l.slice(0, i + 1), { ...q, id: newId(), label: `${q.label} (copy)`, options: q.options ? [...q.options] : undefined }, ...l.slice(i + 1)])}
                onRemove={() => setList((l) => l.filter((_, j) => j !== i))} />
            ))}
            <div className="section-title" style={{ marginTop: 18 }}>Add a question</div>
            <div className="q-add-grid">
              {Object.entries(FIELD_TYPES).filter(([, t]) => !t.hidden).map(([k, t]) => (
                <button type="button" key={k} className="q-add" onClick={() => add(k)}><t.icon size={15} /> {t.label}</button>
              ))}
            </div>
            {missing.length > 0 && (
              <div className="row small" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                <span className="muted">Put back:</span>
                {missing.map((b) => (
                  <button type="button" key={b} className="btn btn-sm" onClick={() => setList((l) => [...l, defaultForm().find((q) => q.builtin === b)])}>
                    <Plus /> {b === 'phone' ? 'WhatsApp number' : 'Notes'}
                  </button>
                ))}
              </div>
            )}
            {requiresPhone && missing.includes('phone') && (
              <div className="info-box" style={{ marginTop: 12 }}>A WhatsApp workflow sends to invitees of this event, so the booking page will still ask for their WhatsApp number.</div>
            )}
          </div>
          <div className="form-preview">
            <div className="muted small" style={{ fontWeight: 700, textTransform: 'uppercase', marginBottom: 10 }}><Eye size={13} /> Invitee sees</div>
            <h3 style={{ marginTop: 0 }}>Enter Details</h3>
            <FormFields form={list.filter((q) => q.label.trim())} values={values} onChange={setValues} requiresPhone={requiresPhone} preview />
            <button type="button" className="btn btn-primary" disabled>Schedule Event</button>
          </div>
        </div>
        <div className="row" style={{ marginTop: 18 }}>
          <span className="muted small">Saved when you save the event.</span>
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={apply}>Done</button>
        </div>
      </div>
    </div>
  );
}
