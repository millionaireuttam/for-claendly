import { useState, useRef, useEffect } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { Link2, CalendarDays, Clock, Users, Workflow, Blocks, Plus, UserCircle, LogOut, MessageCircle, Mail, Menu, X, CreditCard } from 'lucide-react';
import { useAuth } from '../App.jsx';

const NAV = [
  { to: '/app/scheduling', label: 'Scheduling', icon: Link2 },
  { to: '/app/meetings', label: 'Meetings', icon: CalendarDays },
  { to: '/app/availability', label: 'Availability', icon: Clock },
  { to: '/app/contacts', label: 'Contacts', icon: Users },
  { to: '/app/whatsapp', label: 'WABA', icon: MessageCircle },
  { to: '/app/email', label: 'Email', icon: Mail },
  { to: '/app/payments', label: 'Payments', icon: CreditCard },
  { to: '/app/workflows', label: 'Workflows', icon: Workflow },
  { to: '/app/integrations', label: 'Integrations & apps', icon: Blocks },
];

export function useClickOutside(onClose) {
  const ref = useRef(null);
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && onClose();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onClose]);
  return ref;
}

export function CreateMenu({ className = 'create-btn', label = 'Create', align }) {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const ref = useClickOutside(() => setOpen(false));
  const go = (path) => { setOpen(false); nav(path); };
  return (
    <div className="menu-wrap" ref={ref}>
      <button className={className} onClick={() => setOpen((o) => !o)}>
        <Plus size={16} /> {label}
      </button>
      {open && (
        <div className="menu create-menu" style={align === 'left' ? { left: 0, right: 'auto' } : undefined}>
          <button onClick={() => go('/app/event-types/new?kind=one_on_one')}>
            <b>One-on-one</b><span>1 host → 1 invitee. Good for coaching, calls, consultations</span>
          </button>
          <button onClick={() => go('/app/event-types/new?kind=group')}>
            <b>Group</b><span>1 host → multiple invitees. Good for webinars, classes, workshops</span>
          </button>
          <button onClick={() => go('/app/workflows/new')}>
            <b>Workflow</b><span>Automated email & WhatsApp reminders before/after sessions</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default function Layout({ children }) {
  const { logout } = useAuth();
  const nav = useNavigate();
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [pathname, search]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open]);
  return (
    <div className={`shell${open ? ' nav-open' : ''}`}>
      <header className="mobile-bar">
        <button className="hamburger" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}><Menu size={22} /></button>
        <div className="brand"><div className="brand-logo" /> Slotly</div>
      </header>
      <div className="nav-backdrop" onClick={() => setOpen(false)} />
      <aside className="sidebar">
        <div className="sidebar-head">
          <div className="brand"><div className="brand-logo" /> Slotly</div>
          <button className="hamburger sidebar-close" aria-label="Close menu" onClick={() => setOpen(false)}><X size={20} /></button>
        </div>
        <CreateMenu align="left" />
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
            <Icon /> {label}
          </NavLink>
        ))}
        <div className="sidebar-bottom">
          <NavLink to="/app/account" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
            <UserCircle /> Account
          </NavLink>
          <button className="nav-item" style={{ border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left' }}
            onClick={() => { logout(); nav('/login'); }}>
            <LogOut /> Log out
          </button>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
