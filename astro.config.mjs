// @ts-check
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import StyleDictionary from 'style-dictionary';
import sdConfig from './style-dictionary.config.mjs';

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

// In `npm run dev`, regenerate src/styles/tokens.css whenever src/tokens/tokens.json is saved,
// so token edits show up live. (dev, build and check also run `npm run tokens` before starting.)
/** @returns {import('vite').Plugin} */
const tokensWatcher = () => ({
  name: 'pli-tokens-watcher',
  apply: 'serve',
  configureServer(server) {
    const tokensFile = fileURLToPath(new URL('./src/tokens/tokens.json', import.meta.url));
    server.watcher.add(tokensFile);
    server.watcher.on('change', async (file) => {
      if (file !== tokensFile) return;
      try {
        await new StyleDictionary(sdConfig).buildAllPlatforms();
      } catch (error) {
        server.config.logger.error(`[tokens] ${error instanceof Error ? error.message : error}`);
      }
    });
  },
});

// https://astro.build/config
export default defineConfig({
  site: 'https://lovepli.com',
  vite: {
    plugins: [tokensWatcher()],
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
