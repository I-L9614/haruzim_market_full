import assert from 'node:assert/strict';
import { test, after, before } from 'node:test';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { registerModelsOn } from '../src/models.js';
import worker from '../src/index.js';
import { signToken } from '../src/jwt.js';

let repl, conn, models, env, adminToken, category;
const pending = [];
let admin;

async function call(path, method = 'GET', body, token = adminToken) {
  const response = await worker.fetch(new Request(`https://local.test${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), 'cf-connecting-ip': '127.0.0.1' },
    ...(body ? { body: JSON.stringify(body) } : {})
  }), env, { waitUntil: (promise) => pending.push(promise) });
  return { status: response.status, data: await response.json() };
}

const product = (name, price, extra = {}) => models.Product.create({ name, category: category._id, price, ...extra });
const customer = { name: 'קונה בדיקה', phone: '0500000000', address: { street: 'בדיקה 1', city: 'בדיקה' } };

before(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
  conn = await mongoose.createConnection(repl.getUri()).asPromise();
  models = registerModelsOn(conn);
  admin = await models.Admin.create({ name: 'מנהל בדיקה', email: 'local@test.invalid', passwordHash: 'unused', role: 'admin' });
  const rate = { check: async (key, ms, max) => ({ allowed: true, max, count: 1, resetAt: Date.now() + ms }) };
  const auth = { hashPassword: (p) => bcrypt.hash(p, 4), verifyPassword: (p, h) => bcrypt.compare(p, h) };
  const binding = (stub) => ({ idFromName: (x) => x, get: () => stub });
  env = {
    MONGO_URI: repl.getUri(), JWT_SECRET: randomBytes(48).toString('hex'), DIRECT_MODE: '1', NODE_ENV: 'production',
    AUTH_DO: binding(auth), REALTIME_DO: binding({ broadcast: async () => ({ delivered: 0 }) }), RATE_LIMIT_DO: binding(rate)
  };
  adminToken = await signToken({ id: String(admin._id), role: 'admin' }, '1h', env);
  category = await models.Category.create({ name: 'רטבים', slug: 'sauces' });
  const originalFetch = global.fetch;
  global.fetch = (input, opts) => String(input).includes('hebcal.com')
    ? Promise.resolve(new Response(JSON.stringify({ items: [{ category: 'candles', date: '2099-01-01T16:00:00+02:00' }, { category: 'havdalah', date: '2099-01-02T20:00:00+02:00' }] })))
    : originalFetch(input, opts);
});

after(async () => {
  await Promise.allSettled(pending);
  await conn?.close();
  await repl?.stop();
});

test('manager creates a mixed deal and the storefront sees only the public label', async () => {
  const a = await product('רסק עגבניות', 3.9);
  const b = await product('קטשופ', 4.5);
  const c = await product('חומץ', 5.5);
  const d = await product('רוטב צ׳ילי', 6.2);
  const created = await call('/api/admin/deals', 'POST', {
    name: 'רטבים נבחרים', quantity: 3, price: 10, repeat: true, minAmount: null, minScope: 'include',
    products: [a, b, c, d].map((x) => String(x._id))
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const deal = created.data.deal;
  assert.equal(deal.label, '3 ב־10.00 ₪');
  assert.equal(deal.repeat, true);

  const catalog = await call('/api/catalog', 'GET', undefined, '');
  assert.equal(catalog.status, 200);
  const publicDeal = catalog.data.deals.find((entry) => entry.id === deal.id);
  assert.ok(publicDeal, 'deal is published to the storefront');
  assert.equal(publicDeal.products.length, 4);
  assert.equal(publicDeal.name, undefined, 'the manager name is not published');
  assert.equal(publicDeal.label, '3 ב־10.00 ₪');

  // checkout prices the cheapest units: 3.90 + 4.50 + 5.50 -> 10, plus 6.20
  const order = await call('/api/checkout', 'POST', {
    customer, expectedTotalCents: 1620,
    items: [a, b, c, d].map((x) => ({ productId: String(x._id), quantity: 1 }))
  }, '');
  assert.equal(order.status, 201, JSON.stringify(order.data));
  assert.equal(order.data.order.subtotal, 16.2);
  assert.equal(order.data.order.total, 16.2);
  assert.equal(order.data.order.deals.length, 1);
  assert.equal(order.data.order.deals[0].saved, 3.9);
  const chili = order.data.order.items.find((item) => item.name === 'רוטב צ׳ילי');
  assert.equal(chili.total, 6.2);
  assert.equal(chili.dealApplied, undefined);
  const cheapest = order.data.order.items.find((item) => item.name === 'רסק עגבניות');
  assert.ok(cheapest.dealApplied, 'the deal is recorded on the line it applied to');
  assert.equal(cheapest.dealApplied.quantity, 3);
});

test('a stale quote is rejected before anything is written', async () => {
  const a = await product('רוטב סויה', 4.9);
  const b = await product('רוטב טריאקי', 5.9);
  const c = await product('חרדל', 6.9);
  const deal = await call('/api/admin/deals', 'POST', { name: 'אסיאתי', quantity: 3, price: 12, products: [a, b, c].map((x) => String(x._id)) });
  assert.equal(deal.status, 201);
  const ordersBefore = await models.Order.countDocuments();
  const rejected = await call('/api/checkout', 'POST', {
    customer, expectedTotalCents: 1730,
    items: [a, b, c].map((x) => ({ productId: String(x._id), quantity: 1 }))
  }, '');
  assert.equal(rejected.status, 409);
  assert.equal(rejected.data.error, 'PRICE_REVIEW');
  assert.equal(await models.Order.countDocuments(), ordersBefore);
  await models.Deal.updateOne({ _id: deal.data.deal.id }, { $set: { active: false } });
});

test('repeat off applies the deal once; the rest stays at the regular price', async () => {
  const a = await product('רוטב ברביקיו', 5);
  const deal = await call('/api/admin/deals', 'POST', { name: 'בודד', quantity: 2, price: 8, repeat: false, products: [String(a._id)] });
  assert.equal(deal.status, 201);
  const quote = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(a._id), quantity: 5 }] }, '');
  assert.equal(quote.status, 200, JSON.stringify(quote.data));
  assert.equal(quote.data.subtotalCents, 2300); // 8 + 3x5
  assert.equal(quote.data.validItems[0].dealUnits, 2);
  const repeatOn = await call(`/api/admin/deals/${deal.data.deal.id}`, 'PUT', { name: 'בודד', quantity: 2, price: 8, repeat: true, products: [String(a._id)] });
  assert.equal(repeatOn.status, 200);
  const quote2 = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(a._id), quantity: 5 }] }, '');
  assert.equal(quote2.data.subtotalCents, 2100); // 8 + 8 + 5
  await models.Deal.updateOne({ _id: deal.data.deal.id }, { $set: { active: false } });
});

test('minimum purchase includes or excludes the deal products', async () => {
  const a = await product('רוטב פסטה', 6);
  const x = await product('שמן זית', 40);
  const include = await call('/api/admin/deals', 'POST', { name: 'כולל', quantity: 3, price: 15, minAmount: 50, minScope: 'include', products: [String(a._id)] });
  assert.equal(include.status, 201);
  const included = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(a._id), quantity: 3 }, { productId: String(x._id), quantity: 1 }] }, '');
  assert.equal(included.data.subtotalCents, 5500); // 15 + 40
  await models.Deal.updateOne({ _id: include.data.deal.id }, { $set: { active: false } });

  const exclude = await call('/api/admin/deals', 'POST', { name: 'בנוסף', quantity: 3, price: 15, minAmount: 50, minScope: 'exclude', products: [String(a._id)] });
  assert.equal(exclude.status, 201);
  const missed = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(a._id), quantity: 3 }, { productId: String(x._id), quantity: 1 }] }, '');
  assert.equal(missed.data.subtotalCents, 5800); // no deal: 18 + 40
  const met = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(a._id), quantity: 3 }, { productId: String(x._id), quantity: 2 }] }, '');
  assert.equal(met.data.subtotalCents, 9500); // 15 + 80
  await models.Deal.updateOne({ _id: exclude.data.deal.id }, { $set: { active: false } });
});

test('the manager API refuses deals that cannot save money or break the one-deal rule', async () => {
  const a = await product('טחינה', 17.9);
  const b = await product('טחינה מלאה', 18.9);
  const c = await product('טחינה גולמית', 19.9);
  const noSave = await call('/api/admin/deals', 'POST', { name: 'לא חוסך', quantity: 3, price: 57, products: [a, b, c].map((x) => String(x._id)) });
  assert.equal(noSave.status, 400);
  assert.match(noSave.data.message, /לא חוסך/);

  const weight = await product('גבינה לפי משקל', 40, { unitType: 'weight' });
  const weightDeal = await call('/api/admin/deals', 'POST', { name: 'משקל', quantity: 3, price: 90, products: [String(weight._id), String(a._id)] });
  assert.equal(weightDeal.status, 400);
  assert.match(weightDeal.data.message, /משקל/);

  const bundled = await product('קטשופ עם מבצע', 16.9, { bundlePromotion: { unitType: 'units', quantity: 2, price: 19.9 } });
  const bundleDeal = await call('/api/admin/deals', 'POST', { name: 'כפול', quantity: 2, price: 20, products: [String(bundled._id), String(a._id)] });
  assert.equal(bundleDeal.status, 400);
  assert.match(bundleDeal.data.message, /מבצע כמות/);

  const first = await call('/api/admin/deals', 'POST', { name: 'ראשון', quantity: 3, price: 40, products: [String(a._id), String(b._id), String(c._id)] });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const overlapping = await call('/api/admin/deals', 'POST', { name: 'שני', quantity: 2, price: 20, products: [String(a._id), String(b._id)] });
  assert.equal(overlapping.status, 409);
  assert.match(overlapping.data.message, /מבצע אחד בלבד/);

  // a product inside a deal cannot also be given its own quantity promotion
  const blocked = await call(`/api/admin/products/${a._id}`, 'PUT', {
    name: 'טחינה', category: String(category._id), price: 17.9, unitType: 'units', promotionPrice: null,
    bundlePromotion: { unitType: 'units', quantity: 2, price: 30 }
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error, 'PRODUCT_IN_DEAL');
  await models.Deal.updateOne({ _id: first.data.deal.id }, { $set: { active: false } });
});

test('removing a deal stops both its label and its pricing', async () => {
  const a = await product('רוטב צ׳ילי מתוק', 6);
  const created = await call('/api/admin/deals', 'POST', { name: 'זמני', quantity: 3, price: 12, products: [String(a._id)] });
  assert.equal(created.status, 201);
  const priced = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(a._id), quantity: 3 }] }, '');
  assert.equal(priced.data.subtotalCents, 1200);
  const removed = await call(`/api/admin/deals/${created.data.deal.id}`, 'DELETE');
  assert.equal(removed.status, 200);
  const after = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(a._id), quantity: 3 }] }, '');
  assert.equal(after.data.subtotalCents, 1800);
  const catalog = await call('/api/catalog', 'GET', undefined, '');
  assert.equal(catalog.data.deals.some((entry) => entry.id === created.data.deal.id), false);
});

test('a weighed deal prices kilograms across products', async () => {
  const gouda = await product('גאודה', 40, { unitType: 'weight' });
  const edam = await product('אדם', 60, { unitType: 'weight' });
  const created = await call('/api/admin/deals', 'POST', {
    name: 'גבינות', unitType: 'weight', quantity: 2, price: 30, products: [String(gouda._id), String(edam._id)]
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.deal.label, '2 ק״ג ב־30.00 ₪');
  assert.equal(created.data.deal.unitType, 'weight');

  const quote = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(gouda._id), quantity: 1 }, { productId: String(edam._id), quantity: 1 }] }, '');
  assert.equal(quote.status, 200, JSON.stringify(quote.data));
  assert.equal(quote.data.subtotalCents, 3000);
  assert.equal(quote.data.deals[0].unitType, 'weight');

  const order = await call('/api/checkout', 'POST', {
    customer, expectedTotalCents: 3000,
    items: [{ productId: String(gouda._id), quantity: 1 }, { productId: String(edam._id), quantity: 1 }]
  }, '');
  assert.equal(order.status, 201, JSON.stringify(order.data));
  assert.equal(order.data.order.total, 30);
  assert.equal(order.data.order.deals[0].unitType, 'weight');
  assert.ok(order.data.order.items.some((item) => item.dealApplied?.unitType === 'weight'));

  const leftover = await call('/api/checkout/validate', 'POST', { items: [{ productId: String(gouda._id), quantity: 2.5 }] }, '');
  assert.equal(leftover.data.subtotalCents, 5000); // 2 kg at 30, 0.5 kg at 40
  const catalog = await call('/api/catalog', 'GET', undefined, '');
  assert.equal(catalog.data.deals.find((deal) => deal.id === created.data.deal.id).unitType, 'weight');
  await models.Deal.updateOne({ _id: created.data.deal.id }, { $set: { active: false } });
});

test('a deal is either units or kilograms, never mixed', async () => {
  const weighed = await product('צפתית', 55, { unitType: 'weight' });
  const unit = await product('קוטג׳', 9);
  const unitsDeal = await call('/api/admin/deals', 'POST', { name: 'מעורב', unitType: 'units', quantity: 2, price: 15, products: [String(unit._id), String(weighed._id)] });
  assert.equal(unitsDeal.status, 400);
  assert.match(unitsDeal.data.message, /משקל/);
  const weightDeal = await call('/api/admin/deals', 'POST', { name: 'מעורב', unitType: 'weight', quantity: 1, price: 40, products: [String(weighed._id), String(unit._id)] });
  assert.equal(weightDeal.status, 400);
  assert.match(weightDeal.data.message, /יחידות/);
  const tooHeavy = await call('/api/admin/deals', 'POST', { name: 'כבד', unitType: 'weight', quantity: 0, price: 10, products: [String(weighed._id)] });
  assert.equal(tooHeavy.status, 400);
});

test('manager list shows product names and the deals are manager-only', async () => {
  const list = await call('/api/admin/deals');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.data.deals));
  assert.equal((await call('/api/admin/deals', 'GET', undefined, '')).status, 401);
  assert.equal((await call('/api/admin/deals', 'POST', { quantity: 3, price: 1, products: [] }, '')).status, 401);
});
