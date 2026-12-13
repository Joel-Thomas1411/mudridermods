// Time Attack HUD and client logic for multiplayer rooms.
// The server owns the session (see server/timeattack.mjs); this displays it and reports runs:
//   - when the local run starts (the game's countdown finishes) it sends 'begin';
//   - when the game's own finish() fires it sends 'run' with the elapsed time.
// Only runs that began after the window opened count, so a run already under way when the host presses Start does not.
//
// Server messages:  {type:'ta', now, state:{phase, minutes, endsAt, board, order, winner, riders, host, ...}}
//                   {type:'taError', message}
// Client messages:  {type:'ta', action:'start', minutes} | {type:'ta', action:'end'}   (host only)
//                   {type:'ta', action:'begin'} | {type:'ta', action:'run', ms}

import { fmtTime } from './race-ui.js';

import { musicPlayer } from './music.js';

const MINUTES = [3, 5, 10];

const make = (tag, css, text) => {
  const el = document.createElement(tag);
  el.style.cssText = css;
  if (text !== undefined) el.textContent = text;
  return el;
};

export const clock = ms => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

export class TimeAttackGame {
  constructor(room, hud) {
    this.room = room;          // the RideRoom: uses room.id, room.ws and room.game
    this.state = null;
    this.skew = 0;             // server clock minus local clock
    this.dead = false;
    this.active = true;
    this.dismissed = false;
    this.notice = '';
    this.noticeUntil = 0;
    this.prevPhase = undefined;
    this.armed = false;        // the current local run began inside the window

    // --- control row, inside the existing room panel ---
    this.panel = make('div', 'margin-top:7px;border-top:1px solid #ffffff22;padding-top:7px;font:600 12px system-ui');
    this.status = make('div', 'line-height:1.4;overflow-wrap:anywhere');
    this.controls = make('div', 'display:flex;gap:6px;align-items:center;margin-top:5px');
    this.minutes = make('select', 'background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:6px;font:inherit');
    this.minutes.setAttribute('aria-label', 'Session length');
    for (const m of MINUTES) {
      const o = make('option', '', m + ' min');
      o.value = String(m);
      if (m === 5) o.selected = true;
      this.minutes.append(o);
    }
    this.minutes.addEventListener('keydown', e => e.stopPropagation());
    this.startButton = make('button', 'flex:1;background:#ffc83d;color:#17191f;border:0;border-radius:4px;padding:7px 8px;font:700 12px system-ui;cursor:pointer', 'Start Session');
    this.startButton.type = 'button';
    this.startButton.onclick = () => { this.startButton.blur(); this.send('start', { minutes: Number(this.minutes.value) }); };
    this.endButton = make('button', 'flex:1;background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:7px 8px;font:700 12px system-ui;cursor:pointer', 'End Session');
    this.endButton.type = 'button';
    this.endButton.onclick = () => { this.endButton.blur(); this.send('end'); };
    this.controls.append(this.minutes, this.startButton, this.endButton);
    this.panel.append(this.status, this.controls);
    hud.append(this.panel);

    // --- banner, top centre ---
    this.banner = make('div', 'position:fixed;z-index:30;top:12px;left:50%;transform:translateX(-50%);min-width:240px;max-width:min(380px,calc(100vw - 24px));' +
      'background:#141820e8;color:#fff;border:1px solid #ffffff20;border-radius:6px;padding:8px 14px;text-align:center;font:600 13px system-ui;pointer-events:none');
    this.line1 = make('div', 'font:800 15px system-ui');
    this.line1.setAttribute('role', 'status');
    this.line2 = make('div', 'color:#aab4c2;margin-top:2px');
    this.board = make('div', 'margin-top:6px;text-align:left;line-height:1.55');
    this.closeButton = make('button', 'pointer-events:auto;margin-top:6px;background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:4px 10px;font:inherit;cursor:pointer', 'Close');
    this.closeButton.type = 'button';
    this.closeButton.onclick = () => { this.closeButton.blur(); this.dismissed = true; this.render(); };
    this.banner.append(this.line1, this.line2, this.board, this.closeButton);
    document.body.append(this.banner);

    this.timer = setInterval(() => this.render(), 250);
    this.render();
  }

  serverNow() { return Date.now() + this.skew; }

  label(id) {
    if (id === this.room.id) return 'You';
    const n = this.state?.riders?.[id];
    return Number.isInteger(n) ? 'Rider ' + n : 'Rider';
  }

  setNotice(text) {
    this.notice = String(text).slice(0, 90);
    this.noticeUntil = Date.now() + 6000;
  }

