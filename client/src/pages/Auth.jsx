import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { Mail, Smartphone, ArrowLeft } from 'lucide-react';
import { api, browserTz } from '../api.js';
import { useAuth } from '../App.jsx';

const RESEND_AFTER = 60; // seconds before another code can be asked for

export default function Auth({ mode }) {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const signup = mode === 'signup';
  const [method, setMethod] = useState('email');       // email | phone
  const [phoneOn, setPhoneOn] = useState(false);       // does this server offer phone sign-in?
  const [f, setF] = useState({ name: '', email: '', password: '', phone: '', code: '' });
  const [sent, setSent] = useState(null);              // { phone, shown } once a code was sent
  const [wait, setWait] = useState(0);                 // seconds until "Resend" works
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef(null);

  useEffect(() => { api('/auth/options').then((o) => setPhoneOn(!!o.phone)).catch(() => {}); }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  useEffect(() => { if (sent) codeRef.current?.focus(); }, [sent]);
  // switching between Email and Phone (or Log in / Sign up) starts fresh
  useEffect(() => { setErr(''); setInfo(''); setSent(null); setF((x) => ({ ...x, code: '' })); }, [method, mode]);

  if (user) return <Navigate to="/app/scheduling" replace />;

  const done = (r) => { login(r.token, r.user); nav(loc.state?.from || '/app/scheduling', { replace: true }); };
  const run = async (fn) => {
    setErr(''); setInfo(''); setBusy(true);
    try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const submitEmail = (e) => {
    e.preventDefault();
    run(async () => {
      const body = signup ? { name: f.name, email: f.email, password: f.password, timezone: browserTz() } : { email: f.email, password: f.password };
      done(await api(`/auth/${mode}`, { method: 'POST', body }));
    });
  };

  const sendCode = () => run(async () => {
    const r = await api('/auth/phone/start', { method: 'POST', body: { mode, phone: f.phone, email: signup ? f.email : undefined } });
    setSent(r);
    setWait(RESEND_AFTER);
    setF((x) => ({ ...x, code: '' }));
    setInfo(`We sent a code by SMS to ${r.shown}.`);
  });

  const submitPhone = (e) => {
    e.preventDefault();
    if (!sent) return sendCode();
    run(async () => {
      const body = { mode, phone: sent.phone, code: f.code, ...(signup ? { name: f.name, email: f.email, timezone: browserTz() } : {}) };
      done(await api('/auth/phone/verify', { method: 'POST', body }));
    });
  };

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const wide = { width: '100%', justifyContent: 'center', padding: 12 };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={method === 'phone' ? submitPhone : submitEmail}>
        <div className="brand" style={{ padding: 0 }}><div className="brand-logo" /> Slotly</div>
        <h1>{signup ? 'Create your free account' : 'Log in to your account'}</h1>
        <p className="muted" style={{ marginTop: 0, marginBottom: 18 }}>
          Book 1:1 and group sessions with automated email & WhatsApp reminders.
        </p>

        {phoneOn && (
          <div className="auth-methods" role="tablist" aria-label={signup ? 'Sign up with' : 'Log in with'}>
            <button type="button" role="tab" aria-selected={method === 'email'} className={method === 'email' ? 'on' : ''} onClick={() => setMethod('email')}>
              <Mail size={15} /> Email
            </button>
            <button type="button" role="tab" aria-selected={method === 'phone'} className={method === 'phone' ? 'on' : ''} onClick={() => setMethod('phone')}>
              <Smartphone size={15} /> Phone number
            </button>
          </div>
        )}

        {err && <div className="error-box">{err}</div>}
        {info && !err && <div className="info-box">{info}</div>}

        {method === 'email' ? (
          <>
            {signup && <div className="field"><label className="label">Full name</label><input className="input" value={f.name} onChange={set('name')} autoComplete="name" required /></div>}
            <div className="field"><label className="label">Email</label><input className="input" type="email" value={f.email} onChange={set('email')} autoComplete="email" required /></div>
            <div className="field"><div className="label-row"><label className="label">Password</label>
                {!signup && <Link to="/forgot-password" className="small">Forgot password?</Link>}</div>
              <input className="input" type="password" value={f.password} onChange={set('password')} minLength={6} autoComplete={signup ? 'new-password' : 'current-password'} required /></div>
            <button className="btn btn-primary" style={wide} disabled={busy}>{busy ? 'Please wait…' : signup ? 'Sign up' : 'Log in'}</button>
          </>
        ) : !sent ? (
          <>
            {signup && (
              <>
                <div className="field"><label className="label">Full name</label><input className="input" value={f.name} onChange={set('name')} autoComplete="name" required /></div>
                <div className="field"><label className="label">Email</label>
                  <input className="input" type="email" value={f.email} onChange={set('email')} autoComplete="email" required />
                  <div className="hint">Booking confirmations and notifications are sent here.</div></div>
              </>
            )}
            <div className="field"><label className="label">Mobile number</label>
              <input className="input" type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="+91 98765 43210" autoComplete="tel" required />
              <div className="hint">Include the country code. We'll text you a code to {signup ? 'verify it' : 'log in'}.</div></div>
            <button className="btn btn-primary" style={wide} disabled={busy}>{busy ? 'Sending code…' : 'Send code'}</button>
          </>
        ) : (
          <>
            <div className="field"><label className="label">Code from the SMS</label>
              <input ref={codeRef} className="input otp-input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, '').slice(0, 8) })}
                inputMode="numeric" autoComplete="one-time-code" placeholder="123456" required /></div>
            <button className="btn btn-primary" style={wide} disabled={busy || f.code.length < 4}>
              {busy ? 'Checking…' : signup ? 'Verify & create account' : 'Verify & log in'}
            </button>
            <div className="otp-actions">
              <button type="button" className="link-btn" onClick={() => setSent(null)}><ArrowLeft size={13} /> Change number</button>
              <button type="button" className="link-btn" disabled={busy || wait > 0} onClick={sendCode}>
                {wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}
              </button>
            </div>
          </>
        )}

        <p className="muted" style={{ textAlign: 'center', marginTop: 18 }}>
          {signup ? <>Already have an account? <Link to="/login">Log in</Link></> : <>New here? <Link to="/signup">Create an account</Link></>}
        </p>
      </form>
    </div>
  );
}
