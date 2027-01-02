/**
 * @fileoverview Tests for `nsf_search_awards` against a fake NSF.
 * @module tests/tools/search-awards.tool.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext,
  getEnrichment,
  type MockContextLogger,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import type { AppliedFilters } from '@/services/nsf/award-filters.js';
import type { AwardSummary } from '@/services/nsf/award-mapper.js';
import { nsfHolds, numberedAward } from '../helpers/award-matches.js';
import { rawAward, rawFellow } from '../helpers/award-rows.js';
import { countsBody } from '../helpers/category-counts.js';
import {
  AWARDS,
  neverAnswer,
  notification,
  ORGANIZATIONS,
  REFINE,
  settle,
  succeed,
  useFakeNsf,
  webPage,
} from '../helpers/fake-nsf.js';
import { nsfFindsPrograms } from '../helpers/program-lists.js';
import { queriesTo } from '../helpers/sent-queries.js';
import { leavesOf, textOf, unescapeMarkdown } from '../helpers/tool-results.js';

const counted = vi.hoisted(() => [] as { attributes: unknown; by: number; name: string }[]);

// Counters go to a telemetry exporter, which is outside this server, so a recorder takes its place.
vi.mock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  createCounter: (name: string) => ({
    add: (by: number, attributes: unknown) => counted.push({ attributes, by, name }),
  }),
}));

const nsf = useFakeNsf();
beforeEach(() => {
  counted.length = 0;
});

type Input = z.input<typeof searchAwardsTool.input>;
type Bucket = { count: number; key: string; label: string };

interface Output {
  applied_filters: AppliedFilters & { sort: string };
  awards: AwardSummary[];
  facets?: Record<
    'by_award_type' | 'by_country' | 'by_directorate' | 'by_size_band' | 'by_state',
    Bucket[]
  >;
  next_offset?: number;
  notice?: string;
  total: number;
  total_is_lower_bound: boolean;
}

async function search(input: Input = {}) {
  const result = await succeed(() => runToolContract(searchAwardsTool, input));
  expect(result.isError, textOf(result)).toBeFalsy();
  // A client gets JSON, which has no key for an undefined value.
  const output: Output = JSON.parse(JSON.stringify(result.structuredContent));
  return { output, text: textOf(result) };
}

async function searchFailure(input: Input = {}) {
  const result = await succeed(() => runToolContract(searchAwardsTool, input));
  expect(result.isError).toBe(true);
  return { result, text: textOf(result) };
}

describe('reported obligations', () => {
  it.each([
    ['907462', '0', 907_462, 0, '$907,462', '$0'],
    ['361895', '361894', 361_895, 361_894, '$361,895', '$361,894'],
    ['376000000', '376000016', 376_000_000, 376_000_016, '$376,000,000', '$376,000,016'],
    ['0', '0.01', 0, 0.01, '$0', '$0.01'],
  ] as const)('shows %s alongside %s', async (total, line, reported, net, rawText, netText) => {
    nsfHolds(nsf, 1, {
      rowAt: () => rawAward({ fundsObligatedAmt: total, fundsObligated: [`FY 2024 = $${line}`] }),
    });
    const { output, text } = await search({ min_obligated: reported, max_obligated: reported });
    expect(output.awards[0]).toMatchObject({ obligated_amount: net, reported_obligated: reported });
    const plain = unescapeMarkdown(text);
    expect(plain).toContain(`**Obligated:** ${netText}`);
    expect(plain).toContain(`**NSF's reported total:** ${rawText}`);
    expect(nsf.requests).toHaveLength(1);
  });

  it.each([
    ['equal', '500000', 500_000],
    ['absent', '', 500_000],
    ['unreadable', 'pending', undefined],
  ] as const)('omits an %s total and never invents a parent', async (_, total, net) => {
    nsfHolds(nsf, 1, {
      rowAt: () => rawAward({ fundsObligatedAmt: total, parentUeiNumber: '' }),
    });
    const { output, text } = await search();
    expect(output.awards[0]?.obligated_amount).toBe(net);
    expect(output.awards[0]).not.toHaveProperty('reported_obligated');
    expect(output.awards[0]?.awardee).not.toHaveProperty('parent_uei');
    expect(text).not.toMatch(/reported total|Parent UEI/);
    if (net === undefined) expect(text).not.toContain('Obligated:');
  });
});

/** NSF's counting service finds this many awards, all of one size. */
const nsfCounts = (total: number) =>
  nsf.answerAll(REFINE, () => Response.json(countsBody({ sizes: [['3', total]] })));
const nsfHasNoList = () => nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));

it('uses the same parent and direct ID on both routes and checks facet agreement', async () => {
  const id = 'DMQNDJDHTDG4';
  const input = { awardee_parent_uei: id.toLowerCase(), awardee_uei: id, facets: true };
  const matches = nsfHolds(nsf, 1, {
    rowAt: () => rawAward({ ueiNumber: id, parentUeiNumber: id }),
  });
  nsfCounts(1);
  const { output, text } = await search(input);
  expect(output.facets?.by_size_band[0]?.count).toBe(1);
  expect(output.awards[0]?.awardee).toMatchObject({ uei: id, parent_uei: id });
  expect(text).toContain('**Parent UEI:** DMQNDJDHTDG4');
  expect(queriesTo(nsf, AWARDS)[0]).toMatchObject({ parentUeiNumber: id, ueiNumber: id });
  expect(queriesTo(nsf, REFINE)[0]).toMatchObject({
    'inst.org_prnt_uei_num': id,
    'inst.org_uei_num': id,
  });
  matches.total = 2;
  const mismatch = await search({ ...input, offset: 2 });
  expect(mismatch.output.facets).toBeUndefined();
  expect(mismatch.output.notice).toContain(PAST_THE_END);
  expect(mismatch.output.notice).not.toContain('awardee.parent_uei');
});

const NEWEST =
  'Pages in this order can repeat or miss an award. For a complete list, use sort award_number.';
const MINIMUM =
  'NSF stops counting at 10,000 and its counting service gave no better figure, so total is a minimum.';
const WALL =
  'NSF serves only the first 10,000 matches. Split the search by start_date_from and start_date_to to reach the rest; only a part without start_date_from holds the awards whose start date NSF does not know.';
const PAST_THE_END = 'offset is past the last match; total is still correct.';
const NO_FACETS =
  "Counts by category are unavailable: NSF's counting service failed or disagreed with the search.";
const NO_FELLOWS =
  'Awards to individuals, such as fellowships, are left out, because NSF often files them under a home address.';

describe('a page', () => {
  it('is 25 awards from the first match, in the order NSF sends them', async () => {
    nsfHolds(nsf, 40);
    const { output } = await search({ query: 'coral' });
    expect(queriesTo(nsf, AWARDS)).toEqual([{ Keyword: 'coral', offset: '0', rpp: '25' }]);
    expect(nsf.requests).toHaveLength(1);
    expect(output.awards.map(({ id }) => id)).toEqual(
      Array.from({ length: 25 }, (_, index) => String(2_400_000 + index)),
    );
    expect(output).toMatchObject({
      applied_filters: { sort: 'newest', status: 'any' },
      next_offset: 25,
      notice: NEWEST,
      total: 40,
      total_is_lower_bound: false,
    });
  });

  it('that is the last has no next one', async () => {
    nsfHolds(nsf, 40);
    const { output, text } = await search({ offset: 25 });
    expect(output.awards).toHaveLength(15);
    expect(output).not.toHaveProperty('next_offset');
    expect(output).not.toHaveProperty('notice');
    expect(text).not.toMatch(/next offset/i);
  });

  it.each(['award_number', 'AWARD_NUMBER'])('sorted by %s is stable', async (sort) => {
    nsfHolds(nsf, 40);
    nsfCounts(40);
    nsfHasNoList();
    const { output } = await search({ facets: true, sort });
    expect(queriesTo(nsf, AWARDS)).toEqual([{ offset: '0', rpp: '25', sortKey: 'awardNumber' }]);
    // The counting route knows no order, and an unknown parameter would make every count zero.
    expect(queriesTo(nsf, REFINE)).toEqual([{}]);
    expect(output).toMatchObject({ applied_filters: { sort: 'award_number' }, next_offset: 25 });
    expect(output).not.toHaveProperty('notice');
  });

  it('without a sort worth the name is sorted by the default', async () => {
    nsfHolds(nsf, 1);
    const { output } = await search({ sort: ' ' });
    expect(output.applied_filters.sort).toBe('newest');
    expect(queriesTo(nsf, AWARDS)).toEqual([{ offset: '0', rpp: '25' }]);
  });

  it('shorter than asked for continues where the rows end', async () => {
    nsfHolds(nsf, 90, { pageSize: 25 });
    const first = await search({ limit: 60, sort: 'award_number' });
    expect(first.output.next_offset).toBe(25);
    const second = await search({ limit: 60, offset: 25, sort: 'award_number' });
    expect(second.output.awards[0]?.id).toBe('2400025');
    expect(second.output.next_offset).toBe(50);
  });

  it.each([40, 41, 5_000, 12_000])(
    'from offset %i past 40 matches keeps the total',
    async (offset) => {
      nsfHolds(nsf, 40);
      const { output, text } = await search({ offset });
      expect(output).toMatchObject({ awards: [], notice: PAST_THE_END, total: 40 });
      expect(output).not.toHaveProperty('next_offset');
      expect(text).toContain(PAST_THE_END);
    },
  );

  it.each([
    ['offset', -1],
    ['offset', 1.5],
    ['limit', 0],
    ['limit', -5],
    ['limit', 2.5],
  ])('cannot have %s %d', async (name, value) => {
    const { result, text } = await searchFailure({ [name]: value });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(text).toContain(name);
    expect(nsf.requests).toHaveLength(0);
  });
});

