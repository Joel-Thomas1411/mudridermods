# Prop models

The level editor's **Models** sidebar lists every `.glb` file in this folder.

The files here are ports of the official game builders (`buildTrees`, `buildCover`,
`buildProps` and the kicker ramp builder in `site/game/assets/ScoredFinish-*.js`).
Run `node scripts/make-props.mjs` to rebuild them.

To add a model:

1. Drop the `.glb` file in this folder and commit it.
2. Run `npm run editor:build` (or restart `npm run editor:dev`) so the editor picks it up.
3. The file appears under **Models → Props** with a preview image. No other code change is needed.

Trail models in this folder show under **Trail models** when their file name is one of
`ramp`, `kicker`, `big-kicker`, `berm`, `stairs` or `house`. Any other name goes under **Props**.

Ramps and jumps cut from the official level tracks use the `jump-<level>-<type>` name and show
under **Official ramps**:
`jump-skills-kicker`, `jump-skills-table`, `jump-skills-full`, `jump-skills-roller`,
`jump-rampage-kicker`, `jump-rampage-table`, `jump-rampage-roller`, `jump-dream-table`, `jump-dream-kicker`,
`jump-snow-roller`, `jump-snow-kicker`, `jump-natural-table`, `jump-valparaiso-wood`,
`jump-valparaiso-plank`, `jump-aline-kicker`, `jump-aline-roller`.
Each file is the part of the official track around one jump. It rises toward +Z like the trail ramps.

Current models: `ramp`, `kicker`, `big-kicker`, `berm`, `stairs`, `house`,
`tree`, `pine`, `rock`, `big-rock`, `bush`, `grass`, `logs`, `trail-sign`,
`ladder`, `deck`, `post`, `bucket`, `stones`.

## Collisions (drafts, Test Ride and published levels)
`site/game/community/propCollisions.js` reads the model size and adds collisions:
- Rideable surfaces: `ramp`, `kicker`, `big-kicker`, `stairs`, `berm` raise the
  ground under the rider so the bike rolls over them and launches.
- The `jump-*` models and `wooden-bridge`, `wooden-ramp`, `wooden-steps` are
  rideable too. Their height profile comes from the model itself, so kickers,
  tabletops, full jumps, rollers and wooden pieces all match their shape.
- Solid blockers: `house`, `rock`, `big-rock`, trees, logs, sign, deck, ladder,
  post, bucket, stones, `traffic-cone`, `tire`, `rock-flat`, `wooden-fence`,
  `cactus`, `agave` and repo models crash the rider on impact.
- `grass`, `bush`, small plants and `pond` have no collision.

The game serves the same files at `/game/props/<file>.glb`.

Models placed in the editor are saved for the draft (`mr-editor-props:<draft key>`).
The official `/game/custom` page loads them into the game scene for the **Official**
preview and **Test Ride**. They are not part of the recipe JSON.

Published levels carry their sidebar models too. Publish sends a separate `props`
list (outside the recipe); the Worker stores it in the `levels.props` column and
`GET /api/levels/<id>` returns it as `props`. Existing databases need one migration:
`npx wrangler d1 execute mudrider-leaderboard --remote --file scripts/local-dev/migrations/001-level-props.sql`.
Levels published without sidebar models still work before the migration.
