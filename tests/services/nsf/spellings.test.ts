/**
 * @fileoverview Tests for the characters and spellings that stand for the same text.
 * @module tests/services/nsf/spellings.test
 */

import { describe, expect, it } from 'vitest';
import {
  asksFor,
  otherSpellings,
  plainDashes,
  searchableText,
  straightApostrophes,
  stripTrailingQuestions,
  stripTypedTrailingQuestions,
  withoutOkina,
  withoutTrailingQuestion,
} from '@/services/nsf/spellings.js';
import { growth } from '../../helpers/count-steps.js';

describe('searchableText', () => {
  it.each([
    ['small digits after a letter', 'x²y₃', 'x2y3'],
    ['small digits after small digits', 'CO₂²', 'CO22'],
    ['small digits after a number', '10⁶ 5₂³ 7a₂', '10⁶ 5₂³ 7a2'],
    ['small digits after digits of another script', '٣²', '٣²'],
    ['ligatures', 'eﬃcient ﬂow ﬁeld', 'efficient flow field'],
    ['a letter of another width with its accent apart', 'ｅ\u0301tude', 'étude'],
    ['a letter with its accent apart', 'Schro\u0308dinger', 'Schrödinger'],
    ['signs', 'A™B®C©', 'ABC'],
    ['what is not letters or digits in another form', '½ ⑴ ⒈ № ℃ ﷺ … ´', '½ ⑴ ⒈ № ℃ ﷺ … ´'],
    ['both forms of the micro sign', 'µm μm', 'µm μm'],
    ['plain text', 'Coral reefs, 2026: "a survey"', 'Coral reefs, 2026: "a survey"'],
  ])('reads %s', (_case, text, expected) => {
    expect(searchableText(text)).toBe(expected);
  });

  it('gives the same text when read again', () => {
    for (const text of ['CO₂² 10⁶ １０⁶', 'Ⅳ ①² ﬃ™', 'ｅ\u0301 µ ½'])
      expect(searchableText(searchableText(text))).toBe(searchableText(text));
  });

  it('keeps the first marks of a long run of them', () => {
    const marks = '\u0301\u0323'.repeat(500);
    const read = searchableText(`a${marks}b`);
    expect(read.length).toBeLessThan(40);
    expect(read).toMatch(/^\p{L}\p{M}+b$/u);
  });

  it.each([
    ['small digits', '₂'],
    ['small digits after a number', '1⁶'],
    ['ligatures', 'ﬃ'],
    ['marks', '\u0301\u0323'],
  ])('keeps its work in step with the length of %s', async (_case, part) => {
    expect(await growth((size) => searchableText(part.repeat(size)), 1_000)).toBeLessThan(2.5);
  });
});

describe('straightApostrophes', () => {
  it('changes every form, wherever it stands', () => {
    expect(straightApostrophes("'a’b‘cʼdʻe′f´g`h＇")).toBe("'a'b'c'd'e'f'g'h'");
  });

  it('changes nothing else', () => {
    expect(straightApostrophes('“De La” Cruz, 5″')).toBe('“De La” Cruz, 5″');
  });
});

describe('plainDashes', () => {
  it.each([
    ['hyphen U+2010', 'Kinsman\u2010Costello', 'Kinsman-Costello'],
    ['non-breaking hyphen U+2011', 'Kinsman\u2011Costello', 'Kinsman-Costello'],
    ['figure dash U+2012', 'Kinsman\u2012Costello', 'Kinsman-Costello'],
    [
      'en dash U+2013',
      'University of California\u2013Berkeley',
      'University of California-Berkeley',
    ],
    ['em dash U+2014', 'Smith\u2014Doerr', 'Smith-Doerr'],
    ['horizontal bar U+2015', 'Smith\u2015Doerr', 'Smith-Doerr'],
    ['chained dashes', 'A\u2013B\u2014C', 'A-B-C'],
    ['dash surrounded by spaces stays', 'California \u2013 Berkeley', 'California \u2013 Berkeley'],
    ['dash beside digits stays', '2020\u20132025', '2020\u20132025'],
    ['double dash stays', 'A\u2013\u2013B', 'A\u2013\u2013B'],
  ])('handles %s', (_case, input, expected) => {
    expect(plainDashes(input)).toBe(expected);
  });
});