describe("NSF's 10,000 matches", () => {
  beforeEach(() => {
    nsfHolds(nsf, 36_246);
    nsfCounts(36_246);
  });

  it.each([
    { asked: 25, awards: 10, limit: 25, offset: 9_990 },
    { asked: 1, awards: 1, limit: 250, offset: 9_999 },
    { asked: 25, awards: 25, limit: 25, offset: 9_975 },
  ])('end a page of $limit at offset $offset', async ({ awards, limit, offset }) => {
    const { output } = await search({ limit, offset });
    expect(queriesTo(nsf, AWARDS)).toEqual([{ offset: String(offset), rpp: String(awards) }]);
    expect(output.awards).toHaveLength(awards);
    expect(output).toMatchObject({ notice: WALL, total: 36_246 });
    expect(output).not.toHaveProperty('next_offset');
  });

  it.each([
    [10_000, WALL],
    [36_245, WALL],
    [36_246, PAST_THE_END],
  ])('leave only the count at offset %i', async (offset, notice) => {
    const { output } = await search({ limit: 25, offset });
    expect(queriesTo(nsf, AWARDS)).toEqual([{ offset: '0', rpp: '0' }]);
    expect(output).toMatchObject({ awards: [], notice, total: 36_246 });
    expect(output).not.toHaveProperty('next_offset');
  });

  it('still have a next page one row before the end', async () => {
    const { output } = await search({ limit: 25, offset: 9_974, sort: 'award_number' });
    expect(output.next_offset).toBe(9_999);
    expect(output).not.toHaveProperty('notice');
  });
});

describe('the total', () => {
  it('under 10,000 is taken from the search alone', async () => {
    nsfHolds(nsf, 9_999);
    const { output } = await search();
    expect(output).toMatchObject({ total: 9_999, total_is_lower_bound: false });
    expect(queriesTo(nsf, REFINE)).toEqual([]);
  });

  it('from 10,000 on is the sum of the size bands', async () => {
    nsfHolds(nsf, 36_246);
    nsf.answerAll(REFINE, () =>
      Response.json(
        countsBody({
          sizes: [
            ['1', 6_000],
            ['2', 7_000],
            ['3', 16_000],
            ['4', 7_000],
            ['5', 246],
          ],
        }),
      ),
    );
    const { output, text } = await search({ query: 'coral' });
    expect(output).toMatchObject({ total: 36_246, total_is_lower_bound: false });
    expect(output).not.toHaveProperty('facets');
    expect(queriesTo(nsf, REFINE)).toEqual([{ Keyword: 'coral' }]);
    expect(text).toContain('36,246');
    expect(text).not.toContain('at least');
  });

  it('of exactly 10,000 leaves nothing out of reach', async () => {
    nsfHolds(nsf, 10_000);
    nsfCounts(10_000);
    const { output } = await search({ offset: 9_975 });
    expect(output).toMatchObject({ total: 10_000, total_is_lower_bound: false });
    expect(output).not.toHaveProperty('notice');
  });

  it.each<[string, () => Response]>([
    ['is down', () => webPage(500)],
    ['counts nothing', () => Response.json(countsBody())],
    ['counts fewer', () => Response.json(countsBody({ sizes: [['3', 9_999]] }))],
  ])('is a lower bound when the counting service %s', async (_case, respond) => {
    nsfHolds(nsf, 36_246);
    nsf.answerAll(REFINE, respond);
    const { output, text } = await search({ limit: 1, offset: 9_999 });
    expect(output).toMatchObject({
      notice: `${WALL} ${MINIMUM}`,
      total: 10_000,
      total_is_lower_bound: true,
    });
    expect(output).not.toHaveProperty('next_offset');
    expect(text).toContain('at least 10,000');
  });
});

describe('facets', () => {
  const COUNTS = countsBody({
    awardTypes: [
      ['0', 30],
      ['C', 10],
    ],
    countries: [
      ['US', 36],
      ['BD', 2],
      ['AU', 1],
      ['', 1],
    ],
    directorates: [
      ['06000000', 35],
      ['99000000', 5],
    ],
    sizes: [
      ['1', 1],
      ['5', 39],
    ],
    states: [
      ['WA', 30],
      ['', 7],
      ['ZZ', 3],
    ],
  });

  it('count every match under a label, on both surfaces', async () => {
    nsfHolds(nsf, 40);
    nsf.answer(REFINE, () => Response.json(COUNTS));
    nsf.answer(ORGANIZATIONS, () =>
      Response.json({ '06000000': 'GEO - Directorate for Geosciences' }),
    );
    const { output, text } = await search({ awardee_name: 'Northfield', facets: true });
    expect(queriesTo(nsf, REFINE)).toEqual([{ organization: '"Northfield"' }]);
    expect(output.facets).toEqual({
      by_award_type: [
        { count: 30, key: '0', label: 'Standard Grant' },
        { count: 10, key: 'C', label: 'Contract Interagency Agreement' },
      ],
      by_country: [
        { count: 36, key: 'US', label: 'United States' },
        // FIPS codes. In ISO 3166 these two are Bangladesh and Australia.
        { count: 2, key: 'BD', label: 'Bermuda' },
        { count: 1, key: 'AU', label: 'Austria' },
        { count: 1, key: '', label: 'Not given' },
      ],
      by_directorate: [
        { count: 35, key: '06000000', label: 'GEO: Directorate for Geosciences' },
        { count: 5, key: '99000000', label: '99000000' },
      ],
      by_size_band: [
        { count: 1, key: '1', label: 'Up to $50,000' },
        { count: 39, key: '5', label: 'Over $1,000,000' },
      ],
      by_state: [
        { count: 30, key: 'WA', label: 'Washington' },
        { count: 7, key: '', label: 'Not given' },
        { count: 3, key: 'ZZ', label: 'ZZ' },
      ],
    });
    const plain = unescapeMarkdown(text);
    for (const { count, key, label } of Object.values(output.facets ?? {}).flat())
      expect(plain).toContain(`| ${label} | ${key} | ${count} |`);
    expect(text.indexOf('| Not given |')).toBeLessThan(text.indexOf('### '));
  });

  it('count a territory once, under its postal code, where a country has the other', async () => {
    nsfHolds(nsf, 9);
    nsf.answer(REFINE, () =>
      Response.json(
        countsBody({
          countries: [
            ['US', 8],
            ['GQ', 1],
          ],
          sizes: [['3', 9]],
          states: [
            ['GU', 5],
            ['WA', 1],
            ['GQ', 2],
            ['gu', 1],
          ],
        }),
      ),
    );
    nsfHasNoList();
    const { output } = await search({ awardee_states: ['GU', 'WA'], facets: true });
    expect(output.facets?.by_state).toEqual([
      { count: 8, key: 'GU', label: 'Guam' },
      { count: 1, key: 'WA', label: 'Washington' },
    ]);
    expect(output.facets?.by_country).toEqual([
      { count: 8, key: 'US', label: 'United States' },
      { count: 1, key: 'GQ', label: 'Guam' },
    ]);
    expect(output.applied_filters.awardee_states).toEqual(['GU', 'WA']);
  });

  it('name countries that are gone, one name for each code of Germany, and no unknown code', async () => {
    nsfHolds(nsf, 9);
    nsf.answer(REFINE, () =>
      Response.json(
        countsBody({
          countries: [
            ['YO', 2],
            ['uk', 1],
            ['CZ', 1],
            ['UR', 1],
            ['GM', 1],
            ['GE', 1],
            ['BZ', 1],
            ['XU', 1],
          ],
          sizes: [['3', 9]],
        }),
      ),
    );
    nsfHasNoList();
    const { output, text } = await search({ facets: true });
    const labels = output.facets?.by_country.map(({ key, label }) => `${key} ${label}`);
    expect(labels).toEqual([
      'YO Yugoslavia',
      'UK United Kingdom',
      'CZ Czechoslovakia',
      'UR UR',
      'GM Germany',
      'GE Germany',
      'BZ Germany',
      'XU XU',
    ]);
    expect(text).toContain('| Yugoslavia | YO | 2 |');
  });

  it('are left out unless asked for', async () => {
    nsfHolds(nsf, 40);
    const { output } = await search();
    expect(output).not.toHaveProperty('facets');
    expect(nsf.requests).toHaveLength(1);
  });

  it('are asked for once, although the total needs the same counts', async () => {
    nsfHolds(nsf, 36_246);
    nsfCounts(36_246);
    nsfHasNoList();
    const { output } = await search({ facets: true });
    expect(output).toMatchObject({ facets: { by_size_band: [{ count: 36_246 }] }, total: 36_246 });
    expect(queriesTo(nsf, REFINE)).toHaveLength(1);
  });

  it('are asked for while the search runs', async () => {
    nsfHasNoList();
    const slowly = (body: unknown) => () =>
      new Promise<Response>((answer) => setTimeout(() => answer(Response.json(body)), 5_000));
    nsf.answerAll(AWARDS, slowly({ response: { award: [], metadata: { totalCount: 0 } } }));
    nsf.answerAll(REFINE, slowly(countsBody()));
    const { elapsedMs } = await settle(() => runToolContract(searchAwardsTool, { facets: true }));
    expect(elapsedMs).toBe(5_000);
  });

  it.each([
    [5_000, 4_950],
    [5_000, 5_050],
  ])('of a search with %i matches may add up to %i', async (total, sum) => {
    nsfHolds(nsf, total);
    nsfCounts(sum);
    nsfHasNoList();
    const { output } = await search({ facets: true, sort: 'award_number' });
    expect(output.facets?.by_size_band).toEqual([
      { count: sum, key: '3', label: 'Over $100,000, to $500,000' },
    ]);
    // The search has the exact count, so its total stands.
    expect(output.total).toBe(total);
    expect(output).not.toHaveProperty('notice');
  });

  it.each<[string, number, () => Response]>([
    ['fails', 40, () => webPage(500)],
    ['counts nothing', 40, () => Response.json(countsBody())],
    ['is one off', 3_000, () => Response.json(countsBody({ sizes: [['3', 2_999]] }))],
    ['is more than 1% off', 5_000, () => Response.json(countsBody({ sizes: [['3', 4_949]] }))],
    ['counts under 10,000', 36_246, () => Response.json(countsBody({ sizes: [['3', 9_000]] }))],
  ])('are dropped with a notice when the counting service %s', async (_case, total, respond) => {
    nsfHolds(nsf, total);
    nsf.answerAll(REFINE, respond);
    const { output, text } = await search({ facets: true, sort: 'award_number' });
    expect(output).not.toHaveProperty('facets');
    expect(output).toMatchObject({
      awards: { length: 25 },
      notice: NO_FACETS,
      total: Math.min(total, 10_000),
    });
    expect(text).toContain(NO_FACETS);
  });

  it('hold up an answer for 10 s at most', async () => {
    nsfHolds(nsf, 40);
    nsf.answerAll(REFINE, neverAnswer);
    const { elapsedMs, outcome } = await settle(() =>
      runToolContract(searchAwardsTool, { facets: true }),
    );
    expect(elapsedMs).toBe(10_000);
    expect(outcome).toMatchObject({ ok: true, value: { structuredContent: { total: 40 } } });
  });

  it('of no match are empty', async () => {
    nsfHolds(nsf, 0);
    nsf.answerAll(REFINE, () => Response.json(countsBody()));
    nsfHasNoList();
    const { output } = await search({ facets: true, query: 'coral*' });
    expect(output.facets).toEqual({
      by_award_type: [],
      by_country: [],
      by_directorate: [],
      by_size_band: [],
      by_state: [],
    });
    expect(output.notice).toBe('No awards match.');
  });
});

