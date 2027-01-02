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
  bareAwards,
  nsfSends,
  type PacedNsf,
  rawAwards,
  worth,
} from '../helpers/analysis.js';
import {
  awardsBody,
  type RawAward,
  rawAward,
  rawFellow,
  rawHistorical,
} from '../helpers/award-rows.js';
import { countsBody } from '../helpers/category-counts.js';
import {
  AWARDS,
  neverAnswer,
  notification,
  ORGANIZATIONS,
  queryOf,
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
      collaborative_awards: 0,
      complete: true,
      obligated_total: 0,
      terminated: { award_count: 0, obligated: 0 },
      unallocated_amount: 0,
      unreadable_awards: [],
    });
    for (const absent of ['cursor', 'median_obligated', 'next_top_offset'])
      expect(output).not.toHaveProperty(absent);
    expect(output.notice).toContain('No awards match.');
    expect(output.notice).not.toContain('collaborative');
    expect(text).toContain('No awards match.');
    expect(text).toContain('**Collaborative awards:** 0');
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
  const WHOLE_LIFE =
    'Date filters choose awards, not dollars, so these totals are the whole-life money of the awards chosen.';
  const UNDERCOUNTS = `${WHOLE_LIFE} Years in by_obligation_year can be undercounts because other awards may have received money in those years. For one year, send fiscal_year in place of date filters and status. For a trend, send the first day of the first year as expiration_date_from (2024-10-01 for fiscal 2025) and no other date filter or status.`;
  const NO_FELLOWS =
    'Awards to individuals, such as fellowships, are left out, because NSF often files them under a home address.';
  const CUT = 'Some lists have more rows: call again with this cursor and top_offset 10.';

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
      /left out|whole-life|managed by another|missing|changed|Call again|reduced|No awards|collaborative/,
    );
  });

  it('qualifies the project count only when the set could contain partners', async () => {
    const paced = nsfSends(nsf, [
      rawAward({
        ...worth(50),
        id: '2400001',
        title: 'Collaborative Research: Pilot Hydrologic Measurement Facility',
      }),
      rawAward({
        ...worth(30),
        id: '2400002',
        title: 'Collaborative Research Proposal: Pilot Hydrologic Measurement Facility',
      }),
      rawAward({
        ...worth(20),
        id: '2400003',
        title: 'CAREER: Foundations of Collaborative Machine Learning',
      }),
    ]);
    const { output, text } = await analyze({ aln: '47.050' });
    expect(output.collaborative_awards).toBe(2);
    expect(text).toContain('**Collaborative awards:** 2');
    expect(output.notice).toMatch(/2 awards carry a collaborative title\./);
    expect(output.notice).toMatch(
      /If partner awards are in this set, projects are fewer than awards/,
    );
    expect(output.notice).toMatch(/dollars are not counted twice/);
    expect(unescapeMarkdown(text)).toContain(output.notice ?? '');

    paced.awards = [
      rawAward({
        ...worth(50),
        id: '2400001',
        title: 'D-ISN/Collaborative Research: Harm Reduction',
      }),
    ];
    const single = await analyze({ aln: '47.050' });
    expect(single.output.collaborative_awards).toBe(1);
    expect(single.text).toContain('**Collaborative awards:** 1');
    expect(single.output.notice ?? '').not.toContain('collaborative');
    expect(single.text).not.toContain('fewer than awards');

    paced.awards = [
      rawAward({ ...worth(20), id: '2400003', title: 'A Collaborative-Learning Framework' }),
    ];
    const none = await analyze({ aln: '47.050' });
    expect(none.output.collaborative_awards).toBe(0);
    expect(none.text).toContain('**Collaborative awards:** 0');
    expect(none.output.notice ?? '').not.toContain('collaborative');
  });

  it('joins historical awards without a UEI into matching UEI rows in by_awardee', async () => {
    nsfSends(nsf, [
      rawAward({
        ...worth(219_109),
        awardeeCountryCode: 'US',
        awardeeName: 'Augustana College',
        awardeeStateCode: 'IL',
        id: '0229698',
        ueiNumber: 'M49LL3GGY7B5',
      }),
      rawHistorical({
        awardeeName: 'Augustana College',
        awardeeStateCode: 'IL',
        fundsObligatedAmt: '9000',
        id: '6008505',
      }),
      rawHistorical({
        awardeeName: 'Augustana College',
        awardeeStateCode: 'SD',
        fundsObligatedAmt: '47300',
        id: '6324124',
      }),
    ]);
    const { output, text } = await analyze({ awardee_name: 'Augustana College' });
    expect(output.by_awardee).toEqual({
      group_count: 2,
      rows: [
        {
          award_count: 2,
          key: 'M49LL3GGY7B5',
          label: 'Augustana College',
          obligated: 228_109,
        },
        {
          award_count: 1,
          key: 'Augustana College',
          obligated: 47_300,
        },
      ],
    });
    expect(text).toContain('M49LL3GGY7B5');
    expect(text).toContain('$228,109');
    expect(analyzeFundingTool.output.shape.by_awardee.description).toMatch(/awardee_uei/);
  });

  it('omits collaborative_awards while incomplete and scopes it to fiscal_year when complete', async () => {
    const paced = nsfSends(
      nsf,
      [
        rawAward({
          fundsObligated: ['FY 2024 = $500.00'],
          fundsObligatedAmt: '500',
          id: '2400001',
          title: 'Collaborative Research: FY24 Only',
        }),
        rawAward({
          ...worth(400),
          id: '2400002',
          title: 'Ordinary Study: FY25 Only',
        }),
      ],
      { isDated: true },
    );
    const fy25 = await analyze({ aln: '47.050', fiscal_year: 2025 });
    expect(fy25.output.collaborative_awards).toBe(0);
    expect(fy25.text).toContain('**Collaborative awards:** 0');
    expect(fy25.output.notice ?? '').not.toContain('collaborative');

    paced.awards = rawAwards(400, (index) => ({
      title: `Collaborative Research: Award ${index}`,
    }));
    paced.msPerRow = 2_000;
    const unfinished = await analyze({ aln: '47.050' });
    expect(unfinished.output.complete).toBe(false);
    expect(unfinished.output).not.toHaveProperty('collaborative_awards');
    expect(unfinished.text).not.toContain('Collaborative awards');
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

  it.each<AnalysisInput>([
    { award_date_from: '2024-10-01' },
    { award_date_to: '2025-09-30' },
    { start_date_from: '2024-10-01' },
    { start_date_to: '2025-09-30' },
    { expiration_date_to: '2030-01-01' },
    { status: 'active' },
    { status: 'expired' },
    { award_date_from: '2018-10-01', expiration_date_from: '2024-10-01' },
    { expiration_date_from: '2024-10-01', start_date_to: '2020-01-01' },
    { expiration_date_from: '2024-10-01', expiration_date_to: '2030-01-01' },
    { expiration_date_from: '2024-10-01', status: 'active' },
  ])('calls years undercounts when a date can leave out awards: %j', async (input) => {
    nsfSends(nsf, rawAwards(3));
    const notice = await noticeOf(input);
    expect(notice).toContain(UNDERCOUNTS);
    expect(notice).not.toContain('is complete from');
  });

  it.each([
    ['2024-09-30', 2025],
    ['2024-10-01', 2025],
    ['2024-10-02', 2026],
    ['2024-12-31', 2026],
    ['2025-01-01', 2026],
  ])(
    'qualifies the trend after expiration_date_from %s, starting in fiscal %i',
    async (date, year) => {
      nsfSends(nsf, rawAwards(3));
      for (const status of [undefined, 'any', 'terminated'] as const) {
        const notice = await noticeOf({ expiration_date_from: date, status });
        expect(notice).toContain(
          `${WHOLE_LIFE} From fiscal ${year} on, by_obligation_year can still omit`,
        );
        expect(notice).toContain('after the recorded expiration date');
        expect(notice).toContain('money NSF does not split by year (unallocated_amount)');
        expect(notice).toContain(
          `Earlier years are undercounts because awards that expired before ${date}`,
        );
        expect(notice).toContain('replace expiration_date_from with fiscal_year');
        expect(notice).not.toMatch(/is complete|in full/);
      }
    },
  );

  it.each([
    ['1978-10-01', 1980, 'NSF lacks'],
    ['1950-01-01', 1980, 'NSF lacks'],
    ['1979-09-30', 1980, 'awards that'],
    ['1979-10-01', 1980, 'awards that'],
    ['1980-10-01', 1981, 'awards that'],
  ] as const)('starts the trend no earlier than fiscal 1980 for %s', async (date, year, why) => {
    nsfSends(nsf, rawAwards(3));
    const notice = await noticeOf({ expiration_date_from: date });
    expect(notice).toContain(`From fiscal ${year} on, by_obligation_year can still omit`);
    expect(notice).toContain(`Earlier years are undercounts because ${why}`);
  });

  it.each<AnalysisInput>([
    { aln: '47.050' },
    { aln: '47.050', status: 'any' },
    { status: 'terminated' },
  ])('says nothing of dates without a filter that goes by one: %j', async (input) => {
    nsfSends(nsf, rawAwards(3));
    expect(await noticeOf(input)).not.toMatch(/by_obligation_year|whole-life/);
  });

  it('about a short awardee_name comes with a match, and gives way to the hint without one', async () => {
    const shortForm = 'awardee_name looks like a short form';
    const paced = nsfSends(nsf, rawAwards(2));
    expect(await noticeOf({ awardee_name: 'MIT' })).toContain(shortForm);
    expect(await noticeOf({ awardee_name: 'Northfield State University' })).not.toContain(
      shortForm,
    );
    paced.awards = [];
    expect(await noticeOf({ awardee_name: 'MIT' })).not.toContain(shortForm);
  });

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
    for (const part of ['AST names two divisions.', UNDERCOUNTS, '3 awards are missing'])
      expect(notice.split(part), part).toHaveLength(2);
  });

  it.each<[AnalysisInput, string]>([
    [{ query: 'coral reef' }, 'Try OR between terms or fewer words.'],
    [{ query: 'coral' }, 'Each word matches only as written'],
    [{ query: 'coral', title_only: true }, 'Drop title_only to search abstracts too.'],
    [
      { programs: ['999999'] },
      'NSF matches nothing for a program code it does not know or that only manages awards; try the program by name.',
    ],
    [
      { programs: ['191Y00'] },
      'NSF matches nothing for a program code it does not know or that only manages awards; try the program by name.',
    ],
    [
      { awardee_name: 'MIT' },
      'awardee_name must be part of the name NSF records, such as Massachusetts Institute of Technology for MIT. Try the campus or city word alone (Boulder, Urbana-Champaign, Stony Brook); some universities are recorded as their foundation.',
    ],
    [
      { performance_site: 'UC Berkeley' },
      'performance_site must be part of the institution name NSF records, such as University of California-Berkeley for UC Berkeley, or try the campus or city word alone (Boulder, Urbana-Champaign, Stony Brook).',
    ],
    [
      { program_officer: 'Manda Adams' },
      'NSF often records a program officer with a middle initial or a short first name; try the last name alone.',
    ],
    [
      { program_officer: 'Adams, Manda' },
      'NSF often records a program officer with a middle initial or a short first name; try the last name alone.',
    ],
    [{ division: '03040000' }, 'Check the code with nsf_list_reference topic organizations.'],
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
  ])('for no match says what to try: %j', async (input, hint) => {
    nsfHasNoList();
    nsfSends(nsf, []);
    const { output, text } = await analyze(input);
    expect(output.notice).toContain('No awards match.');
    expect(output.notice).toContain(hint);
    expect(unescapeMarkdown(text)).toContain(hint);
  });

  it('gives no retired-ALN hint for an active ALN on no match', async () => {
    nsfHasNoList();
    nsfSends(nsf, []);
    expect(await noticeOf({ aln: '47.049' })).toBe('No awards match.');
  });

  it('gives no program_officer hint for a single-word name on no match', async () => {
    nsfHasNoList();
    nsfSends(nsf, []);
    const notice = await noticeOf({ program_officer: 'Kennan' });
    expect(notice).toBe('No awards match.');
  });

  it('names by_program fallback labels and bundles acronyms with 0 lookups on analyze', async () => {
    const paced = nsfSends(nsf, [
      rawAward({
        ...worth(300),
        fundProgramName: 'OTHER PROGRAM',
        id: '2400001',
        managingPec: '191Y00',
        progEleCode: '797000',
      }),
      rawAward({
        ...worth(200),
        fundProgramName: 'INFRASTRUCTURE PROGRAM, ALGEBRA,NUMBER THEORY,AND COM',
        id: '2400002',
        managingPec: '126400',
        progEleCode: '126000, 126400',
      }),
      rawAward({
        ...worth(100),
        fundProgramName: 'OTHER PROGRAM',
        id: '2400003',
        managingPec: '370Y00',
        progEleCode: '797000',
      }),
    ]);
    const { output, text } = await analyze({ programs: ['CREST'] });
    expect(output.applied_filters.programs).toEqual([
      { code: '913100', kind: 'program', name: 'Centers for Rsch Excell in S&T' },
    ]);
    expect(output.by_program).toEqual({
      group_count: 3,
      rows: [
        { award_count: 1, key: '191Y00', label: 'Racial Equity in STEM Ed', obligated: 300 },
        { award_count: 1, key: '126400', label: 'ALGEBRA,NUMBER THEORY,AND COM', obligated: 200 },
        { award_count: 1, key: '370Y00', obligated: 100 },
      ],
    });
    const plain = unescapeMarkdown(text);
    expect(plain).toContain('| 191Y00 | Racial Equity in STEM Ed | $300 | 1 |');
    expect(plain).toContain('| 126400 | ALGEBRA,NUMBER THEORY,AND COM | $200 | 1 |');
    expect(plain).toContain('| 370Y00 |  | $100 | 1 |');
    // Zero program lookup requests; only count + page.
    expect(nsf.requests.every(({ url }) => url.includes('/v1/awards.json'))).toBe(true);

    // RCN and NEON emit their notices on both surfaces, while lookup-resolved 0-match emits hint.
    const rcn = await analyze({ programs: ['RCN'] });
    expect(rcn.output.notice).toContain('1664 covers Research Coordination Networks in biology');
    expect(unescapeMarkdown(rcn.text)).toContain(
      '1664 covers Research Coordination Networks in biology',
    );

    paced.awards = [];
    nsfFindsPrograms(nsf, 'BII', [['179Y00', 'BII-Bio Integration Institutes']]);
    const emptyBii = await analyze({ programs: ['BII'] });
    expect(emptyBii.output.notice).toBe(
      "No awards match. programs resolved to 179Y00, which NSF's program filter may match nothing under; search the program name in query with title_only: true and copy the codes from matching awards.",
    );
    expect(unescapeMarkdown(emptyBii.text)).toContain(emptyBii.output.notice ?? '');
  });

  it('wires institution normalization and performance_site alternate-name notice on both surfaces', async () => {
    nsfSends(nsf, rawAwards(2));
    const { output, text } = await analyze({
      awardee_name: 'The Pennsylvania State University',
      performance_site: 'Georgia Institute of Technology',
    });
    expect(output.applied_filters).toMatchObject({
      awardee_name: 'Pennsylvania State Univ',
      performance_site: 'Georgia Institute of Technology',
    });
    expect(queriesTo(nsf, AWARDS)[0]).toMatchObject({
      awardeeName: '"Pennsylvania State Univ"',
      perfLocation: '"Georgia Institute of Technology"',
    });
    expect(output.notice).toContain(
      'NSF also records this institution as Georgia Tech Research Corporation; repeat the call with that name as performance_site to check.',
    );
    expect(unescapeMarkdown(text)).toContain(output.notice ?? '');
  });

  it('about names says that a total by name is not yet one person, mentions pi_id without SQL words', async () => {
    const notice =
      'Matches are by name and can mix different people, so this is not yet the total of one person; narrow it by awardee or division, or compare lead investigators by pi_id.';
    const paced = nsfSends(nsf, rawAwards(2));
    const got = await noticeOf({ person_last_name: 'Li' });
    expect(got).toContain(notice);
    expect(got).not.toMatch(/dataframe/i);
    paced.awards = [];
    expect(await noticeOf({ person_last_name: 'Li' })).not.toContain(notice);
    paced.awards = rawAwards(2);
    expect(await noticeOf({ aln: '47.050' })).not.toContain('Matches are by name');
  });

  it('sends performance_country on analysis requests and echoes it on both surfaces', async () => {
    nsfSends(nsf, rawAwards(2));
    const { output, text } = await analyze({ performance_country: 'de' });
    expect(output.applied_filters.performance_country).toBe('Germany');
    expect(queriesTo(nsf, AWARDS)[0]).toMatchObject({ perfCountryCode: 'GM,GE,BZ' });
    expect(unescapeMarkdown(text)).toContain('performance_country Germany');
    expect(output.largest_awards?.rows[0]).not.toHaveProperty('pi_id');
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

describe('largest_awards', () => {
  it('are the largest of the whole set, on both surfaces', async () => {
    nsfSends(nsf, [
      ...rawAwards(12, (index) => worth(100 + index)),
      rawAward({
        ...RIVERBEND,
        ...worth(9_000_000.5),
        awdSpAttnCode: '37',
        id: '2499999',
        title: 'Deep *reef* | survey',
      }),
      rawHistorical({ fundsObligatedAmt: '5000', id: '58E0001' }),
      rawFellow({ ...worth(700), id: '2400500' }),
      rawAward({ fundsObligatedAmt: 'pending', id: '2400600' }),
    ]);
    const { output, text } = await analyze({ aln: '47.050', top: 4 });
    expect(output.unreadable_awards).toEqual(['2400600']);
    expect(output.largest_awards).toEqual({
      award_count: 15,
      rows: [
        {
          award_date: '2024-07-15',
          awardee: 'Riverbend Institute',
          id: '2499999',
          obligated: 9_000_000.5,
          terminated: true,
          title: 'Deep *reef* | survey',
        },
        // The day NSF loaded it is not the day it was made.
        {
          awardee: 'Northfield State College',
          id: '58E0001',
          obligated: 5_000,
          terminated: false,
          title: 'Tide pool survey',
        },
        // The awardee is a person.
        {
          award_date: '2024-07-15',
          id: '2400500',
          obligated: 700,
          terminated: false,
          title: 'Postdoctoral Research Fellowship in Biology',
        },
        {
          award_date: '2024-07-15',
          awardee: 'Northfield State University',
          id: '2400011',
          obligated: 111,
          terminated: false,
          title: 'Coral reef recovery after bleaching',
        },
      ],
    });
    const table = text.slice(text.indexOf('**Largest awards**')).split('\n');
    expect(table.slice(0, 8)).toEqual([
      '**Largest awards** (awards: 15)',
      '',
      '| Award | Title | Awardee | Award date | Terminated | Obligated |',
      '| :-- | :-- | :-- | :-- | :-- | --: |',
      '| 2499999 | Deep \\*reef\\* \\| survey | Riverbend Institute | 2024-07-15 | yes | $9,000,000.50 |',
      '| 58E0001 | Tide pool survey | Northfield State College |  | no | $5,000 |',
      '| 2400500 | Postdoctoral Research Fellowship in Biology |  | 2024-07-15 | no | $700 |',
      '| 2400011 | Coral reef recovery after bleaching | Northfield State University | 2024-07-15 | no | $111 |',
    ]);
    expect(text).not.toContain('Vantongeren');
  });

  it('are paged to the end with the cursor, although every group list is one row', async () => {
    // Award 0 has nothing left, and pairs of others have the same amount.
    const awards = rawAwards(25, (index) => worth(Math.ceil(index / 2) * 10));
    nsfSends(nsf, awards);
    const pages = [(await analyze({ aln: '47.050' })).output];
    for (let last = pages[0]; last?.next_top_offset !== undefined; last = pages.at(-1)) {
      expect(last.notice).toContain(
        `Some lists have more rows: call again with this cursor and top_offset ${last.next_top_offset}.`,
      );
      pages.push((await analyze({ cursor: last.cursor, top_offset: last.next_top_offset })).output);
    }
    expect(pages.map(({ largest_awards }) => largest_awards?.rows.length)).toEqual([10, 10, 5]);
    expect(pages.map(({ by_awardee }) => by_awardee?.rows.length)).toEqual([1, 0, 0]);
    const rows = pages.flatMap(({ largest_awards }) => largest_awards?.rows ?? []);
    expect(rows.slice(0, 4).map(({ id, obligated }) => [id, obligated])).toEqual([
      ['2400023', 120],
      ['2400024', 120],
      ['2400021', 110],
      ['2400022', 110],
    ]);
    expect(rows.at(-1)).toMatchObject({ id: '2400000', obligated: 0 });
    expect(new Set(rows.map(({ id }) => id)).size).toBe(25);
    // Twice 10 + 20 + … + 120.
    expect(rows.reduce((sum, { obligated }) => sum + obligated, 0)).toBe(1_560);
    expect(pages.at(-1)).toMatchObject({ obligated_total: 1_560 });
    expect(pages.at(-1)).not.toHaveProperty('cursor');
  });

  it('end with ten awards on one page, and without a cursor', async () => {
    nsfSends(nsf, rawAwards(10));
    const { output } = await analyze({ aln: '47.050' });
    expect(output.largest_awards).toMatchObject({ award_count: 10, rows: { length: 10 } });
    for (const absent of ['cursor', 'next_top_offset']) expect(output).not.toHaveProperty(absent);
  });

  it('stop at 500, while a longer list of groups goes on', async () => {
    const awards = rawAwards(505, (index) => ({
      ...worth(index + 1),
      ueiNumber: `ABCDEFGHJ${100 + index}`,
    }));
    nsfSends(nsf, awards);
    const { output } = await analyze({ aln: '47.050', top: 500 });
    expect(output).toMatchObject({
      awards_totaled: 505,
      largest_awards: { award_count: 500, rows: { length: 500 } },
      next_top_offset: 500,
    });
    // Awards of $1 to $505, so the 500th largest has $6.
    expect(output.largest_awards?.rows.at(-1)).toMatchObject({ id: '2400005', obligated: 6 });
    const next = await analyze({ cursor: output.cursor, top: 500, top_offset: 500 });
    expect(next.output).toMatchObject({
      by_awardee: { group_count: 505, rows: { length: 5 } },
      largest_awards: { award_count: 500, rows: [] },
    });
    expect(next.output).not.toHaveProperty('next_top_offset');
  });

  it('of one fiscal year are ranked by its money', async () => {
    nsfSends(
      nsf,
      [
        rawAward({
          fundsObligated: ['FY 2020 = $9,000,000.00', 'FY 2025 = $3.00'],
          fundsObligatedAmt: '9000003',
          id: '2400001',
        }),
        rawAward({ ...worth(5), id: '2400002' }),
        rawAward({ fundsObligated: [], fundsObligatedAmt: '7000', id: '2400003' }),
      ],
      { isDated: true },
    );
    const ranked = async (input: AnalysisInput) => {
      const { largest_awards: list } = (await analyze(input)).output;
      return [list?.award_count, ...(list?.rows ?? []).map(({ id, obligated }) => [id, obligated])];
    };
    expect(await ranked({ aln: '47.050' })).toEqual([
      3,
      ['2400001', 9_000_003],
      ['2400003', 7_000],
      ['2400002', 5],
    ]);
    expect(await ranked({ aln: '47.050', fiscal_year: 2025 })).toEqual([
      2,
      ['2400002', 5],
      ['2400001', 3],
    ]);
  });

  it('of no match are none', async () => {
    nsfSends(nsf, []);
    const { output, text } = await analyze({ aln: '47.050' });
    expect(output.largest_awards).toEqual({ award_count: 0, rows: [] });
    expect(text).toContain('**Largest awards** (awards: 0)');
  });
});

describe('fiscal_year', () => {
  /** Lines of money by year, with a total that fits them. */
  const got = (lines: Record<number, number>): RawAward => ({
    fundsObligated: Object.entries(lines).map(([year, dollars]) => `FY ${year} = $${dollars}`),
    fundsObligatedAmt: String(Object.values(lines).reduce((sum, dollars) => sum + dollars, 0)),
  });

  /** Fiscal 2025 has $357,209.25 in four of these awards, and could have some of $40,000 in a fifth. */
  const YEAR_SET = [
    rawAward({ id: '2400001' }),
    // Starts six fiscal years after the money, as when an investigator takes it to a new award.
    rawAward({
      ...RIVERBEND,
      ...got({ 2025: 80_000.25, 2031: -0.25 }),
      date: '08/01/2030',
      expDate: '09/30/2035',
      id: '2400002',
      startDate: '10/01/2030',
    }),
    // NSF lacks its expiration date.
    rawAward({
      ...got({ 2025: 50_000 }),
      date: '07/01/2025',
      expDate: '01/01/1900',
      id: '2400003',
      startDate: '09/01/2025',
    }),
    // Made after it had expired.
    rawAward({
      ...got({ 2025: 27_209 }),
      awdSpAttnCode: '37',
      date: '11/21/2024',
      expDate: '02/28/2002',
      id: '2400004',
      startDate: '11/15/1995',
      transType: 'Contract',
    }),
    // Its lines for the year cancel out.
    rawAward({
      fundsObligated: ['FY 2024 = $9.00', 'FY 2025 = $5.00', 'FY 2025 = -$5.00'],
      fundsObligatedAmt: '9',
      id: '2400005',
    }),
    rawAward({ fundsObligated: [], fundsObligatedAmt: '40000', id: '2400006' }),
    rawAward({ fundsObligated: [], fundsObligatedAmt: '', id: '2400007' }),
    rawAward({ ...got({ 2024: 9_000 }), id: '2400008' }),
    // Out of reach of 2025: expired the day before, started too late, and from before 1976.
    rawAward({
      ...got({ 2020: 1_000_000 }),
      date: '07/01/2019',
      expDate: '09/30/2024',
      id: '2400009',
      startDate: '10/01/2019',
    }),
    rawAward({
      ...got({ 2033: 6 }),
      date: '10/01/2032',
      expDate: '09/30/2036',
      id: '2400010',
      startDate: '10/01/2032',
    }),
    rawHistorical({ id: '5800001' }),
  ];
  const YEAR_2025 = {
    awards_read: 8,
    awards_totaled: 4,
    cohort_total: 8,
    complete: true,
    fiscal_year: 2025,
    obligated_total: 357_209.25,
  };

  it('makes every figure the money of that year, on both surfaces', async () => {
    nsfSends(nsf, YEAR_SET, { isDated: true });
    const { output, text } = await analyze({ aln: '47.050', fiscal_year: 2025 });
    expect(output).toMatchObject({
      ...YEAR_2025,
      // $50,000 and $80,000.25 are in the middle, and half a cent is rounded up.
      median_obligated: 65_000.13,
      terminated: { award_count: 1, obligated: 27_209 },
      unreadable_awards: [],
      unsplit_awards: { award_count: 1, obligated: 40_000 },
    });
    expect(output).not.toHaveProperty('unallocated_amount');
    expect(output.by_obligation_year).toEqual([
      { award_count: 4, fiscal_year: 2025, obligated: 357_209.25 },
    ]);
    expect(output.by_award_year).toEqual([
      { award_count: 1, fiscal_year: 2024, obligated: 200_000 },
      { award_count: 2, fiscal_year: 2025, obligated: 77_209 },
      { award_count: 1, fiscal_year: 2030, obligated: 80_000.25 },
    ]);
    const rowsOf = (rows: { award_count: number; key: string; obligated: number }[] = []) =>
      rows.map(({ award_count, key, obligated }) => [key, award_count, obligated]);
    const [first, second] = [277_209, 80_000.25];
    expect(rowsOf(output.by_directorate)).toEqual([
      ['06000000', 3, first],
      ['03000000', 1, second],
    ]);
    expect(rowsOf(output.by_award_type)).toEqual([
      ['Standard Grant', 3, 330_000.25],
      ['Contract', 1, 27_209],
    ]);
    expect(rowsOf(output.by_division?.rows)).toEqual([
      ['06040000', 3, first],
      ['03040000', 1, second],
    ]);
    expect(rowsOf(output.by_program?.rows)).toEqual([
      ['165000', 3, first],
      ['118100', 1, second],
    ]);
    expect(rowsOf(output.by_awardee?.rows)).toEqual([
      ['ABCDEFGHJKL1', 3, first],
      ['ABCDEFGHJKL3', 1, second],
    ]);
    expect(rowsOf(output.by_state?.rows)).toEqual([
      ['WA', 3, first],
      ['OR', 1, second],
    ]);

    const plain = unescapeMarkdown(text);
    expect(plain).toContain('**Complete:** yes · **Fiscal year:** 2025 · **Matching awards:** 8');
    expect(plain).toContain('**Obligated:** $357,209.25 · **Median award:** $65,000.13');
    expect(plain).toContain(
      '**Awards not split by year, left out:** 1 · **Obligated to them over their whole life:** $40,000',
    );
    expect(plain).not.toContain('Of that not split by year');
    expect(plain).toContain('| ABCDEFGHJKL3 | Riverbend Institute | $80,000.25 | 1 |');
  });

  it('counts both parts of the set side by side, then reads each', async () => {
    const paced = nsfSends(nsf, YEAR_SET, { countMs: 1_000, isDated: true });
    const startedAt = Date.now();
    let firstPageAt = 0;
    paced.respond = () => {
      firstPageAt ||= Date.now();
      return;
    };
    await analyze({ aln: '47.050', fiscal_year: 2025, status: 'any' });
    expect(firstPageAt - startedAt).toBeLessThan(2_000);
    const running = {
      cfdaNumber: '47.050',
      expDateStart: '10/01/2024',
      offset: '0',
      startDateEnd: '09/30/2032',
    };
    const expired = {
      cfdaNumber: '47.050',
      dateStart: '10/01/2024',
      expDateEnd: '09/30/2024',
      histAwd: 'false',
      offset: '0',
    };
    const queries = queriesTo(nsf, AWARDS);
    expect(queries).toHaveLength(4);
    expect(queries).toEqual(
      expect.arrayContaining([
        { ...running, rpp: '0' },
        { ...expired, rpp: '0' },
        { ...running, rpp: '6', sortKey: 'awardNumber' },
        { ...expired, rpp: '2', sortKey: 'awardNumber' },
      ]),
    );
  });

  it('gives the row of that year in the whole-life analysis of the same awards', async () => {
    nsfSends(nsf, YEAR_SET, { isDated: true });
    const { output: wholeLife } = await analyze({ aln: '47.050' });
    expect(wholeLife).toMatchObject({ awards_totaled: 11, unallocated_amount: 45_000 });
    expect(wholeLife).not.toHaveProperty('fiscal_year');
    expect(wholeLife).not.toHaveProperty('unsplit_awards');
    for (const year of [2024, 2025]) {
      const { output } = await analyze({ aln: '47.050', fiscal_year: year });
      const row = wholeLife.by_obligation_year?.find(({ fiscal_year }) => fiscal_year === year);
      expect(row?.award_count).toBe(year === 2025 ? 4 : 3);
      expect(output.by_obligation_year).toEqual([row]);
      expect(output).toMatchObject({
        awards_totaled: row?.award_count,
        obligated_total: row?.obligated,
      });
    }
  });

  it.each<[string, AnalysisInput]>([
    ['alone', { fiscal_year: 2025 }],
    [
      'beside blanks',
      { award_date_from: '', awardee_states: [], expiration_date_from: ' ', fiscal_year: 2025 },
    ],
    ['beside a status that dates do not decide', { fiscal_year: 2025, status: 'terminated' }],
    ['in a district', { fiscal_year: 2025, performance_district: 'WA07' }],
  ])('chooses awards %s', async (_case, input) => {
    nsfSends(nsf, YEAR_SET, { isDated: true });
    expect((await analyze(input)).output).toMatchObject(YEAR_2025);
  });

  it('that is blank is unset', async () => {
    nsfSends(nsf, YEAR_SET, { isDated: true });
    const blank = { aln: '47.050', fiscal_year: '' as unknown as number };
    const { output } = await analyze(blank);
    expect(output).toMatchObject({ awards_read: 11 });
    expect(output).not.toHaveProperty('fiscal_year');
  });

  it.each<[AnalysisInput, string]>([
    [{ award_date_from: '2024-10-01' }, "can't be sent with award_date_from,"],
    [{ award_date_to: '2024-10-01' }, "can't be sent with award_date_to,"],
    [{ start_date_from: '2024-10-01' }, "can't be sent with start_date_from,"],
    [{ start_date_to: '2024-10-01' }, "can't be sent with start_date_to,"],
    [{ expiration_date_from: '2024-10-01' }, "can't be sent with expiration_date_from,"],
    [{ expiration_date_to: '2024-10-01' }, "can't be sent with expiration_date_to,"],
    [{ status: 'active' }, "can't be sent with status active,"],
    [{ status: 'expired' }, "can't be sent with status expired,"],
    [{ fiscal_year: 1977 }, 'fiscal_year goes from 1978 to 2027, the year in progress.'],
    [{ fiscal_year: 2028 }, 'fiscal_year goes from 1978 to 2027, the year in progress.'],
  ])('is refused with %j before NSF is asked for anything', async (input, message) => {
    const { error, text } = await analysisFailure({ aln: '47.050', fiscal_year: 2025, ...input });
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_filter' },
    });
    expect(error.message).toContain(message);
    expect(unescapeMarkdown(text)).toContain(error.message);
    expect(nsf.requests).toHaveLength(0);
  });

  it('fails when only one of its two counts comes', async () => {
    nsf.answerAll(AWARDS, (request) =>
      queryOf(request).histAwd
        ? webPage(503)
        : Response.json({ response: { award: [], metadata: { totalCount: 6 } } }),
    );
    const { error } = await analysisFailure({ aln: '47.050', fiscal_year: 2025 });
    expect(error.data.reason).toBe('nsf_unavailable');
  });

  it('counts its main part again when NSF finds awards in the other alone', async () => {
    const countsSent = () => queriesTo(nsf, AWARDS).filter(({ rpp }) => rpp === '0');
    nsf.answer(AWARDS, () => Response.json(awardsBody([], 0)));
    nsfSends(nsf, YEAR_SET, { isDated: true });
    const { output } = await analyze({ aln: '47.050', fiscal_year: 2025 });
    expect(output).toMatchObject(YEAR_2025);
    expect(countsSent().map((query) => 'startDateEnd' in query)).toEqual([true, false, true]);
  });

  it('believes a second count of 0 in its main part', async () => {
    nsfSends(nsf, [YEAR_SET[3]!], { isDated: true });
    const { output } = await analyze({ aln: '47.050', fiscal_year: 2025 });
    expect(output).toMatchObject({ awards_totaled: 1, complete: true, obligated_total: 27_209 });
  });

  it('is named when NSF no longer takes one of its parameters', async () => {
    nsf.answerAll(AWARDS, () =>
      notification('AwardAPI-002', 'Invalid parameter(s) {expDateStart} in the request.'),
    );
    const { text } = await analysisFailure({ aln: '47.050', fiscal_year: 2025 });
    expect(unescapeMarkdown(text)).toMatch(/accepts fiscal_year\b/);
  });

  describe('says in a notice', () => {
    /** The notice of an analysis of these awards, which must be on both surfaces. */
    async function noticeOf(awards: RawAward[], input: AnalysisInput) {
      nsfSends(nsf, awards, { isDated: true });
      const { output, text } = await analyze(input);
      expect(unescapeMarkdown(text)).toContain(output.notice ?? '');
      return { notice: output.notice ?? '', output };
    }

    it('which awards it could not place, and nothing about whole lives or dates', async () => {
      const { notice } = await noticeOf(YEAR_SET, { aln: '47.050', fiscal_year: 2025 });
      expect(notice).toContain(
        'NSF does not split the money of 1 more award by year ($40K in all). Some of it can belong to fiscal 2025, so it is in unsplit_awards and in no other figure.',
      );
      expect(notice).not.toMatch(
        /whole-life|expiration_date_from|undercount|in progress|No awards|lists no money/,
      );
    });

    it.each([
      [2027, true],
      [2026, false],
    ])('that %i is in progress: %s', async (year, isInProgress) => {
      const awards = [rawAward({ ...got({ 2026: 5, 2027: 6 }) })];
      const { notice } = await noticeOf(awards, { aln: '47.050', fiscal_year: year });
      const progress = `Fiscal ${year} is still in progress, so NSF can add to these figures.`;
      expect(notice.includes(progress)).toBe(isInProgress);
      expect(notice).not.toContain('unsplit_awards');
    });

    // Awards without a country, and those filed under Yugoslavia, had expired by the first day of
    // the later years, so none of them can have money there.
    it.each([
      [1979, true, true],
      [1981, false, true],
      [1995, false, true],
      [1996, false, false],
      [2020, false, false],
    ])('of %i about old awards of a country', async (year, lackCountry, haveOtherName) => {
      const awards = [rawAward({ ...got({ [year]: 5 }), expDate: '09/30/2030' })];
      const { notice } = await noticeOf(awards, { awardee_country: 'Croatia', fiscal_year: year });
      expect(notice.includes('NSF gives no country for about')).toBe(lackCountry);
      expect(notice.includes('under Yugoslavia')).toBe(haveOtherName);
    });

    it.each<[AnalysisInput, string | undefined]>([
      [{ min_obligated: 1 }, 'min_obligated chose awards'],
      [{ max_obligated: 9_000_000 }, 'max_obligated chose awards'],
      [{ max_obligated: 9_000_000, min_obligated: 0 }, 'min_obligated and max_obligated chose'],
      [{ aln: '47.050' }, undefined],
    ])('what a size compares: %j', async (input, start) => {
      const { notice } = await noticeOf(YEAR_SET, { fiscal_year: 2025, ...input });
      const rest = 'by their whole-life amount, not by their money in fiscal 2025.';
      if (start) expect(notice).toContain(start);
      expect(notice.includes(rest)).toBe(start !== undefined);
      // Whole lives are what a size compares anyway.
      expect((await noticeOf(YEAR_SET, input)).notice).not.toContain('whole-life amount');
    });

    it.each<[string, RawAward[], string]>([
      [
        'several awards',
        [rawAward({ ...got({ 2024: 1 }) }), rawAward({ ...got({ 2026: 1 }), id: '2400002' })],
        'NSF lists no money for fiscal 2025, net of what it took back, on any of the 2 awards that could be read.',
      ],
      [
        'one whose lines cancel out, and one that is unreadable',
        [YEAR_SET[4] ?? {}, rawAward({ fundsObligatedAmt: 'pending', id: '2400006' })],
        'NSF lists no money for fiscal 2025, net of what it took back, on the award that could be read.',
      ],
    ])('that no award has money in it, for %s', async (_case, awards, sentence) => {
      const { notice, output } = await noticeOf(awards, { aln: '47.050', fiscal_year: 2025 });
      expect(output).toMatchObject({
        awards_read: 2,
        awards_totaled: 0,
        by_awardee: { group_count: 0, rows: [] },
        by_award_year: [],
        by_obligation_year: [],
        complete: true,
        fiscal_year: 2025,
        obligated_total: 0,
        terminated: { award_count: 0, obligated: 0 },
        unsplit_awards: { award_count: 0, obligated: 0 },
      });
      for (const absent of ['median_obligated', 'dataset', 'cursor', 'unallocated_amount'])
        expect(output).not.toHaveProperty(absent);
      expect(notice).toContain(sentence);
      expect(notice).not.toContain('No awards match');
    });

    it('that no award matches, and that the year is one of the reasons', async () => {
      const { notice, output } = await noticeOf([], { aln: '47.050', fiscal_year: 2025 });
      expect(output).toMatchObject({ awards_read: 0, cohort_total: 0, complete: true });
      expect(notice).toBe(
        'No awards match. fiscal_year keeps only awards that can have money in that year; leave it out to look for others.',
      );
    });
  });

  it('with few paid awards among many still gives totals beside unreadable ones', async () => {
    const awards = rawAwards(20, (index) => {
      if (index < 10) return { fundsObligatedAmt: 'pending' };
      return index === 10 ? {} : got({ 2024: 5 });
    });
    const paced = nsfSends(nsf, awards, { isDated: true });
    const { output } = await analyze({ aln: '47.050', fiscal_year: 2025 });
    expect(output).toMatchObject({ awards_totaled: 1, obligated_total: 200_000 });
    expect(output.unreadable_awards).toHaveLength(10);
    paced.awards = paced.awards.with(10, rawAward({ fundsObligatedAmt: 'x', id: '2400010' }));
    const { error } = await analysisFailure({ aln: '47.050', fiscal_year: 2025 });
    expect(error.data.reason).toBe('nsf_format_changed');
    expect(error.message).toContain('11 of 20 awards');
  });

  describe('of more than 9,999 awards', () => {
    const NARROW = 'Narrow the set with a directorate, division, or state.';
    /** Two awards that only the second query of a year finds. */
    const EXPIRED = [2_900_000, 2_900_001].map((id) => ({
      ...bareAwards(1)[0],
      ...worth(1_000),
      date: '11/01/2024',
      expDate: '01/01/1900',
      id: String(id),
    }));
    /** Awards that start evenly over sixteen years, and that the first query finds. */
    const running = (count: number) =>
      bareAwards(count, (index) => ({
        ...worth(2),
        date: '07/01/2014',
        expDate: '09/30/2035',
        startDate: `06/15/${2015 + (index % 16)}`,
      }));
    const realCounts = (paced: PacedNsf) =>
      nsf.answerAll(REFINE, () => {
        const count = paced.awards.length - EXPIRED.length;
        return Response.json(
          countsBody({
            directorates: [
              ['03000000', count - 9_000],
              ['05000000', 9_000],
            ],
            sizes: [['3', count]],
          }),
        );
      });

    it('is read in windows of start dates that keep to the year, and beside the few others', async () => {
      nsfHasNoList();
      realCounts(nsfSends(nsf, [...running(12_001), ...EXPIRED], { isDated: true }));
      const { output } = await analyze({ aln: '47.050', fiscal_year: 2025 });
      expect(output).toMatchObject({
        awards_read: 12_003,
        awards_totaled: 12_003,
        cohort_total: 12_003,
        complete: true,
        obligated_total: 26_002,
      });
      expect(output.notice ?? '').not.toContain('list changed');
      const pages = queriesTo(nsf, AWARDS).filter(({ sortKey }) => sortKey);
      const windows = new Set(
        pages.map(
          ({ dateStart, expDateEnd, expDateStart, startDateEnd, startDateStart }) =>
            `made ${dateStart}-, starts ${startDateStart}-${startDateEnd}, expires ${expDateStart}-${expDateEnd}`,
        ),
      );
      expect([...windows]).toEqual([
        'made undefined-, starts undefined-04/02/2026, expires 10/01/2024-undefined',
        'made undefined-, starts 04/03/2026-09/30/2032, expires 10/01/2024-undefined',
        'made 10/01/2024-, starts undefined-undefined, expires undefined-09/30/2024',
      ]);
    });

    it.each([
      ['with a real count', true],
      ['without one', false],
    ])(
      'is refused from 25,001 in both parts together, %s, and never for a start date',
      async (_case, isCounted) => {
        nsfHasNoList();
        const paced = nsfSends(nsf, [...running(24_999), ...EXPIRED], { isDated: true });
        if (isCounted) realCounts(paced);
        else nsf.answerAll(REFINE, () => new Response('', { status: 404 }));
        const { error, text } = await analysisFailure({ aln: '47.050', fiscal_year: 2025 });
        const hint = isCounted
          ? `25,001 awards can have money in fiscal 2025 and this tool totals at most 25,000. ${NARROW} By directorate: MPS 15,999, CISE 9,000.`
          : NARROW;
        expect(error.data).toMatchObject({ reason: 'cohort_too_large', recovery: { hint } });
        expect(unescapeMarkdown(text)).toContain(hint);
        expect(text).not.toMatch(/start_date|start dates/);
        if (isCounted)
          expect(queriesTo(nsf, REFINE)).toEqual([
            {
              cfda_num: '47.050',
              expDateStart: '10/01/2024',
              startDateEnd: '09/30/2032',
            },
          ]);

        paced.awards = paced.awards.slice(1);
        // As a cursor shows it: read only until the first pages fail to come.
        paced.respond = (offset) => (offset >= 300 ? webPage(503) : undefined);
        const { output } = await analyze({ aln: '47.050', fiscal_year: 2025 });
        expect(output).toMatchObject({ cohort_total: 25_000, complete: false, fiscal_year: 2025 });
      },
    );

    it.each<[string, () => Response, RawAward[]]>([
      [
        'they are all in one directorate',
        () =>
          Response.json(
            countsBody({ directorates: [['03000000', 30_000]], sizes: [['3', 30_000]] }),
          ),
        running(10_000),
      ],
      [
        '10,000 start on one day',
        () => new Response('', { status: 404 }),
        running(10_000).map((award) => ({ ...award, startDate: '09/01/2009' })),
      ],
    ])('is refused without a word of start dates when %s', async (_case, counts, awards) => {
      nsfHasNoList();
      nsf.answerAll(REFINE, counts);
      nsfSends(nsf, awards, { isDated: true });
      const { error, text } = await analysisFailure({ aln: '47.050', fiscal_year: 2025 });
      expect(error.data).toMatchObject({ reason: 'cohort_too_large', recovery: { hint: NARROW } });
      expect(text).not.toMatch(/start_date|start dates/);
    });
  });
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

describe('more than 25,000 awards', () => {
  const SPLIT =
    'Split the set by start_date_from and start_date_to and add the results; only a part without start_date_from holds the awards whose start date NSF does not know.';
  const FALLBACK = `${SPLIT} Or narrow the set with a directorate or state.`;
  const sizes = [
    ['1', 30_000],
    ['3', 6_246],
  ] as const;

  /** Fails after `counts` counts, without having asked for an award. */
  async function tooLarge(counts: number, input: AnalysisInput = { status: 'active' }) {
    const { error, text } = await analysisFailure(input);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'cohort_too_large' },
    });
    expect(queriesTo(nsf, AWARDS)).toMatchObject(Array(counts).fill({ rpp: '0' }));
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
    expect(await tooLarge(1)).toBe(
      `36,246 awards match and this tool totals at most 25,000. ${SPLIT} By directorate: none given 21,913, MPS 8,412, CISE 5,921.`,
    );
    expect(queriesTo(nsf, REFINE)).toEqual([{ ActiveAwards: 'true' }]);
  });

  it.each<[string, number, () => Response]>([
    // Without a real count, windows are counted until four of them hold 10,000 or more.
    ['the counting service is down', 7, () => new Response('', { status: 404 })],
    ['it answers with zeros', 7, () => Response.json(countsBody())],
    [
      'it counts fewer awards than the search',
      7,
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
      1,
      () => Response.json(countsBody({ directorates: [['03000000', 36_246]], sizes })),
    ],
  ])('get general advice when %s', async (_case, asked, counts) => {
    nsfHasNoList();
    nsfSends(nsf, [], { total: 10_000 });
    nsf.answerAll(REFINE, counts);
    expect(await tooLarge(asked)).toBe(FALLBACK);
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
                ['03000000', 18_400],
                ['05000000', 14_000],
              ],
              sizes: [['1', 32_400]],
            }),
      );
    });
    expect(await tooLarge(1, { performance_district: 'WA07' })).toContain(
      `32,000 awards match and this tool totals at most 25,000. ${SPLIT} By directorate: MPS 18,000, CISE 14,000.`,
    );
  });

  it.each([
    ['with a real count', 1, true],
    ['without one', 7, false],
  ])('start at 25,001 %s, and 25,000 are read', async (_case, counts, isCounted) => {
    nsfHasNoList();
    // Spread evenly over fifty years, so two rounds of halving are enough.
    const awards = bareAwards(25_001, (index) => ({ startDate: `06/15/${1976 + (index % 50)}` }));
    const paced = nsfSends(nsf, awards, { isDated: true });
    nsf.answerAll(REFINE, () => {
      const { length } = paced.awards;
      const directorates = [
        ['03000000', length - 9_000],
        ['05000000', 9_000],
      ] as const;
      return isCounted
        ? Response.json(countsBody({ directorates, sizes: [['3', length]] }))
        : new Response('', { status: 404 });
    });
    expect(await tooLarge(counts)).toBe(
      isCounted
        ? `25,001 awards match and this tool totals at most 25,000. ${SPLIT} By directorate: MPS 16,001, CISE 9,000.`
        : FALLBACK,
    );
    paced.awards = awards.slice(1);
    // As a cursor shows it: read only until the first pages fail to come.
    paced.respond = (offset) => (offset >= 300 ? webPage(503) : undefined);
    const { output } = await analyze({ status: 'active' });
    expect(output).toMatchObject({ awards_read: 300, cohort_total: 25_000, complete: false });
  });

  it('can be as few as 10,000 on one day, which start dates cannot split', async () => {
    const awards = bareAwards(10_000, () => ({ startDate: '09/01/2009' }));
    nsfSends(nsf, awards, { isDated: true });
    nsf.answerAll(REFINE, () =>
      Response.json(
        countsBody({
          directorates: [
            ['03000000', 6_000],
            ['05000000', 4_000],
          ],
          sizes: [['3', 10_000]],
        }),
      ),
    );
    const day = { start_date_from: '2009-09-01', start_date_to: '2009-09-01' };
    expect(await tooLarge(1, { aln: '47.050', ...day })).toBe(
      'At least 10,000 of these awards start on the same day, so start dates cannot split them. Narrow the set with a directorate or state.',
    );
  });
});

