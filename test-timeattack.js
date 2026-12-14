import assert from 'node:assert/strict';
import { TA, cleanMinutes, newSession, beginRun, recordRun, stepSession, endSession, dropOpenRun, publicSession, taActive, taDeadline, cancelSession } from './server/timeattack.mjs';
import { RACE } from './server/race.mjs';
import { RideRoom, MODES } from './server/worker.mjs';
import { RideRoom as ClientRoom } from './site/game/multiplayer-v45.js';
import { applyGhost, clearGhost, ghostOpacity, GHOST } from './site/game/ghost.js';

// ---------- rules (pure) ----------
assert.deepEqual([3, 5, 10].map(cleanMinutes), [3, 5, 10]);
assert.deepEqual([7, 0, -1, 'x', undefined, null].map(cleanMinutes), Array(6).fill(5));
assert(MODES.includes('timeattack'));
{
  const s = newSession(1000, 5);
  assert.equal(s.phase, 'running'); assert.equal(s.endsAt, 1000 + 5 * 60000); assert.equal(taDeadline(s), s.endsAt);
  assert.equal(newSession(0, 'junk').minutes, 5);

  // a run that never reported its start (it began before the window) cannot count
  assert.equal(recordRun(s, 'a', 30000, 31000).changed, false);
  assert.deepEqual(s.runs, {});

  // normal run: begin, then finish
  assert.equal(beginRun(s, 'a', 2000), true);
  let out = recordRun(s, 'a', 59000, 2000 + 60000);
  assert.equal(out.changed, true); assert.equal(out.improved, true); assert.equal(out.ms, 59000);
  assert.equal(s.runs.a.best, 59000); assert.equal(s.runs.a.attempts, 1); assert.equal(s.runs.a.openAt, 0);
  // finishing again without a new begin does not double count
  assert.equal(recordRun(s, 'a', 10000, 70000).changed, false);
  // a slower second run counts as an attempt but does not replace the best
  beginRun(s, 'a', 70000); out = recordRun(s, 'a', 64000, 70000 + 64500);
  assert.equal(out.improved, false); assert.equal(s.runs.a.best, 59000); assert.equal(s.runs.a.attempts, 2);
  // a faster one does
  beginRun(s, 'a', 140000); out = recordRun(s, 'a', 50000, 140000 + 50200);
  assert.equal(out.improved, true); assert.equal(s.runs.a.best, 50000); assert.equal(s.runs.a.attempts, 3);

  // too-short runs are rejected with an error and do not count
  beginRun(s, 'b', 5000); out = recordRun(s, 'b', 100, 5000 + 500);
  assert.equal(out.changed, false); assert(out.error); assert.equal(s.runs.b.attempts, 0);
  // a client cannot claim more than LAT_TOL_MS under the server's own measurement
  beginRun(s, 'b', 10000); out = recordRun(s, 'b', 1, 10000 + 60000);
  assert.equal(out.ms, 60000 - RACE.LAT_TOL_MS);
  // restarting replaces the open run: the time is measured from the latest begin
  beginRun(s, 'c', 20000); beginRun(s, 'c', 50000); out = recordRun(s, 'c', 9800, 50000 + 10000);
  assert.equal(out.ms, 9800);
  // a leaver's unfinished run is dropped, their best stays
  beginRun(s, 'a', 200000); dropOpenRun(s, 'a'); assert.equal(recordRun(s, 'a', 9999, 210000).changed, false); assert.equal(s.runs.a.best, 50000);

  // ranking: best time first; equal times: whoever set it earlier
  s.runs.d = { best: 50000, bestAt: 1, attempts: 1, openAt: 0 };
  const pub = publicSession(s, [{ id: 'a', rider: 1 }, { id: 'b', rider: 2 }]);
  assert.deepEqual(pub.order, ['c', 'd', 'a', 'b']);          // c 9.8s, then d and a tied on 50.0s (d set it first), then b 58.5s
  assert.equal(pub.winner, 'c'); assert.equal(pub.host, 'a'); assert.equal(pub.riders.b, 2);
  assert(!('openAt' in pub.board.a));                         // internal run timing never leaves the server
  assert.equal(Object.keys(publicSession(newSession(0, 5), []).board).length, 0);

  // the window closing ends the session and late runs are refused
  beginRun(s, 'e', s.endsAt - 5000);
  assert.equal(stepSession(s, s.endsAt - 1).changed, false);
  assert.equal(stepSession(s, s.endsAt).changed, true);
  assert.equal(s.phase, 'ended'); assert.equal(s.endReason, 'time'); assert(!taActive(s)); assert.equal(taDeadline(s), 0);
  assert.equal(recordRun(s, 'e', 4000, s.endsAt + 100).changed, false);
  assert.equal(beginRun(s, 'e', s.endsAt + 1), false);
}
{
  // a run finishing exactly after the deadline is refused even before the alarm fired
  const s = newSession(0, 3); beginRun(s, 'a', 100000);
  assert.equal(recordRun(s, 'a', 80000, s.endsAt + 1).changed, false);
  // host ending early keeps the session's results
  const t = newSession(0, 3); beginRun(t, 'a', 1000); recordRun(t, 'a', 20000, 21000);
  endSession(t, 'host'); assert.equal(t.phase, 'ended'); assert.equal(t.endReason, 'host'); assert.equal(publicSession(t, []).winner, 'a');
  assert.equal(cancelSession('x').phase, 'idle');
}

