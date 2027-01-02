/**
 * @fileoverview Tests for turning program names, acronyms, and codes into the codes NSF searches by.
 * @module tests/services/nsf/programs.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { NsfCall } from '@/services/nsf/nsf-client.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import { ProgramDirectory, type ProgramResolution } from '@/services/nsf/programs.js';
import { awardsBody } from '../../helpers/award-rows.js';
import {
  AWARDS,
  neverAnswer,
  settle,
  succeed,
  useFakeNsf,
  webPage,
} from '../../helpers/fake-nsf.js';
import { lookupRoutes, nsfFindsPrograms, type RawProgram } from '../../helpers/program-lists.js';
import { queriesTo } from '../../helpers/sent-queries.js';

const HOUR_MS = 3_600_000;
const nsf = useFakeNsf();

function resolve(...entries: string[]): Promise<ProgramResolution> {
  const { client, programs } = getNsfServices();
  return succeed(() => programs.resolve(entries, client.startCall(createMockContext())));
}

async function resolved(...entries: string[]) {
  const resolution = await resolve(...entries);
  if (!resolution.ok) throw new Error(`Not resolved: ${resolution.message}`);
  const { hasRawCode, lookupCodes, notices, programs } = resolution;
  return { codes: programs.map(({ code }) => code), hasRawCode, lookupCodes, notices, programs };
}

async function refused(...entries: string[]) {
  const resolution = await resolve(...entries);
  if (resolution.ok) throw new Error(`Resolved to ${JSON.stringify(resolution.programs)}`);
  return resolution;
}

/** Paths asked for so far, without the prefix every route shares. */
const paths = () => nsf.requests.map(({ url }) => new URL(url).pathname.replace('/services', ''));

describe('a code', () => {
  it.each([
    ['127100', '127100', 'program', 'COMPUTATIONAL MATHEMATICS'],
    ['017y00', '017Y00', 'program', 'Polar Special Initiatives'],
    ['191y00', '191Y00', 'program', 'Racial Equity in STEM Ed'],
    ['1045', '1045', 'initiative', 'CAREER-Faculty Erly Career Dev'],
    ['075z', '075Z', 'initiative', 'Artificial Intelligence (AI)'],
    ['6890', '6890', 'initiative', 'RECOVERY ACT ACTION'],
  ])(
    '%s is used as %s, a known %s named from the bundled map, and not looked up',
    async (entry, code, kind, name) => {
      expect(await resolve(entry)).toEqual({
        hasRawCode: true,
        lookupCodes: [],
        notices: [],
        ok: true,
        programs: [{ code, kind, name }],
      });
      expect(nsf.requests).toHaveLength(0);
    },
  );

  it.each([
    ['370y00', '370Y00', 'program'],
    ['999999', '999999', 'program'],
    ['9999', '9999', 'initiative'],
  ])(
    '%s is used as %s, an unknown %s without a name, and not looked up',
    async (entry, code, kind) => {
      expect(await resolve(entry)).toEqual({
        hasRawCode: true,
        lookupCodes: [],
        notices: [],
        ok: true,
        programs: [{ code, kind }],
      });
      expect(nsf.requests).toHaveLength(0);
    },
  );
});

