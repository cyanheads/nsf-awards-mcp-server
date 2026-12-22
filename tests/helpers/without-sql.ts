/**
 * @fileoverview The tests of `nsf_analyze_funding` where SQL tables are off, shared by the files that
 * turn them off in different ways.
 * @module tests/helpers/without-sql
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { beforeEach, describe, expect, it } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { initCohortTables } from '@/services/cohort/cohort-tables.js';
import { type AnalysisInput, figuresOf, nsfSends, rawAwards, worth } from './analysis.js';
import { rawAward, rawFellow } from './award-rows.js';
import { useFakeNsf } from './fake-nsf.js';
import { analyzeWithSql, call, datasetOf, readFailure, useSqlTables } from './sql-tables.js';
import { unescapeMarkdown } from './tool-results.js';

/** @param because Why SQL is off, as the server words it. */
export function testWithoutSql(because: string): void {
  const nsf = useFakeNsf();
  const sql = useSqlTables();
  // What `setup()` does when the gate is closed.
  beforeEach(() => initCohortTables(undefined));

  const FILTERS = { aln: '47.050' };
  const OFF = `SQL tables are off because ${because}; use top and top_offset for more rows.`;
  /** $638,000 of two awards and one that can't be read. */
  const AWARDS = [
    rawAward({ id: '2400001' }),
    rawFellow({ id: '2400002' }),
    rawAward({ fundsObligatedAmt: 'pending', id: '2400003' }),
  ];
  const manyAwardees = rawAwards(12, (index) => ({
    ...worth(1_000),
    ueiNumber: `ABCDEFGHJK${10 + index}`,
  }));

  describe(`an analysis, where ${because},`, () => {
    it('has the same totals and breakdowns as with SQL, and says why there are no tables', async () => {
      nsfSends(nsf, AWARDS);
      const { output, text } = await analyzeWithSql(FILTERS);
      expect(output).toMatchObject({
        awards_totaled: 2,
        by_obligation_year: [
          { award_count: 2, fiscal_year: 2024, obligated: 438_000 },
          { award_count: 1, fiscal_year: 2025, obligated: 200_000 },
        ],
        complete: true,
        obligated_total: 638_000,
        unreadable_awards: ['2400003'],
      });
      expect(output).not.toHaveProperty('dataset');
      expect(output.notice).toContain(OFF);
      expect(unescapeMarkdown(text)).toContain(OFF);

      await sql.restart({});
      const { output: withSql } = await analyzeWithSql(FILTERS);
      expect(datasetOf(withSql)).toBeDefined();
      const { dataset: _dataset, ...figures } = figuresOf(withSql);
      expect(figuresOf(output)).toEqual(figures);
    });

    it('refuses canvas_id before NSF is asked for anything, with or without a cursor', async () => {
      nsfSends(nsf, manyAwardees);
      const { cursor } = (await analyzeWithSql(FILTERS)).output;
      const sent = nsf.requests.length;
      const recovery = 'Call again without canvas_id; totals and breakdowns do not need one.';
      for (const rest of [FILTERS, { cursor }]) {
        const input = { ...rest, canvas_id: 'AbCdEfGh-_' };
        const { error, text } = readFailure(await call(analyzeFundingTool, input));
        expect(error).toMatchObject({
          code: JsonRpcErrorCode.ServiceUnavailable,
          data: { reason: 'canvas_unavailable', recovery: { hint: recovery }, retryable: false },
          message: `There is no canvas because ${because}.`,
        });
        expect(unescapeMarkdown(text)).toContain(error.message);
        expect(text).toContain(recovery);
        expect(text).not.toMatch(/dataframe/i);
      }
      expect(nsf.requests).toHaveLength(sent);
      // As the recovery says.
      const { output } = await analyzeWithSql({ cursor, top_offset: 10 });
      expect(output.by_awardee?.rows).toHaveLength(2);
    });

    it('names no dataframe tool in any result', async () => {
      const paced = nsfSends(nsf, manyAwardees);
      const show = async (input: AnalysisInput) => {
        const { output, text } = await analyzeWithSql(input);
        expect(JSON.stringify(output) + text).not.toMatch(/dataframe/i);
        return output;
      };
      const first = await show({ ...FILTERS, top: 1_000 });
      expect(first.notice).toContain('was reduced to 500');
      const { cursor } = await show({ ...FILTERS, award_date_from: '2020-01-01' });
      expect((await show({ cursor, top_offset: 10 })).notice).toContain(OFF);
      await show({ performance_district: 'WA07' });
      paced.awards = [];
      // Without an award there would be no tables anyway, so nothing is said of them.
      expect((await show(FILTERS)).notice).not.toContain('SQL');
      Object.assign(paced, { awards: rawAwards(560), msPerRow: 250 });
      expect((await show(FILTERS)).complete).toBe(false);
    });
  });
}
