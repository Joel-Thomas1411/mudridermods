// Linked Top-Down Plan & Elevation Profile canvases, driven directly by courseBuilder.js
// so the editor preview matches the game's geometry exactly.
// Supports pointer events (mouse + touch), selection highlighting, drag handles
// (turn length/angle, grade end height/length), zoom and pan.
import { buildCourse } from '@course-builder';
import { LIMITS, validateRecipe } from '@recipe';
import { gradeSpans } from './store.js';
import { heightsToGrades, heightAt, applyDab, stampHeights } from './groundBrush.js';

const SURFACE_COLORS = {
  dirt: '#8d6e63',
  hardpack: '#a1887f',
  rock: '#78909c',
  asphalt: '#455a64',
  concrete: '#90a4ae',
  cobble: '#6d4c41',
  piste: '#5c9cd8',
  powder: '#81d4fa',
  crud: '#7986cb',
  foam: '#f06292',
};

function cssVar(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function resizeCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width: rect.width, height: rect.height };
}

function safeBuildCourse(recipe) {
  try {
    return buildCourse(recipe);
  } catch {
    return null;
  }
}

export function createViews({ planCanvas, elevCanvas, store, notify }) {
  let track = safeBuildCourse(store.getState().recipe);

  // View cameras
  const planCam = { cx: 0, cz: 0, scale: 1, fitted: false };
  const elevCam = { sMin: 0, sMax: 800, hMin: 90, hMax: 215, fitted: false };

  // Handle screen positions stored on render for hit-testing
  let planHandles = [];
  let elevHandles = [];
  let drag = null;

  // Ground shaping: when `on`, pointer drags on the elevation profile edit the
  // ground height instead of selecting pieces. Settings are owned by main.js.
  const ground = { on: false, mode: 'raise', size: 20, strength: 2.5, snap: false };
  let hover = null; // { s, x, y } on the elevation canvas while shaping

  /** Move the working heights into the recipe as grade runs. One drag = one undo step. */
  function commitHeights(H, stroke) {
    const grades = heightsToGrades(H);
    const probe = { ...store.getState().recipe, grades };
    if (validateRecipe(probe).length) return false;
    if (!stroke || !stroke.began) {
      if (stroke) stroke.began = true;
      store.beginGesture();
    }
    return store.updateIfValid(r => { r.grades = grades; }, { pushHistory: false });
  }

  // Apply a handle drag step only when the recipe stays valid, so handles stop
  // at legal limits. The undo snapshot is taken before the first legal move,
  // so one whole drag is one undo step.
  function applyDrag(mutator) {
    if (!drag) return false;
    if (!drag.began) {
      const probe = structuredClone(store.getState().recipe);
      mutator(probe);
      if (validateRecipe(probe).length) return false;
      drag.began = true;
      store.beginGesture();
    }
    return store.updateIfValid(mutator, { pushHistory: false });
  }

  function nearestS(wx, wz) {
    if (!track || !track.x.length) return 0;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < track.x.length; i++) {
      const dx = track.x[i] - wx;
      const dz = track.z[i] - wz;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function fitPlan() {
    if (!track || !track.x.length) return;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < track.x.length; i++) {
      if (track.x[i] < minX) minX = track.x[i];
      if (track.x[i] > maxX) maxX = track.x[i];
      if (track.z[i] < minZ) minZ = track.z[i];
      if (track.z[i] > maxZ) maxZ = track.z[i];
    }
    const rect = planCanvas.getBoundingClientRect();
    const spanX = Math.max(40, maxX - minX);
    const spanZ = Math.max(40, maxZ - minZ);
    planCam.cx = (minX + maxX) / 2;
    planCam.cz = (minZ + maxZ) / 2;
    planCam.scale = Math.min((rect.width - 64) / spanX, (rect.height - 64) / spanZ);
    planCam.scale = Math.max(0.05, Math.min(20, planCam.scale || 1));
    planCam.fitted = true;
  }

  function fitElev() {
    if (!track || !track.h.length) return;
    let minH = Infinity, maxH = -Infinity;
    for (let i = 0; i < track.h.length; i++) {
      if (track.h[i] < minH) minH = track.h[i];
      if (track.h[i] > maxH) maxH = track.h[i];
    }
    for (const j of store.getState().recipe.jumps || []) {
      const s = Math.max(0, Math.min(track.h.length - 1, Math.round(j.at + j.up + j.table / 2)));
      const top = track.h[s] + (Number(j.height) || 0);
      if (top > maxH) maxH = top;
    }
    const hPad = Math.max(8, (maxH - minH) * 0.16);
    elevCam.sMin = -Math.max(20, track.length * 0.04);
    elevCam.sMax = track.length + Math.max(20, track.length * 0.04);
    elevCam.hMin = minH - hPad;
    elevCam.hMax = maxH + hPad;
    elevCam.fitted = true;
  }

  const worldToPlan = (wx, wz, w, h) => ({
    x: w / 2 + (wx - planCam.cx) * planCam.scale,
    y: h / 2 - (wz - planCam.cz) * planCam.scale,
  });

  const planToWorld = (sx, sy, w, h) => ({
    wx: planCam.cx + (sx - w / 2) / planCam.scale,
    wz: planCam.cz - (sy - h / 2) / planCam.scale,
  });

  const elevToScreen = (s, elev, w, h) => {
    const padL = 44, padR = 16, padT = 18, padB = 26;
    const pw = Math.max(1, w - padL - padR);
    const ph = Math.max(1, h - padT - padB);
    return {
      x: padL + ((s - elevCam.sMin) / Math.max(1, elevCam.sMax - elevCam.sMin)) * pw,
      y: padT + (1 - (elev - elevCam.hMin) / Math.max(1, elevCam.hMax - elevCam.hMin)) * ph,
    };
  };

  const screenToElev = (sx, sy, w, h) => {
    const padL = 44, padR = 16, padT = 18, padB = 26;
    const pw = Math.max(1, w - padL - padR);
    const ph = Math.max(1, h - padT - padB);
    return {
      s: elevCam.sMin + ((sx - padL) / pw) * (elevCam.sMax - elevCam.sMin),
      elev: elevCam.hMin + (1 - (sy - padT) / ph) * (elevCam.hMax - elevCam.hMin),
    };
  };

  function drawHandle(ctx, x, y, color, label) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    if (label) {
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.fillStyle = cssVar('--canvas-text', '#222');
      ctx.fillText(label, x + 10, y - 6);
    }
    ctx.restore();
  }

  function niceStep(span) {
    const raw = span / 6;
    const mag = 10 ** Math.floor(Math.log10(Math.max(0.1, raw)));
    const f = raw / mag;
    if (f < 2) return mag;
    if (f < 5) return 2 * mag;
    return 5 * mag;
  }

  function drawPlan() {
    const { ctx, width, height } = resizeCanvas(planCanvas);
    const bg = cssVar('--canvas-bg', '#eef2e7');
    const grid = cssVar('--canvas-grid', 'rgba(0,0,0,0.08)');
    const textCol = cssVar('--canvas-text', '#222');
    const selectCol = cssVar('--canvas-select', '#e65100');
    const { recipe, selection } = store.getState();

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    planHandles = [];

    if (!track || !track.x.length) {
      ctx.fillStyle = textCol;
      ctx.font = '600 13px system-ui';
      ctx.fillText('Fix recipe errors to preview course.', 20, 30);
      return;
    }

    if (!planCam.fitted) fitPlan();

    // World grid
    const worldStep = niceStep(Math.max(width, height) / planCam.scale);
    const topLeft = planToWorld(0, 0, width, height);
    const botRight = planToWorld(width, height, width, height);
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = Math.floor(topLeft.wx / worldStep) * worldStep; gx <= botRight.wx; gx += worldStep) {
      const p = worldToPlan(gx, 0, width, height);
      ctx.moveTo(p.x, 0);
      ctx.lineTo(p.x, height);
    }
    for (let gz = Math.floor(botRight.wz / worldStep) * worldStep; gz <= topLeft.wz; gz += worldStep) {
      const p = worldToPlan(0, gz, width, height);
      ctx.moveTo(0, p.y);
      ctx.lineTo(width, p.y);
    }
    ctx.stroke();

    // Surface-colored centerline segments
    const n = track.x.length;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const wz of recipe.widths || []) {
      const isSel = selection?.kind === 'widths' && selection.index === recipe.widths.indexOf(wz);
      ctx.beginPath();
      const s0 = clamp(Math.floor(wz.from), 0, n - 1);
      const s1 = clamp(Math.ceil(wz.to), 0, n - 1);
      for (let i = s0; i <= s1; i++) {
        const p = worldToPlan(track.x[i], track.z[i], width, height);
        if (i === s0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = isSel ? 'rgba(230,81,0,0.28)' : 'rgba(90,120,70,0.16)';
      ctx.lineWidth = Math.max(8, wz.half * 2 * planCam.scale);
      ctx.stroke();
    }

    // Base line
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const p = worldToPlan(track.x[i], track.z[i], width, height);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = '#4e5d45';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Surface overlays
    (recipe.surfaces || []).forEach((s, idx) => {
      const s0 = clamp(Math.floor(s.from), 0, n - 1);
      const s1 = clamp(Math.ceil(s.to), 0, n - 1);
      const isSel = selection?.kind === 'surfaces' && selection.index === idx;
      ctx.beginPath();
      for (let i = s0; i <= s1; i++) {
        const p = worldToPlan(track.x[i], track.z[i], width, height);
        if (i === s0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = isSel ? selectCol : (SURFACE_COLORS[s.surface] || '#8d6e63');
      ctx.lineWidth = isSel ? 7 : 5;
      ctx.stroke();
    });

    // Selected grade segment highlight
    const gSpans = gradeSpans(recipe);
    if (selection?.kind === 'grades' && gSpans[selection.index]) {
      const sp = gSpans[selection.index];
      const s0 = clamp(sp.start, 0, n - 1);
      const s1 = clamp(sp.end, 0, n - 1);
      ctx.beginPath();
      for (let i = s0; i <= s1; i++) {
        const p = worldToPlan(track.x[i], track.z[i], width, height);
        if (i === s0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = selectCol;
      ctx.lineWidth = 7;
      ctx.stroke();
    }

    // Turns overlay + drag handles for selected turn
    (recipe.turns || []).forEach((t, idx) => {
      const s0 = clamp(t.at, 0, n - 1);
      const s1 = clamp(t.at + t.len, 0, n - 1);
      const isSel = selection?.kind === 'turns' && selection.index === idx;
      ctx.beginPath();
      for (let i = s0; i <= s1; i++) {
        const p = worldToPlan(track.x[i], track.z[i], width, height);
        if (i === s0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = isSel ? selectCol : (t.kind === 'off' ? '#ab47bc' : t.kind === 'flat' ? '#78909c' : '#2e7d32');
      ctx.lineWidth = isSel ? 8 : 5;
      ctx.setLineDash(t.kind === 'flat' ? [6, 4] : []);
      ctx.stroke();
      ctx.setLineDash([]);

      if (isSel) {
        const pEnd = worldToPlan(track.x[s1], track.z[s1], width, height);
        const sMid = clamp(Math.floor((s0 + s1) / 2), 0, n - 1);
        const pMid = worldToPlan(track.x[sMid], track.z[sMid], width, height);
        // Perpendicular handle for angle
        const iA = Math.max(0, sMid - 1);
        const iB = Math.min(n - 1, sMid + 1);
        const tx = track.x[iB] - track.x[iA];
        const tz = track.z[iB] - track.z[iA];
        const tl = Math.hypot(tx, tz) || 1;
        const nx = tz / tl;
        const nz = -tx / tl;
        const offsetPx = 28 * (t.deg >= 0 ? 1 : -1);
        const angX = pMid.x + nx * offsetPx;
        const angY = pMid.y - nz * offsetPx;

        ctx.beginPath();
        ctx.moveTo(pMid.x, pMid.y);
        ctx.lineTo(angX, angY);
        ctx.strokeStyle = selectCol;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        drawHandle(ctx, pEnd.x, pEnd.y, '#1976d2', `${t.len} m`);
        drawHandle(ctx, angX, angY, selectCol, `${Math.round(t.deg)}°`);
        planHandles.push({ id: 'turn-len', index: idx, x: pEnd.x, y: pEnd.y });
        planHandles.push({ id: 'turn-deg', index: idx, x: angX, y: angY, originS: sMid, nx, nz });
      }
    });

    // Width zone handles: start, end and half width.
    if (selection?.kind === 'widths' && recipe.widths[selection.index]) {
      const idx = selection.index;
      const wz = recipe.widths[idx];
      const sFrom = clamp(Math.round(wz.from), 0, n - 1);
      const sTo = clamp(Math.round(wz.to), 0, n - 1);
      const pFrom = worldToPlan(track.x[sFrom], track.z[sFrom], width, height);
      const pTo = worldToPlan(track.x[sTo], track.z[sTo], width, height);
      drawHandle(ctx, pFrom.x, pFrom.y, '#1976d2', `${wz.from} m`);
      drawHandle(ctx, pTo.x, pTo.y, '#1976d2', `${wz.to} m`);
      planHandles.push({ id: 'width-from', index: idx, x: pFrom.x, y: pFrom.y });
      planHandles.push({ id: 'width-to', index: idx, x: pTo.x, y: pTo.y });
      const sMid = clamp(Math.round((wz.from + wz.to) / 2), 0, n - 1);
      const iA = Math.max(0, sMid - 1);
      const iB = Math.min(n - 1, sMid + 1);
      let tx = track.x[iB] - track.x[iA];
      let tz = track.z[iB] - track.z[iA];
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl; tz /= tl;
      const nx = tz, nz = -tx;
      const pHalf = worldToPlan(track.x[sMid] + nx * wz.half, track.z[sMid] + nz * wz.half, width, height);
      drawHandle(ctx, pHalf.x, pHalf.y, selectCol, `±${wz.half} m`);
      planHandles.push({ id: 'width-half', index: idx, x: pHalf.x, y: pHalf.y, cx: track.x[sMid], cz: track.z[sMid], nx, nz });
    }

    // Jumps markers
    (recipe.jumps || []).forEach((j, idx) => {
      const s = clamp(Math.round(j.at), 0, n - 1);
      const p = worldToPlan(track.x[s], track.z[s], width, height);
      const isSel = selection?.kind === 'jumps' && selection.index === idx;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = isSel ? selectCol : (j.kind === 'table' ? '#f9a825' : '#00acc1');
      ctx.strokeStyle = '#111';
      ctx.lineWidth = isSel ? 2 : 1;
      const r = isSel ? 7 : 5;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.restore();
    });

    // Start & Finish markers
    const pStart = worldToPlan(track.x[0], track.z[0], width, height);
    const pEnd = worldToPlan(track.x[n - 1], track.z[n - 1], width, height);
    ctx.beginPath(); ctx.arc(pStart.x, pStart.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#2e7d32'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.font = '800 11px system-ui'; ctx.fillStyle = textCol; ctx.fillText('START', pStart.x + 9, pStart.y + 4);

    ctx.beginPath(); ctx.arc(pEnd.x, pEnd.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#c62828'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.fillText('FINISH', pEnd.x + 9, pEnd.y + 4);

    // Scale bar
    ctx.font = '600 10px system-ui';
    ctx.fillStyle = textCol;
    ctx.fillText(`Grid: ${worldStep} m`, 10, height - 10);
  }

  function drawElev() {
    const { ctx, width, height } = resizeCanvas(elevCanvas);
    const bg = cssVar('--canvas-bg', '#eef2e7');
    const grid = cssVar('--canvas-grid', 'rgba(0,0,0,0.08)');
    const textCol = cssVar('--canvas-text', '#222');
    const selectCol = cssVar('--canvas-select', '#e65100');
    const { recipe, selection } = store.getState();

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    elevHandles = [];

    if (!track || !track.h.length) return;
    if (!elevCam.fitted) fitElev();

    const n = track.h.length;
    const sStep = niceStep(elevCam.sMax - elevCam.sMin);
    const hStep = niceStep(elevCam.hMax - elevCam.hMin);

    // Grid + axis labels
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.font = '600 10px system-ui';
    ctx.fillStyle = textCol;
    ctx.beginPath();
    for (let s = Math.ceil(elevCam.sMin / sStep) * sStep; s <= elevCam.sMax; s += sStep) {
      const p = elevToScreen(s, elevCam.hMin, width, height);
      ctx.moveTo(p.x, 12);
      ctx.lineTo(p.x, height - 24);
      ctx.fillText(`${Math.round(s)}m`, p.x - 10, height - 8);
    }
    for (let ev = Math.ceil(elevCam.hMin / hStep) * hStep; ev <= elevCam.hMax; ev += hStep) {
      const p = elevToScreen(elevCam.sMin, ev, width, height);
      ctx.moveTo(42, p.y);
      ctx.lineTo(width - 12, p.y);
      ctx.fillText(`${Math.round(ev)}m`, 4, p.y + 3);
    }
    ctx.stroke();

    // Surface color bar along bottom of plot
    (recipe.surfaces || []).forEach((s, idx) => {
      const p0 = elevToScreen(s.from, elevCam.hMin, width, height);
      const p1 = elevToScreen(s.to, elevCam.hMin, width, height);
      const isSel = selection?.kind === 'surfaces' && selection.index === idx;
      ctx.fillStyle = isSel ? selectCol : (SURFACE_COLORS[s.surface] || '#8d6e63');
      ctx.fillRect(p0.x, height - 30, Math.max(2, p1.x - p0.x), isSel ? 7 : 5);
    });

    // Filled ground profile
    ctx.beginPath();
    const pBase0 = elevToScreen(0, elevCam.hMin, width, height);
    ctx.moveTo(pBase0.x, pBase0.y);
    for (let i = 0; i < n; i++) {
      const p = elevToScreen(i, track.h[i], width, height);
      ctx.lineTo(p.x, p.y);
    }
    const pBase1 = elevToScreen(n - 1, elevCam.hMin, width, height);
    ctx.lineTo(pBase1.x, pBase1.y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(92,130,68,0.22)';
    ctx.fill();

    // Course profile line
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const p = elevToScreen(i, track.h[i], width, height);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = '#3b6a00';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Jump bumps drawn on profile
    (recipe.jumps || []).forEach((j, idx) => {
      const s0 = clamp(Math.floor(j.at), 0, n - 1);
      const sUp = clamp(Math.round(j.at + j.up), 0, n - 1);
      const sTab = clamp(Math.round(j.at + j.up + j.table), 0, n - 1);
      const sEnd = clamp(Math.round(j.at + j.up + j.table + j.down), 0, n - 1);
      const isSel = selection?.kind === 'jumps' && selection.index === idx;
      ctx.beginPath();
      const p0 = elevToScreen(s0, track.h[s0], width, height);
      const pUp = elevToScreen(sUp, track.h[sUp] + j.height, width, height);
      const pTab = elevToScreen(sTab, track.h[sTab] + j.height, width, height);
      const pEnd = elevToScreen(sEnd, track.h[sEnd], width, height);
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(pUp.x, pUp.y);
      ctx.lineTo(pTab.x, pTab.y);
      ctx.lineTo(pEnd.x, pEnd.y);
      ctx.strokeStyle = isSel ? selectCol : (j.kind === 'table' ? '#f9a825' : '#00acc1');
      ctx.lineWidth = isSel ? 3.5 : 2.5;
      ctx.stroke();
      if (isSel) {
        const sApex = clamp(Math.round(j.at + j.up + j.table / 2), 0, n - 1);
        const baseH = track.h[sApex];
        const plotH = Math.max(1, height - 18 - 26);
        const liftPx = 14;
        const liftM = liftPx * (elevCam.hMax - elevCam.hMin) / plotH;
        const pApex = elevToScreen(sApex, baseH + j.height, width, height);
        drawHandle(ctx, pApex.x, pApex.y - liftPx, selectCol, `${j.height} m`);
        elevHandles.push({ id: 'jump-height', index: idx, x: pApex.x, y: pApex.y - liftPx, sApex, baseH, liftM });
        const pEndHandle = elevToScreen(sEnd, track.h[sEnd], width, height);
        drawHandle(ctx, pEndHandle.x, pEndHandle.y + 12, '#1976d2', `${j.up + j.table + j.down} m`);
        elevHandles.push({ id: 'jump-len', index: idx, x: pEndHandle.x, y: pEndHandle.y + 12 });
      }
    });

    // Selected turn / width bar
    if (selection?.kind === 'turns' && recipe.turns[selection.index]) {
      const t = recipe.turns[selection.index];
      const s0 = clamp(t.at, 0, n - 1);
      const s1 = clamp(t.at + t.len, 0, n - 1);
      ctx.beginPath();
      for (let i = s0; i <= s1; i++) {
        const p = elevToScreen(i, track.h[i], width, height);
        if (i === s0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = selectCol;
      ctx.lineWidth = 5;
      ctx.stroke();
    } else if (selection?.kind === 'widths' && recipe.widths[selection.index]) {
      const wz = recipe.widths[selection.index];
      const s0 = clamp(wz.from, 0, n - 1);
      const s1 = clamp(wz.to, 0, n - 1);
      ctx.beginPath();
      for (let i = s0; i <= s1; i++) {
        const p = elevToScreen(i, track.h[i], width, height);
        if (i === s0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = selectCol;
      ctx.lineWidth = 5;
      ctx.stroke();
    }

    // Selected grade segment + drag handle at its end
    const gSpans = gradeSpans(recipe);
    if (selection?.kind === 'grades' && gSpans[selection.index]) {
      const sp = gSpans[selection.index];
      const s0 = clamp(sp.start, 0, n - 1);
      const s1 = clamp(sp.end, 0, n - 1);
      ctx.beginPath();
      for (let i = s0; i <= s1; i++) {
        const p = elevToScreen(i, track.h[i], width, height);
        if (i === s0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = selectCol;
      ctx.lineWidth = 4.5;
      ctx.stroke();

      const pEnd = elevToScreen(s1, track.h[s1], width, height);
      const gVal = recipe.grades[selection.index].grade;
      drawHandle(ctx, pEnd.x, pEnd.y, selectCol, `${Math.round(gVal * 100)}%`);
      elevHandles.push({ id: 'grade-end', index: selection.index, x: pEnd.x, y: pEnd.y, startS: sp.start, startH: track.h[s0] });
    }

    drawGroundOverlay(ctx, width, height, textCol);
  }

  function drawGroundOverlay(ctx, width, height, textCol) {
    if (!ground.on || !hover || !track) return;
    const L = track.length;
    const s = clamp(hover.s, 0, L);
    const r = Math.max(2, ground.size);
    const s0 = Math.max(0, s - r);
    const s1 = Math.min(L, s + r);
    const p0 = elevToScreen(s0, elevCam.hMin, width, height);
    const p1 = elevToScreen(s1, elevCam.hMin, width, height);
    const top = 16;
    const bottom = height - 24;
    const stampMode = ground.mode.startsWith('stamp-');

    // Brush band over the ground it will change.
    ctx.save();
    ctx.fillStyle = 'rgba(230, 81, 0, 0.12)';
    ctx.fillRect(p0.x, top, Math.max(1, p1.x - p0.x), bottom - top);
    ctx.strokeStyle = 'rgba(230, 81, 0, 0.55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(p0.x, top);
    ctx.lineTo(p0.x, bottom);
    ctx.moveTo(p1.x, top);
    ctx.lineTo(p1.x, bottom);
    ctx.stroke();
    ctx.setLineDash([]);

    // Cursor dot on the profile.
    const cur = elevToScreen(s, heightAt(track.h, s), width, height);
    ctx.beginPath();
    ctx.arc(cur.x, cur.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#e65100';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // Readout: distance, height, grade.
    const i = clamp(Math.round(s), 0, track.h.length - 1);
    const grade = i < track.h.length - 1 ? track.h[i] - track.h[i + 1] : 0;
    const text = stampMode
      ? `${ground.mode.replace('stamp-', '')} at ${Math.round(s)} m · reach ±${Math.round(r)} m`
      : `${Math.round(s)} m · height ${heightAt(track.h, s).toFixed(1)} m · grade ${(grade * 100).toFixed(1)}%`;
    ctx.font = '700 11px system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    const tx = Math.min(width - tw - 14, Math.max(50, p0.x + 6));
    const ty = 30;
    ctx.fillStyle = cssVar('--canvas-bg', '#eef2e7');
    ctx.globalAlpha = 0.88;
    ctx.fillRect(tx - 5, ty - 12, tw + 10, 17);
    ctx.globalAlpha = 1;
    ctx.fillStyle = textCol;
    ctx.fillText(text, tx, ty);
    ctx.restore();
  }

  function render() {
    drawPlan();
    drawElev();
  }

  function nearestHandle(handles, x, y, r = 14) {
    let best = null;
    let bestD = r;
    for (const h of handles) {
      const d = Math.hypot(x - h.x, y - h.y);
      if (d <= bestD) { bestD = d; best = h; }
    }
    return best;
  }

  function pickPlanPiece(sx, sy) {
    if (!track) return null;
    const rect = planCanvas.getBoundingClientRect();
    const { recipe } = store.getState();
    let bestS = -1;
    let bestD = 16;
    for (let i = 0; i < track.x.length; i += 2) {
      const p = worldToPlan(track.x[i], track.z[i], rect.width, rect.height);
      const d = Math.hypot(sx - p.x, sy - p.y);
      if (d < bestD) { bestD = d; bestS = i; }
    }
    if (bestS < 0) return null;
    // Prefer jumps, then turns, then grade run containing bestS
    for (let i = 0; i < (recipe.jumps || []).length; i++) {
      const j = recipe.jumps[i];
      if (bestS >= j.at - 6 && bestS <= j.at + j.up + j.table + j.down + 6) {
        return { kind: 'jumps', index: i };
      }
    }
    for (let i = 0; i < (recipe.turns || []).length; i++) {
      const t = recipe.turns[i];
      if (bestS >= t.at && bestS <= t.at + t.len) return { kind: 'turns', index: i };
    }
    const gSpans = gradeSpans(recipe);
    const gi = gSpans.findIndex(sp => bestS >= sp.start && bestS <= sp.end);
    return gi >= 0 ? { kind: 'grades', index: gi } : null;
  }

  function pickElevPiece(sx) {
    if (!track) return null;
    const rect = elevCanvas.getBoundingClientRect();
    const { s } = screenToElev(sx, 0, rect.width, rect.height);
    if (s < 0 || s > track.length) return null;
    const { recipe } = store.getState();
    for (let i = 0; i < (recipe.jumps || []).length; i++) {
      const j = recipe.jumps[i];
      if (s >= j.at - 4 && s <= j.at + j.up + j.table + j.down + 4) return { kind: 'jumps', index: i };
    }
    const gSpans = gradeSpans(recipe);
    const gi = gSpans.findIndex(sp => s >= sp.start && s <= sp.end);
    return gi >= 0 ? { kind: 'grades', index: gi } : null;
  }

  // --- Plan canvas pointer events ---
  planCanvas.addEventListener('pointerdown', e => {
    const rect = planCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    planCanvas.setPointerCapture(e.pointerId);
    const handle = nearestHandle(planHandles, x, y);
    if (handle) {
      drag = { view: 'plan', handle, startX: x, startY: y, began: false };
      if (handle.id === 'turn-len' || handle.id === 'turn-deg') {
        const t = store.getState().recipe.turns[handle.index];
        if (t) { drag.origLen = t.len; drag.origDeg = t.deg; }
      }
      return;
    }
    drag = { view: 'plan', pan: true, moved: false, startX: x, startY: y, origCx: planCam.cx, origCz: planCam.cz };
  });

  planCanvas.addEventListener('pointermove', e => {
    if (!drag || drag.view !== 'plan') return;
    const rect = planCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const dx = x - drag.startX;
    const dy = y - drag.startY;
    if (drag.pan) {
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      planCam.cx = drag.origCx - dx / planCam.scale;
      planCam.cz = drag.origCz + dy / planCam.scale;
      drawPlan();
      return;
    }
    if (drag.handle.id === 'turn-len') {
      const idx = drag.handle.index;
      const deltaM = Math.round(Math.hypot(dx, dy) / planCam.scale) * (dx + dy >= 0 ? 1 : -1);
      applyDrag(r => {
        const t = r.turns[idx];
        if (!t) return;
        const maxLen = Math.min(LIMITS.MAX_TURN_LEN, Math.max(LIMITS.MIN_TURN_LEN, (track?.length || 1000) - t.at));
        t.len = clamp(drag.origLen + deltaM, LIMITS.MIN_TURN_LEN, maxLen);
      });
    } else if (drag.handle.id === 'turn-deg') {
      const idx = drag.handle.index;
      const deltaDeg = Math.round(dx * 0.6);
      applyDrag(r => {
        const t = r.turns[idx];
        if (!t) return;
        t.deg = clamp(drag.origDeg + deltaDeg, LIMITS.MIN_TURN_DEG, LIMITS.MAX_TURN_DEG);
      });
    } else if (drag.handle.id === 'width-from' || drag.handle.id === 'width-to') {
      const idx = drag.handle.index;
      const { wx, wz } = planToWorld(x, y, rect.width, rect.height);
      const s = Math.round(nearestS(wx, wz));
      applyDrag(r => {
        const w = r.widths[idx];
        if (!w) return;
        if (drag.handle.id === 'width-from') w.from = clamp(s, 0, w.to - 1);
        else w.to = clamp(s, w.from + 1, Math.max(w.from + 1, Math.round(track?.length || LIMITS.MAX_COURSE_LENGTH)));
      });
    } else if (drag.handle.id === 'width-half') {
      const idx = drag.handle.index;
      const { cx, cz, nx, nz } = drag.handle;
      const { wx, wz } = planToWorld(x, y, rect.width, rect.height);
      const dist = Math.abs((wx - cx) * nx + (wz - cz) * nz);
      applyDrag(r => {
        const w = r.widths[idx];
        if (!w) return;
        w.half = clamp(Math.round(dist * 2) / 2, LIMITS.MIN_HALF_WIDTH, LIMITS.MAX_HALF_WIDTH);
      });
    }
  });

  planCanvas.addEventListener('pointerup', e => {
    if (!drag || drag.view !== 'plan') return;
    const wasTap = drag.pan && !drag.moved;
    const rect = planCanvas.getBoundingClientRect();
    drag = null;
    if (wasTap) {
      const picked = pickPlanPiece(e.clientX - rect.left, e.clientY - rect.top);
      if (picked) store.select(picked);
    }
  });

  planCanvas.addEventListener('pointercancel', () => { if (drag?.view === 'plan') drag = null; });

  planCanvas.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    planCam.scale = clamp(planCam.scale * factor, 0.05, 20);
    drawPlan();
  }, { passive: false });

  // --- Elevation canvas pointer events ---
  function sculptAt(s, now, e) {
    if (!drag || !drag.sculpt) return;
    const dt = clamp((now - drag.lastT) / 1000, 1 / 120, 0.06);
    const mode = e.shiftKey ? 'smooth' : e.altKey ? 'flatten' : drag.mode;
    const radius = Math.max(2, ground.size);
    const L = drag.work.length - 1;
    const target = clamp(s, 0, L);
    const steps = Math.max(1, Math.ceil(Math.abs(target - drag.lastS) / Math.max(1, radius * 0.5)));
    const stepDt = dt / steps;
    for (let k = 1; k <= steps; k++) {
      const sk = drag.lastS + (target - drag.lastS) * (k / steps);
      const targetH = mode === 'flatten' ? (drag.targetH ?? heightAt(drag.work, sk)) : null;
      applyDab(drag.work, sk, mode, { radius, strength: ground.strength, dt: stepDt, targetH, snap: ground.snap });
    }
    drag.lastS = target;
    drag.lastT = now;
    if (!commitHeights(drag.work, drag)) {
      // Keep the working curve equal to the last legal recipe.
      drag.work = Array.from(track.h);
    }
  }

  elevCanvas.addEventListener('pointerdown', e => {
    const rect = elevCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    elevCanvas.setPointerCapture(e.pointerId);

    if (ground.on && track) {
      const { s } = screenToElev(x, y, rect.width, rect.height);
      const L = track.length;
      const sc = clamp(s, 0, L);
      if (e.button !== 0) {
        // Right / middle drag still pans while shaping.
        drag = { view: 'elev', pan: true, moved: false, startX: x, startY: y, origSMin: elevCam.sMin, origSMax: elevCam.sMax };
        return;
      }
      if (ground.mode.startsWith('stamp-')) {
        const next = stampHeights(Array.from(track.h), ground.mode, sc, ground.size);
        hover = { s: sc, x, y };
        if (!commitHeights(next, null)) {
          notify?.('That shape breaks a recipe limit. Try a smaller size or move it.');
        }
        drawElev();
        return;
      }
      const base = Array.from(track.h);
      drag = {
        view: 'elev',
        sculpt: true,
        mode: ground.mode,
        lastS: sc,
        lastT: performance.now(),
        began: false,
        work: base.slice(),
        targetH: ground.mode === 'flatten' ? heightAt(base, sc) : null,
      };
      hover = { s: sc, x, y };
      sculptAt(sc, performance.now(), e);
      return;
    }

    const handle = nearestHandle(elevHandles, x, y);
    if (handle) {
      drag = { view: 'elev', handle, startX: x, startY: y, began: false };
      return;
    }
    drag = { view: 'elev', pan: true, moved: false, startX: x, startY: y, origSMin: elevCam.sMin, origSMax: elevCam.sMax };
  });

  elevCanvas.addEventListener('pointermove', e => {
    const rect = elevCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (!drag || drag.view !== 'elev') {
      if (ground.on && track) {
        const { s, elev } = screenToElev(x, y, rect.width, rect.height);
        hover = { s, elev, x, y };
        drawElev();
      }
      return;
    }
    const dx = x - drag.startX;
    const dy = y - drag.startY;
    if (drag.sculpt) {
      const { s } = screenToElev(x, y, rect.width, rect.height);
      hover = { s, x, y };
      sculptAt(s, performance.now(), e);
      return;
    }
    if (drag.pan) {
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      const sSpan = drag.origSMax - drag.origSMin;
      const ds = -(dx / Math.max(1, rect.width - 60)) * sSpan;
      elevCam.sMin = drag.origSMin + ds;
      elevCam.sMax = drag.origSMax + ds;
      drawElev();
      return;
    }
    if (drag.handle.id === 'grade-end') {
      const idx = drag.handle.index;
      const { s, elev } = screenToElev(x, y, rect.width, rect.height);
      const newLen = clamp(Math.round(s - drag.handle.startS), LIMITS.MIN_GRADE_LEN, LIMITS.MAX_GRADE_LEN);
      // Positive grade = downhill
      const newGrade = clamp(Math.round(((drag.handle.startH - elev) / Math.max(1, newLen)) * 100) / 100, LIMITS.MIN_GRADE, LIMITS.MAX_GRADE);
      applyDrag(r => {
        const g = r.grades[idx];
        if (!g) return;
        g.len = newLen;
        g.grade = newGrade;
      });
    } else if (drag.handle.id === 'jump-height') {
      const idx = drag.handle.index;
      const { elev } = screenToElev(x, y, rect.width, rect.height);
      const newH = clamp(Math.round((elev - drag.handle.baseH + (drag.handle.liftM || 0)) * 10) / 10, LIMITS.MIN_JUMP_HEIGHT, LIMITS.MAX_JUMP_HEIGHT);
      applyDrag(r => {
        const j = r.jumps[idx];
        if (!j) return;
        j.height = newH;
      });
    } else if (drag.handle.id === 'jump-len') {
      const idx = drag.handle.index;
      const { s } = screenToElev(x, y, rect.width, rect.height);
      applyDrag(r => {
        const j = r.jumps[idx];
        if (!j) return;
        const maxDown = Math.max(0, Math.min(LIMITS.MAX_JUMP_SEG, (track?.length || 0) - j.at - j.up - j.table));
        j.down = clamp(Math.round((s - j.at - j.up - j.table) * 2) / 2, 0, maxDown);
      });
    }
  });

  elevCanvas.addEventListener('pointerup', e => {
    if (!drag || drag.view !== 'elev') return;
    const wasTap = drag.pan && !drag.moved;
    const rect = elevCanvas.getBoundingClientRect();
    drag = null;
    if (wasTap) {
      const picked = pickElevPiece(e.clientX - rect.left);
      if (picked) store.select(picked);
    }
  });

  elevCanvas.addEventListener('pointercancel', () => { if (drag?.view === 'elev') drag = null; });

  elevCanvas.addEventListener('pointerleave', () => {
    if (drag) return;
    if (hover) { hover = null; drawElev(); }
  });

  elevCanvas.addEventListener('contextmenu', e => { if (ground.on) e.preventDefault(); });

  elevCanvas.addEventListener('wheel', e => {
    e.preventDefault();
    const span = elevCam.sMax - elevCam.sMin;
    const center = (elevCam.sMin + elevCam.sMax) / 2;
    const nextSpan = clamp(span * (e.deltaY < 0 ? 0.85 : 1.18), 40, 8000);
    elevCam.sMin = center - nextSpan / 2;
    elevCam.sMax = center + nextSpan / 2;
    drawElev();
  }, { passive: false });

  // Re-render on resize / theme change / store updates
  const ro = new ResizeObserver(() => render());
  ro.observe(planCanvas);
  ro.observe(elevCanvas);

  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener?.('change', render);

  let prevRecipe = store.getState().recipe;
  store.subscribe(st => {
    if (st.recipe !== prevRecipe) {
      prevRecipe = st.recipe;
      track = safeBuildCourse(st.recipe);
      if (!drag) fitElev();
    }
    render();
  });

  return {
    fitAll: () => {
      fitPlan();
      fitElev();
      render();
    },
    zoomPlan: factor => {
      planCam.scale = clamp(planCam.scale * factor, 0.05, 20);
      drawPlan();
    },
    zoomElev: factor => {
      const span = elevCam.sMax - elevCam.sMin;
      const center = (elevCam.sMin + elevCam.sMax) / 2;
      const next = clamp(span / factor, 40, 8000);
      elevCam.sMin = center - next / 2;
      elevCam.sMax = center + next / 2;
      drawElev();
    },
    /** Update ground shaping settings: { on, mode, size, strength, snap }. */
    setGround: partial => {
      Object.assign(ground, partial);
      if (!ground.on) { hover = null; if (drag?.sculpt) drag = null; }
      elevCanvas.classList.toggle('is-shaping', !!ground.on);
      drawElev();
    },
    getGround: () => ({ ...ground }),
    render,
  };
}
