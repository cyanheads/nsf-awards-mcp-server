/**
 * @fileoverview Tests for reading award numbers out of what a caller pastes.
 * @module tests/services/nsf/award-numbers.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isAwardNumbers, readAwardNumbers } from '@/services/nsf/award-numbers.js';
import { growth } from '../../helpers/count-steps.js';

const PAGE = 'https://www.nsf.gov/awardsearch/show-award/?AWD_ID=';
const API = 'https://api.nsf.gov/services/v1/awards/';

const numbersIn = (entry: string) => readAwardNumbers(entry).map(({ number }) => number);
const doubtsIn = (entry: string) => readAwardNumbers(entry).flatMap((r) => r.doubtful ?? []);

describe('one number', () => {
  it.each([
    '1420634',
    'DMR\u20131420634',
    'DMR\u20101420634',
    'DMR\u22121420634',
    'NSF-DMR-1420634',
    'NSF Award No. 1420634',
    '#1420634',
    'NSF Grant No. DMR\u20131420634',
    '(NSF) DMR 1420634',
    'DMR1420634',
    'dmr1420634',
    'CNS/IIS-1420634',
    'CHE and MCB 1420634',
    'CAREER: DMR - 1420634',
    'DMR--1420634',
    'DMR #1420634',
    'Award Number: 1420634',
    'Cooperative Agreement No. 1420634',
    'US National  Science Foundation, Contracts 1420634',
    'U.S. National Science Foundation Grant DMR-1420634',
    'AWD ID 1420634',
    'and 1420634',
    '1420634.',
    '1420634,',
    '[DMR-1420634]',
    '\uFF11\uFF14\uFF12\uFF10\uFF16\uFF13\uFF14',
    '\uFF24\uFF2D\uFF32\uFF0D1420634',
    'DMR\u00AD1420634',
    '\uFEFF1420634\u200B',
    '14-20634',
    'DMR14-20634',
    'ASST_NON_1420634_049',
  ])('is read out of %j without a doubt', (entry) => {
    expect(readAwardNumbers(entry)).toMatchObject([{ number: '1420634' }]);
    expect(doubtsIn(entry)).toEqual([]);
    expect(isAwardNumbers(entry)).toBe(true);
  });

  it.each([
    ['IRI9411306', '9411306'],
    ['NCR9527163', '9527163'],
    ['NSF Cooperative Agreement IRI-9411306', '9411306'],
    ['IRI-9411306', '9411306'],
    ['NCR-9527163', '9527163'],
    ['ANIR-9810444', '9810444'],
    ['ESIE-0610156', '0610156'],
    ['ESIE0610156', '0610156'],
  ])('reads closed-division entry %j as %s without a doubt', (entry, number) => {
    expect(readAwardNumbers(entry)).toMatchObject([{ number }]);
    expect(doubtsIn(entry)).toEqual([]);
    expect(isAwardNumbers(entry)).toBe(true);
  });

  const CLOSED_DIVISIONS = [
    'ANIR',
    'ASC',
    'BNS',
    'CDA',
    'DCB',
    'DCR',
    'DDM',
    'DMC',
    'DPP',
    'ESIE',
    'GER',
    'IRI',
    'MCS',
    'MDR',
    'MIP',
    'MSS',
    'NCR',
    'PCM',
  ] as const;

  it.each(CLOSED_DIVISIONS)(
    'reads closed division prefix %s in joined, hyphenated, spaced, YY-NNNNN, and labeled forms without doubt',
    (prefix) => {
      for (const entry of [
        `${prefix}9411306`,
        `${prefix.toLowerCase()}9411306`,
        `${prefix}-9411306`,
        `${prefix}\u20139411306`,
        `${prefix} 9411306`,
        `${prefix} 94-11306`,
        `NSF Cooperative Agreement ${prefix}-9411306`,
      ]) {
        expect(readAwardNumbers(entry), entry).toEqual([{ letters: [prefix], number: '9411306' }]);
        expect(isAwardNumbers(entry), entry).toBe(true);
      }
      // A 6-digit number with a closed-division prefix is still doubtful because it is short.
      expect(readAwardNumbers(`${prefix}923988`)).toEqual([
        { doubtful: `${prefix}923988`, letters: [prefix], number: '0923988' },
      ]);
      expect(isAwardNumbers(`${prefix}923988`)).toBe(false);
    },
  );

  it.each([
    ['DMS-09-06392', '0906392'],
    ['PHY11-25915', '1125915'],
    ['05-51995', '0551995'],
    ['DMS\u201309\u201306392', '0906392'],
  ])('of the year and five digits, %j, is %s', (entry, number) => {
    expect(numbersIn(entry)).toEqual([number]);
  });

  it.each([
    ['64E5091', '64E5091'],
    ['000c055', '000C055'],
    ['DMR-64e5091', '64E5091'],
    ['DMR64E5091', '64E5091'],
    ['Grant 650F186', '650F186'],
  ])('with a letter in it, %j, is %s', (entry, number) => {
    expect(readAwardNumbers(entry)).toMatchObject([{ number }]);
  });

  it.each(['98EF123', '15TI123', '6E45091', '64E50911', 'E645091', 'GP64E5091'])(
    'is not made of digits around other letters: %j',
    (entry) => {
      expect(readAwardNumbers(entry)).toEqual([]);
    },
  );
});

describe('several numbers', () => {
  it.each([
    'Grants DMR-1420634 and CHE-1454151',
    '1420634, 1454151',
    '1420634 1454151',
    '1420634,1454151',
    '1420634; 1454151.',
    '1420634\n1454151',
    'IOS-1420634/1454151',
    'DMR 1420634 & 1454151',
    '#1420634, and #1454151',
    '(DMR-1420634), (CHE-1454151)',
    '14-20634, DMS-14-54151',
    '- 1420634\n- 1454151',
    '#BCS--1420634,- 1454151',
    'ASST_NON_1420634_049, ASST_NON_1454151_4900',
    `${PAGE}1420634, ${API}1454151.json`,
    `${PAGE}1420634&HistoricalAwards=false,${PAGE}1454151&HistoricalAwards=false`,
    `${PAGE}1420634,DMR-1454151`,
    `DMR-1420634 (${PAGE}1454151)`,
    '\uFF11\uFF14\uFF12\uFF10\uFF16\uFF13\uFF14\uFF0C\u30001454151',
  ])('are read in order out of %j', (entry) => {
    expect(numbersIn(entry)).toEqual(['1420634', '1454151']);
    expect(doubtsIn(entry)).toEqual([]);
  });

  it('keep the letters in front of each', () => {
    expect(readAwardNumbers('CNS/IIS-1420634, 1454151 and dmr 64E5091')).toEqual([
      { letters: ['CNS', 'IIS'], number: '1420634' },
      { letters: [], number: '1454151' },
      { letters: ['DMR'], number: '64E5091' },
    ]);
  });

  it.each([
    '1420634-1454151',
    '1420634\u20131454151',
    '1420634 - 1454151',
    '1420634 -1454151',
    '1420634-DMR-1454151',
    '1420634.1454151',
    '1420634:1454151',
    '1420634(1454151)',
    '1420634\u200B1454151',
  ])('need more than a hyphen or a mark between them: %j', (entry) => {
    expect(readAwardNumbers(entry)).toEqual([]);
  });

  it.each(['644371, 723495', '1420634, 723495', '723495 1420634', '1420634, ASST_NON_923988_049'])(
    'are each written in full: %j',
    (entry) => {
      expect(readAwardNumbers(entry)).toEqual([]);
    },
  );
});

describe('an entry with something unexplained', () => {
  it.each([
    '',
    '   ',
    'NSF',
    'DMR-',
    'NSF 12-345',
    'NSF 23-561',
    'PD 98-1234',
    '03070000',
    '4437',
    '$1,420,634',
    '1,420,634',
    '10.1016/j.actamat.1420634',
    '206-555-0100',
    '1420634-02',
    '1420634_2',
    '1420634 (CAREER)',
    '1420634, DMR',
    '1420634, coral',
    'coral, 1420634',
    'corals 1420634',
    'X-1420634',
    'Science 1420634',
    'HL103428',
    'SC0018297',
    'DE-SC0018297',
    'BK2010045',
    'RP210165',
    'PMC4146673',
    'BIO2012-31695',
    'NIH Grant 1420634',
    'R01-CA-2400001-02',
    'ESRC9979830',
    'NIH-GM-1420634',
    'NSF/coral 1420634',
    // A footnote mark is not a digit of the number.
    '142063\u00B2',
    '1420634\u00B9',
    '<b>1420634</b>',
    '__proto__-1420634',
  ])('holds no number: %j', (entry) => {
    expect(readAwardNumbers(entry)).toEqual([]);
  });
});

describe('a link', () => {
  it.each([
    `${PAGE}1420634`,
    'nsf.gov/awardsearch/showAward?AWD_ID=1420634',
    'http://www.nsf.gov/awardsearch/showAward?awd_id=1420634&HistoricalAwards=false',
    'https://www.nsf.gov/awardsearch/showAward?AWD_ID=1420634&amp;HistoricalAwards=false',
    'https://www.nsf.gov/awardsearch/showAward;jsessionid=A1?x=2&AWD_ID=1420634',
    `(${PAGE}1420634).`,
    `NSF Award: ${PAGE}1420634`,
    `${PAGE}1420634 (accessed May 5, 2026)`,
    `${PAGE}1420634, coral`,
    `${PAGE}1420634">award</a>`,
    `${PAGE}1420634#top`,
    `${API}1420634`,
    `${API}1420634.json`,
    `${API}1420634.xml`,
    `${API}1420634/projectoutcomes.json`,
    'http://api.nsf.gov/services/v1/awards/1420634.json?callback=processJson',
    `${API}1420634.`,
  ])('to an award gives its number: %s', (entry) => {
    expect(readAwardNumbers(entry)).toEqual([{ letters: [], number: '1420634' }]);
  });

  it.each([
    'https://api.nsf.gov.example.com/services/v1/awards/1420634.json',
    'https://api.nsf.gov@example.com/services/v1/awards/1420634.json',
    'https://www.nsf.gov.example.com/?AWD_ID=1420634',
    'https://www.example.com/?AWD_ID=1420634',
    'https://example.com/nsf.gov/?AWD_ID=1420634',
    'https://par.nsf.gov/biblio/10123456',
    'https://www.nsf.gov/pubs/2023/nsf23561',
    `${PAGE}14206340`,
    `${API}14206340`,
    `${API}1420634, coral`,
    `coral ${PAGE}1420634`,
  ])('to anything else, or after other text, does not: %s', (entry) => {
    expect(readAwardNumbers(entry)).toEqual([]);
  });

  it.each([
    `${PAGE}1420634, National Science Foundation, Alexandria, VA 22314`,
    `${PAGE}1420634 ($1250000)`,
    `${PAGE}1420634 or 723495`,
    `${PAGE}1420634 instead of 1454151?`,
    `${PAGE}1420634, a study of coral reefs; see also 09-06392`,
  ])('to an award is read alone when other numbers follow in the text: %s', (entry) => {
    expect(readAwardNumbers(entry)).toEqual([
      { hasOtherNumbers: true, letters: [], number: '1420634' },
    ]);
  });

  it('to an award that is short of digits is doubtful too when another number follows', () => {
    expect(readAwardNumbers(`${PAGE}923988, 1420634`)).toEqual([
      { doubtful: '923988', hasOtherNumbers: true, letters: [], number: '0923988' },
    ]);
  });
});

describe('a doubtful reading', () => {
  it.each([
    ['923988', '0923988', '923988'],
    ['44371', '0044371', '44371'],
    ['DMS-070769', '0070769', 'DMS-070769'],
    ['nsf23561', '0023561', 'nsf23561'],
    ['  NSF Award\u00A0No.\n923988 ', '0923988', 'NSF Award No. 923988'],
    ['DGE\u2013114747', '0114747', 'DGE-114747'],
    [`${PAGE}923988`, '0923988', '923988'],
    [`${PAGE}923988 (accessed in May)`, '0923988', '923988'],
    [`${API}923988.json`, '0923988', '923988'],
    ['ASST_NON_923988_049', '0923988', '923988'],
  ])('is one with zeros added: %j', (entry, number, doubtful) => {
    expect(readAwardNumbers(entry)).toMatchObject([{ doubtful, number }]);
  });

  it.each([
    ['BSF-2014279', '2014279', 'BSF-2014279'],
    ['Coral  2014279.', '2014279', 'Coral 2014279'],
    ['MR - 0723032', '0723032', 'MR - 0723032'],
    ['ABI #1660000', '1660000', 'ABI #1660000'],
    ['ESRC 99-79830', '9979830', 'ESRC 99-79830'],
    ['BSF-64E5091', '64E5091', 'BSF-64E5091'],
  ])("is one after letters that are not NSF's: %j", (entry, number, doubtful) => {
    expect(readAwardNumbers(entry)).toMatchObject([{ doubtful, number }]);
  });

  it('is one with letters that another funder joins to its own grants', () => {
    expect(doubtsIn('OPP1114791')).toEqual(['OPP1114791']);
    expect(doubtsIn('Grant OPP1114791')).toEqual(['OPP1114791']);
    expect(doubtsIn('OPP-1637708')).toEqual([]);
    expect(doubtsIn('OPP 1637708')).toEqual([]);
  });

  it('reads closed divisions in combination with current divisions and labels in one entry', () => {
    const entry = 'IRI9411306, DMR-1420634 and NSF Cooperative Agreement NCR-9527163';
    expect(readAwardNumbers(entry)).toEqual([
      { letters: ['IRI'], number: '9411306' },
      { letters: ['DMR'], number: '1420634' },
      { letters: ['NCR'], number: '9527163' },
    ]);
    expect(isAwardNumbers(entry)).toBe(true);
  });

  it('is told apart from the sure ones in the same entry', () => {
    expect(readAwardNumbers('DMR-1420634, BSF-2014279 and OPP1114791; 1454151')).toEqual([
      { letters: ['DMR'], number: '1420634' },
      { doubtful: 'BSF-2014279', letters: ['BSF'], number: '2014279' },
      { doubtful: 'OPP1114791', letters: ['OPP'], number: '1114791' },
      { letters: [], number: '1454151' },
    ]);
  });

  it('repeats nothing but letters, digits, spaces, and known punctuation', async () => {
    const part = fc.constantFrom(
      ...['923988', '2014279', 'BSF-', 'OPP', 'NSF ', 'No. ', '#', ' ', '\n', ', ', '(', ')'],
      ...[`${PAGE}923988`, 'https://nsf.gov/jane@example.edu/206-555-0100?AWD_ID=923988'],
      ...['jane@example.edu', '\u00E9', '*', '\u2013', '&x=<b>', 'ASST_NON_923988_049'],
    );
    let doubts = 0;
    await fc.assert(
      fc.property(fc.array(part, { maxLength: 6, minLength: 1 }), (parts) => {
        for (const doubtful of doubtsIn(parts.join(''))) {
          doubts++;
          expect(doubtful).toMatch(/^[A-Za-z\d #.:()[\],;&/-]+$/);
          expect(doubtful).not.toMatch(/example|555/);
        }
      }),
      { numRuns: 3_000, seed: 20_261_222 },
    );
    expect(doubts).toBeGreaterThan(100);
  });
});

describe('the work', () => {
  it.each([
    ['numbers', (size: number) => '1420634 '.repeat(size)],
    ['numbers before something unexplained', (size: number) => `${'1420634, '.repeat(size)}?`],
    ['doubtful numbers', (size: number) => 'BSF-2014279 '.repeat(size)],
    ['letters in front of one number', (size: number) => `${'DMR '.repeat(size)}1420634`],
    ['links', (size: number) => `${PAGE}1420634 `.repeat(size)],
    ['the start of a link', (size: number) => 'nsf.gov/'.repeat(size)],
  ])('grows in step with %s', async (_name, entry) => {
    expect(await growth((size) => readAwardNumbers(entry(size)), 500)).toBeLessThan(2.1);
  });
});
