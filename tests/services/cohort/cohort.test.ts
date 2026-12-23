/**
 * @fileoverview Tests for the record behind a cursor: which places of NSF's lists are still to be
 * read, what an answer changes about them, and when the breakdowns are ready.
 * @module tests/services/cohort/cohort.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import type { Cohort } from '@/services/cohort/cohort.js';
import type { AwardRow } from '@/services/nsf/award-mapper.js';
import type { RawAward } from '../../helpers/award-rows.js';
import {
  awardList,
  cohortOf,
  cohortOfLists,
  filtersOf,
  listQuery,
  nameOf,
  pageFor,
  takeFrom,
} from '../../helpers/cohorts.js';

const EMPTY_PAGE = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'nsf_unavailable' },
};

/** Every range left, in the order they are handed out, `size` places at a time. */
function rangesLeft(cohort: Cohort, size = 100): [number, number][] {
  const ranges: [number, number][] = [];
  for (let range = cohort.take(size); range; range = cohort.take(size))
    ranges.push([range.start, range.end]);
  return ranges;
}

/** Reads all that is left from `list`, `size` places at a time. */
function readRest(cohort: Cohort, list: ReturnType<typeof awardList>, size = 100): void {
  for (let range = cohort.take(size); range; range = cohort.take(size))
    cohort.receive(range, pageFor(range, list));
}

describe('places in the list', () => {
  it('are handed out one after the other, each once', () => {
    const cohort = cohortOf(250);
    expect(cohort.take(100)).toMatchObject({ end: 100, start: 0 });
    expect(cohort.take(60)).toMatchObject({ end: 160, start: 100 });
    expect(cohort.take(500)).toMatchObject({ end: 250, start: 160 });
    expect(cohort.hasUnread).toBe(false);
    expect(cohort.take(100)).toBeUndefined();
  });

  it('are none when no award matches', () => {
    const cohort = cohortOf(0);
    expect(cohort.hasUnread).toBe(false);
    expect(cohort.take(100)).toBeUndefined();
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 0, cents: 0 });
    expect(cohort.isOffCount).toBe(false);
  });

  it('given back unread come before new ones, lowest first', () => {
    const cohort = cohortOf(400);
    const [first, second, third] = [100, 100, 100].map((size) => takeFrom(cohort, size));
    cohort.putBack(third!);
    cohort.putBack(first!);
    cohort.putBack(second!);
    expect(rangesLeft(cohort)).toEqual([
      [0, 100],
      [100, 200],
      [200, 300],
      [300, 400],
    ]);
  });

  it('given back unread can be taken in smaller pages', () => {
    const cohort = cohortOf(150);
    cohort.putBack(takeFrom(cohort, 100));
    expect(rangesLeft(cohort, 40)).toEqual([
      [0, 40],
      [40, 80],
      [80, 100],
      [100, 140],
      [140, 150],
    ]);
  });

  it('are none once NSF counts 10,000 in a list, because it has to be cut first', () => {
    const awards = awardList(9_900);
    const cohort = cohortOf(9_999);
    const [first, second] = [9_000, 900].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, pageFor(first!, awards, 10_000));
    expect(cohort.take(500)).toBeUndefined();
    expect(cohort.finish()).toBeUndefined();
    expect(cohort).toMatchObject({ isCounted: false, total: 10_000 });
    // A page that was on its way still brings its awards.
    cohort.receive(second!, pageFor(second!, awards, 10_000));
    expect(cohort).toMatchObject({ awardsRead: 9_900, isCounted: false });
  });
});

