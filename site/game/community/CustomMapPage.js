// /game/custom page: loads a community level (?level=<id>), an editor draft (?draft=<key>),
// or the built-in Hello Hill fallback when neither query parameter is present.
// Plain ESM (no TypeScript, no JSX), modeled on GroundSkillsPage-DuZfe6ts-v45.js.

import { f as useNavigate, r as React } from '../assets/react-vendor-CqzC68fF-v45.js';
import { m as markReady, r as reportError } from '../assets/index-ByG3KMXG-v45.js';
import { A as GameEngine } from '../assets/ScoredFinish-C9VPzTph-v45.js';
import { ar as GLTFLoader, G as Group, _ as Box3, ac as Raycaster, w as Vector2 } from '../assets/three-f4b5bAgp-v45.js';
import { validateRecipe, canonicalize } from './recipe.mjs';
import { buildCourse, buildGenericTerrain } from './courseBuilder.js';
import { createPropPhysics } from './propCollisions.js';

const LEVEL_ID_RE = /^[0-9a-f]{16}$/;
const PROPS_PREFIX = 'mr-editor-props:';

function readDraftProps(key) {
  try {
    const raw = localStorage.getItem(PROPS_PREFIX + key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function makePropGroup(obj) {
  const box = new Box3().setFromObject(obj);
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  const maxDim = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z, 0.001);
  const sx = 4 / maxDim;
  // Top-surface height profile along local +Z for rideable jump models.
  // Empty bins are filled between the nearest sampled heights.
  const BINS = 32;
  const bins = new Float32Array(BINS).fill(-1);
  obj.updateMatrixWorld(true);
  obj.traverse(o => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
    const p = o.geometry.attributes.position;
    const e = o.matrixWorld.elements;
    const step = Math.max(1, Math.floor(p.count / 8000));
    for (let i = 0; i < p.count; i += step) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
      const wz = e[2] * x + e[6] * y + e[10] * z + e[14];
      const t = (wz - box.min.z) / Math.max(box.max.z - box.min.z, 1e-6);
      const bi = Math.max(0, Math.min(BINS - 1, Math.floor(t * BINS)));
      const ny = (wy - box.min.y) * sx;
      if (ny > bins[bi]) bins[bi] = ny;
    }
  });
  const filled = [];
  for (let i = 0; i < BINS; i++) if (bins[i] >= 0) filled.push(i);
  const heights = new Array(BINS).fill(0);
  for (let k = 0; k < filled.length; k++) {
    const a = filled[k], b = filled[k + 1];
    if (b === undefined) {
      for (let i = a; i < BINS; i++) heights[i] = bins[a];
      break;
    }
    for (let i = a; i < b; i++) {
      const f = (i - a) / (b - a);
      heights[i] = bins[a] * (1 - f) + bins[b] * f;
    }
    if (k === filled.length - 2) heights[b] = bins[b];
  }
  const rawH = box.max.y - box.min.y;
  const rideProfile = heights.map(v => Math.round(Math.max(0, Math.min(1, rawH > 1e-6 ? v / (rawH * sx) : 0)) * 1000) / 1000);
  obj.position.set(-cx, -box.min.y, -cz);
  obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  const inner = new Group();
  inner.add(obj);
  inner.scale.setScalar(4 / maxDim);
  const outer = new Group();
  outer.add(inner);
  // Normalised size before the prop scale, used by the collision code.
  outer.userData.localDims = {
    w: (box.max.x - box.min.x) * sx,
    h: rawH * sx,
    d: (box.max.z - box.min.z) * sx,
  };
  outer.userData.rideProfile = rideProfile;
  return outer;
}

