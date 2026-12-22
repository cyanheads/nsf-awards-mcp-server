/**
 * @fileoverview Tests for how many `nsf_dataframe_query` calls use DuckDB at once, and what happens
 * to the others.
 * @module tests/tools/dataframe-query.turns.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { nsfSends } from '../helpers/analysis.js';
import { rawAward } from '../helpers/award-rows.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';
import {
  analyzeWithSql,
  type CallContext,
  datasetOf,
  readFailure,
  rowsOf,
  startCall,
  turn,
  untilSettled,
  useSqlTables,
} from '../helpers/sql-tables.js';
import { unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();
const sql = useSqlTables();

let canvasId = '';
beforeEach(async () => {
  canvasId = (await sql.canvas.acquire(undefined, createMockContext())).canvasId;
});
afterEach(() => {
  vi.restoreAllMocks();
});

const BUSY = 'This server is running as many queries as it can.';
const RECOVERY = 'Wait a few seconds, then send the same query again.';

/** Lets everything happen that can happen without anybody's help. */
async function settle() {
  for (let turns = 0; turns < 50; turns += 1) await turn();
}

/** Holds each statement of a call on the canvas until the test lets the call go. */
function holdCalls() {
  const provider = sql.canvas.getProvider();
  const run = provider.query.bind(provider);
  const gates = new Map<string, PromiseWithResolvers<void>>();
  const order: string[] = [];
  vi.spyOn(provider, 'query').mockImplementation(async (id, statement, ...rest) => {
    const name = /'?call (\d+)/.exec(statement)?.[1] ?? '?';
    let gate = gates.get(name);
    if (!gate) {
      gate = Promise.withResolvers<void>();
      gates.set(name, gate);
      order.push(name);
    }
    await gate.promise;
    return await run(id, statement, ...rest);
  });
  return {
    /** Calls that reached the canvas, in the order they did. */
    order,
    release: (name: number) => gates.get(String(name))?.resolve(),
  };
}

const start = (number: number, context?: CallContext) =>
  startCall(
    dataframeQueryTool,
    { canvas_id: canvasId, sql: `SELECT 'call ${number}' AS n` },
    context,
  );
const startMany = (count: number) => Array.from({ length: count }, (_, index) => start(index + 1));

/** Puts the time limits into the hands of the test, by their length. */
function holdTimeLimits() {
  const limits = new Map<number, AbortController[]>();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const limit = new AbortController();
    limits.set(ms, [...(limits.get(ms) ?? []), limit]);
    return limit.signal;
  });
  return (ms: number) => {
    for (const limit of limits.get(ms) ?? [])
      limit.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  };
}

it('two calls run at once, and the next ones in the order they came', async () => {
  const { order, release } = holdCalls();
  const calls = startMany(4);
  await settle();
  expect(order).toEqual(['1', '2']);
  release(2);
  expect((await untilSettled(calls[1]!)).isError).toBeFalsy();
  await settle();
  expect(order).toEqual(['1', '2', '3']);
  for (const number of [1, 3]) release(number);
  await untilSettled(calls[0]!);
  await settle();
  expect(order).toEqual(['1', '2', '3', '4']);
  release(4);
  for (const [index, call] of calls.entries())
    expect((await untilSettled(call)).structuredContent).toMatchObject({
      rows: [{ n: `call ${index + 1}` }],
    });
});

it('a call that finds eight waiting is refused at once, and can be sent again', async () => {
  const { order, release } = holdCalls();
  const calls = startMany(10);
  await settle();
  const { error, text } = readFailure(await untilSettled(start(11)));
  expect(error).toMatchObject({
    code: JsonRpcErrorCode.ServiceUnavailable,
    data: { reason: 'sql_busy', recovery: { hint: RECOVERY }, retryable: true },
    message: BUSY,
  });
  expect(unescapeMarkdown(text)).toContain(BUSY);
  expect(unescapeMarkdown(text)).toContain(RECOVERY);

  for (let number = 1; number <= 10; number += 1) {
    release(number);
    await untilSettled(calls[number - 1]!);
    await settle();
  }
  expect(order).toHaveLength(10);
  vi.restoreAllMocks();
  expect(await rowsOf(canvasId, 'SELECT 11 AS n')).toEqual([{ n: 11 }]);
});

it('a call that waited 20 seconds is refused, and those that run go on', async () => {
  const pass = holdTimeLimits();
  const { order, release } = holdCalls();
  const calls = startMany(3);
  await settle();
  pass(20_000);
  const { error } = readFailure(await untilSettled(calls[2]!));
  expect(error).toMatchObject({ data: { reason: 'sql_busy' }, message: BUSY });
  for (const number of [1, 2]) release(number);
  for (const call of calls.slice(0, 2)) expect((await untilSettled(call)).isError).toBeFalsy();
  expect(order).toEqual(['1', '2']);
});

it('a caller that leaves gives up its place', async () => {
  const { order, release } = holdCalls();
  const leaving = new AbortController();
  const calls = [start(1), start(2), start(3, { signal: leaving.signal }), start(4)];
  await settle();
  leaving.abort();
  const { error } = readFailure(await untilSettled(calls[2]!));
  expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
  for (const number of [1, 2]) release(number);
  await untilSettled(calls[0]!);
  await settle();
  expect(order).toEqual(['1', '2', '4']);
  release(4);
  expect((await untilSettled(calls[3]!)).isError).toBeFalsy();
});

it('a statement that goes on after its time is answered for, and keeps its turn', async () => {
  const pass = holdTimeLimits();
  const { order, release } = holdCalls();
  const calls = startMany(3);
  await settle();
  pass(30_000);
  for (const call of calls.slice(0, 2)) {
    const { error } = readFailure(await untilSettled(call));
    expect(error).toMatchObject({
      data: { reason: 'cancelled' },
      message: 'The query was still running after 30 seconds, so it was stopped.',
    });
  }
  await settle();
  // The engine is not done with either, so the third has to wait.
  expect(order).toEqual(['1', '2']);
  release(1);
  await settle();
  expect(order).toEqual(['1', '2', '3']);
  for (const number of [2, 3]) release(number);
  expect((await untilSettled(calls[2]!)).isError).toBeFalsy();
});

it('tables are staged while every turn is taken', async () => {
  const { release } = holdCalls();
  const calls = startMany(5);
  await settle();
  nsfSends(nsf, [rawAward()]);
  const { output } = await analyzeWithSql({ aln: '47.050' });
  expect(datasetOf(output).awards_table).toMatch(/^awards_/);
  for (let number = 1; number <= 5; number += 1) {
    release(number);
    await untilSettled(calls[number - 1]!);
    await settle();
  }
});