describe('a bundled acronym', () => {
  it.each([
    ['CAREER', ['1045'], 'initiative'],
    ['REU', ['9250', '9251'], 'initiative'],
    ['RUI', ['9229'], 'initiative'],
    ['RAPID', ['7914'], 'initiative'],
    ['EAGER', ['7916'], 'initiative'],
    ['EPSCoR', ['9150'], 'initiative'],
    ['Artificial Intelligence', ['075Z'], 'initiative'],
    ['LTER', ['119500', '112600'], 'program'],
    ['GRFP', ['717200'], 'program'],
    ['Graduate Research Fellowship', ['717200'], 'program'],
    ['MRI', ['118900'], 'program'],
    ['Major Research Instrumentation', ['118900'], 'program'],
    ['SBIR', ['537100', '537300'], 'program'],
    ['STTR', ['150500', '159100'], 'program'],
    ['ATE', ['741200'], 'program'],
    ['MRSEC', ['173500'], 'program'],
    ['LSAMP', ['913300'], 'program'],
    ['SaTC', ['806000'], 'program'],
    ['IGERT', ['133500'], 'program'],
    ['HBCU-UP', ['159400'], 'program'],
    ['CRII', ['8228'], 'initiative'],
    ['SGER', ['9237'], 'initiative'],
    ['CIF', ['779700'], 'program'],
    ['CREST', ['913100'], 'program'],
    ['TCUP', ['174400'], 'program'],
    ['GK-12', ['717900'], 'program'],
  ])('%s stands for %j in any case, without a lookup', async (acronym, codes, kind) => {
    for (const entry of [acronym, acronym.toLowerCase(), acronym.toUpperCase()]) {
      const { notices, programs } = await resolved(entry);
      expect(programs).toEqual(codes.map((code) => ({ code, kind, name: expect.any(String) })));
      expect(notices).toEqual([]);
    }
    expect(nsf.requests).toHaveLength(0);
  });

  it.each<[string, string[], 'initiative' | 'program', string]>([
    [
      'RCN',
      ['1664'],
      'initiative',
      '1664 covers Research Coordination Networks in biology (251 of 480 awards with RCN in the title); search RCN in query with title_only: true for the rest.',
    ],
    [
      'Research Coordination Networks',
      ['1664'],
      'initiative',
      '1664 covers Research Coordination Networks in biology (251 of 480 awards with RCN in the title); search RCN in query with title_only: true for the rest.',
    ],
    [
      'NEON',
      ['795900'],
      'program',
      "795900 covers research that uses NEON, not the observatory's own facility awards such as 2217817; search NEON in query with title_only: true for the rest.",
    ],
    [
      'National Ecological Observatory Network',
      ['795900'],
      'program',
      "795900 covers research that uses NEON, not the observatory's own facility awards such as 2217817; search NEON in query with title_only: true for the rest.",
    ],
  ])(
    '%s resolves to %j without a lookup and carries its coverage notice',
    async (entry, codes, kind, notice) => {
      for (const variant of [entry, entry.toLowerCase()]) {
        const { notices, programs } = await resolved(variant);
        expect(programs).toEqual(codes.map((code) => ({ code, kind, name: expect.any(String) })));
        expect(notices).toEqual([notice]);
      }
      expect(nsf.requests).toHaveLength(0);
    },
  );

  it('does not attach bundled RCN or NEON notices when their raw codes are sent', async () => {
    for (const code of ['1664', '795900']) {
      const { codes, notices } = await resolved(code);
      expect(codes).toEqual([code]);
      expect(notices).toEqual([]);
    }
    expect(nsf.requests).toHaveLength(0);
  });

  it.each([
    ['long-term ecological research', ['119500', '112600']],
    ['Secure & Trustworthy Cyberspace', ['806000']],
    ['Advanced Technological Education', ['741200']],
    ['CISE Research Initiation Initiative', ['8228']],
    ['Computer and Information Science and Engineering Research Initiation Initiative', ['8228']],
    ['Small Grants for Exploratory Research', ['9237']],
    ['Communications and Information Foundations', ['779700']],
    ['Communication and Information Foundations', ['779700']],
    ['Centers of Research Excellence in Science and Technology', ['913100']],
    ['Centers for Research Excellence in Science and Technology', ['913100']],
    ['Tribal Colleges and Universities Program', ['174400']],
    ['Tribal College and University Program', ['174400']],
    ['Graduate Teaching Fellows in K-12 Education', ['717900']],
    ['Graduate STEM Fellows in K-12 Education', ['717900']],
    ['GK12', ['717900']],
    ['Research Coordination Network', ['1664']],
  ])('can be written out: %s', async (name, codes) => {
    expect((await resolved(name)).codes).toEqual(codes);
    expect(nsf.requests).toHaveLength(0);
  });

  it.each<[string, RawProgram[], string]>([
    [
      'AGEP',
      [
        ['151500', 'AGEP'],
        ['687100', 'INNOV INSTIT INTEGRAT-AGEP'],
      ],
      '151500',
    ],
    ['NRT', [['199700', 'NSF Research Traineeship (NRT)']], '199700'],
    ['ERI', [['180Y00', 'ERI-Eng. Research Initiation']], '180Y00'],
    [
      'I-Corps',
      [
        ['802300', 'I-Corps'],
        ['170Y00', 'I-Corps Hubs'],
        ['804500', 'I-Corps-Nodes'],
      ],
      '802300',
    ],
    ['POSE', [['211Y00', 'POSE']], '211Y00'],
    ['MCA', [['138Z', 'Mid-Career Advancement (MCA)']], '138Z'],
    ['OPUS', [['7276', 'OPUS']], '7276'],
  ])('leaves %s unbundled so live lookup resolves it to %s', async (acronym, found, expected) => {
    nsfFindsPrograms(nsf, acronym, found);
    const { codes, notices } = await resolved(acronym);
    expect(codes).toEqual([expected]);
    expect(notices).toEqual([]);
    expect(nsf.requests).toHaveLength(4);
  });
});

