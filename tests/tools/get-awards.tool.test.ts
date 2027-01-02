/**
 * @fileoverview Tests for `nsf_get_awards` against a fake NSF.
 * @module tests/tools/get-awards.tool.test
 */

import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext,
  getEnrichment,
  type MockContextLogger,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAwardsTool } from '@/mcp-server/tools/definitions/get-awards.tool.js';
import type { AwardDetail } from '@/services/nsf/award-mapper.js';
import {
  awardsBody,
  cutReport,
  type RawAward,
  rawAward,
  rawFellow,
  rawReport,
} from '../helpers/award-rows.js';
import {
  AWARDS,
  failure,
  neverAnswer,
  notification,
  queryOf,
  succeed,
  useFakeNsf,
  webPage,
} from '../helpers/fake-nsf.js';
import { rawPublication } from '../helpers/publication-rows.js';
import { leavesOf, successOf, textOf, unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();

interface Output {
  awards: AwardDetail[];
  deferred_ids: string[];
  not_found: { id: string; reason: string }[];
  notice?: string;
}

/** Makes NSF hold these awards. It sends the ones a request names, `pageSize` at most. */
function nsfHolds(rows: RawAward[], pageSize = Number.POSITIVE_INFINITY): void {
  nsf.answerAll(AWARDS, (request) => {
    const wanted = new Set(queryOf(request).id?.split(','));
    const found = rows.filter(({ id }) => wanted.has(String(id)));
    return Response.json(awardsBody(found.slice(0, pageSize), found.length));
  });
}

async function getAwards(
  ids: string[],
  include?: ('project_outcomes' | 'publications')[],
  paging?: { publications_limit?: number; publications_offset?: number },
) {
  const result = await succeed(() =>
    runToolContract(getAwardsTool, { ids, ...(include && { include }), ...paging }),
  );
  return successOf<Output>(result);
}

/** Numbered citations for publication-paging tests. */
const citations = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    rawPublication({ artTitl: `Citation ${i + 1}`, parPblcId: String(10_500_001 + i) }),
  );

const UNREADABLE =
  'Some entries are not award numbers. Send each as seven digits, such as 1420634, or with its division, such as DMR-1420634.';
const UNKNOWN =
  'Some numbers match no award. NSF lists only funded awards; search by title or awardee with nsf_search_awards.';

/** Seven-digit award numbers from 2500000 up. */
const numbers = (count: number) =>
  Array.from({ length: count }, (_, index) => String(2_500_000 + index));

describe('description', () => {
  it('states obligated_amount is net of money NSF took back while reported_obligated can still include it', () => {
    const description = getAwardsTool.description;
    expect(description).not.toMatch(/including money NSF took back/i);
    expect(description).toContain(
      'obligated_amount uses the yearly sum, net of money NSF took back',
    );
    expect(description).toContain('rounding');
    expect(description).toContain('missing lines');
    expect(description).toMatch(/reported_obligated[^.]*can still include money NSF took back/);
  });
});

