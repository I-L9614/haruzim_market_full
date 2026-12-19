import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = new URL('../dist/', import.meta.url);
let signedIn = true, lastPush = 'mocked', requests = 0;
const status = { token: 'synthetic-access-token', accessSeconds: 600, admin: {name: 'מנהל בדיקה'}, pushPublicKey: 'mock-public-key', pushEnabled: true };
const styles = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path.startsWith('/manager/session/')) {
    res.setHeader('Content-Type', 'application/json');
    if (path.endsWith('/logout')) { signedIn = false; res.end('{}'); return; }
    if (path.endsWith('/login')) signedIn = true;
    requests++;
    if (!signedIn) { res.statusCode = 401; res.end('{}'); return; }
    res.end(JSON.stringify(status)); return;
  }
  const file = new URL(path === '/manager/' ? 'manager/index.html' : path.slice(1), base);
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type', styles[file.pathname.slice(file.pathname.lastIndexOf('.'))] || 'text/html; charset=utf-8');
    res.end(body);
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
  const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'allow' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://haruzim-api.haruzim-probe.workers.dev/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/mobile-push/test')) lastPush = 'called';
    await route.fulfill({ status: 200, headers: {'Access-Control-Allow-Origin': origin}, json: { success: true, orders: [], categories: [] } });
  });
  await page.routeWebSocket('wss://haruzim-api.haruzim-probe.workers.dev/**', () => {});
  await page.goto(`${origin}/manager/?android=1`);
  await page.getByText('מנהל בדיקה', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'עוד', exact: true }).click();
  await page.getByRole('button', { name: 'חיבור והתראות', exact: true }).click();
  await page.getByRole('button', { name: 'שליחת התראת בדיקה' }).click();
  await page.getByText('התראת בדיקה נשלחה. בדקו שהיא מופיעה בטלפון.').waitFor();
  assert.equal(lastPush, 'called');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  if (process.env.HARUZIM_SCREENSHOT) await page.screenshot({ path: process.env.HARUZIM_SCREENSHOT, fullPage: true });
  await page.reload();
  await page.getByText('מנהל בדיקה', { exact: true }).waitFor();
  assert.ok(requests >= 2);
  await page.getByRole('button', {name:'התנתקות'}).click();
  await page.getByRole('heading',{name:'כניסת מנהל'}).waitFor();
  await page.reload();
  await page.getByRole('heading',{name:'כניסת מנהל'}).waitFor();
  assert.equal(await page.getByText('מנהל בדיקה', {exact:true}).isVisible(), false);
  assert.deepEqual(errors, []);
} finally { await browser.close(); server.close(); }
console.log('Mobile browser smoke passed (mocked backend and delivery).');
