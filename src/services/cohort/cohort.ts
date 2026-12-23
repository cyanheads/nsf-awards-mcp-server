/**
 * @fileoverview One set of awards on its way to a total: the lists NSF serves it in, the awards that
 * have been read, and the breakdowns once all have. It is the record behind a cursor, and calls can
 * share it.
 * @module services/cohort/cohort
 */

import { randomBytes } from 'node:crypto';
import type { AwardFilterInput, NormalizedFilters } from '@/services/nsf/award-filters.js';
import { type CohortRow, toCohortRow } from '@/services/nsf/award-mapper.js';
import { REACHABLE_MATCHES } from '@/services/nsf/match-counts.js';
import { type AwardPage, formatChanged } from '@/services/nsf/nsf-client.js';
import { AwardList, type CountedList, type PageRange } from './award-list.js';
import { type Breakdowns, summarize, type TotaledRow, totaledRows } from './breakdowns.js';
import type { Staging } from './cohort-tables.js';
import { StartWindows } from './start-windows.js';

/** What a cohort is made from. */
interface CohortSource {
  filters: NormalizedFilters;
  /** The one fiscal year to total. Without it, awards are totaled over their whole lives. */
  fiscalYear?: number | undefined;
  /** The filters as they were sent. */
  input: AwardFilterInput;
  /** Queries that together find every award of the set, and none of them twice. */
  parts: CountedList[];
  tenantId: string | undefined;
}

/** A set of awards. None can be read before every list of it is known to be short enough. */
export class Cohort {
  /** Names this record to its caller. Can't be guessed. */
  readonly cursor = randomBytes(16).toString('hex');
  readonly filters: NormalizedFilters;
  /** The one fiscal year its figures cover, or `undefined` for whole lives. */
  readonly fiscalYear: number | undefined;
  readonly input: AwardFilterInput;
  readonly tenantId: string | undefined;
  /** Canvas to put its tables on once it is finished. Without one, they get a new canvas. */
  canvasId: string | undefined;
  /** Rows a millisecond, from the page that ended last. */
  pace: number | undefined;
  /** Calls reading it now. */
  readers = 0;
  /** Its SQL tables, under way or done, for every call that shares the cohort. Never rejects. */
  tables: Promise<Staging> | undefined;
  /** Finds its lists. */
  readonly windows: StartWindows;

  /** By award number, so an award that turns up in two lists counts once, as it came last. */
  private readonly rows = new Map<string, CohortRow>();
  private found: AwardList[] | undefined;
  private result: { awardsRead: number; breakdowns: Breakdowns } | undefined;

  constructor({ filters, fiscalYear, input, parts, tenantId }: CohortSource) {
    this.filters = filters;
    this.fiscalYear = fiscalYear;
    this.input = input;
    this.tenantId = tenantId;
    this.windows = new StartWindows(parts);
  }

  /** Whether NSF has counted the whole set, so that it can be read. */
  get isCounted(): boolean {
    return this.lists !== undefined;
  }

  /**
   * NSF's latest count of matching awards. Until the set is counted it is the least there can be:
   * the 10,000 where NSF stops counting, or the awards read before a list had to be cut again.
   */
  get total(): number {
    return (
      this.lists?.reduce((sum, { total }) => sum + total, 0) ??
      Math.max(REACHABLE_MATCHES, this.rows.size)
    );
  }

  get awardsRead(): number {
    return this.result?.awardsRead ?? this.rows.size;
  }

  /**
   * The counts a caller sees. In a district NSF also counts awards to people, which no figure
   * includes and which must not show even as a number. Until every award is read nobody knows how
   * many those are, so the total over all lists is rounded up.
   */
  get shownCounts(): { awardsRead: number; total: number } {
    const { awardsRead, total } = this;
    if (this.filters.applied.performance_district === undefined) return { awardsRead, total };
    if (!this.result) {
      const people = this.rows.values().filter(({ awardee }) => awardee.kind === 'person');
      return {
        awardsRead: awardsRead - people.toArray().length,
        total: Math.ceil(total / 250) * 250,
      };
    }
    const { leftOutCount } = this.result.breakdowns;
    return { awardsRead: awardsRead - leftOutCount, total: total - leftOutCount };
  }

  /** Whether NSF's count changed during the read, or differs from the awards it sent. */
  get isOffCount(): boolean {
    return (
      this.awardsRead !== this.total ||
      (this.lists ?? []).some(({ hasCountMoved }) => hasCountMoved)
    );
  }

  /** Whether a page could be read now. False while other pages hold all that is left. */
  get hasUnread(): boolean {
    return (this.lists ?? []).some(({ hasUnread }) => hasUnread);
  }

  get isFinished(): boolean {
    return this.result !== undefined;
  }

  /** What NSF serves of the set, in the order it is read. */
  private get lists(): AwardList[] | undefined {
    this.found ??= this.windows
      .lists()
      ?.map((list, _index, { length }) => new AwardList(list, length === 1));
    return this.found;
  }

  /** Hands out the next `size` places at most. Whoever takes a range gives it back, read or not. */
  take(size: number): PageRange | undefined {
    return this.lists?.find(({ hasUnread }) => hasUnread)?.take(size);
  }

  /** Takes back a range that was not read. */
  putBack(range: PageRange): void {
    range.list.putBack(range);
  }

  /**
   * Takes back a range with what NSF sent for it. A list in which NSF now counts more awards than it
   * serves, because it grew or was counted wrong, is cut and the set counted again.
   * @throws `nsf_unavailable` for a page that can't be empty. The range stays with the caller.
   */
  receive(range: PageRange, page: AwardPage): void {
    range.list.receive(range, page);
    for (const row of page.rows) this.rows.set(row.id, toCohortRow(row));
    const index =
      range.list.total < REACHABLE_MATCHES ? -1 : (this.found?.indexOf(range.list) ?? -1);
    // Pages of the old lists can still come in. Their awards count, their places no longer do.
    if (index < 0) return;
    this.windows.reopen(index);
    this.found = undefined;
  }

  /**
   * The breakdowns, once every award has arrived; `undefined` before. The first call to ask
   * computes them, and the rows are dropped.
   * @param handOver Gets the awards behind the figures before they are gone. Runs only in the call
   * that computes them, so once for a cohort.
   * @throws `nsf_format_changed` when the money of most awards could not be read.
   */
  finish(
    handOver?: (awards: TotaledRow[], breakdowns: Breakdowns) => void,
  ): Breakdowns | undefined {
    if (this.result) return this.result.breakdowns;
    if (!this.lists?.every(({ isRead }) => isRead)) return;
    const { performance_district, programs = [] } = this.filters.applied;
    const scope = {
      fiscalYear: this.fiscalYear,
      leavesOutPeople: performance_district !== undefined,
      programs: new Set(programs.flatMap(({ code, kind }) => (kind === 'program' ? [code] : []))),
    };
    const breakdowns = summarize(this.rows.values(), scope);
    // Not those totaled: of one year that can be a few of many readable ones.
    const inScope = this.rows.size - breakdowns.leftOutCount;
    if (breakdowns.unreadable.length > inScope / 2)
      throw formatChanged(
        `NSF's money field could not be read for ${breakdowns.unreadable.length} of ${inScope} awards.`,
      );
    this.result = { awardsRead: this.rows.size, breakdowns };
    handOver?.(totaledRows(this.rows.values(), scope), breakdowns);
    this.rows.clear();
    return breakdowns;
  }
}
