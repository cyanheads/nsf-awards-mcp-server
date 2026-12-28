/**
 * @fileoverview Award filters shared by search and analysis, across both result surfaces.
 * @module tests/tools/award-filters.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { awardsBody } from '../helpers/award-rows.js';
import { AWARDS, succeed, useFakeNsf } from '../helpers/fake-nsf.js';
import { nsfFindsPrograms } from '../helpers/program-lists.js';
import { errorOf, textOf, unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();

for (const tool of [searchAwardsTool, analyzeFundingTool]) {
  describe(tool.name, () => {
    for (const field of ['awardee_uei', 'awardee_parent_uei']) {
      it.each(['ABCDEF1234ß', 'ABCDEFGHIJKı', '“fn2ycſ2yauw3”'])(
        `rejects %s before case folding ${field} or looking up programs`,
        async (id) => {
          const result = await succeed(() =>
            runToolContract(tool, { [field]: id, programs: ['ocean'] }),
          );
          expect(nsf.requests).toHaveLength(0);
          const { error, text } = errorOf(result);
          expect(error.data.reason).toBe('invalid_filter');
          expect(error.message).toContain(field);
          expect(unescapeMarkdown(text)).toContain(error.message);
        },
      );
    }

    it('checks the parent UEI before a lookup without echoing it', async () => {
      const result = await succeed(() =>
        runToolContract(tool, { awardee_parent_uei: 'ZYX-NOTVALID', programs: ['ocean'] }),
      );
      expect(nsf.requests).toHaveLength(0);
      const { error, text } = errorOf(result);
      expect(error.data.reason).toBe('invalid_filter');
      expect(error.message).toContain('awardee_parent_uei takes 12 letters or digits');
      expect(unescapeMarkdown(text)).toContain(error.message);
      expect(JSON.stringify(result)).not.toContain('ZYX-NOTVALID');
    });

    it('explains how to find a recorded parent when the intersection is empty', async () => {
      nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
      const result = await succeed(() =>
        runToolContract(tool, {
          awardee_parent_uei: ' “x5nkd2nff2v3” ',
          awardee_uei: '"fn2ycs2yauw3"',
        }),
      );
      expect(result.structuredContent).toMatchObject({
        applied_filters: { awardee_uei: 'FN2YCS2YAUW3', awardee_parent_uei: 'X5NKD2NFF2V3' },
        notice: expect.stringContaining('awardee.parent_uei'),
      });
      const plain = unescapeMarkdown(textOf(result));
      expect(plain).toContain('awardee.parent_uei');
      expect(plain).toContain('awardee_parent_uei X5NKD2NFF2V3');
      expect(plain).toContain('awardee_uei FN2YCS2YAUW3');
    });

    it('keeps the apostrophes in a pair of pasted names alongside a Boolean query', async () => {
      nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
      const result = await succeed(() =>
        runToolContract(tool, {
          awardee_name: 'The Tohono O’odham Community College',
          performance_site: 'Xiʻan Jiaotong University',
          query: 'ice and ... and (snow OR hail)?',
        }),
      );
      const expected = {
        awardee_name: "Tohono O'odham Community College",
        performance_site: "Xi'an Jiaotong University",
        query: 'ice AND snow OR ice AND hail',
      };
      expect(result.structuredContent).toMatchObject({ applied_filters: expected });
      for (const value of Object.values(expected))
        expect(unescapeMarkdown(textOf(result))).toContain(value);
    });

    it.each(['ice AND ... OR snow', 'ice NOT and snow'])(
      'refuses %s before any lookup',
      async (query) => {
        const result = await succeed(() =>
          runToolContract(tool, { division: 'MMS', programs: ['ocean'], query }),
        );
        expect(nsf.requests).toHaveLength(0);
        const { error, text } = errorOf(result);
        expect(error.data.reason).toBe('unsupported_query');
        expect(error.message).toContain('missing a word');
        expect(error.data.recovery?.hint).toContain('query_syntax');
        const plain = unescapeMarkdown(text);
        expect(plain).toContain(error.message);
        expect(plain).toContain('query_syntax');
      },
    );

    it('lists every program and the last initiative in order', async () => {
      const candidates = [
        ...Array.from({ length: 250 }, (_, index) => ({
          code: String(500_000 + index),
          kind: 'program',
          name: `Ocean Research ${index}`,
        })),
        { code: '9274', kind: 'initiative', name: 'Ocean Engineering & Technology' },
      ];
      nsfFindsPrograms(
        nsf,
        'ocean',
        candidates.toReversed().map(({ code, name }) => [code, name]),
      );
      const result = await succeed(() => runToolContract(tool, { programs: ['LTER', 'ocean'] }));
      const { error, text } = errorOf(result);
      expect(error.data).toMatchObject({ candidates, reason: 'ambiguous_program' });
      const all = candidates.map(({ code, kind, name }) => `${code} ${name} (${kind})`).join(', ');
      expect(error.message).toBe(`Entry 2 of programs fits 251 codes: ${all}.`);
      expect(unescapeMarkdown(text)).toContain(error.message);
      expect(error.data.recovery?.hint).toContain('code');
    });
  });
}
