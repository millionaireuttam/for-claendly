import { q, newStepId } from './db.js';

const step = (type, config) => ({ id: newStepId(), type, config });
const trigger = (type) => ({ type, all_events: true, event_type_ids: [] });

/** Starter workflows every new account gets (trigger → actions). */
export const DEFAULT_WORKFLOWS = () => [
  {
    name: 'Booking confirmation', active: true,
    triggers: [trigger('on_booking')],
    steps: [
      step('send_email', {
        recipient: 'invitee', account_id: null,
        subject: 'Confirmed: {{event_name}} with {{host_name}} on {{event_date}}',
        body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} with {{host_name}} is confirmed.\n\n' +
          'When: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\n' +
          'Need to reschedule? {{reschedule_link}}\nNeed to cancel? {{cancel_link}}\n\nSee you soon!',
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
    triggers: [trigger('on_booking')],
    steps: [
      step('wait_before', { anchor: 'event_start', amount: 24, unit: 'hours', if_passed: 'stop' }),
      step('send_email', {
        recipient: 'invitee', account_id: null,
        subject: 'Reminder: {{event_name}} tomorrow at {{event_time}}',
        body: 'Hi {{invitee_first_name}},\n\nA friendly reminder about your {{event_name}} with {{host_name}}.\n\n' +
          "When: {{event_date}} at {{event_time}} ({{timezone}})\nWhere: {{location}}\n\nCan't make it? Reschedule: {{reschedule_link}}",
      }),
      step('wait_before', { anchor: 'event_start', amount: 1, unit: 'hours', if_passed: 'stop' }),
      step('condition', { field: 'invitee_phone', operator: 'exists', value: '' }),
      step('send_whatsapp', {
        recipient: 'invitee', account_id: null, mode: 'template', template_name: 'appointment_reminder', template_lang: 'en_US',
        params: ['{{invitee_first_name}}', '{{event_name}}', '{{event_date}}', '{{event_time}}'], header_params: [], text: '',
      }),
    ],
  },
  {
    name: 'Meeting rescheduled', active: true,
    triggers: [trigger('on_reschedule')],
    steps: [
      step('send_email', {
        recipient: 'invitee', account_id: null,
        subject: 'Rescheduled: {{event_name}} is now on {{event_date}}',
        body: 'Hi {{invitee_first_name}},\n\nYour {{event_name}} with {{host_name}} has moved.\n\n' +
          'New time: {{event_date}} at {{event_time}} ({{timezone}})\nPreviously: {{previous_event_date}} at {{previous_event_time}}\n' +
          'Where: {{location}}\n\nNeed another time? {{reschedule_link}}',
      }),
      step('send_email', {
        recipient: 'host', account_id: null,
        subject: 'Rescheduled: {{invitee_name}} – {{event_name}}',
        body: '{{invitee_name}} moved {{event_name}} from {{previous_event_date}} {{previous_event_time}} to {{event_date}} {{event_time}} ({{timezone}}).',
      }),
    ],
  },
  {
    name: 'Post-session follow-up', active: false,
    triggers: [trigger('on_booking')],
    steps: [
      step('wait_after', { anchor: 'event_end', amount: 1, unit: 'hours', if_passed: 'continue' }),
      step('send_email', {
        recipient: 'invitee', account_id: null, subject: 'Thanks for joining {{event_name}}',
        body: 'Hi {{invitee_first_name}},\n\nThanks for your time today! Book your next session here: {{booking_page}}\n\nBest,\n{{host_name}}',
      }),
    ],
  },
];

export async function insertWorkflow(userId, w) {
  const firstSend = (w.steps || []).find((s) => s.type === 'send_email' || s.type === 'send_whatsapp');
  return (await q.run(
    `INSERT INTO workflows (user_id, name, trigger, channel, triggers, steps, apply_all, event_type_ids, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId, w.name, w.triggers[0]?.type || 'on_booking', firstSend?.type === 'send_whatsapp' ? 'whatsapp' : 'email',
    JSON.stringify(w.triggers), JSON.stringify(w.steps),
    w.apply_all === undefined ? 1 : w.apply_all ? 1 : 0, JSON.stringify(w.event_type_ids || []), w.active ? 1 : 0
  )).id;
}

export async function seedNewUser(userId) {
  await q.tx(async () => {
    for (let d = 1; d <= 5; d++) {
      await q.run('INSERT INTO availability (user_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)', userId, d, '09:00', '17:00');
    }
    await q.run(
      `INSERT INTO event_types (user_id, name, slug, description, duration, kind, max_invitees, location_type, color)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId, 'Onboarding Call', 'onboarding-call', 'A 1:1 session to get you set up.', 30, 'one_on_one', 1, 'google_meet', '#8247f5'
    );
    await q.run(
      `INSERT INTO event_types (user_id, name, slug, description, duration, kind, max_invitees, location_type, color)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      userId, 'Group Workshop', 'group-workshop', 'A live group session. Limited seats.', 60, 'group', 10, 'zoom', '#0ae8f0'
    );
    for (const w of DEFAULT_WORKFLOWS()) await insertWorkflow(userId, w);
  });
}
