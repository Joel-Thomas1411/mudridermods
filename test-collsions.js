import assert from 'node:assert/strict';
import { HIT, assess, shoveRider, trackVelocity } from './site/game/collisions.js';
import { RideRoom } from './server/worker.mjs';

const me = (o = {}) => ({ x: 0, y: 0, z: 0, vx: 0, vz: 0, ...o });
const still = (o = {}) => ({ x: 0.5, y: 0, z: 0, vx: 0, vz: 0, ...o });   // 0.5 m away on the +x side of nothing: them -> me points -x

// ---------- how hard a hit is depends on speed ----------
assert.equal(assess(me(), { ...still(), x: 2 }), null);                              // too far apart
assert.equal(assess(me(), { ...still(), y: 5 }), null);                              // far above or below
const nudge = assess(me(), still());                                                  // overlapping, both still
assert.equal(nudge.severity, 'nudge'); assert(nudge.dv > 0 && nudge.dv <= HIT.nudgeMax);
const slow = assess(me(), still({ vx: -3 }));                                         // they close at 3 m/s
const fast = assess(me(), still({ vx: -8 }));                                         // they close at 8 m/s
assert.equal(slow.severity, 'bump'); assert.equal(fast.severity, 'bump');
assert(fast.dv > slow.dv * 2);                                                        // twice the speed, much bigger throw
assert(fast.dvx < 0 && Math.abs(fast.dvz) < 1e-9);                                    // thrown directly away from them
assert(assess(me(), still({ vx: -50 })).dv <= HIT.maxShove);                         // capped
assert.equal(assess(me(), still({ vx: -HIT.crashAt })).severity, 'crash');            // flat-out hit crashes
assert.equal(assess(me({ vx: 6 }), still({ vx: -6 })).severity, 'crash');             // head on: speeds add up
assert.equal(assess(me({ vx: 6 }), still({ vx: 6 })).severity, 'nudge');              // riding side by side at the same speed
assert.equal(assess(me({ vx: -9 }), still({ vx: -9 })).severity, 'nudge');
assert.equal(assess(me(), { ...still(), vx: 4 }).severity, 'nudge');                  // they are moving away

// ---------- turning a world shove into the game's rider speeds ----------
const track = { sample: (s, o) => Object.assign(o, { x: 0, z: 0, tx: 0, tz: 1 }) };   // track runs along +z; its +d side is world +x
let r = { s: 5, psi: 0, v: 10, vLat: 0 };
shoveRider(track, r, 0, 2); assert.equal(r.v, 12); assert.equal(r.vLat, 0);          // shoved forward along the track
shoveRider(track, r, 3, 0); assert.equal(r.v, 12); assert.equal(r.vLat, 3);          // shoved to the +d side
r = { s: 5, psi: Math.PI / 2, v: 10, vLat: 0 };                                       // bike turned a quarter turn off the track
shoveRider(track, r, 0, 2);                                                           // a shove along the track
assert(Math.abs(r.v - 10) < 1e-9); assert(Math.abs(r.vLat + 2) < 1e-9);               // is sideways for the bike
const slideTrack = { sample: (s, o) => Object.assign(o, { x: 0, z: 0, tx: 1, tz: 0 }) };   // track runs along +x, +d side is world -z
r = { s: 0, psi: 0, v: 0, vLat: 0 }; shoveRider(slideTrack, r, 0, -2); assert.equal(r.vLat, 2); assert.equal(r.v, 0);

// ---------- velocity from positions ----------
{
  const st = {}; trackVelocity(st, { x: 0, z: 0 }, 0.016);
  for (let i = 1; i <= 40; i++) trackVelocity(st, { x: 0, z: i * 0.16 }, 0.016);      // 10 m/s along z
  assert(Math.abs(st.vz - 10) < 0.2 && Math.abs(st.vx) < 1e-9);
  trackVelocity(st, { x: 500, z: 500 }, 0.016); assert.equal(st.vx, 0); assert.equal(st.vz, 0);   // respawn jump is ignored
}

// ---------- the host's collisions switch on the server ----------
function fake(id, rider) {
  return { readyState: 1, data: { id, rider, last: 0, lastChat: 0 }, messages: [], send(s) { this.messages.push(JSON.parse(s)); },
    deserializeAttachment() { return this.data; }, serializeAttachment(v) { this.data = v; }, close() { this.readyState = 3; } };
}
const last = (s, type) => [...s.messages].reverse().find(m => m.type === type);
const stored = new Map(); const sockets = [];
const room = new RideRoom({ getWebSockets: () => sockets, storage: { get: async k => stored.get(k), put: async (k, v) => { stored.set(k, v); }, delete: async k => { stored.delete(k); }, setAlarm: async () => {}, deleteAlarm: async () => {} } });
const send = (ws, m) => room.webSocketMessage(ws, JSON.stringify(m));
const a = fake('a', 1), b = fake('b', 2); sockets.push(a); room.onJoin(); sockets.push(b); room.onJoin();
send(a, { type: 'mode', mode: 'night' });
assert.equal(last(a, 'mode').mode, 'night'); assert.equal(last(a, 'mode').collisions, false);   // off by default
send(a, { type: 'mode', mode: 'night', collisions: true });
assert.equal(last(a, 'mode').collisions, true); assert.equal(last(b, 'mode').collisions, true);   // everyone is told
assert.equal(stored.get('nightCollide'), true);
send(b, { type: 'mode', mode: 'night', collisions: false });                                      // guests cannot change it
assert.equal(last(a, 'mode').collisions, true); assert(last(b, 'modeError'));
send(a, { type: 'mode', mode: 'night', collisions: 'yes' });                                      // only a real true counts
assert.equal(last(a, 'mode').collisions, false);
send(a, { type: 'mode', mode: 'night', collisions: true }); send(a, { type: 'mode', mode: 'freeroam', collisions: true });
assert.equal(last(a, 'mode').mode, 'freeroam'); assert.equal(last(a, 'mode').collisions, false);  // other modes never have collisions
assert.equal(stored.get('nightCollide'), undefined);

console.log('Night Ride collision rules (speed-based throw, crash threshold, track-frame shove) and the host switch passed.');