describe('a blank from a form', () => {
  it('is unset in every input', async () => {
    nsfHolds(nsf, 3);
    const shape = Object.keys(searchAwardsTool.input.shape).filter((name) => name !== 'aln');
    const blanks = Object.fromEntries(shape.map((name) => [name, ' ']));
    const { output } = await search({ ...blanks, aln: '47.050' } as Input);
    expect(output.applied_filters).toEqual({ aln: '47.050', sort: 'newest', status: 'any' });
    expect(output.awards).toHaveLength(3);
    expect(queriesTo(nsf, AWARDS)).toMatchObject([{ offset: '0', rpp: '25' }]);
  });

  it('leaves what a client is told about the inputs as it was', () => {
    const { properties, required = [] } = z.toJSONSchema(searchAwardsTool.input, {
      io: 'input',
      unrepresentable: 'any',
    });
    expect(required).toEqual([]);
    expect(properties).toMatchObject({
      facets: { default: false, type: 'boolean' },
      limit: { default: 25, minimum: 1, type: 'integer' },
      min_obligated: { minimum: 0, type: 'integer' },
      offset: { default: 0, minimum: 0, type: 'integer' },
      programs: { items: { type: 'string' }, type: 'array' },
      title_only: { type: 'boolean' },
    });
  });
});

describe('performance_district', () => {
  /** An award to a person that is no fellowship, filed at the person's own address. */
  const personal = (id: string) => rawFellow({ id, transType: 'Standard Grant' });

  it('asks NSF for no fellowship and counts none, on either route', async () => {
    nsfHolds(nsf, 251);
    nsf.answerAll(REFINE, (request) =>
      Response.json(
        new URL(request.url).searchParams.get('awd_istr_code') === '7'
          ? countsBody({
              awardTypes: [['7', 4]],
              sizes: [['3', 4]],
              states: [['VT', 4]],
            })
          : countsBody({
              awardTypes: [
                ['0', 251],
                ['7', 4],
              ],
              sizes: [['3', 255]],
              states: [
                ['VT', 254],
                ['WA', 1],
              ],
            }),
      ),
    );
    nsfHasNoList();
    const { output, text } = await search({ facets: true, performance_district: 'VT-AL' });
    const [query] = queriesTo(nsf, AWARDS);
    expect(query?.perfDistrictCode).toBe('VT00');
    expect(query?.transType?.split(',')).toHaveLength(9);
    expect(query?.transType).not.toContain('Fellowship');
    expect(queriesTo(nsf, REFINE)).toEqual([
      { 'perf_inst.perf_st_cong_dist': 'VT00' },
      { awd_istr_code: '7', 'perf_inst.perf_st_cong_dist': 'VT00' },
    ]);
    expect(output.total).toBe(251);
    expect(output.facets).toMatchObject({
      by_award_type: [{ count: 251, key: '0', label: 'Standard Grant' }],
      by_state: [
        { count: 250, key: 'VT', label: 'Vermont' },
        { count: 1, key: 'WA', label: 'Washington' },
      ],
    });
    expect(output.notice).toContain(
      `${NO_FELLOWS} total can still count a few of them, so a page can hold fewer awards than limit.`,
    );
    expect(text).toContain(NO_FELLOWS);
    expect(text).not.toContain('Fellowship Award');
  });

  it('counts a set past 10,000 without its fellowships', async () => {
    nsfHolds(nsf, 11_000);
    nsf.answerAll(REFINE, (request) =>
      Response.json(
        countsBody({
          sizes: [
            ['3', new URL(request.url).searchParams.get('awd_istr_code') === '7' ? 500 : 11_500],
          ],
        }),
      ),
    );
    const { output } = await search({ performance_district: 'CA12' });
    expect(output).toMatchObject({ total: 11_000, total_is_lower_bound: false });
  });

  /** Every page of a search, with its position. */
  async function pagesOf(input: Input) {
    const pages: { ids: string[]; next?: number; total: number }[] = [];
    for (let offset: number | undefined = 0; offset !== undefined; ) {
      const { output } = await search({ ...input, offset });
      const next = output.next_offset;
      pages.push({
        ids: output.awards.map(({ id }) => id),
        total: output.total,
        ...(next !== undefined && { next }),
      });
      offset = next;
    }
    return pages;
  }

  it('answers for one person as it does for nobody, whatever is asked', async () => {
    const inputs: Input[] = [{}, { limit: 1 }, { offset: 1 }, { facets: true }];
    for (const input of inputs) {
      const ask = () => search({ ...input, performance_district: 'VT00', query: 'coral*' });
      nsfHolds(nsf, 0);
      const nobody = await ask();
      nsfHolds(nsf, 1, { rowAt: () => personal('2400000') });
      const somebody = await ask();
      expect(somebody).toEqual(nobody);
      expect(somebody.output).toMatchObject({ awards: [], total: 0 });
    }
    // The counting service would count the person.
    expect(queriesTo(nsf, REFINE)).toEqual([]);
  });

  it('leaves no gap where a person was, on any page of up to 250 matches', async () => {
    nsfHolds(nsf, 250, {
      rowAt: (position) => (position % 50 === 7 ? personal('2499999') : numberedAward(position)),
    });
    const pages = await pagesOf({
      limit: 100,
      performance_district: 'WA07',
      sort: 'award_number',
    });
    expect(pages.map(({ ids, next, total }) => [ids.length, next, total])).toEqual([
      [100, 100, 245],
      [100, 200, 245],
      [45, undefined, 245],
    ]);
    expect(new Set(pages.flatMap(({ ids }) => ids)).size).toBe(245);
  });

  it('counts a small set by category without the people in it', async () => {
    nsfHasNoList();
    const rows = [
      rawAward({ fundsObligatedAmt: '50000', id: '2400001' }),
      rawAward({ fundsObligatedAmt: '50001', id: '2400002', transType: 'Continuing Grant' }),
      rawAward({
        awardeeStateCode: '',
        fundsObligatedAmt: '1000001',
        id: '2400003',
        orgCodeDir: '',
        transType: '',
      }),
      personal('2400004'),
    ];
    nsfHolds(nsf, 4, { rowAt: (position) => rows[position] ?? {} });
    const { output } = await search({ facets: true, limit: 1, performance_district: 'WA07' });
    expect(output).toMatchObject({ next_offset: 1, total: 3 });
    expect(output.facets).toMatchObject({
      by_award_type: [
        { count: 1, key: '', label: 'Not given' },
        { count: 1, key: '0', label: 'Standard Grant' },
        { count: 1, key: '2', label: 'Continuing Grant' },
      ],
      by_directorate: [
        { count: 2, key: '06000000' },
        { count: 1, key: '', label: 'Not given' },
      ],
      by_size_band: [
        { count: 1, key: '1' },
        { count: 1, key: '2' },
        { count: 1, key: '5' },
      ],
      by_state: [
        { count: 2, key: 'WA', label: 'Washington' },
        { count: 1, key: '', label: 'Not given' },
      ],
    });
  });

  it("drops a person's award of another type from a large set, and pages past it", async () => {
    nsfHolds(nsf, 251, {
      rowAt: (position) =>
        position === 1
          ? { ...personal('2400001'), fundsObligatedAmt: 'pending' }
          : numberedAward(position),
    });
    const { output, text } = await search({
      limit: 3,
      performance_district: 'WA07',
      sort: 'award_number',
    });
    expect(output.awards.map(({ id }) => id)).toEqual(['2400000', '2400002']);
    expect(output.next_offset).toBe(3);
    // Not even the notice about its money names it.
    expect(output.notice).toMatch(/^Awards to individuals[^:]*limit\.$/);
    expect(text).not.toMatch(/2400001|Vantongeren/);
  });

  it('is the only filter that drops anyone', async () => {
    nsfHolds(nsf, 2, { rowAt: (position) => [rawFellow(), personal('2400003')][position] ?? {} });
    const { output } = await search({ performance_state: 'VT' });
    expect(output.awards.map(({ awardee }) => awardee.kind)).toEqual(['person', 'person']);
    expect(output).not.toHaveProperty('notice');
  });

  it.each<[string, Input]>([
    ['person_last_name', { person_last_name: 'Vantongeren' }],
    ['award_type', { award_type: 'Fellowship Award' }],
  ])('is refused beside %s, before any request', async (other, filters) => {
    const { result, text } = await searchFailure({ ...filters, performance_district: 'VT00' });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'invalid_filter' } },
    });
    expect(text).toContain(other);
    expect(text).not.toContain('Vantongeren');
    expect(nsf.requests).toHaveLength(0);
  });
});

