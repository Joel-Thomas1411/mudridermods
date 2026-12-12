// Race mode HUD and client logic for multiplayer rooms.
// The server owns all race state (see server/race.mjs); this displays it and does two jobs:
//   1. at GO - 3s it starts the local run through the game's own start path, so the game's 3-2-1
//      countdown ends exactly on the shared GO time;
//   2. when the game's own finish() fires (phase becomes 'finished') it reports the time to the server.
//
// Server messages:  {type:'race', now, state:{phase, goAt, endsAt, racers, finishes, order, winner, riders, host, ...}}
//                   {type:'raceError', message}
// Client messages:  {type:'race', action:'start'|'cancel'}   (host only)
//                   {type:'race', action:'finish', ms}

import { musicPlayer } from './music.js';

const COUNTDOWN_MS = 3000;   // the game's own countdown (game.countdown = 3)

const make = (tag, css, text) => {
  const el = document.createElement(tag);
  el.style.cssText = css;
  if (text !== undefined) el.textContent = text;
  return el;
};

// m:ss.cc
export const fmtTime = ms => {
  const t = Math.max(0, Math.round(ms));
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const c = Math.floor((t % 1000) / 10);
  return m + ':' + String(s).padStart(2, '0') + '.' + String(c).padStart(2, '0');
};

export const ordinal = n => {
  const v = n % 100;
  if (v >= 11 && v <= 13) return n + 'th';
  return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th');
};

// Start the local run the same way a player pressing START would. Every map page hooks game.input.onMenu
// so that at the gate it runs the page's own start handler (which also resets that page's score UI).
// If that did not start a run (for example the page ignores it on the finish screen), start the game directly.
export function startRun(game) {
  try {
    if ((game.phase === 'idle' || game.phase === 'finished') && typeof game.input?.onMenu === 'function') {
      game.input.onMenu();
      if (game.phase === 'countdown') return true;
    }
  } catch { /* fall through to the direct start */ }
  try {
    game.start();
    return game.phase === 'countdown' || game.phase === 'running';
  } catch (error) {
    console.warn('Race start failed', error);
    return false;
  }
}

export class RaceGame {
  constructor(room, hud) {
    this.room = room;          // the RideRoom: uses room.id, room.ws and room.game
    this.state = null;
    this.skew = 0;             // server clock minus local clock
    this.dead = false;
    this.active = true;
    this.dismissed = false;
    this.notice = '';
    this.noticeUntil = 0;
    this.key = 0;              // goAt of the race the flags below belong to
    this.started = false;      // local run started for this race
    this.sawRunning = false;   // local run reached 'running' for this race
    this.sent = false;         // finish reported for this race

    // --- control row, inside the existing room panel ---
    this.panel = make('div', 'margin-top:7px;border-top:1px solid #ffffff22;padding-top:7px;font:600 12px system-ui');
    this.status = make('div', 'line-height:1.4;overflow-wrap:anywhere');
    this.controls = make('div', 'display:flex;gap:6px;align-items:center;margin-top:5px');
    this.startButton = make('button', 'flex:1;background:#ffc83d;color:#17191f;border:0;border-radius:4px;padding:7px 8px;font:700 12px system-ui;cursor:pointer', 'Start Race');
    this.startButton.type = 'button';
    this.startButton.onclick = () => { this.startButton.blur(); this.send('start'); };
    this.cancelButton = make('button', 'flex:1;background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:7px 8px;font:700 12px system-ui;cursor:pointer', 'Cancel Race');
    this.cancelButton.type = 'button';
    this.cancelButton.onclick = () => { this.cancelButton.blur(); this.send('cancel'); };
    this.controls.append(this.startButton, this.cancelButton);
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
    if (ws?.readyState !== 1) { this.setNotice('Not connected'); this.render(); return; }
    ws.send(JSON.stringify({ type: 'race', action, ...extra }));
  }

  // Called by RoomModes when the room's game mode changes.
  setActive(on) {
    this.active = !!on;
    if (!this.active) this.state = null;
    this.render();
  }

  update(m) {
    if (this.dead || !this.active || !m || typeof m !== 'object' || !m.state || typeof m.state !== 'object') return;
    const before = this.state?.phase;
    this.state = m.state;
    this.skew = (Number(m.now) || Date.now()) - Date.now();
    if (m.state.phase !== before) {
      this.dismissed = false;
      const active = m.state.phase === 'countdown' || m.state.phase === 'running';
      musicPlayer.setMode('race', active, before !== 'countdown' && m.state.phase === 'countdown');
    }
    if (m.state.notice) this.setNotice(m.state.notice);
    this.render();
  }

  error(message) {
    if (!this.active) return;
    this.setNotice(message || 'Race error');
    this.render();
  }

  reset() {            // connection lost
    this.state = null;
    this.render();
  }

