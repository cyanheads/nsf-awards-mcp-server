/**
 * @fileoverview Property test for the promise behind a cursor: a set read over many calls gives the
 * result of one uninterrupted read, whatever lists it is in, the size of its pages, the order they
 * arrive in, and where and why each call stopped.
 * @module tests/services/cohort/resume.property.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import fc from 'fast-check';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CohortReader } from '@/services/cohort/cohort-reader.js';
import type { AwardRow } from '@/services/nsf/award-mapper.js';
import { awardRow, knownAwards } from '../../helpers/cohort-rows.js';
import { cohortOf, cohortOfLists, listName, nameOf } from '../../helpers/cohorts.js';
import { outage, SimulatedNsf } from '../../helpers/simulated-nsf.js';

const SEED = 20_261_222;
const CALL_MS = 50_000;
const now = () => Date.now();

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 12) });
});
afterEach(() => {
  vi.useRealTimers();
});

/** One call on a cohort. Resolves to whether it ended without an error. */
async function readOnce(
  cohort: ReturnType<typeof cohortOf>,
  nsf: SimulatedNsf,
  signal = new AbortController().signal,
): Promise<boolean> {
  const call = { ctx: createMockContext({ signal }), deadlineAt: now() + CALL_MS };
  const reading = new CohortReader(nsf, now).read(cohort, call).then(
    () => true,
    () => false,
  );
  await vi.runAllTimersAsync();
  return reading;
}

/** What one call that nothing disturbs makes of the list. */
async function readAtOnce(list: AwardRow[]) {
  const cohort = cohortOf(list.length);
  expect(await readOnce(cohort, new SimulatedNsf(list, now))).toBe(true);
  return cohort.finish();
}

/** What happens to one page. The later ones of a long read start over from the first. */
const pageFate = fc.record({
  msPerRow: fc.oneof(fc.integer({ max: 200, min: 1 }), fc.integer({ max: 4_000, min: 200 })),
  trouble: fc.oneof(
    { arbitrary: fc.constant(undefined), weight: 6 },
    { arbitrary: fc.constantFrom('empty', 'fails', 'is retried'), weight: 1 },
  ),
});

const world = fc.record({
  /** The list repeats these under new numbers until it holds `count` awards. */
  awards: knownAwards({ maxLength: 12, minLength: 1 }),
  count: fc.integer({ max: 250, min: 1 }),
  fates: fc.array(pageFate, { maxLength: 30, minLength: 1, size: 'max' }),
  /** Milliseconds after which the caller of each call leaves, if they do. */
  leaving: fc.array(fc.option(fc.integer({ max: 49_000, min: 1 }), { freq: 3 }), {
    maxLength: 6,
    size: 'max',
  }),
  /** The list each award is in. */
  lists: fc.array(fc.nat(2), { maxLength: 9, minLength: 1 }),
  /** Whether two calls share the cursor. */
  isShared: fc.boolean(),
  openMs: fc.integer({ max: 3_000, min: 0 }),
  pageSize: fc.constantFrom(Number.POSITIVE_INFINITY, 25, 7),
});

it('many calls give the result of one', async () => {
  const seen = { calls: 0, failed: 0, longest: 0, split: 0 };
  await fc.assert(
    fc.asyncProperty(world, async (world) => {
      const { awards, count, fates, isShared, leaving, lists, openMs, pageSize } = world;
      const rows = awards.map(({ raw }) => awardRow(raw));
      const list = Array.from({ length: count }, (_, index) => ({
        ...rows[index % rows.length]!,
        id: String(2_400_000 + index),
      }));
      fc.pre(list.filter(({ money }) => !money).length <= list.length / 2);
      const inList = (name: string) =>
        list.filter((_award, index) => listName(lists[index % lists.length] ?? 0) === name);
      const sizes = [0, 1, 2].map((index) => inList(listName(index)).length);
      if (sizes.filter((size) => size > 0).length > 1) seen.split += 1;
      const cohort = cohortOfLists(...sizes);
      const nsf = new SimulatedNsf(list, now);
      nsf.find = (parameters) => inList(nameOf(parameters));
      const fateOf = (index: number) => fates[index % fates.length]!;
      nsf.openMs = openMs;
      nsf.pageSize = pageSize;
      nsf.msPerRow = (_page, index) => fateOf(index).msPerRow;
      nsf.trouble = (_page, index) => {
        const { trouble } = fateOf(index);
        if (trouble === 'empty') return { rows: [] };
        if (trouble === 'fails') return { afterMs: 700, error: outage() };
        return trouble && { afterMs: 700, isRetried: true };
      };

      let calls = 0;
      while (!cohort.isFinished) {
        // NSF recovers in the end, however bad the fates are.
        if (calls === 12) {
          nsf.trouble = () => undefined;
          nsf.msPerRow = 5;
        }
        expect(calls).toBeLessThan(20);
        const controller = new AbortController();
        const leavesAfter = leaving[calls];
        if (leavesAfter) setTimeout(() => controller.abort(), leavesAfter);
        const [isWell] = await Promise.all([
          readOnce(cohort, nsf, controller.signal),
          ...(isShared ? [readOnce(cohort, nsf)] : []),
        ]);
        calls += 1;
        if (!isWell) seen.failed += 1;
        // An empty page near the end can pass for the end of the list. The awards it hid are then
        // missing, but never without a word.
        if (cohort.finish() && cohort.awardsRead < list.length) {
          expect(cohort.isOffCount).toBe(true);
          expect(fates.some(({ trouble }) => trouble === 'empty')).toBe(true);
          return;
        }
      }
      seen.calls += calls;
      seen.longest = Math.max(seen.longest, calls);
      expect(cohort.awardsRead).toBe(list.length);
      expect(cohort.isOffCount).toBe(false);
      expect(cohort.finish()).toEqual(await readAtOnce(list));
    }),
    { numRuns: 25, seed: SEED },
  );
  // The worlds did interrupt their reads, so the property was not met by single calls.
  expect(seen.calls).toBeGreaterThan(50);
  expect(seen.failed).toBeGreaterThan(8);
  expect(seen.longest).toBeGreaterThan(3);
  expect(seen.split).toBeGreaterThan(10);
});
