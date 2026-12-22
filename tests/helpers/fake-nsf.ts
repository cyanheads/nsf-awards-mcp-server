/**
 * @fileoverview Stands in for `https://api.nsf.gov/services` under fake timers, so retries, pacing,
 * and time budgets run on a clock the test controls.
 * @module tests/helpers/fake-nsf
 */

import { createFetchMock, type FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, vi } from 'vitest';
import { disposeNsfServices, initNsfServices } from '@/services/nsf/nsf-services.js';

const ORIGIN = 'https://api.nsf.gov';

/** Routes of the NSF services, without their common `/services` prefix. */
export const AWARDS = '/v1/awards.json';
export const REFINE = '/v2/refine';
export const ORGANIZATIONS = '/v2/orgNames';

interface FakeNsf {
  /** Queues one answer for `route`. The next request to it gets the oldest queued answer. */
  answer(route: string, ...responders: FetchMockResponder[]): void;
  /** Answers every request to `route` that no queued answer is waiting for. */
  answerAll(route: string, responder: FetchMockResponder): void;
  /** Every request so far, in order. */
  readonly requests: Request[];
}

/** Installs the fake, a fake clock, and fresh NSF services around each test of the calling file. */
export function useFakeNsf(): FakeNsf {
  const http = createFetchMock();
  const matches = (route: string) => (request: Request) => {
    const { origin, pathname } = new URL(request.url);
    return origin === ORIGIN && pathname === `/services${route}`;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 12) });
    http.reset();
    http.install();
    initNsfServices();
  });
  afterEach(() => {
    disposeNsfServices();
    http.restore();
    vi.useRealTimers();
  });

  return {
    answer(route, ...responders) {
      for (const respond of responders)
        http.route({ match: matches(route), method: 'GET', once: true, respond });
    },
    answerAll(route, respond) {
      http.route({ match: matches(route), method: 'GET', respond });
    },
    get requests() {
      return http.calls.map(({ request }) => request);
    },
  };
}

/** The query of a request, decoded, in the order it was sent. */
export function queryOf(request: Request | undefined): Record<string, string> {
  return Object.fromEntries(new URL(request?.url ?? '').searchParams);
}

/** An answer that never comes. It fails as `fetch` does when the request is aborted. */
export function neverAnswer(request: Request): Promise<Response> {
  return new Promise((_resolve, reject) => {
    request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
  });
}

/** Headers and the start of a body whose rest never comes. */
export function stallMidBody(request: Request): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"response":{"award":['));
      request.signal.addEventListener('abort', () => controller.error(request.signal.reason), {
        once: true,
      });
    },
  });
  return new Response(body, { headers: { 'content-type': 'application/json' } });
}

/** A web page where data was expected, as NSF serves during maintenance. */
export function webPage(status = 200, text = 'Scheduled maintenance'): Response {
  return new Response(`<!DOCTYPE html><html><body>${text}</body></html>`, {
    headers: { 'content-type': 'text/html' },
    status,
  });
}

/** An error as NSF reports one: HTTP 200 with a notification and no awards. */
export function notification(notificationCode: string, notificationMessage: string): Response {
  return Response.json({
    response: { serviceNotification: [{ notificationCode, notificationMessage }] },
  });
}

interface Settled<T> {
  /** Milliseconds on the fake clock from the start of the call to its end. */
  elapsedMs: number;
  outcome: { ok: true; value: T } | { ok: false; error: unknown };
}

/** Runs a call to its end, moving the fake clock past every wait in it. */
export async function settle<T>(run: () => Promise<T> | T): Promise<Settled<T>> {
  const startedAt = Date.now();
  let settled: Settled<T> | undefined;
  const finish = (outcome: Settled<T>['outcome']) => {
    settled = { elapsedMs: Date.now() - startedAt, outcome };
  };
  void (async () => run())().then(
    (value) => finish({ ok: true, value }),
    (error: unknown) => finish({ ok: false, error }),
  );
  await vi.runAllTimersAsync();
  if (!settled) throw new Error('The call is still waiting although no timer is left.');
  return settled;
}

/** The value of a call that succeeds. */
export async function succeed<T>(run: () => Promise<T> | T): Promise<T> {
  const { outcome } = await settle(run);
  if (outcome.ok) return outcome.value;
  throw outcome.error;
}

/** The error of a call that fails. */
export async function failure(run: () => unknown): Promise<unknown> {
  const { outcome } = await settle(run);
  if (!outcome.ok) return outcome.error;
  throw new Error(`Expected a failure, got ${JSON.stringify(outcome.value)}`);
}
