/**
 * @fileoverview Checks the query rewrite against NSF's measured search rules: whatever is sent must
 * find the documents that the query means in ordinary Boolean terms.
 * @module tests/fuzz/query-grammar.fuzz.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { rewriteQuery } from '@/services/nsf/query-grammar.js';

const SEED = 20_261_222;

type Expression =
  | { term: string; type: 'term' }
  | { operand: Expression; type: 'not' }
  | { join: string; operands: Expression[]; type: 'and' }
  | { operands: Expression[]; type: 'or' };

/** Words, phrases, and words NSF would split apart without quotes. */
const TERMS = ['coral', 'ice', 'sea', '"deep sea"', 'sea-ice', 'deep/ice', '"ice"'];

/** Passages to build documents from. They hold the terms, and their parts on their own. */
const PASSAGES = ['coral', 'ice', 'sea', 'deep', 'deep sea', 'sea ice', 'deep ice', 'policy'];

/** Terms NSF can hold in several spellings, each with every spelling that a search for it means. */
const SPELLED = new Map([
  ['café', ['café', 'cafe']],
  ['cafe', ['cafe']],
  ['"café ice"', ['café ice', 'cafe ice']],
  ['"cafe ice"', ['cafe ice']],
  ['Möbius', ['möbius', 'mobius', 'moebius']],
  ['moebius', ['moebius']],
  ["sailor's", ["sailor's", 'sailor’s', 'sailor s']],
  ['sailor’s', ["sailor's", 'sailor’s', 'sailor s']],
  ['sailor', ['sailor']],
  ['ﬁeld', ['field', 'ﬁeld']],
  ['ice', ['ice']],
]);

/** Passages in each of those spellings, and in some that only a part of a term fits. */
const SPELLED_PASSAGES = [...new Set([...SPELLED.values()].flat()), 'sailors', 'policy'];

const expressionOf = (terms: string[]) =>
  fc.letrec<{ node: Expression; term: Expression }>((tie) => ({
    node: fc.oneof(
      { depthSize: 'medium', maxDepth: 4 },
      { arbitrary: tie('term'), weight: 3 },
      {
        arbitrary: fc.record({ operand: tie('node'), type: fc.constant('not' as const) }),
        weight: 1,
      },
      {
        arbitrary: fc.record({
          join: fc.constantFrom(' ', ' AND ', ' and '),
          operands: fc.array(tie('node'), { maxLength: 3, minLength: 2 }),
          type: fc.constant('and' as const),
        }),
        weight: 2,
      },
      {
        arbitrary: fc.record({
          operands: fc.array(tie('node'), { maxLength: 3, minLength: 2 }),
          type: fc.constant('or' as const),
        }),
        weight: 2,
      },
    ),
    term: fc.record({ term: fc.constantFrom(...terms), type: fc.constant('term' as const) }),
  })).node;

const documentsOf = (passages: string[]) =>
  fc.array(fc.uniqueArray(fc.constantFrom(...passages), { maxLength: 4 }), {
    maxLength: 12,
    minLength: 12,
  });

/** The query a caller would type for an expression, with parentheses only where it needs them. */
function write(node: Expression): string {
  const group = (child: Expression, needsGroup: boolean) =>
    needsGroup ? `(${write(child)})` : write(child);
  switch (node.type) {
    case 'term':
      return node.term;
    case 'not':
      return `NOT ${group(node.operand, node.operand.type === 'and' || node.operand.type === 'or')}`;
    case 'and':
      return node.operands.map((child) => group(child, child.type === 'or')).join(node.join);
    case 'or':
      return node.operands.map((child) => write(child)).join(' OR ');
  }
}

/** Whether a passage of the document holds these words side by side, with the same accents. */
function hasWords(document: string[], words: string): boolean {
  const wanted = ` ${words.replace(/["/-]/g, ' ').trim().toLowerCase()} `;
  return document.some((passage) => ` ${passage} `.includes(wanted));
}

/** Whether a term is in the document, where `isLeftOut` says that the query wants it left out. */
type Finds = (term: string, document: string[], isLeftOut: boolean) => boolean;

/** Ordinary Boolean meaning. By default a term is found where its words stand side by side. */
function means(
  node: Expression,
  document: string[],
  finds: Finds = (term) => hasWords(document, term),
  isLeftOut = false,
): boolean {
  switch (node.type) {
    case 'term':
      return finds(node.term, document, isLeftOut);
    case 'not':
      return !means(node.operand, document, finds, !isLeftOut);
    case 'and':
      return node.operands.every((child) => means(child, document, finds, isLeftOut));
    case 'or':
      return node.operands.some((child) => means(child, document, finds, isLeftOut));
  }
}

/** The terms a query asks for, or those it wants left out. */
function termsOf(node: Expression, leftOut: boolean, isLeftOut = false): string[] {
  if (node.type === 'term') return leftOut === isLeftOut ? [node.term] : [];
  if (node.type === 'not') return termsOf(node.operand, leftOut, !isLeftOut);
  return node.operands.flatMap((child) => termsOf(child, leftOut, isLeftOut));
}

