/**
 * @fileoverview Tests for the award filters: what each one becomes on NSF's two routes, and which
 * values are refused before NSF is asked.
 * @module tests/services/nsf/award-filters.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AppliedFiltersSchema,
  awardFilterShape,
  normalizeFilters,
} from '@/services/nsf/award-filters.js';
import { isOneWord } from '@/services/nsf/filter-parameters.js';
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
    ['query with small digits', { query: 'CO₂' }, same({ Keyword: 'CO2' })],
    [
      'title_only with small digits',
      { query: 'H₂O₂', title_only: true },
      same({ AwardTitleOnly: 'true', Keyword: 'H2O2' }),
    ],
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
      'awardee_parent_uei',
      { awardee_parent_uei: ' "abcdefghjkl2" ' },
      [{ parentUeiNumber: 'ABCDEFGHJKL2' }, { 'inst.org_prnt_uei_num': 'ABCDEFGHJKL2' }],
    ],
    [
      'awardee_states',
      { awardee_states: ['WA', 'or', 'New Mexico', 'puerto rico', 'wa'] },
      [{ awardeeStateCode: 'WA,OR,NM,PR,RQ' }, { 'inst.st_code': 'WA,OR,NM,PR,RQ' }],
    ],
    [
      'awardee_states of each territory with a second code, once',
      { awardee_states: ['GU', 'Guam', 'as', 'MP', 'Virgin Islands', 'WA'] },
      [
        { awardeeStateCode: 'GU,GQ,AS,AQ,MP,CQ,VI,VQ,WA' },
        { 'inst.st_code': 'GU,GQ,AS,AQ,MP,CQ,VI,VQ,WA' },
      ],
    ],
    [
      'performance_state of a territory',
      { performance_state: 'American Samoa' },
      [{ perfStateCode: 'AS,AQ' }, { 'perf_inst.perf_st_code': 'AS,AQ' }],
    ],
    [
      'awardee_country',
      { awardee_country: 'United Kingdom' },
      [{ awardeeCountryCode: 'UK' }, { 'inst.ctry_code': 'UK' }],
    ],
    [
      'awardee_country with several codes',
      { awardee_country: 'Germany' },
      [{ awardeeCountryCode: 'GM,GE,BZ' }, { 'inst.ctry_code': 'GM,GE,BZ' }],
    ],
    [
      'performance_state',
      { performance_state: 'district of columbia' },
      [{ perfStateCode: 'DC' }, { 'perf_inst.perf_st_code': 'DC' }],
    ],
    [
      'performance_country',
      { performance_country: 'United Kingdom' },
      [{ perfCountryCode: 'UK' }, { 'perf_inst.perf_ctry_code': 'UK' }],
    ],
    [
      'performance_country with several codes',
      { performance_country: 'Germany' },
      [{ perfCountryCode: 'GM,GE,BZ' }, { 'perf_inst.perf_ctry_code': 'GM,GE,BZ' }],
    ],
    [
      'performance_site',
      { performance_site: 'Oak Ridge National Laboratory' },
      [
        { perfLocation: '"Oak Ridge National Laboratory"' },
        { 'perf_inst.perf_inst_name': '"Oak Ridge National Laboratory"' },
      ],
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
    // NSF matches part of a name: 1,208 awards for `Contract`, of which 137 are of that type.
  ])('award_type %s, as code %s, since a name finds other types too', async (name, code) => {
    const sent = await accepted({
      award_type: name.toLowerCase() as Filters['award_type'],
    });
    expect(sent.applied.award_type).toBe(name);
    expect(sent.awards).toEqual({ awd_istr_code: code });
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
      awardee_parent_uei: 'ABCDEFGHJKL2',
      directorate: 'GEO',
      division: 'OCE',
      expiration_date_from: '2025-01-01',
      expiration_date_to: '2030-12-31',
      include_co_pi: true,
      max_obligated: 900_000,
      min_obligated: 1_000,
      performance_country: 'United Kingdom',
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
      awd_istr_code: '0',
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
      perfCountryCode: 'UK',
      perfStateCode: 'WA',
      poName: '"Morgan Tellier"',
      ueiNumber: 'ABCDEFGHJKL1',
      parentUeiNumber: 'ABCDEFGHJKL2',
    });
    expect(sent.refine).toEqual([
      {
        ...shared,
        cfda_num: '47.050',
        'inst.org_uei_num': 'ABCDEFGHJKL1',
        'inst.org_prnt_uei_num': 'ABCDEFGHJKL2',
        'inst.st_code': 'WA,OR',
        organization: '"Northfield State University"',
        'perf_inst.perf_ctry_code': 'UK',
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
    // NSF has no site and no type for those awards, so no other date would find them.
    [{ award_date_to: '1980-12-31', performance_country: 'United Kingdom' }],
    [{ award_date_to: '1980-12-31', performance_site: 'Riverbend Institute' }],
    [{ award_date_to: '1980-12-31', award_type: 'Standard Grant' }],
    [{ award_date_to: '1980-12-31', awardee_parent_uei: 'ABCDEFGHJKL2' }],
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

describe('a notice about an awardee_name that is a short form', () => {
  const matchNoticesFor = async (awardee_name: string) => {
    const { result } = await normalize({ awardee_name });
    return result.ok && result.filters.matchNotices;
  };
  it.each([
    'MIT',
    'mit',
    'M.I.T.',
    '"MIT"',
    'UCLA',
    'TERC',
    'UC Berkeley',
    'uc berkeley',
    'UT Austin',
    'UW-Madison',
  ])('waits for a match of %s', async (name) => {
    expect(await matchNoticesFor(name)).toEqual([
      'awardee_name looks like a short form, which can match other organizations, so check which awardees it found. If they are wrong, send the full name NSF records, such as Massachusetts Institute of Technology for MIT.',
    ]);
  });
  it.each([
    'Massachusetts Institute of Technology',
    'University of California-Berkeley',
    'UNIVERSITY OF WASHINGTON',
    'Cornell',
    'Duke University',
    'Yale',
    'Utah State University',
    'Union College',
    'SRI International',
  ])('is not kept for %s', async (name) => {
    expect(await matchNoticesFor(name)).toEqual([]);
  });
});

describe('performance_site', () => {
  const noticesFor = async (input: Filters) => (await accepted(input)).notices;

  it.each([
    ['“Oak Ridge” National  Laboratory', 'Oak Ridge National Laboratory'],
    ['Universidad de Málaga', 'Universidad de Malaga'],
    ['Queen’s University', "Queen's University"],
    ['Ｏak Ridge', 'Oak Ridge'],
  ])('%s is asked for as %s on both routes', async (typed, sent) => {
    const { applied, awards, refine } = await accepted({ performance_site: typed });
    expect(applied).toEqual({ performance_site: sent, status: 'any' });
    expect(awards).toEqual({ perfLocation: `"${sent}"` });
    expect(refine).toEqual([{ 'perf_inst.perf_inst_name': `"${sent}"` }]);
  });

  it('stands beside a state, a person, and an awardee', async () => {
    const { awards } = await accepted({
      awardee_name: 'Northfield State University',
      performance_site: 'Riverbend Institute',
      performance_state: 'VT',
      person_last_name: 'Vantongeren',
    });
    expect(awards).toEqual({
      awardeeName: '"Northfield State University"',
      IncludeCoPI: 'true',
      perfLocation: '"Riverbend Institute"',
      perfStateCode: 'VT',
      'pi.pi_last_name': '"Vantongeren"',
    });
  });

  it.each<[Filters['award_type']]>([
    ['Fellowship Award'],
    ['fellowship award' as Filters['award_type']],
  ])('beside %s says how many fellows have one', async (award_type) => {
    expect(await noticesFor({ award_type, performance_site: 'Riverbend Institute' })).toEqual([
      'NSF gives a host institution for about nine in ten fellows who started in 2012 or later and almost none before, so earlier fellows are missing here.',
    ]);
  });
  it.each<[Filters]>([
    [{ performance_site: 'Riverbend Institute' }],
    [{ award_type: 'Standard Grant', performance_site: 'Riverbend Institute' }],
    [{ award_type: 'Fellowship Award' }],
    [{ award_type: 'Fellowship Award', performance_state: 'VT' }],
  ])('says nothing of fellows for %j', async (input) => {
    expect(await noticesFor(input)).toEqual([]);
  });

  it.each(['UC Berkeley', 'MIT', 'ORNL', 'uc davis'])(
    'waits for a match of the short form %s',
    async (performance_site) => {
      const { result } = await normalize({ performance_site });
      expect(result.ok && result.filters.matchNotices).toEqual([
        'performance_site looks like a short form, which can match other institutions and miss the one you mean, so check which sites it found. If they are wrong or few, send the full name NSF records, such as University of California-Berkeley for UC Berkeley.',
      ]);
    },
  );
  it('keeps no such notice for a full name', async () => {
    const { result } = await normalize({ performance_site: 'University of California-Berkeley' });
    expect(result.ok && result.filters.matchNotices).toEqual([]);
  });

  it.each([
    ['The University of Texas at Austin', 'University of Texas at Austin'],
    ['the ohio state university', 'ohio state university'],
    ['THE UNIVERSITY OF CHICAGO', 'UNIVERSITY OF CHICAGO'],
    ['The Scripps Research Institute', 'Scripps Research Institute'],
    ['The New School', 'New School'],
    ['The College of New Jersey', 'The College of New Jersey'],
    ['the college of new jersey', 'the college of new jersey'],
    ['The', 'The'],
    ['the ', 'the'],
    ['The --', 'The --'],
  ])('handles leading The in performance_site: %s -> %s', async (typed, sent) => {
    const { applied, awards, notices, refine } = await accepted({ performance_site: typed });
    expect(applied.performance_site).toBe(sent);
    expect(awards.perfLocation).toBe(`"${sent}"`);
    expect(refine[0]?.['perf_inst.perf_inst_name']).toBe(`"${sent}"`);
    expect(notices).toEqual([]);
  });

  it.each([
    ['Pennsylvania State University', 'Pennsylvania State University', 'Pennsylvania State Univ'],
    [
      'The Pennsylvania State University',
      'Pennsylvania State University',
      'Pennsylvania State Univ',
    ],
    [
      'University of Colorado Boulder',
      'University of Colorado Boulder',
      'University of Colorado at Boulder',
    ],
    [
      'University of Illinois Urbana-Champaign',
      'University of Illinois Urbana-Champaign',
      'University of Illinois at Urbana-Champaign',
    ],
    [
      'University of Illinois Urbana\u2013Champaign',
      'University of Illinois Urbana-Champaign',
      'University of Illinois at Urbana-Champaign',
    ],
    [
      'Rochester Institute of Technology',
      'Rochester Institute of Technology',
      'Rochester Institute of Tech',
    ],
    ['Stony Brook University', 'Stony Brook University', 'SUNY at Stony Brook'],
    ['stony brook university', 'stony brook university', 'SUNY at Stony Brook'],
    [
      'Georgia Institute of Technology',
      'Georgia Institute of Technology',
      'Georgia Tech Research Corporation',
    ],
    ['Purdue University West Lafayette', 'Purdue University West Lafayette', 'Purdue University'],
    [
      'University of Washington Seattle',
      'University of Washington Seattle',
      'University of Washington',
    ],
    ['Virginia Tech', 'Virginia Tech', 'Virginia Polytechnic Institute and State University'],
    ['University at Buffalo', 'University at Buffalo', 'SUNY at Buffalo'],
    [
      'University of Illinois Chicago',
      'University of Illinois Chicago',
      'University of Illinois at Chicago',
    ],
    ['University at Albany', 'University at Albany', 'SUNY at Albany'],
    ['City College of New York', 'City College of New York', 'CUNY City College'],
    ['The City College of New York', 'City College of New York', 'CUNY City College'],
    ['Binghamton University', 'Binghamton University', 'SUNY at Binghamton'],
    [
      'American Museum of Natural History',
      'American Museum of Natural History',
      'American Museum Natural History',
    ],
    [
      'The American Museum of Natural History',
      'American Museum of Natural History',
      'American Museum Natural History',
    ],
    [
      'University Corporation for Atmospheric Research',
      'University Corporation for Atmospheric Research',
      'University Corporation For Atmospheric Res',
    ],
    ['St. Louis University', 'St. Louis University', 'Saint Louis University'],
    [
      'North Carolina A&T State University',
      'North Carolina A&T State University',
      'North Carolina Agricultural & Technical State University',
    ],
    [
      'University of Colorado Denver',
      'University of Colorado Denver',
      'University of Colorado at Denver',
    ],
    ['CUNY Graduate Center', 'CUNY Graduate Center', 'CUNY Graduate School University Center'],
    [
      'Florida A&M University',
      'Florida A&M University',
      'Florida Agricultural and Mechanical University',
    ],
    ['virginia tech', 'virginia tech', 'Virginia Polytechnic Institute and State University'],
  ])(
    'keeps %s as %s on performance_site and names NSF alternate %s',
    async (typed, sent, alternate) => {
      const { applied, awards, notices, refine } = await accepted({ performance_site: typed });
      expect(applied.performance_site).toBe(sent);
      expect(awards.perfLocation).toBe(`"${sent}"`);
      expect(refine[0]?.['perf_inst.perf_inst_name']).toBe(`"${sent}"`);
      expect(notices).toEqual([
        `NSF also records this institution as ${alternate}; repeat the call with that name as performance_site to check.`,
      ]);
    },
  );

  it('gives no alternate-name notice for a longer performance_site containing an alias', async () => {
    const name = 'Pennsylvania State University at Erie-Behrend College';
    const { applied, notices } = await accepted({ performance_site: name });
    expect(applied.performance_site).toBe(name);
    expect(notices).toEqual([]);
  });
});

describe('official institution names on awardee_name', () => {
  it.each([
    ['The University of Texas at Austin', 'University of Texas at Austin'],
    ['the ohio state university', 'ohio state university'],
    ['THE UNIVERSITY OF TEXAS AT AUSTIN', 'UNIVERSITY OF TEXAS AT AUSTIN'],
    ['The Scripps Research Institute', 'Scripps Research Institute'],
    ['The New School', 'New School'],
    ['The College of New Jersey', 'The College of New Jersey'],
    ['the college of new jersey', 'the college of new jersey'],
    ['The', 'The'],
    ['the ', 'the'],
    ['"The"', 'The'],
    ['The --', 'The --'],
  ])('handles leading The: %s -> %s', async (typed, sent) => {
    const { applied, awards, notices, refine } = await accepted({ awardee_name: typed });
    expect(applied.awardee_name).toBe(sent);
    expect(awards.awardeeName).toBe(`"${sent}"`);
    expect(refine[0]?.organization).toBe(`"${sent}"`);
    expect(notices).toEqual([]);
  });

  it.each([
    ['Pennsylvania State University', 'Pennsylvania State Univ'],
    ['The Pennsylvania State University', 'Pennsylvania State Univ'],
    ['the pennsylvania state university', 'Pennsylvania State Univ'],
    ['University of Colorado Boulder', 'University of Colorado at Boulder'],
    ['University of Illinois Urbana-Champaign', 'University of Illinois at Urbana-Champaign'],
    ['University of Illinois Urbana\u2013Champaign', 'University of Illinois at Urbana-Champaign'],
    [
      'The University of Illinois Urbana\u2014Champaign',
      'University of Illinois at Urbana-Champaign',
    ],
    ['Rochester Institute of Technology', 'Rochester Institute of Tech'],
    ['Stony Brook University', 'SUNY at Stony Brook'],
    ['Georgia Institute of Technology', 'Georgia Tech Research Corporation'],
    ['Purdue University West Lafayette', 'Purdue University'],
    ['University of Washington Seattle', 'University of Washington'],
    ['University at Buffalo', 'SUNY at Buffalo'],
    ['university at buffalo', 'SUNY at Buffalo'],
    ['University of Illinois Chicago', 'University of Illinois at Chicago'],
    ['University at Albany', 'SUNY at Albany'],
    ['City College of New York', 'CUNY City College'],
    ['The City College of New York', 'CUNY City College'],
    ['the city college of new york', 'CUNY City College'],
    ['Binghamton University', 'SUNY at Binghamton'],
    ['American Museum of Natural History', 'American Museum Natural History'],
    ['The American Museum of Natural History', 'American Museum Natural History'],
    [
      'University Corporation for Atmospheric Research',
      'University Corporation For Atmospheric Res',
    ],
    ['St. Louis University', 'Saint Louis University'],
    ['University of Colorado Denver', 'University of Colorado at Denver'],
    ['CUNY Graduate Center', 'CUNY Graduate School University Center'],
  ])('maps %s to %s on both routes', async (typed, sent) => {
    const { applied, awards, notices, refine } = await accepted({ awardee_name: typed });
    expect(applied.awardee_name).toBe(sent);
    expect(awards.awardeeName).toBe(`"${sent}"`);
    expect(refine[0]?.organization).toBe(`"${sent}"`);
    expect(notices).toEqual([]);
  });

  it.each([
    ['Virginia Tech', 'Virginia Polytechnic Institute and State University'],
    ['virginia tech', 'Virginia Polytechnic Institute and State University'],
    [
      'North Carolina A&T State University',
      'North Carolina Agricultural & Technical State University',
    ],
    [
      'north carolina a&t state university',
      'North Carolina Agricultural & Technical State University',
    ],
    ['Florida A&M University', 'Florida Agricultural and Mechanical University'],
    ['FLORIDA A&M UNIVERSITY', 'Florida Agricultural and Mechanical University'],
  ])('maps %s to %s on both routes with the &/and notice', async (typed, sent) => {
    const { applied, awards, notices, refine } = await accepted({ awardee_name: typed });
    expect(applied.awardee_name).toBe(sent);
    expect(awards.awardeeName).toBe(`"${sent}"`);
    expect(refine[0]?.organization).toBe(`"${sent}"`);
    expect(notices).toEqual([
      'NSF records some names with & and others with and; repeat the call with the other form for the rest.',
    ]);
  });

  it.each([
    [
      'Pennsylvania State University at Erie-Behrend College',
      'Pennsylvania State University at Erie-Behrend College',
    ],
    [
      'The Pennsylvania State University at Erie-Behrend College',
      'Pennsylvania State University at Erie-Behrend College',
    ],
    ['Georgia Institute of Technology Foundation', 'Georgia Institute of Technology Foundation'],
    ['University of Washington Bothell', 'University of Washington Bothell'],
    ['Virginia Tech Applied Research Corporation', 'Virginia Tech Applied Research Corporation'],
    ['University at Buffalo Foundation', 'University at Buffalo Foundation'],
    ['Washington University in St. Louis', 'Washington University in St. Louis'],
    ['Texas A&M University-College Station', 'Texas A&M University-College Station'],
    ['University of Hawaii at Manoa', 'University of Hawaii at Manoa'],
    ['Columbia University in the City of New York', 'Columbia University in the City of New York'],
  ])('leaves longer or excluded institution name unaliased: %s -> %s', async (typed, sent) => {
    const { applied, awards, notices, refine } = await accepted({ awardee_name: typed });
    expect(applied.awardee_name).toBe(sent);
    expect(awards.awardeeName).toBe(`"${sent}"`);
    expect(refine[0]?.organization).toBe(`"${sent}"`);
    expect(notices).toEqual([]);
  });

  it('suggests trying the campus or city word alone in noMatchHints', async () => {
    const awardee = await normalize({ awardee_name: 'University of Colorado Denver' });
    expect(awardee.result.ok && awardee.result.filters.noMatchHints).toEqual([
      'awardee_name must be part of the name NSF records, such as Massachusetts Institute of Technology for MIT. Try the campus or city word alone (Boulder, Urbana-Champaign, Stony Brook); some universities are recorded as their foundation.',
    ]);
    const site = await normalize({ performance_site: 'University of Colorado Denver' });
    expect(site.result.ok && site.result.filters.noMatchHints).toEqual([
      'performance_site must be part of the institution name NSF records, such as University of California-Berkeley for UC Berkeley, or try the campus or city word alone (Boulder, Urbana-Champaign, Stony Brook).',
    ]);
  });
});

describe('program_officer', () => {
  const OFFICER_HINT =
    'NSF often records a program officer with a middle initial or a short first name; try the last name alone.';

  it.each([
    ['Smyth, Robyn', 'Robyn Smyth'],
    ['Adams, Manda S.', 'Manda S. Adams'],
    ['Smyth,Robyn', 'Robyn Smyth'],
    ['Smyth ,  Robyn', 'Robyn Smyth'],
    ['"Smyth, Robyn"', 'Robyn Smyth'],
    ['Smith, V.', 'V. Smith'],
    ['Smith\u2013Doerr, Ana', 'Ana Smith-Doerr'],
  ])('flips %s to %s on both routes', async (typed, sent) => {
    const { applied, awards, notices, refine } = await accepted({ program_officer: typed });
    expect(applied.program_officer).toBe(sent);
    expect(awards.poName).toBe(`"${sent}"`);
    expect(refine[0]?.sign_blck_name).toBe(`"${sent}"`);
    expect(notices).toEqual([]);
  });

  it("flips O’Hara, Ana to Ana O'Hara with the apostrophe one-spelling notice", async () => {
    const { applied, awards, notices, refine } = await accepted({
      program_officer: 'O’Hara, Ana',
    });
    expect(applied.program_officer).toBe("Ana O'Hara");
    expect(awards.poName).toBe('"Ana O\'Hara"');
    expect(refine[0]?.sign_blck_name).toBe('"Ana O\'Hara"');
    expect(notices).toEqual([
      'program_officer was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ]);
  });

  it.each(['Eric C. Itsweire', 'William J. Wiseman, Jr.', 'Adams, Manda S.'])(
    'emits no period notice for program_officer %s',
    async (program_officer) => {
      expect((await accepted({ program_officer })).notices).toEqual([]);
    },
  );

  it('preserves accents and one-spelling notice when flipping Last, First', async () => {
    const { applied, awards, notices, refine } = await accepted({
      program_officer: 'García, José',
    });
    expect(applied.program_officer).toBe('José García');
    expect(awards.poName).toBe('"José García"');
    expect(refine[0]?.sign_blck_name).toBe('"José García"');
    expect(notices).toEqual([
      'program_officer was searched only as typed, because NSF takes one spelling here. It records most names without accents, so repeat the call without them.',
    ]);
  });

  it.each([
    'William J. Wiseman, Jr.',
    'William J. Wiseman, Jr',
    'William J. Wiseman, jr.',
    'Jane Doe, Sr.',
    'Jane Doe, Sr',
    'John Smith, II',
    'John Smith, III',
    'John Smith, IV',
    'John Smith, V',
    'John Smith, iv',
    'Wiseman, William J., Jr.',
    'Smyth,',
    ', Robyn',
    'Robyn Smyth',
    'Kennan',
  ])('leaves %s unchanged', async (typed) => {
    const { applied, awards, refine } = await accepted({ program_officer: typed });
    expect(applied.program_officer).toBe(typed);
    expect(awards.poName).toBe(`"${typed}"`);
    expect(refine[0]?.sign_blck_name).toBe(`"${typed}"`);
  });

  it.each(['Manda Adams', 'Adams, Manda', 'William J. Wiseman, Jr.'])(
    'emits a noMatchHint for multi-word %s',
    async (program_officer) => {
      const { result } = await normalize({ program_officer });
      expect(result.ok && result.filters.noMatchHints).toEqual([OFFICER_HINT]);
    },
  );

  it.each(['Kennan', 'Smyth,'])(
    'emits no noMatchHint for single-word %s',
    async (program_officer) => {
      const { result } = await normalize({ program_officer });
      expect(result.ok && result.filters.noMatchHints).toEqual([]);
    },
  );

  it('describes last-name-only matching and Last, First normalization on the input schema', () => {
    const description = awardFilterShape.program_officer.description ?? '';
    expect(description).toMatch(/last name alone/i);
    expect(description).toMatch(/several officers/i);
    expect(description).toMatch(/Last, First/);
  });
});

describe('awardee_country', () => {
  const NONE_ON_FILE =
    'NSF gives no country for about 111,800 awards, nearly all from before 1976, so older ones can be missing here.';
  const NONE_ON_FILE_US =
    'NSF gives no country for about 111,800 awards, nearly all from before 1976, so this misses them. Most have a state; choose those by awardee_states without awardee_country.';
  const noticesFor = async (input: Filters) => (await accepted(input)).notices;

  it.each([
    ['United Kingdom', 'United Kingdom', 'UK'],
    ['united  kingdom', 'United Kingdom', 'UK'],
    ['UK', 'United Kingdom', 'UK'],
    ['uk', 'United Kingdom', 'UK'],
    ['Great Britain', 'United Kingdom', 'UK'],
    ['"Great Britain"', 'United Kingdom', 'UK'],
    ['DE', 'Germany', 'GM,GE,BZ'],
    ['JP', 'Japan', 'JA'],
    ['DK', 'Denmark', 'DA'],
    ['FR', 'France', 'FR'],
    ['CA', 'Canada', 'CA'],
    ['JA', 'Japan', 'JA'],
    ['SW', 'Sweden', 'SW'],
    ['Ivory Coast', "Côte d'Ivoire", 'IV'],
    ['cote d’ivoire', "Côte d'Ivoire", 'IV'],
    ['ｇｅｒｍａｎｙ', 'Germany', 'GM,GE,BZ'],
    ['U.S.A.', 'United States', 'US'],
    ['Micronesia', 'Micronesia', 'FM'],
    ['Gabon', 'Gabon', 'GB'],
  ])('%s is %s, and goes out as %s', async (typed, name, codes) => {
    const { applied, awards, refine } = await accepted({
      awardee_country: typed,
      start_date_from: '2000-01-01',
    });
    expect(applied.awardee_country).toBe(name);
    expect(awards.awardeeCountryCode).toBe(codes);
    expect(refine[0]?.['inst.ctry_code']).toBe(codes);
  });

  it.each([
    ['AU', 'Austria', 'Australia'],
    ['au', 'Austria', 'Australia'],
    ['GB', 'Gabon', 'United Kingdom'],
    ['CH', 'China', 'Switzerland'],
    ['CN', 'Comoros', 'China'],
    ['ES', 'El Salvador', 'Spain'],
    ['KR', 'Kiribati', 'South Korea'],
    ['SE', 'Seychelles', 'Sweden'],
    ['ZA', 'Zambia', 'South Africa'],
    ['BD', 'Bermuda', 'Bangladesh'],
    ['GM', 'Germany', 'Gambia'],
    ['GQ', 'Guam', 'Equatorial Guinea'],
  ])('%s is refused, as %s and %s', async (awardee_country, here, elsewhere) => {
    expect(await refused({ awardee_country })).toEqual({
      message: `awardee_country is a code for ${here} in NSF's list and for ${elsewhere} in ISO 3166. Send the name of the country you mean.`,
      ok: false,
      reason: 'invalid_filter',
    });
    expect(nsf.requests).toHaveLength(0);
  });

  it.each(['Puerto Rico', 'Guam', 'RQ', 'PR', 'U.S. Virgin Islands'])(
    '%s is refused, since NSF has it as a state',
    async (awardee_country) => {
      expect(await refused({ awardee_country })).toEqual({
        message:
          'NSF files US territories as states, so send one in awardee_states, not in awardee_country.',
        ok: false,
        reason: 'invalid_filter',
      });
      expect(nsf.requests).toHaveLength(0);
    },
  );

  it.each(['England', 'Atlantis', 'XU', 'UR', 'Q', 'France, Germany', '__proto__'])(
    '%s is refused, and not repeated',
    async (awardee_country) => {
      expect(await refused({ awardee_country })).toEqual({
        message:
          "awardee_country fits no single country in NSF's list. Send its full name in English, such as United Kingdom or Congo (Kinshasa).",
        ok: false,
        reason: 'invalid_filter',
      });
      expect(nsf.requests).toHaveLength(0);
    },
  );

  it('is the same filter by name and by code', async () => {
    const [byName, byCode] = [
      await normalize({ awardee_country: 'Germany' }),
      await normalize({ awardee_country: 'de' }),
    ].map(({ result }) => result.ok && result.filters.parameters);
    expect(byName).toBeTruthy();
    expect(byCode).toEqual(byName);
  });

  it('beside a district keeps people out of it', async () => {
    const { awards } = await accepted({ awardee_country: 'us', performance_district: 'WY00' });
    expect(awards).toEqual({
      awardeeCountryCode: 'US',
      perfDistrictCode: 'WY00',
      transType: NINE_TYPES,
    });
  });

  it('stands beside a state and a site', async () => {
    const { awards } = await accepted({
      awardee_country: 'United States',
      awardee_states: ['GU', 'Guam'],
      performance_site: 'Riverbend Institute',
      performance_state: 'WY',
    });
    expect(awards).toEqual({
      awardeeCountryCode: 'US',
      awardeeStateCode: 'GU,GQ',
      perfLocation: '"Riverbend Institute"',
      perfStateCode: 'WY',
    });
  });

  describe('says that NSF lacks the country of many awards', () => {
    it.each<[Filters]>([
      [{}],
      [{ start_date_from: '1975-12-31' }],
      [{ award_date_from: '1975-12-31' }],
      [{ expiration_date_from: '1979-12-31' }],
      [{ start_date_to: '1990-01-01' }],
      [{ status: 'expired' }],
      [{ awardee_states: ['WY'] }],
      [{ awardee_name: 'Northfield', max_obligated: 5_000, query: 'coral' }],
    ])('with %j', async (others) => {
      expect(await noticesFor({ ...others, awardee_country: 'us' })).toEqual([NONE_ON_FILE_US]);
      expect(await noticesFor({ ...others, awardee_country: 'France' })).toEqual([NONE_ON_FILE]);
    });

    it.each<[Filters]>([
      [{ start_date_from: '1976-01-01' }],
      [{ award_date_from: '1976-01-01' }],
      [{ expiration_date_from: '1980-01-01' }],
      [{ status: 'active' }],
      [{ award_date_from: '1990-01-01', start_date_from: '1970-01-01' }],
      [{ status: 'terminated' }],
      [{ aln: '47.050' }],
      [{ award_type: 'Standard Grant' }],
      [{ awardee_uei: 'ABCDEFGHJKL1' }],
      [{ awardee_parent_uei: 'ABCDEFGHJKL2' }],
      [{ directorate: 'GEO' }],
      [{ performance_country: 'United Kingdom' }],
      [{ performance_district: 'WA07' }],
      [{ performance_site: 'Riverbend Institute' }],
      [{ performance_state: 'WA' }],
      [{ person_last_name: 'Lindqvist' }],
      [{ program_officer: 'Morgan Tellier' }],
      [{ programs: ['127100'] }],
    ])('but not with %j, which leaves those out', async (others) => {
      for (const awardee_country of ['United States', 'France'])
        expect(await noticesFor({ ...others, awardee_country })).toEqual([]);
    });

    it('but not with a division, whose own notice about renumbering stays', async () => {
      const own = await noticesFor({ division: 'CHE' });
      expect(own).toHaveLength(1);
      expect(await noticesFor({ awardee_country: 'France', division: 'CHE' })).toEqual(own);
    });

    it('but not without a country', async () => {
      expect(await noticesFor({ awardee_states: ['WY'] })).toEqual([]);
    });
  });

  describe('names the other name NSF has for a country', () => {
    const otherName = (country: string, others: string, which = 'that name') =>
      `NSF may have awards of ${country} from before 1994 under ${others}; repeat the call with ${which} as awardee_country to check.`;

    it.each([
      ['Bosnia', otherName('Bosnia and Herzegovina', 'Yugoslavia')],
      ['Croatia', otherName('Croatia', 'Yugoslavia')],
      ['Kosovo', otherName('Kosovo', 'Yugoslavia')],
      ['Montenegro', otherName('Montenegro', 'Yugoslavia')],
      ['Macedonia', otherName('North Macedonia', 'Yugoslavia')],
      ['Serbia', otherName('Serbia', 'Yugoslavia')],
      ['Slovenia', otherName('Slovenia', 'Yugoslavia')],
      ['Czech Republic', otherName('Czechia', 'Czechoslovakia')],
      ['Slovakia', otherName('Slovakia', 'Czechoslovakia')],
      ['Czechoslovakia', otherName('Czechoslovakia', 'Czechia')],
      [
        'Yugoslavia',
        otherName(
          'Yugoslavia',
          'Bosnia and Herzegovina, Croatia, Serbia, or Slovenia',
          'each of those names',
        ),
      ],
    ])('for %s', async (awardee_country, notice) => {
      expect(await noticesFor({ awardee_country })).toEqual([NONE_ON_FILE, notice]);
    });

    // The last awards under Yugoslavia started in October 1991 and ended in October 1994; those under
    // Czechoslovakia ran from January 1993 to June 1996.
    it.each<[string, Filters]>([
      ['Croatia', { start_date_from: '1991-10-01' }],
      ['Croatia', { award_date_from: '1991-06-20' }],
      ['Croatia', { expiration_date_from: '1994-10-01' }],
      ['Czechia', { start_date_from: '1993-06-01' }],
      ['Czechia', { expiration_date_from: '1996-06-01' }],
      ['Yugoslavia', { start_date_from: '1993-12-01' }],
    ])('for %s with %j, which can reach those awards', async (awardee_country, dates) => {
      expect(await noticesFor({ ...dates, awardee_country })).toEqual([
        expect.stringMatching(/^NSF may have awards of/),
      ]);
    });

    it.each<[string, Filters]>([
      ['Croatia', { start_date_from: '1991-10-02' }],
      ['Croatia', { award_date_from: '1991-06-21' }],
      ['Croatia', { expiration_date_from: '1994-10-02' }],
      ['Croatia', { award_date_from: '1980-01-01', start_date_from: '1995-01-01' }],
      ['Czechia', { start_date_from: '1993-06-02' }],
      ['Czechia', { expiration_date_from: '1996-06-02' }],
      ['Serbia', { status: 'active' }],
      ['Germany', { start_date_from: '1980-01-01' }],
    ])('but not for %s with %j', async (awardee_country, dates) => {
      expect(await noticesFor({ ...dates, awardee_country })).toEqual([]);
    });

    it('but not in a window that ends before those awards', async () => {
      const dates = { start_date_from: '1980-01-01', start_date_to: '1992-12-31' };
      expect(await noticesFor({ ...dates, awardee_country: 'Czechia' })).toEqual([]);
      expect(await noticesFor({ ...dates, awardee_country: 'Croatia' })).toHaveLength(1);
    });
  });

  it('has neither notice in one fiscal year that those awards cannot have money in', async () => {
    const noticesIn = async (awardee_country: string, fiscalYear: number) => {
      const call = getNsfServices().client.startCall(createMockContext());
      const input = Input.parse({ awardee_country });
      const result = await normalizeFilters(input, filterLookups(call), fiscalYear);
      return result.ok && result.filters.notices;
    };
    expect(await noticesIn('United States', 1980)).toEqual([NONE_ON_FILE_US]);
    expect(await noticesIn('United States', 1981)).toEqual([]);
    expect(await noticesIn('Croatia', 1995)).toEqual([expect.stringContaining('Yugoslavia')]);
    expect(await noticesIn('Croatia', 1996)).toEqual([]);
  });
});

describe('performance_country', () => {
  const noticesFor = async (input: Filters) => (await accepted(input)).notices;

  it.each([
    ['United Kingdom', 'United Kingdom', 'UK'],
    ['united  kingdom', 'United Kingdom', 'UK'],
    ['UK', 'United Kingdom', 'UK'],
    ['uk', 'United Kingdom', 'UK'],
    ['Great Britain', 'United Kingdom', 'UK'],
    ['"Great Britain"', 'United Kingdom', 'UK'],
    ['DE', 'Germany', 'GM,GE,BZ'],
    ['Germany', 'Germany', 'GM,GE,BZ'],
    ['Antarctica', 'Antarctica', 'AY'],
    ['JP', 'Japan', 'JA'],
    ['FR', 'France', 'FR'],
    ['CA', 'Canada', 'CA'],
    ['SW', 'Sweden', 'SW'],
    ['Ivory Coast', "Côte d'Ivoire", 'IV'],
    ['cote d’ivoire', "Côte d'Ivoire", 'IV'],
    ['ｇｅｒｍａｎｙ', 'Germany', 'GM,GE,BZ'],
    ['U.S.A.', 'United States', 'US'],
    ['Micronesia', 'Micronesia', 'FM'],
    ['Gabon', 'Gabon', 'GB'],
  ])('%s is %s, and goes out as %s on both routes', async (typed, name, codes) => {
    const { applied, awards, notices, refine } = await accepted({
      performance_country: typed,
    });
    expect(applied.performance_country).toBe(name);
    expect(awards.perfCountryCode).toBe(codes);
    expect(refine[0]?.['perf_inst.perf_ctry_code']).toBe(codes);
    expect(notices).toEqual([]);
  });

  it.each([
    ['AU', 'Austria', 'Australia'],
    ['au', 'Austria', 'Australia'],
    ['GB', 'Gabon', 'United Kingdom'],
    ['CH', 'China', 'Switzerland'],
    ['CN', 'Comoros', 'China'],
    ['ES', 'El Salvador', 'Spain'],
    ['GQ', 'Guam', 'Equatorial Guinea'],
  ])(
    '%s is refused naming performance_country, as %s and %s',
    async (performance_country, here, elsewhere) => {
      expect(await refused({ performance_country })).toEqual({
        message: `performance_country is a code for ${here} in NSF's list and for ${elsewhere} in ISO 3166. Send the name of the country you mean.`,
        ok: false,
        reason: 'invalid_filter',
      });
      expect(nsf.requests).toHaveLength(0);
    },
  );

  it.each(['Puerto Rico', 'Guam', 'RQ', 'PR', 'GU', 'U.S. Virgin Islands'])(
    '%s is refused and directed to performance_state',
    async (performance_country) => {
      expect(await refused({ performance_country })).toEqual({
        message:
          'NSF files US territories as states, so send one in performance_state, not in performance_country.',
        ok: false,
        reason: 'invalid_filter',
      });
      expect(nsf.requests).toHaveLength(0);
    },
  );

  it.each(['England', 'Atlantis', 'XU', 'UR', 'Q', 'France, Germany', '__proto__'])(
    '%s is refused naming performance_country and not repeated',
    async (performance_country) => {
      expect(await refused({ performance_country })).toEqual({
        message:
          "performance_country fits no single country in NSF's list. Send its full name in English, such as United Kingdom or Congo (Kinshasa).",
        ok: false,
        reason: 'invalid_filter',
      });
      expect(nsf.requests).toHaveLength(0);
    },
  );

  it('is the same filter by name and by code', async () => {
    const [byName, byCode] = [
      await normalize({ performance_country: 'Germany' }),
      await normalize({ performance_country: 'de' }),
    ].map(({ result }) => result.ok && result.filters.parameters);
    expect(byName).toBeTruthy();
    expect(byCode).toEqual(byName);
  });

  it('is LATER_ONLY and suppresses missesHistorical and awardee_country pre-1976 notices, with no YO/CZ notice', async () => {
    expect(
      await noticesFor({ award_date_to: '1980-12-31', performance_country: 'United Kingdom' }),
    ).toEqual([]);
    for (const awardee_country of ['United States', 'France'])
      expect(await noticesFor({ awardee_country, performance_country: 'United Kingdom' })).toEqual(
        [],
      );
    for (const performance_country of [
      'United States',
      'France',
      'Croatia',
      'Czechia',
      'Yugoslavia',
      'Czechoslovakia',
    ])
      expect(await noticesFor({ performance_country })).toEqual([]);
  });

  it('adds a noMatchHint when non-US performance_country pairs with performance_state or performance_district', async () => {
    const hintsFor = async (input: Filters) => {
      const { result } = await normalize(input);
      if (!result.ok) throw new Error(result.message);
      return result.filters.noMatchHints;
    };
    expect(await hintsFor({ performance_country: 'Germany', performance_state: 'WA' })).toEqual([
      'performance_state holds US states and territories only, and an award must match performance_country too; send one of them.',
    ]);
    expect(
      await hintsFor({ performance_country: 'Germany', performance_district: 'WA07' }),
    ).toEqual([
      'performance_district holds US congressional districts only, and an award must match performance_country too; send one of them.',
      'A state with one district has 00, as in VT00, and an award keeps the district it was filed under.',
    ]);
    expect(
      await hintsFor({
        performance_country: 'Germany',
        performance_district: 'VT00',
        performance_state: 'VT',
      }),
    ).toEqual([
      'performance_state and performance_district hold US states, territories, and districts only, and an award must match performance_country too; send one of them.',
    ]);
    // US performance_country with state/district or non-US alone emits no conflict hint.
    expect(await hintsFor({ performance_country: 'us', performance_state: 'WA' })).toEqual([]);
    expect(await hintsFor({ performance_country: 'us', performance_district: 'VT00' })).toEqual([]);
    expect(await hintsFor({ performance_country: 'Germany' })).toEqual([]);
  });
});

/** NSF finds `A&M` and `A & M` alike, and nothing by `A and M`. */
describe('a name that NSF can have with & or with and', () => {
  const NOTICE =
    'NSF records some names with & and others with and; repeat the call with the other form for the rest.';

  describe.each(['awardee_name', 'performance_site'])('in %s', (input) => {
    it.each([
      'William & Mary',
      'William&Mary',
      'William and Mary',
      'WILLIAM AND MARY',
      'Arts, & Sciences',
      'Texas A and M',
      'Texas A&M Arts & Sciences',
    ])('gets a notice: %s', async (name) => {
      expect((await accepted({ [input]: name })).notices).toEqual([NOTICE]);
    });
    it.each([
      'Oak Ridge National Laboratory',
      'Texas A&M',
      'Texas A & M University',
      'texas a&m',
      'AT&T',
      'AT & T Labs',
      'Rand Corporation',
      'Andover Newton',
      'William &',
    ])('gets none: %s', async (name) => {
      expect((await accepted({ [input]: name })).notices).toEqual([]);
    });
  });

  it('gets one notice for two inputs', async () => {
    const { notices } = await accepted({
      awardee_name: 'William and Mary',
      performance_site: 'William & Mary',
    });
    expect(notices).toEqual([NOTICE]);
  });
});

