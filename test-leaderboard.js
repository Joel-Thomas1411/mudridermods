import assert from 'node:assert/strict';
import {periodStart} from './server/leaderboard.mjs';
// Wednesday 16 December 2026, 12:00 UTC. Boards reset at midnight UTC+8 (16:00 UTC).
const now=Date.UTC(2026,11,16,12),at=(m,d)=>Date.UTC(2026,m,d,16)/1000;
assert.equal(periodStart('day',now),at(11,15));
assert.equal(periodStart('week',now),at(11,13));
assert.equal(periodStart('month',now),at(10,30));
assert.equal(periodStart('all',now),0);
console.log('Leaderboard periods reset on time.');
