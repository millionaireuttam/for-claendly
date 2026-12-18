import { createContext, useContext, useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import Layout from './components/Layout.jsx';
import Auth from './pages/Auth.jsx';
import { ForgotPassword, ResetPassword } from './pages/PasswordReset.jsx';
import ConfirmEmail from './pages/ConfirmEmail.jsx';
import Scheduling from './pages/Scheduling.jsx';
import EventTypeEditor from './pages/EventTypeEditor.jsx';
import Meetings from './pages/Meetings.jsx';
import Availability from './pages/Availability.jsx';
import Contacts from './pages/Contacts.jsx';
import Workflows from './pages/Workflows.jsx';
import WorkflowBuilder from './pages/WorkflowBuilder.jsx';
import Integrations from './pages/Integrations.jsx';
import Account from './pages/Account.jsx';
import WhatsApp from './pages/WhatsApp.jsx';
import Email from './pages/Email.jsx';
import Payments from './pages/Payments.jsx';
import Landing from './public/Landing.jsx';
import BookingPage from './public/BookingPage.jsx';
import CancelBooking from './public/CancelBooking.jsx';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

function Protected({ children }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return null;
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(!!getToken());
  const [toast, setToast] = useState('');

  useEffect(() => {
    if (!getToken()) return;
    api('/me').then(setUser).catch(() => setToken(null)).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const login = (token, u) => { setToken(token); setUser(u); };
  const logout = () => { setToken(null); setUser(null); };

  return (
    <AuthCtx.Provider value={{ user, setUser, loading, login, logout }}>
      <ToastCtx.Provider value={setToast}>
        <Routes>
          <Route path="/" element={<Navigate to={user || getToken() ? '/app/scheduling' : '/login'} replace />} />
          <Route path="/login" element={<Auth mode="login" />} />
          <Route path="/signup" element={<Auth mode="signup" />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/confirm-email" element={<ConfirmEmail />} />
          <Route path="/app" element={<Navigate to="/app/scheduling" replace />} />
          <Route path="/app/scheduling" element={<Protected><Scheduling /></Protected>} />
          <Route path="/app/event-types/:id" element={<Protected><EventTypeEditor /></Protected>} />
          <Route path="/app/meetings" element={<Protected><Meetings /></Protected>} />
          <Route path="/app/availability" element={<Protected><Availability /></Protected>} />
          <Route path="/app/contacts" element={<Protected><Contacts /></Protected>} />
          <Route path="/app/workflows" element={<Protected><Workflows /></Protected>} />
          <Route path="/app/workflows/:id" element={<Protected><WorkflowBuilder /></Protected>} />
          <Route path="/app/whatsapp" element={<Protected><WhatsApp /></Protected>} />
          <Route path="/app/email" element={<Protected><Email /></Protected>} />
          <Route path="/app/payments" element={<Protected><Payments /></Protected>} />
          <Route path="/app/integrations" element={<Protected><Integrations /></Protected>} />
          <Route path="/app/account" element={<Protected><Account /></Protected>} />
          <Route path="/d/:token" element={<BookingPage key="single-use" singleUse />} />
          <Route path="/booking/:token" element={<CancelBooking />} />
          <Route path="/booking/:token/reschedule" element={<BookingPage key="reschedule" reschedule />} />
          <Route path="/:username" element={<Landing />} />
          <Route path="/:username/:slug" element={<BookingPage key="public" />} />
        </Routes>
        {toast && <div className="toast">{toast}</div>}
      </ToastCtx.Provider>
    </AuthCtx.Provider>
  );
}
