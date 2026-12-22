/**
 * @fileoverview Finds email addresses and phone numbers in free text. The same matcher masks what
 * NSF returns and refuses a filter that holds one.
 * @module services/nsf/contact-details
 */

/** Half-open character range of one contact detail, and the text that stands in for it. */
interface ContactSpan {
  end: number;
  replacement: string;
  start: number;
}

/** Characters nobody sees, such as a soft hyphen, that would split an address for a pattern. */
const INVISIBLE = /\p{Cf}/u;
const DASH = /[\p{Pd}\u2212]/u;

/**
 * `name@host.tld`, with `[at]`, `(at)`, `[dot]`, and `(dot)` accepted. The lookbehind lets a match
 * start only where a word starts, which keeps a long run of word characters linear.
 */
const EMAIL =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+ ?(?:@|\[at\]|\(at\)) ?[\p{L}\p{N}_-]+(?:(?:\.| ?[[(]dot[\])] ?)[\p{L}\p{N}_-]+)*(?:\.| ?[[(]dot[\])] ?)\p{L}{2,}/giu;

/** What every address holds. Text without it skips the slower search for {@link EMAIL}. */
const AT_SIGN = /@|[[(]at[\])]/i;

/** `+` and 9 to 15 digits, each after at most two separators. */
const INTERNATIONAL_PHONE = /(?<![\w+])\+[1-9](?:[ .()-]{0,2}\d){8,14}(?!\d)/g;

/**
 * A US number: `(206) 555-0100`, two equal separators, or a space and then a hyphen. A hyphen and
 * then a space is a page range before a year, as in `221-234 2014`, and stays.
 */
const US_PHONE =
  /(?<![\w-]|\d\.)(?:1[ .-]?)?(?:\(\d{3}\)[ .-]?\d{3}[ .-]\d{4}|\d{3}(?:([ .-])\d{3}\1| \d{3}-)\d{4})(?!\d|[.-]\d)/g;

/** Digits in a DOI can be grouped like a phone number, as in `10.1656/045.025.0100`. */
const DOI = /\b10\.\d{4,9}\/\S+/g;

const EMAIL_MARK = '[email withheld]';
const PHONE_MARK = '[phone withheld]';

/** Contact details in `text`, in order. Overlapping matches count as one. */
export function findContacts(text: string): ContactSpan[] {
  const { plain, positions } = asRead(text);
  const find = (pattern: RegExp) =>
    Array.from(plain.matchAll(pattern), (match) => ({
      end: match.index + match[0].length,
      start: match.index,
    }));
  const phones = [...find(INTERNATIONAL_PHONE), ...find(US_PHONE)];
  const dois = phones.length > 0 ? find(DOI) : [];
  const matches = [
    ...(AT_SIGN.test(plain) ? find(EMAIL) : []).map((span) => ({
      ...span,
      replacement: EMAIL_MARK,
    })),
    ...phones
      .filter(({ end, start }) => !dois.some((doi) => doi.start < start && end <= doi.end))
      .map((span) => ({ ...span, replacement: PHONE_MARK })),
  ].sort((a, b) => a.start - b.start);

  const spans: ContactSpan[] = [];
  for (const match of matches) {
    const last = spans.at(-1);
    if (last && match.start < last.end) last.end = Math.max(last.end, match.end);
    else spans.push(match);
  }
  if (!positions) return spans;
  return spans.map(({ end, replacement, start }) => ({
    end: (positions[end - 1] ?? 0) + 1,
    replacement,
    start: positions[start] ?? 0,
  }));
}

/**
 * `text` as a reader sees it: every run of white space is one space, every dash a hyphen, and
 * invisible characters are gone. `positions` maps each character back, and is absent when nothing
 * changed.
 */
function asRead(text: string): { plain: string; positions?: number[] } {
  if (!/[^\x20-\x7e]| {2}/.test(text)) return { plain: text };
  const positions: number[] = [];
  let plain = '';
  let endsInSpace = false;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    let character = text.charAt(index);
    // Nearly all text is plain ASCII, and the checks below are slow on a long report.
    if (code <= 0x20 || code >= 0x7f) {
      if (INVISIBLE.test(character)) continue;
      if (character.trim() === '') character = ' ';
      else if (DASH.test(character)) character = '-';
    }
    if (character === ' ' && endsInSpace) continue;
    endsInSpace = character === ' ';
    plain += character;
    positions.push(index);
  }
  return { plain, positions };
}

/** `text` with each email address and phone number replaced by a marker. */
export function maskContacts(text: string): string {
  let masked = '';
  let from = 0;
  for (const { end, replacement, start } of findContacts(text)) {
    masked += text.slice(from, start) + replacement;
    from = end;
  }
  return masked + text.slice(from);
}

/** Whether `text` holds an email address or phone number, percent-encoded or not. */
export function hasContacts(text: string): boolean {
  return findContacts(text).length > 0 || findContacts(decodePercent(text)).length > 0;
}

function decodePercent(text: string): string {
  return text.replace(/%[0-7][0-9a-f]/gi, (code) =>
    String.fromCharCode(Number.parseInt(code.slice(1), 16)),
  );
}
