import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
const out = process.argv[2];
if (!out) throw new Error('Pass the output HTML path.');
const root = new URL('../dist/', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const [markup, parityCSS, parityJS, creditCSS, creditJS, shellJS, footerCSS, fixture] = await Promise.all([
  ...['manager/index.html','manager/parity.css','manager/parity.js','manager/credit-assets/credit.css','manager/credit-assets/credit.js','manager/mobile.js','developer-footer.css'].map(read),
  readFile(new URL('./fixtures/manager-review.js', import.meta.url), 'utf8')
]);
const demoPhotos = await Promise.all(['date','almond','pistachio'].map(async name => 'data:image/webp;base64,' + (await readFile(new URL('./fixtures/review-photos/' + name + '.webp', import.meta.url))).toString('base64')));
const css = content => `<style>${content}</style>`;
const script = content => `<script>${content.replaceAll(/<\/script/gi, '<\\/script')}</script>`;
const demo = markup
  .replace('<title>ניהול חנות | חרוזים מרקט</title>', '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; connect-src \'none\'; form-action \'none\'">\n<title>ניהול חרוזים · גרסת בדיקה</title>')
  .replace(/<link rel="(?:manifest|icon|apple-touch-icon)"[^>]+>\n/g, '')
  .replace('<link rel="stylesheet" href="/manager/credit-assets/credit.css">', () => css(creditCSS))
  .replace('<link rel="stylesheet" href="/manager/parity.css">', () => css(parityCSS))
  .replace('<link rel="stylesheet" href="/developer-footer.css" />', () => css(footerCSS + '\n.review-note{background:#e4eddf;color:#31563d;text-align:center;font-size:.75rem;font-weight:700;padding:8px 12px;}.review-note a{color:inherit}.il-footer{display:none}'))
  .replace('<body>', () => `<body><div class="review-note">גרסת בדיקה · נתונים ותמונות להמחשה בלבד · ללא חיבור לחנות\n <a href="#manager" id="reviewRole">הצגה כמנהל רגיל</a></div>${script('window.haruzimDemoPhotos=' + JSON.stringify(demoPhotos) + ';' + fixture)}${script('const reviewLink=document.getElementById("reviewRole");if(location.hash.includes("manager")){reviewLink.textContent="הצגה כמנהל ראשי";reviewLink.href="#owner";}window.addEventListener("hashchange",()=>location.reload());')}`)
  .replace('<script src="/manager/parity.js"></script>', () => script(parityJS))
  .replace('<script type="module" src="/manager/mobile.js"></script>', () => `<script type="module">${shellJS.replace("if ('serviceWorker' in navigator) registration", "if (false) registration").replace("mobileStatus('התראת בדיקה נשלחה. בדקו שהיא מופיעה בטלפון.');", "mobileStatus('זו הדגמה בלבד. לא נשלחה התראה לטלפון.');")}</script>`)
  .replace('<script type="module" src="/manager/credit-assets/credit.js"></script>', () => `<script type="module">${creditJS.replaceAll(/<\/script/gi, '<\\/script')}</script>`)
  .replace(/<footer class="il-footer"[\s\S]*?<\/footer>/, '');
if (/^<(script[^>]*src=|link[^>]*href=)/m.test(demo)) throw new Error('Review HTML depends on external assets.');
await writeFile(resolve(out), demo);
