/**
 * @fileoverview Property tests: whatever the awards, the parts of every breakdown add up to its
 * total, to the cent.
 * @module tests/services/cohort/breakdowns.property.test
 */

import fc from 'fast-check';
import { expect, it } from 'vitest';
import { type Breakdowns, summarize } from '@/services/cohort/breakdowns.js';
import { cohortRow, knownAwards } from '../../helpers/cohort-rows.js';

const SEED = 20_261_222;
const SCOPE = { leavesOutPeople: false, programs: new Set(['165000']) };

const add = (items: { cents: number }[]) => items.reduce((sum, { cents }) => sum + cents, 0);
const count = (items: { awardCount: number }[]) =>
  items.reduce((sum, { awardCount }) => sum + awardCount, 0);

const groupLists = (result: Breakdowns) => ({
  byAwardee: result.byAwardee,
  byAwardType: result.byAwardType,
  byDirectorate: result.byDirectorate,
  byDivision: result.byDivision,
  byProgram: result.byProgram,
  byState: result.byState,
});

it('totals are those of the awards, and every list adds up to them', () => {
  let split = 0;
  let unsplit = 0;
  fc.assert(
    fc.property(knownAwards({ maxLength: 40 }), (awards) => {
      const result = summarize(
        awards.map(({ raw }) => cohortRow(raw)),
        SCOPE,
      );
      const readable = awards.flatMap(({ cents, splitCents }) =>
        cents === undefined ? [] : [{ cents, splitCents }],
      );
      const total = add(readable);
      const splitCents = readable.reduce((sum, award) => sum + award.splitCents, 0);

      expect(result.cents).toBe(total);
      expect(result.awardsTotaled).toBe(readable.length);
      expect(result.unallocatedCents).toBe(total - splitCents);
      expect(add(result.byObligationYear)).toBe(splitCents);
      expect(result.unreadable).toHaveLength(awards.length - readable.length);
      for (const [name, groups] of Object.entries(groupLists(result))) {
        expect(add(groups), name).toBe(total);
        expect(count(groups), name).toBe(readable.length);
        expect(new Set(groups.map(({ key }) => key)).size, name).toBe(groups.length);
      }
      expect(count(result.byAwardYear) + result.undatedCount).toBe(readable.length);
      expect(result.largest).toHaveLength(readable.length);
      expect(result.largest.map(({ cents }) => cents)).toEqual(
        readable.map(({ cents }) => cents).toSorted((a, b) => b - a),
      );

      if (splitCents !== 0) split += 1;
      if (total !== splitCents) unsplit += 1;
    }),
    { numRuns: 40, seed: SEED },
  );
  // Both kinds of money came up, so neither half of the sum was tested on zeros alone.
  expect(Math.min(split, unsplit)).toBeGreaterThan(20);
});

it('one fiscal year is that year of the whole lives, and every list adds up to it', () => {
  let paid = 0;
  let negative = 0;
  fc.assert(
    fc.property(knownAwards({ maxLength: 40 }), (awards) => {
      const rows = awards.map(({ raw }) => cohortRow(raw));
      const wholeLife = summarize(rows, SCOPE);
      // One year before NSF's lines and one after them too.
      for (let fiscalYear = 2017; fiscalYear <= 2027; fiscalYear += 1) {
        const result = summarize(rows, { ...SCOPE, fiscalYear });
        const row = wholeLife.byObligationYear.find((year) => year.fiscalYear === fiscalYear);
        expect(result.cents).toBe(row?.cents ?? 0);
        expect(result.awardsTotaled).toBe(row?.awardCount ?? 0);
        expect(result.byObligationYear).toEqual(row ? [row] : []);
        expect(result.unsplit?.cents).toBe(wholeLife.unallocatedCents);
        expect(result.unreadable).toEqual(wholeLife.unreadable);
        for (const [name, groups] of Object.entries(groupLists(result))) {
          expect(add(groups), name).toBe(result.cents);
          expect(count(groups), name).toBe(result.awardsTotaled);
        }
        expect(count(result.byAwardYear) + result.undatedCount).toBe(result.awardsTotaled);
        if (result.awardsTotaled > 0) paid += 1;
        if (result.cents < 0) negative += 1;
      }
    }),
    { numRuns: 25, seed: SEED },
  );
  expect(paid).toBeGreaterThan(100);
  expect(negative).toBeGreaterThan(0);
});

it('lists run from the largest amount down, then by key, and years from the oldest up', () => {
  fc.assert(
    fc.property(knownAwards({ maxLength: 40 }), (awards) => {
      const result = summarize(
        awards.map(({ raw }) => cohortRow(raw)),
        SCOPE,
      );
      for (const [name, groups] of Object.entries(groupLists(result)))
        for (const [index, next] of groups.slice(1).entries()) {
          const group = groups[index]!;
          const isInOrder =
            group.cents > next.cents || (group.cents === next.cents && group.key < next.key);
          expect(isInOrder, `${name} after ${group.key}`).toBe(true);
        }
      for (const years of [result.byAwardYear, result.byObligationYear])
        for (const [index, next] of years.slice(1).entries())
          expect(years[index]!.fiscalYear).toBeLessThan(next.fiscalYear);
    }),
    { numRuns: 25, seed: SEED },
  );
});

it('the order of the awards changes nothing', () => {
  const shuffled = knownAwards({ maxLength: 25 }).chain((awards) =>
    fc.tuple(
      fc.constant(awards),
      fc.shuffledSubarray(awards, { maxLength: awards.length, minLength: awards.length }),
    ),
  );
  fc.assert(
    fc.property(shuffled, ([awards, others]) => {
      const [first, second] = [awards, others].map((list) =>
        summarize(
          list.map(({ raw }) => cohortRow(raw)),
          SCOPE,
        ),
      );
      expect(second).toEqual(first);
    }),
    { numRuns: 25, seed: SEED },
  );
});
