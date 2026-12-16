import assert from 'node:assert/strict';
import { TRICKS, cleanMinutes, clampPoints, newSession, beginRun, reportScore, recordRun, stepSession, endSession, dropOpenRun, publicSession, tricksActive, tricksDeadline } from './server/tricks.mjs';
import { RideRoom, MODES } from './server/worker.mjs';

// ---------- rules (pure) ----------
assert(MODES.includes('tricks'));
assert.deepEqual([2, 3, 5, 10].map(cleanMinutes), [2, 3, 5, 10]);
assert.deepEqual([7, 0, -1, 'x', undefined, null, 1].map(cleanMinutes), Array(7).fill(3), 'host-set time limit, default 3');
// plausibility line: grows with the server-measured run time, never negative, never absurd
assert.equal(clampPoints(500, 10000), 500); assert.equal(clampPoints(-5, 10000), 0); assert.equal(clampPoints(NaN, 10000), 0); assert.equal(clampPoints('abc', 10000), 0); assert.equal(clampPoints(Infinity, 1e9), 0); assert.equal(clampPoints(1e12, 1e9), TRICKS.MAX_POINTS);
assert.equal(clampPoints(1e9, 0), TRICKS.BASE_POINTS); assert.equal(clampPoints(1e9, 60000), TRICKS.BASE_POINTS + 60 * TRICKS.MAX_PER_SEC); assert.equal(clampPoints(12.9, 5000), 12);
{
  const s = newSession(1000, 3);
  assert.equal(s.phase, 'running'); assert.equal(s.endsAt, 1000 + 180000); assert.equal(tricksDeadline(s), s.endsAt); assert.equal(newSession(0, 'junk').minutes, 3);
  // a run that never reported its start cannot count
  assert.equal(recordRun(s, 'a', 900, 31000).changed, false); assert.deepEqual(s.runs, {});
  // normal run: begin, then finish with points
  assert.equal(beginRun(s, 'a', 2000), true);
  let out = recordRun(s, 'a', 1500, 2000 + 60000);
  assert.equal(out.changed, true); assert.equal(out.improved, true); assert.equal(out.points, 1500); assert.equal(s.runs.a.best, 1500); assert.equal(s.runs.a.attempts, 1);
  assert.equal(recordRun(s, 'a', 9000, 70000).changed, false, 'finishing again without a new begin does not double count');
  // restart and score less: counts as an attempt, best stays. Score more: replaces it.
  beginRun(s, 'a', 70000); out = recordRun(s, 'a', 800, 70000 + 50000); assert.equal(out.improved, false); assert.equal(s.runs.a.best, 1500); assert.equal(s.runs.a.attempts, 2);
  beginRun(s, 'a', 130000); out = recordRun(s, 'a', 2600, 130000 + 50000); assert.equal(out.improved, true); assert.equal(s.runs.a.best, 2600); assert.equal(s.runs.a.attempts, 3);
  // a 0-point finish is still a run
  beginRun(s, 'z', 10000); out = recordRun(s, 'z', 0, 10000 + 30000); assert.equal(out.changed, true); assert.equal(s.runs.z.best, 0);
  // too short: ignored with an error
  beginRun(s, 'b', 5000); out = recordRun(s, 'b', 100, 5000 + 500); assert.equal(out.changed, false); assert(out.error); assert.equal(s.runs.b.attempts, 0);
  // an inflated claim is cut to the line for the SERVER's measured run time
  beginRun(s, 'b', 10000); out = recordRun(s, 'b', 5e6, 10000 + 20000); assert.equal(out.points, TRICKS.BASE_POINTS + 20 * TRICKS.MAX_PER_SEC);
  // restart replaces the open run: its points are not banked
  beginRun(s, 'c', 20000); reportScore(s, 'c', 1000, 25000); beginRun(s, 'c', 50000); assert.equal(s.runs.c.live, 0); assert.equal(s.runs.c.attempts, 0);
  // a leaver's unfinished run is dropped, their best stays
  beginRun(s, 'a', 200000); dropOpenRun(s, 'a'); assert.equal(recordRun(s, 'a', 99, 215000).changed, false); assert.equal(s.runs.a.best, 2600);
  // ranking: most points first; ties: whoever scored it first
  s.runs.d = { best: 2600, bestAt: 1, attempts: 1, openAt: 0, live: 0, liveAt: 0 };
  const pub = publicSession(s, [{ id: 'a', rider: 1 }, { id: 'b', rider: 2 }]);
  assert.deepEqual(pub.order, ['b', 'd', 'a', 'z']); assert.equal(pub.winner, 'b');   // b's clamped 43000, then d and a tied on 2600 (d scored it first), then z with 0 assert.equal(pub.board.a.attempts, 3); assert.equal(pub.host, 'a');
  assert(!('c' in pub.board), 'a rider with no finished run is not on the board');
}
{
  // score reports: need an open run, are rate limited, are clamped, and are bounded by the window
  const s = newSession(0, 2);
  assert.equal(reportScore(s, 'a', 100, 1000), false, 'no begin yet');
  beginRun(s, 'a', 1000);
  assert.equal(reportScore(s, 'a', 400, 3000), true); assert.equal(s.runs.a.live, 400);
  assert.equal(reportScore(s, 'a', 900, 3100), false, 'too soon after the last one'); assert.equal(s.runs.a.live, 400);
  assert.equal(reportScore(s, 'a', 900, 3000 + TRICKS.SCORE_GAP_MS), true); assert.equal(s.runs.a.live, 900);
  assert.equal(reportScore(s, 'a', 1e9, 4000), true); assert.equal(s.runs.a.live, TRICKS.BASE_POINTS + 3 * TRICKS.MAX_PER_SEC);
  assert.equal(reportScore(s, 'a', 'x', 5000), true); assert.equal(s.runs.a.live, 0, 'junk counts as zero');
  assert.equal(reportScore(s, 'a', 100, s.endsAt + 1), false, 'window closed');
}
{
  // the time limit ends the run: open runs are banked with their last reported points
  const s = newSession(0, 2);
  beginRun(s, 'a', 10000); reportScore(s, 'a', 1800, 60000);                 // still riding, 1800 so far
  beginRun(s, 'b', 100000); reportScore(s, 'b', 700, 110000);                // another rider
  beginRun(s, 'c', 119500);                                                  // began 0.5 s before the end: too short, no points: nothing
  beginRun(s, 'd', 20000); recordRun(s, 'd', 1000, 80000);                   // finished already
  assert.equal(stepSession(s, 119999).changed, false);
  const out = stepSession(s, s.endsAt); assert.equal(out.changed, true);
  assert.equal(s.phase, 'ended'); assert.equal(s.endReason, 'time');
  assert.equal(s.runs.a.best, 1800); assert.equal(s.runs.a.attempts, 1); assert.equal(s.runs.b.best, 700); assert.equal(s.runs.c.best ?? null, null); assert.equal(s.runs.c.attempts ?? 0, 0);
  assert.deepEqual(publicSession(s, []).order, ['a', 'd', 'b']); assert.equal(tricksDeadline(s), 0); assert.equal(tricksActive(s), false);
  // after the end nothing changes
  assert.equal(recordRun(s, 'a', 9999, s.endsAt + 5).changed, false); assert.equal(stepSession(s, s.endsAt + 9).changed, false);
  // an open run with no reported points banks nothing; host ending early banks too
  const t = newSession(0, 3); beginRun(t, 'a', 1000); beginRun(t, 'b', 1000); reportScore(t, 'b', 300, 20000);
  endSession(t, 'host', 40000); assert.equal(t.endReason, 'host'); assert.equal(t.runs.a.attempts, 0); assert.equal(t.runs.b.best, 300);
}