describe('a lookup', () => {
  it('asks both lists for the name as given and for names that start with it', async () => {
    nsfFindsPrograms(nsf, 'Ocean Drilling', [['572000', 'OCEAN DRILLING PROGRAM']]);
    await resolved('Ocean Drilling');
    expect(paths().toSorted()).toEqual([
      '/v2/pgmElesLookup/Ocean%20Drilling*/false/3000',
      '/v2/pgmElesLookup/Ocean%20Drilling/false/3000',
      '/v2/pgmRefsLookup/Ocean%20Drilling*/3000',
      '/v2/pgmRefsLookup/Ocean%20Drilling/3000',
    ]);
  });

  it('finds a name that only one of the four requests holds', async () => {
    nsfFindsPrograms(nsf, 'computational math', [], [['127100', 'COMPUTATIONAL MATHEMATICS']]);
    expect((await resolved('computational math')).codes).toEqual(['127100']);
  });

  it('sends slashes and wildcards as spaces and encodes the rest', async () => {
    nsfFindsPrograms(nsf, 'Air Sea #1 & more', [['571000', 'AIR SEA #1 & MORE']]);
    expect((await resolved('Air/Sea #1 & more*')).codes).toEqual(['571000']);
    expect(paths()).toContain('/v2/pgmElesLookup/Air%20Sea%20%231%20%26%20more/false/3000');
  });

  it.each(['ADVANC', '12345', 'Phase 2'])('is needed for %s, which is no code', async (entry) => {
    nsfFindsPrograms(nsf, entry, [['571000', entry]]);
    expect((await resolved(entry)).codes).toEqual(['571000']);
    expect(nsf.requests).toHaveLength(4);
  });

  it("gives a program NSF's name without its padding, and the kind its list decides", async () => {
    nsfFindsPrograms(nsf, 'Coral Genomics', [['571000', 'Coral  Genomics   ']]);
    nsfFindsPrograms(nsf, 'Reef Watch', [['571R', 'REEF WATCH', null]]);
    expect((await resolved('Coral Genomics', 'Reef Watch')).programs).toEqual([
      { code: '571000', kind: 'program', name: 'Coral Genomics' },
      { code: '571R', kind: 'initiative', name: 'REEF WATCH' },
    ]);
  });
});

