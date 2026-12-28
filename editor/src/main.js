// MudRider Level Editor (WP3a core).
// Plain JS + @material/web via ./ui.js, sharing shared/recipe.mjs and courseBuilder.js.
import './styles.css';
import { LIMITS, SURFACES, courseLength } from '@recipe';
import { el, mdButton, mdField, mdSelect, mdCheckbox, mdDivider, mdIconButton, mdSlider, mdTabs, iconSvg } from './ui.js';
import { createStore, gradeSpans } from './store.js';
import { createViews } from './views.js';
import { createViewport } from './viewport.js';
import { createOfficialPreview } from './officialPreview.js';
import { createPublishing, clearParent } from './publish.js';
import { MODEL_GROUPS, makeThumbnails } from './models.js';

const store = createStore();
const app = document.getElementById('app');

let toastTimer = 0;
let toastEl = null;
let sliderDragging = false;
function toast(msg) {
  if (toastEl) toastEl.remove();
  toastEl = el('div', { class: 'ed-toast', role: 'status' }, msg);
  document.body.append(toastEl);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl?.remove(); toastEl = null; }, 2400);
}

// --- Static shell ---
const savedLabel = el('span', { class: 'ed-saved' }, 'Draft ready');
const undoBtn = mdIconButton({ icon: 'undo', label: 'Undo', variant: 'outlined', title: 'Undo (Ctrl+Z)', onClick: () => store.undo() });
const redoBtn = mdIconButton({ icon: 'redo', label: 'Redo', variant: 'outlined', title: 'Redo (Ctrl+Y)', onClick: () => store.redo() });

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
    mdButton({ label: 'Reset', variant: 'text', onClick: () => { if (confirm('Reset working draft to Hello Hill?')) { store.resetDefault(); viewport.clearProps(); clearParent(); fitAll(); toast('Reset to Hello Hill'); } } }),
    mdButton({ label: 'My levels', variant: 'outlined', onClick: () => publishing.myLevels() }),
    mdButton({ label: 'Publish', variant: 'outlined', onClick: () => publishing.publishDialog() }),
    mdButton({ label: 'Test Ride', variant: 'filled', onClick: handleTestRide }),
  ),
);

const leftPanel = el('aside', { class: 'ed-panel ed-panel-left', 'aria-label': 'Models and pieces panels' });
const rightPanel = el('aside', { class: 'ed-panel ed-panel-right', 'aria-label': 'Summary and inspector' });

const planCanvas = el('canvas', { class: 'ed-canvas', 'aria-label': 'Top-down plan view' });
const elevCanvas = el('canvas', { class: 'ed-canvas', 'aria-label': 'Elevation profile view' });
const viewportHost = el('div', { class: 'ed-viewport', 'aria-label': '3D course preview' });
const officialHost = el('div', { class: 'ed-official', 'aria-label': 'Official engine preview' });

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
    el('span', { class: 'ed-canvas-hint' }, 'Drag a model or piece into the view · Drag a piece marker along the track to move it · Drag to orbit · Right-drag pans · Scroll zooms'),
    el('div', { class: 'ed-canvas-tools' },
      tabBtn('3d', '3D'),
      tabBtn('official', 'Official'),
      tabBtn('plan', 'Plan'),
      el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Fit 3D view', onClick: () => viewport.fit() }, 'Fit'),
      followBtn,
    ),
  ),
  viewportHost,
);

const officialCard = el('section', { class: 'ed-canvas-card ed-stage-card' },
  el('div', { class: 'ed-canvas-head' },
    el('span', {}, 'Official engine preview'),
    el('span', { class: 'ed-canvas-hint' }, 'Same GameEngine and course data as /game/custom · updates when the recipe changes'),
    el('div', { class: 'ed-canvas-tools' },
      tabBtn('3d', '3D'),
      tabBtn('official', 'Official'),
      tabBtn('plan', 'Plan'),
    ),
  ),
  officialHost,
);
officialCard.hidden = true;

const planCard = el('section', { class: 'ed-canvas-card ed-stage-card' },
  el('div', { class: 'ed-canvas-head' },
    el('span', {}, 'Plan view (top-down)'),
    el('span', { class: 'ed-canvas-hint' }, 'Tap to select · Drag empty to pan · Drag turn handles'),
    el('div', { class: 'ed-canvas-tools' },
      tabBtn('3d', '3D'),
      tabBtn('official', 'Official'),
      tabBtn('plan', 'Plan'),
      el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Zoom plan in', onClick: () => views.zoomPlan(1.25) }, '+'),
      el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Zoom plan out', onClick: () => views.zoomPlan(0.8) }, '−'),
      el('button', { type: 'button', class: 'ed-tool-btn', onClick: () => views.fitAll() }, 'Fit'),
    ),
  ),
  planCanvas,
);
planCard.hidden = true;

