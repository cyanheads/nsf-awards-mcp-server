/**
 * @fileoverview Tests for a page of a cohort on its way to NSF: when it learns which awards to read,
 * how long it waits for a connection, and what a retry or a failure does to it.
 * @module tests/services/cohort/read-cohort-page.test
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { AwardRequest } from '@/services/nsf/nsf-client.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import { awardsBody, rawAward } from '../../helpers/award-rows.js';
import {
  AWARDS,
  neverAnswer,
  notification,
  settle,
  stallMidBody,
  succeed,
  useFakeNsf,
  webPage,
} from '../../helpers/fake-nsf.js';
import { queriesTo } from '../../helpers/sent-queries.js';

type Respond = (request: Request) => Promise<Response> | Response;

const nsf = useFakeNsf();

/** The latest a page may start, in the time of its call. */
const START_BY_MS = 40_000;
const PARAMETERS = [
  { input: 'aln', name: 'cfdaNumber', value: '47.050' },
  { name: 'sortKey', value: 'awardNumber' },
];
const pageAt = (offset: number, count = 100): AwardRequest => ({
  count,
  offset,
  parameters: PARAMETERS,
});

const awards = () => Response.json(awardsBody([rawAward()], 950));
/** `respond`, but only after `ms`. */
const after =
  (ms: number, respond: Respond): Respond =>
  async (request) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return respond(request);
  };

/** One page of a call that starts now. `opened` holds the time of every opening. */
function readPage({
  ctx = createMockContext(),
  open = () => pageAt(0),
  startByMs = START_BY_MS,
}: {
  ctx?: Context;
  open?: () => AwardRequest | undefined;
  startByMs?: number;
} = {}) {
  const { client } = getNsfServices();
  const start = Date.now();
  const opened: number[] = [];
  const page = client.readCohortPage(
    () => {
      opened.push(Date.now() - start);
      return open();
    },
    start + startByMs,
    client.startCall(ctx),
  );
  return { opened, page };
}

/** Three pages that never arrive, so that every connection is taken. */
async function holdConnections() {
  nsf.answer(AWARDS, neverAnswer, neverAnswer, neverAnswer);
  const held = [1, 2, 3].map(() => readPage().page.catch(() => 'ended'));
  await vi.advanceTimersByTimeAsync(0);
  expect(nsf.requests).toHaveLength(3);
  return held;
}

