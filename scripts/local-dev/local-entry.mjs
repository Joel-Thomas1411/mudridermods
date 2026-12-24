// Local-only Wrangler entry: wraps server/worker.mjs and serves site/_redirects 200 rewrites
// directly so Workers Assets does not 307 /game/index.html -> /game/.
import worker, { RideRoom } from '../../server/worker.mjs';
import redirectsText from '../../site/_redirects';

export { RideRoom };

const rewrites = new Map();
for (const line of String(redirectsText).split(/\r?\n/)) {
  const parts = line.trim().split(/\s+/);
  if (parts.length >= 3 && parts[2] === '200') rewrites.set(parts[0], parts[1]);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const target = rewrites.get(url.pathname);
    if (target) {
      const assetRes = await env.ASSETS.fetch(new Request(new URL(target, url), { method: 'GET' }));
      if (assetRes.status >= 300 && assetRes.status < 400 && assetRes.headers.get('Location')) {
        const followed = await env.ASSETS.fetch(new Request(new URL(assetRes.headers.get('Location'), url), { method: 'GET' }));
        return new Response(followed.body, { status: 200, headers: followed.headers });
      }
      return new Response(assetRes.body, { status: 200, headers: assetRes.headers });
    }
    return worker.fetch(request, env, ctx);
  },
};