describe('a page', () => {
  it('counts the awards that arrived', () => {
    const list = awardList(150);
    const cohort = cohortOf(150);
    expect(cohort.awardsRead).toBe(0);
    const [first, second] = [100, 100].map((size) => takeFrom(cohort, size));
    cohort.receive(second!, pageFor(second!, list));
    expect(cohort.awardsRead).toBe(50);
    cohort.receive(first!, pageFor(first!, list));
    expect(cohort.awardsRead).toBe(150);
  });

  it('shorter than asked for leaves the rest unread', () => {
    const list = awardList(300);
    const cohort = cohortOf(300);
    const [first, second] = [100, 200].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, { rows: list.slice(0, 25), total: 300 });
    cohort.receive(second!, { rows: list.slice(100, 125), total: 300 });
    expect(rangesLeft(cohort, 500)).toEqual([
      [25, 100],
      [125, 300],
    ]);
  });

  it('with an award that came before does not count it twice', () => {
    const list = awardList(4);
    const cohort = cohortOf(4);
    const [first, second] = [2, 2].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, { rows: [list[0]!, list[1]!], total: 4 });
    // NSF's list moved by one place between the two answers.
    cohort.receive(second!, { rows: [list[1]!, list[2]!], total: 4 });
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 3, cents: 150_000_000 });
    expect(cohort.awardsRead).toBe(3);
    expect(cohort.isOffCount).toBe(true);
  });
});

describe("NSF's count", () => {
  it('that grows adds the new places', () => {
    const list = awardList(260);
    const cohort = cohortOf(250);
    const [first, second, third] = [100, 100, 100].map((size) => takeFrom(cohort, size));
    expect(third).toMatchObject({ end: 250, start: 200 });
    cohort.receive(first!, pageFor(first!, list, 250));
    cohort.receive(third!, pageFor(third!, list, 250));
    expect(cohort.hasUnread).toBe(false);
    cohort.receive(second!, pageFor(second!, list, 260));
    expect(cohort.total).toBe(260);
    readRest(cohort, list);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 260 });
    expect(cohort.isOffCount).toBe(true);
  });

  it('that shrinks takes away the places past its end', () => {
    const list = awardList(160);
    const cohort = cohortOf(250);
    const [first, second] = [100, 100].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, pageFor(first!, list));
    cohort.receive(second!, pageFor(second!, list));
    expect(cohort.hasUnread).toBe(false);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 160 });
    expect(cohort.total).toBe(160);
    expect(cohort.isOffCount).toBe(true);
  });

  it('that changes and changes back is still off', () => {
    const list = awardList(3);
    const cohort = cohortOf(3);
    const [first, second, third] = [1, 1, 1].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, pageFor(first!, list, 4));
    cohort.receive(second!, pageFor(second!, list, 4));
    cohort.receive(third!, pageFor(third!, list, 3));
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 3 });
    expect(cohort.isOffCount).toBe(true);
  });

  it('that fits the awards from start to end is not off', () => {
    const list = awardList(130);
    const cohort = cohortOf(130);
    readRest(cohort, list, 50);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 130 });
    expect(cohort.isOffCount).toBe(false);
  });
});

