interface ImportMetaEnv {
  readonly PUBLIC_POSTHOG_KEY?: string;
  readonly PUBLIC_POSTHOG_HOST?: string;
  /** Set at build time in astro.config.mjs. */
  readonly PUBLIC_SITE_ENV: 'development' | 'preview' | 'production';
  readonly PUBLIC_SITE_VERSION: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
