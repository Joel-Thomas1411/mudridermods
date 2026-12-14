import assert from 'node:assert/strict';
import { CTF, TEAMS, teamOf, teamFor, newCtf, syncTeams, pickTeam, shuffleTeams, startCtf, stepCtf, publicCtf, setBase } from './server/ctf.mjs';
import { RideRoom } from './server/worker.mjs';
import { capture } from './site/game/multiplayer-v45.js';

// ---------- team rules (pure) ----------
const R = n => ({ id: 'r' + n, rider: n });
const roster = n => Array.from({ length: n }, (_, i) => R(i + 1));
const counts = (s, rs) => ({ red: rs.filter(r => teamFor(s, r) === 'red').length, blue: rs.filter(r => teamFor(s, r) === 'blue').length });
{
  // nobody picks: balanced, and identical to the old odd = red / even = blue split
  const s = newCtf(), rs = roster(4); syncTeams(s, rs);
  assert.deepEqual(rs.map(r => teamFor(s, r)), ['red', 'blue', 'red', 'blue']);
  assert.deepEqual(rs.map(r => teamOf(r.rider)), ['red', 'blue', 'red', 'blue']);
  // a newcomer goes to the smaller team, whatever their rider number says
  const t = newCtf(), three = roster(3); syncTeams(t, three);                      // r1 red, r2 blue, r3 red
  assert.deepEqual(three.map(r => teamFor(t, r)), ['red', 'blue', 'red']);
  const four = [...three, R(4)]; syncTeams(t, four); assert.equal(teamFor(t, R(4)), 'blue');
  const u = newCtf(); u.picks = { r1: 'red', r2: 'red', r3: 'red' }; syncTeams(u, [R(1), R(2), R(3), R(5)]);
  assert.equal(u.picks.r5, 'blue', 'rider 5 would default to red, but red is bigger');
  // riders who left are forgotten, junk picks are repaired
  const v = newCtf(); v.picks = { gone: 'red', r1: 'purple' }; syncTeams(v, [R(1)]);
  assert(!('gone' in v.picks)); assert.equal(v.picks.r1, 'red');
  // states saved before picks existed still work
  const old = newCtf(); delete old.picks; assert.equal(teamFor(old, R(2)), 'blue'); syncTeams(old, roster(2)); assert.equal(old.picks.r2, 'blue');
}
{
  // picking a side
  const s = newCtf(), rs = roster(3); syncTeams(s, rs);
  assert.equal(pickTeam(s, rs, 'r1', 'green'), 'Pick red or blue');
  assert.equal(pickTeam(s, rs, 'nobody', 'red'), 'You are not in this room');
  assert.equal(pickTeam(s, rs, 'r1', 'red'), null);                                // already there: harmless no-op
  assert.equal(pickTeam(s, rs, 'r1', 'blue'), null); assert.equal(teamFor(s, R(1)), 'blue');
  // 4 per side at most
  const full = newCtf(), eight = roster(8); syncTeams(full, eight);
  assert.deepEqual(counts(full, eight), { red: 4, blue: 4 });
  assert.equal(pickTeam(full, eight, 'r1', 'blue'), 'blue team is full'); assert.equal(teamFor(full, R(1)), 'red');
  assert.equal(pickTeam(full, eight, 'r1', 'red'), null);
  const lopsided = newCtf(), five = roster(5); syncTeams(lopsided, five);
  assert.deepEqual(counts(lopsided, five), { red: 3, blue: 2 });
  assert.equal(pickTeam(lopsided, five, 'r2', 'red'), null);                       // red now 4: the cap
  assert.equal(pickTeam(lopsided, five, 'r4', 'red'), 'red team is full');
  assert.deepEqual(counts(lopsided, five), { red: 4, blue: 1 });
  // no switching once the game is running
  const run = newCtf(); run.phase = 'running'; assert.equal(pickTeam(run, rs, 'r1', 'red'), 'Teams are locked during a game');
  assert.equal(shuffleTeams(run, rs), 'Teams are locked during a game');
}
{
  // shuffle: always an even split (extra rider goes to one side), deterministic with a seeded rand
  for (const n of [2, 3, 4, 5, 6, 7, 8]) {
    const s = newCtf(), rs = roster(n); shuffleTeams(s, rs);
    const c = counts(s, rs); assert.equal(c.red + c.blue, n); assert(Math.abs(c.red - c.blue) <= 1, `uneven split for ${n}`);
    assert(c.red <= CTF.TEAM_MAX && c.blue <= CTF.TEAM_MAX);
  }
  let x = 0; const seeded = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  const a = newCtf(), b = newCtf(), rs = roster(6); x = 7; shuffleTeams(a, rs, seeded); x = 7; shuffleTeams(b, rs, seeded);
  assert.deepEqual(a.picks, b.picks);
  const moved = new Set(); for (let i = 0; i < 40; i++) { const s = newCtf(); shuffleTeams(s, rs); moved.add(JSON.stringify(s.picks)); }
  assert(moved.size > 5, 'shuffle should actually vary');
}
{
  // starting needs a rider on each team, judged by the picks
  const s = newCtf(), rs = roster(2); s.bases = { red: [0, 0, 0], blue: [60, 0, 0] };
  s.picks = { r1: 'red', r2: 'red' };
  assert.equal(startCtf(s, rs, 1000), 'Need a rider on each team'); assert.equal(s.phase, 'setup');
  pickTeam(s, rs, 'r2', 'blue'); assert.equal(startCtf(s, rs, 1000), null); assert.equal(s.phase, 'running');
  assert.equal(startCtf(newCtf(), rs, 0), 'Plant both bases first');
}
{
  // game rules follow the PICKED team, not the rider number: rider 1 (odd, normally red) picks blue
  const s = newCtf(), rs = [R(1), R(2)]; s.bases = { red: [0, 0, 0], blue: [60, 0, 0] }; s.picks = { r1: 'blue', r2: 'red' };
  startCtf(s, rs, 1000);
  const live = (x, t) => ({ x, y: 0, z: 0, t, live: true, immuneUntil: 0 });
  const players = new Map([['r1', live(0, 1000)], ['r2', live(500, 1000)]]);
  stepCtf(s, rs, players, 1000);
  assert.equal(s.carrier.red, 'r1', 'blue rider picks up the RED flag at the red base'); assert.equal(s.carrier.blue, null);
  players.set('r1', live(30, 1200)); players.set('r2', live(500, 1200)); stepCtf(s, rs, players, 1200);   // bases are 60 m apart: ride there in steps, a single jump would trip the teleport guard
  players.set('r1', live(60, 1400)); players.set('r2', live(500, 1400)); stepCtf(s, rs, players, 1400);
  assert.deepEqual(s.score, { red: 0, blue: 1 }); assert.equal(s.carrier.red, null);
  // and a red defender (r2, by pick) is who can tag the blue rider's flag-carry
  const t = newCtf(); t.bases = { red: [0, 0, 0], blue: [200, 0, 0] }; t.picks = { r1: 'blue', r2: 'red' }; startCtf(t, rs, 1000);
  const pl = new Map([['r1', live(0, 1000)], ['r2', live(500, 1000)]]); stepCtf(t, rs, pl, 1000); assert.equal(t.carrier.red, 'r1');
  pl.set('r1', live(10, 1400)); pl.set('r2', live(11, 1400)); stepCtf(t, rs, pl, 1400);
  assert.equal(t.carrier.red, null); assert.match(t.notice, /red flag returned by a tag/);
}
{
  // what clients receive: teams from picks, rider numbers, the cap; no private fields
  const s = newCtf(), rs = roster(3); shuffleTeams(s, rs);
  const pub = JSON.parse(JSON.stringify(publicCtf(s, rs)));
  assert.deepEqual(pub.teams, Object.fromEntries(rs.map(r => [r.id, s.picks[r.id]])));
  assert.deepEqual(pub.riders, { r1: 1, r2: 2, r3: 3 }); assert.equal(pub.teamMax, CTF.TEAM_MAX); assert.equal(pub.host, 'r1');
  assert(!('picks' in pub) && !('last' in pub));
  assert.deepEqual(publicCtf(null, roster(2)).teams, { r1: 'red', r2: 'blue' });
}