// Add the editor sidebar models saved with this draft or published level. The GLB
// files are served from /game/props and /game/models, the same copies the editor uses.
function attachDraftProps(instance, props, propPhysics) {
  if (!instance || !instance.scene || !Array.isArray(props) || !props.length) return null;
  const loader = new GLTFLoader();
  let disposed = false;
  const keep = [];
  for (const prop of props) {
    if (!prop || typeof prop.src !== 'string' || !/^\/(game|models)\//.test(prop.src)) continue;
    loader.load(prop.src, gltf => {
      if (disposed || !gltf || !gltf.scene) return;
      const outer = makePropGroup(gltf.scene);
      const pos = Array.isArray(prop.position) ? prop.position : [0, 0, 0];
      outer.position.set(Number(pos[0]) || 0, Number(pos[1]) || 0, Number(pos[2]) || 0);
      outer.rotation.y = Number(prop.rotationY) || 0;
      const scale = Number(prop.scale);
      outer.scale.setScalar(Number.isFinite(scale) && scale > 0 ? Math.max(0.2, Math.min(5, scale)) : 1);
      instance.scene.add(outer);
      keep.push(outer);
      propPhysics?.add(prop, outer);
    }, undefined, () => { /* skip a model that cannot be loaded */ });
  }
  return () => {
    disposed = true;
    for (const outer of keep) instance.scene.remove(outer);
    propPhysics?.clear();
  };
}

// API used by the editor's Official tab so a model dragged onto the map is
// raycast onto the game ground and added to the live scene.
export function makeEditorApi(instance, propPhysics) {
  const loader = new GLTFLoader();
  const added = [];
  return {
    async addModel(src, clientX, clientY) {
      if (!instance || !instance.scene || typeof src !== 'string' || !/^\/(game|models)\//.test(src)) return null;
      const canvas = instance.renderer?.domElement;
      const rect = canvas?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height || !instance.camera) return null;
      const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      const raycaster = new Raycaster();
      raycaster.setFromCamera(ndc, instance.camera);
      const hits = raycaster.intersectObjects(instance.scene.children, true);
      const hit = hits.find(h => h.object.isMesh && h.object.visible);
      if (!hit) return null;
      const x = Math.round(hit.point.x);
      const y = hit.point.y;
      const z = Math.round(hit.point.z);
      let gltf = null;
      try { gltf = await loader.loadAsync(src); } catch { gltf = null; }
      if (!gltf || !gltf.scene) return null;
      const outer = makePropGroup(gltf.scene);
      outer.position.set(x, y, z);
      instance.scene.add(outer);
      added.push(outer);
      propPhysics?.add({ src }, outer);
      return [x, y, z];
    },
    dispose() {
      for (const outer of added) instance?.scene?.remove(outer);
      added.length = 0;
    },
  };
}

// Fallback copy of shared/samples/hello-hill.json when neither ?level= nor ?draft= is set.
const HELLO_HILL = {
  version: 1,
  name: 'Hello Hill',
  author: 'you',
  grades: [
    { len: 150, grade: 0.08 },
    { len: 250, grade: 0.14 },
    { len: 200, grade: 0.10 },
    { len: 200, grade: 0.18 },
  ],
  turns: [
    { at: 150, len: 60, deg: 45, kind: 'berm', bank: 26 },
    { at: 450, len: 80, deg: -60, kind: 'berm', bank: 26 },
  ],
  jumps: [
    { at: 300, kind: 'table', height: 1.5, up: 6, table: 4, down: 6 },
    { at: 600, kind: 'roller', shape: 'hump', height: 1.0, up: 5, table: 0, down: 5 },
  ],
  widths: [{ from: 100, to: 800, half: 5.5, ease: 20 }],
  surfaces: [{ from: 0, to: 800, surface: 'piste' }],
};

function readDraft(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    throw new Error('Could not read localStorage (storage may be blocked or in private mode).');
  }
}