describe('award numbers', () => {
  it.each([
    ['2400001', '2400001'],
    ['DMR-2400001', '2400001'],
    ['dmr-2400001', '2400001'],
    ['NSF 2400001', '2400001'],
    ['  2400001  ', '2400001'],
    ['https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2400001', '2400001'],
    ['https://www.nsf.gov/awardsearch/showAward?AWD_ID=2400001&HistoricalAwards=false', '2400001'],
    ['nsf.gov/awardsearch/showAward?AWD_ID=2400001', '2400001'],
    ['ASST_NON_2400001_049', '2400001'],
    ['ASST_NON_2400001_4900', '2400001'],
    ['644371', '0644371'],
    ['44371', '0044371'],
    ['DMR-644371', '0644371'],
    ['0644371', '0644371'],
    ['64E5091', '64E5091'],
    ['000c055', '000C055'],
    ['ASST_NON_64E5091_049', '64E5091'],
    ['https://www.nsf.gov/awardsearch/show-award/?AWD_ID=000C055', '000C055'],
    ['DMR2400001', '2400001'],
    ['NSF2400001', '2400001'],
    ['BSF-2014279', '2014279'],
    ['MR 0723032', '0723032'],
    ['DMS-070769', '0070769'],
    ['nsf23561', '0023561'],
    ['GO-16300', '0016300'],
    ['https://www.nsf.gov/awardsearch/showAward?AWD_ID=923988', '0923988'],
    [
      'https://www.nsf.gov/awardsearch/showAward?AWD_ID=2400001&amp;HistoricalAwards=false',
      '2400001',
    ],
    ['https://www.nsf.gov/awardsearch/showAward?AWD_ID=2400001 (accessed May 5, 2026)', '2400001'],
  ])('%j is read as %s', async (id, number) => {
    nsfHolds([rawAward({ id: number })]);
    const { output } = await getAwards([id]);
    expect(queryOf(nsf.requests[0])).toMatchObject({ id: number, rpp: '1' });
    expect(output.awards.map((award) => award.id)).toEqual([number]);
    expect(output.not_found).toEqual([]);
  });

  it('and a section can each be sent as a lone string', async () => {
    nsfHolds([rawAward({ id: '2400001' })]);
    const input = { ids: 'DMR-2400001', include: 'publications' } as unknown as Parameters<
      typeof runToolContract<typeof getAwardsTool>
    >[1];
    const result = await succeed(() => runToolContract(getAwardsTool, input));
    expect(result.structuredContent).toMatchObject({ awards: [{ id: '2400001' }], not_found: [] });
  });

  it.each([
    'coral reefs',
    'corals',
    'CORALS7',
    '64E50911',
    '4437',
    '24000011',
    '2400001 2400002 coral',
    'https://www.example.com/?AWD_ID=2400001',
    'https://www.nsf.gov/awardsearch/?AWD_ID=24000011',
    'R01-CA-2400001-02',
    'BK2010045',
    'HL103428',
    '2400001-2400009',
    'https://api.nsf.gov.example.com/services/v1/awards/2400001.json',
    '',
  ])('%j is not one, and NSF is not asked', async (id) => {
    const { output, text } = await getAwards([id]);
    expect(output).toMatchObject({
      awards: [],
      deferred_ids: [],
      not_found: [{ id, reason: 'not_an_award_number' }],
      notice: UNREADABLE,
    });
    expect(text).toContain('not_an_award_number');
    expect(unescapeMarkdown(text)).toContain(UNREADABLE);
    expect(nsf.requests).toHaveLength(0);
  });

  it.each([
    ['DMR\u20132400001 and NSF Award No. 2400002', ['2400001', '2400002']],
    ['DMS-24-00001; 2400002', ['2400001', '2400002']],
    ['https://api.nsf.gov/services/v1/awards/2400001.json', ['2400001']],
  ])('are read out of %j', async (id, expected) => {
    nsfHolds(expected.map((number) => rawAward({ id: number })));
    const { output } = await getAwards([id]);
    expect(queryOf(nsf.requests[0]).id).toBe(expected.join(','));
    expect(output.awards.map((award) => award.id)).toEqual(expected);
    expect(output).toMatchObject({ deferred_ids: [], not_found: [] });
    expect(output.notice).toBeUndefined();
  });

  it('come back in the order asked for, each once', async () => {
    nsfHolds(['2500001', '2500002', '2500003'].map((id) => rawAward({ id })));
    const { output } = await getAwards([
      '2500003',
      'NSF 2500001',
      '2500003',
      '2500002',
      'DMR-2500001',
    ]);
    expect(output.awards.map(({ id }) => id)).toEqual(['2500003', '2500001', '2500002']);
    expect(nsf.requests).toHaveLength(1);
    expect(queryOf(nsf.requests[0])).toMatchObject({ id: '2500003,2500001,2500002', rpp: '3' });
  });

  it('that match nothing are told apart from text that is no number', async () => {
    nsfHolds([rawAward()]);
    const { output, text } = await getAwards(['coral', '9999999', '2400001']);
    expect(output.awards).toHaveLength(1);
    expect(output.not_found.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: '9999999', reason: 'no_such_award' },
      { id: 'coral', reason: 'not_an_award_number' },
    ]);
    expect(output.notice).toBe(`${UNREADABLE} ${UNKNOWN}`);
    expect(text).toMatch(/9999999 \(no\\?_such\\?_award\)/);
    expect(text).toMatch(/coral \(not\\?_an\\?_award\\?_number\)/);
  });

  it('that are no numbers are listed once each', async () => {
    const { output, text } = await getAwards(['coral', ' coral ', 'reef', 'coral']);
    expect(output.not_found).toEqual([
      { id: 'coral', reason: 'not_an_award_number' },
      { id: 'reef', reason: 'not_an_award_number' },
    ]);
    expect(text.match(/coral/g)).toHaveLength(1);
  });

  it('past the first 75 are deferred', async () => {
    const ids = numbers(76);
    nsfHolds(ids.map((id) => rawAward({ id })));
    const { output, text } = await getAwards(ids);
    expect(output.awards.map(({ id }) => id)).toEqual(ids.slice(0, 75));
    expect(output.deferred_ids).toEqual(['2500075']);
    expect(output.not_found).toEqual([]);
    expect(output.notice).toBe(
      'Read the first 75 numbers; call again with deferred_ids for the rest.',
    );
    expect(queryOf(nsf.requests[0]).rpp).toBe('75');
    expect(queryOf(nsf.requests[0]).id?.split(',')).toHaveLength(75);
    expect(text).toContain('2500075');
  });

  it('up to 75 are all read, whatever else is in the list', async () => {
    const ids = numbers(75);
    nsfHolds(ids.map((id) => rawAward({ id })));
    const { output } = await getAwards(['coral', ...ids, ...ids]);
    expect(output.awards).toHaveLength(75);
    expect(output.deferred_ids).toEqual([]);
    expect(output.notice).toBe(UNREADABLE);
  });

  it('are counted, not entries, toward the first 75', async () => {
    const ids = numbers(80);
    nsfHolds(ids.map((id) => rawAward({ id })));
    const { output } = await getAwards([ids.join(', ')]);
    expect(output.awards.map(({ id }) => id)).toEqual(ids.slice(0, 75));
    expect(output.deferred_ids).toEqual(ids.slice(75));
    expect(output.not_found).toEqual([]);
  });

  it('in one entry can be more than a second call takes as entries', async () => {
    const ids = numbers(1_076);
    nsfHolds(ids.map((id) => rawAward({ id })));
    const full = await getAwards([ids.slice(0, 1_075).join(' ')]);
    expect(full.output.deferred_ids).toHaveLength(1_000);
    expect(full.output.notice).toBe(
      'Read the first 75 numbers; call again with deferred_ids for the rest.',
    );
    const over = await getAwards([ids.join(' ')]);
    expect(over.output.deferred_ids).toHaveLength(1_001);
    expect(over.output.notice).toBe(
      'Read the first 75 numbers; call again with deferred_ids, 1,000 at a time, for the rest.',
    );
  });

  it('NSF leaves off a short page are deferred, never called unknown', async () => {
    const ids = numbers(80);
    nsfHolds(
      ids.map((id) => rawAward({ id })),
      25,
    );
    const { output } = await getAwards(ids);
    expect(output.awards.map(({ id }) => id)).toEqual(ids.slice(0, 25));
    expect(output.not_found).toEqual([]);
    expect(output.deferred_ids).toEqual(ids.slice(25));
    expect(output.notice).toContain('deferred_ids');
  });

  it('must number 1 to 1,000', async () => {
    for (const ids of [[], numbers(1_001)])
      expect(await runToolContract(getAwardsTool, { ids })).toMatchObject({
        isError: true,
        structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
      });
    nsfHolds([]);
    const { output } = await getAwards(numbers(1_000));
    expect(output.not_found).toHaveLength(75);
    expect(output.deferred_ids).toHaveLength(925);
  });
});