describe('no match', () => {
  const OLD = 'Awards before about 1990 rarely have an abstract to search.';
  const AWARDEE =
    'awardee_name must be part of the name NSF records, such as Massachusetts Institute of Technology for MIT. Try the campus or city word alone (Boulder, Urbana-Champaign, Stony Brook); some universities are recorded as their foundation.';
  const CODE =
    'NSF matches nothing for a program code it does not know or that only manages awards; try the program by name.';
  const ORGANIZATION = 'Check the code with nsf_list_reference topic organizations.';
  const WORDS =
    'Each word matches only as written, so end it with * for its other forms: microb* finds microbe, microbes, and microbial.';
  const FIRST_NAME =
    'person_first_name must be the name NSF records, such as Christopher, not Chris; its first letter alone finds every name that starts with it.';
  const LAST_NAME = 'person_last_name has several words; try one of them.';
  const LATER = '2000-01-01';
  const NUMBER = 'For an award number, call nsf_get_awards.';
  const STATES =
    'awardee_states holds US states and territories only, and an award must match awardee_country too; send one of them.';
  const SITE =
    'performance_site must be part of the institution name NSF records, such as University of California-Berkeley for UC Berkeley, or try the campus or city word alone (Boulder, Urbana-Champaign, Stony Brook).';
  beforeEach(() => {
    nsfHolds(nsf, 0);
    nsfHasNoList();
  });

  it.each<[Input, string]>([
    [{ query: 'coral* reef*' }, 'Try OR between terms or fewer words.'],
    [{ query: '(coral* OR kelp*) AND reef*' }, 'Try OR between terms or fewer words.'],
    [{ query: 'coral' }, WORDS],
    [{ query: 'coral* OR reef' }, WORDS],
    [{ query: 'coral*', title_only: true }, 'Drop title_only to search abstracts too.'],
    [{ query: '2400001' }, NUMBER],
    [{ query: 'DMR-1420634' }, NUMBER],
    [{ query: 'NSF award 1420634 and 2414178' }, NUMBER],
    [{ query: '"AST 1420634"', start_date_to: '1985-01-01', title_only: true }, NUMBER],
    // The letters of another funder, so what stands there can be a word.
    [{ query: 'ZZZ 1420634' }, `Try OR between terms or fewer words. ${WORDS}`],
    [{ awardee_country: 'Germany', awardee_states: ['WA'], start_date_from: LATER }, STATES],
    [
      { performance_country: 'Germany', performance_state: 'WA' },
      'performance_state holds US states and territories only, and an award must match performance_country too; send one of them.',
    ],
    [
      { performance_country: 'Germany', performance_district: 'VT00' },
      `performance_district holds US congressional districts only, and an award must match performance_country too; send one of them. ${NO_FELLOWS}`,
    ],
    [
      { awardee_states: ['Micronesia'], start_date_from: LATER },
      'NSF files awardees in Micronesia by country, so send Micronesia as awardee_country instead of FM as a state.',
    ],
    [{ query: 'pi:x' }, 'NSF has no field prefixes; use the named inputs.'],
    [{ person_first_name: 'Chris', person_last_name: 'Li' }, FIRST_NAME],
    [{ person_first_name: 'C', person_last_name: 'De La Cruz' }, LAST_NAME],
    [{ programs: ['999999'] }, CODE],
    [{ programs: ['191Y00'] }, CODE],
    [{ programs: ['CAREER', '9999'] }, CODE],
    [{ awardee_name: 'MIT' }, AWARDEE],
    [{ performance_site: 'UC Berkeley' }, SITE],
    [{ directorate: 'GEO' }, ORGANIZATION],
    [
      { performance_district: 'WY01' },
      `A state with one district has 00, as in VT00, and an award keeps the district it was filed under. ${NO_FELLOWS}`,
    ],
    [{ division: '03210000' }, ORGANIZATION],
    [
      { aln: '47.080' },
      'Inactive. NSF files its old awards under current listings, so aln finds none; USAspending keeps this number.',
    ],
    [
      { aln: '47.081' },
      'Inactive. NSF files its old awards under current listings, so aln finds none; USAspending keeps this number.',
    ],
    [
      { aln: '47.082' },
      'Inactive. NSF files its old awards under current listings, so aln finds none; USAspending keeps this number. For Recovery Act awards, send 6890 in programs.',
    ],
    [{ award_date_to: '1989-12-31', query: 'coral*' }, OLD],
    [{ award_date_from: '1985-01-01', query: 'coral*' }, OLD],
    [{ query: 'coral*', start_date_from: '1985-01-01' }, OLD],
    [{ query: 'coral*', start_date_to: '1985-01-01' }, OLD],
    [{ expiration_date_from: '1985-01-01', query: 'coral*' }, OLD],
    [{ expiration_date_to: '1985-01-01', query: 'coral*' }, OLD],
  ])('of %j says what to try', async (input, hint) => {
    const { output, text } = await search(input);
    expect(output).toMatchObject({ awards: [], total: 0, total_is_lower_bound: false });
    const [, ...hints] = output.notice?.split('No awards match. ') ?? [];
    expect(hints).toEqual([hint]);
    expect(unescapeMarkdown(text)).toContain(`No awards match. ${hint}`);
  });

  it.each<[Input]>([
    [{ query: 'coral*' }],
    [{ query: 'coral* OR reef*' }],
    [{ query: 'c?ral*' }],
    [{ awardee_country: 'Gabon', start_date_from: LATER }],
    [{ awardee_country: 'us', awardee_states: ['WY'], start_date_from: LATER }],
    [{ performance_country: 'us', performance_state: 'WY' }],
    [{ performance_country: 'Germany' }],
    [{ query: '"coral reef"' }],
    [{ query: '"corals: a survey"' }],
    [{ query: '24000011' }],
    [{ person_last_name: 'Li' }],
    [{ person_first_name: 'C.', person_last_name: 'Li' }],
    [{ aln: '47.049' }],
    [{ programs: ['CAREER'] }],
    [{ award_date_from: '1980-01-01', award_date_to: '1985-01-01' }],
    [{ award_date_from: '1990-01-01', query: 'coral*' }],
  ])('of %j says no more than that', async (input) => {
    const { output } = await search(input);
    expect(output.notice).toBe('No awards match.');
  });

  it('in a district still says that fellowships are left out', async () => {
    const { output } = await search({ performance_district: 'VT00' });
    expect(output.notice).toContain('No awards match.');
    expect(output.notice).toContain(NO_FELLOWS);
  });

  it('names lookup-resolved codes on 0 matches without echoing caller text or extra requests', async () => {
    nsfFindsPrograms(nsf, 'BII', [['179Y00', 'BII-Bio Integration Institutes']]);
    const bii = await search({ programs: ['BII'] });
    expect(bii.output).toMatchObject({ awards: [], total: 0 });
    expect(bii.output.notice).toBe(
      "No awards match. programs resolved to 179Y00, which NSF's program filter may match nothing under; search the program name in query with title_only: true and copy the codes from matching awards.",
    );
    expect(bii.output.notice).not.toContain('BII');
    expect(unescapeMarkdown(bii.text)).toContain(bii.output.notice ?? '');
    expect(queriesTo(nsf, AWARDS)).toHaveLength(1);

    nsfFindsPrograms(nsf, 'CNS', [
      ['Y58500', 'JUSTICE-CNS'],
      ['171400', 'Special Projects - CNS'],
      ['083Y00', 'CNS-Comp & Netwrk Systems Core'],
    ]);
    const cns = await search({ programs: ['CNS'] });
    expect(cns.output.notice).toBe(
      "No awards match. programs resolved to 083Y00, which NSF's program filter may match nothing under; search the program name in query with title_only: true and copy the codes from matching awards.",
    );
    expect(cns.output.notice).not.toContain('CNS');

    // Mixed lookup-resolved + raw code emits both hints cleanly without echoing caller text.
    const mixedUnknown = await search({ programs: ['BII', '999999'] });
    expect(mixedUnknown.output.notice).toBe(
      `No awards match. ${CODE} programs resolved to 179Y00, which NSF's program filter may match nothing under; search the program name in query with title_only: true and copy the codes from matching awards.`,
    );
    const mixedManaging = await search({ programs: ['BII', '191Y00'] });
    expect(mixedManaging.output.notice).toBe(mixedUnknown.output.notice);
    expect(mixedManaging.output.applied_filters.programs).toEqual([
      { code: '179Y00', kind: 'program', name: 'BII-Bio Integration Institutes' },
      { code: '191Y00', kind: 'program', name: 'Racial Equity in STEM Ed' },
    ]);
  });

  it('for several reasons gives each hint once', async () => {
    const { output } = await search({
      award_date_from: '1980-01-01',
      award_date_to: '1985-01-01',
      programs: ['999999', '888888'],
      query: 'title:coral reef',
      title_only: true,
    });
    expect(output.notice).toBe(
      [
        'No awards match.',
        'Try OR between terms or fewer words.',
        WORDS,
        'Drop title_only to search abstracts too.',
        'NSF has no field prefixes; use the named inputs.',
        CODE,
        OLD,
      ].join(' '),
    );
  });
});

