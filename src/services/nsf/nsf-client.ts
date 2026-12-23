/**
 * @fileoverview The one place that talks to NSF: pacing, time budgets, one retry, response parsing,
 * and the service errors the tools declare. Nothing it logs or throws holds a filter value, a URL,
 * or response text.
 * @module services/nsf/nsf-client
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import {
  JsonRpcErrorCode,
  McpError,
  rateLimited,
  serializationError,
  serviceUnavailable,
  timeout,
} from '@cyanheads/mcp-ts-core/errors';
import {
  createCounter,
  createPacer,
  fetchWithTimeout,
  type Pacer,
  withExtra,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import { type AwardRow, isPerson, readAwardRow } from './award-mapper.js';
import { postalState } from './reference-data.js';

const BASE_URL = 'https://api.nsf.gov/services';
const AWARDS_ROUTE = '/v1/awards.json';
/** Leaves room to render and send a result inside a client's 60-second timeout. */
const CALL_BUDGET_MS = 50_000;
/** For a request that adds to an answer and must not hold it up. */
const SIDE_BUDGET_MS = 10_000;
/** For an answer without award rows. One with rows gets whatever the call has left. */
const SMALL_ANSWER_TIMEOUT_MS = 10_000;

const degradedRoutes = createCounter(
  'nsf.route.degraded',
  'Side requests to NSF that failed and were left out of the answer',
);

/** One tool call: its context, and the instant by which all its requests must end. */
export interface NsfCall {
  ctx: Context;
  deadlineAt: number;
}

/** A query parameter, and the tool input a caller would change if NSF rejects it. */
export interface NsfParameter {
  input?: string;
  name: string;
  value: string;
}

/** What to read: a page of awards, or with `count` 0 only how many match. */
export interface AwardRequest {
  count: number;
  offset?: number;
  parameters: NsfParameter[];
}

/** Awards to count by category. */
export interface CategoryRequest {
  /** Narrows `parameters` to matches to leave out, since this route can't exclude any itself. */
  except?: NsfParameter;
  parameters: NsfParameter[];
}

export interface AwardPage {
  rows: AwardRow[];
  /** Matching awards. NSF stops counting at 10,000. */
  total: number;
}

/** A row of one of NSF's two program lists. */
export interface ProgramListing {
  code: string;
  /** NSF's short name, then its long one where that says more. */
  names: string[];
}

/** NSF's list of six-character program elements, or of four-character reference codes. */
type ProgramList = 'elements' | 'references';

/** Sends one GET over an open connection and resolves to the parsed body. */
type Send = (parameters: NsfParameter[], path?: string) => Promise<unknown>;

/** How a request waits its turn and how long one attempt may take. */
interface Turn {
  pacer: Pacer;
  /** Label for logs and metrics, never a value from the caller. */
  route: string;
  /** Latest instant to open a connection. Past it the pacer's own `pacer_shed` error is thrown. */
  startBy?: number;
  timeoutMs: number;
}

const awardAnswer = z.object({
  response: z.object({
    award: z.array(z.unknown()).optional(),
    metadata: z.object({ totalCount: z.number().int().nonnegative() }).optional(),
    serviceNotification: z
      .array(
        z.object({
          notificationCode: z.string().optional(),
          notificationMessage: z.string().optional(),
        }),
      )
      .optional(),
  }),
});

/** How many matching awards carry a code; an empty key is for those without one. */
interface CodeCount {
  count: number;
  key: string;
}

const totalOf = (buckets: CodeCount[]) => buckets.reduce((sum, { count }) => sum + count, 0);

const bucketList = z
  .array(z.object({ docCount: z.number().int().nonnegative(), key: z.string() }))
  .transform((buckets) => buckets.map(({ docCount, key }) => ({ count: docCount, key })));

/**
 * A few awards have their state or country in lower case, and some in a US territory have a second
 * code as their state. NSF counts each form as a place of its own.
 */
