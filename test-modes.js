import assert from 'node:assert/strict';
import { RACE, newRace, stepRace, recordFinish, syncRacers, cancelRace, publicRace, raceActive, raceDeadline, trustedMs } from './server/race.mjs';
import { RideRoom, validMode, MODES } from './server/worker.mjs';
import { capture } from './site/game/multiplayer-v45.js';

// ---------- race rules (pure) ----------
{
  const ids = ['a', 'b', 'c'];
  const r = newRace(1000, ids);
  assert.equal(r.phase, 'countdown');
  assert.equal(r.goAt, 1000 + RACE.LEAD_MS);
  assert.equal(raceDeadline(r), r.goAt);
  assert(raceActive(r));
  assert.equal(stepRace(r, r.goAt - 1).changed, false);
  assert.equal(stepRace(r, r.goAt).changed, true);
  assert.equal(r.phase, 'running');
  assert.equal(raceDeadline(r), r.endsAt);

  // finishing before GO + MIN_FINISH_MS is rejected
  let out = recordFinish(r, 'a', 100, r.goAt + 500);
  assert.equal(out.changed, false); assert(out.error);
  // a legitimate finish: client time is trusted when it is just under the server's measurement
  out = recordFinish(r, 'a', 59000, r.goAt + 60000);
  assert.equal(out.changed, true); assert.equal(r.finishes.a, 59000);
  assert.equal(r.endsAt, r.goAt + 60000 + RACE.GRACE_MS);          // grace period starts at the first finish
  // a cheating client cannot claim more than LAT_TOL_MS under the server's own measurement
  out = recordFinish(r, 'b', 1, r.goAt + 62000);
  assert.equal(r.finishes.b, 62000 - RACE.LAT_TOL_MS);
  // a client cannot claim a time slower than the server saw either; garbage falls back to the server time
  assert.equal(trustedMs(999999, 5000), 5000); assert.equal(trustedMs('x', 5000), 5000); assert.equal(trustedMs(NaN, 5000), 5000);
  // double finish and non-racers are ignored
  assert.equal(recordFinish(r, 'a', 10, r.goAt + 63000).changed, false);
  assert.equal(recordFinish(r, 'zzz', 5000, r.goAt + 63000).changed, false);
  // ranking is by time, winner first
  let pub = publicRace(r, [{ id: 'a', rider: 1 }, { id: 'b', rider: 2 }]);
  assert.deepEqual(pub.order, ['a', 'b']); assert.equal(pub.winner, 'a'); assert.equal(pub.host, 'a');   // the clamped 'cheat' (60500) is still slower than a's honest 59000
  assert.equal(r.phase, 'running');                                   // c still riding
  // grace period over: ended, c is DNF
  assert.equal(stepRace(r, r.endsAt).changed, true);
  assert.equal(r.phase, 'ended'); assert.equal(r.endReason, 'grace'); assert(!raceActive(r));
  assert.equal(raceDeadline(r), 0);
}
{
  // everyone finishing ends the race immediately
  const r = newRace(0, ['a', 'b']); stepRace(r, r.goAt);
  recordFinish(r, 'a', 30000, r.goAt + 30000); assert.equal(r.phase, 'running');
  recordFinish(r, 'b', 31000, r.goAt + 31000); assert.equal(r.phase, 'ended'); assert.equal(r.endReason, 'finished');
  // finishing after the race ended is ignored
  assert.equal(recordFinish(r, 'a', 1, r.goAt + 40000).changed, false);
}
{
  // hard cap with nobody finishing
  const r = newRace(0, ['a']); stepRace(r, r.goAt); stepRace(r, r.goAt + RACE.MAX_MS);
  assert.equal(r.phase, 'ended'); assert.equal(r.endReason, 'time');
  assert.equal(publicRace(r, [{ id: 'a', rider: 1 }]).winner, null);
}
{
  // leavers: the race carries on for the others; if everyone left it is cancelled; finishers who leave keep their time
  let r = newRace(0, ['a', 'b']); stepRace(r, r.goAt);
  r = syncRacers(r, ['a'], r.goAt + 1000); assert.deepEqual(r.racers, ['a']); assert.equal(r.phase, 'running');
  recordFinish(r, 'a', 20000, r.goAt + 20000); assert.equal(r.phase, 'ended');
  let c = newRace(0, ['a']); c = syncRacers(c, [], 100); assert.equal(c.phase, 'idle'); assert(c.notice);
  let d = newRace(0, ['a', 'b']); stepRace(d, d.goAt); recordFinish(d, 'a', 20000, d.goAt + 20000);
  d = syncRacers(d, ['b'], d.goAt + 21000); assert.equal(d.phase, 'running'); assert.equal(d.finishes.a, 20000);
  assert.equal(cancelRace('x').phase, 'idle');
}

