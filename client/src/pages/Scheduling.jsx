import { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search, Filter, ExternalLink, MoreVertical, Link2, Copy, Pencil, Trash2, Power, HelpCircle, Ticket, BarChart3, ChevronDown } from 'lucide-react';
import { api, locationLabel, summarizeAvailability } from '../api.js';
import { useAuth, useToast } from '../App.jsx';
import { CreateMenu, useClickOutside } from '../components/Layout.jsx';

const origin = () => window.location.origin;

function copy(text, toast, msg = 'Link copied') {
  navigator.clipboard?.writeText(text).then(() => toast(msg), () => toast(text));
}

function CardMenu({ et, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(useCallback(() => setOpen(false), []));
  const nav = useNavigate();
  const toast = useToast();
  const act = async (fn) => { setOpen(false); await fn(); onChange(); };
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label="More"><MoreVertical size={18} /></button>
      {open && (
        <div className="menu">
          <button onClick={() => nav(`/app/event-types/${et.id}`)}><Pencil /> Edit</button>
          <button onClick={() => act(async () => {
            const { token } = await api(`/event-types/${et.id}/single-use-links`, { method: 'POST' });
            copy(`${origin()}/d/${token}`, toast, 'Single-use link created & copied');
          })}><Ticket /> Create single-use link</button>
          <button onClick={() => act(async () => { await api(`/event-types/${et.id}/duplicate`, { method: 'POST' }); toast('Event duplicated'); })}><Copy /> Duplicate</button>
          <button onClick={() => act(async () => { await api(`/event-types/${et.id}`, { method: 'PUT', body: { active: !et.active } }); })}>
            <Power /> Turn {et.active ? 'off' : 'on'}
          </button>
          <button className="danger" onClick={() => act(async () => {
            if (confirm(`Delete "${et.name}"? Its bookings will be removed too.`)) await api(`/event-types/${et.id}`, { method: 'DELETE' });
          })}><Trash2 /> Delete</button>
        </div>
      )}
    </div>
  );
}