const placeBucketList = (placeOf: (code: string) => string) =>
  bucketList.transform((buckets) => {
    const counts = new Map<string, number>();
    for (const { count, key } of buckets) {
      const place = placeOf(key.toUpperCase());
      counts.set(place, (counts.get(place) ?? 0) + count);
    }
    return Array.from(counts, ([key, count]) => ({ count, key }));
  });

const refineAnswer = z
  .object({
    'inst.st_code': placeBucketList(postalState),
    'inst.ctry_code': placeBucketList((code) => code),
    org_code_dir: bucketList,
    awd_istr_code: bucketList,
    amd_amt: bucketList,
  })
  .transform((answer) => {
    // Every award has a size, but NSF doesn't count one that lacks a code under that category.
    const all = totalOf(answer.amd_amt);
    const complete = (buckets: CodeCount[]) => {
      const missing = all - totalOf(buckets);
      if (missing <= 0) return buckets;
      const blank = buckets.find(({ key }) => key === '')?.count ?? 0;
      return [...buckets.filter(({ key }) => key !== ''), { count: blank + missing, key: '' }];
    };
    return {
      awardType: complete(answer.awd_istr_code),
      country: complete(answer['inst.ctry_code']),
      directorate: complete(answer.org_code_dir),
      sizeBand: answer.amd_amt,
      state: complete(answer['inst.st_code']),
    };
  });

/** How many matching awards fall under each code of five categories. */
export type CategoryCounts = z.output<typeof refineAnswer>;

const organizationAnswer = z
  .record(z.string().regex(/^\d{8}$/), z.string())
  .refine((names) => Object.keys(names).length > 0);

const spaced = z.string().transform((name) => name.replace(/\s+/g, ' ').trim());

const listingAnswer = z
  .array(
    z.object({
      id: z.string().trim().min(1).toUpperCase(),
      pgmEleLongName: spaced.nullish(),
      pgmEleName: spaced.nullish(),
      pgmRefLongName: spaced.nullish(),
      pgmRefName: spaced.nullish(),
    }),
  )
  .transform((rows) =>
    rows.map((row): ProgramListing => {
      const names = [row.pgmEleName, row.pgmRefName, row.pgmEleLongName, row.pgmRefLongName];
      return { code: row.id, names: [...new Set(names.flatMap((name) => name || []))] };
    }),
  );

const PROGRAM_LISTS = {
  elements: { route: '/v2/pgmElesLookup', suffix: '/false/3000' },
  references: { route: '/v2/pgmRefsLookup', suffix: '/3000' },
} as const satisfies Record<ProgramList, { route: string; suffix: string }>;

/** Reads NSF's award services. One instance serves every call, so all of them share its pacing. */
export class NsfClient {
  private readonly now: () => number;
  private readonly interactive = createPacer({
    name: 'nsf-interactive',
    maxConcurrent: 3,
    maxQueueDepth: 32,
    cooldown: { baseMs: 2_000, maxMs: 30_000 },
  });
  /** Its own connections, so the pages of an analysis never hold up a search. */
  private readonly cohort = createPacer({
    name: 'nsf-cohort',
    maxConcurrent: 3,
    cooldown: { baseMs: 2_000, maxMs: 30_000 },
  });

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Starts the time budget of a tool call. Call it first in the handler. */
  startCall(ctx: Context): NsfCall {
    return { ctx, deadlineAt: this.now() + CALL_BUDGET_MS };
  }

  /**
   * Reads awards. A request past the 10,000th match looks like one with no match, so the caller
   * keeps `offset + count` within it.
   * @throws an error with one of the five service reasons in `data.reason`.
   */
  readAwards(request: AwardRequest, call: NsfCall): Promise<AwardPage> {
    const turn = {
      pacer: this.interactive,
      route: AWARDS_ROUTE,
      timeoutMs: request.count === 0 ? SMALL_ANSWER_TIMEOUT_MS : CALL_BUDGET_MS,
    };
    return this.request(turn, call, (send) => fetchAwardPage(send, request, call.ctx));
  }

