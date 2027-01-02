/**
 * @fileoverview Follows a marker in every contact field of an award row, in every kind of broken
 * answer, and in every filter through `nsf_analyze_funding`. None may reach a place it does not
 * belong.
 * @module tests/tools/analyze-funding.leak.test
 */

import { inspect } from 'node:util';
import { createMockContext, type MockContextLogger } from '@cyanheads/mcp-ts-core/testing';
import { logger } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import {
  type AnalysisInput,
  bareAwards,
  nsfSends,
  rawAwards,
  startAnalysis,
} from '../helpers/analysis.js';
import { awardsBody, type RawAward, rawAward, rawFellow } from '../helpers/award-rows.js';
import {
  AWARDS,
  notification,
  ORGANIZATIONS,
  queryOf,
  REFINE,
  settle,
  useFakeNsf,
  webPage,
} from '../helpers/fake-nsf.js';
import { rawPublication } from '../helpers/publication-rows.js';
import { textOf, unescapeMarkdown } from '../helpers/tool-results.js';

type Respond = () => Response;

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
  abstractText: 'Contact zyxAbstract@example.edu or 206-555-0121 about corals.',
  awardeeAddress: 'zyxAwardeeStreet 1',
  awardeeDistrict: 'zyxAwardeeDistrict',
  awardeeDistrictCode: 'zyxAwardeeDistrictCode',
  awardeePhone: '2065550111',
  awardeeZipCode: '999990112',
  coPDPI: ['Rowan Achterberg zyxCoPi@example.edu', 'Sasha Oyelaran (Former) zyxFormer@example.edu'],
  jrnl: [rawPublication({ artTitl: 'zyxPublication@example.edu', auth: 'zyxAuthor@example.edu' })],
  perfAddress: 'zyxPerfStreet 1',
  perfZipCode: '999990113',
  pi: ['Avery Q Lindqvist zyxPi@example.edu'],
  piEmail: 'zyxPiEmail@example.edu',
  poEmail: 'zyxPoEmail@example.gov',
  poPhone: '7035550115',
  projectOutComesReport: '<p>Write to zyxOut<b>comes@exam</b>ple.edu.</p>',
  title: 'Coral reefs, zyxTitle@example.edu, 206 555 0126',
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

/** Everything one call shows a client or writes down, as text. */
async function everythingFrom(input: AnalysisInput) {
  const { outcome } = await settle(() => startAnalysis(input));
  if (!outcome.ok) throw outcome.error;
  const result = outcome.value;

  // Called without the wrapper too, for its own log lines and for all that a thrown error carries.
  const ctx = createMockContext({ errors: analyzeFundingTool.errors });
  const parsed = analyzeFundingTool.input.parse(input);
  const direct = await settle(() => analyzeFundingTool.handler(parsed, ctx));
  const logs = [
    JSON.stringify((ctx.log as MockContextLogger).calls),
    inspect(logged, { depth: 6, maxStringLength: null }),
  ].join('\n');
  const everything = [
    JSON.stringify(result),
    inspect(direct.outcome, { depth: null, maxStringLength: null, showHidden: true }),
    logs,
  ].join('\n');
  return { everything, isError: Boolean(result.isError), logs, text: textOf(result) };
}

