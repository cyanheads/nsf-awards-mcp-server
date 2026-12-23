/**
 * @fileoverview Property tests for `nsf_analyze_funding`: hostile input is survived, and the pages
 * of its lists hold every group once and add up to the total.
 * @module tests/fuzz/analyze-funding.fuzz.test
 */

import { fuzzTool } from '@cyanheads/mcp-ts-core/testing/fuzz';
import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import {
  type AnalysisOutput,
  nsfSends,
  rawAwards,
  readAnalysis,
  startAnalysis,
} from '../helpers/analysis.js';
import { knownAwards } from '../helpers/cohort-rows.js';
import { ORGANIZATIONS, useFakeNsf } from '../helpers/fake-nsf.js';

const SEED = 20_261_222;
const nsf = useFakeNsf();

// Each call is awaited by itself, so the fake clock has to move on its own.
beforeEach(() => {
  vi.setTimerTickMode('nextTimerAsync');
  nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));
});

const analyze = async (input: Parameters<typeof startAnalysis>[0]): Promise<AnalysisOutput> =>
  readAnalysis(await startAnalysis(input)).output;

describe('nsf_analyze_funding', () => {
  it('survives generated and hostile input', async () => {
    nsfSends(nsf, rawAwards(12));
    const report = await fuzzTool(analyzeFundingTool, {
      numAdversarial: 60,
      numRuns: 60,
      seed: SEED,
    });
    expect(report.crashes).toEqual([]);
    expect(report.leaks).toEqual([]);
    expect(report.prototypePollution).toBe(false);
  });

  const cents = (dollars: number | undefined) => Math.round((dollars ?? 0) * 100);

  it('pages every group of one fiscal year once, and its money adds up', async () => {
    const paced = nsfSends(nsf, [], { isDated: true });
    let paid = 0;
    await fc.assert(
      fc.asyncProperty(
        knownAwards({ maxLength: 40, minLength: 1 }),
        fc.integer({ max: 6, min: 1 }),
        fc.integer({ max: 2027, min: 2017 }),
        async (awards, top, year) => {
          fc.pre(awards.filter((award) => award.cents === undefined).length <= awards.length / 2);
          paced.awards = awards.map(({ raw }) => raw);
          const wholeLife = await analyze({ aln: '47.050' });
          const row = wholeLife.by_obligation_year?.find(({ fiscal_year }) => fiscal_year === year);
          const total = cents(row?.obligated);

          const pages = [await analyze({ aln: '47.050', fiscal_year: year, top })];
          for (let last = pages[0]; last?.next_top_offset !== undefined; last = pages.at(-1))
            pages.push(
              await analyze({ cursor: last.cursor, top, top_offset: last.next_top_offset }),
            );

          for (const page of pages) {
            expect(cents(page.obligated_total)).toBe(total);
            expect(page.awards_totaled).toBe(row?.award_count ?? 0);
            expect(page.fiscal_year).toBe(year);
          }
          for (const list of ['by_awardee', 'by_division', 'by_program', 'by_state'] as const) {
            const rows = pages.flatMap((page) => page[list]?.rows ?? []);
            expect(rows, list).toHaveLength(pages[0]?.[list]?.group_count ?? -1);
            expect(
              rows.reduce((sum, { obligated }) => sum + cents(obligated), 0),
              list,
            ).toBe(total);
          }
          if (total !== 0) paid += 1;
        },
      ),
      { numRuns: 20, seed: SEED },
    );
    expect(paid).toBeGreaterThan(5);
  });

  it('pages every group of every list once, and the money adds up', async () => {
    const paced = nsfSends(nsf, []);
    await fc.assert(
      fc.asyncProperty(
        knownAwards({ maxLength: 40, minLength: 1 }),
        fc.integer({ max: 6, min: 1 }),
        async (awards, top) => {
          fc.pre(awards.filter((award) => award.cents === undefined).length <= awards.length / 2);
          paced.awards = awards.map(({ raw }) => raw);
          const total = awards.reduce((sum, award) => sum + (award.cents ?? 0), 0);

          const pages = [await analyze({ aln: '47.050', top })];
          for (let last = pages[0]; last?.next_top_offset !== undefined; last = pages.at(-1))
            pages.push(
              await analyze({ cursor: last.cursor, top, top_offset: last.next_top_offset }),
            );

          for (const page of pages) expect(cents(page.obligated_total)).toBe(total);
          for (const list of ['by_awardee', 'by_division', 'by_program', 'by_state'] as const) {
            const rows = pages.flatMap((page) => page[list]?.rows ?? []);
            expect(rows, list).toHaveLength(pages[0]?.[list]?.group_count ?? -1);
            expect(new Set(rows.map(({ key }) => key)).size, list).toBe(rows.length);
            expect(
              rows.reduce((sum, { obligated }) => sum + cents(obligated), 0),
              list,
            ).toBe(total);
          }
          const [first] = pages;
          const byYear = first?.by_obligation_year?.reduce(
            (sum, { obligated }) => sum + cents(obligated),
            0,
          );
          expect((byYear ?? 0) + cents(first?.unallocated_amount)).toBe(total);
        },
      ),
      { numRuns: 12, seed: SEED },
    );
  });
});
