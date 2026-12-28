// Ground shaping helpers.
// The elevation profile is edited as per-metre heights, then turned back into
// legal grade segments (length, grade, sharp) for the level recipe.
import { LIMITS } from '@recipe';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const round3 = v => Math.round(v * 1000) / 1000;

/**
 * Compress per-metre grades into runs with no more than `tol` grade change inside a run.
 * @param {number[]} grades
 * @param {number} tol
 */
function runLengthEncode(grades, tol) {
  const runs = [];
  let cur = null; // { len, sum, grade }
  for (const g of grades) {
    if (cur && Math.abs(g - cur.grade) <= tol && cur.len < LIMITS.MAX_GRADE_LEN) {
      cur.len += 1;
      cur.sum += g;
      cur.grade = round3(cur.sum / cur.len);
    } else {
      cur = { len: 1, sum: g, grade: round3(g) };
      runs.push(cur);
    }
  }
  return runs.map(r => ({ len: r.len, grade: r.grade }));
}

/**
 * Turn absolute heights (metres, one value per metre, length L + 1) into recipe grades.
 * Grade convention: positive grade = downhill, so grade[i] = heights[i] - heights[i + 1].
 * The run count is kept inside the recipe limit, and long runs are split at the max length.
 * @param {number[]} heights
 * @returns {Array<{ len: number, grade: number, sharp: boolean }>}
 */
export function heightsToGrades(heights) {
  const L = heights.length - 1;
  if (L < 1) return [];
  const perMetre = new Array(L);
  for (let i = 0; i < L; i++) {
    let v = heights[i] - heights[i + 1];
    if (!Number.isFinite(v)) v = 0;
    perMetre[i] = round3(clamp(v, LIMITS.MIN_GRADE, LIMITS.MAX_GRADE));
  }

  // Leave room for the splits below (a 5000 m course can split into at most 4 extra runs).
  const budget = Math.max(1, LIMITS.MAX_GRADES - 8);
  let runs = null;
  for (const tol of [0.002, 0.005, 0.01, 0.02, 0.04, 0.08]) {
    runs = runLengthEncode(perMetre, tol);
    if (runs.length <= budget) break;
  }

  // Still too many runs: merge the closest neighbours one at a time.
  while (runs.length > budget) {
    let bi = -1;
    let best = Infinity;
    for (let i = 0; i < runs.length - 1; i++) {
      const a = runs[i];
      const b = runs[i + 1];
      if (a.len + b.len > LIMITS.MAX_GRADE_LEN * 2) continue;
      const d = Math.abs(a.grade - b.grade);
      if (d < best) { best = d; bi = i; }
    }
    if (bi < 0) break;
    const a = runs[bi];
    const b = runs[bi + 1];
    const len = a.len + b.len;
    const grade = round3((a.grade * a.len + b.grade * b.len) / len);
    runs.splice(bi, 2, { len, grade: clamp(grade, LIMITS.MIN_GRADE, LIMITS.MAX_GRADE) });
  }

  const out = [];
  for (const r of runs) {
    let len = r.len;
    while (len > LIMITS.MAX_GRADE_LEN) {
      out.push({ len: LIMITS.MAX_GRADE_LEN, grade: r.grade, sharp: true });
      len -= LIMITS.MAX_GRADE_LEN;
    }
    if (len > 0) out.push({ len, grade: r.grade, sharp: true });
  }
  return out;
}

/** Height at a fractional metre along a per-metre height array. */
export function heightAt(heights, s) {
  const L = heights.length - 1;
  if (L < 0) return 0;
  const x = clamp(s, 0, L);
  const i0 = Math.floor(x);
  const i1 = Math.min(L, i0 + 1);
  const f = x - i0;
  return heights[i0] + (heights[i1] - heights[i0]) * f;
}