describe('a name', () => {
  /** Another program that matches in part, so that only a whole name can decide. */
  const RIVAL: RawProgram = ['999900', 'SOMETHING ELSE THAT MATCHES'];

  it.each<[title: string, entry: string, program: RawProgram]>([
    ['in another case', 'coral genomics', ['571000', 'CORAL GENOMICS']],
    ['without its accents', 'Cafe Science', ['571000', 'CAFÉ SCIENCE']],
    ['with accents NSF leaves off', 'Café Science', ['571000', 'CAFE SCIENCE']],
    ['with other punctuation and spacing', 'Bio-Geo Chemistry', ['571000', 'BIOGEO,  CHEMISTRY.']],
    ['with and for &', 'Rivers and Lakes', ['571000', 'RIVERS & LAKES']],
    ['with & for and', 'Rivers & Lakes', ['571000', 'Rivers and Lakes']],
    ["that is NSF's long name", 'Coral Genomics', ['571000', 'CORAL GEN', 'Coral Genomics']],
    ['that is a prefix', 'CPS', ['571000', 'CPS-Cyber-Physical Systems']],
    ['that follows a prefix', 'Cyber Physical Systems', ['571000', 'CPS-Cyber-Physical Systems']],
    ['that is a trailing acronym', 'CRG', ['571000', 'Coral Reef Genomics (CRG)']],
    ['before a trailing acronym', 'Coral Reef Genomics', ['571000', 'Coral Reef Genomics (CRG)']],
    ['that skips small words', 'CBR', ['571000', 'CBR: Chemistry of the Blue Reef']],
  ])('%s is the whole name', async (_title, entry, program) => {
    nsfFindsPrograms(nsf, entry, [RIVAL, program]);
    const { codes, notices } = await resolved(entry);
    expect(codes).toEqual(['571000']);
    expect(notices).toEqual([]);
  });

  it.each<[entry: string, program: RawProgram]>([
    ['STARSS', ['571000', 'SaTC: STARSS']],
    ['ADVANCE', ['571000', 'ADVANCE - FELLOWS']],
    ['Fellows', ['571000', 'ADVANCE - FELLOWS']],
  ])('%s is only part of %j, whose prefix names a larger program', async (entry, program) => {
    nsfFindsPrograms(nsf, entry, [program]);
    const { notices } = await resolved(entry);
    expect(notices).toEqual([
      `Entry 1 of programs matched part of one name, ${program[0]} ${program[1]}; send a code if that is the wrong program.`,
    ]);
  });

  it('that several codes carry in part, one of them whole, is that one', async () => {
    nsfFindsPrograms(nsf, 'Coral Genomics', [
      ['571000', 'CORAL GENOMICS WORKSHOPS'],
      ['572000', 'CORAL GENOMICS'],
      ['573R', 'Coral Genomics Fellows'],
    ]);
    expect(await resolved('Coral Genomics')).toMatchObject({ codes: ['572000'], notices: [] });
  });

  describe('that is part of the only one found', () => {
    const NOTICE =
      'matched part of one name, 118900 Major Research Instrumentation; send a code if that is the wrong program.';
    const found: RawProgram[] = [['118900', 'Major Research Instrumentation']];

    it('is used, with a notice that names it', async () => {
      nsfFindsPrograms(nsf, 'Instrumentation', found);
      expect(await resolved('Instrumentation')).toMatchObject({
        codes: ['118900'],
        notices: [`Entry 1 of programs ${NOTICE}`],
      });
    });

    it('gets the notice again from the cache, under its place in that call', async () => {
      nsfFindsPrograms(nsf, 'Instrumentation', found);
      await resolved('Instrumentation');
      expect((await resolved('', 'CAREER', 'Instrumentation')).notices).toEqual([
        `Entry 3 of programs ${NOTICE}`,
      ]);
      expect(nsf.requests).toHaveLength(4);
    });
  });

  it('that fits none is refused by its place and not repeated', async () => {
    nsfFindsPrograms(nsf, 'zyxprogram', []);
    const { message, reason } = await refused('', 'zyxprogram');
    expect(reason).toBe('unknown_program');
    expect(message).toContain('Entry 2 of programs');
    expect(message).not.toContain('zyxprogram');
  });

  describe('that several codes fit', () => {
    it('is refused with the code, name, and kind of each', async () => {
      nsfFindsPrograms(nsf, 'zyxcoral', [
        ['571000', 'CORAL GENOMICS'],
        ['572000', 'CORAL ECOLOGY', 'Ecology of Corals'],
        ['573R', 'CORAL FELLOWS'],
      ]);
      const { candidates, message, reason } = await refused('', 'zyxcoral');
      expect(reason).toBe('ambiguous_program');
      expect(message).toContain('Entry 2 of programs');
      expect(message).not.toContain('zyxcoral');
      for (const candidate of [
        '571000 CORAL GENOMICS (program)',
        '572000 CORAL ECOLOGY (program)',
        '573R CORAL FELLOWS (initiative)',
      ])
        expect(message).toContain(candidate);
      expect(candidates?.toSorted((a, b) => a.code.localeCompare(b.code))).toEqual([
        { code: '571000', kind: 'program', name: 'CORAL GENOMICS' },
        { code: '572000', kind: 'program', name: 'CORAL ECOLOGY' },
        { code: '573R', kind: 'initiative', name: 'CORAL FELLOWS' },
      ]);
    });

    it('is refused when both lists hold it whole under unrelated codes', async () => {
      nsfFindsPrograms(nsf, 'Paleoclimate', [
        ['153000', 'PALEOCLIMATE'],
        ['1304', 'Paleoclimate'],
        ['153100', 'PALEOCLIMATE WORKSHOPS'],
      ]);
      const { candidates, reason } = await refused('Paleoclimate');
      expect(reason).toBe('ambiguous_program');
      // The one that fits only in part is no candidate.
      expect(candidates?.map(({ code }) => code).toSorted()).toEqual(['1304', '153000']);
    });

    it.each([100, 101, 250])('lists all %i candidates and gives the count', async (count) => {
      nsfFindsPrograms(
        nsf,
        'Research',
        Array.from({ length: count }, (_, index) => [
          String(500_000 + index),
          `RESEARCH AREA ${index}`,
        ]),
      );
      const { candidates, message } = await refused('Research');
      expect(candidates).toHaveLength(count);
      expect(message.match(/\d{6} RESEARCH AREA \d+ \(program\)/g)).toHaveLength(count);
      expect(message).toMatch(new RegExp(`\\b${count} codes`));
    });

    it('stops the call, so later entries are not looked up', async () => {
      nsfFindsPrograms(nsf, 'Coral', [
        ['571000', 'CORAL GENOMICS'],
        ['572000', 'CORAL ECOLOGY'],
      ]);
      expect((await refused('Coral', 'Kelp Forests')).message).toContain('Entry 1');
      expect(paths().every((path) => path.includes('Coral'))).toBe(true);
    });
  });
});

