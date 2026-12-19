import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MailCheck, MailX } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../App.jsx';

const wide = { width: '100%', justifyContent: 'center', padding: 12 };

/** Opened from the sign-up email: /confirm-email?token=… */
export default function ConfirmEmail() {
  const { user, setUser } = useAuth();
  const [sp] = useSearchParams();
  const [state, setState] = useState(null);           // { ok, email } | { error }
  const once = useRef(false);

  useEffect(() => {
    if (once.current) return;                         // React dev mode runs effects twice
    once.current = true;
    api('/auth/confirm-email', { method: 'POST', body: { token: sp.get('token') || '' } })
      .then((r) => setState(r))
      .catch((e) => setState({ error: e.message }));
  }, [sp]);

  // logged in as the same person in this browser: drop the reminder right away
  useEffect(() => {
    if (state?.ok && user && user.id === state.user_id) setUser({ ...user, email_confirmed: true });
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  const next = user ? '/app/scheduling' : '/login';
  return (
    <div className="auth-wrap">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <div className="brand" style={{ padding: 0, justifyContent: 'center' }}><div className="brand-logo" /> Slotly</div>
        {!state ? (
          <p className="muted">Confirming your email…</p>
        ) : state.ok ? (
          <>
            <MailCheck size={40} style={{ color: 'var(--blue)', marginTop: 8 }} />
            <h1>Email confirmed</h1>
            <p className="muted" style={{ marginTop: 0, marginBottom: 18 }}>Thanks! {state.email} is confirmed.{user ? '' : ' You can log in now.'}</p>
            <Link to={next} className="btn btn-primary" style={wide}>{user ? 'Go to Slotly' : 'Log in'}</Link>
          </>
        ) : (
          <>
            <MailX size={40} style={{ color: 'var(--danger, #c0392b)', marginTop: 8 }} />
            <h1>This link no longer works</h1>
            <div className="error-box" style={{ textAlign: 'left' }}>{state.error}</div>
            <Link to={next} className="btn btn-primary" style={wide}>{user ? 'Go to Slotly' : 'Log in'}</Link>
          </>
        )}
      </div>
    </div>
  );
}
