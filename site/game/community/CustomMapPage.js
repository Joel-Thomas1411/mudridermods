// Spike for /game/custom: loads hard-coded hello-hill recipe into the real game engine.
// Plain ESM (no TypeScript, no JSX), modeled on GroundSkillsPage-DuZfe6ts-v45.js.

import { r as React } from '../assets/react-vendor-CqzC68fF-v45.js';
import { m as markReady, r as reportError } from '../assets/index-ByG3KMXG-v45.js';
import { A as GameEngine } from '../assets/ScoredFinish-C9VPzTph-v45.js';
import { validateRecipe } from './recipe.mjs';
import { buildCourse, buildGenericTerrain } from './courseBuilder.js';

// Hard-coded copy of shared/samples/hello-hill.json for the WP2 spike.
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

const h = React.createElement;

export default function CustomMapPage() {
  const containerRef = React.useRef(null);
  const [game, setGame] = React.useState(null);
  const [phase, setPhase] = React.useState('idle');
  const [paused, setPaused] = React.useState(false);
  const [countdown, setCountdown] = React.useState(0);
  const [speed, setSpeed] = React.useState(0);
  const [finishTimeMs, setFinishTimeMs] = React.useState(null);
  const [error, setError] = React.useState(null);

  const courseBundle = React.useMemo(() => {
    const problems = validateRecipe(HELLO_HILL);
    if (problems.length) return { error: problems.join('; ') };
    const track = buildCourse(HELLO_HILL);
    const terrain = buildGenericTerrain(track);
    return { track, terrain, error: null };
  }, []);

  const mobile = React.useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);

  React.useEffect(() => {
    if (courseBundle.error) {
      setError(`Invalid recipe: ${courseBundle.error}`);
      return;
    }
    let instance = null;
    let poll = 0;
    const timer = window.setTimeout(() => {
      try {
        instance = new GameEngine(containerRef.current, {
          mobile,
          onEvent: ev => {
            if (ev?.type === 'finish' && Number.isFinite(ev.result?.elapsedMs)) {
              setFinishTimeMs(ev.result.elapsedMs);
            }
          },
          course: {
            data: courseBundle.track,
            world: {
              dem: courseBundle.terrain,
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
        setError(err?.message || 'Could not start custom map.');
      }
    }, 30);

    return () => {
      window.clearTimeout(timer);
      window.clearInterval(poll);
      instance?.dispose?.();
    };
  }, [courseBundle, mobile]);

  const startRide = React.useCallback(() => {
    if (!game) return;
    setFinishTimeMs(null);
    game.setPaused?.(false);
    game.start();
  }, [game]);

  React.useEffect(() => {
    if (!game) return;
    const onKey = e => {
      if (e.code === 'Escape') game.setPaused(!game.isPaused());
      if (e.code === 'Enter' && game.getHud().phase === 'idle') startRide();
      if (e.code === 'Backspace' && !e.repeat && !game.isPaused() && game.getHud().phase !== 'idle') {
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
  }, [game, startRide]);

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
    error && h(
      'div',
      {
        role: 'alert',
        style: {
          position: 'fixed', inset: 0, zIndex: 50, display: 'flex', alignItems: 'center',
          justifyContent: 'center', background: '#10141ef0', color: '#fff', padding: 24,
          font: '600 15px/1.5 system-ui',
        },
      },
      h(
        'div',
        { style: { maxWidth: 480, textAlign: 'center' } },
        h('h2', { style: { fontSize: 22, marginBottom: 8 } }, 'Custom map error'),
        h('p', { style: { color: '#ffb4a2', marginBottom: 16 } }, error),
        h('a', { href: '/game/', style: { ...btnStyle, textDecoration: 'none', background: '#ffc83d', color: '#111' } }, 'Back to menu'),
      ),
    ),
    !error && !game && h(
      'div',
      { style: { position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', font: '700 18px system-ui', background: '#10141ecc' } },
      'Loading Hello Hill…',
    ),
    game && phase === 'idle' && h(
      'div',
      { style: { position: 'fixed', inset: 0, pointerEvents: 'none', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 20 } },
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 } },
        h(
          'div',
          { style: { background: '#141820dd', color: '#fff', padding: '10px 14px', borderRadius: 6, font: '700 14px system-ui' } },
          h('div', { style: { fontSize: 20 } }, HELLO_HILL.name),
          h('div', { style: { fontSize: 12, color: '#aab4c2' } }, `Community spike · ${courseBundle.track.length} m`),
        ),
        h('a', { href: '/game/', style: { ...btnStyle, pointerEvents: 'auto', textDecoration: 'none' } }, 'Back'),
      ),
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'center', pointerEvents: 'auto' } },
        h('button', { type: 'button', onClick: startRide, style: { ...btnStyle, background: '#c8ff3c', color: '#10160a', fontSize: 22, padding: '14px 48px' } }, 'START'),
      ),
    ),
    game && phase === 'countdown' && h(
      'div',
      { style: { position: 'fixed', inset: 0, pointerEvents: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', font: '900 72px system-ui', textShadow: '0 4px 18px #000a' } },
      countdown > 0 ? String(Math.ceil(countdown)) : 'GO!',
    ),
    game && (phase === 'running' || phase === 'crashed') && !paused && h(
      'div',
      { style: { position: 'fixed', right: 16, bottom: 16, pointerEvents: 'none', background: '#141820dd', color: '#fff', padding: '8px 14px', borderRadius: 6, font: '800 18px system-ui' } },
      `${speed} km/h`,
    ),
    game && paused && h(
      'div',
      { style: { position: 'fixed', inset: 0, zIndex: 40, background: '#0b0e14aa', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 } },
      h('button', { type: 'button', onClick: () => game.setPaused(false), style: { ...btnStyle, background: '#ffc83d', color: '#111' } }, 'Resume'),
      h('button', { type: 'button', onClick: startRide, style: btnStyle }, 'Restart'),
      h('a', { href: '/game/', style: { ...btnStyle, textDecoration: 'none' } }, 'Exit'),
    ),
    game && phase === 'finished' && h(
      'div',
      { style: { position: 'fixed', inset: 0, zIndex: 40, background: '#0b0e14bb', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12, color: '#fff', font: '700 18px system-ui' } },
      h('div', { style: { fontSize: 28, color: '#c8ff3c' } }, 'FINISH!'),
      finishTimeMs !== null && h('div', { style: { fontSize: 20, color: '#fff' } }, `${(finishTimeMs / 1000).toFixed(2)} s`),
      h(
        'div',
        { style: { display: 'flex', gap: 10 } },
        h('button', { type: 'button', onClick: startRide, style: { ...btnStyle, background: '#c8ff3c', color: '#10160a' } }, 'Ride again'),
        h('a', { href: '/game/', style: { ...btnStyle, textDecoration: 'none' } }, 'Exit'),
      ),
    ),
  );
}
