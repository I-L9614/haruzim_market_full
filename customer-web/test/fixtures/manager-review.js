/* Offline demo only. This script is never included in a deployable build. */
(() => {
  const id = n => Number(n).toString(16).padStart(24, '0');
  const role = location.hash.includes('manager') ? 'manager' : 'admin';
  const isClosed = location.hash.includes('closed');
  let signedIn = true, sequence = 2000;
  const state = { calls: [], role, productUploads: 0, deals: [] };
  window.reviewFixture = state;
  const categories = [{ _id: id(10), name: 'פירות יבשים' }, { _id: id(11), name: 'אגוזים ופיצוחים' }, { _id: id(12), name: 'מזווה' }];
  const products = [
    { _id: id(100), category: categories[0], name: 'תמר מג׳הול', price: 42.9, unitType: 'weight', promotion: { price: 37.9 }, stockQuantity: 18.5, active: true },
    { _id: id(101), category: categories[1], name: 'שקדים טבעיים', price: 59, unitType: 'weight', stockQuantity: 12, active: true },
    { _id: id(102), category: categories[1], name: 'פיסטוק קלוי', price: 79, unitType: 'weight', stockQuantity: 0, active: true },
    { _id: id(103), category: categories[2], name: 'טחינה גולמית', price: 23.5, unitType: 'units', stockQuantity: 0, active: false },
    { _id: id(104), category: categories[0], name: 'משמש מיובש', price: 34, unitType: 'weight', stockQuantity: 7, active: true },
    { _id: id(105), category: categories[2], name: 'קטשופ אסם, 750 גרם', price: 16.9, unitType: 'units', bundlePromotion: { unitType: 'units', quantity: 2, price: 19.9 }, stockQuantity: 24, active: true },
    { _id: id(106), category: categories[1], name: 'תערובת אגוזים', price: 79, unitType: 'weight', bundlePromotion: { unitType: 'weight', quantity: 2, price: 139 }, stockQuantity: 9, active: true },
    { _id: id(107), category: categories[2], name: 'טחינה גולמית 500 גרם', price: 23.5, unitType: 'units', bundlePromotion: { unitType: 'units', quantity: 2, price: 39.9 }, stockQuantity: 30, active: true },
    { _id: id(108), category: categories[2], name: 'שמן זית כתית מעולה 750 מ״ל', price: 42, unitType: 'units', bundlePromotion: { unitType: 'units', quantity: 3, price: 110 }, stockQuantity: 14, active: true }
  ];
  for (const [index, image] of (window.haruzimDemoPhotos || []).entries()) Object.assign(products[index], {imageUrl: image, sourceImageUrl: ''});
  for (const [productId, image] of Object.entries(window.haruzimExtraPhotos || {})) { const target = products.find((product) => product._id === productId); if (target) Object.assign(target, {imageUrl: image, sourceImageUrl: ''}); }

  const demoDeal = (key, name, quantity, price, members) => ({
    id: id(400 + key), name, unitType: 'units', quantity, price, repeat: true, minAmount: null, minScope: 'include', active: true,
    label: `${quantity} ב־${Number(price).toFixed(2)} ₪`, products: members.map((product) => product)
  });
  state.deals.push(
    demoDeal(1, 'רטבים נבחרים', 3, 60, [products[3], products[4]]),
    demoDeal(2, 'מארז אגוזים', 2, 120, [products[1], products[2]]),
    demoDeal(3, 'מוצרי מזווה', 2, 50, [products[0], products[3]]),
    demoDeal(4, 'פירות יבשים', 2, 70, [products[0], products[4]]),
    demoDeal(5, 'מארז טעימות', 3, 150, [products[1], products[2], products[3]]),
    demoDeal(6, 'מארז מתנה', 3, 160, [products[0], products[1], products[4]])
  );
  let featuredId = id(100);
  const mkOrder = (key, date, name, total, fulfillment, paid, product, credit = false) => ({ _id: id(key), createdAt: date, customer: { name, phone: '050-000-' + String(key).slice(-4), address: { street: 'רחוב הדוגמה 12', city: 'עיר לדוגמה' }, notes: 'נתוני הדגמה בלבד' }, total,
    payment: { status: paid ? 'paid' : 'pending', provider: credit ? 'credit' : 'phone' }, fulfillment: { status: fulfillment }, status: fulfillment === 'pending' ? 'pending_payment' : fulfillment,
    items: [{ name: product.name, quantity: 1, unitType: product.unitType, total }], ...(credit ? { credit: { name: 'לקוח הקפה לדוגמה' } } : {}) });
  const orders = [
    mkOrder(500142, '2026-12-18T09:45:00Z', 'משפחת דגן', 146.80, 'pending', false, products[0]),
    mkOrder(500141, '2026-12-18T09:20:00Z', 'משפחת גפן', 219, 'shipped', false, products[1], true),
    mkOrder(500140, '2026-12-17T13:00:00Z', 'משפחת אלה', 94.50, 'delivered', true, products[2]),
    mkOrder(500139, '2026-12-16T10:22:00Z', 'משפחת רותם', 64, 'pending', false, products[4]),
    mkOrder(500138, '2026-12-15T15:10:00Z', 'משפחת ברוש', 85, 'cancelled', false, products[1]),
    mkOrder(500137, '2026-12-14T08:30:00Z', 'משפחת אורן', 147, 'delivered', true, products[3])
  ];
  const staff = [ { _id: id(20), name: 'נועה לדוגמה', email: 'noa@example.test', active: true }, { _id: id(21), name: 'אורי לדוגמה', email: 'uri@example.test', active: true } ];
  const accounts = [ { _id: id(30), name: 'לקוח הקפה לדוגמה', active: true, balanceCents: 12900, version: 1 } ];
  const reply = (data, status = 200) => new Response(JSON.stringify(data), {status, headers: {'content-type':'application/json'}});
  const fail = (message, status = 400) => reply({message}, status);
  const makeProduct = (body, key, previous) => ({ _id: key, name: body.name, description: body.description, category: categories.find(c => c._id === body.category), price: body.price, promotion: body.promotionPrice == null ? undefined : { price: body.promotionPrice }, bundlePromotion: body.bundlePromotion === undefined ? previous?.bundlePromotion : body.bundlePromotion ? { unitType: body.bundlePromotion.unitType, quantity: Number(body.bundlePromotion.quantity), price: Number(body.bundlePromotion.price) } : undefined, unitType: body.unitType, stockQuantity: body.stockQuantity, sourceImageUrl: body.imageUrl, imageId: body.imageId, active: body.active });
  window.WebSocket = class OfflineReviewSocket {
    constructor() { setTimeout(() => this.onopen?.(), 30); state.socket = this; }
    close() { this.onclose?.(); }
  };
  window.fetch = async (address, options = {}) => {
    const url = new URL(String(address), 'https://offline-review.invalid');
    const path = url.pathname;
    const method = options.method || 'GET';
    const write = method !== 'GET';
    const body = options.body ? JSON.parse(options.body) : {};
    state.calls.push({path, method, search: url.search, creditMode: body.creditDecision?.mode});
    if (path.startsWith('/manager/session/')) {
      if (path.endsWith('/logout')) { signedIn = false; return reply({}); }
      if (path.endsWith('/login')) signedIn = true;
      return signedIn ? reply({ token: 'demo-token', accessSeconds: 3600, admin: { role, name: role === 'admin' ? 'מנהל ראשי · דוגמה' : 'מנהל · דוגמה' }, pushPublicKey: 'demo', pushEnabled: true }) : fail('יש להתחבר', 401);
    }
    if (path === '/api/shabbat/status') return reply({ isShabbat: isClosed });
    if (!signedIn || options.headers?.Authorization !== 'Bearer demo-token') return fail('יש להתחבר', 401);
    if (path.startsWith('/api/admin/managers') && role !== 'admin') return fail('פעולה זו זמינה למנהל הראשי בלבד.', 403);
    if (isClosed && write && !path.includes('mobile-push')) return fail('החנות סגורה כעת.', 503);
    if (path === '/api/admin/stats') return reply({ totalRevenue: 4265.50, totalOrders: 48, orderStatusBreakdown: { pending_payment: 3, pending: 5, preparing: 8, shipped: 6, delivered: 24, cancelled: 2 }, topSellingProducts: [{ name: 'תמר מג׳הול', totalSold: 31.5 }, { name: 'שקדים טבעיים', totalSold: 22 }, { name: 'משמש מיובש', totalSold: 16.5 }] });
    if (path === '/api/admin/orders') {
      const recent = !url.searchParams.has('before');
      return reply(recent ? {orders: orders.slice(0, 3), nextCursor: {createdAt: orders[2].createdAt, id: orders[2]._id}} : {orders: orders.slice(3), nextCursor: null});
    }
    if (path.startsWith('/api/admin/orders/')) {
      const order = orders.find(item => item._id === path.split('/')[4]);
      if (!order) return fail('ההזמנה לא נמצאה.', 404);
      if (write) { order.payment.status = body.paymentStatus; order.fulfillment.status = body.fulfillmentStatus; }
      return reply({order});
    }
    if (path === '/api/admin/products') {
      if (!write) return reply({products, categories});
      const product = makeProduct(body, id(++sequence)); products.push(product); return reply({product}, 201);
    }
    if (path.startsWith('/api/admin/products/')) {
      const index = products.findIndex(p => p._id === path.split('/').at(-1));
      if (index < 0) return fail('המוצר לא נמצא.', 404);
      const previous = products[index];
      const product = products[index] = method === 'DELETE' ? {...previous, active: false} : {...makeProduct(body, previous._id, previous), imageUrl: previous.imageUrl};
      return reply({product});
    }
    if (path === '/api/admin/catalog/categories') {
      const category = { _id: id(++sequence), name: body.name }; categories.push(category); return reply({category}, 201);
    }
    if (path === '/api/admin/catalog/featured-product') {
      if (write) featuredId = body.productId;
      return reply({productId: featuredId});
    }
    if (path === '/api/admin/deals') {
      if (!write) return reply({ deals: state.deals });
      const deal = { id: id(++sequence), name: body.name || '', unitType: body.unitType || 'units', quantity: Number(body.quantity), price: Number(body.price), repeat: body.repeat !== false, minAmount: body.minAmount ?? null, minScope: body.minScope || 'include', active: true, label: `${body.quantity} ב־${Number(body.price).toFixed(2)} ₪`, products: (body.products || []).map((productId) => products.find((product) => product._id === productId)).filter(Boolean) };
      state.deals.push(deal);
      return reply({ deal, message: 'המבצע נשמר.' }, 201);
    }
    if (path.startsWith('/api/admin/deals/')) {
      const target = state.deals.find((deal) => deal.id === path.split('/').at(-1));
      if (!target) return fail('המבצע לא נמצא.', 404);
      if (method === 'DELETE') { target.active = false; return reply({ deal: target }); }
      Object.assign(target, { name: body.name ?? target.name, unitType: body.unitType ?? target.unitType, quantity: body.quantity ?? target.quantity, price: body.price ?? target.price, active: body.active ?? target.active });
      return reply({ deal: target, message: 'המבצע עודכן.' });
    }
    if (path === '/api/admin/images') { state.productUploads++; return reply({imageId: id(++sequence)}, 201); }
    if (path === '/api/admin/managers') {
      if (!write) return reply({managers: staff});
      const manager = { _id: id(++sequence), name: body.name, email: body.email, active: true }; staff.push(manager);
      return reply({manager}, 201);
    }
    if (path.startsWith('/api/admin/managers/')) {
      const manager = staff.find(item => item._id === path.split('/').at(-1));
      if (!manager) return fail('המנהל לא נמצא.', 404);
      manager.active = false; return reply({manager});
    }
    if (path === '/api/admin/credit-accounts') {
      if (!write) return reply({accounts});
      const account = { _id: id(++sequence), name: body.name, active: true, balanceCents: 0, version: 1 }; accounts.push(account); return reply({account}, 201);
    }
    if (path.includes('/admin/credit-accounts/')) {
      const account = accounts.find(item => item._id === path.split('/')[4]);
      if (!account) return fail('החשבון לא נמצא.', 404);
      if ('active' in body) account.active = body.active;
      if ('amount' in body) account.balanceCents = body.mode === 'reset' ? 0 : Math.round(Number(body.amount) * 100);
      return reply({ account, entries: [{ _id: id(6001), createdAt: '2026-12-15T14:30:00Z', deltaCents: 12900, afterCents: 12900, kind: 'delivery' }] });
    }
    if (path.includes('/admin/mobile-push')) return reply({ok:true});
    return fail('הפעולה לא זמינה בגרסת הבדיקה.', 404);
  };
})();
