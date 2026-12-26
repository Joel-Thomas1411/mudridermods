# Repository map (from CodeGraph)

Built from the CodeGraph index of this repo (`codegraph status`, `files`, `query`, `callers`, `callees`, `node`, `explore`, `cycles`).
Index at the time of writing: 212 files, 41,528 nodes, 184,286 edges, JavaScript only.

## 1. Architecture summary

| Area | Main files | What it does |
| --- | --- | --- |
| Shared recipe rules | `shared/recipe.mjs` | `validateRecipe`, `canonicalize`, `courseLength`, `LIMITS`, `SURFACES`. Zero dependencies. Used by the editor, the Worker and the game. |
| Course and terrain builder | `site/game/community/courseBuilder.js` | `buildCourse(recipe)` (track line, heights, turns, bank, jumps, widths, surfaces) and `buildGenericTerrain(track)` (heightmap `DemData`). Shared by the game page, the community browser and the editor. |
| Cloudflare Worker API | `server/worker.mjs` | Default `fetch` handler routes `/api/leaderboard`, `/api/levels/*`, `/api/admin/*`, `/game/custom`, `/api/multiplayer/*` (WebSocket) and static assets. Also defines the `RideRoom` Durable Object (rooms, chat, game modes) and helpers `validRoom`, `validPose`, `cleanChat`, `isLive`. Entry point from `wrangler.live.jsonc` (`"main": "server/worker.mjs"`). |
| Community levels API | `server/levels.mjs` | `levels(request, env)` handles publish, list, get, delete, play, like, report, admin status. Calls `validateRecipe`, `canonicalize`, `courseLength` from `shared/recipe.mjs` and `cleanChat` from `worker.mjs`. |
| Leaderboard API | `server/leaderboard.mjs` | `leaderboard(request, env)`. |
| Multiplayer game modes | `server/tag.mjs`, `server/race.mjs`, `server/timeattack.mjs`, `server/ctf.mjs`, `server/tricks.mjs` | Pure state machines and helpers called by `RideRoom` in `worker.mjs`. `tag.mjs` holds the shared `hostOf`; `timeattack.mjs` also uses `trustedMs` from `race.mjs`. |
| Game front end | `site/index.html`, `site/game/index.html`, `site/game/assets/*` | Built React game bundle (versioned `v40`..`v45` copies in `assets/`), `standalone.js`, and route modules (`GameHomePage`, `*Page` files, `CustomMapPage`). `CustomMapPage.js` loads/validates a recipe, calls `buildCourse` and `buildGenericTerrain`, then mounts `GameEngine`. |
| Community UI | `site/game/community-ui.js` (+ `.css`) | Loaded by `site/index.html`; renders community map cards using `buildCourse` from `courseBuilder.js`. |
| Other game UI modules | `site/game/community/recipe.mjs`, `collisions.js`, `community-ui.js`, `ctf-ui.js`, `leaderboard.js`, `modes-ui.js`, `music.js`, `race-ui.js`, `standalone.js`, `tag-ui.js`, `timeattack-ui.js`, `tricks-ui.js`, `ghost.js`, `easter.js`, `multiplayer-v4*.js` | Client-side helpers for modes, audio, ghost runs and multiplayer. |
| Level editor | `editor/index.html` -> `editor/src/main.js` | Shell, palette, piece list, summary, inspector, dialogs, Test Ride. Uses Vite aliases `@recipe` -> `shared/recipe.mjs` and `@course-builder` -> `site/game/community/courseBuilder.js` (`editor/vite.config.js`). Builds to `site/level-editor/`. |
| Editor state | `editor/src/store.js` | Recipe state, undo/redo, autosave (`localStorage`), piece CRUD, quick start, import/export, Test Ride draft. Calls `validateRecipe`, `courseLength`, `LIMITS` and exports `gradeSpans`. |
| Editor views | `editor/src/views.js` | Plan and elevation canvases with drag handles. Calls `buildCourse` through `safeBuildCourse`. |
| Editor publishing | `editor/src/publish.js` | Publish dialog, My levels, remix (`?remix=`), creator cleared check. Calls `canonicalize`, `validateRecipe` and `/api/levels`. |
| Editor UI helpers | `editor/src/ui.js`, `editor/src/styles.css` | Material 3 element wrappers and the dark game theme CSS. |
| Scripts | `scripts/sync-shared.mjs`, `scripts/update-audit.mjs`, `scripts/local-dev/*` | Copy `shared/recipe.mjs` to `site/game/community/recipe.mjs`; update audit; local Worker dev entry, config and schema. |
| Tests | `test.mjs`, `test-*.js/.mjs` | Node test scripts for multiplayer modes, collisions, leaderboard, map change, music, tricks, CTF and time attack. |

## 2. Module flow

