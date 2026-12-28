/**
 * @fileoverview Finds email addresses and phone numbers in free text. The same matcher masks what
 * NSF returns and refuses a filter that holds one.
 * @module services/nsf/contact-details
 */

import { decodeEntities } from './plain-text.js';

/** Half-open range of characters. */
interface Span {
  end: number;
  start: number;
}

/** Where one contact detail is, and the text that stands in for it. */
interface ContactSpan extends Span {
  replacement: string;
}

/** Text as the patterns read it. */
interface Reading {
  /** Where the source of each character ends and starts. Absent when nothing changed. */
  ends?: number[];
  plain: string;
  starts?: number[];
}

/** A tag, a comment, or an entity, any of which can divide an address in text that isn't rendered. */
const MARKUP = /<(?:\s?\/?[a-z]|!--)[^<>]*>|&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,31});/gi;
/** Characters nobody sees, such as a soft hyphen, that would split an address for a pattern. */
const INVISIBLE = /\p{Cf}/u;
const DASH = /[\p{Pd}\u2212]/u;
/** Forms of ASCII characters in another width, such as a full-width at sign. */
const OTHER_WIDTH = /[\uFE50-\uFE6B\uFF01-\uFF5E]/;

/**
 * `name@host.tld`, with `[at]`, `(at)`, `[dot]`, and `(dot)` accepted, and an apostrophe inside the
 * name. Allow breaks around domain dots. In prose a dot and space usually end a sentence, so
 * only join them before a familiar suffix or when the dot itself stands apart.
 */
const EMAIL =
  /(?<![\p{L}\p{N}._%+-]['’]?)[\p{L}\p{N}._%+-]+(?:['’][\p{L}\p{N}._%+-]+)* ?(?:@|\[at\]|\(at\)) ?(?:[\p{L}\p{N}_-]+(?: ?\.\n?| \. |\. (?=(?:edu|com|org|net|gov|mil)\b)| ?[[(]dot[\])] ?))+\p{L}{2,}/giu;

/** What every address in that form holds. Text without it skips the slower search. */
const AT_SIGN = /@|[[(]at[\])]/i;

/**
 * `name AT host DOT edu`, alone or mixed with the signs above. Both are also words and DOT a
 * department, so the last part must be the ending of a domain and no English word: `AT the DOT in`
 * is no address, and `AT host DOT ac DOT in` is.
 */
const SPELLED_EMAIL =
  /(?<![\p{L}\p{N}._%+-]['’]?)[\p{L}\p{N}._%+-]+(?:['’][\p{L}\p{N}._%+-]+)*(?: ?(?:@|[[(][Aa][Tt][\])]) ?| AT )[\p{L}\p{N}_-]+(?:(?:\.| ?[[(][Dd][Oo][Tt][\])] ?| DOT )[\p{L}\p{N}_-]+)*(?: ?[[(][Dd][Oo][Tt][\])] ?| DOT )(?:edu|com|org|net|gov|mil|EDU|COM|ORG|GOV|MIL|(?:ac|co|edu|gov|org|res|AC|CO|EDU|GOV|ORG|RES) DOT [A-Za-z]{2}|(?!am|an|as|at|be|by|do|he|if|in|is|it|me|my|no|of|on|or|so|to|up|us|we)[a-z]{2})(?![\p{L}\p{N}])/gu;

/** What every address in that form holds. */
const SPELLED_DOT = / DOT |[[(]dot[\])]/i;

/** `+` and 9 to 15 digits, each after at most two separators. */
const INTERNATIONAL_PHONE = /(?<![\w+])\+[1-9](?:[ .()-]{0,2}\d){8,14}(?!\d)/g;

/** A US number: `(206) 555-0100`, two equal separators, or a space and then a hyphen. */
const US_PHONE =
  /(?<![\w-]|\d\.)(?:1[ .-]?)?(?:\(\d{3}\)[ .-]?\d{3}[ .-]\d{4}|\d{3}(?:([ .-])\d{3}\1| \d{3}-)\d{4})(?!\d|[.-]\d)/g;

/**
 * A US number with a slash after the area code (`206/555-0100`), spaces around its hyphens
 * (`206 - 555 - 0100`), or a hyphen and then a space (`206-555 0100`). Grants, ranges, and links are
 * written so too, so both groups must start with 2 to 9, as they do in a US number.
 */
const LOOSE_US_PHONE =
  /(?<![\w-]|\d\.)(?:\+?1(?: ?- ?|[ .]))?(?:(?:\([2-9]\d\d\)|[2-9]\d\d)(?: ?\/ ?[2-9]\d\d(?: ?- ?|[ .])| ?- ?[2-9]\d\d ?- ?)|\([2-9]\d\d\) ?[2-9]\d\d ?- ?|[2-9]\d\d-[2-9]\d\d )\d{4}(?!\d|[.-]\d)/g;

/** A range of pages and its year, as in `221-234 2014`. */
const PAGES_AND_YEAR = /(\d{3})-(\d{3}) (?:1[89]|20)\d\d$/;

/** Digits in a DOI can be grouped like a phone number, as in `10.1656/045.025.0100`. */
const DOI = /\b10\.\d{4,9}\/\S+/g;