{
  // placing bases: validation, minimum distance, locking
  assert.equal(CTF.MIN_BASE_M - 2 * CTF.GRAB_M > CTF.JUMP_M, true, 'grab zones are further apart than the teleport guard');
  const s = newCtf();
  assert.equal(setBase(s, 'green', [0, 0, 0]), 'Pick red or blue');
  assert.equal(setBase(s, 'red', [10, 5, -20]), null); assert.deepEqual(s.bases.red, [10, 5, -20]); assert.equal(s.notice, 'red base planted');
  assert.equal(setBase(s, 'blue', [60, null, -20]), null); assert.deepEqual(s.bases.blue, [60, null, -20]);   // unknown height is allowed
  // too close is judged on the ground plane: height cannot make up the gap
  const near = setBase(s, 'blue', [10, 500, -20 + CTF.MIN_BASE_M - 1]); assert.match(near, /Too close to the red base/); assert.deepEqual(s.bases.blue, [60, null, -20], 'a refused base changes nothing');
  assert.equal(setBase(s, 'blue', [10, 0, -20 + CTF.MIN_BASE_M]), null, 'exactly the minimum is fine');
  assert.match(setBase(s, 'red', [10, 0, -20 + CTF.MIN_BASE_M - 5]), /Too close to the blue base/);   // moving red next to blue
  assert.match(setBase(newCtf(), 'red', [0, 0, 0]) ?? setBase(Object.assign(newCtf(), { bases: { red: null, blue: [0, 0, 0] } }), 'red', [0, 0, 0]), /Too close/, 'two bases on one spot');
  // bad positions are refused with a clear message and change nothing
  for (const bad of [undefined, null, 'x', {}, [], [1, 2], [1, 2, 3, 4], [NaN, 0, 0], [0, 0, Infinity], [0, 'a', 0], [0, undefined, 0], [100000, 0, 0], [0, 0, -100000], [0, 1e9, 0], ['1', 0, 0]]) {
    const t = newCtf(); assert.equal(setBase(t, 'red', bad), 'That base position is not valid', JSON.stringify(bad)); assert.equal(t.bases.red, null);
  }
  assert.equal(setBase(newCtf(), 'red', [99999.5, -99999, 99999]), null, 'just inside the bounds');
  // locked while a game runs
  const run = newCtf(); run.phase = 'running'; assert.equal(setBase(run, 'red', [0, 0, 0]), 'Bases are locked during a game'); assert.equal(run.bases.red, null);
  // planting again after a finished game goes back to setup
  const end = newCtf(); end.phase = 'ended'; assert.equal(setBase(end, 'red', [0, 0, 0]), null); assert.equal(end.phase, 'setup');
}
{
  // starting: too-close bases (e.g. saved by the old version) are refused, and the stale notice is cleared
  const rs = roster(2), s = newCtf(); s.bases = { red: [0, 0, 0], blue: [3, 0, 0] };
  assert.match(startCtf(s, rs, 1000), /too close/); assert.equal(s.phase, 'setup');
  s.bases.blue = [CTF.MIN_BASE_M, 0, 0]; s.notice = 'blue base planted';
  assert.equal(startCtf(s, rs, 1000), null); assert.equal(s.notice, null, 'the planting notice does not linger into the game');
}
{
  // grab and score: horizontal radius, vertical slack, and a base with no known height
  const rs = [R(1), R(2)], mk = bases => { const s = newCtf(); s.bases = bases; s.picks = { r1: 'blue', r2: 'red' }; startCtf(s, rs, 0); return s; };
  const at = (x, y, z = 0) => ({ x, y, z, t: 100, live: true, immuneUntil: 0 });
  const grabs = (bases, p) => { const s = mk(bases); stepCtf(s, rs, new Map([['r1', p], ['r2', at(900, 0, 900)]]), 100); return s.carrier.red === 'r1'; };
  const B = { red: [0, 10, 0], blue: [200, 10, 0] };
  assert.equal(grabs(B, at(0, 10)), true); assert.equal(grabs(B, at(CTF.GRAB_M, 10)), true); assert.equal(grabs(B, at(CTF.GRAB_M + 0.5, 10)), false);
  assert.equal(grabs(B, at(0, 10 + CTF.GRAB_Y)), true, 'a bike a few metres above a tapped base still grabs');
  assert.equal(grabs(B, at(0, 10 + CTF.GRAB_Y + 1)), false, 'but not from a different level');
  assert.equal(grabs(B, at(0, 10 - CTF.GRAB_Y - 1)), false);
  const nullY = { red: [0, null, 0], blue: [200, null, 0] };
  assert.equal(grabs(nullY, at(0, 999)), true, 'unknown base height: any height works'); assert.equal(grabs(nullY, at(CTF.GRAB_M + 1, 0)), false, 'but still close on the ground');
  // scoring with a null / mismatched y on the blue base
  for (const [by, ry, ok] of [[null, 25, true], [20, 20.4, true], [20, 20 + CTF.GRAB_Y + 2, false]]) {
    const s = mk({ red: [0, 0, 0], blue: [60, by, 0] }); const pl = new Map([['r1', at(0, 0)], ['r2', at(900, 0, 900)]]); stepCtf(s, rs, pl, 100);
    assert.equal(s.carrier.red, 'r1'); [20, 40, 60].forEach((x, i) => { pl.set('r1', at(x, ry * x / 60)); stepCtf(s, rs, pl, 150 + 50 * i); });   // ride there gradually, climbing as we go assert.equal(s.score.blue, ok ? 1 : 0, `base y ${by}, rider y ${ry}`);
  }
  // old saved bases ([x, y, z] numbers, no minBase / notice fields) keep working
  const old = { phase: 'setup', bases: { red: [0, 1, 0], blue: [200, 2, 0] }, carrier: { red: null, blue: null }, last: {}, score: { red: 0, blue: 0 }, endsAt: 0, winner: null };
  assert.equal(startCtf(old, rs, 0), null); assert.equal(publicCtf(old, rs).minBase, CTF.MIN_BASE_M);
}