describe('a number that might be another award', () => {
  const check = (readings: string) => `Check that these are the awards you meant: ${readings}.`;

  it.each([
    ['923988', '923988 read as 0923988'],
    ['BSF-2014279', 'BSF-2014279 read as 2014279'],
    ['dbio-722538', 'dbio-722538 read as 0722538'],
    ['nsf23561', 'nsf23561 read as 0023561'],
    ['NSF Award No.  923988', 'NSF Award No. 923988 read as 0923988'],
  ])('is named with what was sent: %j', async (id, reading) => {
    nsfHolds([rawAward({ id: reading.slice(-7) })]);
    const { output, text } = await getAwards([id]);
    expect(output.awards.map((award) => award.id)).toEqual([reading.slice(-7)]);
    expect(output.notice).toBe(check(reading));
    expect(unescapeMarkdown(text)).toContain(check(reading));
  });

  it.each([
    ['another division', 'DGE-114747', { dirAbbr: 'EDU', divAbbr: 'EES' }, ' (EES)'],
    ['a division beside a program', 'CAREER DGE-114747', { divAbbr: 'EES' }, ' (EES)'],
    ['its own division', 'DGE-114747', { dirAbbr: 'EDU', divAbbr: 'DGE' }, ''],
    ['its own directorate', 'EDU-114747', { dirAbbr: 'EDU', divAbbr: 'EES' }, ''],
    ['two divisions, one its own', 'CNS/DGE-114747', { divAbbr: 'DGE' }, ''],
    ['a division NSF renamed', 'HRD-114747', { divAbbr: 'EES' }, ''],
    ['a division when NSF gives none', 'DGE-114747', { dirAbbr: '', divAbbr: '' }, ''],
  ])('sent with the letters of %s: %j', async (_name, id, offices, division) => {
    nsfHolds([rawAward({ id: '0114747', ...offices })]);
    const { output } = await getAwards([id]);
    expect(output.notice).toBe(check(`${id} read as 0114747${division}`));
  });

  it("is named when another funder prints its grants with NSF's letters", async () => {
    nsfHolds([rawAward({ divAbbr: 'CCF', id: '1114791' })]);
    const { output } = await getAwards(['OPP1114791']);
    expect(output.notice).toBe(check('OPP1114791 read as 1114791 (CCF)'));
  });

  it("is not one of seven digits with NSF's letters, whatever its division", async () => {
    nsfHolds([rawAward({ divAbbr: 'MRS', id: '1420634' })]);
    const { output } = await getAwards(['DMR-1420634', 'OPP-1420634', '1420634']);
    expect(output.awards).toHaveLength(1);
    expect(output.notice).toBeUndefined();
  });

  it('has no doubtful notice for closed NSF division prefixes', async () => {
    nsfHolds([
      rawAward({ divAbbr: 'IIS', id: '9411306' }),
      rawAward({ divAbbr: 'CNS', id: '9527163' }),
      rawAward({ divAbbr: 'CNS', id: '9810444' }),
    ]);
    const { output } = await getAwards([
      'IRI9411306',
      'NCR9527163',
      'NSF Cooperative Agreement IRI-9411306',
      'IRI-9411306',
      'NCR-9527163',
      'ANIR-9810444',
    ]);
    expect(output.awards.map(({ id }) => id)).toEqual(['9411306', '9527163', '9810444']);
    expect(output.not_found).toEqual([]);
    expect(output.notice).toBeUndefined();
  });

  it('is named once for each way it was sent, in the place of the first', async () => {
    nsfHolds([rawAward({ id: '0923988' }), rawAward({ id: '2400002' })]);
    const { output } = await getAwards(['0923988', '2400002', '923988', 'XY-0923988', '923988']);
    expect(output.awards.map(({ id }) => id)).toEqual(['0923988', '2400002']);
    expect(output.notice).toBe(check('923988 read as 0923988, XY-0923988 read as 0923988'));
  });

  it('is only unknown when NSF has no such award', async () => {
    nsfHolds([]);
    const { output } = await getAwards(['DMS-070769']);
    expect(output.not_found).toEqual([{ id: '0070769', reason: 'no_such_award' }]);
    expect(output.notice).toBe(UNKNOWN);
  });

  it('is told in order with entries that are unreadable, unknown, and not read yet', async () => {
    const ids = numbers(73);
    nsfHolds([...ids.map((id) => rawAward({ id })), rawAward({ id: '0923988' })]);
    const { output } = await getAwards([
      '923988',
      'coral',
      '9999999',
      ...ids,
      'BSF-2014279',
      'DGE-114747',
    ]);
    expect(output.awards).toHaveLength(74);
    expect(output.deferred_ids).toEqual(['2014279', '0114747']);
    expect(output.not_found).toEqual([
      { id: '9999999', reason: 'no_such_award' },
      { id: 'coral', reason: 'not_an_award_number' },
    ]);
    expect(output.notice).toBe(
      `Read the first 75 numbers; call again with deferred_ids for the rest. ${check('923988 read as 0923988')} ${UNREADABLE} ${UNKNOWN}`,
    );
  });

  it('is not named when NSF left it off a short page', async () => {
    nsfHolds([rawAward({ id: '2400001' }), rawAward({ id: '0923988' })], 1);
    const { output } = await getAwards(['2400001', '923988']);
    expect(output.deferred_ids).toEqual(['0923988']);
    expect(output.notice).toBe(
      'NSF sent only part of this batch; call again with deferred_ids for the rest.',
    );
  });
});

describe('a link with other numbers behind it', () => {
  const LINK = 'https://www.nsf.gov/awardsearch/showAward?AWD_ID=2400001';
  const other = (numbers: string) =>
    `Other numbers follow the link to ${numbers}, and only the linked award was read. Send any other award number as its own entry.`;

  it('gives the linked award and says that the others were not read', async () => {
    nsfHolds([rawAward({ id: '2400001' })]);
    const { output, text } = await getAwards([
      `${LINK}, 2415 Eisenhower Avenue, Alexandria, VA 22314`,
    ]);
    expect(output.awards.map((award) => award.id)).toEqual(['2400001']);
    expect(output.not_found).toEqual([]);
    expect(output.notice).toBe(other('2400001'));
    expect(unescapeMarkdown(text)).toContain(other('2400001'));
  });

  it('is named once, after a doubtful reading, and never with its text', async () => {
    nsfHolds([rawAward({ id: '2400001' }), rawAward({ id: '0923988' })]);
    const { output } = await getAwards([
      `${LINK} instead of 1454151?`,
      `${LINK} or 723495`,
      'https://www.nsf.gov/awardsearch/showAward?AWD_ID=923988, alindqvist@example.edu, 22314',
    ]);
    expect(output.awards.map((award) => award.id)).toEqual(['2400001', '0923988']);
    expect(output.notice).toBe(
      `Check that these are the awards you meant: 923988 read as 0923988. ${other('2400001, 0923988')}`,
    );
  });
});

describe('an entry that is no number', () => {
  const CONTACT = 'Avery Lindqvist, alindqvist@example.edu, 206-555-0100';

  it('comes back as sent, and reaches no log, error, or notice', async () => {
    const ctx = createMockContext({ errors: getAwardsTool.errors });
    const run = () => getAwardsTool.handler({ ids: [CONTACT, '2400001'], include: [] }, ctx);
    nsf.answer(AWARDS, () => Response.json(awardsBody([rawAward({ startDate: 'unreadable' })])));
    nsf.answerAll(AWARDS, () => webPage(503));

    const { not_found } = await succeed(run);
    expect(not_found).toEqual([{ id: CONTACT, reason: 'not_an_award_number' }]);
    expect(getEnrichment(ctx)).toEqual({ notice: UNREADABLE });

    const error = await failure(run);
    const logged = (ctx.log as MockContextLogger).calls;
    expect(logged.length).toBeGreaterThan(0);
    const { data, message } = error as McpError;
    expect(JSON.stringify([logged, data, message])).not.toMatch(/lindqvist|555-0100/i);
  });

  it('is never quoted from a link that is short of digits', async () => {
    nsfHolds([rawAward({ id: '0923988' })]);
    const { output } = await getAwards([
      'https://www.nsf.gov/alindqvist@example.edu?AWD_ID=923988',
    ]);
    expect(output.notice).toBe(
      'Check that these are the awards you meant: 923988 read as 0923988.',
    );
  });
});

