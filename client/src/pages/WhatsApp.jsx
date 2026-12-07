import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import Facebook from '../components/FacebookIcon.jsx';
import { api } from '../api.js';
import Numbers, { AccountForm } from './whatsapp/Numbers.jsx';
import Templates from './whatsapp/Templates.jsx';
import EmbeddedSignup from './whatsapp/EmbeddedSignup.jsx';
import { Profile, MessageLog, Setup } from './whatsapp/Other.jsx';
import { useToast } from '../App.jsx';

const TABS = [
  ['numbers', 'Numbers'], ['templates', 'Templates'], ['profile', 'Business profile'], ['messages', 'Message log'], ['setup', 'Setup & webhook'],
];

export default function WhatsApp() {
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some(([k]) => k === sp.get('tab')) ? sp.get('tab') : 'numbers';
  const toast = useToast();
  const [list, setList] = useState(null);
  const [acctId, setAcctId] = useState(null);
  const [apply, setApply] = useState(false);
  const [manual, setManual] = useState(false);
  const reload = () => api('/whatsapp-accounts').then(setList);
  useEffect(() => { reload(); }, []);

  const account = list?.find((a) => a.id === acctId) || list?.find((a) => a.is_default) || list?.[0];
  const needsAccount = tab === 'templates' || tab === 'profile';

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-title"><MessageCircle color="#128c4a" /> WhatsApp Business (WABA)</div>
        <button className="btn btn-primary" style={{ background: '#1877f2', borderColor: '#1877f2' }} onClick={() => setApply(true)}>
          <Facebook /> Apply for WhatsApp API
        </button>
      </div>
      <div className="tabs">
        {TABS.map(([k, l]) => (
          <button key={k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => setSp(k === 'numbers' ? {} : { tab: k })}>{l}</button>
        ))}
      </div>

      {needsAccount && list?.length > 1 && (
        <div className="row" style={{ marginBottom: 14 }}>
          <span className="muted small">Number:</span>
          <select className="select" style={{ width: 320 }} value={account?.id || ''} onChange={(e) => setAcctId(Number(e.target.value))}>
            {list.map((a) => <option key={a.id} value={a.id}>{a.label}{a.display_phone ? ` (${a.display_phone})` : ''}</option>)}
          </select>
        </div>
      )}

      {tab === 'numbers' && <Numbers list={list} reload={reload} onApply={() => setApply(true)} />}
      {tab === 'templates' && <Templates account={account} reload={reload} />}
      {tab === 'profile' && <Profile account={account} />}
      {tab === 'messages' && <MessageLog />}
      {tab === 'setup' && <Setup />}

      {apply && <EmbeddedSignup onClose={() => setApply(false)} onConnected={reload} onManual={() => { setApply(false); setManual(true); }} />}
      {manual && <AccountForm onClose={() => setManual(false)}
        onSaved={(a) => { setManual(false); reload(); toast(a.status === 'connected' ? 'WhatsApp number connected' : 'Saved — but verification failed, see the error'); }} />}
    </div>
  );
}