describe('contact details', () => {
  it('of an award to a university never leave the server', async () => {
    nsfSends(nsf, [rawAward(MARKED)]);
    const markers = markersOf(MARKED);
    expect(markers).toHaveLength(23);
    const { everything, isError, text } = await everythingFrom({ aln: '47.050' });
    expect(isError).toBe(false);
    // The award was read and counted.
    expect(text).toContain('Northfield State University');
    expectNone(everything, markers);
  });

  it('of a fellow never leave the server, name and home included', async () => {
    const raw = rawFellow({
      ...MARKED,
      awardeeAddress: '',
      awardeeCity: 'zyxHomeCity',
      awardeeDistrict: '00',
      awardeeName: 'Marisol zyxSurname',
      perfCity: 'zyxPerfCity',
      perfDistrict: '00',
      perfDistrictCode: 'VT00',
      perfLocation: 'zyxSurname, Marisol',
      piId: '000988776',
      piLastName: 'zyxSurname',
    });
    nsfSends(nsf, [raw]);
    const { everything, isError, text } = await everythingFrom({ aln: '47.050' });
    expect(isError).toBe(false);
    expect(text).toContain('Awards to individuals');
    // It is one of the largest awards, with its title masked and without its awardee.
    expect(unescapeMarkdown(text)).toContain(
      '| Coral reefs, [email withheld], [phone withheld] |  |',
    );
    expectNone(everything, [...markersOf(raw), 'VT00', 'Marisol', '000988776']);
  });

  it('of a person dropped from a district leave no trace of the person', async () => {
    const raw = rawFellow({
      ...MARKED,
      awardeeAddress: '',
      id: '2400009',
      piId: '000988776',
      transType: 'Standard Grant',
    });
    nsfSends(nsf, [rawAward(), raw]);
    const { everything, isError } = await everythingFrom({ performance_district: 'VT00' });
    expect(isError).toBe(false);
    expectNone(everything, [
      ...markersOf(raw),
      'Vantongeren',
      '2400009',
      '000988776',
      '"individuals"',
      'Vermont',
    ]);
  });

  it.each([
    ['money of the year', {}],
    ['money without a year', { fundsObligated: [], fundsObligatedAmt: '777123' }],
  ])('of a person with %s leave no trace in one year of a district', async (_case, money) => {
    const raw = rawFellow({
      ...MARKED,
      id: '2400009',
      piId: '000988776',
      transType: 'Standard Grant',
      ...money,
    });
    nsfSends(nsf, [rawAward(), raw], { isDated: true });
    const input = { fiscal_year: 2024, performance_district: 'VT00' };
    const { everything, isError } = await everythingFrom(input);
    expect(isError).toBe(false);
    expect(everything).toContain('"awards_read":1,');
    expect(everything).toContain('"unsplit_awards":{"award_count":0,"obligated":0}');
    expectNone(everything, [
      ...markersOf(raw),
      'Vantongeren',
      '2400009',
      '000988776',
      '777123',
      'Vermont',
    ]);
  });

  it('in a field of the wrong type are not logged', async () => {
    const raw = rawAward({
      ...MARKED,
      awardeeCity: ['zyxWrongCity@example.edu'],
      coPDPI: 'zyxWrongPeople@example.edu',
      date: 'zyxWrongDate@example.edu',
      fundsObligated: ['zyxWrongMoney@example.edu'],
    });
    nsfSends(nsf, [raw, rawAward({ id: '2400002' })]);
    const { everything, isError, logs } = await everythingFrom({ aln: '47.050' });
    expect(isError).toBe(false);
    expect(logs).toContain('fundsObligated');
    expect(logs).toContain('2400001');
    expectNone(everything, markersOf(raw));
  });

  it('are not in the error when most awards have unreadable money', async () => {
    const raw = rawAward({ ...MARKED, fundsObligated: ['zyxWrongMoney@example.edu'] });
    nsfSends(nsf, [raw]);
    const { everything, isError } = await everythingFrom({ aln: '47.050' });
    expect(isError).toBe(true);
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
    ['a notification about a value', () => notification('AwardAPI-004', `Bad value ${HELD}`)],
    ['a notification of an unknown kind', () => notification('AwardAPI-900', `Bad {${HELD}}`)],
    [
      'a network error',
      () => {
        // A runtime can quote the address of the request, and with it every filter.
        const address = 'https://api.nsf.gov/services/v1/awards.json?Keyword=zyxUrl';
        throw new TypeError(`Malformed_HTTP_Response fetching "${address}"`);
      },
    ],
  ];
  const markers = [...markersOf(HELD), 'zyxUrl'];

  it.each(BROKEN)('to the count is an error that repeats nothing of %s', async (_case, respond) => {
    nsf.answerAll(AWARDS, respond);
    const { everything, isError } = await everythingFrom({ aln: '47.050' });
    expect(isError).toBe(true);
    expectNone(everything, markers);
  });

  it.each(BROKEN)(
    'to every page is an error that repeats nothing of %s',
    async (_case, respond) => {
      nsfSends(nsf, rawAwards(300), { respond });
      const { everything, isError } = await everythingFrom({ aln: '47.050' });
      expect(isError).toBe(true);
      expectNone(everything, markers);
    },
  );

  it.each(BROKEN)('after some pages is logged without a word of %s', async (_case, respond) => {
    nsfSends(nsf, rawAwards(700), {
      msPerRow: 5,
      respond: (offset) => (offset >= 300 ? respond() : undefined),
    });
    const { everything, isError, logs, text } = await everythingFrom({ aln: '47.050' });
    expect(isError).toBe(false);
    expect(text).toContain('Read 300 of 700 awards');
    expect(logs).toContain('nsf_');
    expectNone(everything, markers);
  });

  it.each(BROKEN)(
    'to the count of a window is an error that repeats nothing of %s',
    async (_case, respond) => {
      nsf.answerAll(REFINE, respond);
      nsf.answerAll(AWARDS, (request) => {
        const { startDateEnd, startDateStart } = queryOf(request);
        return startDateEnd || startDateStart ? respond() : Response.json(awardsBody([], 10_000));
      });
      const { everything, isError } = await everythingFrom({ aln: '47.050' });
      expect(isError).toBe(true);
      expect(everything).not.toContain('cohort_too_large');
      expectNone(everything, markers);
    },
  );

  it.each(BROKEN)(
    'to the counts of a set that is too large costs only the counts: %s',
    async (_case, respond) => {
      nsfSends(nsf, [], { total: 10_000 });
      nsf.answerAll(REFINE, respond);
      nsf.answerAll(ORGANIZATIONS, respond);
      const { everything, isError } = await everythingFrom({ aln: '47.050' });
      expect(isError).toBe(true);
      expect(everything).toContain('cohort_too_large');
      expectNone(everything, markers);
    },
  );
});

describe('a filter', () => {
  const FILTERS: AnalysisInput = {
    aln: '47.050',
    award_date_from: '1987-06-05',
    awardee_name: 'zyxAwardee',
    awardee_uei: 'ZYXUEI000001',
    awardee_parent_uei: 'ZYXPARENT001',
    max_obligated: 987_654_321,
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
    '1987',
    '987654321',
  ];

  it('is not logged when the analysis works', async () => {
    nsfSends(nsf, rawAwards(3));
    const { isError, logs } = await everythingFrom({ ...FILTERS, top: 1_000 });
    expect(isError).toBe(false);
    expect(logs).toContain('nsf_analyze_funding');
    expectNone(logs, VALUES);
  });

  it('is not logged when its set is read in windows', async () => {
    nsf.answerAll(REFINE, () => webPage(500));
    nsfSends(nsf, bareAwards(10_000), {
      isDated: true,
      respond: (offset) => (offset >= 300 ? webPage(500) : undefined),
    });
    const { isError, logs, text } = await everythingFrom({
      ...FILTERS,
      start_date_from: '1987-06-05',
    });
    expect(isError).toBe(false);
    expect(text).toContain('Read 300 of 10,000 awards');
    expect(logs).toContain('nsf_unavailable');
    expectNone(logs, VALUES);
    expect(logs).not.toMatch(/awards\.json\?|Keyword=|startDate/);
  });

  it('is not logged when a page fails after others arrived', async () => {
    nsfSends(nsf, rawAwards(700), {
      msPerRow: 5,
      respond: (offset) => (offset >= 300 ? webPage(500) : undefined),
    });
    const { isError, logs } = await everythingFrom(FILTERS);
    expect(isError).toBe(false);
    expect(logs).toContain('nsf_unavailable');
    expectNone(logs, VALUES);
    expect(logs).not.toMatch(/awards\.json\?|Keyword=/);
  });

  it.each<[string, Respond]>([
    ['is down', () => webPage(500)],
    ['limits requests', () => new Response('', { status: 429 })],
    ['rejects the value', () => notification('AwardAPI-004', 'Bad zyxQuery')],
    ['rejects the name', () => notification('AwardAPI-002', 'Bad {Keyword} zyxQuery')],
    ['changed its format', () => new Response('zyxQuery')],
  ])('is in no error and no log when NSF %s', async (_case, respond) => {
    nsfSends(nsf, rawAwards(300), { respond });
    const { everything, isError, logs } = await everythingFrom(FILTERS);
    expect(isError).toBe(true);
    expectNone(everything, VALUES);
    expect(logs).not.toMatch(/awards\.json\?|Keyword=/);
  });

  it('is in no error and no log when it differs from those of the cursor', async () => {
    nsfSends(
      nsf,
      rawAwards(12, (index) => ({ ueiNumber: `ABCDEFGHJK${10 + index}` })),
    );
    const { outcome } = await settle(() => startAnalysis({ aln: '47.050' }));
    if (!outcome.ok) throw outcome.error;
    const { cursor } = outcome.value.structuredContent as { cursor: string };
    const { everything, isError } = await everythingFrom({ ...FILTERS, cursor });
    expect(isError).toBe(true);
    expect(everything).toContain('cursor_mismatch');
    expectNone(everything, VALUES);
    // A cursor opens the analysis, so it is not written down either.
    expect(inspect(logged, { depth: 6, maxStringLength: null })).not.toContain(cursor);
  });
});

it.each(['zyxReef@example.edu', '206-555-0128'])(
  '%s in a filter is refused before any request and repeated nowhere',
  async (contact) => {
    for (const input of [
      { query: `coral ${contact}` },
      { awardee_name: contact },
      { person_last_name: contact },
      { programs: ['CAREER', contact] },
    ]) {
      const { everything, isError } = await everythingFrom(input);
      expect(isError).toBe(true);
      expectNone(everything, markersOf(contact));
    }
    expect(nsf.requests).toHaveLength(0);
  },
);

describe('a performance_site and an awardee_country', () => {
  it('that find a fellow at home leave no trace of the place', async () => {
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
    nsfSends(nsf, [raw]);
    const { everything, isError, text } = await everythingFrom({
      awardee_country: 'United States',
      performance_site: 'Marisol',
    });
    expect(isError).toBe(false);
    expect(text).toContain('Awards to individuals');
    expectNone(everything, [...markersOf(raw), 'NH01', 'New Hampshire', 'Sweden', 'Vantongeren']);
  });

  it('are not logged, and are refused with a contact detail in them', async () => {
    nsfSends(nsf, rawAwards(3));
    const { isError, logs } = await everythingFrom({
      awardee_country: 'Turkmenistan',
      performance_country: 'Uzbekistan',
      performance_site: 'zyxSite',
      top: 1_000,
    });
    expect(isError).toBe(false);
    expect(logs).toContain('nsf_analyze_funding');
    expectNone(logs, ['zyxSite', 'Turkmenistan', 'Uzbekistan']);

    for (const input of ['awardee_country', 'performance_country', 'performance_site']) {
      const refused = await everythingFrom({ [input]: 'zyxSite@example.edu' });
      expect(refused.isError).toBe(true);
      expectNone(refused.everything, ['zyxSite']);
    }
  });
});