describe("a program's own tag", () => {
  const found: RawProgram[] = [
    ['127100', 'COMPUTATIONAL MATHEMATICS'],
    ['1271', 'COMPUTATIONAL MATHEMATICS'],
  ];
  const NOTICE =
    'COMPUTATIONAL MATHEMATICS is also reference code 1271, which tags awards in and outside the program; send 1271 to search by the tag.';

  it('is set aside, with a notice that names it', async () => {
    nsfFindsPrograms(nsf, 'Computational Mathematics', found);
    expect(await resolved('Computational Mathematics')).toEqual({
      codes: ['127100'],
      hasRawCode: false,
      lookupCodes: ['127100'],
      notices: [NOTICE],
      programs: [{ code: '127100', kind: 'program', name: 'COMPUTATIONAL MATHEMATICS' }],
    });
  });

  it('gets the notice again from the cache', async () => {
    nsfFindsPrograms(nsf, 'Computational Mathematics', found);
    await resolved('Computational Mathematics');
    expect((await resolved('Computational Mathematics')).notices).toEqual([NOTICE]);
  });

  it('is no second match for part of the name', async () => {
    nsfFindsPrograms(nsf, 'computational math', [], found);
    const { codes, notices } = await resolved('computational math');
    expect(codes).toEqual(['127100']);
    expect(notices).toEqual([
      'Entry 1 of programs matched part of one name, 127100 COMPUTATIONAL MATHEMATICS; send a code if that is the wrong program.',
      NOTICE,
    ]);
  });

  it('that alone carries the whole name leads to the program', async () => {
    nsfFindsPrograms(nsf, 'Computational Mathematics', [
      ['127100', 'COMP MATH'],
      ['1271', 'COMPUTATIONAL MATHEMATICS'],
      ['127200', 'COMPUTATIONAL MATHEMATICS WORKSHOPS'],
    ]);
    expect((await resolved('Computational Mathematics')).codes).toEqual(['127100']);
  });

  it('is a match of its own when the program was not found', async () => {
    nsfFindsPrograms(nsf, 'Computational Mathematics', [
      ['1271', 'COMPUTATIONAL MATHEMATICS'],
      ['127150', 'COMPUTATIONAL MATHEMATICS WORKSHOPS'],
    ]);
    expect(await resolved('Computational Mathematics')).toMatchObject({
      codes: ['1271'],
      notices: [],
    });
  });
});

