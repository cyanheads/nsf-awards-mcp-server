/**
 * @fileoverview Tests for the award filters: what each one becomes on NSF's two routes, and which
 * values are refused before NSF is asked.
 * @module tests/services/nsf/award-filters.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { awardFilterShape, normalizeFilters } from '@/services/nsf/award-filters.js';
import { filterLookups, getNsfServices } from '@/services/nsf/nsf-services.js';
import { awardsBody } from '../../helpers/award-rows.js';
import { countsBody } from '../../helpers/category-counts.js';
import { AWARDS, ORGANIZATIONS, REFINE, succeed, useFakeNsf } from '../../helpers/fake-nsf.js';
import { nsfFindsPrograms } from '../../helpers/program-lists.js';
import { queriesTo } from '../../helpers/sent-queries.js';

const nsf = useFakeNsf();
/** What NSF answers for its organization list. Without one, the server uses the copy it carries. */
let organizationList: () => Response;
beforeEach(() => {
  organizationList = () => new Response('', { status: 404 });
  nsf.answerAll(AWARDS, () => Response.json(awardsBody([])));
  nsf.answerAll(REFINE, () => Response.json(countsBody()));
  nsf.answerAll(ORGANIZATIONS, () => organizationList());
});

const Input = z.object(awardFilterShape);
type Filters = z.input<typeof Input>;

async function normalize(input: Filters) {
  const call = getNsfServices().client.startCall(createMockContext());
  const result = await succeed(() => normalizeFilters(Input.parse(input), filterLookups(call)));
  return { call, result };
}

/** The filters as understood, and the query each route gets for them. */
async function accepted(input: Filters) {
  const { call, result } = await normalize(input);
  if (!result.ok) throw new Error(`The filters were refused: ${result.message}`);
  const { applied, notices, parameters } = result.filters;
  const { client } = getNsfServices();
  await succeed(() =>
    Promise.all([
      client.readAwards({ count: 0, parameters: parameters.awards }, call),
      client.countCategories(parameters.refine, call),
    ]),
  );
  const [{ offset, rpp, ...awards } = {}] = queriesTo(nsf, AWARDS);
  return {
    // A client gets JSON, which has no key for an undefined value.
    applied: JSON.parse(JSON.stringify(applied)),
    awards,
    notices,
    refine: queriesTo(nsf, REFINE),
  };
}

async function refused(input: Filters) {
  const { result } = await normalize(input);
  if (result.ok) throw new Error('The filters were accepted.');
  return result;
}

const NINE_TYPES =
  'Standard Grant,GAA,Continuing Grant,Cooperative Agreement,Interagency Agreement,Contract,Fixed Amount Award,Contract-BOA/Task Order,Contract Interagency Agreement';

