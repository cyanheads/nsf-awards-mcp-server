/**
 * @fileoverview Tests for `nsf_analyze_funding` against a fake NSF, on sets that one call can read.
 * @module tests/tools/analyze-funding.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import {
  type AnalysisInput,
  analysisFailure,
  analyze,
  nsfSends,
  rawAwards,
  worth,
} from '../helpers/analysis.js';
import { type RawAward, rawAward, rawFellow, rawHistorical } from '../helpers/award-rows.js';
import { countsBody } from '../helpers/category-counts.js';
import {
  AWARDS,
  neverAnswer,
  notification,
  ORGANIZATIONS,
  REFINE,
  useFakeNsf,
  webPage,
} from '../helpers/fake-nsf.js';
import { nsfFindsPrograms } from '../helpers/program-lists.js';
import { queriesTo } from '../helpers/sent-queries.js';
import { leavesOf, unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();
const nsfHasNoList = () => nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));

const RIVERBEND: RawAward = {
  awardeeName: 'Riverbend Institute',
  awardeeStateCode: 'OR',
  dirAbbr: 'MPS',
  divAbbr: 'DMS',
  fundProgramName: 'APPLIED INVENTION',
  managingPec: '118100',
  orgCodeDir: '03000000',
  orgCodeDiv: '03040000',
  orgLongName: 'Directorate for Mathematical and Physical Sciences',
  orgLongName2: 'Division Of Mathematical Sciences',
  progEleCode: '118100',
  ueiNumber: 'ABCDEFGHJKL3',
};

/** $812,999.75 by year and $40,000 that NSF doesn't split, in five awards and one unreadable. */
const SMALL_SET = [
  rawAward({ date: '09/30/2024', id: '2400001' }),
  rawAward({
    date: '10/01/2024',
    fundsObligated: ['FY 2025 = $100,000.50'],
    fundsObligatedAmt: '100001',
    id: '2400002',
    transType: 'Continuing Grant',
  }),
  rawAward({
    ...RIVERBEND,
    awdSpAttnCode: '37',
    date: '02/01/2025',
    fundsObligated: ['FY 2025 = $80,000.00', 'FY 2026 = -$5,000.75'],
    fundsObligatedAmt: '80000',
    id: '2400003',
  }),
  rawAward({
    ...RIVERBEND,
    date: '03/01/2025',
    fundsObligated: [],
    fundsObligatedAmt: '40000',
    id: '2400004',
  }),
  rawFellow({ id: '2400005' }),
  rawAward({ fundsObligatedAmt: 'pending', id: '2400006' }),
];

