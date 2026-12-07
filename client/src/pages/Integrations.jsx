import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, MessageCircle, CalendarDays, Video, ArrowRight } from 'lucide-react';
import { api } from '../api.js';

const sourceBadge = (s, n) => (s
  ? <span className="badge green">{s.source === 'platform' ? 'Platform default' : `${n} connected`}</span>
  : <span className="badge amber">Not connected</span>);

export default function Integrations() {
  const [st, setSt] = useState(null);
  useEffect(() => { api('/integrations/status').then(setSt); }, []);
  return (
    <div className="page">
      <div className="page-head"><div className="page-title">Integrations & apps</div></div>
      <div className="grid-2">
        <Link to="/app/whatsapp" className="acct-card" style={{ color: 'var(--text)', textDecoration: 'none' }}>
          <div className="acct-head">
            <div className="wf-icon whatsapp"><MessageCircle size={20} /></div>
            <div style={{ flex: 1 }}><b>WhatsApp Business (WABA)</b><div className="muted small">Send reminders on WhatsApp via Meta Cloud API</div></div>
            {st && sourceBadge(st.whatsapp, st.whatsapp_accounts)} <ArrowRight size={16} />
          </div>
        </Link>
        <Link to="/app/email" className="acct-card" style={{ color: 'var(--text)', textDecoration: 'none' }}>
          <div className="acct-head">
            <div className="wf-icon email"><Mail size={20} /></div>
            <div style={{ flex: 1 }}><b>Email (Zoho / SMTP)</b><div className="muted small">Send emails from your own mailbox</div></div>
            {st && sourceBadge(st.email, st.email_accounts)} <ArrowRight size={16} />
          </div>
        </Link>
        <div className="acct-card" style={{ opacity: 0.6 }}>
          <div className="acct-head"><div className="wf-icon email"><CalendarDays size={20} /></div>
            <div style={{ flex: 1 }}><b>Google Calendar</b><div className="muted small">Check conflicts & add events</div></div><span className="badge">Coming soon</span></div>
        </div>
        <div className="acct-card" style={{ opacity: 0.6 }}>
          <div className="acct-head"><div className="wf-icon email"><Video size={20} /></div>
            <div style={{ flex: 1 }}><b>Zoom</b><div className="muted small">Auto-create meeting links</div></div><span className="badge">Coming soon</span></div>
        </div>
      </div>
    </div>
  );
}
