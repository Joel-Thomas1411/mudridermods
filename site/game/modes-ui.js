// Game-mode selection for multiplayer rooms: Free Roam, Race, Time Attack, Trick Attack, Tag and Capture the Flag.
//
// The server owns the room's mode (server/worker.mjs). A brand-new room has mode null, and its host (the
// lowest-numbered rider) is shown a menu to pick one. The host can reopen the menu later with "Change mode".
// Until a mode is picked the room behaves as Free Roam. Everyone else just sees the current mode.
//
// Server messages:  {type:'mode', now, mode:'freeroam'|'race'|'tag'|null, host}
//                   {type:'modeError', message}
// Client message:   {type:'mode', mode}   (host only)

import { TagGame } from './tag-ui.js';
import { RaceGame } from './race-ui.js';
import { TimeAttackGame } from './timeattack-ui.js';
import { CtfGame } from './ctf-ui.js';
import { TricksGame } from './tricks-ui.js';
import { musicPlayer, mapFromPath } from './music.js';

export const MODE_INFO = Object.freeze({
  freeroam: { label: 'Free Roam', blurb: 'Ride the map together. No rules, no scores.' },
  night: { label: 'Night Ride', blurb: 'Lights out. Pitch black for everyone, so all you can see is what your headlamp hits. Ride the map together. The host can switch on collisions.' },
  race: { label: 'Race', blurb: 'Everyone starts together at the gate. First across the finish line wins.' },
  timeattack: { label: 'Time Attack', blurb: 'Set your fastest run before the clock runs out. Best single run wins. Other riders show as ghosts.' },
  tag: { label: 'Tag', blurb: 'One rider is IT. Touch another rider to pass it on. Least time as IT wins.' },
  ctf: { label: 'Capture the Flag', blurb: 'Red vs blue. Grab their flag and bring it home. Tag the carrier to stop them.' },
  tricks: { label: 'Trick Attack', blurb: 'Ride the mountain for the most trick points before the clock runs out. Restart as often as you like. Best run wins.' }
});
export const MAP_LABELS = Object.freeze({ ground: 'Ground', hall: 'Indoor Hall', harbor: 'Harbor', shore: 'Shore', city: 'City', skills: 'Skills Park', rampage: 'Rampage', valparaiso: 'Valparaiso', snow: 'Snow', natural: 'Natural Selection', dream: 'Dream Track', aline: 'A-Line' });
const ORDER = ['race', 'timeattack', 'tricks', 'freeroam', 'night', 'tag', 'ctf'];

// Night Ride reuses the game's own night weather (dark sky, thick fog, headlamp). It is forced on without being saved,
// so each rider's own weather setting comes back when the mode ends.
const WEATHER_EVENT = 'mr:weather', WEATHER_KEY = 'mudrider-weather';
const sendWeather = w => { try { window.dispatchEvent(new CustomEvent(WEATHER_EVENT, { detail: w })); } catch {} };
const savedWeather = () => { try { return localStorage.getItem(WEATHER_KEY) || 'random'; } catch { return 'random'; } };

const make = (tag, css, text) => {
  const el = document.createElement(tag);
  el.style.cssText = css;
  if (text !== undefined) el.textContent = text;
  return el;
};

