// Tag mode rules for a ride room.
//
// Everything here is a pure function of (round state, players, time): no sockets, storage or timers.
// worker.mjs owns the I/O (persisting the round, the end-of-round alarm, broadcasting).
//
// `players` is a Map of rider id -> {x, y, z, t, live, immuneUntil}, rebuilt from the pose stream.
// A "round" is a plain JSON-able object, so it can be persisted to Durable Object storage as-is.
//
// Phases:  idle -> waiting (host pressed Start, waiting for everyone to ride)
//               -> running (one rider is "it", score = total time spent as "it", lowest wins)
//               -> ended   (results stay up until the host starts another round)

export const TAG = Object.freeze({
  RADIUS_M: 3,          // centre-to-centre distance that counts as a tag
  COOLDOWN_MS: 3000,    // a new "it" cannot pass the role on for this long (no instant tag-backs)
  IMMUNITY_MS: 2000,    // untaggable after starting to ride, respawning or teleporting
  TELEPORT_M: 30,       // a bigger jump between two poses is treated as a respawn
  STALE_MS: 1500,       // no pose for this long = not in play (replay, hidden tab, bad connection)
  WAIT_MS: 30000,       // how long a round waits for everyone to press START
  MIN_RIDERS: 2,
  DEFAULT_MINUTES: 3,
  MAX_MINUTES: 10
});

export function clampMinutes(value) {
  return Number.isInteger(value) && value >= 1 && value <= TAG.MAX_MINUTES ? value : TAG.DEFAULT_MINUTES;
}

export function newRound(now, minutes) {
  return {
    phase: 'waiting',
    duration: clampMinutes(minutes) * 60000,
    waitUntil: now + TAG.WAIT_MS,
    startedAt: 0,
    endsAt: 0,
    it: null,
    itSince: 0,
    cooldownUntil: 0,
    totals: {},
    endReason: null,
    notice: null
  };
}

export function cancelRound(notice) {
  return { phase: 'idle', notice };
}

// Fold one incoming pose into a player record. `pos` is the root position [x, y, z].
export function updatePlayer(prev, pos, live, now) {
  const [x, y, z] = pos;
  let immuneUntil = prev?.immuneUntil ?? 0;
  if (live) {
    const resumed = !prev || !prev.live;                       // first pose, or riding again after a crash/pause
    const jumped = !!prev && Math.hypot(x - prev.x, y - prev.y, z - prev.z) > TAG.TELEPORT_M;
    if (resumed || jumped) immuneUntil = now + TAG.IMMUNITY_MS;
  }
  return { x, y, z, t: now, live, immuneUntil };
}

// Riding right now and recently heard from.
export function isLive(player, now) {
  return !!player && player.live && now - player.t <= TAG.STALE_MS;
}

export function isTaggable(player, now) {
  return isLive(player, now) && now >= player.immuneUntil;
}

function pickRandom(ids, rand) {
  return ids[Math.floor(rand() * ids.length)] ?? null;
}

// Lowest rider number is the host. Riders without a number sort last.
export function hostOf(roster) {
  let best = null;
  for (const r of roster) {
    const n = Number.isInteger(r.rider) ? r.rider : 99;
    if (!best || n < best.n) best = { id: r.id, n };
  }
  return best ? best.id : null;
}

export function beginRound(t, now, ids, players, rand = Math.random) {
  const live = ids.filter(id => isLive(players.get(id), now));
  const pool = live.length ? live : ids;
  t.phase = 'running';
  t.waitUntil = 0;
  t.startedAt = now;
  t.endsAt = now + t.duration;
  t.it = pickRandom(pool, rand);
  t.itSince = now;
  t.cooldownUntil = now + TAG.COOLDOWN_MS;
  t.totals = Object.fromEntries(ids.map(id => [id, 0]));
  t.notice = null;
  t.endReason = null;
  return t;
}

