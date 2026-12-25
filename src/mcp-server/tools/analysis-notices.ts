/**
 * @fileoverview What an analysis says beside its figures: what they leave open, and how to narrow a
 * set that is too large.
 * @module mcp-server/tools/analysis-notices
 */

import { type Breakdowns, fiscalYearOf } from '@/services/cohort/breakdowns.js';
import type { Cohort } from '@/services/cohort/cohort.js';
import { fiscalYearInProgress } from '@/services/cohort/fiscal-year-set.js';
import type { AppliedFilters } from '@/services/nsf/award-filters.js';
import { MOST_TOTALED } from '@/services/nsf/match-counts.js';
import type { CategoryCounts } from '@/services/nsf/nsf-client.js';
import type { OrganizationList } from '@/services/nsf/organizations.js';

// --- Sets that are too large ---------------------------------------------------------------------

/** For whole lives only, since `fiscal_year` can't be sent with a start date. */
export const SPLIT_BY_START =
  'Split the set by start_date_from and start_date_to and add the results; only a part without start_date_from holds the awards whose start date NSF does not know.';

/** What helps when a split by start date can't. */
export const ONE_DAY =
  'At least 10,000 of these awards start on the same day, so start dates cannot split them. Narrow the set with a directorate or state.';

/** What helps where start dates can't be sent. */
export const NARROW_YEAR = 'Narrow the set with a directorate, division, or state.';

/** Real numbers to narrow by, unless every match is in one directorate already. */
export function narrowingHint(
  {
    counts,
    fiscalYear,
    matches,
  }: { counts: CategoryCounts; fiscalYear: number | undefined; matches: number },
  organizations: OrganizationList,
): string | undefined {
  const isWholeLife = fiscalYear === undefined;
  if (counts.directorate.length < 2) return isWholeLife ? undefined : NARROW_YEAR;
  const list = counts.directorate
    .toSorted((a, b) => b.count - a.count)
    .map(
      ({ count: awards, key }) =>
        `${key === '' ? 'none given' : organizations.label(key).split(':', 1)[0]} ${count(awards)}`,
    )
    .join(', ');
  return `${count(matches)} awards ${isWholeLife ? 'match' : `can have money in fiscal ${fiscalYear}`} and this tool totals at most ${count(MOST_TOTALED)}. ${isWholeLife ? SPLIT_BY_START : NARROW_YEAR} By directorate: ${list}.`;
}

// --- Finished analyses ---------------------------------------------------------------------------

/** Notices or nothing, in the order they are read. */
type Notices = (string | false | undefined)[];

/** What the figures of a finished analysis leave out, mix, or can't show. */
export function finishedNotices(cohort: Cohort, breakdowns: Breakdowns): Notices {
  const { applied, noMatchHints } = cohort.filters;
  const { fiscalYear } = cohort;
  const shown = cohort.shownCounts;
  if (shown.total === 0)
    return [
      'No awards match.',
      ...noMatchHints,
      fiscalYear !== undefined &&
        'fiscal_year keeps only awards that can have money in that year; leave it out to look for others.',
    ];
  const { coFunded, collaborativeAwards, undatedCount, unreadable } = breakdowns;
  return [
    ...(fiscalYear === undefined
      ? []
      : yearNotices(fiscalYear, applied, breakdowns, shown.awardsRead)),
    applied.person_last_name !== undefined &&
      'Matches are by name and can mix different people, so this is not yet the total of one person; narrow it by awardee or division.',
    unreadable.length > 0 &&
      `${awards(unreadable.length)} left out of every figure, because NSF's money field could not be read: ${unreadable.join(', ')}. See ${unreadable.length === 1 ? 'it' : 'each'} at its nsf.gov award page.`,
    datesNotice(applied),
    coFunded.awardCount > 0 &&
      `${count(coFunded.awardCount)} of these awards (${compactDollars(coFunded.cents / 100)}) ${coFunded.awardCount === 1 ? 'is' : 'are'} managed by another program and only co-funded by ${isOneProgram(applied) ? 'this one' : 'the ones in programs'}; by_program shows them.`,
    collaborativeAwards > 0 &&
      `${collaborativeAwards === 1 ? '1 award carries' : `${count(collaborativeAwards)} awards carry`} a collaborative title. NSF funds each institution on a collaborative project as a separate award, so projects are fewer than awards; dollars are not counted twice.`,
    undatedCount > 0 && `${awards(undatedCount)} missing from by_award_year, having no award date.`,
    cohort.isOffCount &&
      `NSF's list changed or its count was off while this was read: ${count(shown.awardsRead)} of ${count(shown.total)} awards were read.`,
  ];
}