describe('a set of awards', () => {
  it('is totaled and broken down in dollars', async () => {
    nsfSends(nsf, SMALL_SET);
    const { output } = await analyze({ aln: '47.050' });
    expect(output).toMatchObject({
      awards_read: 6,
      awards_totaled: 5,
      cohort_total: 6,
      complete: true,
      median_obligated: 100_000.5,
      obligated_total: 852_999.75,
      terminated: { award_count: 1, obligated: 74_999.25 },
      unallocated_amount: 40_000,
      unreadable_awards: ['2400006'],
    });
    expect(output.by_obligation_year).toEqual([
      { award_count: 2, fiscal_year: 2024, obligated: 438_000 },
      { award_count: 3, fiscal_year: 2025, obligated: 380_000.5 },
      { award_count: 1, fiscal_year: 2026, obligated: -5_000.75 },
    ]);
    expect(output.by_award_year).toEqual([
      { award_count: 2, fiscal_year: 2024, obligated: 638_000 },
      { award_count: 3, fiscal_year: 2025, obligated: 214_999.75 },
    ]);
    expect(output.by_directorate).toEqual([
      {
        award_count: 3,
        key: '06000000',
        label: 'GEO: Directorate for Geosciences',
        obligated: 738_000.5,
      },
      {
        award_count: 2,
        key: '03000000',
        label: 'MPS: Directorate for Mathematical and Physical Sciences',
        obligated: 114_999.25,
      },
    ]);
    expect(output.by_award_type).toEqual([
      { award_count: 3, key: 'Standard Grant', obligated: 614_999.25 },
      { award_count: 1, key: 'Fellowship Award', obligated: 138_000 },
      { award_count: 1, key: 'Continuing Grant', obligated: 100_000.5 },
    ]);
    expect(output.by_division).toEqual({
      group_count: 2,
      rows: [
        {
          award_count: 3,
          key: '06040000',
          label: 'OCE: Division Of Ocean Sciences',
          obligated: 738_000.5,
        },
        {
          award_count: 2,
          key: '03040000',
          label: 'DMS: Division Of Mathematical Sciences',
          obligated: 114_999.25,
        },
      ],
    });
    expect(output.by_program).toEqual({
      group_count: 2,
      rows: [
        { award_count: 3, key: '165000', label: 'BIOLOGICAL OCEANOGRAPHY', obligated: 738_000.5 },
        { award_count: 2, key: '118100', label: 'APPLIED INVENTION', obligated: 114_999.25 },
      ],
    });
    expect(output.by_awardee).toEqual({
      group_count: 3,
      rows: [
        {
          award_count: 2,
          key: 'ABCDEFGHJKL1',
          label: 'Northfield State University',
          obligated: 600_000.5,
        },
        { award_count: 1, key: 'individuals', label: 'Awards to individuals', obligated: 138_000 },
        {
          award_count: 2,
          key: 'ABCDEFGHJKL3',
          label: 'Riverbend Institute',
          obligated: 114_999.25,
        },
      ],
    });
    expect(output.by_state).toEqual({
      group_count: 3,
      rows: [
        { award_count: 2, key: 'WA', label: 'Washington', obligated: 600_000.5 },
        { award_count: 1, key: 'VT', label: 'Vermont', obligated: 138_000 },
        { award_count: 2, key: 'OR', label: 'Oregon', obligated: 114_999.25 },
      ],
    });
    for (const absent of ['cursor', 'next_top_offset']) expect(output).not.toHaveProperty(absent);
  });

  it('is counted first, then read in the order of award numbers under the same filters', async () => {
    nsfSends(nsf, rawAwards(150));
    const { output } = await analyze({ aln: '47.050', awardee_states: ['Washington', 'or'] });
    const filters = { awardeeStateCode: 'WA,OR', cfdaNumber: '47.050' };
    expect(queriesTo(nsf, AWARDS)).toEqual([
      { ...filters, offset: '0', rpp: '0' },
      { ...filters, offset: '0', rpp: '100', sortKey: 'awardNumber' },
      { ...filters, offset: '100', rpp: '50', sortKey: 'awardNumber' },
    ]);
    expect(nsf.requests).toHaveLength(3);
    expect(output.applied_filters).toEqual({
      aln: '47.050',
      awardee_states: ['WA', 'OR'],
      status: 'any',
    });
    expect(output).toMatchObject({ awards_totaled: 150, obligated_total: 75_000_000 });
  });

  it('names no fellow and no investigator in a breakdown', async () => {
    nsfSends(nsf, [
      rawFellow({ id: '2400001' }),
      rawFellow({ id: '2400002', transType: 'Standard Grant' }),
      rawAward({ id: '2400003' }),
    ]);
    const { output, text } = await analyze({ aln: '47.050' });
    expect(output.by_awardee?.rows).toMatchObject([
      { key: 'ABCDEFGHJKL1' },
      { award_count: 2, key: 'individuals', label: 'Awards to individuals' },
    ]);
    expect(JSON.stringify(output) + text).not.toMatch(/Vantongeren|Marisol|Lindqvist|HOLLOW/i);
  });

  it('that is empty has zero totals, and asks for no page', async () => {
    nsfSends(nsf, []);
    const { output, text } = await analyze({ aln: '47.050' });
    expect(output).toMatchObject({
      applied_filters: { aln: '47.050' },
      awards_read: 0,
      awards_totaled: 0,
      by_award_type: [],
      by_award_year: [],
      by_awardee: { group_count: 0, rows: [] },
      by_directorate: [],
      by_division: { group_count: 0, rows: [] },
      by_obligation_year: [],
      by_program: { group_count: 0, rows: [] },
      by_state: { group_count: 0, rows: [] },
      cohort_total: 0,
      complete: true,
      obligated_total: 0,
      terminated: { award_count: 0, obligated: 0 },
      unallocated_amount: 0,
      unreadable_awards: [],
    });
    for (const absent of ['cursor', 'median_obligated', 'next_top_offset'])
      expect(output).not.toHaveProperty(absent);
    expect(output.notice).toContain('No awards match.');
    expect(text).toContain('No awards match.');
    expect(queriesTo(nsf, AWARDS)).toHaveLength(1);
  });
});

describe('awards from before 1976', () => {
  it('count toward the total, with no year, type, or directorate of their own', async () => {
    nsfSends(nsf, [
      rawAward(),
      rawHistorical(),
      rawHistorical({ fundsObligatedAmt: '7000', id: '64E5091', title: '' }),
    ]);
    const { output, text } = await analyze({ awardee_states: ['WA'] });
    expect(output).toMatchObject({
      awards_totaled: 3,
      complete: true,
      obligated_total: 512_000,
      unallocated_amount: 12_000,
    });
    const none = { award_count: 2, key: '', label: 'Not given', obligated: 12_000 };
    expect(output.by_award_type).toContainEqual(none);
    expect(output.by_directorate).toContainEqual(none);
    expect(output.by_award_year).toEqual([
      { award_count: 1, fiscal_year: 2024, obligated: 500_000 },
    ]);
    expect(output.by_awardee?.rows).toContainEqual({
      award_count: 2,
      key: 'Northfield State College',
      obligated: 12_000,
    });
    expect(output.notice).toContain('2 awards are missing from by_award_year');
    expect(unescapeMarkdown(text)).toContain('Northfield State College');
  });
});

