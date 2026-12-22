/**
 * @fileoverview One set of awards on its way to a total: what has been read, what hasn't, and the
 * breakdowns once everything has. It is the record behind a cursor, and calls can share it.
 * @module services/cohort/cohort
 */

import { randomBytes } from 'node:crypto';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import type { AwardFilterInput, NormalizedFilters } from '@/services/nsf/award-filters.js';
import { type CohortRow, toCohortRow } from '@/services/nsf/award-mapper.js';
import { REACHABLE_MATCHES } from '@/services/nsf/match-counts.js';
import { type AwardPage, formatChanged } from '@/services/nsf/nsf-client.js';
import { type Breakdowns, summarize, type TotaledRow, totaledRows } from './breakdowns.js';
import type { Staging } from './cohort-tables.js';

/** Places in NSF's list of the awards: `start` and up, below `end`. */
export interface PageRange {
  end: number;
  start: number;
}

/** What a cohort is made from. */
interface CohortSource {
  filters: NormalizedFilters;
  /** The filters as they were sent. */
  input: AwardFilterInput;
  tenantId: string | undefined;
  /** NSF's count of matching awards, below {@link REACHABLE_MATCHES}. */
  total: number;
}

/**
 * Every place in the list is in one of four states: not handed out yet, held by a page that is
 * being read, unread after a page gave it back, or done.
 */
export class Cohort {
  /** Names this record to its caller. Can't be guessed. */
  readonly cursor = randomBytes(16).toString('hex');
  readonly filters: NormalizedFilters;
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

  private readonly rows = new Map<string, CohortRow>();
  private count: number;
  private hasCountMoved = false;
  /** Ranges given back, lowest first. */
  private unread: PageRange[] = [];
  /** Places below this one were handed out. Growth of the list moves only its end. */
  private frontier = 0;
  private held = 0;
  /** Ranges where NSF had no award, although it counts some there. */
  private vacant: PageRange[] = [];
  /** End of the furthest range that held an award. */
  private readTo = 0;
  private result: { awardsRead: number; breakdowns: Breakdowns } | undefined;

  constructor({ filters, input, tenantId, total }: CohortSource) {
    this.filters = filters;
    this.input = input;
    this.tenantId = tenantId;
    this.count = total;
  }

  /** NSF's latest count of matching awards. */
  get total(): number {
    return this.count;
  }

  get awardsRead(): number {
    return this.result?.awardsRead ?? this.rows.size;
  }

  /**
   * The counts a caller sees. In a district NSF also counts awards to people, which no figure
   * includes and which must not show even as a number. Until every award is read nobody knows how
   * many those are, so the total is rounded up.
   */
  get shownCounts(): { awardsRead: number; total: number } {
    const { awardsRead, total } = this;
    if (this.filters.applied.performance_district === undefined) return { awardsRead, total };
    if (!this.result) return { awardsRead, total: Math.ceil(total / 250) * 250 };
    const { leftOutCount } = this.result.breakdowns;
    return { awardsRead: awardsRead - leftOutCount, total: total - leftOutCount };
  }

  /** Whether NSF's count changed during the read, or differs from the awards it sent. */
  get isOffCount(): boolean {
    return this.hasCountMoved || this.awardsRead !== this.count;
  }

  /** Whether a page could be read now. False while other pages hold all that is left. */
  get hasUnread(): boolean {
    return this.unread.length > 0 || this.frontier < this.end;
  }

  get isFinished(): boolean {
    return this.result !== undefined;
  }

  private get end(): number {
    return Math.min(this.count, REACHABLE_MATCHES);
  }

  /** Hands out the next `size` places at most. Whoever takes a range gives it back, read or not. */
  take(size: number): PageRange | undefined {
    const returned = this.unread.shift();
    const { end: limit, start } = returned ?? { end: this.end, start: this.frontier };
    if (start >= limit) return;
    const end = Math.min(start + size, limit);
    if (!returned) this.frontier = end;
    else if (end < limit) this.unread.unshift({ end: limit, start: end });
    this.held += 1;
    return { end, start };
  }

  /** Takes back a range that was not read. */
  putBack(range: PageRange): void {
    this.held -= 1;
    this.addUnread(range);
  }

  /**
   * Takes back a range with what NSF sent for it. What a short page left out is unread again.
   *
   * NSF's count can be too high, so a range without awards past the last one read is the end of the
   * list. Anywhere else NSF contradicts itself.
   * @throws `nsf_unavailable` for a page that can't be empty. The range stays with the caller.
   */
  receive(range: PageRange, { rows, total }: AwardPage): void {
    const isEmpty = rows.length === 0;
    if (isEmpty && (range.start === 0 || range.start < this.readTo || total === 0))
      throw serviceUnavailable('NSF sent no awards where it had counted some.', {
        reason: 'nsf_unavailable',
      });

    this.held -= 1;
    if (total !== this.count) {
      this.count = total;
      this.hasCountMoved = true;
    }
    if (isEmpty) {
      this.vacant.push(range);
      return;
    }
    for (const row of rows) this.rows.set(row.id, toCohortRow(row));
    const start = range.start + rows.length;
    const end = Math.min(range.end, this.end);
    if (start < end) this.addUnread({ end, start });

    // Awards past a vacant range show that it was not the end of the list, so it is read again.
    this.readTo = Math.max(this.readTo, start);
    const isInside = (vacant: PageRange) => vacant.start < this.readTo;
    this.addUnread(...this.vacant.filter(isInside));
    this.vacant = this.vacant.filter((vacant) => !isInside(vacant));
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
    if (this.hasUnread || this.held > 0) return;
    const { performance_district, programs = [] } = this.filters.applied;
    const scope = {
      leavesOutPeople: performance_district !== undefined,
      programs: new Set(programs.flatMap(({ code, kind }) => (kind === 'program' ? [code] : []))),
    };
    const breakdowns = summarize(this.rows.values(), scope);
    if (breakdowns.unreadable.length > breakdowns.awardsTotaled)
      throw formatChanged(
        `NSF's money field could not be read for ${breakdowns.unreadable.length} of ${breakdowns.unreadable.length + breakdowns.awardsTotaled} awards.`,
      );
    this.result = { awardsRead: this.rows.size, breakdowns };
    handOver?.(totaledRows(this.rows.values(), scope), breakdowns);
    this.rows.clear();
    return breakdowns;
  }

  private addUnread(...ranges: PageRange[]): void {
    this.unread = [...this.unread, ...ranges].sort((a, b) => a.start - b.start);
  }
}