describe('names', () => {
  it.each([
    ['one word', 'Li', '"Li"'],
    ['an accent', 'Muñoz', '"Muñoz Munoz"'],
    ['an accent that German writes with an e', 'Müller', '"Müller Muller"'],
    ['a letter that is no accent', 'Sørensen', '"Sørensen Sorensen"'],
    ['a letter that stands for two', 'Groß', '"Groß Gross"'],
    ['no accent', 'Munoz', '"Munoz"'],
    ['letters of another script', 'йод', '"йод"'],
    ['a hyphen', 'Smith-Doerr', 'Smith-Doerr'],
    ['an apostrophe', "O'Brien", '"O\'Brien OBrien"'],
    ['an apostrophe with prefix risk', "O'Neil", '"O\'Neil ONeil"'],
    ['multiple internal apostrophes', "O'D'A", '"O\'D\'A ODA"'],
    ['an accent and apostrophe', "D'Amário", '"D\'Amário D\'Amario DAmário DAmario"'],
    ['an accent and apostrophe on ñ', "O'Muñoz", '"O\'Muñoz O\'Munoz OMuñoz OMunoz"'],
  ])('with %s: %s goes out as %s, so that Li does not find Liu', async (_case, name, sent) => {
    const { applied, awards, notices, refine } = await accepted({ person_last_name: name });
    expect(awards['pi.pi_last_name']).toBe(sent);
    expect(refine[0]?.['pi.pi_last_name']).toBe(sent);
    expect(applied.person_last_name).toBe(name);
    expect(notices).toEqual([]);
  });

  it('straightens curly apostrophe before quoting all four variants of D’Amário', async () => {
    const { applied, awards, notices, refine } = await accepted({ person_last_name: 'D’Amário' });
    expect(applied.person_last_name).toBe("D'Amário");
    expect(awards['pi.pi_last_name']).toBe('"D\'Amário D\'Amario DAmário DAmario"');
    expect(refine[0]?.['pi.pi_last_name']).toBe('"D\'Amário D\'Amario DAmário DAmario"');
    expect(notices).toEqual([]);
  });

  it.each(["'", '’', '‘', 'ʼ', '′', '´', '`', '＇'])(
    'typed with %s have a straight apostrophe',
    async (mark) => {
      const { applied, awards, notices, refine } = await accepted({
        awardee_name: `Children${mark}s Hospital`,
        person_first_name: `D${mark}Arcy`,
        person_last_name: `O${mark}Brien`,
        program_officer: `Ana O${mark}Hara`,
      });
      expect(awards).toMatchObject({
        awardeeName: '"Children\'s Hospital"',
        'pi.pi_frst_name': '"D\'Arcy DArcy"',
        'pi.pi_last_name': '"O\'Brien OBrien"',
        poName: '"Ana O\'Hara"',
      });
      expect(refine[0]).toMatchObject({
        organization: '"Children\'s Hospital"',
        'pi.pi_frst_name': '"D\'Arcy DArcy"',
        'pi.pi_last_name': '"O\'Brien OBrien"',
        sign_blck_name: '"Ana O\'Hara"',
      });
      expect(applied.person_first_name).toBe("D'Arcy");
      expect(applied.person_last_name).toBe("O'Brien");
      expect(notices).toEqual([
        'program_officer was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
      ]);
    },
  );

  it('keeps straight apostrophe for ʻ on person and officer names while dropping it on awardee_name', async () => {
    const { applied, awards, notices } = await accepted({
      awardee_name: 'Childrenʻs Hospital',
      person_first_name: 'DʻArcy',
      person_last_name: 'OʻBrien',
      program_officer: 'Ana OʻHara',
    });
    expect(awards).toMatchObject({
      awardeeName: '"Childrens Hospital"',
      'pi.pi_frst_name': '"D\'Arcy DArcy"',
      'pi.pi_last_name': '"O\'Brien OBrien"',
      poName: '"Ana O\'Hara"',
    });
    expect(applied.awardee_name).toBe('Childrens Hospital');
    expect(applied.person_last_name).toBe("O'Brien");
    expect(notices).toEqual([
      'program_officer was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ]);
  });

  it.each([
    ['hyphen U+2010', '\u2010'],
    ['non-breaking hyphen U+2011', '\u2011'],
    ['figure dash U+2012', '\u2012'],
    ['en dash U+2013', '\u2013'],
    ['em dash U+2014', '\u2014'],
    ['horizontal bar U+2015', '\u2015'],
  ])('normalizes %s between letters to ASCII hyphen across name filters', async (_label, dash) => {
    const { applied, awards, notices } = await accepted({
      awardee_name: `University of California${dash}Berkeley`,
      performance_site: `University of California${dash}Berkeley`,
      person_first_name: `Fay${dash}Wei`,
      person_last_name: `Kinsman${dash}Costello`,
      program_officer: `Ana Smith${dash}Doerr`,
    });
    expect(applied).toMatchObject({
      awardee_name: 'University of California-Berkeley',
      performance_site: 'University of California-Berkeley',
      person_first_name: 'Fay-Wei',
      person_last_name: 'Kinsman-Costello',
      program_officer: 'Ana Smith-Doerr',
    });
    expect(awards).toMatchObject({
      awardeeName: '"University of California-Berkeley"',
      perfLocation: '"University of California-Berkeley"',
      'pi.pi_frst_name': 'Fay-Wei',
      'pi.pi_last_name': 'Kinsman-Costello',
      poName: '"Ana Smith-Doerr"',
    });
    expect(notices).toEqual([]);
  });

  it('leaves a dash surrounded by spaces unchanged', async () => {
    const { applied } = await accepted({
      awardee_name: 'University of California \u2013 Berkeley',
    });
    expect(applied.awardee_name).toBe('University of California \u2013 Berkeley');
  });

  it.each([
    ['University of Hawaiʻi', 'University of Hawaii'],
    ["University of Hawai'i", 'University of Hawaii'],
    ['University of Hawai‘i', 'University of Hawaii'],
    ['University of Hawai’i', 'University of Hawaii'],
    ['Lānaʻi', 'Lanai'],
    ["Kā'anapali", 'Kaanapali'],
    ['Kapiʻolani Community College', 'Kapiolani Community College'],
    ['‘Iolani School', 'Iolani School'],
    ['ʻIolani School', 'Iolani School'],
    ['‘Āina Research Institute', 'Aina Research Institute'],
    ['University of Hawaiʻi–Mānoa', 'University of Hawaii-Manoa'],
    ['The o’ahu and KĀʻANAPALI', 'oahu and KAANAPALI'],
    ['The ‘Iolani and Childrenʻs', 'Iolani and Childrens'],
  ])(
    'drops Hawaiian ʻokina in awardee_name and performance_site: %s -> %s',
    async (raw, expected) => {
      const { applied, awards } = await accepted({
        awardee_name: raw,
        performance_site: raw,
      });
      expect(applied.awardee_name).toBe(expected);
      expect(applied.performance_site).toBe(expected);
      expect(awards.awardeeName).toBe(`"${expected}"`);
      expect(awards.perfLocation).toBe(`"${expected}"`);
    },
  );

  it.each([
    ...["'", '’', '‘', 'ʻ'].flatMap((mark) => [
      [`The Tohono O${mark}odham Community College`, "Tohono O'odham Community College"],
      [`Xi${mark}an Jiaotong University`, "Xi'an Jiaotong University"],
      [`xi${mark}an–o${mark}ahu`, "xi'an-oahu"],
      [`Ma${mark}an Ka${mark}ia Xā${mark}ia`, "Ma'an Kaia Xa'ia"],
    ]),
    ['Children‘s Hospital', "Children's Hospital"],
    ["O'Brien Institute", "O'Brien Institute"],
    ['O‘Brien Institute', "O'Brien Institute"],
    ["D'Angelo Lab", "D'Angelo Lab"],
    ['D‘Angelo Lab', "D'Angelo Lab"],
    ["St. John's University", "St. John's University"],
    ['St. John‘s University', "St. John's University"],
  ])(
    'keeps straight apostrophe in awardee_name and performance_site: %s -> %s',
    async (raw, expected) => {
      const { applied, awards } = await accepted({
        awardee_name: raw,
        performance_site: raw,
      });
      expect(applied.awardee_name).toBe(expected);
      expect(applied.performance_site).toBe(expected);
      expect(awards.awardeeName).toBe(`"${expected}"`);
      expect(awards.perfLocation).toBe(`"${expected}"`);
    },
  );

  it('refuses an awardee_name consisting only of ʻokina', async () => {
    const failure = await refused({ awardee_name: 'ʻ' });
    expect(failure.reason).toBe('invalid_filter');
    expect(failure.message).toMatch(/has no letters or digits/);
  });

  it('typed with the accent apart are the same as with one letter', async () => {
    const apart = await accepted({ person_last_name: 'Mun\u0303oz' });
    expect(apart.applied.person_last_name).toBe('Muñoz');
    expect(apart.awards['pi.pi_last_name']).toBe('"Muñoz Munoz"');
  });

  const ONE_SPELLING = (names: string) =>
    `${names} searched only as typed, because NSF takes one spelling here. It records most names without accents, so repeat the call without them.`;
  it.each<[Filters, sent: Record<string, string>, names: string]>([
    [
      { person_last_name: 'García Márquez' },
      { 'pi.pi_last_name': 'García Márquez' },
      'person_last_name was',
    ],
    [
      { person_last_name: 'Muñoz-Torres' },
      { 'pi.pi_last_name': 'Muñoz-Torres' },
      'person_last_name was',
    ],
    [
      { person_first_name: 'É.', person_last_name: 'Li' },
      { 'pi.pi_frst_name': 'É', 'pi.pi_last_name': '"Li"' },
      'person_first_name was',
    ],
    [
      { person_first_name: 'José María', person_last_name: 'Muñoz' },
      { 'pi.pi_frst_name': 'José María', 'pi.pi_last_name': '"Muñoz Munoz"' },
      'person_first_name was',
    ],
    [{ program_officer: 'Jörg Groß' }, { poName: '"Jörg Groß"' }, 'program_officer was'],
    [
      {
        person_first_name: 'José-Luis',
        person_last_name: 'De León',
        program_officer: 'Inés Vantongeren',
      },
      {
        'pi.pi_frst_name': 'José-Luis',
        'pi.pi_last_name': 'De León',
        poName: '"Inés Vantongeren"',
      },
      'person_last_name, person_first_name, and program_officer were',
    ],
  ])(
    'that NSF takes in one spelling go out as typed, and say so: %j',
    async (input, sent, names) => {
      const { awards, notices } = await accepted(input);
      expect(awards).toMatchObject(sent);
      expect(notices).toEqual([ONE_SPELLING(names)]);
    },
  );

  it.each<[Filters, sent: Record<string, string>, notice: string]>([
    [
      { person_last_name: "'Brien" },
      { 'pi.pi_last_name': "'Brien" },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ],
    [
      { person_last_name: "James'" },
      { 'pi.pi_last_name': "James'" },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ],
    [
      { person_last_name: "O''Brien" },
      { 'pi.pi_last_name': "O''Brien" },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ],
    [
      { person_last_name: "O'Brien-Smith" },
      { 'pi.pi_last_name': "O'Brien-Smith" },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ],
    [
      { person_last_name: "De L'Isle" },
      { 'pi.pi_last_name': "De L'Isle" },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ],
    [
      { person_first_name: "O'Brien-Smith", person_last_name: 'Li' },
      { 'pi.pi_frst_name': "O'Brien-Smith", 'pi.pi_last_name': '"Li"' },
      'person_first_name was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ],
    [
      { program_officer: "O'Hara" },
      { poName: '"O\'Hara"' },
      'program_officer was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ],
    [
      // poName ignores periods, so Kathleen M. O'Hara gets only the apostrophe notice.
      { program_officer: "Kathleen M. O'Hara" },
      { poName: '"Kathleen M. O\'Hara"' },
      'program_officer was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes, so repeat the call without them.',
    ],
    [
      { person_last_name: 'St. John' },
      { 'pi.pi_last_name': 'St. John' },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without periods, so repeat the call without them.',
    ],
    [
      { person_last_name: 'St.John' },
      { 'pi.pi_last_name': 'St.John' },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without periods, so repeat the call without them.',
    ],
    [
      { person_first_name: 'J. Robert', person_last_name: 'Li' },
      { 'pi.pi_frst_name': 'J. Robert', 'pi.pi_last_name': '"Li"' },
      'person_first_name was searched only as typed, because NSF takes one spelling here. It records some names without periods, so repeat the call without them.',
    ],
    [
      { person_first_name: 'S. Rao', person_last_name: 'Li' },
      { 'pi.pi_frst_name': 'S. Rao', 'pi.pi_last_name': '"Li"' },
      'person_first_name was searched only as typed, because NSF takes one spelling here. It records some names without periods, so repeat the call without them.',
    ],
    [
      { program_officer: "José O'Hara" },
      { poName: '"José O\'Hara"' },
      'program_officer was searched only as typed, because NSF takes one spelling here. It records most names without accents and some without apostrophes, so repeat the call without them.',
    ],
    [
      { person_last_name: "De L'Étoile" },
      { 'pi.pi_last_name': "De L'Étoile" },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records most names without accents and some without apostrophes, so repeat the call without them.',
    ],
    [
      { person_last_name: 'St. René' },
      { 'pi.pi_last_name': 'St. René' },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records most names without accents and some without periods, so repeat the call without them.',
    ],
    [
      { person_last_name: "St. O'Brien" },
      { 'pi.pi_last_name': "St. O'Brien" },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records some names without apostrophes or periods, so repeat the call without them.',
    ],
    [
      { person_last_name: "St. O'René" },
      { 'pi.pi_last_name': "St. O'René" },
      'person_last_name was searched only as typed, because NSF takes one spelling here. It records most names without accents and some without apostrophes or periods, so repeat the call without them.',
    ],
    [
      { person_first_name: 'É.', person_last_name: 'St. John' },
      { 'pi.pi_frst_name': 'É', 'pi.pi_last_name': 'St. John' },
      'person_last_name and person_first_name were searched only as typed, because NSF takes one spelling here. It records most names without accents and some without periods, so repeat the call without them.',
    ],
  ])(
    'with single-spelling apostrophes or periods stay as typed and notify accurately: %j',
    async (input, sent, notice) => {
      const { awards, notices, refine } = await accepted(input);
      expect(awards).toMatchObject(sent);
      expect(refine[0]).toMatchObject(
        Object.fromEntries(
          Object.entries(sent).map(([key, value]) => [
            key === 'poName' ? 'sign_blck_name' : key,
            value,
          ]),
        ),
      );
      expect(notices).toEqual([notice]);
    },
  );

  it.each<[Filters]>([
    [{ person_last_name: 'De La Cruz' }],
    [{ person_last_name: 'Smith-Doerr' }],
    [{ person_first_name: 'José', person_last_name: 'Ó' }],
    [{ person_first_name: 'E', person_last_name: 'Li' }],
    [{ person_first_name: 'J.', person_last_name: 'Li' }],
    [{ person_first_name: 'J.', person_last_name: "O'Brien" }],
    [{ person_first_name: "D'Arcy", person_last_name: "O'Brien" }],
    [{ program_officer: 'Ana Lindqvist' }],
    [{ program_officer: 'Eric C. Itsweire' }],
    [{ person_last_name: 'Йо-Ли' }],
  ])('without another spelling, or with both sent, say nothing: %j', async (input) => {
    expect((await accepted(input)).notices).toEqual([]);
  });

  it('describes apostrophe handling on input and applied_filters schemas', () => {
    expect(awardFilterShape.person_last_name.description).toContain("O'Brien");
    expect(awardFilterShape.person_first_name.description).toContain("D'Arcy");
    expect(awardFilterShape.program_officer.description).toMatch(/apostrophe/i);
    expect(awardFilterShape.program_officer.description).not.toMatch(/period/i);
    expect(AppliedFiltersSchema.shape.person_last_name.description).toMatch(/apostrophe/i);
    expect(AppliedFiltersSchema.shape.person_first_name.description).toMatch(/apostrophe/i);
  });

  it('isOneWord runs in linear thread-CPU time across 64x growth on worst-case shapes', () => {
    // Stay below JSC YARR's 128 KiB JIT-to-interpreter threshold so Bun stays in one engine tier,
    // and check 160k -> 320k separately above that threshold.
    const BASE = 2_000;
    const MAX = 128_000;
    const PAIRS = 5;
    const cpuUs = () => {
      const usage = process.threadCpuUsage();
      return usage.user + usage.system;
    };
    const timePerCall = (input: string, reps: number) => {
      const start = cpuUs();
      for (let i = 0; i < reps; i += 1) isOneWord(input);
      return (cpuUs() - start) / reps;
    };

    const shapes: ReadonlyArray<{
      baseReps: number;
      build: (length: number) => string;
      expected: boolean;
      name: string;
    }> = [
      {
        name: 'alternating letters and apostrophes ending in trailing apostrophe',
        baseReps: 400,
        expected: false,
        build: (n) => "a'".repeat(Math.floor(n / 2)),
      },
      {
        name: 'letters ending in doubled apostrophe',
        baseReps: 400,
        expected: false,
        build: (n) => `${"a'".repeat(Math.floor(n / 2) - 2)}a''a`,
      },
      {
        name: 'long letter run ending in trailing apostrophe',
        baseReps: 400,
        expected: false,
        build: (n) => `${'a'.repeat(n - 1)}'`,
      },
      {
        name: 'combining marks with apostrophes ending in period',
        baseReps: 250,
        expected: false,
        build: (n) => `${"a\u0301'".repeat(Math.floor(n / 3))}.`,
      },
      {
        name: 'valid alternating internal apostrophes',
        baseReps: 400,
        expected: true,
        build: (n) => `${"a'".repeat(Math.floor(n / 2) - 1)}a`,
      },
    ];

    for (const { baseReps, build, expected, name } of shapes) {
      const baseInput = build(BASE);
      expect(isOneWord(baseInput), name).toBe(expected);
      for (let i = 0; i < 10; i += 1) isOneWord(baseInput);

      let fullSpanRatio = Number.POSITIVE_INFINITY;
      for (let size = BASE * 2; size <= MAX; size *= 2) {
        const factor = size / BASE;
        const largeInput = build(size);
        expect(isOneWord(largeInput), `${name} @ ${size}`).toBe(expected);
        const largeReps = Math.max(8, Math.floor(baseReps / factor));

        let minRatio = Number.POSITIVE_INFINITY;
        for (let trial = 0; trial < PAIRS; trial += 1) {
          const baseUs = timePerCall(baseInput, baseReps);
          const largeUs = timePerCall(largeInput, largeReps);
          const ratio = largeUs / Math.max(baseUs, 0.05);
          if (ratio < minRatio) minRatio = ratio;
        }
        expect(minRatio, `${name} @ ${size} (${factor}x)`).toBeLessThan(Math.max(factor * 4, 16));
        if (size === MAX) fullSpanRatio = minRatio;
      }
      expect(fullSpanRatio, `${name} full 64x span`).toBeLessThan(256);

      const input160k = build(160_000);
      const input320k = build(320_000);
      expect(isOneWord(input160k), `${name} @ 160000`).toBe(expected);
      expect(isOneWord(input320k), `${name} @ 320000`).toBe(expected);
      let highRatio = Number.POSITIVE_INFINITY;
      for (let trial = 0; trial < PAIRS; trial += 1) {
        const us160 = timePerCall(input160k, 8);
        const us320 = timePerCall(input320k, 4);
        highRatio = Math.min(highRatio, us320 / Math.max(us160, 0.05));
      }
      expect(highRatio, `${name} 160k -> 320k (2x)`).toBeLessThan(8);
    }
  }, 0);

  it('of awardees and programs lose their accents', async () => {
    nsfFindsPrograms(nsf, 'Cafe Science', [['571000', 'CAFE SCIENCE']]);
    const { applied, awards, notices } = await accepted({
      awardee_name: 'University of Puerto Rico Mayagüez',
      programs: ['Café Science'],
    });
    expect(applied.awardee_name).toBe('University of Puerto Rico Mayaguez');
    expect(awards).toMatchObject({
      awardeeName: '"University of Puerto Rico Mayaguez"',
      ProgEleCode: '571000',
    });
    expect(notices).toEqual([]);
  });

  it('of an awardee show a short form without its accent', async () => {
    const { result } = await normalize({ awardee_name: 'ÉTS' });
    expect(result.ok && result.filters.matchNotices).toHaveLength(1);
  });

  it('give the same request each time they are sent', async () => {
    const input = { person_last_name: 'Muñoz', query: 'Schrödinger NOT café' };
    const [first, second] = [await normalize(input), await normalize(input)];
    expect(first.result.ok && first.result.filters.parameters).toEqual(
      second.result.ok && second.result.filters.parameters,
    );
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

  it.each<[Filters, parameter: string, sent: string]>([
    [{ person_last_name: 'Grifﬁn' }, 'pi.pi_last_name', '"Griffin"'],
    [{ person_first_name: 'Ｗｅｉ', person_last_name: 'Li' }, 'pi.pi_frst_name', '"Wei"'],
    [{ person_first_name: 'Ｗ', person_last_name: 'Li' }, 'pi.pi_frst_name', 'W'],
    [{ program_officer: 'Marisol Grifﬁn' }, 'poName', '"Marisol Griffin"'],
    [{ awardee_name: 'CO₂ Sciences®' }, 'awardeeName', '"CO2 Sciences"'],
    [{ programs: ['ＣＡＲＥＥＲ'] }, 'ProgRefCode', '1045'],
  ])('typed as %j are rewritten in %s to %s', async (input, parameter, sent) => {
    const { awards, notices } = await accepted(input);
    expect(awards[parameter]).toBe(sent);
    expect(notices).toEqual([]);
  });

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

  it('of a territory is asked for under both of its codes', async () => {
    const { applied, awards, refine } = await accepted({
      award_type: 'Contract',
      performance_district: 'AS-AL',
    });
    expect(applied.performance_district).toBe('AS00');
    expect(awards.perfDistrictCode).toBe('AS00,AQ00');
    expect(refine[0]?.['perf_inst.perf_st_cong_dist']).toBe('AS00,AQ00');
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
    expect(awards).toEqual({ awd_istr_code: '5', perfDistrictCode: 'WA07' });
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
    ['performance_site', { performance_district: 'VT00', performance_site: 'Vantongeren' }],
  ])('is refused beside %s that could place a fellow', async (other, input) => {
    const { message, reason } = await refused(input);
    expect(reason).toBe('invalid_filter');
    expect(message).toContain(other);
    expect(message).toContain('performance_district');
    expect(message).not.toMatch(/VT00|Vantongeren/);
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
      awardee_country: blank,
      awardee_name: blank,
      awardee_states: [blank, blank],
      awardee_uei: blank,
      awardee_parent_uei: blank,
      directorate: blank,
      division: blank,
      expiration_date_from: blank,
      expiration_date_to: blank,
      performance_country: blank,
      performance_district: blank,
      performance_site: blank,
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

describe('a lone string for a list', () => {
  it('is a list of one', async () => {
    const input = { awardee_states: 'WA', programs: 'CAREER' } as unknown as Filters;
    const { awards } = await accepted(input);
    expect(awards).toEqual({ awardeeStateCode: 'WA', ProgRefCode: '1045' });
  });

  it('is unset when blank', async () => {
    const { applied } = await accepted({ awardee_states: ' ', programs: '' } as unknown as Filters);
    expect(applied).toEqual({ status: 'any' });
  });
});

describe('the filters as understood', () => {
  it('hold normalized values, resolved codes, the rewritten query, and the defaults', async () => {
    const { applied } = await accepted({
      awardee_states: ['Washington', 'Guam', 'gu'],
      awardee_uei: ' abcdefghjkl1 ',
      directorate: 'geo',
      division: 'oce',
      performance_state: 'or',
      person_last_name: ' De  La Cruz ',
      programs: ['career', '165000'],
      query: '("coral reef" OR kelp) bleaching',
    });
    expect(applied).toEqual({
      awardee_states: ['WA', 'GU'],
      awardee_uei: 'ABCDEFGHJKL1',
      directorate: '06000000',
      division: '06040000',
      include_co_pi: true,
      performance_state: 'OR',
      person_last_name: 'De La Cruz',
      programs: [
        { code: '1045', kind: 'initiative', name: 'CAREER-Faculty Erly Career Dev' },
        { code: '165000', kind: 'program', name: 'BIOLOGICAL OCEANOGRAPHY' },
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

  it('wires trailing ? rewrites and still catches award links with ?', async () => {
    const bare = await accepted({ query: 'dark matter?' });
    expect(bare.applied.query).toBe('dark AND matter? OR dark AND matter');
    expect(bare.notices).toContain(
      'NSF reads ? as a one-letter wildcard, so a word ending in ? was also searched without it.',
    );

    const punctuated = await accepted({ query: 'self-assembly?' });
    expect(punctuated.applied.query).toBe('"self-assembly"');
    expect(punctuated.notices).toContain(
      'NSF reads ? as a one-letter wildcard, so a trailing ? was removed.',
    );

    const link = await refused({
      query: 'https://www.nsf.gov/awardsearch/showAward?AWD_ID=1420634',
    });
    expect(link.reason).toBe('unsupported_query');
    expect(link.message).toContain('nsf_get_awards');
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
    ['awardee_parent_uei', { awardee_parent_uei: 'short' }, /12 letters or digits/],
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

  it('for query that is a link to an award points to nsf_get_awards', async () => {
    const link = 'https://www.nsf.gov/awardsearch/showAward?AWD_ID=1420634';
    expect(await refused({ query: link })).toEqual({
      message:
        'query is a link to an award or an award number, which NSF does not search for. Call nsf_get_awards with it.',
      ok: false,
      reason: 'unsupported_query',
    });
    // A wildcard in the same place, without an award's number after it.
    const { message } = await refused({ query: 'https://www.nsf.gov/funding?page=2' });
    expect(message).not.toContain('nsf_get_awards');
    expect(nsf.requests).toHaveLength(0);
  });
});

const TEXT_INPUTS = [
  'person_last_name',
  'program_officer',
  'awardee_country',
  'awardee_name',
  'awardee_uei',
  'awardee_parent_uei',
  'performance_site',
  'performance_state',
  'performance_country',
  'performance_district',
  'aln',
  'award_date_from',
  'award_date_to',
  'start_date_from',
  'start_date_to',
  'expiration_date_from',
  'expiration_date_to',
];

it.each(['™', '\u0301', '- &'])('a name of only %j has nothing to search', async (value) => {
  expect(await refused({ awardee_name: value })).toEqual({
    message: 'awardee_name has no letters or digits.',
    ok: false,
    reason: 'invalid_filter',
  });
});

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

  it('in query is measured as given and as sent', async () => {
    // Shorter once rewritten, and longer.
    for (const query of [`${'a'.repeat(1_490)}${'™'.repeat(11)}`, `${'a'.repeat(1_498)}ﬃ`])
      expect(await refused({ query })).toMatchObject({
        message: expect.stringMatching(/^query is longer than 1,500 characters/),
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

  // Each is a contact detail only once its characters are rewritten, or only until then.
  it.each([
    '₂₀₆-₅₅₅-₀₁₁₁',
    '²⁰⁶-⁵⁵⁵-⁰¹¹¹',
    '𝟐𝟎𝟔-𝟓𝟓𝟓-𝟎𝟏𝟏𝟏',
    '206™-555-0111',
    'ｚｙｘｒｅｅｆ＠ｅｘａｍｐｌｅ．ｅｄｕ',
    'climate OR ₂206-555-0111 NOT policy',
  ])('in other characters is refused before any request: %s', async (value) => {
    await expectRefusal({ query: value }, 'query', 'unsupported_query');
    if (!value.includes(' ')) {
      await expectRefusal({ awardee_name: value }, 'awardee_name');
      await expectRefusal({ person_last_name: value }, 'person_last_name');
      await expectRefusal({ programs: [value] }, 'Entry 1 of programs');
    }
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
    ['a code as sent', { division: '10010000' }, { org_code_div: '10010000' }],
    [
      'a division created in 2026',
      { division: 'MMS' },
      { org_code_div: '03210000' },
      /^MMS 03210000 was created in the 2026 reorganization .* DMS 03040000/,
    ],
    [
      'a directorate that shares its name with divisions',
      { directorate: 'OPP' },
      { org_code_dir: '14000000' },
      /^OPP 14000000 shares its name with the divisions .* OPP 06090000/,
    ],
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
    [
      'a former directorate abbreviation (EHR -> EDU 11000000)',
      { directorate: 'EHR' },
      { org_code_dir: '11000000' },
      /^EHR is now EDU 11000000\.$/,
    ],
    [
      'a split former division (IIP -> 07070000 with notice)',
      { division: 'IIP' },
      { org_code_div: '07070000' },
      /Most former IIP awards moved out of 07070000:.*TI 15030000.*EEC 07050000/,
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
    const { awards } = await accepted({ division: 'new' });
    expect(awards).toEqual({ org_code_div: '03770000' });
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

  it('names known codes sent directly, leaves unknown codes unnamed, and separates raw vs lookup hints', async () => {
    const RAW_HINT =
      'NSF matches nothing for a program code it does not know or that only manages awards; try the program by name.';
    const LOOKUP_HINT = (codes: string) =>
      `programs resolved to ${codes}, which NSF's program filter may match nothing under; search the program name in query with title_only: true and copy the codes from matching awards.`;

    const known = await normalize({ programs: ['191Y00', '6890', '370Y00'] });
    expect(known.result.ok && known.result.filters.applied.programs).toEqual([
      { code: '191Y00', kind: 'program', name: 'Racial Equity in STEM Ed' },
      { code: '6890', kind: 'initiative', name: 'RECOVERY ACT ACTION' },
      { code: '370Y00', kind: 'program' },
    ]);
    expect(known.result.ok && known.result.filters.noMatchHints).toEqual([RAW_HINT]);

    nsfFindsPrograms(nsf, 'BII', [['179Y00', 'BII-Bio Integration Institutes']]);
    const lookupOnly = await normalize({ programs: ['BII'] });
    expect(lookupOnly.result.ok && lookupOnly.result.filters.noMatchHints).toEqual([
      LOOKUP_HINT('179Y00'),
    ]);

    const mixed = await normalize({ programs: ['BII', '191Y00'] });
    expect(mixed.result.ok && mixed.result.filters.noMatchHints).toEqual([
      RAW_HINT,
      LOOKUP_HINT('179Y00'),
    ]);

    for (const bundled of ['CAREER', 'CREST', 'RCN', 'NEON']) {
      const res = await normalize({ programs: [bundled] });
      expect(res.result.ok && res.result.filters.noMatchHints).toEqual([]);
    }
  });
});

describe('inactive assistance listings', () => {
  const INACTIVE =
    'Inactive. NSF files its old awards under current listings, so aln finds none; USAspending keeps this number.';
  const RECOVERY = `${INACTIVE} For Recovery Act awards, send 6890 in programs.`;

  it.each([
    ['47.080', INACTIVE],
    ['47.081', INACTIVE],
    ['47.082', RECOVERY],
  ])('adds a noMatchHint for inactive ALN %s', async (aln, hint) => {
    const { result } = await normalize({ aln });
    expect(result.ok && result.filters.applied.aln).toBe(aln);
    expect(result.ok && result.filters.notices).toEqual([]);
    expect(result.ok && result.filters.noMatchHints).toEqual([hint]);
  });

  it.each(['47.041', '47.049', '47.083', '47.084', '47.099'])(
    'adds no retired-ALN noMatchHint for %s',
    async (aln) => {
      const { result } = await normalize({ aln });
      expect(result.ok && result.filters.applied.aln).toBe(aln);
      expect(result.ok && result.filters.noMatchHints).toEqual([]);
    },
  );
});
