/**
 * @fileoverview Tests for `nsf_dataframe_describe` on a real DuckDB canvas: the tables, their
 * columns, and the set of awards behind each.
 * @module tests/tools/dataframe-describe.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dataframeDescribeTool } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { type AnalysisInput, nsfSends } from '../helpers/analysis.js';
import { rawAward } from '../helpers/award-rows.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';
import {
  analyzeWithSql,
  type CallContext,
  call,
  datasetOf,
  describeCanvas,
  readFailure,
  useSqlTables,
} from '../helpers/sql-tables.js';
import { leavesOf, unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();
const sql = useSqlTables();

const HOUR = 3_600_000;

/** Two awards that count, for $500,001,234.50 in four lines, and one that can't be read. */
const AWARDS = [
  rawAward({ id: '2400001' }),
  rawAward({
    fundsObligated: ['FY 2024 = $500,000,000.00', 'FY 2025 = -$498,765.50'],
    fundsObligatedAmt: '500000000',
    id: '2400002',
  }),
  rawAward({ fundsObligatedAmt: 'pending', id: '2400003' }),
];

async function stage(input: AnalysisInput = { aln: '47.050' }) {
  nsfSends(nsf, AWARDS);
  return datasetOf((await analyzeWithSql(input)).output);
}

const emptyCanvas = async () => (await sql.canvas.acquire(undefined, createMockContext())).canvasId;

describe('a canvas', () => {
  it('is listed with both tables of a set and what they were made from', async () => {
    const dataset = await stage({ aln: '47.050', awardee_states: ['Washington', 'or'] });
    vi.setSystemTime(Date.now() + HOUR);
    const { output } = await describeCanvas(dataset.canvas_id);
    const cohort = {
      awards_read: 3,
      cohort_total: 3,
      filters: { aln: '47.050', awardee_states: ['WA', 'OR'], status: 'any' },
      obligated_total: 500_001_234.5,
      read_at: '2026-12-01T12:00:00.000Z',
    };
    expect(output).toEqual({
      canvas_id: dataset.canvas_id,
      // A day from this look, not from the staging.
      expires_at: '2026-12-02T13:00:00.000Z',
      tables: [
        { cohort, columns: expect.any(Array), name: dataset.awards_table, row_count: 2 },
        {
          cohort,
          columns: [
            { name: 'award_id', type: 'VARCHAR' },
            { name: 'fiscal_year', type: 'INTEGER' },
            { name: 'amount', type: 'DOUBLE' },
          ],
          name: dataset.obligations_table,
          row_count: 4,
        },
      ],
    });
    expect(output.tables[0]?.columns).toHaveLength(33);
    expect(output.tables[0]?.columns).toEqual(
      expect.arrayContaining([
        { name: 'id', type: 'VARCHAR' },
        { name: 'pi_id', type: 'VARCHAR' },
        { name: 'awardee_parent_uei', type: 'VARCHAR' },
        { name: 'performance_country', type: 'VARCHAR' },
        { name: 'award_date', type: 'DATE' },
        { name: 'award_fiscal_year', type: 'INTEGER' },
        { name: 'terminated', type: 'BOOLEAN' },
        { name: 'obligated_amount', type: 'DOUBLE' },
      ]),
    );
  });

  it('shows every value in content[] too, table by table', async () => {
    const dataset = await stage({
      aln: '47.050',
      awardee_name: 'Reef_*State* | University',
      awardee_parent_uei: 'abcdefghjkl2',
      performance_country: 'de',
    });
    const { output, text } = await describeCanvas(dataset.canvas_id);
    for (const table of output.tables) {
      expect(table.cohort?.filters.awardee_parent_uei).toBe('ABCDEFGHJKL2');
      expect(table.cohort?.filters.performance_country).toBe('Germany');
    }
    const plain = unescapeMarkdown(text);
    for (const { path, value } of leavesOf(output)) {
      const shown = path.endsWith('obligated_total') ? '$500,001,234.50' : String(value);
      expect(plain, path).toContain(shown);
    }
    expect(text).toContain(`\`${dataset.canvas_id}\``);
    expect(plain).toContain('**Tables:** 2');
    const [, awards = '', obligations = ''] = plain.split('### ');
    expect(awards).toContain(`${dataset.awards_table}\n\n**Rows:** 2`);
    expect(awards).toContain('| award_date | DATE |');
    expect(obligations).toContain(`${dataset.obligations_table}\n\n**Rows:** 4`);
    expect(obligations.split('\n').slice(-5)).toEqual([
      '| Column | Type |',
      '| :-- | :-- |',
      '| award_id | VARCHAR |',
      '| fiscal_year | INTEGER |',
      '| amount | DOUBLE |',
    ]);
    // Text of the caller can't act as Markdown.
    expect(text).not.toMatch(/(?<!\\)\*State/);
  });

  it('tells the sets of a comparison apart', async () => {
    const first = await stage({ division: '06040000' });
    const second = await stage({ canvas_id: first.canvas_id, division: '06030000' });
    const { tables } = (await describeCanvas(first.canvas_id)).output;
    const divisions = tables.map(({ cohort, name }) => [name, cohort?.filters.division]);
    expect(new Map(divisions as [string, string][])).toEqual(
      new Map([
        [first.awards_table, '06040000'],
        [first.obligations_table, '06040000'],
        [second.awards_table, '06030000'],
        [second.obligations_table, '06030000'],
      ]),
    );
  });

  it('is listed without its sets when their record is lost', async () => {
    const dataset = await stage();
    sql.forgetState();
    const { output, text } = await describeCanvas(dataset.canvas_id);
    expect(output.tables.map(({ row_count }) => row_count)).toEqual([2, 4]);
    for (const table of output.tables) expect(table).not.toHaveProperty('cohort');
    expect(text).not.toMatch(/Filters applied|Matching awards|undefined/);
  });

  it('without a table is an empty list', async () => {
    const canvasId = await emptyCanvas();
    const { output, text } = await describeCanvas(canvasId);
    expect(output).toEqual({
      canvas_id: canvasId,
      expires_at: '2026-12-02T12:00:00.000Z',
      tables: [],
    });
    expect(text).toContain('**Tables:** 0');
  });
});