describe('four letters that fit no name', () => {
  const nsfTags = (total: number) =>
    nsf.answerAll(AWARDS, () => Response.json(awardsBody([], total)));

  it('are a reference code when a count finds an award with it, named when known', async () => {
    nsfFindsPrograms(nsf, 'smet', []);
    nsfTags(12);
    expect(await resolve('smet')).toEqual({
      hasRawCode: true,
      lookupCodes: [],
      notices: [],
      ok: true,
      programs: [{ code: 'SMET', kind: 'initiative', name: 'SCIENCE, MATH, ENG & TECH EDUCATION' }],
    });
    // Cached hit still marks hasRawCode and leaves lookupCodes empty.
    expect(await resolve('smet')).toMatchObject({ hasRawCode: true, lookupCodes: [] });
    expect(queriesTo(nsf, AWARDS)).toEqual([{ offset: '0', ProgRefCode: 'SMET', rpp: '0' }]);

    nsfFindsPrograms(nsf, 'zyxq', []);
    expect(await resolve('zyxq')).toEqual({
      hasRawCode: true,
      lookupCodes: [],
      notices: [],
      ok: true,
      programs: [{ code: 'ZYXQ', kind: 'initiative' }],
    });
  });

  it('are unknown when no award has it', async () => {
    nsfFindsPrograms(nsf, 'SMET', []);
    nsfTags(0);
    expect((await refused('SMET')).reason).toBe('unknown_program');
  });

  it('are counted once a day', async () => {
    nsfFindsPrograms(nsf, 'SMET', []);
    nsfTags(12);
    await resolved('SMET');
    expect((await resolved('SMET')).codes).toEqual(['SMET']);
    expect(queriesTo(nsf, AWARDS)).toHaveLength(1);
  });

  it('are a name when they fit one, so nothing is counted', async () => {
    nsfFindsPrograms(nsf, 'Reef', [['571000', 'REEF']]);
    expect((await resolved('Reef')).codes).toEqual(['571000']);
    nsfFindsPrograms(nsf, 'Kelp', [
      ['572000', 'KELP FORESTS'],
      ['573000', 'KELP FARMS'],
    ]);
    expect((await refused('Kelp')).reason).toBe('ambiguous_program');
    expect(queriesTo(nsf, AWARDS)).toEqual([]);
  });

  it('are the only kind of word that is counted', async () => {
    nsfFindsPrograms(nsf, 'Corals', []);
    expect((await refused('Corals')).reason).toBe('unknown_program');
    expect(queriesTo(nsf, AWARDS)).toEqual([]);
  });
});

