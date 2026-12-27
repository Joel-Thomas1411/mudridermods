import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const siteRoot = path.resolve(repoRoot, 'site');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

// Dev only: serve the built game files from site/ so the editor can load the
// official engine bundle from /game/assets/ and models from /models/.
function serveSiteFiles() {
  return {
    name: 'serve-site-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url || '').split('?')[0]);
        let rel = null;
        if (url === '/game/custom' || url === '/game/custom/') rel = 'game/index.html';
        else if (url.startsWith('/game/')) rel = url.slice(1);
        else if (url.startsWith('/models/')) rel = 'game/models/' + url.slice('/models/'.length);
        else if (url.startsWith('/private/')) rel = url.slice(1);
        if (!rel) return next();
        const file = path.resolve(siteRoot, rel);
        if (!file.startsWith(siteRoot)) return next();
        fs.stat(file, (err, stat) => {
          if (err || !stat.isFile()) return next();
          res.setHeader('content-type', TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
          fs.createReadStream(file).pipe(res);
        });
      });
    },
  };
}

export default defineConfig({
  base: '/level-editor/',
  plugins: [serveSiteFiles()],
  resolve: {
    alias: {
      '@recipe': path.resolve(repoRoot, 'shared/recipe.mjs'),
      '@course-builder': path.resolve(repoRoot, 'site/game/community/courseBuilder.js'),
    },
  },
  build: {
    outDir: path.resolve(repoRoot, 'site/level-editor'),
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    port: 5173,
    fs: {
      allow: [repoRoot],
    },
  },
});
