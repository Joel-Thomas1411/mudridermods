// Updates SHA-256 hashes and byte sizes in window.__mrAudit inside site/index.html and site/game/index.html,
// and in the file list of site/check.html.
// Usage: node scripts/update-audit.mjs
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = [
  { file: path.join(root, 'site', 'index.html'), re: /const expected=(\[.*?\]);/, name: 'expected' },
  { file: path.join(root, 'site', 'game', 'index.html'), re: /const expected=(\[.*?\]);/, name: 'expected' },
  { file: path.join(root, 'site', 'check.html'), re: /const files=(\[.*?\]);/, name: 'files' },
];

// Production serves the Git blob, not the Windows working-tree copy. A tracked file can be stored with
// LF or CRLF line endings, so hash the ending style of its Git blob to keep the audit correct after deploy.
const TEXT_FILE = /\.(?:js|mjs|cjs|css|html|json|txt|svg)$/i;
function storedEol(filePath) {
  try {
    const rel = path.relative(root, filePath).split(path.sep).join('/');
    const out = execFileSync('git', ['ls-files', '--eol', '--', rel], { cwd: root, encoding: 'utf8' }).trim();
    const m = /^i\/(\S+)/.exec(out);
    return m ? m[1] : null;
  } catch {
    return null; // not a Git checkout
  }
}
function deployedBytes(filePath, buf) {
  if (!TEXT_FILE.test(filePath)) return buf;
  const eol = storedEol(filePath);
  if (eol === null) return buf;
  if (!['lf', 'crlf'].includes(eol)) return buf;
  const lf = buf.toString('utf8').replace(/\r\n/g, '\n');
  return Buffer.from(eol === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf, 'utf8');
}

for (const target of targets) {
  const html = fs.readFileSync(target.file, 'utf8');
  const match = html.match(target.re);
  if (!match) {
    console.warn(`No ${target.name} array found in ${path.relative(root, target.file)}`);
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
    const buf = deployedBytes(filePath, fs.readFileSync(filePath));
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    if (entry.hash !== hash || entry.size !== buf.length) {
      entry.hash = hash;
      entry.size = buf.length;
      changed++;
      console.log(`Updated ${entry.path} in ${path.relative(root, target.file)} (${buf.length} bytes, ${hash.slice(0, 12)}…)`);
    }
  }
  if (changed > 0) {
    const updated = html.replace(target.re, `const ${target.name}=${JSON.stringify(entries)};`);
    fs.writeFileSync(target.file, updated, 'utf8');
  } else {
    console.log(`No audit changes needed in ${path.relative(root, target.file)}`);
  }
}