// ---------- room: modes, host rules, session flow ----------
const realNow = Date.now;
let clock = 5_000_000;
Date.now = () => clock;
function fake(id, rider) {
  return { readyState: 1, data: { id, rider, last: 0, lastChat: 0 }, messages: [],
    send(s) { this.messages.push(JSON.parse(s)); }, deserializeAttachment() { return this.data; }, serializeAttachment(v) { this.data = v; }, close() { this.readyState = 3; } };
}
const last = (s, type) => [...s.messages].reverse().find(m => m.type === type);
const stored = new Map(); let alarmAt = null; const sockets = [];
const room = new RideRoom({
  getWebSockets: () => sockets,
  storage: { get: async k => stored.get(k), put: async (k, v) => { stored.set(k, v); }, delete: async k => { stored.delete(k); }, setAlarm: async t => { alarmAt = t; }, deleteAlarm: async () => { alarmAt = null; } }
});
const send = (ws, m) => room.webSocketMessage(ws, JSON.stringify(m));

const a = fake('a', 1), b = fake('b', 2); sockets.push(a); room.onJoin(); sockets.push(b); room.onJoin();
send(a, { type: 'ta', action: 'start' }); assert.equal(last(a, 'taError').message, 'Time Attack is not the active mode');
send(a, { type: 'mode', mode: 'timeattack' });
assert.equal(room.mode, 'timeattack'); assert.equal(last(b, 'mode').mode, 'timeattack');
assert.equal(last(b, 'ta').state.phase, 'idle');                       // practise until the host starts
assert.equal(alarmAt, null);
send(b, { type: 'ta', action: 'start' }); assert.equal(last(b, 'taError').message, 'Only the host can start a session');
send(a, { type: 'tag', action: 'start', minutes: 3 }); assert.equal(last(a, 'tagError').message, 'Tag is not the active mode');
send(a, { type: 'race', action: 'start' }); assert.equal(last(a, 'raceError').message, 'Race is not the active mode');

// runs before the session do nothing
send(a, { type: 'ta', action: 'begin' }); clock += 30000; send(a, { type: 'ta', action: 'run', ms: 30000 });
assert.equal(room.ta, null);   // no session yet: nothing recorded

clock += 1000; const t0 = clock;
send(a, { type: 'ta', action: 'start', minutes: 3 });
let st = last(b, 'ta').state;
assert.equal(st.phase, 'running'); assert.equal(st.minutes, 3); assert.equal(st.endsAt, t0 + 180000);
assert.equal(alarmAt, st.endsAt); assert.equal(stored.get('ta').phase, 'running');
send(a, { type: 'ta', action: 'start', minutes: 10 }); assert.equal(room.ta.endsAt, t0 + 180000);   // cannot restart mid-session

