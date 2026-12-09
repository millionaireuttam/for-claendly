import { useEffect, useMemo, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Clock, MapPin, Users, ChevronLeft, ChevronRight, ArrowLeft, Check, CalendarDays, Globe, RefreshCcw } from 'lucide-react';
import { api, browserTz, fmt, ALL_TIMEZONES } from '../api.js';

const dateKey = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
const DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export function EventInfo({ host, event, children }) {
  return (
    <div className="booking-info">
      {children}
      <div className="host">{host.name}</div>
      <h1>{event.name}</h1>
      <div className="info-line"><Clock /> {event.duration} min</div>
      <div className="info-line"><MapPin /> {event.location_label}{event.location_value ? ` – ${event.location_value}` : ''}</div>
      {event.kind === 'group' && <div className="info-line"><Users /> Group session · up to {event.max_invitees} people</div>}
      {event.description && <p className="muted" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{event.description}</p>}
    </div>
  );
}

export default function BookingPage({ singleUse, reschedule }) {
  const { username, slug, token } = useParams();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [tz, setTz] = useState(browserTz());
  const today = new Date();
  const [month, setMonth] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [slots, setSlots] = useState(null);
  const [day, setDay] = useState(null);
  const [slot, setSlot] = useState(null);
  const [step, setStep] = useState('pick'); // pick | form | done
  const [form, setForm] = useState({ name: '', email: '', phone: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [booked, setBooked] = useState(null);

  const loadData = () =>
    api(reschedule ? `/public/booking/${token}` : singleUse ? `/public/s/${token}` : `/public/u/${username}/${slug}`)
      .then((d) => { setData(d); if (d.booking?.invitee_timezone) setTz(d.booking.invitee_timezone); })
      .catch((e) => setErr(e.message));
  useEffect(() => { loadData(); }, [username, slug, token, singleUse, reschedule]);

  const loadSlots = () => {
    if (!data) return;
    const from = new Date(Date.UTC(month.y, month.m, 1) - 14 * 3600000);
    const to = new Date(Date.UTC(month.y, month.m + 1, 1) + 14 * 3600000);
    setSlots(null);
    const moving = reschedule ? `&reschedule=${encodeURIComponent(token)}` : '';
    api(`/public/event/${data.event.id}/slots?from=${from.toISOString()}&to=${to.toISOString()}${moving}`)
      // when rescheduling, the meeting's current time is not a choice
      .then((list) => setSlots(reschedule ? list.filter((s) => s.start !== data.booking.start_utc) : list))
      .catch(() => setSlots([]));
  };
  useEffect(loadSlots, [data, month]);

  const byDay = useMemo(() => {
    const g = {};
    for (const s of slots || []) (g[dateKey(s.start, tz)] ||= []).push(s);
    return g;
  }, [slots, tz]);

  // auto-jump to the first month with availability
  useEffect(() => {
    if (slots && slots.length === 0 && !day) {
      const now = new Date();
      const ahead = (month.y - now.getFullYear()) * 12 + month.m - now.getMonth();
      if (ahead < 1) setMonth((p) => ({ y: p.m === 11 ? p.y + 1 : p.y, m: (p.m + 1) % 12 }));
    }
  }, [slots]);

  if (err) return <div className="public-wrap"><div className="landing empty"><CalendarDays /><h2>{err}</h2></div></div>;
  if (!data || (reschedule && !data.booking)) return <div className="public-wrap" />;
  const { host, event, booking } = data;
  const long = (d) => fmt(d, tz, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

  if (reschedule && !booking.can_reschedule && step !== 'done') {
    return (
      <div className="public-wrap">
        <div className="landing empty">
          <CalendarDays />
          <h2>{booking.status === 'cancelled' ? 'This meeting was cancelled' : 'This meeting can no longer be rescheduled'}</h2>
          <p className="muted">{booking.status === 'cancelled' ? 'Book a new time instead.' : 'It has already started or finished.'}</p>
          <Link to={`/${host.username}/${event.slug}`} className="btn btn-primary">Schedule a new time</Link>
        </div>
      </div>
    );
  }

  const first = new Date(month.y, month.m, 1);
  const daysInMonth = new Date(month.y, month.m + 1, 0).getDate();
  const cells = [...Array(first.getDay()).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const key = (d) => `${month.y}-${String(month.m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const todayKey = dateKey(new Date(), tz);
  const canPrev = month.y > today.getFullYear() || (month.y === today.getFullYear() && month.m > today.getMonth());
  const shiftMonth = (n) => { setDay(null); setSlot(null); setMonth((p) => { const d = new Date(p.y, p.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; }); };

  const submit = async (e) => {
    e.preventDefault();
    setFormErr(''); setBusy(true);
    try {
      const r = reschedule
        ? await api(`/public/booking/${token}/reschedule`, { method: 'POST', body: { start: slot.start, reason: form.notes } })
        : await api(`/public/event/${event.id}/book`, { method: 'POST', body: { ...form, start: slot.start, timezone: tz, token } });
      setBooked(r);
      setStep('done');
    } catch (e) {
      setFormErr(e.message);
      if (/no longer available/.test(e.message)) loadSlots();
    } finally { setBusy(false); }
  };

  const when = slot && `${fmt(slot.start, tz, { hour: 'numeric', minute: '2-digit' })} – ${fmt(new Date(Date.parse(slot.start) + event.duration * 60000), tz, { hour: 'numeric', minute: '2-digit' })}, ${fmt(slot.start, tz, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`;

  if (step === 'done') {
    return (
      <div className="public-wrap">
        <div className="landing confirm-box">
          <div className="check"><Check size={28} /></div>
          <h2>{reschedule ? 'Your meeting has been rescheduled' : 'You are scheduled'}</h2>
          <p className="muted">{reschedule ? `${host.name} has been notified about the new time.` : `A confirmation has been sent to ${form.email}.`}</p>
          <div className="panel panel-pad" style={{ textAlign: 'left', maxWidth: 440, margin: '20px auto' }}>
            <h3 style={{ marginBottom: 12 }}>{event.name}</h3>
            <div className="info-line"><Users /> {host.name}</div>
            <div className="info-line"><CalendarDays /> {when}</div>
            {reschedule && <div className="info-line"><RefreshCcw /> <span>was <s>{long(booked.previous_start_utc)}</s></span></div>}
            <div className="info-line"><Globe /> {tz}</div>
            <div className="info-line"><MapPin /> {event.location_label}</div>
          </div>
          <div className="small" style={{ display: 'flex', gap: 18, justifyContent: 'center' }}>
            {reschedule ? (
              <a href="#" onClick={(e) => { e.preventDefault(); setStep('pick'); setSlot(null); setDay(null); setForm({ ...form, notes: '' }); loadData(); }}>Pick another time</a>
            ) : (
              <Link to={`/booking/${booked.cancel_token}/reschedule`}>Need to reschedule?</Link>
            )}
            <Link to={`/booking/${reschedule ? token : booked.cancel_token}`}>Need to cancel?</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="public-wrap">
      <div className="booking-card">
        <EventInfo host={host} event={event}>
          {step === 'form' ? (
            <button className="icon-btn" style={{ border: '1px solid var(--border-soft)', marginBottom: 16 }} onClick={() => setStep('pick')}><ArrowLeft size={18} /></button>
          ) : reschedule ? (
            <Link to={`/booking/${token}`} className="icon-btn" style={{ border: '1px solid var(--border-soft)', marginBottom: 16 }}><ArrowLeft size={18} /></Link>
          ) : !singleUse && (
            <Link to={`/${host.username}`} className="icon-btn" style={{ border: '1px solid var(--border-soft)', marginBottom: 16 }}><ArrowLeft size={18} /></Link>
          )}
          {reschedule && step === 'pick' && (
            <div className="resched-current">
              <div className="label">Current time</div>
              <s>{long(booking.start_utc)}</s>
            </div>
          )}
          {step === 'form' && (
            <>
              <div className="info-line" style={{ color: 'var(--text)' }}><CalendarDays /> {when}</div>
              <div className="info-line"><Globe /> {tz}</div>
            </>
          )}
        </EventInfo>

        <div className="booking-main">
          {step === 'pick' ? (
            <>
              <h2>{reschedule ? 'Pick a new Date & Time' : 'Select a Date & Time'}</h2>
              <div className="picker">
                <div className="calendar">
                  <div className="cal-head">
                    <button className="icon-btn" disabled={!canPrev} onClick={() => shiftMonth(-1)} style={{ opacity: canPrev ? 1 : 0.3 }}><ChevronLeft size={18} /></button>
                    <span>{first.toLocaleString('en-US', { month: 'long', year: 'numeric' })}</span>
                    <button className="icon-btn" onClick={() => shiftMonth(1)}><ChevronRight size={18} /></button>
                  </div>
                  <div className="cal-grid">
                    {DOW.map((d) => <div key={d} className="cal-dow">{d}</div>)}
                    {cells.map((d, i) => {
                      if (!d) return <div key={`e${i}`} />;
                      const k = key(d);
                      const avail = !!byDay[k];
                      return (
                        <button key={k} disabled={!avail}
                          className={`cal-day${avail ? ' avail' : ''}${day === k ? ' sel' : ''}${k === todayKey ? ' today' : ''}`}
                          onClick={() => { setDay(k); setSlot(null); }}>{d}</button>
                      );
                    })}
                  </div>
                  {slots === null && <div className="muted small" style={{ textAlign: 'center', marginTop: 12 }}>Loading availability…</div>}
                  <div className="tz-select">
                    <label className="label">Time zone</label>
                    <select className="select" value={tz} onChange={(e) => setTz(e.target.value)}>
                      {ALL_TIMEZONES.map((t) => <option key={t}>{t}</option>)}
                    </select>
                  </div>
                </div>
                {day && (
                  <div className="times">
                    <div className="times-title">{fmt(byDay[day][0].start, tz, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
                    {byDay[day].map((s) => (
                      <div key={s.start} className="time-row">
                        <button className={`time-btn${slot?.start === s.start ? ' sel' : ''}`} onClick={() => setSlot(s)}>
                          {fmt(s.start, tz, { hour: 'numeric', minute: '2-digit' })}
                          {s.spots_left != null && <span className="spots">{s.spots_left} spot{s.spots_left > 1 ? 's' : ''} left</span>}
                        </button>
                        {slot?.start === s.start && <button className="time-next" onClick={() => setStep('form')}>Next</button>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : reschedule ? (
            <form onSubmit={submit} style={{ maxWidth: 460 }}>
              <h2>Confirm new time</h2>
              {formErr && <div className="error-box">{formErr}</div>}
              <p className="muted">Hi {booking.invitee_name}, your {event.name} with {host.name} will move to:</p>
              <div className="panel panel-pad" style={{ marginBottom: 18 }}>
                <div className="info-line" style={{ color: 'var(--text)' }}><CalendarDays /> {when}</div>
                <div className="info-line"><RefreshCcw /> <span>was <s>{long(booking.start_utc)}</s></span></div>
              </div>
              <div className="field"><label className="label">Reason for rescheduling (optional)</label><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
              <button className="btn btn-primary" style={{ padding: '12px 24px' }} disabled={busy}>{busy ? 'Rescheduling…' : 'Reschedule Event'}</button>
            </form>
          ) : (
            <form onSubmit={submit} style={{ maxWidth: 460 }}>
              <h2>Enter Details</h2>
              {formErr && <div className="error-box">{formErr}</div>}
              <div className="field"><label className="label">Name *</label><input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="field"><label className="label">Email *</label><input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
              <div className="field">
                <label className="label">WhatsApp number {event.requires_phone ? '*' : '(optional)'}</label>
                <input className="input" type="tel" required={event.requires_phone} placeholder="+91 98765 43210" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                <div className="hint">Include country code. We'll send your reminders on WhatsApp.</div>
              </div>
              <div className="field"><label className="label">Please share anything that will help prepare for our meeting.</label><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
              <button className="btn btn-primary" style={{ padding: '12px 24px' }} disabled={busy}>{busy ? 'Scheduling…' : 'Schedule Event'}</button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
