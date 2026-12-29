// Publishing, My levels and ?remix=. User text is only ever set as text nodes.
// Sidebar models travel with drafts and published levels outside the recipe,
// so the recipe format and old levels do not change.
import { canonicalize, validateRecipe } from '@recipe';
import { el, mdButton, mdField } from './ui.js';

const MINE = 'mr-my-levels', DRAFTS = 'mr-my-drafts', PLAYER = 'mr-player-id', PARENT = 'mr-editor-parent', TEST = 'mr-draft-test';
const PROPS_PREFIX = 'mr-editor-props:';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const list = k => { const v = read(k, []); return Array.isArray(v) ? v : []; };
export const clearParent = () => write(PARENT, null);

// Stored as a plain string, the same as leaderboard.js and community-ui.js. Old values may be JSON-quoted.
function playerId() {
  let id = null;
  try { id = localStorage.getItem(PLAYER); } catch { /* storage blocked */ }
  if (id) { try { id = JSON.parse(id) || null; } catch { /* already a plain id */ } }
  if (!id) { id = crypto.randomUUID(); try { localStorage.setItem(PLAYER, id); } catch { /* storage blocked */ } }
  return id;
}
async function api(path, opts) {
  let res;
  try { res = await fetch('/api/levels' + path, opts); } catch { throw new Error('Could not reach the server. Check your connection and try again.'); }
  if (res.status === 204) return {};
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.problems?.join('; ') || data?.message || `The level service is unavailable (HTTP ${res.status}).`);
  return data;
}
// The finish time only counts if it was set on this exact course.
export const courseKey = recipe => canonicalize({ ...recipe, name: 'x', author: '' });
function clearedTime(recipe) {
  const f = read('mrfinish:' + TEST, null);
  return f && f.course === courseKey(recipe) ? f.ms : undefined;
}
const link = id => `${location.origin}/game/custom?level=${id}`;

