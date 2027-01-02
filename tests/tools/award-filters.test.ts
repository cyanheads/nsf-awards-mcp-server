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
import { queriesTo } from '../helpers/sent-queries.js';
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

    it('quotes internal-apostrophe investigator names and notifies on program_officer apostrophe across both surfaces', async () => {
      nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
      const result = await succeed(() =>
        runToolContract(tool, {
          person_first_name: 'D’Amário',
          person_last_name: 'O’Brien',
          program_officer: 'O’Hara, Ana',
        }),
      );
      expect(queriesTo(nsf, AWARDS)[0]).toMatchObject({
        'pi.pi_frst_name': '"D\'Amário D\'Amario DAmário DAmario"',
        'pi.pi_last_name': '"O\'Brien OBrien"',
        poName: '"Ana O\'Hara"',
      });
      const officerNotice =
        'program_officer was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.';
      expect(result.structuredContent).toMatchObject({
        applied_filters: {
          person_first_name: "D'Amário",
          person_last_name: "O'Brien",
          program_officer: "Ana O'Hara",
        },
        notice: expect.stringContaining(officerNotice),
      });
      const plain = unescapeMarkdown(textOf(result));
      expect(plain).toContain("person_last_name O'Brien");
      expect(plain).toContain("person_first_name D'Amário");
      expect(plain).toContain("program_officer Ana O'Hara");
      expect(plain).toContain(officerNotice);
    });

    it('emits period notice only for non-initial investigator names, not initials or program_officer', async () => {
      nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
      const result = await succeed(() =>
        runToolContract(tool, {
          person_first_name: 'J.',
          person_last_name: 'St. John',
          program_officer: 'Eric C. Itsweire',
        }),
      );
      const periodNotice =
        'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without periods, so repeat the call without them.';
      expect(result.structuredContent).toMatchObject({
        notice: expect.stringContaining(periodNotice),
      });
      const plain = unescapeMarkdown(textOf(result));
      expect(plain).toContain(periodNotice);
      expect(plain).not.toContain('person_first_name was searched');
      expect(plain).not.toContain('program_officer was searched');
    });

    it('maps official institution names and keeps performance_site as typed with alternate notice on both surfaces', async () => {
      nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
      const result = await succeed(() =>
        runToolContract(tool, {
          awardee_name: 'The City College of New York',
          performance_site: 'University at Albany',
        }),
      );
      expect(queriesTo(nsf, AWARDS)[0]).toMatchObject({
        awardeeName: '"CUNY City College"',
        perfLocation: '"University at Albany"',
      });
      const altNotice =
        'NSF also records this institution as SUNY at Albany; repeat the call with that name as performance_site to check.';
      expect(result.structuredContent).toMatchObject({
        applied_filters: {
          awardee_name: 'CUNY City College',
          performance_site: 'University at Albany',
        },
        notice: expect.stringContaining(altNotice),
      });
      const plain = unescapeMarkdown(textOf(result));
      expect(plain).toContain('awardee_name CUNY City College');
      expect(plain).toContain('performance_site University at Albany');
      expect(plain).toContain(altNotice);
    });

    it('maps Virginia Tech with the &/and notice on both surfaces', async () => {
      nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
      const result = await succeed(() => runToolContract(tool, { awardee_name: 'Virginia Tech' }));
      expect(queriesTo(nsf, AWARDS)[0]).toMatchObject({
        awardeeName: '"Virginia Polytechnic Institute and State University"',
      });
      const ampersandNotice =
        'NSF records some names with & and others with and; repeat the call with the other form for the rest.';
      expect(result.structuredContent).toMatchObject({
        applied_filters: {
          awardee_name: 'Virginia Polytechnic Institute and State University',
        },
        notice: expect.stringContaining(ampersandNotice),
      });
      expect(unescapeMarkdown(textOf(result))).toContain(ampersandNotice);
    });

    it.each([
      [
        '47.080',
        'Inactive. NSF files its old awards under current listings, so aln finds none; USAspending keeps this number.',
      ],
      [
        '47.082',
        'Inactive. NSF files its old awards under current listings, so aln finds none; USAspending keeps this number. For Recovery Act awards, send 6890 in programs.',
      ],
    ])(
      'appends the retired-ALN hint for %s on both surfaces when nothing matches',
      async (aln, hint) => {
        nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
        const result = await succeed(() => runToolContract(tool, { aln }));
        expect(result.structuredContent).toMatchObject({
          applied_filters: { aln },
          notice: `No awards match. ${hint}`,
        });
        expect(unescapeMarkdown(textOf(result))).toContain(`No awards match. ${hint}`);
      },
    );

    it('normalizes multi-code performance_country and hints when paired with performance_state on empty results', async () => {
      nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
      const result = await succeed(() =>
        runToolContract(tool, { performance_country: 'de', performance_state: 'WA' }),
      );
      expect(queriesTo(nsf, AWARDS)[0]).toMatchObject({
        perfCountryCode: 'GM,GE,BZ',
        perfStateCode: 'WA',
      });
      const hint =
        'performance_state holds US states and territories only, and an award must match performance_country too; send one of them.';
      expect(result.structuredContent).toMatchObject({
        applied_filters: { performance_country: 'Germany', performance_state: 'WA' },
        notice: `No awards match. ${hint}`,
      });
      const plain = unescapeMarkdown(textOf(result));
      expect(plain).toContain('performance_country Germany');
      expect(plain).toContain(hint);
    });

    it.each([
      [
        'Puerto Rico',
        'NSF files US territories as states, so send one in performance_state, not in performance_country.',
      ],
      [
        'AU',
        "performance_country is a code for Austria in NSF's list and for Australia in ISO 3166. Send the name of the country you mean.",
      ],
    ])(
      'refuses %s in performance_country before any request on both surfaces',
      async (performance_country, expectedMessage) => {
        const result = await succeed(() => runToolContract(tool, { performance_country }));
        expect(nsf.requests).toHaveLength(0);
        const { error, text } = errorOf(result);
        expect(error.data.reason).toBe('invalid_filter');
        expect(error.message).toBe(expectedMessage);
        expect(unescapeMarkdown(text)).toContain(expectedMessage);
      },
    );
  });
}
