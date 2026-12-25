/**
 * @fileoverview Property tests for `nsf_get_awards`: hostile input is survived, and every number
 * asked for is accounted for.
 * @module tests/fuzz/get-awards.fuzz.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { fuzzTool } from '@cyanheads/mcp-ts-core/testing/fuzz';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { getAwardsTool } from '@/mcp-server/tools/definitions/get-awards.tool.js';
import { awardsBody, rawAward } from '../helpers/award-rows.js';
import { AWARDS, queryOf, useFakeNsf } from '../helpers/fake-nsf.js';
import { rawPublication } from '../helpers/publication-rows.js';

const SEED = 20_261_222;
const nsf = useFakeNsf();

/** NSF holds the even numbers. */
const isHeld = (number: string) => Number(number) % 2 === 0;

function answerWithPagesOf(pageSize: number): void {
  nsf.answerAll(AWARDS, (request) => {
    const rows = (queryOf(request).id ?? '')
      .split(',')
      .filter(isHeld)
      .map((id) => rawAward({ id }));
    return Response.json(awardsBody(rows.slice(0, pageSize), rows.length));
  });
}

interface Output {
  awards: { id: string }[];
  deferred_ids: string[];
  not_found: { id: string; reason: string }[];
}

describe('nsf_get_awards', () => {
  it('survives generated and hostile input', async () => {
    answerWithPagesOf(75);
    const report = await fuzzTool(getAwardsTool, { numAdversarial: 60, numRuns: 60, seed: SEED });
    expect(report.crashes).toEqual([]);
    expect(report.leaks).toEqual([]);
    expect(report.prototypePollution).toBe(false);
  });

  it.each([75, 25])(
    'accounts for every number once when NSF sends pages of %i',
    async (pageSize) => {
      answerWithPagesOf(pageSize);
      const number = fc.integer({ max: 2_500_200, min: 2_500_000 }).map(String);
      const form = fc.constantFrom(
        (id: string) => id,
        (id: string) => `DMR-${id}`,
        (id: string) => `NSF ${id}`,
        (id: string) => `NSF Award No. DMR\u2013${id}`,
        (id: string) => `(CNS/IIS #${id})`,
        (id: string) => `BSF-${id}`,
        (id: string) => `OPP${id}`,
        (id: string) => `EAR${id.slice(0, 2)}-${id.slice(2)}`,
        (id: string) => `ASST_NON_${id}_049`,
        (id: string) => `https://www.nsf.gov/awardsearch/show-award/?AWD_ID=${id}`,
        (id: string) => `https://api.nsf.gov/services/v1/awards/${id}.json`,
      );
      const separator = fc.constantFrom(', ', ' ', '; ', '\n', ' and ', ' & ', ' / ', ',');
      const asked = fc
        .record({
          parts: fc.array(fc.record({ form, number }), { maxLength: 4, minLength: 1 }),
          separator,
        })
        .map(({ parts, separator }) => ({
          id: parts.map(({ form, number }) => form(number)).join(separator),
          numbers: parts.map((part) => part.number),
        }));
      const junk = fc.constantFrom(
        'coral',
        '12',
        '123456789',
        '__proto__',
        'constructor',
        '<b>2500000</b>',
        'BK2500000',
        '2500000-2500002',
        '2500000, coral',
        '2500000, 500002',
      );

      await fc.assert(
        fc.asyncProperty(
          fc.array(asked, { maxLength: 60, minLength: 1 }),
          fc.uniqueArray(junk),
          async (valid, malformed) => {
            const ids = [...valid.map(({ id }) => id), ...malformed];
            const result = await runToolContract(getAwardsTool, { ids });
            const { awards, deferred_ids, not_found } =
              result.structuredContent as unknown as Output;

            const unknown = not_found.filter(({ reason }) => reason === 'no_such_award');
            const accounted = [
              ...awards.map(({ id }) => id),
              ...unknown.map(({ id }) => id),
              ...deferred_ids,
            ];
            expect(accounted.toSorted()).toEqual(
              [...new Set(valid.flatMap((v) => v.numbers))].toSorted(),
            );
            expect(awards.map(({ id }) => id).every(isHeld)).toBe(true);
            expect(unknown.map(({ id }) => id).some(isHeld)).toBe(false);
            expect(
              not_found
                .filter(({ reason }) => reason === 'not_an_award_number')
                .map(({ id }) => id)
                .toSorted(),
            ).toEqual(malformed.toSorted());
          },
        ),
        { numRuns: 60, seed: SEED },
      );
    },
  );

  it('slices publications consistently across counts, offsets, and limits without gaps or repeats', async () => {
    let currentTotal = 0;
    nsf.answerAll(AWARDS, () => {
      const jrnl = Array.from({ length: currentTotal }, (_, i) =>
        rawPublication({ artTitl: `Paper ${i}`, parPblcId: String(10_500_000 + i) }),
      );
      return Response.json(awardsBody([rawAward({ id: '2500000', jrnl })]));
    });

    await fc.assert(
      fc.asyncProperty(
        fc.integer({ max: 320, min: 0 }),
        fc.integer({ max: 350, min: 0 }),
        fc.integer({ max: 350, min: 1 }),
        async (total, offset, limit) => {
          currentTotal = total;
          const effectiveLimit = Math.min(limit, 250);
          const result = await runToolContract(getAwardsTool, {
            ids: ['2500000'],
            include: ['publications'],
            publications_limit: limit,
            publications_offset: offset,
          });
          expect(result.isError).toBeFalsy();
          const structured = result.structuredContent as unknown as {
            awards: {
              publication_count: number;
              publications: { title?: string }[];
              publications_next_offset?: number;
            }[];
          };
          const [award] = structured.awards;
          expect(award?.publication_count).toBe(total);
          const expectedCount = offset >= total ? 0 : Math.min(effectiveLimit, total - offset);
          expect(award?.publications).toHaveLength(expectedCount);
          if (expectedCount > 0) {
            expect(award?.publications[0]?.title).toBe(`Paper ${offset}`);
            expect(award?.publications.at(-1)?.title).toBe(`Paper ${offset + expectedCount - 1}`);
          }
          const expectedNext =
            offset + effectiveLimit < total ? offset + effectiveLimit : undefined;
          expect(award?.publications_next_offset).toBe(expectedNext);
        },
      ),
      { numRuns: 60, seed: SEED },
    );

    // Walking publications_next_offset from 0 reconstructs the full list with no gaps or repeats.
    currentTotal = 310;
    const seen: string[] = [];
    let offset: number | undefined = 0;
    while (offset !== undefined) {
      const currentOffset: number = offset;
      const page = await runToolContract(getAwardsTool, {
        ids: ['2500000'],
        include: ['publications'],
        publications_limit: 90,
        publications_offset: currentOffset,
      });
      expect(page.isError).toBeFalsy();
      const body = page.structuredContent as unknown as {
        awards: { publications: { title?: string }[]; publications_next_offset?: number }[];
      };
      const [award] = body.awards;
      seen.push(...(award?.publications.map((p) => p.title ?? '') ?? []));
      offset = award?.publications_next_offset;
    }
    expect(seen).toEqual(Array.from({ length: 310 }, (_, i) => `Paper ${i}`));
  });
});
