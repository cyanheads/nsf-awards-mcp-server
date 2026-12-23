/**
 * @fileoverview How far NSF counts and serves the matches of a search, and whether its two counting
 * services agree on one.
 * @module services/nsf/match-counts
 */

import type { AwardRow } from './award-mapper.js';
import type { CategoryCounts } from './nsf-client.js';
import { AWARD_TYPE_CODES } from './reference-data.js';

/** NSF answers a page that ends past this match as if nothing matched, and stops counting here. */
export const REACHABLE_MATCHES = 10_000;
/** Awards that one analysis totals at most. It reads more than {@link REACHABLE_MATCHES} in parts. */
export const MOST_TOTALED = 25_000;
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

/** Upper edge of each size band but the last, in cents. */
const BAND_EDGES = [5_000_000, 10_000_000, 50_000_000, 100_000_000];

/** Counts awards in hand the way NSF's counting service would. */
export function countRows(rows: AwardRow[]): CategoryCounts {
  const typeCodes = new Map<string, string>(Object.entries(AWARD_TYPE_CODES));
  const countBy = (codeOf: (row: AwardRow) => string | undefined) =>
    Array.from(
      Map.groupBy(rows, (row) => codeOf(row) ?? ''),
      ([key, { length }]) => ({ count: length, key }),
    ).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return {
    awardType: countBy(({ transType }) => transType && typeCodes.get(transType)),
    country: countBy(({ awardeeCountryCode }) => awardeeCountryCode),
    directorate: countBy(({ orgCodeDir }) => orgCodeDir),
    sizeBand: countBy(({ money }) =>
      String(1 + BAND_EDGES.filter((edge) => (money?.reportedCents ?? 0) > edge).length),
    ).sort((a, b) => a.key.localeCompare(b.key)),
    state: countBy(({ awardeeStateCode }) => awardeeStateCode),
  };
}