describe('a page without awards', () => {
  it('past the last award read ends the list, and the count is off', () => {
    const list = awardList(120);
    const cohort = cohortOf(150);
    const [first, second] = [100, 100].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, pageFor(first!, list, 150));
    cohort.receive(second!, pageFor(second!, list, 150));
    const rest = takeFrom(cohort, 100);
    expect(rest).toMatchObject({ end: 150, start: 120 });
    cohort.receive(rest, { rows: [], total: 150 });
    expect(cohort.hasUnread).toBe(false);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 120 });
    expect(cohort).toMatchObject({ awardsRead: 120, isOffCount: true, total: 150 });
  });

  it('over several pages past the end ends the list too', () => {
    const list = awardList(100);
    const cohort = cohortOf(400);
    const ranges = [100, 100, 100, 100].map((size) => takeFrom(cohort, size));
    for (const range of ranges) cohort.receive(range, pageFor(range, list, 400));
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 100 });
  });

  it('is read again when awards turn up further on', () => {
    const list = awardList(300);
    const cohort = cohortOf(300);
    const [first, second, third] = [100, 100, 100].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, pageFor(first!, list));
    cohort.receive(second!, { rows: [], total: 300 });
    expect(cohort.hasUnread).toBe(false);
    cohort.receive(third!, pageFor(third!, list));
    expect(cohort.finish()).toBeUndefined();
    expect(cohort.take(500)).toEqual(second);
    cohort.receive(second!, pageFor(second!, list));
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 300 });
    expect(cohort.isOffCount).toBe(false);
  });

  it('is read again when a list that had ended grows', () => {
    const list = awardList(140);
    const cohort = cohortOf(120);
    const [first, second, third] = [100, 10, 10].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, pageFor(first!, list, 120));
    cohort.receive(third!, { rows: [], total: 120 });
    cohort.receive(second!, pageFor(second!, list, 140));
    const grown = takeFrom(cohort, 500);
    expect(grown).toMatchObject({ end: 140, start: 120 });
    cohort.receive(grown, pageFor(grown, list));
    expect(rangesLeft(cohort)).toEqual([[110, 120]]);
  });

  it.each<[string, (cohort: Cohort) => void, number, number]>([
    ['at the start of the list', () => {}, 0, 300],
    [
      'before an award already read',
      (cohort) => {
        const [first, second] = [100, 100].map((size) => takeFrom(cohort, size));
        cohort.receive(second!, pageFor(second!, awardList(300)));
        cohort.putBack(first!);
        // The first page is read without trouble, all but its last ten places.
        const again = takeFrom(cohort, 90);
        cohort.receive(again, pageFor(again, awardList(300)));
      },
      90,
      300,
    ],
    [
      'with a count of 0',
      (cohort) => {
        const first = takeFrom(cohort, 100);
        cohort.receive(first, pageFor(first, awardList(300)));
      },
      100,
      0,
    ],
  ])('%s is a failure of NSF, and its range stays unread', (_case, prepare, start, total) => {
    const cohort = cohortOf(300);
    prepare(cohort);
    const range = takeFrom(cohort, 100);
    expect(range.start).toBe(start);
    const read = cohort.awardsRead;
    expect(() => cohort.receive(range, { rows: [], total })).toThrow(
      expect.objectContaining(EMPTY_PAGE),
    );
    // Whoever took the range still has it, and the count it came with is not believed.
    cohort.putBack(range);
    expect(cohort).toMatchObject({ awardsRead: read, total: 300 });
    expect(cohort.take(100)).toEqual(range);
  });
});

