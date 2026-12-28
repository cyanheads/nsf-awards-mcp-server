/**
 * @fileoverview Follows a marker in every contact field of an award row, and in every kind of broken
 * answer, through `nsf_get_awards`. None may reach a result, an error, or a log.
 * @module tests/tools/get-awards.leak.test
 */

import { inspect } from 'node:util';
import {
  createMockContext,
  type MockContextLogger,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { logger } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAwardsTool } from '@/mcp-server/tools/definitions/get-awards.tool.js';
import { awardsBody, type RawAward, rawAward, rawFellow } from '../helpers/award-rows.js';
import { AWARDS, notification, settle, useFakeNsf, webPage } from '../helpers/fake-nsf.js';
import { rawPublication } from '../helpers/publication-rows.js';
import { textOf } from '../helpers/tool-results.js';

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

/** Values that name a person's inbox, phone, or address. Each holds a marker of its own. */
const CONTACT_FIELDS = {
  awardeeAddress: 'zyxAwardeeStreet 1',
  awardeeDistrict: 'zyxAwardeeDistrict',
  awardeeDistrictCode: 'zyxAwardeeDistrictCode',
  awardeePhone: '2065550111',
  awardeeZipCode: '999990112',
  perfAddress: 'zyxPerfStreet 1',
  perfZipCode: '999990113',
  piEmail: 'zyxPiEmail@example.edu',
  piId: '000900114',
  poEmail: 'zyxPoEmail@example.gov',
  poPhone: '7035550115',
};

/** Free text and lists of people that hold a contact detail among other words. */
const CONTACTS_IN_TEXT = {
  abstractText:
    'Contact zyxAbstract@example.edu or 206-555-0121 about corals, zyxAbstractEntity&#64;example.edu, zyxAbstractTwice&amp;#64;example.edu, or zyxAbs<i>tractTag</i>@example.edu.',
  coPDPI: [
    'Rowan Achterberg zyxCoPi@example.edu',
    'Sasha Oyelaran (Former) zyxFormer@example.edu',
    'Imre Castellane (206) 555-0129   zyxMailbox/OMNET',
    'Imre Castellane zyxCoPiEntity&#64;example.edu',
  ],
  jrnl: [
    rawPublication({
      artTitl: 'Reefs (zyxPubTitle@example.edu)',
      auth: 'Lindqvist, Avery; zyxPubAuthor [at] example.edu; (206) 555-0122',
      authId: 'zyxAuthorId',
      dgtlObjId: 'zyxPubIdentifier@example.edu',
      jrnlTitl: 'Reef Letters +1 206 555 0123',
      srceUri: 'https://example.edu/reefs?author=zyxPubUrl%40example.edu',
    }),
    rawPublication({
      artPageNum: 'zyxPagesEntity&#64;example.edu',
      artTitl:
        'Tides (zyxTitleEntity&#64;example.edu, zyxTitleTwice&amp;#64;example.edu, zyxTit<i>leTag</i>@example.edu, zyxTitleSign <b>@</b> example.edu)',
      auth: 'Lindqvist, Avery; zyxAuthorEntity&commat;example.edu; zyxAut<sup>horTag</sup>@example.edu; 206&#45;555&#45;0128',
      dgtlObjId: 'zyxIdentifierEntity&#64;example.edu',
      endPageNum: '',
      jrnlTitl: 'Tide Letters zyxJournalEntity&#64;example.edu zyxJour<i>nalTag</i>@example.edu',
      jrnlVol: 'zyxVolumeEntity&#64;example.edu',
      jrnlYr: 'zyxYearEntity&#64;example.edu',
      srceUri: 'https://example.edu/reefs?author=zyxUrlEntity&#64;example.edu',
    }),
  ],
  pi: ['Avery Q Lindqvist zyxPi@example.edu'],
  projectOutComesReport:
    '<p>Write to zyxOut<b>comes@exam</b>ple.edu or 206.555.0124.</p><p><a href="mailto:zyxMailto@example.edu">Avery</a> <a href="tel:2065550125">Office</a> <a href="https://example.edu/?m=zyxLink@example.edu">Lab</a></p><img src="/zyxImage@example.edu.jpg" alt="zyxAlt@example.edu"><!-- zyxComment --><p>Or zyxReportEntity&#64;example.edu, zyxReportTwice&amp;#64;example.edu.</p>',
  title:
    'Coral reefs, zyxTitle@example.edu, 206 555 0126, zyxAwardEntity&#64;example.edu, zyxAwardTwice&amp;#64;example.edu, zyxAw<i>ardTag</i>@example.edu',
};

/** Fields NSF could add, and the copy of the publications that the server ignores. */
const UNMAPPED_FIELDS = {
  piHomeAddress: 'zyxUnmappedAddress',
  piOrcid: { mail: 'zyxUnmappedNested' },
  publicationResearch: [{ auth: 'zyxPublicationResearch@example.edu' }],
};