describe('each filter under the name either route gives it', () => {
  type Query = Record<string, string>;
  const same = (query: Query): [Query, Query] => [query, query];
  const cases: [title: string, input: Filters, sent: [awards: Query, refine: Query]][] = [
    ['query', { query: 'coral reef' }, same({ Keyword: 'coral AND reef' })],
    [
      'title_only',
      { query: 'coral', title_only: true },
      same({ AwardTitleOnly: 'true', Keyword: 'coral' }),
    ],
    [
      'person_last_name',
      { person_last_name: 'Lindqvist' },
      same({ IncludeCoPI: 'true', 'pi.pi_last_name': '"Lindqvist"' }),
    ],
    [
      'person_first_name',
      { person_first_name: 'Avery', person_last_name: 'Lindqvist' },
      same({
        IncludeCoPI: 'true',
        'pi.pi_frst_name': '"Avery"',
        'pi.pi_last_name': '"Lindqvist"',
      }),
    ],
    [
      'include_co_pi',
      { include_co_pi: false, person_last_name: 'Lindqvist' },
      same({ 'pi.pi_last_name': '"Lindqvist"' }),
    ],
    [
      'program_officer',
      { program_officer: 'Morgan Tellier' },
      [{ poName: '"Morgan Tellier"' }, { sign_blck_name: '"Morgan Tellier"' }],
    ],
    [
      'awardee_name',
      { awardee_name: 'Northfield State University' },
      [
        { awardeeName: '"Northfield State University"' },
        { organization: '"Northfield State University"' },
      ],
    ],
    [
      'awardee_uei',
      { awardee_uei: 'abcdefghjkl1' },
      [{ ueiNumber: 'ABCDEFGHJKL1' }, { 'inst.org_uei_num': 'ABCDEFGHJKL1' }],
    ],
    [
      'awardee_states',
      { awardee_states: ['WA', 'or', 'New Mexico', 'puerto rico', 'wa'] },
      [{ awardeeStateCode: 'WA,OR,NM,PR' }, { 'inst.st_code': 'WA,OR,NM,PR' }],
    ],
    [
      'performance_state',
      { performance_state: 'district of columbia' },
      [{ perfStateCode: 'DC' }, { 'perf_inst.perf_st_code': 'DC' }],
    ],
    ['directorate', { directorate: 'mps' }, same({ org_code_dir: '03000000' })],
    ['division', { division: 'mms' }, same({ org_code_div: '03210000' })],
    [
      'programs, as program elements',
      { programs: ['127100', '017y00'] },
      same({ BooleanElement: 'Any', ProgEleCode: '127100,017Y00' }),
    ],
    [
      'programs, as reference codes',
      { programs: ['1045', '075z'] },
      same({ ProgRefCode: '1045,075Z' }),
    ],
    [
      'programs, as both',
      { programs: ['1045', '127100', '9150', '119500'] },
      same({ BooleanElement: 'Any', ProgEleCode: '127100,119500', ProgRefCode: '1045,9150' }),
    ],
    ['aln', { aln: '47.049' }, [{ cfdaNumber: '47.049' }, { cfda_num: '47.049' }]],
    ['status any', { status: 'any' }, same({})],
    ['status active', { status: 'active' }, same({ ActiveAwards: 'true' })],
    ['status expired', { status: 'expired' }, same({ ExpiredAwards: 'true' })],
    [
      'status terminated, beside a query',
      { query: 'coral', status: 'terminated' },
      same({ Keyword: 'coral', keyword: '"Administratively Terminated Award"' }),
    ],
    [
      'min_obligated and max_obligated',
      { max_obligated: 2_500_000, min_obligated: 0 },
      same({ fundsObligatedAmtFrom: '0', fundsObligatedAmtTo: '2500000' }),
    ],
    [
      'award dates',
      { award_date_from: '2024-10-01', award_date_to: '2025-09-30' },
      same({ dateEnd: '09/30/2025', dateStart: '10/01/2024' }),
    ],
    [
      'award dates that cover the day NSF loaded its records from before 1976',
      { award_date_from: '2003-10-01', award_date_to: '2004-09-30' },
      [
        { dateEnd: '09/30/2004', dateStart: '10/01/2003', histAwd: 'false' },
        { dateEnd: '09/30/2004', dateStart: '10/01/2003', startDateStart: '01/01/1976' },
      ],
    ],
    [
      'an open award-date window over that day, with a start date before 1976',
      { award_date_from: '1976-01-01', start_date_from: '1970-01-01' },
      [
        { dateStart: '01/01/1976', histAwd: 'false', startDateStart: '01/01/1970' },
        { dateStart: '01/01/1976', startDateStart: '01/01/1976' },
      ],
    ],
    [
      'an open award-date window over that day, with a later start date',
      { award_date_from: '2004-04-13', start_date_from: '2004-06-01' },
      [
        { dateStart: '04/13/2004', histAwd: 'false', startDateStart: '06/01/2004' },
        { dateStart: '04/13/2004', startDateStart: '06/01/2004' },
      ],
    ],
    [
      'award dates from before 1976 on, where those records belong',
      { award_date_from: '1975-12-31' },
      same({ dateStart: '12/31/1975' }),
    ],
    [
      'award dates up to a day after that load, where they belong too',
      { award_date_to: '2010-12-31' },
      same({ dateEnd: '12/31/2010' }),
    ],
    [
      'start dates',
      { start_date_from: '1999-01-02', start_date_to: '2000-02-29' },
      same({ startDateEnd: '02/29/2000', startDateStart: '01/02/1999' }),
    ],
    [
      'expiration dates',
      { expiration_date_from: '2026-12-01', expiration_date_to: '2026-12-01' },
      same({ expDateEnd: '12/01/2026', expDateStart: '12/01/2026' }),
    ],
    [
      'performance_district',
      { performance_district: 'WA07' },
      [
        { perfDistrictCode: 'WA07', transType: NINE_TYPES },
        { 'perf_inst.perf_st_cong_dist': 'WA07' },
      ],
    ],
  ];

  it.each(cases)('%s', async (_title, input, [awards, refine]) => {
    const sent = await accepted(input);
    expect(sent.awards).toEqual(awards);
    expect(sent.refine[0]).toEqual(refine);
  });

  it.each([
    ['Standard Grant', '0'],
    ['GAA', '1'],
    ['Continuing Grant', '2'],
    ['Cooperative Agreement', '3'],
    ['Interagency Agreement', '4'],
    ['Contract', '5'],
    ['Fixed Amount Award', '6'],
    ['Fellowship Award', '7'],
    ['Contract-BOA/Task Order', '9'],
    ['Contract Interagency Agreement', 'C'],
  ])('award_type %s, a name on one route and code %s on the other', async (name, code) => {
    const sent = await accepted({
      award_type: name.toLowerCase() as Filters['award_type'],
    });
    expect(sent.applied.award_type).toBe(name);
    expect(sent.awards).toEqual({ transType: name });
    expect(sent.refine).toEqual([{ awd_istr_code: code }]);
  });

  it('all of them in one call', async () => {
    const sent = await accepted({
      aln: '47.050',
      award_date_from: '2020-01-01',
      award_date_to: '2024-12-31',
      award_type: 'Standard Grant',
      awardee_name: 'Northfield State University',
      awardee_states: ['WA', 'OR'],
      awardee_uei: 'ABCDEFGHJKL1',
      directorate: 'GEO',
      division: 'OCE',
      expiration_date_from: '2025-01-01',
      expiration_date_to: '2030-12-31',
      include_co_pi: true,
      max_obligated: 900_000,
      min_obligated: 1_000,
      performance_state: 'WA',
      person_first_name: 'Avery',
      person_last_name: 'Lindqvist',
      program_officer: 'Morgan Tellier',
      programs: ['165000', '1045'],
      query: 'coral OR reef',
      start_date_from: '2020-02-01',
      start_date_to: '2025-01-31',
      status: 'active',
      title_only: true,
    });
    const shared = {
      ActiveAwards: 'true',
      AwardTitleOnly: 'true',
      BooleanElement: 'Any',
      dateEnd: '12/31/2024',
      dateStart: '01/01/2020',
      expDateEnd: '12/31/2030',
      expDateStart: '01/01/2025',
      fundsObligatedAmtFrom: '1000',
      fundsObligatedAmtTo: '900000',
      IncludeCoPI: 'true',
      Keyword: 'coral OR reef',
      org_code_dir: '06000000',
      org_code_div: '06040000',
      'pi.pi_frst_name': '"Avery"',
      'pi.pi_last_name': '"Lindqvist"',
      ProgEleCode: '165000',
      ProgRefCode: '1045',
      startDateEnd: '01/31/2025',
      startDateStart: '02/01/2020',
    };
    expect(sent.awards).toEqual({
      ...shared,
      awardeeName: '"Northfield State University"',
      awardeeStateCode: 'WA,OR',
      cfdaNumber: '47.050',
      perfStateCode: 'WA',
      poName: '"Morgan Tellier"',
      transType: 'Standard Grant',
      ueiNumber: 'ABCDEFGHJKL1',
    });
    expect(sent.refine).toEqual([
      {
        ...shared,
        awd_istr_code: '0',
        cfda_num: '47.050',
        'inst.org_uei_num': 'ABCDEFGHJKL1',
        'inst.st_code': 'WA,OR',
        organization: '"Northfield State University"',
        'perf_inst.perf_st_code': 'WA',
        sign_blck_name: '"Morgan Tellier"',
      },
    ]);
  });
});

