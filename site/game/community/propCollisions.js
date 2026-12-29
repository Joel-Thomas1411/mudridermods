// Collisions for editor sidebar models in the official game page (drafts, Test Ride and published levels).
//
// The official physics engine already supports two hooks on the track object:
//   track.solidAt(x, y, z)  -> true means a solid hit (the rider crashes with "impact")
//   track.surfaceAt(s, d)   -> ground height in track coordinates
// We wrap both hooks after the engine is created.
//
// Rideable models raise the ground under the rider:
//   ramp, kicker, big-kicker, stairs, berm, jump-* models, wooden bridge/ramp/steps
// Blocking models crash the rider on contact:
//   house, rock, big-rock, trees, logs, sign, deck, ladder, post, bucket, stones,
//   traffic-cone, tire, rock-flat, wooden-fence, cactus, agave, repo models
// Grass, small plants and bushes have no collision.

// Curved berm parameters. Keep in sync with scripts/make-props.mjs.
const BERM = { rIn: 1.1, rOut: 2.9, halfAngle: 1.15, endFade: 0.3, height: 1.8 };
const BERM_X_MAX = BERM.rOut * Math.sin(BERM.halfAngle);
const BERM_Z_MIN = BERM.rIn * Math.cos(BERM.halfAngle);
const BERM_Z_MAX = BERM.rOut;
const BERM_RAW_MAX = Math.max(BERM_X_MAX * 2, BERM_Z_MAX - BERM_Z_MIN, BERM.height);
const BERM_NORM = 4 / BERM_RAW_MAX;
const BERM_CZ = (BERM_Z_MIN + BERM_Z_MAX) / 2;

const RIDE_KIND = {
  ramp: 'ramp',
  kicker: 'ramp',
  'big-kicker': 'ramp',
  stairs: 'ramp',
  berm: 'berm',
};
// Rideable models whose top-surface height profile comes from the model itself
// (set in CustomMapPage makePropGroup). This covers the jump/ramp models cut
// from the official levels and the wooden bridge, ramp and steps.
const RIDE_PROFILE = new Set([
  'jump-skills-kicker', 'jump-skills-table', 'jump-skills-full', 'jump-skills-roller',
  'jump-rampage-kicker', 'jump-rampage-table', 'jump-rampage-roller',
  'jump-dream-table', 'jump-dream-kicker', 'jump-snow-roller', 'jump-snow-kicker',
  'jump-natural-table', 'jump-valparaiso-wood', 'jump-valparaiso-plank',
  'jump-aline-kicker', 'jump-aline-roller',
  'wooden-bridge', 'wooden-ramp', 'wooden-steps',
]);

const NO_SOLID = new Set(['grass', 'bush']);
const TRUNK_LIKE = new Set(['tree', 'pine']);
const POST_LIKE = new Set(['trail-sign']);
// Models captured from the official levels. Trees get a round trunk blocker.
const LEVEL_TREES = new Set([
  'tree-broadleaf', 'tree-broadleaf-small', 'pine-tall', 'pine-tall-2', 'pine-tall-3',
  'pine-green-1', 'pine-green-2', 'pine-big', 'pine-snow-small', 'pine-snow-medium',
  'pine-snow-big', 'pine-snow-tiny', 'dead-tree', 'dead-tree-small', 'palm-tree-1',
  'palm-tree-2', 'sapling',
]);
// Small plants, ground cover and the flat water plane have no collision.
const LEVEL_DECOR = new Set([
  'plant-spiky', 'plant-spiky-orange', 'plant-spiky-teal', 'plant-gold', 'flower-purple', 'flowers-yellow',
  'flower-plant-yellow', 'flower-spike-purple', 'cone-tree-purple', 'cone-tree-pink', 'cone-tree-white',
  'cone-tree-blue', 'dry-grass', 'grass-tuft', 'reed', 'weed', 'fern', 'palm-bush',
  'bush-dark', 'bush-berries', 'bush-light', 'bush-flowers', 'pond',
]);

function modelName(prop) {
  const raw = (typeof prop?.src === 'string' && prop.src) || prop?.name || '';
  return raw.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
}

