import assert from 'node:assert/strict';
import { test, after, before } from 'node:test';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { registerModelsOn } from '../src/models.js';
import worker from '../src/index.js';
import { sessionId } from "../src/adminMobileSession.js";
import { MAX_FAILURES, LOCK_MS, lockKey } from '../src/loginLock.js';

let repl, conn, models, env;
const pending = [];
const ADMIN_EMAIL = 'lock-admin@test.invalid';
const CUSTOMER_EMAIL = 'lock-customer@test.invalid';
const OTHER_EMAIL = 'other-customer@test.invalid';
const PASSWORD = 'correct-horse-12345';

async function call(path, body) {
  const response = await worker.fetch(new Request(`https://local.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '127.0.0.1' },
    body: JSON.stringify(body)
  }), env, { waitUntil: p => pending.push(p) });
  return { status: response.status, data: await response.json(), retryAfter: response.headers.get('Retry-After') };
}
const adminLogin = (email, password) => call('/api/auth/admin/login', { email, password });
const customerLogin = (email, password) => call('/api/auth/customer/login', { email, password });

before(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
  conn = await mongoose.createConnection(repl.getUri()).asPromise();
  models = registerModelsOn(conn);
  const hash = await bcrypt.hash(PASSWORD, 4);
  await models.Admin.create({ name: 'מנהל נעילה', email: ADMIN_EMAIL, passwordHash: hash, role: 'admin' });
  await models.User.create({ name: 'לקוח נעילה', email: CUSTOMER_EMAIL, phone: '0500000011', passwordHash: hash, role: 'customer' });
  await models.User.create({ name: 'לקוח אחר', email: OTHER_EMAIL, phone: '0500000022', passwordHash: hash, role: 'customer' });
  const rate = { check: async (key, ms, max) => ({ allowed: true, max, count: 1, resetAt: Date.now() + ms }) };
  const auth = { hashPassword: p => bcrypt.hash(p, 4), verifyPassword: (p, h) => bcrypt.compare(p, h) };
  const binding = stub => ({ idFromName: x => x, get: () => stub });
  env = { MONGO_URI: repl.getUri(), JWT_SECRET: randomBytes(48).toString('hex'), DIRECT_MODE: '1', NODE_ENV: 'production', AUTH_DO: binding(auth), REALTIME_DO: binding({ broadcast: async () => ({ delivered: 0 }), closeMobileSession: async () => {} }), RATE_LIMIT_DO: binding(rate) };
});
after(async () => { await Promise.allSettled(pending); await conn?.close(); await repl?.stop(); });

test('customer: 5th failed attempt locks the account for an hour', async () => {
  for (let i = 1; i < MAX_FAILURES; i++) {
    const r = await customerLogin(CUSTOMER_EMAIL, 'wrong-password');
    assert.equal(r.status, 401, `attempt ${i} should be a plain 401`);
    assert.equal(r.data.error, 'INVALID_CREDENTIALS');
  }
  const fifth = await customerLogin(CUSTOMER_EMAIL, 'wrong-password');
  assert.equal(fifth.status, 429);
  assert.equal(fifth.data.error, 'ACCOUNT_LOCKED');
  assert.match(fifth.data.message, /נחסם/);
  assert.ok(Number(fifth.retryAfter) > 3500 && Number(fifth.retryAfter) <= 3600, `Retry-After ${fifth.retryAfter}`);
  const doc = await models.LoginThrottle.findById(lockKey('customer', CUSTOMER_EMAIL)).lean();
  assert.ok(doc.lockedUntil.getTime() - Date.now() > LOCK_MS - 60000);
  assert.equal(doc.failures, 0);
});

test('locked account refuses even the correct password until the block expires', async () => {
  const r = await customerLogin(CUSTOMER_EMAIL, PASSWORD);
  assert.equal(r.status, 429);
  assert.equal(r.data.error, 'ACCOUNT_LOCKED');
  // Expire the block, then the same credentials succeed and clear the record.
  await models.LoginThrottle.updateOne({ _id: lockKey('customer', CUSTOMER_EMAIL) }, { $set: { lockedUntil: new Date(Date.now() - 1000) } });
  const ok = await customerLogin(CUSTOMER_EMAIL, PASSWORD);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.ok(ok.data.token);
  assert.equal(await models.LoginThrottle.countDocuments({ _id: lockKey('customer', CUSTOMER_EMAIL) }), 0);
});

test('a successful login resets the failure counter', async () => {
  for (let i = 0; i < MAX_FAILURES - 1; i++) assert.equal((await customerLogin(CUSTOMER_EMAIL, 'nope')).status, 401);
  assert.equal((await customerLogin(CUSTOMER_EMAIL, PASSWORD)).status, 200);
  assert.equal(await models.LoginThrottle.countDocuments({ _id: lockKey('customer', CUSTOMER_EMAIL) }), 0);
  // After the reset, a fresh full set of failures is needed to lock again.
  for (let i = 1; i < MAX_FAILURES; i++) assert.equal((await customerLogin(CUSTOMER_EMAIL, 'nope')).status, 401, `attempt ${i} after reset`);
  assert.equal((await customerLogin(CUSTOMER_EMAIL, 'nope')).status, 429);
  await models.LoginThrottle.deleteOne({ _id: lockKey('customer', CUSTOMER_EMAIL) });
});

test('lock is per account and per scope: other accounts and other scope unaffected', async () => {
  for (let i = 0; i < MAX_FAILURES; i++) await customerLogin(CUSTOMER_EMAIL, 'nope');
  assert.equal((await customerLogin(CUSTOMER_EMAIL, PASSWORD)).status, 429);
  // Different customer account on the same IP is not blocked.
  assert.equal((await customerLogin(OTHER_EMAIL, PASSWORD)).status, 200);
  // Same email in the admin scope is a different account key.
  const adminScoped = await adminLogin(CUSTOMER_EMAIL, 'nope');
  assert.equal(adminScoped.status, 401);
  await models.LoginThrottle.deleteOne({ _id: lockKey('customer', CUSTOMER_EMAIL) });
  await models.LoginThrottle.deleteOne({ _id: lockKey('admin', CUSTOMER_EMAIL) });
});

test('admin login locks the same way, keyed separately from customer', async () => {
  for (let i = 1; i < MAX_FAILURES; i++) assert.equal((await adminLogin(ADMIN_EMAIL, 'bad')).status, 401);
  assert.equal((await adminLogin(ADMIN_EMAIL, 'bad')).status, 429);
  assert.equal((await adminLogin(ADMIN_EMAIL, PASSWORD)).status, 429);
  await models.LoginThrottle.updateOne({ _id: lockKey('admin', ADMIN_EMAIL) }, { $set: { lockedUntil: new Date(Date.now() - 1000) } });
  assert.equal((await adminLogin(ADMIN_EMAIL, PASSWORD)).status, 200);
  assert.equal(await models.LoginThrottle.countDocuments({ _id: lockKey('admin', ADMIN_EMAIL) }), 0);
});

test('attempts against a nonexistent email are throttled without revealing existence', async () => {
  for (let i = 1; i < MAX_FAILURES; i++) assert.equal((await customerLogin('ghost@test.invalid', 'x')).status, 401);
  const r = await customerLogin('ghost@test.invalid', 'x');
  assert.equal(r.status, 429);
  assert.equal(r.data.error, 'ACCOUNT_LOCKED');
  await models.LoginThrottle.deleteOne({ _id: lockKey('customer', 'ghost@test.invalid') });
});

test('concurrent failed attempts count atomically and lock exactly once', async () => {
  const results = await Promise.all(Array.from({ length: MAX_FAILURES }, () => customerLogin(CUSTOMER_EMAIL, 'nope')));
  const locked = results.filter(r => r.status === 429);
  assert.equal(locked.length, 1, JSON.stringify(results.map(r => r.status)));
  assert.ok(results.every(r => r.status === 401 || r.status === 429));
  assert.equal((await customerLogin(CUSTOMER_EMAIL, PASSWORD)).status, 429);
  const doc = await models.LoginThrottle.findById(lockKey('customer', CUSTOMER_EMAIL)).lean();
  assert.ok(doc.lockedUntil.getTime() > Date.now());
  await models.LoginThrottle.deleteOne({ _id: lockKey('customer', CUSTOMER_EMAIL) });
});

test('email normalization: case and whitespace map to the same account key', async () => {
  for (let i = 1; i < MAX_FAILURES; i++) assert.equal((await customerLogin('  OTHER-Customer@Test.INVALID ', 'nope')).status, 401);
  assert.equal((await customerLogin(OTHER_EMAIL, 'nope')).status, 429);
  await models.LoginThrottle.deleteOne({ _id: lockKey('customer', OTHER_EMAIL) });
});

async function mobileCall(path, { method = 'POST', body, token } = {}) {
  const response = await worker.fetch(new Request(`https://local.test${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body || {})
  }), env, { waitUntil: p => pending.push(p) });
  return { status: response.status, data: await response.json() };
}
const mobileLogin = (previousSession) => mobileCall('/api/auth/admin/login', { body: { email: ADMIN_EMAIL, password: PASSWORD, mode: 'manager-mobile', previousSession } });
const refresh = (session) => mobileCall('/api/auth/admin/mobile-refresh', { body: { session } });
const me = (token) => mobileCall('/api/auth/admin/me', { method: 'GET', token });