describe('include', () => {
  const withSections = rawAward({
    jrnl: [rawPublication()],
    projectOutComesReport: '<p>Corals <b>recover</b>.</p>',
  });

  it('off leaves the long sections out and says what they would hold', async () => {
    nsfHolds([withSections]);
    const { output, text } = await getAwards(['2400001']);
    const [award] = output.awards;
    expect(award).toMatchObject({ has_project_outcomes: true, publication_count: 1 });
    expect(award).not.toHaveProperty('publications');
    expect(award).not.toHaveProperty('project_outcomes');
    expect(text).not.toMatch(/Heat tolerance|recover\*\*/);
    expect(output.notice).toBeUndefined();
  });

  it('adds only the section it names', async () => {
    nsfHolds([withSections]);
    const publications = (await getAwards(['2400001'], ['publications'])).output.awards[0];
    expect(publications?.publications).toHaveLength(1);
    expect(publications).not.toHaveProperty('project_outcomes');
    const outcomes = (await getAwards(['2400001'], ['project_outcomes'])).output.awards[0];
    expect(outcomes?.project_outcomes).toBe('Corals **recover**.');
    expect(outcomes).not.toHaveProperty('publications');
  });

  it('says when no award has what was asked for', async () => {
    nsfHolds([rawAward(), rawFellow()]);
    const { output } = await getAwards(
      ['2400001', '2400002'],
      ['publications', 'project_outcomes'],
    );
    expect(output.notice).toBe(
      'None of these awards lists publications. None of these awards has an outcomes report yet.',
    );
    expect(output.awards[0]?.publications).toEqual([]);
  });

  it('says nothing when one of the awards has it', async () => {
    nsfHolds([withSections, rawFellow()]);
    const { output } = await getAwards(
      ['2400001', '2400002'],
      ['publications', 'project_outcomes'],
    );
    expect(output.notice).toBeUndefined();
  });

  it('does not speak of awards when none was found', async () => {
    nsfHolds([]);
    const { output } = await getAwards(['2400001'], ['publications']);
    expect(output.notice).not.toContain('None of these awards');
  });

  it('takes no other name', async () => {
    const result = await runToolContract(getAwardsTool, {
      ids: ['2400001'],
      include: ['abstracts' as 'publications'],
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
    });
  });

  it('defaults to 100 citations per award and reports publications_next_offset for longer lists', async () => {
    nsfHolds([rawAward({ id: '1734006', jrnl: citations(120) })]);
    const { output, text } = await getAwards(['1734006'], ['publications']);
    const [award] = output.awards;
    expect(award?.publication_count).toBe(120);
    expect(award?.publications).toHaveLength(100);
    expect(award?.publications?.[0]?.title).toBe('Citation 1');
    expect(award?.publications?.[99]?.title).toBe('Citation 100');
    expect(award?.publications_next_offset).toBe(100);
    expect(output.notice).toBe(
      'More publications remain for 1734006; call again with publications_offset 100.',
    );
    expect(text).toContain('**Publications: 100 of 120**');
    expect(text).toContain('**Next publications offset:** 100');
  });
});

