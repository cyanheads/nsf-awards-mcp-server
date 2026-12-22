/**
 * @fileoverview Checks the query rewrite against NSF's measured search rules: whatever is sent must
 * find the documents that the query means in ordinary Boolean terms.
 * @module tests/fuzz/query-grammar.fuzz.test
 */

import fc from 'fast-check';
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

const expression = fc.letrec<{ node: Expression; term: Expression }>((tie) => ({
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
  term: fc.record({ term: fc.constantFrom(...TERMS), type: fc.constant('term' as const) }),
})).node;

const documents = fc.uniqueArray(fc.constantFrom(...PASSAGES), { maxLength: 4 });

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

/** Whether a passage of the document holds these words side by side. */
function hasWords(document: string[], words: string): boolean {
  const wanted = ` ${words.replace(/["/-]/g, ' ').trim()} `;
  return document.some((passage) => ` ${passage} `.includes(wanted));
}

/** Ordinary Boolean meaning. A term is found where its words stand side by side. */
function means(node: Expression, document: string[]): boolean {
  switch (node.type) {
    case 'term':
      return hasWords(document, node.term);
    case 'not':
      return !means(node.operand, document);
    case 'and':
      return node.operands.every((child) => means(child, document));
    case 'or':
      return node.operands.some((child) => means(child, document));
  }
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
  ])('%s', (_rule, query, document, expected) => {
    expect(nsfFinds(query, document)).toBe(expected);
  });
});

describe('rewriteQuery', () => {
  it('sends a query that finds what the original means, or refuses it', () => {
    let accepted = 0;
    let misplacedNot = 0;
    let nothingToInclude = 0;

    fc.assert(
      fc.property(
        expression,
        fc.array(documents, { maxLength: 12, minLength: 12 }),
        (node, texts) => {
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
        },
      ),
      { numRuns: 3_000, seed: SEED },
    );

    // Each outcome has to come up often, or the checks above prove nothing.
    expect(accepted).toBeGreaterThan(1_000);
    expect(misplacedNot).toBeGreaterThan(100);
    expect(nothingToInclude).toBeGreaterThan(100);
  });

  it('sends only plain words, quoted phrases, and operators, whatever it is given', () => {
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
      ),
    );
    const outcomes = new Set<boolean>();
    fc.assert(
      fc.property(fc.array(fragment, { maxLength: 20 }), (fragments) => {
        const result = rewriteQuery(fragments.join(' '));
        outcomes.add(result.ok);
        if (!result.ok) return;
        expect(result.sent).toMatch(
          /^(?:"[^"]*"|[\p{L}\p{N}*?]+)(?: (?:AND|OR|NOT) (?:"[^"]*"|[\p{L}\p{N}*?]+))*$/u,
        );
        expect(result.sent.length).toBeLessThanOrEqual(1_500);
      }),
      { numRuns: 3_000, seed: SEED },
    );
    expect(outcomes).toEqual(new Set([true, false]));
  });
});
