import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { ArrowLeft, User, Users, Clock, MapPin, CalendarClock, Globe, ClipboardList } from 'lucide-react';
import { api, LOCATION_OPTIONS, locationLabel, summarizeAvailability } from '../api.js';
import { WeeklyHours, DateOverrides } from '../components/HoursEditor.jsx';
import { useAuth, useToast } from '../App.jsx';
import { BookingFormModal, customCount, defaultForm } from '../components/BookingForm.jsx';

const COLORS = ['#8247f5', '#0ae8f0', '#17e885', '#ccf000', '#ffa600', '#ff4f00', '#e55cff', '#006bff'];

const blank = (kind) => ({
  name: '', slug: '', description: '', duration: 30, kind, max_invitees: kind === 'group' ? 10 : 1,
  location_type: 'google_meet', location_value: '', color: kind === 'group' ? '#0ae8f0' : '#8247f5',
  buffer_before: 0, buffer_after: 0, min_notice_minutes: 240, max_days_ahead: 60, slot_interval: '', active: true,
  availability_mode: 'default', weekly_hours: [], date_overrides: [], date_range_start: '', date_range_end: '',
  booking_form: defaultForm(), redirect_url: '',
});

const LOCATION_HINT = {
  google_meet: 'Paste your Google Meet link (shared with invitees after booking)',
  zoom: 'Paste your Zoom meeting link',
  phone: 'Your phone number (invitees will call you)',
  in_person: 'Address of the meeting place',
  custom: 'Any meeting URL',
};

