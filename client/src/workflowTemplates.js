import { CalendarCheck, CalendarX, CalendarSync, MessageCircle, Mail, Timer, CalendarClock, History, AlarmClock, Filter, Webhook, GitBranch, OctagonX } from 'lucide-react';

/* ----------------------------- variables ----------------------------- */
export const VARIABLES = [
  'invitee_name', 'invitee_first_name', 'invitee_email', 'invitee_phone', 'event_name', 'event_date', 'event_time',
  'event_end_time', 'event_duration', 'timezone', 'location', 'host_name', 'host_email', 'notes', 'cancel_link', 'reschedule_link',
  'previous_event_date', 'previous_event_time', 'booking_page', 'answers',
];

export const SAMPLE_VARS = {
  invitee_name: 'Priya Sharma', invitee_first_name: 'Priya', invitee_email: 'priya@example.com', invitee_phone: '+91 98765 43210',
  event_name: 'Onboarding Call', event_date: 'Monday, December 7, 2026', event_time: '10:00 AM', event_end_time: '10:30 AM',
  event_duration: '30 min', timezone: 'Asia/Kolkata', location: 'Google Meet: https://meet.google.com/abc-defg-hij',
  host_name: 'Bill Max', host_email: 'bill@example.com', notes: 'Looking forward to it', cancel_link: 'https://slotly.app/booking/abc123',
  reschedule_link: 'https://slotly.app/booking/abc123/reschedule', previous_event_date: 'Friday, December 4, 2026', previous_event_time: '3:00 PM',
  booking_page: 'https://slotly.app/bill/onboarding-call',
  answers: 'Company: Acme Ltd\nTeam size: 11-50\nTopics: Pricing, Integrations',
};

export const renderSample = (tpl) => String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => SAMPLE_VARS[k] ?? m);

/* ------------------------------ helpers ------------------------------ */
export const fmtDuration = (min) => {
  if (!min) return '0 min';
  if (min % 1440 === 0) return `${min / 1440} day${min / 1440 > 1 ? 's' : ''}`;
  if (min % 60 === 0) return `${min / 60} hour${min / 60 > 1 ? 's' : ''}`;
  return `${min} min`;
};
const plural = (n, unit) => `${n} ${Number(n) === 1 ? unit.replace(/s$/, '') : unit}`;

/** Short notes for a send step's extra options: " · 9:00 AM–8:00 PM · retry ×2 · + invite". */
export function sendExtras(c) {
  const out = [];
  if (c.send_window?.enabled) out.push(`${time12(c.send_window.start)}–${time12(c.send_window.end)}${c.send_window.days === 'weekdays' ? ' Mon–Fri' : ''}`);
  if (Number(c.retries) > 0) out.push(`retry ×${c.retries}`);
  if (c.attach_ics) out.push('+ calendar invite');
  return out.length ? ` · ${out.join(' · ')}` : '';
}
const RECIPIENT = { invitee: 'invitee', host: 'host (you)', custom: 'custom' };

/** "09:30" -> "9:30 AM" */
export const time12 = (t) => {
  const [h, m] = String(t || '09:00').split(':').map(Number);
  return `${h % 12 || 12}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const WAIT_DAYS = {
  meeting_day: 'On the day of the meeting',
  before_meeting: 'Days before the meeting',
  after_meeting: 'Days after the meeting',
  next: 'The next time it is this time',
  date: 'On a specific date',
};
export function waitUntilText(c) {
  const t = time12(c.time);
  const n = Number(c.days) || 1;
  const tz = c.tz === 'host' ? ' (your time)' : " (invitee's time)";
  switch (c.day) {
    case 'before_meeting': return `${t}, ${n} day${n > 1 ? 's' : ''} before the meeting${tz}`;
    case 'after_meeting': return `${t}, ${n} day${n > 1 ? 's' : ''} after the meeting${tz}`;
    case 'next': return `The next ${t}${tz}`;
    case 'date': {
      const d = c.date ? new Date(`${c.date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'a date';
      return `${t} on ${d}${tz}`;
    }
    default: return `${t} on the meeting day${tz}`;
  }
}

