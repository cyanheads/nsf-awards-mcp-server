/**
 * @fileoverview Property tests for the SQL tables: the dataframe tools survive hostile input, and
 * the tables of any set of awards add up to its totals.
 * @module tests/fuzz/dataframe-tools.fuzz.test
 */

import { fuzzTool } from '@cyanheads/mcp-ts-core/testing/fuzz';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dataframeDescribeTool } from '@/mcp-server/tools/definitions/dataframe-describe.tool.js';
import { dataframeDropTool } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { nsfSends } from '../helpers/analysis.js';
import { knownAwards } from '../helpers/cohort-rows.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';
import {
  analyzeWithSql,
  cents,
  datasetOf,
  rowsOf,
  untilSettled,
  useSqlTables,
} from '../helpers/sql-tables.js';

const SEED = 20_261_222;
const nsf = useFakeNsf();
useSqlTables();

describe('hostile input', () => {
  it.each([dataframeDescribeTool, dataframeQueryTool, dataframeDropTool])(
    'is survived by $name',
    async (tool) => {
      const report = await untilSettled(
        fuzzTool(tool, { numAdversarial: 40, numRuns: 40, seed: SEED }),
      );
      expect(report.crashes).toEqual([]);
      expect(report.leaks).toEqual([]);
      expect(report.prototypePollution).toBe(false);
    },
  );
});

it('the tables of any set hold its totals, award by award and year by year', async () => {
  const paced = nsfSends(nsf, []);
  let canvasId: string | undefined;
  await fc.assert(
    fc.asyncProperty(knownAwards({ maxLength: 40, minLength: 1 }), async (awards) => {
      const known = awards.filter((award) => award.cents !== undefined);
      fc.pre(known.length > 0 && known.length >= awards.length / 2);
      paced.awards = awards.map(({ raw }) => raw);
      // All on one canvas, since making one is what takes time.
      const { output } = await analyzeWithSql({ aln: '47.050', canvas_id: canvasId });
      const { awards_table, canvas_id, obligations_table } = datasetOf(output);
      canvasId = canvas_id;

      const rows = await rowsOf(
        canvas_id,
        `SELECT id, coalesce(obligated_amount, 0) AS amount FROM ${awards_table} ORDER BY id`,
      );
      expect(rows.map(({ amount, id }) => [id, cents(amount)])).toEqual(
        known.map((award) => [award.raw.id, award.cents]),
      );
      const years = await rowsOf(
        canvas_id,
        `SELECT fiscal_year, SUM(amount) AS amount, COUNT(*) AS n FROM ${obligations_table} GROUP BY 1 ORDER BY 1`,
      );
      expect(years.reduce((sum, { amount }) => sum + cents(amount), 0)).toBe(
        known.reduce((sum, { splitCents }) => sum + splitCents, 0),
      );
      expect(years.map((year) => [year.fiscal_year, cents(year.amount), Number(year.n)])).toEqual(
        output.by_obligation_year?.map((year) => [
          year.fiscal_year,
          cents(year.obligated),
          year.award_count,
        ]),
      );
    }),
    { numRuns: 12, seed: SEED },
  );
});