// ---------- room: team select over the socket ----------
const realNow = Date.now; let clock = 5_000_000; Date.now = () => clock;
function fake(id, rider) {
  return { readyState: 1, data: { id, rider, last: 0, lastChat: 0 }, messages: [],
    send(s) { this.messages.push(JSON.parse(s)); },
    deserializeAttachment() { return this.data; }, serializeAttachment(v) { this.data = v; },
    close() { this.readyState = 3; } };
}
const nodeStub = { isObject3D: true, position: { toArray: () => [0, 0, 0] }, quaternion: { toArray: () => [0, 0, 0, 1] }, scale: { toArray: () => [1, 1, 1] } };
const model = { root: nodeStub, frame: nodeStub, bike: nodeStub, body: nodeStub, hips: nodeStub, torso: nodeStub, neckJoint: nodeStub, head: nodeStub, frontEnd: nodeStub, crankset: nodeStub, wheels: [nodeStub, nodeStub], pedals: [nodeStub, nodeStub], limbs: Array.from({ length: 4 }, () => ({ upper: nodeStub, mid: nodeStub, lower: nodeStub, end: nodeStub })) };
const pose = capture(model);
const poseAt = x => JSON.stringify({ type: 'pose', bike: 'dh', live: true, pose: [[x, 0, 0, ...pose[0].slice(3)], ...pose.slice(1)] });
const last = (s, type) => [...s.messages].reverse().find(m => m.type === type);
const stored = new Map(); let alarmAt = null; const sockets = [];
const room = new RideRoom({ getWebSockets: () => sockets, storage: { get: async k => stored.get(k), put: async (k, v) => { stored.set(k, v); }, delete: async k => { stored.delete(k); }, setAlarm: async t => { alarmAt = t; }, deleteAlarm: async () => { alarmAt = null; } } });
const send = (ws, m) => room.webSocketMessage(ws, JSON.stringify(m));
const ctf = (ws, m) => send(ws, { type: 'ctf', ...m });
const join = (id, n) => { const ws = fake(id, n); sockets.push(ws); room.onJoin(); return ws; };
const leave = ws => { room.webSocketClose(ws, 1000, ''); sockets.splice(sockets.indexOf(ws), 1); };
const teams = ws => last(ws, 'ctf').state.teams;

