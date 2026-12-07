import { useEffect, useState } from 'react';
import { Search, Users } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useAuth } from '../App.jsx';

export default function Contacts() {
  const { user } = useAuth();
  const [rows, setRows] = useState(null);
  const [s, setS] = useState('');
  useEffect(() => { api('/contacts').then(setRows); }, []);
  const list = (rows || []).filter((c) => `${c.name} ${c.email} ${c.phone || ''}`.toLowerCase().includes(s.toLowerCase()));
  return (
    <div className="page">
      <div className="page-head"><div className="page-title">Contacts</div></div>
      <div className="toolbar">
        <div className="search"><Search /><input className="input" placeholder="Search contacts" value={s} onChange={(e) => setS(e.target.value)} /></div>
      </div>
      <div className="panel">
        {rows && !list.length ? (
          <div className="empty"><Users /><div>Contacts appear here automatically when people book with you.</div></div>
        ) : (
          <table className="table">
            <thead><tr><th>Name</th><th>Email</th><th>WhatsApp / Phone</th><th>Meetings</th><th>Last meeting</th></tr></thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.email}>
                  <td><div className="row" style={{ gap: 10 }}><span className="avatar">{c.name[0]?.toUpperCase()}</span><b>{c.name}</b></div></td>
                  <td>{c.email}</td>
                  <td>{c.phone || <span className="muted">—</span>}</td>
                  <td>{c.confirmed}{c.meetings > c.confirmed && <span className="muted small"> ({c.meetings - c.confirmed} cancelled)</span>}</td>
                  <td className="muted">{fmt(c.last_meeting, user.timezone, { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
