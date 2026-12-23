/**
 * @fileoverview The awards that can have money in one federal fiscal year. NSF has no filter for the
 * year of a commitment, so they are found by their dates.
 * @module services/cohort/fiscal-year-set
 */

import type { AwardFilterInput, NormalizedFilters } from '@/services/nsf/award-filters.js';
import type { CategoryRequest, NsfParameter } from '@/services/nsf/nsf-client.js';
import { fiscalYearOf } from './breakdowns.js';

/**
 * The first year NSF's records hold whole. Before it much of the money has no yearly split, and
 * fiscal 1977 also has what was committed in the three months before it.
 */
export const FIRST_FISCAL_YEAR = 1978;

/**
 * How many fiscal years after the money an award can start. Money moves to a new award with its
 * year, as when an investigator changes institutions: up to six years later in 22,597 yearly lines,
 * so one more is allowed.
 */
const LATEST_START_YEARS = 7;

/** Filters that could leave out awards with money in the year. */
const DATES = [
  'award_date_from',
  'award_date_to',
  'start_date_from',
  'start_date_to',
  'expiration_date_from',
  'expiration_date_to',
] as const satisfies (keyof AwardFilterInput)[];

/** The federal fiscal year it is now, by the date in Washington, DC. */
export function fiscalYearInProgress(): number {
  // `12/2026`
  const [month, year] = new Intl.DateTimeFormat('en-US', {
    month: '2-digit',
    timeZone: 'America/New_York',
    year: 'numeric',
  })
    .format(new Date())
    .split('/');
  return fiscalYearOf(`${year}-${month}`);
}

/**
 * Why the money of a year can't be told with these filters, as the message of an `invalid_filter`:
 * `undefined` when it can. Needs no request, and names inputs, never what they hold.
 */
export function refusalOf(fiscalYear: number, filters: AwardFilterInput): string | undefined {
  const last = fiscalYearInProgress();
  if (fiscalYear < FIRST_FISCAL_YEAR || fiscalYear > last)
    return `fiscal_year goes from ${FIRST_FISCAL_YEAR} to ${last}, the year in progress. NSF's records of earlier years are incomplete.`;
  const { status } = filters;
  const refused = [
    ...DATES.filter((name) => filters[name] !== undefined),
    ...(status === 'active' || status === 'expired' ? [`status ${status}`] : []),
  ];
  if (refused.length === 0) return;
  return `fiscal_year can't be sent with ${new Intl.ListFormat('en').format(refused)}, because ${refused.length === 1 ? 'it' : 'they'} could leave out awards with money in that year. fiscal_year chooses awards by their dates itself.`;
}

/**
 * The queries for the awards among those of `parameters` that can have money in a year. They share no
 * award, since one expires on or after the first day of the year and the other before it.
 *
 * NSF dates some awards as expired before it made them, `1900-01-01` where it lacks the date, and
 * their money is no less real. It gave none to an award that was made before the year and had
 * expired by then.
 */
export function queriesOf(
  fiscalYear: number,
  { awards, refine }: NormalizedFilters['parameters'],
): {
  awards: NsfParameter[][];
  /** Counts the first query alone, the only one that can be long. */
  refine: CategoryRequest;
} {
  const by = (name: string, value: string): NsfParameter => ({ input: 'fiscal_year', name, value });
  const [firstDay, dayBefore] = [`10/01/${fiscalYear - 1}`, `09/30/${fiscalYear - 1}`];
  const running = [
    by('expDateStart', firstDay),
    by('startDateEnd', `09/30/${fiscalYear + LATEST_START_YEARS}`),
  ];
  const expired = [
    by('dateStart', firstDay),
    by('expDateEnd', dayBefore),
    // NSF dates every award from before 1976 as made on 2004-04-13, the day it loaded them.
    by('histAwd', 'false'),
  ];
  return {
    awards: [
      [...awards, ...running],
      [...awards, ...expired],
    ],
    refine: { ...refine, parameters: [...refine.parameters, ...running] },
  };
}