describe('an award-date window that ends before NSF loaded its records from before 1976', () => {
  const UNDATED =
    'NSF gives no award date for most awards from before 1976, so this window misses them; choose those by start_date_from and start_date_to.';

  it.each<[Filters]>([
    [{ award_date_to: '1980-12-31' }],
    [{ award_date_from: '1970-01-01', award_date_to: '2004-04-12' }],
  ])('says that it misses them: %j', async (input) => {
    expect((await accepted(input)).notices).toEqual([UNDATED]);
  });

  it.each<[Filters]>([
    [{ award_date_from: '1976-01-01', award_date_to: '1980-12-31' }],
    [{ award_date_from: '1970-01-01' }],
    [{ award_date_to: '2004-04-13' }],
    [{ start_date_to: '1975-12-31' }],
  ])('and no other, as %j', async (input) => {
    expect((await accepted(input)).notices).toEqual([]);
  });
});

describe('a notice about symbols', () => {
  const SYMBOLS = 'NSF ignores + and # in query, so C++ and C# find the same awards as C.';
  it.each(['C++', 'C# compiler', '"modern C++" OR Rust'])('comes with %s', async (query) => {
    expect((await accepted({ query })).notices).toEqual([SYMBOLS]);
  });
  it.each(['C', 'coral + reef', 'coral-reef'])('does not come with %s', async (query) => {
    expect((await accepted({ query })).notices).toEqual([]);
  });
});

