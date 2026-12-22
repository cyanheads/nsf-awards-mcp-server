/**
 * @fileoverview Calls `nsf_analyze_funding` against a fake NSF that sends its awards at a set speed.
 * @module tests/helpers/analysis
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { type MockContextOptions, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import type { AppliedFilters } from '@/services/nsf/award-filters.js';
import { awardsBody, type RawAward, rawAward } from './award-rows.js';
import { AWARDS, queryOf, succeed, type useFakeNsf } from './fake-nsf.js';
import { type ToolResult, textOf } from './tool-results.js';

export type AnalysisInput = z.input<typeof analyzeFundingTool.input>;
export type AnalysisOutput = z.output<typeof analyzeFundingTool.output> & {
  applied_filters: AppliedFilters;
  notice?: string;
};

type CallContext = Omit<MockContextOptions, 'errors'>;

/** Starts one call. The fake clock has to move for it to end. */
export const startAnalysis = (input: AnalysisInput, context: CallContext = {}) =>
  runToolContract(analyzeFundingTool, input, { context });

/** Both surfaces of a call that worked. */
export function readAnalysis(result: ToolResult): { output: AnalysisOutput; text: string } {
  expect(result.isError, textOf(result)).toBeFalsy();
  // A client gets JSON, which has no key for an undefined value.
  return { output: JSON.parse(JSON.stringify(result.structuredContent)), text: textOf(result) };
}

/** One call that works, from start to end. */
export async function analyze(input: AnalysisInput, context?: CallContext) {
  return readAnalysis(await succeed(() => startAnalysis(input, context)));
}

/** One call that fails, from start to end. */
export async function analysisFailure(input: AnalysisInput, context?: CallContext) {
  const result = await succeed(() => startAnalysis(input, context));
  expect(result.isError, textOf(result)).toBe(true);
  const { error } = result.structuredContent as {
    error: { code: number; data: Record<string, unknown>; message: string };
  };
  return { error, result, text: textOf(result) };
}

/** Calls again with the cursor until every award has been read. Resolves to every result. */
export async function analyzeToEnd(input: AnalysisInput): Promise<AnalysisOutput[]> {
  const results = [(await analyze(input)).output];
  for (let last = results[0]; last && !last.complete; last = results.at(-1)) {
    if (results.length === 12) throw new Error('Still unfinished after 12 calls.');
    results.push((await analyze({ cursor: last.cursor })).output);
  }
  return results;
}

/** What an analysis found, without what depends on the calls it took. */
export function figuresOf({ cursor: _cursor, notice: _notice, ...figures }: AnalysisOutput) {
  return figures;
}

/** The awards at NSF and how it sends them. A test can change any field between two calls. */
export interface PacedNsf {
  awards: RawAward[];
  msPerRow: number;
  /** Answers a page of awards in another way. */
  respond?: ((offset: number) => Response | undefined) | undefined;
  /** NSF's count, where it isn't the number of awards. */
  total?: number | undefined;
}

/**
 * Makes every award match every search. A count is answered at once, a page after `msPerRow` for
 * each of its rows.
 */
export function nsfSends(
  nsf: ReturnType<typeof useFakeNsf>,
  awards: RawAward[],
  options: Partial<Omit<PacedNsf, 'awards'>> = {},
): PacedNsf {
  const paced: PacedNsf = { awards, msPerRow: 0, ...options };
  nsf.answerAll(AWARDS, async (request) => {
    const [offset, rpp] = [Number(queryOf(request).offset), Number(queryOf(request).rpp)];
    const total = paced.total ?? paced.awards.length;
    if (rpp === 0) return Response.json(awardsBody([], total));
    const other = paced.respond?.(offset);
    if (other) return other;
    const rows = paced.awards.slice(offset, offset + rpp);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, rows.length * paced.msPerRow);
      const abort = () => {
        clearTimeout(timer);
        reject(request.signal.reason);
      };
      request.signal.addEventListener('abort', abort, { once: true });
    });
    return Response.json(awardsBody(rows, total));
  });
  return paced;
}

/** `count` awards numbered from 2400000 up, half a million dollars each unless overridden. */
export function rawAwards(
  count: number,
  overrides: (index: number) => RawAward = () => ({}),
): RawAward[] {
  return Array.from({ length: count }, (_, index) =>
    rawAward({ id: String(2_400_000 + index), ...overrides(index) }),
  );
}

/** Money with one line, all of it in fiscal year 2025. */
export const worth = (dollars: number): RawAward => ({
  fundsObligated: [`FY 2025 = $${dollars}`],
  fundsObligatedAmt: String(dollars),
});
