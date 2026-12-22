/**
 * @fileoverview Turns SQL tables on over a real DuckDB canvas, and calls the tools that use them as
 * a server would: calls share one `ctx.state`, and each is followed to its end although DuckDB works
 * on threads of its own, which a fake clock doesn't move.
 * @module tests/helpers/sql-tables
 */

import type { AnyToolDefinition, Context, z } from '@cyanheads/mcp-ts-core';
import { createCanvasService, type DataCanvas } from '@cyanheads/mcp-ts-core/canvas';
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import {
  createInMemoryStorage,
  type MockContextOptions,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { dataframeDescribeTool } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { initCohortTables } from '@/services/cohort/cohort-tables.js';
import { type AnalysisInput, type AnalysisOutput, readAnalysis } from './analysis.js';
import { type ToolResult, textOf } from './tool-results.js';

/** Taken before a test can replace it with a fake one. */
const realImmediate = globalThis.setImmediate;

/** Lets what other threads have finished reach this one. */
export const turn = () => new Promise<void>((resolve) => realImmediate(resolve));

export type CallContext = Omit<MockContextOptions, 'errors'>;
type Dataset = NonNullable<AnalysisOutput['dataset']>;

/** Settings of the framework's canvas, by environment variable. */
type CanvasSettings = Partial<
  Record<
    'CANVAS_ABSOLUTE_CAP_MS' | 'CANVAS_MAX_CANVASES_PER_TENANT' | 'CANVAS_TTL_MS',
    number | string
  >
>;

/** What `ctx.state` holds for every call of one test. */
let storage = createInMemoryStorage();

interface SqlTables {
  /** The framework's canvas under the tables. */
  readonly canvas: DataCanvas;
  /** Forgets what `ctx.state` holds. */
  forgetState(): void;
  /** Starts over with an empty canvas and other settings. */
  restart(settings: CanvasSettings): Promise<void>;
}

const service = { operation: 'test', requestId: 'test', timestamp: '2026-12-01T12:00:00.000Z' };

/**
 * Turns SQL on around each test of the calling file. A canvas keeps the clock it was made with, so
 * a file with a fake one installs that first.
 */
export function useSqlTables(): SqlTables {
  let canvas: DataCanvas | undefined;
  const current = () => {
    if (!canvas) throw new Error('SQL tables are on only while a test runs.');
    return canvas;
  };
  const start = (settings: CanvasSettings = {}) => {
    // The sweeper is an interval, which would keep a fake clock running for ever.
    const environment = Object.entries({ CANVAS_SWEEPER_INTERVAL_MS: 0, ...settings }).map(
      ([name, value]) => [name, String(value)],
    );
    canvas = createCanvasService(
      parseConfig({ CANVAS_PROVIDER_TYPE: 'duckdb', ...Object.fromEntries(environment) }),
    );
    initCohortTables(canvas);
  };
  const stop = async () => {
    initCohortTables(undefined);
    await canvas?.shutdown(service);
    canvas = undefined;
  };

  // Loads DuckDB before the first test, so that no test's time limit has to cover it.
  beforeAll(async () => {
    start();
    await current().acquire(undefined, { ...service, tenantId: 'default' });
    await stop();
  });
  beforeEach(() => {
    storage = createInMemoryStorage();
    start();
  });
  afterEach(stop);

  return {
    get canvas() {
      return current();
    },
    forgetState() {
      storage = createInMemoryStorage();
    },
    async restart(settings) {
      await stop();
      start(settings);
    },
  };
}

/** Follows work to its end. A fake clock jumps from timer to timer and stands still without one. */
export async function untilSettled<T>(work: Promise<T>): Promise<T> {
  let isSettled = false;
  const settle = () => {
    isSettled = true;
  };
  work.then(settle, settle);
  while (!isSettled) {
    if (vi.isFakeTimers() && vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
    await turn();
  }
  return work;
}

/** Starts one call of a tool. {@link untilSettled} takes it to its end. */
export function startCall<T extends AnyToolDefinition>(
  definition: T,
  input: z.input<T['input']>,
  context: CallContext = {},
): Promise<ToolResult> {
  const shared = storage;
  // Only what the tables use. Anything else would silently read a store of this one call.
  const stateOf = (ctx: Context): Pick<Context['state'], 'getMany' | 'set'> => ({
    async getMany(keys) {
      ctx.signal.throwIfAborted();
      return await shared.getMany(keys, ctx);
    },
    async set(key, value, options) {
      ctx.signal.throwIfAborted();
      await shared.set(key, value, ctx, options);
    },
  });
  const handler: T['handler'] = (parsed, ctx) =>
    definition.handler(parsed, Object.assign(ctx, { state: stateOf(ctx) }));
  // From its descriptors, since a spread would drop the ones that are not enumerable.
  const lent: T = Object.defineProperties(Object.create(null), {
    ...Object.getOwnPropertyDescriptors(definition),
    handler: { enumerable: true, value: handler },
  });
  return runToolContract(lent, input, { context });
}

/** One call from start to end. */
export const call = <T extends AnyToolDefinition>(
  definition: T,
  input: z.input<T['input']>,
  context?: CallContext,
): Promise<ToolResult> => untilSettled(startCall(definition, input, context));

/** Both surfaces of a call that worked. */
export function read<T extends AnyToolDefinition>(
  _definition: T,
  result: ToolResult,
): { output: z.output<T['output']> & { notice?: string }; text: string } {
  expect(result.isError, textOf(result)).toBeFalsy();
  // A client gets JSON, which has no key for an undefined value.
  return { output: JSON.parse(JSON.stringify(result.structuredContent)), text: textOf(result) };
}

interface ToolError {
  code: number;
  data: Record<string, unknown> & { reason?: string; recovery?: { hint: string } };
  message: string;
}

/** Both surfaces of a call that failed. */
export function readFailure(result: ToolResult): { error: ToolError; text: string } {
  expect(result.isError, textOf(result)).toBe(true);
  const { error } = result.structuredContent as { error: ToolError };
  return { error, text: textOf(result) };
}

/** An analysis from start to end. */
export async function analyzeWithSql(input: AnalysisInput, context?: CallContext) {
  return readAnalysis(await call(analyzeFundingTool, input, context));
}

/** The tables of a result that must have some. */
export function datasetOf({ dataset, notice }: AnalysisOutput): Dataset {
  if (!dataset) throw new Error(`The analysis has no tables: ${notice}`);
  return dataset;
}

export async function describeCanvas(canvasId: string, context?: CallContext) {
  const result = await call(dataframeDescribeTool, { canvas_id: canvasId }, context);
  return read(dataframeDescribeTool, result);
}

/** Runs SQL that works. */
export async function query(
  canvasId: string,
  sql: string,
  page: { limit?: number; offset?: number } = {},
) {
  const result = await call(dataframeQueryTool, { canvas_id: canvasId, sql, ...page });
  return read(dataframeQueryTool, result);
}

/** Runs SQL that is refused. */
export async function refusal(canvasId: string, sql: string) {
  return readFailure(await call(dataframeQueryTool, { canvas_id: canvasId, sql }));
}

/** Up to 1,000 rows of a query. */
export async function rowsOf(canvasId: string, sql: string): Promise<Record<string, unknown>[]> {
  return (await query(canvasId, sql, { limit: 1_000 })).output.rows;
}

/** A canvas with a table `numbers`, whose one column `n` holds 0 up to 11,999. */
export async function numbersCanvas({ canvas }: SqlTables): Promise<string> {
  const instance = await canvas.acquire(undefined, { ...service, tenantId: 'default' });
  const rows = Array.from({ length: 12_000 }, (_, n) => ({ n }));
  await instance.registerTable('numbers', rows, { schema: [{ name: 'n', type: 'INTEGER' }] });
  return instance.canvasId;
}

/** `count` rows of that table, 0 and up. */
export const numbers = (count: number) => `SELECT n FROM numbers WHERE n < ${count} ORDER BY n`;

/** Dollars as a whole number of cents, since a sum of doubles can be off by a hair. */
export const cents = (dollars: unknown) => Math.round(Number(dollars) * 100);
