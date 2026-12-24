// Updates SHA-256 hashes and byte sizes in window.__mrAudit inside site/index.html and site/game/index.html.
// Usage: node scripts/update-audit.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const htmlFiles = [
  path.join(root, 'site', 'index.html'),
  path.join(root, 'site', 'game', 'index.html'),
];

const targetRe = /const expected=(\[.*?\]);/;

for (const htmlPath of htmlFiles) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const match = html.match(targetRe);
  if (!match) {
    console.warn(`No expected array found in ${path.relative(root, htmlPath)}`);
    continue;
  }
  const entries = JSON.parse(match[1]);
  let changed = 0;
  for (const entry of entries) {
    const filePath = path.join(root, 'site', entry.path.replace(/^\/+/, ''));
    if (!fs.existsSync(filePath)) {
      console.warn(`Missing asset: ${entry.path}`);
      continue;
    }
    const buf = fs.readFileSync(filePath);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    if (entry.hash !== hash || entry.size !== buf.length) {
      entry.hash = hash;
      entry.size = buf.length;
      changed++;
      console.log(`Updated ${entry.path} in ${path.relative(root, htmlPath)} (${buf.length} bytes, ${hash.slice(0, 12)}…)`);
    }
  }
  if (changed > 0) {
    const updated = html.replace(targetRe, `const expected=${JSON.stringify(entries)};`);
    fs.writeFileSync(htmlPath, updated, 'utf8');
  } else {
    console.log(`No audit changes needed in ${path.relative(root, htmlPath)}`);
  }
}
