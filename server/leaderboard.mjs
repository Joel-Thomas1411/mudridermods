// Public leaderboard stored in D1 (binding DB, table in schema.sql). Each player appears once per board, with their best run.
import { replayPath } from './ghosts.mjs';
const TRACKS = new Set(["city_stairs_v2", "dream_track_v1", "fulong_aline_d1", "ground_skills_v1", "harbor_yard_v1", "indoor_hall_v1", "natural_selection_v1", "rampage_v1", "skills_park_v1", "timber_shore_v1", "valparaiso_urban_v1", "white_ridge_v2"]);
const UTC8 = 8 * 3600e3; // Boards reset at midnight UTC+8, matching the countdown the game shows.

const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (message, status = 400) => json({ message }, status);
const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function periodStart(period, now = Date.now()) {
  if (!['day', 'week', 'month'].includes(period)) return 0;
  const d = new Date(now + UTC8);
  let day = d.getUTCDate();
  if (period === 'week') day -= (d.getUTCDay() + 6) % 7; // Monday
  if (period === 'month') day = 1;
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day) - UTC8) / 1000);
}

// What other players see instead of the private ID.
async function publicId(id) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return Array.from(new Uint8Array(hash).slice(0, 8), b => b.toString(16).padStart(2, '0')).join('');
}

async function knownTrack(track, db) {
  if (TRACKS.has(track)) return true;
  const id = /^custom_([0-9a-f]{16})$/.exec(track)?.[1];
  return !!id && !!(await db.prepare("SELECT 1 FROM levels WHERE id = ?1 AND status = 'published'").bind(id).first());
}

async function list(url, db) {
  const track = url.searchParams.get('track');
  if (!(await knownTrack(track, db))) return json([]);
  const order = alias => (url.searchParams.get('mode') === 'time'
    ? `${alias}time_ms ASC, ${alias}id ASC`
    : `${alias}score DESC, ${alias}time_ms ASC, ${alias}id ASC`);
  const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 50));
  const bind = db.prepare(`SELECT b.*, g.id AS ghost_id FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY ${order('')}) AS place
       FROM runs WHERE track = ?1 AND created_at >= ?2) b LEFT JOIN ghosts g ON g.run_id = b.id
       WHERE b.place = 1 ORDER BY ${order('b.')} LIMIT ?3`).bind(track, periodStart(url.searchParams.get('period')), limit);
  let results;
  try { results = (await bind.all()).results; }
  catch (e) {
    // The ghosts table may not exist until the migration runs. The board still works without replay links.
    if (!/no such table/i.test(String(e?.message || ''))) throw e;
    results = (await db.prepare(`SELECT * FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY ${order('')}) AS place
       FROM runs WHERE track = ?1 AND created_at >= ?2) WHERE place = 1 ORDER BY ${order('')} LIMIT ?3`)
      .bind(track, periodStart(url.searchParams.get('period')), limit).all()).results;
  }
  return json(await Promise.all(results.map(async (row, i) => ({
    rank: i + 1, run_id: row.id, user_id: await publicId(row.player_id), username: row.name,
    elapsed_ms: row.time_ms, score: row.score, style_score: row.score, crashes: row.crashes,
    created_at: new Date(row.created_at * 1000).toISOString(),
    replay_path: row.ghost_id ? replayPath(row.ghost_id, row.track) : null,
  }))));
}

async function save(request, url, db) {
  if (request.headers.get('Origin') !== url.origin) return fail('Not allowed', 403);
  const text = await request.text();
  if (text.length > 1000) return fail('Too large', 413);
  let run;
  try { run = JSON.parse(text); } catch { return fail('Bad request'); }
  const name = typeof run?.name === 'string' ? run.name.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() : '';
  if (!name || name.length > 20) return fail('Names are 1 to 12 characters');
  if (typeof run.playerId !== 'string' || !/^[0-9a-f-]{36}$/.test(run.playerId) || !(await knownTrack(run.track, db))
    || !whole(run.timeMs, 1000, 3600e3) || !whole(run.score, 0, 1e7) || !whole(run.crashes, 0, 1e4)) return fail('That run is not valid');
  const recent = await db.prepare('SELECT 1 FROM runs WHERE player_id = ?1 AND created_at > unixepoch() - 3 LIMIT 1').bind(run.playerId).first();
  if (recent) return fail('Wait a moment, then try again', 429);
  const made = await db.prepare('INSERT INTO runs (player_id, name, track, time_ms, score, crashes) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(run.playerId, name, run.track, run.timeMs, run.score, run.crashes).run();
  return json({ ok: true, runId: made.meta?.last_row_id ?? null }, 201);
}

export async function leaderboard(request, env) {
  if (!env.DB) return fail('Leaderboard database is not set up', 503);
  const url = new URL(request.url);
  if (request.method === 'GET') return list(url, env.DB);
  if (request.method === 'POST') return save(request, url, env.DB);
  return fail('Method not allowed', 405);
}