test('mobile refresh lasts 30 days per device, survives concurrent requests and does not affect desktop or other devices', async () => {
  const a = await mobileLogin(), b = await mobileLogin(), desktop = await adminLogin(ADMIN_EMAIL, PASSWORD);
  assert.equal(a.status, 200);
  assert.equal(a.data.sessionSeconds, 2592000);
  assert.equal(a.data.accessSeconds, 600);
  assert.notEqual(a.data.sessionKey, b.data.sessionKey);
  assert.equal(desktop.data.sessionKey, undefined);
  const session = await models.AdminMobileSession.findOne({ _id: await sessionId(a.data.sessionKey) }).lean();
  assert.notEqual(session._id, a.data.sessionKey);
  assert.ok(session.expiresAt - Date.now() >= 2591990000);
  const two = await Promise.all([refresh(a.data.sessionKey), refresh(a.data.sessionKey)]);
  assert.deepEqual(two.map(r => r.status), [200, 200]);
  assert.equal(two[0].data.sessionKey, undefined);
  assert.equal((await me(two[0].data.token)).status, 200);
  assert.equal((await mobileCall('/api/auth/admin/mobile-logout', { body: { session: a.data.sessionKey } })).status, 200);
  assert.equal((await me(two[0].data.token)).status, 401);
  assert.equal((await refresh(a.data.sessionKey)).status, 401);
  assert.equal((await me(desktop.data.token)).status, 200);
  assert.equal((await refresh(b.data.sessionKey)).status, 200);
  await models.AdminMobileSession.updateOne({ _id: await sessionId(b.data.sessionKey) }, { $set: { expiresAt: new Date(0) } });
  assert.equal((await refresh(b.data.sessionKey)).status, 401);
  assert.equal((await me(b.data.token)).status, 401);
});