describe('a notice', () => {
  const DATED =
    'These totals are the whole-life money of awards dated in that window. by_obligation_year covers only those awards, so a fiscal year in it is complete only when the window starts six fiscal years earlier and runs through today.';
  const NO_FELLOWS =
    'Awards to individuals, such as fellowships, are left out, because NSF often files them under a home address.';
  const CUT = 'Call again with this cursor and top_offset to read more rows of each breakdown.';

  /** The notice, which must also be on the other surface word for word. */
  async function noticeOf(input: AnalysisInput): Promise<string> {
    const { output, text } = await analyze(input);
    const notice = output.notice ?? '';
    expect(unescapeMarkdown(text)).toContain(notice);
    return notice;
  }

  it('says nothing of the kind when there is nothing to say', async () => {
    nsfSends(nsf, rawAwards(12));
    expect(await noticeOf({ programs: ['165000'] })).not.toMatch(
      /left out|whole-life|managed by another|missing|changed|Call again|reduced|No awards/,
    );
  });

  it('names the awards whose money could not be read', async () => {
    const unreadable = { fundsObligatedAmt: 'pending' };
    const paced = nsfSends(
      nsf,
      rawAwards(5, (index) => (index < 2 ? unreadable : {})),
    );
    expect(await noticeOf({ aln: '47.050' })).toContain(
      "2 awards are left out of every figure, because NSF's money field could not be read: 2400000, 2400001. See each at its nsf.gov award page.",
    );
    paced.awards = rawAwards(5, (index) => (index === 3 ? unreadable : {}));
    expect(await noticeOf({ aln: '47.050' })).toContain(
      "1 award is left out of every figure, because NSF's money field could not be read: 2400003.",
    );
  });

  it.each<AnalysisInput>([{ award_date_from: '2024-10-01' }, { award_date_to: '2025-09-30' }])(
    'explains totals of a date window: %j',
    async (input) => {
      nsfSends(nsf, rawAwards(3));
      expect(await noticeOf(input)).toContain(DATED);
    },
  );

  it.each<AnalysisInput>([{ start_date_from: '2024-10-01' }, { expiration_date_to: '2030-01-01' }])(
    'does not for a window of other dates: %j',
    async (input) => {
      nsfSends(nsf, rawAwards(3));
      expect(await noticeOf(input)).not.toContain(DATED);
    },
  );

  describe('counts the awards that another program manages', () => {
    const coFunded = {
      ...worth(31_750_000),
      managingPec: '118100',
      progEleCode: '118100, 165000',
    };

    it('for one program', async () => {
      nsfSends(
        nsf,
        rawAwards(5, (index) => (index < 2 ? coFunded : {})),
      );
      expect(await noticeOf({ programs: ['165000'] })).toContain(
        '2 of these awards ($63.5M) are managed by another program and only co-funded by this one; by_program shows them.',
      );
    });

    it('for several programs', async () => {
      nsfSends(
        nsf,
        rawAwards(5, (index) => (index === 0 ? coFunded : {})),
      );
      expect(await noticeOf({ programs: ['165000', '119500'] })).toMatch(
        /1 of these awards \(\$31\.8M\) (?:is|are) managed by another program and only co-funded by the ones in programs; by_program shows them\./,
      );
    });

    it('but not beside an initiative, which manages none', async () => {
      nsfSends(
        nsf,
        rawAwards(5, () => coFunded),
      );
      expect(await noticeOf({ programs: ['CAREER'] })).not.toContain('co-funded');
    });
  });

  it('counts the awards without a date', async () => {
    const paced = nsfSends(
      nsf,
      rawAwards(5, (index) => (index < 2 ? { date: '' } : {})),
    );
    expect(await noticeOf({ aln: '47.050' })).toContain(
      '2 awards are missing from by_award_year, having no award date.',
    );
    paced.awards = rawAwards(5, (index) => (index < 1 ? { date: 'soon' } : {}));
    expect(await noticeOf({ aln: '47.050' })).toContain(
      '1 award is missing from by_award_year, having no award date.',
    );
  });

  it('discloses a count that NSF did not live up to', async () => {
    nsfSends(nsf, rawAwards(148), { total: 150 });
    const { output } = await analyze({ aln: '47.050' });
    expect(output).toMatchObject({
      awards_read: 148,
      awards_totaled: 148,
      cohort_total: 150,
      complete: true,
    });
    expect(output.notice).toContain(
      "NSF's list changed or its count was off while this was read: 148 of 150 awards were read.",
    );
  });

  it('says how to read more rows of a list that was cut', async () => {
    nsfSends(
      nsf,
      rawAwards(12, (index) => ({ ueiNumber: `ABCDEFGHJK${10 + index}` })),
    );
    expect(await noticeOf({ aln: '47.050' })).toContain(CUT);
    expect(await noticeOf({ aln: '47.050', top: 12 })).not.toContain(CUT);
  });

  it('says that top was lowered to 500', async () => {
    nsfSends(
      nsf,
      rawAwards(501, (index) => ({ ueiNumber: `ABCDEFGHJ${100 + index}` })),
    );
    const { output } = await analyze({ aln: '47.050', top: 1_000 });
    expect(output.notice).toContain('top 1000 was reduced to 500, the most one call returns.');
    expect(output.by_awardee).toMatchObject({ group_count: 501, rows: { length: 500 } });
    expect(output.next_top_offset).toBe(500);
    expect(await noticeOf({ aln: '47.050', top: 500 })).not.toContain('reduced');
  });

  it('about the filters is kept beside those about the awards', async () => {
    nsfHasNoList();
    nsfSends(
      nsf,
      rawAwards(3, () => ({ date: '' })),
    );
    const notice = await noticeOf({ award_date_from: '2020-01-01', division: 'AST' });
    for (const part of ['AST names two divisions.', DATED, '3 awards are missing'])
      expect(notice.split(part), part).toHaveLength(2);
  });

  it.each<[AnalysisInput, string]>([
    [{ query: 'coral reef' }, 'Try OR between terms or fewer words.'],
    [{ query: 'coral' }, 'Each word matches only as written'],
    [{ query: 'coral', title_only: true }, 'Drop title_only to search abstracts too.'],
    [
      { programs: ['999999'] },
      'NSF matches nothing for a program code it does not know; try the program by name.',
    ],
    [
      { awardee_name: 'MIT' },
      'awardee_name must be part of the name NSF records, such as Massachusetts Institute of Technology for MIT. Some universities are recorded as their foundation.',
    ],
    [{ division: '03040000' }, 'Check the code with nsf_list_reference topic organizations.'],
  ])('for no match says what to try: %j', async (input, hint) => {
    nsfHasNoList();
    nsfSends(nsf, []);
    const notice = await noticeOf(input);
    expect(notice).toContain('No awards match.');
    expect(notice).toContain(hint);
  });

  it('about names says that a total by name is not yet one person', async () => {
    const notice =
      'Matches are by name and can mix different people, so this is not yet the total of one person; narrow it by awardee or division.';
    const paced = nsfSends(nsf, rawAwards(2));
    expect(await noticeOf({ person_last_name: 'Li' })).toContain(notice);
    paced.awards = [];
    expect(await noticeOf({ person_last_name: 'Li' })).not.toContain(notice);
    paced.awards = rawAwards(2);
    expect(await noticeOf({ aln: '47.050' })).not.toContain('Matches are by name');
  });

  it('about a district comes with it, whatever was found', async () => {
    const paced = nsfSends(nsf, []);
    expect(await noticeOf({ performance_district: 'WA07' })).toContain(NO_FELLOWS);
    paced.awards = rawAwards(2);
    expect(await noticeOf({ performance_district: 'WA07' })).toContain(NO_FELLOWS);
  });
});

