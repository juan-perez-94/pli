// Builds src/styles/tokens.css from src/tokens/tokens.json (the single source of truth).
// Values pass through verbatim (no unit or colour conversion), so the CSS reads exactly like the JSON.
// Run with `npm run tokens`; `npm run dev` and `npm run build` run it first.
export default {
  source: ['src/tokens/tokens.json'],
  platforms: {
    css: {
      transforms: ['name/kebab'],
      buildPath: 'src/styles/',
      files: [
        {
          destination: 'tokens.css',
          format: 'css/variables',
          options: { outputReferences: true },
        },
      ],
    },
  },
};