// ---------- room: modes, host rules, race flow, free roam relay ----------
const realNow = Date.now;
let clock = 1_000_000;
Date.now = () => clock;

function fake(id, rider) {
  return { readyState: 1, data: { id, rider, last: 0, lastChat: 0 }, messages: [],
    send(s) { this.messages.push(JSON.parse(s)); },
    deserializeAttachment() { return this.data; }, serializeAttachment(v) { this.data = v; },
    close() { this.readyState = 3; } };
}
const nodeStub = { isObject3D: true, position: { toArray: () => [0, 0, 0] }, quaternion: { toArray: () => [0, 0, 0, 1] }, scale: { toArray: () => [1, 1, 1] } };
const model = { root: nodeStub, frame: nodeStub, bike: nodeStub, body: nodeStub, hips: nodeStub, torso: nodeStub, neckJoint: nodeStub, head: nodeStub, frontEnd: nodeStub, crankset: nodeStub, wheels: [nodeStub, nodeStub], pedals: [nodeStub, nodeStub], limbs: Array.from({ length: 4 }, () => ({ upper: nodeStub, mid: nodeStub, lower: nodeStub, end: nodeStub })) };
const pose = capture(model);
const poseMsg = live => JSON.stringify({ type: 'pose', bike: 'dh', live, pose });
const last = (s, type) => [...s.messages].reverse().find(m => m.type === type);
const count = (s, type) => s.messages.filter(m => m.type === type).length;

const stored = new Map(); let alarmAt = null;
const sockets = [];
const room = new RideRoom({
  getWebSockets: () => sockets,
  storage: { get: async k => stored.get(k), put: async (k, v) => { stored.set(k, v); }, delete: async k => { stored.delete(k); }, setAlarm: async t => { alarmAt = t; }, deleteAlarm: async () => { alarmAt = null; } }
});
const send = (ws, m) => room.webSocketMessage(ws, JSON.stringify(m));

assert.deepEqual(MODES, ['freeroam', 'night', 'race', 'timeattack', 'tag', 'ctf', 'tricks']);
assert(validMode('race') && !validMode('battle') && !validMode(null));

// first rider into a new room: mode is unset and they are the host
const a = fake('a', 1); sockets.push(a); room.onJoin();
assert.equal(last(a, 'mode').mode, null); assert.equal(last(a, 'mode').host, 'a');
assert.equal(count(a, 'tag'), 0); assert.equal(count(a, 'race'), 0);   // free roam sends no game state at all
const b = fake('b', 2); sockets.push(b); room.onJoin();
assert.equal(last(b, 'mode').host, 'a');

// free roam (mode unset) still relays poses exactly as before
clock += 100; room.webSocketMessage(a, poseMsg(true));
assert.equal(last(b, 'pose').id, 'a');
assert.equal(count(a, 'pose'), 0);