describe('a notice', () => {
  beforeEach(() => {
    nsfHasNoList();
  });

  it('about names comes with a person filter and points to pi_id without a count', async () => {
    nsfHolds(nsf, 3);
    const { output, text } = await search({ person_last_name: 'Lindqvist' });
    const notice =
      'Matches are by name and can mix different people; compare pi_id (for the lead investigator), awardee, and field.';
    expect(output.notice).toBe(notice);
    expect(output.awards[0]?.pi_id).toBe('000900001');
    expect(unescapeMarkdown(text)).toContain(notice);
    expect(text).toContain('**PI ID:** 000900001');
  });

  it('does not add a pre-1976 notice for performance_country and sends both routes with facets', async () => {
    nsfHolds(nsf, 2);
    nsfCounts(2);
    const { output, text } = await search({ facets: true, performance_country: 'de' });
    const codes = 'GM,GE,BZ';
    expect(queriesTo(nsf, AWARDS)).toEqual([{ offset: '0', perfCountryCode: codes, rpp: '25' }]);
    expect(queriesTo(nsf, REFINE)).toEqual([{ 'perf_inst.perf_ctry_code': codes }]);
    expect(output.applied_filters.performance_country).toBe('Germany');
    expect(output.notice).toBeUndefined();
    expect(unescapeMarkdown(text)).toContain('performance_country Germany;');
  });

  it('about a short form comes with awardees that it matched', async () => {
    nsfHolds(nsf, 2);
    const { output, text } = await search({ awardee_name: 'MIT' });
    const notice =
      'awardee_name looks like a short form, which can match other organizations, so check which awardees it found. If they are wrong, send the full name NSF records, such as Massachusetts Institute of Technology for MIT.';
    expect(output.notice).toBe(notice);
    expect(unescapeMarkdown(text)).toContain(notice);
  });

  it('about awards without a country comes with an awardee_country', async () => {
    nsfHolds(nsf, 2);
    nsf.answerAll(REFINE, () =>
      Response.json(
        countsBody({
          countries: [
            ['GM', 1],
            ['GE', 1],
          ],
          sizes: [['3', 2]],
        }),
      ),
    );
    const { output, text } = await search({ awardee_country: 'germany', facets: true });
    const codes = 'GM,GE,BZ';
    expect(queriesTo(nsf, AWARDS)).toEqual([{ awardeeCountryCode: codes, offset: '0', rpp: '25' }]);
    expect(queriesTo(nsf, REFINE)).toEqual([{ 'inst.ctry_code': codes }]);
    const notice =
      'NSF gives no country for about 111,800 awards, nearly all from before 1976, so older ones can be missing here.';
    expect(output.applied_filters.awardee_country).toBe('Germany');
    expect(output.notice).toBe(notice);
    expect(output.facets?.by_country).toEqual([
      { count: 1, key: 'GM', label: 'Germany' },
      { count: 1, key: 'GE', label: 'Germany' },
    ]);
    expect(unescapeMarkdown(text)).toContain(notice);
    expect(text).toContain('Germany');
  });

  it('about fellows and about a short form both come with a performance_site', async () => {
    nsfHolds(nsf, 2);
    nsfCounts(2);
    const { output, text } = await search({
      award_type: 'Fellowship Award',
      facets: true,
      performance_site: 'UC Berkeley',
    });
    const asked = { awd_istr_code: '7' };
    expect(queriesTo(nsf, AWARDS)).toEqual([
      { ...asked, offset: '0', perfLocation: '"UC Berkeley"', rpp: '25' },
    ]);
    expect(queriesTo(nsf, REFINE)).toEqual([
      { ...asked, 'perf_inst.perf_inst_name': '"UC Berkeley"' },
    ]);
    const notice =
      'NSF gives a host institution for about nine in ten fellows who started in 2012 or later and almost none before, so earlier fellows are missing here. performance_site looks like a short form, which can match other institutions and miss the one you mean, so check which sites it found. If they are wrong or few, send the full name NSF records, such as University of California-Berkeley for UC Berkeley.';
    expect(output.applied_filters.performance_site).toBe('UC Berkeley');
    expect(output.notice).toBe(notice);
    expect(unescapeMarkdown(text)).toContain(notice);
    expect(unescapeMarkdown(text)).toContain('performance_site UC Berkeley;');
  });

  it('names the awards on the page whose money could not be read', async () => {
    nsfHolds(nsf, 2, {
      rowAt: (position) =>
        position === 0 ? rawAward({ fundsObligated: ['FY 2024: 300000'] }) : numberedAward(5),
    });
    const { output, text } = await search();
    const notice = "NSF's money field could not be read for 2400001; see its award page.";
    expect(output.awards[0]).not.toHaveProperty('obligated_amount');
    expect(output.awards[1]).toHaveProperty('obligated_amount', 500_000);
    expect(output.notice).toBe(notice);
    expect(text).toContain(notice);
  });

  it('of the filters is kept beside the others, each on both surfaces', async () => {
    nsfHolds(nsf, 40);
    nsfFindsPrograms(nsf, 'computational math', [
      ['127100', 'COMPUTATIONAL MATHEMATICS'],
      ['1271', 'COMPUTATIONAL MATHEMATICS'],
    ]);
    const { output, text } = await search({
      division: 'AST',
      programs: ['', 'computational math', '1045'],
      query: 'climate or ocean',
    });
    for (const notice of [
      'Lower-case "or" was searched as a word; write OR to match either term.',
      'AST names two divisions. This used 03230000, which holds awards still running at the 2026 reorganization; most awards that had already ended are under 03020000, so repeat the call with that code for the rest.',
      'Entry 2 of programs matched part of one name, 127100 COMPUTATIONAL MATHEMATICS; send a code if that is the wrong program.',
      'COMPUTATIONAL MATHEMATICS is also reference code 1271, which tags awards in and outside the program; send 1271 to search by the tag.',
      'programs holds a program and an initiative, so each award matches one of each; send them in separate calls to match either.',
      NEWEST,
    ]) {
      expect(output.notice).toContain(notice);
      expect(unescapeMarkdown(text)).toContain(notice);
    }
  });
});