const A = join('a', 1), B = join('b', 2), C = join('c', 3);
send(A, { type: 'mode', mode: 'ctf' });
assert.equal(room.mode, 'ctf');
let st = last(B, 'ctf').state;
assert.deepEqual(st.teams, { a: 'red', b: 'blue', c: 'red' }); assert.deepEqual(st.riders, { a: 1, b: 2, c: 3 });
assert.equal(st.teamMax, 4); assert.equal(st.host, 'a'); assert(!('picks' in st), 'picks are private to the server');

// any rider can move themselves, everyone sees it, and it is stored
ctf(B, { action: 'team', team: 'red' }); assert.equal(teams(A).b, 'red'); assert.equal(teams(C).b, 'red');
assert.equal(stored.get('ctf').picks.b, 'red');
ctf(B, { action: 'team', team: 'blue' }); assert.equal(teams(A).b, 'blue');
ctf(B, { action: 'team', team: 'green' }); assert.equal(last(B, 'ctfError').message, 'Pick red or blue');
// only the host may shuffle, plant or start
const before = JSON.stringify(teams(A));
ctf(B, { action: 'shuffle' }); ctf(C, { action: 'start' }); ctf(B, { action: 'base', team: 'red' });
assert.equal(JSON.stringify(teams(A)), before); assert.deepEqual(last(A, 'ctf').state.bases, { red: null, blue: null });
// a lone rider moving someone else is impossible: the message only ever moves the sender
ctf(C, { action: 'team', team: 'blue', id: 'a' }); assert.equal(teams(A).a, 'red'); assert.equal(teams(A).c, 'blue');
ctf(C, { action: 'team', team: 'red' });

// fill up: 5 riders, then 4 on red
const D = join('d', 4), E = join('e', 5);
assert.deepEqual(teams(A), { a: 'red', b: 'blue', c: 'red', d: 'blue', e: 'red' });
ctf(B, { action: 'team', team: 'red' }); assert.equal(Object.values(teams(A)).filter(t => t === 'red').length, 4);
ctf(D, { action: 'team', team: 'red' }); assert.equal(last(D, 'ctfError').message, 'red team is full'); assert.equal(teams(A).d, 'blue');
// host shuffle: even split, rebroadcast
ctf(A, { action: 'shuffle' });
{ const v = Object.values(teams(E)); assert.equal(v.length, 5); assert(Math.abs(v.filter(t => t === 'red').length - v.filter(t => t === 'blue').length) <= 1); }

// planting needs a position, starting needs both bases
ctf(A, { action: 'start' }); assert.equal(last(A, 'ctfError').message, 'Plant both bases first');
ctf(A, { action: 'base', team: 'red' }); assert.equal(last(A, 'ctfError').message, 'Start riding first');
clock += 100; room.webSocketMessage(A, poseAt(0)); ctf(A, { action: 'base', team: 'red' });
clock += 100; room.webSocketMessage(A, poseAt(40)); ctf(A, { action: 'base', team: 'blue' });
assert.deepEqual(last(B, 'ctf').state.bases, { red: [0, 0, 0], blue: [40, 0, 0] });

