const byId = (id) => document.getElementById(id);
const statusText = (text) => { byId('pushStatus').textContent = text; };
const bridge = window.HaruzimAndroid;
let sequence = 0, state, currentToken, busy = false;
const pending = new Map();
if (bridge) bridge.onmessage = ({data}) => {
  let message;
  try { message = JSON.parse(data); } catch { return; }
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id); clearTimeout(entry.timer);
  if (message.error) entry.reject(new Error(message.error));
  else entry.resolve(message.value);
};
function native(type,value) {
  if (!bridge) return Promise.reject(new Error('עדכנו את Android System WebView כדי להשתמש בהתראות.'));
  return new Promise((resolve,reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('לא התקבלה תשובה. נסו שוב.')); }, 45_000);
    pending.set(id,{resolve,reject,timer});
    bridge.postMessage(JSON.stringify({id,type,value}));
  });
}
function render(text, allowed = true) {
  const configured = state?.configured;
  const enabled = configured && state.enabled;
  byId('pushSettings').hidden = !state;
  byId('pushEnable').hidden = !configured || (enabled && allowed);
  byId('pushTest').hidden = !enabled || !allowed;
  byId('pushDisable').hidden = !enabled;
  byId('pushSettingsLink').hidden = !configured || allowed;
  statusText(text || (!configured ? 'התראות האפליקציה עדיין לא הוגדרו.' : !allowed
    ? 'כדי לקבל התראות, יש לאפשר אותן בהגדרות Android.' : enabled
      ? 'התראות על הזמנות חדשות פעילות במכשיר הזה.' : 'אפשר לקבל התראות מניהול חרוזים גם כשהאפליקציה סגורה.'));
}
async function withButtons(action) {
  if (!state || busy) return;
  const active = state; busy = true;
  for (const key of ['pushEnable','pushTest','pushDisable','pushSettingsLink']) byId(key).disabled = true;
  try { await action(active); }
  catch (error) { if (state === active) statusText(error.message || 'לא הצלחנו לעדכן את ההתראות. נסו שוב.'); }
  finally {
    busy = false;
    for (const key of ['pushEnable','pushTest','pushDisable','pushSettingsLink']) byId(key).disabled = false;
  }
}
async function register(active,type) {
  const token = await native(type);
  if (active !== state) return false;
  if (token !== currentToken || !active.enabled) {
    const result = await active.api('/admin/native-push',{method:'PUT',body:{token}});
    if (active !== state) return false;
    await native('bind',result.audience);
    if (active !== state) return false;
    currentToken = token;
  }
  active.enabled = true;
  return true;
}
window.haruzimMobileReady = (session,api) => {
  state = { configured: session?.nativePushAvailable === true, enabled: session?.nativePushEnabled === true, optedIn: session?.nativePushOptedIn === true || session?.nativePushEnabled === true, api };
  currentToken = undefined;
  render();
  if (!state.configured || !state.optedIn) void native('clear').catch(() => {});
  void resume();
};
window.haruzimAndroidReset = () => {
  state = undefined; currentToken = undefined;
  dismissOrder(); currentScreen = ''; document.body.removeAttribute('data-android-pane');
  render(''); void native('clear').catch(() => {});
};
window.haruzimOpenOrder = (orderId) => {
  if (!/^[a-f0-9]{24}$/i.test(orderId || '')) return;
  pendingOrder = orderId;
  if (token) void loadOrders();
};
async function resume() {
  if (!state?.configured) return;
  return withButtons(async (active) => {
    const permission = await native('status');
    if (state !== active) return;
    if (permission === 'allowed' && active.optedIn && !(await register(active,'token'))) return;
    if (state === active) render(undefined,permission === 'allowed');
  });
}
window.haruzimAndroidResume = resume;
byId('pushEnable').addEventListener('click', () => withButtons(async (active) => {
  if (!await register(active,'enable')) return;
  active.optedIn = true; render();
}));
byId('pushDisable').addEventListener('click', () => withButtons(async (active) => {
  await active.api('/admin/native-push',{ method:'DELETE' });
  if (state !== active) return;
  await native('clear'); active.enabled = false; active.optedIn = false; currentToken = undefined;
  render('התראות האפליקציה כובו במכשיר הזה.', (await native('status')) === 'allowed');
}));
byId('pushTest').addEventListener('click', () => withButtons(async (active) => {
  if (!await register(active,'token')) return;
  await active.api('/admin/native-push/test',{ method:'POST',body:{} });
  if (state === active) statusText('שירות ההתראות קיבל את הבדיקה. בדקו שהיא מופיעה בשם "ניהול חרוזים".');
}));
byId('pushSettingsLink').addEventListener('click', () => withButtons(() => native('settings')));

