import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Mail, MessageCircle, Plus, Trash2, Workflow as WfIcon, Activity, Copy, Zap, ChevronRight, ChevronDown } from 'lucide-react';
import { api, fmt } from '../api.js';
import { useAuth, useToast } from '../App.jsx';
import { RECIPES, ACTIONS, TRIGGERS, TRIGGER_NAMES, triggerEvents } from '../workflowTemplates.js';

const MSG_BADGE = { pending: 'blue', sent: 'green', simulated: 'amber', failed: 'red', cancelled: '', skipped: '', sending: 'blue' };
const RUN_BADGE = { scheduled: 'blue', waiting: 'blue', running: 'blue', completed: 'green', stopped: 'amber', cancelled: '', failed: 'red' };

function MiniFlow({ steps }) {
  return (
    <div className="mini-flow">
      {steps.map((s, i) => {
        const m = ACTIONS[s.type];
        if (!m) return null;
        return (
          <Fragment key={s.id || i}>
            {i > 0 && <span className="mini-arrow">→</span>}
            <span className="mini-step" title={m.label} style={{ background: `${m.color}1a`, color: m.color }}><m.icon size={13} /></span>
          </Fragment>
        );
      })}
    </div>
  );
}

function Messages() {
  const { user } = useAuth();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    const load = () => api('/workflows/activity').then(setRows);
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  if (rows && !rows.length) return <div className="empty"><Activity /><div>No messages yet. They'll appear here when workflows run.</div></div>;
  return (
    <table className="table">
      <thead><tr><th>Time</th><th>Channel</th><th>Workflow</th><th>To</th><th>Meeting</th><th>Status</th></tr></thead>
      <tbody>
        {(rows || []).map((m) => (
          <Fragment key={m.id}>
            <tr onClick={() => setOpen(open === m.id ? null : m.id)} style={{ cursor: 'pointer' }}>
              <td style={{ whiteSpace: 'nowrap' }}>{fmt(m.sent_at || m.send_at, user.timezone, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
              <td>{m.channel === 'email' ? <span className="badge blue"><Mail size={11} /> Email</span> : <span className="badge wa"><MessageCircle size={11} /> WhatsApp</span>}</td>
              <td>{m.workflow_name || <span className="muted">Deleted</span>}</td>
              <td className="small">{m.recipient_address || '—'}</td>
              <td className="small">{m.event_name} · {m.invitee_name}</td>
              <td>
                <span className={`badge ${MSG_BADGE[m.status]}`}>{m.status}</span>
                {m.delivery_status && <span className="badge green" style={{ marginLeft: 4 }}>{m.delivery_status}</span>}
              </td>
            </tr>
            {open === m.id && (m.preview || m.error) && (
              <tr><td colSpan={6} style={{ background: '#fafcff' }}>
                {m.error && <div className="error-box" style={{ marginBottom: 8 }}>{m.error}</div>}
                {m.preview && <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit', fontSize: 13 }}>{m.preview}</pre>}
              </td></tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

function Runs() {
  const { user } = useAuth();
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    const load = () => api('/workflows/runs').then(setRows);
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  const when = (d) => (d ? fmt(d, user.timezone, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
  if (rows && !rows.length) return <div className="empty"><Zap /><div>No workflow runs yet.</div></div>;
  return (
    <table className="table">
      <thead><tr><th /><th>Workflow</th><th>Trigger</th><th>Meeting</th><th>Status</th><th>Next step at</th></tr></thead>
      <tbody>
        {(rows || []).map((r) => (
          <Fragment key={r.id}>
            <tr onClick={() => setOpen(open === r.id ? null : r.id)} style={{ cursor: 'pointer' }}>
              <td style={{ width: 20 }}>{open === r.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
              <td><b>{r.workflow_name}</b></td>
              <td className="small">{TRIGGER_NAMES[r.trigger_type] || r.trigger_type}</td>
              <td className="small">{r.event_name} · {r.invitee_name}<div className="muted">{when(r.start_utc)}</div></td>
              <td><span className={`badge ${RUN_BADGE[r.status]}`}>{r.status}</span></td>
              <td className="small">{['scheduled', 'waiting'].includes(r.status) ? when(r.next_run_at) : '—'}</td>
            </tr>
            {open === r.id && (
              <tr><td colSpan={6} style={{ background: '#fafcff' }}>
                {r.log.length ? r.log.map((l, i) => (
                  <div key={i} className="row small" style={{ gap: 10, padding: '3px 0' }}>
                    <span className="muted" style={{ width: 120 }}>{when(l.at)}</span>
                    <span className={`badge ${l.ok ? 'green' : 'red'}`}>{l.step}</span>
                    <span>{l.text}</span>
                  </div>
                )) : <span className="muted small">Not started yet — will run at {when(r.next_run_at)}.</span>}
              </td></tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

export default function Workflows() {
  const [tab, setTab] = useState('workflows');
  const [sub, setSub] = useState('runs');
  const [list, setList] = useState(null);
  const [events, setEvents] = useState([]);
  useEffect(() => { api('/event-types').then(setEvents).catch(() => {}); }, []);
  const nav = useNavigate();
  const toast = useToast();
  const load = () => api('/workflows').then(setList);
  useEffect(() => { load(); }, []);

  const toggle = async (w) => {
    await api(`/workflows/${w.id}`, { method: 'PUT', body: { active: !w.active } });
    toast(w.active ? 'Workflow turned off' : 'Workflow turned on');
    load();
  };
  const duplicate = async (w) => {
    const c = await api(`/workflows/${w.id}/duplicate`, { method: 'POST' });
    toast('Workflow duplicated (turned off)');
    nav(`/app/workflows/${c.id}`);
  };
  const remove = async (w) => {
    if (!confirm(`Delete workflow "${w.name}"? Its scheduled runs will be cancelled.`)) return;
    await api(`/workflows/${w.id}`, { method: 'DELETE' });
    load();
  };

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-title">Workflows</div>
        <button className="btn btn-primary" onClick={() => nav('/app/workflows/new')}><Plus /> New workflow</button>
      </div>
      <div className="tabs">
        <button className={`tab${tab === 'workflows' ? ' active' : ''}`} onClick={() => setTab('workflows')}>My workflows</button>
        <button className={`tab${tab === 'activity' ? ' active' : ''}`} onClick={() => setTab('activity')}>Activity</button>
      </div>

      {tab === 'activity' ? (
        <div className="panel">
          <div className="row" style={{ padding: 12, borderBottom: '1px solid var(--border-soft)' }}>
            <div className="seg">
              <button className={sub === 'runs' ? 'on' : ''} onClick={() => setSub('runs')}><Zap size={14} /> Runs</button>
              <button className={sub === 'messages' ? 'on' : ''} onClick={() => setSub('messages')}><Mail size={14} /> Messages</button>
            </div>
            <span className="muted small">{sub === 'runs' ? 'Each run is one booking going through a workflow, step by step.' : 'Every email / WhatsApp message sent by workflows.'}</span>
          </div>
          {sub === 'runs' ? <Runs /> : <Messages />}
          <div className="hint" style={{ padding: '10px 16px' }}>
            <b>simulated</b> = no sender connected, so the message was rendered but not delivered. Connect senders on the <Link to="/app/whatsapp">WABA</Link> and <Link to="/app/email">Email</Link> pages.
          </div>
        </div>
      ) : (
        <>
          <div className="section-title">Start from a recipe</div>
          <div className="wf-templates">
            {RECIPES.map((r) => (
              <button key={r.key} className="wf-template" onClick={() => nav(`/app/workflows/new?recipe=${r.key}`)}>
                <MiniFlow steps={r.icons.map((type, i) => ({ id: i, type }))} />
                <b>{r.title}</b>
                <span className="muted small">{r.desc}</span>
              </button>
            ))}
            <button className="wf-template" onClick={() => nav('/app/workflows/new')} style={{ borderStyle: 'dashed' }}>
              <span className="mini-step" style={{ background: '#eef1f6' }}><Plus size={13} /></span>
              <b>Start from scratch</b>
              <span className="muted small">Pick a trigger and add actions</span>
            </button>
          </div>

          <div className="section-title">Your workflows</div>
          {list && !list.length && <div className="panel empty"><WfIcon /><div>No workflows yet.</div></div>}
          <div className="card-list">
            {(list || []).map((w) => (
              <div key={w.id} className="wf-card" style={{ opacity: w.active ? 1 : 0.7 }}>
                <div className="wf-icon email" style={{ background: '#fff4d6', color: '#b26b00' }}><Zap size={20} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Link to={`/app/workflows/${w.id}`} style={{ fontWeight: 700, fontSize: 15, color: 'var(--text)' }}>{w.name}</Link>
                  <div className="wf-triggers">
                    {w.triggers.map((t, i) => {
                      const m = TRIGGERS[t.type];
                      if (!m) return null;
                      return (
                        <span key={i} className="wf-trigger">
                          <m.icon size={12} color={m.color} /> {m.label} <span className="muted">· {triggerEvents(t, events) || 'no event chosen'}</span>
                        </span>
                      );
                    })}
                  </div>
                  <MiniFlow steps={w.steps} />
                </div>
                <div className="small" style={{ textAlign: 'right' }}>
                  <div><span className="badge green">{w.sent_count} sent</span></div>
                  <div style={{ marginTop: 4 }}><span className="badge blue">{w.pending_count} in progress</span></div>
                </div>
                <label className="switch" title={w.active ? 'On' : 'Off'}><input type="checkbox" checked={w.active} onChange={() => toggle(w)} /><span /></label>
                <Link className="btn btn-sm" to={`/app/workflows/${w.id}`}>Open builder</Link>
                <button className="icon-btn" title="Duplicate" onClick={() => duplicate(w)}><Copy size={16} /></button>
                <button className="icon-btn" title="Delete" onClick={() => remove(w)}><Trash2 size={16} /></button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