  /**
   * Reads one page of a cohort, in line with every other analysis. `open` names the page as its
   * connection opens, again for a retry, so the page fits the time left and nobody waits with one.
   * Resolves to `undefined` when `open` names no page, or when no connection opened by `startBy`.
   * @throws an error with one of the five service reasons in `data.reason`.
   */
  async readCohortPage(
    open: () => AwardRequest | undefined,
    startBy: number,
    call: NsfCall,
  ): Promise<AwardPage | undefined> {
    const turn = { pacer: this.cohort, route: AWARDS_ROUTE, startBy, timeoutMs: CALL_BUDGET_MS };
    try {
      return await this.request(turn, call, async (send) => {
        const page = open();
        return page && (await fetchAwardPage(send, page, call.ctx));
      });
    } catch (error) {
      if (isShed(error)) return;
      throw error;
    }
  }

  /**
   * Programs whose name matches `term`, which can end in `*`. NSF's route takes the term as part of
   * its path, where a slash would cut it short.
   * @throws an error with one of the five service reasons in `data.reason`.
   */
  lookUpPrograms(list: ProgramList, term: string, call: NsfCall): Promise<ProgramListing[]> {
    const { route, suffix } = PROGRAM_LISTS[list];
    const turn = { pacer: this.interactive, route, timeoutMs: SMALL_ANSWER_TIMEOUT_MS };
    const path = `${route}/${encodeURIComponent(term.toWellFormed())}${suffix}`;
    return this.request(turn, call, async (send) => parseAs(listingAnswer, await send([], path)));
  }

  /** `call` with the shorter budget of requests that only support its answer. */
  withSideBudget(call: NsfCall): NsfCall {
    return { ...call, deadlineAt: Math.min(call.deadlineAt, this.now() + SIDE_BUDGET_MS) };
  }

  /** Counts matches by category, or resolves to `undefined` when NSF's counting service fails. */
  async countCategories(
    { except, parameters }: CategoryRequest,
    call: NsfCall,
  ): Promise<CategoryCounts | undefined> {
    const count = (counted: NsfParameter[]) =>
      this.sideRequest('/v2/refine', counted, call, refineAnswer);
    if (!except) return count(parameters);
    const [all, left] = await Promise.all([count(parameters), count([...parameters, except])]);
    return all && left && subtractCounts(all, left);
  }

  /** NSF's organization names by code, or `undefined` when the list can't be read. */
  async organizationNames(call: NsfCall): Promise<Map<string, string> | undefined> {
    const names = await this.sideRequest('/v2/orgNames', [], call, organizationAnswer);
    return names && new Map(Object.entries(names));
  }

  /** Stops both pacers. Waiting requests are rejected. */
  dispose(): void {
    this.interactive.dispose();
    this.cohort.dispose();
  }

  /** A request the answer can do without: its failure is logged and counted, never thrown. */
  private async sideRequest<T>(
    route: string,
    parameters: NsfParameter[],
    call: NsfCall,
    schema: z.ZodType<T>,
  ): Promise<T | undefined> {
    const turn = { pacer: this.interactive, route, timeoutMs: SMALL_ANSWER_TIMEOUT_MS };
    try {
      return await this.request(turn, this.withSideBudget(call), async (send) =>
        parseAs(schema, await send(parameters)),
      );
    } catch (error) {
      if (call.ctx.signal.aborted || !(error instanceof McpError)) throw error;
      call.ctx.log.warning('Went on without an NSF route that failed', {
        reason: error.data?.reason,
        route,
      });
      degradedRoutes.add(1, { route });
      return;
    }
  }

