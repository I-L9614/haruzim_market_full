import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {chromium,devices,expect} from 'playwright/test';
const bundle=resolve(process.argv[2]);
const preview=process.env.HARUZIM_NATIVE_SCREENSHOTS;
if (preview) await mkdir(preview,{recursive:true});
const host='https://haruzim-store.pages.dev';
const permissions={allowed:true,token:'test-device-token-000000012345',audience:'f8c8c685-c37c-4fb0-bff6-45486fc2a8ce'};
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
const context=await browser.newContext({...devices['Pixel 7'],serviceWorkers:'block'});
const page=await context.newPage();
const errors=[], nonAsset=[];
const fixture=new URL('../customer-web/test/fixtures/manager-review.js',import.meta.url);
page.setDefaultTimeout(5000);
page.on('pageerror',error=>errors.push(error.message));
const photoNames=['date','almond','pistachio'];
const photoURLs=photoNames.map(name=>`${host}/preview-photos/${name}.webp`);
const initBridge=(({permissions,photoURLs})=>{window.haruzimDemoPhotos=photoURLs; window.bridgeCalls=[]; window.mockPushPermission=permissions.allowed;
  window.HaruzimAndroid={postMessage(message){const call=JSON.parse(message);window.bridgeCalls.push(call);
    let value='ok';
    if(call.type==='status') value=window.mockPushPermission ? 'allowed' : 'denied';
    if(call.type==='enable'||call.type==='token') value=permissions.token;
    queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:call.id,value})}));
  }};
});
const initFixture=(await readFile(fixture,'utf8')).replace("pushPublicKey: 'demo', pushEnabled: true", "nativePushAvailable: true, nativePushEnabled: state.nativePush === true").replace("if (path === '/api/shabbat/status')",`if (path === '/api/admin/native-push') {
  state.nativePush = method === 'PUT';
  return reply({audience:'${permissions.audience}'});
} if (path === '/api/admin/native-push/test') return reply({success:true});\n    if (path === '/api/shabbat/status')`);
await context.addInitScript({content:`(${initBridge.toString()})(${JSON.stringify({permissions,photoURLs})});\n${initFixture}`});
const contentTypes={css:'text/css',js:'text/javascript',png:'image/png',svg:'image/svg+xml',html:'text/html; charset=utf-8'};
await context.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if (url.origin!==host) {nonAsset.push(url.href);return route.abort();}
  if (photoURLs.includes(url.href)) {
    const name=url.pathname.split('/').at(-1);
    return route.fulfill({body:await readFile(new URL(`review-photos/${name}`,fixture)),contentType:'image/webp',status:200});
  }
  const path=url.pathname==='/manager/'?'/manager/index.html':url.pathname;
  try {await route.fulfill({body:await readFile(join(bundle,path)),contentType:contentTypes[path.split('.').at(-1)],status:200});}
  catch{nonAsset.push(url.href);return route.abort();}
});
const button=name=>page.getByRole('button',{name,exact:true});
const head=name=>page.getByRole('heading',{name,exact:true});
const shot=async (name)=>{
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,name);
  if(preview) await page.screenshot({animations:'disabled',path:join(preview,`haruzim-android-${name}-preview.png`)});
};
try {
  await page.goto(host+'/manager/');
  await expect(head('לוח בקרה')).toBeVisible();
  await shot('dashboard');
  await button('מלאי').click();
  await expect(head('מלאי ומוצרים')).toBeVisible();
  await expect(page.locator('.product-media.has-photo')).toHaveCount(3);
  await shot('inventory');
  await button('עריכת מוצר: שקדים טבעיים').click();
  await page.locator('#pPromoMode').selectOption('bundle');
  await expect(page.locator('#pBundleQty')).toBeVisible();
  await button('עוד').click();
  await button('חיבור והתראות').click();
  await expect(head('התראות האפליקציה')).toBeVisible();
  await button('הפעלת התראות').click();
  await expect(button('שליחת התראת בדיקה')).toBeVisible();
  await shot('notifications');
  await button('שליחת התראת בדיקה').click();
  await expect(page.getByRole('status').filter({hasText:'שירות ההתראות קיבל את הבדיקה'})).toBeVisible();
  const current=await page.evaluate(()=>({calls:reviewFixture.calls,bridgeCalls}));
  assert.ok(current.calls.some(({path,method})=>path==='/api/admin/native-push'&&method==='PUT'));
  assert.ok(current.calls.some(({path,method})=>path==='/api/admin/native-push/test'&&method==='POST'));
  assert.ok(current.bridgeCalls.some(({type,value})=>type==='bind'&&value===permissions.audience));
  await page.evaluate(()=>window.haruzimOpenOrder(Number(500140).toString(16).padStart(24,'0')));
  await expect(page.locator('.order.open').filter({hasText:'משפחת אלה'})).toBeVisible();
  await expect(page.locator('#androidOrderToolbar')).toBeVisible();
  await expect(page.locator('.order').filter({hasText:'משפחת דגן'})).toBeHidden();
  await shot('order');
  assert.equal(await page.evaluate(()=>window.haruzimAndroidBack()),true);
  await expect(page.locator('#androidOrderToolbar')).toBeHidden();
  await expect(page.locator('.order').filter({hasText:'משפחת דגן'})).toBeVisible();
  assert.equal(await page.evaluate(()=>window.haruzimAndroidBack()),true);
  await expect(head('לוח בקרה')).toBeVisible();
  await button('עוד').click();
  await button('חיבור והתראות').click();
  await page.evaluate(()=>{window.mockPushPermission=false; return window.haruzimAndroidResume();});
  await expect(button('הגדרות Android')).toBeVisible();
  await expect(button('שליחת התראת בדיקה')).toBeHidden();
  await button('כיבוי התראות').click();
  await expect(button('כיבוי התראות')).toBeHidden();
  await button('התנתקות').click();
  await expect(head('כניסת מנהל')).toBeVisible();
  assert.equal(await page.evaluate(()=>reviewFixture.calls.some(({path})=>path.startsWith('/api/admin/mobile-push'))),false);
  assert.deepEqual(nonAsset,[]);
  assert.deepEqual(errors,[]);
  console.log('Packaged Manager assets, inventory/promotions, native bridge opt-in/test/close, deep link and logout passed with synthetic browser API and bridge. No device/FCM test.');
} finally {await browser.close();}