/** Every marker in a value: a word that starts with `zyx`, or the digits of a number. */
function markersOf(value: unknown): string[] {
  const text = JSON.stringify(value);
  return [
    ...new Set([
      ...(text.match(/zyx\w+/g) ?? []),
      // The last four digits of each phone number, ZIP code, and ID above are used only once.
      ...(text.match(/01[12]\d\b/g) ?? []),
    ]),
  ];
}

/** Everything one call shows a client or writes down, as text. */
async function everythingFrom(respond: (request: Request) => Response) {
  nsf.answerAll(AWARDS, respond);
  const input = {
    ids: ['2400001'],
    include: ['publications' as const, 'project_outcomes' as const],
  };
  const { outcome } = await settle(() => runToolContract(getAwardsTool, input));
  if (!outcome.ok) throw outcome.error;

  // Called without the wrapper too, for its own log lines and for all that a thrown error carries.
  const ctx = createMockContext({ errors: getAwardsTool.errors });
  const direct = await settle(() => getAwardsTool.handler(getAwardsTool.input.parse(input), ctx));
  const everything = [
    JSON.stringify(outcome.value),
    inspect(direct.outcome, { depth: null, maxStringLength: null, showHidden: true }),
    JSON.stringify((ctx.log as MockContextLogger).calls),
    inspect(logged, { depth: 6, maxStringLength: null }),
  ].join('\n');
  return {
    everything,
    isError: Boolean(outcome.value.isError),
    output: outcome.value.structuredContent,
    text: textOf(outcome.value),
  };
}

function expectNone(everything: string, markers: string[]): void {
  expect(markers.length).toBeGreaterThan(0);
  expect(
    markers.filter((marker) => everything.toLowerCase().includes(marker.toLowerCase())),
  ).toEqual([]);
}

