import { q, newStepId } from './db.js';

const step = (type, config) => ({ id: newStepId(), type, config });

/** Starter workflows every new account gets (trigger → actions). */
export const DEFAULT_WORKFLOWS = () => [
  {
    name: 'Booking confirmation', active: true,
    triggers: [{ type: 'on_booking', offset_minutes: 0 }],
    steps: [
      step('send_email', {
        recipient: 'invitee', account_id: null,
        subject: 'Confirmed: {{event_name}} with {{host_name}} on {{event_date}}',
        body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} with {{host_name}} is confirmed.\n\n' +
          'When: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\nNeed to cancel? {{cancel_link}}\n\nSee you soon!',
      }),
      step('send_email', {
        recipient: 'host', account_id: null,
        subject: 'New booking: {{invitee_name}} – {{event_name}}',
        body: '{{invitee_name}} ({{invitee_email}}, {{invitee_phone}}) booked {{event_name}}.\n\n' +
          'When: {{event_date}} at {{event_time}} ({{timezone}})\nNotes: {{notes}}',
      }),
    ],
  },
  {
    name: 'Reminder sequence (email 24h + WhatsApp 1h)', active: true,
    triggers: [{ type: 'before_event', offset_minutes: 1440 }],
    steps: [
      step('send_email', {
        recipient: 'invitee', account_id: null,
        subject: 'Reminder: {{event_name}} tomorrow at {{event_time}}',
        body: 'Hi {{invitee_first_name}},\n\nA friendly reminder about your {{event_name}} with {{host_name}}.\n\n' +
          "When: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\nCan't make it? {{cancel_link}}",
      }),
      step('wait_until', { anchor: 'event_start', direction: 'before', amount: 1, unit: 'hours' }),
      step('condition', { field: 'invitee_phone', operator: 'exists', value: '' }),
      step('send_whatsapp', {
        recipient: 'invitee', account_id: null, mode: 'template', template_name: 'appointment_reminder', template_lang: 'en_US',
        params: ['{{invitee_first_name}}', '{{event_name}}', '{{event_date}}', '{{event_time}}'], header_params: [], text: '',
      }),
    ],
  },
  {
    name: 'Post-session follow-up', active: false,
    triggers: [{ type: 'after_event', offset_minutes: 0 }],
    steps: [
      step('delay', { amount: 1, unit: 'hours' }),
      step('send_email', {
        recipient: 'invitee', account_id: null, subject: 'Thanks for joining {{event_name}}',
        body: 'Hi {{invitee_first_name}},\n\nThanks for your time today! Book your next session here: {{booking_page}}\n\nBest,\n{{host_name}}',
      }),
    ],
  },
];

export function insertWorkflow(userId, w) {
  const firstSend = (w.steps || []).find((s) => s.type === 'send_email' || s.type === 'send_whatsapp');
  return q.run(
    `INSERT INTO workflows (user_id, name, trigger, channel, triggers, steps, apply_all, event_type_ids, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId, w.name, w.triggers[0]?.type || 'on_booking', firstSend?.type === 'send_whatsapp' ? 'whatsapp' : 'email',
    JSON.stringify(w.triggers), JSON.stringify(w.steps),
    w.apply_all === undefined ? 1 : w.apply_all ? 1 : 0, JSON.stringify(w.event_type_ids || []), w.active ? 1 : 0
  ).id;
}

export function seedNewUser(userId) {
  q.tx(() => {
    for (let d = 1; d <= 5; d++) {
      q.run('INSERT INTO availability (user_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)', userId, d, '09:00', '17:00');
    }
    q.run(
      `INSERT INTO event_types (user_id, name, slug, description, duration, kind, max_invitees, location_type, color)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId, 'Onboarding Call', 'onboarding-call', 'A 1:1 session to get you set up.', 30, 'one_on_one', 1, 'google_meet', '#8247f5'
    );
    q.run(
      `INSERT INTO event_types (user_id, name, slug, description, duration, kind, max_invitees, location_type, color)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId, 'Group Workshop', 'group-workshop', 'A live group session. Limited seats.', 60, 'group', 10, 'zoom', '#0ae8f0'
    );
    for (const w of DEFAULT_WORKFLOWS()) insertWorkflow(userId, w);
  });
}
