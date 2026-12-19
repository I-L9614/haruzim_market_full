import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import CreditAccounts, { CreditDecision } from './CreditAccounts';
import './mobile-credit.css';
const apiBase = 'https://haruzim-api.haruzim-probe.workers.dev/api';
function Widget() {
  const [auth, setAuth] = useState({ token: window.haruzimCreditAuth?.token || '', disabled: window.haruzimCreditAuth?.disabled || false });
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const [revision, setRevision] = useState(0);
  const [decision, setDecision] = useState(null);
  useEffect(() => {
    if (!auth.token) { setOpen(false); setVisited(false); setDecision(previous => { previous?.resolve(null); return null; }); }
  }, [auth.token]);
  useEffect(() => {
    const update = e => setAuth(e.detail);
    window.addEventListener('manager-credit-auth', update);
    const refresh = () => setRevision(v => v + 1);
    const navigation = event => { const active = event.detail === 'credit'; setOpen(active); if (active) setVisited(true); };
    window.addEventListener('manager-credit-refresh', refresh);
    window.addEventListener('manager-pane-change', navigation);
    navigation({ detail: window.haruzimManagerPane });
    window.creditDeliveryDecision = order => new Promise(resolve => setDecision({ order, resolve }));
    return () => { window.removeEventListener('manager-credit-auth', update); window.removeEventListener('manager-credit-refresh', refresh); window.removeEventListener('manager-pane-change', navigation); delete window.creditDeliveryDecision; };
  }, []);
  return <>{auth.token && visited && <div hidden={!open}><CreditAccounts apiBase={apiBase} token={auth.token} disabled={auth.disabled} revision={revision} /></div>}{decision && <CreditDecision order={decision.order} onCancel={() => {decision.resolve(null); setDecision(null);}} onSave={value => {decision.resolve(value); setDecision(null);}} />}</>;
}
createRoot(document.getElementById('creditWidget')).render(<Widget />);
