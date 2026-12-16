// Arcade-style score saving: type a name, no account. The name and a random private ID stay in this browser.
(() => {
  'use strict';
  let open = null;
  const stored = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
  let memoryId = null;
  const playerId = () => {
    memoryId ??= stored('mr-player-id') ?? crypto.randomUUID();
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

  // Resolves true once saved, false if skipped. A failed save keeps the box open for another try.
  window.mrSaveRun = (track, run) => new Promise(resolve => {
    open?.skip();
    const shade = make('div', 'position:fixed;inset:0;z-index:2147483000;background:#000a;display:flex;align-items:flex-start;justify-content:center;padding:8vh 12px');
    const box = make('div', 'width:min(320px,100%);background:#171b24;color:#fff;border:2px solid #ffc83d;border-radius:8px;padding:16px;font:600 14px system-ui;text-align:center');
    const input = make('input', 'box-sizing:border-box;width:100%;margin:10px 0;padding:10px;font:700 20px system-ui;text-align:center;border-radius:6px;border:0;background:#fff;color:#111;caret-color:#111');
    input.maxLength = 12;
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
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message);
        store('mr-player-name', name);
        close(true);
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
