// Homescreen "Create a map" / "Community maps". All community text is set with textContent only.
import { buildCourse } from './community/courseBuilder.js';

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };
// Stored as a plain string, the same as leaderboard.js. Old values may be JSON-quoted.
function playerId() {
  let id = null;
  try { id = localStorage.getItem('mr-player-id'); } catch { /* storage blocked */ }
  if (id) { try { id = JSON.parse(id) || null; } catch { /* already a plain id */ } }
  if (!id) { id = crypto.randomUUID(); try { localStorage.setItem('mr-player-id', id); } catch { /* storage blocked */ } }
  return id;
}
function h(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}
const button = (text, onclick, extra = {}) => h('button', { type: 'button', textContent: text, onclick, ...extra });
const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, ...kids) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...kids);
  return node;
}
const strokeIcon = (paths, className) => svgEl('svg', {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
  'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: className,
}, ...paths.map(d => svgEl('path', { d })));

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

function planSvg(course) {
  const { x, z } = course;
  const minX = Math.min(...x), maxX = Math.max(...x), minZ = Math.min(...z), maxZ = Math.max(...z);
  const w = Math.max(maxX - minX, 1), d = Math.max(maxZ - minZ, 1);
  const pad = Math.max(w, d) * 0.1;
  const svg = svgEl('svg', { viewBox: `${-pad} ${-pad} ${w + pad * 2} ${d + pad * 2}`, preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': 'true', class: 'mr-plan-svg' });
  const pts = Array.from(x, (v, i) => `${(v - minX).toFixed(2)},${(z[i] - minZ).toFixed(2)}`).join(' ');
  svg.append(svgEl('polyline', { points: pts, class: 'mr-plan-line', 'vector-effect': 'non-scaling-stroke' }));
  const r = Math.max(w, d) * 0.035;
  svg.append(svgEl('circle', { cx: x[0] - minX, cy: z[0] - minZ, r, class: 'mr-plan-start', 'vector-effect': 'non-scaling-stroke' }));
  const last = x.length - 1;
  svg.append(svgEl('circle', { cx: x[last] - minX, cy: z[last] - minZ, r, class: 'mr-plan-finish', 'vector-effect': 'non-scaling-stroke' }));
  return svg;
}

function elevSvg(course) {
  const h = course.h, n = h.length;
  const min = Math.min(...h), max = Math.max(...h);
  const W = 300, H = 60, top = 6, base = H - 4;
  const range = Math.max(max - min, 1);
  const step = Math.max(1, Math.floor(n / 120));
  const pts = [];
  for (let i = 0; i < n; i += step) pts.push([(i / (n - 1)) * W, top + (1 - (h[i] - min) / range) * (base - top)]);
  if (pts.at(-1)[0] !== W) pts.push([W, top + (1 - (h[n - 1] - min) / range) * (base - top)]);
  const line = pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const area = `${pts[0][0].toFixed(1)},${base} ${line} ${W},${base}`;
  return svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', class: 'mr-elev-svg' },
    svgEl('line', { x1: 0, y1: base, x2: W, y2: base, class: 'mr-elev-base', 'vector-effect': 'non-scaling-stroke' }),
    svgEl('polygon', { points: area, class: 'mr-elev-area' }),
    svgEl('polyline', { points: line, class: 'mr-elev-line', 'vector-effect': 'non-scaling-stroke' }));
}

const previewHooks = new WeakMap();
const thumbs = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    thumbs.unobserve(target);
    const hook = previewHooks.get(target);
    previewHooks.delete(target);
    if (!hook) continue;
    api('/' + target.dataset.id).then(d => {
      try { hook.fill(d.recipe); } catch { hook.fail(); }
    }).catch(() => hook.fail());
  }
});

const REPORT_REASONS = [
  ['inappropriate', 'Inappropriate'],
  ['impossible', 'Impossible'],
  ['broken', 'Broken'],
  ['copyright', 'Copyright'],
  ['other', 'Other'],
];