describe('the breakdowns', () => {
  it('come only once every place has been read', () => {
    const list = awardList(200);
    const cohort = cohortOf(200);
    expect(cohort.finish()).toBeUndefined();
    const [first, second] = [100, 100].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, pageFor(first!, list));
    // Nothing is left to take, but one page is still on its way.
    expect(cohort.hasUnread).toBe(false);
    expect(cohort.finish()).toBeUndefined();
    expect(cohort.isFinished).toBe(false);
    cohort.putBack(second!);
    expect(cohort.finish()).toBeUndefined();
    readRest(cohort, list);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 200, cents: 10_000_000_000 });
    expect(cohort.isFinished).toBe(true);
  });

  it('are the same for every caller after that, with the number of awards read', () => {
    const cohort = cohortOf(30);
    readRest(cohort, awardList(30));
    const breakdowns = cohort.finish();
    expect(breakdowns).toBeDefined();
    expect(cohort.finish()).toEqual(breakdowns);
    expect(cohort.awardsRead).toBe(30);
    expect(cohort.hasUnread).toBe(false);
  });

  it('know the programs asked for, but not the initiatives', () => {
    const programs = (kind: 'initiative' | 'program') => [{ code: '165000', kind }];
    const list = awardList(2, (index) => ({ managingPec: index === 0 ? '165000' : '118100' }));
    const coFunded = (kind: 'initiative' | 'program') => {
      const cohort = cohortOf(2, { filters: filtersOf({ programs: programs(kind) }) });
      readRest(cohort, list);
      return cohort.finish()?.coFunded.awardCount;
    };
    expect(coFunded('program')).toBe(1);
    expect(coFunded('initiative')).toBe(0);
  });

  it.each([
    ['one of three', 1, 3],
    ['two of four', 2, 4],
  ])('leave out unreadable awards when they are %s', (_case, unreadable, all) => {
    const cohort = cohortOf(all);
    readRest(
      cohort,
      awardList(all, (index) => (index < unreadable ? { fundsObligatedAmt: 'pending' } : {})),
    );
    expect(cohort.finish()).toMatchObject({
      awardsTotaled: all - unreadable,
      unreadable: ['2400000', '2400001'].slice(0, unreadable),
    });
    expect(cohort.awardsRead).toBe(all);
  });

  it.each([
    ['one of one', 1, 1],
    ['three of five', 3, 5],
  ])('are refused when unreadable awards are %s', (_case, unreadable, all) => {
    const cohort = cohortOf(all);
    readRest(
      cohort,
      awardList(all, (index) => (index < unreadable ? { fundsObligatedAmt: 'pending' } : {})),
    );
    expect(() => cohort.finish()).toThrow(
      expect.objectContaining({
        code: JsonRpcErrorCode.SerializationError,
        data: expect.objectContaining({ reason: 'nsf_format_changed' }),
        message: expect.stringMatching(new RegExp(`\\b${unreadable} of ${all}\\b`)),
      }),
    );
    expect(cohort.isFinished).toBe(false);
  });

  describe('of one fiscal year', () => {
    /** Reads ten awards, the first of them unreadable. `paid` of the others have money in 2025. */
    function yearOf(unreadable: number, paid: number) {
      const cohort = cohortOf(10, { fiscalYear: 2025 });
      const raws = (index: number): RawAward => {
        if (index < unreadable) return { fundsObligatedAmt: 'pending' };
        return index < unreadable + paid ? {} : { fundsObligated: ['FY 2024 = $5.00'] };
      };
      readRest(cohort, awardList(10, raws));
      return cohort;
    }

    it.each([
      ['fewer awards have money in it than can be read', 5, 1],
      ['no award has money in it', 5, 0],
    ])('come although %s', (_case, unreadable, paid) => {
      const cohort = yearOf(unreadable, paid);
      expect(cohort.finish()).toMatchObject({
        awardsTotaled: paid,
        unreadable: ['2400000', '2400001', '2400002', '2400003', '2400004'],
      });
      expect(cohort).toMatchObject({ awardsRead: 10, fiscalYear: 2025 });
    });

    it('are refused when more than half of the awards read are unreadable', () => {
      expect(() => yearOf(6, 4).finish()).toThrow(
        expect.objectContaining({ message: expect.stringMatching(/\b6 of 10\b/) }),
      );
    });

    it('hand over only the awards with money in it', () => {
      const handed: string[] = [];
      yearOf(1, 2).finish((awards) => handed.push(...awards.map(({ id }) => id)));
      expect(handed).toEqual(['2400001', '2400002']);
    });
  });
});

