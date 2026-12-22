/**
 * @fileoverview Tests for `nsf_dataframe_drop` on a real DuckDB canvas.
 * @module tests/tools/dataframe-drop.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeEach, describe, expect, it } from 'vitest';
import { dataframeDropTool } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { nsfSends } from '../helpers/analysis.js';
import { rawAward } from '../helpers/award-rows.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';
import {
  analyzeWithSql,
  type CallContext,
  call,
  datasetOf,
  describeCanvas,
  read,
  readFailure,
  refusal,
  rowsOf,
  useSqlTables,
} from '../helpers/sql-tables.js';
import { unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();
const sql = useSqlTables();

async function stage() {
  nsfSends(nsf, [rawAward()]);
  return datasetOf((await analyzeWithSql({ aln: '47.050' })).output);
}

async function drop(canvasId: string, tableName: string) {
  const input = { canvas_id: canvasId, table_name: tableName };
  return read(dataframeDropTool, await call(dataframeDropTool, input));
}

const tableNames = async (canvasId: string) =>
  (await describeCanvas(canvasId)).output.tables.map(({ name }) => name).toSorted();

describe('a table', () => {
  it('is dropped, and the other one stays with its record', async () => {
    const { awards_table: awards, canvas_id, obligations_table: obligations } = await stage();
    const { output, text } = await drop(canvas_id, awards);
    expect(output).toEqual({ dropped: true, table_name: awards });
    expect(unescapeMarkdown(text)).toBe(`**${awards}** was dropped.`);

    const { tables } = (await describeCanvas(canvas_id)).output;
    expect(tables).toMatchObject([
      { cohort: { filters: { aln: '47.050' } }, name: obligations, row_count: 2 },
    ]);
    const { error } = await refusal(canvas_id, `SELECT * FROM ${awards}`);
    expect(error.data.reason).toBe('missing_table');
    expect(await rowsOf(canvas_id, `SELECT SUM(amount) AS total FROM ${obligations}`)).toEqual([
      { total: 500_000 },
    ]);
  });

  it('is found in any letter case, as in SQL, and with space around it', async () => {
    const { awards_table: awards, canvas_id, obligations_table: obligations } = await stage();
    const { output } = await drop(canvas_id, `  ${awards.toUpperCase()}\n`);
    expect(output).toEqual({ dropped: true, table_name: awards });
    expect(await tableNames(canvas_id)).toEqual([obligations]);
  });

  it('can be dropped once', async () => {
    const { awards_table: awards, canvas_id } = await stage();
    await drop(canvas_id, awards);
    const { output, text } = await drop(canvas_id, awards);
    expect(output).toEqual({ dropped: false, table_name: awards });
    expect(unescapeMarkdown(text)).toBe(
      `**${awards}** is not on this canvas, so nothing was dropped.`,
    );
  });

  it.each([
    'awards_zzzzzz',
    'awards',
    'select',
    'awards; drop table obligations',
    '"quoted"',
    'main.awards',
    '../awards',
    '*',
    '__proto__',
  ])('called %j was never there, so nothing is dropped', async (name) => {
    const { awards_table: awards, canvas_id, obligations_table: obligations } = await stage();
    const { output, text } = await drop(canvas_id, name);
    expect(output).toEqual({ dropped: false, table_name: name });
    expect(unescapeMarkdown(text)).toContain(`${name}** is not on this canvas`);
    expect(await tableNames(canvas_id)).toEqual([awards, obligations]);
  });

  it('of another canvas is not dropped', async () => {
    const [first, second] = [await stage(), await stage()];
    const { output } = await drop(first.canvas_id, second.awards_table);
    expect(output.dropped).toBe(false);
    expect(await tableNames(second.canvas_id)).toHaveLength(2);
  });

  it.each(['', '   '])('needs a name, which %j is not', async (name) => {
    const { canvas_id } = await stage();
    const result = await call(dataframeDropTool, { canvas_id, table_name: name });
    expect(readFailure(result).error).toMatchObject({
      code: JsonRpcErrorCode.InvalidParams,
      message: expect.stringContaining('table_name'),
    });
  });
});

describe('a canvas that is gone', () => {
  it.each<[string, () => Promise<string>, CallContext]>([
    ['was never there', async () => 'AbCdEfGh-_', {}],
    ['belongs to another tenant', async () => (await stage()).canvas_id, { tenantId: 'other-lab' }],
  ])('%s, so nothing needs dropping', async (_case, canvas, context) => {
    const input = { canvas_id: await canvas(), table_name: 'awards_k3f9x2' };
    const { error, text } = readFailure(await call(dataframeDropTool, input, context));
    const recovery = 'Nothing needs dropping: that canvas and its tables are already gone.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'canvas_not_found', recovery: { hint: recovery } },
      message: 'This canvas is unknown or has expired.',
    });
    expect(text).toContain(error.message);
    expect(text).toContain(recovery);
  });
});

describe('contract', () => {
  let canvasId = '';
  beforeEach(async () => {
    canvasId = (await sql.canvas.acquire(undefined, createMockContext())).canvasId;
  });
  /** The suite takes its inputs before a canvas exists, so its handler gets the real one. */
  const definition: typeof dataframeDropTool = {
    ...dataframeDropTool,
    handler: (input, ctx) =>
      dataframeDropTool.handler(
        input.canvas_id === 'AbCdEfGh-_' ? input : { ...input, canvas_id: canvasId },
        ctx,
      ),
  };
  toolContractSuite(definition, {
    errors: [
      {
        code: JsonRpcErrorCode.NotFound,
        input: { canvas_id: 'AbCdEfGh-_', table_name: 'awards_k3f9x2' },
        name: 'reports a canvas that is gone',
        reason: 'canvas_not_found',
      },
    ],
    success: [
      {
        expected: { dropped: false },
        input: { canvas_id: '0123456789', table_name: 'awards_k3f9x2' },
        name: 'reports a table that is not there',
      },
    ],
  });
});
