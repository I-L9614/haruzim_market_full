import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { chromium, devices, expect } from 'playwright/test';
import { priceLine, validateBundle } from '../../shared/bundle-pricing.mjs';

const screenshotDir = process.env.HARUZIM_SCREENSHOTS;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
const ketchupPhoto = process.env.HARUZIM_KETCHUP_IMAGE ? await readFile(process.env.HARUZIM_KETCHUP_IMAGE) : null;
const category = { _id: '000000000000000000000021', name: 'רטבים', slug: 'sauces' };
const ketchup = { _id: '000000000000000000000042', category, name: 'קטשופ אסם, 750 גרם', description: 'קטשופ אסם בבקבוק לחיץ, 750 גרם.', price: 16.9, unitType: 'units', active: true, bundlePromotion: { unitType: 'units', quantity: 2, price: 19.9 }, ...(ketchupPhoto ? { imageUrl: '/fixture/ketchup.jpg', sourceImageUrl: '' } : {}) };
const almonds = { _id: '000000000000000000000043', category: { ...category, _id: '000000000000000000000022', name: 'אגוזים' }, name: 'שקדים טבעיים (להמחשה)', price: 40, unitType: 'weight', active: true, bundlePromotion: { unitType: 'weight', quantity: 1.25, price: 37.5 } };
const products = [ketchup, almonds];
const categories = [category, almonds.category];
let latestCheckout;
let lastProductWrite;
let rejectsCheckoutOnce = false;
const types = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/fixture/ketchup.jpg' && ketchupPhoto) { res.setHeader('Content-Type', 'image/jpeg'); res.end(ketchupPhoto); return; }
  const desktop = path.startsWith('/desktop/');
  const root = new URL(desktop ? '../../admin-desktop/dist/' : '../dist/', import.meta.url);
  const asset = desktop ? path.slice(9) || 'index.html' : path === '/manager/' ? 'manager/index.html' : path.slice(1) || 'index.html';
  try {
    const file = new URL(asset, root);
    if (!file.href.startsWith(root.href)) throw new Error('outside fixtures');
    res.setHeader('Content-Type', types[extname(file.pathname)] || 'text/html; charset=utf-8');
    res.end(await readFile(file));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let nowReads = 0;
const runContext = async (options) => {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...options });
  await ctx.routeWebSocket(/.*/, () => {});
  await ctx.route(/^https?:/, async route => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();
    const body = route.request().postDataJSON() || {};
    const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'content-type,authorization', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS' };
    const reply = (json, status = 200) => route.fulfill({ status, json, headers });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (p === '/api/catalog') return reply({ products });
    if (p === '/api/categories') return reply({ categories });
    if (p === '/api/featured-product') return reply({ product: null });
    if (p === '/api/shabbat/status') return reply({ isShabbat: false });
    if (p === '/api/checkout/validate') {
      nowReads++;
      const validItems = body.items.map(({ productId, quantity }) => ({ productId, unitType: products.find(i => i._id === productId).unitType, ...priceLine(products.find(i => i._id === productId), quantity) }));
      return reply({ valid: true, validItems, deals: [], subtotalCents: validItems.reduce((sum, line) => sum + line.totalCents, 0) });
    }
    if (p === '/api/checkout') {
      if (rejectsCheckoutOnce) {
        rejectsCheckoutOnce = false;
        ketchup.bundlePromotion.price = 21.9;
        return reply({ error: 'PRICE_REVIEW' }, 409);
      }
      latestCheckout = body;
      const total = body.items.reduce((sum, item) => sum + priceLine(products.find(p => p._id === item.productId), item.quantity).totalCents, 0) / 100;
      return reply({ order: { _id: '000000000000000000000001', total, payment: { provider: 'offline' } } }, 201);
    }
    if (p.startsWith('/manager/session/') || p === '/api/auth/admin/login' || p === '/api/auth/admin/me') return reply({ token: 'local-test', accessSeconds: 60 * 60, admin: { role: 'admin', name: 'מנהל מקומי לדוגמה' } });
    if (p === '/api/admin/products') return reply({ products, categories });
    if (p === '/api/admin/stats') return reply({ totalOrders: 0, totalRevenue: 0, orderStatusBreakdown: {}, topSellingProducts: [] });
    if (p === '/api/admin/catalog/featured-product') return reply({ productId: '' });
    if (p === '/api/admin/orders') return reply({ orders: [] });
    if (p === '/api/admin/managers') return reply({ managers: [] });
    if (p.startsWith('/api/admin/products/') && method === 'PUT') {
      const index = products.findIndex(item => item._id === p.split('/').at(-1));
      if (index < 0) return reply({}, 404);
      const previous = products[index];
      const promotion = body.bundlePromotion === undefined ? previous.bundlePromotion : body.bundlePromotion;
      const result = validateBundle(promotion, body.unitType, body.price, body.promotionPrice);
      if (result.error) return reply({ message: result.error }, 400);
      lastProductWrite = body;
      const product = products[index] = { ...previous, name: body.name, price: body.price, active: body.active, unitType: body.unitType, stockQuantity: body.stockQuantity, bundlePromotion: result.value || undefined };
      return reply({ product });
    }
    if (url.origin === origin) return route.continue();
    return route.abort();
  });
  return ctx;
};
const noOverflow = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
const capture = async (locator, name) => {
  if (!screenshotDir) return;
  await locator.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  if (name === 'haruzim-promo-ketchup-cart') await expect(locator.page().locator('.cart-fab')).toBeHidden();
  await locator.screenshot({ path: join(screenshotDir, `${name}.png`), animations: 'disabled', scale: 'device' });
};
const refreshProof = [];
try {
  const context = await runContext({ ...devices['Pixel 7'], viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.on('pageerror', error => refreshProof.push(error.message));
  await page.goto(origin);
  const card = page.locator('.product-card').filter({ hasText: 'קטשופ אסם' });
  const weightCard = page.locator('.product-card').filter({ hasText: 'שקדים טבעיים' });
  await expect(card).toContainText('16.90');
  await expect(card).toContainText('2 יח׳ ב־19.90 ₪');
  await expect(weightCard).toContainText('1.25 ק״ג ב־37.50 ₪');
  if (ketchupPhoto) await expect.poll(() => card.locator('img').evaluate(el => el.naturalWidth)).toBe(1000);
  await noOverflow(page);
  await capture(card, 'haruzim-promo-ketchup-card');
  const add = name => card.getByRole('button', { name, exact: true });
  await add('הוסף לסל').click();
  const cart = page.locator('#cart-panel');
  const line = cart.locator('.cart-item').filter({ hasText: 'קטשופ אסם' });
  const cartTotal = cart.locator('.checkout-row strong');
  const qty = line.locator('input');
  const setQty = async val => { await qty.fill(String(val)); await qty.press('Tab'); };
  await expect(cartTotal).toHaveText('16.90₪');
  await expect(line.getByText('המבצע הוחל:',{ exact: false })).toHaveCount(0);
  await setQty(2);
  await expect(cartTotal).toHaveText('19.90₪');
  await expect(line.getByText('המבצע הוחל:',{ exact: false })).toBeVisible();
  await capture(cart, 'haruzim-promo-ketchup-cart');
  await setQty(3); await expect(cartTotal).toHaveText('36.80₪');
  await setQty(4); await expect(cartTotal).toHaveText('39.80₪');
  await setQty(2);
  await weightCard.getByRole('button', { name: 'הוסף לסל', exact:true }).click();
  const wLine = cart.locator('.cart-item').filter({ hasText: 'שקדים טבעיים' });
  await expect(wLine.locator('.cart-line-total')).toHaveText('40.00₪');
  await wLine.locator('input').fill('1.249'); await wLine.locator('input').press('Tab');
  await expect(wLine.locator('.cart-line-total')).toHaveText('49.96₪');
  await wLine.locator('input').fill('1.25'); await wLine.locator('input').press('Tab');
  await expect(wLine.locator('.cart-line-total')).toHaveText('37.50₪');
  await wLine.locator('input').fill('1.5'); await wLine.locator('input').press('Tab');
  await expect(cartTotal).toHaveText('67.40₪');
  for (const [id, value] of Object.entries({name:'לקוח בדיקה',phone:'0500000000',street:'רחוב בדיקה 1',city:'עיר בדיקה'})) await page.locator(`#checkout-${id}`).fill(value);
  rejectsCheckoutOnce = true;
  const submit = () => cart.getByRole('button', {name:'שליחת הזמנה לחנות', exact:true}).click();
  await submit();
  await expect(cart.getByText('מחיר העגלה השתנה או לא אומת.', {exact:false})).toBeVisible();
  await expect(cartTotal).toHaveText('69.40₪');
  assert.equal(latestCheckout, undefined);
  await submit();
  await expect(page.getByRole('heading', {name:'ההזמנה נקלטה בהצלחה'})).toBeVisible();
  assert.equal(latestCheckout.expectedTotalCents, 6940);
  assert.equal(nowReads, 3);
  ketchup.bundlePromotion.price = 19.9;

  const manager = await context.newPage();
  manager.on('pageerror', error => refreshProof.push(error.message));
  await manager.goto(`${origin}/manager/?android=1`);
  await manager.getByRole('navigation').getByRole('button', {name:'מלאי',exact:true}).click();
  await manager.getByRole('button', {name:'עריכת מוצר: ' + ketchup.name,exact:true}).click();
  await expect(manager.locator('#pPromoMode')).toHaveValue('bundle');
  await expect(manager.locator('#pBundleQty')).toHaveValue('2');
  await expect(manager.locator('#pBundlePrice')).toHaveValue('19.9');
  await noOverflow(manager);
  await capture(manager.locator('.offer-editor'), 'haruzim-promo-manager-quantity');
  await manager.locator('#editCancel').click();
  await manager.getByRole('button', {name:'עריכת מוצר: ' + almonds.name,exact:true}).click();
  await expect(manager.locator('#pBundleMeasure')).toHaveText('משקל למבצע (ק״ג)');
  await expect(manager.locator('#pBundleQty')).toHaveValue('1.25');
  await expect(manager.locator('#pBundleQty')).toHaveAttribute('step','0.001');
  await capture(manager.locator('.offer-editor'), 'haruzim-promo-manager-weight');
  await manager.locator('#pBundlePrice').fill('36.90');
  await manager.locator('#prodBtn').click();
  await expect(manager.getByText('השינויים נשמרו.',{exact:true})).toBeVisible();
  assert.deepEqual(lastProductWrite.bundlePromotion, { unitType:'weight', quantity:'1.25', price:'36.90' });
  await manager.getByRole('button', {name:'מחיר וכמות: ' + almonds.name,exact:true}).click();
  await expect(manager.locator('.offer-editor')).toBeHidden();
  await manager.locator('#pStock').fill('7');
  await manager.locator('#prodBtn').click();
  await expect(manager.getByText('השינויים נשמרו.',{exact:true})).toBeVisible();
  assert.equal(lastProductWrite.bundlePromotion, undefined);
  await expect(manager.locator('[data-product]').filter({hasText:almonds.name})).toContainText('36.90');
  await manager.getByRole('button', {name:'עריכת מוצר: ' + almonds.name,exact:true}).click();
  await manager.locator('#pPromoMode').selectOption('none');
  await manager.locator('#prodBtn').click();
  await expect(manager.getByText('השינויים נשמרו.',{exact:true})).toBeVisible();
  assert.equal(lastProductWrite.bundlePromotion, null);
  await context.close();
  const desktopContext = await runContext({ viewport: { width: 1280, height: 920 } });
  await desktopContext.addInitScript(() => {
    localStorage.setItem('haruzim-admin-token', 'local-test');
    localStorage.setItem('haruzim-admin-profile', JSON.stringify({ role:'admin', name:'מנהל מקומי לדוגמה' }));
  });
  const desktop = await desktopContext.newPage();
  desktop.on('pageerror', error => refreshProof.push(error.message));
  await desktop.goto(`${origin}/desktop/`);
  await desktop.getByRole('button', {name:'מלאי',exact:true}).click();
  const ketchupRow = desktop.locator('.inventory-table tbody tr').filter({hasText:ketchup.name});
  await expect(ketchupRow).toContainText('2 יח׳ ב־19.90 ₪');
  await ketchupRow.getByRole('button', {name:'עריכה',exact:true}).click();
  const modal = desktop.locator('.product-modal');
  await expect(modal.getByLabel('סוג מבצע')).toHaveValue('bundle');
  await expect(modal.getByLabel('מספר יחידות במבצע')).toHaveValue('2');
  await modal.getByLabel('מספר יחידות במבצע').fill('3');
  await modal.getByLabel('מחיר כולל למבצע (₪)').fill('29.90');
  await modal.getByRole('button', {name:'שמירת שינויים',exact:true}).click();
  await expect(ketchupRow).toContainText('3 יח׳ ב־29.90 ₪');
  assert.deepEqual(lastProductWrite.bundlePromotion, {unitType:'units', quantity:3, price:29.9});
  assert.deepEqual(refreshProof, []);
  await desktopContext.close();
} finally { await browser.close(); server.close(); }
console.log('Isolated browser tests passed for catalog, cart, stale checkout, Android manager, and desktop manager.');