describe('a set of 10,000 to 25,000 awards', () => {
  const noRealCount = () => nsf.answerAll(REFINE, () => new Response('', { status: 404 }));

  it('is totaled as one, every award once', async () => {
    nsfHasNoList();
    noRealCount();
    // Award 1 gets $1, award 2 $2, and so on, so the total and the median can be worked out.
    const awards = bareAwards(12_001, (index) => ({
      ...worth(index + 1),
      orgCodeDir: index % 3 === 0 ? '03000000' : '05000000',
      ueiNumber: `ABCDEFGHJK${10 + (index % 7)}`,
    }));
    nsfSends(nsf, awards, { isDated: true });
    // A page that holds the longest list, the 500 largest awards, so that no cursor is left.
    const { output, text } = await analyze({ aln: '47.050', top: 500 });
    expect(output.largest_awards?.rows.map(({ obligated }) => obligated)).toEqual(
      Array.from({ length: 500 }, (_, index) => 12_001 - index),
    );
    expect(output).toMatchObject({
      awards_read: 12_001,
      awards_totaled: 12_001,
      by_awardee: { group_count: 7 },
      by_obligation_year: [{ award_count: 12_001, fiscal_year: 2025, obligated: 72_018_001 }],
      cohort_total: 12_001,
      complete: true,
      median_obligated: 6_001,
      obligated_total: 72_018_001,
    });
    expect(output.by_directorate?.map(({ award_count, key }) => [key, award_count])).toEqual([
      ['05000000', 8_000],
      ['03000000', 4_001],
    ]);
    expect(output).not.toHaveProperty('cursor');
    expect(output.notice ?? '').not.toContain("NSF's list changed");
    expect(text).toContain('72,018,001');
    expect(text).toContain('**Matching awards:** 12001');
    // The whole set and both halves are counted. No page ends past the last award of its window.
    const queries = queriesTo(nsf, AWARDS);
    expect(queries.slice(0, 3)).toEqual([
      { cfdaNumber: '47.050', offset: '0', rpp: '0' },
      { cfdaNumber: '47.050', offset: '0', rpp: '0', startDateEnd: '07/01/2005' },
      { cfdaNumber: '47.050', offset: '0', rpp: '0', startDateStart: '07/02/2005' },
    ]);
    const ends = new Map<string, number>();
    for (const { offset, rpp, startDateEnd, startDateStart } of queries.slice(3)) {
      const window = `${startDateStart ?? ''}-${startDateEnd ?? ''}`;
      ends.set(window, Math.max(ends.get(window) ?? 0, Number(offset) + Number(rpp)));
    }
    expect([...ends]).toEqual([
      ['-07/01/2005', 4_801],
      ['07/02/2005-', 7_200],
    ]);
  });

  it.each<[AnalysisInput, Record<string, string>]>([
    [
      { query: '("machine learning" AND climate OR "deep learning") NOT brain' },
      { Keyword: '"machine learning" AND climate OR "deep learning" NOT brain' },
    ],
    [
      { programs: ['165000', '118100', '1045'] },
      { BooleanElement: 'Any', ProgEleCode: '165000,118100', ProgRefCode: '1045' },
    ],
    [
      { award_date_from: '2000-01-01', award_date_to: '2026-12-31' },
      { dateEnd: '12/31/2026', dateStart: '01/01/2000', histAwd: 'false' },
    ],
    [
      { aln: '47.050', start_date_from: '1985-01-01', start_date_to: '2026-12-31' },
      { cfdaNumber: '47.050' },
    ],
  ])('keeps %j in every window', async (filters, sent) => {
    noRealCount();
    // The filters are in the first pages already, so none of them has to arrive.
    nsfSends(nsf, bareAwards(10_000), { isDated: true, respond: () => webPage(503) });
    const { error } = await analysisFailure(filters);
    expect(error.data.reason).toBe('nsf_unavailable');
    const [, ...queries] = queriesTo(nsf, AWARDS);
    expect(queries.map(({ sortKey }) => sortKey)).toContain('awardNumber');
    for (const {
      offset: _offset,
      rpp: _rpp,
      sortKey: _sortKey,
      startDateEnd,
      startDateStart,
      ...others
    } of queries) {
      expect(others).toEqual(sent);
      // One side of a window can be open only where the caller left it open.
      if (filters.start_date_from) expect(startDateStart).toBeDefined();
      if (filters.start_date_to) expect(startDateEnd).toBeDefined();
    }
  });

  it('in a district leaves people out of every figure and count', async () => {
    noRealCount();
    const awards = bareAwards(10_300);
    for (const index of [4, 5_000, 10_299])
      awards[index] = rawFellow({
        id: awards[index]?.id,
        startDate: awards[index]?.startDate,
        transType: 'Standard Grant',
      });
    const paced = nsfSends(nsf, awards, { isDated: true, msPerRow: 20 });
    const first = await analyze({ performance_district: 'WA07' });
    // 10,300 awards in two windows, rounded up once.
    expect(first.output).toMatchObject({ cohort_total: 10_500, complete: false });
    expect(first.output.notice).toMatch(/^Read [\d,]+ of 10,500 awards\./);
    expect(first.text).not.toMatch(/10,?300/);
    paced.msPerRow = 0;
    const last = await analyze({ cursor: first.output.cursor });
    expect(last.output).toMatchObject({ awards_read: 10_297, cohort_total: 10_297 });
    for (const query of queriesTo(nsf, AWARDS)) {
      expect(query.perfDistrictCode).toBe('WA07');
      expect(query.transType).not.toContain('Fellowship');
    }
  });

  it('says that the list changed when an award moved between its windows', async () => {
    noRealCount();
    const paced = nsfSends(nsf, bareAwards(10_000), { isDated: true, msPerRow: 1 });
    paced.respond = (offset) => {
      // An award read with the first window starts in the second one from now on.
      if (offset === 3_800)
        paced.awards = paced.awards.with(0, rawAward({ id: '2400000', startDate: '06/15/2010' }));
      return;
    };
    const { output } = await analyze({ aln: '47.050' });
    expect(output).toMatchObject({ awards_totaled: 10_000, complete: true });
    expect(output.notice).toContain(
      "NSF's list changed or its count was off while this was read: 10,000 of 10,001 awards were read.",
    );
  });
});

