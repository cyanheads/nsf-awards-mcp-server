/**
 * @fileoverview Tests for the record behind a cursor: which places of NSF's list are still to be
 * read, what an answer changes about them, and when the breakdowns are ready.
 * @module tests/services/cohort/cohort.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import type { Cohort } from '@/services/cohort/cohort.js';
import { awardList, cohortOf, filtersOf, pageFor, takeFrom } from '../../helpers/cohorts.js';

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
    expect(cohort.take(100)).toEqual({ end: 100, start: 0 });
    expect(cohort.take(60)).toEqual({ end: 160, start: 100 });
    expect(cohort.take(500)).toEqual({ end: 250, start: 160 });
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

  it('end at the 10,000th award, however far NSF counts', () => {
    const cohort = cohortOf(9_999);
    const first = takeFrom(cohort, 9_900);
    cohort.receive(first, { rows: awardList(9_900), total: 10_500 });
    expect(rangesLeft(cohort, 500)).toEqual([[9_900, 10_000]]);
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
    expect(third).toEqual({ end: 250, start: 200 });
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
    expect(rest).toEqual({ end: 150, start: 120 });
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
    expect(grown).toEqual({ end: 140, start: 120 });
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
});

describe('the cursor', () => {
  it('is 128 random bits', () => {
    const cursors = Array.from({ length: 50 }, () => cohortOf(1).cursor);
    for (const cursor of cursors) expect(cursor).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(cursors).size).toBe(50);
  });
});
