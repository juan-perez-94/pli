// Which environment this visit counts as (development / preview / production) in PostHog and Youform.
// It's the build's environment, except for couples from a Stripe test payment (cs_test_…): their links
// work on lovepli.com too, so there they count as development and stay out of the production numbers.

export function getEnvironment(): string {
  const params = new URLSearchParams(location.search);
  const coupleId = params.get('couple') ?? params.get('session_id') ?? ''; // /join · /welcome
  const built = import.meta.env.PUBLIC_SITE_ENV;
  return built === 'production' && coupleId.startsWith('cs_test_') ? 'development' : built;
}
