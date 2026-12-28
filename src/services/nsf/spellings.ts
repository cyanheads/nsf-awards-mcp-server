/**
 * @fileoverview The characters and spellings NSF can find a text by. It drops small digits, finds
 * nothing by full-width letters or a trademark sign, and compares accents and apostrophes exactly.
 * @module services/nsf/spellings
 */

import { plainLetters } from './fold-name.js';

const SMALL_DIGIT = /[⁰¹²³⁴-⁹₀-₉]/gu;

/** Stays as typed: NSF holds both micro signs, and a small digit depends on what is before it. */
const KEPT = /[\u00B5⁰¹²³⁴-⁹₀-₉]/u;
const LIGATURE = /[\uFB00-\uFB06]/;

/** Every form of an apostrophe that people type or paste. */
const APOSTROPHE = /['’‘ʼʻ′´`＇]/g;
const APOSTROPHE_IN_WORD = /(?<=\p{L})['’‘ʼʻ′´`＇](?=\p{L})/gu;
/** Any Unicode dash between two letters, as in hyphenated names pasted with an en-dash or hyphen. */
const DASH_BETWEEN_LETTERS = /(?<=\p{L})\p{Pd}(?=\p{L})/gu;
/** Bare words that NSF reads as Boolean operators unless wrapped in double quotes. */
const OPERATORS = new Set(['AND', 'OR', 'NOT']);

/**
 * `text` with its letters and digits in their usual form and without trademark signs. A small digit
 * after an ordinary one stays, since `10⁶` is not 106. No quote, parenthesis, or space can appear
 * that was not there, though a full-width `ＯＲ` becomes an operator.
 */
export function searchableText(text: string): string {
  return withUsualForms(text, (character) => KEPT.test(character));
}

function withUsualForms(text: string, isKept: (character: string) => boolean): string {
  return (
    text
      .replace(/[™®©]/g, '')
      // Unicode allows a letter any number of marks, and no real one has 30.
      .replace(/(\p{M}{30})\p{M}+/gu, '$1')
      .replace(/\P{ASCII}/gu, (character) => (isKept(character) ? character : usualForm(character)))
      .replace(/(\p{Nd}?)([⁰¹²³⁴-⁹₀-₉]+)/gu, (typed, number, small: string) =>
        number ? typed : small.normalize('NFKC'),
      )
      .normalize('NFC')
  );
}

/** A letter or number as plain ones, when Unicode reads it as nothing else. */
function usualForm(character: string): string {
  if (!/[\p{L}\p{N}]/u.test(character)) return character;
  const usual = character.normalize('NFKC');
  return /^[\p{L}\p{N}]+$/u.test(usual) ? usual : character;
}

/** How many small digits `text` holds. */
export function countSmallDigits(text: string): number {
  return text.match(SMALL_DIGIT)?.length ?? 0;
}

/** A name with the apostrophes NSF writes in one. */
export function straightApostrophes(name: string): string {
  return name.replace(APOSTROPHE, "'");
}

/** Any Unicode dash between two letters as an ASCII hyphen, as NSF writes hyphenated names. */
export function plainDashes(name: string): string {
  return name.replace(DASH_BETWEEN_LETTERS, '-');
}

/**
 * Drops a Hawaiian ʻokina from `text` (expected after {@link plainLetters} so vowels with macrons
 * are already plain). Drops U+02BB anywhere, U+2018 at word start before a vowel or between
 * vowels, and straight or right curly apostrophes between vowels.
 */
export function withoutOkina(text: string): string {
  return text
    .replaceAll('\u02BB', '')
    .replace(/(?<!\p{L})\u2018(?=[aeiou])/giu, '')
    .replace(/(?<=[aeiou])['\u2018\u2019](?=[aeiou])/giu, '');
}

/**
 * Institution filters take a single spelling. Only join vowels in a word that uses Hawaiian
 * letters and ends in a vowel. A keyword search can ask for both spellings instead.
 */
export function institutionApostrophes(plain: string): string {
  const joined = plain.replace(/[\p{L}'‘’]+/gu, (word) => {
    if (/^[aeiouhklmnpwʻ'‘’]*[aeiou]$/i.test(word)) return withoutOkina(word);
    return word
      .replace(/(?<=[aeiou])ʻ(?=[aeiou])/gi, "'")
      .replaceAll('ʻ', '')
      .replace(/(?<!\p{L})‘(?=[aeiou])/giu, '');
  });
  return straightApostrophes(joined);
}

/**
 * A value without double quotes, which this server adds itself where NSF needs them. NSF splits a
 * quoted surname into separate words, so `"De La Cruz"` would match every De, La, and Cruz.
 */
export function unquoted(value: string): string {
  return value.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Whether NSF takes `term` as one word without quotes. */
export function isBareWord(term: string): boolean {
  return /^[\p{L}\p{N}*?]+$/u.test(term);
}

function formatSpelling(spelling: string): string {
  return spelling.startsWith('"') || (isBareWord(spelling) && !OPERATORS.has(spelling))
    ? spelling
    : `"${spelling}"`;
}

/**
 * Other spellings of a search term, likeliest first: plain letters, then the rest. A phrase is
 * spelled one way throughout. An apostrophe can be a space too, which is how NSF reads some marks
 * that stand for one.
 *
 * @param term the term as sent, in quotes where it needs them
 * @param typed the same term before {@link searchableText}, for its ligatures
 */
export function otherSpellings(term: string, typed: string): string[] {
  // Without its accent, a letter on its own is a common word or an initial.
  const isOneLetter = !/[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(term);
  const letters = isOneLetter
    ? [term]
    : [plainLetters(term), term, plainLetters(term.replace(/[äöü]/gi, '$&e'))];
  const spellings = [
    ...letters.flatMap((spelling) => {
      const joined = withoutOkina(spelling);
      return joined === spelling ? [] : [joined];
    }),
    ...["'", '’', ' '].flatMap((mark) =>
      letters.map((spelling) => spelling.replace(APOSTROPHE_IN_WORD, mark)),
    ),
    term.replace(/[\u00B5\u03BC]/g, (micro) => (micro === '\u00B5' ? '\u03BC' : '\u00B5')),
    withUsualForms(typed, (character) => KEPT.test(character) || LIGATURE.test(character)),
  ];
  const others = new Set(
    spellings
      .filter((spelling) => /[\p{L}\p{N}]/u.test(spelling))
      .map(formatSpelling)
      // NSF ignores a wildcard in quotes.
      .filter((spelling) => isBareWord(spelling) || !isPattern(term)),
  );
  others.delete(term);
  return [...others];
}

/** Strips trailing `?` characters from `text` in linear time. */
export function stripTrailingQuestions(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 63) end--;
  return end === text.length ? text : text.slice(0, end);
}

/** Strips trailing `?` characters (and any trailing `™`, `®`, `©` after them) from `typed`. */
export function stripTypedTrailingQuestions(typed: string): string {
  let end = typed.length;
  while (end > 0 && (typed[end - 1] === '™' || typed[end - 1] === '®' || typed[end - 1] === '©'))
    end--;
  const beforeMarks = end;
  while (end > 0 && typed.charCodeAt(end - 1) === 63) end--;
  return end === beforeMarks ? typed : typed.slice(0, end);
}

/**
 * Plain-word spellings of a bare wildcard word ending in `?`, for when `?` is trailing punctuation
 * in a pasted title or question rather than a wildcard.
 */
export function withoutTrailingQuestion(term: string, typed: string): string[] {
  if (term.startsWith('"') || !term.endsWith('?')) return [];
  const plain = stripTrailingQuestions(term);
  if (!/[\p{L}\p{N}]/u.test(plain)) return [];
  const plainTyped = stripTypedTrailingQuestions(typed);
  return [...new Set([formatSpelling(plain), ...otherSpellings(plain, plainTyped)])].filter(
    (spelling) => spelling !== term,
  );
}

/**
 * Whether a search for `term` asks for `other` too: its words stand in the phrase, or a wildcard of
 * either could stand for the rest of the word.
 */
export function asksFor(term: string, other: string): boolean {
  const own = wordsOf(term);
  const wanted = wordsOf(other);
  if (!isPattern(term) && !isPattern(other))
    return ` ${own.join(' ')} `.includes(` ${wanted.join(' ')} `);
  const [word = '', ...more] = wanted;
  const shape = shapeOf(word);
  return (
    more.length === 0 && own.map(shapeOf).some((each) => fits(each, shape) || fits(shape, each))
  );
}

const isPattern = (term: string) => !term.startsWith('"') && /[*?]/.test(term);

/** The words NSF compares. In quotes, a wildcard is only punctuation. */
function wordsOf(term: string): string[] {
  const text = term.toLowerCase();
  return isPattern(term) ? [text] : (text.match(/[\p{L}\p{M}\p{N}'’‘]+/gu) ?? []);
}

/** A word by its letters, and by those before its first wildcard and after its last. */
interface Shape {
  end: string;
  hasWildcard: boolean;
  letters: string;
  start: string;
}

function shapeOf(word: string): Shape {
  const parts = word.split(/[*?]+/);
  const [start = ''] = parts;
  return { end: parts.at(-1) ?? '', hasWildcard: parts.length > 1, letters: parts.join(''), start };
}

/** Whether a word, apart from wildcards of its own, starts and ends as the pattern does. */
function fits({ letters }: Shape, { end, hasWildcard, start }: Shape): boolean {
  if (!hasWildcard) return letters === start;
  return (
    letters.length >= start.length + end.length &&
    letters.startsWith(start) &&
    letters.endsWith(end)
  );
}
