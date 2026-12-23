/**
 * @fileoverview Tests for cutting a set into windows of start dates: that they hold every award once,
 * that NSF can serve each, and how many counts they take.
 * @module tests/services/cohort/start-windows.test
 */

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CountedList } from '@/services/cohort/award-list.js';
import { StartWindows } from '@/services/cohort/start-windows.js';
import type { NsfParameter } from '@/services/nsf/nsf-client.js';

const SEED = 20_261_222;
const WALL = 10_000;
const LIMIT = 25_000;

/** Awards by the day they start on, `2009-09-01`. */
type Starts = Record<string, number>;

/** `09/01/2009` as `2009-09-01`. */
const isoDate = (usDate: string) => usDate.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, '$3-$1-$2');

/** First and last day of a query, where it has one. */
function daysOf(parameters: NsfParameter[]): [from: string | undefined, to: string | undefined] {
  const [from, to] = ['startDateStart', 'startDateEnd'].map((name) => {
    const values = parameters.filter((parameter) => parameter.name === name);
    // NSF would choose between two of one name.
    expect(values.length).toBeLessThanOrEqual(1);
    return values[0] && isoDate(values[0].value);
  });
  return [from, to];
}

/** How many awards start in the window of a query, both days included. */
function matching(starts: Starts, parameters: NsfParameter[]): number {
  const [from = '', to = '9999-12-31'] = daysOf(parameters);
  return Object.entries(starts).reduce(
    (sum, [day, awards]) => (day >= from && day <= to ? sum + awards : sum),
    0,
  );
}

const starting = (from?: string, to?: string): NsfParameter[] => [
  ...(from ? [{ input: 'start_date_from', name: 'startDateStart', value: from }] : []),
  ...(to ? [{ input: 'start_date_to', name: 'startDateEnd', value: to }] : []),
];

/** Searches the windows of a set at NSF. Resolves to what it found and what it asked. */
async function search(starts: Starts, chosen: NsfParameter[] = []) {
  const count = (parameters: NsfParameter[]) => Math.min(matching(starts, parameters), WALL);
  const windows = new StartWindows([{ parameters: chosen, total: count(chosen) }]);
  const asked: NsfParameter[][] = [];
  let rounds = 0;
  while (!windows.lists() && !windows.excess) {
    rounds += 1;
    if (rounds > 60) throw new Error('Still searching after 60 rounds.');
    await windows.countRound(async (parameters) => {
      asked.push(parameters);
      return count(parameters);
    });
  }
  return { asked, excess: windows.excess, lists: windows.lists(), rounds };
}

/** Every list as its first day, last day, and count. */
const spansOf = (lists: CountedList[] | undefined) =>
  lists?.map(({ parameters, total }) => [...daysOf(parameters), total]);

/**
 * Awards that start on the first of a month, spread evenly between days up to which NSF counts a
 * number of awards.
 */
function spread(from: number, ...counts: [year: number, upTo: number][]): Starts {
  const starts: Starts = {};
  let [first, before] = [from, 0];
  for (const [year, upTo] of counts) {
    const months = (year - first + 1) * 12;
    for (let month = 0; month < months; month += 1) {
      const day = `${first + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}-01`;
      const share = (upTo - before) * (month + 1);
      starts[day] = Math.floor(share / months) - Math.floor((share - (upTo - before)) / months);
    }
    [first, before] = [year + 1, upTo];
  }
  return starts;
}

describe('a set under 10,000', () => {
  it.each([0, 1, 9_999])(
    'of %i stays one list with its own query, and nothing is asked',
    async (awards) => {
      const chosen = starting('01/01/2000');
      const { asked, lists } = await search({ '2009-09-01': awards }, chosen);
      expect(lists).toEqual([{ parameters: chosen, total: awards }]);
      expect(asked).toEqual([]);
    },
  );
});

