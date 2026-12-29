// Model library for the Models sidebar.
// Every .glb in site/game/props/ shows up here automatically: add a file to that
// folder, then reload the dev server or run `npm run editor:build`.
// Extra models from site/game/models/ are listed too, except bikes and rider gear.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const propFiles = import.meta.glob('../../site/game/props/*.glb', { eager: true, query: '?url', import: 'default' });
const repoTracks = import.meta.glob([
  '../../site/game/models/*.glb',
  '!../../site/game/models/bike_*',
  '!../../site/game/models/helmet*',
  '!../../site/game/models/goggles*',
], { eager: true, query: '?url', import: 'default' });

const TRAIL_MODELS = new Set(['ramp', 'kicker', 'big-kicker', 'berm', 'stairs', 'house']);
// Jump/ramp sections cut from the official level tracks (site/game/props/*.glb).
const OFFICIAL_RAMP_MODELS = new Set([
  'jump-skills-kicker', 'jump-skills-table', 'jump-skills-full', 'jump-skills-roller',
  'jump-rampage-kicker', 'jump-rampage-table', 'jump-rampage-roller',
  'jump-dream-table', 'jump-dream-kicker', 'jump-snow-roller', 'jump-snow-kicker',
  'jump-natural-table', 'jump-valparaiso-wood', 'jump-valparaiso-plank',
  'jump-aline-kicker', 'jump-aline-roller',
]);
// Props captured from the official level scenes (site/game/props/*.glb).
const LEVEL_MODELS = new Set([
  'rock-1', 'rock-2', 'rock-3', 'rock-4', 'rock-5', 'rock-6', 'rock-7', 'rock-snow', 'rock-mossy',
  'rock-mossy-2', 'rock-mossy-3', 'rock-flat', 'rock-green', 'rock-grey', 'rock-ledge', 'rock-spire',
  'boulder', 'stone-pillar',
  'tree-broadleaf', 'tree-broadleaf-small', 'pine-tall', 'pine-tall-2', 'pine-tall-3', 'pine-green-1',
  'pine-green-2', 'pine-big', 'pine-snow-small', 'pine-snow-medium', 'pine-snow-big', 'pine-snow-tiny',
  'dead-tree', 'dead-tree-small', 'palm-tree-1', 'palm-tree-2', 'sapling', 'palm-bush',
  'plant-spiky', 'plant-spiky-orange', 'plant-spiky-teal', 'plant-gold', 'flower-purple', 'flowers-yellow',
  'flower-plant-yellow', 'flower-spike-purple', 'cone-tree-purple', 'cone-tree-pink', 'cone-tree-white',
  'cone-tree-blue', 'dry-grass', 'grass-tuft', 'reed', 'weed', 'agave', 'cactus', 'fern',
  'bush-dark', 'bush-berries', 'bush-light', 'bush-flowers',
  'traffic-cone', 'tire', 'pond', 'barrier', 'log', 'hydrant', 'picnic-table', 'helicopter', 'snowcat',
  'cable-car', 'boat', 'police-car', 'wooden-bridge', 'wooden-ramp', 'wooden-steps', 'wooden-fence',
]);
const SKIP_REPO = /^bike[_-]|^helmet|^goggles/i;

const baseName = p => p.split('/').pop();
const pretty = file => file
  .replace(/\.[^.]+$/, '')
  .replace(/[._-]+/g, ' ')
  .replace(/\b\w/g, c => c.toUpperCase())
  .trim();

function collect() {
  const out = [];
  for (const [p, url] of Object.entries(propFiles)) {
    const file = baseName(p);
    const id = file.replace(/\.[^.]+$/, '');
    out.push({
      id,
      file,
      label: pretty(file),
      url,
      // Path the official game page can fetch the same file from.
      src: `/game/props/${encodeURIComponent(file)}`,
      group: TRAIL_MODELS.has(id) ? 'Trail models'
        : OFFICIAL_RAMP_MODELS.has(id) ? 'Official ramps'
        : LEVEL_MODELS.has(id) ? 'Official levels' : 'Props',
    });
  }
  for (const [p, url] of Object.entries(repoTracks)) {
    const file = baseName(p);
    if (SKIP_REPO.test(file)) continue;
    const id = file.replace(/\.[^.]+$/, '');
    out.push({ id, file, label: pretty(file), url, src: `/game/models/${encodeURIComponent(file)}`, group: 'Repo models' });
  }
  const groupOrder = ['Trail models', 'Official ramps', 'Official levels', 'Props', 'Repo models'];
  return out.sort((a, b) => {
    const g = groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group);
    return g !== 0 ? g : a.label.localeCompare(b.label);
  });
}

export const MODELS = collect();
export const MODEL_GROUPS = ['Trail models', 'Official ramps', 'Official levels', 'Props', 'Repo models']
  .map(name => ({ name, items: MODELS.filter(m => m.group === name) }))
  .filter(g => g.items.length > 0);

/**
 * Render a small preview image for each model with one off-screen renderer.
 * Returns a map of model id -> data URL. Missing entries fall back to an icon.
 */
export async function makeThumbnails(size = 112) {
  const map = {};
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(1);
    renderer.setSize(size, size, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
  } catch {
    return map;
  }
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x333a2c, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.0);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camera.position.set(3.4, 2.8, 4.6);
  camera.lookAt(0, 0.9, 0);
  const loader = new GLTFLoader();

  for (const model of MODELS) {
    try {
      const gltf = await loader.loadAsync(model.url);
      const root = gltf.scene;
      const box = new THREE.Box3().setFromObject(root);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      const center = new THREE.Vector3();
      box.getCenter(center);
      const maxDim = Math.max(sz.x, sz.y, sz.z, 0.001);
      const holder = new THREE.Group();
      root.position.set(-center.x, -box.min.y, -center.z);
      holder.add(root);
      holder.scale.setScalar(2.4 / maxDim);
      scene.add(holder);
      renderer.render(scene, camera);
      map[model.id] = renderer.domElement.toDataURL('image/png');
      scene.remove(holder);
      holder.traverse(obj => {
        obj.geometry?.dispose?.();
        if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose?.());
        else obj.material?.dispose?.();
      });
    } catch {
      // Leave this model without a thumbnail; the card shows the icon instead.
    }
  }
  renderer.dispose();
  return map;
}
