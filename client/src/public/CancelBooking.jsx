import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { CalendarDays, Globe, Check, RefreshCcw } from 'lucide-react';
import { api, fmt, browserTz } from '../api.js';
import { EventInfo } from './BookingPage.jsx';

export default function CancelBooking() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState(false);
  const load = () => api(`/public/booking/${token}`).then(setData).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [token]);

  if (err) return <div className="public-wrap"><div className="landing empty"><h2>{err}</h2></div></div>;
  if (!data) return <div className="public-wrap" />;
  const { booking, event, host } = data;
  const tz = booking.invitee_timezone || browserTz();

  const cancel = async (e) => {
    e.preventDefault();
    try {
      await api(`/public/booking/${token}/cancel`, { method: 'POST', body: { reason } });
      setDone(true);
      load();
    } catch (e) { setErr(e.message); }
  };

  return (
    <div className="public-wrap">
      <div className="booking-card" style={{ minHeight: 420 }}>
        <EventInfo host={host} event={event}>
          <div className="info-line" style={{ color: 'var(--text)', order: 10 }}><CalendarDays /> {fmt(booking.start_utc, tz, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
          <div className="info-line"><Globe /> {tz}</div>
          {booking.previous_start_utc && booking.status === 'confirmed' && (
            <div className="info-line"><RefreshCcw /> <span>Rescheduled from <s>{fmt(booking.previous_start_utc, tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</s></span></div>
          )}
        </EventInfo>
        <div className="booking-main">
          {booking.status === 'cancelled' ? (
            <div className="confirm-box">
              <div className="check" style={{ background: '#fde8eb', color: 'var(--danger)' }}><Check size={28} /></div>
              <h2>{done ? 'Cancellation confirmed' : 'This meeting is cancelled'}</h2>
              <p className="muted">{host.name} has been notified.</p>
              <Link to={`/${host.username}/${event.slug}`} className="btn btn-primary">Schedule a new time</Link>
            </div>
          ) : (
            <form onSubmit={cancel} style={{ maxWidth: 460 }}>
              <h2>Cancel event</h2>
              <p className="muted">Hi {booking.invitee_name}, are you sure you want to cancel?</p>
              <div className="field"><label className="label">Reason for canceling (optional)</label><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <button className="btn btn-danger">Cancel event</button>
                {booking.can_reschedule && (
                  <Link to={`/booking/${token}/reschedule`} className="btn"><RefreshCcw size={15} /> Reschedule instead</Link>
                )}
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