describe('names', () => {
  it.each([
    ['one word', 'Li', '"Li"'],
    ['an accent', 'Muñoz', '"Muñoz"'],
    ['a hyphen', 'Smith-Doerr', 'Smith-Doerr'],
    ['an apostrophe', "O'Brien", "O'Brien"],
  ])('with %s: %s goes out as %s, so that Li does not find Liu', async (_case, name, sent) => {
    const { applied, awards, refine } = await accepted({ person_last_name: name });
    expect(awards['pi.pi_last_name']).toBe(sent);
    expect(refine[0]?.['pi.pi_last_name']).toBe(sent);
    expect(applied.person_last_name).toBe(name);
  });

  it.each([
    ['Wei', '"Wei"'],
    ['W', 'W'],
    ['W.', 'W'],
    ['Fay-Wei', 'Fay-Wei'],
    ['J. Robert', 'J. Robert'],
  ])(
    'that come first: %s goes out as %s, so that a letter finds all it starts',
    async (name, sent) => {
      const { awards } = await accepted({ person_first_name: name, person_last_name: 'Li' });
      expect(awards['pi.pi_frst_name']).toBe(sent);
    },
  );

  it('of several words go out bare, since NSF splits a quoted surname', async () => {
    const { awards, refine } = await accepted({ person_last_name: 'De La Cruz' });
    expect(awards['pi.pi_last_name']).toBe('De La Cruz');
    expect(refine[0]?.['pi.pi_last_name']).toBe('De La Cruz');
  });

  it.each([
    ['person_last_name', 'pi.pi_last_name', 'De La Cruz'],
    ['program_officer', 'poName', '"De La Cruz"'],
    ['awardee_name', 'awardeeName', '"De La Cruz"'],
  ])("lose the caller's own double quotes in %s", async (input, parameter, sent) => {
    for (const value of ['"De La Cruz"', '“De La” Cruz', ' De  La "Cruz ']) {
      const { result } = await normalize({ [input]: value });
      expect(
        result.ok && result.filters.parameters.awards.find(({ name }) => name === parameter)?.value,
      ).toBe(sent);
    }
  });

  it.each<[string, Filters]>([
    ['directorate', { directorate: '"MPS"' }],
    ['division', { division: '"MMS"' }],
    ['awardee_states', { awardee_states: ['"WA"'] }],
    ['performance_state', { performance_state: '"WA"' }],
    ['performance_district', { performance_district: '"WA07"' }],
    ['awardee_uei', { awardee_uei: '"ABCDEFGHJKL1"' }],
    ['aln', { aln: '"47.049"' }],
  ])('double quotes are removed from %s', async (_name, input) => {
    expect((await normalize(input)).result.ok).toBe(true);
  });
});

describe('performance_district', () => {
  it.each([
    ['WA07', 'WA07'],
    ['WA-07', 'WA07'],
    ['WA-7', 'WA07'],
    ['wa-7', 'WA07'],
    ['WA 12', 'WA12'],
    ['AK-AL', 'AK00'],
    ['AK00', 'AK00'],
  ])('%s is read as %s', async (value, district) => {
    const { applied, awards, refine } = await accepted({ performance_district: value });
    expect(applied.performance_district).toBe(district);
    expect(awards.perfDistrictCode).toBe(district);
    expect(refine[0]?.['perf_inst.perf_st_cong_dist']).toBe(district);
  });

  it('leaves fellowships out on both routes', async () => {
    const { awards, refine } = await accepted({ performance_district: 'VT00', query: 'biology' });
    expect(awards.transType?.split(',')).toHaveLength(9);
    expect(awards.transType).not.toContain('Fellowship');
    // The counting route can't exclude a type, so fellowships are counted apart to be subtracted.
    expect(refine).toEqual([
      { Keyword: 'biology', 'perf_inst.perf_st_cong_dist': 'VT00' },
      { awd_istr_code: '7', Keyword: 'biology', 'perf_inst.perf_st_cong_dist': 'VT00' },
    ]);
  });

  it('beside another award type asks for that type alone', async () => {
    const { awards, refine } = await accepted({
      award_type: 'Contract',
      performance_district: 'WA07',
    });
    expect(awards.transType).toBe('Contract');
    expect(refine).toEqual([{ awd_istr_code: '5', 'perf_inst.perf_st_cong_dist': 'WA07' }]);
  });

  it.each<[string, Filters]>([
    ['person_last_name', { performance_district: 'VT00', person_last_name: 'Vantongeren' }],
    ['award_type', { award_type: 'Fellowship Award', performance_district: 'VT00' }],
    [
      'award_type',
      {
        award_type: 'FELLOWSHIP AWARD' as Filters['award_type'],
        performance_district: 'VT00',
      },
    ],
  ])('is refused beside %s that could place a fellow', async (other, input) => {
    const { message, reason } = await refused(input);
    expect(reason).toBe('invalid_filter');
    expect(message).toContain(other);
    expect(message).toContain('performance_district');
    expect(nsf.requests).toHaveLength(0);
  });
});

