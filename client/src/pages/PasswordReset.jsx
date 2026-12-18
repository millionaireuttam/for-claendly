import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { Mail, Smartphone, ArrowLeft, MailCheck } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';

const RESEND_AFTER = 60;
const wide = { width: '100%', justifyContent: 'center', padding: 12 };

function Card({ title, sub, children, onSubmit }) {
  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={onSubmit}>
        <div className="brand" style={{ padding: 0 }}><div className="brand-logo" /> Slotly</div>
        <h1>{title}</h1>
        {sub && <p className="muted" style={{ marginTop: 0, marginBottom: 18 }}>{sub}</p>}
        {children}
        <p className="muted" style={{ textAlign: 'center', marginTop: 18 }}>
          <Link to="/login"><ArrowLeft size={13} style={{ verticalAlign: -2 }} /> Back to log in</Link>
        </p>
      </form>
    </div>
  );
}

function PasswordFields({ f, setF }) {
  return (
    <>
      <div className="field"><label className="label">New password</label>
        <input className="input" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} minLength={6} autoComplete="new-password" required />
        <div className="hint">At least 6 characters.</div></div>
      <div className="field"><label className="label">Repeat new password</label>
        <input className="input" type="password" value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value })} minLength={6} autoComplete="new-password" required /></div>
    </>
  );
}

/** "Forgot password?": get a reset link by email, or reset with a code sent to the phone. */
export function ForgotPassword() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const [opts, setOpts] = useState(null);            // { phone, email_reset }
  const [method, setMethod] = useState(null);       // chosen once /auth/options says what's available
  const [f, setF] = useState({ email: '', phone: '', code: '', password: '', repeat: '' });
  const [mailed, setMailed] = useState('');          // message after the link was emailed
  const [sent, setSent] = useState(null);            // phone code sent: { phone, shown }
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef(null);

  useEffect(() => {
    api('/auth/options').then((o) => { setOpts(o); setMethod(o.email_reset || !o.phone ? 'email' : 'phone'); }).catch(() => { setOpts({}); setMethod('email'); });
  }, []);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);
  useEffect(() => { if (sent) codeRef.current?.focus(); }, [sent]);
  useEffect(() => { setErr(''); setInfo(''); setMailed(''); setSent(null); }, [method]);

  if (user) return <Navigate to="/app/scheduling" replace />;
  const run = async (fn) => { setErr(''); setInfo(''); setBusy(true); try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const sendCode = () => run(async () => {
    const r = await api('/auth/phone/start', { method: 'POST', body: { mode: 'reset', phone: f.phone } });
    setSent(r); setWait(RESEND_AFTER); setF((x) => ({ ...x, code: '' }));
    setInfo(`We sent a code by SMS to ${r.shown}.`);
  });

  const submit = (e) => {
    e.preventDefault();
    if (method === 'email') {
      return run(async () => { const r = await api('/auth/forgot', { method: 'POST', body: { email: f.email } }); setMailed(r.message); });
    }
    if (!sent) return sendCode();
    if (f.password !== f.repeat) return setErr('The two passwords are not the same.');
    run(async () => {
      const r = await api('/auth/phone/reset', { method: 'POST', body: { phone: sent.phone, code: f.code, password: f.password } });
      login(r.token, r.user);
      nav('/app/scheduling', { replace: true, state: { toast: 'Password changed' } });
    });
  };

  if (!method) return <Card title="Forgot your password?"><p className="muted">Loading…</p></Card>;
  const both = opts?.phone && opts?.email_reset;
  const none = opts && !opts.phone && !opts.email_reset;

  return (
    <Card title="Forgot your password?" onSubmit={submit}
      sub={method === 'email' ? "Enter your email and we'll send you a link to choose a new password."
        : opts?.email_reset ? "We'll text a code to your phone, then you choose a new password."
        : "We'll text a code to the phone number on your account, then you choose a new password. (Reset by email isn't set up on this site yet.)"}>
      {both && (
        <div className="auth-methods" role="tablist" aria-label="Reset with">
          <button type="button" role="tab" aria-selected={method === 'email'} className={method === 'email' ? 'on' : ''} onClick={() => setMethod('email')}><Mail size={15} /> Email</button>
          <button type="button" role="tab" aria-selected={method === 'phone'} className={method === 'phone' ? 'on' : ''} onClick={() => setMethod('phone')}><Smartphone size={15} /> Phone number</button>
        </div>
      )}
      {err && <div className="error-box">{err}</div>}
      {info && !err && <div className="info-box">{info}</div>}

      {none ? (
        <div className="info-box">Password reset isn't set up on this server yet. Please contact the site owner.</div>
      ) : method === 'email' ? (
        mailed ? (
          <div className="reset-sent"><MailCheck size={30} /><p>{mailed}</p><p className="muted small">No email? Check your spam folder, or try again in a minute.</p>
            <button type="button" className="btn" style={wide} onClick={() => setMailed('')}>Use a different email</button></div>
        ) : (
          <>
            <div className="field"><label className="label">Email</label><input className="input" type="email" value={f.email} onChange={set('email')} autoComplete="email" required /></div>
            <button className="btn btn-primary" style={wide} disabled={busy || !opts}>{busy ? 'Sending…' : 'Email me a reset link'}</button>
          </>
        )
      ) : !sent ? (
        <>
          <div className="field"><label className="label">Mobile number</label>
            <input className="input" type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="+91 98765 43210" autoComplete="tel" required />
            <div className="hint">The number on your account, with the country code.</div></div>
          <button className="btn btn-primary" style={wide} disabled={busy}>{busy ? 'Sending code…' : 'Send code'}</button>
        </>
      ) : (
        <>
          <div className="field"><label className="label">Code from the SMS</label>
            <input ref={codeRef} className="input otp-input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, '').slice(0, 8) })}
              inputMode="numeric" autoComplete="one-time-code" placeholder="123456" required /></div>
          <PasswordFields f={f} setF={setF} />
          <button className="btn btn-primary" style={wide} disabled={busy || f.code.length < 4}>{busy ? 'Saving…' : 'Set new password & log in'}</button>
          <div className="otp-actions">
            <button type="button" className="link-btn" onClick={() => setSent(null)}><ArrowLeft size={13} /> Change number</button>
            <button type="button" className="link-btn" disabled={busy || wait > 0} onClick={sendCode}>{wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}</button>
          </div>
        </>
      )}
    </Card>
  );
}