  // Run every frame (from RideRoom.tick). Starts the local run on time and reports the finish.
  tick() {
    if (this.dead || !this.active) return;
    const s = this.state, me = this.room.id, game = this.room.game;
    if (!s || !me || !game || (s.phase !== 'countdown' && s.phase !== 'running')) return;
    if (this.key !== s.goAt) { this.key = s.goAt; this.started = false; this.sawRunning = false; this.sent = false; }
    if (!s.racers.includes(me)) return;                       // spectators keep free-roaming
    const now = this.serverNow();

    // Begin the game's own 3s countdown so that it ends at GO. A rider who gets the state late starts at once.
    if (!this.started && now >= s.goAt - COUNTDOWN_MS) {
      this.started = true;
      if (!startRun(game)) this.setNotice('Could not start your run. Press START at the gate');
    }

    // Report the finish once, and only for a run that really went through 'running' in this race.
    if (s.phase === 'running' && !this.sent) {
      if (game.phase === 'running') this.sawRunning = true;
      else if (game.phase === 'finished' && this.sawRunning) {
        this.sent = true;
        this.send('finish', { ms: Math.round((Number(game.raceTime) || 0) * 1000) });
      }
    }
  }

  rows(s) {
    const rows = [];
    s.order.forEach((id, i) => rows.push({ id, place: i + 1, text: fmtTime(s.finishes[id]) }));
    if (s.phase === 'ended') {
      for (const id of s.racers) if (!(id in s.finishes)) rows.push({ id, place: 0, text: 'DNF' });
    }
    return rows;
  }

  render() {
    if (this.dead) return;
    if (!this.active) { this.panel.hidden = true; this.banner.hidden = true; return; }
    const s = this.state;
    const phase = s?.phase ?? 'idle';
    const me = this.room.id;
    const now = this.serverNow();
    const isHost = !!s && s.host === me;
    const active = phase === 'countdown' || phase === 'running';
    const isRacer = !!s && s.racers.includes(me);

    // control row
    this.panel.hidden = !s;
    this.startButton.style.display = isHost && !active ? '' : 'none';
    this.cancelButton.style.display = isHost && active ? '' : 'none';
    this.controls.style.display = isHost ? 'flex' : 'none';
    let status;
    if (phase === 'countdown') status = 'Race: starting';
    else if (phase === 'running') status = isRacer ? 'Race: in progress' : 'Race: in progress (you are spectating)';
    else if (phase === 'ended') status = 'Race: finished';
    else status = isHost ? 'Race: you are the host. Start when everyone is ready' : 'Race: waiting for the host to start';
    this.status.textContent = status + (Date.now() < this.noticeUntil ? ' | ' + this.notice : '');

    // banner
    const showBanner = active || (phase === 'ended' && !this.dismissed);
    this.banner.hidden = !showBanner;
    this.closeButton.hidden = phase !== 'ended';
    if (!showBanner) return;

    const rows = this.rows(s);
    if (phase === 'countdown') {
      const secs = Math.max(0, Math.ceil((s.goAt - now) / 1000));
      this.line1.textContent = isRacer ? 'RACE: get ready' : 'RACE starting (spectating)';
      this.line1.style.color = '#ffc83d';
      this.line2.textContent = isRacer ? 'You will be sent to the start gate. GO in ' + secs + 's' : 'GO in ' + secs + 's';
    } else if (phase === 'running') {
      const mine = s.finishes[me];
      if (mine !== undefined) {
        const place = s.order.indexOf(me) + 1;
        this.line1.textContent = 'FINISHED ' + ordinal(place) + '  ' + fmtTime(mine);
        this.line1.style.color = place === 1 ? '#ffc83d' : '#67e8f9';
        const left = Math.max(0, Math.ceil((s.endsAt - now) / 1000));
        const waiting = s.racers.filter(id => !(id in s.finishes)).length;
        this.line2.textContent = waiting ? waiting + ' still riding | race ends in ' + left + 's' : 'Waiting for results';
      } else {
        this.line1.textContent = isRacer ? 'RACE! Reach the finish line' : 'Race in progress (spectating)';
        this.line1.style.color = '#67e8f9';
        this.line2.textContent = 'Time ' + fmtTime(now - s.goAt);
      }
    } else {
      const winner = s.winner;
      this.line1.textContent = 'RACE OVER';
      this.line1.style.color = '#ffc83d';
      this.line2.textContent = winner
        ? 'Winner: ' + this.label(winner) + ' (' + fmtTime(s.finishes[winner]) + ')'
        : (s.endReason === 'riders' ? 'Not enough riders left' : 'Nobody finished');
    }

    const lines = rows.map(r => {
      const row = make('div', 'display:flex;justify-content:space-between;gap:12px;' + (r.id === me ? 'color:#ffc83d' : ''));
      row.append(make('span', '', (r.place ? r.place + '. ' : '') + this.label(r.id)), make('span', 'font-variant-numeric:tabular-nums', r.text));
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