describe('a cohort of several lists', () => {
  /** Awards that differ in amount, year, place, and program. */
  const varied = (index: number): RawAward => ({
    awardeeName: `University ${index % 9}`,
    awardeeStateCode: ['WA', 'OR', 'AK', ''][index % 4],
    date: `${index % 2 === 0 ? '09' : '10'}/15/20${10 + (index % 14)}`,
    fundsObligated: [`FY 2020 = $${1_000 + index}.37`, `FY 2021 = -$${(index % 7) * 10}.10`],
    fundsObligatedAmt: index % 13 === 0 ? 'pending' : String(2_000 + index),
    managingPec: index % 7 === 0 ? '118100' : '165000',
    ueiNumber: `ABCDEFGHJK${10 + (index % 9)}`,
  });
  /** Each range with the list it is in, and gives them all back. */
  function placesLeft(cohort: Cohort, size: number) {
    const ranges = [];
    for (let range = cohort.take(size); range; range = cohort.take(size)) ranges.push(range);
    for (const range of ranges) cohort.putBack(range);
    return ranges.map(({ end, list, start }) => [nameOf(list.parameters), start, end]);
  }
  /** Reads all that is left, where each list holds the awards under its name. */
  function readLists(cohort: Cohort, lists: Record<string, AwardRow[]>, size = 100): void {
    for (let range = cohort.take(size); range; range = cohort.take(size))
      cohort.receive(range, pageFor(range, lists[nameOf(range.list.parameters)] ?? []));
  }

  it('hands out the places of one after those of the other, each with its query', () => {
    const cohort = cohortOfLists(150, 0, 60);
    expect(cohort).toMatchObject({ hasUnread: true, isCounted: true, total: 210 });
    expect(takeFrom(cohort, 100).list.parameters).toEqual(listQuery('a'));
    expect(placesLeft(cohort, 100)).toEqual([
      ['a', 100, 150],
      ['c', 0, 60],
    ]);
  });

  it('takes a range back into the list it came from', () => {
    const cohort = cohortOfLists(150, 60);
    const ranges = [100, 100, 100].map((size) => takeFrom(cohort, size));
    expect(cohort.hasUnread).toBe(false);
    cohort.putBack(ranges[2]!);
    expect(placesLeft(cohort, 40)).toEqual([
      ['b', 0, 40],
      ['b', 40, 60],
    ]);
    cohort.putBack(ranges[1]!);
    expect(placesLeft(cohort, 40).slice(0, 2)).toEqual([
      ['a', 100, 140],
      ['a', 140, 150],
    ]);
  });

  it('gives the figures of the same awards in one list', () => {
    const awards = awardList(300, varied);
    const whole = cohortOf(300);
    readRest(whole, awards);
    const cohort = cohortOfLists(120, 30, 150);
    // The lists share the awards out in turn, so none of them has a run of neighbors.
    const lists = {
      a: awards.filter((_award, index) => index % 5 < 2),
      b: awards.filter((_award, index) => index % 10 === 9),
      c: awards.filter((_award, index) => index % 5 >= 2 && index % 10 !== 9),
    };
    readLists(cohort, lists);
    const figures = cohort.finish();
    expect(figures).toMatchObject({ awardsTotaled: 276, unreadable: { length: 24 } });
    expect(figures).toEqual(whole.finish());
    expect(cohort).toMatchObject({ awardsRead: 300, isOffCount: false, total: 300 });
  });

  it('is finished only when every list is, and no page is on its way', () => {
    const cohort = cohortOfLists(100, 100);
    const [first, second] = [100, 100].map((size) => takeFrom(cohort, size));
    cohort.receive(second!, pageFor(second!, awardList(100)));
    expect(cohort.hasUnread).toBe(false);
    expect(cohort.finish()).toBeUndefined();
    cohort.putBack(first!);
    expect(cohort.finish()).toBeUndefined();
    readLists(cohort, { a: awardList(200).slice(100) });
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 200 });
  });

  it('counts an award that turns up in two lists once, as it came last', () => {
    const cohort = cohortOfLists(2, 1);
    const [moved, other, last] = awardList(3);
    const [first, second] = [100, 100].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, { rows: [moved!, other!], total: 2 });
    // NSF changed its start date meanwhile, and gave it more money.
    const [later] = awardList(1, () => ({
      fundsObligated: ['FY 2026 = $700,000.00'],
      fundsObligatedAmt: '700000',
    }));
    cohort.receive(second!, { rows: [later!], total: 2 });
    readLists(cohort, { b: [later!, last!] });
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 3, cents: 170_000_000 });
    expect(cohort).toMatchObject({ awardsRead: 3, isOffCount: true, total: 4 });
  });

  it('is off when an award moved, also when the counts still add up', () => {
    const cohort = cohortOfLists(20, 20);
    const awards = awardList(40);
    readLists(cohort, { a: awards.slice(0, 19), b: awards.slice(19) });
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 40 });
    expect(cohort).toMatchObject({ awardsRead: 40, isOffCount: true, total: 40 });
  });

  it('misses an award that moved into a list already read, and is off', () => {
    const cohort = cohortOfLists(20, 20);
    const awards = awardList(40);
    readLists(cohort, { a: awards.slice(0, 20), b: awards.slice(21) });
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 39 });
    expect(cohort).toMatchObject({ awardsRead: 39, isOffCount: true, total: 39 });
  });

  it('goes on without a list whose only award moved away', () => {
    const cohort = cohortOfLists(1, 30);
    const [first, second] = [100, 100].map((size) => takeFrom(cohort, size));
    cohort.receive(first!, { rows: [], total: 0 });
    expect(cohort.finish()).toBeUndefined();
    cohort.receive(second!, pageFor(second!, awardList(31)));
    readLists(cohort, { b: awardList(31) });
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 31 });
    expect(cohort).toMatchObject({ awardsRead: 31, isOffCount: true, total: 31 });
  });

  it.each<[string, number]>([
    ['at the start of the second list', 0],
    ['before an award read in the second list', 100],
  ])('does not take an empty page %s for its end', (_case, start) => {
    const cohort = cohortOfLists(100, 300);
    const lists = { a: awardList(100), b: awardList(400).slice(100) };
    const ranges = [100, 100, 100, 100].map((size) => takeFrom(cohort, size));
    const empty = ranges.find((range) => range.list.total === 300 && range.start === start)!;
    for (const range of ranges)
      if (range !== empty)
        cohort.receive(range, pageFor(range, lists[range.list.total === 300 ? 'b' : 'a']));
    expect(() => cohort.receive(empty, { rows: [], total: 300 })).toThrow(
      expect.objectContaining(EMPTY_PAGE),
    );
    cohort.putBack(empty);
    expect(cohort.finish()).toBeUndefined();
    readLists(cohort, lists);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 400 });
    expect(cohort.isOffCount).toBe(false);
  });

  it('ends one list where its awards do, whatever was read of another', () => {
    // 200 places of the first list were read, and that says nothing about place 50 of the second.
    const cohort = cohortOfLists(200, 60);
    const lists = { a: awardList(200), b: awardList(250).slice(200) };
    for (const range of [100, 100].map((size) => takeFrom(cohort, size)))
      cohort.receive(range, pageFor(range, lists.a));
    const range = takeFrom(cohort, 50);
    cohort.receive(range, pageFor(range, lists.b, 60));
    const rest = takeFrom(cohort, 50);
    expect(rest).toMatchObject({ end: 60, start: 50 });
    cohort.receive(rest, { rows: [], total: 60 });
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 250 });
    expect(cohort).toMatchObject({ isOffCount: true, total: 260 });
  });

  it('shows the total of a district over all lists, rounded up once', () => {
    const cohort = cohortOfLists(101, 101, 101);
    // Each list rounded by itself would make 750.
    cohort.filters.applied.performance_district = 'WA07';
    expect(cohort.shownCounts).toEqual({ awardsRead: 0, total: 500 });
  });
});

