import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Minimal Web Storage + Window/Event polyfill for testing music.js in Node.
const makeStorage = () => {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k)
  };
};

globalThis.localStorage = makeStorage();
globalThis.sessionStorage = makeStorage();
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
};
const listeners = new Map();
globalThis.window = {
  addEventListener: (t, fn) => {
    const arr = listeners.get(t) ?? [];
    arr.push(fn);
    listeners.set(t, arr);
  },
  removeEventListener: (t, fn) => {
    const arr = listeners.get(t);
    if (arr) listeners.set(t, arr.filter(x => x !== fn));
  },
  dispatchEvent: ev => {
    for (const fn of listeners.get(ev.type) ?? []) fn(ev);
  }
};

const {
  TRACKS,
  MENU_TRACK_ID,
  musicPlayer,
  pickAutoTrack,
  getMusicVolume,
  setMusicVolume,
  getGameVolume,
  setGameVolume,
  isSessionLocked,
  mapFromPath
} = await import('./site/game/music.js');

// 0. First visit: nothing saved yet, so the defaults apply. (A missing setting must NOT read as volume 0.)
assert.equal(getMusicVolume(), 0.7, 'music volume must default to 70% on a first visit');
assert.equal(getGameVolume(), 1, 'game volume must default to 100% on a first visit');
assert.equal(musicPlayer.getState().musicVolume, 0.7);
assert.equal(musicPlayer.getState().gameVolume, 1);
// Junk or empty saved values fall back to the defaults too, but a real saved 0 (muted by the player) is respected.
for (const junk of ['', 'abc', 'NaN', 'undefined', ' ']) {
  localStorage.setItem('mudrider-music-volume', junk);
  localStorage.setItem('mudrider-game-volume', junk);
  assert.equal(getMusicVolume(), 0.7, 'junk ' + JSON.stringify(junk));
  assert.equal(getGameVolume(), 1, 'junk ' + JSON.stringify(junk));
}
localStorage.setItem('mudrider-music-volume', '0');
localStorage.setItem('mudrider-game-volume', '0');
assert.equal(getMusicVolume(), 0); assert.equal(getGameVolume(), 0);
localStorage.setItem('mudrider-music-volume', '0.35');
assert.equal(getMusicVolume(), 0.35);
localStorage.removeItem('mudrider-music-volume'); localStorage.removeItem('mudrider-game-volume');
assert.equal(getMusicVolume(), 0.7); assert.equal(getGameVolume(), 1);

// 1. Verify all 13 .ogg files exist on disk and match TRACKS.
assert.equal(TRACKS.length, 13);
for (const tr of TRACKS) {
  const file = path.join('site', 'game', 'audio', 'music', `${tr.id}.ogg`);
  assert(fs.existsSync(file), `Missing audio file ${file}`);
  assert(fs.statSync(file).size > 10000, `Audio file too small: ${file}`);
}

// 2. Verify menu, tag/race (upbeat), and freeroam/timeattack (chill) routing.
assert.equal(pickAutoTrack({ screen: 'menu', mode: null, map: null }), MENU_TRACK_ID);
assert.equal(pickAutoTrack({ screen: 'menu', mode: 'freeroam', map: 'dream' }), MENU_TRACK_ID);

const upbeatIds = new Set(['0', '2', '5', '7', '12']);
const chillIds = new Set(['1', '3', '4', '6', '9', '11']);
for (const map of ['ground', 'hall', 'rampage', 'dream', 'aline']) {
  assert(upbeatIds.has(pickAutoTrack({ screen: 'ride', mode: 'tag', map })));
  assert(upbeatIds.has(pickAutoTrack({ screen: 'ride', mode: 'race', map })));
  assert(chillIds.has(pickAutoTrack({ screen: 'ride', mode: 'freeroam', map })));
  assert(chillIds.has(pickAutoTrack({ screen: 'ride', mode: 'timeattack', map })));
  assert(chillIds.has(pickAutoTrack({ screen: 'ride', mode: null, map })));
}
assert.equal(mapFromPath('/game/valparaiso'), 'valparaiso');
assert.equal(mapFromPath('/game/'), null);

// 3. Verify auto-switching updates trackId when unlocked.
musicPlayer.setContext({ screen: 'menu', map: null, mode: null, modeActive: false });
assert.equal(musicPlayer.trackId, '10');
musicPlayer.setContext({ screen: 'ride', map: 'ground', mode: 'race', modeActive: true });
assert(upbeatIds.has(musicPlayer.trackId));

// 4. Verify manual song selection locks auto-switching for the session.
musicPlayer.selectTrack('3'); // B.A.S.S
assert.equal(isSessionLocked(), true);
assert.equal(musicPlayer.trackId, '3');
musicPlayer.setContext({ screen: 'menu', map: null, mode: null, modeActive: false });
assert.equal(musicPlayer.trackId, '3');
musicPlayer.setMode('tag', true, true);
assert.equal(musicPlayer.trackId, '3');

// Unlocking restores auto-switching immediately.
musicPlayer.unlockAuto();
assert.equal(isSessionLocked(), false);
assert(upbeatIds.has(musicPlayer.trackId));

// 5. Verify volume persistence and clamping.
setMusicVolume(0.45);
assert.equal(getMusicVolume(), 0.45);
setMusicVolume(9);
assert.equal(getMusicVolume(), 1);
setGameVolume(0.35);
assert.equal(getGameVolume(), 0.35);
setGameVolume(-2);
assert.equal(getGameVolume(), 0);

console.log('Music tracks, mode/menu auto-switching, session lock, and volume tests passed.');
