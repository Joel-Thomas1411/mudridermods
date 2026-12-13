// Soundtrack player, volume persistence, and mode/menu auto-switching for MudRider.
//
// Uses its own Web Audio AudioContext so music plays continuously across the Home menu,
// pre-ride menus, riding, and the Pause menu (which suspends the game's SFX AudioContext).

export const TRACKS = Object.freeze([
  { id: '0', name: 'Freedom is a lie', tempo: 'upbeat' },
  { id: '1', name: 'Truth', tempo: 'chill' },
  { id: '2', name: 'Road to the East', tempo: 'upbeat' },
  { id: '3', name: 'B.A.S.S', tempo: 'chill' },
  { id: '4', name: 'Gateway to Heaven', tempo: 'chill' },
  { id: '5', name: "'77", tempo: 'upbeat' },
  { id: '6', name: 'All Comes To An End', tempo: 'chill' },
  { id: '7', name: '8 Bit Flip', tempo: 'upbeat' },
  { id: '8', name: 'Track 8', tempo: 'upbeat' },
  { id: '9', name: 'Past Present Future', tempo: 'chill' },
  { id: '10', name: 'Menu Theme', tempo: 'menu' },
  { id: '11', name: 'Wols', tempo: 'chill' },
  { id: '12', name: 'Tonight', tempo: 'upbeat' }
]);

const TRACK_MAP = new Map(TRACKS.map(t => [t.id, t]));

const MAPS = [
  'ground', 'hall', 'harbor', 'shore', 'city', 'skills',
  'rampage', 'valparaiso', 'snow', 'natural', 'dream', 'aline'
];

// Upbeat, faster-tempo pools for Tag and Race modes.
const TAG_POOL = Object.freeze(['7', '12', '2', '0', '5']);
const RACE_POOL = Object.freeze(['12', '5', '0', '2', '7']);

// Lower-tempo, chill pools for Free Roam, solo riding, and Time Attack.
const FREEROAM_POOL = Object.freeze(['11', '6', '4', '3', '1', '9']);
const TIMEATTACK_POOL = Object.freeze(['9', '4', '3', '1', '6', '11']);

export const MENU_TRACK_ID = '10';

const KEY_MUSIC_ON = 'mudrider-music';
const KEY_MUSIC_VOL = 'mudrider-music-volume';
const KEY_GAME_VOL = 'mudrider-game-volume';
const KEY_SESSION_LOCK = 'mudrider-music-session-track';

// Returns a number 0..1, or null when there is no usable value. null/undefined/blank must be null: Number(null) is 0,
// which would silently turn "nothing saved yet" into "muted" and defeat the ?? defaults below.
const clamp01 = v => {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
};

function readLocal(key) {
  try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; }
}

function writeLocal(key, val) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, val); } catch {}
}

function readSession(key) {
  try { return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) : null; } catch { return null; }
}

function writeSession(key, val) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (val === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, val);
  } catch {}
}

function emit(name, detail) {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  }
}

export function getMusicEnabled() {
  return readLocal(KEY_MUSIC_ON) !== '0';
}

export function getMusicVolume() {
  return clamp01(readLocal(KEY_MUSIC_VOL)) ?? 0.7;
}

export function getGameVolume() {
  return clamp01(readLocal(KEY_GAME_VOL)) ?? 1.0;
}

export function getSessionTrack() {
  const id = readSession(KEY_SESSION_LOCK);
  return id && TRACK_MAP.has(id) ? id : null;
}

export function isSessionLocked() {
  return getSessionTrack() !== null;
}

export function mapFromPath(pathname) {
  if (typeof pathname !== 'string') return null;
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'game' && MAPS.includes(parts[1])) return parts[1];
  return null;
}

/**
 * Choose which track should play automatically for the current screen, multiplayer mode, and map.
 * Returns a track id ('0'..'12').
 */
export function pickAutoTrack(ctx = {}) {
  const { screen = 'menu', mode = null, map = null, round = 0 } = ctx;
  if (screen === 'menu') return MENU_TRACK_ID;

  const mapIdx = Math.max(0, MAPS.indexOf(map));
  const step = Math.max(0, Number(round) || 0);

  if (mode === 'tag') return TAG_POOL[(mapIdx + step) % TAG_POOL.length];
  if (mode === 'race') return RACE_POOL[(mapIdx + step) % RACE_POOL.length];
  if (mode === 'timeattack') return TIMEATTACK_POOL[(mapIdx + step) % TIMEATTACK_POOL.length];
  return FREEROAM_POOL[(mapIdx + step) % FREEROAM_POOL.length];
}