  /**
   * One paced exchange with one retry, ending by `call.deadlineAt` with the queue included. `use`
   * runs once a connection is open, again for the retry, and sends at most one request.
   */
  private async request<T>(
    { pacer, route, startBy, timeoutMs }: Turn,
    call: NsfCall,
    use: (send: Send) => Promise<T>,
  ): Promise<T> {
    const context = withExtra(call.ctx, { route });
    const timeLeft = () => call.deadlineAt - this.now();
    let rateLimit: McpError | undefined;
    let failure: unknown;

    const send = async (parameters: NsfParameter[], path: string, signal: AbortSignal) => {
      const left = timeLeft();
      if (left <= 1) throw outOfTime();
      const query = parameters
        .map(({ name, value }) => `${name}=${encodeURIComponent(value.toWellFormed())}`)
        .join('&');
      const response = await fetchWithTimeout(
        `${BASE_URL}${path}${query && `?${query}`}`,
        Math.min(timeoutMs, left),
        context,
        { errorBodyLimit: 0, signal },
      ).catch((error: unknown) => {
        if (error instanceof McpError && error.code === JsonRpcErrorCode.RateLimited)
          rateLimit = error;
        throw error;
      });
      return parseJson(await response.text());
    };

    try {
      if (timeLeft() <= 1) throw outOfTime();
      return await withRetry(
        ({ signal: attemptSignal }) =>
          pacer.run(
            async (signal) => {
              try {
                return await use((parameters, path = route) => send(parameters, path, signal));
              } catch (error) {
                failure = error;
                throw error;
              }
            },
            {
              signal: attemptSignal,
              ...(startBy !== undefined && { maxWaitMs: startBy - this.now() }),
            },
          ),
        {
          baseDelayMs: 1_000,
          context,
          deadlineMs: timeLeft(),
          maxRetries: 1,
          operation: `NSF ${route}`,
          signal: call.ctx.signal,
        },
      );
    } catch (error) {
      if (call.ctx.signal.aborted) throw error;
      // Out of turns by `startBy`. After a failed attempt, that failure is what the caller must know.
      const isLate = startBy !== undefined && isShed(error);
      if (isLate && failure === undefined) throw error;
      throw this.toServiceError(isLate ? failure : error, rateLimit, pacer);
    }
  }

  /**
   * One of the five service errors for any failure of a request. A 429 followed by running out of
   * time is still a 429, since waiting is what helps.
   */
  private toServiceError(error: unknown, rateLimit: McpError | undefined, pacer: Pacer): unknown {
    if (!(error instanceof McpError)) return error;
    const reason = error.data?.reason;
    if (reason === 'nsf_rejected_request' || reason === 'nsf_format_changed') return error;
    if (isShed(error))
      return this.rateLimitError("This server's queue of requests to NSF is full.", error, pacer);
    if (error.code === JsonRpcErrorCode.RateLimited)
      return this.rateLimitError('NSF is limiting requests from this server.', error, pacer);
    const status = error.data?.status;
    if (error.code === JsonRpcErrorCode.Timeout && status === undefined)
      return rateLimit
        ? this.rateLimitError('NSF is limiting requests from this server.', rateLimit, pacer)
        : timeout('NSF did not finish answering in time.', { reason: 'nsf_timeout' });
    return serviceUnavailable(
      typeof status === 'number'
        ? `NSF answered with HTTP status ${status}.`
        : reason === 'nsf_unavailable'
          ? 'NSF answered with a web page instead of data.'
          : 'NSF could not be reached.',
      { reason: 'nsf_unavailable' },
      { cause: error },
    );
  }

  private rateLimitError(message: string, error: McpError, pacer: Pacer): McpError {
    const wait = Math.max(
      secondsUntil(error.data?.retryAfter, this.now()),
      pacer.cooldown.remainingMs / 1_000,
      1,
    );
    return rateLimited(message, { reason: 'nsf_rate_limited', retryAfter: Math.ceil(wait) });
  }
}

/** `all` without the matches in `left`. A code with no match remaining is dropped. */
function subtractCounts(all: CategoryCounts, left: CategoryCounts): CategoryCounts {
  const without = (category: keyof CategoryCounts) => {
    const taken = new Map(left[category].map(({ count, key }) => [key, count]));
    return all[category]
      .map(({ count, key }) => ({ count: count - (taken.get(key) ?? 0), key }))
      .filter(({ count }) => count > 0);
  };
  return {
    awardType: without('awardType'),
    country: without('country'),
    directorate: without('directorate'),
    sizeBand: without('sizeBand'),
    state: without('state'),
  };
}

