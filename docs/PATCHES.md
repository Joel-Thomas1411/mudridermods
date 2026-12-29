# Bundle Patches

Minimal patches applied to compiled bundles under `site/game/assets/`. Re-apply these if the upstream bundle is replaced.

## 1. `/game/custom` lazy route
- **File:** `site/game/assets/index-ByG3KMXG-v45.js`
- **Why:** Register `/game/custom` in React Router so navigating to `/game/custom` loads `site/game/community/CustomMapPage.js` inside the SPA without duplicating the app shell.
- **Note on `window.__mrAudit`:** Checked `site/index.html` and `site/game/index.html`. `__mrAudit` only runs inside `diagnostics.fail` when `code === 'SCRIPT_LOAD_FAILED'`; it **does not block** game startup. After patching, run `node scripts/update-audit.mjs` so the stored SHA-256 hash and byte size stay accurate.

### Edit 1a — declare lazy component
- **Before:**
  ```js
  Xg=Z(()=>Q(()=>import("./WhiteRidge2Page-DPZC3c_i-v45.js"),__vite__mapDeps([36,1,2,3,4,5,21,6,7,8,9,10,11,22,12,24])));
  ```
- **After:**
  ```js
  Xg=Z(()=>Q(()=>import("./WhiteRidge2Page-DPZC3c_i-v45.js"),__vite__mapDeps([36,1,2,3,4,5,21,6,7,8,9,10,11,22,12,24]))),MrCustom=Z(()=>import("../community/CustomMapPage.js"));
  ```

### Edit 1b — add `<Route path="/game/custom">`
- **Before:**
  ```js
  y.jsx(z,{path:"/game/snow2",element:y.jsx(wn,{to:"/game/snow",replace:!0})}),!1,y.jsx(z,{path:"*",element:y.jsx(gn,{})})
  ```
- **After:**
  ```js
  y.jsx(z,{path:"/game/snow2",element:y.jsx(wn,{to:"/game/snow",replace:!0})}),y.jsx(z,{path:"/game/custom",element:y.jsx(MrCustom,{})}),y.jsx(z,{path:"*",element:y.jsx(gn,{})})
  ```

### How to re-apply
1. Apply Edit 1a and Edit 1b above to the new `index-*-v*.js` bundle (using an unused identifier if `MrCustom` is taken).
2. Run `node scripts/update-audit.mjs` to refresh `site/index.html` and `site/game/index.html`.
3. Confirm `/game/custom` and `/game/custom/` remain in `site/_redirects`.

## 2. Community buttons on the homescreen
- `site/index.html`, `site/game/index.html`: added `community-ui.css` and `community-ui.js` (`?v=50`) before `</body>`. The buttons sit inside `.g-home-menu` and use the game's menu item look.

## 3. Longer room code field
- `site/game/assets/GameHomePage-B2r3kTXe-v45.js`: `autoComplete:"off",maxLength:24` -> `maxLength:32`, so `<levelId>-<code>` (27 characters) fits.

## 4. Replay downloads from this server
- **File:** `site/game/assets/ScoredFinish-C9VPzTph-v45.js`
- **Why:** the game builds leaderboard replay URLs from an Aliyun OSS host (`https://mudrider.oss-cn-beijing.aliyuncs.com`). Replays are now stored in our D1 database and served by the Worker at `/game-replays/<id>/<track>.mdr`.
- **Before:** ``k0=`https://${b0}.${v0}.aliyuncs.com` ``
- **After:** `k0=location.origin`
- **Also needed:** `/api/ghosts` and `/game-replays/*` in `run_worker_first` in `wrangler.live.jsonc`, and the `ghosts` tables from `scripts/local-dev/migrations/002-ghosts.sql` (or `schema.sql` on a new database) in D1.
- **Re-apply:** replace the same line in a new `ScoredFinish-*-v*.js` bundle, then run `node scripts/update-audit.mjs`. The replay path rule (`Da` in the same bundle) already accepts `game-replays/<uuid>/<track>.mdr`.
