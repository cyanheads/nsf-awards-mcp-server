/**
 * @fileoverview Stands in for the counts and cohort pages of the NSF client, with connections whose
 * speed a test sets. Like the client, it opens three pages at once and keeps the others in line, asks which page
 * to read only as a connection opens, and aborts what is under way when the call ends.
 * @module tests/helpers/simulated-nsf
 */

import { type McpError, serviceUnavailable, timeout } from '@cyanheads/mcp-ts-core/errors';
import type { PageSource } from '@/services/cohort/cohort-reader.js';
import type { AwardRow } from '@/services/nsf/award-mapper.js';
import type { AwardPage, NsfParameter } from '@/services/nsf/nsf-client.js';

const CONNECTIONS = 3;
/** NSF counts and serves this many matches of one query at most. */
const NSF_WALL = 10_000;
/** The client's pause before it tries a page a second time. */
const RETRY_AFTER_MS = 1_000;

/** A page as NSF was asked for it. */
export interface SentPage {
  count: number;
  /** When it arrived, failed, or was aborted, on the clock of the test. */
  endedAt?: number;
  offset: number;
  openedAt: number;
  outcome?: 'aborted' | 'arrived' | 'failed';
  parameters: NsfParameter[];
}

/** What NSF does with one page instead of sending its awards. */
export type Trouble =
  /** The page fails, after the client's own retry. */
  | { afterMs: number; error: unknown }
  /** The first attempt fails, and the client opens the page again. */
  | { afterMs: number; isRetried: true }
  /** Other awards, or none, with or without another count. */
  | { rows: AwardRow[]; total?: number };

export const outage = (): McpError =>
  serviceUnavailable('NSF answered with HTTP status 503.', { reason: 'nsf_unavailable' });

/**
 * The awards of `list` that start in the window of a query, as at NSF: both days belong to it, and
 * either can be missing.
 */
export function startingIn(list: AwardRow[], parameters: NsfParameter[]): AwardRow[] {
  const dayIn = (name: string) => {
    const [month, day, year] =
      parameters.find((parameter) => parameter.name === name)?.value.split('/') ?? [];
    return year && `${year}-${month}-${day}`;
  };
  const [from, to] = [dayIn('startDateStart'), dayIn('startDateEnd')];
  if (!from && !to) return list;
  return list.filter(
    ({ startDate = '' }) => (!from || startDate >= from) && (!to || startDate <= to),
  );
}

const outOfTime = (): McpError =>
  timeout('NSF did not finish answering in time.', { reason: 'nsf_timeout' });

/** NSF as an analysis meets it. Every field can be changed while pages are under way. */
export class SimulatedNsf implements PageSource {
  /** The matching awards, in NSF's order. A page holds those that are there as it opens. */
  list: AwardRow[];
  /** Which awards a query finds. */
  find: (parameters: NsfParameter[]) => AwardRow[] = (parameters) =>
    startingIn(this.list, parameters);
  /** How long a count takes, and the error it ends in or the wrong number it gives, if any. */
  counting: (index: number) => { afterMs: number; error?: unknown; total?: number } = () => ({
    afterMs: 0,
  });
  msPerRow: number | ((page: SentPage, index: number) => number) = 1;
  /** Time before the first row of a page. */
  openMs = 0;
  /** Rows NSF puts on a page at most. */
  pageSize = Number.POSITIVE_INFINITY;
  /** NSF's count, where it isn't the length of the list. */
  total: number | undefined;
  trouble: (page: SentPage, index: number) => Trouble | undefined = () => undefined;

  readonly pages: SentPage[] = [];
  /** Every count that was asked for, with the time on the clock of the test. */
  readonly counts: { askedAt: number; parameters: NsfParameter[] }[] = [];
  /** The most pages that were under way at one time. */
  mostAtOnce = 0;

  private readonly now: () => number;
  private open = 0;
  private readonly line: (() => void)[] = [];

  constructor(list: AwardRow[], now: () => number) {
    this.list = list;
    this.now = now;
  }