// only the host can set the mode, and only valid modes are accepted
send(b, { type: 'mode', mode: 'race' });
assert.equal(last(b, 'modeError').message, 'Only the host can change the game mode'); assert.equal(room.mode, null);
send(a, { type: 'mode', mode: 'battle' }); assert.equal(room.mode, null);
send(a, { type: 'mode', mode: 'freeroam' });
assert.equal(room.mode, 'freeroam'); assert.equal(last(b, 'mode').mode, 'freeroam');
assert.equal(count(b, 'tag'), 0); assert.equal(count(b, 'race'), 0);
assert.equal(stored.get('mode'), 'freeroam');
// game messages are refused outside their mode
send(a, { type: 'tag', action: 'start', minutes: 3 }); assert.equal(last(a, 'tagError').message, 'Tag is not the active mode');
send(a, { type: 'race', action: 'start' }); assert.equal(last(a, 'raceError').message, 'Race is not the active mode');
// poses still relay in free roam
clock += 100; room.webSocketMessage(b, poseMsg(true)); assert.equal(last(a, 'pose').id, 'b');

// ----- Race -----
send(a, { type: 'mode', mode: 'race' });
assert.equal(room.mode, 'race'); assert.equal(last(b, 'race').state.phase, 'idle');
send(b, { type: 'race', action: 'start' }); assert.equal(last(b, 'raceError').message, 'Only the host can start a race');
clock += 1000; const t0 = clock;
send(a, { type: 'race', action: 'start' });
let st = last(b, 'race').state;
assert.equal(st.phase, 'countdown'); assert.equal(st.goAt, t0 + RACE.LEAD_MS); assert.deepEqual(st.racers.sort(), ['a', 'b']);
assert.equal(alarmAt, st.goAt);                                         // the alarm is armed for GO
assert.equal(stored.get('race').phase, 'countdown');                    // and the race is persisted
send(a, { type: 'race', action: 'start' }); assert.equal(count(b, 'race') && last(b, 'race').state.goAt, st.goAt);  // cannot restart mid-race
// a rider joining mid-race spectates and cannot finish
const c = fake('c', 3); sockets.push(c); room.onJoin();
assert.equal(last(c, 'race').state.phase, 'countdown'); assert(!last(c, 'race').state.racers.includes('c'));
// GO: the next pose (or the alarm) flips the race to running
clock = st.goAt + 5; a.data.last = 0; room.webSocketMessage(a, poseMsg(true));
assert.equal(last(b, 'race').state.phase, 'running');
assert.equal(alarmAt, st.goAt + RACE.MAX_MS);
// spectator finish is ignored
clock = st.goAt + 40000; send(c, { type: 'race', action: 'finish', ms: 40000 }); assert.equal(Object.keys(last(a, 'race').state.finishes).length, 0);
// two racers finish; b is faster
clock = st.goAt + 61000; send(a, { type: 'race', action: 'finish', ms: 60800 });
st = last(b, 'race').state; assert.equal(st.phase, 'running'); assert.deepEqual(st.order, ['a']);
clock = st.goAt + 60500; send(b, { type: 'race', action: 'finish', ms: 59900 });
st = last(a, 'race').state;
assert.equal(st.phase, 'ended'); assert.equal(st.endReason, 'finished'); assert.deepEqual(st.order, ['b', 'a']); assert.equal(st.winner, 'b');
assert.equal(alarmAt, null);
// host switches to tag: race state is dropped and tag starts clean
send(a, { type: 'mode', mode: 'tag' });
assert.equal(room.race, null); assert.equal(last(c, 'tag').state.phase, 'idle'); assert.equal(stored.get('race'), undefined);
// a host leaving hands the host role (and the mode menu) to the next rider
sockets.splice(sockets.indexOf(a), 1); a.readyState = 3; room.webSocketClose(a, 1000, '');
assert.equal(last(b, 'mode').host, 'b'); assert.equal(room.mode, 'tag');
// a racer leaving mid-race: the race continues for those left
send(b, { type: 'mode', mode: 'race' });
clock += 1000; send(b, { type: 'race', action: 'start' });
clock = room.race.goAt + 10; room.alarm();
assert.equal(room.race.phase, 'running');
sockets.splice(sockets.indexOf(c), 1); c.readyState = 3; room.webSocketClose(c, 1000, '');
assert.deepEqual(room.race.racers, ['b']); assert.equal(room.race.phase, 'running');
// the host can cancel a race
send(b, { type: 'race', action: 'cancel' }); assert.equal(last(b, 'race').state.phase, 'idle'); assert.equal(last(b, 'race').state.notice, 'Race cancelled by the host');
// last rider leaves: the room resets completely so the next host chooses afresh
sockets.splice(0, sockets.length); b.readyState = 3; room.webSocketClose(b, 1000, '');
assert.equal(room.mode, null); assert.equal(room.race, null); assert.equal(room.tag, null);
assert.equal(stored.get('mode'), undefined); assert.equal(alarmAt, null);
const d = fake('d', 1); sockets.push(d); room.onJoin();
assert.equal(last(d, 'mode').mode, null); assert.equal(last(d, 'mode').host, 'd');

