// Hidden scooter: tap the "Garage" title five times, enter the friends' code.
// The scooter replaces the City bike's model on this device.
(() => {
  const KEY = 'mr-egg-code', realFetch = window.fetch.bind(window);
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const get = code => realFetch('/private/mobility.glb', { headers: { 'X-Bike-Code': code }, cache: 'no-store' });
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url || String(input);
    const code = read();
    if (code && /\/models\/bike_city(\.[0-9a-f]+)?\.glb/.test(url)) {
      const res = await get(code).catch(() => null);
      if (res && res.ok) return res;
    }
    return realFetch(input, init);
  };
  let taps = 0, last = 0;
  document.addEventListener('click', async e => {
    if (!/^(my )?(garage|车库|我的车库)$/i.test((e.target.textContent || '').trim())) return;
    taps = Date.now() - last < 1500 ? taps + 1 : 1; last = Date.now();
    if (taps < 5) return;
    taps = 0;
    const code = prompt(read() ? 'Secret code (leave empty to switch the scooter off)' : 'Secret code');
    if (code === null) return;
    try {
      if (!code.trim()) localStorage.removeItem(KEY);
      else if ((await get(code.trim())).ok) localStorage.setItem(KEY, code.trim());
      else return alert('Nope.');
      location.reload();
    } catch { alert('Could not check the code. Try again.'); }
  }, true);
})();