describe('top and top_offset', () => {
  /** 23 awardees in 13 states of 12 divisions and 11 programs; the first awardee has the most. */
  const states = 'AK AL AR AZ CA CO CT DC DE FL GA HI IA'.split(' ');
  const awards = rawAwards(23, (index) => ({
    ...worth(1_000 - index),
    awardeeStateCode: states[index % states.length],
    managingPec: String(100_000 + (index % 11)),
    orgCodeDiv: `0604${1_000 + (index % 12)}`,
    transType: index % 2 === 0 ? 'Standard Grant' : 'Continuing Grant',
    ueiNumber: `ABCDEFGHJK${10 + index}`,
  }));
  const awardee = (index: number) => `ABCDEFGHJK${10 + index}`;

  it('give the first ten rows of four lists, and every list its real length', async () => {
    nsfSends(nsf, awards);
    const { output } = await analyze({ aln: '47.050' });
    const lists = [output.by_awardee, output.by_state, output.by_division, output.by_program];
    expect(lists.map((list) => [list?.group_count, list?.rows.length])).toEqual([
      [23, 10],
      [13, 10],
      [12, 10],
      [11, 10],
    ]);
    expect(output.by_awardee?.rows.map(({ key }) => key)).toEqual(
      Array.from({ length: 10 }, (_, index) => awardee(index)),
    );
    expect(output.next_top_offset).toBe(10);
    expect(output.cursor).toMatch(/^[0-9a-f]{32}$/);
  });

  it('leave directorates and award types whole', async () => {
    nsfSends(nsf, awards);
    const { output } = await analyze({ aln: '47.050', top: 1 });
    expect(output.by_award_type).toHaveLength(2);
    expect(output.by_award_type?.reduce((sum, { award_count }) => sum + award_count, 0)).toBe(23);
    expect(output.by_awardee?.rows).toHaveLength(1);
  });

  it('skip rows without a cursor too', async () => {
    nsfSends(nsf, awards);
    const { output } = await analyze({ aln: '47.050', top: 5, top_offset: 11 });
    expect(output.by_awardee?.rows.map(({ key }) => key)).toEqual(
      [11, 12, 13, 14, 15].map(awardee),
    );
    expect(output.by_state?.rows).toHaveLength(2);
    expect(output.by_program).toMatchObject({ group_count: 11, rows: [] });
    expect(output.next_top_offset).toBe(16);
  });

  it('past the end of every list give no rows, the same totals, and no cursor', async () => {
    nsfSends(nsf, awards);
    const { output } = await analyze({ aln: '47.050', top_offset: 23 });
    expect(output.by_awardee).toEqual({ group_count: 23, rows: [] });
    // 1,000 + 999 + … + 978.
    expect(output).toMatchObject({ complete: true, obligated_total: 22_747 });
    for (const absent of ['cursor', 'next_top_offset']) expect(output).not.toHaveProperty(absent);
  });

  it.each<AnalysisInput>([{ top: 0 }, { top: 2.5 }, { top_offset: -1 }])(
    'of %j are refused',
    async (page) => {
      const { error } = await analysisFailure({ aln: '47.050', ...page });
      expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
      expect(nsf.requests).toHaveLength(0);
    },
  );
});

