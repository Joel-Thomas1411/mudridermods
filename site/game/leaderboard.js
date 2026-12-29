// Arcade-style score saving: type a name, no account. The name and a random private ID stay in this browser.
(() => {
  'use strict';
  let open = null;
  const stored = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
  let memoryId = null;
  const playerId = () => {
    memoryId ??= stored('mr-player-id')?.replace(/^"|"$/g, '') ?? crypto.randomUUID();
    store('mr-player-id', memoryId);
    return memoryId;
  };

  // Keys typed into the name box must not also restart or steer the bike.
  for (const type of ['keydown', 'keyup', 'keypress']) {
    window.addEventListener(type, event => {
      if (!open) return;
      event.stopImmediatePropagation();
      if (type === 'keydown' && event.key === 'Enter') { event.preventDefault(); open.save(); }
      if (type === 'keydown' && event.key === 'Escape') open.skip();
    }, true);
  }

  const make = (tag, css, text) => {
    const node = document.createElement(tag);
    node.style.cssText = css;
    if (text) node.textContent = text;
    return node;
  };

  // After a saved score, send the replay that the game kept in IndexedDB so other players can watch the run.
  const idb = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const openReplays = () => new Promise(resolve => {
    if (!window.indexedDB) return resolve(null);
    let request;
    try { request = indexedDB.open('mudrider-replays'); } catch { return resolve(null); }
    request.onupgradeneeded = () => { try { request.transaction.abort(); } catch { /* nothing kept yet */ } resolve(null); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
  // The game writes the replay around the same moment the score box opens, so wait a little for it.
  const loadReplay = async (track, elapsedMs) => {
    for (let attempt = 0; attempt < 12; attempt++) {
      const db = await openReplays();
      if (!db) return null;
      let bytes = null;
      try {
        if (db.objectStoreNames.contains('replays') && db.objectStoreNames.contains('files')) {
          const list = await idb(db.transaction('replays').objectStore('replays').getAll());
          const hit = (list || []).filter(r => r && r.track === track && r.elapsedMs === elapsedMs)
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
          if (hit) bytes = await idb(db.transaction('files').objectStore('files').get(hit.id));
        }
      } catch { /* try again */ }
      db.close();
      if (bytes) return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      await new Promise(r => setTimeout(r, 250));
    }
    return null;
  };
  const toBase64 = bytes => {
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(text);
  };
  const sendReplay = async (runId, track, run) => {
    const bytes = await loadReplay(track, Math.round(run.elapsedMs));
    if (!bytes || !bytes.length || bytes.length > 1000000) return;
    await fetch('/api/ghosts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId, playerId: playerId(), replay: toBase64(bytes) }),
    });
  };

  // Resolves true once saved, false if skipped. A failed save keeps the box open for another try.
  window.mrSaveRun = (track, run) => new Promise(resolve => {
    open?.skip();
    const shade = make('div', 'position:fixed;inset:0;z-index:2147483000;background:#000a;display:flex;align-items:flex-start;justify-content:center;padding:8vh 12px');
    const box = make('div', 'width:min(320px,100%);background:#171b24;color:#fff;border:2px solid #ffc83d;border-radius:8px;padding:16px;font:600 14px system-ui;text-align:center');
    const input = make('input', 'box-sizing:border-box;width:100%;margin:10px 0;padding:10px;font:700 20px system-ui;text-align:center;border-radius:6px;border:0;background:#fff;color:#111;caret-color:#111');
    input.maxLength = 20;
    input.placeholder = 'Your name';
    input.value = stored('mr-player-name') ?? '';
    input.setAttribute('aria-label', 'Name for the leaderboard');
    const note = make('div', 'min-height:18px;margin-bottom:8px;color:#ff9b9b');
    const button = 'padding:10px 18px;margin:0 4px;border:0;border-radius:6px;font:700 14px system-ui;cursor:pointer;';
    const saveButton = make('button', button + 'background:#ffc83d;color:#111', 'Save score');
    const skipButton = make('button', button + 'background:#303744;color:#fff', 'Skip');
    const seconds = (run.elapsedMs / 1000).toFixed(2);
    box.append(make('div', 'font-size:18px', `${seconds}s · ${run.score} points`), input, note, saveButton, skipButton);
    shade.append(box);

    let busy = false;
    const close = result => { open = null; shade.remove(); resolve(result); };
    const save = async () => {
      const name = input.value.trim();
      if (busy) return;
      if (!name) { note.textContent = 'Type a name first'; input.focus(); return; }
      busy = true;
      note.textContent = 'Saving…';
      try {
        const response = await fetch('/api/leaderboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: playerId(), name, track, timeMs: Math.round(run.elapsedMs), score: run.score, crashes: run.crashes }),
        });
        const saved = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(saved.message);
        store('mr-player-name', name);
        close(true);
        // Best effort: the score is already saved, so a replay problem must not show an error here.
        if (Number.isInteger(saved.runId)) sendReplay(saved.runId, track, run).catch(() => {});
      } catch (error) {
        busy = false;
        note.textContent = error.message || 'Could not save. Try again.';
      }
    };
    saveButton.onclick = save;
    skipButton.onclick = () => close(false);
    open = { save, skip: () => close(false) };
    document.body.append(shade);
    input.focus();
  });
})();
