/**
 * @fileoverview Follows a marker in every contact field of an award row, in every kind of broken
 * answer, and in every filter through `nsf_search_awards`. None may reach a place it does not belong.
 * @module tests/tools/search-awards.leak.test
 */

import { inspect } from 'node:util';
import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext,
  type MockContextLogger,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { logger } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { awardsBody, type RawAward, rawAward, rawFellow } from '../helpers/award-rows.js';
import { countsBody } from '../helpers/category-counts.js';
import {
  AWARDS,
  notification,
  ORGANIZATIONS,
  REFINE,
  settle,
  useFakeNsf,
  webPage,
} from '../helpers/fake-nsf.js';
import { lookupRoutes } from '../helpers/program-lists.js';
import { rawPublication } from '../helpers/publication-rows.js';
import { textOf } from '../helpers/tool-results.js';

type Input = z.input<typeof searchAwardsTool.input>;
type Respond = (request: Request) => Response;

const nsf = useFakeNsf();

const LOG_LEVELS = [
  'debug',
  'info',
  'notice',
  'warning',
  'error',
  'crit',
  'alert',
  'emerg',
] as const;
let logged: unknown[] = [];
beforeEach(() => {
  logged = [];
  for (const level of LOG_LEVELS)
    vi.spyOn(logger, level).mockImplementation((...record: unknown[]) => {
      logged.push([level, ...record]);
    });
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A marker in every field that names a person's inbox, phone, or address, or holds free text. */
const MARKED: RawAward = {
  abstractText:
    'Contact zyxAbstract@example.edu or 206-555-0121 about corals, zyxAbstractEntity&#64;example.edu, zyxAbstractTwice&amp;#64;example.edu, or zyxAbs<i>tractTag</i>@example.edu.',
  awardeeAddress: 'zyxAwardeeStreet 1',
  awardeeDistrict: 'zyxAwardeeDistrict',
  awardeeDistrictCode: 'zyxAwardeeDistrictCode',
  awardeePhone: '2065550111',
  awardeeZipCode: '999990112',
  coPDPI: [
    'Rowan Achterberg zyxCoPi@example.edu',
    'Sasha Oyelaran (Former) zyxFormer@example.edu',
    'Imre Castellane zyxCoPiEntity&#64;example.edu',
  ],
  jrnl: [rawPublication({ artTitl: 'zyxPublication@example.edu', auth: 'zyxAuthor@example.edu' })],
  perfAddress: 'zyxPerfStreet 1',
  perfZipCode: '999990113',
  pi: ['Avery Q Lindqvist zyxPi@example.edu'],
  piEmail: 'zyxPiEmail@example.edu',
  poEmail: 'zyxPoEmail@example.gov',
  poPhone: '7035550115',
  projectOutComesReport: '<p>Write to zyxOut<b>comes@exam</b>ple.edu.</p>',
  title:
    'Coral reefs, zyxTitle@example.edu, 206 555 0126, zyxTitleEntity&#64;example.edu, zyxTitleTwice&amp;#64;example.edu, zyxTit<i>leTag</i>@example.edu',
  // Fields NSF could add, and the copy of the publications that the server ignores.
  piHomeAddress: 'zyxUnmappedAddress',
  piOrcid: { mail: 'zyxUnmappedNested' },
  publicationResearch: [{ auth: 'zyxPublicationResearch@example.edu' }],
};

/** Every marker in a value: a word that starts with `zyx`, or the last digits of a number. */
function markersOf(value: unknown): string[] {
  const text = JSON.stringify(value);
  return [...new Set([...(text.match(/zyx\w+/g) ?? []), ...(text.match(/01[12]\d\b/g) ?? [])])];
}

function expectNone(everything: string, markers: string[]): void {
  expect(markers.length).toBeGreaterThan(0);
  expect(
    markers.filter((marker) => everything.toLowerCase().includes(marker.toLowerCase())),
  ).toEqual([]);
}

interface Answers {
  awards?: Respond;
  counts?: Respond;
  organizations?: Respond;
}

/** Everything one call shows a client or writes down, as text. */
async function everythingFrom(
  input: Input,
  {
    awards = () => Response.json(awardsBody([rawAward()])),
    counts = () => Response.json(countsBody({ sizes: [['3', 1]], states: [['WA', 1]] })),
    organizations = () => Response.json({ '06000000': 'GEO - Directorate for Geosciences' }),
  }: Answers = {},
) {
  nsf.answerAll(AWARDS, awards);
  nsf.answerAll(REFINE, counts);
  nsf.answerAll(ORGANIZATIONS, organizations);
  const { outcome } = await settle(() => runToolContract(searchAwardsTool, input));
  if (!outcome.ok) throw outcome.error;
  const result = outcome.value;

  // Called without the wrapper too, for its own log lines and for all that a thrown error carries.
  const ctx = createMockContext({ errors: searchAwardsTool.errors });
  const parsed = searchAwardsTool.input.safeParse(input);
  const direct = await settle(() =>
    parsed.success ? searchAwardsTool.handler(parsed.data, ctx) : undefined,
  );
  const logs = [
    JSON.stringify((ctx.log as MockContextLogger).calls),
    inspect(logged, { depth: 6, maxStringLength: null }),
  ].join('\n');
  const everything = [
    JSON.stringify(result),
    inspect(direct.outcome, { depth: null, maxStringLength: null, showHidden: true }),
    logs,
  ].join('\n');
  return { everything, isError: Boolean(result.isError), logs, result, text: textOf(result) };
}

describe('contact details', () => {
  it('of an award to a university never leave the server', async () => {
    const raw = rawAward(MARKED);
    const markers = markersOf(MARKED);
    expect(markers).toHaveLength(30);
    const { everything, isError, text } = await everythingFrom(
      { facets: true, query: 'coral' },
      { awards: () => Response.json(awardsBody([raw])) },
    );
    expect(isError).toBe(false);
    // The words around each detail do arrive, so the row was read and shown.
    for (const kept of ['Coral reefs,', 'Rowan Achterberg', 'Sasha Oyelaran', 'about corals'])
      expect(text).toContain(kept);
    expectNone(everything, markers);
  });

  it('cut in half by the end of a snippet are masked before the cut', async () => {
    const abstractText = `${'Corals. '.repeat(35)}Write to zyxSnippet@example.edu.`;
    // Cut at 300 characters before masking, the snippet would end in part of the address.
    expect(abstractText.slice(0, 300)).toMatch(/zyxSnippet@$/);
    const { everything, text } = await everythingFrom(
      {},
      { awards: () => Response.json(awardsBody([rawAward({ abstractText })])) },
    );
    expect(text).toContain('Write to');
    expectNone(everything, ['zyxSnippet']);
  });

  it('of a fellow never leave the server, home city and district included', async () => {
    const raw = rawFellow({
      ...MARKED,
      awardeeAddress: '',
      awardeeCity: 'zyxHomeCity',
      awardeeDistrict: '00',
      perfCity: 'zyxPerfCity',
      perfDistrict: '00',
      perfDistrictCode: 'VT00',
    });
    const { everything, isError, text } = await everythingFrom(
      { facets: true },
      { awards: () => Response.json(awardsBody([raw])) },
    );
    expect(isError).toBe(false);
    expect(text).toContain('Marisol Vantongeren (person, VT, United States)');
    expectNone(everything, [...markersOf(raw), 'VT00']);
  });

  it('of a fellow found by a site with their own name leave no trace of the site', async () => {
    const raw = rawFellow({
      ...MARKED,
      awardeeAddress: '',
      awardeeCity: 'zyxHomeCity',
      awardeeName: 'Vantongeren MarisolJ',
      perfCity: 'zyxPerfCity',
      perfCountryCode: 'SW',
      perfDistrictCode: 'NH01',
      perfStateCode: 'NH',
    });
    const { everything, isError } = await everythingFrom(
      {
        awardee_country: 'United States',
        facets: true,
        performance_site: 'Vantongeren',
        performance_state: 'NH',
      },
      { awards: () => Response.json(awardsBody([raw])) },
    );
    expect(isError).toBe(false);
    expect(everything).toContain('Vantongeren MarisolJ');
    expectNone(everything, [...markersOf(raw), 'NH01', 'Sweden', 'Vantongeren, Marisol']);
  });

  it('of a fellow at a host show the host name only, never city, district, or contact details', async () => {
    const raw = rawFellow({
      ...MARKED,
      awardeeAddress: '',
      awardeeCity: 'zyxHomeCity',
      perfCity: 'zyxPerfCity',
      perfDistrictCode: 'MA05',
      perfLocation: 'Riverbend Institute',
      perfStateCode: 'MA',
    });
    const { everything, isError, result, text } = await everythingFrom(
      { facets: true },
      { awards: () => Response.json(awardsBody([raw])) },
    );
    expect(isError).toBe(false);
    expect(result.structuredContent).toMatchObject({
      awards: [{ performance_site: 'Riverbend Institute', program_officer: 'Morgan Tellier' }],
    });
    expect(text).toContain('**Performance site:** Riverbend Institute');
    expect(text).toContain('**Program officer:** Morgan Tellier');
    expectNone(everything, [...markersOf(raw), 'MA05']);
  });

  it('of a person dropped from a district leave no trace of the person', async () => {
    const raw = rawFellow({
      ...MARKED,
      awardeeAddress: '',
      id: '2400009',
      piId: '000988776',
      transType: 'Standard Grant',
    });
    const { everything, isError } = await everythingFrom(
      { performance_district: 'VT00' },
      { awards: () => Response.json(awardsBody([rawAward(), raw])) },
    );
    expect(isError).toBe(false);
    expectNone(everything, [...markersOf(raw), 'Vantongeren', '2400009', '000988776']);
  });

  it('in a field of the wrong type are not logged', async () => {
    const raw = rawAward({
      ...MARKED,
      awardeeCity: ['zyxWrongCity@example.edu'],
      coPDPI: 'zyxWrongPeople@example.edu',
      date: 'zyxWrongDate@example.edu',
      fundsObligated: ['zyxWrongMoney@example.edu'],
    });
    const { everything, isError, logs } = await everythingFrom(
      {},
      { awards: () => Response.json(awardsBody([raw])) },
    );
    expect(isError).toBe(false);
    expect(logs).toContain('fundsObligated');
    expectNone(everything, markersOf(raw));
  });
});

describe('a broken answer', () => {
  const HELD = 'zyxPage@example.edu, 206-555-0127, zyxStreet';
  const BROKEN: [string, Respond][] = [
    ['a page with status 500', () => webPage(500, HELD)],
    ['a page with status 403', () => webPage(403, HELD)],
    ['a page with status 200', () => webPage(200, HELD)],
    ['plain text with status 429', () => new Response(HELD, { status: 429 })],
    ['malformed JSON', () => new Response(`{"response": {"award": [{"piEmail": "${HELD}" oops`)],
    ['JSON of another shape', () => Response.json({ error: HELD })],
    [
      'a network error',
      (request) => {
        throw new TypeError(`Malformed_HTTP_Response fetching "${request.url}&contact=zyxUrl"`);
      },
    ],
  ];
  const markers = [...markersOf(HELD), 'zyxUrl'];

  it.each<[string, Respond]>([
    ...BROKEN,
    [
      'an award without its status',
      () => Response.json(awardsBody([rawAward({ activeAwd: undefined, piEmail: HELD })])),
    ],
    [
      'a notification of an unknown kind',
      () => notification('AwardAPI-900', `Failed for {${HELD}}`),
    ],
    ['a notification about a value', () => notification('AwardAPI-004', `Bad value ${HELD}`)],
    [
      'a notification about a parameter',
      () => notification('AwardAPI-002', `Bad {Keyword} ${HELD}`),
    ],
  ])('to the search is an error that repeats nothing of %s', async (_case, awards) => {
    const { everything, isError } = await everythingFrom(
      { facets: true, query: 'coral' },
      { awards },
    );
    expect(isError).toBe(true);
    expectNone(everything, markers);
  });

  it.each(BROKEN)('to the counts costs only the counts: %s', async (_case, counts) => {
    const { everything, isError, text } = await everythingFrom({ facets: true }, { counts });
    expect(isError).toBe(false);
    expect(text).toContain('Counts by category are unavailable');
    expectNone(everything, markers);
  });

  it.each(BROKEN)('to the organization list costs nothing: %s', async (_case, organizations) => {
    const { everything, isError } = await everythingFrom({ division: 'MMS' }, { organizations });
    expect(isError).toBe(false);
    expectNone(everything, markers);
  });

  it.each(BROKEN)(
    'to a program lookup is an error that repeats nothing of it: %s',
    async (_case, respond) => {
      for (const route of lookupRoutes('Coral')) nsf.answerAll(route, respond);
      const { everything, isError, result } = await everythingFrom({ programs: ['Coral'] });
      expect(isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'program_lookup_unavailable' } },
      });
      expectNone(everything, markers);
    },
  );
});