describe('performance_district', () => {
  it('asks NSF for no fellowship, in the count and in every page', async () => {
    nsfSends(nsf, rawAwards(150));
    const { output } = await analyze({ performance_district: 'wa-7' });
    const queries = queriesTo(nsf, AWARDS);
    expect(queries).toHaveLength(3);
    for (const { perfDistrictCode, transType } of queries) {
      expect(perfDistrictCode).toBe('WA07');
      expect(transType?.split(',')).toHaveLength(9);
      expect(transType).not.toContain('Fellowship');
    }
    expect(output.applied_filters.performance_district).toBe('WA07');
  });

  it("drops a person's award of another type from every figure", async () => {
    const person = { transType: 'Standard Grant' };
    nsfSends(nsf, [
      rawAward({ id: '2400001' }),
      rawFellow({ ...person, id: '2400002' }),
      rawFellow({ ...person, fundsObligatedAmt: 'pending', id: '2400003' }),
      rawFellow({ ...person, date: '', id: '2400004' }),
    ]);
    const { output, text } = await analyze({ performance_district: 'VT00' });
    expect(output).toMatchObject({
      awards_read: 1,
      awards_totaled: 1,
      by_awardee: { group_count: 1, rows: [{ award_count: 1, key: 'ABCDEFGHJKL1' }] },
      cohort_total: 1,
      by_state: { group_count: 1, rows: [{ award_count: 1, key: 'WA' }] },
      median_obligated: 500_000,
      obligated_total: 500_000,
      unreadable_awards: [],
    });
    expect(JSON.stringify(output) + text).not.toMatch(
      /"individuals"|Vermont|Vantongeren|240000[234]/,
    );
  });

  it('answers for one person as it does for nobody', async () => {
    const paced = nsfSends(nsf, []);
    const nobody = await analyze({ performance_district: 'VT00' });
    paced.awards = [rawFellow({ transType: 'Standard Grant' })];
    const somebody = await analyze({ performance_district: 'VT00' });
    expect(somebody).toEqual(nobody);
    expect(somebody.output).toMatchObject({ awards_read: 0, cohort_total: 0 });
    expect(somebody.output.notice).toContain('No awards match.');
  });

  it('rounds the total up while awards are still unread', async () => {
    nsfSends(nsf, rawAwards(150), { msPerRow: 1_000 });
    const { output, text } = await analyze({ performance_district: 'VT00' });
    expect(output).toMatchObject({ cohort_total: 250, complete: false });
    expect(output.notice).toMatch(/^(Read \d+ of 250 awards|No awards arrived)/);
    expect(text).not.toMatch(/\b150\b/);
  });

  it.each<AnalysisInput>([
    { award_type: 'Fellowship Award' },
    { person_last_name: 'Vantongeren' },
    { person_first_name: 'Marisol', person_last_name: 'Vantongeren' },
  ])('is refused beside %j', async (filters) => {
    const { error, result } = await analysisFailure({ performance_district: 'VT00', ...filters });
    expect(error.data.reason).toBe('invalid_filter');
    expect(JSON.stringify(result)).not.toMatch(/Vantongeren|Marisol/);
    expect(nsf.requests).toHaveLength(0);
  });
});

