// The site's texts. They are written in the "pli content workbook" Google Sheet (Landing tab) and
// arrive here as src/content/site.json, one entry per Content ID. Don't edit the JSON by hand:
// the next publish from the Sheet replaces it.
//
// Marks used in the texts: *italics*, **bold**, [text](https://…) for a link, a line break,
// {fact} for a shared fact, and "pli", which rich() sets in the brand style. A missing text or an unknown mark stops the build, so a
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
  return filled(key)
    .replace(LINK, '$1')
    .replace(/\*/g, '')
    .replace(/\s*\n\s*/g, ' ');
}

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface RichOptions {
  /** Class for the italic parts, e.g. "t-accent". */
  emClass?: string;
  /**
   * Studies to link automatically when their name appears without a [text](link). Only for texts
   * written before links could be added in the Sheet; once those rows use [text](link), drop it.
   */
  sources?: readonly Source[];
}

export interface Source {
  phrase: string;
  href: string;
  /** PostHog `source` property on source_link_clicked. */
  source: string;
}

/** Fallback links for the two studies in Small moments (see RichOptions.sources). */
export const SOURCES = [
  { phrase: 'The Gottman Institute', href: 'https://www.gottman.com/blog/turn-toward-instead-of-away/', source: 'gottman' },
  {
    phrase: 'Psychological Science, 2014',
    href: 'https://journals.sagepub.com/doi/10.1177/0956797614542274',
    source: 'psychological_science',
  },
] as const satisfies readonly Source[];

/** [text](https://…) — the address can't contain spaces or a closing parenthesis. */
const LINK = /\[([^\[\]]+)\]\((https:\/\/[^\s()]+)\)/g;

/** Opens in a new tab and is tracked as source_link_clicked, with the site as `source`. */
function anchor(label: string, href: string, source: string): string {
  return `<a href="${href}" target="_blank" rel="noopener" data-ph-event="source_link_clicked" data-ph-source="${source}">${label}</a>`;
}

/** Website name for tracking: "https://www.gottman.com/blog/…" → "gottman.com". */
const siteOf = (href: string) => new URL(href.replace(/&amp;/g, '&')).hostname.replace(/^www\./, '');

/** Formatted text as HTML, for set:html. Everything written in the Sheet is escaped first. */
export function rich(key: ContentKey, { emClass, sources }: RichOptions = {}): string {
  const format = (s: string) => {
    const out = s
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, `<em${emClass ? ` class="${emClass}"` : ''}>$1</em>`);
    if (out.includes('*')) throw new Error(`[content] "${key}" has an asterisk without its pair`);
    return out.replace(/\bpli\b(?!\.com)/g, '<em class="pli">pli</em>').replace(/[ \t]*\n[ \t]*/g, '<br />');
  };

  // Links first, set aside as placeholders so the address is never touched by the other marks.
  const links: string[] = [];
  let out = escape(filled(key)).replace(LINK, (_, label: string, href: string) => {
    links.push(anchor(format(label), href, escape(siteOf(href))));
    return `\u0000${links.length - 1}\u0000`;
  });
  if (/[[\]]/.test(out)) {
    throw new Error(`[content] "${key}" has a link written wrong: use [text](https://…), with no spaces in the address`);
  }
  out = format(out);

  if (sources && !links.length) {
    for (const s of sources) {
      const phrase = escape(s.phrase);
      if (out.includes(phrase)) out = out.replace(phrase, () => anchor(phrase, escape(s.href), escape(s.source)));
    }
  }
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => links[Number(i)]);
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
