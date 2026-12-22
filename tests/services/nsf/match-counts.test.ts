/**
 * @fileoverview Tests for deciding whether NSF's counting service saw the same matches as a search.
 * @module tests/services/nsf/match-counts.test
 */

import { describe, expect, it } from 'vitest';
import { agreesWith, sumOfSizes } from '@/services/nsf/match-counts.js';
import type { CategoryCounts } from '@/services/nsf/nsf-client.js';

/** Counts whose size bands hold these many awards. */
const counts = (...bands: number[]): CategoryCounts => ({
  awardType: [],
  country: [],
  directorate: [],
  sizeBand: bands.map((count, index) => ({ count, key: String(index + 1) })),
  state: [],
});

it('sumOfSizes adds the five size bands', () => {
  expect(sumOfSizes(counts(5, 40, 300, 2_000, 10_000))).toBe(12_345);
  expect(sumOfSizes(counts())).toBe(0);
});

describe('agreesWith', () => {
  it.each([
    [0, 0],
    [1, 1],
    [3_000, 3_000],
    [3_001, 3_001],
    // Past 3,000 the two may differ by 1%.
    [5_000, 4_950],
    [5_000, 5_050],
    [9_999, 9_900],
    [9_999, 10_098],
    // NSF's search stops at 10,000, so any count from there up can be the real one.
    [10_000, 10_000],
    [10_000, 36_246],
  ])('a total of %i with %i counted', (total, counted) => {
    expect(agreesWith(total, counts(counted))).toBe(true);
  });

  it.each([
    [1, 0],
    [0, 1],
    [500, 0],
    [3_000, 2_999],
    [3_000, 3_001],
    [5_000, 4_949],
    [5_000, 5_051],
    [9_999, 9_899],
    [10_000, 9_999],
    [10_000, 0],
  ])('not a total of %i with %i counted', (total, counted) => {
    expect(agreesWith(total, counts(counted))).toBe(false);
  });
});