// map placement: a position sent with the message
ctf(A, { action: 'base', team: 'blue', pos: [300, 12.5, 0] }); assert.deepEqual(last(B, 'ctf').state.bases.blue, [300, 12.5, 0]); assert.equal(last(B, 'ctf').state.notice, 'blue base planted');
assert.deepEqual(stored.get('ctf').bases.blue, [300, 12.5, 0], 'stored for restarts'); assert.equal(last(B, 'ctf').state.minBase, CTF.MIN_BASE_M);
ctf(A, { action: 'base', team: 'red', pos: [10, null, 0] }); assert.deepEqual(last(B, 'ctf').state.bases.red, [10, null, 0]);
// refused: too close (message to the host only), invalid, and not the host
{ const errs = () => A.messages.filter(m => m.type === 'ctfError').length, n = errs(), snap = JSON.stringify(last(B, 'ctf').state.bases);
  ctf(A, { action: 'base', team: 'blue', pos: [10 + CTF.MIN_BASE_M - 1, 0, 0] }); assert.match(last(A, 'ctfError').message, /Too close to the red base: keep the bases at least 40 m apart/);
  ctf(A, { action: 'base', team: 'blue', pos: [1, 2] }); assert.equal(last(A, 'ctfError').message, 'That base position is not valid');
  ctf(A, { action: 'base', team: 'blue', pos: [0, 0, 1e6] }); assert.equal(last(A, 'ctfError').message, 'That base position is not valid');
  ctf(A, { action: 'base', team: 'purple', pos: [500, 0, 0] }); assert.equal(last(A, 'ctfError').message, 'Pick red or blue');
  assert.equal(errs(), n + 4); assert.equal(JSON.stringify(last(B, 'ctf').state.bases), snap, 'refused bases change nothing');
  const bn = B.messages.length; ctf(B, { action: 'base', team: 'blue', pos: [500, 0, 500] }); assert.equal(JSON.stringify(last(A, 'ctf').state.bases), snap, 'only the host plants'); assert.equal(B.messages.length, bn, 'and a non-host gets no error, as before'); }
// the old bug: riding to the same spot twice used to allow both bases on top of each other
clock += 100; room.webSocketMessage(A, poseAt(300)); ctf(A, { action: 'base', team: 'red' }); assert.match(last(A, 'ctfError').message, /Too close to the blue base/);
// then back to the riding flow of before (no pos): unchanged behaviour
clock += 100; room.webSocketMessage(A, poseAt(0)); ctf(A, { action: 'base', team: 'red' });
clock += 100; room.webSocketMessage(A, poseAt(40)); ctf(A, { action: 'base', team: 'blue' });
assert.deepEqual(last(B, 'ctf').state.bases, { red: [0, 0, 0], blue: [40, 0, 0] });
ctf(A, { action: 'start' }); st = last(B, 'ctf').state; assert.equal(st.phase, 'running'); assert.equal(alarmAt, st.endsAt);

// locked during the game
const frozen = JSON.stringify(teams(A)); const errs = B.messages.filter(m => m.type === 'ctfError').length;
ctf(B, { action: 'team', team: teams(A).b === 'red' ? 'blue' : 'red' });
assert.equal(last(B, 'ctfError').message, 'Teams are locked during a game'); assert.equal(B.messages.filter(m => m.type === 'ctfError').length, errs + 1);
ctf(A, { action: 'shuffle' }); assert.equal(JSON.stringify(teams(A)), frozen);
// the host cannot move a base mid-game either (and is told why); non-hosts are ignored as ever
{ const bases = JSON.stringify(last(A, 'ctf').state.bases); ctf(A, { action: 'base', team: 'red', pos: [900, 0, 900] }); assert.equal(last(A, 'ctfError').message, 'Bases are locked during a game');
  ctf(A, { action: 'base', team: 'blue' }); assert.equal(last(A, 'ctfError').message, 'Bases are locked during a game'); assert.equal(JSON.stringify(last(A, 'ctf').state.bases), bases); assert.equal(last(A, 'ctf').state.phase, 'running'); }
// a rider joining mid-game is put on the smaller side; leavers are forgotten
const F = join('f', 6); { const t = teams(A), others = Object.entries(t).filter(([id]) => id !== 'f').map(([, v]) => v); const small = others.filter(x => x === 'red').length <= others.filter(x => x === 'blue').length ? 'red' : 'blue'; assert.equal(t.f, small); }
leave(F); assert(!('f' in teams(A))); assert(!('f' in stored.get('ctf').picks));
// the match finishes, and teams can be changed again for the rematch
clock = st.endsAt + 1; room.alarm();
assert.equal(last(A, 'ctf').state.phase, 'ended');
{ const target = teams(A).b === 'red' ? 'blue' : 'red'; ctf(B, { action: 'team', team: target }); assert.equal(teams(A).b, target); }
// an empty room forgets everything
for (const ws of [...sockets]) leave(ws); assert.equal(room.mode, null); assert.equal(room.ctf, null);
Date.now = realNow;

// ---------- client: the selector ----------
function el() {
  return { style: {}, children: [], attrs: {}, listeners: {}, _t: '',
    set textContent(v) { this._t = v; }, get textContent() { return this._t; },
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, remove() { this.removed = true; },
    setAttribute(k, v) { this.attrs[k] = v; }, getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 420 }; }, addEventListener(t, f) { this.listeners[t] = f; }, blur() {}, focus() {} };
}
globalThis.document = { createElement: () => el(), createElementNS: () => el(), body: el() };
const win = { l: {}, added: 0, removed: 0, addEventListener(t, f, c) { this.l[t] = f; this.added++; assert.equal(c, true, 'captured, so arrows never steer the bike'); }, removeEventListener(t) { delete this.l[t]; this.removed++; } };
globalThis.window = win;
const { CtfGame } = await import('./site/game/ctf-ui.js');
const sent = [], hud = el();
const mine = { id: 'me', ws: { readyState: 1, send: s => sent.push(JSON.parse(s)) } };
const ui = new CtfGame(mine, hud);
const state = over => ({ phase: 'setup', bases: { red: null, blue: null }, carrier: { red: null, blue: null }, score: { red: 0, blue: 0 }, endsAt: 0, winner: null, notice: null,
  teams: { me: 'red', x: 'blue', y: 'blue' }, riders: { me: 1, x: 2, y: 4 }, teamMax: 4, host: 'me', ...over });
