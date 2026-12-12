// Time Attack rules for a ride room: a timed window, and the best single run inside it wins.
//
// Like tag.mjs and race.mjs, everything here is a pure function of (session state, id, time): no sockets,
// storage or timers. worker.mjs owns the I/O.
//
// Riders run the map on their own clock with the game's normal start. The client tells the server when a run
// begins ('begin') and when the game's own finish() fires ('run'). The server times the run itself, so a client
// can only shave RACE.LAT_TOL_MS off it, and only runs that BEGAN after the window opened and FINISH before it
// closes can count.
//
// Phases:  idle (riders practise, host has not started) -> running (the window is open) -> ended (results)

import { hostOf } from './tag.mjs';
import { trustedMs } from './race.mjs';

export const TA = Object.freeze({
  MINUTES: Object.freeze([3, 5, 10]),
  DEFAULT_MINUTES: 5,
  MIN_RUN_MS: 2000    // a "run" shorter than this is ignored
});

export function cleanMinutes(value) {
  const n = Number(value);
  return TA.MINUTES.includes(n) ? n : TA.DEFAULT_MINUTES;
}

export function taActive(s) {
  return s?.phase === 'running';
}

export function newSession(now, minutes) {
  const m = cleanMinutes(minutes);
  return {
    phase: 'running',
    minutes: m,
    startedAt: now,
    endsAt: now + m * 60000,
    runs: {},               // id -> {best, bestAt, attempts, openAt}   (openAt: server time the current run began, 0 = none)
    endReason: null,
    notice: null
  };
}

export function cancelSession(notice) {
  return { phase: 'idle', notice };
}

// The host ending the window early keeps the results on screen.
export function endSession(s, reason) {
  if (!taActive(s)) return s;
  s.phase = 'ended';
  s.endReason = reason;
  return s;
}

// When the window closes (for the Durable Object alarm). 0 = none.
export function taDeadline(s) {
  return taActive(s) ? s.endsAt : 0;
}

export function stepSession(s, now) {
  if (taActive(s) && now >= s.endsAt) {
    endSession(s, 'time');
    return { session: s, changed: true };
  }
  return { session: s, changed: false };
}

// A rider's run started (the game's own countdown finished). Not broadcast: it changes nothing anyone sees.
export function beginRun(s, id, now) {
  if (!taActive(s) || now >= s.endsAt) return false;
  const r = s.runs[id] ?? (s.runs[id] = { best: null, bestAt: 0, attempts: 0, openAt: 0 });
  r.openAt = now;           // a restart simply replaces the open run
  return true;
}

// The game's finish() fired. Returns {session, changed, ms, improved, error}.
export function recordRun(s, id, reportedMs, now) {
  const none = { session: s, changed: false, ms: 0, improved: false, error: null };
  if (!taActive(s) || now >= s.endsAt) return none;     // too late: the window closed
  const r = s.runs[id];
  if (!r || !r.openAt) return none;                      // no matching begin: the run started before the window or was never reported
  const serverMs = now - r.openAt;
  r.openAt = 0;
  if (serverMs < TA.MIN_RUN_MS) return { ...none, error: 'Run ignored: too short' };
  const ms = trustedMs(reportedMs, serverMs);
  r.attempts += 1;
  const improved = r.best === null || ms < r.best;
  if (improved) { r.best = ms; r.bestAt = now; }
  return { session: s, changed: true, ms, improved, error: null };
}

// A rider disconnected: an unfinished run is dropped, their best time stays on the board.
export function dropOpenRun(s, id) {
  if (s?.runs?.[id]) s.runs[id].openAt = 0;
  return s;
}

// What clients get to see. `roster` is [{id, rider}] for everyone connected.
export function publicSession(s, roster) {
  const x = s || {};
  const runs = x.runs || {};
  const board = {};
  for (const [id, r] of Object.entries(runs)) if (r.attempts > 0) board[id] = { best: r.best, attempts: r.attempts };
  const order = Object.keys(board).sort((a, b) => board[a].best - board[b].best || runs[a].bestAt - runs[b].bestAt);
  return {
    phase: x.phase ?? 'idle',
    notice: x.notice ?? null,
    endReason: x.endReason ?? null,
    minutes: x.minutes ?? TA.DEFAULT_MINUTES,
    startedAt: x.startedAt ?? 0,
    endsAt: x.endsAt ?? 0,
    board,
    order,
    winner: order[0] ?? null,
    riders: Object.fromEntries(roster.map(r => [r.id, r.rider])),
    host: hostOf(roster)
  };
}
