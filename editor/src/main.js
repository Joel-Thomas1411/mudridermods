// MudRider Level Editor (WP3a core).
// Plain JS + @material/web via ./ui.js, sharing shared/recipe.mjs and courseBuilder.js.
import './styles.css';
import { LIMITS, SURFACES, courseLength } from '@recipe';
import { el, mdButton, mdField, mdSelect, mdCheckbox, mdDivider } from './ui.js';
import { createStore, gradeSpans } from './store.js';
import { createViews } from './views.js';
import { createViewport } from './viewport.js';
import { createPublishing, clearParent } from './publish.js';

const store = createStore();
const app = document.getElementById('app');

let toastTimer = 0;
let toastEl = null;
function toast(msg) {
  if (toastEl) toastEl.remove();
  toastEl = el('div', { class: 'ed-toast', role: 'status' }, msg);
  document.body.append(toastEl);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl?.remove(); toastEl = null; }, 2400);
}

// --- Static shell ---
const savedLabel = el('span', { class: 'ed-saved' }, 'Draft ready');
const undoBtn = mdButton({ label: 'Undo', variant: 'text', title: 'Ctrl+Z', onClick: () => store.undo() });
const redoBtn = mdButton({ label: 'Redo', variant: 'text', title: 'Ctrl+Y', onClick: () => store.redo() });

const topbar = el(
  'header',
  { class: 'ed-topbar' },
  el('div', { class: 'ed-brand' },
    el('div', { class: 'ed-brand-text' },
      el('span', { class: 'ed-eyebrow' }, 'MudRider'),
      el('div', { class: 'ed-title-row' },
        el('h1', { class: 'ed-title' }, 'Level editor'),
        savedLabel,
      ),
    ),
  ),
  el('div', { class: 'ed-actions' },
    undoBtn,
    redoBtn,
    mdButton({ label: 'Quick start', variant: 'outlined', onClick: () => openQuickStart() }),
    mdButton({ label: 'Import / Export', variant: 'outlined', onClick: () => openJsonDialog() }),
    mdButton({ label: 'Reset', variant: 'text', onClick: () => { if (confirm('Reset working draft to Hello Hill?')) { store.resetDefault(); clearParent(); fitAll(); toast('Reset to Hello Hill'); } } }),
    mdButton({ label: 'My levels', variant: 'outlined', onClick: () => publishing.myLevels() }),
    mdButton({ label: 'Publish', variant: 'outlined', onClick: () => publishing.publishDialog() }),
    mdButton({ label: 'Test Ride', variant: 'filled', onClick: handleTestRide }),
  ),
);

const leftPanel = el('aside', { class: 'ed-panel ed-panel-left', 'aria-label': 'Pieces palette and list' });
const rightPanel = el('aside', { class: 'ed-panel ed-panel-right', 'aria-label': 'Summary and inspector' });

const planCanvas = el('canvas', { class: 'ed-canvas', 'aria-label': 'Top-down plan view' });
const elevCanvas = el('canvas', { class: 'ed-canvas', 'aria-label': 'Elevation profile view' });
const viewportHost = el('div', { class: 'ed-viewport', 'aria-label': '3D course preview' });

const tabButtons = [];
function tabBtn(view, label) {
  const btn = el('button', { type: 'button', class: 'ed-tool-btn ed-tab-btn', 'data-view': view, 'aria-pressed': 'false' }, label);
  btn.addEventListener('click', () => setStageView(view));
  tabButtons.push(btn);
  return btn;
}
const followBtn = el('button', {
  type: 'button',
  class: 'ed-tool-btn',
  'aria-pressed': 'false',
  title: 'Keep the 3D camera on the selected piece',
}, 'Follow');

const view3dCard = el('section', { class: 'ed-canvas-card ed-stage-card' },
  el('div', { class: 'ed-canvas-head' },
    el('span', {}, '3D viewport'),
    el('span', { class: 'ed-canvas-hint' }, 'Drag to orbit · Right-drag or Shift+drag to pan · Scroll to zoom · Click a marker to select'),
    el('div', { class: 'ed-canvas-tools' },
      tabBtn('3d', '3D'),
      tabBtn('plan', 'Plan'),
      el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Fit 3D view', onClick: () => viewport.fit() }, 'Fit'),
      followBtn,
    ),
  ),
  viewportHost,
);