describe('another way to write the same text', () => {
  const FULL_SIZE =
    'NSF drops small digits, so this search wrote them full size, as CO2 for CO₂. An award whose own text has CO₂ is indexed as CO and can be missing here.';
  beforeEach(() => {
    nsfHasNoList();
    nsfCounts(3);
  });

  it('is what NSF is asked for, shown as sent, with a notice on both surfaces', async () => {
    nsfHolds(nsf, 3);
    const { output, text } = await search({ facets: true, query: 'H₂O₂', title_only: true });
    expect(queriesTo(nsf, AWARDS)).toEqual([
      { AwardTitleOnly: 'true', Keyword: 'H2O2', offset: '0', rpp: '25' },
    ]);
    expect(queriesTo(nsf, REFINE)).toEqual([{ AwardTitleOnly: 'true', Keyword: 'H2O2' }]);
    expect(output.applied_filters.query).toBe('H2O2');
    expect(output.notice).toBe(FULL_SIZE);
    expect(unescapeMarkdown(text)).toContain('query H2O2;');
    expect(unescapeMarkdown(text)).toContain(FULL_SIZE);
  });

  it('has the same notice when nothing matches, and none when the caller wrote it', async () => {
    nsfHolds(nsf, 0);
    expect((await search({ query: 'CO₂*' })).output.notice).toBe(`${FULL_SIZE} No awards match.`);
    expect((await search({ query: 'CO2*' })).output.notice).toBe('No awards match.');
  });

  it('is asked for beside the text as typed, in the search and in the counts', async () => {
    nsfHolds(nsf, 3);
    const { output, text } = await search({
      facets: true,
      person_last_name: 'Muñoz',
      query: 'Schrödinger',
    });
    const asked = {
      IncludeCoPI: 'true',
      Keyword: 'Schrödinger OR Schrodinger OR Schroedinger',
      'pi.pi_last_name': '"Muñoz Munoz"',
    };
    expect(queriesTo(nsf, AWARDS)).toEqual([{ ...asked, offset: '0', rpp: '25' }]);
    expect(queriesTo(nsf, REFINE)).toEqual([asked]);
    expect(output.applied_filters).toMatchObject({
      person_last_name: 'Muñoz',
      query: asked.Keyword,
    });
    expect(output.notice).toBe(
      'Matches are by name and can mix different people; compare pi_id (for the lead investigator), awardee, and field.',
    );
    expect(unescapeMarkdown(text)).toContain(`query ${asked.Keyword}; person_last_name Muñoz;`);
  });

  it('sends apostrophe investigator names in both spellings on search and refine with no one-spelling notice', async () => {
    nsfHolds(nsf, 3);
    const { output, text } = await search({
      facets: true,
      person_first_name: 'James',
      person_last_name: 'O’Brien',
    });
    const asked = {
      IncludeCoPI: 'true',
      'pi.pi_frst_name': '"James"',
      'pi.pi_last_name': '"O\'Brien OBrien"',
    };
    expect(queriesTo(nsf, AWARDS)).toEqual([{ ...asked, offset: '0', rpp: '25' }]);
    expect(queriesTo(nsf, REFINE)).toEqual([asked]);
    expect(output.applied_filters).toMatchObject({
      person_first_name: 'James',
      person_last_name: "O'Brien",
    });
    expect(output.notice).toBe(
      'Matches are by name and can mix different people; compare pi_id (for the lead investigator), awardee, and field.',
    );
    expect(unescapeMarkdown(text)).toContain("person_last_name O'Brien;");
  });

  it('maps newly added official awardees on both search and refine routes', async () => {
    nsfHolds(nsf, 3);
    const { output, text } = await search({
      awardee_name: 'Virginia Tech',
      facets: true,
    });
    const sent = '"Virginia Polytechnic Institute and State University"';
    expect(queriesTo(nsf, AWARDS)).toEqual([{ awardeeName: sent, offset: '0', rpp: '25' }]);
    expect(queriesTo(nsf, REFINE)).toEqual([{ organization: sent }]);
    expect(output.applied_filters.awardee_name).toBe(
      'Virginia Polytechnic Institute and State University',
    );
    const notice =
      'NSF records some names with & and others with and; repeat the call with the other form for the rest.';
    expect(output.notice).toBe(notice);
    expect(unescapeMarkdown(text)).toContain(notice);
  });

  it('that NSF was not asked for is named on both surfaces', async () => {
    nsfHolds(nsf, 0);
    const { output, text } = await search({
      person_last_name: 'García Márquez',
      query: 'naïve* café* résumé* rôle* élan* fiancé*',
    });
    for (const notice of [
      'There was no room to ask NSF for every spelling. Not searched: elan*, fiance*.',
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records most names without accents, so repeat the call without them.',
    ]) {
      expect(output.notice).toContain(notice);
      expect(unescapeMarkdown(text)).toContain(notice);
    }
  });

  it('is no reason for a hint about words the caller did not type', async () => {
    nsfHolds(nsf, 0);
    // Oel has the three letters that a hint about other word forms takes, and Öl has two.
    const { output } = await search({ query: 'Öl' });
    expect(output.applied_filters.query).toBe('Öl OR Ol OR Oel');
    expect(output.notice).toBe('No awards match.');
  });

  it('is part of the hint when an accented awardee_name finds nothing', async () => {
    const held = nsfHolds(nsf, 0);
    const hint =
      'awardee_name was searched without accents, as NSF records organizations. For a person who holds an award, use person_last_name.';
    const { output, text } = await search({ awardee_name: 'Université Exemple' });
    expect(output.applied_filters.awardee_name).toBe('Universite Exemple');
    expect(output.notice).toContain(hint);
    expect(unescapeMarkdown(text)).toContain(hint);
    expect((await search({ awardee_name: 'Universite’s' })).output.notice).not.toContain('accents');
    held.total = 2;
    expect((await search({ awardee_name: 'Université Exemple' })).output.notice).toBeUndefined();
  });

  it('of an award number is still an award number', async () => {
    nsfHolds(nsf, 0);
    const { output } = await search({ query: '２４００００１' });
    expect(output.notice).toBe('No awards match. For an award number, call nsf_get_awards.');
  });
});

it('the filters as understood are written down before any award is asked for', async () => {
  const ctx = createMockContext({ errors: searchAwardsTool.errors });
  let early: unknown;
  nsf.answerAll(AWARDS, () => {
    early = getEnrichment(ctx).applied_filters;
    return webPage(500);
  });
  await settle(() =>
    searchAwardsTool.handler(searchAwardsTool.input.parse({ query: 'coral reef' }), ctx),
  );
  expect(early).toMatchObject({ query: 'coral AND reef', sort: 'newest', status: 'any' });
});

describe('programs', () => {
  it('found by name reach both routes and are shown with every code used', async () => {
    nsfHolds(nsf, 3);
    nsfCounts(3);
    nsfHasNoList();
    nsfFindsPrograms(nsf, 'Biological Oceanography', [['165000', 'BIOLOGICAL OCEANOGRAPHY']]);
    const { output, text } = await search({
      facets: true,
      programs: ['Biological Oceanography', 'SBIR', 'CAREER'],
    });
    const sent = {
      BooleanElement: 'Any',
      ProgEleCode: '165000,537100,537300',
      ProgRefCode: '1045',
    };
    expect(queriesTo(nsf, AWARDS)).toEqual([{ ...sent, offset: '0', rpp: '25' }]);
    expect(queriesTo(nsf, REFINE)).toEqual([sent]);
    expect(output.applied_filters.programs).toEqual([
      { code: '165000', kind: 'program', name: 'BIOLOGICAL OCEANOGRAPHY' },
      { code: '537100', kind: 'program', name: 'SBIR Phase I' },
      { code: '537300', kind: 'program', name: 'SBIR Phase II' },
      { code: '1045', kind: 'initiative', name: 'CAREER-Faculty Erly Career Dev' },
    ]);
    for (const shown of [
      '165000 BIOLOGICAL OCEANOGRAPHY (program)',
      '1045 CAREER-Faculty Erly Career Dev (initiative)',
    ])
      expect(unescapeMarkdown(text)).toContain(shown);
  });

  it('resolves newly bundled acronyms with 0 lookups and emits RCN/NEON notices only for names', async () => {
    nsfHolds(nsf, 2);
    const crii = await search({ programs: ['CRII', 'CREST'] });
    expect(crii.output.applied_filters.programs).toEqual([
      { code: '8228', kind: 'initiative', name: 'CISE Resrch Initiatn Initiatve' },
      { code: '913100', kind: 'program', name: 'Centers for Rsch Excell in S&T' },
    ]);
    expect(nsf.requests).toHaveLength(1);

    const rcn = await search({ programs: ['RCN'] });
    expect(rcn.output.applied_filters.programs).toEqual([
      { code: '1664', kind: 'initiative', name: 'RESEARCH COORD NETWK IN BIO SC' },
    ]);
    expect(rcn.output.notice).toBe(
      '1664 covers Research Coordination Networks in biology (251 of 480 awards with RCN in the title); search RCN in query with title_only: true for the rest.',
    );
    expect(unescapeMarkdown(rcn.text)).toContain(rcn.output.notice ?? '');

    const rawRcn = await search({ programs: ['1664'] });
    expect(rawRcn.output.applied_filters.programs).toEqual([
      { code: '1664', kind: 'initiative', name: 'RESEARCH COORD NETWK IN BIO SC' },
    ]);
    expect(rawRcn.output.notice).toBeUndefined();
    expect(unescapeMarkdown(rawRcn.text)).toContain(
      '1664 RESEARCH COORD NETWK IN BIO SC (initiative)',
    );

    const neon = await search({ programs: ['NEON'] });
    expect(neon.output.notice).toBe(
      "795900 covers research that uses NEON, not the observatory's own facility awards such as 2217817; search NEON in query with title_only: true for the rest.",
    );
    expect(unescapeMarkdown(neon.text)).toContain(neon.output.notice ?? '');

    const rawNeon = await search({ programs: ['795900'] });
    expect(rawNeon.output.applied_filters.programs).toEqual([
      { code: '795900', kind: 'program', name: 'MacroSysBIO & NEON-Enabled Sci' },
    ]);
    expect(rawNeon.output.notice).toBeUndefined();
  });

  it('names managing_program_name from PROGRAM_ELEMENT_NAMES on both surfaces when managingPec is absent from progEleCode', async () => {
    nsfHolds(nsf, 2, {
      rowAt: (index) =>
        index === 0
          ? rawAward({
              fundProgramName: 'SOME OTHER PROGRAM',
              id: '2400001',
              managingPec: '191Y00',
              progEleCode: '797000',
            })
          : rawAward({
              fundProgramName: 'SOME OTHER PROGRAM',
              id: '2400002',
              managingPec: '370Y00',
              progEleCode: '797000',
            }),
    });
    const { output, text } = await search();
    expect(output.awards[0]).toMatchObject({
      managing_program_code: '191Y00',
      managing_program_name: 'Racial Equity in STEM Ed',
    });
    expect(output.awards[1]).toMatchObject({ managing_program_code: '370Y00' });
    expect(output.awards[1]).not.toHaveProperty('managing_program_name');
    expect(text).toContain('**Managing program:** 191Y00 Racial Equity in STEM Ed');
    expect(text).toContain('**Managing program:** 370Y00 · **Programs:**');
    expect(nsf.requests).toHaveLength(1);
  });
});

