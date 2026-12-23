/**
 * @fileoverview Property tests for `nsf_search_awards`: hostile input is survived, no page crosses
 * NSF's 10,000th match, and a name can't break out of the quotes around it.
 * @module tests/fuzz/search-awards.fuzz.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { fuzzTool } from '@cyanheads/mcp-ts-core/testing/fuzz';
import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { nsfHolds } from '../helpers/award-matches.js';
import { countsBody } from '../helpers/category-counts.js';
import { AWARDS, ORGANIZATIONS, REFINE, useFakeNsf } from '../helpers/fake-nsf.js';
import { queriesTo } from '../helpers/sent-queries.js';

const SEED = 20_261_222;
const nsf = useFakeNsf();
beforeEach(() => {
  nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));
});

/** What the search route was asked since the last look. */
function newQueries(): () => Record<string, string>[] {
  let seen = 0;
  return () => {
    const queries = queriesTo(nsf, AWARDS).slice(seen);
    seen += queries.length;
    return queries;
  };
}

interface Output {
  awards: { id: string }[];
  next_offset?: number;
  total: number;
}

describe('nsf_search_awards', () => {
  it('survives generated and hostile input', async () => {
    // A generated program name has no answer here, so its lookup fails after a retry.
    vi.setTimerTickMode('nextTimerAsync');
    nsfHolds(nsf, 3);
    nsf.answerAll(REFINE, () => Response.json(countsBody({ sizes: [['3', 3]] })));
    const report = await fuzzTool(searchAwardsTool, {
      numAdversarial: 40,
      numRuns: 40,
      seed: SEED,
    });
    expect(report.crashes).toEqual([]);
    expect(report.leaks).toEqual([]);
    expect(report.prototypePollution).toBe(false);
  });

  it('asks for no match past the 10,000th and says where to go on', async () => {
    const position = fc.oneof(
      fc.nat({ max: 60 }),
      fc.integer({ max: 10_050, min: 9_950 }),
      fc.nat({ max: 40_000 }),
    );
    const count = fc.integer({ max: 30, min: 1 });
    const held = nsfHolds(nsf, 0);
    nsf.answerAll(REFINE, () => Response.json(countsBody({ sizes: [['3', held.total]] })));
    const queries = newQueries();

    await fc.assert(
      fc.asyncProperty(position, position, count, count, async (total, offset, limit, pageSize) => {
        Object.assign(held, { pageSize, total });
        const result = await runToolContract(searchAwardsTool, { limit, offset });
        const { awards, next_offset, ...output } = result.structuredContent as unknown as Output;

        for (const query of queries())
          expect(Number(query.offset) + Number(query.rpp)).toBeLessThanOrEqual(10_000);
        expect(output.total).toBe(total);
        const reachable = Math.min(total, 10_000);
        expect(awards).toHaveLength(Math.max(0, Math.min(limit, pageSize, reachable - offset)));
        const end = offset + awards.length;
        expect(next_offset).toBe(end < reachable ? end : undefined);
      }),
      { numRuns: 60, seed: SEED },
    );
  });

  it('keeps any name inside its own quotes, and a surname in at most two spellings', async () => {
    nsfHolds(nsf, 0);
    const queries = newQueries();
    const name = fc.string({
      maxLength: 30,
      unit: fc.constantFrom('a', 'É', '7', '₂', 'ﬁ', '™', '’', ' ', '"', '“', '&', ',', '\\'),
    });
    for (const [input, parameter] of [
      ['awardee_name', 'awardeeName'],
      ['performance_site', 'perfLocation'],
    ] as const)
      await fc.assert(
        fc.asyncProperty(name, async (value) => {
          const result = await runToolContract(searchAwardsTool, { [input]: value });
          if (result.isError) {
            expect(queries()).toEqual([]);
            expect(value).not.toMatch(/[aÉ7₂ﬁ]/);
            return;
          }
          const quoted = value.trim() !== '' && {
            [parameter]: expect.stringMatching(/^"[^"“”]+"$/),
          };
          expect(queries()).toEqual([{ ...quoted, offset: '0', rpp: '25' }]);
        }),
        { numRuns: 60, seed: SEED },
      );
    await fc.assert(
      fc.asyncProperty(name, async (person_last_name) => {
        const result = await runToolContract(searchAwardsTool, { person_last_name });
        if (result.isError || person_last_name.trim() === '') return void queries();
        const [{ 'pi.pi_last_name': sent } = {}] = queries();
        expect(sent).toMatch(/^(?:"[aEfÉi]+(?: [aEfi]+)?"|[^"“”’]+)$/);
      }),
      { numRuns: 60, seed: SEED },
    );
  });
});
