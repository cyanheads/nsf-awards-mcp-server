/**
 * @fileoverview Finds email addresses and phone numbers in free text. The same matcher masks what
 * NSF returns and refuses a filter that holds one.
 * @module services/nsf/contact-details
 */

/** Half-open range of characters. */
interface Span {
  end: number;
  start: number;
}

/** Where one contact detail is, and the text that stands in for it. */
interface ContactSpan extends Span {
  replacement: string;
}

/** Characters nobody sees, such as a soft hyphen, that would split an address for a pattern. */
const INVISIBLE = /\p{Cf}/u;
const DASH = /[\p{Pd}\u2212]/u;
/** Forms of ASCII characters in another width, such as a full-width at sign. */
const OTHER_WIDTH = /[\uFE50-\uFE6B\uFF01-\uFF5E]/;

/**
 * `name@host.tld`, with `[at]`, `(at)`, `[dot]`, and `(dot)` accepted, and an apostrophe inside the
 * name. The lookbehind lets a match start only where a name starts, which keeps a long run of word
 * characters linear.
 */
const EMAIL =
  /(?<![\p{L}\p{N}._%+-]['’]?)[\p{L}\p{N}._%+-]+(?:['’][\p{L}\p{N}._%+-]+)* ?(?:@|\[at\]|\(at\)) ?[\p{L}\p{N}_-]+(?:(?:\.| ?[[(]dot[\])] ?)[\p{L}\p{N}_-]+)*(?:\.| ?[[(]dot[\])] ?)\p{L}{2,}/giu;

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

/** Contact details in `text`, in order and apart. Overlapping matches count as one. */
export function findContacts(text: string): ContactSpan[] {
  const { plain, positions } = asRead(text);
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
  const matches = [
    ...emails.map((span) => ({ ...span, replacement: EMAIL_MARK })),
    ...phones.map((span) => ({ ...span, replacement: PHONE_MARK })),
  ].sort(byStart);

  const contacts: ContactSpan[] = [];
  for (const match of matches) {
    const last = contacts.at(-1);
    if (last && match.start < last.end) last.end = Math.max(last.end, match.end);
    else contacts.push(match);
  }
  if (!positions) return contacts;
  return contacts.map(({ end, replacement, start }) => ({
    end: (positions[end - 1] ?? 0) + 1,
    replacement,
    start: positions[start] ?? 0,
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
 * `text` as a reader sees it: every run of white space is one space, every dash a hyphen, a
 * full-width character its usual form, and invisible characters are gone. `positions` maps each
 * character back, and is absent when nothing changed.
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
      else if (OTHER_WIDTH.test(character)) character = character.normalize('NFKC');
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
