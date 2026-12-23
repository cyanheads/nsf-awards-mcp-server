/**
 * @fileoverview Finds the lists of a cohort and reads their pages, three at a time, for as long as a
 * call has time. Pages are sized by how fast the last one arrived, because rows differ in size more
 * than NSF does in speed.
 * @module services/cohort/cohort-reader
 */

import { McpError } from '@cyanheads/mcp-ts-core/errors';
import type { AwardRequest, NsfCall, NsfClient } from '@/services/nsf/nsf-client.js';
import type { PageRange } from './award-list.js';
import type { Cohort } from './cohort.js';
import type { CountMatches } from './start-windows.js';

const PAGES_AT_ONCE = 3;
/** Rows in a page before any page has shown how fast they come. */
const FIRST_PAGE = 100;
const SMALLEST_PAGE = 10;
const LARGEST_PAGE = 500;
/** How long a page should take. */
const PAGE_MS = 10_000;
/** No page and no count starts this close to the end of the call. */
const LAST_START_MS = 10_000;
/** How often a call looks for the lists of a set: at first, and after a page showed that one has to be cut. */
const MOST_COUNTS = 2;
/** Pages are sized to end this long before the call does. */
const MARGIN_MS = 5_000;

/** Where counts and pages come from: the NSF client, or a stand-in with its behavior. */
export type PageSource = Pick<NsfClient, 'readAwards' | 'readCohortPage'>;

const reasonOf = (error: unknown) => (error instanceof McpError ? error.data?.reason : undefined);

/** Reads cohorts from one source, on one clock. */
export class CohortReader {
  private readonly source: PageSource;
  private readonly now: () => number;

  constructor(source: PageSource, now: () => number = Date.now) {
    this.source = source;
    this.now = now;
  }

  /**
   * Counts a set that is too long for one list, then reads until nothing is left to take, time runs
   * out, or a page fails; then no request of this call is still under way. Resolves to the number of
   * awards that arrived: none from a set known to have an `excess` in its `windows`.
   * @throws the failure of a count or a page when no award arrived, and the client's error when the
   * caller has gone. Running out of time is not a failure.
   */
  async read(cohort: Cohort, call: NsfCall): Promise<number> {
    const startBy = call.deadlineAt - LAST_START_MS;
    const pages = new Set<Promise<void>>();
    let arrived = 0;
    let counts = 0;
    let failure: unknown;
    let isStopped = false;

    const readPage = async () => {
      const turn: { openedAt?: number; range?: PageRange | undefined } = {};
      const open = (): AwardRequest | undefined => {
        if (turn.range) cohort.putBack(turn.range);
        turn.openedAt = this.now();
        turn.range = cohort.take(
          pageSize(cohort.pace, call.deadlineAt - MARGIN_MS - turn.openedAt),
        );
        return (
          turn.range && {
            count: turn.range.end - turn.range.start,
            offset: turn.range.start,
            parameters: [...turn.range.list.parameters, { name: 'sortKey', value: 'awardNumber' }],
          }
        );
      };
      const notePace = (rows: number) => {
        if (turn.openedAt !== undefined)
          cohort.pace = rows / Math.max(this.now() - turn.openedAt, 1);
      };

      try {
        const page = await this.source.readCohortPage(open, startBy, call);
        if (page && turn.range) {
          cohort.receive(turn.range, page);
          turn.range = undefined;
          arrived += page.rows.length;
          if (page.rows.length > 0) notePace(page.rows.length);
        } else if (turn.openedAt === undefined) {
          // It got no turn in time, and another one could be turned away at once.
          isStopped = true;
        }
      } catch (error) {
        if (reasonOf(error) === 'nsf_timeout') {
          // It counts toward the pace, so the next page is smaller.
          if (turn.range) notePace(turn.range.end - turn.range.start);
          return;
        }
        failure ??= error;
        isStopped = true;
      } finally {
        if (turn.range) cohort.putBack(turn.range);
      }
    };

    cohort.readers += 1;
    try {
      for (;;) {
        if (!cohort.isCounted && !isStopped && pages.size === 0 && counts < MOST_COUNTS) {
          counts += 1;
          await this.count(cohort, startBy, call).catch((error: unknown) => {
            failure = error;
            isStopped = true;
          });
        }
        while (
          !isStopped &&
          pages.size < PAGES_AT_ONCE &&
          cohort.hasUnread &&
          this.now() < startBy
        ) {
          const page: Promise<void> = readPage().finally(() => pages.delete(page));
          pages.add(page);
        }
        if (pages.size === 0) break;
        await Promise.race(pages);
      }
    } finally {
      cohort.readers -= 1;
    }

    if (failure === undefined) return arrived;
    if (arrived === 0 || call.ctx.signal.aborted || !(failure instanceof McpError)) throw failure;
    call.ctx.log.warning('Stopped reading a cohort because a request failed', {
      arrived,
      reason: failure.data?.reason,
    });
    return arrived;
  }

  /** Looks for the lists of a cohort until they are found, it is too large, or time runs out. */
  private async count({ windows }: Cohort, startBy: number, call: NsfCall): Promise<void> {
    const count: CountMatches = async (parameters) => {
      try {
        return (await this.source.readAwards({ count: 0, parameters }, call)).total;
      } catch (error) {
        if (reasonOf(error) === 'nsf_timeout') return;
        throw error;
      }
    };
    while (!windows.lists() && !windows.excess && this.now() < startBy)
      await windows.countRound(count);
  }
}

/** Rows to ask for with `timeLeftMs` to read them. */
function pageSize(pace: number | undefined, timeLeftMs: number): number {
  if (pace === undefined) return FIRST_PAGE;
  const rows = Math.floor(pace * Math.min(PAGE_MS, timeLeftMs));
  return Math.min(LARGEST_PAGE, Math.max(SMALLEST_PAGE, rows));
}