// ---------- room: mode, host rules, session flow ----------
Date.now = () => clock;
let clock = 5_000_000;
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
send(a, { type: 'tricks', action: 'start' }); assert.equal(last(a, 'tricksError').message, 'Trick Attack is not the active mode');
send(b, { type: 'mode', mode: 'tricks' }); assert.equal(last(b, 'modeError').message, 'Only the host can change the game mode');
send(a, { type: 'mode', mode: 'tricks' });
assert.equal(room.mode, 'tricks'); assert.equal(last(b, 'mode').mode, 'tricks'); assert.equal(last(b, 'tricks').state.phase, 'idle'); assert.equal(alarmAt, null);
send(b, { type: 'tricks', action: 'start' }); assert.equal(last(b, 'tricksError').message, 'Only the host can start a session');
send(a, { type: 'ta', action: 'start' }); assert.equal(last(a, 'taError').message, 'Time Attack is not the active mode', 'the other modes stay separate');
// before the round: runs do nothing
send(a, { type: 'tricks', action: 'begin' }); clock += 30000; send(a, { type: 'tricks', action: 'run', points: 500 }); assert.equal(room.tricks, null);

clock += 1000; const t0 = clock;
send(a, { type: 'tricks', action: 'start', minutes: 2 });
let st = last(b, 'tricks').state; assert.equal(st.phase, 'running'); assert.equal(st.minutes, 2); assert.equal(st.endsAt, t0 + 120000); assert.equal(alarmAt, st.endsAt); assert.equal(stored.get('tricks').phase, 'running');
send(a, { type: 'tricks', action: 'start', minutes: 10 }); assert.equal(room.tricks.endsAt, t0 + 120000, 'cannot restart mid-round');
// A rides, restarts, rides again: only finished/banked runs show
clock += 2000; send(a, { type: 'tricks', action: 'begin' });
clock += 10000; send(a, { type: 'tricks', action: 'score', points: 600 });
clock += 5000; send(a, { type: 'tricks', action: 'begin' });                      // restart: the 600 is gone
clock += 40000; send(a, { type: 'tricks', action: 'run', points: 1200 });
st = last(b, 'tricks').state; assert.deepEqual(st.order, ['a']); assert.equal(st.board.a.best, 1200); assert.equal(st.board.a.attempts, 1);
send(b, { type: 'tricks', action: 'run', points: 777 }); assert.deepEqual(last(a, 'tricks').state.order, ['a'], 'B never began: ignored');
// B scores more, then is still riding when the time limit hits
clock += 1000; send(b, { type: 'tricks', action: 'begin' }); clock += 20000; send(b, { type: 'tricks', action: 'score', points: 2500 });
clock += 500; send(a, { type: 'tricks', action: 'begin' });                       // A starts another run, scores nothing yet
// bad messages never crash the room
send(a, { type: 'tricks', action: 'run', points: 'x' }); send(a, { type: 'tricks' }); send(a, { type: 'tricks', action: 'nonsense' }); send(a, { type: 'tricks', action: 'score', points: {} }); send(a, { type: 'tricks', action: 'score' });
clock = t0 + 120000; room.alarm();
st = last(b, 'tricks').state; assert.equal(st.phase, 'ended'); assert.equal(st.endReason, 'time'); assert.deepEqual(st.order, ['b', 'a']); assert.equal(st.board.b.best, 2500, "B's open run was banked when the limit hit"); assert.equal(st.winner, 'b'); assert.equal(alarmAt, null);
// late run refused
send(a, { type: 'tricks', action: 'begin' }); send(a, { type: 'tricks', action: 'run', points: 9000 }); assert.equal(room.tricks.runs.a.attempts, 1);
// new round: old results gone
clock += 1000; send(a, { type: 'tricks', action: 'start', minutes: 5 }); assert.deepEqual(last(b, 'tricks').state.order, []); assert.equal(room.tricks.minutes, 5);
send(b, { type: 'tricks', action: 'end' }); assert.equal(last(b, 'tricksError').message, 'Only the host can end the session');
// a leaver's open run is dropped
send(b, { type: 'tricks', action: 'begin' }); clock += 5000; send(b, { type: 'tricks', action: 'score', points: 800 });
sockets.splice(sockets.indexOf(b), 1); room.onLeave(b, b.data); assert.equal(room.tricks.runs.b.openAt, 0);
sockets.push(b); room.onJoin();
send(a, { type: 'tricks', action: 'end' }); assert.equal(last(b, 'tricks').state.endReason, 'host'); assert.equal(last(b, 'tricks').state.board.b, undefined, 'the leaver scored nothing');
// switching mode drops the round and its storage
send(a, { type: 'tricks', action: 'start', minutes: 5 }); send(a, { type: 'mode', mode: 'freeroam' }); assert.equal(room.tricks, null); assert.equal(stored.get('tricks'), undefined);
// a saved round survives a restart of the Durable Object
send(a, { type: 'mode', mode: 'tricks' }); send(a, { type: 'tricks', action: 'start', minutes: 3 }); clock += 1000; send(a, { type: 'tricks', action: 'begin' }); clock += 9000; send(a, { type: 'tricks', action: 'run', points: 700 });
{ let boot; const r2 = new RideRoom({ getWebSockets: () => [], storage: { get: async k => stored.get(k), put: async () => {}, delete: async () => {}, setAlarm: async () => {}, deleteAlarm: async () => {} }, blockConcurrencyWhile: f => { boot = f(); } }); await boot;
  assert.equal(r2.mode, 'tricks'); assert.equal(r2.tricks.runs.a.best, 700); }