  readAwards: PageSource['readAwards'] = async ({ parameters }, { ctx, deadlineAt }) => {
    const { afterMs, error, total } = this.counting(this.counts.length);
    this.counts.push({ askedAt: this.now(), parameters });
    const leftMs = deadlineAt - this.now();
    await sleep(Math.min(afterMs, leftMs), ctx.signal);
    if (afterMs > leftMs) throw outOfTime();
    if (error) throw error;
    return { rows: [], total: total ?? this.countOf(this.find(parameters)) };
  };

  readCohortPage: PageSource['readCohortPage'] = async (name, startBy, { ctx, deadlineAt }) => {
    let failure: unknown;
    for (;;) {
      if (!(await this.connect(startBy, ctx.signal))) {
        if (failure) throw failure;
        return;
      }
      try {
        const request = name();
        if (!request) return;
        const { count, offset = 0, parameters } = request;
        const page: SentPage = { count, offset, openedAt: this.now(), parameters };
        const index = this.pages.push(page) - 1;
        const answer = await this.answer(page, index, deadlineAt, ctx.signal);
        if (answer) return answer;
        failure = outage();
      } finally {
        // The next in line gets this connection; without one it closes.
        const next = this.line.shift();
        if (next) next();
        else this.open -= 1;
      }
      await sleep(RETRY_AFTER_MS, ctx.signal);
    }
  };

  /** `[offset, count, openedAt]` of every page, in the order they opened. */
  get requests(): [number, number, number][] {
    return this.pages.map(({ count, offset, openedAt }) => [offset, count, openedAt]);
  }

  private countOf(matches: AwardRow[]): number {
    return Math.min(this.total ?? matches.length, NSF_WALL);
  }

  /** Waits for a connection. Resolves to `false` when none opens by `startBy`. */
  private async connect(startBy: number, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    if (this.open < CONNECTIONS) {
      this.open += 1;
      this.mostAtOnce = Math.max(this.mostAtOnce, this.open);
      return true;
    }
    const turn = Promise.withResolvers<boolean>();
    const enter = () => turn.resolve(true);
    const timer = setTimeout(() => turn.resolve(false), startBy - this.now());
    const abort = () => turn.reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    this.line.push(enter);
    try {
      return await turn.promise;
    } finally {
      const place = this.line.indexOf(enter);
      if (place >= 0) this.line.splice(place, 1);
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }

  /** The page once it has arrived, or `undefined` when the client is to try it again. */
  private async answer(
    page: SentPage,
    index: number,
    deadlineAt: number,
    signal: AbortSignal,
  ): Promise<AwardPage | undefined> {
    const trouble = this.trouble(page, index);
    const length = Math.min(page.count, this.pageSize);
    const isPastWall = page.offset + page.count > NSF_WALL;
    const matches = isPastWall ? [] : this.find(page.parameters);
    const rows =
      trouble && 'rows' in trouble
        ? trouble.rows
        : matches.slice(page.offset, page.offset + length);
    const total =
      (trouble && 'rows' in trouble ? trouble.total : undefined) ??
      (isPastWall ? 0 : this.countOf(matches));
    const speed = typeof this.msPerRow === 'number' ? this.msPerRow : this.msPerRow(page, index);
    const takesMs =
      trouble && 'afterMs' in trouble ? trouble.afterMs : this.openMs + rows.length * speed;
    const leftMs = deadlineAt - this.now();

    const end = (outcome: NonNullable<SentPage['outcome']>) => {
      page.outcome = outcome;
      page.endedAt = this.now();
    };
    try {
      await sleep(Math.min(takesMs, leftMs), signal);
    } catch (error) {
      end('aborted');
      throw error;
    }
    if (takesMs > leftMs) {
      end('aborted');
      throw outOfTime();
    }
    if (!trouble || 'rows' in trouble) {
      end('arrived');
      return { rows, total };
    }
    end('failed');
    if ('error' in trouble) throw trouble.error;
    return;
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  const { promise, reject, resolve } = Promise.withResolvers<void>();
  if (signal.aborted) reject(signal.reason);
  const abort = () => reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(resolve, ms);
  return promise.finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  });
}