function EventTypes({ user }) {
  const [events, setEvents] = useState(null);
  const [rules, setRules] = useState([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const toast = useToast();
  const load = () => {
    api('/event-types').then(setEvents);
    api('/availability').then((a) => setRules(a.rules));
  };
  useEffect(load, []);

  const list = (events || []).filter((e) =>
    e.name.toLowerCase().includes(search.toLowerCase()) &&
    (filter === 'all' || (filter === 'active' ? e.active : filter === 'inactive' ? !e.active : e.kind === filter)));

  return (
    <>
      <div className="toolbar">
        <select className="pill-select"><option>My Slotly</option></select>
        <div className="search">
          <Search />
          <input className="input" placeholder="Search event types" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="row" style={{ gap: 6 }}>
          <Filter size={16} className="muted" />
          <select className="pill-select" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">Filter: All</option>
            <option value="active">Active</option>
            <option value="inactive">Turned off</option>
            <option value="one_on_one">One-on-one</option>
            <option value="group">Group</option>
          </select>
        </div>
      </div>

      <div className="owner-row">
        <div className="row" style={{ gap: 10 }}>
          <span className="avatar">{user.name[0]?.toUpperCase()}</span>
          <b>{user.name}</b>
        </div>
        <div className="row">
          <a href={`/${user.username}`} target="_blank" rel="noreferrer" className="row" style={{ gap: 6, fontWeight: 600 }}>
            <ExternalLink size={16} /> View landing page
          </a>
        </div>
      </div>

      {events && list.length === 0 && (
        <div className="panel empty"><Link2 /><div>No event types found.</div></div>
      )}

      <div className="card-list">
        {list.map((et) => (
          <div key={et.id} className={`event-card${et.active ? '' : ' inactive'}`} style={{ '--c': et.color }}>
            <input type="checkbox" className="checkbox" aria-label="Select" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <Link to={`/app/event-types/${et.id}`} className="title" style={{ display: 'inline-block' }}>{et.name}</Link>
              <div className="meta">
                {et.duration} min • {locationLabel(et.location_type)} • {et.kind === 'group' ? `Group (up to ${et.max_invitees})` : 'One-on-One'}
                {!et.active && <> • <span className="badge">Off</span></>}
              </div>
              <div className="meta">{et.availability_mode === 'custom' ? <>Custom: {summarizeAvailability(et.weekly_hours)}</> : summarizeAvailability(rules)}{et.date_overrides?.length ? ` • ${et.date_overrides.length} date override(s)` : ''}{et.upcoming_count ? ` • ${et.upcoming_count} upcoming` : ''}</div>
            </div>
            <button className="btn btn-sm" onClick={() => copy(`${origin()}/${user.username}/${et.slug}`, toast)}>
              <Link2 /> Copy link
            </button>
            <CardMenu et={et} onChange={load} />
          </div>
        ))}
      </div>
    </>
  );
}

function SingleUseLinks() {
  const [links, setLinks] = useState(null);
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState('');
  const toast = useToast();
  const load = () => api('/single-use-links').then(setLinks);
  useEffect(() => {
    load();
    api('/event-types').then((e) => { setEvents(e); setEventId(e[0]?.id || ''); });
  }, []);
  const create = async () => {
    const { token } = await api(`/event-types/${eventId}/single-use-links`, { method: 'POST' });
    copy(`${origin()}/d/${token}`, toast, 'Single-use link created & copied');
    load();
  };
  return (
    <>
      <div className="info-box">Single-use links can be booked only once — great for sharing a private slot with one specific person.</div>
      <div className="toolbar">
        <select className="select" style={{ width: 300 }} value={eventId} onChange={(e) => setEventId(e.target.value)}>
          {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        <button className="btn btn-primary" disabled={!eventId} onClick={create}><Ticket /> Create single-use link</button>
      </div>
      <div className="panel">
        {links?.length ? (
          <table className="table">
            <thead><tr><th>Event</th><th>Link</th><th>Status</th><th /></tr></thead>
            <tbody>
              {links.map((l) => (
                <tr key={l.id}>
                  <td><span className="dot" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 5, background: l.color, marginRight: 8 }} />{l.event_name}</td>
                  <td className="muted small">{origin()}/d/{l.token}</td>
                  <td>{l.booking_id ? <span className="badge">Used{l.invitee_name ? ` by ${l.invitee_name}` : ''}</span> : <span className="badge green">Available</span>}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {!l.booking_id && <button className="btn btn-sm" onClick={() => copy(`${origin()}/d/${l.token}`, toast)}><Link2 /> Copy</button>}{' '}
                    <button className="icon-btn" onClick={async () => { await api(`/single-use-links/${l.id}`, { method: 'DELETE' }); load(); }}><Trash2 size={16} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty"><Ticket /><div>No single-use links yet.</div></div>
        )}
      </div>
    </>
  );
}

export default function Scheduling() {
  const { user } = useAuth();
  const [tab, setTab] = useState('events');
  return (
    <div className="page">
      <div className="page-head">
        <div className="page-title">Scheduling <HelpCircle className="help" /></div>
        <CreateMenu className="btn btn-primary" label={<>Create <ChevronDown size={16} /></>} />
      </div>
      <div className="tabs">
        <button className={`tab${tab === 'events' ? ' active' : ''}`} onClick={() => setTab('events')}>Event types</button>
        <button className={`tab${tab === 'single' ? ' active' : ''}`} onClick={() => setTab('single')}>Single-use links</button>
        <button className={`tab${tab === 'polls' ? ' active' : ''}`} onClick={() => setTab('polls')}>Meeting polls</button>
      </div>
      {tab === 'events' && <EventTypes user={user} />}
      {tab === 'single' && <SingleUseLinks />}
      {tab === 'polls' && (
        <div className="panel empty"><BarChart3 /><div><b>Meeting polls</b></div><div className="small">Coming soon — let invitees vote on the best time for a group.</div></div>
      )}
    </div>
  );
}
