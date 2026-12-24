# Moderation (PowerShell)
New levels are `pending` unless the Worker variable `MODERATION` is `auto`.

```powershell
$base = "https://YOUR-SITE"   # local: http://127.0.0.1:8787
$h = @{ Authorization = "Bearer $env:ADMIN_TOKEN"; Origin = $base }

# Open reports
(Invoke-RestMethod "$base/api/admin/reports" -Headers $h).items

# status: published (approve), hidden or removed
Invoke-RestMethod "$base/api/admin/levels/<id>/status" -Method Post -Headers $h -ContentType "application/json" -Body '{"status":"hidden"}'
```

There is no endpoint that lists pending levels yet, so you need the level id to approve one.

Local setup (once): create `scripts/local-dev/.dev.vars` with `ADMIN_TOKEN`, `IP_SALT`, `MODERATION`, then
`npx wrangler d1 execute mudrider-local --local -c scripts/local-dev/wrangler.local.jsonc --file scripts/local-dev/schema.sql`