/**
 * NSF's search as measured. A space means OR, AND binds tighter than OR, parentheses are ignored,
 * an unquoted hyphen or slash splits a word into ORed parts, an unbalanced quote matches nothing,
 * and trailing NOT terms leave out of the whole result.
 * @throws for a NOT anywhere else, where NSF's counts are wrong.
 */
function nsfFinds(query: string, document: string[]): boolean {
  if (query.split('"').length % 2 === 0) return false;
  const tokens = (query.match(/"[^"]*"|[()]|[^\s()"]+/g) ?? []).filter((t) => !/^[()]$/.test(t));
  const finds = (token: string) =>
    token.startsWith('"')
      ? hasWords(document, token)
      : token.split(/[-/]/).some((part) => hasWords(document, part));

  const tail = tokens.includes('NOT') ? tokens.slice(tokens.indexOf('NOT')) : [];
  const body = tokens.slice(0, tokens.length - tail.length);
  const excluded = tail.filter((_, index) => index % 2 === 1);
  if (tail.some((token, index) => (token === 'NOT') !== (index % 2 === 0)) || tail.length % 2 === 1)
    throw new Error(`NSF counts wrong when NOT is not at the end: ${query}`);

  const alternatives: string[][] = [];
  let joinsLast = false;
  for (const token of body) {
    if (token === 'AND') joinsLast = true;
    else if (token !== 'OR') {
      if (joinsLast) alternatives.at(-1)?.push(token);
      else alternatives.push([token]);
      joinsLast = false;
    }
  }
  return alternatives.some((terms) => terms.every(finds)) && !excluded.some(finds);
}

describe("NSF's measured rules, as this file evaluates them", () => {
  it.each([
    ['a space means OR', 'coral ice', ['ice'], true],
    ['AND needs both', 'coral AND ice', ['ice'], false],
    ['AND binds tighter than OR', 'coral AND ice OR sea', ['sea'], true],
    ['AND binds tighter on the right', 'sea OR coral AND ice', ['ice'], false],
    ['parentheses are ignored', '(coral OR sea) AND ice', ['coral'], true],
    ['a trailing NOT covers every alternative', 'coral OR sea NOT ice', ['coral', 'ice'], false],
    ['an unquoted hyphen splits a word', 'sea-ice', ['ice'], true],
    ['a quoted hyphen does not', '"sea-ice"', ['ice'], false],
    ['a quoted hyphen matches the phrase', '"sea-ice"', ['sea ice'], true],
    ['an unbalanced quote matches nothing', '"coral', ['coral'], false],
    ['an accent matters', 'café', ['cafe'], false],
    ['a capital does not', 'Café', ['café'], true],
    ['an apostrophe is part of the word', '"sailor\'s"', ['sailor s'], false],
    ['a curly one is another word', '"sailor\'s"', ['sailor’s'], false],
  ])('%s', (_rule, query, document, expected) => {
    expect(nsfFinds(query, document)).toBe(expected);
  });
});