export class RoomModes {
  constructor(room, hud) {
    this.room = room;          // the RideRoom: uses room.id and room.ws
    this.mode = undefined;     // undefined = not heard yet, null = host has not chosen, else a mode key
    this.host = null;
    this.dead = false;
    this.pickerOpen = false;   // host reopened the menu with "Change mode"
    this.notice = '';
    this.noticeUntil = 0;
    this.night = false;        // Night Ride is forcing the weather
    this.nightPing = 0;

    // --- mode row, inside the existing room panel (built first so it sits above the Tag/Race rows) ---
    this.row = make('div', 'margin-top:7px;border-top:1px solid #ffffff22;padding-top:7px;font:600 12px system-ui;display:flex;gap:6px;align-items:center;justify-content:space-between;display:none');
    this.label = make('span', 'line-height:1.35;overflow-wrap:anywhere;flex:1');
    this.changeButton = make('button', 'background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:5px 8px;font:inherit;cursor:pointer;white-space:nowrap', 'Change mode');
    this.changeButton.type = 'button';
    this.changeButton.onclick = () => { this.changeButton.blur(); this.pickerOpen = true; this.render(); };
    // Night Ride only: the host can switch rider-to-rider collisions on or off.
    this.collisions = false;
    this.collideButton = make('button', 'background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:5px 8px;font:inherit;cursor:pointer;white-space:nowrap;display:none', 'Collisions: off');
    this.collideButton.type = 'button';
    this.collideButton.onclick = () => {
      this.collideButton.blur();
      const ws = this.room.ws;
      if (ws?.readyState !== 1) { this.setNotice('Not connected'); this.render(); return; }
      ws.send(JSON.stringify({ type: 'mode', mode: 'night', collisions: !this.collisions }));
    };
    this.row.append(this.label, this.collideButton, this.changeButton);
    hud.append(this.row);

    // Private rooms: the host can move the whole room to another map.
    this.mapSelect = make('select', 'width:100%;margin-top:6px;background:#303744;color:#fff;border:1px solid #ffffff22;border-radius:4px;padding:6px;font:600 12px system-ui;cursor:pointer;display:none');
    this.mapSelect.setAttribute('aria-label', 'Change map for everyone');
    const prompt = make('option', '', 'Change map…');
    prompt.value = '';
    this.mapSelect.append(prompt);
    for (const [key, label] of Object.entries(MAP_LABELS)) {
      const o = make('option', '', label);
      o.value = key;
      this.mapSelect.append(o);
    }
    this.mapSelect.onchange = () => {
      const map = this.mapSelect.value;
      this.mapSelect.value = '';
      this.mapSelect.blur();
      const ws = this.room.ws;
      if (!map || map === this.room.room?.map) return;
      if (ws?.readyState !== 1) { this.setNotice('Not connected'); this.render(); return; }
      ws.send(JSON.stringify({ type: 'map', map }));
    };
    // Arrow keys and Enter must not also drive the bike.
    this.mapSelect.addEventListener?.('keydown', e => e.stopPropagation());
    hud.append(this.mapSelect);

    this.tag = new TagGame(room, hud);
    this.race = new RaceGame(room, hud);
    this.ta = new TimeAttackGame(room, hud);
    this.ctf = new CtfGame(room, hud);
    this.tricks = new TricksGame(room, hud);
    this.tag.setActive(false);
    this.race.setActive(false);
    this.ta.setActive(false);
    this.tricks.setActive(false);

    this.overlay = this.buildPicker();
    document.body.append(this.overlay);
    this.render();
  }

  get isHost() { return !!this.room.id && this.host === this.room.id; }

  buildPicker() {
    const overlay = make('div', 'position:fixed;inset:0;z-index:40;background:#0b0e14cc;display:flex;align-items:center;justify-content:center;padding:16px;pointer-events:auto');
    overlay.style.display = 'none';   // not the hidden attribute: an inline display would override it
    const card = make('div', 'background:#141820;color:#fff;border:1px solid #ffffff30;border-radius:8px;padding:16px;width:min(420px,100%);max-height:100%;overflow:auto;font:600 13px system-ui;box-shadow:0 12px 40px #000a');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Choose game mode');
    // Keep keys (Enter / Space) inside the menu so they cannot also start the ride underneath it.
    card.addEventListener('keydown', e => e.stopPropagation());
    this.pickerTitle = make('div', 'font:800 18px system-ui;letter-spacing:.04em');
    this.pickerSub = make('div', 'color:#aab4c2;margin:4px 0 12px');
    this.options = make('div', 'display:grid;gap:8px');
    this.buttons = {};
    for (const key of ORDER) {
      const b = make('button', 'text-align:left;background:#1f2633;color:#fff;border:1px solid #ffffff26;border-radius:6px;padding:10px 12px;font:inherit;cursor:pointer');
      b.type = 'button';
      b.append(make('div', 'font:800 15px system-ui;color:#ffc83d', MODE_INFO[key].label), make('div', 'color:#c6cfdb;margin-top:2px;font-weight:600', MODE_INFO[key].blurb));
      b.onclick = () => { b.blur(); this.choose(key); };
      if (this.room.room?.map === 'custom' && (key === 'tag' || key === 'ctf')) {
        b.disabled = true; b.style.opacity = '.45'; b.style.cursor = 'default';
        b.lastChild.textContent = 'Not available on community maps.';
      }
      this.buttons[key] = b;
      this.options.append(b);
    }
    this.cancelButton = make('button', 'margin-top:10px;background:none;color:#aab4c2;border:0;font:inherit;cursor:pointer;padding:4px 0', 'Cancel');
    this.cancelButton.type = 'button';
    this.cancelButton.onclick = () => { this.cancelButton.blur(); this.pickerOpen = false; this.render(); };
    card.append(this.pickerTitle, this.pickerSub, this.options, this.cancelButton);
    overlay.append(card);
    return overlay;
  }

  choose(mode) {
    const ws = this.room.ws;
    if (ws?.readyState !== 1) { this.setNotice('Not connected'); this.render(); return; }
    ws.send(JSON.stringify({ type: 'mode', mode }));
    this.pickerOpen = false;       // the server's reply updates the rest
    this.render();
  }