/** What the figures of one fiscal year leave open. */
function yearNotices(
  fiscalYear: number,
  { max_obligated, min_obligated }: AppliedFilters,
  { awardsTotaled, unreadable, unsplit }: Breakdowns,
  awardsRead: number,
): Notices {
  const readable = awardsRead - unreadable.length;
  const sized = [
    min_obligated !== undefined && 'min_obligated',
    max_obligated !== undefined && 'max_obligated',
  ].filter(Boolean);
  return [
    awardsTotaled === 0 &&
      `NSF lists no money for fiscal ${fiscalYear}, net of what it took back, on ${readable === 1 ? 'the award' : `any of the ${count(readable)} awards`} that could be read.`,
    fiscalYear === fiscalYearInProgress() &&
      `Fiscal ${fiscalYear} is still in progress, so NSF can add to these figures.`,
    sized.length > 0 &&
      `${sized.join(' and ')} chose awards by their whole-life amount, not by their money in fiscal ${fiscalYear}.`,
    unsplit &&
      unsplit.awardCount > 0 &&
      `NSF does not split the money of ${count(unsplit.awardCount)} more ${unsplit.awardCount === 1 ? 'award' : 'awards'} by year (${compactDollars(unsplit.cents / 100)} in all). Some of it can belong to fiscal ${fiscalYear}, so it is in unsplit_awards and in no other figure.`,
  ];
}

/**
 * Which years of `by_obligation_year` hold all their money, given the filters that go by date. An
 * award gets none in a fiscal year that begins after it expired, so `expiration_date_from` alone
 * leaves nothing out of the years from then on. NSF lacks the expiration date of dozens of awards
 * with money in the years before fiscal 1980, and only of a few since. Any other date can leave out
 * more: NSF adds money more than six years after some awards are made, and to some before their own
 * date.
 */
function datesNotice(applied: AppliedFilters): string | false {
  const from = applied.expiration_date_from;
  const leavesOutMore =
    // These two compare the expiration date with today.
    applied.status === 'active' ||
    applied.status === 'expired' ||
    [
      applied.award_date_from,
      applied.award_date_to,
      applied.start_date_from,
      applied.start_date_to,
      applied.expiration_date_to,
    ].some((date) => date !== undefined);
  if (from === undefined && !leavesOutMore) return false;
  const lead =
    'Date filters choose awards, not dollars, so these totals are the whole-life money of the awards chosen.';
  if (leavesOutMore || from === undefined)
    return `${lead} Years in by_obligation_year are undercounts, because other awards got money in them too. For all the money of one fiscal year, send fiscal_year in place of every date filter and status. For several years, send the first day of the first one as expiration_date_from (2024-10-01 for fiscal 2025) and no other date filter or status.`;
  const firstCovered = fiscalYearOf(from) + (from.endsWith('-10-01') ? 0 : 1);
  const why =
    firstCovered < FIRST_DATED_YEAR
      ? 'NSF lacks the expiration date of dozens of awards that got money in them'
      : `awards that expired before ${from} got money in them too`;
  return `${lead} by_obligation_year is complete from fiscal ${Math.max(firstCovered, FIRST_DATED_YEAR)} on; earlier years are undercounts, because ${why}. To break down one year in full, send fiscal_year instead.`;
}

/** The first fiscal year whose awards nearly all have an expiration date at NSF. */
const FIRST_DATED_YEAR = 1980;

const isOneProgram = ({ programs = [] }: AppliedFilters) =>
  programs.filter(({ kind }) => kind === 'program').length === 1;

export const count = (value: number) => value.toLocaleString('en-US');

/** `1 award is`, `2 awards are`. */
const awards = (value: number) => (value === 1 ? '1 award is' : `${count(value)} awards are`);

/** `$63.5M`. */
function compactDollars(amount: number): string {
  return amount.toLocaleString('en-US', {
    currency: 'USD',
    maximumFractionDigits: 1,
    notation: 'compact',
    style: 'currency',
  });
}