describe('a filter', () => {
  const FILTERS: Input = {
    aln: '47.050',
    award_date_from: '1987-06-05',
    awardee_country: 'Turkmenistan',
    awardee_name: 'zyxAwardee',
    awardee_uei: 'ZYXUEI000001',
    awardee_parent_uei: 'ZYXPARENT001',
    max_obligated: 987_654_321,
    performance_country: 'Uzbekistan',
    performance_site: 'zyxSite',
    person_first_name: 'zyxFirst',
    person_last_name: 'zyxLast',
    program_officer: 'zyxOfficer',
    query: 'zyxQuery',
  };
  const VALUES = [
    'zyxAwardee',
    'zyxUei',
    'zyxParent',
    'zyxFirst',
    'zyxLast',
    'zyxOfficer',
    'zyxQuery',
    'zyxSite',
    'Turkmenistan',
    'Uzbekistan',
    '1987',
    '987654321',
  ];

  it('is not logged when the search works', async () => {
    const { isError, logs } = await everythingFrom({ ...FILTERS, facets: true, limit: 1_000 });
    expect(isError).toBe(false);
    expect(logs).toContain('nsf_search_awards');
    expectNone(logs, VALUES);
  });

  it.each<[string, Respond]>([
    ['is down', () => webPage(500)],
    ['has no such page', () => new Response('', { status: 404 })],
    ['limits requests', () => new Response('', { status: 429 })],
    ['rejects the value', () => notification('AwardAPI-004', 'Bad zyxQuery')],
    ['rejects the name', () => notification('AwardAPI-002', 'Bad {Keyword} zyxQuery')],
    ['changed its format', () => new Response('zyxQuery')],
  ])('is in no error and no log when NSF %s', async (_case, respond) => {
    const { everything, isError, logs } = await everythingFrom(
      { ...FILTERS, facets: true },
      { awards: respond, counts: respond },
    );
    expect(isError).toBe(true);
    expect(logs).toContain(REFINE);
    expectNone(everything, VALUES);
    expect(logs).not.toMatch(/awards\.json\?|refine\?|Keyword=/);
  });

  it('naming a program is in no error and no log when it fits nothing', async () => {
    for (const route of lookupRoutes('zyxProgram')) nsf.answerAll(route, () => Response.json([]));
    const { everything, isError } = await everythingFrom({ programs: ['zyxProgram'] });
    expect(isError).toBe(true);
    expectNone(everything, ['zyxProgram']);
  });

  it('naming a program is in no error and no log when the lookup fails', async () => {
    for (const route of lookupRoutes('zyxProgram'))
      nsf.answerAll(route, () => new Response('', { status: 404 }));
    const { everything, isError } = await everythingFrom({ programs: ['zyxProgram'] });
    expect(isError).toBe(true);
    expectNone(everything, ['zyxProgram']);
  });
});