function card(level, { openReport }) {
  const liked = () => read('mr-liked', []).includes(level.id);
  const status = h('p', { className: 'mr-card-status', role: 'status' });

  const makeStat = label => {
    const dd = h('dd', { textContent: '—' });
    const el = h('div', { className: 'mr-stat' }, h('dt', { textContent: label }), dd);
    return { el, dd };
  };
  const lengthStat = makeStat('Length');
  lengthStat.dd.textContent = `${level.lengthM} m`;
  const dropStat = makeStat('Drop');
  const playsStat = makeStat('Plays');
  playsStat.dd.textContent = String(level.plays);
  const likesStat = makeStat('Likes');
  likesStat.dd.textContent = String(level.likes);

  const plan = h('div', { className: 'mr-plan' }, h('span', { className: 'mr-plan-wait', textContent: 'Loading preview…' }));
  const elev = h('div', { className: 'mr-elev' });
  const preview = h('div', { className: 'mr-preview' }, plan, elev);
  if (level.verified) {
    const badge = h('span', { className: 'mr-badge' },
      strokeIcon(['m5 12 4.5 4.5L19 7'], 'mr-badge-icon'),
      h('span', { textContent: 'Creator cleared' }));
    preview.append(badge);
  }
  preview.dataset.id = level.id;
  previewHooks.set(preview, {
    fill(recipe) {
      const course = buildCourse(recipe);
      plan.replaceChildren(planSvg(course));
      elev.replaceChildren(elevSvg(course));
      const drop = Math.round(Math.max(...course.h) - Math.min(...course.h));
      dropStat.dd.textContent = `${drop} m`;
    },
    fail() {
      plan.replaceChildren(h('span', { className: 'mr-plan-wait', textContent: 'No preview' }));
      elev.hidden = true;
    },
  });
  thumbs.observe(preview);

  const like = button(liked() ? 'Unlike' : 'Like', async () => {
    const was = liked();
    like.disabled = true;
    try {
      await api(`/${level.id}/like`, was ? 'DELETE' : 'PUT', { playerId: playerId() });
      const rest = read('mr-liked', []).filter(id => id !== level.id);
      write('mr-liked', was ? rest : [...rest, level.id]);
      level.likes = Math.max(0, level.likes + (was ? -1 : 1));
      like.textContent = was ? 'Like' : 'Unlike';
      like.setAttribute('aria-pressed', String(!was));
      likesStat.dd.textContent = String(level.likes);
      status.textContent = '';
    } catch (e) { status.textContent = e.message; }
    like.disabled = false;
  }, { className: 'mr-btn mr-btn-secondary mr-like' });
  like.setAttribute('aria-pressed', String(liked()));

  const host = button('Host', async () => {
    host.disabled = true;
    host.textContent = 'Creating…';
    try {
      const res = await fetch('/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level: level.id }) });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.code) throw new Error(data?.message || 'Could not create a room code.');
      location.assign(`/game/custom?level=${level.id}&mp=${data.code}`);
    } catch (e) {
      host.disabled = false;
      host.textContent = 'Host';
      status.textContent = e.message;
    }
  }, { className: 'mr-btn mr-btn-secondary mr-host' });
  host.setAttribute('aria-label', `Host multiplayer on ${level.name}`);

  const ride = button('Ride', async () => {
    ride.disabled = true;
    ride.textContent = 'Loading…';
    await api(`/${level.id}/play`, 'POST', { playerId: playerId() }).catch(() => {});
    location.assign('/game/custom?level=' + level.id);
  }, { className: 'mr-btn mr-btn-primary mr-ride' });

  const more = button('⋯', () => openReport(more, level, status), { className: 'mr-btn mr-btn-secondary mr-more' });
  more.setAttribute('aria-label', `Report or more actions for ${level.name}`);
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');

  return h('article', { className: 'mr-card' },
    preview,
    h('div', { className: 'mr-card-body' },
      h('h3', { className: 'mr-card-title', textContent: level.name }),
      h('p', { className: 'mr-card-author', textContent: `by ${level.author || 'anonymous'}` }),
      h('dl', { className: 'mr-stats' }, lengthStat.el, dropStat.el, playsStat.el, likesStat.el),
      h('div', { className: 'mr-card-actions' },
        ride,
        h('div', { className: 'mr-card-row' }, host, like, more)),
      status));
}

function skeleton() {
  return h('div', { className: 'mr-card mr-skeleton', 'aria-hidden': 'true' },
    h('div', { className: 'mr-plan mr-shimmer' }),
    h('div', { className: 'mr-card-body' },
      h('div', { className: 'mr-sk-line mr-shimmer' }),
      h('div', { className: 'mr-sk-line mr-sk-short mr-shimmer' }),
      h('div', { className: 'mr-sk-stats' }, ...Array.from({ length: 4 }, () => h('span', { className: 'mr-shimmer' }))),
      h('div', { className: 'mr-sk-btn mr-shimmer' })));
}

function openBrowser() {
  let sort = 'new', next = null, run = 0, loaded = 0;
  let menuClose = null, menuAnchor = null;

  const status = h('p', { className: 'mr-status', role: 'status' });
  const grid = h('div', { className: 'mr-grid' });
  const stateHost = h('div', { className: 'mr-state-host' });
  const more = button('Load more', () => load(Boolean(next)), { className: 'mr-btn mr-btn-ghost mr-more-btn' });
  const search = h('input', { type: 'search', placeholder: 'Search by name', maxLength: 40, className: 'mr-search-input' });
  search.setAttribute('aria-label', 'Search community maps');
  const searchWrap = h('label', { className: 'mr-search' },
    strokeIcon(['M21 21l-4.3-4.3', 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z'], 'mr-search-icon'), search);
  const tabs = [['new', 'New'], ['popular', 'Popular']].map(([value, text]) =>
    button(text, () => { sort = value; load(true); }, { value, className: 'mr-tab' }));
  const tabsNav = h('nav', { className: 'mr-tabs' }, ...tabs);
  tabsNav.setAttribute('aria-label', 'Sort maps');

  const closeBtn = button('×', () => dialog.close(), { className: 'mr-icon-btn mr-close' });
  closeBtn.setAttribute('aria-label', 'Close community maps');
  const title = h('h2', { className: 'mr-title', textContent: 'Community maps' });
  title.id = 'mr-community-title';
  const shell = h('div', { className: 'mr-shell' },
    h('header', { className: 'mr-head' },
      h('div', { className: 'mr-heading' },
        h('span', { className: 'mr-eyebrow', textContent: 'Ride together' }), title),
      closeBtn),
    h('div', { className: 'mr-toolbar' }, tabsNav, searchWrap),
    status,
    h('div', { className: 'mr-scroll' }, grid, stateHost),
    h('div', { className: 'mr-foot' }, more));

  const dialog = h('dialog', { className: 'mr-community' }, shell);
  dialog.setAttribute('aria-labelledby', title.id);

  function showState(kind, heading, hint, actionLabel, action) {
    const iconPaths = kind === 'error'
      ? ['M12 9v4', 'M12 17h.01', 'M10.3 3.9 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z']
      : ['M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z', 'M9 4v14', 'M15 6v14'];
    const box = h('div', { className: `mr-state mr-state-${kind}` },
      strokeIcon(iconPaths, 'mr-state-icon'),
      h('h3', { className: 'mr-state-title', textContent: heading }),
      h('p', { className: 'mr-state-hint', textContent: hint }));
    if (actionLabel) box.append(button(actionLabel, action, { className: 'mr-btn mr-btn-primary' }));
    stateHost.replaceChildren(box);
  }

  function closeMenu() {
    if (!menuClose) return;
    const fn = menuClose;
    menuClose = null;
    menuAnchor = null;
    fn();
  }

  function openReport(anchor, level, cardStatus) {
    const same = menuAnchor === anchor;
    closeMenu();
    if (same) return;
    const menu = h('div', { className: 'mr-card-menu', role: 'menu' });
    menu.setAttribute('aria-label', `Report ${level.name}`);
    menu.append(h('p', { className: 'mr-menu-title', textContent: `Report “${level.name}”` }));
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      menu.remove();
      anchor.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('resize', close);
    };
    const onDown = e => {
      if (!menu.contains(e.target) && !anchor.contains(e.target)) close();
    };
    for (const [value, label] of REPORT_REASONS) {
      menu.append(button(label, async () => {
        close();
        if (menuClose === close) menuClose = null;
        cardStatus.textContent = 'Sending report…';
        try {
          await api(`/${level.id}/report`, 'POST', { playerId: playerId(), reason: value });
          cardStatus.textContent = 'Report sent. Thank you.';
        } catch (e) { cardStatus.textContent = e.message; }
      }, { className: 'mr-menu-item', role: 'menuitem' }));
    }
    anchor.setAttribute('aria-expanded', 'true');
    dialog.append(menu);
    const rect = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    const left = Math.max(8, Math.min(rect.right - mw, window.innerWidth - mw - 8));
    let top = rect.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 6);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('resize', close);
    menuClose = close;
    menuAnchor = anchor;
    menu.querySelector('button')?.focus();
  }

  async function load(reset) {
    const mine = ++run; // ignore replies that arrive after a newer search
    tabs.forEach(t => t.setAttribute('aria-pressed', String(t.value === sort)));
    closeMenu();
    if (reset) {
      next = null;
      loaded = 0;
      stateHost.replaceChildren();
      grid.replaceChildren(...Array.from({ length: 6 }, skeleton));
    }
    more.hidden = true;
    more.disabled = !reset;
    status.textContent = reset ? 'Loading maps…' : '';
    try {
      const query = new URLSearchParams({ sort, q: search.value.trim(), limit: '12' });
      if (next) query.set('cursor', next);
      const data = await api('?' + query);
      if (mine !== run) return;
      next = data.next;
      const cards = data.items.map(level => card(level, { openReport }));
      if (reset) grid.replaceChildren();
      grid.append(...cards);
      loaded += cards.length;
      status.textContent = '';
      if (!loaded) {
        const q = search.value.trim();
        showState('empty', 'No maps found',
          q ? `No map names match “${q}”. Try another search.` : 'No community maps are published yet. Be the first to publish one.',
          'Create a map', () => location.assign('/level-editor/'));
      }
      more.textContent = 'Load more';
      more.disabled = false;
      more.hidden = !next;
    } catch (e) {
      if (mine !== run) return;
      more.disabled = false;
      if (!loaded) {
        grid.replaceChildren();
        showState('error', 'Could not load maps', e.message, 'Try again', () => load(true));
        status.textContent = '';
        more.hidden = true;
      } else {
        status.textContent = e.message;
        more.hidden = false;
        more.textContent = 'Try again';
      }
    }
  }

  let timer;
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 300); };
  dialog.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menuClose) {
      const back = menuAnchor;
      closeMenu();
      back?.focus();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    e.stopPropagation(); // keep game hotkeys out; Escape still closes
  });
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { closeMenu(); clearTimeout(timer); dialog.remove(); });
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

