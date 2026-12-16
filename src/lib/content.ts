// The site's texts. They are written in the "pli content workbook" Google Sheet (Landing tab) and
// arrive here as src/content/site.json, one entry per Content ID. Don't edit the JSON by hand:
// the next publish from the Sheet replaces it.
//
// Marks used in the texts: *italics*, **bold**, a line break, {fact} for a shared fact, and "pli",
// which rich() sets in the brand style. A missing text or an unknown mark stops the build, so a
// broken page never replaces the live one.
import raw from '../content/site.json';

export type ContentKey = keyof typeof raw;
const texts = raw as Record<string, string>;

const FACTS: Record<string, string> = {
  price: 'fact.price',
  price_note: 'fact.price_note',
  letter_1_date: 'fact.letter_1_date',
  letter_2_date: 'fact.letter_2_date',
  letter_3_date: 'fact.letter_3_date',
};

function read(key: string): string {
  const value = texts[key];
  if (typeof value !== 'string' || !value.trim()) throw new Error(`[content] "${key}" is missing or empty in src/content/site.json`);
  return value.trim();
}

function filled(key: string): string {
  return read(key).replace(/\{([^{}]*)\}/g, (_, name: string) => {
    if (!Object.hasOwn(FACTS, name)) throw new Error(`[content] "${key}" uses {${name}}, which is not a shared fact`);
    return read(FACTS[name]);
  });
}

/** Plain text: marks removed, line breaks as spaces. For titles, attributes and labels. */
export function text(key: ContentKey): string {
  return filled(key).replace(/\*/g, '').replace(/\s*\n\s*/g, ' ');
}

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface RichOptions {
  /** Class for the italic parts, e.g. "t-accent". */
  emClass?: string;
  /** Turns this phrase into a link. The phrase has to stay in the text (it is a source). */
  link?: { phrase: string; href: string; source: string };
}

/** Formatted text as HTML, for set:html. Everything written in the Sheet is escaped first. */
export function rich(key: ContentKey, { emClass, link }: RichOptions = {}): string {
  let out = escape(filled(key))
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, `<em${emClass ? ` class="${emClass}"` : ''}>$1</em>`);
  if (out.includes('*')) throw new Error(`[content] "${key}" has an asterisk without its pair`);
  out = out.replace(/\bpli\b(?!\.com)/g, '<em class="pli">pli</em>').replace(/[ \t]*\n[ \t]*/g, '<br />');
  if (link) {
    const phrase = escape(link.phrase);
    if (!out.includes(phrase)) throw new Error(`[content] "${key}" must keep the source "${link.phrase}"`);
    out = out.replace(
      phrase,
      () => `<a href="${escape(link.href)}" target="_blank" rel="noopener" data-ph-event="source_link_clicked" data-ph-source="${escape(link.source)}">${phrase}</a>`,
    );
  }
  return out;
}

/** Pilot facts used across the pages. */
export const PILOT = {
  price: text('fact.price'),
  priceNote: text('fact.price_note'),
  seats: text('fact.seats'),
  firstLetter: text('fact.first_letter'),
  edition: text('fact.edition'),
  season: text('fact.season'),
} as const;

/** The three letters, as shown on the landing and on /welcome. */
export const LETTER_DATES = [text('fact.letter_1_date'), text('fact.letter_2_date'), text('fact.letter_3_date')] as const;