describe('several entries', () => {
  it('are all used, in order, and blank ones skipped', async () => {
    nsfFindsPrograms(nsf, 'Coral Genomics', [['571000', 'CORAL GENOMICS']]);
    expect((await resolved('', '1045', 'Coral Genomics', 'SBIR')).codes).toEqual([
      '1045',
      '571000',
      '537100',
      '537300',
    ]);
  });

  it.each([[['1045', 'CAREER']], [['CAREER', '1045']]])(
    '%j for one code are one program, under its name',
    async (entries) => {
      expect((await resolved(...entries)).programs).toEqual([
        { code: '1045', kind: 'initiative', name: 'CAREER-Faculty Erly Career Dev' },
      ]);
      expect((await resolved(...entries)).hasRawCode).toBe(true);
      expect((await resolved(...entries)).lookupCodes).toEqual([]);
    },
  );

  it('tracks origin cleanly across bundled, lookup-resolved, and raw-code mixtures', async () => {
    nsfFindsPrograms(nsf, 'BII', [['179Y00', 'BII-Bio Integration Institutes']]);
    nsfFindsPrograms(nsf, 'CNS', [['083Y00', 'CNS-Comp & Netwrk Systems Core']]);
    expect(await resolved('CAREER', 'CREST', 'RCN', 'NEON')).toMatchObject({
      hasRawCode: false,
      lookupCodes: [],
    });
    expect(await resolved('BII', 'BII', 'CNS')).toMatchObject({
      hasRawCode: false,
      lookupCodes: ['179Y00', '083Y00'],
    });
    expect(await resolved('BII', '999999')).toMatchObject({
      hasRawCode: true,
      lookupCodes: ['179Y00'],
    });
    expect(await resolved('BII', '191Y00')).toMatchObject({
      hasRawCode: true,
      lookupCodes: ['179Y00'],
    });
    // Bundled name wins over raw-code lookup in either order for LTER's older 112600 code.
    expect((await resolved('112600', 'LTER')).programs).toEqual(
      expect.arrayContaining([
        { code: '112600', kind: 'program', name: 'LONG-TERM ECOLOGICAL RES (LTER)' },
      ]),
    );
  });

  it('of nothing but blanks are no program', async () => {
    expect((await resolved('', '')).programs).toEqual([]);
    expect(nsf.requests).toHaveLength(0);
  });

  it('of ten names do not fill the request queue', async () => {
    const names = Array.from({ length: 10 }, (_, index) => `Reef Topic ${index}`);
    for (const [index, name] of names.entries())
      nsfFindsPrograms(nsf, name, [[String(571_000 + index), name]]);
    expect((await resolved(...names)).codes).toHaveLength(10);
    expect(nsf.requests).toHaveLength(40);
  });
});

describe('a lookup that fails', () => {
  it.each([0, 1, 2, 3])('in request %i of four is the reason', async (failing) => {
    const routes = lookupRoutes('zyxcoral');
    nsf.answer(routes[failing] ?? '', () => new Response('', { status: 404 }));
    nsfFindsPrograms(nsf, 'zyxcoral', [['571000', 'ZYXCORAL']]);
    const { cause, message, reason } = await refused('', 'zyxcoral');
    expect(reason).toBe('program_lookup_unavailable');
    expect(message).toContain('Entry 2 of programs');
    expect(message).not.toContain('zyxcoral');
    expect(cause?.data?.reason).toBe('nsf_unavailable');

    // A failure is no answer, so the next call asks again.
    expect((await resolved('zyxcoral')).codes).toEqual(['571000']);
  });

  it('is retried once', async () => {
    const [first = ''] = lookupRoutes('Coral');
    nsf.answer(first, () => webPage(500));
    nsfFindsPrograms(nsf, 'Coral', [['571000', 'CORAL']]);
    expect((await resolved('Coral')).codes).toEqual(['571000']);
    expect(nsf.requests).toHaveLength(5);
  });

  it('does not matter for codes and acronyms', async () => {
    expect((await resolved('LTER', '127100', '1045', 'SBIR')).codes).toEqual([
      '119500',
      '112600',
      '127100',
      '1045',
      '537100',
      '537300',
    ]);
    expect(nsf.requests).toHaveLength(0);
  });

  it('is the reason when the count of a four-letter code fails', async () => {
    nsfFindsPrograms(nsf, 'SMET', []);
    nsf.answerAll(AWARDS, () => new Response('', { status: 404 }));
    expect((await refused('SMET')).reason).toBe('program_lookup_unavailable');
  });

  it('ends all lookups of a call after 10 s', async () => {
    const after6s = () =>
      new Promise<Response>((answer) => setTimeout(() => answer(Response.json([])), 6_000));
    const [slow = ''] = lookupRoutes('Coral');
    nsf.answer(slow, after6s);
    nsfFindsPrograms(nsf, 'Coral', [['571000', 'CORAL']]);
    for (const route of lookupRoutes('Kelp')) nsf.answerAll(route, neverAnswer);
    const { client, programs } = getNsfServices();
    const { elapsedMs, outcome } = await settle(() =>
      programs.resolve(['Coral', 'Kelp'], client.startCall(createMockContext())),
    );
    expect(outcome).toMatchObject({
      ok: true,
      value: { ok: false, reason: 'program_lookup_unavailable' },
    });
    expect(elapsedMs).toBe(10_000);
  });

  it('because the caller has gone is a cancellation, not an answer', async () => {
    for (const route of lookupRoutes('Coral')) nsf.answerAll(route, neverAnswer);
    const controller = new AbortController();
    const { client, programs } = getNsfServices();
    const ctx = createMockContext({ signal: controller.signal });
    setTimeout(() => controller.abort(), 1_000);
    const { elapsedMs, outcome } = await settle(() =>
      programs.resolve(['Coral'], client.startCall(ctx)),
    );
    expect(outcome.ok).toBe(false);
    expect(elapsedMs).toBe(1_000);
  });
});

