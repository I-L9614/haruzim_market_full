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
  void showVersion();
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

// Version and in-app updates. The app reads the published version metadata, downloads the
// release APK into the app itself, and hands it to Android's own install screen. No browser
// and no download link to send; the install keeps the account and the store data.
const update = { url: '', busy: false };
const updateText = (text) => { const el = byId('androidUpdateStatus'); if (el) el.textContent = text; };
const updateButtons = () => {
  if (!byId('androidUpdateCheck') || !byId('androidUpdateInstall')) return;
  byId('androidUpdateCheck').disabled = update.busy;
  byId('androidUpdateInstall').hidden = !update.url;
  byId('androidUpdateInstall').disabled = update.busy;
};
window.haruzimAndroidUpdateState = (state, detail) => {
  if (state === 'checking') updateText('בודק עדכונים…');
  else if (state === 'available') { update.busy = false; updateText('יש גרסה חדשה' + (detail ? ' ' + detail : '') + '. אפשר להוריד ולהתקין מכאן.'); }
  else if (state === 'current') { update.busy = false; update.url = ''; updateText('האפליקציה מעודכנת. אין גרסה חדשה כרגע.'); }
  else if (state === 'unreachable') { update.busy = false; updateText('לא הצלחנו לבדוק עדכונים. בדקו חיבור ונסו שוב.'); }
  else if (state === 'downloading') { update.busy = true; updateText(detail && detail !== '0' ? 'מוריד את העדכון… ' + detail + '%' : 'מוריד את העדכון…'); }
  else if (state === 'installing') { update.busy = true; updateText('ההורדה הסתיימה. אשרו את ההתקנה במסך של אנדרואיד. הנתונים וההתחברות נשמרים.'); }
  else if (state === 'permission') { update.busy = true; updateText('כדי להתקין, אשרו ל"ניהול חרוזים" להתקין אפליקציות, חזרו לאפליקציה ולחצו שוב על "הורדה והתקנה".'); }
  else if (state === 'error') { update.busy = false; updateText(detail || 'העדכון לא הצליח. נסו שוב.'); }
  updateButtons();
};
window.haruzimAndroidUpdateReady = (url) => {
  if (typeof url !== 'string' || !url) return;
  update.url = url; update.busy = false;
  byId('nativeUpdate').hidden = false;
  updateText('יש גרסה חדשה של האפליקציה. אפשר להוריד ולהתקין מכאן.');
  updateButtons();
};
async function showVersion() {
  const card = byId('androidUpdate');
  if (card) card.hidden = false;
  if (byId('androidUpdateStatus') && !byId('androidUpdateStatus').textContent) updateText('אפשר לבדוק ידנית בכל רגע אם יש גרסה חדשה.');
  try { const version = JSON.parse(await native('version')); byId('androidUpdateVersion').textContent = `גרסה מותקנת: ${version.name}`; }
  catch { }
}
byId('androidUpdateCheck').addEventListener('click', () => {
  if (update.busy) return;
  update.busy = true; updateText('בודק עדכונים…'); updateButtons();
  void native('checkUpdate').catch((error) => { update.busy = false; updateText(error.message || 'לא הצלחנו לבדוק עדכונים.'); updateButtons(); });
});
byId('androidUpdateInstall').addEventListener('click', () => {
  if (!update.url || update.busy) return;
  update.busy = true; updateText('מוריד את העדכון…'); updateButtons();
  void native('installUpdate', update.url).catch((error) => { update.busy = false; updateText(error.message || 'ההורדה לא התחילה. נסו שוב.'); updateButtons(); });
});

// Android navigation is screen-aware: detail -> list, secondary -> origin,
// primary -> dashboard. The native Activity handles the root Back action.
let focusId = '', orderListScroll = 0, currentScreen = '', secondaryOrigin = 'dashboard';
const secondary = new Set(['connection','managers']);
const orderToolbar = byId('androidOrderToolbar');
const callButton = byId('androidCallOrder');
// The customer phone number already renders as a tel: link in the order details. The order
// screen lifts it into one tap-to-dial button, so nothing has to be copied by hand.
const CALL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.6a2 2 0 0 1-.5 2.1L8.1 9.6a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.8.3 1.7.6 2.6.7a2 2 0 0 1 1.7 2Z"/></svg>';
function orderNumber(row) {
  const href = row?.querySelector('.contact a[href^="tel:"]')?.getAttribute('href') || '';
  return href.replace(/^tel:/i, '').trim();
}
callButton.addEventListener('click', () => {
  const number = callButton.dataset.number;
  if (!number) return;
  void native('dial', number).catch(() => { location.href = 'tel:' + number; });
});
function dismissOrder(restore = false) {
  if (!focusId) return false;
  const order = [...document.querySelectorAll('.order.open')].find(row => row.dataset.orderId === focusId);
  order?.classList.remove('open');
  const toggle = order?.querySelector('.toggle');
  if (toggle) { toggle.setAttribute('aria-expanded','false'); toggle.textContent='פרטי הזמנה ▾'; }
  focusId = '';
  orderToolbar.hidden = true;
  callButton.hidden = true;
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
  const number = orderNumber(document.querySelector(`.order[data-order-id="${id}"]`));
  callButton.dataset.number = number;
  callButton.hidden = !number;
  callButton.innerHTML = CALL_ICON + '<span>' + number.replace(/[^0-9+\-\s]/g, '') + '</span>';
  callButton.setAttribute('aria-label', number ? `חיוג ללקוח ${number}` : 'חיוג ללקוח');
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
byId('nativeUpdate').addEventListener('click',()=>{ if (update.url) byId('androidUpdateInstall').click(); else void native('downloadUpdate').catch(()=>{}); });
