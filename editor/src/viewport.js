// 3D preview of the course, built with three.js.
// Scene data comes from the same buildCourse() and buildGenericTerrain() output
// that /game/custom uses (through @course-builder), so the editor never draws
// a separate track ribbon from its own math.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildCourse, buildGenericTerrain } from '@course-builder';
import { gradeSpans, piecePlacement, pieceExtent } from './store.js';
import { el, mdButton, mdIconButton } from './ui.js';

const SURFACE_COLORS = {
  dirt: 0x8d6e63,
  hardpack: 0xa1887f,
  rock: 0x78909c,
  asphalt: 0x455a64,
  concrete: 0x90a4ae,
  cobble: 0x6d4c41,
  piste: 0x5c9cd8,
  powder: 0x81d4fa,
  crud: 0x7986cb,
  foam: 0xf06292,
};
const SELECT_COLOR = 0xffc83d;
const BASE_HALF_WIDTH = 3;

const smoothstep = (a, b, x) => {
  if (b === a) return x >= b ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function safeBuild(recipe) {
  try {
    const track = buildCourse(recipe);
    const terrain = buildGenericTerrain(track);
    return { track, terrain };
  } catch {
    return null;
  }
}

function disposeGroup(group) {
  group.traverse(obj => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
      else obj.material.dispose();
    }
  });
  group.clear();
}

function terrainGeometry(terrain) {
  const { originX, originZ, cell, nx, nz, h } = terrain;
  const positions = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      const o = idx * 3;
      positions[o] = originX + i * cell;
      positions[o + 1] = h[idx] / 10; // decimetres -> metres
      positions[o + 2] = originZ + j * cell;
    }
  }
  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let k = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

function halfWidthAt(track, i) {
  let half = BASE_HALF_WIDTH;
  for (const w of track.widths || []) {
    if (i < w.from || i > w.to) continue;
    const span = Math.max(1, w.to - w.from);
    const ease = Math.min(w.ease ?? 0, span / 2);
    const wIn = ease > 0 ? smoothstep(w.from, w.from + ease, i) : 1;
    const wOut = ease > 0 ? 1 - smoothstep(w.to - ease, w.to, i) : 1;
    const t = Math.min(wIn, wOut);
    half = Math.max(half, BASE_HALF_WIDTH + (w.half - BASE_HALF_WIDTH) * t);
  }
  return half;
}

function surfaceAt(track, i) {
  for (const s of track.surfaces || []) {
    if (i >= s.from && i <= s.to) return s.kind;
  }
  return 'hardpack';
}

function trackGeometry(track) {
  const n = track.x.length;
  const positions = new Float32Array(n * 2 * 3);
  const colors = new Float32Array(n * 2 * 3);
  const color = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const iA = Math.max(0, i - 1);
    const iB = Math.min(n - 1, i + 1);
    let tx = track.x[iB] - track.x[iA];
    let tz = track.z[iB] - track.z[iA];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    const nxv = tz;
    const nzv = -tx;
    const half = halfWidthAt(track, i);
    const bank = ((track.bank?.[i] ?? 0) * Math.PI) / 180;
    const lift = Math.sin(bank) * half;
    const y = track.h[i] + 0.08;
    const lx = track.x[i] + nxv * half;
    const lz = track.z[i] + nzv * half;
    const rx = track.x[i] - nxv * half;
    const rz = track.z[i] - nzv * half;
    positions.set([lx, y + lift, lz, rx, y - lift, rz], i * 6);
    const kind = surfaceAt(track, i);
    color.setHex(SURFACE_COLORS[kind] ?? SURFACE_COLORS.hardpack);
    colors.set([color.r, color.g, color.b, color.r, color.g, color.b], i * 6);
  }
  const indices = [];
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, c, b, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Metres along the course for a piece, used to place its marker / selection ring.
function pieceMidpoint(recipe, track, selection) {
  if (!selection) return null;
  const { kind, index } = selection;
  const item = recipe[kind]?.[index];
  if (!item) return null;
  const n = track.x.length;
  const clampS = s => Math.max(0, Math.min(n - 1, Math.round(s)));
  if (kind === 'grades') {
    const sp = gradeSpans(recipe)[index];
    return sp ? clampS((sp.start + sp.end) / 2) : null;
  }
  if (kind === 'turns') return clampS(item.at + item.len / 2);
  if (kind === 'jumps') return clampS(item.at + item.up + item.table / 2);
  if (kind === 'widths' || kind === 'surfaces') return clampS((item.from + item.to) / 2);
  return null;
}