// persisted mode survives a Durable Object restart
stored.set('mode', 'race'); stored.set('race', newRace(clock, ['d']));
const revived = new RideRoom({ getWebSockets: () => [], storage: { get: async k => stored.get(k), put: async () => {}, delete: async () => {} , setAlarm: async () => {}, deleteAlarm: async () => {} }, blockConcurrencyWhile: fn => fn() });
await new Promise(r => setTimeout(r, 0));
assert.equal(revived.mode, 'race'); assert.equal(revived.race.phase, 'countdown');
const junk = new RideRoom({ getWebSockets: () => [], storage: { get: async k => (k === 'mode' ? 'bogus' : undefined) }, blockConcurrencyWhile: fn => fn() });
await new Promise(r => setTimeout(r, 0)); assert.equal(junk.mode, null);

Date.now = realNow;

// ---------- client: DOM stub, mode menu, race start and finish ----------
function el() {
  return { style: {}, children: [], hidden: false, attrs: {}, listeners: {}, _t: '',
    set textContent(v) { this._t = v; }, get textContent() { return this._t; },
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, remove() { this.removed = true; },
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.listeners[t] = f; }, blur() {}, focus() {} };
}
globalThis.document = { createElement: () => el(), body: el() };
const { RoomModes } = await import('./site/game/modes-ui.js');
const { startRun, fmtTime, ordinal } = await import('./site/game/race-ui.js');

assert.equal(fmtTime(62345), '1:02.34'); assert.equal(fmtTime(0), '0:00.00'); assert.equal(fmtTime(-5), '0:00.00');
assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);

// startRun uses the page's own start hook at the gate, and falls back to game.start()
{
  const viaMenu = { phase: 'idle', started: 0, input: { onMenu() { viaMenu.started++; viaMenu.phase = 'countdown'; } }, start() { throw new Error('should not be called'); } };
  assert.equal(startRun(viaMenu), true); assert.equal(viaMenu.started, 1);
  const direct = { phase: 'finished', input: {}, start() { this.phase = 'countdown'; } };
  assert.equal(startRun(direct), true); assert.equal(direct.phase, 'countdown');
  const ignoring = { phase: 'finished', input: { onMenu() {} }, start() { this.phase = 'countdown'; } };   // page ignores Menu on the finish screen
  assert.equal(startRun(ignoring), true);
  const midRun = { phase: 'running', input: { onMenu() { throw new Error('pause toggle must not be used'); } }, start() { this.phase = 'countdown'; } };
  assert.equal(startRun(midRun), true);
  const broken = { phase: 'idle', input: {}, start() { throw new Error('boom'); } };
  const warn = console.warn; console.warn = () => {}; assert.equal(startRun(broken), false); console.warn = warn;
}

