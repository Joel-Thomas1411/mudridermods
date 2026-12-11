// Race mode rules for a ride room: point-to-point, first rider across the finish line wins.
//
// Like tag.mjs, everything here is a pure function of (race state, ids, time): no sockets, storage or timers.
// worker.mjs owns the I/O (persisting the race, the alarm, broadcasting).
//
// The start gate and finish line are the map's own: the client calls the game's start() so its 3-2-1
// countdown ends exactly at `goAt`, and reports when the game's own finish() fires. The server never needs
// map coordinates, so this works on every map.
//
// Phases:  idle -> countdown (host pressed Start; everyone is sent to the gate, `goAt` is the shared GO time)
//               -> running   (riders race; each finish is recorded)
//               -> ended     (everyone finished, the grace period ran out, or the hard cap hit)

import { hostOf } from './tag.mjs';

export const RACE = Object.freeze({
  LEAD_MS: 6000,           // from pressing Start to GO. Clients begin their local 3s countdown at GO - 3000.
  CLIENT_COUNTDOWN_MS: 3000, // length of the game's own countdown (game.countdown = 3)
  GRACE_MS: 60000,         // after the first finish, everyone else gets this long, then they are DNF
  MAX_MS: 20 * 60000,      // hard cap on a whole race
  MIN_RIDERS: 1,           // a solo run is allowed (time trial)
  LAT_TOL_MS: 1500,        // a client time is only trusted this far below the server's own measurement
  MIN_FINISH_MS: 2000      // a "finish" sooner than this after GO is rejected
});

export function raceActive(r) {
  return r?.phase === 'countdown' || r?.phase === 'running';
}

export function newRace(now, ids) {
  const goAt = now + RACE.LEAD_MS;
  return {
    phase: 'countdown',
    racers: [...ids],        // everyone connected when Start was pressed. Later joiners spectate.
    goAt,
    startedAt: 0,
    endsAt: goAt + RACE.MAX_MS,
    firstFinishAt: 0,
    finishes: {},            // id -> milliseconds since GO
    endReason: null,
    notice: null
  };
}

export function cancelRace(notice) {
  return { phase: 'idle', notice };
}

// When the next time-based change is due (for the Durable Object alarm). 0 = none.
export function raceDeadline(r) {
  return r?.phase === 'countdown' ? r.goAt : r?.phase === 'running' ? r.endsAt : 0;
}

// The client reports its own elapsed time (measured from its local GO), which is fairer than arrival order
// because it ignores network latency. It is only trusted inside a window just under the server's own
// measurement (GO to message arrival), so an edited client can shave at most LAT_TOL_MS.
export function trustedMs(reported, serverMs) {
  if (!Number.isFinite(reported)) return Math.max(0, Math.round(serverMs));
  const lo = Math.max(0, serverMs - RACE.LAT_TOL_MS);
  return Math.round(Math.min(serverMs, Math.max(lo, reported)));
}

export function finishRace(r, reason) {
  if (!raceActive(r)) return r;
  r.phase = 'ended';
  r.endReason = reason;
  return r;
}

// Advance time-based phases. Returns {race, changed}.
export function stepRace(r, now) {
  if (!r) return { race: r, changed: false };
  let changed = false;
  if (r.phase === 'countdown' && now >= r.goAt) {
    r.phase = 'running';
    r.startedAt = r.goAt;
    changed = true;
  }
  if (r.phase === 'running' && now >= r.endsAt) {
    finishRace(r, r.firstFinishAt ? 'grace' : 'time');
    changed = true;
  }
  return { race: r, changed };
}

// A rider crossed the finish line. Returns {race, changed, error}.
export function recordFinish(r, id, reportedMs, now) {
  if (!r || r.phase !== 'running') return { race: r, changed: false, error: null };
  if (!r.racers.includes(id) || id in r.finishes) return { race: r, changed: false, error: null };
  const serverMs = now - r.goAt;
  if (serverMs < RACE.MIN_FINISH_MS) return { race: r, changed: false, error: 'Finish ignored: too soon after GO' };
  r.finishes[id] = trustedMs(reportedMs, serverMs);
  if (!r.firstFinishAt) {
    r.firstFinishAt = now;
    r.endsAt = Math.min(r.endsAt, now + RACE.GRACE_MS);
  }
  if (r.racers.every(x => x in r.finishes)) finishRace(r, 'finished');
  return { race: r, changed: true, error: null };
}

// Call when the set of connected riders changes. Leavers drop out of the race (their finish time, if any,
// stays on the board). Returns the (possibly replaced) race.
export function syncRacers(r, ids, now) {
  if (!raceActive(r)) return r;
  r.racers = r.racers.filter(id => ids.includes(id));
  const finished = Object.keys(r.finishes).length;
  if (!r.racers.length && !finished) return cancelRace('Race cancelled: everyone left');
  if (r.phase === 'running' && r.racers.every(id => id in r.finishes)) {
    return finishRace(r, finished ? 'finished' : 'riders');
  }
  return r;
}

// What clients get to see. `roster` is [{id, rider}] for everyone connected.
export function publicRace(r, roster) {
  const s = r || {};
  const finishes = s.finishes || {};
  const order = Object.keys(finishes).sort((a, b) => finishes[a] - finishes[b]);
  return {
    phase: s.phase ?? 'idle',
    notice: s.notice ?? null,
    endReason: s.endReason ?? null,
    goAt: s.goAt ?? 0,
    endsAt: s.endsAt ?? 0,
    racers: s.racers ?? [],
    finishes,
    order,
    winner: order[0] ?? null,
    riders: Object.fromEntries(roster.map(x => [x.id, x.rider])),
    host: hostOf(roster)
  };
}
