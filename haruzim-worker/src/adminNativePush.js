import { importPKCS8, SignJWT } from 'jose';

const OAUTH = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const orderId = /^[a-f0-9]{24}$/i;
export const validNativeToken = (token) => typeof token === 'string' && /^[A-Za-z0-9_:-]{20,4096}$/.test(token);
export function nativePushConfig(env) {
  const project = env.HARUZIM_FCM_PROJECT;
  const email = env.HARUZIM_FCM_CLIENT_EMAIL;
  const key = env.HARUZIM_FCM_PRIVATE_KEY;
  return /^[a-z][a-z0-9-]{4,62}$/.test(project || '') && typeof email === 'string'
    && /^[A-Za-z0-9_.+%-]+@[A-Za-z0-9.-]+\.gserviceaccount\.com$/.test(email)
    && typeof key === 'string' && key.startsWith('-----BEGIN PRIVATE KEY-----') ? {project,email,key} : null;
}
async function accessToken(config, send) {
  const key = await importPKCS8(config.key,'RS256');
  const assertion = await new SignJWT({scope:SCOPE}).setProtectedHeader({alg:'RS256',typ:'JWT'})
    .setIssuer(config.email).setAudience(OAUTH).setIssuedAt().setExpirationTime('55m').sign(key);
  // Workers accepts manual, not error. Non-2xx statuses are rejected without following a redirect.
  const response = await send(OAUTH,{method:'POST', redirect:'manual',signal:AbortSignal.timeout(5000),
    body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
  if (!response.ok) throw new Error('FCM_AUTH_FAILED');
  const data = await response.json();
  if (typeof data.access_token !== 'string' || !data.access_token || /\s/.test(data.access_token)) throw new Error('FCM_TOKEN_INVALID');
  return data.access_token;
}
export async function sendNativePush(models, mobile, data, config, transport = fetch, sharedAccess) {
  const token = mobile.nativePushToken, audience = mobile.accessId;
  if (!config || !validNativeToken(token) || !/^[0-9a-fA-F-]{36}$/.test(audience)) return false;
  if (!(data.type === 'test' || (['order','qa'].includes(data.type) && orderId.test(data.orderId)))) return false;
  try {
    const access = await (sharedAccess || accessToken(config, transport));
    const body = {message:{token, data: data.type === 'test' ? {type:'test',audience} : {type:data.type,audience,orderId:data.orderId},
      android:{priority:'HIGH',ttl:data.type === 'test' ? '60s' : '3600s'}}};
    const response = await transport(`https://fcm.googleapis.com/v1/projects/${config.project}/messages:send`,{
      method:'POST', redirect:'manual',signal:AbortSignal.timeout(5000),headers:{'Authorization':`Bearer ${access}`,'Content-Type':'application/json'},
      body:JSON.stringify(body)
    });
    if (response.status === 404) {
      const result = await response.json().catch(() => null);
      if (result?.error?.details?.some?.(item => item?.errorCode === 'UNREGISTERED')) {
        await models.AdminMobileSession.updateOne({_id:mobile._id,nativePushToken:token},{$unset:{nativePushToken:''}});
      }
    }
    return response.ok;
  } catch (error) {
    console.warn('Android notifications dispatch failed',error?.name || 'UNKNOWN');
    return false;
  }
}
export async function notifyNativeOrder(dbLease, env, createdId) {
  const config=nativePushConfig(env);
  if (!config) return;
  const lease=await dbLease(env);
  try {
    const models=lease.db.models;
    const admins=await models.Admin.find({active:true,role:{$in:['admin','manager']}}).distinct('_id');
    const devices=await models.AdminMobileSession.find({admin:{$in:admins},expiresAt:{$gt:new Date()},nativePushToken:{$exists:true}})
      .sort({updatedAt:-1}).limit(30).lean();
    const unique=[...new Map(devices.reverse().map(device=>[device.nativePushToken,device])).values()];
    if (!unique.length) return;
    const access=await accessToken(config,fetch);
    for (let i=0; i<unique.length; i+=5) await Promise.all(unique.slice(i,i+5).map(device =>
      sendNativePush(models,device,{type:'order',orderId:String(createdId)},config,fetch,access)));
  } finally { await lease.release(); }
}