describe('a set that NSF has not counted yet', () => {
  it('can neither be read nor finished, and shows the 10,000 where NSF stops counting', () => {
    const cohort = cohortOf(10_000);
    expect(cohort).toMatchObject({ awardsRead: 0, hasUnread: false, isCounted: false });
    expect(cohort.shownCounts).toEqual({ awardsRead: 0, total: 10_000 });
    expect(cohort.take(100)).toBeUndefined();
    expect(cohort.finish()).toBeUndefined();
    expect(cohort.isFinished).toBe(false);
  });

  it('is read window by window once it is', async () => {
    const cohort = cohortOf(10_000);
    await cohort.windows.countRound(async (parameters) =>
      parameters[0]?.name === 'startDateStart' ? 4_000 : 7_000,
    );
    expect(cohort).toMatchObject({ hasUnread: true, isCounted: true, total: 11_000 });
    const [first, second] = [7_000, 500].map((size) => takeFrom(cohort, size));
    expect(first).toMatchObject({ end: 7_000, start: 0 });
    expect(first?.list.parameters).toEqual([{ name: 'startDateEnd', value: '07/01/2005' }]);
    expect(second).toMatchObject({ end: 500, start: 0 });
    expect(second?.list.parameters).toEqual([{ name: 'startDateStart', value: '07/02/2005' }]);
  });
});

describe('the cursor', () => {
  it('is 128 random bits', () => {
    const cursors = Array.from({ length: 50 }, () => cohortOf(1).cursor);
    for (const cursor of cursors) expect(cursor).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(cursors).size).toBe(50);
  });
});
