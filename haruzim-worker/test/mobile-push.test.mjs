import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { validatePush, sendMobilePush } from '../src/adminMobilePush.js';
import { handleSession } from '../../customer-web/functions/manager/session/[action].js';

function webKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  return { publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url'), privateKey: privateKey.export({ format: 'jwk' }).d };
}

test('web push is encrypted, does not follow redirects, and removes dead registrations only', async () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/test:unit';
  const keys = { ...webKey(), subject: 'mailto:tests@example.com' };
  const device = { _id: 'test-session', push: { endpoint, keys: { p256dh: webKey().publicKey, auth: randomBytes(16).toString('base64url') } } };
  const calls = [];
  const models = { AdminMobileSession: { updateOne: (...args) => calls.push(args) } };
  const data = { type: 'order', orderId: '012345678901234567890123' };
  const transport = (status) => async (url, request) => {
    assert.equal(url, endpoint);
    assert.equal(request.redirect, 'manual');
    assert.equal(new Headers(request.headers).get('content-encoding'), 'aes128gcm');
    assert.equal(Buffer.from(request.body).includes(Buffer.from(data.orderId)), false);
    return new Response(null, { status });
  };
  assert.equal(await sendMobilePush(models, device, data, keys, transport(201)), true);
  assert.equal(await sendMobilePush(models, device, data, keys, transport(503)), false);
  assert.equal(calls.length, 0);
  assert.equal(await sendMobilePush(models, device, data, keys, transport(410)), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0]._id, device._id);
  for (const invalid of ['http://fcm.googleapis.com/fcm/send/x','https://fcm.googleapis.com.attacker.test/fcm/send/x','https://fcm.googleapis.com/fcm/send/x?query=x','https://fcm.googleapis.com/fcm/send/../x','https://fcm.googleapis.com:443/fcm/send/x','https://fcm.googleapis.com/fcm/send/']) {
    assert.equal(validatePush({ ...device.push, endpoint: invalid }), null);
  }
});

test('same-origin login sets the secure refresh cookie and does not expose the key to JavaScript; cross-site requests are refused', async () => {
  const origin = 'https://haruzim.example';
  const key = 'ab'.repeat(32);
  const make = (path, input, headers = {}) => new Request(`${origin}/manager/session/${path}`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(input)
  });
  const res = await handleSession(make('login', { email: 'admin@example.com', password: 'unit-test' }), 'login', async (url, request) => {
    assert.ok(url.endsWith('/login'));
    assert.equal(JSON.parse(request.body).mode, 'manager-mobile');
    return Response.json({ token: 'access-only', sessionKey: key, sessionSeconds: 2592000 });
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /^__Secure-haruzim_manager=[a-f0-9]{64}; Path=\/manager\/session\/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000$/);
  assert.deepEqual(await res.json(), { token: 'access-only' });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal((await handleSession(make('logout', {}, { Origin: 'https://else.example' }), 'logout')).status, 403);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const refresh = await handleSession(make('refresh', { session: 'cannot-override' }, { Cookie: cookie }), 'refresh', async (url, request) => {
    assert.ok(url.endsWith('/mobile-refresh'));
    assert.deepEqual(JSON.parse(request.body), { session: key });
    return Response.json({ token: 'new-access' });
  });
  assert.equal((await refresh.json()).token, 'new-access');
  const logout = await handleSession(make('logout', {}, { Cookie: cookie }), 'logout', async () => Response.json({ success: true }));
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
});

test('native Android sends data-only FCM, scoped to the current device session', async () => {
  const { nativePushConfig, sendNativePush, validNativeToken } = await import('../src/adminNativePush.js');
  const config = nativePushConfig({HARUZIM_FCM_PROJECT:'haruzim-test',HARUZIM_FCM_CLIENT_EMAIL:'android@haruzim-test.iam.gserviceaccount.com',HARUZIM_FCM_PRIVATE_KEY:'-----BEGIN PRIVATE KEY-----\ntest'});
  assert.equal(nativePushConfig({HARUZIM_FCM_PROJECT:'../../other'}),null);
  assert.equal(validNativeToken('https://example.com'),false);
  const device = {_id:'private-session',accessId:'89a2cc9f-ad38-448b-9f99-bf0b1348d9f7',nativePushToken:'example-device-token:test'};
  const models = {AdminMobileSession:{updateOne:(...args)=>writes.push(args)}};
  const writes=[];
  const order={type:'order',orderId:'012345678901234567890123',name:'not sent'};
  const sent = await sendNativePush(models,device,order,config,async (url,request) => {
    assert.equal(url,'https://fcm.googleapis.com/v1/projects/haruzim-test/messages:send');
    assert.equal(request.redirect,'manual');
    assert.equal(request.headers.Authorization,'Bearer mock-oauth');
    assert.deepEqual(JSON.parse(request.body),{message:{token:device.nativePushToken,
      data:{type:'order',audience:device.accessId,orderId:order.orderId},android:{priority:'HIGH',ttl:'3600s'}}});
    return new Response(null,{status:200});
  },'mock-oauth');
  assert.equal(sent,true);
  const outcome = await sendNativePush(models,device,{type:'test'},config,async()=>Response.json({error:{details:[{errorCode:'UNREGISTERED'}]}},{status:404}),'mock-oauth');
  assert.equal(outcome,false);
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0][0],{_id:'private-session',nativePushToken:device.nativePushToken});
  assert.equal(await sendNativePush(models,device,{type:'order',orderId:'non-id'},config,()=>assert.fail('Unexpected send'),'mock-oauth'),false);
});


test('native Android Google OAuth and FCM redirects never forward credentials', async () => {
  const { sendNativePush } = await import('../src/adminNativePush.js');
  const key=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'});
  const config={project:'haruzim-test',email:'android@haruzim-test.iam.gserviceaccount.com',key};
  const device={_id:'test',accessId:'89a2cc9f-ad38-448b-9f99-bf0b1348d9f7',nativePushToken:'synthetic-device-token-12345'};
  const response=()=>new Response(null,{status:302,headers:{Location:'https://unrelated.invalid/'}});
  const urls=[];
  const send=async (url,opts)=>{
    urls.push(url);assert.equal(opts.redirect,'manual');return response();
  };
  assert.equal(await sendNativePush({},device,{type:'test'},config,send),false);
  assert.deepEqual(urls,['https://oauth2.googleapis.com/token']);
  urls.length=0;
  assert.equal(await sendNativePush({},device,{type:'test'},config,send,'fake-local-credential'),false);
  assert.deepEqual(urls,['https://fcm.googleapis.com/v1/projects/haruzim-test/messages:send']);
});