const planCard = el('section', { class: 'ed-canvas-card ed-stage-card' },
  el('div', { class: 'ed-canvas-head' },
    el('span', {}, 'Plan view (top-down)'),
    el('span', { class: 'ed-canvas-hint' }, 'Tap to select · Drag empty to pan · Drag turn handles'),
    el('div', { class: 'ed-canvas-tools' },
      tabBtn('3d', '3D'),
      tabBtn('plan', 'Plan'),
      el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Zoom plan in', onClick: () => views.zoomPlan(1.25) }, '+'),
      el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Zoom plan out', onClick: () => views.zoomPlan(0.8) }, '−'),
      el('button', { type: 'button', class: 'ed-tool-btn', onClick: () => views.fitAll() }, 'Fit'),
    ),
  ),
  planCanvas,
);
planCard.hidden = true;

const centerPane = el(
  'main',
  { class: 'ed-center' },
  el('div', { class: 'ed-stage' }, view3dCard, planCard),
  el('section', { class: 'ed-canvas-card' },
    el('div', { class: 'ed-canvas-head' },
      el('span', {}, 'Elevation profile'),
      el('span', { class: 'ed-canvas-hint' }, 'Drag selected grade handle to change steepness/length'),
      el('div', { class: 'ed-canvas-tools' },
        el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Zoom profile in', onClick: () => views.zoomElev(1.25) }, '+'),
        el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Zoom profile out', onClick: () => views.zoomElev(0.8) }, '−'),
      ),
    ),
    elevCanvas,
  ),
);

app.append(el('div', { class: 'ed-shell' }, topbar, el('div', { class: 'ed-workspace' }, leftPanel, centerPane, rightPanel)));

const views = createViews({ planCanvas, elevCanvas, store });
const viewport = createViewport({ host: viewportHost, store });

function fitAll() {
  views.fitAll();
  viewport.fit();
}

let stageView = '3d';
let planShown = false;
function setStageView(mode) {
  stageView = mode;
  view3dCard.hidden = mode !== '3d';
  planCard.hidden = mode !== 'plan';
  viewport.setActive(mode === '3d');
  for (const btn of tabButtons) {
    const on = btn.dataset.view === mode;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', String(on));
  }
  if (mode === 'plan') {
    // The plan canvas had no size while hidden, so fit it the first time it is shown.
    if (!planShown) { planShown = true; views.fitAll(); }
    views.render();
  }
}

let following = false;
followBtn.addEventListener('click', () => {
  following = !following;
  followBtn.classList.toggle('is-active', following);
  followBtn.setAttribute('aria-pressed', String(following));
  viewport.setFollow(following);
});
setStageView('3d');

// --- Left panel: palette + pieces list ---
const paletteEl = el('div', { class: 'ed-palette' },
  mdButton({ label: '+ Grade', variant: 'tonal', onClick: () => store.addPiece('grade') }),
  mdButton({ label: '+ Berm turn', variant: 'tonal', onClick: () => store.addPiece('turn-berm') }),
  mdButton({ label: '+ Flat turn', variant: 'tonal', onClick: () => store.addPiece('turn-flat') }),
  mdButton({ label: '+ Off-camber', variant: 'tonal', onClick: () => store.addPiece('turn-off') }),
  mdButton({ label: '+ Table jump', variant: 'tonal', onClick: () => store.addPiece('jump-table') }),
  mdButton({ label: '+ Roller', variant: 'tonal', onClick: () => store.addPiece('jump-roller') }),
  mdButton({ label: '+ Width zone', variant: 'tonal', onClick: () => store.addPiece('width') }),
  mdButton({ label: '+ Surface zone', variant: 'tonal', onClick: () => store.addPiece('surface') }),
);

