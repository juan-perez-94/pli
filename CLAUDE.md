# pli — landing

Marketing/acquisition landing for **pli**, a guided journal of letters for couples about to get married
(each partner writes a letter per topic, seals it, and both open them together in a "reveal").

## Scope
- This repo is **only the landing** (Astro). The app itself is built separately with Expo — don't add app logic here.
- Current goal: capture couples for the **pilot**. Flow: landing → Stripe payment link → Youform onboarding.
- Later this may become the marketing site with App Store / Google Play buttons.
- Domain: lovepli.com (DNS on Cloudflare).

## Content & voice
- English first (Latin American Spanish later, using "ustedes").
- Central metaphor: letters, writing, sealing. Narrator is a humble "we" from the creators.
- Tone reference: Once (once.film). Visual direction: editorial, typographic, flat paper-like surfaces.
- Designs live in Figma — match them faithfully (spacing, type, colors). Tokens live in `src/tokens/tokens.json` (see Design system).

## Design system
- Source frame: Figma `DWjtX9B3yCBVRaHIZkNVcu`, node `133:1634` (1440px desktop; no mobile frame — mobile layout is ours).
- **Single source of truth for tokens: `src/tokens/tokens.json`** (DTCG format). Style Dictionary (`style-dictionary.config.mjs`) generates `src/styles/tokens.css`, which `global.css` imports. Never edit `tokens.css` by hand, and never define a token in `global.css` or a component. `npm run tokens` regenerates it; dev/build/check run it first, and the dev server regenerates on save. `theme-color` and `/site.webmanifest` (`src/pages/site.webmanifest.ts`) also read `tokens.json`.
- A token change also goes to the mirrors, which don't sync automatically: the Figma variables (collections Color, Spacing, Radius, Layout on the "pli DS" page) and the design system artifact (https://claude.ai/artifact/8XCNgEAJo82jzHeQct93LG). Ask Claude to re-sync both. Alpha variants (`ink-muted`, `accent-muted`…) are literal values, not derived: change them along with their base colour.
- Fonts: Instrument Serif + Instrument Sans (Google Fonts).
- Type roles are utility classes (`.t-display-xl` … `.t-label`); use them or the tokens, never raw px for color/type.
- `src/components/ui/` — primitives (Button, Chip, MetaList, LetterCard, Logo, Pli wordmark).
- `src/components/sections/` — one file per landing section, composed in `src/pages/index.astro`.
- Texts (including price, seats and letter dates) live in `src/content/site.json`, written from the "pli content workbook" Google Sheet by `scripts/ContentWorkbook.gs`. Never hard-code or edit copy here: read it with `text()` / `rich()` from `src/lib/content.ts`. Links are written in the Sheet as `[text](https://…)` (new tab, tracked as `source_link_clicked` with the site as `source`). A new text needs a new Content ID in both the Sheet's Landing tab and the JSON.
- Content publishing: the Sheet's pli menu commits that JSON to `content-preview` (Cloudflare preview build) or `main` (live). Pull before working locally.
- Checkout + onboarding URLs live in `src/config.ts`.
- `/welcome` (`src/pages/welcome.astro`) is the post-payment page Stripe redirects to (`?session_id={CHECKOUT_SESSION_ID}`); its button opens the Youform onboarding (`ONBOARDING_URL`) through `/start` (`worker/payer.js`), which reads the payer's first name and email from Stripe and pre-fills them; the same file puts the name in the `/welcome` title; secrets `STRIPE_KEY_LIVE` / `STRIPE_KEY_TEST` live in Cloudflare. It's `noindex`. It sends `pilot_payment_completed` and adds Youform hidden fields `couple_id` (Stripe session ID), `role=payer` and, with consent, `ph_id`.
- `/join?couple=<couple_id>#from=<payer's name>&to=<partner's name>` (`src/pages/join.astro`; names are optional, kept out of PostHog: `from` shows in the title, and both pre-fill the form as `partner_name` and `first_name`, added only on click) is the partner's link (we email it to the payer, who shares it); same Youform form with `role=partner`. Onboarding completion reaches PostHog via a Youform webhook, not a page.
- Brand masters: `src/assets/brand/pli-icon.png` (app icon, 512px, accent red with two overlapping ovals) and `pli-logo.png` (icon + "pli" wordmark). Favicons in `public/` (favicon.ico 16/32/48, icon-192/512, apple-touch-icon 180 on solid red) are generated from the icon.
- When passing `class` to a child component, the child must spread `...rest` onto its root, or scoped styles won't reach it.

## Stack
- Astro (static output), TypeScript strict. Keep JS minimal; prefer `.astro` components and scoped styles.
- Analytics: **PostHog** via `posthog-js`, set up in `src/components/PostHog.astro` and included in `src/layouts/Layout.astro`.
  - Env var: `PUBLIC_POSTHOG_KEY`. See `.env.example`. Events go through our own `/ingest` proxy to PostHog EU: `worker/index.js` on Cloudflare (`wrangler.jsonc`), a Vite proxy in `astro.config.mjs` for dev.
  - Track clicks declaratively: `data-ph-event="event_name"` plus optional `data-ph-*` properties.
  - Event naming: `snake_case`, object_verb (e.g. `pilot_cta_clicked`, `faq_opened`).
  - Strict consent: PostHog loads only after Accept in `src/components/ConsentBanner.astro` (choice in `src/lib/consent.ts`). Never capture outside that gate.
  - Section roots carry `data-ph-section="name"` for `section_viewed`. Every event gets `environment` and `site_version` (set in `astro.config.mjs`); Stripe test couples (`cs_test_…`) count as `development` even in production (`src/lib/environment.ts`).
  - Tracking plan (events, dashboards): https://claude.ai/artifact/Gp3eS795xjFoMwXAq94Vun

## Commands
- `npm run dev` — local server at http://localhost:4321
- `npm run build` — static build to `dist/`
- `npm run check` — type check
- `npm run tokens` — regenerate `src/styles/tokens.css` from `src/tokens/tokens.json`
