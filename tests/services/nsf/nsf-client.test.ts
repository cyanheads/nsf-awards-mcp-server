/**
 * @fileoverview Tests for requests to NSF: what is sent, retries, time budgets, and service errors.
 * @module tests/services/nsf/nsf-client.test
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, type MockContextLogger } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type NsfCall, NsfClient, type NsfParameter } from '@/services/nsf/nsf-client.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import { awardsBody, rawAward, rawFellow } from '../../helpers/award-rows.js';
import {
  AWARDS,
  failure,
  neverAnswer,
  notification,
  ORGANIZATIONS,
  queryOf,
  REFINE,
  settle,
  stallMidBody,
  succeed,
  useFakeNsf,
  webPage,
} from '../../helpers/fake-nsf.js';

const counted = vi.hoisted(() => [] as { attributes: unknown; by: number; name: string }[]);

// Counters go to a telemetry exporter, which is outside this server, so a recorder takes its place.
vi.mock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  createCounter: (name: string) => ({
    add: (by: number, attributes: unknown) => counted.push({ attributes, by, name }),
  }),
}));

const nsf = useFakeNsf();
beforeEach(() => {
  counted.length = 0;
});

const KEYWORD: NsfParameter = { input: 'query', name: 'Keyword', value: 'coral AND reef' };
const awards = () => Response.json(awardsBody([rawAward()]));
const status =
  (code: number, headers: Record<string, string> = {}) =>
  () =>
    new Response('upstream said marker', { headers, status: code });

/** One request for award rows, or with `count` 0 for their number. */
function readAwards({
  count = 25,
  ctx = createMockContext(),
  parameters = [KEYWORD],
}: {
  count?: number;
  ctx?: Context;
  parameters?: NsfParameter[];
} = {}) {
  const { client } = getNsfServices();
  return client.readAwards({ count, parameters }, client.startCall(ctx));
}

/** Answers that note when each request came. `gap` is the time from the first to the second. */
function recordTimes(...responders: ((request: Request) => Promise<Response> | Response)[]) {
  const times: number[] = [];
  const timed = responders.map((respond) => (request: Request) => {
    times.push(Date.now());
    return respond(request);
  });
  return { gap: () => (times[1] ?? Number.NaN) - (times[0] ?? Number.NaN), timed };
}

describe('a request for awards', () => {
  it('sends the parameters, the offset, and the page size, and nothing that identifies the server', async () => {
    nsf.answer(AWARDS, awards);
    const { client } = getNsfServices();
    const page = await succeed(() =>
      client.readAwards(
        {
          count: 25,
          offset: 50,
          parameters: [KEYWORD, { name: 'pi.pi_last_name', value: 'De La Cruz' }],
        },
        client.startCall(createMockContext()),
      ),
    );
    expect(page.total).toBe(1);
    expect(page.rows.map(({ id }) => id)).toEqual(['2400001']);
    const [request] = nsf.requests;
    expect(request?.url).toBe(
      'https://api.nsf.gov/services/v1/awards.json?Keyword=coral%20AND%20reef&pi.pi_last_name=De%20La%20Cruz&offset=50&rpp=25',
    );
    expect(request?.method).toBe('GET');
    expect([...(request?.headers ?? [])]).toEqual(
      process.versions.bun ? [['accept-encoding', 'gzip, deflate, br, zstd']] : [],
    );
  });

  it('encodes characters that would end a value', async () => {
    nsf.answer(AWARDS, awards);
    const value = '"R&D" #1 50%+ \uD800';
    await succeed(() => readAwards({ parameters: [{ name: 'Keyword', value }] }));
    expect(queryOf(nsf.requests[0])).toEqual({
      Keyword: '"R&D" #1 50%+ \uFFFD',
      offset: '0',
      rpp: '25',
    });
  });

  it('reads an answer without matches', async () => {
    nsf.answer(AWARDS, () => Response.json(awardsBody([])));
    expect(await succeed(readAwards)).toEqual({ rows: [], total: 0 });
  });

  it('logs unreadable fields by award number and name, never by value', async () => {
    nsf.answer(AWARDS, () =>
      Response.json(
        awardsBody([
          rawAward(),
          rawAward({ awardeeCity: 98105, id: '2400009', startDate: 'marker' }),
        ]),
      ),
    );
    const ctx = createMockContext();
    const { rows } = await succeed(() => readAwards({ ctx }));
    expect(rows).toHaveLength(2);
    const { calls } = ctx.log as MockContextLogger;
    expect(calls).toHaveLength(1);
    const line = JSON.stringify(calls[0]);
    for (const part of ['2400009', 'awardeeCity', 'startDate']) expect(line).toContain(part);
    for (const part of ['2400001', '98105', 'marker']) expect(line).not.toContain(part);
  });

  it('logs unreadable fields of an award to a person without its number', async () => {
    nsf.answer(AWARDS, () =>
      Response.json(awardsBody([rawFellow({ id: '2400010', startDate: 'marker' })])),
    );
    const ctx = createMockContext();
    await succeed(() => readAwards({ ctx }));
    const line = JSON.stringify((ctx.log as MockContextLogger).calls);
    expect(line).toContain('to an individual: startDate');
    expect(line).not.toContain('2400010');
  });
});