const listContainer = el('div', { class: 'ed-piece-list' });
leftPanel.append(
  el('section', {}, el('h2', { class: 'ed-section-title' }, 'Add piece'), paletteEl),
  mdDivider(),
  el('section', {}, el('h2', { class: 'ed-section-title' }, 'Course pieces'), listContainer),
);

// --- Right panel: meta + summary + inspector ---
const summaryCard = el('section', { class: 'ed-card' });
const inspectorCard = el('section', { class: 'ed-card' });
const nameField = mdField({
  label: 'Level name',
  value: store.getState().recipe.name,
  maxLength: LIMITS.MAX_NAME,
  onChange: v => store.setMeta('name', v),
});
const authorField = mdField({
  label: 'Author',
  value: store.getState().recipe.author ?? '',
  maxLength: LIMITS.MAX_AUTHOR,
  onChange: v => store.setMeta('author', v),
});

rightPanel.append(
  el('section', { class: 'ed-card' }, el('h2', { class: 'ed-section-title' }, 'Course info'), nameField, authorField),
  summaryCard,
  inspectorCard,
);

function formatPieceLabel(kind, item, idx, gSpans) {
  if (kind === 'grades') {
    const sp = gSpans[idx];
    return `${sp.start}–${sp.end}m · ${Math.round(item.grade * 100)}%${item.sharp ? ' sharp' : ''}`;
  }
  if (kind === 'turns') return `${item.at}m · ${item.kind} ${Math.round(item.deg)}° (${item.len}m)`;
  if (kind === 'jumps') return `${item.at}m · ${item.kind} ${item.height}m`;
  if (kind === 'widths') return `${item.from}–${item.to}m · ±${item.half}m`;
  if (kind === 'surfaces') return `${item.from}–${item.to}m · ${item.surface}`;
  return `#${idx + 1}`;
}

function renderList(st) {
  const { recipe, selection } = st;
  const gSpans = gradeSpans(recipe);
  const groups = [
    ['grades', 'Grades', recipe.grades || []],
    ['turns', 'Turns', recipe.turns || []],
    ['jumps', 'Jumps', recipe.jumps || []],
    ['widths', 'Widths', recipe.widths || []],
    ['surfaces', 'Surfaces', recipe.surfaces || []],
  ];
  listContainer.replaceChildren();
  for (const [kind, title, items] of groups) {
    const grp = el('div', { class: 'ed-piece-group' }, el('div', { class: 'ed-section-title' }, `${title} (${items.length})`));
    if (!items.length) grp.append(el('p', { class: 'ed-empty' }, 'None'));
    items.forEach((item, idx) => {
      const selected = selection?.kind === kind && selection.index === idx;
      const row = el('div', { class: `ed-piece-row${selected ? ' is-selected' : ''}` },
        el('button', {
          type: 'button',
          class: 'ed-piece-select',
          onClick: () => store.select({ kind, index: idx }),
        }, formatPieceLabel(kind, item, idx, gSpans)),
      );
      if (kind === 'grades') {
        row.append(
          el('button', { type: 'button', class: 'ed-mini-btn', title: 'Move up', disabled: idx === 0, onClick: () => store.moveGrade(idx, -1) }, '↑'),
          el('button', { type: 'button', class: 'ed-mini-btn', title: 'Move down', disabled: idx === items.length - 1, onClick: () => store.moveGrade(idx, 1) }, '↓'),
        );
      }
      row.append(
        el('button', { type: 'button', class: 'ed-mini-btn', title: 'Duplicate', onClick: () => store.duplicatePiece(kind, idx) }, '⧉'),
        el('button', {
          type: 'button',
          class: 'ed-mini-btn',
          title: 'Delete',
          disabled: kind === 'grades' && items.length <= 1,
          onClick: () => store.deletePiece(kind, idx),
        }, '×'),
      );
      grp.append(row);
    });
    listContainer.append(grp);
  }
}