  setNotice(text) {
    this.notice = String(text).slice(0, 90);
    this.noticeUntil = Date.now() + 6000;
  }

  setMode(m) {
    if (this.dead || !m || typeof m !== 'object') return;
    const next = m.mode in MODE_INFO ? m.mode : null;
    const prev = this.mode;
    this.mode = next;
    this.host = typeof m.host === 'string' ? m.host : null;
    if (prev !== undefined && prev !== next && next) this.setNotice('Mode: ' + MODE_INFO[next].label);
    this.tag.setActive(next === 'tag');
    this.race.setActive(next === 'race');
    this.ta.setActive(next === 'timeattack');
    this.ctf.setActive(next === 'ctf');
    this.tricks.setActive(next === 'tricks');
    this.room.setGhostMode?.(next === 'timeattack' || next === 'tricks');   // other riders become see-through ghosts
    const map = this.room.room?.map ?? (typeof location !== 'undefined' ? mapFromPath(location.pathname) : null);
    this.setNight(next === 'night');
    this.collisions = next === 'night' && m.collisions === true;
    this.room.setCollisions?.(this.collisions);
    musicPlayer.setContext({ mode: next === 'night' ? 'freeroam' : next, map, modeActive: false });
    if (!this.isHost) this.pickerOpen = false;
    this.render();
  }

  setNight(on) {
    if (on === this.night) return;
    this.night = on;
    this.nightPing = 0;
    sendWeather(on ? 'night' : savedWeather());
    this.room.setBlackout?.(on);
  }

  error(message) {
    this.setNotice(message || 'Mode error');
    this.render();
  }

  reset() {            // connection lost
    this.mode = undefined;
    this.host = null;
    this.pickerOpen = false;
    this.tag.reset();
    this.race.reset();
    this.ta.reset();
    this.ctf.reset();
    this.tricks.reset();
    this.room.setGhostMode?.(false);
    this.setNight(false);
    this.collisions = false;
    this.room.setCollisions?.(false);
    musicPlayer.setMode(null, false);
    this.render();
  }

  tick() {
    // A new course or a settings change can undo the weather, so say it again now and then. Same weather is a no-op.
    if (this.night && Date.now() - this.nightPing > 2000) { this.nightPing = Date.now(); sendWeather('night'); this.room.setBlackout?.(true); }
    this.race.tick();
    this.ta.tick();
    this.ctf.tick();
    this.tricks.tick();
  }

  render() {
    if (this.dead) return;
    const known = this.mode !== undefined;
    const current = this.mode ? MODE_INFO[this.mode].label : 'Free Roam';
    const notice = Date.now() < this.noticeUntil ? ' | ' + this.notice : '';
    this.row.style.display = known ? 'flex' : 'none';
    if (!known) { this.overlay.style.display = 'none'; return; }

    if (this.mode === null && !this.isHost) this.label.textContent = 'Mode: Free Roam (the host is choosing a mode)' + notice;
    else this.label.textContent = 'Mode: ' + current + notice;
    this.changeButton.style.display = this.isHost ? '' : 'none';
    this.collideButton.style.display = this.mode === 'night' && this.isHost ? '' : 'none';
    this.mapSelect.style.display = this.isHost && /^[0-9]{8}$/.test(this.room.room?.room ?? '') ? '' : 'none';
    this.collideButton.textContent = 'Collisions: ' + (this.collisions ? 'on' : 'off');
    if (this.mode === 'night' && !this.isHost) this.label.textContent += this.collisions ? ' (collisions on)' : '';

    // New room (nothing chosen yet): the host must pick. Otherwise only when they asked to change it.
    const open = this.isHost && (this.mode === null || this.pickerOpen);
    this.overlay.style.display = open ? 'flex' : 'none';
    if (open) {
      const fresh = this.mode === null;
      this.pickerTitle.textContent = fresh ? 'CHOOSE A GAME MODE' : 'CHANGE GAME MODE';
      this.pickerSub.textContent = fresh ? 'You are the host. Everyone in this room will play the mode you pick.' : 'This resets the current round for everyone in the room.';
      this.cancelButton.hidden = fresh;
      for (const key of ORDER) this.buttons[key].style.borderColor = key === this.mode ? '#ffc83d' : '#ffffff26';
    }
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.setNight(false);
    musicPlayer.setMode(null, false);
    this.overlay.remove();
    this.row.remove();
    this.mapSelect.remove();
    this.tag.dispose();
    this.race.dispose();
    this.ta.dispose();
    this.ctf.dispose();
    this.tricks.dispose();
  }
}