import { useState, useRef, useEffect, useCallback } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { Link2, CalendarDays, Clock, Users, Workflow, Blocks, Plus, UserCircle, LogOut, MessageCircle, Mail, Menu, X, CreditCard, ExternalLink, Copy, ChevronDown } from 'lucide-react';
import { useAuth, useToast } from '../App.jsx';
import { api } from '../api.js';

/** Reminder shown until a new user clicks the link in their sign-up email. */
function ConfirmEmailNotice({ className }) {
  const { user } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  if (user?.email_confirmed !== false) return null;
  const resend = async () => {
    setBusy(true);
    try { const r = await api('/me/confirm-email', { method: 'POST' }); setSent(true); toast(r.message || 'Link sent'); }
    catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return (
    <div className={`confirm-notice ${className || ''}`} role="status">
      <Mail size={15} aria-hidden="true" />
      <span>Please confirm your email: we sent a link to <b>{user.email}</b>.</span>
      <button type="button" className="link-btn" onClick={resend} disabled={busy || sent}>{sent ? 'Sent' : busy ? 'Sending…' : 'Resend'}</button>
    </div>
  );
}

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

const initials = (name, email) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length) return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  return String(email || '?')[0].toUpperCase();
};

/** Round profile button (initials) with a menu: account, booking page, log out. */
export function ProfileMenu({ compact = false }) {
  const { user, logout } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(useCallback(() => setOpen(false), []));
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  if (!user) return null;
  const page = `${window.location.origin}/${user.username}`;
  const go = (path) => { setOpen(false); nav(path); };
  const copy = async () => {
    setOpen(false);
    try { await navigator.clipboard.writeText(page); toast('Booking link copied'); } catch { toast(page); }
  };
  return (
    <div className="menu-wrap profile" ref={ref}>
      <button className="profile-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
        aria-label={`Profile menu for ${user.name || user.email}`} title={user.name || user.email}>
        <span className="avatar">{initials(user.name, user.email)}</span>
        {!compact && <ChevronDown size={15} className="profile-caret" />}
      </button>
      {open && (
        <div className="menu profile-menu" role="menu">
          <div className="profile-head">
            <span className="avatar lg">{initials(user.name, user.email)}</span>
            <div style={{ minWidth: 0 }}>
              <b>{user.name || 'Your account'}</b>
              <span>{user.email}</span>
            </div>
          </div>
          <button role="menuitem" onClick={() => go('/app/account')}><UserCircle /> Account settings</button>
          <a role="menuitem" href={`/${user.username}`} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}><ExternalLink /> View booking page</a>
          <button role="menuitem" onClick={copy}><Copy /> Copy booking link</button>
          <div className="menu-sep" />
          <button role="menuitem" className="danger" onClick={() => { setOpen(false); logout(); nav('/login'); }}><LogOut /> Log out</button>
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
        <div className="spacer" />
        <ProfileMenu compact />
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
      <main className="main">
        <div className="topbar"><ConfirmEmailNotice /><ProfileMenu /></div>
        <ConfirmEmailNotice className="mobile-only" />
        {children}
      </main>
    </div>
  );
}
