# Agent instructions

## Deploy

- `main` deploys to production automatically on push. Every push to `main` goes live.
- Do not push to `main` to test. Use the local Worker (`npm run dev:local`) or a branch.
- Production config is `wrangler.live.jsonc`.

## Commits

- Do not add AI names or AI attribution to anything. No `Generated with ...` footer and no `Co-Authored-By` line for an AI tool or agent.
- Write the commit message with only the change and the reason.