it('9,999 awards are one count and the pages of one list', async () => {
  nsfSends(nsf, bareAwards(9_999), { msPerRow: 1 });
  const { output } = await analyze({ aln: '47.050', start_date_from: '1970-01-01' });
  expect(output).toMatchObject({ awards_totaled: 9_999, cohort_total: 9_999, complete: true });
  const chosen = { cfdaNumber: '47.050', startDateStart: '01/01/1970' };
  const page = (offset: number, rpp: number) => ({
    ...chosen,
    offset: String(offset),
    rpp: String(rpp),
    sortKey: 'awardNumber',
  });
  expect(nsf.requests.map((request) => queryOf(request))).toEqual([
    { ...chosen, offset: '0', rpp: '0' },
    ...[0, 100, 200].map((offset) => page(offset, 100)),
    ...Array.from({ length: 19 }, (_, index) => page(300 + index * 500, 500)),
    page(9_800, 199),
  ]);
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

describe('another way to write the same text', () => {
  const FULL_SIZE =
    'NSF drops small digits, so this search wrote them full size, as CO2 for CO₂. An award whose own text has CO₂ is indexed as CO and can be missing here.';

  it('is what every request asks for, with a notice on both surfaces', async () => {
    nsfSends(nsf, rawAwards(3));
    const { output, text } = await analyze({ query: 'CO₂' });
    const keywords = queriesTo(nsf, AWARDS).map(({ Keyword }) => Keyword);
    expect(keywords.length).toBeGreaterThan(1);
    expect(new Set(keywords)).toEqual(new Set(['CO2']));
    expect(output.applied_filters.query).toBe('CO2');
    expect(output.notice).toContain(FULL_SIZE);
    expect(unescapeMarkdown(text)).toContain(FULL_SIZE);
    expect((await analyze({ query: 'CO2' })).output.notice ?? '').not.toContain('small digits');
  });

  it('is asked for beside the text as typed, in every request', async () => {
    nsfSends(nsf, rawAwards(3));
    const { output, text } = await analyze({
      person_last_name: 'Muñoz',
      program_officer: 'Inés Vantongeren',
      query: 'Alzheimer’s',
    });
    const sent = queriesTo(nsf, AWARDS);
    expect(sent.length).toBeGreaterThan(1);
    for (const query of sent)
      expect(query).toMatchObject({
        Keyword: '"Alzheimer’s" OR "Alzheimer\'s" OR "Alzheimer s"',
        'pi.pi_last_name': '"Muñoz Munoz"',
        poName: '"Inés Vantongeren"',
      });
    expect(output.applied_filters.person_last_name).toBe('Muñoz');
    const notice =
      'program_officer was searched only as typed, because NSF takes one spelling here. It records most names without accents, so repeat the call without them.';
    expect(output.notice).toContain(notice);
    expect(unescapeMarkdown(text)).toContain(notice);
  });

  it('sends apostrophe investigator names in both spellings and emits program_officer apostrophe notice on analyze', async () => {
    nsfSends(nsf, rawAwards(3));
    const { output, text } = await analyze({
      person_last_name: 'O’Brien',
      program_officer: "O'Hara",
    });
    const sent = queriesTo(nsf, AWARDS);
    expect(sent.length).toBeGreaterThan(1);
    for (const query of sent)
      expect(query).toMatchObject({
        'pi.pi_last_name': '"O\'Brien OBrien"',
        poName: '"O\'Hara"',
      });
    expect(output.applied_filters).toMatchObject({
      person_last_name: "O'Brien",
      program_officer: "O'Hara",
    });
    const notice =
      'program_officer was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.';
    expect(output.notice).toContain(notice);
    expect(unescapeMarkdown(text)).toContain(notice);
  });
});

describe('content[]', () => {
  it.each<[string, AnalysisInput, string[]]>([
    ['of whole lives', { aln: '47.050', top: 2 }, ['unallocated_amount']],
    ['of one year', { fiscal_year: 2025, top: 1 }, ['fiscal_year', 'unsplit_awards']],
  ])('shows every value of the result %s', async (_case, input, fields) => {
    nsfSends(nsf, SMALL_SET, { isDated: true });
    const { output, text } = await analyze(input);
    const plain = unescapeMarkdown(text);
    const leaves = leavesOf(output);
    // The result is a full one, so the check below covers every output field.
    for (const field of [
      'collaborative_awards',
      'cursor',
      'label',
      'median_obligated',
      'next_top_offset',
      'notice',
      'terminated',
      'unreadable_awards',
      ...fields,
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
        title: 'Reefs | **Bold** ![x](https://evil.example.com) <b>',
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
    // Four columns have five bars, and the six of the largest awards have seven.
    expect(rows.map((row) => row.match(/(?<!\\)\|/g)?.length)).toEqual([5, 5, 5, 7]);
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
        {
          expected: { complete: true, fiscal_year: 2025 },
          input: { fiscal_year: 2025 },
          name: 'totals one fiscal year',
        },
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