// ---------- client: HUD and run tracking ----------
function el() {
  return { style: {}, children: [], hidden: false, attrs: {}, listeners: {}, _t: '',
    set textContent(v) { this._t = v; }, get textContent() { return this._t; },
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; }, remove() { this.removed = true; },
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.listeners[t] = f; }, blur() {}, focus() {} };
}
globalThis.document = { createElement: () => el(), createElementNS: () => el(), body: el() };
globalThis.performance ??= { now: () => Date.now() };
const { RoomModes, MODE_INFO } = await import('./site/game/modes-ui.js');
const { TricksGame, clock: fmtClock, pts } = await import('./site/game/tricks-ui.js');
assert.equal(fmtClock(179001), '3:00'); assert.equal(pts(12345.6), '12,346 pts'); assert.equal(pts(-4), '0 pts'); assert.equal(pts(NaN), '0 pts');
assert(MODE_INFO.tricks && MODE_INFO.tricks.label === 'Trick Attack');

let hudStyle = 0, pnow = 0; globalThis.performance = { now: () => pnow };
function clientRoom(id) {
  const game = { phase: 'idle', raceTime: 0, input: {}, start() {}, getHud: () => ({ style: hudStyle }) };
  const sent = [], ghost = [];
  return { id, game, sent, ghost, ws: { readyState: 1, send: s => sent.push(JSON.parse(s)) }, setGhostMode: on => ghost.push(on) };
}
const state = (over = {}) => ({ phase: 'running', minutes: 3, startedAt: Date.now(), endsAt: Date.now() + 180000, board: {}, order: [], winner: null, riders: { me: 1, you: 2 }, host: 'me', ...over });
{
  const r = clientRoom('me'); const modes = new RoomModes(r, el());
  modes.setMode({ mode: null, host: 'me', now: Date.now() });
  assert.equal(Object.keys(modes.buttons).length, 7); assert(modes.buttons.tricks);
  modes.buttons.tricks.onclick(); assert.deepEqual(r.sent.at(-1), { type: 'mode', mode: 'tricks' });
  modes.setMode({ mode: 'tricks', host: 'me', now: Date.now() });
  assert.equal(modes.tricks.active, true); assert.equal(modes.ta.active, false); assert.equal(modes.race.active, false); assert.equal(modes.ctf.active, false); assert.equal(r.ghost.at(-1), true);
  modes.tricks.update({ type: 'tricks', now: Date.now(), state: state({ phase: 'idle', endsAt: 0 }) });
  assert.equal(modes.tricks.controls.style.display, 'flex'); assert.equal(modes.tricks.startButton.style.display, ''); assert.equal(modes.tricks.endButton.style.display, 'none');
  assert.equal(modes.tricks.minutes.children.map(o => o.value).join(), '2,3,5,10'); assert.equal(modes.tricks.minutes.children.find(o => o.selected)?.value, '3');
  modes.tricks.minutes.value = '5'; modes.tricks.startButton.onclick(); assert.deepEqual(r.sent.at(-1), { type: 'tricks', action: 'start', minutes: 5 });
  modes.tricks.update({ type: 'tricks', now: Date.now(), state: state() });
  assert.equal(modes.tricks.banner.hidden, false); assert.match(modes.tricks.line1.textContent, /TRICK ATTACK  [23]:\d\d/);
  modes.tricks.endButton.onclick(); assert.deepEqual(r.sent.at(-1), { type: 'tricks', action: 'end' });
  modes.tricks.update({ type: 'tricks', now: Date.now(), state: state({ board: { me: { best: 1234, attempts: 2 }, you: { best: 4200, attempts: 1 } }, order: ['you', 'me'], winner: 'you' }) });
  assert.match(modes.tricks.line2.textContent, /Best 1,234 pts \| 2 runs \| restart to try again/); assert.equal(modes.tricks.board.children.length, 2);
  const g = new RoomModes(clientRoom('you'), el()); g.setMode({ mode: 'tricks', host: 'me', now: 0 });
  g.tricks.update({ type: 'tricks', now: Date.now(), state: state() }); assert.equal(g.tricks.controls.style.display, 'none');
  modes.tricks.update({ type: 'tricks', now: Date.now(), state: state({ phase: 'ended', endReason: 'time', board: { you: { best: 4200, attempts: 1 } }, order: ['you'], winner: 'you' }) });
  assert.match(modes.tricks.line2.textContent, /Winner: Rider 2 \(4,200 pts\)/); modes.tricks.closeButton.onclick(); assert.equal(modes.tricks.banner.hidden, true);
  modes.setMode({ mode: 'freeroam', host: 'me', now: 0 }); assert.equal(r.ghost.at(-1), false); assert.equal(modes.tricks.panel.hidden, true); assert.equal(modes.tricks.banner.hidden, true);
  modes.reset(); modes.dispose(); g.dispose();
}
{
  // run tracking
  const r = clientRoom('me'); const t = new TricksGame(r, el()); t.setActive(true);
  const step = (phase, style) => { r.game.phase = phase; if (style !== undefined) hudStyle = style; t.tick(); };
  const msgs = () => r.sent.filter(m => m.type === 'tricks');
  hudStyle = 0; pnow = 0;
  step('idle'); step('countdown'); step('running'); assert.equal(msgs().length, 0);            // no round yet: nothing is reported
  // a run already under way when the host opens the round does not count
  step('countdown'); step('running'); t.update({ type: 'tricks', now: Date.now(), state: state() }); step('running', 500); step('finished', 500); assert.equal(msgs().length, 0);
  // a fresh run: begin once, scores about once a second and only when changed, then run once with the final points
  step('countdown'); step('running', 0); assert.deepEqual(msgs(), [{ type: 'tricks', action: 'begin' }]);
  pnow = 1000; step('running', 300); assert.deepEqual(msgs().at(-1), { type: 'tricks', action: 'score', points: 300 }); assert.equal(msgs().length, 2);
  pnow = 1200; step('running', 450); assert.equal(msgs().length, 2, 'rate limited');
  pnow = 2300; step('running', 450); assert.deepEqual(msgs().at(-1), { type: 'tricks', action: 'score', points: 450 });
  pnow = 4000; step('running', 450); assert.equal(msgs().length, 3, 'unchanged points are not resent');
  assert.match((t.render(), t.line2.textContent), /This run 450 pts/);
  pnow = 5500; step('crashed', 250); assert.deepEqual(msgs().at(-1), { type: 'tricks', action: 'score', points: 250 });   // a crash costs points: reported honestly
  pnow = 7000; step('running', 900); step('finished', 900); step('finished', 900);
  assert.deepEqual(msgs().at(-1), { type: 'tricks', action: 'run', points: 900 }); assert.equal(msgs().filter(m => m.action === 'run').length, 1);
  // restart: a new begin, points start again from zero
  step('countdown'); step('running', 0); assert.equal(msgs().filter(m => m.action === 'begin').length, 2); assert.equal(t.points, 0);
  // junk from the engine is sent as 0, never NaN
  pnow = 9000; r.game.getHud = () => ({ style: NaN }); step('running'); assert.equal(t.points, 0);
  r.game.getHud = () => { throw new Error('x'); }; pnow = 11000; step('running'); assert.equal(t.points, 0);
  r.game.getHud = () => ({ style: hudStyle });
  // after the window closes nothing is sent
  r.sent.length = 0; t.update({ type: 'tricks', now: Date.now(), state: state({ endsAt: Date.now() - 1000 }) });
  step('countdown'); step('running', 10); step('finished', 99); assert.equal(msgs().length, 0);
  // not connected: no throw, nothing sent
  t.update({ type: 'tricks', now: Date.now(), state: state() }); r.ws.readyState = 3; r.sent.length = 0;
  step('countdown'); step('running'); step('finished', 9); assert.equal(msgs().length, 0);
  t.dispose();
}
{
  // the client room routes the new messages to the mode (read from source: the room class needs a browser to construct)
  const src = (await import('node:fs')).readFileSync(new URL('./site/game/multiplayer-v45.js', import.meta.url), 'utf8');
  assert(src.includes("m.type==='tricks')this.modes?.tricks.update(m)") && src.includes("m.type==='tricksError')this.modes?.tricks.error(m.message)"));
}
console.log('Trick Attack rules, room flow, time-limit banking, score bounds, run tracking, HUD and mode menu tests passed.');