describe('a set of 10,000 or more', () => {
  it('is halved, with no first day before and no last day after', async () => {
    const { asked, lists } = await search({
      '1900-01-01': 177,
      '1990-06-01': 6_000,
      '2005-07-01': 1,
      '2005-07-02': 4_000,
      '2028-01-01': 94,
    });
    expect(spansOf(asked.map((parameters) => ({ parameters, total: 0 })))).toEqual([
      [undefined, '2005-07-01', 0],
      ['2005-07-02', undefined, 0],
    ]);
    expect(spansOf(lists)).toEqual([
      [undefined, '2005-07-01', 6_178],
      ['2005-07-02', undefined, 4_094],
    ]);
  });

  // The spread of these sets at NSF in December 2026.
  it.each<[string, Starts, number, number, number, NsfParameter[]?]>([
    [
      'the awards of fiscal 2023',
      {
        '2023-03-31': 2_020,
        '2023-06-30': 2_363,
        '2023-08-31': 3_086,
        '2023-09-30': 2_452,
        '2023-10-01': 1_457,
        '2023-12-31': 231,
        '2024-03-31': 413,
      },
      4,
      2,
      3,
      [
        { name: 'dateStart', value: '10/01/2022' },
        { name: 'dateEnd', value: '09/30/2023' },
      ],
    ],
    [
      'the awards in California with money in fiscal 2010',
      spread(
        1995,
        [2000, 2],
        [2005, 510],
        [2008, 3_497],
        [2010, 7_110],
        [2013, 11_746],
        [2017, 17_993],
      ),
      4,
      2,
      3,
      [{ name: 'expDateStart', value: '10/01/2009' }, ...starting(undefined, '12/31/2017')],
    ],
    [
      'the University of Michigan',
      spread(
        1950,
        [1984, 2_992],
        [1999, 5_195],
        [2006, 6_371],
        [2012, 7_566],
        [2018, 8_810],
        [2026, 10_272],
      ),
      2,
      1,
      2,
    ],
    [
      'CAREER',
      spread(1994, [1999, 1_915], [2006, 5_138], [2012, 8_687], [2018, 12_508], [2026, 20_089]),
      4,
      2,
      3,
    ],
    [
      'machine learning',
      spread(
        1984,
        [1999, 176],
        [2006, 555],
        [2012, 1_461],
        [2018, 4_116],
        [2021, 7_976],
        [2026, 15_225],
      ),
      6,
      3,
      3,
    ],
  ])('such as %s takes few counts', async (_set, starts, counts, rounds, windows, chosen) => {
    const found = await search(starts, chosen);
    expect(found.asked).toHaveLength(counts);
    expect(found.rounds).toBe(rounds);
    expect(found.lists).toHaveLength(windows);
  });

  it.each<[string, NsfParameter[], string]>([
    ['were made long ago', [{ name: 'dateEnd', value: '12/31/1975' }], '1971'],
    ['end before they are made', [{ name: 'dateStart', value: '10/01/2040' }], '2020'],
    ['run for decades', [{ name: 'expDateStart', value: '10/01/2020' }], '1961'],
  ])(
    'is cut in two, far from where most would start, when its awards %s',
    async (_case, chosen, year) => {
      const starts = { [`${year}-03-01`]: 6_000, [`${year}-09-01`]: 6_000 };
      const { lists } = await search(starts, chosen);
      expect(lists?.map(({ total }) => total)).toEqual([6_000, 6_000]);
    },
  );

  it('keeps every other parameter, and no second one for a date', async () => {
    const chosen = [
      { input: 'query', name: 'Keyword', value: '"machine learning" OR "deep learning"' },
      { input: 'programs', name: 'ProgEleCode', value: '165000,118100' },
      { input: 'award_date_from', name: 'histAwd', value: 'false' },
      ...starting('01/01/1970', '12/31/2020'),
      { input: 'expiration_date_from', name: 'expDateStart', value: '10/01/1975' },
    ];
    const { asked, lists } = await search({ '1980-01-01': 7_000, '2010-01-01': 7_000 }, chosen);
    const others = [chosen[0], chosen[1], chosen[2], chosen[5]];
    const windows = [
      [
        ...others,
        { name: 'startDateStart', value: '01/01/1970' },
        { name: 'startDateEnd', value: '07/02/1995' },
      ],
      [
        ...others,
        { name: 'startDateStart', value: '07/03/1995' },
        { name: 'startDateEnd', value: '12/31/2020' },
      ],
    ];
    expect(asked).toEqual(windows);
    expect(lists).toEqual(windows.map((parameters) => ({ parameters, total: 7_000 })));
  });

  it.each<[string, NsfParameter[], unknown[]]>([
    ['a first day only', starting('03/01/2004'), ['2004-03-01', undefined]],
    ['a last day only', starting(undefined, '03/01/1978'), [undefined, '1978-03-01']],
    ['both', starting('03/01/2004', '03/01/2006'), ['2004-03-01', '2006-03-01']],
  ])('stays inside the days of a caller who gave %s', async (_case, chosen, [first, last]) => {
    const starts = {
      '1960-01-01': 6_000,
      '1974-01-01': 6_000,
      '2004-02-29': 500,
      '2004-03-01': 6_000,
      '2006-03-01': 6_000,
      '2006-03-02': 500,
    };
    const { lists } = await search(starts, chosen);
    const spans = spansOf(lists);
    expect(spans?.[0]?.[0]).toBe(first);
    expect(spans?.at(-1)?.[1]).toBe(last);
    expect(lists?.reduce((sum, { total }) => sum + total, 0)).toBe(matching(starts, chosen));
  });
});

