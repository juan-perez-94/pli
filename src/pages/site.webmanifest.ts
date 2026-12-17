// The web app manifest, generated at build time so its colours come from the design tokens.
import type { APIRoute } from 'astro';
import tokens from '../tokens/tokens.json';

export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(
      {
        name: 'pli — letters for the two of you',
        short_name: 'pli',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
        theme_color: tokens.color.paper.$value,
        background_color: tokens.color.paper.$value,
        display: 'browser',
      },
      null,
      2,
    ),
    { headers: { 'Content-Type': 'application/manifest+json' } },
  );
