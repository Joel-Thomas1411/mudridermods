# Level Editor Plan (Step 3)

Status: commits 1–5 done, plus the extra 3D pass, Models sidebar, Official preview, sidebar models in the official game and published levels. Next: commit 6 (preview and extras), then commit 7 (warnings and polish, build and commit `site/level-editor/`). Commits 1–7 rebuild the level editor in `editor/src/` and output to `site/level-editor/`.

## Rules for every commit

- Do not add new recipe fields. Old levels must load unchanged.
- Loading, selecting or viewing a level must never change any values. Snapping applies only to what the user drags.
- Never silently clamp or move pieces when the course gets shorter. List which pieces are affected, and make the whole change one undo step.
- Call `validateRecipe` during drags and stop handles at legal limits.
- "Preview from here" is a camera flythrough only, labelled "Preview from here". It never writes `mrfinish` and never earns "creator cleared". Ask before adding a playable ride from mid-track.
- The 3D preview must use the same terrain and course code as `CustomMapPage` (`buildCourse` and `buildGenericTerrain`), not a separate track ribbon.
- Run `npm run editor:build` before each stop (after commits 2, 4 and 7) and commit the built `site/level-editor/` output in commit 7.

## Commits

1. **Scaffold**: add `three`, new app shell and game theme CSS. Existing features still work. *(done)*
2. **3D viewport**: scene from `buildCourse` and `buildGenericTerrain` (same as `CustomMapPage`, no separate ribbon), markers, orbit/pan/zoom, Fit, follow camera, plan view toggle. **Stop: build, screenshots.** *(done)*
3. **Palette and inspector**: icons with full labels, sliders + exact number fields, piece list, selection, floating Delete/Duplicate toolbar. *(done)*
4. **Placing**: palette click and drag, ghost preview, snapping, drag position along the track. **Stop: build, screenshots.** *(done)*
5. **Handles**: length, height, width, turn angle, with one-step undo per drag. *(done)*
6. **Preview and extras**: "Preview from here" (camera only), full flythrough, templates, keyboard shortcuts. *(next)*
7. **Warnings and polish**: rideability warnings, phone layout, check import/export, autosave, publish and My levels. Run `npm run editor:build` and commit `site/level-editor/`. **Stop: build, screenshots.**

## Shared code

- Recipe validation and limits: `shared/recipe.mjs` (`validateRecipe`, `LIMITS`), aliased as `@recipe` in `editor/vite.config.js`.
- Course and terrain: `site/game/community/courseBuilder.js` (`buildCourse`, `buildGenericTerrain`), aliased as `@course-builder`.
- The editor must not fork these functions.

## Current editor files

- `editor/src/main.js`: shell, palette, piece list, summary, inspector, dialogs, Test Ride.
- `editor/src/store.js`: recipe state, undo/redo, autosave, piece CRUD, quick start, import/export, Test Ride draft.
- `editor/src/views.js`: plan and elevation canvases with drag handles.
- `editor/src/publish.js`: publish dialog, My levels, remix, creator cleared check.
- `editor/src/ui.js`: Material wrappers.
- `editor/src/styles.css`: theme and layout.
- `editor/src/viewport.js`: three.js 3D viewport (commit 2). Terrain mesh from `buildGenericTerrain`; course ribbon and markers from `buildCourse`; OrbitControls orbit/pan/zoom; Fit; Follow (keeps the camera on the selected piece); click a marker to select it.

## Progress notes

- Commit 1 `4ec55ac`: scaffold (three installed, new shell header, dark game theme CSS). Build passed.
- Commit 2: 3D viewport in `editor/src/viewport.js`, wired into `editor/src/main.js` with a 3D / Plan toggle in the stage header. `npm run editor:build` passed. Screenshots in `screenshots/`: `editor-step2-desktop-3d.png`, `editor-step2-desktop-3d-jump-follow.png`, `editor-step2-desktop-plan.png`.
  - The stage shows one card at a time: 3D viewport (default) or the existing plan view. Elevation profile stays below. The plan canvas is fitted the first time the Plan tab is opened (it has no size while hidden).
  - Follow in commit 2 means: the 3D camera target follows the selected piece. The flythrough and "Preview from here" camera preview belong to commit 6.
  - Built `site/level-editor/` output is left uncommitted until commit 7, as the rules say.
