// Converts a validated v1 level recipe into engine CourseData and a generic DemData terrain.
// Plain ESM, zero dependencies: shared between /game/custom and the editor preview.
// Ported from the embedded White Ridge II source and GroundSkillsPage terrain shape.

const smoothstep = (a, b, x) => {
  if (b === a) return x >= b ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const gentleNoise = (x, z) =>
  Math.sin(x * 0.011 + 1.3) * Math.cos(z * 0.009 - 0.7) +
  0.5 * Math.sin(x * 0.027 - z * 0.019 + 2.1) +
  0.25 * Math.cos(x * 0.061 + z * 0.047);

/**
 * Build CourseData from a validated v1 recipe.
 * Grade convention: positive grade goes downhill (h[i+1] = h[i] - grade[i]).
 * @param {object} recipe
 * @param {{ finishElevation?: number }} [options]
 */
export function buildCourse(recipe, options = {}) {
  const finishElevation = Number.isFinite(options.finishElevation) ? options.finishElevation : 100;

  // 1. Expand grade runs to per-metre arrays.
  const rawGrade = [];
  const sharp = [];
  for (const seg of recipe.grades) {
    const isSharp = seg.sharp === true;
    for (let i = 0; i < seg.len; i++) {
      rawGrade.push(seg.grade);
      sharp.push(isSharp);
    }
  }
  const length = rawGrade.length;
  const n = length + 1;

  // Ease non-sharp metres into neighbours so crest/compression transitions ride smoothly.
  const grade = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    if (sharp[i]) {
      grade[i] = rawGrade[i];
      continue;
    }
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - 4); j <= Math.min(length - 1, i + 4); j++) {
      if (sharp[j]) continue;
      sum += rawGrade[j];
      count++;
    }
    grade[i] = count > 0 ? sum / count : rawGrade[i];
  }

  // 2. Integrate heights (positive grade = downhill).
  const hRaw = new Array(n);
  hRaw[0] = 0;
  for (let i = 0; i < length; i++) hRaw[i + 1] = hRaw[i] - grade[i];
  const minH = Math.min(...hRaw);
  const shift = finishElevation - Math.min(hRaw[length], minH);
  const h = hRaw.map(v => v + shift);

  // 3. Turn heading integration + smoothing (matches White Ridge II).
  const turns = [...(recipe.turns ?? [])].sort((a, b) => a.at - b.at);
  const rawHead = new Float64Array(n);
  let theta = 0;
  let ti = 0;
  for (let i = 0; i < n; i++) {
    while (ti < turns.length && i >= turns[ti].at + turns[ti].len) {
      theta += (turns[ti].deg * Math.PI) / 180;
      ti++;
    }
    const t = turns[ti];
    rawHead[i] = t && i >= t.at
      ? theta + ((t.deg * (i - t.at + 0.5)) / t.len) * (Math.PI / 180)
      : theta;
  }

  const head = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++) {
      sum += rawHead[j];
      count++;
    }
    head[i] = sum / count;
  }

  const x = [0];
  const z = [0];
  for (let i = 1; i < n; i++) {
    const a = (head[i - 1] + head[i]) / 2;
    x.push(x[i - 1] + Math.sin(a));
    z.push(z[i - 1] + Math.cos(a));
  }

  // 4. Banking per metre (degrees; Track converts to radians).
  const bank = new Float64Array(n);
  for (const t of turns) {
    if (t.kind === 'flat') continue;
    const bankDeg = Number.isFinite(t.bank) ? t.bank : (t.kind === 'off' ? 9 : 26);
    const sign = Math.sign(t.deg) * (t.kind === 'off' ? -1 : 1);
    const start = Math.max(0, t.at - 8);
    const end = Math.min(n - 1, t.at + t.len + 8);
    for (let i = start; i <= end; i++) {
      if (t.kind === 'off') {
        const w = Math.min(smoothstep(t.at - 8, t.at + 6, i), 1 - smoothstep(t.at + t.len - 6, t.at + t.len + 8, i));
        bank[i] = sign * bankDeg * w;
        continue;
      }
      const a = Math.max(0, i - 3);
      const b = Math.min(n - 1, i + 3);
      const rate = b > a ? Math.abs(head[b] - head[a]) / (b - a) : 0;
      bank[i] = sign * bankDeg * smoothstep(0.008, 0.035, rate);
    }
  }

  // 5. Features.
  const jumps = (recipe.jumps ?? [])
    .map(j => ({
      s: j.at,
      kind: j.kind,
      ...(j.shape ? { shape: j.shape } : {}),
      height: j.height,
      up: j.up,
      table: j.table,
      down: j.down,
      ...(j.lane ? { lane: [j.lane[0], j.lane[1]] } : {}),
    }))
    .sort((a, b) => a.s - b.s);

  const widths = (recipe.widths ?? [])
    .map(w => ({ from: w.from, to: w.to, half: w.half, ease: w.ease }))
    .sort((a, b) => a.from - b.from);

  // Recipe uses `surface`; the engine's Track class reads `kind`.
  const surfaces = (recipe.surfaces ?? [])
    .map(s => ({ from: s.from, to: s.to, kind: s.surface }))
    .sort((a, b) => a.from - b.from);

  return {
    name: recipe.name,
    park: recipe.author ? `Community · ${recipe.author}` : 'Community Map',
    trailId: '',
    length,
    topElevation: h[0],
    x,
    z,
    h,
    bank: Array.from(bank),
    t: x.map((_, i) => i / 12),
    splits: [],
    jumps,
    widths,
    narrows: [],
    surfaces,
    surface: surfaces[0]?.kind ?? 'hardpack',
    pipes: [],
    obstacles: [],
    stairs: [],
    scenery: {
      nets: [-10, -10],
      pineForest: [-10, -10],
      broadleafForest: [-10, -10],
      cabin: 20,
      planks: Math.max(0, length - 9),
      signs: [],
    },
  };
}

