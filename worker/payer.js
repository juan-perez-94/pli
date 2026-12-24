// What we do with the payer's details, which come from Stripe:
//   /welcome  the title says "Thank you, María." (first name only)
//   /start    the button on /welcome goes through here on its way to the Youform onboarding, which opens
//             with their first name and email filled in, so they check them instead of typing them again
//
// PostHog stores no names: the title hides the name from recordings (ph-no-capture), and /start only
// answers with a redirect, so the email never reaches our page.
// If anything fails (no key, Stripe is slow, an old payment…) the title has no name and the form opens empty.
//
// Secrets (Cloudflare, never in this repo): STRIPE_KEY_LIVE and STRIPE_KEY_TEST, restricted keys
// that can only read Checkout Sessions. The couple ID says which one to use.
// Youform: the two questions need "Auto fill via URL parameter" with the names in PREFILL.
// The phone isn't here: Youform can't pre-fill phone questions, so only the form asks for it.

const ONBOARDING_URL = 'https://app.youform.com/forms/a9ctu1dx'; // same as src/config.ts
const PASS_ON = ['couple_id', 'role', 'environment', 'ph_id']; // the form's hidden fields
const PREFILL = { name: 'first_name', email: 'email' };
const STRIPE_TIMEOUT_MS = 2500;
// The partner's link carries the same couple ID, so stop giving out the payer's details after a while.
const PREFILL_HOURS = 72;

/**
 * /welcome with the payer's first name in the title: fills the empty [data-payer-name] of src/pages/welcome.astro.
 * @param {Request} request
 * @param {{ ASSETS: { fetch: (request: Request) => Promise<Response> }, STRIPE_KEY_LIVE?: string, STRIPE_KEY_TEST?: string }} env
 */
export async function welcome(request, env) {
  const coupleId = new URL(request.url).searchParams.get('session_id');
  if (!coupleId || request.method !== 'GET') return env.ASSETS.fetch(request);

  // Always the full page, never "not modified": a stored copy could have no name, or someone else's.
  const headers = new Headers(request.headers);
  headers.delete('if-none-match');
  headers.delete('if-modified-since');
  const [page, name] = await Promise.all([
    env.ASSETS.fetch(new Request(request, { headers })),
    getPayer(coupleId, env).then((payer) => payer.name).catch((error) => {
      console.warn('[welcome] no name in the title:', error instanceof Error ? error.message : 'unknown');
      return '';
    }),
  ]);
  // Only something that looks like a name, same rule as /join.
  if (page.status !== 200 || !/^\p{L}[\p{L}\p{M}'’.-]{0,29}$/u.test(name)) return page;

  const personal = new Response(page.body, page);
  personal.headers.set('cache-control', 'private, no-store');
  personal.headers.delete('etag');
  return new HTMLRewriter()
    .on('[data-payer-name]', { element: (el) => void el.setInnerContent(`, ${name}`) }) // escaped as text
    .transform(personal);
}

/**
 * @param {URL} url
 * @param {{ STRIPE_KEY_LIVE?: string, STRIPE_KEY_TEST?: string }} env
 */
export async function start(url, env) {
  const form = new URL(ONBOARDING_URL);
  for (const name of PASS_ON) {
    const value = url.searchParams.get(name);
    if (value) form.searchParams.set(name, value);
  }

  if (url.searchParams.get('role') === 'payer') {
    try {
      const payer = await getPayer(url.searchParams.get('couple_id') ?? '', env);
      for (const [key, param] of Object.entries(PREFILL)) if (payer[key]) form.searchParams.set(param, payer[key]);
    } catch (error) {
      // Only the reason: no names, emails or IDs in the logs.
      console.warn('[start] opening the form without details:', error instanceof Error ? error.message : 'unknown');
    }
  }

  return new Response(null, {
    status: 302,
    headers: { location: form.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' },
  });
}

/** @returns {Promise<Record<string, string>>} */
async function getPayer(/** @type {string} */ coupleId, /** @type {{ STRIPE_KEY_LIVE?: string, STRIPE_KEY_TEST?: string }} */ env) {
  const mode = /^cs_(live|test)_[A-Za-z0-9]+$/.exec(coupleId)?.[1];
  if (!mode) throw new Error('not a checkout ID');
  const key = mode === 'live' ? env.STRIPE_KEY_LIVE : env.STRIPE_KEY_TEST;
  if (!key) throw new Error(`no Stripe key for ${mode}`);

  const response = await fetch(`https://api.stripe.com/v1/checkout/sessions/${coupleId}`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(STRIPE_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Stripe answered ${response.status}`);
  const session = await response.json();
  if (session.payment_status !== 'paid') throw new Error('not paid');
  if (Date.now() / 1000 - session.created > PREFILL_HOURS * 3600) throw new Error('payment too old');

  const customer = session.customer_details ?? {};
  return { name: firstName(customer.name), email: customer.email ?? '' };
}

/** "MARÍA GARCÍA LÓPEZ" → "María". Just the first word, which the payer can correct in the form. */
export function firstName(/** @type {string | null | undefined} */ fullName) {
  const first = (fullName ?? '').trim().split(/\s+/)[0];
  const oneCase = first === first.toUpperCase() || first === first.toLowerCase();
  if (!oneCase || first.length < 3) return first; // "McKenna" and "JJ" stay as written
  return first.toLowerCase().replace(/(^|-)(\p{L})/gu, (_, dash, letter) => dash + letter.toUpperCase());
}