export function createPublishing({ store, views, openDialog, toast, getProps, loadProps }) {
  const propsOf = () => {
    if (typeof getProps !== 'function') return [];
    const props = getProps();
    return Array.isArray(props) ? props : [];
  };
  const copy = async text => { try { await navigator.clipboard.writeText(text); toast('Link copied'); } catch { toast(text); } };
  const load = (recipe, parentId, props) => {
    const res = store.importJson(JSON.stringify(recipe));
    if (res.ok) {
      if (typeof loadProps === 'function') loadProps(Array.isArray(props) ? props : []);
      write(PARENT, parentId ?? null);
      views.fitAll();
      toast('Loaded into editor');
    } else toast('That level could not be loaded');
    return res.ok;
  };
  const fetchLevel = (id, token) => api('/' + id, token ? { headers: { 'X-Owner-Token': token } } : undefined)
    .then(d => ({ recipe: d.recipe, props: Array.isArray(d.props) ? d.props : [] }));
  const saveDraft = (recipe, props) => toast(write(DRAFTS, [{ key: Date.now(), recipe, props: Array.isArray(props) ? props : [] }, ...list(DRAFTS)]) ? 'Draft saved' : 'Could not save: storage unavailable');
  const ride = (recipe, props) => {
    if (!write(TEST, recipe)) { toast('Storage unavailable'); return; }
    try {
      localStorage.setItem(PROPS_PREFIX + TEST, JSON.stringify(Array.isArray(props) ? props : []));
    } catch { /* sidebar models are optional in the draft */ }
    location.href = '/game/custom?draft=' + TEST;
  };

  function publishDialog() {
    const recipe = structuredClone(store.getState().recipe);
    const problems = validateRecipe(recipe);
    if (problems.length) return toast(`Fix ${problems.length} recipe error(s) first`);
    const ms = clearedTime(recipe);
    openDialog('Publish level', close => {
      const out = el('div', { role: 'status' });
      const name = mdField({ label: 'Level name', value: recipe.name, maxLength: 40 });
      const author = mdField({ label: 'Author', value: recipe.author ?? '', maxLength: 24 });
      const go = mdButton({ label: 'Publish', variant: 'filled', onClick: async () => {
        go.disabled = true;
        out.textContent = 'Publishing…';
        try {
          const final = { ...recipe, name: name.value.trim(), author: author.value.trim() };
          const data = await api('', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ recipe: final, props: propsOf(), playerId: playerId(), verifiedTimeMs: ms, parentId: read(PARENT, null) ?? undefined }) });
          let note = data.status === 'published' ? 'Published.' : 'Sent for review. The link works once it is approved.';
          if (!data.ownerToken) note = 'This exact level has already been published.';
          else if (!write(MINE, [{ id: data.id, ownerToken: data.ownerToken, name: final.name, createdAt: Date.now() }, ...list(MINE)])) note += ' Storage is blocked, so you will not be able to delete it later.';
          out.replaceChildren(el('p', {}, note), el('p', {}, link(data.id)), mdButton({ label: 'Copy link', onClick: () => copy(link(data.id)) }));
        } catch (e) { out.textContent = e.message; go.disabled = false; }
      } });
      const propCount = propsOf().length;
      return [
        el('p', {}, 'Levels are public. No links, contact details or abusive names. ' + (ms ? 'Creator cleared: your finish time will be included.' : 'Finish a Test Ride of this exact course to get the “creator cleared” badge.')),
        ...(propCount ? [el('p', { class: 'ed-panel-hint' }, `${propCount} sidebar model${propCount === 1 ? '' : 's'} will be published with this level, with collisions.`)] : []),
        name, author, out,
        el('div', { class: 'ed-dialog-actions' }, mdButton({ label: 'Close', variant: 'text', onClick: close }), go),
      ];
    });
  }

  function myLevels() {
    openDialog('My levels', close => {
      const box = el('div', { style: { maxHeight: '60vh', overflow: 'auto' } });
      const row = (title, ...actions) => el('div', {}, el('p', {}, title), ...actions);
      const act = (label, fn) => mdButton({ label, variant: 'text', onClick: async () => { try { await fn(); } catch (e) { toast(e.message); } } });
      const render = () => box.replaceChildren(
        el('h3', {}, 'Drafts'),
        ...list(DRAFTS).map(d => row(String(d.recipe?.name),
          act('Open', () => { if (confirm('Replace the working draft?') && load(d.recipe, undefined, d.props || [])) close(); }),
          act('Duplicate', () => { saveDraft(d.recipe, d.props || []); render(); }),
          act('Test Ride', () => ride(d.recipe, d.props || [])),
          act('Delete', () => { if (confirm('Delete this draft?')) { write(DRAFTS, list(DRAFTS).filter(x => x.key !== d.key)); render(); } }))),
        el('h3', {}, 'Published'),
        ...list(MINE).map(l => row(String(l.name),
          act('Open', async () => { const r = await fetchLevel(l.id, l.ownerToken); if (confirm('Replace the working draft?') && load(r.recipe, l.id, r.props)) close(); }),
          act('Duplicate', async () => { const r = await fetchLevel(l.id, l.ownerToken); saveDraft(r.recipe, r.props); render(); }),
          act('Test Ride', async () => { const r = await fetchLevel(l.id, l.ownerToken); ride(r.recipe, r.props); }),
          act('Copy link', () => copy(link(l.id))),
          act('Delete', async () => {
            if (!confirm('Delete this published level? This cannot be undone.')) return;
            await api('/' + l.id, { method: 'DELETE', headers: { 'X-Owner-Token': l.ownerToken } });
            write(MINE, list(MINE).filter(x => x.id !== l.id));
            render();
          }))),
      );
      render();
      return [box, el('div', { class: 'ed-dialog-actions' },
        mdButton({ label: 'Save current as draft', variant: 'outlined', onClick: () => { saveDraft(structuredClone(store.getState().recipe), propsOf()); render(); } }),
        mdButton({ label: 'Close', variant: 'text', onClick: close }))];
    });
  }

  async function remix() {
    const id = new URLSearchParams(location.search).get('remix');
    if (!/^[0-9a-f]{16}$/.test(id || '')) return;
    history.replaceState(null, '', location.pathname); // a reload must not overwrite later edits
    try {
      const r = await fetchLevel(id);
      if (confirm('Replace your working draft with a remix of this level?')) load(r.recipe, id, r.props);
    } catch (e) { toast(e.message); }
  }
  return { publishDialog, myLevels, remix };
}