function clientRoom(id) {
  const game = { phase: 'idle', raceTime: 0, input: { onMenu() { game.start(); } }, start() { game.phase = 'countdown'; game.starts = (game.starts || 0) + 1; } };
  const sent = [];
  return { id, game, ws: { readyState: 1, send: s => sent.push(JSON.parse(s)) }, sent };
}
{
  // host of a new room sees the menu; others do not
  const hostRoom = clientRoom('h'), guestRoom = clientRoom('g');
  const host = new RoomModes(hostRoom, el()), guest = new RoomModes(guestRoom, el());
  assert.equal(host.overlay.style.display, 'none');                    // nothing is shown before the server speaks
  host.setMode({ type: 'mode', mode: null, host: 'h', now: 0 }); guest.setMode({ type: 'mode', mode: null, host: 'h', now: 0 });
  assert.equal(host.overlay.style.display, 'flex'); assert.equal(guest.overlay.style.display, 'none');
  assert.equal(host.cancelButton.hidden, true);                         // a new room cannot skip the choice
  assert.match(guest.label.textContent, /host is choosing/);
  // picking sends the choice and the server's reply closes the menu
  host.buttons.race.onclick();
  assert.deepEqual(hostRoom.sent.at(-1), { type: 'mode', mode: 'race' });
  host.setMode({ type: 'mode', mode: 'race', host: 'h', now: 0 }); guest.setMode({ type: 'mode', mode: 'race', host: 'h', now: 0 });
  assert.equal(host.overlay.style.display, 'none'); assert.equal(host.race.active, true); assert.equal(host.tag.active, false);
  assert.equal(guest.changeButton.style.display, 'none'); assert.equal(host.changeButton.style.display, '');
  // host can reopen it later and cancel
  host.changeButton.onclick(); assert.equal(host.overlay.style.display, 'flex'); assert.equal(host.cancelButton.hidden, false);
  host.cancelButton.onclick(); assert.equal(host.overlay.style.display, 'none');
  // switching to free roam hides both game HUDs
  host.setMode({ type: 'mode', mode: 'freeroam', host: 'h', now: 0 });
  assert.equal(host.race.active, false); assert.equal(host.tag.active, false); assert.equal(host.race.banner.hidden, true); assert.equal(host.tag.banner.hidden, true);
  // host handover opens the menu for the new host of a still-unset room
  const g2 = new RoomModes(clientRoom('g'), el()); g2.setMode({ mode: null, host: 'x' }); assert.equal(g2.overlay.style.display, 'none');
  g2.setMode({ mode: null, host: 'g' }); assert.equal(g2.overlay.style.display, 'flex');
  // losing the connection clears everything
  host.reset(); assert.equal(host.overlay.style.display, 'none'); assert.equal(host.row.style.display, 'none');
  host.dispose(); guest.dispose(); g2.dispose();

  // Race: the run starts at GO - 3s, once, and the finish is reported once
  const r = clientRoom('p'), other = clientRoom('q');
  const modes = new RoomModes(r, el());
  modes.setMode({ mode: 'race', host: 'p', now: Date.now() });
  const goAt = Date.now() + 5000;
  modes.race.update({ type: 'race', now: Date.now(), state: { phase: 'countdown', goAt, endsAt: goAt + 1e6, racers: ['p', 'q'], finishes: {}, order: [], winner: null, riders: { p: 1, q: 2 }, host: 'p' } });
  modes.tick(); assert.equal(r.game.starts, undefined);                // 5s before GO: too early
  modes.race.skew = 2500;                                              // 2.5s later (server clock ahead): GO is 2.5s away, start due
  modes.tick(); modes.tick(); assert.equal(r.game.starts, 1);          // started exactly once
  assert.equal(r.game.phase, 'countdown');
  // GO: the game runs, then reaches the finish
  modes.race.update({ type: 'race', now: Date.now() + 2500, state: { phase: 'running', goAt, endsAt: goAt + 1e6, racers: ['p', 'q'], finishes: {}, order: [], winner: null, riders: { p: 1, q: 2 }, host: 'p' } });
  modes.tick(); assert.equal(r.sent.filter(m => m.type === 'race').length, 0);
  r.game.phase = 'running'; r.game.raceTime = 12.3456; modes.tick();
  assert.equal(r.sent.filter(m => m.action === 'finish').length, 0);   // still riding
  r.game.phase = 'finished'; modes.tick(); modes.tick();
  const finishes = r.sent.filter(m => m.action === 'finish');
  assert.equal(finishes.length, 1); assert.equal(finishes[0].ms, 12346);
  // a stale 'finished' from before the race never counts as a finish
  const o = new RoomModes(other, el()); o.setMode({ mode: 'race', host: 'p', now: Date.now() });
  other.game.phase = 'finished';
  o.race.update({ type: 'race', now: Date.now(), state: { phase: 'running', goAt: Date.now() - 1000, endsAt: Date.now() + 1e6, racers: ['q'], finishes: {}, order: [], winner: null, riders: { q: 1 }, host: 'p' } });
  o.tick(); other.game.phase = 'finished'; o.tick();
  // (it was started late by tick(); the fake start() set 'countdown', so no finish yet)
  assert.equal(other.sent.filter(m => m.action === 'finish').length, 0);
  // spectators are never started
  const sp = clientRoom('s'); const spm = new RoomModes(sp, el()); spm.setMode({ mode: 'race', host: 'p', now: Date.now() });
  spm.race.update({ type: 'race', now: Date.now(), state: { phase: 'countdown', goAt: Date.now() + 100, endsAt: 1e12, racers: ['p'], finishes: {}, order: [], winner: null, riders: { p: 1, s: 2 }, host: 'p' } });
  spm.tick(); assert.equal(sp.game.starts, undefined);
  // results banner
  modes.race.update({ type: 'race', now: Date.now(), state: { phase: 'ended', goAt, endsAt: 0, racers: ['p', 'q'], finishes: { q: 11000, p: 12346 }, order: ['q', 'p'], winner: 'q', endReason: 'finished', riders: { p: 1, q: 2 }, host: 'p' } });
  assert.equal(modes.race.banner.hidden, false); assert.match(modes.race.line2.textContent, /Winner: Rider 2 \(0:11\.00\)/);
  assert.equal(modes.race.board.children.length, 2);
  modes.dispose(); o.dispose(); spm.dispose();
}

