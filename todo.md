# Todo

## Tests missing (not written yet)

- Short community room codes: `POST /api/rooms` creates a 6-character code, `GET /api/rooms/<code>` resolves it, and a taken code is retried. Check unknown codes, removed levels and bad formats.
- Worker socket: a custom room accepts a short 6-character code and the old `<levelId>-<roomCode>` form still works. A bad room name is still refused.
- Client join: `parseRoomCode` turns a short code into `{map:'custom', code}`, and `roomFor` accepts a short `mp` code together with `level`. A short code without `level` resolves through the server first.
- `CustomMapPage`: a short `?mp=<code>` redirects to `?level=<id>&mp=<code>`, and an unknown code shows an error.
- Tag and Capture the Flag on community maps: host can pick both modes on a custom room, and the round starts and scores.
- CTF outlines: `RideRoom.renderOutlines` sends red and blue riders to different outlines, and other modes keep the cyan and tag colors.
- `/health`: returns 200 with all checks true when the bindings and the `levels` table are there, and 503 when the database check fails.
- Menu login card: the top-right card renders nothing when logged out and still renders when logged in (bundle patch, not covered by Node tests).

## Open work

- `/test` route: left out for now. Node tests cannot run in a Cloudflare Worker.
- Menu fix: wait for the rest of the request.