describe('withoutOkina', () => {
  it.each([
    ['U+02BB anywhere', 'Hawaiʻi', 'Hawaii'],
    ['U+02BB at word start', 'ʻIolani', 'Iolani'],
    ['U+02BB between consonants', 'Childrenʻs', 'Childrens'],
    ['U+2018 at word start before vowel', '‘Iolani', 'Iolani'],
    ['U+2018 between vowels', 'Hawai‘i', 'Hawaii'],
    ['straight apostrophe between vowels', "Hawai'i", 'Hawaii'],
    ['right curly apostrophe between vowels', 'Hawai’i', 'Hawaii'],
    ['chained vowel-apostrophe-vowel', "Ka'a'awa", 'Kaaawa'],
    ['U+2018 between consonants stays', 'Children‘s Hospital', 'Children‘s Hospital'],
    ['U+2018 before consonant at word start stays', '‘climate’', '‘climate’'],
    ['vowel then consonant stays', "O'Brien", "O'Brien"],
    ['U+2018 vowel then consonant stays', 'O‘Brien', 'O‘Brien'],
    ['consonant then vowel stays', "D'Angelo", "D'Angelo"],
    ['consonant then consonant stays', "Alzheimer's", "Alzheimer's"],
  ])('handles %s', (_case, input, expected) => {
    expect(withoutOkina(input)).toBe(expected);
  });
});

describe('withoutTrailingQuestion', () => {
  it.each([
    ['bare word', 'matter?', 'matter?', ['matter']],
    ['double question mark', 'matter??', 'matter??', ['matter']],
    ['accented word', 'café?', 'café?', ['café', 'cafe']],
    [
      'Hawaiian word',
      'Hawaiʻi?',
      'Hawaiʻi?',
      ['Hawaiʻi', 'Hawaii', '"Hawai\'i"', '"Hawai’i"', '"Hawai i"'],
    ],
    ['operator word', 'NOT?', 'NOT?', ['"NOT"']],
    ['ligature with trademark sign', 'field?', 'ﬁeld?™', ['field', 'ﬁeld']],
    ['mid-word wildcard', 'wom?n', 'wom?n', []],
    ['quoted phrase', '"what?"', '"what?"', []],
    ['lone question mark', '?', '?', []],
  ])('of %s (%s) is %j', (_case, term, typed, expected) => {
    expect(withoutTrailingQuestion(term, typed)).toEqual(expected);
  });
});

// What the query does with each is in query-grammar.test.ts.
describe('otherSpellings', () => {
  it.each([
    ['cafe', 'cafe', []],
    ['café', 'café', ['cafe']],
    ['Hölder', 'Hölder', ['Holder', 'Hoelder']],
    ['"Möbius strip"', '"Möbius strip"', ['"Mobius strip"', '"Moebius strip"']],
    ['é', 'é', []],
    ['*é?', '*é?', []],
    ['"é"', '"é"', []],
    ['"5 é"', '"5 é"', ['"5 e"']],
    ['µ', 'µ', ['μ']],
    ['field', 'ﬁeld', ['ﬁeld']],
    ['DNA', 'ＤＮＡ', []],
    ['CO2', 'CO₂', []],
    ['field*', 'ﬁeld*', ['ﬁeld*']],
    ['"Alzheimer\'s"', '"Alzheimer\'s"', ['"Alzheimer’s"', '"Alzheimer s"']],
    ['"O\'Brien"', '"O\'Brien"', ['"O’Brien"', '"O Brien"']],
    ['"D\'Angelo"', '"D\'Angelo"', ['"D’Angelo"', '"D Angelo"']],
    ['Hawaiʻi', 'Hawaiʻi', ['Hawaii', '"Hawai\'i"', '"Hawai’i"', '"Hawai i"']],
    ['Hawaiʻi*', 'Hawaiʻi*', ['Hawaii*']],
    ['"Hawai\'i"', '"Hawai\'i"', ['"Hawaii"', '"Hawai’i"', '"Hawai i"']],
    ['Oʻahu', 'Oʻahu', ['Oahu', '"O\'ahu"', '"O’ahu"', '"O ahu"']],
    ['"O\'ahu"', '"O\'ahu"', ['"Oahu"', '"O’ahu"', '"O ahu"']],
    ['Kauaʻi', 'Kauaʻi', ['Kauai', '"Kaua\'i"', '"Kaua’i"', '"Kaua i"']],
    [
      'Lānaʻi',
      'Lānaʻi',
      ['Lanai', 'Lānai', '"Lana\'i"', '"Lāna\'i"', '"Lana’i"', '"Lāna’i"', '"Lana i"', '"Lāna i"'],
    ],
    ['"‘Iolani"', '"‘Iolani"', ['"Iolani"']],
    ['ʻIolani', 'ʻIolani', ['Iolani']],
    ['ʻ', 'ʻ', []],
    ['ʻʻ', 'ʻʻ', []],
    ['ÒR', 'ÒR', ['"OR"']],
  ])('of %s, typed %s, are %j', (term, typed, others) => {
    expect(otherSpellings(term, typed)).toEqual(others);
  });
});