describe('a blank value', () => {
  it.each(['', '   '])('%j leaves every filter unset', async (blank) => {
    const { applied, awards, refine } = await accepted({
      aln: blank,
      award_date_from: blank,
      award_date_to: blank,
      award_type: blank as Filters['award_type'],
      awardee_name: blank,
      awardee_states: [blank, blank],
      awardee_uei: blank,
      directorate: blank,
      division: blank,
      expiration_date_from: blank,
      expiration_date_to: blank,
      performance_district: blank,
      performance_state: blank,
      person_first_name: blank,
      person_last_name: blank,
      program_officer: blank,
      programs: [blank],
      query: blank,
      start_date_from: blank,
      start_date_to: blank,
      status: blank as Filters['status'],
    });
    expect(applied).toEqual({ status: 'any' });
    expect(awards).toEqual({});
    expect(refine).toEqual([{}]);
  });

  it('among the members of a list is dropped', async () => {
    const { awards } = await accepted({
      awardee_states: ['', ' wa ', ' '],
      programs: [' ', ' 1045 '],
    });
    expect(awards).toEqual({ awardeeStateCode: 'WA', ProgRefCode: '1045' });
  });

  it('for query makes title_only a filter without its partner', async () => {
    expect((await refused({ query: ' ', title_only: true })).message).toMatch(/title_only.*query/);
  });
});

describe('the filters as understood', () => {
  it('hold normalized values, resolved codes, the rewritten query, and the defaults', async () => {
    const { applied } = await accepted({
      awardee_states: ['Washington'],
      awardee_uei: ' abcdefghjkl1 ',
      directorate: 'geo',
      division: 'oce',
      performance_state: 'or',
      person_last_name: ' De  La Cruz ',
      programs: ['career', '165000'],
      query: '("coral reef" OR kelp) bleaching',
    });
    expect(applied).toEqual({
      awardee_states: ['WA'],
      awardee_uei: 'ABCDEFGHJKL1',
      directorate: '06000000',
      division: '06040000',
      include_co_pi: true,
      performance_state: 'OR',
      person_last_name: 'De La Cruz',
      programs: [
        { code: '1045', kind: 'initiative', name: 'CAREER-Faculty Erly Career Dev' },
        { code: '165000', kind: 'program' },
      ],
      query: '"coral reef" AND bleaching OR kelp AND bleaching',
      status: 'any',
    });
  });

  it('show that co-investigators were left out', async () => {
    const { applied } = await accepted({ include_co_pi: false, person_last_name: 'Lindqvist' });
    expect(applied.include_co_pi).toBe(false);
  });

  it('say nothing of co-investigators without a name', async () => {
    const { applied, awards } = await accepted({ include_co_pi: true, query: 'coral' });
    expect(applied).not.toHaveProperty('include_co_pi');
    expect(awards).toEqual({ Keyword: 'coral' });
  });

  it('do not show title_only when it is off', async () => {
    const { applied, awards } = await accepted({ query: 'coral', title_only: false });
    expect(applied).not.toHaveProperty('title_only');
    expect(awards).toEqual({ Keyword: 'coral' });
  });
});

