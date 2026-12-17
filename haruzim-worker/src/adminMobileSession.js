import { signToken } from './jwt.js';

export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export const ACCESS_SECONDS = 10 * 60;
const validKey = /^[a-f0-9]{64}$/;
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export function sessionKey() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}
export async function sessionId(key) {
  if (typeof key !== 'string' || !validKey.test(key)) return null;
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))));
}
export async function startMobileSession(models, admin, oldKey) {
  const _id = await sessionId(oldKey);
  const key = sessionKey();
  const mobile = await models.AdminMobileSession.create({
    _id: await sessionId(key), admin: admin._id, expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000)
  });
  if (_id) await models.AdminMobileSession.deleteOne({ _id });
  return { key, mobile };
}
export async function mobileAccessToken(admin, mobile, env) {
  // A JWT must not contain the stored hash of the session credential.
  return signToken({ id: String(admin._id), role: admin.role, sid: mobile.accessId, scope: 'manager-mobile' }, `${ACCESS_SECONDS}s`, env);
}
export function activeMobileSession(models, accessId, admin) {
  return models.AdminMobileSession.exists({ accessId, admin, expiresAt: { $gt: new Date() } });
}
