import { nativePushConfig, sendNativePush, validNativeToken } from '../src/adminNativePush.js';
const ORDER = '000000000000000000000042';
let next = 0;
const out = (body,status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
// Test isolation: log only opaque per-request nonce and allowlisted categories/codes.
// Do not record request headers, push token, session audience, IP, payload, keys, or response body.
const mark=(id,event,status)=>console.log(JSON.stringify({component:'haruzim-android-qa',id,event,...(Number.isInteger(status)?{status}:{})}));
export default { async fetch(request,env,ctx) {
  const route=new URL(request.url).pathname;
  if (route==='/health' && request.method==='GET') return out({ok:true, testOnly:true});
  const auth=request.headers.get('Authorization');
  if (route!=='/test' || request.method!=='POST' || !env.QA_TOKEN || Date.now()>Number(env.QA_EXPIRES_MS) || auth!==`Bearer ${env.QA_TOKEN}`) return out({},404);
  const id=crypto.randomUUID();
  const reject=(status)=>{mark(id,'rejected',status);return out({},status);};
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return reject(415);
  const text=await request.text();
  if (text.length>6000) return reject(413);
  let input; try { input=JSON.parse(text); } catch { return reject(400); }
  const token=input?.token,audience=input?.audience;
  if (!validNativeToken(token) || typeof audience!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(audience)) return reject(400);
  const config=nativePushConfig(env);
  if (!config) return reject(503);
  if (Date.now()<next) {
    mark(id,'cooldown',429);
    return out({retrySeconds:Math.ceil((next-Date.now())/1000)},429);
  }
  next=Date.now()+45_000;
  ctx.waitUntil((async()=>{
    await new Promise(resolve=>setTimeout(resolve,13000));
    mark(id,'dispatch_started');
    const transport=async (url,init)=>{
      const phase=url==='https://oauth2.googleapis.com/token'?'oauth':'fcm';
      try {
        const response=await fetch(url,init);
        mark(id,phase+'_http',response.status);
        return response;
      } catch (error) {
        mark(id,phase+'_transport_error');
        throw error;
      }
    };
    const sent=await sendNativePush({AdminMobileSession:{updateOne:async()=>{}}},{nativePushToken:token,accessId:audience},{type:'qa',orderId:ORDER},config,transport);
    mark(id,sent?'accepted_by_fcm':'dispatch_failed');
  })());
  mark(id,'scheduled',200);
  return out({scheduled:true, delaySeconds:13});
}};