/** Whether a pacer turned the request away before it reached NSF. */
function isShed(error: unknown): boolean {
  return error instanceof McpError && error.data?.reason === 'pacer_shed';
}

function outOfTime(): McpError {
  return timeout('NSF did not finish answering in time.', {
    reason: 'nsf_timeout',
    retryable: false,
  });
}

/** The service error for an answer this server can no longer read. */
export function formatChanged(message: string): McpError {
  return serializationError(message, { reason: 'nsf_format_changed', retryable: false });
}

/** Seconds in a `Retry-After` value, which is a number of seconds or a date; 0 without one. */
function secondsUntil(retryAfter: unknown, now: number): number {
  const seconds = Number(retryAfter ?? Number.NaN);
  if (Number.isFinite(seconds)) return seconds;
  const date = Date.parse(String(retryAfter));
  return Number.isNaN(date) ? 0 : (date - now) / 1_000;
}

function parseJson(body: string): unknown {
  if (/^\s*</.test(body))
    throw serviceUnavailable('NSF answered with a web page instead of data.', {
      reason: 'nsf_unavailable',
    });
  try {
    return JSON.parse(body);
  } catch {
    // The parser's own message quotes the response, so neither it nor the error goes along.
    throw formatChanged('NSF sent an answer that is not JSON.');
  }
}

function parseAs<T>(schema: z.ZodType<T>, body: unknown): T {
  const answer = schema.safeParse(body);
  if (answer.success) return answer.data;
  throw formatChanged('NSF sent an answer in a shape this server does not know.');
}

/** Asks NSF for awards over an open connection and reads its answer. */
async function fetchAwardPage(
  send: Send,
  { count, offset = 0, parameters }: AwardRequest,
  ctx: Context,
): Promise<AwardPage> {
  const sent = [
    ...parameters,
    { name: 'offset', value: String(offset) },
    { name: 'rpp', value: String(count) },
  ];
  return readAwardPage(await send(sent), sent, ctx);
}

function readAwardPage(body: unknown, sent: NsfParameter[], ctx: Context): AwardPage {
  const { award, metadata, serviceNotification = [] } = parseAs(awardAnswer, body).response;
  const [notification] = serviceNotification;
  if (!award && notification)
    throw serviceUnavailable(
      rejectionMessage(notification.notificationCode, notification.notificationMessage, sent),
      { reason: 'nsf_rejected_request', retryable: false },
    );
  if (!award || !metadata) throw formatChanged('NSF sent an answer without awards or a count.');

  const unreadable: string[] = [];
  const rows = award.map((value) => {
    const read = readAwardRow(value);
    if (!read) throw formatChanged('NSF sent an award without its number or status.');
    if (read.unreadableFields.length > 0)
      // Never which person's, because the filters of a call can place its awards in a district.
      unreadable.push(
        `${isPerson(read.row) ? 'to an individual' : read.row.id}: ${read.unreadableFields.join(', ')}`,
      );
    return read.row;
  });
  if (unreadable.length > 0)
    ctx.log.warning('Left out award fields that could not be read', { unreadable });
  return { rows, total: metadata.totalCount };
}

/** Names the tool input behind a parameter NSF doesn't know. NSF never says which value it dislikes. */
function rejectionMessage(
  code: string | undefined,
  message: string | undefined,
  sent: NsfParameter[],
): string {
  if (code === 'AwardAPI-004')
    return 'NSF rejected the value of an input and did not say which one.';
  const [, names = ''] = /\{([^}]*)\}/.exec(message ?? '') ?? [];
  const rejected = new Set(names.split(',').map((name) => name.trim()));
  const refused = sent.filter(({ name }) => rejected.has(name));
  if (refused.length === 0)
    return 'NSF rejected the request and did not say which input caused it.';
  const inputs = [...new Set(refused.flatMap(({ input }) => input ?? []))];
  return inputs.length > 0
    ? `NSF no longer accepts ${inputs.join(', ')}.`
    : 'NSF no longer accepts a parameter that this server sends with every request.';
}
