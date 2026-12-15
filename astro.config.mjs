// @ts-check
import { execSync } from 'node:child_process';
import { defineConfig } from 'astro/config';

// Build facts sent with every PostHog event (environment, site_version).
// Cloudflare Workers Builds sets WORKERS_CI, WORKERS_CI_BRANCH and WORKERS_CI_COMMIT_SHA;
// anything built elsewhere (dev server, a local `npm run build`) counts as development.
const git = (/** @type {string} */ args) => {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};
const onCloudflare = process.env.WORKERS_CI === '1';
const branch = process.env.WORKERS_CI_BRANCH || git('rev-parse --abbrev-ref HEAD');
const commit = (process.env.WORKERS_CI_COMMIT_SHA || git('rev-parse HEAD') || 'unknown').slice(0, 7);
// Exposed to the page as import.meta.env.PUBLIC_SITE_ENV / PUBLIC_SITE_VERSION.
process.env.PUBLIC_SITE_ENV = !onCloudflare ? 'development' : branch === 'main' ? 'production' : 'preview';
process.env.PUBLIC_SITE_VERSION = commit;

// https://astro.build/config
export default defineConfig({
  site: 'https://lovepli.com',
  vite: {
    server: {
      // Same PostHog proxy as worker/index.js on Cloudflare, for `npm run dev`.
      proxy: {
        '^/ingest/(static|array)/': {
          target: 'https://eu-assets.i.posthog.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/ingest/, ''),
        },
        '/ingest': {
          target: 'https://eu.i.posthog.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/ingest/, ''),
        },
      },
    },
  },
});
