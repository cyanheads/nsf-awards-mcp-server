/**
 * @fileoverview Tests for what the entry point starts the server with: which tools a client sees
 * with SQL tables on and off, and what `setup()` hands to the services.
 * @module tests/index.test
 */

import type { CreateAppOptions } from '@cyanheads/mcp-ts-core';
import { createCanvasService } from '@cyanheads/mcp-ts-core/canvas';
import { parseConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createWorkerHandler } from '@cyanheads/mcp-ts-core/worker';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Environment = Partial<
  Record<'CANVAS_PROVIDER_TYPE' | 'NSF_DATAFRAME_DROP_ENABLED' | 'NSF_CLAMP_LIMITS', string>
>;
type Setup = NonNullable<CreateAppOptions['setup']>;

interface ListedTool {
  annotations: Record<string, boolean>;
  inputSchema: { properties: Record<string, { description?: string }> };
  name: string;
}

const ALWAYS = [
  'nsf_search_awards',
  'nsf_get_awards',
  'nsf_analyze_funding',
  'nsf_list_reference',
].toSorted();
const SQL_TOOLS = ['nsf_dataframe_describe', 'nsf_dataframe_query'];

beforeEach(() => {
  vi.resetModules();
  // The listing below runs in the framework's other host, which writes these.
  for (const name of ['IS_SERVERLESS', 'MCP_LOG_LEVEL', 'MCP_TRANSPORT_TYPE'])
    vi.stubEnv(name, undefined);
  for (const name of ['CANVAS_PROVIDER_TYPE', 'NSF_CLAMP_LIMITS', 'NSF_DATAFRAME_DROP_ENABLED'])
    vi.stubEnv(name, undefined);
});
afterEach(async () => {
  const { initCohortTables } = await import('@/services/cohort/cohort-tables.js');
  const { disposeNsfServices } = await import('@/services/nsf/nsf-services.js');
  initCohortTables(undefined);
  disposeNsfServices();
  vi.doUnmock('@cyanheads/mcp-ts-core');
  vi.doUnmock('@duckdb/node-api');
  vi.unstubAllEnvs();
});

/** What the entry point asks the framework to start, without a transport being opened. */
async function startWith(environment: Environment): Promise<CreateAppOptions> {
  for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
  const started: CreateAppOptions[] = [];
  vi.doMock('@cyanheads/mcp-ts-core', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    createApp: async (options: CreateAppOptions) => {
      started.push(options);
    },
  }));
  await import('@/index.js');
  const [options] = started;
  if (!options || started.length > 1) throw new Error(`createApp() ran ${started.length} times.`);
  return options;
}

const breakDuckdb = () =>
  vi.doMock('@duckdb/node-api', () => {
    throw new Error('dlopen failed');
  });

/** The framework's own answer to `tools/list`, over the tools the entry point registers. */
async function listTools({ instructions, name, title, tools = [] }: CreateAppOptions) {
  // That host has no DuckDB and won't start when asked for it. The tools are settled by now.
  vi.stubEnv('CANVAS_PROVIDER_TYPE', undefined);
  const handler = createWorkerHandler({
    ...(instructions && { instructions }),
    ...(name && { name }),
    ...(title && { title }),
    tools,
  });
  const revision = '2026-07-28';
  const request = new Request('http://localhost/mcp', {
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method: 'tools/list',
      params: {
        _meta: {
          'io.modelcontextprotocol/clientCapabilities': {},
          'io.modelcontextprotocol/protocolVersion': revision,
        },
      },
    }),
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-method': 'tools/list',
      'mcp-protocol-version': revision,
    },
    method: 'POST',
  });
  const context = { passThroughOnException() {}, props: {}, waitUntil() {} };
  const response = await handler.fetch(request, { LOG_LEVEL: 'emerg' }, context as never);
  const body = (await response.json()) as { result: { tools: ListedTool[] } };
  return body.result.tools;
}

const namesOf = (tools: ListedTool[]) => tools.map(({ name }) => name).toSorted();

