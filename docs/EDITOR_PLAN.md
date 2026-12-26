# Level Editor Plan (Step 3)

Status: commit 2 done, stopped for review. Next: commit 3 (palette and inspector). Commits 1–7 rebuild the level editor in `editor/src/` and output to `site/level-editor/`.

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
3. **Palette and inspector**: icons with full labels, sliders + exact number fields, piece list, selection, floating Delete/Duplicate toolbar. *(next)*
4. **Placing**: palette click and drag, ghost preview, snapping, drag position along the track. **Stop: build, screenshots.**
5. **Handles**: length, height, width, turn angle, with one-step undo per drag.
6. **Preview and extras**: "Preview from here" (camera only), full flythrough, templates, keyboard shortcuts.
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
- Pending checks from the previous plan are done:
  - Real Worker API tests for the community browser: 24/24 passed against local Wrangler.
  - Phone overlap fix: home logo no longer covers the Free play button on narrow portrait screens.