// The closest taggable rider within range of "it", or null.
export function findPass(t, ids, players, now) {
  if (t.phase !== 'running' || now < t.cooldownUntil) return null;
  const it = players.get(t.it);
  if (!isLive(it, now)) return null;                           // "it" must be riding to tag
  let best = null;
  let bestDistance = Infinity;
  for (const id of ids) {
    if (id === t.it) continue;
    const p = players.get(id);
    if (!isTaggable(p, now)) continue;
    const d = Math.hypot(p.x - it.x, p.y - it.y, p.z - it.z);
    if (d <= TAG.RADIUS_M && d < bestDistance) { best = id; bestDistance = d; }
  }
  return best;
}

export function applyPass(t, to, now) {
  t.totals[t.it] = (t.totals[t.it] ?? 0) + (now - t.itSince);
  t.it = to;
  t.itSince = now;
  t.cooldownUntil = now + TAG.COOLDOWN_MS;
  return t;
}

export function finishRound(t, now, reason) {
  if (t.phase !== 'running') return t;
  if (t.it !== null && t.it in t.totals) t.totals[t.it] += now - t.itSince;   // credit the current "it"
  t.phase = 'ended';
  t.it = null;
  t.cooldownUntil = 0;
  t.endReason = reason;
  return t;
}

// Call whenever the set of connected riders changes. Returns the (possibly replaced) round.
export function syncRiders(t, ids, players, now, rand = Math.random) {
  if (!t) return t;
  for (const id of Object.keys(t.totals || {})) if (!ids.includes(id)) delete t.totals[id];
  if (t.phase === 'waiting' && ids.length < TAG.MIN_RIDERS) {
    return cancelRound('Round cancelled: not enough riders');
  }
  if (t.phase === 'running') {
    for (const id of ids) if (!(id in t.totals)) t.totals[id] = 0;
    if (ids.length < TAG.MIN_RIDERS) return finishRound(t, now, 'riders');
    if (!ids.includes(t.it)) {                                  // "it" left: hand the role to a random rider
      const live = ids.filter(id => isLive(players.get(id), now));
      t.it = pickRandom(live.length ? live : ids, rand);
      t.itSince = now;
      t.cooldownUntil = now + TAG.COOLDOWN_MS;
    }
  }
  return t;
}

// Advance the round for the current time and positions.
// Returns {round, changed}; `changed` means the state should be saved and broadcast.
export function stepRound(t, now, ids, players, rand = Math.random) {
  if (!t) return { round: t, changed: false };

  if (t.phase === 'waiting') {
    const live = ids.filter(id => isLive(players.get(id), now));
    const allReady = ids.length >= TAG.MIN_RIDERS && live.length === ids.length;
    const timedOut = now >= t.waitUntil;
    if ((allReady || timedOut) && live.length >= TAG.MIN_RIDERS) {
      return { round: beginRound(t, now, ids, players, rand), changed: true };
    }
    if (timedOut) {
      return { round: cancelRound('Round cancelled: not enough riders pressed START'), changed: true };
    }
    return { round: t, changed: false };
  }

  if (t.phase === 'running') {
    if (now >= t.endsAt) return { round: finishRound(t, now, 'time'), changed: true };
    const to = findPass(t, ids, players, now);
    if (to) {
      applyPass(t, to, now);
      return { round: t, changed: true };
    }
  }
  return { round: t, changed: false };
}

// What clients get to see. `roster` is [{id, rider}] for everyone connected.
export function publicState(t, roster) {
  const s = t || {};
  return {
    phase: s.phase ?? 'idle',
    notice: s.notice ?? null,
    endReason: s.endReason ?? null,
    it: s.it ?? null,
    itSince: s.itSince ?? 0,
    cooldownUntil: s.cooldownUntil ?? 0,
    startedAt: s.startedAt ?? 0,
    endsAt: s.endsAt ?? 0,
    waitUntil: s.waitUntil ?? 0,
    duration: s.duration ?? 0,
    totals: s.totals ?? {},
    riders: Object.fromEntries(roster.map(r => [r.id, r.rider])),
    host: hostOf(roster)
  };
}
