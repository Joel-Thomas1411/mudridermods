// Copies shared/recipe.mjs into site/game/community/recipe.mjs so the game can import it directly.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'shared', 'recipe.mjs');
const dst = path.join(root, 'site', 'game', 'community', 'recipe.mjs');

fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.copyFileSync(src, dst);
console.log('Synced shared/recipe.mjs -> site/game/community/recipe.mjs');
