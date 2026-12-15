// Pilot facts used across the page. Change them here, not in components.

/**
 * Pilot flow: landing → Stripe payment link → /welcome → Youform onboarding.
 * Only the production site (main, built on Cloudflare) takes real payments. Local dev, local builds
 * and preview branches use Stripe's test-mode link, so the whole flow can be tried with a test card
 * (4242 4242 4242 4242, any future date, any CVC).
 */
const CHECKOUT_LIVE = 'https://buy.stripe.com/fZu3cx0IHcQI63Bf3ye7m00';
const CHECKOUT_TEST = 'https://buy.stripe.com/test_6oU14p60SaHpfvHcItgA800';
export const CHECKOUT_URL = import.meta.env.PUBLIC_SITE_ENV === 'production' ? CHECKOUT_LIVE : CHECKOUT_TEST;

/** Youform onboarding, opened from /welcome after payment. */
export const ONBOARDING_URL = 'https://app.youform.com/forms/a9ctu1dx';

/** The three letters, as shown on the landing ("One winter, three letters") and on /welcome. */
export const LETTER_DATES = ['20 January', '29 January', '7 February'] as const;

export const PILOT = {
  price: '€19',
  priceNote: 'per couple, paid once',
  seats: 'Only 15 couples',
  firstLetter: 'First letter on 20 January',
  edition: 'The first edition',
  season: 'Winter 2027',
} as const;