describe('a value that cannot be used', () => {
  it.each<[input: string, value: Filters, bad: string]>([
    ['awardee_uei', { awardee_uei: 'ABCDEFGHJK9' }, 'ABCDEFGHJK9'],
    ['awardee_uei', { awardee_uei: 'ABCDEF-HJKL1' }, 'ABCDEF-HJKL1'],
    ['awardee_states', { awardee_states: ['WA', 'ZQ'] }, 'ZQ'],
    ['awardee_states', { awardee_states: ['WA,OR'] }, 'WA,OR'],
    ['performance_state', { performance_state: 'Cascadia' }, 'Cascadia'],
    ['performance_district', { performance_district: '0707' }, '0707'],
    ['performance_district', { performance_district: 'WA' }, 'WA '],
    ['performance_district', { performance_district: 'WA-007' }, 'WA-007'],
    ['performance_district', { performance_district: 'ZQ07' }, 'ZQ07'],
    ['aln', { aln: '93.049' }, '93.049'],
    ['aln', { aln: '47.49' }, '47.49'],
    ['aln', { aln: '47.0490' }, '47.0490'],
    ['award_date_from', { award_date_from: '2023-02-29' }, '2023-02-29'],
    ['award_date_to', { award_date_to: '10/01/2024' }, '10/01/2024'],
    ['start_date_from', { start_date_from: '2024-1-5' }, '2024-1-5'],
    ['start_date_to', { start_date_to: '2024' }, '2024'],
    ['expiration_date_from', { expiration_date_from: '2024-13-01' }, '2024-13-01'],
    ['expiration_date_to', { expiration_date_to: 'zyxtomorrow' }, 'zyxtomorrow'],
    ['awardee_name', { awardee_name: '"--"' }, '--'],
    ['program_officer', { program_officer: '***' }, '***'],
    ['person_last_name', { person_last_name: '?!' }, '?!'],
  ])('for %s is refused by name before any request: %j', async (input, value, bad) => {
    const { message, reason } = await refused(value);
    expect(reason).toBe('invalid_filter');
    expect(message).toMatch(new RegExp(`\\b${input}\\b`));
    expect(message).not.toContain(bad);
    expect(nsf.requests).toHaveLength(0);
  });

  it.each<[string, Filters, accepted: RegExp]>([
    ['awardee_uei', { awardee_uei: 'short' }, /12 letters or digits/],
    ['aln', { aln: '49' }, /47\.\d{3}/],
    ['performance_district', { performance_district: '7' }, /WA07/],
    ['performance_state', { performance_state: 'Cascadia' }, /two-letter/i],
    ['award_date_from', { award_date_from: '1/2/2024' }, /YYYY-MM-DD/],
  ])('for %s says what is accepted', async (_input, value, form) => {
    expect((await refused(value)).message).toMatch(form);
  });

  it.each<[string, string, Filters]>([
    ['person_first_name', 'person_last_name', { person_first_name: 'Avery' }],
    ['title_only', 'query', { title_only: true }],
  ])('%s without %s is refused', async (input, partner, value) => {
    const { message, reason } = await refused(value);
    expect(reason).toBe('invalid_filter');
    expect(message).toMatch(new RegExp(`${input}.*${partner}`));
    expect(nsf.requests).toHaveLength(0);
  });

  it.each<[string, string, Filters]>([
    ['min_obligated', 'max_obligated', { max_obligated: 5, min_obligated: 6 }],
    [
      'award_date_from',
      'award_date_to',
      { award_date_from: '2025-01-01', award_date_to: '2024-12-31' },
    ],
    [
      'start_date_from',
      'start_date_to',
      { start_date_from: '2025-01-01', start_date_to: '2024-12-31' },
    ],
    [
      'expiration_date_from',
      'expiration_date_to',
      { expiration_date_from: '2025-01-01', expiration_date_to: '2024-12-31' },
    ],
  ])('%s past %s is refused', async (low, high, value) => {
    const { message, reason } = await refused(value);
    expect(reason).toBe('invalid_filter');
    expect(message).toContain(low);
    expect(message).toContain(high);
    expect(nsf.requests).toHaveLength(0);
  });

  it.each([-1, 1.5, '500'])('%j is not an amount', (amount) => {
    for (const input of ['min_obligated', 'max_obligated'])
      expect(Input.safeParse({ [input]: amount }).success).toBe(false);
  });

  it('for query is refused as a query, with the text to send instead', async () => {
    const { message, options, reason } = await refused({ query: 'climate OR ocean NOT policy' });
    expect(reason).toBe('unsupported_query');
    expect(message).toBe(
      'NOT policy applies only to ocean here. To exclude it from every match, write (climate OR ocean) NOT policy.',
    );
    expect(options?.literals).toEqual(['(climate OR ocean) NOT policy']);
    expect(nsf.requests).toHaveLength(0);
  });
});

const TEXT_INPUTS = [
  'person_last_name',
  'program_officer',
  'awardee_name',
  'awardee_uei',
  'performance_state',
  'performance_district',
  'aln',
  'award_date_from',
  'award_date_to',
  'start_date_from',
  'start_date_to',
  'expiration_date_from',
  'expiration_date_to',
];