export function setMusicEnabled(on) {
  const next = !!on;
  writeLocal(KEY_MUSIC_ON, next ? '1' : '0');
  emit('mr:music', next);
  return next;
}

export function setMusicVolume(v) {
  const next = clamp01(v) ?? 0.7;
  writeLocal(KEY_MUSIC_VOL, String(next));
  emit('mr:music-volume', next);
  return next;
}

export function setGameVolume(v) {
  const next = clamp01(v) ?? 1.0;
  writeLocal(KEY_GAME_VOL, String(next));
  emit('mr:game-volume', next);
  return next;
}

class MusicPlayer {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.currentSource = null;
    this.currentGain = null;
    this.buffers = new Map();
    this.loading = new Map();
    this.loadToken = 0;

    this.enabled = getMusicEnabled();
    this.musicVolume = getMusicVolume();
    this.gameVolume = getGameVolume();
    this.context = { screen: 'menu', mode: null, map: null, round: 0, modeActive: false };

    const locked = getSessionTrack();
    this.sessionLocked = locked !== null;
    this.autoTrackId = pickAutoTrack(this.context);
    this.trackId = locked ?? this.autoTrackId;
    this.playingId = null;
    this.loadingTrackId = null;
    this.unlocked = false;

    if (typeof window !== 'undefined') {
      window.addEventListener('mr:music', e => this.onEnabledChange(!!e.detail));
      window.addEventListener('mr:music-volume', e => this.onMusicVolumeChange(e.detail));
      window.addEventListener('mr:game-volume', e => this.onGameVolumeChange(e.detail));

      const unlock = () => {
        this.unlocked = true;
        this.ensureContext();
        if (this.ctx?.state === 'suspended' && !document.hidden) {
          this.ctx.resume().catch(() => {});
        }
        if (this.enabled && this.playingId !== this.trackId && this.loadingTrackId !== this.trackId) {
          this.playTrack(this.trackId);
        }
      };
      for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
        window.addEventListener(ev, unlock, { capture: true, passive: true });
      }
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (!this.ctx) return;
          if (document.hidden) this.ctx.suspend().catch(() => {});
          else if (this.enabled) this.ctx.resume().catch(() => {});
        });
      }
    }
  }

  getState() {
    return {
      trackId: this.trackId,
      autoTrackId: this.autoTrackId,
      enabled: this.enabled,
      sessionLocked: this.sessionLocked,
      musicVolume: this.musicVolume,
      gameVolume: this.gameVolume
    };
  }

  notify() {
    emit('mr:music-state', this.getState());
  }

  ensureContext() {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? this.musicVolume : 0;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  onEnabledChange(on) {
    this.enabled = on;
    if (this.master && this.ctx) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(on ? this.musicVolume : 0, now, 0.08);
    }
    if (on) {
      if (this.ctx?.state === 'suspended' && !document.hidden) this.ctx.resume().catch(() => {});
      if (this.playingId !== this.trackId && this.loadingTrackId !== this.trackId) {
        this.playTrack(this.trackId);
      }
    } else {
      this.stopCurrent(0.15);
    }
    this.notify();
  }

  onMusicVolumeChange(v) {
    const next = clamp01(v);
    if (next === null) return;
    this.musicVolume = next;
    if (this.master && this.ctx && this.enabled) {
      this.master.gain.setTargetAtTime(next, this.ctx.currentTime, 0.05);
    }
    this.notify();
  }

  onGameVolumeChange(v) {
    const next = clamp01(v);
    if (next === null) return;
    this.gameVolume = next;
    this.notify();
  }

  /**
   * Select a specific track from the UI dropdown.
   * Locks auto-switching off for the remainder of this browser session.
   */
  selectTrack(id) {
    const key = String(id);
    if (!TRACK_MAP.has(key)) return;
    writeSession(KEY_SESSION_LOCK, key);
    this.sessionLocked = true;
    this.trackId = key;
    if (!this.enabled) {
      setMusicEnabled(true);
    } else {
      this.playTrack(key);
    }
    this.notify();
  }

  /**
   * Re-enable automatic mode/menu track switching for this session.
   */
  unlockAuto() {
    writeSession(KEY_SESSION_LOCK, null);
    this.sessionLocked = false;
    this.autoTrackId = this.resolveAutoTrack(this.context);
    this.trackId = this.autoTrackId;
    if (this.enabled) this.playTrack(this.trackId);
    this.notify();
  }

  resolveAutoTrack(ctx) {
    // In multiplayer Tag/Race, switch into the mode's upbeat music as soon as the round is active,
    // even if a rider hasn't crossed out of idle yet; otherwise pre-ride menus play Menu Theme.
    const effectiveScreen = (ctx.modeActive && (ctx.mode === 'tag' || ctx.mode === 'race'))
      ? 'ride'
      : ctx.screen;
    if (effectiveScreen === 'ride' && this.runTrack) return this.runTrack;
    return pickAutoTrack({
      screen: effectiveScreen,
      mode: ctx.mode,
      map: ctx.map,
      round: ctx.round
    });
  }

  /**
   * Update screen ('menu' | 'ride'), map, multiplayer mode, or round counter.
   */
  setContext({ newRun = false, ...patch } = {}) {
    const prev = this.context;
    const next = { ...prev, ...patch };
    this.context = next;

    // A run started from the top gets a random track; respawns never come through here.
    if (next.mode !== prev.mode || next.map !== prev.map || next.round !== prev.round) this.runTrack = null;
    if (newRun) {
      const pool = next.mode === 'tag' ? TAG_POOL : next.mode === 'race' ? RACE_POOL
        : next.mode === 'timeattack' ? TIMEATTACK_POOL : FREEROAM_POOL;
      const choices = pool.filter(id => id !== this.runTrack);
      this.runTrack = choices[Math.floor(Math.random() * choices.length)];
    }

    const autoId = this.resolveAutoTrack(next);
    this.autoTrackId = autoId;

    if (!this.sessionLocked && autoId !== this.trackId) {
      this.trackId = autoId;
      if (this.enabled) this.playTrack(autoId);
      this.notify();
    } else {
      this.notify();
    }
  }

  setMode(mode, modeActive = false, bumpRound = false) {
    const round = bumpRound ? (this.context.round + 1) : this.context.round;
    this.setContext({ mode: mode ?? null, modeActive: !!modeActive, round });
  }

  async loadBuffer(id) {
    if (this.buffers.has(id)) return this.buffers.get(id);
    if (this.loading.has(id)) return this.loading.get(id);
    const ctx = this.ensureContext();
    if (!ctx || typeof fetch !== 'function') return null;

    const promise = fetch(`/game/audio/music/${id}.ogg`)
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then(buf => ctx.decodeAudioData(buf))
      .then(decoded => {
        this.buffers.set(id, decoded);
        this.loading.delete(id);
        return decoded;
      })
      .catch(err => {
        this.loading.delete(id);
        console.warn(`Music track ${id} failed to load:`, err);
        return null;
      });

    this.loading.set(id, promise);
    return promise;
  }

  stopCurrent(fadeSec = 0.25) {
    const src = this.currentSource;
    const gain = this.currentGain;
    this.currentSource = null;
    this.currentGain = null;
    this.playingId = null;
    if (!src || !gain || !this.ctx) return;

    const now = this.ctx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + fadeSec);
      src.stop(now + fadeSec + 0.03);
    } catch {}
    setTimeout(() => {
      try { src.disconnect(); } catch {}
      try { gain.disconnect(); } catch {}
    }, Math.ceil((fadeSec + 0.1) * 1000));
  }

  async playTrack(id) {
    if (!TRACK_MAP.has(id) || !this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if ((this.playingId === id && this.currentSource) || this.loadingTrackId === id) return;

    this.loadingTrackId = id;
    const token = ++this.loadToken;
    const buffer = await this.loadBuffer(id);
    if (this.loadingTrackId === id) this.loadingTrackId = null;
    if (!buffer || token !== this.loadToken || !this.enabled || this.trackId !== id) return;

    if (ctx.state === 'suspended' && this.unlocked && !document.hidden) {
      try { await ctx.resume(); } catch {}
    }
    if (token !== this.loadToken || !this.enabled || this.trackId !== id) return;

    this.stopCurrent(0.35);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + 0.35);

    src.connect(gain);
    gain.connect(this.master);
    src.start(0);

    this.currentSource = src;
    this.currentGain = gain;
    this.playingId = id;
  }
}

export const musicPlayer = typeof window !== 'undefined'
  ? (window.__mrMusic ??= new MusicPlayer())
  : new MusicPlayer();