const keyEvt = (key, target = { tagName: 'DIV' }) => ({ key, target, repeat: false, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } });
const cell = (col, i) => ui.cols.children[col].children[i];

assert.equal(ui.selShown, false); assert.equal(ui.teamOpen, false);   // starts hidden (display:none comes from its cssText)
ui.setActive(true); ui.update({ now: Date.now(), state: state() });
assert.equal(ui.teamOpen, true); assert.equal(ui.sel.style.display, 'flex'); assert.equal(win.added, 1);   // opens by itself on first sight of the setup
assert.equal(ui.cols.children.length, 2);
assert.equal(ui.cols.children[0].children.length, 5); assert.equal(ui.cols.children[1].children.length, 5);   // header + 4 slots each
assert.equal(cell(0, 0).children[0].textContent, 'RED TEAM'); assert.equal(cell(0, 0).children[1].textContent, '1 / 4');
assert.equal(cell(1, 0).children[1].textContent, '2 / 4');
assert.equal(cell(0, 1).textContent, '▶ You (Rider 1) ★');                                                  // you, with rider number and host star
assert.equal(cell(1, 1).textContent, 'Rider 2'); assert.equal(cell(1, 2).textContent, 'Rider 4');
assert.equal(cell(0, 2).textContent, 'Open'); assert.equal(cell(1, 3).textContent, 'Open');
assert.equal(ui.hostButtons.style.display, 'flex'); assert.equal(ui.selHost.style.display, 'flex'); assert.equal(ui.panel.style.display, 'flex');
assert.match(ui.selInfo.textContent, /Bases: red not planted, blue not planted/);

// moving: column tap, arrow keys, A / D
ui.cols.children[1].onclick(); assert.deepEqual(sent.pop(), { type: 'ctf', action: 'team', team: 'blue' });
ui.cols.children[0].onclick(); assert.equal(sent.length, 0, 'already on red: nothing is sent');
let e = keyEvt('d'); win.l.keydown(e); assert.deepEqual(sent.pop(), { type: 'ctf', action: 'team', team: 'blue' }); assert(e.prevented && e.stopped);
e = keyEvt('ArrowRight'); win.l.keydown(e); assert.equal(sent.pop().team, 'blue'); assert(e.stopped);
e = keyEvt('ArrowLeft'); win.l.keydown(e); assert.equal(sent.length, 0); assert(e.stopped, 'still swallowed, so it cannot steer the bike');
e = { ...keyEvt('d'), repeat: true }; win.l.keydown(e); assert.equal(sent.length, 0, 'held keys do not spam the server');
e = keyEvt('d', { tagName: 'INPUT' }); win.l.keydown(e); assert.equal(sent.length, 0); assert(!e.prevented, 'typing in chat is left alone');
e = { ...keyEvt('d'), ctrlKey: true }; win.l.keydown(e); assert.equal(sent.length, 0);
// the server moved us
ui.update({ now: Date.now(), state: state({ teams: { me: 'blue', x: 'blue', y: 'blue' } }) });
assert.equal(cell(1, 1).textContent, '▶ You (Rider 1) ★'); assert.equal(cell(0, 0).children[1].textContent, '0 / 4');
// a full team cannot be joined (and says so)
ui.update({ now: Date.now(), state: state({ teams: { me: 'red', x: 'blue', y: 'blue', z: 'blue', w: 'blue' }, riders: { me: 1, x: 2, y: 4, z: 6, w: 8 } }) });
assert.equal(cell(1, 0).children[1].textContent, 'FULL'); assert.match(ui.cols.children[1].style.cssText, /cursor:not-allowed/);
ui.error('blue team is full'); assert.equal(ui.selNote.textContent, 'blue team is full');
// Enter on a button is left to the button; Escape / Enter elsewhere close the selector
e = keyEvt('Enter', { tagName: 'BUTTON' }); win.l.keydown(e); assert.equal(ui.teamOpen, true); assert(!e.stopped);
e = keyEvt('Escape'); win.l.keydown(e); assert.equal(ui.teamOpen, false); assert.equal(ui.sel.style.display, 'none'); assert.equal(win.removed, 1); assert.equal(Object.keys(win.l).length, 0);
// it stays closed on later updates, and comes back from the Teams button
ui.update({ now: Date.now(), state: state() }); assert.equal(ui.teamOpen, false);
ui.openTeams(); assert.equal(ui.teamOpen, true); assert.equal(win.added, 2);
// non-hosts do not get host controls; the host buttons send the host actions
ui.update({ now: Date.now(), state: state({ host: 'x' }) }); assert.equal(ui.hostButtons.style.display, 'none'); assert.equal(ui.selHost.style.display, 'none'); assert.equal(ui.panel.style.display, 'flex');
ui.update({ now: Date.now(), state: state() });
ui.selHost.children[0].onclick(); assert.deepEqual(sent.pop(), { type: 'ctf', action: 'shuffle' });
ui.selHost.children[1].onclick(); assert.deepEqual(sent.pop(), { type: 'ctf', action: 'start' });
// the game starting closes it and removes the controls; nothing can be picked or reopened while it runs
ui.update({ now: Date.now(), state: state({ phase: 'running', endsAt: Date.now() + 60000 }) });
assert.equal(ui.teamOpen, false); assert.equal(ui.sel.style.display, 'none'); assert.equal(ui.panel.style.display, 'none'); assert.equal(Object.keys(win.l).length, 0);
ui.openTeams(); assert.equal(ui.teamOpen, false); ui.pickTeam('blue'); assert.equal(sent.length, 0);
// after the game the result is shown and teams can be swapped for the rematch
ui.update({ now: Date.now(), state: state({ phase: 'ended', winner: 'red', score: { red: 3, blue: 1 } }) }); ui.openTeams();
assert.match(ui.selSub.textContent, /RED won 3:1/);
// leaving the mode closes everything; a fresh game opens it again
ui.setActive(false); assert.equal(ui.sel.style.display, 'none'); assert.equal(ui.teamOpen, false);
ui.setActive(true); ui.update({ now: Date.now(), state: state() }); assert.equal(ui.teamOpen, true);
ui.dispose(); assert.equal(ui.sel.removed, true); assert.equal(Object.keys(win.l).length, 0);

