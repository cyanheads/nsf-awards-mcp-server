/**
 * @fileoverview Tests for choosing the awards that can have money in one fiscal year: which of its two
 * queries finds an award, to the day, and what is refused before any request.
 * @module tests/services/cohort/fiscal-year-set.test
 */

import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fiscalYearInProgress, queriesOf, refusalOf } from '@/services/cohort/fiscal-year-set.js';
import type { AwardFilterInput } from '@/services/nsf/award-filters.js';
import type { NsfParameter } from '@/services/nsf/nsf-client.js';

const SEED = 20_261_222;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 12) });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Dates of an award as `2024-10-01`. */
interface Dates {
  expires: string;
  /** Whether NSF loaded it in 2004 as an award from before 1976. */
  isHistorical?: boolean;
  made: string;
  starts: string;
}

/** Whether NSF finds an award by a query. Both days of a window belong to it. */
function finds(parameters: NsfParameter[], award: Dates): boolean {
  const tests: Record<string, (value: string) => boolean> = {
    dateEnd: (day) => award.made <= day,
    dateStart: (day) => award.made >= day,
    expDateEnd: (day) => award.expires <= day,
    expDateStart: (day) => award.expires >= day,
    startDateEnd: (day) => award.starts <= day,
    startDateStart: (day) => award.starts >= day,
  };
  return parameters.every(({ name, value }) => {
    if (name === 'histAwd') return value === String(award.isHistorical ?? false);
    const [month, day, year] = value.split('/');
    const test = tests[name];
    if (!test) throw new Error(`No award has a ${name}.`);
    return test(`${year}-${month}-${day}`);
  });
}

/** The places of the queries of a year that find an award. */
const foundBy = (fiscalYear: number, award: Dates) =>
  queriesOf(fiscalYear, { awards: [], refine: { parameters: [] } }).awards.flatMap(
    (query, index) => (finds(query, award) ? [index === 0 ? 'running' : 'expired'] : []),
  );

describe('the fiscal year in progress', () => {
  it.each([
    ['2026-09-30T12:00:00Z', 2026],
    // Midnight in Washington, DC, where daylight saving time holds on October 1.
    ['2026-10-01T03:59:59Z', 2026],
    ['2026-10-01T04:00:00Z', 2027],
    ['2026-12-31T23:00:00Z', 2027],
    ['2027-01-01T06:00:00Z', 2027],
    ['2027-09-30T23:59:59Z', 2027],
  ])('at %s is %i', (now, fiscalYear) => {
    vi.setSystemTime(new Date(now));
    expect(fiscalYearInProgress()).toBe(fiscalYear);
  });
});