// Android navigation is screen-aware: detail -> list, secondary -> origin,
// primary -> dashboard. The native Activity handles the root Back action.
let focusId = '', orderListScroll = 0, currentScreen = '', secondaryOrigin = 'dashboard';
const secondary = new Set(['connection','managers']);
const orderToolbar = byId('androidOrderToolbar');
function dismissOrder(restore = false) {
  if (!focusId) return false;
  const order = [...document.querySelectorAll('.order.open')].find(row => row.dataset.orderId === focusId);
  order?.classList.remove('open');
  const toggle = order?.querySelector('.toggle');
  if (toggle) { toggle.setAttribute('aria-expanded','false'); toggle.textContent='פרטי הזמנה ▾'; }
  focusId = '';
  orderToolbar.hidden = true;
  document.body.classList.remove('android-order-open');
  if (restore) requestAnimationFrame(()=>window.scrollTo(0, orderListScroll));
  return true;
}
window.haruzimOrderToggled = (id, open) => {
  if (!open || !/^[a-f0-9]{24}$/i.test(id || '')) return;
  orderListScroll = window.scrollY;
  focusId = id;
  for (const row of document.querySelectorAll('.order.open')) if (row.dataset.orderId !== id) row.classList.remove('open');
  byId('androidOrderTitle').textContent = `הזמנה מס׳ ${id.slice(-8)}`;
  orderToolbar.hidden = false;
  document.body.classList.add('android-order-open');
  void native('readOrder',id).catch(()=>{});
  window.scrollTo(0,0);
};
byId('androidCloseOrder').addEventListener('click',()=>dismissOrder(true));
window.addEventListener('manager-pane-change', ({detail}) => {
  if (currentScreen !== detail) {
    dismissOrder();
    if (secondary.has(detail) && !secondary.has(currentScreen)) secondaryOrigin = currentScreen || 'dashboard';
    currentScreen = detail;
    const pane = [...document.querySelectorAll('[data-pane]')].find(el => el.dataset.pane === detail);
    if (pane?.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      pane.animate([{opacity:.72,translate:'0 5px'},{opacity:1,translate:'0 0'}],{duration:150,easing:'ease-out'});
  }
  document.body.dataset.androidPane = detail;
});
window.haruzimAndroidBack = () => {
  if (dismissOrder(true)) return true;
  if (!byId('navSheet').hidden) { closeNav(); return true; }
  const overlay = document.querySelector('.credit-dialog, dialog[open]');
  if (overlay) {
    const close = [...overlay.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='סגירה' || b.textContent.trim()==='ביטול');
    if (close && !close.disabled) close.click();
    return true;
  }
  if (currentScreen==='inventory' && !byId('productEditor').hidden) {
    if (productBusy || imageProcessing) return true;
    if (![...byId('prodForm').querySelectorAll('input[type=text], input[type=number], textarea')].some(el=>el.value) || confirm('לסגור את טופס המוצר בלי לשמור?')) {
      resetProductEditor(); setProductEditorVisible(false);
    }
    return true;
  }
  if (!token || currentScreen==='dashboard' || !currentScreen) return false;
  selectPane(secondary.has(currentScreen) ? secondaryOrigin : 'dashboard');
  return true;
};
window.haruzimAndroidOrders = () => { if (token) selectPane('orders'); else pendingOrderList = true; };
let pendingOrderList = new URL(location.href).searchParams.get('screen') === 'orders';
window.addEventListener('manager-pane-change',()=> {
  if (pendingOrderList && token) { pendingOrderList=false; selectPane('orders'); }
});
window.haruzimAndroidUpdateReady = () => { byId('nativeUpdate').hidden = false; };
byId('nativeUpdate').addEventListener('click',()=>void native('downloadUpdate').catch(()=>{}));
