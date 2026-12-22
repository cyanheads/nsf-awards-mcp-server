/**
 * @fileoverview Runs the four tools of a funding analysis once, from its totals to a dropped table.
 * @module tests/smoke/funding-tables.smoke.test
 */

import { expect, it, vi } from 'vitest';
import { dataframeDropTool } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { nsfSends, rawAwards } from '../helpers/analysis.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';
import {
  analyzeWithSql,
  call,
  datasetOf,
  describeCanvas,
  query,
  read,
  useSqlTables,
} from '../helpers/sql-tables.js';

// As in a deployment with SQL, so that the tools are registered and described for it.
vi.hoisted(() => vi.stubEnv('CANVAS_PROVIDER_TYPE', 'duckdb'));

const nsf = useFakeNsf();
useSqlTables();

it('an analysis is totaled, described, queried, and dropped', async () => {
  nsfSends(nsf, rawAwards(3));
  const { output, text } = await analyzeWithSql({ aln: '47.050' });
  expect(output).toMatchObject({ awards_totaled: 3, complete: true, obligated_total: 1_500_000 });
  expect(text).toContain('1,500,000');

  const { awards_table, canvas_id } = datasetOf(output);
  expect((await describeCanvas(canvas_id)).text).toContain('obligated');
  const { output: answer } = await query(
    canvas_id,
    `SELECT count(*) AS awards, sum(obligated_amount) AS dollars FROM ${awards_table}`,
  );
  // A count is a 64-bit integer, which reaches the client as text.
  expect(answer.rows).toEqual([{ awards: '3', dollars: 1_500_000 }]);

  const dropped = await call(dataframeDropTool, { canvas_id, table_name: awards_table });
  expect(read(dataframeDropTool, dropped).output.dropped).toBe(true);
});