describe('10,000 awards or more', () => {
  const FALLBACK =
    'Split the set by start_date_from and start_date_to, which every award has, and add the results, or narrow it with a directorate or state.';
  const sizes = [
    ['1', 30_000],
    ['3', 6_246],
  ] as const;

  async function tooLarge(input: AnalysisInput = { status: 'active' }) {
    const { error, text } = await analysisFailure(input);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'cohort_too_large' },
    });
    // Only the count was asked for.
    expect(queriesTo(nsf, AWARDS)).toMatchObject([{ rpp: '0' }]);
    const { hint } = error.data.recovery as { hint: string };
    expect(unescapeMarkdown(text)).toContain(hint);
    return hint;
  }

  it('are refused with the real number and where the awards are', async () => {
    nsfHasNoList();
    nsfSends(nsf, [], { total: 10_000 });
    nsf.answerAll(REFINE, () =>
      Response.json(
        countsBody({
          directorates: [
            ['05000000', 5_921],
            ['03000000', 8_412],
            ['', 12],
          ],
          sizes,
        }),
      ),
    );
    expect(await tooLarge()).toBe(
      '36,246 awards match and this tool totals at most 9,999. Split the set by start_date_from and start_date_to, which every award has, and add the results. By directorate: none given 21,913, MPS 8,412, CISE 5,921.',
    );
    expect(queriesTo(nsf, REFINE)).toEqual([{ ActiveAwards: 'true' }]);
  });

  it.each<[string, () => Response]>([
    ['the counting service is down', () => new Response('', { status: 404 })],
    ['it answers with zeros', () => Response.json(countsBody())],
    [
      'it counts fewer awards than the search',
      () =>
        Response.json(
          countsBody({
            directorates: [
              ['03000000', 90],
              ['05000000', 9],
            ],
            sizes: [['1', 99]],
          }),
        ),
    ],
    [
      'every award is in one directorate',
      () => Response.json(countsBody({ directorates: [['03000000', 36_246]], sizes })),
    ],
  ])('get general advice when %s', async (_case, counts) => {
    nsfHasNoList();
    nsfSends(nsf, [], { total: 10_000 });
    nsf.answerAll(REFINE, counts);
    expect(await tooLarge()).toBe(FALLBACK);
  });

  it('in a district are counted without its fellowships', async () => {
    nsfHasNoList();
    nsfSends(nsf, [], { total: 10_000 });
    nsf.answerAll(REFINE, (request) => {
      const isFellowships = new URL(request.url).searchParams.get('awd_istr_code') === '7';
      return Response.json(
        isFellowships
          ? countsBody({ directorates: [['03000000', 400]], sizes: [['1', 400]] })
          : countsBody({
              directorates: [
                ['03000000', 8_400],
                ['05000000', 4_000],
              ],
              sizes: [['1', 12_400]],
            }),
      );
    });
    expect(await tooLarge({ performance_district: 'WA07' })).toContain(
      '12,000 awards match and this tool totals at most 9,999. Split the set by start_date_from and start_date_to, which every award has, and add the results. By directorate: MPS 8,000, CISE 4,000.',
    );
  });

  it('are the limit, so 9,999 are read', async () => {
    nsfSends(nsf, [], { respond: () => new Response('', { status: 404 }), total: 9_999 });
    const { error } = await analysisFailure({ status: 'active' });
    expect(error.data.reason).toBe('nsf_unavailable');
    expect(queriesTo(nsf, AWARDS).map(({ rpp }) => rpp)).toContain('100');
  });
});

describe('unreadable money', () => {
  it('on half of the awards still gives totals', async () => {
    nsfSends(
      nsf,
      rawAwards(4, (index) => (index < 2 ? { fundsObligatedAmt: 'pending' } : {})),
    );
    const { output } = await analyze({ aln: '47.050' });
    expect(output).toMatchObject({
      awards_read: 4,
      awards_totaled: 2,
      obligated_total: 1_000_000,
      unreadable_awards: ['2400000', '2400001'],
    });
  });

  it('on more than half of them means that NSF changed its format', async () => {
    nsfSends(
      nsf,
      rawAwards(5, (index) => (index < 3 ? { fundsObligated: ['2024: 300000'] } : {})),
    );
    const { error, text } = await analysisFailure({ aln: '47.050' });
    const recovery =
      "NSF's format changed, so a retry fails until this server is updated. Search or open the award at https://www.nsf.gov/awardsearch/ instead.";
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.SerializationError,
      data: { reason: 'nsf_format_changed', recovery: { hint: recovery }, retryable: false },
    });
    expect(text).toContain(recovery);
  });
});