describe('a window', () => {
  it('has at most 9,500 awards, so NSF can add some while it is read', async () => {
    // Every half has more than 9,500 but is under 10,000, until it is cut again.
    const { lists } = await search({
      '1985-01-01': 4_800,
      '1995-01-01': 4_701,
      '2015-01-01': 9_500,
    });
    expect(spansOf(lists)).toEqual([
      [undefined, '1992-09-30', 4_800],
      ['1992-10-01', '2005-07-01', 4_701],
      ['2005-07-02', undefined, 9_500],
    ]);
  });

  it('of a single day can have up to 9,999', async () => {
    const starts = { '2009-09-01': 9_999, '2009-09-02': 9_999 };
    expect(spansOf((await search(starts)).lists)).toEqual([
      [undefined, '2009-08-31', 0],
      ['2009-09-01', '2009-09-01', 9_999],
      ['2009-09-02', '2009-09-02', 9_999],
      ['2009-09-03', undefined, 0],
    ]);
  });

  it('takes in its neighbors as long as they fit', async () => {
    // Halving leaves five windows, and the smallest would be two of 1 and 2 awards.
    const starts = { '1970-01-01': 1, '2018-01-01': 2, '2022-01-01': 5_000, '2026-01-01': 5_200 };
    const { lists } = await search(starts);
    expect(lists?.map(({ total }) => total)).toEqual([5_003, 5_200]);
  });
});

describe('a set that is too large', () => {
  const perMonth = (awards: number) => spread(1976, [2025, awards]);

  it('has more than 25,000 awards', async () => {
    const most = await search(perMonth(LIMIT));
    expect(most.excess).toBeUndefined();
    expect(most.lists?.reduce((sum, { total }) => sum + total, 0)).toBe(LIMIT);
    const more = await search(perMonth(LIMIT + 1));
    expect(more).toMatchObject({ excess: 'set', lists: undefined });
  });

  it('is known by the windows that NSF stopped counting, long before the last is short', async () => {
    // Two windows of 10,000 or more fit in 25,000, and four don't.
    const { asked, excess } = await search(perMonth(651_398));
    expect(excess).toBe('set');
    expect(asked).toHaveLength(6);
  });

  it('has 10,000 awards that start on one day', async () => {
    const day = '2009-09-01';
    expect(await search({ [day]: 10_000 })).toMatchObject({ excess: 'day', lists: undefined });
    // For a caller who asked for that day, nothing has to be counted.
    const chosen = starting('09/01/2009', '09/01/2009');
    expect(await search({ [day]: 10_000 }, chosen)).toMatchObject({ asked: [], excess: 'day' });
    expect(await search({ [day]: 9_999, '2009-09-02': 9_999 })).toMatchObject({
      excess: undefined,
    });
  });
});