/* ------------------------------ triggers ------------------------------ */
export const TRIGGERS = {
  on_booking: {
    label: 'Event Booked', icon: CalendarCheck, color: '#0f8a4a', verb: 'is booked',
    help: 'Someone books a meeting with you',
    info: 'Starts the moment a meeting is booked. To send a reminder before the meeting, add a "Wait Until" step (e.g. 24 hours before event starts).',
  },
  on_cancel: {
    label: 'Meeting Cancelled', icon: CalendarX, color: '#c8102e', verb: 'is cancelled',
    help: 'You or the invitee cancel a meeting',
    info: 'Starts when you or the invitee cancel. Unfinished runs of your other workflows for that meeting (like reminders) stop automatically.',
  },
  on_reschedule: {
    label: 'Meeting Rescheduled', icon: CalendarSync, color: '#7c3aed', verb: 'is rescheduled',
    help: 'A meeting is moved to a new time',
    info: 'Starts when you or the invitee move a meeting to a new time. Use {{previous_event_date}} and {{previous_event_time}} for the old time. Waiting reminders in your other workflows move to the new time automatically.',
  },
};
// names for runs created by the old trigger types (shown in activity lists)
export const TRIGGER_NAMES = {
  ...Object.fromEntries(Object.entries(TRIGGERS).map(([k, t]) => [k, t.label])),
  before_event: 'Before Event Starts', after_event: 'After Event Ends',
};
export const newTrigger = (type) => ({ type, all_events: false, event_type_ids: [] });

/** "All event types" / "Onboarding Call" / "Onboarding Call +2" / null when nothing is chosen yet. */
export function triggerEvents(t, events = []) {
  if (t.all_events) return 'All event types';
  const ids = t.event_type_ids || [];
  if (!ids.length) return null;
  const names = ids.map((id) => events.find((e) => e.id === id)?.name).filter(Boolean);
  if (!names.length) return `${ids.length} event type${ids.length > 1 ? 's' : ''}`;
  return names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0];
}

export function describeTrigger(t, events = []) {
  const m = TRIGGERS[t.type];
  if (!m) return TRIGGER_NAMES[t.type] || t.type;
  if (!triggerEvents(t, events)) return `When a meeting ${m.verb} — choose which event`;
  if (t.all_events) return `When any meeting ${m.verb}`;
  const names = t.event_type_ids.map((id) => events.find((e) => e.id === id)?.name).filter(Boolean);
  const list = names.length <= 3 ? names.join(', ').replace(/, ([^,]*)$/, ' or $1') : `${names.slice(0, 2).join(', ')} or ${names.length - 2} more`;
  return `When ${list || triggerEvents(t, events)} ${m.verb}`;
}