// A's run: begin, ~61s later finish
clock += 2000; send(a, { type: 'ta', action: 'begin' });
clock += 61000; send(a, { type: 'ta', action: 'run', ms: 60700 });
st = last(b, 'ta').state; assert.deepEqual(st.order, ['a']); assert.equal(st.board.a.best, 60700); assert.equal(st.board.a.attempts, 1);
// B never sent a begin (its run started before the window): the finish is ignored
send(b, { type: 'ta', action: 'run', ms: 20000 }); assert.deepEqual(last(a, 'ta').state.order, ['a']);
// B does a faster run and takes the lead
clock += 1000; send(b, { type: 'ta', action: 'begin' }); clock += 45000; send(b, { type: 'ta', action: 'run', ms: 44800 });
st = last(a, 'ta').state; assert.deepEqual(st.order, ['b', 'a']); assert.equal(st.winner, 'b');
// bad messages never crash the room
send(a, { type: 'ta', action: 'run', ms: 'x' }); send(a, { type: 'ta' }); send(a, { type: 'ta', action: 'nonsense' });
// window closes by alarm alone
clock = t0 + 180000; room.alarm();
st = last(b, 'ta').state; assert.equal(st.phase, 'ended'); assert.equal(st.endReason, 'time'); assert.equal(st.winner, 'b');
assert.equal(alarmAt, null);
// late run is refused
send(a, { type: 'ta', action: 'begin' }); send(a, { type: 'ta', action: 'run', ms: 20000 }); assert.equal(room.ta.runs.a.attempts, 1);
// host starts a new session: old results are gone
clock += 1000; send(a, { type: 'ta', action: 'start', minutes: 5 });
assert.deepEqual(last(b, 'ta').state.order, []); assert.equal(room.ta.minutes, 5);
// host ends it early
send(b, { type: 'ta', action: 'end' }); assert.equal(last(b, 'taError').message, 'Only the host can end the session');
send(a, { type: 'ta', action: 'end' }); assert.equal(last(b, 'ta').state.phase, 'ended'); assert.equal(last(b, 'ta').state.endReason, 'host');
// switching mode drops the session and its storage
send(a, { type: 'ta', action: 'start', minutes: 5 });
send(a, { type: 'mode', mode: 'freeroam' }); assert.equal(room.ta, null); assert.equal(stored.get('ta'), undefined);
const taMsgs = b.messages.filter(m => m.type === 'ta').length;
send(a, { type: 'pose', bike: 'dh', live: true, pose: [[0, 0, 0, 0, 0, 0, 1, 1, 1, 1], ...Array(31).fill(null)] });
assert.equal(b.messages.filter(m => m.type === 'ta').length, taMsgs);   // free roam is silent again
// a leaver's open run is dropped, the last rider leaving resets everything
send(a, { type: 'mode', mode: 'timeattack' }); send(a, { type: 'ta', action: 'start', minutes: 3 });
send(b, { type: 'ta', action: 'begin' }); assert(room.ta.runs.b.openAt > 0);
sockets.splice(sockets.indexOf(b), 1); b.readyState = 3; room.webSocketClose(b, 1000, ''); assert.equal(room.ta.runs.b.openAt, 0);
sockets.splice(0, sockets.length); a.readyState = 3; room.webSocketClose(a, 1000, '');
assert.equal(room.mode, null); assert.equal(room.ta, null); assert.equal(stored.get('ta'), undefined); assert.equal(alarmAt, null);
// persisted session survives a restart; the alarm is rearmed by the next tick
stored.set('mode', 'timeattack'); stored.set('ta', newSession(clock, 5));
const revived = new RideRoom({ getWebSockets: () => [], storage: { get: async k => stored.get(k), put: async () => {}, delete: async () => {}, setAlarm: async () => {}, deleteAlarm: async () => {} }, blockConcurrencyWhile: fn => fn() });
await new Promise(r => setTimeout(r, 0)); assert.equal(revived.mode, 'timeattack'); assert.equal(revived.ta.phase, 'running');
Date.now = realNow;