function renderSummary(st) {
  const { recipe, problems } = st;
  const len = courseLength(recipe);
  let drop = 0;
  for (const g of recipe.grades || []) {
    if (Number.isFinite(g.len) && Number.isFinite(g.grade)) drop += g.len * g.grade;
  }
  const counts = `${recipe.grades.length}G · ${recipe.turns.length}T · ${recipe.jumps.length}J`;
  summaryCard.replaceChildren(
    el('h2', { class: 'ed-section-title' }, 'Summary'),
    el('div', { class: 'ed-stats' },
      el('div', { class: 'ed-stat' }, el('div', { class: 'ed-stat-label' }, 'Length'), el('div', { class: 'ed-stat-val' }, `${len} m`)),
      el('div', { class: 'ed-stat' }, el('div', { class: 'ed-stat-label' }, 'Total drop'), el('div', { class: 'ed-stat-val' }, `${drop.toFixed(1)} m`)),
      el('div', { class: 'ed-stat' }, el('div', { class: 'ed-stat-label' }, 'Pieces'), el('div', { class: 'ed-stat-val' }, counts)),
      el('div', { class: 'ed-stat' }, el('div', { class: 'ed-stat-label' }, 'Zones'), el('div', { class: 'ed-stat-val' }, `${recipe.widths.length}W · ${recipe.surfaces.length}S`)),
    ),
    problems.length
      ? el('ul', { class: 'ed-errors', role: 'alert' }, ...problems.slice(0, 6).map(p => el('li', {}, p)))
      : el('div', { class: 'ed-ok' }, 'Valid recipe — ready for Test Ride'),
  );
}

function numCommit(fn, isInt = false) {
  return raw => {
    const val = isInt ? parseInt(raw, 10) : parseFloat(raw);
    if (!Number.isFinite(val)) return;
    fn(val);
  };
}