describe('a value that is too long', () => {
  /** Words, and at the end an address, which a search of the text would find. */
  const longText = (length: number) => `${'zyxreef '.repeat(length)}zyxreef@example.edu`;

  it.each([...TEXT_INPUTS, 'person_first_name', 'directorate', 'division'])(
    'in %s is refused for its length, before anything else',
    async (name) => {
      const partner = name === 'person_first_name' ? { person_last_name: 'Lindqvist' } : {};
      expect(await refused({ [name]: longText(300), ...partner })).toEqual({
        message: `${name} is longer than 300 characters. Shorten it.`,
        ok: false,
        reason: 'invalid_filter',
      });
      expect(nsf.requests).toHaveLength(0);
    },
  );

  it.each(['awardee_states', 'programs'])('in %s is named by its place', async (name) => {
    expect(await refused({ [name]: ['WA', longText(300)] })).toEqual({
      message: `Entry 2 of ${name} is longer than 300 characters. Shorten it.`,
      ok: false,
      reason: 'invalid_filter',
    });
    expect(nsf.requests).toHaveLength(0);
  });

  it('in query is refused as a query', async () => {
    expect(await refused({ query: longText(1_500) })).toEqual({
      message: 'query is longer than 1,500 characters. Shorten it.',
      ok: false,
      reason: 'unsupported_query',
    });
    expect(nsf.requests).toHaveLength(0);
  });

  it.each(['awardee_states', 'programs'])('is a list in %s of more than 100', async (name) => {
    const value = name === 'programs' ? 'CAREER' : 'WA';
    expect(await refused({ [name]: Array.from({ length: 101 }, () => value) })).toEqual({
      message: `${name} has more than 100 entries. Send 100 or fewer.`,
      ok: false,
      reason: 'invalid_filter',
    });
    expect(nsf.requests).toHaveLength(0);
  });

  it('is not one of 300 characters, a query of 1,500, or a list of 100', async () => {
    const awardee_name = 'a'.repeat(300);
    const query = 'b'.repeat(1_500);
    const { applied } = await accepted({
      awardee_name: ` ${awardee_name} `,
      awardee_states: Array.from({ length: 100 }, () => 'WA'),
      programs: Array.from({ length: 100 }, () => 'CAREER'),
      query,
    });
    expect(applied).toMatchObject({ awardee_name, awardee_states: ['WA'], query });
  });
});

describe('a contact detail', () => {
  const EMAIL = 'zyxreef@example.edu';
  const PHONE = '206-555-0111';

  async function expectRefusal(input: Filters, name: string, wanted = 'invalid_filter') {
    const { message, reason, ...rest } = await refused(input);
    expect(reason).toBe(wanted);
    expect(message).toContain(name);
    expect(JSON.stringify([message, rest])).not.toMatch(/zyxreef|555/);
  }

  it.each([
    EMAIL,
    PHONE,
    `Reef ${EMAIL} lab`,
    'zyxreef [at] example.edu',
    'zyxreef%40example.edu',
    '(206) 555-0111',
    '+44 20 7946 0555',
    'zyxreef AT example DOT edu',
    'zyxreef\uFF20example.edu',
    '206/555-0111',
    '206 - 555 - 0111',
  ])('in query is refused before any request: %s', async (query) => {
    await expectRefusal({ query }, 'query', 'unsupported_query');
    expect(nsf.requests).toHaveLength(0);
  });

  it.each(TEXT_INPUTS)('in %s is refused before any request', async (name) => {
    for (const value of [EMAIL, PHONE]) await expectRefusal({ [name]: value }, name);
    expect(nsf.requests).toHaveLength(0);
  });

  it('in a first name is refused before any request', async () => {
    for (const person_first_name of [EMAIL, PHONE])
      await expectRefusal(
        { person_first_name, person_last_name: 'Lindqvist' },
        'person_first_name',
      );
    expect(nsf.requests).toHaveLength(0);
  });

  it('in a list is refused before any request, by the place of the entry', async () => {
    for (const value of [EMAIL, PHONE]) {
      await expectRefusal({ awardee_states: ['WA', value] }, 'awardee_states');
      await expectRefusal({ programs: ['CAREER', '', value] }, 'Entry 3 of programs');
    }
    expect(nsf.requests).toHaveLength(0);
  });

  it.each(['directorate', 'division'])('in %s is refused and not repeated', async (name) => {
    for (const value of [EMAIL, PHONE]) await expectRefusal({ [name]: value }, name);
    expect(JSON.stringify(nsf.requests.map(({ url }) => url))).not.toMatch(/zyxreef|555/);
  });

  it.each(['directorate', 'division'])('in %s is refused before any request', async (name) => {
    await expectRefusal({ [name]: EMAIL }, name);
    expect(nsf.requests).toHaveLength(0);
  });
});