describe('a failure', () => {
  it.each([
    ['401', 401, JsonRpcErrorCode.ServiceUnavailable, 1],
    ['403', 403, JsonRpcErrorCode.ServiceUnavailable, 1],
    ['404', 404, JsonRpcErrorCode.ServiceUnavailable, 1],
    ['408', 408, JsonRpcErrorCode.ServiceUnavailable, 2],
    ['500', 500, JsonRpcErrorCode.ServiceUnavailable, 2],
    ['503', 503, JsonRpcErrorCode.ServiceUnavailable, 2],
    ['504', 504, JsonRpcErrorCode.ServiceUnavailable, 2],
  ])('with HTTP %s is nsf_unavailable', async (_case, code, errorCode, requests) => {
    nsf.answerAll(AWARDS, status(code));
    const error = await failure(readAwards);
    expect(error).toMatchObject({ code: errorCode, data: { reason: 'nsf_unavailable' } });
    expect(JSON.stringify((error as McpError).data)).not.toContain('marker');
    expect(nsf.requests).toHaveLength(requests);
  });

  it.each([
    ['a web page with status 200', () => webPage()],
    ['a web page after white space', () => new Response('\n  <html></html>')],
    [
      'a network error',
      () => {
        throw new TypeError('fetch failed');
      },
    ],
  ])('from %s is nsf_unavailable after one retry', async (_case, respond) => {
    nsf.answerAll(AWARDS, respond);
    expect(await failure(readAwards)).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'nsf_unavailable' },
    });
    expect(nsf.requests).toHaveLength(2);
  });

  it.each([
    ['a 500', status(500)],
    ['a web page', () => webPage()],
    [
      'a network error',
      () => {
        throw new TypeError('fetch failed');
      },
    ],
  ])('from %s is retried once, after about a second', async (_case, respond) => {
    const { gap, timed } = recordTimes(respond, awards);
    nsf.answer(AWARDS, ...timed);
    expect(await succeed(readAwards)).toMatchObject({ total: 1 });
    expect(gap()).toBeGreaterThanOrEqual(750);
    expect(gap()).toBeLessThanOrEqual(1_250);
  });

  it.each([
    ['malformed JSON', () => new Response('{"response": {"award": [marker')],
    ['an empty body', () => new Response('')],
    ['JSON without a response', () => Response.json({ awards: [] })],
    ['a response without a count', () => Response.json({ response: { award: [] } })],
    [
      'a count that is text',
      () => Response.json({ response: { award: [], metadata: { totalCount: 'marker' } } }),
    ],
    [
      'an award without its status',
      () => Response.json(awardsBody([rawAward({ activeAwd: undefined })])),
    ],
    [
      'an award that is not an object',
      () => Response.json({ response: { award: ['marker'], metadata: { totalCount: 1 } } }),
    ],
  ])('from %s is nsf_format_changed, without a retry or a word of it', async (_case, respond) => {
    nsf.answerAll(AWARDS, respond);
    const error = await failure(readAwards);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.SerializationError,
      data: { reason: 'nsf_format_changed' },
    });
    expect((error as McpError).cause).toBeUndefined();
    expect(JSON.stringify([(error as McpError).message, (error as McpError).data])).not.toContain(
      'marker',
    );
    expect(nsf.requests).toHaveLength(1);
  });

  describe('that NSF reports in a notification', () => {
    const rejected = {
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'nsf_rejected_request' },
    };

    it('names the tool input behind an unknown parameter', async () => {
      nsf.answerAll(AWARDS, () =>
        notification('AwardAPI-002', 'Invalid parameter(s) {pi.pi_last_name} in the request.'),
      );
      const error = await failure(() =>
        readAwards({
          parameters: [
            KEYWORD,
            { input: 'person_last_name', name: 'pi.pi_last_name', value: 'zyxsurname' },
          ],
        }),
      );
      expect(error).toMatchObject(rejected);
      const { message } = error as McpError;
      expect(message).toContain('person_last_name');
      expect(message).not.toMatch(/\bquery\b|pi\.pi_last_name|zyxsurname/);
      expect(nsf.requests).toHaveLength(1);
    });

    it.each(['rpp', 'offset'])(
      'blames no input for %s, which the server sets',
      async (parameter) => {
        nsf.answerAll(AWARDS, () =>
          notification('AwardAPI-002', `Invalid parameter(s) {${parameter}} in the request.`),
        );
        const error = await failure(readAwards);
        expect(error).toMatchObject(rejected);
        expect((error as McpError).message).toBe(
          'NSF no longer accepts a parameter that this server sends with every request.',
        );
      },
    );

    it('says that NSF did not name the value it dislikes', async () => {
      nsf.answerAll(AWARDS, () => notification('AwardAPI-004', 'Invalid value: marker'));
      const error = await failure(readAwards);
      expect(error).toMatchObject(rejected);
      expect((error as McpError).message).toMatch(/did not say which/);
      expect((error as McpError).message).not.toMatch(/marker|coral/);
      expect(nsf.requests).toHaveLength(1);
    });

    it('quotes nothing of a notification it does not know', async () => {
      nsf.answerAll(AWARDS, () => notification('AwardAPI-999', 'marker {marker}'));
      const error = await failure(readAwards);
      expect(error).toMatchObject(rejected);
      expect((error as McpError).message).not.toContain('marker');
    });
  });
});

