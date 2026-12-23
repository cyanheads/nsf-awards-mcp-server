/**
 * @fileoverview Cohorts without the tool around them, and the list of awards they are read from.
 * @module tests/helpers/cohorts
 */

import type { CountedList, PageRange } from '@/services/cohort/award-list.js';
import { Cohort } from '@/services/cohort/cohort.js';
import type { AppliedFilters, NormalizedFilters } from '@/services/nsf/award-filters.js';
import type { AwardRow } from '@/services/nsf/award-mapper.js';
import type { AwardPage, NsfParameter } from '@/services/nsf/nsf-client.js';
import { type RawAward, rawAward } from './award-rows.js';
import { awardRow } from './cohort-rows.js';

/** Filters as the handler normalizes them. */
export function filtersOf(
  applied: Partial<AppliedFilters> = {},
  awards: NsfParameter[] = [],
): NormalizedFilters {
  return {
    applied: { status: 'any', ...applied },
    matchNotices: [],
    noMatchHints: [],
    notices: [],
    parameters: { awards, refine: { parameters: [] } },
  };
}

/** A cohort of `total` awards of which nothing has been read. */
export function cohortOf(
  total: number,
  {
    filters = filtersOf(),
    fiscalYear,
    tenantId = 'default',
  }: { filters?: NormalizedFilters; fiscalYear?: number | undefined; tenantId?: string } = {},
): Cohort {
  const parts = [{ parameters: filters.parameters.awards, total }];
  return new Cohort({ filters, fiscalYear, input: {}, parts, tenantId });
}

/** The query of the list called `name`, by which a stand-in for NSF knows its awards. */
export const listQuery = (name: string): NsfParameter[] => [{ name: 'list', value: name }];

/** The name of the list at `index`: `a`, `b`, and so on. */
export const listName = (index: number) => String.fromCharCode(97 + index);

/** The name of the list a query is for. */
export const nameOf = (parameters: NsfParameter[]) =>
  parameters.find(({ name }) => name === 'list')?.value ?? '';

/** A cohort of several lists named by {@link listName}, with these many awards. */
export function cohortOfLists(...totals: number[]): Cohort {
  const parts: CountedList[] = totals.map((total, index) => ({
    parameters: listQuery(listName(index)),
    total,
  }));
  return new Cohort({ filters: filtersOf(), input: {}, parts, tenantId: 'default' });
}

/** `count` awards numbered from 2400000 up, alike in all else unless `overrides` says otherwise. */
export function awardList(count: number, overrides?: (index: number) => RawAward): AwardRow[] {
  // Reading 10,000 rows one by one takes seconds, so awards that are alike are read once.
  const alike = awardRow(rawAward());
  return Array.from({ length: count }, (_, index) => {
    const id = String(2_400_000 + index);
    return overrides ? awardRow(rawAward({ id, ...overrides(index) })) : { ...alike, id };
  });
}

/** `count` awards like those of {@link awardList}, each starting on a day of its own choice. */
export function awardsStarting(count: number, startOf: (index: number) => string): AwardRow[] {
  return awardList(count).map((award, index) => ({ ...award, startDate: startOf(index) }));
}

/** What NSF sends for a range: the awards that are there, and how many it counts in all. */
export function pageFor(
  { end, start }: PageRange,
  list: AwardRow[],
  total = list.length,
): AwardPage {
  return { rows: list.slice(start, end), total };
}

/** Takes the next `size` places, which must be there. */
export function takeFrom(cohort: Cohort, size: number): PageRange {
  const range = cohort.take(size);
  if (!range) throw new Error('The cohort has no place left to hand out.');
  return range;
}