function worldPoint(track, s) {
  const i = Math.max(0, Math.min(track.x.length - 1, Math.round(s)));
  return new THREE.Vector3(track.x[i], track.h[i] + 0.3, track.z[i]);
}

export function createViewport({ host, store, onPropsChange }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0f17);
  scene.fog = new THREE.Fog(0x0b0f17, 900, 2600);

  const camera = new THREE.PerspectiveCamera(52, 1, 0.5, 8000);
  camera.position.set(-60, 60, 90);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.screenSpacePanning = true;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 6;
  controls.maxDistance = 4000;

  const hemi = new THREE.HemisphereLight(0xcfe0ff, 0x26331d, 1.15);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(120, 260, 80);
  scene.add(sun);

  const courseGroup = new THREE.Group();
  scene.add(courseGroup);

  // 3D props (dropped .glb files) live in their own group, outside the recipe.
  const propsGroup = new THREE.Group();
  scene.add(propsGroup);
  // Ghost preview for pieces dragged from the palette or moved along the track.
  const ghostGroup = new THREE.Group();
  scene.add(ghostGroup);
  let ghostKey = '';
  let draggingPiece = null;
  let groundTargets = [];
  let propCounter = 0;
  let selectedProp = null;
  const props = [];

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pickables = [];
  let track = null;
  let recipe = null;
  let selectionRing = null;
  let markerRadius = 2;
  let fitted = false;
  let active = true;
  let follow = false;
  let raf = 0;
  let downAt = null;
  let lastW = 0;
  let lastH = 0;

  // --- Viewport overlays (drop hint, drop mask, selected prop toolbar) ---
  const HINT_TEXT = 'Drag a model from the Models sidebar into the viewport';
  const MODEL_MIME = 'application/x-mr-model';
  const PIECE_MIME = 'application/x-mr-piece';
  const dropHint = el('div', { class: 'ed-viewport-hint' }, HINT_TEXT);
  const dropMask = el('div', { class: 'ed-drop-mask' }, 'Release to add the 3D prop');
  const propName = el('span', { class: 'ed-prop-name' });
  const propBar = el('div', { class: 'ed-prop-bar', role: 'toolbar', 'aria-label': 'Selected 3D prop' },
    propName,
    mdIconButton({ icon: 'rotateL', label: 'Rotate left', variant: 'tonal', title: 'Rotate left 90°', onClick: () => rotateProp(-Math.PI / 2) }),
    mdIconButton({ icon: 'rotateR', label: 'Rotate right', variant: 'tonal', title: 'Rotate right 90°', onClick: () => rotateProp(Math.PI / 2) }),
    mdIconButton({ icon: 'minus', label: 'Make smaller', variant: 'tonal', title: 'Make smaller', onClick: () => scaleProp(0.8) }),
    mdIconButton({ icon: 'plus', label: 'Make larger', variant: 'tonal', title: 'Make larger', onClick: () => scaleProp(1.25) }),
    mdButton({ label: 'Remove', variant: 'outlined', icon: 'trash', onClick: () => removeProp(selectedProp) }),
  );
  propBar.hidden = true;
  host.append(dropHint, dropMask, propBar);

  let statusEl = null;
  function showStatus(msg) {
    if (msg && !statusEl) {
      statusEl = document.createElement('div');
      statusEl.className = 'ed-viewport-msg';
      host.append(statusEl);
    }
    if (statusEl) {
      statusEl.textContent = msg || '';
      statusEl.hidden = !msg;
    }
  }

  function makeMarker(geo, color, x, y, z, meta) {
    const mat = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.userData = meta;
    courseGroup.add(mesh);
    if (meta.kind) pickables.push(mesh);
    return mesh;
  }

  function buildCourseObjects() {
    disposeGroup(courseGroup);
    pickables = [];
    selectionRing = null;
    track = null;
    recipe = null;

    const { recipe: rec } = store.getState();
    const built = safeBuild(rec);
    if (!built || !built.track.x.length) {
      showStatus('Fix recipe errors to preview the course.');
      return;
    }
    showStatus('');
    track = built.track;
    recipe = rec;
    const { terrain } = built;

    // Terrain from buildGenericTerrain, same heightmap the game uses.
    const terrainMat = new THREE.MeshStandardMaterial({ color: 0x3c5a35, roughness: 1, metalness: 0 });
    const terrainMesh = new THREE.Mesh(terrainGeometry(terrain), terrainMat);
    terrainMesh.name = 'terrain';
    courseGroup.add(terrainMesh);

    // Track ribbon from buildCourse output (x, z, h, bank, widths, surfaces).
    const trackMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const trackMesh = new THREE.Mesh(trackGeometry(track), trackMat);
    trackMesh.name = 'track';
    courseGroup.add(trackMesh);
    groundTargets = [terrainMesh, trackMesh];

    // Size markers relative to the course so they stay visible from afar.
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < track.x.length; i++) {
      minX = Math.min(minX, track.x[i]); maxX = Math.max(maxX, track.x[i]);
      minZ = Math.min(minZ, track.z[i]); maxZ = Math.max(maxZ, track.z[i]);
    }
    const span = Math.max(maxX - minX, maxZ - minZ, 60);
    markerRadius = Math.max(1.5, Math.min(9, span * 0.011));
    const r = markerRadius;

    // Start and finish markers.
    const poleGeo = new THREE.CylinderGeometry(r * 0.1, r * 0.1, r * 5, 8);
    const endGeo = new THREE.SphereGeometry(r * 0.5, 12, 10);
    const s0 = worldPoint(track, 0);
    makeMarker(poleGeo, 0x35d07f, s0.x, s0.y + r * 2.5, s0.z, { kind: 'grades', index: 0 });
    makeMarker(endGeo, 0x35d07f, s0.x, s0.y + r * 5.4, s0.z, { kind: 'grades', index: 0 });
    const lastGrade = (recipe.grades?.length ?? 1) - 1;
    const sN = worldPoint(track, track.x.length - 1);
    makeMarker(poleGeo, 0xff5a5a, sN.x, sN.y + r * 2.5, sN.z, { kind: 'grades', index: lastGrade });
    makeMarker(endGeo, 0xff5a5a, sN.x, sN.y + r * 5.4, sN.z, { kind: 'grades', index: lastGrade });

    // Turn markers (cone) and jump markers (box).
    const turnGeo = new THREE.ConeGeometry(r * 0.6, r * 1.8, 12);
    (recipe.turns || []).forEach((t, idx) => {
      const p = worldPoint(track, t.at + t.len / 2);
      const color = t.kind === 'off' ? 0xab47bc : t.kind === 'flat' ? 0x90a4ae : 0x4caf50;
      makeMarker(turnGeo, color, p.x, p.y + r * 0.9, p.z, { kind: 'turns', index: idx });
    });
    const jumpGeo = new THREE.BoxGeometry(r * 1.4, r * 1.4, r * 1.4);
    (recipe.jumps || []).forEach((j, idx) => {
      const p = worldPoint(track, j.at + j.up + j.table / 2);
      const color = j.kind === 'table' ? 0xffb300 : 0x26c6da;
      const m = makeMarker(jumpGeo, color, p.x, p.y + r * 0.9 + j.height * 0.5, p.z, { kind: 'jumps', index: idx });
      m.rotation.y = Math.PI / 4;
    });

    // Highlight ring geometry for the selected piece.
    selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(r * 1.7, r * 2.5, 32),
      new THREE.MeshBasicMaterial({ color: SELECT_COLOR, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
    );
    selectionRing.rotation.x = -Math.PI / 2;
    selectionRing.visible = false;
    courseGroup.add(selectionRing);

    updateSelection();
    if (!fitted) fit();
  }

  function updateSelection() {
    const { recipe: rec, selection } = store.getState();
    if (!track || !selectionRing) return;
    for (const m of pickables) {
      const isSel = selection && m.userData.kind === selection.kind && m.userData.index === selection.index;
      m.scale.setScalar(isSel ? 1.35 : 1);
    }
    const s = pieceMidpoint(rec, track, selection);
    if (s === null) {
      selectionRing.visible = false;
      return;
    }
    const p = worldPoint(track, s);
    selectionRing.position.set(p.x, p.y + 0.15, p.z);
    selectionRing.visible = true;
  }

  function resize() {
    const rect = host.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (w === lastW && h === lastH) return;
    lastW = w;
    lastH = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function render() {
    if (!active) return;
    resize();
    controls.update();
    renderer.render(scene, camera);
  }

  function fit() {
    if (!track || !track.x.length) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minH = Infinity, maxH = -Infinity;
    for (let i = 0; i < track.x.length; i++) {
      minX = Math.min(minX, track.x[i]); maxX = Math.max(maxX, track.x[i]);
      minZ = Math.min(minZ, track.z[i]); maxZ = Math.max(maxZ, track.z[i]);
      minH = Math.min(minH, track.h[i]); maxH = Math.max(maxH, track.h[i]);
    }
    const center = new THREE.Vector3((minX + maxX) / 2, (minH + maxH) / 2, (minZ + maxZ) / 2);
    const spanX = Math.max(20, maxX - minX);
    const spanZ = Math.max(20, maxZ - minZ);
    const radius = Math.max(spanX, spanZ, (maxH - minH) * 2) * 0.62;
    const fov = (camera.fov * Math.PI) / 180;
    const dist = Math.max(40, (radius / Math.tan(fov / 2)) * 1.15);
    const az = -0.65;
    const el = 0.55;
    camera.position.set(
      center.x + Math.sin(az) * Math.cos(el) * dist,
      center.y + Math.sin(el) * dist,
      center.z + Math.cos(az) * Math.cos(el) * dist,
    );
    controls.target.copy(center);
    controls.update();
    fitted = true;
    render();
  }

  function loop() {
    raf = 0;
    if (!active || document.hidden) return;
    if (follow && track) {
      const { recipe: rec, selection } = store.getState();
      const s = pieceMidpoint(rec, track, selection);
      if (s !== null) {
        const want = worldPoint(track, s);
        const delta = want.clone().sub(controls.target).multiplyScalar(0.14);
        controls.target.add(delta);
        camera.position.add(delta);
      }
    }
    render();
    raf = requestAnimationFrame(loop);
  }

  function startLoop() {
    if (!raf && active) raf = requestAnimationFrame(loop);
  }

  // Orbit controls use left-drag; right-drag / shift-drag pans; wheel zooms.
  controls.addEventListener('change', () => { if (active) renderer.render(scene, camera); });

  // --- 3D props from dropped .glb / .gltf files (editor only, outside the recipe) ---
  const propLoader = new GLTFLoader();
  let propDrag = null;
  let markerDrag = null;
  let suppressMarkerClick = false;
  let hintTimer = 0;

  function flashHint(msg) {
    dropHint.textContent = msg;
    dropHint.classList.add('is-flash');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      dropHint.textContent = HINT_TEXT;
      dropHint.classList.remove('is-flash');
    }, 3200);
  }

  function groundPoint(clientX, clientY) {
    if (!groundTargets.length) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(groundTargets, false);
    return hits.length ? hits[0].point : null;
  }

  function snapToTrack(point) {
    if (!track || !track.x.length || !point) return 0;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < track.x.length; i++) {
      const dx = track.x[i] - point.x;
      const dz = track.z[i] - point.z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // Show a translucent strip over the track from `at` to `at + span` (whole metres).
  function showGhost(kind, at, span) {
    if (!track || !track.x.length) return;
    const n = track.x.length;
    const s0 = Math.max(0, Math.min(n - 1, Math.round(at)));
    const s1 = Math.max(s0, Math.min(n - 1, Math.round(at + Math.max(0, span || 0))));
    const key = `${kind}|${s0}|${s1}|${n}`;
    if (ghostKey === key) return;
    ghostKey = key;
    disposeGroup(ghostGroup);
    if (s1 > s0) {
      const count = s1 - s0 + 1;
      const pos = new Float32Array(count * 2 * 3);
      const half = kind === 'width' ? 5.5 : 3.2;
      for (let j = 0; j < count; j++) {
        const i = s0 + j;
        const iA = Math.max(0, i - 1);
        const iB = Math.min(n - 1, i + 1);
        let tx = track.x[iB] - track.x[iA];
        let tz = track.z[iB] - track.z[iA];
        const tl = Math.hypot(tx, tz) || 1;
        tx /= tl; tz /= tl;
        const nxv = tz, nzv = -tx;
        const y = track.h[i] + 0.4;
        pos.set([track.x[i] + nxv * half, y, track.z[i] + nzv * half, track.x[i] - nxv * half, y, track.z[i] - nzv * half], j * 6);
      }
      const idx = [];
      for (let j = 0; j < count - 1; j++) {
        const a = j * 2;
        idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffc83d, transparent: true, opacity: 0.68, depthWrite: false, side: THREE.DoubleSide });
      ghostGroup.add(new THREE.Mesh(geo, mat));
    }
    const p0 = worldPoint(track, s0);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(markerRadius * 1.3, markerRadius * 1.9, 28),
      new THREE.MeshBasicMaterial({ color: 0xffc83d, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p0.x, p0.y + 0.25, p0.z);
    ghostGroup.add(ring);
    refresh();
  }

  function hideGhost() {
    if (!ghostKey && !ghostGroup.children.length) return;
    ghostKey = '';
    disposeGroup(ghostGroup);
    refresh();
  }

  function selectProp(prop) {
    selectedProp = prop || null;
    if (selectedProp) {
      propName.textContent = selectedProp.name;
      propBar.hidden = false;
    } else {
      propBar.hidden = true;
    }
  }

  function refresh() {
    if (active) renderer.render(scene, camera);
  }

  function notifyProps() {
    if (onPropsChange) onPropsChange();
  }

  function rotateProp(rad) {
    if (!selectedProp) return;
    selectedProp.group.rotation.y += rad;
    refresh();
    notifyProps();
  }

  function scaleProp(f) {
    if (!selectedProp) return;
    const next = Math.max(0.2, Math.min(5, selectedProp.group.scale.x * f));
    selectedProp.group.scale.setScalar(next);
    refresh();
    notifyProps();
  }

  function detachProp(prop) {
    disposeGroup(prop.group);
    propsGroup.remove(prop.group);
    const idx = props.indexOf(prop);
    if (idx >= 0) props.splice(idx, 1);
    if (selectedProp === prop) selectProp(null);
  }

  function removeProp(prop) {
    if (!prop) return;
    detachProp(prop);
    refresh();
    notifyProps();
  }

  function propFromObject(obj) {
    let o = obj;
    while (o) {
      if (o.userData && o.userData.propId) return props.find(p => p.id === o.userData.propId) || null;
      o = o.parent;
    }
    return null;
  }

  // Centre any loaded model on its base and scale it into a 4 m box.
  function normaliseModel(object) {
    const box = new THREE.Box3().setFromObject(object);
    const size = new THREE.Vector3();
    box.getSize(size);
    const center = new THREE.Vector3();
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const holder = new THREE.Group();
    object.position.set(-center.x, -box.min.y, -center.z);
    holder.add(object);
    holder.scale.setScalar(4 / maxDim);
    return holder;
  }

  async function addGlbBuffer(buffer, name, src, clientX, clientY) {
    let gltf;
    try {
      gltf = await propLoader.parseAsync(buffer, '');
    } catch {
      flashHint(`Could not read ${name}. Is it a valid .glb file?`);
      return null;
    }
    const holder = new THREE.Group();
    holder.add(normaliseModel(gltf.scene));
    let pos = clientX !== undefined ? groundPoint(clientX, clientY) : null;
    if (!pos) {
      const rect = renderer.domElement.getBoundingClientRect();
      pos = groundPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    }
    if (!pos) {
      if (track && track.x.length) pos = worldPoint(track, (track.x.length - 1) / 2);
      else pos = new THREE.Vector3(0, 0, 0);
    }
    holder.position.set(Math.round(pos.x), pos.y, Math.round(pos.z));
    holder.userData.propId = ++propCounter;
    propsGroup.add(holder);
    const prop = { id: propCounter, name, src, group: holder };
    props.push(prop);
    selectProp(prop);
    // Move the orbit target to the new prop so it is easy to see and drag.
    const dir = camera.position.clone().sub(controls.target);
    const dist = Math.min(dir.length(), 45);
    if (dir.lengthSq() > 0.001) {
      dir.normalize().multiplyScalar(dist);
      controls.target.copy(holder.position);
      camera.position.copy(holder.position).add(dir);
      controls.update();
    }
    startLoop();
    refresh();
    notifyProps();
    return prop;
  }

  // Add a model at a world position (used when a model is dropped onto the
  // Official map, so the 3D view stays in sync with the official scene).
  async function addModelAtWorld(url, name, src, position, opts = {}) {
    let gltf;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('fetch failed');
      const buffer = await res.arrayBuffer();
      gltf = await propLoader.parseAsync(buffer, '');
    } catch {
      flashHint(`Could not add ${name}`);
      return null;
    }
    const holder = new THREE.Group();
    holder.add(normaliseModel(gltf.scene));
    const pos = Array.isArray(position) ? position : [0, 0, 0];
    holder.position.set(Number(pos[0]) || 0, Number(pos[1]) || 0, Number(pos[2]) || 0);
    const sc = Number(opts.scale);
    if (Number.isFinite(sc) && sc > 0) holder.scale.setScalar(Math.max(0.2, Math.min(5, sc)));
    holder.rotation.y = Number(opts.rotationY) || 0;
    holder.userData.propId = ++propCounter;
    propsGroup.add(holder);
    const prop = { id: propCounter, name, src, group: holder };
    props.push(prop);
    selectProp(prop);
    startLoop();
    refresh();
    if (!opts.silent) notifyProps();
    return prop;
  }

  const hasModel = e => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes(MODEL_MIME));
  const hasPiece = e => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes(PIECE_MIME));
  async function addModelFromUrl(url, name, src, clientX, clientY) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('fetch failed');
      const buffer = await res.arrayBuffer();
      return await addGlbBuffer(buffer, name, src, clientX, clientY);
    } catch {
      flashHint(`Could not add ${name}`);
      return null;
    }
  }

  host.addEventListener('dragover', e => {
    if (hasPiece(e)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      host.classList.add('is-dragover', 'is-piece-drag');
      dropMask.textContent = 'Release to place the piece on the track';
      const kind = draggingPiece || 'turn-berm';
      const hit = groundPoint(e.clientX, e.clientY);
      if (hit) {
        const place = piecePlacement(kind, snapToTrack(hit), store.getState().recipe);
        showGhost(kind, place.at, place.span);
      }
      return;
    }
    if (!hasModel(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    host.classList.add('is-dragover');
    host.classList.remove('is-piece-drag');
    dropMask.textContent = 'Release to add the 3D prop';
  });
  host.addEventListener('dragleave', e => {
    if (!host.contains(e.relatedTarget)) {
      host.classList.remove('is-dragover', 'is-piece-drag');
      hideGhost();
    }
  });
  host.addEventListener('drop', async e => {
    if (hasPiece(e)) {
      e.preventDefault();
      e.stopPropagation();
      host.classList.remove('is-dragover', 'is-piece-drag');
      hideGhost();
      let payload = null;
      try { payload = JSON.parse(e.dataTransfer.getData(PIECE_MIME)); } catch { payload = null; }
      const kind = payload && typeof payload.kind === 'string' ? payload.kind : draggingPiece;
      const hit = groundPoint(e.clientX, e.clientY);
      if (!kind || !hit) { flashHint('Drop the piece on the track'); return; }
      const placed = store.addPieceAt(kind, snapToTrack(hit));
      flashHint(placed ? 'Piece placed — drag its marker to move it' : 'That piece does not fit there');
      draggingPiece = null;
      return;
    }
    if (!hasModel(e)) return;
    e.preventDefault();
    host.classList.remove('is-dragover');
    let payload;
    try { payload = JSON.parse(e.dataTransfer.getData(MODEL_MIME)); } catch { payload = null; }
    if (!payload || !payload.url) { flashHint('Could not read the dragged model'); return; }
    await addModelFromUrl(payload.url, payload.name || 'model.glb', payload.src || '', e.clientX, e.clientY);
  });

  // Click (no drag) on a marker selects that piece. A click on a prop selects the prop.
  renderer.domElement.addEventListener('pointerdown', e => {
    downAt = { x: e.clientX, y: e.clientY };
  });
  renderer.domElement.addEventListener('pointerup', e => {
    if (suppressMarkerClick) { suppressMarkerClick = false; downAt = null; return; }
    if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) { downAt = null; return; }
    downAt = null;
    if (!pickables.length) { selectProp(null); return; }
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    if (hits.length) {
      selectProp(null);
      const { kind, index } = hits[0].object.userData;
      store.select({ kind, index });
    }
  });

  // Capture phase on the host runs before OrbitControls sees the pointerdown on the canvas.
  // A drag on a placed prop moves the prop. A drag on a piece marker moves the piece
  // along the track, snapped to whole metres and checked with validateRecipe.
  host.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target !== renderer.domElement) return;
    if (props.length) {
      const hit = propPick(e.clientX, e.clientY);
      if (hit) {
        suppressMarkerClick = true;
        propDrag = { prop: hit, startX: e.clientX, startY: e.clientY, moved: false };
        controls.enabled = false;
        selectProp(hit);
        refresh();
        return;
      }
    }
    if (!pickables.length || !track) return;
    const marker = markerPick(e.clientX, e.clientY);
    if (!marker) return;
    const { kind, index } = marker.userData;
    const item = store.getState().recipe[kind]?.[index];
    const extent = pieceExtent(kind, item);
    suppressMarkerClick = true;
    controls.enabled = false;
    selectProp(null);
    if (!extent) {
      markerDrag = { kind, index, startX: e.clientX, startY: e.clientY, moved: false, selectOnly: true };
      return;
    }
    const hitPoint = groundPoint(e.clientX, e.clientY);
    const grabS = hitPoint ? snapToTrack(hitPoint) : extent.at;
    markerDrag = { kind, index, startX: e.clientX, startY: e.clientY, moved: false, grabOffset: grabS - extent.at };
  }, true);

  function propPick(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(propsGroup.children, true);
    if (!hits.length) return null;
    return propFromObject(hits[0].object);
  }

  function markerPick(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    return hits.length ? hits[0].object : null;
  }

  window.addEventListener('pointermove', e => {
    if (markerDrag) {
      if (Math.hypot(e.clientX - markerDrag.startX, e.clientY - markerDrag.startY) > 4) markerDrag.moved = true;
      if (!markerDrag.moved || markerDrag.selectOnly) return;
      const hit = groundPoint(e.clientX, e.clientY);
      if (!hit) return;
      const at = snapToTrack(hit) - markerDrag.grabOffset;
      if (!markerDrag.began) { store.beginGesture(); markerDrag.began = true; }
      store.movePieceTo(markerDrag.kind, markerDrag.index, at);
      const st = store.getState();
      const ext = pieceExtent(markerDrag.kind, st.recipe[markerDrag.kind]?.[markerDrag.index]);
      if (ext) showGhost(markerDrag.kind, ext.at, ext.span);
      return;
    }
    if (!propDrag) return;
    if (Math.hypot(e.clientX - propDrag.startX, e.clientY - propDrag.startY) > 3) propDrag.moved = true;
    if (!propDrag.moved) return;
    const hit = groundPoint(e.clientX, e.clientY);
    if (hit) {
      // Snap only the prop the user drags, to whole metres.
      propDrag.prop.group.position.set(Math.round(hit.x), hit.y, Math.round(hit.z));
      refresh();
    }
  });

  window.addEventListener('pointerup', () => {
    if (markerDrag) {
      const d = markerDrag;
      markerDrag = null;
      controls.enabled = true;
      suppressMarkerClick = false;
      hideGhost();
      if (!d.moved) store.select({ kind: d.kind, index: d.index });
      refresh();
      return;
    }
    if (!propDrag) return;
    propDrag = null;
    controls.enabled = true;
    suppressMarkerClick = false;
    refresh();
    notifyProps();
  });

  const ro = new ResizeObserver(() => {
    if (!active) return;
    resize();
    render();
  });
  ro.observe(host);

  let prevRecipe = store.getState().recipe;
  let prevSelection = store.getState().selection;
  store.subscribe(st => {
    if (st.recipe !== prevRecipe) {
      prevRecipe = st.recipe;
      prevSelection = st.selection;
      buildCourseObjects();
      startLoop();
      return;
    }
    if (st.selection !== prevSelection) {
      prevSelection = st.selection;
      updateSelection();
    }
  });

  buildCourseObjects();
  startLoop();

  function endPieceDrag() {
    draggingPiece = null;
    host.classList.remove('is-dragover', 'is-piece-drag');
    hideGhost();
  }

  // Replace placed props, e.g. when a published level or draft is loaded.
  async function replaceProps(list) {
    for (const p of [...props]) detachProp(p);
    selectProp(null);
    for (const rec of Array.isArray(list) ? list : []) {
      if (!rec || typeof rec.src !== 'string') continue;
      const name = typeof rec.name === 'string' && rec.name ? rec.name : (rec.src.split('/').pop() || 'model.glb');
      await addModelAtWorld(rec.src, name, rec.src, rec.position, { silent: true, scale: rec.scale, rotationY: rec.rotationY });
    }
    refresh();
    notifyProps();
  }

  return {
    fit,
    render,
    addModel: (url, name, src) => addModelFromUrl(url, name, src),
    addModelAtWorld: (url, name, src, position, opts) => addModelAtWorld(url, name, src, position, opts),
    beginPieceDrag: kind => { draggingPiece = kind; },
    endPieceDrag,
    loadProps: replaceProps,
    clearProps: () => replaceProps([]),
    propCount: () => props.length,
    getProps: () => props.map(p => ({
      name: p.name,
      src: p.src || '',
      position: p.group.position.toArray(),
      scale: p.group.scale.x,
      rotationY: p.group.rotation.y,
    })),
    setActive: on => {
      active = !!on;
      if (active) {
        resize();
        render();
        startLoop();
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    setFollow: on => {
      follow = !!on;
      if (follow) startLoop();
    },
  };
}