// ---------- ghost materials ----------
{
  assert.equal(ghostOpacity(0), GHOST.MIN_OPACITY); assert.equal(ghostOpacity(GHOST.NEAR), GHOST.MIN_OPACITY);
  assert.equal(ghostOpacity(GHOST.FAR), GHOST.MAX_OPACITY); assert.equal(ghostOpacity(500), GHOST.MAX_OPACITY);
  assert.equal(ghostOpacity(NaN), GHOST.MAX_OPACITY); assert.equal(ghostOpacity(Infinity), GHOST.MAX_OPACITY);
  let prev = -1; for (let d = 0; d <= 20; d += .5) { const o = ghostOpacity(d); assert(o >= prev - 1e-9 && o >= GHOST.MIN_OPACITY && o <= GHOST.MAX_OPACITY); prev = o; }

  const mat = (opacity = 1) => ({ transparent: false, opacity, depthWrite: true, updates: 0, set needsUpdate(v) { if (v) this.updates++; }, clone() { return mat(this.opacity); } });
  const mesh = material => ({ isMesh: true, material, castShadow: true, userData: {}, traverse(fn) { fn(this); } });
  const group = (...kids) => ({ userData: {}, traverse(fn) { fn(this); kids.forEach(k => k.traverse(fn)); } });

  const shared = mat(1), multiA = mat(.9), multiB = mat(1);                // the cache shares `shared` between every rider
  const mine = mesh(shared), theirs = mesh(shared), multi = mesh([multiA, multiB]);
  const peer = group(theirs, multi), local = group(mine);
  applyGhost(peer, .5);
  assert.notEqual(theirs.material, shared);                                    // the peer got its own copy
  assert.equal(theirs.material.opacity, .5); assert.equal(theirs.material.transparent, true); assert.equal(theirs.material.depthWrite, false);
  assert.equal(theirs.castShadow, false);
  assert.equal(shared.opacity, 1); assert.equal(shared.transparent, false); assert.equal(mine.material, shared);   // other riders untouched
  assert(Array.isArray(multi.material)); assert.equal(multi.material[0].opacity, .9 * .5); assert.equal(multi.material[1].opacity, .5);
  assert.equal(multiA.opacity, .9);                                            // original multi-materials untouched
  // fading updates the opacity without recompiling the shader again
  const updates = theirs.material.updates; applyGhost(peer, .3);
  assert.equal(theirs.material.opacity, .3); assert.equal(theirs.material.updates, updates);
  // restoring puts back exactly what was there
  clearGhost(peer);
  assert.equal(theirs.material.opacity, 1); assert.equal(theirs.material.transparent, false); assert.equal(theirs.material.depthWrite, true);
  assert.equal(theirs.castShadow, true); assert.equal(multi.material[0].opacity, .9);
  clearGhost(peer); clearGhost(local);                                         // safe to call again, or on never-ghosted trees
  applyGhost(peer, .6); assert.equal(theirs.material.opacity, .6);              // and it can be ghosted again
}

