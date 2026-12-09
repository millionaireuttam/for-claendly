/* Booking form: the questions an invitee answers when booking a particular event.
 *
 * Saved on the event type as JSON (event_types.booking_form). Each field:
 *   { id, type, label, required, options?, placeholder?, builtin? }
 * Built-in fields fill the booking's own columns:
 *   name -> invitee_name, email -> invitee_email (always first, always required)
 *   phone -> invitee_phone (WhatsApp number), notes -> notes        (optional, removable)
 * Every other field is a custom question; its answer is stored on the booking
 * (bookings.answers) together with the question's label at the time of booking. */
import { randomUUID } from 'node:crypto';

export const FIELD_TYPES = ['short_text', 'long_text', 'email', 'phone', 'number', 'checkbox', 'checkboxes', 'radio', 'dropdown', 'date', 'url'];
export const CHOICE_TYPES = ['checkboxes', 'radio', 'dropdown'];
const BUILTINS = {
  name: { type: 'short_text', label: 'Name' },
  email: { type: 'email', label: 'Email' },
  phone: { type: 'phone', label: 'WhatsApp number' },
  notes: { type: 'long_text', label: 'Please share anything that will help prepare for our meeting.' },
};
const MAX_FIELDS = 30;
const MAX_OPTIONS = 50;

const newId = () => randomUUID().slice(0, 8);
const str = (v, max) => String(v ?? '').trim().slice(0, max);

export const defaultForm = () => [
  { id: 'name', builtin: 'name', type: 'short_text', label: 'Name', required: true },
  { id: 'email', builtin: 'email', type: 'email', label: 'Email', required: true },
  { id: 'phone', builtin: 'phone', type: 'phone', label: 'WhatsApp number', required: false, placeholder: '+91 98765 43210' },
  { id: 'notes', builtin: 'notes', type: 'long_text', label: BUILTINS.notes.label, required: false },
];

/** The event's form (the default one if the host never changed it). */
export function formFor(et) {
  let f = null;
  try { f = JSON.parse(et?.booking_form || 'null'); } catch { /* fall back */ }
  return Array.isArray(f) && f.length ? f : defaultForm();
}

/** Check and tidy a form the host saved. Throws a readable error. */
export function normalizeForm(raw) {
  if (raw == null || raw === '') return defaultForm();
  const list = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
  if (!Array.isArray(list)) throw new Error('Booking form: invalid questions.');
  if (list.length > MAX_FIELDS) throw new Error(`Booking form: at most ${MAX_FIELDS} questions.`);
  const seen = new Set(), builtins = new Set();
  const out = [];
  list.forEach((q, i) => {
    const n = `Booking form, question ${i + 1}`;
    const builtin = BUILTINS[q?.builtin] ? q.builtin : null;
    if (builtin && builtins.has(builtin)) return; // duplicates of a built-in field are dropped
    const type = builtin ? BUILTINS[builtin].type : q?.type;
    if (!FIELD_TYPES.includes(type)) throw new Error(`${n}: unknown answer type.`);
    const label = str(q.label, 300) || (builtin ? BUILTINS[builtin].label : '');
    if (!label) throw new Error(`${n}: write the question.`);
    let id = builtin || str(q.id, 20).replace(/[^\w-]/g, '');
    if (!id || seen.has(id) || BUILTINS[id]) id = newId();
    seen.add(id);
    const field = { id, type, label, required: builtin === 'name' || builtin === 'email' ? true : !!q.required };
    if (builtin) { field.builtin = builtin; builtins.add(builtin); }
    const ph = str(q.placeholder, 120);
    if (ph && !['checkbox', 'checkboxes', 'radio', 'date'].includes(type)) field.placeholder = ph;
    if (CHOICE_TYPES.includes(type)) {
      const opts = [...new Set((Array.isArray(q.options) ? q.options : []).map((o) => str(o, 200)).filter(Boolean))];
      if (!opts.length) throw new Error(`${n} ("${label}"): add at least one option.`);
      if (opts.length > MAX_OPTIONS) throw new Error(`${n} ("${label}"): at most ${MAX_OPTIONS} options.`);
      field.options = opts;
    }
    out.push(field);
  });
  // name and email always come first
  const pick = (b) => out.find((f) => f.builtin === b) || { ...defaultForm().find((f) => f.builtin === b) };
  return [pick('name'), pick('email'), ...out.filter((f) => f.builtin !== 'name' && f.builtin !== 'email')];
}

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Check one answer; returns the cleaned value ('' / [] / false when empty). */
function checkAnswer(f, v) {
  const where = `"${f.label}"`;
  switch (f.type) {
    case 'checkbox': return v === true || v === 'true' || v === 1;
    case 'checkboxes': {
      const arr = (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x));
      const bad = arr.find((x) => !f.options.includes(x));
      if (bad) throw new Error(`${where}: pick from the listed options.`);
      return [...new Set(arr)];
    }
    case 'radio':
    case 'dropdown': {
      const s = str(v, 200);
      if (s && !f.options.includes(s)) throw new Error(`${where}: pick from the listed options.`);
      return s;
    }
    case 'number': {
      const s = str(v, 40);
      if (s && !Number.isFinite(Number(s))) throw new Error(`${where}: enter a number.`);
      return s;
    }
    case 'email': {
      const s = str(v, 320);
      if (s && !EMAIL_RE.test(s)) throw new Error(`${where}: enter a valid email address.`);
      return s;
    }
    case 'phone': {
      const s = str(v, 40);
      if (s && s.replace(/\D/g, '').length < 8) throw new Error(`${where}: enter the number with country code.`);
      return s;
    }
    case 'date': {
      const s = str(v, 10);
      if (s && (!DATE_RE.test(s) || Number.isNaN(Date.parse(s)))) throw new Error(`${where}: pick a date.`);
      return s;
    }
    case 'url': {
      const s = str(v, 2000);
      if (s && !/^https?:\/\/\S+\.\S+/i.test(s)) throw new Error(`${where}: enter a full link starting with https://`);
      return s;
    }
    case 'long_text': return str(v, 5000);
    default: return str(v, 500);
  }
}
const isEmpty = (v) => v === '' || v === false || (Array.isArray(v) && !v.length);