describe('rewriteQuery', () => {
  it('sends a query that finds what the original means, or refuses it', async () => {
    let accepted = 0;
    let misplacedNot = 0;
    let nothingToInclude = 0;

    await fc.assert(
      fc.property(expressionOf(TERMS), documentsOf(PASSAGES), (node, texts) => {
        const query = write(node);
        const result = rewriteQuery(query);
        if (result.ok) {
          accepted++;
          const wrong = [[], ...texts].find(
            (text) => nsfFinds(result.sent, text) !== means(node, text),
          );
          expect(wrong, `${query} => ${result.sent}`).toBeUndefined();
          return;
        }
        const [suggestion] = result.literals;
        if (suggestion !== undefined) {
          misplacedNot++;
          expect(rewriteQuery(suggestion), `${query} => ${suggestion}`).toMatchObject({
            ok: true,
          });
        } else if (!/alternatives|characters/.test(result.message)) {
          nothingToInclude++;
          // The only other thing NSF can't say about these terms: find what lacks all of them.
          expect(means(node, []), query).toBe(true);
        }
      }),
      { numRuns: 3_000, seed: SEED },
    );

    // Each outcome has to come up often, or the checks above prove nothing.
    expect(accepted).toBeGreaterThan(1_000);
    expect(misplacedNot).toBeGreaterThan(100);
    expect(nothingToInclude).toBeGreaterThan(100);
  });

  it('finds every spelling of a term, less what there was no room for', async () => {
    const outcomes = { exempt: 0, noRoom: 0, refused: 0, whole: 0 };
    /** The letters NSF gets for a term as it was typed. */
    const asSent = (term: string) => term.replaceAll('ﬁ', 'fi');
    /** The same query with a plain word for each term, as long as the term is. */
    const inPlainWords = (node: Expression): Expression => {
      if (node.type === 'term') {
        const term = asSent(node.term);
        const letter = String.fromCharCode(97 + [...SPELLED.keys()].indexOf(node.term));
        const word = letter.repeat(term.replaceAll('"', '').length);
        return { term: /["'’]/.test(term) ? `"${word}"` : word, type: 'term' };
      }
      if (node.type === 'not') return { ...node, operand: inPlainWords(node.operand) };
      return { ...node, operands: node.operands.map(inPlainWords) };
    };

    await fc.assert(
      fc.property(
        expressionOf([...SPELLED.keys()]),
        documentsOf(SPELLED_PASSAGES),
        (node, texts) => {
          const query = write(node);
          const result = rewriteQuery(query);
          expect(result.ok, query).toBe(rewriteQuery(write(inPlainWords(node))).ok);
          if (!result.ok) {
            outcomes.refused++;
            return;
          }
          const asked = termsOf(node, false).map(asSent);
          /** A spelling to leave out, unless the query asks for it in so many words. */
          const isExempt = (spelling: string) =>
            asked.some((term) => hasWords([term.replaceAll('"', '').toLowerCase()], spelling));
          const every: Finds = (term, document, isLeftOut) =>
            (SPELLED.get(term) ?? []).some(
              (spelling, index) =>
                hasWords(document, spelling) && !(isLeftOut && index > 0 && isExempt(spelling)),
            );
          const asWritten: Finds = (term, document) => hasWords(document, asSent(term));

          const isWhole = !result.notices.some((notice) => notice.includes('no room'));
          outcomes[isWhole ? 'whole' : 'noRoom']++;
          if (termsOf(node, true).some((term) => SPELLED.get(term)?.slice(1).some(isExempt)))
            outcomes.exempt++;
          // Without room for all, a term is found in some of its spellings, as typed at least.
          const least: Finds = (...of) => (of[2] || isWhole ? every : asWritten)(...of);
          const most: Finds = (...of) => (of[2] && !isWhole ? asWritten : every)(...of);
          for (const text of [[], ...texts]) {
            const isFound = nsfFinds(result.sent, text);
            const context = `${query} => ${result.sent} in ${JSON.stringify(text)}`;
            if (means(node, text, least)) expect(isFound, context).toBe(true);
            if (!means(node, text, most)) expect(isFound, context).toBe(false);
          }
        },
      ),
      { numRuns: 3_000, seed: SEED },
    );
    expect(outcomes.whole).toBeGreaterThan(1_000);
    expect(outcomes.noRoom).toBeGreaterThan(100);
    expect(outcomes.exempt).toBeGreaterThan(30);
    expect(outcomes.refused).toBeGreaterThan(100);
  });

  it('sends only plain words, quoted phrases, and operators, whatever it is given', async () => {
    const fragment = fc.oneof(
      fc.string({ maxLength: 8, unit: 'grapheme' }),
      fc.constantFrom(
        'AND',
        'OR',
        'NOT',
        'or',
        'not',
        '(',
        ')',
        '"',
        '“',
        '-',
        '*',
        '?',
        '\\',
        '&',
        '’',
        'é',
        'ö',
        'ﬁ',
        'µ',
        'ʻ',
        '\u0301',
        '₂',
        '10⁶',
        '½',
        '™',
        'ＯＲ',
        '（',
      ),
    );
    const outcomes = new Set<boolean>();
    await fc.assert(
      fc.property(
        fc.array(fragment, { maxLength: 20 }),
        fc.constantFrom(' ', ''),
        (fragments, joiner) => {
          const result = rewriteQuery(fragments.join(joiner));
          outcomes.add(result.ok);
          if (!result.ok) return;
          expect(result.sent).toMatch(
            /^(?:"[^"]*"|[\p{L}\p{N}*?]+)(?: (?:AND|OR|NOT) (?:"[^"]*"|[\p{L}\p{N}*?]+))*$/u,
          );
          expect(result.sent.length).toBeLessThanOrEqual(1_500);
        },
      ),
      { numRuns: 3_000, seed: SEED },
    );
    expect(outcomes).toEqual(new Set([true, false]));
  });

  it('handles Hawaiian ʻokina and trailing ? invariants across random Boolean combinations', async () => {
    const trailingTerms = [
      'matter?',
      'gene?',
      'café?',
      'Hawaiʻi',
      'Hawaiʻi?',
      "Hawai'i",
      'self-assembly?',
      '"dark matter"?',
      'coral',
    ];
    let checked = 0;
    await fc.assert(
      fc.property(expressionOf(trailingTerms), (node) => {
        const query = write(node);
        const result = rewriteQuery(query);
        if (!result.ok) return;
        checked++;
        expect(result.sent).toMatch(
          /^(?:"[^"]*"|[\p{L}\p{N}*?]+)(?: (?:AND|OR|NOT) (?:"[^"]*"|[\p{L}\p{N}*?]+))*$/u,
        );
        expect(result.sent.length).toBeLessThanOrEqual(1_500);
        // Under NOT, a bare word ending in ? never adds the stripped plain word to NOT unless typed.
        const excludedTerms = new Set(termsOf(node, true));
        if (excludedTerms.has('matter?') && !excludedTerms.has('matter')) {
          expect(result.sent).not.toMatch(/ NOT matter(?:\s|$)/);
        }
      }),
      { numRuns: 1_500, seed: SEED },
    );
    expect(checked).toBeGreaterThan(400);
  });
});
