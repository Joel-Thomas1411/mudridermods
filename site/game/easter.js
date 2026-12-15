// Hidden scooter: tap the "Garage" title five times, enter the friends' code.
// The scooter replaces the Share Bike (id "city"). Other riders see it in multiplayer.
(() => {
  const KEY = 'mr-egg-code';
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const get = code => fetch('/private/mobility.glb', { headers: { 'X-Bike-Code': code }, cache: 'no-store' });
  // The game reads this to show the scooter on the Share Bike.
  window.mrScooter = !!read();
  // If the code has since been changed, forget the old one.
  if (read()) get(read()).then(res => { if (res.status === 404) { localStorage.removeItem(KEY); window.mrScooter = false; location.reload(); } }).catch(() => {});
  async function ask() {
    const code = prompt(read() ? 'Secret code (leave empty to switch the scooter off)' : 'Secret code');
    if (code === null) return;
    try {
      if (!code.trim()) localStorage.removeItem(KEY);
      else if ((await get(code.trim())).ok) localStorage.setItem(KEY, code.trim());
      else return alert('Nope.');
      location.reload();
    } catch { alert('Could not check the code. Try again.'); }
  }
  // The title ignores the pointer, so compare the tap position with where it is drawn.
  const onTitle = (x, y) => [...document.querySelectorAll('body *')].some(el => {
    if (!/^(my )?garage$|^(我的)?车库$/i.test((el.textContent || '').trim())) return false;
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
  let taps = 0, last = 0;
  window.addEventListener('pointerdown', e => {
    if (!onTitle(e.clientX, e.clientY)) return;
    taps = Date.now() - last < 1500 ? taps + 1 : 1; last = Date.now();
    if (taps < 5) return;
    taps = 0;
    setTimeout(ask, 100);
  }, true);
  // Backup way in: add #scooter to the end of the game address.
  const fromHash = () => { if (location.hash === '#scooter') { history.replaceState(null, '', location.pathname); ask(); } };
  window.addEventListener('hashchange', fromHash);
  fromHash();

  // Boost scooter top speed and acceleration when unlocked
  if (read()) {
    const BOOST = 2.5;
    const seen = new WeakMap();
    Object.defineProperty(Object.prototype, 'halfWheelbase', {
      configurable: true,
      get() { return seen.get(this); },
      set(v) {
        seen.set(this, v);
        if (v === 0.66 && this.wheelR === 0.345) {
          queueMicrotask(() => {
            for (const [k, val] of Object.entries(this)) {
              if (typeof val === 'number' && !['wheelR', 'halfWheelbase', 'headAngle'].includes(k)) {
                this[k] = k === 'mass' ? val * 0.7 : val * BOOST;
              }
            }
          });
        }
      }
    });
  }
})();