describe('a canvas that is gone', () => {
  async function expectNotFound(canvasId: string, context?: CallContext) {
    const result = await call(dataframeDescribeTool, { canvas_id: canvasId }, context);
    const { error, text } = readFailure(result);
    const recovery = 'Call nsf_analyze_funding to stage awards, then use the canvas_id it returns.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'canvas_not_found', recovery: { hint: recovery } },
      message: 'This canvas is unknown or has expired.',
    });
    expect(text).toContain(error.message);
    expect(text).toContain(recovery);
  }

  it('was never there, or is one of another tenant', async () => {
    await expectNotFound('AbCdEfGh-_');
    await expectNotFound(await emptyCanvas(), { tenantId: 'other-lab' });
  });

  it('was last used a day ago', async () => {
    const { canvas_id } = await stage();
    vi.setSystemTime(Date.now() + 23 * HOUR);
    await describeCanvas(canvas_id);
    vi.setSystemTime(Date.now() + 23 * HOUR);
    await describeCanvas(canvas_id);
    vi.setSystemTime(Date.now() + 24 * HOUR);
    await expectNotFound(canvas_id);
  });

  it.each(['', 'awards_k3f9x2', 'AbCdEfGh-_x'])('can not have the id %j', async (canvasId) => {
    const { error } = readFailure(await call(dataframeDescribeTool, { canvas_id: canvasId }));
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.InvalidParams,
      message: expect.stringContaining('canvas_id'),
    });
  });
});

describe('contract', () => {
  let canvasId = '';
  beforeEach(async () => {
    canvasId = (await stage()).canvas_id;
  });
  /** The suite takes its inputs before a canvas exists, so its handler gets the real one. */
  const definition: typeof dataframeDescribeTool = {
    ...dataframeDescribeTool,
    handler: (input, ctx) =>
      dataframeDescribeTool.handler(
        input.canvas_id === 'AbCdEfGh-_' ? input : { canvas_id: canvasId },
        ctx,
      ),
  };
  toolContractSuite(definition, {
    errors: [
      {
        code: JsonRpcErrorCode.NotFound,
        input: { canvas_id: 'AbCdEfGh-_' },
        name: 'reports a canvas that is gone',
        reason: 'canvas_not_found',
      },
    ],
    success: [{ input: { canvas_id: '0123456789' }, name: 'lists the tables of a set' }],
  });
});