export default function EventTypeEditor() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const isNew = id === 'new';
  const nav = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const [f, setF] = useState(isNew ? blank(sp.get('kind') === 'group' ? 'group' : 'one_on_one') : null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [defaults, setDefaults] = useState([]);
  const [formOpen, setFormOpen] = useState(false);
  useEffect(() => { api('/availability').then((a) => setDefaults(a.rules)); }, []);

  useEffect(() => {
    if (!isNew) api(`/event-types/${id}`).then((e) => setF({ ...e, active: !!e.active, slot_interval: e.slot_interval || '', date_range_start: e.date_range_start || '', date_range_end: e.date_range_end || '' })).catch((e) => setErr(e.message));
  }, [id, isNew]);

  if (!f) return <div className="page">{err && <div className="error-box">{err}</div>}</div>;
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const inp = (k) => ({ value: f[k] ?? '', onChange: (e) => set(k, e.target.value) });

  const save = async (e) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const body = { ...f, slot_interval: f.slot_interval || null };
      await api(isNew ? '/event-types' : `/event-types/${id}`, { method: isNew ? 'POST' : 'PUT', body });
      toast('Event type saved');
      nav('/app/scheduling');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="page">
      <Link to="/app/scheduling" className="row muted" style={{ gap: 6, marginBottom: 14, fontWeight: 600 }}><ArrowLeft size={16} /> Back</Link>
      <div className="page-head">
        <div className="page-title">{isNew ? 'New event type' : 'Edit event type'}</div>
      </div>
      {err && <div className="error-box">{err}</div>}
      <form className="editor" onSubmit={save}>
        <div className="panel panel-pad">
          <div className="section-title">Event type</div>
          <div className="field row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div className="seg">
              <button type="button" className={f.kind === 'one_on_one' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'one_on_one', max_invitees: 1 })}><User size={14} /> One-on-one</button>
              <button type="button" className={f.kind === 'group' ? 'on' : ''} onClick={() => setF({ ...f, kind: 'group', max_invitees: Math.max(2, f.max_invitees || 10) })}><Users size={14} /> Group</button>
            </div>
            <button type="button" className="btn form-btn" onClick={() => setFormOpen(true)} title="Questions invitees answer when booking this event">
              <ClipboardList size={15} /> Booking form
              <span className="badge blue">{customCount(f.booking_form) ? `${customCount(f.booking_form)} question${customCount(f.booking_form) > 1 ? 's' : ''}` : 'Default'}</span>
            </button>
          </div>
          {formOpen && (
            <BookingFormModal form={f.booking_form} eventName={f.name}
              onClose={() => setFormOpen(false)}
              onApply={(form) => { set('booking_form', form); setFormOpen(false); toast('Booking form updated — save the event to keep it'); }} />
          )}
          <div className="field"><label className="label">Event name</label><input className="input" {...inp('name')} placeholder="e.g. Onboarding Call" required /></div>
          <div className="grid-2">
            <div className="field">
              <label className="label">Duration</label>
              <select className="select" value={[15, 30, 45, 60, 90, 120].includes(+f.duration) ? f.duration : 'custom'}
                onChange={(e) => set('duration', e.target.value === 'custom' ? 50 : +e.target.value)}>
                {[15, 30, 45, 60, 90, 120].map((d) => <option key={d} value={d}>{d} min</option>)}
                <option value="custom">Custom…</option>
              </select>
              {![15, 30, 45, 60, 90, 120].includes(+f.duration) && (
                <input className="input" style={{ marginTop: 8 }} type="number" min={5} max={720} {...inp('duration')} />
              )}
            </div>
            {f.kind === 'group' && (
              <div className="field"><label className="label">Max invitees per slot</label><input className="input" type="number" min={2} {...inp('max_invitees')} /></div>
            )}
          </div>
          <div className="grid-2">
            <div className="field">
              <label className="label">Location</label>
              <select className="select" {...inp('location_type')}>{LOCATION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            </div>
            <div className="field">
              <label className="label">Location details</label>
              <input className="input" {...inp('location_value')} placeholder={LOCATION_HINT[f.location_type]} />
            </div>
          </div>
          <div className="field"><label className="label">Description</label><textarea className="textarea" {...inp('description')} placeholder="Tell invitees what this session is about" /></div>
          <div className="field">
            <label className="label">URL</label>
            <div className="row" style={{ gap: 0 }}>
              <span className="muted" style={{ padding: '10px 8px 10px 0', whiteSpace: 'nowrap' }}>{window.location.host}/{user.username}/</span>
              <input className="input" {...inp('slug')} placeholder="auto-generated from name" />
            </div>
          </div>
          <div className="field">
            <label className="label">Color</label>
            <div className="color-row">
              {COLORS.map((c) => <span key={c} className={`color-dot${f.color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => set('color', c)} />)}
            </div>
          </div>

          <div className="section-title" style={{ marginTop: 26 }}>Scheduling rules</div>
          <div className="grid-3">
            <div className="field"><label className="label">Minimum notice (min)</label><input className="input" type="number" min={0} {...inp('min_notice_minutes')} /><div className="hint">Prevent last-minute bookings</div></div>
            <div className="field"><label className="label">Book up to (days ahead)</label><input className="input" type="number" min={1} {...inp('max_days_ahead')} /></div>
            <div className="field"><label className="label">Start-time increment (min)</label><input className="input" type="number" min={5} {...inp('slot_interval')} placeholder={`${f.duration} (duration)`} /></div>
            <div className="field"><label className="label">Buffer before (min)</label><input className="input" type="number" min={0} {...inp('buffer_before')} /></div>
            <div className="field"><label className="label">Buffer after (min)</label><input className="input" type="number" min={0} {...inp('buffer_after')} /></div>
          </div>

          <div className="section-title" style={{ marginTop: 26 }}><CalendarClock size={16} /> Date & time availability</div>
          <div className="field">
            <div className="seg">
              <button type="button" className={f.availability_mode !== 'custom' ? 'on' : ''} onClick={() => set('availability_mode', 'default')}>Use my default hours</button>
              <button type="button" className={f.availability_mode === 'custom' ? 'on' : ''}
                onClick={() => setF((p) => ({ ...p, availability_mode: 'custom', weekly_hours: p.weekly_hours?.length ? p.weekly_hours : defaults.map((r) => ({ ...r })) }))}>
                Custom hours for this event
              </button>
            </div>
            <div className="hint row" style={{ gap: 4 }}><Globe size={12} /> Times are in your time zone ({user.timezone}). Invitees see them converted to theirs.</div>
          </div>
          {f.availability_mode !== 'custom' ? (
            <div className="info-box">
              Using your default hours: <b>{summarizeAvailability(defaults)}</b>. Change them on the <Link to="/app/availability">Availability</Link> page,
              or switch to custom hours to set different days and times only for this event.
            </div>
          ) : (
            <div className="panel panel-pad" style={{ boxShadow: 'none', marginBottom: 16 }}>
              <label className="label">Weekly hours for this event</label>
              <WeeklyHours rules={f.weekly_hours} onChange={(v) => set('weekly_hours', v)} onCopied={() => toast('Copied to all available days')} />
            </div>
          )}
          <div className="panel panel-pad" style={{ boxShadow: 'none', marginBottom: 16 }}>
            <label className="label">Date-specific hours</label>
            <div className="hint" style={{ marginTop: -2, marginBottom: 10 }}>Override the weekly hours on particular dates — e.g. a one-off Saturday workshop or a day off.</div>
            <DateOverrides overrides={f.date_overrides} onChange={(v) => set('date_overrides', v)} />
          </div>
          <div className="grid-2">
            <div className="field"><label className="label">Bookable from date (optional)</label><input type="date" className="input" {...inp('date_range_start')} /></div>
            <div className="field"><label className="label">Bookable until date (optional)</label><input type="date" className="input" {...inp('date_range_end')} /></div>
          </div>
          <div className="hint" style={{ marginTop: -6 }}>Leave empty to keep the event open on a rolling basis ({f.max_days_ahead} days ahead).</div>

          <div className="field" style={{ marginTop: 18 }}>
            <label className="label">Redirect URL (optional)</label>
            <input type="url" className="input" placeholder="https://yourwebsite.com/thank-you" maxLength={2000} {...inp('redirect_url')} />
            <div className="hint">After booking, invitees are taken to this page instead of staying on the confirmation screen. Leave empty to show the confirmation.</div>
          </div>

          <div className="row" style={{ marginTop: 24 }}>
            <label className="row" style={{ gap: 8 }}>
              <span className="switch"><input type="checkbox" checked={!!f.active} onChange={(e) => set('active', e.target.checked)} /><span /></span>
              Bookable (on)
            </label>
            <div className="spacer" />
            <Link to="/app/scheduling" className="btn">Cancel</Link>
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>

        <div className="panel panel-pad" style={{ position: 'sticky', top: 20, borderTop: `6px solid ${f.color}` }}>
          <div className="muted small" style={{ fontWeight: 700, textTransform: 'uppercase', marginBottom: 10 }}>Preview</div>
          <div className="muted" style={{ fontWeight: 600 }}>{user.name}</div>
          <h3 style={{ fontSize: 20, margin: '4px 0 14px' }}>{f.name || 'Event name'}</h3>
          <div className="info-line"><Clock /> {f.duration} min</div>
          <div className="info-line"><MapPin /> {locationLabel(f.location_type)}</div>
          {f.kind === 'group' && <div className="info-line"><Users /> Up to {f.max_invitees} invitees</div>}
          <div className="info-line"><CalendarClock /> {summarizeAvailability(f.availability_mode === 'custom' ? f.weekly_hours : defaults)}</div>
          {f.date_overrides.length > 0 && <div className="small muted" style={{ marginBottom: 10 }}>+ {f.date_overrides.length} date-specific change(s)</div>}
          {f.description && <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>{f.description}</p>}
          <div className="info-line" style={{ cursor: 'pointer' }} onClick={() => setFormOpen(true)}>
            <ClipboardList /> {(f.booking_form || defaultForm()).length} question{(f.booking_form || defaultForm()).length > 1 ? 's' : ''} on the booking form
          </div>
        </div>
      </form>
    </div>
  );
}