describe('a rate limit', () => {
  it('waits as long as NSF asks, then tries again', async () => {
    const { gap, timed } = recordTimes(status(429, { 'retry-after': '7' }), awards);
    nsf.answer(AWARDS, ...timed);
    expect(await succeed(readAwards)).toMatchObject({ total: 1 });
    expect(gap()).toBe(7_000);
  });

  it('cools down for 2 seconds when NSF names no time', async () => {
    const { gap, timed } = recordTimes(status(429), awards);
    nsf.answer(AWARDS, ...timed);
    await succeed(readAwards);
    expect(gap()).toBe(2_000);
  });

  it('holds back other calls as well', async () => {
    nsf.answer(AWARDS, status(429, { 'retry-after': '7' }), awards, awards);
    const first = readAwards();
    await vi.advanceTimersByTimeAsync(0);
    const second = readAwards();
    await vi.advanceTimersByTimeAsync(6_999);
    expect(nsf.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(nsf.requests).toHaveLength(3);
    expect(await Promise.all([first, second])).toMatchObject([{ total: 1 }, { total: 1 }]);
  });

  it('fails at once with the time to wait when it is longer than a retry may take', async () => {
    nsf.answerAll(AWARDS, status(429, { 'retry-after': '120' }));
    const { elapsedMs, outcome } = await settle(readAwards);
    expect(outcome).toMatchObject({
      error: {
        code: JsonRpcErrorCode.RateLimited,
        data: { reason: 'nsf_rate_limited', retryAfter: 120 },
      },
      ok: false,
    });
    expect(elapsedMs).toBe(0);
    expect(nsf.requests).toHaveLength(1);
  });

  it('reads a time to wait given as a date', async () => {
    const until = new Date(Date.now() + 90_000).toUTCString();
    nsf.answerAll(AWARDS, status(429, { 'retry-after': until }));
    expect(await failure(readAwards)).toMatchObject({
      data: { reason: 'nsf_rate_limited', retryAfter: 90 },
    });
  });

  it('fails with a time to wait after a second one', async () => {
    nsf.answerAll(AWARDS, status(429));
    const error = await failure(readAwards);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'nsf_rate_limited' },
    });
    expect((error as McpError).data?.retryAfter).toBeGreaterThanOrEqual(1);
    expect(nsf.requests).toHaveLength(2);
  });

  it('is still the reason when the time runs out on the second attempt', async () => {
    nsf.answer(AWARDS, status(429, { 'retry-after': '20' }), neverAnswer);
    const { elapsedMs, outcome } = await settle(readAwards);
    expect(outcome).toMatchObject({ error: { data: { reason: 'nsf_rate_limited' } }, ok: false });
    expect(elapsedMs).toBe(50_000);
  });

  it('is what a caller past a full queue gets', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const controller = new AbortController();
    const ctx = createMockContext({ signal: controller.signal });
    // Three requests are in flight and 32 wait; there is no room for one more.
    const waiting = Array.from({ length: 35 }, () => readAwards({ ctx }).catch(() => 'cancelled'));
    await vi.advanceTimersByTimeAsync(4_000);
    expect(nsf.requests).toHaveLength(3);
    const error = await readAwards().catch((thrown: unknown) => thrown);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.RateLimited,
      data: { reason: 'nsf_rate_limited' },
    });
    expect((error as McpError).data?.retryAfter).toBeGreaterThanOrEqual(1);
    expect(nsf.requests).toHaveLength(3);
    controller.abort();
    expect(new Set(await Promise.all(waiting))).toEqual(new Set(['cancelled']));
  });
});