describe('content[]', () => {
  it('shows every value of the result', async () => {
    nsfSends(nsf, SMALL_SET);
    const { output, text } = await analyze({ aln: '47.050', top: 2 });
    const plain = unescapeMarkdown(text);
    const leaves = leavesOf(output);
    // The result is a full one, so the check below covers every output field.
    for (const field of [
      'cursor',
      'label',
      'median_obligated',
      'next_top_offset',
      'notice',
      'terminated',
      'unallocated_amount',
      'unreadable_awards',
    ])
      expect(
        leaves.some(({ path }) => path.includes(field)),
        field,
      ).toBe(true);
    for (const { path, value } of leaves) {
      if (typeof value === 'boolean') continue;
      const isMoney = /obligated$|obligated_total|_amount/.test(path);
      const shown = isMoney
        ? `${Number(value) < 0 ? '-' : ''}$${Math.abs(Number(value)).toLocaleString('en-US', {
            minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
          })}`
        : String(value);
      expect(plain, path).toContain(shown);
    }
  });

  it('puts the totals first and a group on a line of its own', async () => {
    nsfSends(nsf, SMALL_SET);
    const { text } = await analyze({ aln: '47.050' });
    expect(text.indexOf('$852,999.75')).toBeLessThan(text.indexOf('|'));
    const lines = text.split('\n').filter((line) => line.startsWith('|'));
    const line = lines.find((candidate) => candidate.includes('ABCDEFGHJKL3'));
    expect(line).toMatch(/^\| ABCDEFGHJKL3 \| Riverbend Institute \| \$114,999\.25 \| 2 \|$/);
    expect(lines.find((candidate) => candidate.includes('2026'))).toMatch(
      /^\| 2026 \| -\$5,000\.75 \| 1 \|$/,
    );
  });

  it('counts the groups of a list that was cut', async () => {
    nsfSends(nsf, SMALL_SET);
    const { text } = await analyze({ aln: '47.050', top: 1 });
    expect(text).toMatch(/awardee\W+\(groups: 3\)/i);
    expect(text).not.toContain('Riverbend Institute');
  });

  it('gives the cursor as code, so that nothing in it is changed', async () => {
    nsfSends(nsf, SMALL_SET);
    const { output, text } = await analyze({ aln: '47.050', top: 1 });
    expect(text).toContain(`\`${output.cursor}\``);
  });

  it('lets no text of NSF or the caller act as Markdown or break a table', async () => {
    nsfSends(nsf, [
      rawAward({
        awardeeName: '**Bold** | University [x](https://evil.example.com)',
        fundProgramName: '# Heading | <b>PROGRAM</b>',
        transType: 'Grant | `code`',
        ueiNumber: '',
      }),
    ]);
    const { output, text } = await analyze({ aln: '47.050', query: 'coral_[x](y)' });
    expect(output.by_awardee?.rows[0]?.key).toBe(
      '**Bold** | University [x](https://evil.example.com)',
    );
    expect(text).not.toMatch(/(?<!\\)(?:\*\*Bold|\]\(https:|<b>|`code)/);
    const rows = text.split('\n').filter((line) => /^\|.*(?:Bold|Heading|code)/.test(line));
    expect(rows).toHaveLength(3);
    // Four columns have five bars.
    for (const row of rows) expect(row.match(/(?<!\\)\|/g)).toHaveLength(5);
  });
});

describe('an error', () => {
  it.each<[string, AnalysisInput]>([
    ['nothing', {}],
    ['only the default status', { status: 'any' }],
    ['only a setting for names', { include_co_pi: true }],
    ['only blanks', { aln: ' ', awardee_states: ['', ' '], cursor: ' ', programs: [], query: '' }],
    ['only how to page', { top: 5, top_offset: 5 }],
  ])('asks for a filter when the call has %s', async (_case, input) => {
    const { error, text } = await analysisFailure(input);
    const recovery = 'Send at least one filter, such as awardee_states or programs.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'no_filter', recovery: { hint: recovery } },
    });
    expect(text).toContain(recovery);
    expect(nsf.requests).toHaveLength(0);
  });

  it.each([
    {
      code: JsonRpcErrorCode.ValidationError,
      input: { aln: 'zyx' },
      message: 'aln takes',
      reason: 'invalid_filter',
      recovery:
        'Correct the input named in the message and call again. nsf_list_reference lists the valid organization codes, award types, and assistance listings.',
    },
    {
      code: JsonRpcErrorCode.ValidationError,
      input: { award_date_from: '2025-01-01', award_date_to: '2024-01-01' },
      message: 'award_date_from',
      reason: 'invalid_filter',
      recovery:
        'Correct the input named in the message and call again. nsf_list_reference lists the valid organization codes, award types, and assistance listings.',
    },
    {
      code: JsonRpcErrorCode.ValidationError,
      input: { query: 'climate OR ocean NOT policy' },
      message: '(climate OR ocean) NOT policy',
      reason: 'unsupported_query',
      recovery:
        'Rewrite query using the message. Call nsf_list_reference with topic query_syntax for examples.',
    },
    {
      code: JsonRpcErrorCode.ValidationError,
      input: { programs: ['CAREER', 'zyxnone'] },
      message: 'Entry 2 of programs',
      reason: 'unknown_program',
      recovery:
        'Send one distinctive word of the name, since NSF shortens many, or a code. nsf_get_awards lists the codes of any award from the program.',
    },
    {
      code: JsonRpcErrorCode.ValidationError,
      input: { programs: ['zyxseveral'] },
      message: '573R CORAL FELLOWS (initiative)',
      reason: 'ambiguous_program',
      recovery:
        'Call again with the code you mean from the message. Several of one kind match any of them.',
    },
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      input: { programs: ['zyxdown'] },
      message: 'Entry 1 of programs',
      reason: 'program_lookup_unavailable',
      recovery:
        'Retry in a few minutes, or send program codes, which need no lookup; nsf_get_awards lists the codes of any award from the program.',
    },
  ])(
    '$reason comes before any award is asked for: $input',
    async ({ code, input, message, reason, recovery }) => {
      nsfFindsPrograms(nsf, 'zyxnone', []);
      nsfFindsPrograms(nsf, 'zyxseveral', [
        ['571000', 'CORAL GENOMICS'],
        ['573R', 'CORAL FELLOWS'],
      ]);
      const { error, result, text } = await analysisFailure(input);
      expect(error).toMatchObject({ code, data: { reason, recovery: { hint: recovery } } });
      expect(unescapeMarkdown(text)).toContain(message);
      expect(text).toContain(recovery);
      expect(JSON.stringify(result)).not.toContain('zyx');
      expect(queriesTo(nsf, AWARDS)).toEqual([]);
    },
  );

  const SERVICE_ERRORS = [
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'nsf_unavailable',
      recovery:
        'Retry the same call in a few minutes. NSF usually schedules maintenance between Friday night and Sunday noon.',
      respond: () => webPage(503),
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
  ];

  describe.each(SERVICE_ERRORS)('$reason of NSF', (expected) => {
    const { code, reason, recovery, respond, retryable } = expected;

    it.each(['the count', 'every page'])('for %s reaches both surfaces', async (part) => {
      if (part === 'the count') nsf.answerAll(AWARDS, respond);
      else nsfSends(nsf, rawAwards(300), { respond });
      const { error, result, text } = await analysisFailure({ query: 'zyxcoral' });
      expect(error).toMatchObject({
        code,
        data: { reason, recovery: { hint: recovery }, retryable },
      });
      expect(text).toContain(recovery);
      expect(text).toContain(reason);
      expect(JSON.stringify(result)).not.toContain('zyxcoral');
    });
  });

  it('nsf_timeout tells a caller whose count never came to try again', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const { error, text } = await analysisFailure({ query: 'coral' });
    const recovery =
      'Call nsf_analyze_funding again with the same cursor or filters; NSF is sometimes slow.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'nsf_timeout', recovery: { hint: recovery }, retryable: true },
    });
    expect(text).toContain(recovery);
  });

  it('names the input behind a parameter that NSF no longer takes', async () => {
    nsfSends(nsf, rawAwards(3), {
      respond: () =>
        notification('AwardAPI-002', 'Invalid parameter(s) {cfdaNumber} in the request.'),
    });
    const { text } = await analysisFailure({ aln: '47.050' });
    expect(text).toMatch(/accepts aln\b/);
    expect(text).not.toContain('cfdaNumber');
  });
});

describe('contract', () => {
  // The suite awaits each call by itself, so the fake clock has to move on its own.
  beforeEach(() => {
    vi.setTimerTickMode('nextTimerAsync');
    nsfHasNoList();
  });

  describe('with awards', () => {
    beforeEach(() => {
      nsfSends(nsf, SMALL_SET);
    });
    toolContractSuite(analyzeFundingTool, {
      errors: [
        {
          code: JsonRpcErrorCode.ValidationError,
          input: {},
          name: 'asks for a filter',
          reason: 'no_filter',
        },
        {
          code: JsonRpcErrorCode.NotFound,
          input: { cursor: '00000000000000000000000000000000' },
          name: 'reports an unknown cursor',
          reason: 'cursor_not_found',
        },
      ],
      success: [
        { expected: { complete: true }, input: { aln: '47.050' }, name: 'totals a small set' },
        { input: { aln: '47.050', top: 1 }, name: 'returns the start of each list' },
      ],
    });
  });

  describe('with awards that come slowly', () => {
    beforeEach(() => {
      nsfSends(nsf, rawAwards(400), { msPerRow: 2_000 });
    });
    toolContractSuite(analyzeFundingTool, {
      success: [
        {
          expected: { complete: false },
          input: { aln: '47.050' },
          name: 'returns an unfinished set',
        },
      ],
    });
  });

  describe('without a match', () => {
    beforeEach(() => {
      nsfSends(nsf, []);
    });
    toolContractSuite(analyzeFundingTool, {
      success: [
        {
          expected: { cohort_total: 0, complete: true, obligated_total: 0 },
          input: { division: 'AST', query: 'coral reef' },
          name: 'totals nothing',
        },
      ],
    });
  });
});
