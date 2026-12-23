/**
 * @fileoverview Calls `nsf_analyze_funding` against a fake NSF that sends its awards at a set speed.
 * @module tests/helpers/analysis
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { type MockContextOptions, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import type { AppliedFilters } from '@/services/nsf/award-filters.js';
import { awardsBody, type RawAward, rawAward } from './award-rows.js';
import { AWARDS, queryOf, succeed, type useFakeNsf } from './fake-nsf.js';
import { errorOf, successOf, type ToolResult } from './tool-results.js';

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
export const readAnalysis = (result: ToolResult) => successOf<AnalysisOutput>(result);

/** One call that works, from start to end. */
export async function analyze(input: AnalysisInput, context?: CallContext) {
  return readAnalysis(await succeed(() => startAnalysis(input, context)));
}

/** One call that fails, from start to end. */
export async function analysisFailure(input: AnalysisInput, context?: CallContext) {
  const result = await succeed(() => startAnalysis(input, context));
  return { ...errorOf(result), result };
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
  /** How long a count takes. */
  countMs: number;
  /** Whether the dates in a query choose among the awards, as they do at NSF. */
  isDated: boolean;
  msPerRow: number;
  /** Answers a page of awards in another way. */
  respond?: ((offset: number) => Response | undefined) | undefined;
  /** NSF's count, where it isn't the number of awards. */
  total?: number | undefined;
}

/** NSF counts and serves this many matches of one query at most. */
const NSF_WALL = 10_000;

/** `10/01/2024` as 20241001, to compare it. */
const dayNumber = (usDate: string) =>
  Number(usDate.slice(6) + usDate.slice(0, 2) + usDate.slice(3, 5));

/** NSF's names for the first and the last day of a window, with the field each pair looks at. */
const DATE_FILTERS = [
  { field: 'date', from: 'dateStart', to: 'dateEnd' },
  { field: 'startDate', from: 'startDateStart', to: 'startDateEnd' },
  { field: 'expDate', from: 'expDateStart', to: 'expDateEnd' },
];

/**
 * The awards in every date window of a query. Both days of one belong to it, and so does an award
 * for which a test leaves out the date.
 */
function datedAsIn(awards: RawAward[], query: Record<string, string>): RawAward[] {
  const windows = DATE_FILTERS.flatMap(({ field, from, to }) => {
    const [first, last] = [query[from], query[to]];
    if (!first && !last) return [];
    return [
      {
        field,
        first: first ? dayNumber(first) : 0,
        last: last ? dayNumber(last) : Number.POSITIVE_INFINITY,
      },
    ];
  });
  return awards.filter(
    (award) =>
      (query.histAwd === undefined || query.histAwd === String(award.histAwd ?? 'false')) &&
      windows.every(({ field, first, last }) => {
        if (award[field] === undefined) return true;
        const day = dayNumber(String(award[field]));
        return day >= first && day <= last;
      }),
  );
}

/**
 * Makes every award match every search, unless `isDated` says otherwise. A count is answered after
 * `countMs`, a page after `msPerRow` for each of its rows.
 */
export function nsfSends(
  nsf: ReturnType<typeof useFakeNsf>,
  awards: RawAward[],
  options: Partial<Omit<PacedNsf, 'awards'>> = {},
): PacedNsf {
  const paced: PacedNsf = { awards, countMs: 0, isDated: false, msPerRow: 0, ...options };
  const wait = (ms: number, { signal }: Request) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
    });
  nsf.answerAll(AWARDS, async (request) => {
    const query = queryOf(request);
    const [offset, rpp] = [Number(query.offset), Number(query.rpp)];
    const matches = paced.isDated ? datedAsIn(paced.awards, query) : paced.awards;
    const total = Math.min(paced.total ?? matches.length, NSF_WALL);
    if (rpp === 0) {
      if (paced.countMs > 0) await wait(paced.countMs, request);
      return Response.json(awardsBody([], total));
    }
    if (offset + rpp > NSF_WALL) return Response.json(awardsBody([], 0));
    const other = paced.respond?.(offset);
    if (other) return other;
    const rows = matches.slice(offset, offset + rpp);
    await wait(rows.length * paced.msPerRow, request);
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

/**
 * As {@link rawAwards}, but with few fields, so that a test can read thousands. Two in five start in
 * 1990 and the others in 2010, which makes two windows of 10,000 awards or more.
 */
export function bareAwards(
  count: number,
  overrides: (index: number) => RawAward = () => ({}),
): RawAward[] {
  return Array.from({ length: count }, (_, index) => ({
    activeAwd: 'true',
    fundsObligated: ['FY 2025 = $500,000.00'],
    fundsObligatedAmt: '500000',
    id: String(2_400_000 + index),
    startDate: index % 5 < 2 ? '06/15/1990' : '06/15/2010',
    ueiNumber: 'ABCDEFGHJKL1',
    ...overrides(index),
  }));
}

/** Money with one line, all of it in fiscal year 2025. */
export const worth = (dollars: number): RawAward => ({
  fundsObligated: [`FY 2025 = $${dollars}`],
  fundsObligatedAmt: String(dollars),
});
