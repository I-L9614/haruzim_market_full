const EL = (id) => document.getElementById(id);
const mobileStatus = (text) => { EL('pushStatus').textContent = text; };
const supported = () => 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
const keyBytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - key.length % 4) % 4)), c => c.charCodeAt(0));
const render = (on) => {
  EL('pushEnable').hidden = on;
  EL('pushDisable').hidden = !on;
  EL('pushTest').hidden = !on;
};
let registration;
let api, publicKey, optedIn = false;
function availability() {
  EL('pushSettings').hidden = !publicKey;
  if (!publicKey) return false;
  if (supported()) return true;
  for (const id of ['pushEnable', 'pushDisable', 'pushTest']) EL(id).hidden = true;
  mobileStatus('התראות מהאפליקציה זמינות ב־Chrome באנדרואיד.');
  return false;
}
async function ready() {
  if (!registration) throw new Error('ההתראות לא נטענו. נסו לסגור ולפתוח את האפליקציה.');
  await registration;
  let timer;
  try {
    return await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('ההתראות לא נטענו. נסו שוב.')), 8000);
    })]);
  } finally { clearTimeout(timer); }
}
if ('serviceWorker' in navigator) registration = navigator.serviceWorker.register('/manager/sw.js', { updateViaCache: 'none' }).catch(() => null);

window.haruzimMobileReady = async (status, request) => {
  publicKey = status?.pushPublicKey;
  optedIn = !!status?.pushEnabled;
  api = request;
  if (!availability()) return;
  render(optedIn);
  mobileStatus(optedIn ? 'התראות על הזמנות חדשות פעילות במכשיר הזה.' : 'אפשר לקבל התראות על הזמנות חדשות גם כשהאפליקציה סגורה.');
};
async function withButtons(action) {
  for (const id of ['pushEnable', 'pushDisable', 'pushTest']) EL(id).disabled = true;
  try { await action(); } catch (err) { mobileStatus(err.message || 'לא הצלחנו לעדכן את ההתראות. נסו שוב.'); }
  finally { for (const id of ['pushEnable', 'pushDisable', 'pushTest']) EL(id).disabled = false; }
}
EL('pushEnable').addEventListener('click', () => withButtons(async () => {
  if (!availability()) return;
  const permissionPromise = Notification.permission === 'granted' ? Promise.resolve('granted') : Notification.requestPermission();
  const service = await ready();
  let subscription = await service.pushManager.getSubscription();
  if (!subscription && await permissionPromise !== 'granted') { mobileStatus('יש לאפשר התראות בהגדרות הטלפון או Chrome.'); return; }
  const serverKey = keyBytes(publicKey);
  if (subscription && subscription.options.applicationServerKey && new Uint8Array(subscription.options.applicationServerKey).some((byte, i) => byte !== serverKey[i])) {
    await subscription.unsubscribe(); subscription = null;
  }
  subscription ||= await service.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
  await api('/admin/mobile-push', { method: 'PUT', body: subscription.toJSON() });
  optedIn = true;
  render(true); mobileStatus('התראות על הזמנות חדשות פעילות במכשיר הזה.');
}));
EL('pushDisable').addEventListener('click', () => withButtons(async () => {
  await api('/admin/mobile-push', { method: 'DELETE' });
  optedIn = false;
  render(false); mobileStatus('התראות על הזמנות חדשות כובו במכשיר הזה.');
  const subscription = await (await ready()).pushManager.getSubscription();
  await subscription?.unsubscribe().catch(() => {});
}));
EL('pushTest').addEventListener('click', () => withButtons(async () => {
  await api('/admin/mobile-push/test', { method: 'POST', body: {} });
  mobileStatus('התראת בדיקה נשלחה. בדקו שהיא מופיעה בטלפון.');
}));

// Only the native container's version needs a new APK; browser users do not
// see an install prompt and the dashboard never auto-downloads binaries.
const shell = new URL(location.href).searchParams.get('android');
try { if (/^[1-9]\d{0,5}$/.test(shell || '')) sessionStorage.setItem('haruzim-native-version', shell); } catch {}
async function checkNative() {
  const current = Number(shell || sessionStorage.getItem('haruzim-native-version'));
  if (!Number.isSafeInteger(current) || current <= 0) return;
  const response = await fetch('/manager/android-shell.json', { cache: 'no-store' });
  if (!response.ok) return;
  const data = await response.json();
  if (!Number.isSafeInteger(data.version) || data.version <= current) return;
  const url = new URL(data.url);
  if (url.origin !== 'https://github.com' || !/^\/I-L9614\/haruzim_market_full\/releases\/download\/admin-android-v[\d.]+\/Haruzim-Android\.apk$/.test(url.pathname) || url.search || url.hash) return;
  EL('nativeUpdate').href = url.href;
  EL('nativeUpdate').hidden = false;
}
let lastCheck = 0;
async function refreshOnResume() {
  if (document.hidden || Date.now() - lastCheck < 30_000) return;
  lastCheck = Date.now();
  await checkNative().catch(() => {});
  const version = document.querySelector('meta[name="manager-revision"]')?.content;
  if (!/^[a-f0-9]{20}$/.test(version || '')) return;
  const response = await fetch('/manager/revision.json', { cache: 'no-store' });
  if (!response.ok) return;
  const { revision } = await response.json();
  if (revision !== version && /^[a-f0-9]{20}$/.test(revision || '')) {
    if (window.haruzimCanReload?.()) location.reload();
    else EL('webUpdate').hidden = false;
  }
}
document.addEventListener('visibilitychange', () => refreshOnResume().catch(() => {}));
window.addEventListener('pageshow', () => refreshOnResume().catch(() => {}));
// Long-open manager gets the new build too, but never mid-edit.
setInterval(() => refreshOnResume().catch(() => {}), 10 * 60 * 1000);
