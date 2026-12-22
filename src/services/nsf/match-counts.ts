/**
 * @fileoverview How far NSF counts and serves the matches of a search, and whether its two counting
 * services agree on one.
 * @module services/nsf/match-counts
 */

import type { CategoryCounts } from './nsf-client.js';

/** NSF answers a page that ends past this match as if nothing matched, and stops counting here. */
export const REACHABLE_MATCHES = 10_000;
/** Past this many matches NSF's two counts can differ slightly. */
const EXACT_MATCHES = 3_000;

/** Every counted match, since each falls in one size band. */
export function sumOfSizes({ sizeBand }: CategoryCounts): number {
  return sizeBand.reduce((sum, { count }) => sum + count, 0);
}

/**
 * Whether the counting service saw the same matches as the search. It never reports an error: a
 * parameter it doesn't know makes every count zero.
 */
export function agreesWith(total: number, counts: CategoryCounts): boolean {
  const counted = sumOfSizes(counts);
  if (total >= REACHABLE_MATCHES) return counted >= REACHABLE_MATCHES;
  return counted === total || (total > EXACT_MATCHES && Math.abs(counted - total) <= total / 100);
}