describe('a client', () => {
  it.each<[string, Environment, string[]]>([
    ['no variable', {}, []],
    ['CANVAS_PROVIDER_TYPE=none', { CANVAS_PROVIDER_TYPE: 'none' }, []],
    ['a provider that does not exist', { CANVAS_PROVIDER_TYPE: 'sqlite' }, []],
    ['dropping on and no canvas', { NSF_DATAFRAME_DROP_ENABLED: 'true' }, []],
    ['CANVAS_PROVIDER_TYPE=duckdb', { CANVAS_PROVIDER_TYPE: 'duckdb' }, SQL_TOOLS],
    [
      'a canvas and dropping on',
      { CANVAS_PROVIDER_TYPE: 'duckdb', NSF_DATAFRAME_DROP_ENABLED: 'true' },
      [...SQL_TOOLS, 'nsf_dataframe_drop'],
    ],
    [
      'a canvas and a value for dropping that does not parse',
      { CANVAS_PROVIDER_TYPE: 'duckdb', NSF_DATAFRAME_DROP_ENABLED: 'sometimes' },
      SQL_TOOLS,
    ],
  ])('sees the tools that work with %s', async (_case, environment, sqlTools) => {
    const tools = await listTools(await startWith(environment));
    expect(namesOf(tools)).toEqual([...ALWAYS, ...sqlTools].toSorted());
  });

  it('sees no dataframe tool where DuckDB does not load', async () => {
    breakDuckdb();
    const options = await startWith({
      CANVAS_PROVIDER_TYPE: 'duckdb',
      NSF_DATAFRAME_DROP_ENABLED: 'true',
    });
    expect(namesOf(await listTools(options))).toEqual(ALWAYS);
  });

  it('is told what each dataframe tool does to the data', async () => {
    const options = await startWith({
      CANVAS_PROVIDER_TYPE: 'duckdb',
      NSF_DATAFRAME_DROP_ENABLED: 'true',
    });
    const tools = await listTools(options);
    const annotationsOf = (name: string) => tools.find((tool) => tool.name === name)?.annotations;
    for (const name of SQL_TOOLS)
      expect(annotationsOf(name)).toEqual({
        idempotentHint: true,
        openWorldHint: false,
        readOnlyHint: true,
      });
    expect(annotationsOf('nsf_dataframe_drop')).toEqual({
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: false,
    });
  });
});

describe('without SQL', () => {
  /** The input that would name a canvas, as a client reads it. */
  const canvasInput = (tools: ListedTool[]) =>
    tools.find(({ name }) => name === 'nsf_analyze_funding')?.inputSchema.properties.canvas_id
      ?.description;

  it.each<[string, Environment, boolean]>([
    ['the variable is unset', {}, false],
    ['DuckDB does not load', { CANVAS_PROVIDER_TYPE: 'duckdb' }, true],
  ])('no text names a tool that is not there when %s', async (_case, environment, isBroken) => {
    if (isBroken) breakDuckdb();
    const options = await startWith(environment);
    const listed = await listTools(options);
    expect(canvasInput(listed)).toBe('Leave this out. This installation has no canvas.');

    // Errors are not in the listing, so they are read from the definitions.
    const names = new Set(namesOf(listed));
    const definitions = (options.tools ?? []).filter(({ name }) => names.has(name));
    expect(definitions).toHaveLength(4);
    const everything = [
      options.instructions,
      JSON.stringify(listed),
      ...definitions.map(({ errors }) => JSON.stringify(errors)),
    ].join('\n');
    // A description of an input, an output, a notice, and an error, so all four were searched.
    for (const text of [
      'Leave this out.',
      'SQL tables of the awards behind every figure.',
      'What to know about this result',
      'canvas_id was sent and this installation has no canvas.',
    ])
      expect(everything).toContain(text);
    expect(everything).not.toMatch(/dataframe/i);
  });

  it('is the only time canvas_id says to leave it out', async () => {
    const listed = await listTools(await startWith({ CANVAS_PROVIDER_TYPE: 'duckdb' }));
    expect(canvasInput(listed)).toBe(
      'Canvas from an earlier call, to stage this set beside that one for SQL.',
    );
  });
});

describe('setup()', () => {
  async function runSetup(options: CreateAppOptions) {
    const logger = { warning: vi.fn() };
    const canvas = createCanvasService(
      parseConfig({ CANVAS_PROVIDER_TYPE: 'duckdb', CANVAS_SWEEPER_INTERVAL_MS: '0' }),
    );
    await options.setup?.({ canvas, logger } as unknown as Parameters<Setup>[0]);
    const { findCohortTables } = await import('@/services/cohort/cohort-tables.js');
    return { isSqlOn: findCohortTables() !== undefined, warnings: logger.warning.mock.calls };
  }

  it('gives the canvas to the services when SQL is on', async () => {
    const options = await startWith({ CANVAS_PROVIDER_TYPE: 'duckdb' });
    expect(await runSetup(options)).toEqual({ isSqlOn: true, warnings: [] });
  });

  it('keeps it from them, with one warning that says why, when DuckDB does not load', async () => {
    breakDuckdb();
    const options = await startWith({ CANVAS_PROVIDER_TYPE: 'duckdb' });
    const { isSqlOn, warnings } = await runSetup(options);
    expect(isSqlOn).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.[0]).toBe('DuckDB could not be loaded, so SQL tables are off');
    // The test runner words the error of a module that fails to load.
    expect(warnings[0]?.[1]).toMatchObject({
      extra: { error: expect.stringMatching(/^Error: ./) },
    });
  });

  it('warns of nothing when nobody asked for SQL', async () => {
    const options = await startWith({});
    expect(await runSetup(options)).toEqual({ isSqlOn: false, warnings: [] });
  });

  it.each(['NSF_CLAMP_LIMITS', 'NSF_DATAFRAME_DROP_ENABLED'] as const)(
    'stops the server at a value of %s that does not parse',
    async (name) => {
      const options = await startWith({ [name]: 'sometimes' });
      await expect(runSetup(options)).rejects.toMatchObject({
        code: JsonRpcErrorCode.ConfigurationError,
        message: expect.stringContaining(name),
      });
    },
  );
});