- CodeGraph map: `docs/CODEBASE_MAP.md` (commit `afa4ea4`).
- Extra 3D pass after commit 2 (requested separately, not committed yet):
  - Left panel is tabbed with Material `md-tabs`: **Models** (default) and **Pieces** (the old Add piece + Course pieces list).
  - Models sidebar lists every `.glb` in `site/game/props/` (auto-discovered by Vite `import.meta.glob`, with rendered preview images) plus non-bike/gear models from `site/game/models/`. No user upload button.
  - Drag a model card onto the 3D viewport to place it where you drop it; click a card to add it at the view centre. Placed models can be dragged, rotated, scaled and removed with the floating toolbar. Editor only: they are not written to the recipe, so validation, export, publish and Test Ride are unchanged.
  - `scripts/make-props.mjs` generates the starter `.glb` files in `site/game/props/` (ramp, berm/flat turn, table/roller jump, tree, rock, sign, log barrier, picnic table). Add more `.glb` files to that folder to grow the list; see `site/game/props/README.md`.
  - Material sliders in the inspector, Material icon buttons, palette icons with full labels. Screenshots: `screenshots/editor-models-*.png`.
  - **Official** stage tab (next to 3D and Plan) loads the real `/game/custom` page in an iframe with the current recipe as draft `mr-editor-preview-draft`. That shows the official engine's own ramps, jumps, trees and scenery. Separate draft key, so a finish there never counts as creator cleared. In dev, `editor/vite.config.js` serves `site/` files under `/game/`, `/models/` and `/game/custom` so the iframe works. Verified with a screenshot: `screenshots/editor-official-01-official.png`.
  - Official models port (done, uncommitted): `scripts/make-props.mjs` now builds ports of the official builders (`buildTrees`, `buildCover`, `buildProps` and the kicker ramp builder in `ScoredFinish-*.js`). `site/game/props/` has only official ports: `ramp.glb` (plank kicker with official colours), `tree.glb`, `rock.glb`, `bush.glb` (vertex colours), `trail-sign.glb`. The old generated starter files were removed. `models.js` shows Ramp under Trail models and the rest under Props.
  - Sidebar models in the official game (uncommitted): placed editor models are saved under `mr-editor-props:<draftKey>` (for the Official preview and Test Ride). `site/game/community/CustomMapPage.js` reads that key for draft loads, loads the GLB files from `/game/props/...` or `/game/models/...` and adds them to the game scene using the same 4 m normalisation as the editor. The recipe JSON is unchanged, so published levels do not carry sidebar models yet.
  - Idle camera fix (uncommitted): the Official preview iframe and Test Ride link pass `still=1`. `CustomMapPage.js` then wraps `framePreview` so the idle preview camera stays still instead of zooming in on the start. Verified with screenshots: `screenshots/editor-models-08-official-models.png`, `editor-models-09-thumbs.png`, `editor-official-02-props.png`, `editor-official-03-props-wait6.png`, `editor-official-06-props-close.png`.
  - More official models ported (uncommitted): `pine.glb` (official conifer branches), `big-bush.glb`, `grass.glb`, `logs.glb`, `ladder.glb`, `deck.glb`, `post.glb`, `bucket.glb`, `stones.glb` added to `site/game/props/` and `scripts/make-props.mjs`. The Models sidebar now shows 14 prop models plus the repo models.
  - Drag and drop into the Official map (uncommitted): dragging a model card over the Official tab shows a drop overlay. Dropping raycasts in the official engine view (`window.mrEditorAddModel` in `CustomMapPage.js`), adds the GLB to the live official scene at the hit point, and also adds the same prop to the 3D viewport list and draft props key. Verified with a simulated DragEvent in headless Edge: overlay display flex, pine placed at `[12,202.95,-5]`, saved to storage, visible in screenshot `screenshots/editor-official-07-drop-pine.png`; sidebar screenshot `screenshots/editor-models-10-more-models.png`.
  - Collisions for sidebar models in draft / Test Ride (uncommitted): new `site/game/community/propCollisions.js` wraps the engine `track.solidAt` and `track.surfaceAt` hooks. Rideable models (`ramp`, `kicker`, `big-kicker`, `stairs`, `berm`) raise the ground and launch the rider. Solid models (`house`, rocks, trees, logs, sign, deck, ladder, post, bucket, stones, repo models) crash the rider with "impact". `grass` and `bush` have no collision. Verified in headless Edge with a house ahead of the start (`crashes: 1`, `lastCrash: "impact"`), a ramp ahead (ground raised about 1.2 m, rider went airborne with 0 crashes) and a berm ahead (rider crossed it and went airborne, 0 crashes). Screenshots: `screenshots/editor-official-08-house-collision.jpg`, `editor-official-09-ramp-ride.jpg`, `editor-official-10-berm-ride.jpg`.
  - Fixed labels: the green icosahedron cluster is now `bush.glb` and the mossy dodecahedron boulders are `rock.glb` and `big-rock.glb` (old `big-bush.glb` removed).
  - New trail models (uncommitted): `kicker.glb`, `big-kicker.glb`, `berm.glb`, `stairs.glb`, `house.glb`. Models sidebar has 6 Trail models, 13 Props and 2 Repo models.
  - `npm run editor:build` passed after these changes (commit `c746b23`).
