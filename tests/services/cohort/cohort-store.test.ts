/**
 * @fileoverview Tests for how long a cursor lasts, and which one goes when the store is full.
 * @module tests/services/cohort/cohort-store.test
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cohort } from '@/services/cohort/cohort.js';
import { CohortStore } from '@/services/cohort/cohort-store.js';
import { cohortOf } from '../../helpers/cohorts.js';

const MINUTE = 60_000;

let now = 0;
let store: CohortStore;
beforeEach(() => {
  now = 1_000_000;
  store = new CohortStore(() => now);
});

const find = ({ cursor }: Cohort, tenantId = 'default') => store.find(cursor, tenantId);

/** Keeps a cohort a second after the one before, so that their ages differ. */
function keep(cohort: Cohort): Cohort {
  now += 1_000;
  store.keep(cohort);
  return cohort;
}
const keepUnfinished = () => keep(cohortOf(5));
function keepFinished(): Cohort {
  const cohort = cohortOf(0);
  cohort.finish();
  return keep(cohort);
}
const keepMany = (count: number, one: () => Cohort) => Array.from({ length: count }, one);

describe('a cursor', () => {
  it('finds its own cohort', () => {
    const [first, second] = [keepUnfinished(), keepUnfinished()];
    expect(find(first)).toBe(first);
    expect(find(second)).toBe(second);
    expect(store.find('00000000000000000000000000000000', 'default')).toBeUndefined();
    expect(store.find('__proto__', 'default')).toBeUndefined();
  });

  it('finds nothing for a cohort that was not kept', () => {
    expect(find(cohortOf(5))).toBeUndefined();
  });

  it('works only for the tenant it was given to', () => {
    const cohort = keep(cohortOf(5, { tenantId: 'reef-lab' }));
    expect(find(cohort, 'other-lab')).toBeUndefined();
    expect(store.find(cohort.cursor, undefined)).toBeUndefined();
    expect(find(cohort, 'reef-lab')).toBe(cohort);
  });

  it('lasts 30 minutes', () => {
    const cohort = keepUnfinished();
    now += 30 * MINUTE - 1;
    expect(find(cohort)).toBe(cohort);
    now += 30 * MINUTE + 1;
    expect(find(cohort)).toBeUndefined();
  });

  it('lasts 30 minutes from its last use, by a look or by being kept again', () => {
    const cohort = keepUnfinished();
    now += 29 * MINUTE;
    expect(find(cohort)).toBe(cohort);
    now += 29 * MINUTE;
    store.keep(cohort);
    now += 29 * MINUTE;
    expect(find(cohort)).toBe(cohort);
  });

  it('is not kept alive by another tenant', () => {
    const cohort = keepUnfinished();
    now += 20 * MINUTE;
    expect(find(cohort, 'other-lab')).toBeUndefined();
    now += 11 * MINUTE;
    expect(find(cohort)).toBeUndefined();
  });

  it('that expired does not come back', () => {
    const cohort = keepUnfinished();
    now += 31 * MINUTE;
    expect(find(cohort)).toBeUndefined();
    now -= 31 * MINUTE;
    expect(find(cohort)).toBeUndefined();
  });
});

/** An unfinished cohort that holds `rows` awards. */
function holding(rows: number): Cohort {
  const cohort = cohortOf(9_999);
  vi.spyOn(cohort, 'awardsRead', 'get').mockReturnValue(rows);
  return cohort;
}
const keepHolding = (rows: number) => keep(holding(rows));
const isKept = (cohort: Cohort) => find(cohort) === cohort;