/** Opened from the emailed link: /reset-password?token=… */
export function ResetPassword() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const token = sp.get('token') || '';
  const [check, setCheck] = useState(null);          // { ok, email } | { error }
  const [f, setF] = useState({ password: '', repeat: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(`/auth/reset/check?token=${encodeURIComponent(token)}`).then(setCheck).catch((e) => setCheck({ error: e.message }));
  }, [token]);

  if (user) return <Navigate to="/app/scheduling" replace />;
  const submit = async (e) => {
    e.preventDefault();
    if (f.password !== f.repeat) return setErr('The two passwords are not the same.');
    setErr(''); setBusy(true);
    try {
      const r = await api('/auth/reset', { method: 'POST', body: { token, password: f.password } });
      login(r.token, r.user);
      nav('/app/scheduling', { replace: true });
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };

  if (!check) return <Card title="Choose a new password"><p className="muted">Checking your link…</p></Card>;
  if (check.error) {
    return (
      <Card title="This link no longer works">
        <div className="error-box">{check.error}</div>
        <Link to="/forgot-password" className="btn btn-primary" style={wide}>Get a new link</Link>
      </Card>
    );
  }
  return (
    <Card title="Choose a new password" sub={`For your account ${check.email}.`} onSubmit={submit}>
      {err && <div className="error-box">{err}</div>}
      <PasswordFields f={f} setF={setF} />
      <button className="btn btn-primary" style={wide} disabled={busy}>{busy ? 'Saving…' : 'Save password & log in'}</button>
    </Card>
  );
}
