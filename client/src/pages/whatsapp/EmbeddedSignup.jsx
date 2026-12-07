import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, X, AlertTriangle, Loader2 } from 'lucide-react';
import Facebook from '../../components/FacebookIcon.jsx';
import { api } from '../../api.js';

/* Meta WhatsApp "Embedded Signup": a Facebook popup where the business
 * logs in, creates/picks a Business Manager + WhatsApp Business Account,
 * adds & verifies a phone number, and grants our app access. */

function loadFbSdk(appId, version) {
  return new Promise((resolve, reject) => {
    if (window.FB) { window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version }); return resolve(window.FB); }
    window.fbAsyncInit = () => { window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version }); resolve(window.FB); };
    const s = document.createElement('script');
    s.src = 'https://connect.facebook.net/en_US/sdk.js';
    s.async = true; s.defer = true; s.crossOrigin = 'anonymous';
    s.onerror = () => reject(new Error('Could not load the Facebook SDK. Disable ad/tracker blockers for this site and try again.'));
    document.body.appendChild(s);
  });
}

const isFacebookOrigin = (origin) => { try { return /(^|\.)facebook\.com$/.test(new URL(origin).hostname); } catch { return false; } };

export default function EmbeddedSignup({ onClose, onConnected, onManual }) {
  const [cfg, setCfg] = useState(null);
  const [pin, setPin] = useState('');
  const [label, setLabel] = useState('');
  const [phase, setPhase] = useState('intro'); // intro | popup | saving | done | error
  const [msg, setMsg] = useState('');
  const [notes, setNotes] = useState([]);
  const session = useRef(null);

  useEffect(() => { api('/whatsapp/embedded-config').then(setCfg).catch((e) => setCfg({ enabled: false, error: e.message })); }, []);

  useEffect(() => {
    const onMessage = (event) => {
      if (!isFacebookOrigin(event.origin)) return;
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;
        if (data.event === 'FINISH' || data.event === 'FINISH_ONLY_WABA') session.current = data.data;
        else if (data.event === 'CANCEL') session.current = { cancelled: true, step: data.data?.current_step };
        else if (data.event === 'ERROR') session.current = { error: data.data?.error_message };
      } catch { /* not ours */ }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const start = async () => {
    setMsg(''); setPhase('popup'); session.current = null;
    try {
      const FB = await loadFbSdk(cfg.appId, cfg.apiVersion);
      FB.login(async (response) => {
        const code = response?.authResponse?.code;
        // the session-info message can arrive just after the login callback
        for (let i = 0; i < 20 && !session.current; i++) await new Promise((r) => setTimeout(r, 150));
        const s = session.current || {};
        if (!code || s.cancelled) {
          setPhase('error');
          setMsg(s.cancelled ? `Signup was closed before finishing${s.step ? ` (at step "${s.step}")` : ''}.` : s.error || 'Signup was cancelled or not authorized.');
          return;
        }
        setPhase('saving');
        try {
          const r = await api('/whatsapp/embedded-signup', {
            method: 'POST', body: { code, waba_id: s.waba_id, phone_number_id: s.phone_number_id, pin: pin || undefined, label: label || undefined },
          });
          setNotes(r.notes || []);
          setPhase('done');
          onConnected?.();
        } catch (e) { setPhase('error'); setMsg(e.message); }
      }, {
        config_id: cfg.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, featureType: '', sessionInfoVersion: '3' },
      });
    } catch (e) { setPhase('error'); setMsg(e.message); }
  };

  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && phase !== 'saving' && onClose()}>
      <div className="modal" style={{ width: 600 }}>
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="picker-icon" style={{ background: '#e7f0ff', color: '#1877f2' }}><Facebook size={18} /></span>
          <h2 style={{ flex: 1 }}>Apply for WhatsApp Business API</h2>
          <button className="icon-btn" onClick={onClose} disabled={phase === 'saving'}><X size={18} /></button>
        </div>

        {!cfg && <div className="muted"><Loader2 className="spin" size={16} /> Loading…</div>}

        {cfg && !cfg.enabled && (
          <>
            <div className="warn-box">
              <b>Embedded Signup isn't switched on for this Slotly server yet.</b> The platform owner needs to add these settings to the <code>.env</code> file:
              <div style={{ marginTop: 6, fontFamily: 'monospace' }}>{(cfg.missing || []).join(', ')}</div>
            </div>
            <ol className="steps">
              <li>Create a <b>Business</b> app at <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">developers.facebook.com</a>, add <b>WhatsApp</b>, and complete <b>Tech Provider</b> onboarding (business verification + app review for <code>whatsapp_business_management</code> and <code>whatsapp_business_messaging</code>).</li>
              <li>Add <b>Facebook Login for Business</b> → Configurations → create one using the <b>WhatsApp Embedded Signup</b> variation. Copy its <b>Configuration ID</b>.</li>
              <li>Under Facebook Login settings, add this site to <b>Allowed domains</b> and <b>Valid OAuth redirect URIs</b> (production needs HTTPS).</li>
              <li>Put <code>META_APP_ID</code>, <code>META_APP_SECRET</code> and <code>META_CONFIG_ID</code> in <code>.env</code> and restart (run <code>scripts\update-app.cmd</code>).</li>
            </ol>
            <div className="row"><div className="spacer" /><button className="btn" onClick={onManual}>Connect existing credentials instead</button></div>
          </>
        )}

        {cfg?.enabled && phase === 'intro' && (
          <>
            <p className="muted" style={{ marginTop: 0 }}>A Meta popup will guide you through:</p>
            <ol className="steps">
              <li>Logging in with Facebook and choosing (or creating) your <b>Business Manager</b>.</li>
              <li>Creating or selecting a <b>WhatsApp Business Account</b> and display name.</li>
              <li>Adding a phone number that is <b>not</b> already on the WhatsApp app, and verifying it by SMS/call.</li>
              <li>Granting Slotly permission to send messages and manage templates for you.</li>
            </ol>
            <div className="grid-2">
              <div className="field"><label className="label">Name in Slotly (optional)</label><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Clinic WhatsApp" /></div>
              <div className="field"><label className="label">6-digit PIN for the number</label>
                <input className="input" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="choose one, e.g. 482913" />
                <div className="hint">Sets two-step verification and registers the number for the Cloud API. Keep it safe.</div>
              </div>
            </div>
            <div className="info-box">After approval you'll still need Meta-approved <b>message templates</b> for reminders — create them in the Templates tab.</div>
            <div className="row">
              <button className="btn btn-ghost" onClick={onManual}>I already have credentials</button>
              <div className="spacer" />
              <button className="btn btn-primary" onClick={start} disabled={pin && pin.length !== 6} style={{ background: '#1877f2', borderColor: '#1877f2' }}>
                <Facebook /> Continue with Facebook
              </button>
            </div>
          </>
        )}

        {phase === 'popup' && <div className="info-box"><Loader2 size={14} className="spin" /> Complete the steps in the Facebook popup… (allow popups for this site if nothing opened)</div>}
        {phase === 'saving' && <div className="info-box"><Loader2 size={14} className="spin" /> Connecting your number — exchanging tokens, subscribing webhooks and registering the number…</div>}
        {phase === 'done' && (
          <div className="confirm-box" style={{ padding: 20 }}>
            <div className="check"><CheckCircle2 size={28} /></div>
            <h2>WhatsApp number connected</h2>
            {notes.length > 0 && <div className="warn-box" style={{ textAlign: 'left' }}>{notes.map((n) => <div key={n}>{n}</div>)}</div>}
            <button className="btn btn-primary" onClick={onClose}>Done</button>
          </div>
        )}
        {phase === 'error' && (
          <>
            <div className="error-box"><AlertTriangle size={14} /> {msg}</div>
            <div className="row"><div className="spacer" /><button className="btn" onClick={onClose}>Close</button><button className="btn btn-primary" onClick={() => setPhase('intro')}>Try again</button></div>
          </>
        )}
      </div>
    </div>
  );
}