async function loadRecipe(search, signal) {
  const params = new URLSearchParams(search);
  const levelId = params.get('level');
  const draftKey = params.get('draft');

  let recipe;
  let sourceLabel;
  let props = [];

  if (levelId !== null && levelId !== '') {
    if (!LEVEL_ID_RE.test(levelId)) {
      throw new Error(`Invalid level ID "${levelId}". Expected 16 lowercase hex characters.`);
    }
    let res;
    try {
      res = await fetch(`/api/levels/${encodeURIComponent(levelId)}`, { cache: 'no-store', signal });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      throw new Error('Could not reach the server to load this level.');
    }
    if (res.status === 404) throw new Error('This level was not found or has been removed.');
    if (!res.ok) throw new Error(`Could not load level (HTTP ${res.status}).`);
    let payload;
    try {
      payload = await res.json();
    } catch {
      throw new Error('Server returned invalid JSON for this level.');
    }
    recipe = payload && typeof payload === 'object' && 'recipe' in payload ? payload.recipe : payload;
    props = payload && Array.isArray(payload.props) ? payload.props : [];
    sourceLabel = 'Community level';
  } else if (draftKey !== null && draftKey !== '') {
    const raw = readDraft(draftKey);
    if (raw === null) throw new Error(`Draft "${draftKey}" was not found in this browser.`);
    try {
      recipe = JSON.parse(raw);
    } catch {
      throw new Error(`Draft "${draftKey}" is not valid JSON.`);
    }
    sourceLabel = 'Editor draft';
    props = readDraftProps(draftKey);
  } else {
    recipe = HELLO_HILL;
    sourceLabel = 'Sample track';
  }

  const problems = validateRecipe(recipe);
  if (problems.length) {
    const shown = problems.slice(0, 5).join('; ');
    const more = problems.length > 5 ? ` (+${problems.length - 5} more)` : '';
    throw new Error(`Invalid level recipe: ${shown}${more}`);
  }

  return { recipe, sourceLabel, props };
}

const h = React.createElement;