// Night Ride: forces the night weather without saving it, repeats it now and then, and puts the rider's own weather back after
{
  const seen = []; globalThis.window = { dispatchEvent: e => { if (e.type === 'mr:weather') seen.push(e.detail); } };
  globalThis.localStorage = { getItem: k => (k === 'mudrider-weather' ? 'fog' : null), setItem() { throw new Error('night must not overwrite the saved weather'); } };
  const nr = clientRoom('n'); const nm = new RoomModes(nr, el());
  nm.setMode({ mode: 'night', host: 'n', now: 0 }); assert.deepEqual(seen, ['night']); assert.match(nm.label.textContent, /Night Ride/);
  nm.setMode({ mode: 'night', host: 'n', now: 1 }); assert.deepEqual(seen, ['night']);      // same mode again: nothing new
  nm.nightPing = Date.now() - 3000; nm.tick(); assert.deepEqual(seen, ['night', 'night']);   // periodic re-assert
  nm.setMode({ mode: 'freeroam', host: 'n', now: 2 }); assert.deepEqual(seen.at(-1), 'fog'); // their own weather returns
  const n0 = seen.length; nm.tick(); assert.equal(seen.length, n0);
  nm.setMode({ mode: 'night', host: 'n', now: 3 }); nm.reset(); assert.equal(seen.at(-1), 'fog');   // connection lost
  // collisions switch: only Night Ride can have it, the host gets the button, and the room is told
  const calls = []; nr.setCollisions = on => calls.push(on);
  nm.setMode({ mode: 'night', host: 'n', collisions: true, now: 4 }); assert.equal(nm.collisions, true); assert.equal(calls.at(-1), true);
  assert.equal(nm.collideButton.style.display, ''); assert.equal(nm.collideButton.textContent, 'Collisions: on');
  nr.ws.send = s => nr.sent.push(JSON.parse(s)); nm.collideButton.onclick(); assert.deepEqual(nr.sent.at(-1), { type: 'mode', mode: 'night', collisions: false });
  nm.setMode({ mode: 'freeroam', host: 'n', collisions: true, now: 5 }); assert.equal(nm.collisions, false); assert.equal(calls.at(-1), false); assert.equal(nm.collideButton.style.display, 'none');
  nm.dispose();
}

console.log('Race rules, room modes, host controls, race flow, free roam relay and client mode/race logic tests passed.');