describe('the awards of a year', () => {
  it('are asked for in two queries that keep every other filter', () => {
    const state = { input: 'awardee_states', name: 'awardeeStateCode', value: 'CO' };
    const counted = { input: 'awardee_states', name: 'inst.st_code', value: 'CO' };
    const except = { input: 'performance_district', name: 'awd_istr_code', value: '7' };
    const by = { input: 'fiscal_year' };
    const running = [
      { ...by, name: 'expDateStart', value: '10/01/2024' },
      { ...by, name: 'startDateEnd', value: '09/30/2032' },
    ];
    expect(queriesOf(2025, { awards: [state], refine: { except, parameters: [counted] } })).toEqual(
      {
        awards: [
          [state, ...running],
          [
            state,
            { ...by, name: 'dateStart', value: '10/01/2024' },
            { ...by, name: 'expDateEnd', value: '09/30/2024' },
            { ...by, name: 'histAwd', value: 'false' },
          ],
        ],
        refine: { except, parameters: [counted, ...running] },
      },
    );
  });

  const usual: Dates = { expires: '2027-09-30', made: '2024-07-15', starts: '2024-10-01' };
  it.each<[string, Dates, string[]]>([
    ['runs through the year', usual, ['running']],
    ['expires on its first day', { ...usual, expires: '2024-10-01' }, ['running']],
    ['expired on the day before', { ...usual, expires: '2024-09-30' }, []],
    [
      'was made on its first day and is dated as expired the day before',
      { ...usual, expires: '2024-09-30', made: '2024-10-01' },
      ['expired'],
    ],
    [
      'was made the day before and is dated as expired then',
      { ...usual, expires: '2024-09-30', made: '2024-09-30' },
      [],
    ],
    [
      'was made after it had expired, as 0842810 was',
      { expires: '2002-02-28', made: '2024-11-21', starts: '1995-11-15' },
      ['expired'],
    ],
    [
      'has no known expiration date',
      { expires: '1900-01-01', made: '2025-07-01', starts: '2025-09-01' },
      ['expired'],
    ],
    [
      'has neither a known start nor expiration date',
      { expires: '1900-01-01', made: '2025-07-01', starts: '1900-01-01' },
      ['expired'],
    ],
    ['has no known start date', { ...usual, starts: '1900-01-01' }, ['running']],
    [
      'starts six fiscal years later',
      { expires: '2035-09-30', made: '2031-08-01', starts: '2031-09-30' },
      ['running'],
    ],
    [
      'starts on the last day of the seventh year after it',
      { expires: '2036-09-30', made: '2032-08-01', starts: '2032-09-30' },
      ['running'],
    ],
    [
      'starts on the day after that',
      { expires: '2036-09-30', made: '2032-08-01', starts: '2032-10-01' },
      [],
    ],
  ])('for 2025: one that %s is found by %j', (_case, award, queries) => {
    expect(foundBy(2025, award)).toEqual(queries);
  });

  it.each([1978, 1990, 2003, 2004, 2005, 2025])(
    'for %i leave out every award from before 1976 that had expired by then',
    (fiscalYear) => {
      const historical = { isHistorical: true, made: '2004-04-13', starts: '1970-01-01' };
      expect(foundBy(fiscalYear, { ...historical, expires: '1973-01-01' })).toEqual([]);
      expect(foundBy(fiscalYear, { ...historical, expires: `${fiscalYear}-01-01` })).toEqual([
        'running',
      ]);
    },
  );

  it('are never found twice, whatever their dates', async () => {
    const near = fc.constantFrom(
      '1900-01-01',
      '2009-09-30',
      '2009-10-01',
      '2010-09-30',
      '2010-10-01',
      '2017-09-30',
      '2017-10-01',
      '2030-01-01',
    );
    const found = new Set<string>();
    await fc.assert(
      fc.property(
        fc.record({ expires: near, isHistorical: fc.boolean(), made: near, starts: near }),
        (award) => {
          const queries = foundBy(2010, award);
          found.add(queries.join());
          expect(queries.length).toBeLessThanOrEqual(1);
          if (award.expires < '2009-10-01')
            expect(queries).toEqual(
              award.made >= '2009-10-01' && !award.isHistorical ? ['expired'] : [],
            );
          else expect(queries).toEqual(award.starts <= '2017-09-30' ? ['running'] : []);
        },
      ),
      { numRuns: 500, seed: SEED },
    );
    expect([...found].sort()).toEqual(['', 'expired', 'running']);
  });
});

describe('a year is refused', () => {
  it.each([1977, 1900, 0, -2025, 2028, 20_250])('when it is %i', (fiscalYear) => {
    const message = refusalOf(fiscalYear, {} as AwardFilterInput);
    expect(message).toBe(
      "fiscal_year goes from 1978 to 2027, the year in progress. NSF's records of earlier years are incomplete.",
    );
    // An error never repeats what was sent.
    expect(message).not.toMatch(new RegExp(`(?<!\\d)${fiscalYear}(?!\\d)`));
  });

  it.each<[Partial<AwardFilterInput>, string]>([
    [{ award_date_from: '2024-10-01' }, 'award_date_from, because it'],
    [{ award_date_to: '2024-10-01' }, 'award_date_to, because it'],
    [{ start_date_from: '2024-10-01' }, 'start_date_from, because it'],
    [{ start_date_to: '2024-10-01' }, 'start_date_to, because it'],
    [{ expiration_date_from: '2024-10-01' }, 'expiration_date_from, because it'],
    [{ expiration_date_to: '2024-10-01' }, 'expiration_date_to, because it'],
    [{ status: 'active' }, 'status active, because it'],
    [{ status: 'expired' }, 'status expired, because it'],
    [
      { expiration_date_from: '2024-10-01', start_date_to: '2030-01-01', status: 'active' },
      'start_date_to, expiration_date_from, and status active, because they',
    ],
  ])('beside %j', (filters, named) => {
    const message = refusalOf(2025, filters as AwardFilterInput);
    expect(message).toBe(
      `fiscal_year can't be sent with ${named} could leave out awards with money in that year. fiscal_year chooses awards by their dates itself.`,
    );
  });

  it.each([1978, 2025, 2027])('not when it is %i, beside any other filter', (fiscalYear) => {
    const filters: Partial<AwardFilterInput> = {
      aln: '47.050',
      award_type: 'Contract',
      max_obligated: 9,
      min_obligated: 0,
      performance_district: 'WA07',
      query: 'coral',
    };
    for (const status of [undefined, 'any', 'terminated'] as const)
      expect(refusalOf(fiscalYear, { ...filters, status } as AwardFilterInput)).toBeUndefined();
  });
});
