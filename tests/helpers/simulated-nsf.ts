/**
 * @fileoverview Stands in for the NSF client's cohort pages, with connections whose speed a test
 * sets. Like the client, it opens three pages at once and keeps the others in line, asks which page
 * to read only as a connection opens, and aborts what is under way when the call ends.
 * @module tests/helpers/simulated-nsf
 */

import { type McpError, serviceUnavailable, timeout } from '@cyanheads/mcp-ts-core/errors';
import type { PageSource } from '@/services/cohort/cohort-reader.js';
import type { AwardRow } from '@/services/nsf/award-mapper.js';
import type { AwardPage, NsfParameter } from '@/services/nsf/nsf-client.js';

const CONNECTIONS = 3;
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

/** NSF as an analysis meets it. Every field can be changed while pages are under way. */
export class SimulatedNsf implements PageSource {
  /** The matching awards, in NSF's order. A page holds those that are there as it opens. */
  list: AwardRow[];
  msPerRow: number | ((page: SentPage, index: number) => number) = 1;
  /** Time before the first row of a page. */
  openMs = 0;
  /** Rows NSF puts on a page at most. */
  pageSize = Number.POSITIVE_INFINITY;
  /** NSF's count, where it isn't the length of the list. */
  total: number | undefined;
  trouble: (page: SentPage, index: number) => Trouble | undefined = () => undefined;

  readonly pages: SentPage[] = [];
  /** The most pages that were under way at one time. */
  mostAtOnce = 0;

  private readonly now: () => number;
  private open = 0;
  private readonly line: (() => void)[] = [];

  constructor(list: AwardRow[], now: () => number) {
    this.list = list;
    this.now = now;
  }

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
    const rows =
      trouble && 'rows' in trouble
        ? trouble.rows
        : this.list.slice(page.offset, page.offset + length);
    const total =
      (trouble && 'rows' in trouble ? trouble.total : undefined) ?? this.total ?? this.list.length;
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
      throw timeout('NSF did not finish answering in time.', { reason: 'nsf_timeout' });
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