  send(action, extra) {
    const ws = this.room.ws;
    if (ws?.readyState !== 1) { if (action === 'start' || action === 'end') this.setNotice('Not connected'); this.render(); return; }
    ws.send(JSON.stringify({ type: 'ta', action, ...extra }));
  }

  // Called by RoomModes when the room's game mode changes.
  setActive(on) {
    this.active = !!on;
    if (!this.active) { this.state = null; this.armed = false; }
    this.render();
  }

  update(m) {
    if (this.dead || !this.active || !m || typeof m !== 'object' || !m.state || typeof m.state !== 'object') return;
    const before = this.state?.phase;
    this.state = m.state;
    this.skew = (Number(m.now) || Date.now()) - Date.now();
    if (m.state.phase !== before) {
      this.dismissed = false;
      const active = m.state.phase === 'running';
      musicPlayer.setMode('timeattack', active, active && before !== 'running');
    }
    if (m.state.notice) this.setNotice(m.state.notice);
    this.render();
  }

  error(message) {
    if (!this.active) return;
    this.setNotice(message || 'Time Attack error');
    this.render();
  }

  reset() {            // connection lost
    this.state = null;
    this.armed = false;
    this.render();
  }

  // Run every frame (from RideRoom.tick). Watches the local run and reports it.
  tick() {
    if (this.dead || !this.active) return;
    const game = this.room.game;
    const phase = game?.phase;
    const prev = this.prevPhase;
    this.prevPhase = phase;
    const s = this.state;
    if (!s || s.phase !== 'running' || !this.room.id || !game) { this.armed = false; return; }
    if (this.serverNow() >= s.endsAt) { this.armed = false; return; }   // window closed

    if (game.replay) { this.armed = false; return; }   // watching a replay is not a run

    // Only the countdown starts a run. A crash and respawn (running -> crashed -> running) is the same run.
    if (phase === 'running' && prev === 'countdown') {
      this.armed = true;                                 // a fresh run began inside the window
      this.send('begin');
    } else if (phase !== 'running' && phase !== 'crashed') {
      if (phase === 'finished' && this.armed) this.send('run', { ms: Math.round((Number(game.raceTime) || 0) * 1000) });
      this.armed = false;
    }
  }

  render() {
    if (this.dead) return;
    if (!this.active) { this.panel.hidden = true; this.banner.hidden = true; return; }
    const s = this.state;
    const phase = s?.phase ?? 'idle';
    const me = this.room.id;
    const now = this.serverNow();
    const isHost = !!s && s.host === me;
    const running = phase === 'running';

    // control row
    this.panel.hidden = !s;
    this.controls.style.display = isHost ? 'flex' : 'none';
    this.minutes.style.display = isHost && !running ? '' : 'none';
    this.startButton.style.display = isHost && !running ? '' : 'none';
    this.endButton.style.display = isHost && running ? '' : 'none';
    let status;
    if (running) status = 'Time Attack: ' + clock(s.endsAt - now) + ' left';
    else if (phase === 'ended') status = 'Time Attack: finished';
    else status = isHost ? 'Time Attack: you are the host. Practise, then start the session' : 'Time Attack: waiting for the host to start';
    this.status.textContent = status + (Date.now() < this.noticeUntil ? ' | ' + this.notice : '');

    // banner
    const showBanner = running || (phase === 'ended' && !this.dismissed);
    this.banner.hidden = !showBanner;
    this.closeButton.hidden = phase !== 'ended';
    if (!showBanner) return;

    const mine = s.board[me];
    if (running) {
      const left = s.endsAt - now;
      this.line1.textContent = 'TIME ATTACK  ' + clock(left);
      this.line1.style.color = left <= 30000 ? '#ff6b6b' : '#67e8f9';
      this.line2.textContent = mine
        ? 'Your best ' + fmtTime(mine.best) + ' | ' + mine.attempts + (mine.attempts === 1 ? ' run' : ' runs')
        : 'Start a run. Only runs that begin now count';
    } else {
      this.line1.textContent = 'TIME ATTACK OVER';
      this.line1.style.color = '#ffc83d';
      this.line2.textContent = s.winner
        ? 'Winner: ' + this.label(s.winner) + ' (' + fmtTime(s.board[s.winner].best) + ')'
        : 'Nobody set a time';
    }

    const lines = s.order.map((id, i) => {
      const row = make('div', 'display:flex;justify-content:space-between;gap:12px;' + (id === me ? 'color:#ffc83d' : ''));
      row.append(make('span', '', (i + 1) + '. ' + this.label(id)), make('span', 'font-variant-numeric:tabular-nums', fmtTime(s.board[id].best)));
      return row;
    });
    this.board.replaceChildren(...lines);
    this.board.hidden = !lines.length;
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    clearInterval(this.timer);
    this.banner.remove();
    this.panel.remove();
  }
}// Time Attack HUD and client logic for multiplayer rooms.
// The server owns the session (see server/timeattack.mjs); this displays it and reports runs:
//   - when the local run starts (the game's countdown finishes) it sends 'begin';
//   - when the game's own finish() fires it sends 'run' with the elapsed time.
// Only runs that began after the window opened count, so a run already under way when the host presses Start does not.
//
// Server messages:  {type:'ta', now, state:{phase, minutes, endsAt, board, order, winner, riders, host, ...}}
//                   {type:'taError', message}
// Client messages:  {type:'ta', action:'start', minutes} | {type:'ta', action:'end'}   (host only)
//                   {type:'ta', action:'begin'} | {type:'ta', action:'run', ms}