describe('unfinished cohorts', () => {
  it('stay while they hold 80,000 rows in all, then the least recently used goes', () => {
    const cohorts = keepMany(8, () => keepHolding(9_999));
    expect(cohorts.map(isKept)).toEqual(cohorts.map(() => true));
    // The looks above were in order, and this one makes the first the most recently used.
    expect(isKept(cohorts[0]!)).toBe(true);
    const ninth = keepHolding(9_999);
    expect([...cohorts, ninth].map(isKept)).toEqual([true, false, ...Array(7).fill(true)]);
  });

  it('of 25,000 awards have room for three, and a fourth takes that of the least recently used', () => {
    // Each has one award to go.
    const cohorts = keepMany(3, () => keepHolding(24_999));
    expect(cohorts.map(isKept)).toEqual([true, true, true]);
    expect(isKept(cohorts[0]!)).toBe(true);
    const fourth = keepHolding(24_999);
    expect([...cohorts, fourth].map(isKept)).toEqual([true, false, true, true]);
  });

  it('of 25,000 awards that are being read stay, and the next in line goes', () => {
    const cohorts = keepMany(3, () => keepHolding(24_999));
    cohorts[0]!.readers = 1;
    const fourth = keepHolding(24_999);
    expect([...cohorts, fourth].map(isKept)).toEqual([true, false, true, true]);
  });

  it('are not counted by number', () => {
    const half = keepHolding(5_000);
    keepMany(60, () => keepHolding(200));
    keepMany(300, keepUnfinished);
    expect(isKept(half)).toBe(true);
  });

  it('that hold nothing go first, however recently used', () => {
    const full = keepMany(7, () => keepHolding(9_999));
    const empty = keepMany(3, keepUnfinished);
    // 193 rows too many, where one without rows counts for 100.
    const next = keepHolding(9_900);
    expect(empty.map(isKept)).toEqual([false, false, true]);
    expect([...full, next].map(isKept)).toEqual(Array(8).fill(true));
  });

  it('that hold nothing never push out one that holds rows', () => {
    const full = keepMany(8, () => keepHolding(9_999));
    const empty = keepMany(50, keepUnfinished);
    expect(full.map(isKept)).toEqual(Array(8).fill(true));
    // Nor do they pile up.
    expect(empty.filter(isKept)).toEqual([empty.at(-1)]);
  });

  it('go in turn until there is room', () => {
    const small = keepMany(10, () => keepHolding(1_000));
    keepMany(7, () => keepHolding(9_999));
    const large = keepHolding(9_999);
    // 89,992 rows are 9,992 too many.
    expect(small.map(isKept)).toEqual(Array(10).fill(false));
    expect(isKept(large)).toBe(true);
  });

  it('stay while a call reads them, and the next in line goes', () => {
    const cohorts = keepMany(8, () => keepHolding(9_999));
    cohorts[0]!.readers = 1;
    cohorts[1]!.readers = 2;
    keepHolding(9_999);
    expect(cohorts.slice(0, 4).map(isKept)).toEqual([true, true, false, true]);
  });

  it('all stay when every other one is being read', () => {
    const cohorts = keepMany(8, () => keepHolding(9_999));
    for (const cohort of cohorts) cohort.readers = 1;
    const ninth = keepHolding(9_999);
    expect([...cohorts, ninth].map(isKept)).toEqual(Array(9).fill(true));
  });
});

describe('a full store', () => {
  it('has room for 64 finished ones', () => {
    const cohorts = keepMany(64, keepFinished);
    for (const cohort of cohorts) expect(find(cohort)).toBe(cohort);
    const another = keepFinished();
    expect(find(another)).toBe(another);
    expect(find(cohorts[0]!)).toBeUndefined();
    expect(cohorts.slice(1).every((cohort) => find(cohort) === cohort)).toBe(true);
  });

  it('counts the two kinds apart', () => {
    const unfinished = keepMany(8, keepUnfinished);
    const finished = keepMany(64, keepFinished);
    for (const cohort of [...unfinished, ...finished]) expect(find(cohort)).toBe(cohort);
  });

  it('counts a cohort by what it is now', () => {
    const cohorts = keepMany(8, () => keep(cohortOf(0)));
    cohorts[7]!.finish();
    keep(cohorts[7]!);
    keepUnfinished();
    for (const cohort of cohorts) expect(find(cohort)).toBe(cohort);
  });

  it('makes room for expired cohorts first', () => {
    const old = keepMany(4, keepUnfinished);
    now += 20 * MINUTE;
    const recent = keepMany(4, keepUnfinished);
    now += 15 * MINUTE;
    const next = keepMany(4, keepUnfinished);
    for (const cohort of old) expect(find(cohort)).toBeUndefined();
    for (const cohort of [...recent, ...next]) expect(find(cohort)).toBe(cohort);
  });
});
