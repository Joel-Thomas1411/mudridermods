// Builds the 3D prop models in site/game/props/ as .glb files.
// Run: node scripts/make-props.mjs
// The shapes, colours and noise follow the official game builders in
// site/game/assets/ScoredFinish-*.js (buildTrees, buildCover, buildProps and
// the kicker builder), so the editor Models sidebar shows the same models.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../editor/node_modules/three/build/three.module.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'site', 'game', 'props');
fs.mkdirSync(outDir, { recursive: true });

const pad4 = n => (n + 3) & ~3;

/**
 * @param {{ name: string, parts: Array<{ geometry: THREE.BufferGeometry, color?: number, roughness?: number, vertexColors?: boolean }> }} model
 */
function toGlb(model) {
  const chunks = [];
  let offset = 0;
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const primitives = [];

  function addBufferView(array, target) {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    const start = pad4(offset);
    if (start > offset) chunks.push(Buffer.alloc(start - offset));
    offset = start;
    chunks.push(bytes);
    offset += bytes.length;
    bufferViews.push({ buffer: 0, byteOffset: start, byteLength: bytes.length, ...(target ? { target } : {}) });
    return bufferViews.length - 1;
  }

  for (let i = 0; i < model.parts.length; i++) {
    const part = model.parts[i];
    const geo = part.geometry;
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const positions = new Float32Array(pos.count * 3);
    const normals = new Float32Array(nor.count * 3);
    positions.set(pos.array.subarray(0, pos.count * 3));
    normals.set(nor.array.subarray(0, nor.count * 3));
    const hasColor = part.vertexColors && geo.attributes.color;
    let colors = null;
    if (hasColor) {
      const col = geo.attributes.color;
      colors = new Float32Array(pos.count * 3);
      colors.set(col.array.subarray(0, pos.count * 3));
    }
    let indices;
    if (geo.index) {
      indices = new Uint32Array(geo.index.count);
      for (let k = 0; k < geo.index.count; k++) indices[k] = geo.index.getX(k);
    } else {
      indices = new Uint32Array(pos.count);
      for (let k = 0; k < pos.count; k++) indices[k] = k;
    }

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < pos.count; k++) {
      for (let c = 0; c < 3; c++) {
        const v = positions[k * 3 + c];
        if (v < min[c]) min[c] = v;
        if (v > max[c]) max[c] = v;
      }
    }

    const posView = addBufferView(positions, 34962);
    const norView = addBufferView(normals, 34962);
    const idxView = addBufferView(indices, 34963);
    const posAcc = accessors.push({
      bufferView: posView, componentType: 5126, count: pos.count, type: 'VEC3', min, max,
    }) - 1;
    const norAcc = accessors.push({
      bufferView: norView, componentType: 5126, count: nor.count, type: 'VEC3',
    }) - 1;
    const idxAcc = accessors.push({
      bufferView: idxView, componentType: 5125, count: indices.length, type: 'SCALAR',
    }) - 1;
    const attributes = { POSITION: posAcc, NORMAL: norAcc };
    if (hasColor) {
      const colView = addBufferView(colors, 34962);
      attributes.COLOR_0 = accessors.push({
        bufferView: colView, componentType: 5126, count: pos.count, type: 'VEC3',
      }) - 1;
    }

    const color = new THREE.Color(part.color ?? 0xffffff);
    const matAcc = materials.push({
      name: `${model.name}-part${i}`,
      pbrMetallicRoughness: {
        baseColorFactor: hasColor ? [1, 1, 1, 1] : [color.r, color.g, color.b, 1],
        metallicFactor: 0,
        roughnessFactor: part.roughness ?? 0.9,
      },
      doubleSided: true,
    }) - 1;

    primitives.push({
      attributes,
      indices: idxAcc,
      material: matAcc,
    });
  }

  const bin = Buffer.concat(chunks);
  const binPadded = Buffer.concat([bin, Buffer.alloc(pad4(bin.length) - bin.length)]);
  const gltf = {
    asset: { version: '2.0', generator: 'mudrider make-props' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: model.name }],
    meshes: [{ name: model.name, primitives }],
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binPadded.length }],
  };
  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(pad4(jsonBuf.length) - jsonBuf.length, 0x20)]);

  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // glTF
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binPadded.length, 8);
  const jsonHead = Buffer.alloc(8);
  jsonHead.writeUInt32LE(jsonBuf.length, 0);
  jsonHead.writeUInt32LE(0x4e4f534a, 4); // JSON
  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(binPadded.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4); // BIN
  return Buffer.concat([header, jsonHead, jsonBuf, binHead, binPadded]);
}