import { fmtTime } from './race-ui.js';

import { musicPlayer } from './music.js';

const MINUTES = [3, 5, 10];

const make = (tag, css, text) => {
  const el = document.createElement(tag);
  el.style.cssText = css;
  if (text !== undefined) el.textContent = text;
  return el;
};

export const clock = ms => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

export class TimeAttackGame {
  constructor(room, hud) {
    this.room = room;          // the RideRoom: uses room.id, room.ws and room.game
    this.state = null;
    this.skew = 0;             // server clock minus local clock
    this.dead = false;
    this.active = true;
    this.dismissed = false;
    this.notice = '';
    this.noticeUntil = 0;
    this.prevPhase = undefined;
    this.armed = false;        // the current local run began inside the window

    // --- control row, inside the existing room panel ---
    this.panel = make('div', 'margin-top:7px;border-top:1px solid #ffffff22;padding-top:7px;font:600 12px system-ui');
    this.status = make('div', 'line-height:1.4;overflow-wrap:anywhere');
    this.controls = make('div', 'display:flex;gap:6px;align-items:center;margin-top:5px');
    this.minutes = make('select', 'background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:6px;font:inherit');
    this.minutes.setAttribute('aria-label', 'Session length');
    for (const m of MINUTES) {
      const o = make('option', '', m + ' min');
      o.value = String(m);
      if (m === 5) o.selected = true;
      this.minutes.append(o);
    }
    this.minutes.addEventListener('keydown', e => e.stopPropagation());
    this.startButton = make('button', 'flex:1;background:#ffc83d;color:#17191f;border:0;border-radius:4px;padding:7px 8px;font:700 12px system-ui;cursor:pointer', 'Start Session');
    this.startButton.type = 'button';
    this.startButton.onclick = () => { this.startButton.blur(); this.send('start', { minutes: Number(this.minutes.value) }); };
    this.endButton = make('button', 'flex:1;background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:7px 8px;font:700 12px system-ui;cursor:pointer', 'End Session');
    this.endButton.type = 'button';
    this.endButton.onclick = () => { this.endButton.blur(); this.send('end'); };
    this.controls.append(this.minutes, this.startButton, this.endButton);
    this.panel.append(this.status, this.controls);
    hud.append(this.panel);

    // --- banner, top centre ---
    this.banner = make('div', 'position:fixed;z-index:30;top:12px;left:50%;transform:translateX(-50%);min-width:240px;max-width:min(380px,calc(100vw - 24px));' +
      'background:#141820e8;color:#fff;border:1px solid #ffffff20;border-radius:6px;padding:8px 14px;text-align:center;font:600 13px system-ui;pointer-events:none');
    this.line1 = make('div', 'font:800 15px system-ui');
    this.line1.setAttribute('role', 'status');
    this.line2 = make('div', 'color:#aab4c2;margin-top:2px');
    this.board = make('div', 'margin-top:6px;text-align:left;line-height:1.55');
    this.closeButton = make('button', 'pointer-events:auto;margin-top:6px;background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:4px 10px;font:inherit;cursor:pointer', 'Close');
    this.closeButton.type = 'button';
    this.closeButton.onclick = () => { this.closeButton.blur(); this.dismissed = true; this.render(); };
    this.banner.append(this.line1, this.line2, this.board, this.closeButton);
    document.body.append(this.banner);

    this.timer = setInterval(() => this.render(), 250);
    this.render();
  }

  serverNow() { return Date.now() + this.skew; }

  label(id) {
    if (id === this.room.id) return 'You';
    const n = this.state?.riders?.[id];
    return Number.isInteger(n) ? 'Rider ' + n : 'Rider';
  }

  setNotice(text) {
    this.notice = String(text).slice(0, 90);
    this.noticeUntil = Date.now() + 6000;
  }