- Commit 3 (palette and inspector, uncommitted with commits 4–5): palette keeps icons and full labels and each item is now draggable; inspector keeps Material sliders with exact number fields; the piece list selects pieces; a floating toolbar (top-left of the stage) shows the selected piece and its Duplicate and Delete buttons. Delete is disabled for the last grade run. Duplicate/Delete are one undo step.
- Commit 4 (placing): drag a palette item onto the 3D viewport. A yellow ghost strip and ring show the snapped spot along the track (whole metres), using `piecePlacement` in `store.js`. Drop calls `store.addPieceAt`, which checks `validateRecipe`; click still adds a piece at the default spot. Drag a piece marker in the 3D viewport (turns, jumps, width/surface zones) to move it along the track; it snaps to whole metres, checks `validateRecipe` and is one undo step. Grade markers select only. The drop mask is lighter for piece drags so the ghost stays visible. Screenshots: `screenshots/editor-step4-ghost.png`, `editor-step4-placed.png`. Headless test: ghost = 2 meshes during dragover, flat turn dropped at 393 m, table jump at 525 m, marker drag moved turn 150 m → 311 m, undo restored 150 m, autosave updated, no console errors.
- Commit 5 (handles): plan view adds start/end/half-width handles for the selected width zone; elevation adds jump height and total length handles (lifted so they do not overlap the profile); turn length/angle and grade end handles were already present. All handles use `store.updateIfValid`, so moves stop at legal limits (for example jump height max 8 m, jump down max 40 m). The undo snapshot is taken before the first legal move, so one drag is one undo step. Headless test: width half 5.5 → 6.5 → undo 5.5; width end 800 → 797; jump height 1.5 → 8 → undo 1.5; jump down 6 → 40; no console errors. Screenshot: `screenshots/editor-step5-handles.png`.
- Published sidebar models (uncommitted with commits 3–5): no recipe fields added. `POST /api/levels` accepts an optional `props` array (outside the recipe). `server/levels.mjs` checks it (at most 200 items, `src` must be `/game/props/<name>.glb` or `/game/models/<name>.glb`, numeric position/scale/rotation) and stores it in the new `levels.props` column. The content-addressed id only includes props when there are some, so levels without props keep old ids. `GET /api/levels/<id>` returns `props` when present; old levels are unchanged. `CustomMapPage.js` reads `payload.props` for `?level=` and adds the models with the same collision wrapper, so collisions work on published levels. The editor's Publish sends `viewport.getProps()`; drafts, My levels, remix and Test Ride carry props too; loading a level or remix replaces the placed models. Migration for existing databases: `scripts/local-dev/migrations/001-level-props.sql` (`ALTER TABLE levels ADD COLUMN props TEXT`), also added to `scripts/local-dev/schema.sql`. Without the column, publish with props returns 503 asking for the migration; publish without props still works. Tested against local Wrangler + D1: bad src rejected (400 "Bad sidebar models"); publish with house + ramp returned 201; GET returned the props and the recipe still has no props field; same recipe with different props got a new id; no-props publish still returned no props key. Published page `/game/custom?level=62f26d23b60b5043&still=1`: `track.solidAt(0,203.4,6)` true, away point false; ramp surface at s=20 is 0.624 m higher than the same recipe without props; no console errors. Screenshot: `screenshots/editor-published-house.png`.
- `npm run editor:build` passed after commit 4 and again after final edits (debug hooks removed). Built `site/level-editor/` is updated on disk but not committed, because commit 7 is not done.
- Pending checks from the previous plan are done:
  - Real Worker API tests for the community browser: 24/24 passed against local Wrangler.
  - Phone overlap fix: home logo no longer covers the Free play button on narrow portrait screens.