// ---------- client room: ghost bookkeeping ----------
{
  const mk = (x, y, z) => ({ position: { x, y, z } });
  const fakeMaterial = () => ({ transparent: false, opacity: 1, depthWrite: true, set needsUpdate(v) {}, clone() { return fakeMaterial(); } });
  const mesh = { isMesh: true, material: fakeMaterial(), castShadow: true, userData: {}, traverse(fn) { fn(this); } };
  const model = { root: Object.assign({ userData: {}, traverse(fn) { fn(this); fn(mesh); } }, mk(1, 0, 0)) };
  const self = { ghostMode: false, peers: new Map(), game: { model: { root: mk(0, 0, 0) } } };
  const peer = { model };
  self.peers.set('p', peer);
  const { setGhostMode, ghostPeer } = ClientRoom.prototype;
  ghostPeer.call(self, peer, .016);
  assert.equal(mesh.material.transparent, false);                            // nothing happens outside Time Attack
  setGhostMode.call(self, true);
  ghostPeer.call(self, peer, .016);
  assert.equal(mesh.material.transparent, true); assert(Math.abs(mesh.material.opacity - GHOST.MIN_OPACITY) < 1e-9);   // 1 m away: very see-through
  model.root.position.x = 30; for (let i = 0; i < 120; i++) ghostPeer.call(self, peer, .016);
  assert(Math.abs(mesh.material.opacity - GHOST.MAX_OPACITY) < 0.02);        // far away: mostly solid, never fully
  setGhostMode.call(self, false);
  assert.equal(mesh.material.transparent, false); assert.equal(mesh.material.opacity, 1); assert.equal(mesh.castShadow, true); assert.equal(peer.ghosted, false);
  setGhostMode.call(self, true); setGhostMode.call(self, true); assert.equal(self.ghostMode, true);    // idempotent
}

// ---------- client: HUD and run tracking ----------
function el() {
  return { style: {}, children: [], hidden: false, attrs: {}, listeners: {}, _t: '',
    set textContent(v) { this._t = v; }, get textContent() { return this._t; },
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, remove() { this.removed = true; },
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.listeners[t] = f; }, blur() {}, focus() {} };
}
globalThis.document = { createElement: () => el(), body: el() };
const { RoomModes, MODE_INFO } = await import('./site/game/modes-ui.js');
const { TimeAttackGame, clock: fmtClock } = await import('./site/game/timeattack-ui.js');
assert.equal(fmtClock(0), '0:00'); assert.equal(fmtClock(299001), '5:00'); assert.equal(fmtClock(61000), '1:01'); assert.equal(fmtClock(-5), '0:00');
assert(MODE_INFO.timeattack && Object.keys(MODE_INFO).length === 6);