// ---------- client: the base map ----------
{
  const { courseOf, fitMap, nearestOnCourse, toMap, MAP_W, MAP_H } = await import('./site/game/ctf-ui.js');
  const N = 300, tx = Float32Array.from({ length: N }, (_, i) => i), tz = Float32Array.from({ length: N }, (_, i) => i * 0.5);
  const track = { n: N, length: N - 1, free: false, x: tx, z: tz, surfaceAt: s => s / 10 };
  // geometry
  assert.equal(courseOf({ track }), track); assert.equal(courseOf({}), null); assert.equal(courseOf({ track: { ...track, free: true } }), null, 'free-roam maps have no course line');
  assert.equal(courseOf({ track: { ...track, n: 5 } }), null); assert.equal(courseOf({ track: { ...track, x: Float32Array.from({ length: N }, () => NaN) } }), null);
  const fit = fitMap(tx, tz, N); for (const i of [0, 150, 299]) { const [a, b] = fit.at(tx[i], tz[i]); assert(a >= 0 && a <= MAP_W && b >= 0 && b <= MAP_H); assert(Math.abs(nearestOnCourse(tx, tz, N, fit, a + 3, b - 2) - i) <= 3, "snaps to the neighbourhood"); assert.equal(nearestOnCourse(tx, tz, N, fit, a, b), i); }
  const flat = fitMap(Float32Array.of(0, 0, 0), Float32Array.of(0, 5, 10), 3); assert(Number.isFinite(flat.k) && flat.k > 0, 'a straight vertical course still fits');
  assert.deepEqual(toMap({ left: 10, top: 20, width: 300, height: 210 }, 160, 125), [300, 210]);   // half-size svg
  assert.deepEqual(toMap({ left: 0, top: 0, width: 600, height: 520 }, 300, 260), [300, 210]);       // letterboxed: 50px bars top and bottom

  // no course line (hall / harbor / shore, or no data): only the old Plant buttons
  const none = new CtfGame({ id: 'me', ws: mine.ws }, el()); none.setActive(true); none.update({ now: Date.now(), state: state() });
  assert.equal(none.mapBtn.style.display, 'none'); assert.equal(none.selMapBtn.style.display, 'none'); assert.equal(none.hostButtons.style.display, 'flex');
  none.openMap(); assert.equal(none.mapOpen, false); none.dispose();

  const u = new CtfGame({ id: 'me', ws: mine.ws, game: { track, model: { root: { position: { x: 0, z: 0 } } } } }, el());
  u.setActive(true); u.update({ now: Date.now(), state: state({ minBase: 40 }) }); u.closeTeams();
  assert.equal(u.mapBtn.style.display, ''); assert.equal(u.mapBtn.textContent, 'Place bases'); assert.equal(u.selMapBtn.style.display, ''); assert.equal(u.hostButtons.style.display, 'flex', 'Plant buttons stay');
  sent.length = 0; u.openMap(); assert.equal(u.mapOpen, true); assert.equal(u.map.style.display, 'flex'); assert.match(u.map.style.cssText, /z-index:39/);
  assert.equal(u.mapSub.textContent, 'Step 1 of 2: tap where the RED base goes');
  const tap = (i, dx = 0, dy = 0) => { const [a, b] = u.fit.at(tx[i], tz[i]); u.svg.listeners.click({ clientX: a + dx, clientY: b + dy }); };
  tap(100); assert.deepEqual(sent.pop(), { type: 'ctf', action: 'base', team: 'red', pos: [100, 10, 50] }, 'snaps to the course point, with its height');
  assert.equal(u.mapNote.textContent, '', 'nothing confirmed until the server says so');
  u.update({ now: Date.now(), state: state({ minBase: 40, bases: { red: [100, 10, 50], blue: null } }) });
  assert.equal(u.mapNote.textContent, 'RED base placed ✓'); assert.equal(u.mapSub.textContent, 'Step 2 of 2: tap where the BLUE base goes'); assert.match(u.mapChips.children[0].textContent, /RED base ✓ set/); assert.match(u.mapChips.children[1].textContent, /BLUE base not set/);
  tap(110); assert.equal(sent.length, 0, 'too close to red: not even sent'); assert.match(u.mapNote.textContent, /Too close to the red base: keep the bases at least 40 m apart/);
  tap(250); assert.deepEqual(sent.pop(), { type: 'ctf', action: 'base', team: 'blue', pos: [250, 25, 125] });
  u.error('Too close to the red base: x'); assert.equal(u.awaiting, null);
  tap(250); sent.pop(); u.update({ now: Date.now(), state: state({ minBase: 40, bases: { red: [100, 10, 50], blue: [250, 25, 125] } }) });
  assert.equal(u.mapSub.textContent, 'Both bases are set. Press Start CTF, or tap a flag to move it.'); assert.equal(u.pick, null); tap(20); assert.equal(sent.length, 0, 'no base selected: taps do nothing');
  u.mapAct.children[0].onclick(); assert.deepEqual(sent.pop(), { type: 'ctf', action: 'start' });
  u.mapChips.children[0].onclick(); assert.equal(u.mapSub.textContent, 'Tap a new spot for the RED base'); tap(30); assert.deepEqual(sent.pop().pos, [30, 3, 15], 're-tapping moves a base');
  // keys: Escape closes, movement keys never reach the bike
  let k = keyEvt('ArrowLeft'); win.l.keydown(k); assert(k.stopped && k.prevented); k = keyEvt('d', { tagName: 'INPUT' }); win.l.keydown(k); assert(!k.stopped, 'chat typing is left alone');
  k = keyEvt('Escape'); win.l.keydown(k); assert(k.stopped); assert.equal(u.mapOpen, false); assert.equal(u.map.style.display, 'none'); assert.equal(Object.keys(win.l).length, 0);
  // the selector underneath does not eat the map's keys, and comes back when the map closes
  u.openTeams(); u.openMap(); k = keyEvt('Escape'); win.l.keydown(k); assert.equal(u.mapOpen, false); assert.equal(u.teamOpen, true, 'first Escape closes only the map');
  // non-hosts can look but not change
  u.closeTeams(); u.update({ now: Date.now(), state: state({ host: 'x', minBase: 40, bases: { red: [100, 10, 50], blue: [250, 25, 125] } }) });
  assert.equal(u.mapBtn.textContent, 'Base map'); u.openMap(); assert.match(u.mapSub.textContent, /^The host is placing the bases/);
  tap(60); assert.equal(sent.length, 0); assert.equal(u.mapChips.children[0].onclick, undefined, 'chips are plain labels'); assert.equal(u.mapAct.children.length, 1); assert.equal(u.selMapBtn.style.display, 'none');
  // the game starting closes the map
  u.update({ now: Date.now(), state: state({ host: 'x', phase: 'running', endsAt: Date.now() + 60000 }) }); assert.equal(u.mapOpen, false); assert.equal(u.map.style.display, 'none'); assert.equal(Object.keys(win.l).length, 0);
  u.dispose(); assert.equal(u.map.removed, true);
}
// a room that saved its state before this change still loads, plays and publishes
{
  const oldCtf = { phase: 'setup', bases: { red: [0, 1, 0], blue: [200, 2, 0] }, carrier: { red: null, blue: null }, last: {}, score: { red: 0, blue: 0 }, endsAt: 0, winner: null, notice: 'blue base planted' };
  const kv = new Map([['mode', 'ctf'], ['ctf', oldCtf]]); let boot;
  const r2 = new RideRoom({ getWebSockets: () => [], storage: { get: async k => kv.get(k), put: async () => {}, delete: async () => {}, setAlarm: async () => {}, deleteAlarm: async () => {} }, blockConcurrencyWhile: f => { boot = f(); } }); await boot;
  assert.equal(r2.mode, 'ctf'); assert.deepEqual(r2.ctf.bases.blue, [200, 2, 0]);
  assert.equal(publicCtf(r2.ctf, [R(1), R(2)]).minBase, CTF.MIN_BASE_M); assert.equal(startCtf(r2.ctf, [R(1), R(2)], 0), null); assert.equal(r2.ctf.notice, null);
}
console.log('Capture the Flag teams: balancing, picking, cap, shuffle, locking, scoring by picked team, room flow, selector UI, base placement (server + map UI) and old saved states tests passed.');
