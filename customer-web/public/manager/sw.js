// No cached business data or stale shell. Data is always served by the live site.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (!payload || !['order', 'test'].includes(payload.type)) return;
  const test = payload.type === 'test';
  const order = !test && /^[a-f0-9]{24}$/i.test(payload.orderId || '') ? payload.orderId : '';
  const url = new URL('/manager/', self.location.origin);
  if (order) url.searchParams.set('order', order);
  event.waitUntil(self.registration.showNotification(test ? 'התראת בדיקה · ניהול חרוזים' : 'התקבלה הזמנה חדשה', {
    body: test ? 'התראות חרוזים פועלות במכשיר הזה.' : order ? `הזמנה מס׳ ${order.slice(-8)} · לחצו לפתיחה` : 'לחצו לפתיחת ההזמנות',
    icon: '/manager/icon-192.png', badge: '/manager/push-badge.png',
    tag: test ? 'haruzim-test' : order ? `haruzim-order-${order}` : 'haruzim-order',
    data: { url: url.href }
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const candidate = new URL(event.notification.data?.url || '/manager/', self.location.origin);
  if (candidate.origin !== self.location.origin || candidate.pathname !== '/manager/') return;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = clients.find(client => new URL(client.url).pathname === '/manager/');
    if (!open) return self.clients.openWindow(candidate.href);
    try { await open.focus(); open.postMessage({ type: 'haruzim-open-order', orderId: candidate.searchParams.get('order') }); }
    catch { return self.clients.openWindow(candidate.href); }
  })());
});
