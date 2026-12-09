import { useEffect, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronRight, Mail, MessageCircle, Phone, RefreshCcw, Users, Zap } from 'lucide-react';
import { api, fmt, locationLabel } from '../api.js';
import { useAuth, useToast } from '../App.jsx';

const STATUS_BADGE = {
  pending: 'blue', sent: 'green', simulated: 'amber', failed: 'red', cancelled: '', skipped: '', sending: 'blue', scheduled: 'blue', waiting: 'blue',
};

function Reminders({ booking, tz }) {
  const [msgs, setMsgs] = useState(null);
  useEffect(() => { api(`/bookings/${booking.id}/messages`).then(setMsgs); }, [booking.id]);
  if (!msgs) return null;
  if (!msgs.length) return <div className="muted small">No workflow messages for this meeting.</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {msgs.map((m) => (
        <div key={m.id} className="row small" style={{ gap: 8 }}>
          {m.channel === 'email' ? <Mail size={14} /> : m.channel === 'workflow' ? <Zap size={14} color="#b26b00" /> : <MessageCircle size={14} color="#128c4a" />}
          <span style={{ flex: 1 }}>{m.workflow_name || 'Deleted workflow'}</span>
          <span className="muted">{fmt(m.send_at, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          <span className={`badge ${STATUS_BADGE[m.status]}`} title={m.error || ''}>{m.status}</span>
        </div>
      ))}
    </div>
  );
}

/** What the invitee answered on the event's booking form. */
function Answers({ json }) {
  let list = [];
  try { list = JSON.parse(json || '[]') || []; } catch { /* none */ }
  if (!list.length) return null;
  const show = (a) => (a.type === 'checkbox' ? (a.value ? 'Yes' : 'No') : Array.isArray(a.value) ? a.value.join(', ') : a.value);
  return (
    <div className="answers-list small">
      <b>Booking form answers</b>
      {list.map((a) => (
        <div key={a.id}><span className="muted">{a.label}{/[?:]$/.test(a.label) ? '' : ':'}</span>{' '}
          {a.type === 'url' ? <a href={a.value} target="_blank" rel="noreferrer">{a.value}</a> : show(a)}</div>
      ))}
    </div>
  );
}

export default function Meetings() {
  const { user } = useAuth();
  const toast = useToast();
  const tz = user.timezone;
  const [scope, setScope] = useState('upcoming');
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  const load = () => api(`/bookings?scope=${scope}`).then(setRows);
  useEffect(() => { setRows(null); load(); }, [scope]);

  const cancel = async (b) => {
    const reason = prompt(`Cancel ${b.event_name} with ${b.invitee_name}? Optional reason:`);
    if (reason === null) return;
    await api(`/bookings/${b.id}/cancel`, { method: 'POST', body: { reason } });
    toast('Meeting cancelled');
    load();
  };

  const groups = {};
  for (const b of rows || []) {
    const day = fmt(b.start_utc, tz, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    (groups[day] ||= []).push(b);
  }

  return (
    <div className="page">
      <div className="page-head"><div className="page-title">Meetings</div></div>
      <div className="tabs">
        {['upcoming', 'past', 'cancelled'].map((s) => (
          <button key={s} className={`tab${scope === s ? ' active' : ''}`} onClick={() => setScope(s)} style={{ textTransform: 'capitalize' }}>{s}</button>
        ))}
      </div>
      <div className="panel">
        {rows && !rows.length && <div className="empty"><CalendarDays /><div>No {scope} meetings.</div></div>}
        {Object.entries(groups).map(([day, list]) => (
          <div key={day}>
            <div className="meeting-day">{day}</div>
            {list.map((b) => (
              <div key={b.id} className="meeting">
                <div>
                  <span className="dot" style={{ background: b.color }} />
                  {fmt(b.start_utc, tz, { hour: 'numeric', minute: '2-digit' })} – {fmt(b.end_utc, tz, { hour: 'numeric', minute: '2-digit' })}
                </div>
                <div>
                  <div style={{ fontWeight: 700 }}>{b.invitee_name}</div>
                  <div className="muted">
                    Event type <b>{b.event_name}</b> {b.kind === 'group' && <span className="badge blue"><Users size={11} /> Group</span>}
                    {b.reschedule_count > 0 && <span className="badge amber" title={`Rescheduled ${b.reschedule_count}×`}><RefreshCcw size={11} /> Rescheduled</span>}
                  </div>
                  {open === b.id && (
                    <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div className="row small" style={{ gap: 8 }}><Mail size={14} /> {b.invitee_email}</div>
                      {b.invitee_phone && <div className="row small" style={{ gap: 8 }}><Phone size={14} /> {b.invitee_phone}</div>}
                      <div className="small muted">Location: {locationLabel(b.location_type)} {b.location_value}</div>
                      <div className="small muted">Invitee time zone: {b.invitee_timezone}</div>
                      {b.notes && <div className="small"><b>Notes:</b> {b.notes}</div>}
                      <Answers json={b.answers} />
                      {b.previous_start_utc && (
                        <div className="small muted">
                          Rescheduled by {b.rescheduled_by || 'invitee'} from {fmt(b.previous_start_utc, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                          {b.reschedule_count > 1 ? ` (${b.reschedule_count} times)` : ''}{b.reschedule_reason ? ` — ${b.reschedule_reason}` : ''}
                        </div>
                      )}
                      {b.status === 'cancelled' && <div className="small" style={{ color: 'var(--danger)' }}>Cancelled by {b.cancelled_by}{b.cancel_reason ? `: ${b.cancel_reason}` : ''}</div>}
                      <div style={{ fontWeight: 700, marginTop: 8 }} className="small">Workflow reminders</div>
                      <Reminders booking={b} tz={tz} />
                    </div>
                  )}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {scope === 'upcoming' && Date.parse(b.start_utc) > Date.now() && (
                    <a className="btn btn-sm" href={`/booking/${b.cancel_token}/reschedule`} target="_blank" rel="noreferrer" title="Pick a new time (opens the reschedule page)">
                      <RefreshCcw /> Reschedule
                    </a>
                  )}
                  {scope === 'upcoming' && <button className="btn btn-sm btn-danger" onClick={() => cancel(b)}>Cancel</button>}
                  <button className="btn btn-sm btn-ghost" onClick={() => setOpen(open === b.id ? null : b.id)}>
                    {open === b.id ? <ChevronDown /> : <ChevronRight />} Details
                  </button>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
