// Shared level recipe validator and canonicaliser (v1).
// Plain ESM, zero dependencies: used by the editor, the Worker, and the game.
// Grade convention: positive grade = downhill (h[i+1] = h[i] - grade[i]).

export const SURFACES = Object.freeze([
  'dirt', 'hardpack', 'rock', 'asphalt', 'concrete', 'cobble', 'piste', 'powder', 'crud', 'foam',
]);

export const TURN_KINDS = Object.freeze(['flat', 'berm', 'off']);
export const JUMP_KINDS = Object.freeze(['table', 'roller']);

export const LIMITS = Object.freeze({
  VERSION: 1,
  MIN_NAME: 1,
  MAX_NAME: 40,
  MAX_AUTHOR: 24,
  MIN_COURSE_LENGTH: 50,
  MAX_COURSE_LENGTH: 5000,
  MIN_GRADES: 1,
  MAX_GRADES: 200,
  MIN_GRADE_LEN: 1,
  MAX_GRADE_LEN: 1000,
  MIN_GRADE: -1,
  MAX_GRADE: 1,
  MAX_TURNS: 100,
  MIN_TURN_LEN: 5,
  MAX_TURN_LEN: 300,
  MIN_TURN_DEG: -180,
  MAX_TURN_DEG: 180,
  MIN_BANK: 0,
  MAX_BANK: 45,
  MAX_JUMPS: 150,
  MAX_SHAPE: 24,
  MIN_JUMP_HEIGHT: 0,
  MAX_JUMP_HEIGHT: 8,
  MIN_JUMP_SEG: 0,
  MAX_JUMP_SEG: 40,
  MIN_LANE: -20,
  MAX_LANE: 20,
  MAX_WIDTHS: 50,
  MIN_HALF_WIDTH: 2,
  MAX_HALF_WIDTH: 20,
  MIN_EASE: 0,
  MAX_EASE: 100,
  MAX_SURFACES: 50,
});

const SURFACE_SET = new Set(SURFACES);
const TURN_KIND_SET = new Set(TURN_KINDS);
const JUMP_KIND_SET = new Set(JUMP_KINDS);

const ROOT_KEYS = new Set(['version', 'name', 'author', 'grades', 'turns', 'jumps', 'widths', 'surfaces']);
const GRADE_KEYS = new Set(['len', 'grade', 'sharp']);
const TURN_KEYS = new Set(['at', 'len', 'deg', 'kind', 'bank']);
const JUMP_KEYS = new Set(['at', 'kind', 'shape', 'height', 'up', 'table', 'down', 'lane']);
const WIDTH_KEYS = new Set(['from', 'to', 'half', 'ease']);
const SURFACE_KEYS = new Set(['from', 'to', 'surface']);

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNum = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isIntIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function checkExtraKeys(obj, allowed, path, problems) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) problems.push(`${path}: unexpected field "${key}"`);
  }
}

/**
 * Total course length in metres from the recipe's grade runs.
 * @param {any} recipe
 * @returns {number}
 */
export function courseLength(recipe) {
  if (!isPlainObject(recipe) || !Array.isArray(recipe.grades)) return 0;
  let total = 0;
  for (const g of recipe.grades) {
    if (isPlainObject(g) && Number.isInteger(g.len) && g.len > 0) total += g.len;
  }
  return total;
}

/**
 * Validate a level recipe against shared/level.schema.json and cross-field rules.
 * Returns an empty array when valid, otherwise a list of human-readable problem strings.
 * @param {any} recipe
 * @returns {string[]}
 */
