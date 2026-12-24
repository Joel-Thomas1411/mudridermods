# Progress (community maps)
## Audit 2026-12-24
- Done: shared/recipe.mjs, /game/custom loader, editor core (builds).
- Missing: Worker API, editor publishing/My levels/remix, homescreen (task 3), multiplayer (4), plumbing/docs (5), security review (6). docs/FINDINGS.md does not exist.

## Task 1 (Worker API): done
- server/levels.mjs, custom_<id> leaderboard tracks, local D1 + schema.sql, docs/MODERATION.md.
- Verified with curl on Linux (not PowerShell). /game/custom?level= only checked for HTTP 200, not ridden.

## Task 2 (editor publishing): written and builds, NOT tried in a browser
- editor/src/publish.js: Publish dialog, playerId, My levels (a dialog, not a separate page), drafts, ?remix=.
- CustomMapPage writes mrfinish:mr-draft-test {ms, course}; used only if the course is unchanged.

## Task 3 (homescreen): done
## Task 4 (community multiplayer): done for join and rooms
- Checked headless: host, invite link, typed code, 2 riders, built-in room still connects.
- Fixed: published levels with jumps (lane: null) failed to load.
- Not checked: Race/Time Attack finish, leaderboard save, removed-level join refusal.
- Skipped: Community section in the MultiplayerPanel picker, per-level best times list, replays/ghosts, numeric room moving to a community map.

## Next
Task 5: plumbing and docs (bump versions of multiplayer-v45.js, modes-ui.js, CustomMapPage.js). Then task 6.

## Known problems
- No admin list of pending levels.
- playerId is client-chosen, so play/like/report limits can be bypassed with new ids. Only publishing is also limited by IP.
- The real Worker config must bundle server/levels.mjs and shared/recipe.mjs (normal wrangler bundling does).