describe('time', () => {
  const timedOut = { code: JsonRpcErrorCode.Timeout, data: { reason: 'nsf_timeout' } };

  it.each([
    ['before the headers', neverAnswer],
    ['inside the body', stallMidBody],
  ])(
    'lets a request for rows use the whole 50 s of its call when it stalls %s',
    async (_case, respond) => {
      nsf.answerAll(AWARDS, respond);
      const { elapsedMs, outcome } = await settle(readAwards);
      expect(outcome).toMatchObject({ error: timedOut, ok: false });
      expect(elapsedMs).toBe(50_000);
      expect(nsf.requests).toHaveLength(1);
    },
  );

  it.each([
    ['before the headers', neverAnswer],
    ['inside the body', stallMidBody],
  ])('gives a count 10 s and one more try when it stalls %s', async (_case, respond) => {
    const { gap, timed } = recordTimes(respond, () => Response.json(awardsBody([], 1_234)));
    nsf.answer(AWARDS, ...timed);
    expect(await succeed(() => readAwards({ count: 0 }))).toEqual({ rows: [], total: 1_234 });
    expect(queryOf(nsf.requests[0]).rpp).toBe('0');
    expect(gap()).toBeGreaterThanOrEqual(10_750);
    expect(gap()).toBeLessThanOrEqual(11_250);
  });

  it('ends a count that stalls twice', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const { elapsedMs, outcome } = await settle(() => readAwards({ count: 0 }));
    expect(outcome).toMatchObject({ error: timedOut, ok: false });
    expect(elapsedMs).toBeLessThanOrEqual(21_250);
    expect(nsf.requests).toHaveLength(2);
  });

  it('is shared by every request of a call', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const { client } = getNsfServices();
    const call = client.startCall(createMockContext());
    await vi.advanceTimersByTimeAsync(35_000);
    const { elapsedMs, outcome } = await settle(() =>
      client.readAwards({ count: 25, parameters: [] }, call),
    );
    expect(outcome).toMatchObject({ error: timedOut, ok: false });
    expect(elapsedMs).toBe(15_000);
  });

  it('sends nothing once a call has used it up', async () => {
    const { client } = getNsfServices();
    const call = client.startCall(createMockContext());
    await vi.advanceTimersByTimeAsync(50_000);
    expect(
      await failure(() => client.readAwards({ count: 25, parameters: [] }, call)),
    ).toMatchObject(timedOut);
    expect(nsf.requests).toHaveLength(0);
  });

  it('spent in the queue counts', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const calls = Array.from({ length: 4 }, () => settleQuietly(readAwards()));
    await vi.advanceTimersByTimeAsync(50_000);
    expect(await Promise.all(calls)).toEqual(Array(4).fill('nsf_timeout'));
    expect(nsf.requests).toHaveLength(3);
  });
});

