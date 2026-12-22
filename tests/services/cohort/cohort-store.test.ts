/**
 * @fileoverview Tests for how long a cursor lasts, and which one goes when the store is full.
 * @module tests/services/cohort/cohort-store.test
 */

import { beforeEach, describe, expect, it } from 'vitest';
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

describe('a full store', () => {
  it('has room for 8 unfinished cohorts and drops the least recently used for another', () => {
    const cohorts = keepMany(8, keepUnfinished);
    // A look makes the oldest one the most recently used.
    now += 1_000;
    expect(find(cohorts[0]!)).toBe(cohorts[0]);
    const ninth = keepUnfinished();
    const found = [...cohorts, ninth].map((cohort) => find(cohort) === cohort);
    expect(found).toEqual([true, false, true, true, true, true, true, true, true]);
  });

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

  it('drops none that a call is reading, but the next in line', () => {
    const cohorts = keepMany(8, keepUnfinished);
    cohorts[0]!.readers = 1;
    cohorts[1]!.readers = 2;
    keepUnfinished();
    expect(cohorts.slice(0, 4).map((cohort) => find(cohort) === cohort)).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });

  it('drops none at all when every other one is being read', () => {
    const cohorts = keepMany(8, keepUnfinished);
    for (const cohort of cohorts) cohort.readers = 1;
    const ninth = keepUnfinished();
    for (const cohort of [...cohorts, ninth]) expect(find(cohort)).toBe(cohort);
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
