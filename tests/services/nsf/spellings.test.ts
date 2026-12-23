/**
 * @fileoverview Tests for the characters and spellings that stand for the same text.
 * @module tests/services/nsf/spellings.test
 */

import { describe, expect, it } from 'vitest';
import {
  asksFor,
  otherSpellings,
  searchableText,
  straightApostrophes,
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
});
