# Level Editor Plan (Step 3)

## Actions left

- **Commit 6 — Preview and extras:** "Preview from here" (camera only), full flythrough, templates, keyboard shortcuts.
- **Commit 7 — Warnings and polish:** rideability warnings, phone layout, check import/export, autosave, publish and My levels. Run `npm run editor:build` and commit `site/level-editor/`.

## Issues

- Built `site/level-editor/` output is updated on disk but not committed, because commit 7 is not done.
- "Preview from here" must stay a camera flythrough only. Ask before adding a playable ride from mid-track.
- Do not silently clamp or move pieces when the course gets shorter. List the affected pieces and make the change one undo step.