function renderInspector(st) {
  const { recipe, selection, problems } = st;
  inspectorCard.replaceChildren(el('h2', { class: 'ed-section-title' }, 'Inspector'));
  if (!selection || !recipe[selection.kind]?.[selection.index]) {
    inspectorCard.append(el('p', { class: 'ed-empty' }, 'Select a piece in the list or canvas to edit its exact values.'));
    return;
  }
  const { kind, index } = selection;
  const item = recipe[kind][index];
  const grid = el('div', { class: 'ed-field-grid' });
  const update = fn => store.updateRecipe(r => { if (r[kind]?.[index]) fn(r[kind][index]); });

  const prefix = `${kind}[${index}]`;
  const itemProblems = problems.filter(p => p.startsWith(prefix));

  if (kind === 'grades') {
    grid.append(
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'Length (m)', type: 'number', value: item.len, min: LIMITS.MIN_GRADE_LEN, max: LIMITS.MAX_GRADE_LEN, step: 1, onChange: numCommit(v => update(x => { x.len = v; }), true) }),
        mdField({ label: 'Grade (+ down)', type: 'number', value: item.grade, min: LIMITS.MIN_GRADE, max: LIMITS.MAX_GRADE, step: 0.01, onChange: numCommit(v => update(x => { x.grade = v; })) }),
      ),
      mdCheckbox({ label: 'Sharp transition (no smoothing)', checked: item.sharp === true, onChange: c => update(x => { x.sharp = c; }) }),
    );
  } else if (kind === 'turns') {
    grid.append(
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'Start (m)', type: 'number', value: item.at, min: 0, max: LIMITS.MAX_COURSE_LENGTH, step: 1, onChange: numCommit(v => update(x => { x.at = v; }), true) }),
        mdField({ label: 'Length (m)', type: 'number', value: item.len, min: LIMITS.MIN_TURN_LEN, max: LIMITS.MAX_TURN_LEN, step: 1, onChange: numCommit(v => update(x => { x.len = v; }), true) }),
      ),
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'Angle (deg)', type: 'number', value: item.deg, min: LIMITS.MIN_TURN_DEG, max: LIMITS.MAX_TURN_DEG, step: 1, onChange: numCommit(v => update(x => { x.deg = v; })) }),
        mdField({ label: 'Bank (deg)', type: 'number', value: item.bank ?? 0, min: LIMITS.MIN_BANK, max: LIMITS.MAX_BANK, step: 1, onChange: numCommit(v => update(x => { x.bank = v; })) }),
      ),
      mdSelect({
        label: 'Turn kind',
        value: item.kind,
        options: [
          { value: 'berm', label: 'Berm (banked)' },
          { value: 'flat', label: 'Flat' },
          { value: 'off', label: 'Off-camber' },
        ],
        onChange: v => update(x => { x.kind = v; }),
      }),
    );
  } else if (kind === 'jumps') {
    grid.append(
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'Start (m)', type: 'number', value: item.at, min: 0, max: LIMITS.MAX_COURSE_LENGTH, step: 1, onChange: numCommit(v => update(x => { x.at = v; }), true) }),
        mdField({ label: 'Height (m)', type: 'number', value: item.height, min: LIMITS.MIN_JUMP_HEIGHT, max: LIMITS.MAX_JUMP_HEIGHT, step: 0.1, onChange: numCommit(v => update(x => { x.height = v; })) }),
      ),
      mdSelect({
        label: 'Jump kind',
        value: item.kind,
        options: [
          { value: 'table', label: 'Table' },
          { value: 'roller', label: 'Roller' },
        ],
        onChange: v => update(x => { x.kind = v; }),
      }),
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'Up (m)', type: 'number', value: item.up, min: 0, max: LIMITS.MAX_JUMP_SEG, step: 0.5, onChange: numCommit(v => update(x => { x.up = v; })) }),
        mdField({ label: 'Table (m)', type: 'number', value: item.table, min: 0, max: LIMITS.MAX_JUMP_SEG, step: 0.5, onChange: numCommit(v => update(x => { x.table = v; })) }),
      ),
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'Down (m)', type: 'number', value: item.down, min: 0, max: LIMITS.MAX_JUMP_SEG, step: 0.5, onChange: numCommit(v => update(x => { x.down = v; })) }),
        mdField({ label: 'Shape (optional)', type: 'text', value: item.shape ?? '', maxLength: LIMITS.MAX_SHAPE, onChange: v => update(x => { if (v.trim()) x.shape = v.trim(); else delete x.shape; }) }),
      ),
    );
  } else if (kind === 'widths') {
    grid.append(
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'From (m)', type: 'number', value: item.from, min: 0, max: LIMITS.MAX_COURSE_LENGTH, step: 1, onChange: numCommit(v => update(x => { x.from = v; }), true) }),
        mdField({ label: 'To (m)', type: 'number', value: item.to, min: 1, max: LIMITS.MAX_COURSE_LENGTH, step: 1, onChange: numCommit(v => update(x => { x.to = v; }), true) }),
      ),
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'Half width (m)', type: 'number', value: item.half, min: LIMITS.MIN_HALF_WIDTH, max: LIMITS.MAX_HALF_WIDTH, step: 0.5, onChange: numCommit(v => update(x => { x.half = v; })) }),
        mdField({ label: 'Ease (m)', type: 'number', value: item.ease, min: LIMITS.MIN_EASE, max: LIMITS.MAX_EASE, step: 1, onChange: numCommit(v => update(x => { x.ease = v; })) }),
      ),
    );
  } else if (kind === 'surfaces') {
    grid.append(
      el('div', { class: 'ed-field-row' },
        mdField({ label: 'From (m)', type: 'number', value: item.from, min: 0, max: LIMITS.MAX_COURSE_LENGTH, step: 1, onChange: numCommit(v => update(x => { x.from = v; }), true) }),
        mdField({ label: 'To (m)', type: 'number', value: item.to, min: 1, max: LIMITS.MAX_COURSE_LENGTH, step: 1, onChange: numCommit(v => update(x => { x.to = v; }), true) }),
      ),
      mdSelect({
        label: 'Surface',
        value: item.surface,
        options: SURFACES.map(s => ({ value: s, label: s })),
        onChange: v => update(x => { x.surface = v; }),
      }),
    );
  }

  inspectorCard.append(grid);
  if (itemProblems.length) {
    inspectorCard.append(el('ul', { class: 'ed-errors', role: 'alert' }, ...itemProblems.map(p => el('li', {}, p))));
  }
}