/** Check what the invitee filled in against the event's form.
 *  `body`: { name, email, phone, notes, answers: { [fieldId]: value } }.
 *  `requiresPhone`: a WhatsApp workflow needs the invitee's number. */
export function readAnswers(et, body, { requiresPhone = false } = {}) {
  const form = formFor(et);
  const given = body?.answers && typeof body.answers === 'object' ? body.answers : {};
  const out = { name: '', email: '', phone: null, notes: null, answers: [] };
  const hasPhone = form.some((f) => f.builtin === 'phone');
  for (const f of form) {
    const raw = f.builtin ? body?.[f.builtin] ?? given[f.id] : given[f.id];
    const v = checkAnswer(f, raw);
    const required = f.required || (f.builtin === 'phone' && requiresPhone);
    if (required && isEmpty(v)) {
      throw new Error(f.builtin === 'phone' ? 'Please enter your WhatsApp number with country code.'
        : f.type === 'checkbox' ? `Please tick "${f.label}".` : `Please answer "${f.label}".`);
    }
    if (f.builtin) out[f.builtin] = v || (f.builtin === 'name' || f.builtin === 'email' ? '' : null);
    else if (!isEmpty(v)) out.answers.push({ id: f.id, label: f.label, type: f.type, value: v });
  }
  if (!out.name || !EMAIL_RE.test(out.email)) throw new Error('Please enter your name and a valid email.');
  // the host removed the phone question, but a WhatsApp workflow still needs it
  if (!hasPhone && requiresPhone) {
    const p = checkAnswer({ type: 'phone', label: 'WhatsApp number' }, body?.phone);
    if (!p) throw new Error('Please enter your WhatsApp number with country code.');
    out.phone = p;
  }
  return out;
}

/** Answers as text, one "Question: answer" per line (for messages). */
export function answersText(answersJson) {
  let list = [];
  try { list = JSON.parse(answersJson || '[]') || []; } catch { /* none */ }
  return list.map((a) => `${a.label}${/[?:]$/.test(a.label) ? '' : ':'} ${a.type === 'checkbox' ? (a.value ? 'Yes' : 'No') : Array.isArray(a.value) ? a.value.join(', ') : a.value}`).join('\n');
}
