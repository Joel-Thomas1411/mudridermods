// Trick Attack rules for a ride room: a timed window, and the run with the most trick points wins.
//
// Same shape as Time Attack (timeattack.mjs): everything is a pure function of (session state, id, time), no sockets,
// storage or timers; worker.mjs owns the I/O.
//
// Riders ride the mountain on their own clock and may restart as often as they like inside the window. The client tells
// the server when a run begins ('begin'), reports its current trick points now and then ('score'), and sends the final
// points when the game's own finish() fires ('run'). A run still open when the window closes is banked with the last
// points reported, so the time limit ends the run. A rider's best run is the one that counts.
//
// The game computes trick points on the client (the engine's `style`, which already loses points on a crash), so the
// server cannot verify them. It does bound them: points can only grow so fast per second of run time that the SERVER
// measured, so a client can inflate a score only up to that line, and never to an absurd number.
//
// Phases:  idle (riders practise, host has not started) -> running (the window is open) -> ended (results)

import { hostOf } from './tag.mjs';

export const TRICKS = Object.freeze({
  MINUTES: Object.freeze([2, 3, 5, 10]),
  DEFAULT_MINUTES: 3,
  MIN_RUN_MS: 2000,        // a "run" shorter than this is ignored
  BASE_POINTS: 3000,       // allowance on top of the per-second line (one big trick right at the start)
  MAX_PER_SEC: 2000,       // the fastest believable scoring rate. A guess: lenient on purpose, it only stops absurd values
  MAX_POINTS: 1e7,         // absolute ceiling
  SCORE_GAP_MS: 250        // 'score' updates closer together than this are dropped
});

export function cleanMinutes(value) {
  const n = Number(value);
  return TRICKS.MINUTES.includes(n) ? n : TRICKS.DEFAULT_MINUTES;
}

// Points a client says it has, held to what a run of `elapsedMs` could earn. Not a number, or negative: 0.
export function clampPoints(value, elapsedMs) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const line = TRICKS.BASE_POINTS + TRICKS.MAX_PER_SEC * Math.max(0, elapsedMs) / 1000;
  return Math.floor(Math.min(n, line, TRICKS.MAX_POINTS));
}

export function tricksActive(s) {
  return s?.phase === 'running';
}

export function newSession(now, minutes) {
  const m = cleanMinutes(minutes);
  return {
    phase: 'running',
    minutes: m,
    startedAt: now,
    endsAt: now + m * 60000,
    runs: {},               // id -> {best, bestAt, attempts, openAt, live, liveAt}   (openAt: server time the current run began, 0 = none)
    endReason: null,
    notice: null
  };
}

export function cancelSession(notice) {
  return { phase: 'idle', notice };
}

const runOf = (s, id) => s.runs[id] ?? (s.runs[id] = { best: null, bestAt: 0, attempts: 0, openAt: 0, live: 0, liveAt: 0 });

function bank(r, points, now) {
  r.attempts += 1;
  const improved = r.best === null || points > r.best;
  if (improved) { r.best = points; r.bestAt = now; }
  r.openAt = 0; r.live = 0; r.liveAt = 0;
  return improved;
}

// The window closes (time ran out or the host ended it): every run still open is banked with its last reported points.
export function endSession(s, reason, now = s?.endsAt ?? 0) {
  if (!tricksActive(s)) return s;
  const at = Math.min(now, s.endsAt);
  for (const r of Object.values(s.runs)) {
    if (r.openAt && at - r.openAt >= TRICKS.MIN_RUN_MS && r.live > 0) bank(r, r.live, at);
    else { r.openAt = 0; r.live = 0; r.liveAt = 0; }
  }
  s.phase = 'ended';
  s.endReason = reason;
  return s;
}

// When the window closes (for the Durable Object alarm). 0 = none.
export function tricksDeadline(s) {
  return tricksActive(s) ? s.endsAt : 0;
}

export function stepSession(s, now) {
  if (tricksActive(s) && now >= s.endsAt) {
    endSession(s, 'time', s.endsAt);
    return { session: s, changed: true };
  }
  return { session: s, changed: false };
}

// A rider's run started (the game's own countdown finished). Not broadcast: it changes nothing anyone sees.
export function beginRun(s, id, now) {
  if (!tricksActive(s) || now >= s.endsAt) return false;
  const r = runOf(s, id);
  r.openAt = now;           // a restart simply replaces the open run: its points are not banked
  r.live = 0; r.liveAt = 0;
  return true;
}

// The rider's points so far in the open run. Not broadcast. Returns true when it was taken.
export function reportScore(s, id, points, now) {
  if (!tricksActive(s) || now >= s.endsAt) return false;
  const r = s.runs[id];
  if (!r || !r.openAt || now - r.liveAt < TRICKS.SCORE_GAP_MS) return false;
  r.live = clampPoints(points, now - r.openAt);
  r.liveAt = now;
  return true;
}

// The game's finish() fired with `points`. Returns {session, changed, points, improved, error}.
export function recordRun(s, id, points, now) {
  const none = { session: s, changed: false, points: 0, improved: false, error: null };
  if (!tricksActive(s) || now >= s.endsAt) return none;    // too late: the window closed
  const r = s.runs[id];
  if (!r || !r.openAt) return none;                         // no matching begin: the run started before the window or was never reported
  const serverMs = now - r.openAt;
  if (serverMs < TRICKS.MIN_RUN_MS) { r.openAt = 0; return { ...none, error: 'Run ignored: too short' }; }
  const p = clampPoints(points, serverMs);
  const improved = bank(r, p, now);
  return { session: s, changed: true, points: p, improved, error: null };
}

// A rider disconnected: an unfinished run is dropped, their best score stays on the board.
export function dropOpenRun(s, id) {
  const r = s?.runs?.[id];
  if (r) { r.openAt = 0; r.live = 0; r.liveAt = 0; }
  return s;
}

// What clients get to see. `roster` is [{id, rider}] for everyone connected.
export function publicSession(s, roster) {
  const x = s || {};
  const runs = x.runs || {};
  const board = {};
  for (const [id, r] of Object.entries(runs)) if (r.attempts > 0) board[id] = { best: r.best, attempts: r.attempts };
  const order = Object.keys(board).sort((a, b) => board[b].best - board[a].best || runs[a].bestAt - runs[b].bestAt);
  return {
    phase: x.phase ?? 'idle',
    notice: x.notice ?? null,
    endReason: x.endReason ?? null,
    minutes: x.minutes ?? TRICKS.DEFAULT_MINUTES,
    startedAt: x.startedAt ?? 0,
    endsAt: x.endsAt ?? 0,
    board,
    order,
    winner: order[0] ?? null,
    riders: Object.fromEntries(roster.map(r => [r.id, r.rider])),
    host: hostOf(roster)
  };
}