describe('publication paging', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('pages through a 564-citation award from first page through past-end', async () => {
    nsfHolds([rawAward({ id: '1734006', jrnl: citations(564) })]);

    const page1 = await getAwards(['1734006'], ['publications']);
    expect(page1.output.awards[0]).toMatchObject({
      publication_count: 564,
      publications_next_offset: 100,
    });
    expect(page1.output.awards[0]?.publications).toHaveLength(100);
    expect(page1.output.notice).toBe(
      'More publications remain for 1734006; call again with publications_offset 100.',
    );
    const plain1 = unescapeMarkdown(page1.text);
    for (const { path, value } of leavesOf(page1.output)) {
      if (typeof value === 'boolean') continue;
      const shown = /amount|obligated|estimated_total/.test(path)
        ? `${Number(value) < 0 ? '-' : ''}$${Math.abs(Number(value)).toLocaleString('en-US')}`
        : String(value);
      expect(plain1, path).toContain(shown);
    }

    const lastPage = await getAwards(['1734006'], ['publications'], {
      publications_limit: 100,
      publications_offset: 500,
    });
    expect(lastPage.output.awards[0]?.publication_count).toBe(564);
    expect(lastPage.output.awards[0]?.publications).toHaveLength(64);
    expect(lastPage.output.awards[0]?.publications?.[0]?.title).toBe('Citation 501');
    expect(lastPage.output.awards[0]?.publications?.[63]?.title).toBe('Citation 564');
    expect(lastPage.output.awards[0]).not.toHaveProperty('publications_next_offset');
    expect(lastPage.output.notice).toBeUndefined();
    expect(lastPage.text).toContain('**Publications: 64 of 564**');
    expect(lastPage.text).not.toContain('Next publications offset');

    const pastEnd = await getAwards(['1734006'], ['publications'], {
      publications_limit: 100,
      publications_offset: 564,
    });
    expect(pastEnd.output.awards[0]?.publication_count).toBe(564);
    expect(pastEnd.output.awards[0]?.publications).toEqual([]);
    expect(pastEnd.output.awards[0]).not.toHaveProperty('publications_next_offset');
    expect(pastEnd.output.notice).toBe(
      'publications_offset 564 is past the end of publications for 1734006.',
    );
    expect(pastEnd.text).toContain('**Publications: 0 of 564**');
  });

  it('slices each award independently in multi-award calls and names only affected awards', async () => {
    nsfHolds([
      rawAward({ id: '1734006', jrnl: citations(564) }),
      rawAward({ id: '1755125', jrnl: citations(165) }),
      rawAward({ id: '1454151', jrnl: citations(21) }),
      rawAward({ id: '2535322', jrnl: [] }),
    ]);

    const first = await getAwards(['1734006', '1755125', '1454151', '2535322'], ['publications']);
    expect(
      first.output.awards.map((a) => [a.id, a.publications?.length, a.publications_next_offset]),
    ).toEqual([
      ['1734006', 100, 100],
      ['1755125', 100, 100],
      ['1454151', 21, undefined],
      ['2535322', 0, undefined],
    ]);
    expect(first.output.notice).toBe(
      'More publications remain for 1734006, 1755125; call again with publications_offset 100.',
    );

    const second = await getAwards(['1734006', '1755125', '1454151', '2535322'], ['publications'], {
      publications_limit: 100,
      publications_offset: 100,
    });
    expect(
      second.output.awards.map((a) => [a.id, a.publications?.length, a.publications_next_offset]),
    ).toEqual([
      ['1734006', 100, 200],
      ['1755125', 65, undefined],
      ['1454151', 0, undefined],
      ['2535322', 0, undefined],
    ]);
    expect(second.output.notice).toBe(
      'More publications remain for 1734006; call again with publications_offset 200. publications_offset 100 is past the end of publications for 1454151.',
    );
  });

  it('keeps the empty-publications notice when all awards have zero citations, even with offset > 0', async () => {
    nsfHolds([rawAward({ id: '2535322', jrnl: [] }), rawAward({ id: '2624343', jrnl: [] })]);
    const { output } = await getAwards(['2535322', '2624343'], ['publications'], {
      publications_offset: 50,
    });
    expect(output.notice).toBe('None of these awards lists publications.');
  });

  it('clamps publications_limit over 250 when NSF_CLAMP_LIMITS is true', async () => {
    nsfHolds([rawAward({ id: '1734006', jrnl: citations(300) })]);
    const { output, text } = await getAwards(['1734006'], ['publications'], {
      publications_limit: 500,
    });
    expect(output.awards[0]?.publications).toHaveLength(250);
    expect(output.awards[0]?.publications_next_offset).toBe(250);
    expect(output.notice).toBe(
      'publications_limit 500 was reduced to 250, the most one call returns. More publications remain for 1734006; call again with publications_offset 250.',
    );
    expect(unescapeMarkdown(text)).toContain('publications_limit 500 was reduced to 250');
  });

  it('fails with limit_too_large when publications_limit > 250 and NSF_CLAMP_LIMITS=false', async () => {
    vi.stubEnv('NSF_CLAMP_LIMITS', 'false');
    vi.resetModules();
    const { disposeNsfServices, initNsfServices } = await import('@/services/nsf/nsf-services.js');
    const { getAwardsTool: strictTool } = await import(
      '@/mcp-server/tools/definitions/get-awards.tool.js'
    );
    initNsfServices();
    try {
      nsfHolds([rawAward({ id: '1734006', jrnl: citations(300) })]);
      const result = await succeed(() =>
        runToolContract(strictTool, {
          ids: ['1734006'],
          include: ['publications'],
          publications_limit: 251,
        }),
      );
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          error: {
            code: JsonRpcErrorCode.ValidationError,
            data: {
              reason: 'limit_too_large',
              recovery: {
                hint: 'Call again with publications_limit at or below the maximum in the message, then page with publications_next_offset.',
              },
            },
          },
        },
      });
      expect(textOf(result)).toContain('limit_too_large');
      expect(textOf(result)).toContain('publications_limit');
      expect(nsf.requests).toHaveLength(0);

      // At the exact cap of 250, the call succeeds.
      const { output: capOutput } = successOf<Output>(
        await succeed(() =>
          runToolContract(strictTool, {
            ids: ['1734006'],
            include: ['publications'],
            publications_limit: 250,
          }),
        ),
      );
      expect(capOutput.awards[0]?.publications).toHaveLength(250);
      expect(capOutput.awards[0]?.publications_next_offset).toBe(250);

      // Without publications in include, publications_limit > 250 is ignored (not limit_too_large).
      const { output: ignoredOutput } = successOf<Output>(
        await succeed(() =>
          runToolContract(strictTool, {
            ids: ['1734006'],
            include: [],
            publications_limit: 500,
          }),
        ),
      );
      expect(ignoredOutput.awards[0]).not.toHaveProperty('publications');
      expect(ignoredOutput.notice).toBe(
        'publications_limit was ignored because include does not list publications.',
      );
    } finally {
      disposeNsfServices();
    }
  });

  it('ignores publications_offset and publications_limit without publications in include (no clamping)', async () => {
    nsfHolds([rawAward({ id: '1734006', jrnl: citations(300) })]);

    const onlyLimit = await getAwards(['1734006'], [], { publications_limit: 500 });
    expect(onlyLimit.output.awards[0]).not.toHaveProperty('publications');
    expect(onlyLimit.output.notice).toBe(
      'publications_limit was ignored because include does not list publications.',
    );

    const onlyOffset = await getAwards(['1734006'], ['project_outcomes'], {
      publications_offset: 0,
    });
    expect(onlyOffset.output.notice).toContain(
      'publications_offset was ignored because include does not list publications.',
    );

    const both = await getAwards(['1734006'], undefined, {
      publications_limit: 500,
      publications_offset: 100,
    });
    expect(both.output.notice).toBe(
      'publications_offset and publications_limit were ignored because include does not list publications.',
    );

    const neither = await getAwards(['1734006']);
    expect(neither.output.notice).toBeUndefined();
  });

  it.each([
    { publications_limit: 0 },
    { publications_limit: -1 },
    { publications_limit: 1.5 },
    { publications_offset: -1 },
    { publications_offset: 1.5 },
  ])('rejects invalid paging input %j even without publications in include', async (paging) => {
    const result = await runToolContract(getAwardsTool, { ids: ['2400001'], ...paging });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
    });
  });
});

describe('money that cannot be read', () => {
  it('leaves the award in, without a figure, and names it', async () => {
    nsfHolds([rawAward({ fundsObligated: ['FY 2024: 300000'] })]);
    const { output, text } = await getAwards(['2400001']);
    const [award] = output.awards;
    expect(award).not.toHaveProperty('obligated_amount');
    expect(award?.obligations_by_fiscal_year).toEqual([]);
    expect(output.notice).toBe(
      "NSF's money field could not be read for 2400001; see its award page.",
    );
    expect(text).toContain("NSF's money field could not be read for 2400001; see its award page.");
  });

  it('names every such award and no other', async () => {
    nsfHolds([
      rawAward({ fundsObligatedAmt: 'pending' }),
      rawAward({ id: '2400003' }),
      rawAward({ fundsObligatedAmt: 'pending', id: '2400004' }),
    ]);
    const { output } = await getAwards(['2400001', '2400003', '2400004']);
    expect(output.notice).toContain('2400001');
    expect(output.notice).toContain('2400004');
    expect(output.notice).not.toContain('2400003');
  });

  it('is told along with the other notices, on both surfaces', async () => {
    nsfHolds([rawAward({ fundsObligatedAmt: 'pending' })]);
    const { output, text } = await getAwards(['2400001', '9999999']);
    for (const part of ['Some numbers match no award.', "NSF's money field could not be read"]) {
      expect(output.notice).toContain(part);
      expect(text).toContain(part);
    }
  });
});