// Floating toolbar for the selected recipe piece (Delete / Duplicate).
const pieceBarName = el('span', { class: 'ed-prop-name' });
const pieceDupBtn = mdButton({ label: 'Duplicate', variant: 'outlined', onClick: () => { const s = store.getState().selection; if (s) store.duplicatePiece(s.kind, s.index); } });
const pieceDelBtn = mdButton({ label: 'Delete', variant: 'outlined', icon: 'trash', onClick: () => { const s = store.getState().selection; if (s) store.deletePiece(s.kind, s.index); } });
const pieceBar = el('div', { class: 'ed-piece-bar', role: 'toolbar', 'aria-label': 'Selected piece actions' }, pieceBarName, pieceDupBtn, pieceDelBtn);
pieceBar.hidden = true;

// --- Ground shaping toolbar (elevation profile) ---
const GROUND_KEY = 'mr-editor-ground-tools';
const GROUND_MODES = [
  { value: 'raise', label: 'Raise ground' },
  { value: 'lower', label: 'Lower ground' },
  { value: 'smooth', label: 'Smooth ground' },
  { value: 'flatten', label: 'Flatten ground' },
  { value: 'stamp-roller', label: 'Stamp: roller' },
  { value: 'stamp-whoops', label: 'Stamp: whoops' },
  { value: 'stamp-tabletop', label: 'Stamp: tabletop' },
  { value: 'stamp-stepup', label: 'Stamp: step-up' },
  { value: 'stamp-drop', label: 'Stamp: drop' },
];