/** The reason a call fails with, for calls that run side by side. */
async function settleQuietly(running: Promise<unknown>): Promise<unknown> {
  try {
    return await running;
  } catch (error) {
    return error instanceof McpError ? error.data?.reason : error;
  }
}

describe('cancellation', () => {
  const cancelAfter = (ms: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return createMockContext({ signal: controller.signal });
  };

  it.each([
    ['while a request runs', [neverAnswer], 1_000],
    ['while a body arrives', [stallMidBody], 1_000],
    ['while waiting to retry', [status(500)], 100],
  ])('ends a call %s, and is not a service error', async (_case, responders, ms) => {
    nsf.answer(AWARDS, ...responders);
    const { elapsedMs, outcome } = await settle(() => readAwards({ ctx: cancelAfter(ms) }));
    expect(elapsedMs).toBe(ms);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok && outcome.error instanceof McpError)
      expect(outcome.error.data?.reason).toBeUndefined();
    expect(nsf.requests).toHaveLength(1);
  });

  it('ends a call that waits in the queue without sending it', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const running = Array.from({ length: 3 }, () => settleQuietly(readAwards()));
    const { elapsedMs } = await settle(() => readAwards({ ctx: cancelAfter(500) }));
    expect(elapsedMs).toBe(500);
    await Promise.all(running);
    expect(nsf.requests).toHaveLength(3);
  });

  it.each([
    [
      'categories',
      REFINE,
      async (client: NsfClient, call: NsfCall): Promise<unknown> =>
        client.countCategories({ parameters: [] }, call),
    ],
    [
      'organization names',
      ORGANIZATIONS,
      async (client: NsfClient, call: NsfCall): Promise<unknown> => client.organizationNames(call),
    ],
  ])('of a request for %s is thrown, unlike its failures', async (_case, route, ask) => {
    nsf.answer(route, neverAnswer);
    const { client } = getNsfServices();
    const { outcome } = await settle(() => ask(client, client.startCall(cancelAfter(100))));
    expect(outcome.ok).toBe(false);
    expect(counted).toEqual([]);
  });

  it('rejects waiting requests when the client is disposed', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const client = new NsfClient();
    const ask = () =>
      client.readAwards({ count: 25, parameters: [] }, client.startCall(createMockContext()));
    const running = Array.from({ length: 3 }, ask).map(settleQuietly);
    const waiting = ask().then(
      () => 'answered',
      () => 'rejected',
    );
    await vi.advanceTimersByTimeAsync(0);
    client.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(await waiting).toBe('rejected');
    await vi.advanceTimersByTimeAsync(50_000);
    await Promise.all(running);
    expect(nsf.requests).toHaveLength(3);
  });
});