export function validateRecipe(recipe) {
  const problems = [];
  if (!isPlainObject(recipe)) return ['recipe must be an object'];
  checkExtraKeys(recipe, ROOT_KEYS, 'recipe', problems);

  if (recipe.version !== LIMITS.VERSION) {
    problems.push(`version must be ${LIMITS.VERSION}`);
  }
  if (typeof recipe.name !== 'string' || recipe.name.length < LIMITS.MIN_NAME || recipe.name.length > LIMITS.MAX_NAME) {
    problems.push(`name must be a string of ${LIMITS.MIN_NAME}..${LIMITS.MAX_NAME} characters`);
  }
  if (recipe.author !== undefined && (typeof recipe.author !== 'string' || recipe.author.length > LIMITS.MAX_AUTHOR)) {
    problems.push(`author must be a string of at most ${LIMITS.MAX_AUTHOR} characters`);
  }

  let length = 0;
  if (!Array.isArray(recipe.grades) || recipe.grades.length < LIMITS.MIN_GRADES || recipe.grades.length > LIMITS.MAX_GRADES) {
    problems.push(`grades must be an array of ${LIMITS.MIN_GRADES}..${LIMITS.MAX_GRADES} items`);
  } else {
    recipe.grades.forEach((g, i) => {
      const p = `grades[${i}]`;
      if (!isPlainObject(g)) { problems.push(`${p}: must be an object`); return; }
      checkExtraKeys(g, GRADE_KEYS, p, problems);
      if (!isIntIn(g.len, LIMITS.MIN_GRADE_LEN, LIMITS.MAX_GRADE_LEN)) {
        problems.push(`${p}.len: must be an integer ${LIMITS.MIN_GRADE_LEN}..${LIMITS.MAX_GRADE_LEN}`);
      } else {
        length += g.len;
      }
      if (!isFiniteNum(g.grade, LIMITS.MIN_GRADE, LIMITS.MAX_GRADE)) {
        problems.push(`${p}.grade: must be a finite number ${LIMITS.MIN_GRADE}..${LIMITS.MAX_GRADE}`);
      }
      if (g.sharp !== undefined && typeof g.sharp !== 'boolean') {
        problems.push(`${p}.sharp: must be a boolean`);
      }
    });
    if (length < LIMITS.MIN_COURSE_LENGTH || length > LIMITS.MAX_COURSE_LENGTH) {
      problems.push(`total course length (${length} m) must be ${LIMITS.MIN_COURSE_LENGTH}..${LIMITS.MAX_COURSE_LENGTH} m`);
    }
  }

  if (recipe.turns !== undefined) {
    if (!Array.isArray(recipe.turns) || recipe.turns.length > LIMITS.MAX_TURNS) {
      problems.push(`turns must be an array of at most ${LIMITS.MAX_TURNS} items`);
    } else {
      recipe.turns.forEach((t, i) => {
        const p = `turns[${i}]`;
        if (!isPlainObject(t)) { problems.push(`${p}: must be an object`); return; }
        checkExtraKeys(t, TURN_KEYS, p, problems);
        if (!isIntIn(t.at, 0, LIMITS.MAX_COURSE_LENGTH)) problems.push(`${p}.at: must be a non-negative integer`);
        if (!isIntIn(t.len, LIMITS.MIN_TURN_LEN, LIMITS.MAX_TURN_LEN)) {
          problems.push(`${p}.len: must be an integer ${LIMITS.MIN_TURN_LEN}..${LIMITS.MAX_TURN_LEN}`);
        }
        if (!isFiniteNum(t.deg, LIMITS.MIN_TURN_DEG, LIMITS.MAX_TURN_DEG)) {
          problems.push(`${p}.deg: must be a finite number ${LIMITS.MIN_TURN_DEG}..${LIMITS.MAX_TURN_DEG}`);
        }
        if (!TURN_KIND_SET.has(t.kind)) problems.push(`${p}.kind: must be one of ${TURN_KINDS.join(', ')}`);
        if (t.bank !== undefined && !isFiniteNum(t.bank, LIMITS.MIN_BANK, LIMITS.MAX_BANK)) {
          problems.push(`${p}.bank: must be a finite number ${LIMITS.MIN_BANK}..${LIMITS.MAX_BANK}`);
        }
        if (length > 0 && Number.isInteger(t.at) && Number.isInteger(t.len) && t.at + t.len > length) {
          problems.push(`${p}: ends at ${t.at + t.len} m, past course length ${length} m`);
        }
      });
    }
  }

  if (recipe.jumps !== undefined) {
    if (!Array.isArray(recipe.jumps) || recipe.jumps.length > LIMITS.MAX_JUMPS) {
      problems.push(`jumps must be an array of at most ${LIMITS.MAX_JUMPS} items`);
    } else {
      recipe.jumps.forEach((j, i) => {
        const p = `jumps[${i}]`;
        if (!isPlainObject(j)) { problems.push(`${p}: must be an object`); return; }
        checkExtraKeys(j, JUMP_KEYS, p, problems);
        if (!isIntIn(j.at, 0, LIMITS.MAX_COURSE_LENGTH)) problems.push(`${p}.at: must be a non-negative integer`);
        if (!JUMP_KIND_SET.has(j.kind)) problems.push(`${p}.kind: must be one of ${JUMP_KINDS.join(', ')}`);
        if (j.shape !== undefined && (typeof j.shape !== 'string' || j.shape.length > LIMITS.MAX_SHAPE)) {
          problems.push(`${p}.shape: must be a string of at most ${LIMITS.MAX_SHAPE} characters`);
        }
        if (!isFiniteNum(j.height, LIMITS.MIN_JUMP_HEIGHT, LIMITS.MAX_JUMP_HEIGHT)) {
          problems.push(`${p}.height: must be a finite number ${LIMITS.MIN_JUMP_HEIGHT}..${LIMITS.MAX_JUMP_HEIGHT}`);
        }
        for (const seg of ['up', 'table', 'down']) {
          if (!isFiniteNum(j[seg], LIMITS.MIN_JUMP_SEG, LIMITS.MAX_JUMP_SEG)) {
            problems.push(`${p}.${seg}: must be a finite number ${LIMITS.MIN_JUMP_SEG}..${LIMITS.MAX_JUMP_SEG}`);
          }
        }
        if (j.lane !== undefined && j.lane !== null) {
          if (!Array.isArray(j.lane) || j.lane.length !== 2
            || !isFiniteNum(j.lane[0], LIMITS.MIN_LANE, LIMITS.MAX_LANE)
            || !isFiniteNum(j.lane[1], LIMITS.MIN_LANE, LIMITS.MAX_LANE)
            || !(j.lane[0] < j.lane[1])) {
            problems.push(`${p}.lane: must be [min, max] within ${LIMITS.MIN_LANE}..${LIMITS.MAX_LANE} with min < max`);
          }
        }
        if (length > 0 && Number.isInteger(j.at)
          && isFiniteNum(j.up, 0, LIMITS.MAX_JUMP_SEG)
          && isFiniteNum(j.table, 0, LIMITS.MAX_JUMP_SEG)
          && isFiniteNum(j.down, 0, LIMITS.MAX_JUMP_SEG)
          && j.at + j.up + j.table + j.down > length) {
          problems.push(`${p}: ends past course length ${length} m`);
        }
      });
    }
  }

  if (recipe.widths !== undefined) {
    if (!Array.isArray(recipe.widths) || recipe.widths.length > LIMITS.MAX_WIDTHS) {
      problems.push(`widths must be an array of at most ${LIMITS.MAX_WIDTHS} items`);
    } else {
      recipe.widths.forEach((w, i) => {
        const p = `widths[${i}]`;
        if (!isPlainObject(w)) { problems.push(`${p}: must be an object`); return; }
        checkExtraKeys(w, WIDTH_KEYS, p, problems);
        if (!isIntIn(w.from, 0, LIMITS.MAX_COURSE_LENGTH)) problems.push(`${p}.from: must be a non-negative integer`);
        if (!isIntIn(w.to, 1, LIMITS.MAX_COURSE_LENGTH)) problems.push(`${p}.to: must be an integer >= 1`);
        if (Number.isInteger(w.from) && Number.isInteger(w.to) && w.from >= w.to) {
          problems.push(`${p}: from must be less than to`);
        }
        if (length > 0 && Number.isInteger(w.to) && w.to > length) {
          problems.push(`${p}.to: exceeds course length ${length} m`);
        }
        if (!isFiniteNum(w.half, LIMITS.MIN_HALF_WIDTH, LIMITS.MAX_HALF_WIDTH)) {
          problems.push(`${p}.half: must be a finite number ${LIMITS.MIN_HALF_WIDTH}..${LIMITS.MAX_HALF_WIDTH}`);
        }
        if (!isFiniteNum(w.ease, LIMITS.MIN_EASE, LIMITS.MAX_EASE)) {
          problems.push(`${p}.ease: must be a finite number ${LIMITS.MIN_EASE}..${LIMITS.MAX_EASE}`);
        }
      });
    }
  }

  if (recipe.surfaces !== undefined) {
    if (!Array.isArray(recipe.surfaces) || recipe.surfaces.length > LIMITS.MAX_SURFACES) {
      problems.push(`surfaces must be an array of at most ${LIMITS.MAX_SURFACES} items`);
    } else {
      recipe.surfaces.forEach((s, i) => {
        const p = `surfaces[${i}]`;
        if (!isPlainObject(s)) { problems.push(`${p}: must be an object`); return; }
        checkExtraKeys(s, SURFACE_KEYS, p, problems);
        if (!isIntIn(s.from, 0, LIMITS.MAX_COURSE_LENGTH)) problems.push(`${p}.from: must be a non-negative integer`);
        if (!isIntIn(s.to, 1, LIMITS.MAX_COURSE_LENGTH)) problems.push(`${p}.to: must be an integer >= 1`);
        if (Number.isInteger(s.from) && Number.isInteger(s.to) && s.from >= s.to) {
          problems.push(`${p}: from must be less than to`);
        }
        if (length > 0 && Number.isInteger(s.to) && s.to > length) {
          problems.push(`${p}.to: exceeds course length ${length} m`);
        }
        if (!SURFACE_SET.has(s.surface)) {
          problems.push(`${p}.surface: must be one of ${SURFACES.join(', ')}`);
        }
      });
    }
  }

  return problems;
}

