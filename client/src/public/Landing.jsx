import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { CalendarDays, Users } from 'lucide-react';
import { api } from '../api.js';

export default function Landing() {
  const { username } = useParams();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api(`/public/u/${username}`).then(setData).catch((e) => setErr(e.message)); }, [username]);

  if (err) return <div className="public-wrap"><div className="landing empty"><CalendarDays /><h2>{err}</h2></div></div>;
  if (!data) return <div className="public-wrap" />;
  return (
    <div className="public-wrap">
      <div className="landing">
        <div style={{ textAlign: 'center' }}>
          <span className="avatar lg">{data.host.name[0]?.toUpperCase()}</span>
          <h2 style={{ marginTop: 12 }}>{data.host.name}</h2>
          <p className="muted" style={{ maxWidth: 520, margin: '10px auto 0', whiteSpace: 'pre-wrap' }}>
            {data.host.welcome_message || 'Welcome to my scheduling page. Please follow the instructions to add an event to my calendar.'}
          </p>
        </div>
        <div className="landing-grid">
          {data.events.map((e) => (
            <Link key={e.id} to={`/${username}/${e.slug}`} className="landing-item">
              <div style={{ fontWeight: 700, fontSize: 17 }}><span className="dot" style={{ background: e.color }} />{e.name}</div>
              <div className="muted small" style={{ marginTop: 8, paddingLeft: 32 }}>
                {e.duration} min · {e.location_label} {e.kind === 'group' && <span className="badge blue"><Users size={11} /> Group</span>}
              </div>
            </Link>
          ))}
        </div>
        {!data.events.length && <div className="empty">No events available right now.</div>}
      </div>
    </div>
  );
}