const LINK = /\b(?:https?:\/\/|www\.)\S+/gi;

const EMAIL_MARK = '[email withheld]';
const PHONE_MARK = '[phone withheld]';

/**
 * Contact details in `text`, in order and apart. Overlapping matches count as one. Text with markup
 * is read twice, as it stands and as a browser would show it: an address can be inside a tag or
 * divided by one.
 */
export function findContacts(text: string): ContactSpan[] {
  const markup = [...text.matchAll(MARKUP)];
  const matches = searchReading(asRead(text));
  if (markup.length > 0) matches.push(...searchReading(asRead(text, markup)));

  const contacts: ContactSpan[] = [];
  for (const match of matches.sort(byStart)) {
    const last = contacts.at(-1);
    if (last && match.start < last.end) last.end = Math.max(last.end, match.end);
    else contacts.push(match);
  }
  return contacts;
}

/** Every match in one reading, at its place in the source. */
function searchReading({ ends, plain, starts }: Reading): ContactSpan[] {
  const find = (pattern: RegExp): Span[] =>
    Array.from(plain.matchAll(pattern), (match) => ({
      end: match.index + match[0].length,
      start: match.index,
    }));

  const emails = [
    ...(AT_SIGN.test(plain) ? find(EMAIL) : []),
    ...(SPELLED_DOT.test(plain) ? find(SPELLED_EMAIL) : []),
  ];
  const loose = find(LOOSE_US_PHONE).filter(
    ({ end, start }) => !isPagesAndYear(plain.slice(start, end)),
  );
  const phones = outside(
    [...find(INTERNATIONAL_PHONE), ...find(US_PHONE), ...outside(loose, () => find(LINK))].sort(
      byStart,
    ),
    () => find(DOI),
  );
  return [
    ...emails.map((span) => ({ ...span, replacement: EMAIL_MARK })),
    ...phones.map((span) => ({ ...span, replacement: PHONE_MARK })),
  ].map(({ end, replacement, start }) => ({
    end: ends?.[end - 1] ?? end,
    replacement,
    start: starts?.[start] ?? start,
  }));
}

const byStart = (a: Span, b: Span) => a.start - b.start;

/** The spans that start and end in none of the holders. Both lists are in order, so one pass does. */
function outside(spans: Span[], findHolders: () => Span[]): Span[] {
  if (spans.length === 0) return spans;
  const holders = findHolders();
  let next = 0;
  return spans.filter(({ end, start }) => {
    while ((holders[next]?.start ?? start) < start) next++;
    return end > (holders[next - 1]?.end ?? 0);
  });
}

function isPagesAndYear(match: string): boolean {
  const [, first, last] = PAGES_AND_YEAR.exec(match) ?? [];
  return first !== undefined && last !== undefined && first <= last;
}

/**
 * `text` as a reader sees it: each run of white space is one character, every dash a hyphen, a
 * full-width character its usual form, and invisible characters are gone. So is any `markup`, except
 * that an entity is the character it names.
 */
function asRead(text: string, markup: RegExpExecArray[] = []): Reading {
  if (markup.length === 0 && !/[^\x20-\x7e]| {2}/.test(text)) return { plain: text };
  const starts: number[] = [];
  const ends: number[] = [];
  let plain = '';
  let last = '';
  let next = 0;
  for (let start = 0, end = 0; start < text.length; start = end) {
    end = start + 1;
    let character = text.charAt(start);
    const mark = markup[next];
    if (mark?.index === start) {
      next++;
      end = start + mark[0].length;
      character = character === '&' ? decodeEntities(mark[0]) : '';
    }
    if (character === '') continue;
    const code = character.charCodeAt(0);
    // Nearly all text is plain ASCII, which needs none of the checks below.
    if (code <= 0x20 || code >= 0x7f) {
      if (INVISIBLE.test(character)) continue;
      // A table cell or line can end at a domain dot. Keep the break distinct from prose.
      if (character.trim() === '') character = character === '\n' && last === '.' ? '\n' : ' ';
      else if (DASH.test(character)) character = '-';
      else if (OTHER_WIDTH.test(character)) character = character.normalize('NFKC');
    }
    if (character === ' ' && (last === ' ' || last === '\n')) continue;
    last = character;
    plain += character;
    // An entity can name more than one character, or be none.
    for (let unit = 0; unit < character.length; unit++) {
      starts.push(start);
      ends.push(end);
    }
  }
  return { ends, plain, starts };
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

/** Keep the identifier's original escapes unless decoding reveals a contact. */
export function maskIdentifierContacts(text: string): string {
  const masked = maskContacts(text);
  const decoded = decodePercent(masked);
  if (decoded === masked) return masked;
  const safe = maskContacts(decoded);
  return safe === decoded ? masked : safe;
}

/** Whether `text` holds an email address or phone number, percent-encoded or not. */
export function hasContacts(text: string): boolean {
  if (findContacts(text).length > 0) return true;
  const decoded = decodePercent(text);
  return decoded !== text && findContacts(decoded).length > 0;
}

const utf8 = new TextDecoder();

function decodePercent(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (codes) =>
    utf8.decode(Uint8Array.from(codes.slice(1).split('%'), (code) => Number.parseInt(code, 16))),
  );
}
