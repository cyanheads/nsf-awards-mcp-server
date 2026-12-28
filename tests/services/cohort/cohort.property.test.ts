/**
 * @fileoverview Property test: however the places of one list or several are handed out, given back,
 * cut short, and answered out of order, every award is read once and the result is that of all of
 * them in one list.
 * @module tests/services/cohort/cohort.property.test
 */

import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import type { PageRange } from '@/services/cohort/award-list.js';
import { summarize } from '@/services/cohort/breakdowns.js';
import { toCohortRow } from '@/services/nsf/award-mapper.js';
import { awardRow, knownAwards } from '../../helpers/cohort-rows.js';
import { cohortOfLists, listName, nameOf } from '../../helpers/cohorts.js';

const SEED = 20_261_222;

/** What happens next. `pick` chooses among the pages under way, so they end in any order. */
const step = fc.oneof(
  { arbitrary: fc.record({ size: fc.integer({ max: 30, min: 1 }) }), weight: 4 },
  {
    arbitrary: fc.record({
      pick: fc.nat(),
      // Most pages arrive whole; the rest end after some rows.
      rows: fc.oneof(fc.constant(Number.POSITIVE_INFINITY), fc.integer({ max: 12, min: 1 })),
    }),
    weight: 3,
  },
  // This one is given back unread.
  { arbitrary: fc.record({ pick: fc.nat() }), weight: 1 },
);

it('reads every award once, in whatever order its pages end', async () => {
  let shortPages = 0;
  let failures = 0;
  let split = 0;
  await fc.assert(
    fc.property(
      // The list repeats these under new numbers until it holds `count` awards.
      knownAwards({ maxLength: 12, minLength: 1 }),
      fc.integer({ max: 60, min: 1 }),
      // The list each award is in, so that lists are of any size and have no order between them.
      fc.array(fc.nat(3), { maxLength: 12, minLength: 1 }),
      fc.iterator(step, { minLength: Number.POSITIVE_INFINITY }),
      (awards, count, places, steps) => {
        const rows = awards.map(({ raw }) => awardRow(raw));
        const list = Array.from({ length: count }, (_, index) => ({
          ...rows[index % rows.length]!,
          id: String(2_400_000 + index),
        }));
        fc.pre(list.filter(({ money }) => !money).length <= list.length / 2);
        const lists = Array.from({ length: Math.max(...places) + 1 }, (_, name) =>
          list.filter((_award, index) => places[index % places.length] === name),
        );
        if (lists.filter(({ length }) => length > 0).length > 1) split += 1;
        const cohort = cohortOfLists(...lists.map(({ length }) => length));
        const awardsOf = (range: PageRange) =>
          lists.find((_list, index) => listName(index) === nameOf(range.list.parameters)) ?? [];
        const underWay: PageRange[] = [];
        const done = new Set<string>();
        /** Awards in the first `rows` places of a range, by number. */
        const placesOf = (range: PageRange, rows = range.end - range.start) =>
          awardsOf(range)
            .slice(range.start, range.start + rows)
            .map(({ id }) => id);

        while (done.size < list.length) {
          const { value: next, done: exhausted } = steps.next();
          if (exhausted) throw new Error('The unlimited page generator stopped.');
          if ('size' in next) {
            const range = cohort.take(next.size);
            if (!range) {
              // Nothing to hand out means that the pages under way hold all that is left.
              const held = underWay.flatMap((range) => placesOf(range));
              expect(held).toHaveLength(list.length - done.size);
              continue;
            }
            const places = placesOf(range);
            expect(places.length).toBeGreaterThan(0);
            expect(places.length).toBeLessThanOrEqual(next.size);
            expect(places).toHaveLength(range.end - range.start);
            const taken = new Set([...done, ...underWay.flatMap((held) => placesOf(held))]);
            expect(places.filter((place) => taken.has(place))).toEqual([]);
            underWay.push(range);
            continue;
          }
          if (underWay.length === 0) continue;
          const [range] = underWay.splice(next.pick % underWay.length, 1) as [PageRange];
          expect(cohort.finish()).toBeUndefined();
          if ('rows' in next) {
            const rows = Math.min(range.end - range.start, next.rows);
            if (rows < range.end - range.start) shortPages += 1;
            const awards = awardsOf(range);
            cohort.receive(range, {
              rows: awards.slice(range.start, range.start + rows),
              total: awards.length,
            });
            for (const place of placesOf(range, rows)) done.add(place);
          } else {
            failures += 1;
            cohort.putBack(range);
          }
        }

        expect(underWay).toEqual([]);
        expect(cohort.hasUnread).toBe(false);
        expect(cohort.finish()).toEqual(
          summarize(list.map(toCohortRow), { leavesOutPeople: false, programs: new Set() }),
        );
        expect(cohort).toMatchObject({ awardsRead: list.length, isOffCount: false });
      },
    ),
    { numRuns: 50, seed: SEED },
  );
  expect(Math.min(shortPages, failures)).toBeGreaterThan(50);
  expect(split).toBeGreaterThan(20);
});
