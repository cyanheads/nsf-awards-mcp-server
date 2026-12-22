/**
 * @fileoverview Tests for the rewrite of a Boolean query into NSF's own search syntax.
 * @module tests/services/nsf/query-grammar.test
 */

import { describe, expect, it } from 'vitest';
import { rewriteQuery } from '@/services/nsf/query-grammar.js';

function sent(query: string): string {
  const result = rewriteQuery(query);
  if (!result.ok) throw new Error(`Refused: ${result.message}`);
  return result.sent;
}

function refusal(query: string) {
  const result = rewriteQuery(query);
  if (result.ok) throw new Error(`Sent: ${result.sent}`);
  return result;
}

/** `count` different words of at least `length` characters. */
function words(count: number, length = 1): string[] {
  return Array.from({ length: count }, (_, index) => `w${index}`.padEnd(length, 'x'));
}

describe('rewriteQuery', () => {
  it.each([
    ['coral reef bleaching', 'coral AND reef AND bleaching'],
    [
      '("machine learning" OR "deep learning") climate',
      '"machine learning" AND climate OR "deep learning" AND climate',
    ],
    ['quantum NOT computing sensing', 'quantum AND sensing NOT computing'],
    ['(climate OR ocean) NOT policy', 'climate OR ocean NOT policy'],
    ['machine-learning', '"machine-learning"'],
  ])('writes %s as %s', (query, expected) => {
    expect(sent(query)).toBe(expected);
  });

  describe('words', () => {
    it.each([
      ['a word', 'coral', 'coral'],
      ['wildcards in a word', 'climat* ?cean', 'climat* AND ?cean'],
      ['letters outside ASCII', 'Müller café', 'Müller AND café'],
      ['a slash', 'AI/ML', '"AI/ML"'],
      ['an apostrophe', "Alzheimer's disease", '"Alzheimer\'s" AND disease'],
      ['a plus sign', 'C++ compilers', '"C++" AND compilers'],
      ['curly quotes', '“deep learning” ice', '"deep learning" AND ice'],
      ['a token without a letter or digit', 'R & D policy', 'R AND D AND policy'],
      ['an empty phrase', 'coral ""', 'coral'],
      ['line breaks and tabs', 'coral\n\treef', 'coral AND reef'],
      ['an operator inside a phrase', '"search AND rescue"', '"search AND rescue"'],
    ])('handles %s', (_case, query, expected) => {
      expect(sent(query)).toBe(expected);
    });
  });

  describe('precedence', () => {
    it.each([
      [
        'AND binds tighter than OR',
        'coral reef OR kelp forest',
        'coral AND reef OR kelp AND forest',
      ],
      ['AND binds tighter on the right', 'coral OR reef AND kelp', 'coral OR reef AND kelp'],
      ['a lower-case and is an operator', 'coral and reef', 'coral AND reef'],
      [
        'a group between words',
        'coral (reef OR atoll) heat',
        'coral AND reef AND heat OR coral AND atoll AND heat',
      ],
      [
        'two groups',
        '(coral OR kelp) (heat OR cold)',
        'coral AND heat OR coral AND cold OR kelp AND heat OR kelp AND cold',
      ],
      ['nested groups', '((coral) OR (kelp (heat)))', 'coral OR kelp AND heat'],
      ['NOT takes one word only', 'NOT policy coral', 'coral NOT policy'],
      ['AND NOT', 'coral AND NOT policy', 'coral NOT policy'],
      ['a repeated word', 'coral coral reef', 'coral AND reef'],
    ])('%s', (_case, query, expected) => {
      expect(sent(query)).toBe(expected);
    });
  });

  describe('NOT over a group', () => {
    it('leaves out each word of an OR group', () => {
      expect(sent('coral NOT (policy OR law)')).toBe('coral NOT policy NOT law');
    });

    it('cancels a double NOT', () => {
      expect(sent('NOT (NOT coral) reef')).toBe('coral AND reef');
    });

    it('turns NOT over an AND of NOTs into alternatives', () => {
      expect(sent('NOT (NOT coral AND NOT kelp)')).toBe('coral OR kelp');
    });

    it('refuses NOT over an AND group, which NSF cannot leave out as a pair', () => {
      expect(refusal('coral NOT (policy law)').ok).toBe(false);
    });
  });

  describe('NOT inside one alternative', () => {
    it('is refused with the query that applies it to every match', () => {
      const { literals, message } = refusal('climate OR ocean NOT policy');
      expect(message).toBe(
        'NOT policy applies only to ocean here. To exclude it from every match, write (climate OR ocean) NOT policy.',
      );
      expect(literals).toEqual(['(climate OR ocean) NOT policy']);
      expect(sent('(climate OR ocean) NOT policy')).toBe('climate OR ocean NOT policy');
    });

    it.each([
      ['coral reef OR kelp NOT policy', 'coral AND reef OR kelp NOT policy'],
      ['coral NOT law OR kelp NOT policy', 'coral OR kelp NOT law NOT policy'],
      ['deep-sea OR "sea ice" NOT policy', '"deep-sea" OR "sea ice" NOT policy'],
      ['coral NOT (policy law)', 'coral NOT policy NOT law'],
    ])('suggests a query NSF can answer for %s', (query, expected) => {
      const [suggestion = ''] = refusal(query).literals;
      expect(sent(suggestion)).toBe(expected);
    });

    it('is accepted when every alternative leaves out the same words', () => {
      expect(sent('coral NOT policy OR kelp NOT policy')).toBe('coral OR kelp NOT policy');
    });
  });

  it.each([
    ['a wildcard in a word that NSF splits', 'zyxnano-*'],
    ['a leading hyphen', 'zyxquantum -zyxcomputing'],
    ['an unbalanced quote', '"zyxopen quote'],
    ['nothing to include', 'NOT zyxpolicy'],
    ['nothing to include in one alternative', 'zyxcoral OR NOT zyxpolicy'],
    ['a parenthesis left open', '(zyxcoral OR zyxkelp'],
    ['a parenthesis never opened', 'zyxcoral) zyxkelp'],
    ['a lone asterisk', '*'],
    ['a lone question mark beside a word', 'zyxcoral ?'],
    ['AND without a left side', 'AND zyxcoral'],
    ['AND without a right side', 'zyxcoral AND'],
    ['OR without a left side', 'OR zyxcoral'],
    ['OR without a right side', 'zyxcoral OR'],
    ['NOT without a word', 'zyxcoral NOT'],
    ['two operators in a row', 'zyxcoral AND OR zyxkelp'],
    ['an empty group', 'zyxcoral ()'],
    ['only punctuation', '-- & !'],
    ['nothing', ''],
  ])('refuses %s, naming the input and quoting nothing', (_case, query) => {
    const { literals, message } = refusal(query);
    expect(message).toMatch(/\bquery\b/);
    expect(message).not.toMatch(/zyx/);
    expect(literals).toEqual([]);
  });

  describe('size', () => {
    it('sends 32 alternatives and refuses 33', () => {
      expect(sent(words(32).join(' OR ')).split(' OR ')).toHaveLength(32);
      expect(refusal(words(33).join(' OR ')).message).toMatch(/\bquery\b.*\b32\b/);
    });

    it('counts the alternatives that groups expand to', () => {
      const groups = (count: number) =>
        words(count)
          .map((word) => `(${word}a OR ${word}b)`)
          .join(' ');
      expect(sent(groups(5)).split(' OR ')).toHaveLength(32);
      expect(refusal(groups(6)).message).toMatch(/\b32\b/);
    });

    it('sends 1,500 characters and refuses 1,501', () => {
      expect(sent('a'.repeat(1_500))).toHaveLength(1_500);
      expect(refusal('a'.repeat(1_501)).message).toMatch(/\bquery\b.*1,500/);
    });

    it('measures the query as sent, which can be longer than the one given', () => {
      const query = words(5, 40)
        .map((word) => `(${word}a OR ${word}b)`)
        .join(' ');
      expect(query.length).toBeLessThan(500);
      expect(refusal(query).message).toMatch(/1,500/);
    });

    it('refuses hundreds of groups at once', () => {
      const query = Array.from({ length: 200 }, () => '(a OR b)').join(' ');
      expect(refusal(query).message).toMatch(/\b(?:32|1,500)\b/);
    });
  });

  describe('lower-case operators', () => {
    it('searches or as a word and says so', () => {
      expect(rewriteQuery('coral or reef')).toMatchObject({
        notices: ['Lower-case "or" was searched as a word; write OR to match either term.'],
        ok: true,
        sent: 'coral AND or AND reef',
      });
    });

    it('searches not as a word and says so', () => {
      expect(rewriteQuery('coral not reef')).toMatchObject({
        notices: [expect.stringMatching(/"not".*\bNOT\b/)],
        ok: true,
        sent: 'coral AND not AND reef',
      });
    });

    it('says both when both are there', () => {
      expect(rewriteQuery('coral or kelp not policy')).toMatchObject({
        notices: [expect.stringContaining('"or"'), expect.stringContaining('"not"')],
      });
    });

    it.each(['coral OR reef', 'coral and reef', '"to be or not to be"', 'oral knots'])(
      'has no notice for %s',
      (query) => {
        expect(rewriteQuery(query)).toMatchObject({ notices: [], ok: true });
      },
    );
  });

  it.each([
    ['coral reef', true],
    ['coral OR kelp reef', true],
    ['coral OR kelp', false],
    ['"coral reef"', false],
    ['coral NOT policy', false],
  ])('knows whether a match of %s needs more than one term', (query, joinsTerms) => {
    expect(rewriteQuery(query)).toMatchObject({ joinsTerms });
  });
});
