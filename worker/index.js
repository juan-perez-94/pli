// Cloudflare Worker for lovepli.com.
// Everything is the static Astro build (served by the ASSETS binding), except /welcome and /start
// (payer.js: the payer's name in the title, and their details filled in the onboarding form) and /ingest/*, which is a reverse proxy to
// PostHog's EU cloud. Analytics then goes to our own domain, so browsers'
// tracking protection doesn't drop data from visitors who accepted cookies.
// PostHog still only loads after consent (src/components/PostHog.astro).
// Only /welcome, /start and /ingest/* run this code (run_worker_first in wrangler.jsonc); other paths are served as files.

import { start, welcome } from './payer.js';

const API_HOST = 'eu.i.posthog.com';
const ASSET_HOST = 'eu-assets.i.posthog.com';
const PREFIX = '/ingest';

export default {
  /**
   * @param {Request} request
   * @param {{ ASSETS: { fetch: (request: Request) => Promise<Response> }, STRIPE_KEY_LIVE?: string, STRIPE_KEY_TEST?: string }} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/start') return start(url, env);
    if (url.pathname === '/welcome/') return welcome(request, env); // /welcome redirects here
    if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return env.ASSETS.fetch(request);

    const path = url.pathname.slice(PREFIX.length) || '/';
    // PostHog's scripts and per-project config come from its assets host; events go to the API host.
    const host = path.startsWith('/static/') || path.startsWith('/array/') ? ASSET_HOST : API_HOST;

    const headers = new Headers(request.headers);
    headers.delete('cookie'); // our site's cookies are none of PostHog's business
    headers.delete('host');
    // PostHog sits behind Cloudflare too, and refuses requests that carry Cloudflare's own
    // cf-* headers (403), so drop them all.
    for (const name of [...headers.keys()]) if (name.startsWith('cf-')) headers.delete(name);
    // Keep the visitor's IP for PostHog's approximate location, instead of Cloudflare's.
    const ip = request.headers.get('cf-connecting-ip');
    if (ip) headers.set('x-forwarded-for', ip);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    return fetch(`https://${host}${path}${url.search}`, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined, // event batches are small (PostHog caps them)
      redirect: 'manual',
    });
  },
};
