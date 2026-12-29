import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
const input = new URL('../customer-web/dist/', import.meta.url);
const output = resolve(process.argv[2]);
const read = (path) => readFile(new URL(path, input), 'utf8');
const html = await read('manager/index.html');
const mainScript = '<script type="module" src="/manager/mobile.js"></script>';
if (!html.includes(mainScript)) throw new Error('Manager script entry changed; update Android packaging.');
const packaged = html.replace(mainScript, '<script type="module" src="/manager/android-native.js"></script>')
  .replace(/^<link rel="manifest"[^>]*>\s*$/m, '')
  .replace('<h2 id="pushTitle">התראות בטלפון</h2>', '<h2 id="pushTitle">התראות האפליקציה</h2>')
  .replace('<button class="icon-btn" id="pushDisable"', '<button class="icon-btn" id="pushSettingsLink" type="button" hidden>הגדרות Android</button>\n        <button class="icon-btn" id="pushDisable"')
  .replace("  $('pushSettings').hidden = true;", "  window.haruzimAndroidReset?.();\n  $('pushSettings').hidden = true;")
  .replace(/<body>/, '<body class="android-manager-app">')
  .replace('<h1>חרוזים מרקט</h1><small>מערכת ניהול החנות</small>', '<h1>ניהול חרוזים</h1><small>מרכז הניהול</small>')
  .replace('<a class="update-card" id="nativeUpdate" hidden rel="noopener noreferrer">גרסה חדשה לאנדרואיד · להורדה ולהתקנה</a>', '<button type="button" class="update-card" id="nativeUpdate" hidden>יש עדכון לאפליקציה · להורדה והתקנה</button>')
  .replace('<div class="order-filters"', '<div id="androidOrderToolbar" class="android-order-toolbar" hidden><button id="androidCloseOrder" type="button" class="icon-btn">→ להזמנות</button><strong id="androidOrderTitle"></strong><button id="androidCallOrder" type="button" class="android-call" hidden></button></div><div class="order-filters"')
  .replace('<section class="card phone-push" id="pushSettings"', '<section class="card android-update" id="androidUpdate" hidden aria-labelledby="androidUpdateTitle"><h2 id="androidUpdateTitle">עדכוני גרסה</h2><p id="androidUpdateVersion">בודק את גרסת האפליקציה…</p><p id="androidUpdateStatus" role="status"></p><div class="update-actions"><button class="icon-btn" id="androidUpdateCheck" type="button">בדיקת עדכונים</button><button class="btn" id="androidUpdateInstall" type="button" hidden>הורדה והתקנה</button></div></section>\n    <section class="card phone-push" id="pushSettings"')
  .replace("b.textContent = open ? 'סגור פרטים ▴' : 'פרטי הזמנה ▾'; }));", "b.textContent = open ? 'סגור פרטים ▴' : 'פרטי הזמנה ▾'; window.haruzimOrderToggled?.(b.parentElement.dataset.orderId, open); }));")
  .replace('<link rel="stylesheet" href="/manager/parity.css">', '<link rel="stylesheet" href="/manager/parity.css">\n<link rel="stylesheet" href="/manager/android-ui.css">')
  .replace('פיתוח האתר</small>', 'פיתוח האפליקציה</small>');
const hashes = [...packaged.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => `'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`);
if (!hashes.length) throw new Error('No bundled manager script was found.');
const csp = ["default-src 'none'", `script-src 'self' ${hashes.join(' ')}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' https: data: blob:", "font-src 'self'", "connect-src 'self' https://haruzim-api.haruzim-probe.workers.dev wss://haruzim-api.haruzim-probe.workers.dev", "worker-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'"].join('; ');
await rm(output, { force: true, recursive: true });
await mkdir(join(output,'manager'), { recursive: true });
for (const file of ['manager/parity.css','manager/parity.js','manager/credit-assets','manager/icon-192.png','developer-footer.css','itamar-levi-symbol.svg','privacy.html']) {
  await cp(new URL(file,input), join(output,file), { recursive: true });
}
await writeFile(join(output,'manager/index.html'),packaged.replace('<meta charset="UTF-8">', `<meta charset="UTF-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`));
await cp(new URL('./android-native.js',import.meta.url), join(output,'manager/android-native.js'));

await cp(new URL('./android-ui.css',import.meta.url), join(output,'manager/android-ui.css'));
const parity = await read('manager/parity.js');
await writeFile(join(output,'manager/parity.js'),parity.replace("row.scrollIntoView({ block: 'center' });", "if (!window.haruzimOrderToggled) row.scrollIntoView({ block: 'center' });"));