describe('limit', () => {
  it('over 250 is lowered, with a notice, a log line, and a count', async () => {
    nsfHolds(nsf, 40);
    const notice = 'limit 1000 was reduced to 250, the most one call returns.';
    const { output, text } = await search({ limit: 1_000 });
    expect(queriesTo(nsf, AWARDS)[0]?.rpp).toBe('250');
    expect(output.notice).toBe(notice);
    expect(text).toContain(notice);
    expect(counted).toEqual([
      {
        attributes: { control: 'limit', tool: 'nsf_search_awards' },
        by: 1,
        name: 'nsf.limit.clamped',
      },
    ]);

    const ctx = createMockContext({ errors: searchAwardsTool.errors });
    await succeed(() =>
      searchAwardsTool.handler(searchAwardsTool.input.parse({ limit: 1_000, query: 'zyx' }), ctx),
    );
    const { calls } = ctx.log as MockContextLogger;
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls)).not.toContain('zyx');
  });

  it('of 250 is served as it is', async () => {
    nsfHolds(nsf, 300);
    const { output } = await search({ limit: 250, sort: 'award_number' });
    expect(output.awards).toHaveLength(250);
    expect(output).not.toHaveProperty('notice');
    expect(counted).toEqual([]);
  });
});

describe('an award', () => {
  const ABSTRACT = `${'Corals recover. '.repeat(18)}Some take 100 years to do so.`;

  it('is a summary that says what nsf_get_awards would add', async () => {
    nsfHolds(nsf, 1, {
      rowAt: () =>
        rawAward({
          abstractText: ABSTRACT,
          awdSpAttnCode: '37',
          coPDPI: ['Rowan Achterberg r@example.edu', 'Sasha Oyelaran (Former) s@example.edu'],
          jrnl: [{ artTitl: 'Reefs' }, { artTitl: 'Kelp' }],
          projectOutComesReport: '<p>Corals recover.</p>',
        }),
    });
    const { output } = await search();
    expect(output.awards).toEqual([
      {
        abstract_snippet: `${'Corals recover. '.repeat(18)}Some take 10…`,
        active: true,
        alns: ['47.050'],
        award_date: '2024-07-15',
        award_type: 'Standard Grant',
        award_url: 'https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2400001',
        awardee: {
          city: 'NORTHFIELD',
          country: 'United States',
          kind: 'organization',
          name: 'Northfield State University',
          parent_uei: 'ABCDEFGHJKL2',
          state: 'WA',
          uei: 'ABCDEFGHJKL1',
        },
        co_pis: ['Rowan Achterberg'],
        directorate: 'GEO',
        division: 'OCE',
        division_code: '06040000',
        expiration_date: '2027-09-30',
        former_investigators: ['Sasha Oyelaran'],
        has_project_outcomes: true,
        id: '2400001',
        managing_program_code: '165000',
        managing_program_name: 'BIOLOGICAL OCEANOGRAPHY',
        obligated_amount: 500_000,
        performance_site: 'Northfield State University',
        pi: 'Avery Q Lindqvist',
        pi_id: '000900001',
        program_names: 'BIOLOGICAL OCEANOGRAPHY',
        program_officer: 'Morgan Tellier',
        publication_count: 2,
        start_date: '2024-10-01',
        terminated: true,
        title: 'Coral reef recovery after bleaching',
      },
    ]);
  });

  it('with only the fields NSF always sends has nothing made up', async () => {
    nsfHolds(nsf, 1, {
      rowAt: () => ({
        activeAwd: 'false',
        id: '7000001',
        title: 'Reef survey',
        transType: 'Contract',
      }),
    });
    const { output, text } = await search();
    expect(output.awards).toEqual([
      {
        active: false,
        alns: [],
        award_type: 'Contract',
        award_url: 'https://www.nsf.gov/awardsearch/show-award/?AWD_ID=7000001',
        awardee: expect.objectContaining({ kind: expect.any(String) }),
        co_pis: [],
        former_investigators: [],
        has_project_outcomes: false,
        id: '7000001',
        publication_count: 0,
        terminated: false,
        title: 'Reef survey',
      },
    ]);
    expect(text).toMatch(/PI:\W+not given/);
    expect(text).not.toMatch(/undefined|null|NaN|\$|Awarded:|UEI|Division/);
  });

  it('held by a fellow has a state but no city', async () => {
    nsfHolds(nsf, 1, { rowAt: () => rawFellow() });
    const { output, text } = await search();
    expect(output.awards[0]?.awardee).toEqual({
      country: 'United States',
      kind: 'person',
      name: 'Marisol Vantongeren',
      state: 'VT',
    });
    expect(text).not.toMatch(/LITTLE HOLLOW|VT00/);
  });

  it('includes program_officer and performance_site on both surfaces, withholding home sites for fellows', async () => {
    nsfHolds(nsf, 3, {
      rowAt: (position) =>
        position === 0
          ? rawAward()
          : position === 1
            ? rawFellow({ id: '2400002' })
            : rawFellow({
                id: '2400003',
                perfCity: 'CAMBRIDGE',
                perfDistrictCode: 'MA05',
                perfLocation: 'Riverbend Institute',
                perfStateCode: 'MA',
              }),
    });
    const { output, text } = await search();
    expect(output.awards[0]).toMatchObject({
      performance_site: 'Northfield State University',
      program_officer: 'Morgan Tellier',
    });
    expect(output.awards[1]?.program_officer).toBe('Morgan Tellier');
    expect(output.awards[1]).not.toHaveProperty('performance_site');
    expect(output.awards[2]).toMatchObject({
      performance_site: 'Riverbend Institute',
      program_officer: 'Morgan Tellier',
    });
    expect(text).toContain('**Program officer:** Morgan Tellier');
    expect(text).toContain('**Performance site:** Northfield State University');
    expect(text).toContain('**Performance site:** Riverbend Institute');
    expect(text).not.toMatch(/CAMBRIDGE|MA05|Vantongeren, Marisol/i);
  });
});

