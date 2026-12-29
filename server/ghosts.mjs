// Leaderboard run replays: POST /api/ghosts stores a run replay, GET /game-replays/<id>/<track>.mdr serves it.
// The path shape matches the game's own replay_path rule, so the client fetches it without any change.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PATH = /^\/game-replays\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([a-z0-9_]+)\.mdr$/;
const MAX_BODY = 1_500_000, MAX_REPLAY = 1_000_000, MAX_META = 8_000_000;
const PER_PLAYER_DAY = 20, PER_IP_DAY = 60;
const MAGIC = [77, 68, 82, 80]; // "MDRP"
const FORMAT = 1, PHYSICS = 1;

const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (message, status = 400) => json({ message }, status);
const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
const sha = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), b => b.toString(16).padStart(2, '0')).join('');

export const replayPath = (id, track) => `game-replays/${id}/${track}.mdr`;

async function body(request) {
  const reader = request.body?.getReader();
  const chunks = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) { await reader.cancel(); return { error: fail('Request is too large', 413) }; }
    chunks.push(value);
  }
  try {
    const data = JSON.parse(await new Blob(chunks).text());
    if (data && typeof data === 'object' && !Array.isArray(data)) return { data };
  } catch {}
  return { error: fail('Bad JSON') };
}

async function gunzip(input, max) {
  if (typeof DecompressionStream === 'undefined') return null;
  const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } catch { return null; }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

// Read the JSON header at the start of a replay file. Rejects bad magic bytes, old formats and oversized gzip data.
async function replayMeta(bytes) {
  if (bytes.length < 20 || bytes.length > MAX_REPLAY) return null;
  if (!MAGIC.every((b, i) => bytes[i] === b) || bytes[4] !== FORMAT || bytes[5] > 1) return null;
  let payload = bytes.subarray(6);
  if (bytes[5] === 1) {
    payload = await gunzip(payload, MAX_META);
    if (!payload) return null;
  }
  if (payload.length < 8) return null;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const length = view.getUint32(0, true); // the game writes little-endian u32
  if (length < 2 || length > 8192 || 4 + length > payload.length) return null;
  try { return JSON.parse(new TextDecoder().decode(payload.subarray(4, 4 + length))) } catch { return null }
}

async function upload(request, env, url) {
  if (request.headers.get('Origin') !== url.origin) return fail('Not allowed', 403);
  if (!env.IP_SALT) return fail('Replays are not set up', 503);
  const { data, error } = await body(request);
  if (error) return error;
  const { runId, playerId, replay } = data;
  if (!Number.isInteger(runId) || runId < 1 || typeof playerId !== 'string' || !UUID.test(playerId)) return fail('Bad request');
  if (typeof replay !== 'string' || replay.length > Math.ceil(MAX_REPLAY * 4 / 3) + 4) return fail('Replay is too large', 413);
  let bytes;
  try { bytes = Uint8Array.from(atob(replay), c => c.charCodeAt(0)) } catch { return fail('Bad replay') }
  const meta = await replayMeta(bytes);
  if (!meta) return fail('Bad replay');
  const run = await env.DB.prepare('SELECT id, player_id, track, time_ms, created_at FROM runs WHERE id = ?1').bind(runId).first();
  if (!run || run.player_id !== playerId) return fail('Run not found', 404);
  if (run.created_at < Math.floor(Date.now() / 1000) - 1800) return fail('Run is too old', 409);
  if (meta.physics !== PHYSICS || meta.format !== FORMAT || meta.elapsedMs !== run.time_ms
    || !Number.isInteger(meta.steps) || meta.steps < 1 || meta.steps > 600000) return fail('Replay does not match that run');
  const existing = await env.DB.prepare('SELECT id FROM ghosts WHERE run_id = ?1').bind(runId).first();
  if (existing) return json({ ok: true, id: existing.id });
  const ip = await sha((request.headers.get('CF-Connecting-IP') || '') + env.IP_SALT);
  const slot = await env.DB.prepare(`INSERT INTO ghost_log (player_id,ip_hash,created_at) SELECT ?1,?2,unixepoch()
    WHERE (SELECT COUNT(*) FROM ghost_log WHERE player_id=?1 AND created_at>unixepoch()-86400)<?3
    AND (SELECT COUNT(*) FROM ghost_log WHERE ip_hash=?2 AND created_at>unixepoch()-86400)<?4`)
    .bind(playerId, ip, PER_PLAYER_DAY, PER_IP_DAY).run();
  if (!slot.meta.changes) return fail('Replay limit reached. Try again later.', 429);
  const id = crypto.randomUUID();
  try {
    await env.DB.prepare('INSERT INTO ghosts (id,run_id,track,player_id,bytes) VALUES (?1,?2,?3,?4,?5)')
      .bind(id, runId, run.track, playerId, bytes).run();
  } catch (e) {
    if (/no such table|ghosts/i.test(String(e?.message || ''))) return fail('Replays are not enabled on the server yet. Run the database migration.', 503);
    throw e;
  }
  return json({ ok: true, id }, 201);
}

async function file(env, id, track) {
  const row = await env.DB.prepare('SELECT track, bytes FROM ghosts WHERE id = ?1').bind(id).first();
  if (!row || row.track !== track) return notFound();
  const body = row.bytes instanceof ArrayBuffer ? row.bytes : new Uint8Array(row.bytes).buffer;
  return new Response(body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.byteLength),
      'Cache-Control': 'public, max-age=31536000, immutable', // a replay id never changes
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function ghosts(request, env) {
  if (!env.DB) return fail('Database is not set up', 503);
  const url = new URL(request.url);
  try {
    if (url.pathname === '/api/ghosts') {
      if (request.method !== 'POST') return fail('Method not allowed', 405);
      return await upload(request, env, url);
    }
    const match = PATH.exec(url.pathname);
    if (match && request.method === 'GET') return await file(env, match[1], match[2]);
    return notFound();
  } catch (e) {
    console.error('ghosts', e?.message);
    return fail('Something went wrong', 500);
  }
}
