// Tag mode HUD for multiplayer rooms.
// DOM only (no three.js). The server owns all game state; this just displays it and sends "start".
//
// Server messages (see server/tag.mjs publicState):
//   {type:'tag', now, state:{phase, it, itSince, cooldownUntil, endsAt, waitUntil, totals, riders, host, ...}}
//   {type:'tagError', message}
// Client message:
//   {type:'tag', action:'start', minutes}

import { musicPlayer } from './music.js';

const fmt = ms => {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

const make = (tag, css, text) => {
  const el = document.createElement(tag);
  el.style.cssText = css;
  if (text !== undefined) el.textContent = text;
  return el;
};

export class TagGame {
  constructor(room, hud) {
    this.room = room;          // the RideRoom: uses room.id and room.ws
    this.state = null;
    this.skew = 0;             // server clock minus local clock, so timers agree across machines
    this.dead = false;
    this.active = true;        // false when the room is in another game mode: the HUD stays hidden
    this.dismissed = false;    // results banner closed by the player
    this.notice = '';
    this.noticeUntil = 0;

    // --- control row, inside the existing room panel ---
    this.panel = make('div', 'margin-top:7px;border-top:1px solid #ffffff22;padding-top:7px;font:600 12px system-ui');
    this.status = make('div', 'line-height:1.4;overflow-wrap:anywhere');
    this.controls = make('div', 'display:flex;gap:6px;align-items:center;margin-top:5px');
    this.minutes = make('select', 'background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:5px;font:inherit');
    for (const m of [1, 3, 5]) {
      const o = document.createElement('option');
      o.value = String(m);
      o.textContent = m + ' min';
      if (m === 3) o.selected = true;
      this.minutes.append(o);
    }
    this.minutes.setAttribute('aria-label', 'Round length');
    this.minutes.addEventListener('change', () => this.minutes.blur());
    this.startButton = make('button', 'flex:1;background:#ffc83d;color:#17191f;border:0;border-radius:4px;padding:7px 8px;font:700 12px system-ui;cursor:pointer', 'Start Tag');
    this.startButton.type = 'button';
    this.startButton.onclick = () => { this.startButton.blur(); this.start(); };
    this.controls.append(this.minutes, this.startButton);
    this.panel.append(this.status, this.controls);
    hud.append(this.panel);

    // --- round banner, top centre ---
    this.banner = make('div', 'position:fixed;z-index:30;top:12px;left:50%;transform:translateX(-50%);min-width:220px;max-width:min(360px,calc(100vw - 24px));' +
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

  // Who is "it" right now (null unless a round is running). Used to colour that rider's outline.
  get itId() {
    const s = this.state;
    return s && s.phase === 'running' ? s.it : null;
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
      const active = m.state.phase === 'waiting' || m.state.phase === 'running';
      const started = active && before !== 'waiting' && before !== 'running';
      musicPlayer.setMode('tag', active, started);
    }
    if (m.state.notice) this.setNotice(m.state.notice);
    this.render();
  }

  error(message) {
    if (!this.active) return;
    this.setNotice(message || 'Tag error');
    this.render();
  }

  reset() {            // connection lost
    this.state = null;
    this.render();
  }

  start() {
    const ws = this.room.ws;
    if (ws?.readyState !== 1) { this.setNotice('Not connected'); this.render(); return; }
    ws.send(JSON.stringify({ type: 'tag', action: 'start', minutes: Number(this.minutes.value) }));
  }

  // Scoreboard rows: riders in this round, least time as "it" first.
  rows(now) {
    const s = this.state;
    const totals = s?.totals || {};
    const riders = s?.riders || {};
    return Object.keys(totals).filter(id => id in riders).map(id => ({
      id,
      ms: totals[id] + (s.phase === 'running' && id === s.it ? Math.max(0, now - s.itSince) : 0)
    })).sort((a, b) => a.ms - b.ms);
  }

  render() {
    if (this.dead) return;
    if (!this.active) { this.panel.hidden = true; this.banner.hidden = true; return; }
    const s = this.state;
    const phase = s?.phase ?? 'idle';
    const me = this.room.id;
    const now = this.serverNow();
    const isHost = !!s && s.host === me;
    const active = phase === 'waiting' || phase === 'running';
    const riderCount = Object.keys(s?.riders || {}).length;

    // control row
    this.panel.hidden = !s;
    this.controls.style.display = !isHost || active ? 'none' : 'flex';
    let status = 'Tag';
    if (phase === 'waiting') status = 'Tag: starting. Press START to ride.';
    else if (phase === 'running') status = 'Tag: round in progress';
    else if (phase === 'ended') status = 'Tag: round over';
    else if (riderCount < 2) status = 'Tag: needs 2+ riders in the room';
    else status = isHost ? 'Tag: you are the host' : 'Tag: waiting for the host to start';
    this.status.textContent = status + (Date.now() < this.noticeUntil ? ' | ' + this.notice : '');

    // banner
    const showBanner = phase === 'waiting' || phase === 'running' || (phase === 'ended' && !this.dismissed);
    this.banner.hidden = !showBanner;
    this.closeButton.hidden = phase !== 'ended';
    if (!showBanner) return;

    const rows = phase === 'waiting' ? [] : this.rows(now);
    if (phase === 'waiting') {
      this.line1.textContent = 'TAG: press START to ride';
      this.line1.style.color = '#ffc83d';
      this.line2.textContent = 'Starts when everyone is riding (' + Math.max(0, Math.ceil((s.waitUntil - now) / 1000)) + 's)';
    } else if (phase === 'running') {
      const meIt = s.it === me;
      this.line1.textContent = meIt ? "YOU'RE IT! Touch another rider" : this.label(s.it) + ' is IT. Keep away!';
      this.line1.style.color = meIt ? '#ff5a4a' : '#67e8f9';
      const cooldown = Math.ceil((s.cooldownUntil - now) / 1000);
      this.line2.textContent = 'Time left ' + fmt(s.endsAt - now) + (meIt && cooldown > 0 ? ' | can tag in ' + cooldown + 's' : '');
    } else {
      const best = rows.length ? rows[0].ms : 0;
      const winners = rows.filter(r => r.ms === best).map(r => this.label(r.id));
      this.line1.textContent = 'ROUND OVER';
      this.line1.style.color = '#ffc83d';
      this.line2.textContent = rows.length
        ? (winners.length > 1 ? 'Tie: ' : 'Winner: ') + winners.join(', ') + ' (least time as IT)'
        : (s.endReason === 'riders' ? 'Not enough riders left' : 'No scores');
    }

    const lines = rows.map(r => {
      const row = make('div', 'display:flex;justify-content:space-between;gap:12px;' + (r.id === me ? 'color:#ffc83d' : ''));
      row.append(make('span', '', this.label(r.id) + (phase === 'running' && r.id === s.it ? ' (IT)' : '')), make('span', 'font-variant-numeric:tabular-nums', fmt(r.ms)));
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