const smoothstep = (a, b, x) => {
  if (b === a) return x >= b ? 1 : 0;
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Apply one brush dab to a per-metre height array (edits the array in place).
 * @param {number[]} H working heights
 * @param {number} s centre metre
 * @param {'raise'|'lower'|'smooth'|'flatten'} mode
 * @param {{ radius: number, strength: number, dt: number, targetH?: number|null, snap?: boolean }} opts
 */
export function applyDab(H, s, mode, { radius, strength, dt, targetH = null, snap = false }) {
  const L = H.length - 1;
  const r = Math.max(2, radius);
  const lo = Math.max(0, Math.floor(s - r));
  const hi = Math.min(L, Math.ceil(s + r));
  if (hi < lo) return;
  const falloff = t => {
    const k = 1 - t * t;
    return k * k;
  };

  if (mode === 'smooth') {
    const src = H.slice();
    const k = Math.min(1, 9 * dt);
    for (let i = lo; i <= hi; i++) {
      const t = Math.abs(i - s) / r;
      if (t >= 1) continue;
      const a = Math.max(0, i - 3);
      const b = Math.min(L, i + 3);
      let sum = 0;
      for (let j = a; j <= b; j++) sum += src[j];
      const avg = sum / (b - a + 1);
      H[i] = src[i] + (avg - src[i]) * Math.min(1, falloff(t) * k);
    }
    return;
  }

  if (mode === 'flatten') {
    const target = Number.isFinite(targetH) ? targetH : heightAt(H, s);
    const k = Math.min(1, 7 * dt);
    for (let i = lo; i <= hi; i++) {
      const t = Math.abs(i - s) / r;
      if (t >= 1) continue;
      H[i] += (target - H[i]) * Math.min(1, falloff(t) * k);
    }
    return;
  }

  const sign = mode === 'lower' ? -1 : 1;
  const delta = sign * strength * dt;
  for (let i = lo; i <= hi; i++) {
    const t = Math.abs(i - s) / r;
    if (t >= 1) continue;
    let v = H[i] + delta * falloff(t);
    if (snap) v = Math.round(v * 2) / 2;
    H[i] = v;
  }
}

/**
 * Stamp a ready-made shape onto a copy of the heights.
 * @param {number[]} heights base heights
 * @param {'stamp-roller'|'stamp-whoops'|'stamp-tabletop'|'stamp-stepup'|'stamp-drop'} mode
 * @param {number} s centre metre
 * @param {number} size half length in metres
 * @returns {number[]} new heights
 */
export function stampHeights(heights, mode, s, size) {
  const L = heights.length - 1;
  const out = heights.slice();
  const r = Math.max(4, Math.min(100, size));
  const lo = Math.max(0, Math.floor(s - r));
  const hi = Math.min(L, Math.ceil(s + r));

  if (mode === 'stamp-roller') {
    const h = clamp(r * 0.07, 0.4, 2);
    for (let i = lo; i <= hi; i++) {
      const t = Math.abs(i - s) / r;
      if (t >= 1) continue;
      out[i] += h * 0.5 * (1 + Math.cos(Math.PI * t));
    }
  } else if (mode === 'stamp-whoops') {
    const h = clamp(r * 0.045, 0.25, 1.2);
    for (let i = lo; i <= hi; i++) {
      const t = (i - (s - r)) / (2 * r);
      if (t <= 0 || t >= 1) continue;
      const wave = Math.sin(Math.PI * 4 * t);
      out[i] += h * wave * wave;
    }
  } else if (mode === 'stamp-tabletop') {
    const h = clamp(r * 0.06, 0.4, 1.8);
    for (let i = lo; i <= hi; i++) {
      const t = (i - (s - r)) / (2 * r);
      if (t <= 0 || t >= 1) continue;
      let up;
      if (t < 0.35) up = smoothstep(0, 0.35, t);
      else if (t < 0.6) up = 1;
      else up = 1 - smoothstep(0.6, 1, t);
      out[i] += h * up;
    }
  } else if (mode === 'stamp-stepup') {
    const h = clamp(r * 0.06, 0.4, 1.8);
    for (let i = Math.max(0, Math.floor(s - r)); i <= L; i++) {
      const t = i <= s ? smoothstep(s - r, s, i) : 1;
      out[i] += h * t;
    }
  } else if (mode === 'stamp-drop') {
    const h = clamp(r * 0.06, 0.4, 1.8);
    for (let i = Math.max(0, Math.ceil(s)); i <= L; i++) {
      out[i] -= h * smoothstep(s, s + r, i);
    }
  }
  return out;
}