describe('contact details', () => {
  const row = (base: (overrides: RawAward) => RawAward, overrides: RawAward = {}) =>
    base({
      id: '2400001',
      ...CONTACT_FIELDS,
      ...CONTACTS_IN_TEXT,
      ...UNMAPPED_FIELDS,
      ...overrides,
    });

  it('of an award to a university never leave the server', async () => {
    const raw = row(rawAward);
    const markers = markersOf([CONTACT_FIELDS, CONTACTS_IN_TEXT, UNMAPPED_FIELDS]);
    expect(markers).toHaveLength(61);
    const { everything, isError, text } = await everythingFrom(() =>
      Response.json(awardsBody([raw])),
    );
    expect(isError).toBe(false);
    // The words around each detail do arrive, so the row was read and shown in full.
    for (const kept of [
      'about corals',
      'Reefs (',
      'Reef Letters',
      'Tides (',
      'Tide Letters',
      'Imre Castellane',
      'Rowan Achterberg',
      'Sasha Oyelaran',
      'Write to',
      'Lab',
    ])
      expect(text).toContain(kept);
    expectNone(everything, markers);
  });

  it('of a fellow never leave the server, home city and district included', async () => {
    const home = {
      awardeeAddress: '',
      awardeeCity: 'zyxHomeCity',
      awardeeDistrict: '00',
      perfCity: 'zyxPerfCity',
      perfCountryCode: 'SW',
      perfDistrict: '00',
    };
    const raw = row(rawFellow, { ...home, perfDistrictCode: 'VT00' });
    const { everything, isError, text } = await everythingFrom(() =>
      Response.json(awardsBody([raw])),
    );
    expect(isError).toBe(false);
    expect(text).toContain('Marisol Vantongeren (person, VT, United States)');
    expectNone(everything, [...markersOf(raw), 'VT00', 'Sweden']);
  });

  it('of a fellow whose site is their name without its initial leave no site', async () => {
    const raw = row(rawFellow, {
      awardeeAddress: '',
      awardeeCity: 'zyxHomeCity',
      awardeeName: 'Vantongeren MarisolJ',
      pdPIName: 'Marisol J Vantongeren',
      perfCity: 'zyxPerfCity',
      perfCountryCode: 'SW',
      perfDistrictCode: 'NH01',
      perfStateCode: 'NH',
    });
    const { everything, isError, text } = await everythingFrom(() =>
      Response.json(awardsBody([raw])),
    );
    expect(isError).toBe(false);
    expect(text).toContain('Vantongeren MarisolJ (person, VT, United States)');
    expect(everything).not.toMatch(/\bNH\b|Performance site|"performance_site":\{/);
    expectNone(everything, [...markersOf(raw), 'NH01', 'Sweden', 'Vantongeren, Marisol']);
  });

  it('in a field of the wrong type are not logged', async () => {
    const raw = row(rawAward, {
      awardeeCity: ['zyxWrongCity@example.edu'],
      coPDPI: 'zyxWrongPeople@example.edu',
      date: 'zyxWrongDate@example.edu',
      fundsObligated: ['zyxWrongMoney@example.edu'],
      jrnl: [{ artTitl: { text: 'zyxWrongPublication@example.edu' } }],
    });
    const { everything, isError } = await everythingFrom(() => Response.json(awardsBody([raw])));
    expect(isError).toBe(false);
    expect(everything).toContain('fundsObligated');
    expectNone(everything, markersOf(raw));
  });

  it('never leaks across paged publication slices', async () => {
    const raw = row(rawAward);
    const markers = markersOf([CONTACT_FIELDS, CONTACTS_IN_TEXT, UNMAPPED_FIELDS]);
    nsf.answerAll(AWARDS, () => Response.json(awardsBody([raw])));
    const result = await settle(() =>
      runToolContract(getAwardsTool, {
        ids: ['2400001'],
        include: ['publications'],
        publications_limit: 1,
        publications_offset: 1,
      }),
    );
    if (!result.outcome.ok) throw result.outcome.error;
    expect(result.outcome.value.isError).toBeFalsy();
    const text = textOf(result.outcome.value);
    expect(text).toContain('Tides (');
    expectNone(JSON.stringify(result.outcome.value), markers);
  });

  it('masks encoded contacts in rejected identifiers and keeps unrelated escapes intact', async () => {
    const jrnl = [
      { dgtlObjId: '10.1234/good, 10.5678/zyxUser%40example.edu,10.7777/safe%2Fpart' },
      { dgtlObjId: 'zyxWide%EF%BC%A0example%2Eedu zyxPlain@example.edu' },
      { dgtlObjId: 'Call %2B1%20206%20555%200121' },
      { dgtlObjId: 'https://example.edu/a%20b%zz' },
    ];
    const { everything, output, text } = await everythingFrom(() =>
      Response.json(awardsBody([rawAward({ jrnl })])),
    );
    expectNone(everything, markersOf(jrnl));
    expect(output).toMatchObject({
      awards: [
        {
          publications: [
            {
              doi: '10.1234/good',
              additional_dois: ['10.7777/safe%2fpart'],
              other_identifier: '10.5678/[email withheld]',
            },
            { other_identifier: '[email withheld] [email withheld]' },
            { other_identifier: 'Call [phone withheld]' },
            { other_identifier: 'https://example.edu/a%20b%zz' },
          ],
        },
      ],
    });
    expect(text).toContain('doi:10.1234/good · doi:10.7777/safe%2fpart');
    expect(text.match(/email withheld/g)).toHaveLength(3);
    expect(text).toContain('phone withheld');
  });

  it('masks contact-bearing DOIs independently of their neighbors', async () => {
    const dgtlObjId =
      '10.5555/zyxFirst&#64;example.edu,10.5555/safe, 10.5555/zyxLast@example.edu,10.5555/next';
    const raw = rawAward({ jrnl: [{ dgtlObjId }] });
    const { everything, isError, output, text } = await everythingFrom(() =>
      Response.json(awardsBody([raw])),
    );
    expect(isError).toBe(false);
    expectNone(everything, markersOf(dgtlObjId));
    expect(text).toContain('doi:10.5555/safe · doi:10.5555/next');
    expect(text.match(/email withheld/g)).toHaveLength(2);
    expect(output).toMatchObject({
      awards: [
        {
          publications: [
            {
              doi: '10.5555/safe',
              additional_dois: ['10.5555/next'],
              other_identifier: '10.5555/[email withheld], 10.5555/[email withheld]',
            },
          ],
        },
      ],
    });
  });
});

describe('a broken answer', () => {
  const HELD = 'zyxPage@example.edu, 206-555-0127, zyxStreet';

  it.each([
    ['a page with status 500', () => webPage(500, HELD)],
    ['a page with status 403', () => webPage(403, HELD)],
    ['a page with status 200', () => webPage(200, HELD)],
    ['plain text with status 429', () => new Response(HELD, { status: 429 })],
    ['malformed JSON', () => new Response(`{"response": {"award": [{"piEmail": "${HELD}" oops`)],
    ['text that is no JSON at all', () => new Response(HELD)],
    ['JSON of another shape', () => Response.json({ error: HELD })],
    [
      'an award without its status',
      () => Response.json(awardsBody([rawAward({ activeAwd: undefined, piEmail: HELD })])),
    ],
    [
      'a notification of an unknown kind',
      () => notification('AwardAPI-900', `Failed for {${HELD}}`),
    ],
    ['a notification about a value', () => notification('AwardAPI-004', `Bad value ${HELD}`)],
    ['a notification about a parameter', () => notification('AwardAPI-002', `Bad {id} ${HELD}`)],
    [
      'a network error',
      (request: Request) => {
        throw new TypeError(`Malformed_HTTP_Response fetching "${request.url}&contact=zyxUrl"`);
      },
    ],
  ])('is an error that repeats nothing of %s', async (_case, respond) => {
    const { everything, isError } = await everythingFrom(respond);
    expect(isError).toBe(true);
    expectNone(everything, [...markersOf(HELD), 'zyxUrl']);
  });

  it('is logged without the address of the request', async () => {
    await everythingFrom(() => webPage(500));
    expect(logged.length).toBeGreaterThan(0);
    expect(inspect(logged, { depth: 6, maxStringLength: null })).not.toMatch(
      /awards\.json\?|id=2400001/,
    );
  });
});