function loadGroundSettings() {
  const base = { on: false, mode: 'raise', size: 20, strength: 2.5, snap: false };
  try {
    const parsed = JSON.parse(localStorage.getItem(GROUND_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return base;
    if (GROUND_MODES.some(m => m.value === parsed.mode)) base.mode = parsed.mode;
    if (Number.isFinite(parsed.size)) base.size = Math.max(4, Math.min(80, parsed.size));
    if (Number.isFinite(parsed.strength)) base.strength = Math.max(0.5, Math.min(8, parsed.strength));
    base.snap = parsed.snap === true;
    base.on = parsed.on === true;
  } catch { /* use defaults */ }
  return base;
}
const groundSettings = loadGroundSettings();
function saveGroundSettings() {
  try { localStorage.setItem(GROUND_KEY, JSON.stringify(groundSettings)); } catch { /* optional */ }
}

const elevHint = el('span', { class: 'ed-canvas-hint' }, 'Drag selected grade handle to change steepness/length');
const groundToggle = el('button', {
  type: 'button',
  class: 'ed-tool-btn ed-ground-toggle',
  'aria-pressed': 'false',
  title: 'Edit the ground height directly on the elevation profile',
}, 'Shape ground');
const groundModeSel = mdSelect({
  label: 'Brush',
  value: groundSettings.mode,
  options: GROUND_MODES,
  onChange: v => { groundSettings.mode = v; applyGround(); },
});
const groundSizeField = mdField({
  label: 'Size / reach (m)', type: 'number', value: groundSettings.size, min: 4, max: 80, step: 1,
  onChange: v => {
    const n = parseInt(v, 10);
    if (!Number.isFinite(n)) return;
    groundSettings.size = Math.max(4, Math.min(80, n));
    applyGround();
  },
});
const groundStrengthField = mdField({
  label: 'Strength (m/s)', type: 'number', value: groundSettings.strength, min: 0.5, max: 8, step: 0.5,
  onChange: v => {
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return;
    groundSettings.strength = Math.max(0.5, Math.min(8, n));
    applyGround();
  },
});
const groundSnapCheck = mdCheckbox({
  label: 'Snap 0.5 m',
  checked: groundSettings.snap,
  onChange: c => { groundSettings.snap = c; applyGround(); },
});
const groundControls = el('div', { class: 'ed-ground-controls' },
  groundModeSel, groundSizeField, groundStrengthField, groundSnapCheck,
);
const groundBar = el('div', { class: 'ed-ground-bar' }, groundToggle, groundControls);
groundToggle.addEventListener('click', () => {
  groundSettings.on = !groundSettings.on;
  applyGround();
  if (groundSettings.on) {
    toast(groundSettings.mode.startsWith('stamp-') ? 'Shape mode on: click the profile to stamp' : 'Shape mode on: drag the profile to shape the ground');
  }
});

const centerPane = el(
  'main',
  { class: 'ed-center' },
  el('div', { class: 'ed-stage' }, view3dCard, officialCard, planCard, pieceBar),
  el('section', { class: 'ed-canvas-card' },
    el('div', { class: 'ed-canvas-head' },
      el('span', {}, 'Elevation profile'),
      elevHint,
      el('div', { class: 'ed-canvas-tools' },
        el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Zoom profile in', onClick: () => views.zoomElev(1.25) }, '+'),
        el('button', { type: 'button', class: 'ed-tool-btn', 'aria-label': 'Zoom profile out', onClick: () => views.zoomElev(0.8) }, '−'),
      ),
    ),
    groundBar,
    elevCanvas,
  ),
);

app.append(el('div', { class: 'ed-shell' }, topbar, el('div', { class: 'ed-workspace' }, leftPanel, centerPane, rightPanel)));

const views = createViews({ planCanvas, elevCanvas, store, notify: toast });

function applyGround() {
  saveGroundSettings();
  views.setGround({
    on: groundSettings.on,
    mode: groundSettings.mode,
    size: groundSettings.size,
    strength: groundSettings.strength,
    snap: groundSettings.snap,
  });
  groundToggle.classList.toggle('is-active', groundSettings.on);
  groundToggle.setAttribute('aria-pressed', String(groundSettings.on));
  groundBar.classList.toggle('is-off', !groundSettings.on);
  const stamping = groundSettings.mode.startsWith('stamp-');
  groundStrengthField.disabled = stamping;
  if (groundSettings.on) {
    elevHint.textContent = stamping
      ? 'Click the profile to place the shape · Right-drag to pan'
      : 'Drag the profile to shape the ground · Shift = smooth · Alt = flatten · Right-drag to pan';
  } else {
    elevHint.textContent = 'Drag selected grade handle to change steepness/length';
  }
}
applyGround();
let officialPreview = null;
const viewport = createViewport({
  host: viewportHost,
  store,
  onPropsChange: () => officialPreview?.propsChanged(),
});
officialPreview = createOfficialPreview({
  host: officialHost,
  store,
  getProps: () => viewport.getProps(),
  onDropModel: async (payload, position) => {
    await viewport.addModelAtWorld(payload.url, payload.name, payload.src, position, { silent: true });
    officialPreview.syncProps();
  },
});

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
  officialCard.hidden = mode !== 'official';
  viewport.setActive(mode === '3d');
  officialPreview.setActive(mode === 'official');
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
// Click a palette item to add it at the default spot, or drag it onto the 3D
// view to place it where you drop it, snapped to whole metres along the track.
function paletteItem(kind, label, icon) {
  const btn = mdButton({ label, variant: 'tonal', icon, onClick: () => store.addPiece(kind) });
  btn.setAttribute('draggable', 'true');
  btn.title = `Click to add, or drag onto the track to place ${label.toLowerCase()}`;
  btn.addEventListener('dragstart', e => {
    if (!e.dataTransfer) return;
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('application/x-mr-piece', JSON.stringify({ kind }));
    e.dataTransfer.setData('text/plain', label);
    btn.classList.add('is-dragging');
    viewport.beginPieceDrag(kind);
  });
  btn.addEventListener('dragend', () => {
    btn.classList.remove('is-dragging');
    viewport.endPieceDrag();
  });
  return btn;
}
const paletteEl = el('div', { class: 'ed-palette' },
  paletteItem('grade', 'Grade run', 'slope'),
  paletteItem('turn-berm', 'Berm turn', 'turn'),
  paletteItem('turn-flat', 'Flat turn', 'turn'),
  paletteItem('turn-off', 'Off-camber turn', 'turn'),
  paletteItem('jump-table', 'Table jump', 'jump'),
  paletteItem('jump-roller', 'Roller jump', 'jump'),
  paletteItem('width', 'Width zone', 'width'),
  paletteItem('surface', 'Surface zone', 'surface'),
);

const listContainer = el('div', { class: 'ed-piece-list' });

// --- Left panel: Models / Pieces tabs ---
const modelsPanel = el('div', { class: 'ed-tab-panel' },
  el('p', { class: 'ed-panel-hint' }, 'Drag a model into the 3D viewport to place it. Click a model to add it at the view centre.'),
);
const thumbEls = new Map();
for (const group of MODEL_GROUPS) {
  const grid = el('div', { class: 'ed-model-grid' });
  for (const model of group.items) {
    const thumb = el('span', { class: 'ed-model-thumb' }, iconSvg('cube'));
    thumbEls.set(model.id, thumb);
    const card = el('button', {
      type: 'button',
      class: 'ed-model-card',
      draggable: 'true',
      title: `Drag ${model.label} into the 3D viewport`,
      'data-model': model.id,
    }, thumb, el('span', { class: 'ed-model-name' }, model.label));
    card.addEventListener('dragstart', e => {
      if (!e.dataTransfer) return;
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('application/x-mr-model', JSON.stringify({ url: model.url, name: model.file, src: model.src }));
      e.dataTransfer.setData('text/plain', model.file);
      card.classList.add('is-dragging');
      officialPreview?.setDragging(true);
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      officialPreview?.setDragging(false);
    });
    card.addEventListener('click', () => viewport.addModel(model.url, model.file, model.src));
    grid.append(card);
  }
  modelsPanel.append(el('section', { class: 'ed-model-group' }, el('h2', { class: 'ed-section-title' }, group.name), grid));
}

const piecesPanel = el('div', { class: 'ed-tab-panel' },
  el('section', {}, el('h2', { class: 'ed-section-title' }, 'Add piece'), paletteEl),
  mdDivider(),
  el('section', {}, el('h2', { class: 'ed-section-title' }, 'Course pieces'), listContainer),
);
piecesPanel.hidden = true;

const panelTabs = mdTabs({
  tabs: ['Models', 'Pieces'],
  onChange: index => {
    modelsPanel.hidden = index !== 0;
    piecesPanel.hidden = index === 0;
  },
});
leftPanel.append(panelTabs, modelsPanel, piecesPanel);

makeThumbnails().then(thumbs => {
  for (const [id, url] of Object.entries(thumbs)) {
    const holder = thumbEls.get(id);
    if (!holder) continue;
    holder.replaceChildren(el('img', { alt: '', src: url, draggable: 'false' }));
  }
});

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
  const update = (fn, opts) => store.updateRecipe(r => { if (r[kind]?.[index]) fn(r[kind][index]); }, opts);

  // Material slider + exact number field. A slider drag is one undo step, and the
  // inspector is kept in place while dragging so the thumb does not lose the pointer.
  function sliderNum({ label, value, min, max, step, int = false, set }) {
    let gesture = false;
    const end = () => {
      gesture = false;
      if (sliderDragging) {
        sliderDragging = false;
        renderInspector(store.getState());
      }
    };
    const clampVal = v => Math.max(min, Math.min(max, v));
    const slider = mdSlider({
      label,
      value: clampVal(value),
      min,
      max,
      step,
      onInput: v => {
        const val = clampVal(int ? Math.round(v) : v);
        if (!gesture) {
          gesture = true;
          sliderDragging = true;
          store.beginGesture();
        }
        update(x => set(x, val), { pushHistory: false });
      },
      onChange: end,
    });
    slider.addEventListener('pointerup', end);
    slider.addEventListener('pointercancel', end);
    const field = mdField({
      label,
      type: 'number',
      value,
      min,
      max,
      step,
      onChange: numCommit(v => update(x => set(x, clampVal(v))), int),
    });
    return el('div', { class: 'ed-slider-row' },
      el('div', { class: 'ed-slider-head' },
        el('span', { class: 'ed-slider-label' }, label),
        field,
      ),
      slider,
    );
  }

  const prefix = `${kind}[${index}]`;
  const itemProblems = problems.filter(p => p.startsWith(prefix));

  if (kind === 'grades') {
    grid.append(
      sliderNum({ label: 'Length (m)', value: item.len, min: LIMITS.MIN_GRADE_LEN, max: LIMITS.MAX_GRADE_LEN, step: 1, int: true, set: (x, v) => { x.len = v; } }),
      sliderNum({ label: 'Grade (+ down)', value: item.grade, min: LIMITS.MIN_GRADE, max: LIMITS.MAX_GRADE, step: 0.01, set: (x, v) => { x.grade = v; } }),
      mdCheckbox({ label: 'Sharp transition (no smoothing)', checked: item.sharp === true, onChange: c => update(x => { x.sharp = c; }) }),
    );
  } else if (kind === 'turns') {
    grid.append(
      sliderNum({ label: 'Start (m)', value: item.at, min: 0, max: LIMITS.MAX_COURSE_LENGTH, step: 1, int: true, set: (x, v) => { x.at = v; } }),
      sliderNum({ label: 'Length (m)', value: item.len, min: LIMITS.MIN_TURN_LEN, max: LIMITS.MAX_TURN_LEN, step: 1, int: true, set: (x, v) => { x.len = v; } }),
      sliderNum({ label: 'Angle (deg)', value: item.deg, min: LIMITS.MIN_TURN_DEG, max: LIMITS.MAX_TURN_DEG, step: 1, set: (x, v) => { x.deg = v; } }),
      sliderNum({ label: 'Bank (deg)', value: item.bank ?? 0, min: LIMITS.MIN_BANK, max: LIMITS.MAX_BANK, step: 1, set: (x, v) => { x.bank = v; } }),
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
      sliderNum({ label: 'Start (m)', value: item.at, min: 0, max: LIMITS.MAX_COURSE_LENGTH, step: 1, int: true, set: (x, v) => { x.at = v; } }),
      sliderNum({ label: 'Height (m)', value: item.height, min: LIMITS.MIN_JUMP_HEIGHT, max: LIMITS.MAX_JUMP_HEIGHT, step: 0.1, set: (x, v) => { x.height = v; } }),
      mdSelect({
        label: 'Jump kind',
        value: item.kind,
        options: [
          { value: 'table', label: 'Table' },
          { value: 'roller', label: 'Roller' },
        ],
        onChange: v => update(x => { x.kind = v; }),
      }),
      sliderNum({ label: 'Up (m)', value: item.up, min: 0, max: LIMITS.MAX_JUMP_SEG, step: 0.5, set: (x, v) => { x.up = v; } }),
      sliderNum({ label: 'Table (m)', value: item.table, min: 0, max: LIMITS.MAX_JUMP_SEG, step: 0.5, set: (x, v) => { x.table = v; } }),
      sliderNum({ label: 'Down (m)', value: item.down, min: 0, max: LIMITS.MAX_JUMP_SEG, step: 0.5, set: (x, v) => { x.down = v; } }),
      mdField({ label: 'Shape (optional)', type: 'text', value: item.shape ?? '', maxLength: LIMITS.MAX_SHAPE, onChange: v => update(x => { if (v.trim()) x.shape = v.trim(); else delete x.shape; }) }),
    );
  } else if (kind === 'widths') {
    grid.append(
      sliderNum({ label: 'From (m)', value: item.from, min: 0, max: LIMITS.MAX_COURSE_LENGTH, step: 1, int: true, set: (x, v) => { x.from = v; } }),
      sliderNum({ label: 'To (m)', value: item.to, min: 1, max: LIMITS.MAX_COURSE_LENGTH, step: 1, int: true, set: (x, v) => { x.to = v; } }),
      sliderNum({ label: 'Half width (m)', value: item.half, min: LIMITS.MIN_HALF_WIDTH, max: LIMITS.MAX_HALF_WIDTH, step: 0.5, set: (x, v) => { x.half = v; } }),
      sliderNum({ label: 'Ease (m)', value: item.ease, min: LIMITS.MIN_EASE, max: LIMITS.MAX_EASE, step: 1, set: (x, v) => { x.ease = v; } }),
    );
  } else if (kind === 'surfaces') {
    grid.append(
      sliderNum({ label: 'From (m)', value: item.from, min: 0, max: LIMITS.MAX_COURSE_LENGTH, step: 1, int: true, set: (x, v) => { x.from = v; } }),
      sliderNum({ label: 'To (m)', value: item.to, min: 1, max: LIMITS.MAX_COURSE_LENGTH, step: 1, int: true, set: (x, v) => { x.to = v; } }),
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
  const sel = st.selection;
  const selItem = sel ? st.recipe[sel.kind]?.[sel.index] : null;
  if (selItem) {
    pieceBarName.textContent = formatPieceLabel(sel.kind, selItem, sel.index, gradeSpans(st.recipe));
    pieceDupBtn.disabled = false;
    pieceDelBtn.disabled = sel.kind === 'grades' && (st.recipe.grades?.length ?? 0) <= 1;
    pieceBar.hidden = false;
  } else {
    pieceBar.hidden = true;
  }
  if (!sliderDragging) renderInspector(st);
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
      mdButton({ label: 'Generate', variant: 'filled', onClick: () => { store.applyQuickStart({ length, steepness, turns, name }); viewport.clearProps(); clearParent(); fitAll(); close(); toast('Generated starter line'); } }),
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
  try {
    localStorage.setItem(`mr-editor-props:${res.key}`, JSON.stringify(viewport.getProps()));
  } catch { /* sidebar models are optional in the draft */ }
  window.location.href = `/game/custom?draft=${encodeURIComponent(res.key)}&still=1`;
}

const publishing = createPublishing({
  store,
  views: { ...views, fitAll },
  openDialog,
  toast,
  getProps: () => viewport.getProps(),
  loadProps: list => viewport.loadProps(list),
});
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