/* ------------------------------- actions ------------------------------- */
export const ACTIONS = {
  send_whatsapp: {
    label: 'Send WABA Message', group: 'Messaging', icon: MessageCircle, color: '#22b35e',
    help: 'Send a WhatsApp template or text from your business number',
    summary: (c) => `${c.mode === 'text' ? 'Text message' : `Template: ${c.template_name || '—'}`} → ${RECIPIENT[c.recipient] || 'invitee'}${sendExtras(c)}`,
    defaults: () => ({ recipient: 'invitee', account_id: null, mode: 'template', template_name: '', template_lang: 'en_US', params: [], header_params: [], text: '', retries: 1 }),
  },
  send_email: {
    label: 'Send Email', group: 'Messaging', icon: Mail, color: '#3b82f6',
    help: 'Send an email from your connected mailbox',
    summary: (c) => `${c.subject ? `"${c.subject}"` : 'No subject'} → ${RECIPIENT[c.recipient] || 'invitee'}${sendExtras(c)}`,
    defaults: () => ({ recipient: 'invitee', account_id: null, subject: '{{event_name}} with {{host_name}}', body: 'Hi {{invitee_first_name}},\n\n', retries: 1 }),
  },
  delay: {
    label: 'Delay (Duration)', group: 'Timing', icon: Timer, color: '#64748b',
    help: 'Wait a fixed amount of time before the next step',
    summary: (c) => plural(c.amount, c.unit),
    defaults: () => ({ amount: 20, unit: 'minutes' }),
  },
  wait_before: {
    label: 'Before Event', group: 'Timing', icon: CalendarClock, color: '#0ea5e9',
    help: 'Wait until a set time before the meeting starts (e.g. 24 hours before)',
    summary: (c) => `${Number(c.amount) ? plural(c.amount, c.unit) : 'Right'} before the event ${c.anchor === 'event_end' ? 'ends' : 'starts'}`,
    defaults: () => ({ amount: 24, unit: 'hours', anchor: 'event_start', if_passed: 'stop' }),
  },
  wait_after: {
    label: 'After Event', group: 'Timing', icon: History, color: '#14b8a6',
    help: 'Wait until a set time after the meeting ends (e.g. 1 hour after)',
    summary: (c) => (Number(c.amount) ? `${plural(c.amount, c.unit)} after the event ${c.anchor === 'event_start' ? 'starts' : 'ends'}` : `Right after the event ${c.anchor === 'event_start' ? 'starts' : 'ends'}`),
    defaults: () => ({ amount: 1, unit: 'hours', anchor: 'event_end', if_passed: 'continue' }),
  },
  wait_until: {
    label: 'Wait Until (Time)', group: 'Timing', icon: AlarmClock, color: '#f59e0b',
    help: 'Pick a clock time, e.g. 9:00 AM on the day of the meeting',
    summary: (c) => waitUntilText(c),
    defaults: () => ({ time: '09:00', day: 'meeting_day', days: 1, date: '', tz: 'invitee', if_passed: 'stop' }),
  },
  branch: {
    label: 'If / Else (Branch)', group: 'Logic', icon: GitBranch, color: '#7c3aed',
    help: 'Do different steps depending on a rule, e.g. first-time vs returning invitees',
    summary: (c) => `${conditionText(c)} → YES path (${Number(c.then_count) || 0}) / NO path (${Number(c.else_count) || 0})`,
    defaults: () => ({ field: 'first_booking', operator: 'equals', value: 'yes', then_count: 0, else_count: 0 }),
  },
  condition: {
    label: 'Condition (Filter)', group: 'Logic', icon: Filter, color: '#a855f7',
    help: 'Continue only if a rule is true; otherwise stop the workflow',
    summary: (c) => conditionText(c),
    defaults: () => ({ field: 'invitee_phone', operator: 'exists', value: '' }),
  },
  stop: {
    label: 'Stop Workflow', group: 'Logic', icon: OctagonX, color: '#e11d48',
    help: 'End the workflow here, e.g. at the end of an If / Else path',
    summary: () => 'No more steps run for this booking',
    defaults: () => ({}),
  },
  webhook: {
    label: 'Send Webhook', group: 'Integrations', icon: Webhook, color: '#ec4899',
    help: 'POST the booking details as JSON to any URL (Zapier, Make, your CRM…)',
    summary: (c) => { try { return `POST ${new URL(c.url).host}${Number(c.retries) > 0 ? ` · retry ×${c.retries}` : ''}`; } catch { return 'No URL set'; } },
    defaults: () => ({ url: '', retries: 1 }),
  },
};

export const CONDITION_FIELDS = {
  first_booking: 'First booking with you',
  answer: 'Answer to a booking form question',
  hours_until: 'Hours until the meeting',
  reschedule_count: 'Times rescheduled',
  weekday: 'Meeting day of the week',
  event_type: 'Event type',
  event_kind: 'Event kind (1:1 / group)',
  invitee_phone: 'Invitee phone number',
  invitee_email: 'Invitee email',
  invitee_name: 'Invitee name',
  notes: 'Invitee notes',
  invitee_timezone: 'Invitee time zone',
};
export const OPERATORS = {
  exists: 'is not empty', not_exists: 'is empty', equals: 'equals', not_equals: 'does not equal',
  contains: 'contains', not_contains: 'does not contain', greater_than: 'is more than', less_than: 'is less than',
};
const NUMBER_FIELDS = ['hours_until', 'reschedule_count'];
const PICK_FIELDS = ['first_booking', 'weekday', 'event_type', 'event_kind'];
/** The rules that make sense for a field. */
export function operatorsFor(field) {
  if (NUMBER_FIELDS.includes(field)) return ['greater_than', 'less_than', 'equals', 'not_equals'];
  if (field === 'first_booking') return ['equals'];
  if (PICK_FIELDS.includes(field)) return ['equals', 'not_equals'];
  return ['exists', 'not_exists', 'equals', 'not_equals', 'contains', 'not_contains'];
}
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const needsValue = (op) => !['exists', 'not_exists'].includes(op);
export function conditionText(c, events = []) {
  if (c.field === 'first_booking') return c.value === 'no' ? 'If the invitee has booked with you before' : "If it is the invitee's first booking with you";
  const field = c.field === 'answer' ? `the answer to "${c.question_label || 'a question'}"` : (CONDITION_FIELDS[c.field] || c.field).toLowerCase();
  let val = c.value;
  if (c.field === 'event_type') val = events.find((e) => String(e.id) === String(c.value))?.name || c.value;
  if (c.field === 'event_kind') val = c.value === 'group' ? 'Group' : 'One-on-one';
  const shown = NUMBER_FIELDS.includes(c.field) ? ` ${val ?? ''}` : ` "${val ?? ''}"`;
  return `If ${field} ${OPERATORS[c.operator] || ''}${needsValue(c.operator) ? shown : ''}`;
}

