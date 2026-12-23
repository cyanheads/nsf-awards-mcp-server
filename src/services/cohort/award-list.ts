/**
 * @fileoverview The places in one of NSF's lists of awards: which are still to be read, and what a
 * page changes about them.
 * @module services/cohort/award-list
 */

import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { REACHABLE_MATCHES } from '@/services/nsf/match-counts.js';
import type { AwardPage, NsfParameter } from '@/services/nsf/nsf-client.js';

/** One query for awards, and NSF's count of its matches. */
export interface CountedList {
  parameters: NsfParameter[];
  total: number;
}

/** Places in one list: `start` and up, below `end`. */
export interface PageRange {
  end: number;
  list: AwardList;
  start: number;
}

type Places = Omit<PageRange, 'list'>;

/**
 * Awards that can all move to other lists during a read, so that NSF counts none here any more. Of
 * a longer list that can't be true.
 */
const FEW_AWARDS = 10;

/**
 * Every place in the list is in one of four states: not handed out yet, held by a page that is
 * being read, unread after a page gave it back, or done.
 */
export class AwardList {
  readonly parameters: NsfParameter[];
  /** Whether NSF's count changed during the read. */
  hasCountMoved = false;

  private readonly canEmpty: boolean;
  private count: number;
  /** Ranges given back, lowest first. */
  private unread: Places[] = [];
  /** Places below this one were handed out. Growth of the list moves only its end. */
  private frontier = 0;
  private held = 0;
  /** Ranges where NSF had no award, although it counts some there. */
  private vacant: Places[] = [];
  /** End of the furthest range that held an award. */
  private readTo = 0;

  /** @param isOnly Whether these are all the awards of a set, so that none can move elsewhere. */
  constructor({ parameters, total }: CountedList, isOnly: boolean) {
    this.parameters = parameters;
    this.count = total;
    this.canEmpty = !isOnly && total <= FEW_AWARDS;
  }

  /** NSF's latest count of the awards in it. */
  get total(): number {
    return this.count;
  }

  /** Whether a page could be read now. False while other pages hold all that is left. */
  get hasUnread(): boolean {
    return this.unread.length > 0 || this.frontier < this.end;
  }

  /** Whether every place has been read. */
  get isRead(): boolean {
    return !this.hasUnread && this.held === 0;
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
    return { end, list: this, start };
  }

  /** Takes back a range that was not read. */
  putBack({ end, start }: Places): void {
    this.held -= 1;
    this.addUnread({ end, start });
  }

  /**
   * Takes back a range with what NSF sent for it. What a short page left out is unread again.
   *
   * NSF's count can be too high, so a range without awards past the last one read is the end of the
   * list. A few awards can also have left it altogether. Anywhere else NSF contradicts itself.
   * @throws `nsf_unavailable` for a page that can't be empty. The range stays with the caller.
   */
  receive({ end: limit, start: from }: Places, { rows, total }: AwardPage): void {
    const isEmpty = rows.length === 0;
    const isDeserted = total === 0 && this.canEmpty;
    if (isEmpty && !isDeserted && (from === 0 || from < this.readTo || total === 0))
      throw serviceUnavailable('NSF sent no awards where it had counted some.', {
        reason: 'nsf_unavailable',
      });

    this.held -= 1;
    if (total !== this.count) {
      this.count = total;
      this.hasCountMoved = true;
    }
    if (isEmpty) {
      this.vacant.push({ end: limit, start: from });
      return;
    }
    const start = from + rows.length;
    const end = Math.min(limit, this.end);
    if (start < end) this.addUnread({ end, start });

    // Awards past a vacant range show that it was not the end of the list, so it is read again.
    this.readTo = Math.max(this.readTo, start);
    const isInside = (vacant: Places) => vacant.start < this.readTo;
    this.addUnread(...this.vacant.filter(isInside));
    this.vacant = this.vacant.filter((vacant) => !isInside(vacant));
  }

  private addUnread(...ranges: Places[]): void {
    this.unread = [...this.unread, ...ranges].sort((a, b) => a.start - b.start);
  }
}