describe('asksFor', () => {
  it.each([
    ['resume', 'resume', true],
    ['Resume', 'resume', true],
    ['résumé', 'resume', false],
    ['resumes', 'resume', false],
    ['"resume writing"', 'resume', true],
    ['"good resume"', '"resume"', true],
    ['"good resumes"', 'resume', false],
    ['resume', '"resume writing"', false],
    ['"my resume writing group"', '"resume writing"', true],
    ['"writing resume"', '"resume writing"', false],
    ['"deep-sea resume/cv"', 'resume', true],
    ['resum*', 'resume', true],
    ['resum*', '"resume"', true],
    ['resum*', '"resume writing"', false],
    ['*sume', 'resume', true],
    ['r?sume', 'resume', true],
    ['re*me', 'resume', true],
    ['re*mer', 'resume', false],
    ['resu*sume', 'resume', false],
    ['cv*', 'resume', false],
    ['resume', 'resum*', true],
    ['"resume writing"', 'writ*', true],
    ['resum*', 'resume*', true],
    ['resume*', 'resum*', true],
    ['resume*', 'cv*', false],
    // NSF ignores a wildcard in quotes.
    ['"resum*"', 'resume', false],
    ['"Alzheimer\'s disease"', '"Alzheimer\'s"', true],
    ['"Alzheimer\'s disease"', 'Alzheimer', false],
    ['"Alzheimer s"', 'Alzheimer', true],
  ])('a search for %s asks for %s: %j', (term, other, expected) => {
    expect(asksFor(term, other)).toBe(expected);
  });
});

describe('the work', () => {
  it.each([
    ['letters with accents', 'é'],
    ['apostrophes', "a'"],
    ['wildcards', 'a*'],
    ['words', 'é '],
  ])('keeps in step with the length of %s', async (_case, part) => {
    const spell = (size: number) => otherSpellings(part.repeat(size), part.repeat(size));
    expect(await growth(spell, 1_000)).toBeLessThan(2.5);
    const compare = (size: number) => asksFor(`"${part.repeat(size)}"`, part.repeat(size));
    expect(await growth(compare, 1_000)).toBeLessThan(2.5);
  });

  it('scales linearly over 64x (5k to 320k) on worst-case shapes in thread CPU time', () => {
    const cpuUs = (fn: () => void, iterations: number): number => {
      const start = process.threadCpuUsage();
      for (let i = 0; i < iterations; i++) fn();
      const delta = process.threadCpuUsage(start);
      return delta.user + delta.system;
    };

    const runAll = (input: string) => {
      plainDashes(input);
      withoutOkina(input);
      stripTrailingQuestions(input);
      stripTypedTrailingQuestions(input);
    };

    const shapes: Array<[name: string, build: (n: number) => string]> = [
      ['repeated opener no closer', (n) => `${'‘'.repeat(n)}x`],
      ['nested openers', (n) => `${'('.repeat(n / 2)}Hawai‘i\u2013a?${')'.repeat(n / 2)}`],
      ['overlapping prefixes', (n) => `${'a‘a\u2013'.repeat(n / 4)}${'?'.repeat(n / 4)}x`],
      ['trailing question + marks', (n) => `a${'?'.repeat(n / 2)}${'™'.repeat(n / 2)}`],
      ['section line breaks', (n) => `${'§1 x'.repeat(n / 4)}\ny`],
      ['crlf line breaks', (n) => '  \r\n'.repeat(n / 4)],
    ];

    const BASE = 5_000;
    const SIZES = [10_000, 20_000, 40_000, 80_000, 160_000, 320_000];

    for (const [name, build] of shapes) {
      const baseInput = build(BASE);
      // Warm up
      runAll(baseInput);
      // Choose batch size so baseline takes measurable thread CPU (>= 1ms, capped for speed)
      let batch = 1;
      while (cpuUs(() => runAll(baseInput), batch) < 1_000 && batch < 32) batch *= 2;

      for (const size of SIZES) {
        const largeInput = build(size);
        const scale = size / BASE;
        const ratios: number[] = [];
        for (let pair = 0; pair < 3; pair++) {
          const baseTime = Math.max(
            1,
            cpuUs(() => runAll(baseInput), batch),
          );
          const largeTime = cpuUs(() => runAll(largeInput), batch);
          ratios.push(largeTime / baseTime);
        }
        const leastGrowth = Math.min(...ratios);
        expect(leastGrowth, `${name} at ${size} (${scale}x)`).toBeLessThan(Math.max(8, scale * 4));
      }
    }
  }, 0);
});