/* ------------------------------- recipes ------------------------------- */
let n = 0;
const s = (type, config) => ({ id: `r${Date.now().toString(36)}${n++}`, type, config: { ...ACTIONS[type].defaults(), ...config } });

export const RECIPES = [
  {
    key: 'confirm', title: 'Booking confirmation', desc: 'Email + WhatsApp right after booking', icons: ['send_email', 'send_whatsapp'],
    build: () => ({
      name: 'Booking confirmation (email + WhatsApp)', triggers: [newTrigger('on_booking')],
      steps: [
        s('send_email', { subject: 'Confirmed: {{event_name}} on {{event_date}}', body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} with {{host_name}} is confirmed.\n\nWhen: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\nNeed to reschedule? {{reschedule_link}}\nNeed to cancel? {{cancel_link}}' }),
        s('condition', { field: 'invitee_phone', operator: 'exists' }),
        s('send_whatsapp', { template_name: 'booking_confirmation', params: ['{{invitee_first_name}}', '{{event_name}}', '{{event_date}}', '{{event_time}}'] }),
      ],
    }),
  },
  {
    key: 'reminders', title: 'Reminder sequence', desc: 'Email 24h before, WhatsApp 1h before', icons: ['wait_before', 'send_email', 'send_whatsapp'],
    build: () => ({
      name: 'Reminder sequence', triggers: [{ ...newTrigger('on_booking'), apply_to_existing: true }],
      steps: [
        s('wait_before', { anchor: 'event_start', amount: 24, unit: 'hours', if_passed: 'stop' }),
        s('send_email', { subject: 'Reminder: {{event_name}} tomorrow at {{event_time}}', body: 'Hi {{invitee_first_name}},\n\nA friendly reminder about {{event_name}} with {{host_name}}.\n\nWhen: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}' }),
        s('wait_before', { anchor: 'event_start', amount: 1, unit: 'hours', if_passed: 'stop' }),
        s('condition', { field: 'invitee_phone', operator: 'exists' }),
        s('send_whatsapp', { template_name: 'appointment_reminder', params: ['{{invitee_first_name}}', '{{event_name}}', '{{event_date}}', '{{event_time}}'] }),
      ],
    }),
  },
  {
    key: 'morning', title: 'Morning-of reminder', desc: 'WhatsApp at 9:00 AM on the meeting day', icons: ['wait_until', 'send_whatsapp'],
    build: () => ({
      name: 'Morning-of reminder', triggers: [{ ...newTrigger('on_booking'), apply_to_existing: true }],
      steps: [
        s('wait_until', { time: '09:00', day: 'meeting_day', tz: 'invitee', if_passed: 'stop' }),
        s('condition', { field: 'invitee_phone', operator: 'exists' }),
        s('send_whatsapp', { template_name: 'appointment_reminder', params: ['{{invitee_first_name}}', '{{event_name}}', '{{event_date}}', '{{event_time}}'] }),
      ],
    }),
  },
  {
    key: 'followup', title: 'Post-session follow-up', desc: 'Thank-you email 1h after, then WhatsApp next day', icons: ['wait_after', 'send_email', 'send_whatsapp'],
    build: () => ({
      name: 'Post-session follow-up', triggers: [newTrigger('on_booking')],
      steps: [
        s('wait_after', { anchor: 'event_end', amount: 1, unit: 'hours', if_passed: 'continue' }),
        s('send_email', { subject: 'Thanks for joining {{event_name}}', body: 'Hi {{invitee_first_name}},\n\nThanks for your time today! Book your next session: {{booking_page}}\n\nBest,\n{{host_name}}' }),
        s('delay', { amount: 1, unit: 'days' }),
        s('send_whatsapp', { template_name: 'session_followup', params: ['{{invitee_first_name}}', '{{event_name}}', '{{booking_page}}'] }),
      ],
    }),
  },
  {
    key: 'cancel', title: 'Cancellation handling', desc: 'Rebook link to invitee, alert to you', icons: ['send_email', 'send_email'],
    build: () => ({
      name: 'Cancellation handling', triggers: [newTrigger('on_cancel')],
      steps: [
        s('send_email', { subject: 'Your {{event_name}} was cancelled', body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} on {{event_date}} has been cancelled. Pick a new time here: {{booking_page}}' }),
        s('send_email', { recipient: 'host', subject: 'Cancelled: {{invitee_name}} – {{event_name}}', body: '{{invitee_name}} cancelled {{event_name}} on {{event_date}} at {{event_time}}.' }),
      ],
    }),
  },
  {
    key: 'reschedule', title: 'Reschedule notice', desc: 'New time to invitee, heads-up to you', icons: ['send_email', 'send_email'],
    build: () => ({
      name: 'Meeting rescheduled', triggers: [newTrigger('on_reschedule')],
      steps: [
        s('send_email', { subject: 'Rescheduled: {{event_name}} is now on {{event_date}}', body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} with {{host_name}} has moved.\n\nNew time: {{event_date}} at {{event_time}} ({{timezone}})\nPreviously: {{previous_event_date}} at {{previous_event_time}}\nWhere: {{location}}\n\nNeed another time? {{reschedule_link}}' }),
        s('send_email', { recipient: 'host', subject: 'Rescheduled: {{invitee_name}} – {{event_name}}', body: '{{invitee_name}} moved {{event_name}} from {{previous_event_date}} {{previous_event_time}} to {{event_date}} {{event_time}} ({{timezone}}).' }),
      ],
    }),
  },
  {
    key: 'first_time', title: 'First-time vs returning', desc: 'Welcome new invitees, thank returning ones', icons: ['branch', 'send_email', 'send_email'],
    build: () => ({
      name: 'First-time vs returning invitee', triggers: [newTrigger('on_booking')],
      steps: [
        s('branch', { field: 'first_booking', operator: 'equals', value: 'yes', then_count: 1, else_count: 1 }),
        s('send_email', { subject: 'Welcome! Your first {{event_name}} is booked', body: 'Hi {{invitee_first_name}},\n\nWelcome, and thanks for booking your first {{event_name}} with {{host_name}}!\n\nWhen: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\nTo get the most out of it, reply to this email with anything you would like to cover.\n\nNeed another time? {{reschedule_link}}' }),
        s('send_email', { subject: 'Good to see you again, {{invitee_first_name}}', body: 'Hi {{invitee_first_name}},\n\nThanks for booking again! Your {{event_name}} with {{host_name}} is confirmed.\n\nWhen: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\nNeed another time? {{reschedule_link}}' }),
      ],
    }),
  },
  {
    key: 'invite', title: 'Confirmation with calendar invite', desc: 'Email with an .ics invite, sent in daytime hours', icons: ['send_email'],
    build: () => ({
      name: 'Confirmation with calendar invite', triggers: [newTrigger('on_booking'), newTrigger('on_reschedule')],
      steps: [
        s('send_email', {
          subject: '{{event_name}} with {{host_name}} — {{event_date}}', attach_ics: true, retries: 2,
          send_window: { enabled: true, start: '08:00', end: '21:00', tz: 'invitee', days: 'all' },
          body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} with {{host_name}} is booked. The calendar invite is attached — add it with one click.\n\nWhen: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\nNeed another time? {{reschedule_link}}\nNeed to cancel? {{cancel_link}}',
        }),
      ],
    }),
  },
  {
    key: 'last_minute', title: 'Last-minute booking alert', desc: 'Alert you when a meeting is booked < 24h ahead', icons: ['branch', 'send_email'],
    build: () => ({
      name: 'Last-minute booking alert', triggers: [newTrigger('on_booking')],
      steps: [
        s('branch', { field: 'hours_until', operator: 'less_than', value: '24', then_count: 1, else_count: 0 }),
        s('send_email', { recipient: 'host', subject: 'Soon: {{invitee_name}} booked {{event_name}} for {{event_time}}', body: '{{invitee_name}} just booked {{event_name}} for {{event_date}} at {{event_time}} ({{timezone}}) — less than a day away.\n\nEmail: {{invitee_email}}\nPhone: {{invitee_phone}}\n\n{{answers}}' }),
      ],
    }),
  },
  {
    key: 'crm', title: 'Send bookings to CRM', desc: 'Webhook on booked, cancelled and rescheduled', icons: ['webhook'],
    build: () => ({
      name: 'Send bookings to CRM', triggers: [newTrigger('on_booking'), newTrigger('on_cancel'), newTrigger('on_reschedule')],
      steps: [s('webhook', { url: '' })],
    }),
  },
];

export const blankWorkflow = () => ({ name: 'Untitled workflow', triggers: [], steps: [], active: true });
