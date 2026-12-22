/**
 * @fileoverview Makes the fake NSF page through the matches of a search as the real one does.
 * @module tests/helpers/award-matches
 */

import { awardsBody, type RawAward, rawAward } from './award-rows.js';
import { AWARDS, queryOf, type useFakeNsf } from './fake-nsf.js';

/** NSF counts and serves this many matches at most. */
const NSF_WALL = 10_000;

interface Matches {
  /** Rows NSF puts on a page at most, whatever it was asked for. */
  pageSize: number;
  /** The match at a position, which starts at 0. */
  rowAt: (position: number) => RawAward;
  total: number;
}

/**
 * Makes `total` awards match every search. As at NSF, a page that ends past the 10,000th match looks
 * like no match at all, and the count stops there. A change to the returned object holds from the
 * next request on.
 */
export function nsfHolds(
  nsf: ReturnType<typeof useFakeNsf>,
  total: number,
  options: Partial<Omit<Matches, 'total'>> = {},
): Matches {
  const held: Matches = {
    pageSize: Number.POSITIVE_INFINITY,
    rowAt: numberedAward,
    ...options,
    total,
  };
  nsf.answerAll(AWARDS, (request) => {
    const { offset, rpp } = queryOf(request);
    const [from, count] = [Number(offset), Number(rpp)];
    if (from + count > NSF_WALL) return Response.json(awardsBody([], 0));
    const length = Math.max(0, Math.min(count, held.pageSize, held.total - from));
    const rows = Array.from({ length }, (_, index) => held.rowAt(from + index));
    return Response.json(awardsBody(rows, Math.min(held.total, NSF_WALL)));
  });
  return held;
}

/** Award 2400000 at position 0, 2400001 at 1, and so on. */
export function numberedAward(position: number): RawAward {
  return rawAward({ id: String(2_400_000 + position) });
}
