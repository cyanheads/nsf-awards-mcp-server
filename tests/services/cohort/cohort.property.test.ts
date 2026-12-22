/**
 * @fileoverview Property test: however the places of a list are handed out, given back, cut short,
 * and answered out of order, every award is read once and the result is that of the whole list.
 * @module tests/services/cohort/cohort.property.test
 */

import fc from 'fast-check';
import { expect, it } from 'vitest';
import { summarize } from '@/services/cohort/breakdowns.js';
import type { PageRange } from '@/services/cohort/cohort.js';
import { toCohortRow } from '@/services/nsf/award-mapper.js';
import { awardRow, knownAwards } from '../../helpers/cohort-rows.js';
import { cohortOf } from '../../helpers/cohorts.js';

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

it('reads every award once, in whatever order its pages end', () => {
  let shortPages = 0;
  let failures = 0;
  fc.assert(
    fc.property(
      // The list repeats these under new numbers until it holds `count` awards.
      knownAwards({ maxLength: 12, minLength: 1 }),
      fc.integer({ max: 60, min: 1 }),
      fc.infiniteStream(step),
      (awards, count, steps) => {
        const rows = awards.map(({ raw }) => awardRow(raw));
        const list = Array.from({ length: count }, (_, index) => ({
          ...rows[index % rows.length]!,
          id: String(2_400_000 + index),
        }));
        fc.pre(list.filter(({ money }) => !money).length <= list.length / 2);
        const cohort = cohortOf(list.length);
        const underWay: PageRange[] = [];
        const done = new Set<number>();
        const placesOf = ({ end, start }: PageRange) =>
          Array.from({ length: end - start }, (_, index) => start + index);

        while (done.size < list.length) {
          const { value: next } = steps.next();
          if ('size' in next) {
            const range = cohort.take(next.size);
            if (!range) {
              // Nothing to hand out means that the pages under way hold all that is left.
              const held = underWay.flatMap(placesOf);
              expect(held).toHaveLength(list.length - done.size);
              continue;
            }
            const places = placesOf(range);
            expect(places.length).toBeGreaterThan(0);
            expect(places.length).toBeLessThanOrEqual(next.size);
            expect(range.end).toBeLessThanOrEqual(list.length);
            const taken = new Set([...done, ...underWay.flatMap(placesOf)]);
            expect(places.filter((place) => taken.has(place))).toEqual([]);
            underWay.push(range);
            continue;
          }
          if (underWay.length === 0) continue;
          const [range] = underWay.splice(next.pick % underWay.length, 1) as [PageRange];
          expect(cohort.finish()).toBeUndefined();
          if ('rows' in next) {
            const end = Math.min(range.end, range.start + next.rows);
            if (end < range.end) shortPages += 1;
            cohort.receive(range, { rows: list.slice(range.start, end), total: list.length });
            for (const place of placesOf({ end, start: range.start })) done.add(place);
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
});
