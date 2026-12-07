import { useState } from 'react';
import { api, ALL_TIMEZONES } from '../api.js';
import { useAuth, useToast } from '../App.jsx';

export default function Account() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ ...user, phone: user.phone || '', welcome_message: user.welcome_message || '' });
  const [err, setErr] = useState('');
  const inp = (k) => ({ value: f[k] ?? '', onChange: (e) => setF({ ...f, [k]: e.target.value }) });

  const save = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      setUser(await api('/me', { method: 'PUT', body: f }));
      toast('Profile saved');
    } catch (e) { setErr(e.message); }
  };

  return (
    <div className="page">
      <div className="page-head"><div className="page-title">Account</div></div>
      {err && <div className="error-box">{err}</div>}
      <form className="panel panel-pad" style={{ maxWidth: 620 }} onSubmit={save}>
        <div className="field"><label className="label">Name</label><input className="input" {...inp('name')} /></div>
        <div className="field"><label className="label">Email</label><input className="input" value={user.email} disabled /></div>
        <div className="field">
          <label className="label">Your booking URL</label>
          <div className="row" style={{ gap: 0 }}>
            <span className="muted" style={{ paddingRight: 6 }}>{window.location.host}/</span>
            <input className="input" {...inp('username')} />
          </div>
        </div>
        <div className="field">
          <label className="label">Your WhatsApp number</label>
          <input className="input" {...inp('phone')} placeholder="+91 98765 43210" />
          <div className="hint">Used for workflows that send WhatsApp messages to you (the host).</div>
        </div>
        <div className="field">
          <label className="label">Time zone</label>
          <select className="select" {...inp('timezone')}>{ALL_TIMEZONES.map((t) => <option key={t}>{t}</option>)}</select>
        </div>
        <div className="field"><label className="label">Welcome message (shown on your landing page)</label><textarea className="textarea" {...inp('welcome_message')} /></div>
        <button className="btn btn-primary">Save changes</button>
      </form>
    </div>
  );
}