describe('counts by category', () => {
  /** An answer of `/v2/refine`. Every category has one code unless given. */
  const refine = (buckets: Record<string, [key: string, docCount: number][]> = {}) => {
    const categories: Record<string, [string, number][]> = {
      amd_amt: [['1', 5]],
      awd_istr_code: [['0', 5]],
      'inst.ctry_code': [['US', 5]],
      'inst.st_code': [['WA', 5]],
      org_code_dir: [['06000000', 5]],
      ...buckets,
    };
    return () =>
      Response.json(
        Object.fromEntries(
          Object.entries(categories).map(([category, list]) => [
            category,
            list.map(([key, docCount]) => ({ docCount, key })),
          ]),
        ),
      );
  };
  const FELLOWSHIPS: NsfParameter = { name: 'awd_istr_code', value: '7' };
  const count = (except?: NsfParameter, ctx = createMockContext()) => {
    const { client } = getNsfServices();
    return client.countCategories(
      { parameters: [KEYWORD], ...(except && { except }) },
      client.startCall(ctx),
    );
  };

  it('are read for five categories', async () => {
    nsf.answer(
      REFINE,
      refine({
        'inst.st_code': [
          ['WA', 3],
          ['OR', 1],
          ['', 1],
        ],
      }),
    );
    expect(await succeed(count)).toEqual({
      awardType: [{ count: 5, key: '0' }],
      country: [{ count: 5, key: 'US' }],
      directorate: [{ count: 5, key: '06000000' }],
      sizeBand: [{ count: 5, key: '1' }],
      state: [
        { count: 3, key: 'WA' },
        { count: 1, key: 'OR' },
        { count: 1, key: '' },
      ],
    });
    expect(nsf.requests).toHaveLength(1);
    expect(queryOf(nsf.requests[0])).toEqual({ Keyword: 'coral AND reef' });
  });

  it('put awards without a code under an empty key, which NSF leaves out', async () => {
    nsf.answer(
      REFINE,
      refine({
        amd_amt: [
          ['1', 6],
          ['3', 4],
        ],
        awd_istr_code: [['0', 7]],
        'inst.ctry_code': [
          ['', 1],
          ['US', 7],
        ],
        'inst.st_code': [['WA', 10]],
        org_code_dir: [],
      }),
    );
    const { awardType, country, directorate, state } = (await succeed(count)) ?? {};
    expect(awardType).toEqual([
      { count: 7, key: '0' },
      { count: 3, key: '' },
    ]);
    expect(country).toEqual([
      { count: 7, key: 'US' },
      { count: 3, key: '' },
    ]);
    expect(directorate).toEqual([{ count: 10, key: '' }]);
    expect(state).toEqual([{ count: 10, key: 'WA' }]);
  });

  it('put a state that NSF spells in two letter cases under one code', async () => {
    nsf.answer(
      REFINE,
      refine({
        'inst.st_code': [
          ['WA', 3],
          ['OR', 2],
          ['wa', 1],
          ['', 1],
        ],
        amd_amt: [['1', 7]],
      }),
    );
    expect((await succeed(count))?.state).toEqual([
      { count: 4, key: 'WA' },
      { count: 2, key: 'OR' },
      { count: 1, key: '' },
    ]);
  });

  it('put a country that NSF spells in two letter cases under one code', async () => {
    nsf.answer(
      REFINE,
      refine({
        'inst.ctry_code': [
          ['US', 3],
          ['UK', 2],
          ['us', 1],
          ['uk', 1],
          ['', 1],
        ],
        amd_amt: [['1', 10]],
      }),
    );
    expect((await succeed(count))?.country).toEqual([
      { count: 4, key: 'US' },
      { count: 3, key: 'UK' },
      { count: 3, key: '' },
    ]);
  });

  it('leave out what `except` matches, by asking twice and subtracting', async () => {
    const answerBy = (request: Request) =>
      queryOf(request).awd_istr_code === '7'
        ? refine({
            amd_amt: [['3', 4]],
            awd_istr_code: [['7', 4]],
            'inst.st_code': [
              ['WA', 1],
              ['VT', 3],
            ],
          })()
        : refine({
            amd_amt: [
              ['3', 9],
              ['4', 1],
            ],
            awd_istr_code: [
              ['0', 6],
              ['7', 4],
            ],
            'inst.st_code': [
              ['WA', 7],
              ['VT', 3],
            ],
          })();
    nsf.answerAll(REFINE, answerBy);
    const counts = await succeed(() => count(FELLOWSHIPS));
    // Every award in VT was a fellowship, and so was every one of type 7.
    expect(counts?.state).toEqual([{ count: 6, key: 'WA' }]);
    expect(counts?.awardType).toEqual([{ count: 6, key: '0' }]);
    expect(counts?.sizeBand).toEqual([
      { count: 5, key: '3' },
      { count: 1, key: '4' },
    ]);
    expect(
      nsf.requests.map(queryOf).toSorted((a, b) => Object.keys(a).length - Object.keys(b).length),
    ).toEqual([{ Keyword: 'coral AND reef' }, { awd_istr_code: '7', Keyword: 'coral AND reef' }]);
  });

  it.each([
    ['the count of every match', undefined],
    ['the count of the matches to leave out', '7'],
  ])('are missing when %s fails', async (_case, failing) => {
    nsf.answerAll(REFINE, (request) =>
      queryOf(request).awd_istr_code === failing ? new Response('', { status: 404 }) : refine()(),
    );
    const ctx = createMockContext();
    expect(await succeed(() => count(FELLOWSHIPS, ctx))).toBeUndefined();
    expect(counted).toEqual([{ attributes: { route: REFINE }, by: 1, name: 'nsf.route.degraded' }]);
  });

  it.each([
    ['a missing category', () => Response.json({ 'inst.st_code': [] })],
    ['a web page', () => webPage()],
    ['malformed JSON', () => new Response('{marker')],
    ['a 500', status(500)],
  ])('are missing after %s, with one warning and one count', async (_case, respond) => {
    nsf.answerAll(REFINE, respond);
    const ctx = createMockContext();
    expect(await succeed(() => count(undefined, ctx))).toBeUndefined();
    const { calls } = ctx.log as MockContextLogger;
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ data: { route: REFINE }, level: 'warning' });
    expect(JSON.stringify(calls)).not.toMatch(/marker|coral/);
    expect(counted).toEqual([{ attributes: { route: REFINE }, by: 1, name: 'nsf.route.degraded' }]);
  });

  it('are given up after 10 s in all, whatever the call has left', async () => {
    nsf.answerAll(REFINE, neverAnswer);
    const { elapsedMs, outcome } = await settle(count);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(elapsedMs).toBe(10_000);
    expect(nsf.requests).toHaveLength(1);
  });

  it('get no longer than the call has left', async () => {
    nsf.answerAll(REFINE, neverAnswer);
    const { client } = getNsfServices();
    const call = client.startCall(createMockContext());
    await vi.advanceTimersByTimeAsync(46_000);
    const { elapsedMs, outcome } = await settle(() =>
      client.countCategories({ parameters: [] }, call),
    );
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(elapsedMs).toBe(4_000);
  });
});

describe('organization names', () => {
  const names = () => {
    const { client } = getNsfServices();
    return client.organizationNames(client.startCall(createMockContext()));
  };

  it('are read by code', async () => {
    nsf.answer(ORGANIZATIONS, () =>
      Response.json({ '03210000': 'MMS - Mathematical Science Section' }),
    );
    expect(await succeed(names)).toEqual(
      new Map([['03210000', 'MMS - Mathematical Science Section']]),
    );
    expect(nsf.requests[0]?.url).toBe('https://api.nsf.gov/services/v2/orgNames');
  });

  it('are missing when the list is empty', async () => {
    nsf.answer(ORGANIZATIONS, () => Response.json({}));
    expect(await succeed(names)).toBeUndefined();
  });
});