/**
 * Build a generic DemData heightmap around a CourseData line.
 * Fine grid heights are decimetres (m * 10); outer ring heights are metres.
 * No lake or village — just clean padded ground that rises gently at the edges.
 * @param {object} track
 */
export function buildGenericTerrain(track) {
  const cell = 8;
  const pad = 220;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < track.x.length; i++) {
    if (track.x[i] < minX) minX = track.x[i];
    if (track.x[i] > maxX) maxX = track.x[i];
    if (track.z[i] < minZ) minZ = track.z[i];
    if (track.z[i] > maxZ) maxZ = track.z[i];
  }
  minX = Math.floor((minX - pad) / cell) * cell;
  maxX = Math.ceil((maxX + pad) / cell) * cell;
  minZ = Math.floor((minZ - pad) / cell) * cell;
  maxZ = Math.ceil((maxZ + pad) / cell) * cell;

  const nx = (maxX - minX) / cell + 1;
  const nz = (maxZ - minZ) / cell + 1;

  // Subsample the line every 4 m for fast height lookups.
  const sx = [];
  const sz = [];
  const sh = [];
  for (let i = 0; i < track.x.length; i += 4) {
    sx.push(track.x[i]);
    sz.push(track.z[i]);
    sh.push(track.h[i]);
  }
  const last = track.x.length - 1;
  if (last % 4 !== 0) {
    sx.push(track.x[last]);
    sz.push(track.z[last]);
    sh.push(track.h[last]);
  }

  const nearestHeight = (px, pz) => {
    let bestD2 = Infinity;
    let bestH = sh[0];
    for (let k = 0; k < sx.length; k++) {
      const dx = px - sx[k];
      const dz = pz - sz[k];
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestH = sh[k];
      }
    }
    return { dist: Math.sqrt(bestD2), h: bestH };
  };

  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);

  const h = new Array(nx * nz);
  const forest = new Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const px = minX + i * cell;
      const pz = minZ + j * cell;
      const near = nearestHeight(px, pz);
      const offLine = smoothstep(22, 95, near.dist);
      const edge = Math.hypot((px - cx) / spanX, (pz - cz) / spanZ) * 2;
      const hills = gentleNoise(px, pz) * 5 + 24 * smoothstep(0.75, 1.6, edge) ** 1.4;
      const y = near.h + hills * offLine;
      const idx = j * nx + i;
      h[idx] = Math.round(y * 10);
      const treeNoise = gentleNoise(px * 2.3 + 400, pz * 2.3 - 250);
      forest[idx] = Math.round(9 * smoothstep(0.4, 1.1, treeNoise) * smoothstep(32, 65, near.dist));
    }
  }

  // Coarse 40 m outer ring in metres (matches GroundSkillsPage & White Ridge II).
  const outerCell = 40;
  const outerN = Math.ceil((Math.max(spanX, spanZ) + 2400) / outerCell);
  const ox = Math.round(cx - (outerN * outerCell) / 2);
  const oz = Math.round(cz - (outerN * outerCell) / 2);
  const outerH = new Array(outerN * outerN);
  for (let j = 0; j < outerN; j++) {
    for (let i = 0; i < outerN; i++) {
      const px = ox + i * outerCell;
      const pz = oz + j * outerCell;
      const near = nearestHeight(px, pz);
      const out = Math.max(minX - px, px - maxX, minZ - pz, pz - maxZ, 0);
      const rim = 0.14 * Math.max(0, out - 120) + (gentleNoise(px * 0.5, pz * 0.5) + 1) * 16 * smoothstep(60, 460, out);
      outerH[j * outerN + i] = Math.round(near.h + gentleNoise(px, pz) * 5 + rim);
    }
  }

  return {
    originX: minX,
    originZ: minZ,
    cell,
    nx,
    nz,
    h,
    forest,
    outer: {
      originX: ox,
      originZ: oz,
      cell: outerCell,
      n: outerN,
      h: outerH,
    },
  };
}