function clientRoom(id) {
  const game = { phase: 'idle', raceTime: 0, input: {}, start() {} };
  const sent = [], ghost = [];
  return { id, game, sent, ghost, ws: { readyState: 1, send: s => sent.push(JSON.parse(s)) }, setGhostMode: on => ghost.push(on) };
}
const state = (over = {}) => ({ phase: 'running', minutes: 5, startedAt: Date.now(), endsAt: Date.now() + 300000, board: {}, order: [], winner: null, riders: { me: 1, you: 2 }, host: 'me', ...over });
{
  const r = clientRoom('me'); const modes = new RoomModes(r, el());
  modes.setMode({ mode: null, host: 'me', now: Date.now() });
  assert.equal(modes.overlay.style.display, 'flex'); assert.equal(Object.keys(modes.buttons).length, 6);
  modes.buttons.timeattack.onclick();
  assert.deepEqual(r.sent.at(-1), { type: 'mode', mode: 'timeattack' });
  modes.setMode({ mode: 'timeattack', host: 'me', now: Date.now() });
  assert.equal(modes.overlay.style.display, 'none'); assert.equal(modes.ta.active, true); assert.equal(modes.race.active, false); assert.equal(modes.tag.active, false);
  assert.equal(r.ghost.at(-1), true);
  // host controls
  modes.ta.update({ type: 'ta', now: Date.now(), state: state({ phase: 'idle', endsAt: 0 }) });
  assert.equal(modes.ta.controls.style.display, 'flex'); assert.equal(modes.ta.startButton.style.display, ''); assert.equal(modes.ta.endButton.style.display, 'none');
  modes.ta.minutes.value = '10'; modes.ta.startButton.onclick(); assert.deepEqual(r.sent.at(-1), { type: 'ta', action: 'start', minutes: 10 });
  modes.ta.update({ type: 'ta', now: Date.now(), state: state() });
  assert.equal(modes.ta.endButton.style.display, ''); assert.equal(modes.ta.startButton.style.display, 'none'); assert.equal(modes.ta.banner.hidden, false);
  assert.match(modes.ta.line1.textContent, /TIME ATTACK  [45]:\d\d/);
  modes.ta.endButton.onclick(); assert.deepEqual(r.sent.at(-1), { type: 'ta', action: 'end' });
  modes.ta.update({ type: 'ta', now: Date.now(), state: state({ board: { me: { best: 61230, attempts: 2 }, you: { best: 58000, attempts: 1 } }, order: ['you', 'me'], winner: 'you' }) });
  assert.match(modes.ta.line2.textContent, /Your best 1:01\.23 \| 2 runs/); assert.equal(modes.ta.board.children.length, 2);
  // a guest sees no host controls
  const g = new RoomModes(clientRoom('you'), el()); g.setMode({ mode: 'timeattack', host: 'me', now: 0 });
  g.ta.update({ type: 'ta', now: Date.now(), state: state() }); assert.equal(g.ta.controls.style.display, 'none');
  // results
  modes.ta.update({ type: 'ta', now: Date.now(), state: state({ phase: 'ended', endReason: 'time', board: { you: { best: 58000, attempts: 1 } }, order: ['you'], winner: 'you' }) });
  assert.equal(modes.ta.banner.hidden, false); assert.match(modes.ta.line2.textContent, /Winner: Rider 2 \(0:58\.00\)/);
  modes.ta.closeButton.onclick(); assert.equal(modes.ta.banner.hidden, true);
  // leaving the mode clears the ghosts and hides the HUD
  modes.setMode({ mode: 'freeroam', host: 'me', now: 0 }); assert.equal(r.ghost.at(-1), false); assert.equal(modes.ta.panel.hidden, true); assert.equal(modes.ta.banner.hidden, true);
  modes.reset(); modes.dispose(); g.dispose();
}
{
  // run tracking
  const r = clientRoom('me'); const ta = new TimeAttackGame(r, el()); ta.setActive(true);
  const step = (phase, raceTime) => { r.game.phase = phase; if (raceTime !== undefined) r.game.raceTime = raceTime; ta.tick(); };
  const msgs = () => r.sent.filter(m => m.type === 'ta');
  step('idle'); step('countdown'); step('running'); assert.equal(msgs().length, 0);            // no session yet: nothing is reported
  step('finished', 20.5);
  assert.equal(msgs().length, 0);

  // 1) a run already under way when the window opens does not count
  step('countdown'); step('running');                                    // started while no session was open
  ta.update({ type: 'ta', now: Date.now(), state: state() });            // the host opens the window mid-run
  step('running'); step('running'); step('finished', 41.2);
  assert.equal(msgs().length, 0);
  // 2) a fresh run: begin once, run once with the game's own time
  step('countdown'); assert.equal(msgs().length, 0);
  step('running'); step('running'); step('running');
  assert.deepEqual(msgs(), [{ type: 'ta', action: 'begin' }]);
  step('finished', 12.3456); step('finished', 12.3456);
  assert.deepEqual(msgs().at(-1), { type: 'ta', action: 'run', ms: 12346 }); assert.equal(msgs().length, 2);
  // 3) crash and restart: the crashed run is never reported, the next one begins again
  step('countdown'); step('running'); step('crashed'); step('countdown'); step('running');
  assert.deepEqual(msgs().slice(2).map(m => m.action), ['begin', 'begin']);
  step('finished', 30.0); assert.equal(msgs().at(-1).action, 'run');
  // 4) after the window closes nothing is sent
  r.sent.length = 0;
  ta.update({ type: 'ta', now: Date.now(), state: state({ endsAt: Date.now() - 1000 }) });
  step('countdown'); step('running'); step('finished', 9); assert.equal(msgs().length, 0);
  // 5) not connected: no throw, nothing sent
  ta.update({ type: 'ta', now: Date.now(), state: state() }); r.ws.readyState = 3; r.sent.length = 0;
  step('countdown'); step('running'); step('finished', 9); assert.equal(msgs().length, 0);
  ta.dispose();
}

console.log('Time Attack rules, room flow, run tracking, scoreboard, mode menu and ghost rider tests passed.');
