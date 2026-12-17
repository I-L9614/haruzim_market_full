import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const manager = join(dist, 'manager');
const htmlFile = join(manager, 'index.html');
const html = readFileSync(htmlFile, 'utf8');
const hash = createHash('sha256');
for (const f of readdirSync(manager, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => join(e.parentPath, e.name)).sort()) {
  hash.update(f.slice(manager.length));
  hash.update(readFileSync(f));
}
for (const f of ['developer-footer.css', 'itamar-levi-symbol.svg']) hash.update(readFileSync(join(dist, f)));
const revision = hash.digest('hex').slice(0, 20);
if (!html.includes('MANAGER_BUILD_REVISION')) throw new Error('Missing manager revision marker');
writeFileSync(htmlFile, html.replace('MANAGER_BUILD_REVISION', revision));
writeFileSync(join(manager, 'revision.json'), JSON.stringify({ revision }) + '\n');
