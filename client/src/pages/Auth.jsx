import { useState } from 'react';
import { Link, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { api, browserTz } from '../api.js';
import { useAuth } from '../App.jsx';

export default function Auth({ mode }) {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/app/scheduling" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const body = mode === 'signup' ? { ...f, timezone: browserTz() } : { email: f.email, password: f.password };
      const r = await api(`/auth/${mode}`, { method: 'POST', body });
      login(r.token, r.user);
      nav(loc.state?.from || '/app/scheduling', { replace: true });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand" style={{ padding: 0 }}><div className="brand-logo" /> Slotly</div>
        <h1>{mode === 'signup' ? 'Create your free account' : 'Log in to your account'}</h1>
        <p className="muted" style={{ marginTop: 0, marginBottom: 22 }}>
          Book 1:1 and group sessions with automated email & WhatsApp reminders.
        </p>
        {err && <div className="error-box">{err}</div>}
        {mode === 'signup' && (
          <div className="field"><label className="label">Full name</label><input className="input" value={f.name} onChange={set('name')} required /></div>
        )}
        <div className="field"><label className="label">Email</label><input className="input" type="email" value={f.email} onChange={set('email')} required /></div>
        <div className="field"><label className="label">Password</label><input className="input" type="password" value={f.password} onChange={set('password')} minLength={6} required /></div>
        <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: 12 }} disabled={busy}>
          {busy ? 'Please wait…' : mode === 'signup' ? 'Sign up' : 'Log in'}
        </button>
        <p className="muted" style={{ textAlign: 'center', marginTop: 18 }}>
          {mode === 'signup' ? <>Already have an account? <Link to="/login">Log in</Link></> : <>New here? <Link to="/signup">Create an account</Link></>}
        </p>
      </form>
    </div>
  );
}
