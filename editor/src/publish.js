// Publishing, My levels and ?remix=. User text is only ever set as text nodes.
import { canonicalize, validateRecipe } from '@recipe';
import { el, mdButton, mdField } from './ui.js';

const MINE = 'mr-my-levels', DRAFTS = 'mr-my-drafts', PLAYER = 'mr-player-id', PARENT = 'mr-editor-parent', TEST = 'mr-draft-test';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const list = k => { const v = read(k, []); return Array.isArray(v) ? v : []; };
export const clearParent = () => write(PARENT, null);

function playerId() {
  let id = read(PLAYER, null);
  if (!id) { id = crypto.randomUUID(); write(PLAYER, id); }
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

export function createPublishing({ store, views, openDialog, toast }) {
  const copy = async text => { try { await navigator.clipboard.writeText(text); toast('Link copied'); } catch { toast(text); } };
  const load = (recipe, parentId) => {
    const res = store.importJson(JSON.stringify(recipe));
    if (res.ok) { write(PARENT, parentId ?? null); views.fitAll(); toast('Loaded into editor'); } else toast('That level could not be loaded');
    return res.ok;
  };
  const fetchRecipe = (id, token) => api('/' + id, token ? { headers: { 'X-Owner-Token': token } } : undefined).then(d => d.recipe);
  const saveDraft = recipe => toast(write(DRAFTS, [{ key: Date.now(), recipe }, ...list(DRAFTS)]) ? 'Draft saved' : 'Could not save: storage unavailable');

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
            body: JSON.stringify({ recipe: final, playerId: playerId(), verifiedTimeMs: ms, parentId: read(PARENT, null) ?? undefined }) });
          let note = data.status === 'published' ? 'Published.' : 'Sent for review. The link works once it is approved.';
          if (!data.ownerToken) note = 'This exact level has already been published.';
          else if (!write(MINE, [{ id: data.id, ownerToken: data.ownerToken, name: final.name, createdAt: Date.now() }, ...list(MINE)])) note += ' Storage is blocked, so you will not be able to delete it later.';
          out.replaceChildren(el('p', {}, note), el('p', {}, link(data.id)), mdButton({ label: 'Copy link', onClick: () => copy(link(data.id)) }));
        } catch (e) { out.textContent = e.message; go.disabled = false; }
      } });
      return [
        el('p', {}, 'Levels are public. No links, contact details or abusive names. ' + (ms ? 'Creator cleared: your finish time will be included.' : 'Finish a Test Ride of this exact course to get the “creator cleared” badge.')),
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
      const ride = recipe => { if (write(TEST, recipe)) location.href = '/game/custom?draft=' + TEST; else toast('Storage unavailable'); };
      const render = () => box.replaceChildren(
        el('h3', {}, 'Drafts'),
        ...list(DRAFTS).map(d => row(String(d.recipe?.name),
          act('Open', () => { if (confirm('Replace the working draft?') && load(d.recipe)) close(); }),
          act('Duplicate', () => { saveDraft(d.recipe); render(); }),
          act('Test Ride', () => ride(d.recipe)),
          act('Delete', () => { if (confirm('Delete this draft?')) { write(DRAFTS, list(DRAFTS).filter(x => x.key !== d.key)); render(); } }))),
        el('h3', {}, 'Published'),
        ...list(MINE).map(l => row(String(l.name),
          act('Open', async () => { const r = await fetchRecipe(l.id, l.ownerToken); if (confirm('Replace the working draft?') && load(r, l.id)) close(); }),
          act('Duplicate', async () => { saveDraft(await fetchRecipe(l.id, l.ownerToken)); render(); }),
          act('Test Ride', async () => ride(await fetchRecipe(l.id, l.ownerToken))),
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
        mdButton({ label: 'Save current as draft', variant: 'outlined', onClick: () => { saveDraft(structuredClone(store.getState().recipe)); render(); } }),
        mdButton({ label: 'Close', variant: 'text', onClick: close }))];
    });
  }

  async function remix() {
    const id = new URLSearchParams(location.search).get('remix');
    if (!/^[0-9a-f]{16}$/.test(id || '')) return;
    history.replaceState(null, '', location.pathname); // a reload must not overwrite later edits
    try {
      const recipe = await fetchRecipe(id);
      if (confirm('Replace your working draft with a remix of this level?')) load(recipe, id);
    } catch (e) { toast(e.message); }
  }
  return { publishDialog, myLevels, remix };
}