export function createPropPhysics(instance) {
  const track = instance?.track;
  const solids = [];
  const rideables = [];
  const frame = { x: 0, y: 0, z: 0, tx: 1, tz: 0, k: 0, bank: 0, flat: 0 };
  const baseSolidAt = typeof track?.solidAt === 'function' ? track.solidAt.bind(track) : null;
  const baseSurfaceAt = typeof track?.surfaceAt === 'function' ? track.surfaceAt.bind(track) : null;

  function add(prop, outer) {
    if (!outer) return;
    const dims = outer.userData?.localDims;
    if (!dims) return;
    const base = modelName(prop);
    const scale = outer.scale.x || 1;
    const rot = outer.rotation.y || 0;
    const info = {
      base,
      pos: outer.position,
      rot,
      cos: Math.cos(rot),
      sin: Math.sin(rot),
      halfX: dims.w * scale / 2,
      halfZ: dims.d * scale / 2,
      height: dims.h * scale,
      scale,
    };
    if (RIDE_KIND[base] || RIDE_PROFILE.has(base)) {
      info.kind = RIDE_KIND[base] || 'profile';
      if (info.kind === 'profile') info.profile = outer.userData?.rideProfile || null;
      rideables.push(info);
      return;
    }
    if (NO_SOLID.has(base) || LEVEL_DECOR.has(base)) return;
    if (TRUNK_LIKE.has(base) || LEVEL_TREES.has(base) || POST_LIKE.has(base)) {
      info.kind = 'circle';
      const factor = TRUNK_LIKE.has(base) || LEVEL_TREES.has(base) ? 0.15 : 0.2;
      info.radius = Math.max(0.25, Math.min(dims.w, dims.d) * scale * factor);
    } else {
      info.kind = 'box';
      if (base === 'house') {
        info.halfX *= 0.92;
        info.halfZ *= 0.92;
      }
    }
    solids.push(info);
  }

  function hitsSolid(p, x, y, z) {
    if (y < p.pos.y - 0.02 || y > p.pos.y + p.height + 0.05) return false;
    const dx = x - p.pos.x;
    const dz = z - p.pos.z;
    if (p.kind === 'circle') return dx * dx + dz * dz <= p.radius * p.radius;
    const lx = p.cos * dx - p.sin * dz;
    const lz = p.sin * dx + p.cos * dz;
    return Math.abs(lx) <= p.halfX && Math.abs(lz) <= p.halfZ;
  }

  function rideHeight(p, wx, wz) {
    const dx = wx - p.pos.x;
    const dz = wz - p.pos.z;
    const lx = p.cos * dx - p.sin * dz;
    const lz = p.sin * dx + p.cos * dz;
    if (p.kind === 'ramp') {
      if (Math.abs(lx) > p.halfX || lz < -p.halfZ || lz > p.halfZ) return 0;
      const t = (lz + p.halfZ) / (2 * p.halfZ);
      return p.height * t;
    }
    if (p.kind === 'profile') {
      if (Math.abs(lx) > p.halfX || lz < -p.halfZ || lz > p.halfZ) return 0;
      const prof = p.profile;
      if (!prof || prof.length < 2) return 0;
      const f = ((lz + p.halfZ) / (2 * p.halfZ)) * (prof.length - 1);
      const i = Math.min(prof.length - 2, Math.max(0, Math.floor(f)));
      const frac = f - i;
      return p.height * (prof[i] * (1 - frac) + prof[i + 1] * frac);
    }
    // Curved banked berm.
    const k = BERM_NORM * p.scale;
    if (!(k > 0)) return 0;
    const rx = lx / k;
    const rz = lz / k + BERM_CZ;
    const r = Math.hypot(rx, rz);
    if (r < BERM.rIn || r > BERM.rOut) return 0;
    const theta = Math.atan2(rx, rz);
    if (Math.abs(theta) > BERM.halfAngle) return 0;
    const t = (r - BERM.rIn) / (BERM.rOut - BERM.rIn);
    let a = (BERM.halfAngle - Math.abs(theta)) / BERM.endFade;
    a = Math.max(0, Math.min(1, a));
    a = a * a * (3 - 2 * a);
    return BERM.height * t * a * k;
  }

  if (track && baseSurfaceAt) {
    track.surfaceAt = function surfaceAtWithProps(s, d, out) {
      const base = baseSurfaceAt(s, d, out);
      if (!rideables.length || typeof track.sample !== 'function') return base;
      track.sample(s, frame);
      const wx = frame.x + frame.tz * d;
      const wz = frame.z - frame.tx * d;
      let extra = 0;
      for (const p of rideables) {
        const h = rideHeight(p, wx, wz);
        if (h > extra) extra = h;
      }
      return base + extra;
    };
  }

  if (track) {
    track.solidAt = function solidAtWithProps(x, y, z) {
      if (baseSolidAt && baseSolidAt(x, y, z)) return true;
      for (const p of solids) if (hitsSolid(p, x, y, z)) return true;
      return false;
    };
  }

  return {
    add,
    clear() {
      solids.length = 0;
      rideables.length = 0;
    },
    dispose() {
      solids.length = 0;
      rideables.length = 0;
      if (!track) return;
      if (baseSurfaceAt) track.surfaceAt = baseSurfaceAt;
      if (baseSolidAt) track.solidAt = baseSolidAt;
    },
  };
}