describe('a page', () => {
  it('asks for its range and brings the awards and the count', async () => {
    nsf.answer(AWARDS, awards);
    const page = await succeed(() => readPage({ open: () => pageAt(300, 200) }).page);
    expect(page?.rows.map(({ id }) => id)).toEqual(['2400001']);
    expect(page?.total).toBe(950);
    expect(queriesTo(nsf, AWARDS)).toEqual([
      { cfdaNumber: '47.050', offset: '300', rpp: '200', sortKey: 'awardNumber' },
    ]);
  });

  it('is not sent when there is nothing left to read', async () => {
    expect(await succeed(() => readPage({ open: () => undefined }).page)).toBeUndefined();
    expect(nsf.requests).toHaveLength(0);
  });

  it('learns its range only as a connection opens, the first in line first', async () => {
    nsf.answerAll(AWARDS, after(3_000, awards));
    let next = 0;
    const open = () => pageAt(100 * next++);
    const pages = Array.from({ length: 5 }, () => readPage({ open }));
    await vi.runAllTimersAsync();
    await Promise.all(pages.map(({ page }) => page));
    expect(pages.map(({ opened }) => opened)).toEqual([[0], [0], [0], [3_000], [3_000]]);
    expect(queriesTo(nsf, AWARDS).map(({ offset }) => offset)).toEqual([
      '0',
      '100',
      '200',
      '300',
      '400',
    ]);
  });

  it('shares three connections with other analyses, and none with a search', async () => {
    const held = await holdConnections();
    const waiting = readPage();
    nsf.answer(AWARDS, awards);
    const { client } = getNsfServices();
    const search = client.readAwards(
      { count: 25, parameters: [] },
      client.startCall(createMockContext()),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(await search).toMatchObject({ total: 950 });
    expect(waiting.opened).toEqual([]);
    expect(nsf.requests).toHaveLength(4);
    await vi.runAllTimersAsync();
    await Promise.all([...held, waiting.page]);
  });
});

describe('a second try', () => {
  it('names the page anew, about a second later', async () => {
    nsf.answer(AWARDS, () => webPage(500), awards);
    const ranges = [pageAt(100, 200), pageAt(100, 50)];
    const { opened, page } = readPage({ open: () => ranges.shift() });
    await vi.runAllTimersAsync();
    expect(await page).toMatchObject({ total: 950 });
    expect(queriesTo(nsf, AWARDS)).toMatchObject([
      { offset: '100', rpp: '200' },
      { offset: '100', rpp: '50' },
    ]);
    expect(opened).toHaveLength(2);
    expect(opened[1]).toBeGreaterThanOrEqual(750);
    expect(opened[1]).toBeLessThanOrEqual(1_250);
  });

  it('is not sent when nothing is left by then', async () => {
    nsf.answer(AWARDS, () => webPage(500));
    const ranges = [pageAt(100)];
    expect(await succeed(() => readPage({ open: () => ranges.shift() }).page)).toBeUndefined();
    expect(nsf.requests).toHaveLength(1);
  });

  it('that would start too late leaves the failure of the first', async () => {
    nsf.answerAll(
      AWARDS,
      after(39_500, () => webPage(500)),
    );
    const { elapsedMs, outcome } = await settle(() => readPage().page);
    expect(outcome).toMatchObject({
      error: { code: JsonRpcErrorCode.ServiceUnavailable, data: { reason: 'nsf_unavailable' } },
      ok: false,
    });
    expect(elapsedMs).toBeLessThan(41_000);
    expect(nsf.requests).toHaveLength(1);
  });
});

describe('a wait for a connection', () => {
  it('ends with no page and no error when the time to start has passed', async () => {
    const held = await holdConnections();
    const { opened, page } = readPage();
    const { elapsedMs, outcome } = await settle(() => page);
    await Promise.all(held);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(elapsedMs).toBe(START_BY_MS);
    expect(opened).toEqual([]);
    expect(nsf.requests).toHaveLength(3);
  });

  it('is not begun by a page that is already too late', async () => {
    const { elapsedMs, outcome } = await settle(() => readPage({ startByMs: -1 }).page);
    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(elapsedMs).toBe(0);
    expect(nsf.requests).toHaveLength(0);
  });

  it('goes on past a rate limit that every page shares', async () => {
    nsf.answer(AWARDS, () => new Response('', { headers: { 'retry-after': '7' }, status: 429 }));
    nsf.answerAll(AWARDS, awards);
    const first = readPage();
    await vi.advanceTimersByTimeAsync(0);
    const second = readPage();
    await vi.advanceTimersByTimeAsync(6_999);
    expect(nsf.requests).toHaveLength(1);
    await vi.runAllTimersAsync();
    expect(await Promise.all([first.page, second.page])).toMatchObject([
      { total: 950 },
      { total: 950 },
    ]);
    expect(first.opened).toEqual([0, 7_000]);
    expect(second.opened).toEqual([7_000]);
  });
});

describe('the time of the call', () => {
  it.each<[string, Respond]>([
    ['before the headers', neverAnswer],
    ['inside the body', stallMidBody],
  ])('is all a page gets when it stalls %s', async (_case, respond) => {
    nsf.answerAll(AWARDS, respond);
    const { elapsedMs, outcome } = await settle(() => readPage().page);
    expect(outcome).toMatchObject({
      error: { code: JsonRpcErrorCode.Timeout, data: { reason: 'nsf_timeout' } },
      ok: false,
    });
    expect(elapsedMs).toBe(50_000);
    expect(nsf.requests).toHaveLength(1);
  });

  it('includes the wait, so a page that starts late is aborted at 50 s all the same', async () => {
    nsf.answer(AWARDS, after(38_000, awards), neverAnswer, neverAnswer, neverAnswer);
    const others = [1, 2, 3].map(() => readPage().page.catch(() => 'ended'));
    const late = readPage();
    const { elapsedMs, outcome } = await settle(() => late.page);
    await Promise.all(others);
    expect(late.opened).toEqual([38_000]);
    expect(outcome).toMatchObject({ error: { data: { reason: 'nsf_timeout' } }, ok: false });
    expect(elapsedMs).toBe(50_000);
  });
});

describe('a failure', () => {
  it.each<[string, Respond, number]>([
    ['nsf_unavailable', () => webPage(503), 2],
    ['nsf_unavailable', () => new Response('', { status: 403 }), 1],
    [
      'nsf_rate_limited',
      () => new Response('', { headers: { 'retry-after': '120' }, status: 429 }),
      1,
    ],
    ['nsf_rejected_request', () => notification('AwardAPI-004', 'Invalid value.'), 1],
    ['nsf_format_changed', () => new Response('{'), 1],
  ])('is thrown as %s', async (reason, respond, requests) => {
    nsf.answerAll(AWARDS, respond);
    const { outcome } = await settle(() => readPage().page);
    expect(outcome).toMatchObject({ error: { data: { reason } }, ok: false });
    expect(nsf.requests).toHaveLength(requests);
  });
});

describe('a caller who leaves', () => {
  it('ends a page that is under way', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 2_000);
    const { elapsedMs, outcome } = await settle(
      () => readPage({ ctx: createMockContext({ signal: controller.signal }) }).page,
    );
    expect(outcome.ok).toBe(false);
    expect(elapsedMs).toBe(2_000);
  });

  it('ends a page that waits, before it takes a range', async () => {
    const held = await holdConnections();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 2_000);
    const waiting = readPage({ ctx: createMockContext({ signal: controller.signal }) });
    const { elapsedMs, outcome } = await settle(() => waiting.page);
    await Promise.all(held);
    expect(outcome.ok).toBe(false);
    expect(elapsedMs).toBe(2_000);
    expect(waiting.opened).toEqual([]);
    expect(nsf.requests).toHaveLength(3);
  });
});
