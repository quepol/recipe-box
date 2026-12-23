// Front door: checks the password, then hands API/image requests to the Box
// (storage + reading) and everything else to the static app in /public.
export { Box } from './box.js';

const LOCKED_PAGE = `<meta name=viewport content="width=device-width"><body style="font:-apple-system-body;font-family:sans-serif;padding:2rem"><h1>Recipe Box</h1><p>Please open the link you were sent.</p>`;

function same(a, b) {
  const x = new TextEncoder().encode(a || '');
  const y = new TextEncoder().encode(b || '');
  return x.length === y.length && x.length > 0 && crypto.subtle.timingSafeEqual(x, y);
}

export default {
  // The weekly backup (schedule in wrangler.jsonc). A failure is left to show in the Worker's logs.
  async scheduled(event, env) {
    if (env.BACKUPS) await env.BOX.get(env.BOX.idFromName('main')).backup();
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const appKey = env.APP_KEY;
    if (!appKey) return new Response('APP_KEY is not set on this Worker.', { status: 500 });

    // Public: bits browsers fetch without cookies.
    if (pathname === '/manifest.webmanifest') {
      const key = same(url.searchParams.get('key'), appKey) ? `?key=${encodeURIComponent(appKey)}` : '';
      return new Response(
        JSON.stringify({
          name: 'Recipe Box', short_name: 'Recipes', start_url: `/${key}`, display: 'standalone',
          background_color: '#fbf7f0', theme_color: '#fbf7f0',
          icons: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
        }),
        { headers: { 'content-type': 'application/manifest+json' } },
      );
    }
    if (pathname === '/icon-512.png' || pathname === '/icon-180.png') return env.ASSETS.fetch(request);

    const cookie = /(?:^|;\s*)rb=([^;]+)/.exec(request.headers.get('cookie') || '')?.[1];
    const supplied = url.searchParams.get('key') || request.headers.get('x-key') || cookie;
    const isApi = pathname.startsWith('/api') || pathname.startsWith('/img');

    if (!same(supplied, appKey)) {
      return isApi
        ? Response.json({ error: 'locked' }, { status: 401 })
        : new Response(LOCKED_PAGE, { status: 401, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    const setCookie = `rb=${appKey}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`;

    // Remember the key, then drop it from the address bar.
    if (request.method === 'GET' && url.searchParams.has('key') && !isApi) {
      url.searchParams.delete('key');
      return new Response(null, { status: 302, headers: { location: url.pathname + url.search, 'set-cookie': setCookie } });
    }

    const res = isApi
      ? await env.BOX.get(env.BOX.idFromName('main')).fetch(request)
      : await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    out.headers.append('set-cookie', setCookie);
    return out;
  },
};