describe('content[]', () => {
  it('renders all DOIs on one citation and advances by one row', async () => {
    const dgtlObjId =
      '10.1103/PhysRevLett.122.089901, doi: 10.1007/JHEP09&amp;#40;2017&#41;106?ref=pdf.';
    const jrnl = [{}, { dgtlObjId }, {}];
    nsfHolds([rawAward({ jrnl })]);
    const { output, text } = await getAwards(['2400001'], ['publications'], {
      publications_offset: 1,
      publications_limit: 1,
    });
    expect(output.awards[0]).toMatchObject({
      publication_count: 3,
      publications_next_offset: 2,
      publications: [
        { doi: '10.1103/physrevlett.122.089901', additional_dois: ['10.1007/jhep09(2017)106'] },
      ],
    });
    expect(unescapeMarkdown(text)).toContain(
      '- doi:10.1103/physrevlett.122.089901 · doi:10.1007/jhep09(2017)106',
    );
  });

  it('shows every value of a full record', async () => {
    nsfHolds([
      rawAward({
        awdSpAttnCode: '37',
        awdSpAttnDesc: 'Administratively Terminated Award',
        fundsObligated: ['FY 2024 = $400,000.00', 'FY 2025 = -$50,000.25'],
        jrnl: [
          rawPublication(),
          rawPublication({ artTitl: 'Reef sounds', dgtlObjId: '0028-0836', parPblcId: '10500002' }),
        ],
        pi: [
          'Avery Q Lindqvist alindqvist@example.edu',
          'Noor Vasquez-Hale (Former) nvasquez@example.edu',
        ],
        projectOutComesReport:
          '<p>Corals <b>recover</b> in <a href="https://data.example.edu/r">two years</a>.</p>',
      }),
      rawFellow({ perfLocation: 'Riverbend Institute' }),
    ]);
    const { output, text } = await getAwards(
      ['2400001', '2400002', '9999999', 'coral'],
      ['publications', 'project_outcomes'],
    );
    const plain = unescapeMarkdown(text);
    const leaves = leavesOf(output);
    // The record is a full one, so the check below covers every output field but `deferred_ids`.
    for (const field of [
      'parent_uei',
      'nsf_status_note',
      'other_identifier',
      'estimated_total',
      'notice',
    ])
      expect(
        leaves.some(({ path }) => path.includes(field)),
        field,
      ).toBe(true);
    for (const { path, value } of leaves) {
      if (typeof value === 'boolean') continue;
      const shown = /amount|obligated|estimated_total/.test(path)
        ? `${Number(value) < 0 ? '-' : ''}$${Math.abs(Number(value)).toLocaleString('en-US')}`
        : String(value);
      expect(plain, path).toContain(shown);
    }
  });

  it('shows whether an award is active, was terminated, and has a report', async () => {
    nsfHolds([
      rawAward({ awdSpAttnCode: '37', projectOutComesReport: '<p>Corals recover.</p>' }),
      rawAward({ activeAwd: 'false', id: '2400003' }),
    ]);
    const { text } = await getAwards(['2400001', '2400003']);
    const [first = '', second = ''] = text.split('### ').slice(1);
    expect(first).toMatch(/Active:\W+yes/);
    expect(first).toMatch(/Terminated:\W+yes/);
    expect(first).toMatch(/Outcomes report:\W+yes/);
    expect(second).toMatch(/Active:\W+no/);
    expect(second).toMatch(/Terminated:\W+no/);
    expect(second).toMatch(/Outcomes report:\W+no/);
  });

  it('leaves out the label of a value NSF does not give, except the investigator', async () => {
    nsfHolds([{ activeAwd: 'true', id: '2400001', title: 'Reef survey', transType: 'Contract' }]);
    const { text } = await getAwards(['2400001'], ['publications', 'project_outcomes']);
    expect(text).toMatch(/PI:\W+not given/);
    expect(text).not.toMatch(/undefined|null|NaN|\$/);
    expect(text).not.toMatch(
      /PI ID|Obligated|UEI|Managing program|Division|ALN|Awarded:|Starts|Expires|Performance site|Program officer|Abstract|Estimated|Status note/,
    );
  });

  it('links the title to the award page', async () => {
    nsfHolds([rawAward()]);
    const { text } = await getAwards(['2400001']);
    expect(text).toContain(
      '### [Coral reef recovery after bleaching](<https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2400001>)',
    );
  });

  it('populates managing_program_name on both surfaces when managingPec is omitted from progEleCode or comma-bearing', async () => {
    nsfHolds([
      rawAward({
        fundProgramName: 'OTHER PROGRAM',
        id: '2400001',
        managingPec: '191Y00',
        progEleCode: '797000',
      }),
      rawAward({
        fundProgramName: 'INFRASTRUCTURE PROGRAM, ALGEBRA,NUMBER THEORY,AND COM',
        id: '2400002',
        managingPec: '126400',
        progEleCode: '126000, 126400',
      }),
      rawAward({
        fundProgramName: 'OTHER PROGRAM',
        id: '2400003',
        managingPec: '370Y00',
        progEleCode: '797000',
      }),
    ]);
    const { output, text } = await getAwards(['2400001', '2400002', '2400003']);
    expect(output.awards[0]).toMatchObject({
      managing_program_code: '191Y00',
      managing_program_name: 'Racial Equity in STEM Ed',
    });
    expect(output.awards[1]).toMatchObject({
      managing_program_code: '126400',
      managing_program_name: 'ALGEBRA,NUMBER THEORY,AND COM',
    });
    expect(output.awards[2]).toMatchObject({ managing_program_code: '370Y00' });
    expect(output.awards[2]).not.toHaveProperty('managing_program_name');
    expect(text).toContain('**Managing program:** 191Y00 Racial Equity in STEM Ed');
    expect(text).toContain('**Managing program:** 126400 ALGEBRA,NUMBER THEORY,AND COM');
    expect(text).toContain('**Managing program:** 370Y00 · **Programs:**');
    expect(nsf.requests).toHaveLength(1);
  });

  it('returns pi_id with leading zeros, even without pi, and omits it when absent on both surfaces', async () => {
    nsfHolds([
      // PI transfer shape (2203621): current PI differs from retained former PI's piId.
      rawAward({
        id: '2203621',
        pdPIName: 'Avery Q Lindqvist',
        pi: ['Avery Q Lindqvist null', 'Noor Vasquez-Hale (Former) null'],
        piId: '000197912',
      }),
      // Historical 1995-1997 shape (9705236): piId present while pdPIName and pi are absent.
      rawAward({
        id: '9705236',
        pdPIName: '',
        pi: [],
        coPDPI: [],
        piId: '000252612',
      }),
      // Older fellowship without piId (live shape 0938784).
      rawAward({
        id: '0938784',
        piId: '',
        transType: 'Fellowship Award',
      }),
    ]);
    const { output, text } = await getAwards(['2203621', '9705236', '0938784']);
    expect(output.awards[0]).toMatchObject({
      id: '2203621',
      pi: 'Avery Q Lindqvist',
      pi_id: '000197912',
    });
    expect(output.awards[1]).toMatchObject({ id: '9705236', pi_id: '000252612' });
    expect(output.awards[1]).not.toHaveProperty('pi');
    expect(output.awards[2]).toMatchObject({ id: '0938784' });
    expect(output.awards[2]).not.toHaveProperty('pi_id');
    const sections = text.split('### ').slice(1);
    expect(sections[0]).toContain('**PI:** Avery Q Lindqvist · **PI ID:** 000197912');
    expect(sections[1]).toContain('**PI:** not given · **PI ID:** 000252612');
    expect(sections[2]).not.toContain('PI ID');
  });

  it('fences an abstract with more backticks than it holds', async () => {
    const abstractText = 'We ran:\n````\nreef --all\n````\n# not a heading';
    nsfHolds([rawAward({ abstractText })]);
    const { output, text } = await getAwards(['2400001']);
    expect(output.awards[0]?.abstract).toBe(abstractText);
    expect(text).toContain(`\n\`\`\`\`\`text\n${abstractText}\n\`\`\`\`\``);
  });

  it('quotes every line of an outcomes report', async () => {
    nsfHolds([
      rawAward({
        projectOutComesReport: '<p>One</p><ul><li>Two</li></ul><img src="/r.jpg" alt="Reef">',
      }),
    ]);
    const { text } = await getAwards(['2400001'], ['project_outcomes']);
    expect(text).toContain('\n> One\n>\n> - Two\n>\n> ![Reef](<https://www.nsf.gov/r.jpg>)');
  });

  it('lets no upstream or caller text act as Markdown', async () => {
    nsfHolds([
      rawAward({
        awardeeName: '**Bold** University',
        jrnl: [rawPublication({ artTitl: '](https://evil.example.com) [x' })],
        title: 'Reefs](https://evil.example.com)\n# Heading',
      }),
    ]);
    const { text } = await getAwards(
      ['2400001', '[id](https://evil.example.com)'],
      ['publications'],
    );
    expect(text).not.toMatch(/(?<!\\)\]\(https:\/\/evil/);
    expect(text).not.toMatch(/^# Heading/m);
    expect(text).not.toContain('**Bold** University');
    expect(text).toContain('\\*\\*Bold\\*\\* University');
  });

  it('closes with the numbers that were not found and not read', async () => {
    const ids = numbers(76);
    nsfHolds(ids.slice(1).map((id) => rawAward({ id })));
    const { text } = await getAwards(ids);
    const afterRecords = text.slice(text.lastIndexOf('### '));
    expect(afterRecords).toMatch(/2500000 \(no\\?_such\\?_award\)[\s\S]*2500075/);
  });
});

describe('an outcomes report that NSF cut', () => {
  const NONE = 'None of these awards has an outcomes report yet.';
  const HEADING = '**Project outcomes report (cut off by NSF)**';
  const pad500k = (body: string) => {
    const head = `<div class="porColContainerWBG">\n<div class="porContentCol">${body}<img src="data:image/png;base64,`;
    return `${head}${'A'.repeat(500_000 - head.length)}`;
  };
  const reports = {
    cut: cutReport(rawReport(`<p>${'Reefs recover. '.repeat(400)}</p>`)),
    cut500k: pad500k('<p>Reefs recover after bleaching.</p>'),
    emptied: cutReport(rawReport(`<!--${'mso '.repeat(1_200)}--><p>Reefs recover.</p>`)),
    emptied500k: pad500k('<p style="text-align: center;">'),
    whole: rawReport('<p>Corals <b>recover</b>.</p>'),
    whole500k: rawReport(`<p>Corals <b>recover</b>.</p>${' '.repeat(500_000)}`),
  };
  const PARTIAL_CUT = (ids: string) =>
    `NSF cut off the outcomes report of ${ids}; its API does not have the rest.`;
  const EMPTY_CUT = (ids: string) =>
    `NSF has an outcomes report for ${ids}, but cut it before any text; its API returns none of it.`;
  /** Awards 2400001, 2400002, and so on with these reports, asked for together. */
  async function getReports(
    kinds: (keyof typeof reports | 'none')[],
    include?: ('project_outcomes' | 'publications')[],
  ) {
    const rows = kinds.map((kind, index) =>
      rawAward({
        id: String(2_400_001 + index),
        ...(kind !== 'none' && { projectOutComesReport: reports[kind] }),
      }),
    );
    nsfHolds(rows);
    return getAwards(
      rows.map(({ id }) => String(id)),
      include,
    );
  }

  it('is marked, headed, and named in one notice', async () => {
    const { output, text } = await getReports(['cut', 'whole', 'cut'], ['project_outcomes']);
    const notice =
      'NSF cut off the outcomes report of 2400001, 2400003; its API does not have the rest.';
    expect(output.notice).toBe(notice);
    expect(unescapeMarkdown(text)).toContain(notice);
    expect(output.awards.map((award) => award.project_outcomes_cut_by_nsf)).toEqual([
      true,
      undefined,
      true,
    ]);
    expect(output.awards[1]).not.toHaveProperty('project_outcomes_cut_by_nsf');
    expect(text.split(HEADING)).toHaveLength(3);
    expect(text.split('**Project outcomes report**')).toHaveLength(2);
    expect(text).toMatch(/\(cut off by NSF\)\*\*\n\n> Reefs recover\./);
  });

  it('is marked and headed with no text left, and not called missing', async () => {
    const { output, text } = await getReports(['emptied'], ['project_outcomes']);
    expect(output.awards[0]).toMatchObject({
      has_project_outcomes: false,
      project_outcomes_cut_by_nsf: true,
    });
    expect(output.awards[0]).not.toHaveProperty('project_outcomes');
    expect(output.notice).toBe(EMPTY_CUT('2400001'));
    expect(text).toContain(HEADING);
    expect(unescapeMarkdown(text)).toContain(EMPTY_CUT('2400001'));
  });

  it('marks 500,000-character cuts and separates partial-cut from empty-cut notices', async () => {
    const { output, text } = await getReports(['emptied500k', 'cut500k'], ['project_outcomes']);
    expect(output.awards[0]).toMatchObject({
      has_project_outcomes: false,
      id: '2400001',
      project_outcomes_cut_by_nsf: true,
    });
    expect(output.awards[0]).not.toHaveProperty('project_outcomes');
    expect(output.awards[1]).toMatchObject({
      has_project_outcomes: true,
      id: '2400002',
      project_outcomes: 'Reefs recover after bleaching.',
      project_outcomes_cut_by_nsf: true,
    });
    const expected = `${PARTIAL_CUT('2400002')} ${EMPTY_CUT('2400001')}`;
    expect(output.notice).toBe(expected);
    expect(unescapeMarkdown(text)).toContain(expected);
    expect(text.split(HEADING)).toHaveLength(3);
  });

  it.each([
    [['emptied', 'none'], EMPTY_CUT('2400001')],
    [['emptied500k', 'none'], EMPTY_CUT('2400001')],
    [['none', 'cut'], PARTIAL_CUT('2400002')],
    [['none', 'cut500k'], PARTIAL_CUT('2400002')],
    [['cut', 'emptied', 'whole', 'none'], `${PARTIAL_CUT('2400001')} ${EMPTY_CUT('2400002')}`],
  ] as const)('is the only thing said of %j', async (kinds, notice) => {
    const { output } = await getReports([...kinds], ['project_outcomes']);
    expect(output.notice).toBe(notice);
  });

  it.each([
    [['whole'], undefined],
    [['whole500k'], undefined],
    [['whole', 'none'], undefined],
    [['none', 'none'], NONE],
  ] as const)('is not spoken of with %j', async (kinds, notice) => {
    const { output, text } = await getReports([...kinds], ['project_outcomes']);
    expect(output.notice).toBe(notice);
    expect(text).not.toContain('cut off by NSF');
  });

  it('is not spoken of unless the report was asked for', async () => {
    const { output, text } = await getReports(['cut', 'emptied'], ['publications']);
    expect(output.notice).toBe('None of these awards lists publications.');
    expect(JSON.stringify(output) + text).not.toMatch(/cut.(?:off.)?by.nsf/i);
  });
});

describe('a publication title with markup', () => {
  it('is the same plain text on both surfaces', async () => {
    const titles = {
      'Cosmic Rays <i>E</i>  10 <sup>19.2</sup> eV': 'Cosmic Rays E 10^19.2 eV',
      'Losses in C <sub>3</sub> &lt;i&gt;Pinus&lt;/i&gt; stands': 'Losses in C3 Pinus stands',
      'Techniques at 0.2<z<1.2 for the <RHO> cluster':
        'Techniques at 0.2<z<1.2 for the <RHO> cluster',
      'Teaching &amp;lt;canvas&amp;gt; and &amp;amp;lt;': 'Teaching <canvas> and &lt;',
      '_x_ *y* [z] $\\pi^{+}$ &amp; 1. <b>`k`</b>': '_x_ *y* [z] $\\pi^{+}$ & 1. `k`',
    };
    nsfHolds([
      rawAward({ jrnl: Object.keys(titles).map((artTitl) => rawPublication({ artTitl })) }),
    ]);
    const { output, text } = await getAwards(['2400001'], ['publications']);
    expect(output.awards[0]?.publications?.map(({ title }) => title)).toEqual(
      Object.values(titles),
    );
    const shown = text.split('\n').filter((line) => line.startsWith('- '));
    expect(shown.map((line) => unescapeMarkdown(line.slice(2)).split(' · ')[0])).toEqual(
      Object.values(titles),
    );
    // A tag or an entity that a title only speaks of can't act as one.
    expect(text).not.toMatch(/(?<!\\)<(?:RHO|canvas|z)|(?<!\\)&lt;/);
  });
});

describe('service errors', () => {
  const cases = [
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'nsf_unavailable',
      recovery:
        'Retry the same call in a few minutes. NSF usually schedules maintenance between Friday night and Sunday noon.',
      respond: () => webPage(503),
      retryable: true,
    },
    {
      code: JsonRpcErrorCode.Timeout,
      reason: 'nsf_timeout',
      recovery: 'Retry with fewer ids. Awards with long publication lists take longest.',
      respond: neverAnswer,
      retryable: true,
    },
    {
      code: JsonRpcErrorCode.RateLimited,
      reason: 'nsf_rate_limited',
      recovery: 'Wait for retryAfter seconds, then retry the same call.',
      respond: () => new Response('', { headers: { 'retry-after': '90' }, status: 429 }),
      retryable: true,
    },
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'nsf_rejected_request',
      recovery:
        'Call again with fewer ids to find the one NSF rejects, and open that award at https://www.nsf.gov/awardsearch/ instead.',
      respond: () => notification('AwardAPI-004', 'Invalid value.'),
      retryable: false,
    },
    {
      code: JsonRpcErrorCode.SerializationError,
      reason: 'nsf_format_changed',
      recovery:
        "NSF's format changed, so a retry fails until this server is updated. Search or open the award at https://www.nsf.gov/awardsearch/ instead.",
      respond: () => new Response('{'),
      retryable: false,
    },
  ];

  it.each(cases)('$reason reaches both surfaces with its recovery', async (expected) => {
    nsf.answerAll(AWARDS, expected.respond);
    const result = await succeed(() => runToolContract(getAwardsTool, { ids: ['2400001'] }));
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: expected.code,
          data: {
            reason: expected.reason,
            recovery: { hint: expected.recovery },
            retryable: expected.retryable,
          },
        },
      },
    });
    expect(textOf(result)).toContain(expected.recovery);
    expect(textOf(result)).toContain(expected.reason);
  });

  it('gives the seconds to wait after a rate limit on both surfaces', async () => {
    nsf.answerAll(
      AWARDS,
      () => new Response('', { headers: { 'retry-after': '90' }, status: 429 }),
    );
    const result = await succeed(() => runToolContract(getAwardsTool, { ids: ['2400001'] }));
    expect(result.structuredContent).toMatchObject({ error: { data: { retryAfter: 90 } } });
    expect(textOf(result)).toMatch(/\b90\b/);
  });

  it('a cancelled call is cancelled, not failed', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_000);
    const result = await succeed(() =>
      runToolContract(
        getAwardsTool,
        { ids: ['2400001'] },
        { context: { signal: controller.signal } },
      ),
    );
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: JsonRpcErrorCode.RequestCancelled } },
    });
  });
});

