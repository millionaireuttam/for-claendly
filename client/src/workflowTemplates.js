import { CalendarCheck, CalendarX, Clock, History, MessageCircle, Mail, Timer, CalendarClock, Filter, Webhook } from 'lucide-react';

/* ----------------------------- variables ----------------------------- */
export const VARIABLES = [
  'invitee_name', 'invitee_first_name', 'invitee_email', 'invitee_phone', 'event_name', 'event_date', 'event_time',
  'event_end_time', 'event_duration', 'timezone', 'location', 'host_name', 'host_email', 'notes', 'cancel_link', 'booking_page',
];

export const SAMPLE_VARS = {
  invitee_name: 'Priya Sharma', invitee_first_name: 'Priya', invitee_email: 'priya@example.com', invitee_phone: '+91 98765 43210',
  event_name: 'Onboarding Call', event_date: 'Monday, December 7, 2026', event_time: '10:00 AM', event_end_time: '10:30 AM',
  event_duration: '30 min', timezone: 'Asia/Kolkata', location: 'Google Meet: https://meet.google.com/abc-defg-hij',
  host_name: 'Bill Max', host_email: 'bill@example.com', notes: 'Looking forward to it', cancel_link: 'https://slotly.app/booking/abc123',
  booking_page: 'https://slotly.app/bill/onboarding-call',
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
const RECIPIENT = { invitee: 'invitee', host: 'host (you)', custom: 'custom' };

/* ------------------------------ triggers ------------------------------ */
export const TRIGGERS = {
  on_booking: { label: 'Event Booked', icon: CalendarCheck, color: '#0f8a4a', describe: () => 'When an event is booked' },
  before_event: { label: 'Before Event Starts', icon: Clock, color: '#006bff', describe: (t) => `${fmtDuration(t.offset_minutes)} before event starts` },
  after_event: { label: 'After Event Ends', icon: History, color: '#8247f5', describe: (t) => (t.offset_minutes ? `${fmtDuration(t.offset_minutes)} after event ends` : 'When event ends') },
  on_cancel: { label: 'Event Cancelled', icon: CalendarX, color: '#c8102e', describe: () => 'When an event is cancelled' },
};

/* ------------------------------- actions ------------------------------- */
export const ACTIONS = {
  send_whatsapp: {
    label: 'Send WABA Message', group: 'Messaging', icon: MessageCircle, color: '#22b35e',
    help: 'Send a WhatsApp template or text from your business number',
    summary: (c) => `${c.mode === 'text' ? 'Text message' : `Template: ${c.template_name || '—'}`} → ${RECIPIENT[c.recipient] || 'invitee'}`,
    defaults: () => ({ recipient: 'invitee', account_id: null, mode: 'template', template_name: '', template_lang: 'en_US', params: [], header_params: [], text: '' }),
  },
  send_email: {
    label: 'Send Email', group: 'Messaging', icon: Mail, color: '#3b82f6',
    help: 'Send an email from your connected mailbox',
    summary: (c) => `${c.subject ? `"${c.subject}"` : 'No subject'} → ${RECIPIENT[c.recipient] || 'invitee'}`,
    defaults: () => ({ recipient: 'invitee', account_id: null, subject: '{{event_name}} with {{host_name}}', body: 'Hi {{invitee_first_name}},\n\n' }),
  },
  delay: {
    label: 'Delay (Duration)', group: 'Timing', icon: Timer, color: '#64748b',
    help: 'Wait a fixed amount of time before the next step',
    summary: (c) => plural(c.amount, c.unit),
    defaults: () => ({ amount: 20, unit: 'minutes' }),
  },
  wait_until: {
    label: 'Wait Until', group: 'Timing', icon: CalendarClock, color: '#f59e0b',
    help: 'Wait until a moment relative to the event (e.g. 1 hour before it starts)',
    summary: (c) => `${Number(c.amount) ? `${plural(c.amount, c.unit)} ${c.direction}` : 'At'} event ${c.anchor === 'event_end' ? 'end' : 'start'}`,
    defaults: () => ({ anchor: 'event_start', direction: 'before', amount: 1, unit: 'hours' }),
  },
  condition: {
    label: 'Condition (Filter)', group: 'Logic', icon: Filter, color: '#a855f7',
    help: 'Continue only if a rule is true; otherwise stop the workflow',
    summary: (c) => conditionText(c),
    defaults: () => ({ field: 'invitee_phone', operator: 'exists', value: '' }),
  },
  webhook: {
    label: 'Send Webhook', group: 'Integrations', icon: Webhook, color: '#ec4899',
    help: 'POST the booking details as JSON to any URL (Zapier, Make, your CRM…)',
    summary: (c) => { try { return `POST ${new URL(c.url).host}`; } catch { return 'No URL set'; } },
    defaults: () => ({ url: '' }),
  },
};

export const CONDITION_FIELDS = {
  invitee_phone: 'Invitee phone number',
  invitee_email: 'Invitee email',
  notes: 'Invitee notes',
  event_type: 'Event type',
  event_kind: 'Event kind (1:1 / group)',
  invitee_timezone: 'Invitee time zone',
};
export const OPERATORS = {
  exists: 'is not empty', not_exists: 'is empty', equals: 'equals', not_equals: 'does not equal',
  contains: 'contains', not_contains: 'does not contain',
};
export const needsValue = (op) => !['exists', 'not_exists'].includes(op);
export function conditionText(c, events = []) {
  const field = CONDITION_FIELDS[c.field] || c.field;
  let val = c.value;
  if (c.field === 'event_type') val = events.find((e) => String(e.id) === String(c.value))?.name || c.value;
  if (c.field === 'event_kind') val = c.value === 'group' ? 'Group' : 'One-on-one';
  return `If ${field.toLowerCase()} ${OPERATORS[c.operator] || ''}${needsValue(c.operator) ? ` "${val ?? ''}"` : ''}`;
}

/* ------------------------------- recipes ------------------------------- */
let n = 0;
const s = (type, config) => ({ id: `r${Date.now().toString(36)}${n++}`, type, config: { ...ACTIONS[type].defaults(), ...config } });

export const RECIPES = [
  {
    key: 'confirm', title: 'Booking confirmation', desc: 'Email + WhatsApp right after booking', icons: ['send_email', 'send_whatsapp'],
    build: () => ({
      name: 'Booking confirmation (email + WhatsApp)', triggers: [{ type: 'on_booking', offset_minutes: 0 }],
      steps: [
        s('send_email', { subject: 'Confirmed: {{event_name}} on {{event_date}}', body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} with {{host_name}} is confirmed.\n\nWhen: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\nNeed to cancel? {{cancel_link}}' }),
        s('condition', { field: 'invitee_phone', operator: 'exists' }),
        s('send_whatsapp', { template_name: 'booking_confirmation', params: ['{{invitee_first_name}}', '{{event_name}}', '{{event_date}}', '{{event_time}}'] }),
      ],
    }),
  },
  {
    key: 'reminders', title: 'Reminder sequence', desc: 'Email 24h before, WhatsApp 1h before', icons: ['send_email', 'wait_until', 'send_whatsapp'],
    build: () => ({
      name: 'Reminder sequence', triggers: [{ type: 'before_event', offset_minutes: 1440 }],
      steps: [
        s('send_email', { subject: 'Reminder: {{event_name}} tomorrow at {{event_time}}', body: 'Hi {{invitee_first_name}},\n\nA friendly reminder about {{event_name}} with {{host_name}}.\n\nWhen: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}' }),
        s('wait_until', { anchor: 'event_start', direction: 'before', amount: 1, unit: 'hours' }),
        s('send_whatsapp', { template_name: 'appointment_reminder', params: ['{{invitee_first_name}}', '{{event_name}}', '{{event_date}}', '{{event_time}}'] }),
      ],
    }),
  },
  {
    key: 'followup', title: 'Post-session follow-up', desc: 'Thank-you email, then WhatsApp next day', icons: ['delay', 'send_email', 'send_whatsapp'],
    build: () => ({
      name: 'Post-session follow-up', triggers: [{ type: 'after_event', offset_minutes: 0 }],
      steps: [
        s('delay', { amount: 1, unit: 'hours' }),
        s('send_email', { subject: 'Thanks for joining {{event_name}}', body: 'Hi {{invitee_first_name}},\n\nThanks for your time today! Book your next session: {{booking_page}}\n\nBest,\n{{host_name}}' }),
        s('delay', { amount: 1, unit: 'days' }),
        s('send_whatsapp', { template_name: 'session_followup', params: ['{{invitee_first_name}}', '{{event_name}}', '{{booking_page}}'] }),
      ],
    }),
  },
  {
    key: 'cancel', title: 'Cancellation handling', desc: 'Rebook link to invitee, alert to you', icons: ['send_email', 'send_email'],
    build: () => ({
      name: 'Cancellation handling', triggers: [{ type: 'on_cancel', offset_minutes: 0 }],
      steps: [
        s('send_email', { subject: 'Your {{event_name}} was cancelled', body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} on {{event_date}} has been cancelled. Pick a new time here: {{booking_page}}' }),
        s('send_email', { recipient: 'host', subject: 'Cancelled: {{invitee_name}} – {{event_name}}', body: '{{invitee_name}} cancelled {{event_name}} on {{event_date}} at {{event_time}}.' }),
      ],
    }),
  },
  {
    key: 'crm', title: 'Send bookings to CRM', desc: 'Webhook to Zapier / Make / your CRM', icons: ['webhook'],
    build: () => ({
      name: 'Send bookings to CRM', triggers: [{ type: 'on_booking', offset_minutes: 0 }, { type: 'on_cancel', offset_minutes: 0 }],
      steps: [s('webhook', { url: '' })],
    }),
  },
];

export const blankWorkflow = () => ({
  name: 'Untitled workflow', triggers: [{ type: 'on_booking', offset_minutes: 0 }], steps: [], apply_all: true, event_type_ids: [], active: true,
});