describe('a count', () => {
  const starts = { '1990-01-01': 6_000, '2010-01-01': 6_000 };
  const whole = (): StartWindows => new StartWindows([{ parameters: [], total: WALL }]);
  const isFirst = (parameters: NsfParameter[]) => daysOf(parameters)[0] === undefined;

  it('that takes too long is asked for again, and the others are not', async () => {
    const windows = whole();
    const asked: NsfParameter[][] = [];
    await windows.countRound(async (parameters) => {
      asked.push(parameters);
      return isFirst(parameters) ? undefined : 6_000;
    });
    expect(windows.lists()).toBeUndefined();
    expect(windows.excess).toBeUndefined();
    await windows.countRound(async (parameters) => {
      asked.push(parameters);
      return 6_000;
    });
    expect(asked.map(isFirst)).toEqual([true, false, true]);
    expect(windows.lists()).toHaveLength(2);
  });

  it('that fails is thrown once the others have ended, and they are kept', async () => {
    const windows = whole();
    const failure = new Error('down');
    const ended: string[] = [];
    const other = Promise.withResolvers<number>();
    const round = windows
      .countRound(async (parameters) => {
        if (isFirst(parameters)) throw failure;
        return other.promise;
      })
      .catch((error: unknown) => {
        ended.push('round');
        return error;
      });
    await Promise.resolve();
    ended.push('other');
    other.resolve(6_000);
    expect(await round).toBe(failure);
    expect(ended).toEqual(['other', 'round']);
    const asked: NsfParameter[][] = [];
    await windows.countRound(async (parameters) => {
      asked.push(parameters);
      return 6_000;
    });
    expect(asked.map(isFirst)).toEqual([true]);
  });

  it('that two calls make at once is the first to arrive for both', async () => {
    const windows = whole();
    const [slow, fast] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const rounds = [
      windows.countRound(async (parameters) => {
        await slow.promise;
        return matching(starts, parameters) + 500;
      }),
      windows.countRound(async (parameters) => {
        await fast.promise;
        return matching(starts, parameters);
      }),
    ];
    fast.resolve();
    await rounds[1];
    const lists = windows.lists();
    expect(lists?.map(({ total }) => total)).toEqual([6_000, 6_000]);
    slow.resolve();
    await rounds[0];
    expect(windows.lists()).toEqual(lists);
  });
});

describe('a set of two parts', () => {
  const [first, second] = ['first', 'second'].map((value) => ({ name: 'part', value }));

  /** Counts by the part a query belongs to. */
  const counting =
    (sets: Record<string, Starts>) =>
    async (parameters: NsfParameter[]): Promise<number> =>
      Math.min(matching(sets[parameters[0]?.value ?? ''] ?? {}, parameters), WALL);

  it('cuts only the one that is too long, and joins nothing across them', async () => {
    const long = { '1990-01-01': 9_000, '2010-01-01': 3_000 };
    const windows = new StartWindows([
      { parameters: [first!, ...starting(undefined, '09/30/2017')], total: WALL },
      { parameters: [second!], total: 12 },
    ]);
    await windows.countRound(counting({ first: long }));
    expect(windows.lists()).toEqual([
      { parameters: [first, { name: 'startDateEnd', value: '11/15/1998' }], total: 9_000 },
      {
        parameters: [
          first,
          { name: 'startDateStart', value: '11/16/1998' },
          { name: 'startDateEnd', value: '09/30/2017' },
        ],
        total: 3_000,
      },
      { parameters: [second], total: 12 },
    ]);
  });

  it('can need windows for both, and has one limit for them together', async () => {
    const sets = {
      first: { '1990-01-01': 6_000, '2010-01-01': 6_000 },
      second: { '1990-01-01': 6_500, '2010-01-01': 6_500 },
    };
    const parts = [first!, second!].map((part) => ({ parameters: [part], total: WALL }));
    const windows = new StartWindows(parts);
    // Two windows of each part, two counts at a time.
    for (let round = 0; round < 2; round += 1) await windows.countRound(counting(sets));
    expect(windows.lists()?.map(({ parameters, total }) => [parameters[0]?.value, total])).toEqual([
      ['first', 6_000],
      ['first', 6_000],
      ['second', 6_500],
      ['second', 6_500],
    ]);

    const larger = new StartWindows(parts);
    for (let round = 0; round < 2; round += 1)
      await larger.countRound(
        counting({ ...sets, second: { '1990-01-01': 6_500, '2010-01-01': 6_501 } }),
      );
    expect(larger.excess).toBe('set');
  });

  it('that are both short stay as they are, although one of them has 9,999', async () => {
    const parts = [
      { parameters: [first!], total: 9_999 },
      { parameters: [second!], total: 0 },
    ];
    expect(new StartWindows(parts).lists()).toEqual(parts);
  });
});