describe('contract', () => {
  // The suite awaits each call by itself, so the fake clock has to move on its own.
  beforeEach(() => {
    vi.setTimerTickMode('nextTimerAsync');
  });

  describe('with awards', () => {
    beforeEach(() => {
      nsfHolds([rawAward({ jrnl: [rawPublication()] }), rawFellow()]);
    });
    toolContractSuite(getAwardsTool, {
      success: [
        { input: { ids: ['2400001', '2400002'] }, name: 'returns a page under the cap' },
        { input: { ids: ['2400001'], include: ['publications'] }, name: 'returns publications' },
        {
          expected: { awards: [], deferred_ids: [] },
          input: { ids: ['9999999'] },
          name: 'returns a page without results',
        },
        { expected: { awards: [] }, input: { ids: ['coral'] }, name: 'returns without asking NSF' },
      ],
    });
  });

  describe('with NSF down', () => {
    beforeEach(() => {
      nsf.answerAll(AWARDS, () => webPage(500));
    });
    toolContractSuite(getAwardsTool, {
      errors: [
        {
          code: JsonRpcErrorCode.ServiceUnavailable,
          input: { ids: ['2400001'] },
          name: 'reports the outage',
          reason: 'nsf_unavailable',
        },
      ],
      success: [],
    });
  });
});