describe('content[]', () => {
  it('shows every value of the result', async () => {
    nsfHolds(nsf, 1_234, {
      rowAt: (position) =>
        position === 0 ? rawFellow({ coPDPI: ['Sasha Oyelaran (Former) null'] }) : rawAward(),
    });
    nsf.answerAll(REFINE, () =>
      Response.json(
        countsBody({
          awardTypes: [['0', 1_234]],
          countries: [['US', 1_234]],
          directorates: [['06000000', 1_234]],
          sizes: [['3', 1_234]],
          states: [['WA', 1_234]],
        }),
      ),
    );
    nsfHasNoList();
    const { output, text } = await search({
      aln: '47.050',
      award_date_from: '2020-01-01',
      award_date_to: '2024-12-31',
      award_type: 'Standard Grant',
      awardee_name: 'Northfield *State* University',
      awardee_parent_uei: 'ABCDEFGHJKL2',
      awardee_states: ['WA', 'OR'],
      awardee_uei: 'ABCDEFGHJKL1',
      directorate: 'GEO',
      division: 'OCE',
      expiration_date_from: '2025-01-01',
      expiration_date_to: '2030-12-31',
      facets: true,
      limit: 2,
      max_obligated: 900_000,
      min_obligated: 1_000,
      awardee_country: 'us',
      performance_country: 'us',
      performance_site: 'Northfield State',
      performance_state: 'WA',
      person_first_name: 'Avery',
      person_last_name: 'Lindqvist',
      program_officer: 'Morgan Tellier',
      programs: ['165000', 'CAREER'],
      query: '"coral reef" OR kelp',
      start_date_from: '2020-02-01',
      start_date_to: '2025-01-31',
      status: 'active',
      title_only: true,
    });
    const plain = unescapeMarkdown(text);
    const leaves = leavesOf(output);
    // Every filter but the district, which would leave the fellow out, every facet, and a next page.
    expect(Object.keys(output.applied_filters)).toHaveLength(29);
    expect(Object.values(output.facets ?? {}).every((list) => list.length === 1)).toBe(true);
    expect(output.next_offset).toBe(2);
    for (const { path, value } of leaves) {
      if (typeof value === 'boolean') continue;
      const shown = /obligated_amount/.test(path)
        ? `$${Number(value).toLocaleString('en-US')}`
        : path === '/total'
          ? '1,234'
          : String(value);
      expect(plain, path).toContain(shown);
    }
    for (const name of Object.keys(output.applied_filters)) expect(plain).toContain(`${name} `);
    expect(plain).toMatch(/lower bound:\W+no/);
    expect(plain).toMatch(/Next offset:\W+2\b/);
    expect(plain).toMatch(/title_only true/);
    expect(plain).toMatch(/include_co_pi true/);
  });

  it('puts the totals first, then the counts, then the awards', async () => {
    nsfHolds(nsf, 2);
    nsfCounts(2);
    nsfHasNoList();
    const { text } = await search({ facets: true });
    const places = ['Total:', '| Size |', '### [Coral reef'].map((part) => text.indexOf(part));
    expect(places).not.toContain(-1);
    expect(places).toEqual(places.toSorted((a, b) => a - b));
    expect(text.match(/^### /gm)).toHaveLength(2);
  });

  it('lets no text of NSF or the caller act as Markdown', async () => {
    const link = '](https://evil.example.com) **x**';
    nsfHolds(nsf, 1, {
      rowAt: () =>
        rawAward({ abstractText: `[a${link}\n# Heading`, awardeeName: link, title: `Reef${link}` }),
    });
    nsf.answerAll(REFINE, () =>
      Response.json(countsBody({ sizes: [['3', 1]], states: [[`| ${link}`, 1]] })),
    );
    nsfHasNoList();
    const { text } = await search({ awardee_name: `Reef ${link}`, facets: true });
    // In any case, since the code of a state is put in upper case.
    expect(text).not.toMatch(/(?<!\\)\]\(https:\/\/evil/i);
    expect(text).not.toMatch(/\*\*x\*\*/i);
    expect(text).not.toMatch(/^# Heading/m);
    // A bar from NSF would add a column to the table of counts.
    const row = text.split('\n').find((line) => line.startsWith('|') && /evil/i.test(line));
    expect(row?.match(/(?<!\\)\|/g)).toHaveLength(4);
  });
});

describe('an error', () => {
  const RETRY = { retryable: true };

  it.each([
    {
      code: JsonRpcErrorCode.ValidationError,
      data: {},
      input: { aln: 'zyx' },
      message: 'aln takes',
      reason: 'invalid_filter',
      recovery:
        'Correct the input named in the message and call again. nsf_list_reference lists the valid organization codes, award types, and assistance listings.',
    },
    {
      code: JsonRpcErrorCode.ValidationError,
      data: {},
      input: { awardee_country: 'AU' },
      message:
        "awardee_country is a code for Austria in NSF's list and for Australia in ISO 3166. Send the name of the country you mean.",
      reason: 'invalid_filter',
      recovery:
        'Correct the input named in the message and call again. nsf_list_reference lists the valid organization codes, award types, and assistance listings.',
    },
    {
      code: JsonRpcErrorCode.ValidationError,
      data: {},
      input: { query: 'climate OR ocean NOT policy' },
      message: '(climate OR ocean) NOT policy',
      reason: 'unsupported_query',
      recovery:
        'Rewrite query using the message. Call nsf_list_reference with topic query_syntax for examples.',
    },
    {
      code: JsonRpcErrorCode.ValidationError,
      data: {},
      input: { programs: ['CAREER', 'zyxnone'] },
      message: 'Entry 2 of programs',
      reason: 'unknown_program',
      recovery:
        'Send one distinctive word of the name, since NSF shortens many, or a code. nsf_get_awards lists the codes of any award from the program.',
    },
    {
      code: JsonRpcErrorCode.ValidationError,
      data: {
        candidates: [
          { code: '571000', kind: 'program', name: 'CORAL GENOMICS' },
          { code: '573R', kind: 'initiative', name: 'CORAL FELLOWS' },
        ],
      },
      input: { programs: ['zyxseveral'] },
      message: '573R CORAL FELLOWS (initiative)',
      reason: 'ambiguous_program',
      recovery:
        'Call again with the code you mean from the message. Several of one kind match any of them.',
    },
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: RETRY,
      input: { programs: ['zyxdown'] },
      message: 'Entry 1 of programs',
      reason: 'program_lookup_unavailable',
      recovery:
        'Retry in a few minutes, or send program codes, which need no lookup; nsf_get_awards lists the codes of any award from the program.',
    },
  ])(
    '$reason comes before any award is asked for, on both surfaces',
    async ({ code, data, input, message, reason, recovery }) => {
      nsfFindsPrograms(nsf, 'zyxnone', []);
      nsfFindsPrograms(nsf, 'zyxseveral', [
        ['571000', 'CORAL GENOMICS'],
        ['573R', 'CORAL FELLOWS'],
      ]);
      const { result, text } = await searchFailure({ ...input, facets: true });
      expect(result.structuredContent).toMatchObject({
        error: { code, data: { ...data, reason, recovery: { hint: recovery } } },
      });
      expect(unescapeMarkdown(text)).toContain(message);
      expect(text).toContain(recovery);
      expect(JSON.stringify(result)).not.toContain('zyx');
      expect(queriesTo(nsf, AWARDS)).toEqual([]);
      expect(queriesTo(nsf, REFINE)).toEqual([]);
    },
  );

  it.each([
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
      recovery: 'Retry with a smaller limit.',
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
        'Remove the input the message names. If it names none, simplify query or drop filters one at a time, then call again.',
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
  ])('$reason of NSF reaches both surfaces', async (expected) => {
    nsf.answerAll(AWARDS, expected.respond);
    const { result, text } = await searchFailure({ query: 'zyxcoral' });
    const { code, reason, recovery, retryable } = expected;
    expect(result.structuredContent).toMatchObject({
      error: { code, data: { reason, recovery: { hint: recovery }, retryable } },
    });
    expect(text).toContain(recovery);
    expect(text).toContain(reason);
    expect(JSON.stringify(result)).not.toContain('zyxcoral');
  });

  it.each([
    ['perfStateCode', 'performance_state', { performance_state: 'WA' }],
    ['perfCountryCode', 'performance_country', { performance_country: 'United Kingdom' }],
    ['BooleanElement', 'programs', { programs: ['127100'] }],
    ['sortKey', 'sort', { sort: 'award_number' }],
    ['ActiveAwards', 'status', { status: 'active' }],
  ])('about parameter %s names the input %s', async (parameter, input, filters) => {
    nsf.answerAll(AWARDS, () =>
      notification('AwardAPI-002', `Invalid parameter(s) {${parameter}} in the request.`),
    );
    const { text } = await searchFailure(filters);
    expect(unescapeMarkdown(text)).toMatch(new RegExp(`accepts ${input}\\b`));
    expect(text).not.toContain(parameter);
  });

  it.each([
    ['award_type', 'zyxgrant', 'Standard Grant'],
    ['status', 'zyxopen', 'terminated'],
    ['sort', 'zyxamount', 'award_number'],
  ])('about %s lists what it takes and does not repeat the value', async (name, value, valid) => {
    const { result, text } = await searchFailure({ [name]: value });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(text).toContain(name);
    expect(unescapeMarkdown(text)).toContain(valid);
    expect(text).not.toContain(value);
  });

  it('is a cancellation when the caller has gone', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    nsf.answerAll(REFINE, neverAnswer);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_000);
    const result = await succeed(() =>
      runToolContract(
        searchAwardsTool,
        { facets: true },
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
    nsfHasNoList();
  });

  describe('with matches', () => {
    beforeEach(() => {
      nsfHolds(nsf, 40);
      nsfCounts(40);
    });
    toolContractSuite(searchAwardsTool, {
      errors: [
        {
          code: JsonRpcErrorCode.ValidationError,
          input: { aln: '1' },
          name: 'reports a bad filter',
          reason: 'invalid_filter',
        },
      ],
      success: [
        { input: { limit: 5 }, name: 'returns a page under the cap' },
        { input: { facets: true, query: 'coral' }, name: 'returns counts' },
        { expected: { awards: [] }, input: { offset: 90 }, name: 'returns a page past the end' },
      ],
    });
  });

  describe('without a match', () => {
    beforeEach(() => {
      nsfHolds(nsf, 0);
    });
    toolContractSuite(searchAwardsTool, {
      success: [
        {
          expected: { awards: [], total: 0 },
          input: { division: 'AST', programs: ['999999'], query: 'coral reef' },
          name: 'returns a page without results',
        },
        { expected: { total: 0 }, input: {}, name: 'returns one without filters' },
      ],
    });
  });
});