it('the windows of any set hold each start date once, inside the days of the caller', async () => {
  const seen = { cut: 0, day: 0, set: 0 };
  const day = fc
    .oneof(
      { arbitrary: fc.integer({ max: 23_000, min: -10_000 }), weight: 6 },
      // Days in a row, where a cut can fall between any two.
      { arbitrary: fc.integer({ max: 14_610, min: 14_600 }), weight: 3 },
      { arbitrary: fc.constantFrom('1900-01-01', '2035-01-01', '2099-12-31'), weight: 1 },
    )
    .map((value) =>
      typeof value === 'string' ? value : new Date(value * 86_400_000).toISOString().slice(0, 10),
    );
  const awards = fc.oneof(
    { arbitrary: fc.integer({ max: 3_000, min: 1 }), weight: 12 },
    { arbitrary: fc.integer({ max: 10_500, min: 9_000 }), weight: 1 },
  );
  const bound = fc.option(day, { nil: undefined });
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(day, awards), { maxLength: 25, minLength: 4, size: 'max' }),
      bound,
      bound,
      async (days, one, other) => {
        const starts = Object.fromEntries(days);
        const [from, to] = one && other && one > other ? [other, one] : [one, other];
        const usDate = (date: string) => `${date.slice(5, 7)}/${date.slice(8)}/${date.slice(0, 4)}`;
        const chosen = starting(from && usDate(from), to && usDate(to));
        const all = matching(starts, chosen);
        const busiest = Math.max(
          ...Object.entries(starts).map(([date, count]) =>
            date >= (from ?? '') && date <= (to ?? '9999-12-31') ? count : 0,
          ),
        );
        const { asked, excess, lists } = await search(starts, chosen);
        if (excess) {
          seen[excess] += 1;
          expect(excess === 'set' ? all > LIMIT : busiest >= WALL).toBe(true);
          expect(lists).toBeUndefined();
          return;
        }
        expect(all).toBeLessThanOrEqual(LIMIT);
        expect(busiest).toBeLessThan(WALL);
        const spans = (lists ?? []).map(({ parameters }) => daysOf(parameters));
        // The windows are one after the other, with no day between them or in two of them.
        for (const [index, [first]] of spans.entries()) {
          if (index === 0) {
            expect(first).toBe(from);
            continue;
          }
          const last = spans[index - 1]?.[1];
          expect(Date.parse(first ?? '') - Date.parse(last ?? '')).toBe(86_400_000);
        }
        expect(spans.at(-1)?.[1]).toBe(to);
        for (const { parameters, total } of lists ?? []) {
          expect(total).toBe(matching(starts, parameters));
          expect(total).toBeLessThan(WALL);
        }
        if (all < WALL) expect(asked).toEqual([]);
        else seen.cut += 1;
      },
    ),
    { numRuns: 300, seed: SEED },
  );
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(10);
});