  send(action, extra) {
    const ws = this.room.ws;
    if (ws?.readyState !== 1) { if (action === 'start' || action === 'end') this.setNotice('Not connected'); this.render(); return; }
    ws.send(JSON.stringify({ type: 'ta', action, ...extra }));
  }

  // Called by RoomModes when the room's game mode changes.
  setActive(on) {
    this.active = !!on;
    if (!this.active) { this.state = null; this.armed = false; }
    this.render();
  }

  update(m) {
    if (this.dead || !this.active || !m || typeof m !== 'object' || !m.state || typeof m.state !== 'object') return;
    const before = this.state?.phase;
    this.state = m.state;
    this.skew = (Number(m.now) || Date.now()) - Date.now();
    if (m.state.phase !== before) {
      this.dismissed = false;
      const active = m.state.phase === 'running';
      musicPlayer.setMode('timeattack', active, active && before !== 'running');
    }
    if (m.state.notice) this.setNotice(m.state.notice);
    this.render();
  }

  error(message) {
    if (!this.active) return;
    this.setNotice(message || 'Time Attack error');
    this.render();
  }

  reset() {            // connection lost
    this.state = null;
    this.armed = false;
    this.render();
  }

  // Run every frame (from RideRoom.tick). Watches the local run and reports it.
  tick() {
    if (this.dead || !this.active) return;
    const game = this.room.game;
    const phase = game?.phase;
    const prev = this.prevPhase;
    this.prevPhase = phase;
    const s = this.state;
    if (!s || s.phase !== 'running' || !this.room.id || !game) { this.armed = false; return; }
    if (this.serverNow() >= s.endsAt) { this.armed = false; return; }   // window closed

    if (phase === 'running' && prev !== undefined && prev !== 'running') {
      this.armed = true;                                 // a fresh run began inside the window
      this.send('begin');
    } else if (phase !== 'running' && prev === 'running') {
      if (phase === 'finished' && this.armed) this.send('run', { ms: Math.round((Number(game.raceTime) || 0) * 1000) });
      this.armed = false;
    }
  }

  render() {
    if (this.dead) return;
    if (!this.active) { this.panel.hidden = true; this.banner.hidden = true; return; }
    const s = this.state;
    const phase = s?.phase ?? 'idle';
    const me = this.room.id;
    const now = this.serverNow();
    const isHost = !!s && s.host === me;
    const running = phase === 'running';

    // control row
    this.panel.hidden = !s;
    this.controls.style.display = isHost ? 'flex' : 'none';
    this.minutes.style.display = isHost && !running ? '' : 'none';
    this.startButton.style.display = isHost && !running ? '' : 'none';
    this.endButton.style.display = isHost && running ? '' : 'none';
    let status;
    if (running) status = 'Time Attack: ' + clock(s.endsAt - now) + ' left';
    else if (phase === 'ended') status = 'Time Attack: finished';
    else status = isHost ? 'Time Attack: you are the host. Practise, then start the session' : 'Time Attack: waiting for the host to start';
    this.status.textContent = status + (Date.now() < this.noticeUntil ? ' | ' + this.notice : '');

    // banner
    const showBanner = running || (phase === 'ended' && !this.dismissed);
    this.banner.hidden = !showBanner;
    this.closeButton.hidden = phase !== 'ended';
    if (!showBanner) return;

    const mine = s.board[me];
    if (running) {
      const left = s.endsAt - now;
      this.line1.textContent = 'TIME ATTACK  ' + clock(left);
      this.line1.style.color = left <= 30000 ? '#ff6b6b' : '#67e8f9';
      this.line2.textContent = mine
        ? 'Your best ' + fmtTime(mine.best) + ' | ' + mine.attempts + (mine.attempts === 1 ? ' run' : ' runs')
        : 'Start a run. Only runs that begin now count';
    } else {
      this.line1.textContent = 'TIME ATTACK OVER';
      this.line1.style.color = '#ffc83d';
      this.line2.textContent = s.winner
        ? 'Winner: ' + this.label(s.winner) + ' (' + fmtTime(s.board[s.winner].best) + ')'
        : 'Nobody set a time';
    }

    const lines = s.order.map((id, i) => {
      const row = make('div', 'display:flex;justify-content:space-between;gap:12px;' + (id === me ? 'color:#ffc83d' : ''));
      row.append(make('span', '', (i + 1) + '. ' + this.label(id)), make('span', 'font-variant-numeric:tabular-nums', fmtTime(s.board[id].best)));
      return row;
    });
    this.board.replaceChildren(...lines);
    this.board.hidden = !lines.length;
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    clearInterval(this.timer);
    this.banner.remove();
    this.panel.remove();
  }
}
