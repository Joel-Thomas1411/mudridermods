// F1-style ghost riders for Time Attack: other riders stay visible but turn see-through as they get close to you,
// so you can ride "through" a ghost without it hiding the line.
//
// Remote riders are built from shared, cached materials, so changing opacity on them directly would change it for
// every rider (and for the local one). The first time a mesh is ghosted it is given its own cloned materials, and the
// original settings are remembered so clearGhost() puts everything back exactly.
//
// No three.js imports: it only touches standard Object3D/Material properties, so it can be tested without a renderer.

const KEY = 'mrGhost';
export const GHOST = Object.freeze({
  NEAR: 2.5,      // metres: at this distance or closer the ghost is at its most see-through
  FAR: 14,        // metres: at this distance or further it is at its most solid
  MIN_OPACITY: 0.2,
  MAX_OPACITY: 0.7
});

// Opacity for a ghost `d` metres away: smoothstep between MIN (close) and MAX (far).
export function ghostOpacity(d) {
  if (!Number.isFinite(d)) return GHOST.MAX_OPACITY;
  const t = Math.min(1, Math.max(0, (d - GHOST.NEAR) / (GHOST.FAR - GHOST.NEAR)));
  const s = t * t * (3 - 2 * t);
  return GHOST.MIN_OPACITY + (GHOST.MAX_OPACITY - GHOST.MIN_OPACITY) * s;
}

function own(mesh) {
  let g = mesh.userData[KEY];
  if (g) return g;
  const originals = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const clones = originals.map(m => m.clone());
  g = {
    clones,
    base: clones.map(m => ({ transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite })),
    cast: mesh.castShadow,
    on: false
  };
  mesh.material = Array.isArray(mesh.material) ? clones : clones[0];
  mesh.userData[KEY] = g;
  return g;
}

// Make every mesh under `root` translucent at `opacity` (0..1).
export function applyGhost(root, opacity) {
  root.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const g = own(o);
    g.clones.forEach((m, i) => {
      const wasOn = g.on;
      m.opacity = g.base[i].opacity * opacity;
      if (!wasOn) {
        m.transparent = true;
        m.depthWrite = false;    // a see-through rider must not hide the track behind it
        m.needsUpdate = true;    // transparency changes the shader, so the first switch needs a refresh
      }
    });
    g.on = true;
    o.castShadow = false;        // ghosts leave no shadow
  });
}

// Put every ghosted mesh under `root` back to its original look.
export function clearGhost(root) {
  root.traverse(o => {
    const g = o.userData?.[KEY];
    if (!g || !g.on) return;
    g.clones.forEach((m, i) => {
      m.transparent = g.base[i].transparent;
      m.opacity = g.base[i].opacity;
      m.depthWrite = g.base[i].depthWrite;
      m.needsUpdate = true;
    });
    o.castShadow = g.cast;
    g.on = false;
  });
}