function renderAll(st) {
  undoBtn.disabled = st.past.length === 0;
  redoBtn.disabled = st.future.length === 0;
  savedLabel.textContent = st.storageOk
    ? (st.savedAt ? `Saved ${st.savedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Autosave on')
    : 'Storage unavailable';
  if (nameField.value !== st.recipe.name) nameField.value = st.recipe.name;
  if (authorField.value !== (st.recipe.author ?? '')) authorField.value = st.recipe.author ?? '';
  renderList(st);
  renderSummary(st);
  renderInspector(st);
}

store.subscribe(renderAll);
renderAll(store.getState());
fitAll();

// --- Dialogs ---
function openDialog(title, bodyNodes) {
  const close = () => backdrop.remove();
  const backdrop = el('div', { class: 'ed-dialog-backdrop', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    el('div', { class: 'ed-dialog' },
      el('h2', { style: { margin: '0', fontSize: '18px' } }, title),
      ...bodyNodes(close),
    ),
  );
  backdrop.addEventListener('click', e => { if (e.target === backdrop) close(); });
  document.body.append(backdrop);
}

function openQuickStart() {
  let length = 700;
  let steepness = 0.14;
  let turns = 3;
  let name = 'New Trail';
  openDialog('Quick start generator', close => [
    mdField({ label: 'Name', value: name, maxLength: LIMITS.MAX_NAME, onChange: v => { name = v; } }),
    mdField({ label: 'Length (m)', type: 'number', value: length, min: 100, max: 3000, step: 50, onChange: numCommit(v => { length = v; }, true) }),
    mdField({ label: 'Steepness (0.05 – 0.50, + downhill)', type: 'number', value: steepness, min: 0.02, max: 0.65, step: 0.02, onChange: numCommit(v => { steepness = v; }) }),
    mdField({ label: 'Number of turns', type: 'number', value: turns, min: 0, max: 12, step: 1, onChange: numCommit(v => { turns = v; }, true) }),
    el('div', { class: 'ed-dialog-actions' },
      mdButton({ label: 'Cancel', variant: 'text', onClick: close }),
      mdButton({ label: 'Generate', variant: 'filled', onClick: () => { store.applyQuickStart({ length, steepness, turns, name }); clearParent(); fitAll(); close(); toast('Generated starter line'); } }),
    ),
  ]);
}

function openJsonDialog() {
  openDialog('Import / Export recipe JSON', close => {
    const area = el('textarea', { class: 'ed-textarea', 'aria-label': 'Recipe JSON' });
    area.value = store.exportJson();
    const errBox = el('div', {});
    return [
      area,
      errBox,
      el('div', { class: 'ed-dialog-actions' },
        mdButton({ label: 'Copy JSON', variant: 'outlined', onClick: async () => {
          try { await navigator.clipboard.writeText(area.value); toast('Copied JSON'); } catch { toast('Copy manually from box'); }
        } }),
        mdButton({ label: 'Close', variant: 'text', onClick: close }),
        mdButton({ label: 'Import', variant: 'filled', onClick: () => {
          const res = store.importJson(area.value);
          if (!res.ok) {
            errBox.replaceChildren(el('ul', { class: 'ed-errors', role: 'alert' }, ...res.problems.slice(0, 6).map(p => el('li', {}, p))));
            return;
          }
          clearParent();
          fitAll();
          close();
          toast('Recipe imported');
        } }),
      ),
    ];
  });
}

function handleTestRide() {
  const res = store.writeTestRideDraft();
  if (!res.ok) {
    toast(`Fix ${res.problems.length} recipe error(s) first`);
    return;
  }
  window.location.href = `/game/custom?draft=${encodeURIComponent(res.key)}`;
}

const publishing = createPublishing({ store, views: { ...views, fitAll }, openDialog, toast });
publishing.remix();

// Keyboard shortcuts (Ctrl/Cmd+Z, Ctrl/Cmd+Y, Ctrl/Cmd+Shift+Z)
window.addEventListener('keydown', e => {
  const tag = document.activeElement?.tagName || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag.startsWith('MD-OUTLINED-')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) store.redo();
    else store.undo();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    store.redo();
  }
});