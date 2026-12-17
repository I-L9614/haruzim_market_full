import { buildPushPayload } from '@block65/webcrypto-web-push';

const allowed = /^https:\/\/fcm\.googleapis\.com\/fcm\/send\/[a-zA-Z0-9_-][a-zA-Z0-9_:\-.~]{0,511}$/;

export function validatePush(value) {
  const endpoint = value?.endpoint;
  const p256dh = value?.keys?.p256dh;
  const auth = value?.keys?.auth;
  if (typeof endpoint !== 'string' || !allowed.test(endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  if (!/^B[A-Za-z0-9_-]{86}$/.test(p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

export function pushConfig(env) {
  return env.MOBILE_PUSH_PUBLIC_KEY && env.MOBILE_PUSH_PRIVATE_KEY && env.MOBILE_PUSH_SUBJECT ? {
    publicKey: env.MOBILE_PUSH_PUBLIC_KEY, privateKey: env.MOBILE_PUSH_PRIVATE_KEY, subject: env.MOBILE_PUSH_SUBJECT
  } : null;
}

export async function sendMobilePush(models, mobile, data, keys, send = fetch) {
  const subscription = validatePush(mobile.push?.toObject?.() || mobile.push);
  if (!subscription || !keys) return false;
  try {
    const payload = await buildPushPayload({ data: JSON.stringify(data), options: { ttl: 3600 } }, subscription, keys);
    const response = await send(subscription.endpoint, { ...payload, redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (response.status === 404 || response.status === 410) {
      // A stale response must not delete a new subscription registered in parallel.
      await models.AdminMobileSession.updateOne({ _id: mobile._id, 'push.endpoint': subscription.endpoint, 'push.keys.auth': subscription.keys.auth }, { $unset: { push: '' } });
    }
    return response.ok;
  } catch (error) {
    console.warn('Mobile push failed', error?.name || 'UNKNOWN');
    return false;
  }
}

export async function notifyMobileOrder(dbLease, env, orderId) {
  const keys = pushConfig(env);
  if (!keys) return;
  const lease = await dbLease(env);
  try {
    const { Admin, AdminMobileSession } = lease.db.models;
    const admins = await Admin.find({ active: true, role: { $in: ['admin', 'manager'] } }).distinct('_id');
    const sessions = await AdminMobileSession.find({ admin: { $in: admins }, expiresAt: { $gt: new Date() }, 'push.endpoint': { $exists: true } }).sort({ updatedAt: -1 }).limit(30).lean();
    const unique = [...new Map(sessions.reverse().map((session) => [session.push.endpoint, session])).values()];
    for (let i = 0; i < unique.length; i += 5) {
      await Promise.all(unique.slice(i, i + 5).map(mobile => sendMobilePush(lease.db.models, mobile, { type: 'order', orderId: String(orderId) }, keys)));
    }
  } finally {
    await lease.release();
  }
}