describe('the cache', () => {
  it('answers for 24 hours', async () => {
    nsfFindsPrograms(nsf, 'Coral Genomics', [['571000', 'CORAL GENOMICS']]);
    await resolved('Coral Genomics');
    await vi.advanceTimersByTimeAsync(24 * HOUR_MS - 1);
    expect((await resolved('Coral Genomics')).codes).toEqual(['571000']);
    expect(nsf.requests).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect((await resolved('Coral Genomics')).codes).toEqual(['571000']);
    expect(nsf.requests).toHaveLength(8);
  });

  it('holds what fits nothing too', async () => {
    nsfFindsPrograms(nsf, 'Corals', []);
    await refused('Corals');
    expect((await refused('Corals')).reason).toBe('unknown_program');
    expect(nsf.requests).toHaveLength(4);
  });

  // NSF's lookup and the check for four letters tell spellings apart that compare as one name.
  it.each<[first: string, then: string, found: RawProgram[], code: string]>([
    ['Bio Photonics', 'Biophotonics', [['723600', 'BIOPHOTONICS']], '723600'],
    ['S.M.E.T.', 'SMET', [], 'SMET'],
  ])('does not hold the miss of %s against %s', async (first, then, found, code) => {
    nsfFindsPrograms(nsf, first, []);
    nsfFindsPrograms(nsf, then, found);
    nsf.answerAll(AWARDS, () => Response.json(awardsBody([], 12)));
    expect((await resolve(first)).ok).toBe(false);
    expect(await resolve(then)).toMatchObject({ programs: [{ code }] });
  });

  it('holds the last 500 names', async () => {
    const asked: string[] = [];
    const directory = new ProgramDirectory({
      lookUpPrograms: async (list, term) => {
        if (list === 'elements' && !term.endsWith('*')) asked.push(term);
        return [{ code: '571000', names: [term] }];
      },
      readAwards: async () => ({ rows: [], total: 0 }),
      withSideBudget: (call) => call,
    });
    const call: NsfCall = { ctx: createMockContext(), deadlineAt: Number.POSITIVE_INFINITY };
    const ask = (name: string) => directory.resolve([name], call);
    const names = Array.from({ length: 501 }, (_, index) => `Reef Topic ${index}`);

    for (const name of names.slice(0, 500)) await ask(name);
    await ask('Reef Topic 0');
    expect(asked).toHaveLength(500);
    await ask('Reef Topic 500');
    await ask('Reef Topic 1');
    expect(asked).toHaveLength(501);
    await ask('Reef Topic 0');
    expect(asked).toHaveLength(502);
  });
});