export default function CustomMapPage() {
  const navigate = useNavigate();
  const containerRef = React.useRef(null);
  const [bundle, setBundle] = React.useState(null);
  const [loadError, setLoadError] = React.useState(null);
  const [game, setGame] = React.useState(null);
  const [phase, setPhase] = React.useState('idle');
  const [paused, setPaused] = React.useState(false);
  const [countdown, setCountdown] = React.useState(0);
  const [speed, setSpeed] = React.useState(0);
  const [finishTimeMs, setFinishTimeMs] = React.useState(null);
  const [search, setSearch] = React.useState(() => window.location.search);

  const mobile = React.useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);

  // Keep search in sync if SPA navigation updates ?level= or ?draft=.
  React.useEffect(() => {
    const onPop = () => setSearch(window.location.search);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // 1. Load and validate the recipe, then build CourseData + generic DemData.
  React.useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setBundle(null);
    setLoadError(null);
    setFinishTimeMs(null);

    // A typed join code arrives as ?mp=<levelId>-<code> or a short code: rewrite it to ?level=&mp=.
    const params = new URLSearchParams(search);
    const mp = params.get('mp') || '';
    const join = /^([0-9a-f]{16})-([A-Z2-9]{10})$/.exec(mp);
    if (join) {
      window.location.replace(`/game/custom?level=${join[1]}&mp=${join[2]}`); // full load: this page does not follow router search changes
      return undefined;
    }
    // A short community room code has no level in the URL: ask the server which level it belongs to.
    if (!params.get('level') && /^[A-HJ-NP-Z2-9]{6}$/.test(mp.toUpperCase())) {
      fetch('/api/rooms/' + encodeURIComponent(mp.toUpperCase()), { cache: 'no-store', signal: controller.signal })
        .then(res => {
          if (res.status === 404) throw new Error('This room code was not found.');
          if (!res.ok) throw new Error(`Could not look up the room code (HTTP ${res.status}).`);
          return res.json();
        })
        .then(data => {
          if (!active || !data?.level) return;
          window.location.replace(`/game/custom?level=${data.level}&mp=${mp.toUpperCase()}`);
        })
        .catch(err => {
          if (!active || err?.name === 'AbortError') return;
          setLoadError(err?.message || 'Could not look up the room code.');
          markReady();
        });
      return () => {
        active = false;
        controller.abort();
      };
    }

    loadRecipe(search, controller.signal)
      .then(({ recipe, sourceLabel, props }) => {
        if (!active) return;
        window.mrLevelName = recipe.name;
        const track = buildCourse(recipe);
        const terrain = buildGenericTerrain(track);
        setBundle({ recipe, sourceLabel, track, terrain, props });
      })
      .catch(err => {
        if (!active || err?.name === 'AbortError') return;
        setLoadError(err?.message || 'Could not load this level.');
        markReady();
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [search]);

  // 2. Mount the real game engine once the course bundle is ready.
  React.useEffect(() => {
    if (!bundle) return;
    let instance = null;
    let poll = 0;
    let detachProps = null;
    let editorApi = null;
    let propPhysics = null;
    const still = new URLSearchParams(search).get('still') === '1';
    const timer = window.setTimeout(() => {
      try {
        instance = new GameEngine(containerRef.current, {
          mobile,
          onEvent: ev => {
            if (ev?.type === 'finish' && Number.isFinite(ev.result?.elapsedMs)) {
              setFinishTimeMs(ev.result.elapsedMs);
              const params = new URLSearchParams(window.location.search);
              const level = params.get('level');
              if (level) window.mrSaveRun?.(`custom_${level}`, { elapsedMs: ev.result.elapsedMs, score: Math.round(ev.result.score) || 0, crashes: ev.result.crashes || 0 });
              const key = params.get('draft');
              if (key) {
                try {
                  localStorage.setItem(`mrfinish:${key}`, JSON.stringify({ ms: Math.round(ev.result.elapsedMs), course: canonicalize({ ...bundle.recipe, name: 'x', author: '' }) }));
                } catch { /* storage blocked: publish without the badge */ }
              }
            }
          },
          course: {
            data: bundle.track,
            world: {
              dem: bundle.terrain,
              gondolas: null,
              town: false,
              vegetation: 1,
              style: 'lonely',
            },
            zones: [],
          },
        });
        // Keep the idle preview camera still when the editor asks for it.
        if (still && instance.preview) {
          instance.preview.auto = false;
          instance.preview.resume = 1e9;
          const origFramePreview = instance.framePreview;
          if (typeof origFramePreview === 'function') {
            instance.framePreview = function framePreviewStill(t, dt) {
              if (this.preview) {
                this.preview.auto = false;
                this.preview.resume = 1e9;
              }
              return origFramePreview.call(this, t, dt);
            };
          }
        }
        propPhysics = createPropPhysics(instance);
        detachProps = attachDraftProps(instance, bundle.props, propPhysics);
        editorApi = makeEditorApi(instance, propPhysics);
        window.mrEditorAddModel = (src, clientX, clientY) => editorApi.addModel(src, clientX, clientY);
        setGame(instance);
        markReady();
        poll = window.setInterval(() => {
          const hud = instance.getHud();
          setPhase(hud?.phase ?? 'idle');
          setCountdown(hud?.countdown ?? 0);
          setSpeed(Math.round(hud?.speedKmh ?? 0));
          setPaused(!!instance.isPaused?.());
        }, 100);
      } catch (err) {
        console.error(err);
        reportError(err);
        setLoadError(err?.message || 'Could not start custom map.');
      }
    }, 30);

    return () => {
      window.clearTimeout(timer);
      window.clearInterval(poll);
      setGame(null);
      delete window.mrEditorAddModel;
      editorApi?.dispose();
      detachProps?.();
      propPhysics?.dispose();
      instance?.dispose?.();
    };
  }, [bundle, mobile, search]);

  const goHome = React.useCallback(() => {
    try { game?.setPaused?.(false); } catch {}
    navigate('/game');
  }, [game, navigate]);

  const startRide = React.useCallback(() => {
    if (!game) return;
    setFinishTimeMs(null);
    game.setPaused?.(false);
    game.start();
  }, [game]);

  React.useEffect(() => {
    if (!game) return;
    const onKey = e => {
      if (e.code === 'Escape') {
        if (game.getHud().phase === 'idle') goHome();
        else game.setPaused(!game.isPaused());
      } else if (e.code === 'Enter' && game.getHud().phase === 'idle') {
        startRide();
      } else if (e.code === 'Backspace' && !e.repeat && !game.isPaused() && game.getHud().phase !== 'idle') {
        e.preventDefault();
        startRide();
      }
    };
    window.addEventListener('keydown', onKey);
    game.input.onMenu = () => {
      if (game.getHud().phase === 'idle' || game.getHud().phase === 'finished') startRide();
      else game.setPaused(!game.isPaused());
    };
    return () => window.removeEventListener('keydown', onKey);
  }, [game, goHome, startRide]);

  const btnStyle = {
    padding: '10px 18px',
    border: '1px solid rgba(255,255,255,0.25)',
    borderRadius: 6,
    background: '#171b24e8',
    color: '#fff',
    font: '700 14px system-ui',
    cursor: 'pointer',
  };

  return h(
    'div',
    { className: 'fixed inset-0 bg-[#9ecff0] overflow-hidden select-none', style: { touchAction: 'none' } },
    h('div', { ref: containerRef, className: 'absolute inset-0' }),
    loadError && h(
      'div',
      {
        role: 'alert',
        style: {
          position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'center',
          justifyContent: 'center', background: '#10141ef5', color: '#fff', padding: 24,
          font: '600 15px/1.5 system-ui',
        },
      },
      h(
        'div',
        { style: { maxWidth: 480, textAlign: 'center' } },
        h('h2', { style: { fontSize: 22, marginBottom: 8 } }, 'Could not load map'),
        h('p', { style: { color: '#ffb4a2', marginBottom: 18, overflowWrap: 'anywhere' } }, loadError),
        h('button', { type: 'button', onClick: goHome, style: { ...btnStyle, background: '#ffc83d', color: '#111' } }, 'Back to menu'),
      ),
    ),
    !loadError && !game && h(
      'div',
      { style: { position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', font: '700 18px system-ui', background: '#10141ecc' } },
      bundle ? `Loading ${bundle.recipe.name}…` : 'Loading map…',
    ),
    !loadError && game && phase === 'idle' && bundle && h(
      'div',
      { style: { position: 'fixed', inset: 0, pointerEvents: 'none', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 20 } },
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 } },
        h(
          'div',
          { style: { background: '#141820dd', color: '#fff', padding: '10px 14px', borderRadius: 6, font: '700 14px system-ui' } },
          h('div', { style: { fontSize: 20 } }, bundle.recipe.name),
          h('div', { style: { fontSize: 12, color: '#aab4c2' } }, `${bundle.sourceLabel} · ${bundle.track.length} m`),
        ),
        h('div', { style: { display: 'flex', gap: 8, pointerEvents: 'auto' } },
          bundle.sourceLabel === 'Editor draft' && h('a', { href: '/level-editor/', style: { ...btnStyle, textDecoration: 'none' } }, 'Back to editor'),
          h('button', { type: 'button', onClick: goHome, style: btnStyle }, 'Back'),
        ),
      ),
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'center', pointerEvents: 'auto' } },
        h('button', { type: 'button', onClick: startRide, style: { ...btnStyle, background: '#c8ff3c', color: '#10160a', fontSize: 22, padding: '14px 48px' } }, 'START'),
      ),
    ),
    !loadError && game && phase === 'countdown' && h(
      'div',
      { style: { position: 'fixed', inset: 0, pointerEvents: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', font: '900 72px system-ui', textShadow: '0 4px 18px #000a' } },
      countdown > 0 ? String(Math.ceil(countdown)) : 'GO!',
    ),
    !loadError && game && (phase === 'running' || phase === 'crashed') && !paused && h(
      'div',
      { style: { position: 'fixed', right: 16, bottom: 16, pointerEvents: 'none', background: '#141820dd', color: '#fff', padding: '8px 14px', borderRadius: 6, font: '800 18px system-ui' } },
      `${speed} km/h`,
    ),
    !loadError && game && paused && h(
      'div',
      { style: { position: 'fixed', inset: 0, zIndex: 40, background: '#0b0e14aa', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 } },
      h('button', { type: 'button', onClick: () => game.setPaused(false), style: { ...btnStyle, background: '#ffc83d', color: '#111' } }, 'Resume'),
      h('button', { type: 'button', onClick: startRide, style: btnStyle }, 'Restart'),
      h('button', { type: 'button', onClick: goHome, style: btnStyle }, 'Exit'),
    ),
    !loadError && game && phase === 'finished' && h(
      'div',
      { style: { position: 'fixed', inset: 0, zIndex: 40, background: '#0b0e14bb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12, color: '#fff', font: '700 18px system-ui' } },
      h('div', { style: { fontSize: 28, color: '#c8ff3c' } }, 'FINISH!'),
      finishTimeMs !== null && h('div', { style: { fontSize: 20, color: '#fff' } }, `${(finishTimeMs / 1000).toFixed(2)} s`),
      h(
        'div',
        { style: { display: 'flex', gap: 10 } },
        h('button', { type: 'button', onClick: startRide, style: { ...btnStyle, background: '#c8ff3c', color: '#10160a' } }, 'Ride again'),
        h('button', { type: 'button', onClick: goHome, style: btnStyle }, 'Exit'),
      ),
    ),
  );
}