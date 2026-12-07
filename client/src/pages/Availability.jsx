import { useEffect, useState } from 'react';
import { api, ALL_TIMEZONES } from '../api.js';
import { useAuth, useToast } from '../App.jsx';
import { WeeklyHours } from '../components/HoursEditor.jsx';

export default function Availability() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [rules, setRules] = useState(null);
  const [tz, setTz] = useState(user.timezone);
  const [err, setErr] = useState('');

  useEffect(() => {
    api('/availability').then((a) => { setRules(a.rules); setTz(a.timezone); });
  }, []);
  if (!rules) return null;

  const save = async () => {
    setErr('');
    try {
      await api('/availability', { method: 'PUT', body: { rules, timezone: tz } });
      setUser({ ...user, timezone: tz });
      toast('Availability saved');
    } catch (e) { setErr(e.message); }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-title">Availability</div>
        <button className="btn btn-primary" onClick={save}>Save</button>
      </div>
      {err && <div className="error-box">{err}</div>}
      <div className="info-box" style={{ maxWidth: 720 }}>
        These are your <b>default hours</b>, used by every event set to "Use my default hours".
        To give one event its own days, times or dates, open the event and choose <b>Custom hours for this event</b>.
      </div>
      <div className="panel panel-pad" style={{ maxWidth: 720 }}>
        <div className="field" style={{ maxWidth: 360 }}>
          <label className="label">Time zone</label>
          <select className="select" value={tz} onChange={(e) => setTz(e.target.value)}>
            {ALL_TIMEZONES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div className="section-title" style={{ marginTop: 20 }}>Weekly hours</div>
        <WeeklyHours rules={rules} onChange={setRules} onCopied={() => toast('Copied to all available days')} />
      </div>
    </div>
  );
}
