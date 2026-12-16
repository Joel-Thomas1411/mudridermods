(() => {
  'use strict';
  const nativeFetch = window.fetch.bind(window);
  const prefix = '/game/local-backend/';
  let factors;
  let catalogue;
  const trackFactors = () => factors ??= nativeFetch('/game/local-track-factors.json')
    .then(response => response.ok ? response.json() : {})
    .catch(() => ({}));
  const garageCatalogue = () => catalogue ??= nativeFetch('/game/local-garage-catalogue.json')
    .then(response => {
      if (!response.ok) throw new Error('The local garage catalogue could not be loaded.');
      return response.json();
    })
    .catch(error => {
      catalogue = undefined;
      throw error;
    });
  const json = (value, status = 200) => new Response(JSON.stringify(value), {
    status, headers: { 'Content-Type': 'application/json' },
  });

  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(prefix)) {
      return nativeFetch(input, init);
    }

    const route = url.pathname.slice(prefix.length);
    switch (route) {
      case 'rest/v1/game_track_limits': {
        const track = url.searchParams.get('track_key')?.replace(/^eq\./, '');
        const settings = await trackFactors();
        return json(typeof settings[track] === 'number' ? [{ coin_factor: settings[track] }] : []);
      }
      case 'rest/v1/game_visits':
        return new Response(null, { status: 201 });
      case 'rest/v1/rpc/get_my_game_progress':
        return json({ items: await garageCatalogue(), balance: 0, unlocked: [], daily_cap: 0, earned_today: 0 });
      case 'rest/v1/rpc/get_game_time_leaderboard':
      case 'rest/v1/rpc/get_game_score_leaderboard': {
        const args = JSON.parse(init?.body ?? '{}');
        const query = new URLSearchParams({
          mode: route.includes('_time_') ? 'time' : 'score',
          track: args.p_track_key ?? '', period: args.p_period ?? 'all', limit: args.p_limit ?? 50,
        });
        return nativeFetch(`/api/leaderboard?${query}`, { signal: init?.signal });
      }
      case 'rest/v1/rpc/get_game_my_rank':
      case 'rest/v1/rpc/get_game_run_today_rank':
        return json([]);
      default:
        return json({
          message: 'Online features are unavailable in this standalone copy of MudRider.',
          code: 'standalone',
        }, 503);
    }
  };
})();