```mermaid
flowchart TD
  subgraph Config["Build and deploy entry points"]
    W1["wrangler.live.jsonc<br/>main: server/worker.mjs"]
    W2["wrangler.jsonc<br/>main: src/worker.js (file not present)"]
    EH["editor/index.html"] --> EM["editor/src/main.js"]
    GH["site/index.html<br/>site/game/index.html"] --> GAssets["site/game/assets/*<br/>React game bundle v45"]
    GH --> CUI["site/game/community-ui.js"]
  end

  subgraph Server["server/"]
    WORKER["server/worker.mjs<br/>fetch router + RideRoom Durable Object"]
    LEVELS["server/levels.mjs<br/>/api/levels + /api/admin"]
    LB["server/leaderboard.mjs"]
    TAG["server/tag.mjs<br/>hostOf"]
    RACE["server/race.mjs"]
    TA["server/timeattack.mjs"]
    CTF["server/ctf.mjs"]
    TRICKS["server/tricks.mjs"]
    WORKER --> LEVELS
    WORKER --> LB
    WORKER --> TAG
    WORKER --> RACE
    WORKER --> TA
    WORKER --> CTF
    WORKER --> TRICKS
    LEVELS -->|"cleanChat"| WORKER
    RACE -->|"hostOf"| TAG
    TA -->|"hostOf"| TAG
    TA -->|"trustedMs"| RACE
    CTF -->|"hostOf, isLive"| TAG
    TRICKS -->|"hostOf"| TAG
  end

  subgraph Shared["shared/ and building blocks"]
    RECIPE["shared/recipe.mjs<br/>validateRecipe, canonicalize, courseLength, LIMITS"]
    COURSE["site/game/community/courseBuilder.js<br/>buildCourse, buildGenericTerrain"]
    COPY["site/game/community/recipe.mjs<br/>identical copy of shared/recipe.mjs"]
    SYNC["scripts/sync-shared.mjs"] -->|"copies"| COPY
  end

  subgraph Editor["editor/src/"]
    STORE["store.js"]
    VIEWS["views.js"]
    PUBLISH["publish.js"]
    UI["ui.js"]
    THREE["three.js viewport (planned, commit 2)"]
  end

  subgraph GamePage["Game front end"]
    CMP["site/game/community/CustomMapPage.js"]
    ASSETS["site/game/assets/index-ByG3KMXG-v45.js<br/>router: /game/custom -> CustomMapPage"]
  end

  W1 --> WORKER
  LEVELS -->|"validateRecipe, canonicalize, courseLength"| RECIPE
  EM --> STORE
  EM --> VIEWS
  EM --> PUBLISH
  EM --> UI
  STORE -->|"validateRecipe, courseLength, LIMITS"| RECIPE
  PUBLISH -->|"canonicalize, validateRecipe"| RECIPE
  PUBLISH -->|"fetch /api/levels"| LEVELS
  VIEWS -->|"buildCourse"| COURSE
  VIEWS -->|"gradeSpans"| STORE
  EM -.->|"planned import"| THREE
  THREE -.->|"buildCourse, buildGenericTerrain"| COURSE
  EM -->|"Test Ride redirect to /game/custom?draft="| CMP
  ASSETS --> CMP
  CMP -->|"validateRecipe, canonicalize"| COPY
  CMP -->|"buildCourse, buildGenericTerrain"| COURSE
  CUI -->|"buildCourse"| COURSE
```

`src/worker.js` is named as `main` in `wrangler.jsonc` but is not in the CodeGraph index or the repo. The live Worker entry is `server/worker.mjs`.

## 3. Dependencies, couplings and cycles

- **One import cycle (CodeGraph `cycles`):** `server/worker.mjs` <-> `server/levels.mjs`. `worker.mjs` imports `levels` from `levels.mjs`; `levels.mjs` imports `cleanChat` from `worker.mjs`. `levels.mjs` only uses `cleanChat` inside its request handler, so the cycle does not break module loading, but it couples the API module to the Worker file. Moving `cleanChat` to its own module would remove it.
- **Shared host helper:** `server/tag.mjs` is a hub. `race.mjs`, `timeattack.mjs`, `ctf.mjs`, `tricks.mjs` and `worker.mjs` all call `hostOf` from it (18 callers found by CodeGraph). `timeattack.mjs` also calls `trustedMs` from `race.mjs`.
- **Duplicated recipe definitions:** CodeGraph shows two definitions of `validateRecipe` and `canonicalize`: `shared/recipe.mjs` and `site/game/community/recipe.mjs`. The files are byte-identical, and `scripts/sync-shared.mjs` copies the shared file over the site copy. Forgetting to run the sync after editing `shared/recipe.mjs` would let the game validate against stale rules.
- **Editor aliases:** the editor imports shared code through Vite aliases (`@recipe`, `@course-builder`). It does not fork `validateRecipe` or `buildCourse`, which matches the plan rules.
- **Generated bundles in the index:** `site/game/assets/*` holds four versioned copies (`v40`, `v41`, `v44`, `v45`) of every page chunk, and `site/level-editor/assets/*` holds built editor output. CodeGraph indexes these as many files with thousands of symbols. They are build output, not source of truth.
- **Entry point mismatch:** `wrangler.jsonc` points `main` to `src/worker.js`, which is not present. `wrangler.live.jsonc` points to `server/worker.mjs`. Check which config the deploy uses before changing Worker code.