const cleanNum = n => (Object.is(n, -0) ? 0 : n);

/**
 * Produce a stable canonical JSON string for a valid recipe: fixed key order,
 * only known fields, defaults filled. Used by the Worker to mint content-addressed IDs.
 * @param {any} recipe
 * @returns {string}
 */
export function canonicalize(recipe) {
  const grades = (recipe.grades || []).map(g => ({
    len: g.len,
    grade: cleanNum(g.grade),
    sharp: g.sharp === true,
  }));

  const turns = (recipe.turns || [])
    .map(t => ({
      at: t.at,
      len: t.len,
      deg: cleanNum(t.deg),
      kind: t.kind,
      bank: cleanNum(t.bank !== undefined ? t.bank : t.kind === 'off' ? 9 : t.kind === 'berm' ? 26 : 0),
    }))
    .sort((a, b) => a.at - b.at || a.len - b.len || a.deg - b.deg);

  const jumps = (recipe.jumps || [])
    .map(j => ({
      at: j.at,
      kind: j.kind,
      shape: j.shape ?? '',
      height: cleanNum(j.height),
      up: cleanNum(j.up),
      table: cleanNum(j.table),
      down: cleanNum(j.down),
      lane: j.lane ? [cleanNum(j.lane[0]), cleanNum(j.lane[1])] : null,
    }))
    .sort((a, b) => a.at - b.at || a.height - b.height || a.up - b.up);

  const widths = (recipe.widths || [])
    .map(w => ({
      from: w.from,
      to: w.to,
      half: cleanNum(w.half),
      ease: cleanNum(w.ease),
    }))
    .sort((a, b) => a.from - b.from || a.to - b.to || a.half - b.half);

  const surfaces = (recipe.surfaces || [])
    .map(s => ({
      from: s.from,
      to: s.to,
      surface: s.surface,
    }))
    .sort((a, b) => a.from - b.from || a.to - b.to);

  return JSON.stringify({
    version: LIMITS.VERSION,
    name: recipe.name,
    author: recipe.author ?? '',
    grades,
    turns,
    jumps,
    widths,
    surfaces,
  });
}