describe('organizations', () => {
  it.each<[string, Filters, Record<string, string>, notice?: RegExp]>([
    ['a code as sent', { division: '03210000' }, { org_code_div: '03210000' }],
    [
      "a code NSF's list lacks",
      { directorate: '99000000' },
      { org_code_dir: '99000000' },
      /list does not have 99000000/,
    ],
    [
      'an abbreviation with an old and a 2026 code',
      { division: 'ast' },
      { org_code_div: '03230000' },
      /^AST names two divisions\. This used 03230000, .* under 03020000/,
    ],
    [
      'a division from before 2026',
      { division: 'DMS' },
      { org_code_div: '03040000' },
      /^Awards still running at the 2026 reorganization moved from 03040000 to one of /,
    ],
    [
      'a directorate with one of its divisions',
      { directorate: 'GEO', division: 'OCE' },
      { org_code_dir: '06000000', org_code_div: '06040000' },
      /moved from 06040000 to GCP 06200000; repeat the call with the new code for those\.$/,
    ],
  ])('%s', async (_title, input, sent, notice) => {
    const { awards, notices, refine } = await accepted(input);
    expect(awards).toEqual(sent);
    expect(refine).toEqual([sent]);
    if (notice) expect(notices).toEqual([expect.stringMatching(notice)]);
    else expect(notices).toEqual([]);
  });

  it.each<[string, Filters, RegExp]>([
    ['one with several codes', { division: 'OPP' }, /01020000.*01150000.*06090000/],
    ['a directorate sent as division', { division: 'MPS' }, /division.*directorate/],
    ['a division sent as directorate', { directorate: '03210000' }, /directorate.*division/],
    ['an unknown one', { directorate: 'zyxq' }, /directorate.*8-digit code/],
  ])('%s is refused before any award is asked for', async (_title, input, message) => {
    expect(await refused(input)).toMatchObject({
      message: expect.stringMatching(message),
      reason: 'invalid_filter',
    });
    expect(queriesTo(nsf, AWARDS)).toEqual([]);
    expect(queriesTo(nsf, REFINE)).toEqual([]);
  });

  it('are not asked for when another filter is already refused', async () => {
    await refused({ aln: '1', directorate: 'MPS' });
    expect(nsf.requests).toHaveLength(0);
  });

  it("use NSF's live list", async () => {
    organizationList = () => Response.json({ '03770000': 'NEW - New Section' });
    const { awards, notices } = await accepted({ division: 'new' });
    expect(awards).toEqual({ org_code_div: '03770000' });
    expect(notices).toEqual([]);
  });
});

describe('programs', () => {
  const BOTH_KINDS =
    'programs holds a program and an initiative, so each award matches one of each; send them in separate calls to match either.';

  it('of both kinds together get a notice, and of one kind none', async () => {
    expect((await accepted({ programs: ['LTER', 'CAREER'] })).notices).toEqual([BOTH_KINDS]);
  });

  it.each([[['LTER', '127100']], [['CAREER', '9150']]])(
    '%j of one kind get no notice',
    async (programs) => {
      expect((await accepted({ programs })).notices).toEqual([]);
    },
  );

  it('found by name are sent to both routes and shown with their name', async () => {
    nsfFindsPrograms(nsf, 'Biological Oceanography', [['165000', 'BIOLOGICAL OCEANOGRAPHY']]);
    const { applied, awards, refine } = await accepted({ programs: ['Biological Oceanography'] });
    const sent = { BooleanElement: 'Any', ProgEleCode: '165000' };
    expect(awards).toEqual(sent);
    expect(refine).toEqual([sent]);
    expect(applied.programs).toEqual([
      { code: '165000', kind: 'program', name: 'BIOLOGICAL OCEANOGRAPHY' },
    ]);
  });

  it('that fit nothing are refused, named by place', async () => {
    nsfFindsPrograms(nsf, 'zyxprogram', []);
    const { message, reason } = await refused({ programs: ['', 'CAREER', 'zyxprogram'] });
    expect(reason).toBe('unknown_program');
    expect(message).toContain('Entry 3 of programs');
    expect(message).not.toContain('zyxprogram');
  });
});
