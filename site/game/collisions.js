// Night Ride collisions: riders bump into each other. No sockets and no game objects in here, so it can be tested alone.
//
// Each player's own game works out the bump against the riders it can see and moves only its own bike. A hit is judged by
// how fast the two riders are closing on each other, so a gentle touch only nudges you and a flat-out collision throws you.
//
//   closing speed (m/s)   what happens
//   under 0.4             only a soft push apart if you are overlapping
//   0.4 up to crashAt     a bump: a shove along the line between you, up to maxShove
//   crashAt and above     a crash (about 40 km/h of closing speed)

export const HIT = Object.freeze({
  radius: 0.9,        // riders touch when their centres are closer than this (m)
  maxDy: 1.2,         // ignore riders well above or below you (jumps, other levels)
  minApproach: 0.4,   // below this closing speed it is a nudge, not a bump
  bounce: 0.35,       // how lively a bump is (0 = dead stop, 1 = perfect rebound)
  maxShove: 8,        // most speed change a bump can give (m/s)
  crashAt: 11,        // closing speed that crashes you (m/s)
  nudgeGain: 3,       // nudge speed per metre of overlap
  nudgeMax: 1.5,      // most a nudge can give (m/s)
  cooldown: 0.35,     // seconds before the same rider can bump you again
  grace: 1.5          // seconds you cannot be hit again after a crash
});

// me, them: { x, y, z, vx, vz } in world space. Returns null if they are not touching.
export function assess(me, them, cfg = HIT) {
  const dx = me.x - them.x, dz = me.z - them.z, dist = Math.hypot(dx, dz);
  if (!(dist < cfg.radius) || Math.abs(me.y - them.y) > cfg.maxDy) return null;
  const nx = dist > 1e-4 ? dx / dist : 1, nz = dist > 1e-4 ? dz / dist : 0;   // points from them to me
  const approach = (them.vx - me.vx) * nx + (them.vz - me.vz) * nz;           // closing speed, positive when closing
  if (approach < cfg.minApproach) {
    const dv = Math.min(cfg.nudgeMax, (cfg.radius - dist) * cfg.nudgeGain);
    return { severity: 'nudge', approach, dv, dvx: nx * dv, dvz: nz * dv };
  }
  const dv = Math.min(cfg.maxShove, (1 + cfg.bounce) / 2 * approach);
  return { severity: approach >= cfg.crashAt ? 'crash' : 'bump', approach, dv, dvx: nx * dv, dvz: nz * dv };
}

// Turn a world-space speed change into the game's own rider speeds. The rider moves along the track with speed v along the
// bike and vLat sideways, turned by psi from the track direction; the track's +d side is the world direction (tz, -tx).
export function shoveRider(track, rider, dvx, dvz, tmp = {}) {
  track.sample(rider.s, tmp);
  const along = dvx * tmp.tx + dvz * tmp.tz, across = dvx * tmp.tz - dvz * tmp.tx;
  const c = Math.cos(rider.psi || 0), s = Math.sin(rider.psi || 0);
  rider.v += along * c + across * s;
  rider.vLat += -along * s + across * c;
}

// Smoothed world velocity from successive positions. Keeps its own state in `st`; a jump (respawn) resets it.
export function trackVelocity(st, pos, dt) {
  if (!st.has || !(dt > 0)) { st.x = pos.x; st.z = pos.z; st.vx = 0; st.vz = 0; st.has = dt > 0; return st; }
  const vx = (pos.x - st.x) / dt, vz = (pos.z - st.z) / dt;
  if (Math.hypot(vx, vz) > 45) { st.vx = 0; st.vz = 0; }                    // teleport, not riding
  else { st.vx += (vx - st.vx) * 0.5; st.vz += (vz - st.vz) * 0.5; }
  st.x = pos.x; st.z = pos.z;
  return st;
}