// --- Official helpers (ported from ScoredFinish) ---

// Deterministic vertex wobble used by the official trees, rocks and bushes.
function jitter(geo, amount, seed) {
  const pos = geo.getAttribute('position');
  const seen = new Map();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let off = seen.get(key);
    if (!off) {
      const a = Math.sin((pos.getX(i) + 3.1) * 12.9898 + (pos.getY(i) + 1.7) * 78.233 + (pos.getZ(i) - 2.3) * 37.719 + seed) * 43758.5453;
      const c = (a - Math.floor(a) - 0.5) * 2;
      const f = Math.sin(a * 1.7 + seed) * 9137.1;
      const l = (f - Math.floor(f) - 0.5) * 2;
      off = [c * amount, l * amount, (c + l) * 0.5 * amount];
      seen.set(key, off);
    }
    pos.setXYZ(i, pos.getX(i) + off[0], pos.getY(i) + off[1], pos.getZ(i) + off[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

// Official palette / colour helpers for the bush.
const NORM = new THREE.Vector3(-0.66, 0.47, -0.44).normalize();
const COL_BASE = new THREE.Color(9866364);
const COL_LIGHT = new THREE.Color(13483423);
const COL_DARK = new THREE.Color(7829642);
const BUSH_TIPS = [5198134, 5788218, 4738355, 6116668].map(n => new THREE.Color(n));
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const pick = (arr, t) => arr[Math.floor(t * arr.length) % arr.length];
function shadeBush(target, nx, ny, nz) {
  const o = nx * NORM.x + ny * NORM.y + nz * NORM.z;
  target.copy(COL_BASE);
  if (o > 0.25) target.lerp(COL_LIGHT, smooth(0.25, 0.8, o));
  else target.lerp(COL_DARK, smooth(0.25, -0.4, o));
}

// --- Official ports ---

// Wedge ramp with a plank deck, dirt side skirts and back wall.
// The deck rises toward +Z. All rideable ramps use this shape.
function wedgeRamp(name, W, L, H, colors, dirt = 11571043, wall = 10123858) {
  const angle = Math.atan2(H, L);
  const slope = Math.hypot(L, H);
  const planks = [];
  const n = 12;
  const seg = slope / n;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const geo = new THREE.BoxGeometry(W, 0.08, seg * 0.94)
      .rotateX(-angle)
      .translate(0, t * H + 0.04 * Math.cos(angle), -L / 2 + t * L);
    planks.push({ geometry: geo, color: colors[i % colors.length] });
  }
  const sideGeo = new THREE.BufferGeometry();
  const sidePos = [];
  for (const sx of [-1, 1]) {
    const x = sx * (W / 2 + 0.02);
    const a = [x, 0, -L / 2], b = [x, H, L / 2], c = [x, 0, L / 2];
    if (sx > 0) sidePos.push(...a, ...c, ...b);
    else sidePos.push(...a, ...b, ...c);
  }
  sideGeo.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  sideGeo.computeVertexNormals();
  const endGeo = new THREE.BoxGeometry(W + 0.04, H, 0.08).translate(0, H / 2, L / 2);
  return {
    name,
    parts: [
      ...planks,
      { geometry: sideGeo, color: dirt },
      { geometry: endGeo, color: wall },
    ],
  };
}

// Official kicker ramp look: plank deck (Ln palette), dirt side skirts (Cn / Us).
function kickerRamp() {
  return wedgeRamp('ramp', 3, 4.2, 1.25, [9071176, 10255190, 8019006, 11044703, 7296056]);
}

// Steeper wooden kicker (trail model).
function kicker() {
  return wedgeRamp('kicker', 2.6, 4.2, 1.65, [10123858, 11571043, 9071432, 8153684], 10123858, 8153684);
}

// Big kicker with a longer, higher launch lip.
function bigKicker() {
  return wedgeRamp('big-kicker', 3.4, 4.6, 2.2, [7296056, 9071432, 10123858, 8153684], 10123858, 8153684);
}

// Wooden steps. They rise toward +Z and match a smooth ramp collider.
function stairs() {
  const W = 2.4, tread = 0.5, rise = 0.2, steps = 8;
  const parts = [];
  for (let i = 0; i < steps; i++) {
    const h = (i + 1) * rise;
    const geo = new THREE.BoxGeometry(W, h, tread).translate(
      0,
      h / 2,
      -steps * tread / 2 + (i + 0.5) * tread,
    );
    parts.push({ geometry: geo, color: i % 2 ? 11571043 : 10123858 });
  }
  // Low side stringers.
  for (const sx of [-1, 1]) {
    parts.push({
      geometry: new THREE.BoxGeometry(0.12, 0.28, steps * tread).translate(sx * (W / 2 + 0.06), 0.14, 0),
      color: 8153684,
    });
  }
  return { name: 'stairs', parts };
}

// Small wooden house (solid obstacle, not rideable).
function house() {
  const W = 4, D = 3, wallH = 2.2, roofH = 1.35;
  const wood = 11571043, trim = 8153684, roof = 9190197, door = 4863528, glass = 10471133;
  const parts = [];
  parts.push({ geometry: new THREE.BoxGeometry(W + 0.1, 0.2, D + 0.1).translate(0, 0.1, 0), color: trim });
  parts.push({ geometry: new THREE.BoxGeometry(W, wallH - 0.2, D).translate(0, 0.2 + (wallH - 0.2) / 2, 0), color: wood });
  const halfRoof = W / 2 + 0.35;
  const roofLen = Math.hypot(halfRoof, roofH);
  const ang = Math.atan2(roofH, halfRoof);
  for (const sx of [-1, 1]) {
    parts.push({
      geometry: new THREE.BoxGeometry(roofLen, 0.16, D + 0.55)
        .rotateZ(-sx * ang)
        .translate(sx * halfRoof / 2, wallH + roofH / 2, 0),
      color: roof,
    });
  }
  // Front and back gable walls under the roof.
  const gable = new THREE.BufferGeometry();
  const gp = [];
  for (const z of [-D / 2 + 0.01, D / 2 - 0.01]) {
    gp.push(-W / 2, wallH, z, W / 2, wallH, z, 0, wallH + roofH - 0.05, z);
    gp.push(W / 2, wallH, z, -W / 2, wallH, z, 0, wallH + roofH - 0.05, z);
  }
  gable.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
  gable.computeVertexNormals();
  parts.push({ geometry: gable, color: wood });
  // Door and two front windows.
  parts.push({ geometry: new THREE.BoxGeometry(0.85, 1.55, 0.08).translate(0, 0.95, -D / 2 - 0.04), color: door });
  for (const sx of [-1, 1]) {
    parts.push({ geometry: new THREE.BoxGeometry(0.55, 0.6, 0.08).translate(sx * 1.25, 1.35, -D / 2 - 0.04), color: glass });
  }
  return { name: 'house', parts };
}

// Curved banked dirt berm. Height rises from the inner radius to the outer radius
// and fades to zero at the arc ends. Keep these numbers in sync with propCollisions.js.
const BERM = { rIn: 1.1, rOut: 2.9, halfAngle: 1.15, endFade: 0.3, height: 1.8 };
function bermRawHeight(r, theta) {
  if (r < BERM.rIn || r > BERM.rOut || Math.abs(theta) > BERM.halfAngle) return 0;
  const t = (r - BERM.rIn) / (BERM.rOut - BERM.rIn);
  let a = (BERM.halfAngle - Math.abs(theta)) / BERM.endFade;
  a = Math.max(0, Math.min(1, a));
  a = a * a * (3 - 2 * a);
  return BERM.height * t * a;
}
function bermPoint(theta, r, y) {
  return [r * Math.sin(theta), y, r * Math.cos(theta)];
}
function berm() {
  const segT = 18, segR = 6;
  const topPos = [], wallPos = [];
  for (let i = 0; i < segT; i++) {
    for (let j = 0; j < segR; j++) {
      const t0 = -BERM.halfAngle + (i / segT) * 2 * BERM.halfAngle;
      const t1 = -BERM.halfAngle + ((i + 1) / segT) * 2 * BERM.halfAngle;
      const r0 = BERM.rIn + (j / segR) * (BERM.rOut - BERM.rIn);
      const r1 = BERM.rIn + ((j + 1) / segR) * (BERM.rOut - BERM.rIn);
      const p00 = bermPoint(t0, r0, bermRawHeight(r0, t0));
      const p10 = bermPoint(t1, r0, bermRawHeight(r0, t1));
      const p11 = bermPoint(t1, r1, bermRawHeight(r1, t1));
      const p01 = bermPoint(t0, r1, bermRawHeight(r1, t0));
      topPos.push(...p00, ...p01, ...p11, ...p00, ...p11, ...p10);
    }
  }
  // Outer wall down to the ground.
  for (let i = 0; i < segT; i++) {
    const t0 = -BERM.halfAngle + (i / segT) * 2 * BERM.halfAngle;
    const t1 = -BERM.halfAngle + ((i + 1) / segT) * 2 * BERM.halfAngle;
    const a = bermPoint(t0, BERM.rOut, 0);
    const b = bermPoint(t1, BERM.rOut, 0);
    const c = bermPoint(t1, BERM.rOut, bermRawHeight(BERM.rOut, t1));
    const d = bermPoint(t0, BERM.rOut, bermRawHeight(BERM.rOut, t0));
    wallPos.push(...a, ...c, ...b, ...a, ...d, ...c);
  }
  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
  topGeo.computeVertexNormals();
  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  wallGeo.computeVertexNormals();
  return {
    name: 'berm',
    parts: [
      { geometry: topGeo, color: 11571043 },
      { geometry: wallGeo, color: 10123858 },
    ],
  };
}

// Official tree (buildTrees, first tree type).
function tree() {
  const clumps = (count, radius, baseY, palette, seed) => {
    const parts = [];
    for (let d = 0; d < count; d++) {
      const g = (d / count) * Math.PI * 2 + seed;
      const nt = d === 0 ? 0 : radius * (0.5 + 0.3 * Math.sin(d * 2.3 + seed));
      const z = radius * (d === 0 ? 0.75 : 0.5 + 0.15 * Math.cos(d * 1.7));
      const geo = jitter(new THREE.IcosahedronGeometry(z, 0)
        .scale(1, 0.8, 1)
        .translate(
          Math.cos(g) * nt,
          baseY + (d === 0 ? radius * 0.3 : -radius * 0.1 + Math.sin(d * 3.1) * radius * 0.2),
          Math.sin(g) * nt,
        ), 0.18, seed + d);
      parts.push({ geometry: geo, color: palette[d % palette.length] });
    }
    return parts;
  };
  const trunk = new THREE.CylinderGeometry(0.13, 0.28, 8, 5).translate(0, 4, 0);
  const branch = new THREE.CylinderGeometry(0.08, 0.12, 2.6, 4).rotateZ(-0.5).translate(-0.6, 6.4, 0);
  const small = clumps(3, 1, 6.2, [7308392, 8163186], 9);
  for (const p of small) p.geometry.translate(-0.9, 0, 0.3);
  return {
    name: 'tree',
    parts: [
      { geometry: trunk, color: 13090478 },
      { geometry: branch, color: 13090478 },
      ...clumps(5, 1.5, 8.2, [7308392, 8163186, 6650206], 4),
      ...small,
    ],
  };
}

// Official bush cluster (buildCover): low green icosahedron shrubs.
function bush() {
  const g1 = jitter(new THREE.IcosahedronGeometry(0.8, 0).scale(1, 0.7, 1).translate(0, 0.5, 0), 0.12, 31);
  const g2 = jitter(new THREE.IcosahedronGeometry(0.55, 0).translate(0.6, 0.35, 0.25), 0.1, 32);
  const g3 = jitter(new THREE.IcosahedronGeometry(0.5, 0).translate(-0.5, 0.3, -0.3), 0.1, 33);
  return {
    name: 'bush',
    parts: [
      { geometry: g1, color: 4348472 },
      { geometry: g2, color: 5071935 },
      { geometry: g3, color: 3690034 },
    ],
  };
}

// Official rock (buildCover mossy boulder, dodecahedron with flat vertex colours).
function rock() {
  const geo = jitter(new THREE.DodecahedronGeometry(1, 0).scale(1, 0.7, 1), 0.2, 5);
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let u = 0; u < pos.count; u += 3) {
    shadeBush(c, nor.getX(u), nor.getY(u), nor.getZ(u));
    if (nor.getY(u) > 0.75) c.lerp(pick(BUSH_TIPS, (u / 3) % 1), 0.8);
    for (let x = 0; x < 3; x++) colors.set([c.r, c.g, c.b], (u + x) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return { name: 'rock', parts: [{ geometry: geo, vertexColors: true }] };
}

// Official trail sign (buildProps, kind "sign").
function sign() {
  const board = new THREE.BoxGeometry(2.2, 0.55, 0.06).translate(0, 1.35, 0);
  const post = new THREE.BoxGeometry(0.1, 1.6, 0.1).translate(0, 0.8, 0);
  const posts = [-0.95, 0.95].map(x => ({ geometry: post.clone().translate(x, 0, 0), color: 9071432 }));
  return {
    name: 'trail-sign',
    parts: [
      { geometry: board, color: 0xf3e2c0 },
      ...posts,
    ],
  };
}

// Merge geometries that carry vertex colours into one BufferGeometry.
function mergeColored(geos) {
  const pos = [], col = [];
  for (const raw of geos) {
    const g = raw.index ? raw.toNonIndexed() : raw;
    const p = g.getAttribute('position');
    const c = g.getAttribute('color');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      col.push(c.getX(i), c.getY(i), c.getZ(i));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

// Official pine tree (buildTrees, second tree type): layered curved branches.
function conifer() {
  function branch(R, I, P, L, phi, colorA, colorB, G = 3) {
    const pos = [], col = [];
    const a = new THREE.Color(colorA);
    const b = new THREE.Color(colorB);
    const pts = [];
    let x = 0.12, y = 0;
    for (let f = 0; f <= G; f++) {
      const t = f / (G + 1);
      const th = P + L * t * t;
      const w = I * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.12)), 0.45);
      pts.push({ x, y, th, w, c: a.clone().lerp(b, t) });
      x += (R / (G + 1)) * Math.sin(th);
      y += (R / (G + 1)) * Math.cos(th);
    }
    const end = { x, y, th: P + L, w: 0, c: b.clone() };
    const at = (p, side) => [p.x - Math.cos(p.th) * p.w * 0.12, p.y + Math.sin(p.th) * p.w * 0.12, side * p.w * 0.5];
    const mid = p => [p.x, p.y, 0];
    const tri = (F, Y, W, q, et, ct) => {
      for (const [js, cs] of [[[F, Y, W], [q, et, ct]], [[W, Y, F], [ct, et, q]]]) {
        js.forEach((pt, k) => {
          pos.push(...pt);
          col.push(cs[k].r, cs[k].g, cs[k].b);
        });
      }
    };
    const last = pts.length - 1;
    for (let f = 0; f < last; f++) {
      const p = pts[f], q = pts[f + 1];
      tri(at(p, -1), at(q, -1), mid(q), p.c, q.c, q.c);
      tri(at(p, -1), mid(q), mid(p), p.c, q.c, p.c);
      tri(mid(p), mid(q), at(q, 1), p.c, q.c, q.c);
      tri(mid(p), at(q, 1), at(p, 1), p.c, q.c, p.c);
    }
    const u = pts[last];
    tri(at(u, -1), [end.x, end.y, 0], mid(u), u.c, end.c, u.c);
    tri(mid(u), [end.x, end.y, 0], at(u, 1), u.c, end.c, u.c);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    geo.rotateY(phi).translate(0, 7.9, 0);
    return geo;
  }
  const branches = [];
  for (let r = 0; r < 5; r++) branches.push(branch(3, 1.05, 0.85 + (r % 2) * 0.15, 1.7, (r / 5) * Math.PI * 2 + 0.3, 4024880, 7117384));
  for (let r = 0; r < 7; r++) branches.push(branch(4.2, 1.2, 1.25, 1.5, (r / 7) * Math.PI * 2 + 0.9, 3826992, 6788164));
  for (let r = 0; r < 6; r++) branches.push(branch(3.8, 1.05, 1.6, 1.3, (r / 6) * Math.PI * 2 + 0.55, 6122037, 9144906));
  const trunk = new THREE.CylinderGeometry(0.42, 0.5, 7.4, 8).translate(0, 3.7, 0);
  const top = new THREE.CylinderGeometry(0.62, 0.45, 1, 8).translate(0, 7.6, 0);
  return {
    name: 'pine',
    parts: [
      { geometry: trunk, color: 8153684 },
      { geometry: top, color: 6969920 },
      { geometry: mergeColored(branches), vertexColors: true },
    ],
  };
}

// Official grass tuft (buildCover): 7 triangular cone blades.
function grass() {
  const parts = [];
  for (let l = 0; l < 7; l++) {
    const phi = (l / 7) * Math.PI * 2;
    const lean = 0.95 + (l % 2) * 0.25;
    const d = 1 + (l % 3) * 0.15;
    const geo = new THREE.ConeGeometry(0.16, d, 3).translate(0, d / 2, 0).rotateZ(lean).rotateY(phi);
    parts.push({ geometry: geo, color: l % 2 ? 4481593 : 5402943 });
  }
  return { name: 'grass', parts };
}

// Official logs (buildCover): one log with cut ends and two branch sticks.
function logs() {
  const i = 7;
  const body = jitter(new THREE.CylinderGeometry(0.34, 0.42, i, 7, 3).rotateX(Math.PI / 2), 0.05, 41);
  const endA = new THREE.CylinderGeometry(0.3, 0.38, 0.06, 7).rotateX(Math.PI / 2).translate(0, 0, i / 2 + 0.01);
  const endB = new THREE.CylinderGeometry(0.36, 0.3, 0.06, 7).rotateX(Math.PI / 2).translate(0, 0, -i / 2 - 0.01);
  const plank = new THREE.BoxGeometry(0.36, 0.1, i * 0.55).translate(0.04, 0.36, -0.6);
  const plank2 = new THREE.BoxGeometry(0.28, 0.08, i * 0.25).translate(-0.06, 0.34, 2.1);
  const stick1 = new THREE.ConeGeometry(0.08, 0.9, 4).rotateZ(-1).translate(0.5, 0.35, 1.2);
  const stick2 = new THREE.ConeGeometry(0.07, 0.7, 4).rotateZ(0.9).translate(-0.45, 0.3, -1.9);
  return {
    name: 'logs',
    parts: [
      { geometry: body, color: 5193006 },
      { geometry: endA, color: 11111006 },
      { geometry: endB, color: 10123858 },
      { geometry: plank, color: 6257976 },
      { geometry: plank2, color: 7111744 },
      { geometry: stick1, color: 5193006 },
      { geometry: stick2, color: 5193006 },
    ],
  };
}

// Official big rock (buildCover, larger mossy boulder with flat colours).
function bigRock() {
  const geo = jitter(new THREE.DodecahedronGeometry(1, 0).scale(1.4, 0.8, 1.1), 0.26, 9);
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const palette = [6057788, 6649666, 7109960, 5530678].map(n => new THREE.Color(n));
  const c = new THREE.Color();
  for (let u = 0; u < pos.count; u += 3) {
    shadeBush(c, nor.getX(u), nor.getY(u), nor.getZ(u));
    if (nor.getY(u) > 0.35) c.copy(pick(palette, u / 3)).lerp(COL_BASE, (1 - nor.getY(u)) * 0.3);
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (u + k) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return { name: 'big-rock', parts: [{ geometry: geo, vertexColors: true }] };
}

// Official ladder (buildProps, kind "ladder").
function ladder() {
  const p = 4, d = 0.5;
  const parts = [];
  for (const g of [-0.22, 0.22]) {
    parts.push({ geometry: new THREE.BoxGeometry(0.05, p, 0.04).translate(g, p / 2, 0).rotateX(-d), color: 10133670 });
  }
  for (let g = 0.3; g < p; g += 0.3) {
    parts.push({ geometry: new THREE.CylinderGeometry(0.018, 0.018, 0.44, 5).rotateZ(Math.PI / 2).translate(0, g, 0).rotateX(-d), color: 10133670 });
  }
  return { name: 'ladder', parts };
}

// Official wooden deck (buildProps, kind "deck").
function deck() {
  const p = 3, d = 1;
  const parts = [
    { geometry: new THREE.BoxGeometry(2.4, 0.12, p).translate(0, d, -p / 2), color: 9071432 },
  ];
  for (const [x, z] of [[-1.1, -0.1], [1.1, -0.1], [-1.1, -p + 0.1], [1.1, -p + 0.1]]) {
    parts.push({ geometry: new THREE.BoxGeometry(0.14, d, 0.14).translate(0, d / 2, 0).translate(x, 0, z), color: 9071432 });
  }
  return { name: 'deck', parts };
}

// Official post (buildProps, kind "post").
function post() {
  return {
    name: 'post',
    parts: [{ geometry: new THREE.BoxGeometry(0.12, 1.2, 0.12).translate(0, 0.6, 0), color: 9071432 }],
  };
}

// Official bucket (buildProps, kind "bucket").
function bucket() {
  return {
    name: 'bucket',
    parts: [{ geometry: new THREE.CylinderGeometry(0.16, 0.13, 0.36, 10).translate(0, 0.18, 0), color: 3120708 }],
  };
}

// Official edge stones (buildProps, kind "stones"): a small pile of flat boxes.
function stones() {
  let seed = 20261007;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const parts = [];
  for (let i = 0; i < 12; i++) {
    const w = 0.42 + rnd() * 0.2;
    const h = 0.17 + rnd() * 0.06;
    const d = 0.32 + rnd() * 0.18;
    const geo = new THREE.BoxGeometry(w, h, d)
      .rotateX((rnd() - 0.5) * 0.15)
      .rotateY(rnd() * Math.PI * 2)
      .rotateZ((rnd() - 0.5) * 0.15)
      .translate((rnd() - 0.5) * 2.4, h / 2 + rnd() * 0.08, (rnd() - 0.5) * 2);
    parts.push({ geometry: geo, color: 8157040 });
  }
  return { name: 'stones', parts };
}

const models = [
  kickerRamp(), kicker(), bigKicker(), berm(), stairs(), house(),
  tree(), conifer(), rock(), bigRock(), bush(), grass(), logs(),
  sign(), ladder(), deck(), post(), bucket(), stones(),
];

// Remove old generated files that are no longer ports of official builders.
const keep = new Set(models.map(m => `${m.name}.glb`));
for (const file of fs.readdirSync(outDir)) {
  if (file.endsWith('.glb') && !keep.has(file)) {
    fs.unlinkSync(path.join(outDir, file));
    console.log(`removed ${file}`);
  }
}

for (const model of models) {
  const glb = toGlb(model);
  const file = path.join(outDir, `${model.name}.glb`);
  fs.writeFileSync(file, glb);
  console.log(`${path.relative(root, file)}  ${glb.length} bytes`);
}
