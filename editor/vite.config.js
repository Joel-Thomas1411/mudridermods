import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

export default defineConfig({
  base: '/level-editor/',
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
