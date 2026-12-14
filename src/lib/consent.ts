// Visitor's analytics consent, kept in localStorage (strictly necessary: it only remembers the choice).
// No choice yet = no analytics. PostHog loads only after 'accepted' (see components/PostHog.astro).

export type Consent = 'accepted' | 'declined';

const KEY = 'pli_consent';
const EVENT = 'consent:change';

export function getConsent(): Consent | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'accepted' || value === 'declined' ? value : null;
  } catch {
    return null; // storage blocked: treat as no choice, so nothing is tracked
  }
}

export function setConsent(value: Consent): void {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // storage blocked: the choice still applies to this page view
  }
  document.dispatchEvent(new CustomEvent<Consent>(EVENT, { detail: value }));
}

export function onConsentChange(listener: (value: Consent) => void): void {
  document.addEventListener(EVENT, (event) => listener((event as CustomEvent<Consent>).detail));
}
