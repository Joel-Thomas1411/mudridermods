// /game/custom page: loads a community level (?level=<id>), an editor draft (?draft=<key>),
// or the built-in Hello Hill fallback when neither query parameter is present.
// Plain ESM (no TypeScript, no JSX), modeled on GroundSkillsPage-DuZfe6ts-v45.js.

import { f as useNavigate, r as React } from '../assets/react-vendor-CqzC68fF-v45.js';
import { m as markReady, r as reportError } from '../assets/index-ByG3KMXG-v45.js';
import { A as GameEngine } from '../assets/ScoredFinish-C9VPzTph-v45.js';
import { validateRecipe, canonicalize } from './recipe.mjs';
import { buildCourse, buildGenericTerrain } from './courseBuilder.js';

const LEVEL_ID_RE = /^[0-9a-f]{16}$/;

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

  return { recipe, sourceLabel };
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

    // A typed join code arrives as ?mp=<levelId>-<code>: rewrite it to ?level=&mp=.
    const join = /^([0-9a-f]{16})-([A-Z2-9]{10})$/.exec(new URLSearchParams(search).get('mp') || '');
    if (join) {
      window.location.replace(`/game/custom?level=${join[1]}&mp=${join[2]}`); // full load: this page does not follow router search changes
      return undefined;
    }

    loadRecipe(search, controller.signal)
      .then(({ recipe, sourceLabel }) => {
        if (!active) return;
        window.mrLevelName = recipe.name;
        const track = buildCourse(recipe);
        const terrain = buildGenericTerrain(track);
        setBundle({ recipe, sourceLabel, track, terrain });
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
      instance?.dispose?.();
    };
  }, [bundle, mobile]);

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