describe('a contact detail in a filter', () => {
  const TEXT_INPUTS = [
    'aln',
    'award_date_from',
    'award_date_to',
    'awardee_country',
    'awardee_name',
    'awardee_uei',
    'awardee_parent_uei',
    'directorate',
    'division',
    'expiration_date_from',
    'expiration_date_to',
    'performance_country',
    'performance_district',
    'performance_site',
    'performance_state',
    'person_last_name',
    'program_officer',
    'start_date_from',
    'start_date_to',
  ];

  describe.each(['zyxReef@example.edu', '206-555-0128'])('%s', (contact) => {
    const markers = markersOf(contact);

    it.each(TEXT_INPUTS)('is refused in %s and repeated nowhere', async (name) => {
      const { everything, result } = await everythingFrom({ [name]: `${contact}` });
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_filter' } },
      });
      expect(everything).toContain(name);
      expectNone(everything, markers);
    });

    it.each<[string, Input]>([
      ['query', { query: `coral ${contact}` }],
      ['query', { query: `coral OR reef NOT "${contact}"` }],
      ['query', { query: `(${contact}` }],
    ])('is refused in %s and repeated nowhere: %j', async (_name, input) => {
      const { everything, result } = await everythingFrom(input);
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'unsupported_query' } },
      });
      expect(nsf.requests).toHaveLength(0);
      expectNone(everything, markers);
    });

    it.each<[string, Input]>([
      ['person_first_name', { person_first_name: contact, person_last_name: 'Lindqvist' }],
      ['awardee_states', { awardee_states: ['WA', contact] }],
      ['programs', { programs: ['CAREER', contact] }],
    ])('is refused in %s and repeated nowhere', async (_name, input) => {
      const { everything, result } = await everythingFrom(input);
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'invalid_filter' } },
      });
      expect(nsf.requests).toHaveLength(0);
      expectNone(everything, markers);
    });

    it.each(['award_type', 'status', 'sort'])(
      'is refused in %s and repeated nowhere',
      async (name) => {
        const { everything, result } = await everythingFrom({ [name]: contact });
        expect(result.structuredContent).toMatchObject({
          error: { code: JsonRpcErrorCode.InvalidParams },
        });
        expectNone(everything, markers);
      },
    );
  });
});
