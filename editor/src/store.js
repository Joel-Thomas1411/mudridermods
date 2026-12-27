// Immutable editor state store: recipe history (undo/redo), autosave, piece CRUD,
// quick-start line generator, JSON import/export, and Test Ride draft writer.
import { validateRecipe, courseLength, LIMITS } from '@recipe';

export const WORKING_DRAFT_KEY = 'mr-editor-working-draft';
export const TEST_RIDE_KEY = 'mr-draft-test';
const MAX_HISTORY = 100;

export const DEFAULT_RECIPE = Object.freeze({
  version: 1,
  name: 'Hello Hill',
  author: 'you',
  grades: [
    { len: 150, grade: 0.08 },
    { len: 250, grade: 0.14 },
    { len: 200, grade: 0.10 },
    { len: 200, grade: 0.18 },
  ],
  turns: [
    { at: 150, len: 60, deg: 45, kind: 'berm', bank: 26 },
    { at: 450, len: 80, deg: -60, kind: 'berm', bank: 26 },
  ],
  jumps: [
    { at: 300, kind: 'table', height: 1.5, up: 6, table: 4, down: 6 },
    { at: 600, kind: 'roller', shape: 'hump', height: 1.0, up: 5, table: 0, down: 5 },
  ],
  widths: [{ from: 100, to: 800, half: 5.5, ease: 20 }],
  surfaces: [{ from: 0, to: 800, surface: 'piste' }],
});

const clone = obj => JSON.parse(JSON.stringify(obj));