const watchedMenus = new WeakSet();
// React can re-add its own buttons after closes a panel, which puts them after ours.
// Keep the two community buttons at the end of the menu every time its children change.
function placeCommunityButtons(menu, create, browse) {
  const kids = [...menu.children];
  if (kids.at(-2) !== create || kids.at(-1) !== browse) menu.append(create, browse);
}
function addButtons() {
  const menu = document.querySelector('.g-home-menu');
  if (!menu) return;
  const logo = menu.closest('.gui')?.querySelector('h1');
  if (logo) logo.classList.add('mr-home-logo');
  let create = menu.querySelector('[data-mr-community="create"]');
  let browse = menu.querySelector('[data-mr-community="browse"]');
  if (!create) {
    create = menuItem('Create a map', () => location.assign('/level-editor/'));
    create.dataset.mrCommunity = 'create';
  }
  if (!browse) {
    browse = menuItem('Community maps', openBrowser);
    browse.dataset.mrCommunity = 'browse';
  }
  placeCommunityButtons(menu, create, browse);
  if (watchedMenus.has(menu)) return;
  watchedMenus.add(menu);
  const observer = new MutationObserver(() => {
    if (!menu.isConnected) { observer.disconnect(); return; }
    placeCommunityButtons(menu, create, browse);
  });
  observer.observe(menu, { childList: true });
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