test('mobile push requires a current device session, with per-device opt-in and revocation on account replacement', async () => {
  env.MOBILE_PUSH_PUBLIC_KEY = 'placeholder'; env.MOBILE_PUSH_PRIVATE_KEY = 'placeholder'; env.MOBILE_PUSH_SUBJECT = 'mailto:unit-test@example.com';
  const a = await mobileLogin();
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/test:unit', keys: { p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) } };
  const register = (token, body) => mobileCall('/api/admin/mobile-push', { method: 'PUT', token, body });
  assert.equal((await register(undefined, subscription)).status, 401);
  assert.equal((await register(a.data.token, { ...subscription, endpoint: 'https://example.com/path' })).status, 400);
  assert.equal((await register(a.data.token, subscription)).status, 200);
  assert.equal((await refresh(a.data.sessionKey)).data.pushEnabled, true);
  assert.equal((await mobileCall('/api/admin/mobile-push', { method: 'DELETE', token: a.data.token })).status, 200);
  assert.equal((await refresh(a.data.sessionKey)).data.pushEnabled, false);
  assert.equal((await register(a.data.token, subscription)).status, 200);
  const replacement = await mobileLogin(a.data.sessionKey);
  assert.equal(replacement.data.pushEnabled, false);
  assert.equal((await refresh(a.data.sessionKey)).status, 401);
  const admin = await models.Admin.findOne({ email: ADMIN_EMAIL }).lean();
  try {
    await models.Admin.updateOne({ _id: admin._id }, { $set: { active: false } });
    assert.equal((await refresh(replacement.data.sessionKey)).status, 401);
    assert.equal((await me(replacement.data.token)).status, 401);
  } finally { await models.Admin.updateOne({ _id: admin._id }, { $set: { active: true } }); }
});

test('native Android opt-in survives a dead registration but explicit disable clears it', async () => {
  Object.assign(env,{HARUZIM_FCM_PROJECT:'haruzim-unit',HARUZIM_FCM_CLIENT_EMAIL:'android@haruzim-unit.iam.gserviceaccount.com',HARUZIM_FCM_PRIVATE_KEY:'-----BEGIN PRIVATE KEY-----\nmock-key-not-used'});
  const a=await mobileLogin();
  assert.equal(a.data.nativePushAvailable,true);
  assert.equal(a.data.nativePushOptedIn,false);
  const put=()=>mobileCall('/api/admin/native-push',{method:'PUT',token:a.data.token,body:{token:'synthetic-fcm-device-token-01'}});
  assert.equal((await put()).status,200);
  assert.equal((await refresh(a.data.sessionKey)).data.nativePushEnabled,true);
  await models.AdminMobileSession.updateOne({_id:await sessionId(a.data.sessionKey)},{$unset:{nativePushToken:''}});
  const missing=(await refresh(a.data.sessionKey)).data;
  assert.equal(missing.nativePushOptedIn,true);
  assert.equal(missing.nativePushEnabled,false);
  assert.equal((await put()).status,200);
  assert.equal((await mobileCall('/api/admin/native-push',{method:'DELETE',token:a.data.token})).status,200);
  const disabled=(await refresh(a.data.sessionKey)).data;
  assert.equal(disabled.nativePushOptedIn,false);
  assert.equal(disabled.nativePushEnabled,false);
});