function safeRead(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function safeWrite(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Compute start/end metres for each grade segment.
 * @param {object} recipe
 * @returns {Array<{ start: number, end: number }>}
 */
export function gradeSpans(recipe) {
  const out = [];
  let s = 0;
  for (const g of recipe.grades || []) {
    const len = Number.isInteger(g.len) && g.len > 0 ? g.len : 0;
    out.push({ start: s, end: s + len });
    s += len;
  }
  return out;
}

/**
 * Legal start metre and footprint length for a new piece dropped at `rawAt`.
 * Snaps to whole metres and clamps so the piece stays inside the course.
 */
export function piecePlacement(kind, rawAt, recipe) {
  const len = courseLength(recipe) || 100;
  const at0 = Math.round(Number(rawAt) || 0);
  const fit = span => Math.max(0, Math.min(Math.max(0, len - span), at0));
  if (kind === 'grade') return { at: len, span: 0 };
  if (kind.startsWith('turn-')) { const span = Math.min(50, len); return { at: fit(span), span }; }
  if (kind === 'jump-table') { const span = 16; return { at: fit(span), span }; }
  if (kind === 'jump-roller') { const span = 10; return { at: fit(span), span }; }
  if (kind === 'width' || kind === 'surface') {
    const span = Math.max(1, Math.min(len, Math.max(20, Math.min(100, Math.floor(len * 0.3)))));
    return { at: Math.max(0, Math.min(Math.max(0, len - span), at0 - Math.floor(span / 2))), span };
  }
  return { at: fit(0), span: 0 };
}

/** Current start metre and length of an existing piece, for drag and ghost previews. */
export function pieceExtent(kind, item) {
  if (!item) return null;
  if (kind === 'turns') return { at: item.at, span: item.len };
  if (kind === 'jumps') return { at: item.at, span: (Number(item.up) || 0) + (Number(item.table) || 0) + (Number(item.down) || 0) };
  if (kind === 'widths' || kind === 'surfaces') return { at: item.from, span: item.to - item.from };
  return null;
}

/**
 * Generate a clean starter recipe from length, steepness (positive = downhill), and number of turns.
 * @param {{ length: number, steepness: number, turns: number, name?: string }} opts
 */
export function generateQuickStart({ length, steepness, turns, name }) {
  const L = Math.max(LIMITS.MIN_COURSE_LENGTH, Math.min(LIMITS.MAX_COURSE_LENGTH, Math.round(length || 600)));
  const g = Math.max(0.02, Math.min(0.65, Number(steepness) || 0.14));
  const numTurns = Math.max(0, Math.min(12, Math.round(turns || 0)));

  const segCount = Math.max(3, Math.min(8, Math.round(L / 180)));
  const baseLen = Math.floor(L / segCount);
  const grades = [];
  let rem = L;
  for (let i = 0; i < segCount; i++) {
    const len = i === segCount - 1 ? rem : baseLen;
    rem -= len;
    const wave = i === 0 ? 0.7 : i === segCount - 1 ? 0.85 : 0.85 + (i % 2) * 0.35;
    grades.push({ len: Math.max(1, len), grade: Math.round(Math.min(LIMITS.MAX_GRADE, g * wave) * 100) / 100 });
  }

  const turnList = [];
  if (numTurns > 0) {
    const usable = Math.max(20, L - 80);
    const step = usable / numTurns;
    for (let i = 0; i < numTurns; i++) {
      const len = Math.max(20, Math.min(80, Math.round(step * 0.55)));
      const at = Math.min(L - len, Math.round(40 + i * step));
      const deg = (i % 2 === 0 ? 1 : -1) * Math.round(35 + (i % 3) * 15);
      turnList.push({ at, len, deg, kind: 'berm', bank: 26 });
    }
  }

  const jumps = [];
  if (L >= 200) {
    const at = Math.round(L * 0.4);
    if (at + 16 <= L) jumps.push({ at, kind: 'table', height: 1.4, up: 6, table: 4, down: 6 });
  }
  if (L >= 420) {
    const at = Math.round(L * 0.72);
    if (at + 10 <= L) jumps.push({ at, kind: 'roller', shape: 'hump', height: 1.0, up: 5, table: 0, down: 5 });
  }

  return {
    version: 1,
    name: (name && name.trim()) ? name.trim().slice(0, LIMITS.MAX_NAME) : 'Quick Start Line',
    author: 'you',
    grades,
    turns: turnList,
    jumps,
    widths: [{ from: Math.min(50, Math.floor(L / 4)), to: L, half: 5.5, ease: 20 }],
    surfaces: [{ from: 0, to: L, surface: 'hardpack' }],
  };
}

export function createStore() {
  let initial = clone(DEFAULT_RECIPE);
  const raw = safeRead(WORKING_DRAFT_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.grades) && parsed.grades.length > 0) {
        initial = {
          version: 1,
          name: typeof parsed.name === 'string' ? parsed.name : 'Untitled',
          author: typeof parsed.author === 'string' ? parsed.author : '',
          grades: parsed.grades,
          turns: Array.isArray(parsed.turns) ? parsed.turns : [],
          jumps: Array.isArray(parsed.jumps) ? parsed.jumps : [],
          widths: Array.isArray(parsed.widths) ? parsed.widths : [],
          surfaces: Array.isArray(parsed.surfaces) ? parsed.surfaces : [],
        };
      }
    } catch { /* fall back to default recipe */ }
  }

  let state = {
    recipe: initial,
    selection: { kind: 'grades', index: 0 },
    past: [],
    future: [],
    savedAt: null,
    storageOk: true,
    problems: validateRecipe(initial),
  };

  const listeners = new Set();
  const emit = () => {
    for (const fn of listeners) fn(state);
  };

  function persist(recipe) {
    const ok = safeWrite(WORKING_DRAFT_KEY, JSON.stringify(recipe));
    state.storageOk = ok;
    if (ok) state.savedAt = new Date();
  }

  function commit(nextRecipe, opts = {}) {
    const { pushHistory = true, selection } = opts;
    const past = pushHistory ? [...state.past.slice(-(MAX_HISTORY - 1)), state.recipe] : state.past;
    const future = pushHistory ? [] : state.future;
    state = {
      ...state,
      recipe: nextRecipe,
      past,
      future,
      selection: selection !== undefined ? selection : state.selection,
      problems: validateRecipe(nextRecipe),
    };
    persist(nextRecipe);
    emit();
  }

  function clampAt(at, spanLen, totalLen) {
    return Math.max(0, Math.min(Math.max(0, totalLen - spanLen), Math.round(at)));
  }

  return {
    getState: () => state,
    subscribe: fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    select: selection => {
      state = { ...state, selection };
      emit();
    },
    setMeta: (field, value) => {
      const next = clone(state.recipe);
      next[field] = value;
      commit(next);
    },
    /** Commit a recipe update; pass pushHistory=false during live drag previews. */
    updateRecipe: (mutator, opts = {}) => {
      const next = clone(state.recipe);
      mutator(next);
      commit(next, opts);
    },
    /** Commit only when validateRecipe passes. Used by drag handles so they stop at legal limits. */
    updateIfValid: (mutator, opts = {}) => {
      const next = clone(state.recipe);
      mutator(next);
      if (validateRecipe(next).length) return false;
      commit(next, opts);
      return true;
    },
    /** Snapshot current recipe onto undo stack before a drag gesture starts. */
    beginGesture: () => {
      state = { ...state, past: [...state.past.slice(-(MAX_HISTORY - 1)), clone(state.recipe)], future: [] };
    },
    undo: () => {
      if (!state.past.length) return;
      const prev = state.past[state.past.length - 1];
      state = {
        ...state,
        recipe: prev,
        past: state.past.slice(0, -1),
        future: [state.recipe, ...state.future.slice(0, MAX_HISTORY - 1)],
        problems: validateRecipe(prev),
      };
      persist(prev);
      emit();
    },
    redo: () => {
      if (!state.future.length) return;
      const next = state.future[0];
      state = {
        ...state,
        recipe: next,
        past: [...state.past.slice(-(MAX_HISTORY - 1)), state.recipe],
        future: state.future.slice(1),
        problems: validateRecipe(next),
      };
      persist(next);
      emit();
    },
    addPiece: kind => {
      const next = clone(state.recipe);
      const len = courseLength(next) || 100;
      let sel;
      if (kind === 'grade') {
        next.grades.push({ len: 100, grade: 0.12 });
        sel = { kind: 'grades', index: next.grades.length - 1 };
      } else if (kind === 'turn-flat' || kind === 'turn-berm' || kind === 'turn-off') {
        const turnKind = kind.slice(5);
        const tLen = Math.min(50, len);
        const last = next.turns[next.turns.length - 1];
        const at = clampAt(last ? last.at + last.len + 20 : Math.floor(len * 0.25), tLen, len);
        next.turns.push({
          at,
          len: tLen,
          deg: 45,
          kind: turnKind,
          bank: turnKind === 'off' ? 9 : turnKind === 'berm' ? 26 : 0,
        });
        sel = { kind: 'turns', index: next.turns.length - 1 };
      } else if (kind === 'jump-table') {
        const at = clampAt(Math.floor(len * 0.5), 16, len);
        next.jumps.push({ at, kind: 'table', height: 1.5, up: 6, table: 4, down: 6 });
        sel = { kind: 'jumps', index: next.jumps.length - 1 };
      } else if (kind === 'jump-roller') {
        const at = clampAt(Math.floor(len * 0.5), 10, len);
        next.jumps.push({ at, kind: 'roller', shape: 'hump', height: 1.0, up: 5, table: 0, down: 5 });
        sel = { kind: 'jumps', index: next.jumps.length - 1 };
      } else if (kind === 'width') {
        const from = Math.max(0, Math.min(len - 20, Math.floor(len * 0.2)));
        const to = Math.min(len, from + Math.max(20, Math.floor(len * 0.3)));
        next.widths.push({ from, to: Math.max(from + 1, to), half: 5.5, ease: 20 });
        sel = { kind: 'widths', index: next.widths.length - 1 };
      } else if (kind === 'surface') {
        const from = Math.max(0, Math.min(len - 20, Math.floor(len * 0.2)));
        const to = Math.min(len, from + Math.max(20, Math.floor(len * 0.3)));
        next.surfaces.push({ from, to: Math.max(from + 1, to), surface: 'dirt' });
        sel = { kind: 'surfaces', index: next.surfaces.length - 1 };
      }
      commit(next, { selection: sel });
    },
    /** Add a piece at a dropped metre along the track. Returns false when not legal. */
    addPieceAt: (kind, rawAt) => {
      const next = clone(state.recipe);
      const len = courseLength(next) || 100;
      let sel;
      if (kind === 'grade') {
        next.grades.push({ len: 100, grade: 0.12 });
        sel = { kind: 'grades', index: next.grades.length - 1 };
      } else {
        const { at, span } = piecePlacement(kind, rawAt, next);
        if (kind === 'turn-flat' || kind === 'turn-berm' || kind === 'turn-off') {
          const turnKind = kind.slice(5);
          next.turns.push({ at, len: Math.max(1, Math.min(span, len)), deg: 45, kind: turnKind, bank: turnKind === 'off' ? 9 : turnKind === 'berm' ? 26 : 0 });
          sel = { kind: 'turns', index: next.turns.length - 1 };
        } else if (kind === 'jump-table') {
          next.jumps.push({ at, kind: 'table', height: 1.5, up: 6, table: 4, down: 6 });
          sel = { kind: 'jumps', index: next.jumps.length - 1 };
        } else if (kind === 'jump-roller') {
          next.jumps.push({ at, kind: 'roller', shape: 'hump', height: 1.0, up: 5, table: 0, down: 5 });
          sel = { kind: 'jumps', index: next.jumps.length - 1 };
        } else if (kind === 'width') {
          next.widths.push({ from: at, to: at + span, half: 5.5, ease: 20 });
          sel = { kind: 'widths', index: next.widths.length - 1 };
        } else if (kind === 'surface') {
          next.surfaces.push({ from: at, to: at + span, surface: 'dirt' });
          sel = { kind: 'surfaces', index: next.surfaces.length - 1 };
        } else {
          return false;
        }
      }
      if (validateRecipe(next).length) return false;
      commit(next, { selection: sel });
      return true;
    },
    /** Move an existing piece along the track during a drag. Snaps to whole metres. */
    movePieceTo: (kind, index, rawAt) => {
      const next = clone(state.recipe);
      const item = next[kind]?.[index];
      if (!item) return false;
      const len = courseLength(next) || 0;
      const at = Math.round(Number(rawAt) || 0);
      if (kind === 'turns') item.at = Math.max(0, Math.min(Math.max(0, len - item.len), at));
      else if (kind === 'jumps') {
        const total = (Number(item.up) || 0) + (Number(item.table) || 0) + (Number(item.down) || 0);
        item.at = Math.max(0, Math.min(Math.max(0, len - total), at));
      } else if (kind === 'widths' || kind === 'surfaces') {
        const span = item.to - item.from;
        item.from = Math.max(0, Math.min(Math.max(0, len - span), at));
        item.to = item.from + span;
      } else return false;
      if (validateRecipe(next).length) return false;
      commit(next, { pushHistory: false });
      return true;
    },
    duplicatePiece: (kind, index) => {
      const next = clone(state.recipe);
      const arr = next[kind];
      if (!Array.isArray(arr) || !arr[index]) return;
      const copy = clone(arr[index]);
      const len = courseLength(next);
      if (kind === 'turns') copy.at = clampAt(copy.at + copy.len + 10, copy.len, len);
      else if (kind === 'jumps') copy.at = clampAt(copy.at + (copy.up + copy.table + copy.down) + 10, copy.up + copy.table + copy.down, len);
      arr.splice(index + 1, 0, copy);
      commit(next, { selection: { kind, index: index + 1 } });
    },
    deletePiece: (kind, index) => {
      const next = clone(state.recipe);
      const arr = next[kind];
      if (!Array.isArray(arr) || !arr[index]) return;
      if (kind === 'grades' && arr.length <= 1) return; // must keep at least 1 grade run
      arr.splice(index, 1);
      const nextIdx = Math.min(index, arr.length - 1);
      commit(next, { selection: nextIdx >= 0 ? { kind, index: nextIdx } : null });
    },
    moveGrade: (index, delta) => {
      const next = clone(state.recipe);
      const target = index + delta;
      if (target < 0 || target >= next.grades.length) return;
      const [item] = next.grades.splice(index, 1);
      next.grades.splice(target, 0, item);
      commit(next, { selection: { kind: 'grades', index: target } });
    },
    resetDefault: () => {
      commit(clone(DEFAULT_RECIPE), { selection: { kind: 'grades', index: 0 } });
    },
    applyQuickStart: opts => {
      commit(generateQuickStart(opts), { selection: { kind: 'grades', index: 0 } });
    },
    importJson: text => {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return { ok: false, problems: ['JSON could not be parsed.'] };
      }
      const problems = validateRecipe(parsed);
      if (problems.length) return { ok: false, problems };
      commit({
        version: 1,
        name: parsed.name,
        author: parsed.author ?? '',
        grades: parsed.grades,
        turns: parsed.turns ?? [],
        jumps: parsed.jumps ?? [],
        widths: parsed.widths ?? [],
        surfaces: parsed.surfaces ?? [],
      }, { selection: { kind: 'grades', index: 0 } });
      return { ok: true, problems: [] };
    },
    exportJson: () => JSON.stringify(state.recipe, null, 2),
    writeTestRideDraft: () => {
      const problems = validateRecipe(state.recipe);
      if (problems.length) return { ok: false, problems };
      const ok = safeWrite(TEST_RIDE_KEY, JSON.stringify(state.recipe));
      return ok ? { ok: true, key: TEST_RIDE_KEY } : { ok: false, problems: ['Could not write draft to localStorage.'] };
    },
  };
}
