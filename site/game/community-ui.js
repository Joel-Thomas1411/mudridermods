// Homescreen "Create a map" / "Community maps". All community text is set with textContent only.
import { buildCourse } from './community/courseBuilder.js';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };
function playerId() {
  let id = read('mr-player-id', null);
  if (!id) { id = crypto.randomUUID(); write('mr-player-id', id); }
  return id;
}
function h(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}
const button = (text, onclick, extra = {}) => h('button', { type: 'button', textContent: text, onclick, ...extra });

async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch('/api/levels' + path, { method, keepalive: method !== 'GET', body: body && JSON.stringify(body) });
  } catch { throw new Error(navigator.onLine ? 'Could not reach the server.' : 'You are offline.'); }
  if (res.status === 204) return {};
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.message || `Community maps are unavailable (HTTP ${res.status}).`);
  return data;
}

function thumbnail(recipe) {
  const { x, z } = buildCourse(recipe);
  const minX = Math.min(...x), minZ = Math.min(...z);
  const size = Math.max(Math.max(...x) - minX, Math.max(...z) - minZ, 1);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `${-size * 0.05} ${-size * 0.05} ${size * 1.1} ${size * 1.1}`);
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(ns, 'polyline');
  line.setAttribute('points', Array.from(x, (v, i) => `${v - minX},${z[i] - minZ}`).join(' '));
  svg.append(line);
  return svg;
}

const thumbs = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    thumbs.unobserve(target);
    api('/' + target.dataset.id).then(d => target.append(thumbnail(d.recipe))).catch(() => { /* card works without it */ });
  }
});

function card(level, status) {
  const liked = () => read('mr-liked', []).includes(level.id);
  const stats = h('p');
  const showStats = () => { stats.textContent = `by ${level.author || 'anonymous'} · ${level.lengthM} m · ${level.plays} plays · ${level.likes} likes${level.verified ? ' · ✓ creator cleared' : ''}`; };
  const say = e => { status.textContent = e.message; };
  const like = button(liked() ? 'Unlike' : 'Like', async () => {
    const was = liked();
    like.disabled = true;
    try {
      await api(`/${level.id}/like`, was ? 'DELETE' : 'PUT', { playerId: playerId() });
      const rest = read('mr-liked', []).filter(id => id !== level.id);
      write('mr-liked', was ? rest : [...rest, level.id]);
      level.likes = Math.max(0, level.likes + (was ? -1 : 1));
      like.textContent = was ? 'Like' : 'Unlike';
      showStats();
    } catch (e) { say(e); }
    like.disabled = false;
  });
  const reason = h('select', { ariaLabel: `Report reason for ${level.name}` },
    ...['', 'inappropriate', 'impossible', 'broken', 'copyright', 'other'].map(v => h('option', { value: v, textContent: v || 'Report…' })));
  reason.onchange = async () => {
    if (!reason.value) return;
    try { await api(`/${level.id}/report`, 'POST', { playerId: playerId(), reason: reason.value }); status.textContent = 'Report sent.'; } catch (e) { say(e); }
    reason.value = '';
  };
  const ride = button('Ride', async () => {
    ride.disabled = true;
    await api(`/${level.id}/play`, 'POST', { playerId: playerId() }).catch(() => {});
    location.assign('/game/custom?level=' + level.id);
  });
  const thumb = h('div', { className: 'mr-thumb' });
  thumb.dataset.id = level.id;
  thumbs.observe(thumb);
  showStats();
  return h('li', {}, thumb, h('div', {}, h('h3', { textContent: level.name }), stats,
    ride, like, button('Host multiplayer', () => {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const code = Array.from(crypto.getRandomValues(new Uint8Array(10)), n => chars[n % 32]).join('');
      location.assign(`/game/custom?level=${level.id}&mp=${code}`);
    }), reason));
}

function openBrowser() {
  let sort = 'new', next = null, run = 0;
  const status = h('p', { role: 'status' });
  const items = h('ul');
  const more = button('Load more', () => load(false));
  const search = h('input', { type: 'search', placeholder: 'Search by name', ariaLabel: 'Search community maps', maxLength: 40 });
  const tabs = [['new', 'New'], ['popular', 'Popular']].map(([value, text]) => button(text, () => { sort = value; load(true); }, { value }));
  const dialog = h('dialog', { className: 'mr-community', ariaLabel: 'Community maps' },
    h('header', {}, h('h2', { textContent: 'Community maps' }), button('Close', () => dialog.close())),
    h('nav', {}, ...tabs, search), status, items, more);

  async function load(reset) {
    const mine = ++run; // ignore replies that arrive after a newer search
    tabs.forEach(t => t.setAttribute('aria-pressed', String(t.value === sort)));
    if (reset) { next = null; items.replaceChildren(); }
    more.hidden = true;
    status.textContent = 'Loading…';
    try {
      const query = new URLSearchParams({ sort, q: search.value.trim(), limit: '12' });
      if (next) query.set('cursor', next);
      const data = await api('?' + query);
      if (mine !== run) return;
      next = data.next;
      items.append(...data.items.map(level => card(level, status)));
      status.textContent = items.childElementCount ? '' : 'No maps found.';
      more.hidden = !next;
    } catch (e) {
      if (mine !== run) return;
      status.textContent = e.message;
      more.hidden = false; // doubles as retry
    }
  }
  let timer;
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 300); };
  dialog.addEventListener('keydown', e => e.stopPropagation()); // keep game hotkeys out; Escape still closes
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  load(true);
}

function chevron() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'mr-home-chevron');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'm9 18 6-6-6-6');
  svg.append(path);
  return svg;
}

function menuItem(label, onclick) {
  return h('button', { type: 'button', className: 'mr-home-item g-cut', onclick },
    h('span', { className: 'g-display mr-home-label', textContent: label }), chevron());
}

function addButtons() {
  const menu = document.querySelector('.g-home-menu');
  if (!menu || menu.querySelector('[data-mr-community]')) return;
  const create = menuItem('Create a map', () => location.assign('/level-editor/'));
  const browse = menuItem('Community maps', openBrowser);
  create.dataset.mrCommunity = '';
  browse.dataset.mrCommunity = '';
  menu.append(create, browse);
  // Arrow keys move focus through all menu items, including the two new ones.
  menu.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const list = [...menu.querySelectorAll(':scope > button')];
    const i = list.indexOf(document.activeElement);
    if (i === -1) return;
    e.preventDefault();
    e.stopPropagation();
    const next = e.key === 'ArrowDown' ? (i + 1) % list.length
      : e.key === 'ArrowUp' ? (i - 1 + list.length) % list.length
      : e.key === 'Home' ? 0 : list.length - 1;
    list[next].focus();
  });
}
new MutationObserver(addButtons).observe(document.documentElement, { childList: true, subtree: true });
addButtons();

// In a community room, offer the current address as an invite link.
setInterval(() => {
  const params = new URLSearchParams(location.search);
  const show = location.pathname.startsWith('/game/custom') && params.has('level') && params.has('mp');
  let invite = document.querySelector('.mr-invite');
  if (!show) invite?.remove();
  else if (!invite) {
    invite = button('Copy invite link', () => navigator.clipboard.writeText(location.href).then(() => { invite.textContent = 'Link copied'; }, () => prompt('Copy this link', location.href)), { className: 'mr-invite' });
    document.body.append(invite);
  }
}, 1000);