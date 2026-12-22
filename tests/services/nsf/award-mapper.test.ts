/**
 * @fileoverview Tests for reading NSF's award rows and shaping them into tool records.
 * @module tests/services/nsf/award-mapper.test
 */

import { describe, expect, it } from 'vitest';
import {
  AwardDetailSchema,
  type AwardRow,
  AwardSummarySchema,
  readAwardRow,
  toDetail,
  toSummary,
} from '@/services/nsf/award-mapper.js';
import { type RawAward, rawAward, rawFellow, rawHistorical } from '../../helpers/award-rows.js';
import { countSteps } from '../../helpers/count-steps.js';
import { rawPublication } from '../../helpers/publication-rows.js';

function read(raw: RawAward): { row: AwardRow; unreadableFields: string[] } {
  const result = readAwardRow(raw);
  if (!result) throw new Error('The row was not read as an award.');
  return result;
}

/** The full record for a row, with both long sections. */
const detail = (raw: RawAward) => toDetail(read(raw).row, ['publications', 'project_outcomes']);
const summary = (raw: RawAward) => toSummary(read(raw).row);

function publication(overrides: RawAward) {
  return detail(rawAward({ jrnl: [rawPublication(overrides)] })).publications?.[0];
}

describe('readAwardRow', () => {
  it('reads a row with only the two required fields', () => {
    const { row, unreadableFields } = read({
      activeAwd: 'false',
      id: '7100001',
    });
    expect(unreadableFields).toEqual([]);
    expect(JSON.parse(JSON.stringify(toDetail(row, [])))).toEqual({
      active: false,
      alns: [],
      award_url: 'https://www.nsf.gov/awardsearch/show-award/?AWD_ID=7100001',
      // Nothing says who holds it, so nothing may be said of a place either.
      awardee: { kind: 'person' },
      co_pis: [],
      former_investigators: [],
      has_project_outcomes: false,
      id: '7100001',
      obligations_by_fiscal_year: [],
      program_element_codes: [],
      program_reference_codes: [],
      publication_count: 0,
      terminated: false,
    });
  });

  it('reads an award from before 1976, whose award date is only the day NSF loaded it', () => {
    const { row, unreadableFields } = read(rawHistorical());
    expect(unreadableFields).toEqual([]);
    expect(JSON.parse(JSON.stringify(toDetail(row, [])))).toEqual({
      active: false,
      alns: [],
      award_url: 'https://www.nsf.gov/awardsearch/show-award/?AWD_ID=5800001',
      awardee: { kind: 'organization', name: 'Northfield State College', state: 'WA' },
      co_pis: [],
      expiration_date: '1960-01-01',
      former_investigators: [],
      has_project_outcomes: false,
      id: '5800001',
      obligated_amount: 5_000,
      obligations_by_fiscal_year: [],
      program_element_codes: [],
      program_reference_codes: [],
      publication_count: 0,
      reported_obligated: 5_000,
      start_date: '1958-01-01',
      terminated: false,
      title: 'Tide pool survey',
    });
  });

  it('keeps the award date of an award NSF made on the day of that load', () => {
    expect(summary(rawAward({ date: '04/13/2004' })).award_date).toBe('2004-04-13');
  });

  it.each(['id', 'activeAwd'])('refuses a row without %s', (field) => {
    const { [field]: _left, ...rest } = rawAward();
    expect(readAwardRow(rest)).toBeUndefined();
  });

  it.each([null, 'award', 7, []])('refuses %j', (value) => {
    expect(readAwardRow(value)).toBeUndefined();
  });

  it('treats blank and null fields as absent, not as unreadable', () => {
    const blank = Object.fromEntries(
      Object.entries(rawAward()).map(([key, value]) => [key, Array.isArray(value) ? [] : '']),
    );
    const { row, unreadableFields } = read({
      ...blank,
      abstractText: null,
      activeAwd: 'true',
      id: '7100001',
      jrnl: null,
      pi: null,
      title: 'Reef survey',
      transType: 'Contract',
    });
    expect(unreadableFields).toEqual([]);
    const record = toDetail(row, []);
    expect(record.abstract).toBeUndefined();
    expect(record.pi).toBeUndefined();
    expect(record.performance_site).toBeUndefined();
    expect(record.obligated_amount).toBeUndefined();
    expect(record.award_date).toBeUndefined();
  });

  it.each([
    ['a number where text belongs', { awardeeCity: 98105 }, 'awardeeCity', 'awardee.city'],
    ['text where a list belongs', { coPDPI: 'Rowan Achterberg' }, 'coPDPI', 'co_pis'],
    ['an ISO date', { startDate: '2024-10-01' }, 'startDate', 'start_date'],
    ['a date that is not on the calendar', { expDate: '02/30/2027' }, 'expDate', 'expiration_date'],
    [
      'an amount in words',
      { estimatedTotalAmt: 'unknown' },
      'estimatedTotalAmt',
      'estimated_total',
    ],
  ])('leaves out a field with %s and names it', (_case, field, name, output) => {
    const { row, unreadableFields } = read(rawAward(field));
    expect(unreadableFields).toEqual([name]);
    const record = toDetail(row, []);
    const [outer = '', inner] = output.split('.');
    const value = record[outer as keyof typeof record];
    expect(inner ? (value as Record<string, unknown>)[inner] : value).toEqual(
      output === 'co_pis' ? [] : undefined,
    );
    // The rest of the row is still there.
    expect(record.title).toBe('Coral reef recovery after bleaching');
    expect(record.obligated_amount).toBe(500_000);
  });

  it('names every unreadable field of a row', () => {
    const { unreadableFields } = read(
      rawAward({ date: 'July 2024', fundsObligatedAmt: 'n/a', perfCity: 7 }),
    );
    expect(unreadableFields.toSorted()).toEqual(['date', 'fundsObligatedAmt', 'perfCity']);
  });
});

describe('a full record', () => {
  it('holds every field of an award to a university', () => {
    const record = detail(
      rawAward({
        jrnl: [rawPublication()],
        projectOutComesReport: '<p>Corals <b>recover</b>.</p>',
      }),
    );
    expect(record).toEqual({
      abstract: 'This project measures how coral reefs recover after bleaching.',
      active: true,
      alns: ['47.050'],
      award_date: '2024-07-15',
      award_type: 'Standard Grant',
      award_url: 'https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2400001',
      awardee: {
        city: 'NORTHFIELD',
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
      estimated_total: 750_000,
      expiration_date: '2027-09-30',
      former_investigators: [],
      has_project_outcomes: true,
      id: '2400001',
      latest_amendment_date: '2025-08-01',
      managing_program_code: '165000',
      obligated_amount: 500_000,
      obligations_by_fiscal_year: [
        { amount: 300_000, fiscal_year: 2024 },
        { amount: 200_000, fiscal_year: 2025 },
      ],
      performance_site: {
        city: 'NORTHFIELD',
        congressional_district: 'WA07',
        name: 'Northfield State University',
        state: 'WA',
      },
      pi: 'Avery Q Lindqvist',
      program_element_codes: ['165000'],
      program_names: 'BIOLOGICAL OCEANOGRAPHY',
      program_officer: 'Morgan Tellier',
      program_reference_codes: ['1045', '9150'],
      program_reference_names: 'CAREER-Faculty Erly Career Dev, EXP PROG TO STIM COMP RES',
      project_outcomes: 'Corals **recover**.',
      publication_count: 1,
      publications: [
        {
          authors: 'Lindqvist, Avery and Achterberg, Rowan',
          doi: '10.5555/reef.2025.12',
          full_text_url: 'https://par.nsf.gov/biblio/10500001',
          journal: 'Journal of Invented Reefs',
          pages: '221-234',
          title: 'Heat tolerance in branching corals',
          url: 'https://journals.example.com/reefs/12/221',
          volume: '12',
          year: '2025',
        },
      ],
      reported_obligated: 500_000,
      start_date: '2024-10-01',
      terminated: false,
      title: 'Coral reef recovery after bleaching',
    });
    expect(AwardDetailSchema.safeParse(record).success).toBe(true);
  });

  it('leaves the long sections out unless asked, and still counts them', () => {
    const { row } = read(
      rawAward({ jrnl: [rawPublication()], projectOutComesReport: '<p>Corals recover.</p>' }),
    );
    const record = toDetail(row, []);
    expect(record.publications).toBeUndefined();
    expect(record.project_outcomes).toBeUndefined();
    expect(record).toMatchObject({ has_project_outcomes: true, publication_count: 1 });
  });

  it('reads an outcomes report that holds only Word markup as absent', () => {
    const record = detail(
      rawAward({ projectOutComesReport: '<!--[if gte mso 9]><xml><w:WordDocument><w:Vi' }),
    );
    expect(record.has_project_outcomes).toBe(false);
    expect(record.project_outcomes).toBeUndefined();
  });

  it('says that there is a report without converting it', async () => {
    const steps = (paragraphs: number) => {
      const projectOutComesReport = '<p>Corals recover.</p>'.repeat(paragraphs);
      const { row } = read(rawAward({ projectOutComesReport }));
      expect(toSummary(row).has_project_outcomes).toBe(true);
      return countSteps(() => toSummary(row));
    };
    expect(await steps(1_000)).toBe(await steps(1));
  });

  it.each([
    ['37', 'Administratively Terminated Award', true],
    ['12', 'Suspended', false],
  ])('marks status code %s (%s) as terminated: %s', (awdSpAttnCode, awdSpAttnDesc, terminated) => {
    expect(detail(rawAward({ awdSpAttnCode, awdSpAttnDesc }))).toMatchObject({
      nsf_status_note: awdSpAttnDesc,
      terminated,
    });
  });

  it('collapses runs of spaces in names', () => {
    const record = detail(
      rawAward({
        awardeeName: 'Northfield   State  University',
        fundProgramName: 'BIOLOGICAL OCEANOGRAPHY         ',
        poName: 'Morgan   Tellier',
      }),
    );
    expect(record.awardee.name).toBe('Northfield State University');
    expect(record.program_names).toBe('BIOLOGICAL OCEANOGRAPHY');
    expect(record.program_officer).toBe('Morgan Tellier');
  });

  it("leaves out NSF's placeholders for missing names", () => {
    const record = detail(
      rawAward({
        awardeeName: 'DATA NOT AVAILABLE',
        coPDPI: [],
        fundProgramName: 'Data Not Available',
        pdPIName: 'name not available',
        pi: [],
        poName: 'name not available',
      }),
    );
    expect(record.awardee.name).toBeUndefined();
    expect(record.program_names).toBeUndefined();
    expect(record.pi).toBeUndefined();
    expect(record.program_officer).toBeUndefined();
  });

  it('returns codes in upper case, once each', () => {
    const record = detail(
      rawAward({
        managingPec: '017y00',
        progEleCode: '017y00, 017Y00,171400',
        progRefCode: '075z,075Z',
      }),
    );
    expect(record.managing_program_code).toBe('017Y00');
    expect(record.program_element_codes).toEqual(['017Y00', '171400']);
    expect(record.program_reference_codes).toEqual(['075Z']);
  });

  it('keeps a managing program that is missing from the list of elements', () => {
    expect(detail(rawAward({ managingPec: '171400', progEleCode: '165000' }))).toMatchObject({
      managing_program_code: '171400',
      program_element_codes: ['165000'],
    });
  });

  it('leaves out a field NSF adds and contact fields', () => {
    const { row } = read(
      rawAward({ newField: 'marker', perfAddress: 'marker', piEmail: 'marker' }),
    );
    expect(JSON.stringify([row, toSummary(row), toDetail(row, [])])).not.toContain('marker');
  });
});

describe('money', () => {
  const money = (fundsObligated: unknown, fundsObligatedAmt: unknown = '500000') => {
    const record = detail(rawAward({ fundsObligated, fundsObligatedAmt }));
    return {
      obligated: record.obligated_amount,
      reported: record.reported_obligated,
      years: record.obligations_by_fiscal_year.map(({ amount, fiscal_year }) => [
        fiscal_year,
        amount,
      ]),
    };
  };

  it('leaves out a line of an impossible year when the others make up the total', () => {
    // As on award 8920161.
    const lines = ['FY 550 = $1,250,000.00', 'FY 1991 = $300,000.00', 'FY 1992 = $200,000.00'];
    expect(money(lines)).toMatchObject({ obligated: 500_000, reported: 500_000 });
    expect(
      read(rawAward({ fundsObligated: lines, fundsObligatedAmt: '500000' })).row.money?.years,
    ).toEqual([
      { cents: 30_000_000, fiscalYear: 1991 },
      { cents: 20_000_000, fiscalYear: 1992 },
    ]);
    // Otherwise nobody can say what the line stands for.
    for (const fundsObligatedAmt of ['1750000', ''])
      expect(
        read(rawAward({ fundsObligated: lines, fundsObligatedAmt })).row.money,
      ).toBeUndefined();
  });

  it('uses the raw figure without lines, and splits nothing', () => {
    expect(money([])).toEqual({ obligated: 500_000, reported: 500_000, years: [] });
    expect(money(undefined)).toEqual({ obligated: 500_000, reported: 500_000, years: [] });
  });

  it('uses the lines when they add to the raw figure', () => {
    expect(money(['FY 2024 = $300,000.00', 'FY 2025 = $200,000.00'])).toEqual({
      obligated: 500_000,
      reported: 500_000,
      years: [
        [2024, 300_000],
        [2025, 200_000],
      ],
    });
  });

  it('uses the lines when they add to less', () => {
    expect(money(['FY 2024 = $300,000.00', 'FY 2025 = $150,000.50'])).toEqual({
      obligated: 450_000.5,
      reported: 500_000,
      years: [
        [2024, 300_000],
        [2025, 150_000.5],
      ],
    });
  });

  it('uses the lines when they exceed the raw figure by $1 at most', () => {
    expect(money(['FY 2024 = $500,001.00'])).toMatchObject({
      obligated: 500_001,
      years: [[2024, 500_001]],
    });
  });

  it('uses the raw figure, and splits nothing, when the lines add to more', () => {
    expect(money(['FY 2024 = $500,001.01'])).toEqual({
      obligated: 500_000,
      reported: 500_000,
      years: [],
    });
  });

  it.each(['FY 2025 = -$50,000.00', 'FY 2025 = $-50,000.00'])('subtracts %s', (line) => {
    expect(money(['FY 2024 = $400,000.00', line])).toMatchObject({
      obligated: 350_000,
      years: [
        [2024, 400_000],
        [2025, -50_000],
      ],
    });
  });

  it('adds cents exactly', () => {
    expect(
      money(['FY 2023 = $0.10', 'FY 2024 = $0.20', 'FY 2025 = $1,234,567.89'], '2000000').obligated,
    ).toBe(1_234_568.19);
  });

  it('keeps an award of nothing apart from an award of unknown size', () => {
    expect(money(['FY 2024 = $0.00'], '0')).toMatchObject({ obligated: 0, reported: 0 });
    expect(money([], '')).toEqual({ obligated: undefined, reported: undefined, years: [] });
  });

  it.each([
    ['a line in another format', ['FY 2024 = $300,000.00', '2025: 200000'], '500000'],
    ['a line without an amount', ['FY 2024 = $'], '500000'],
    ['a line that is not text', [{ amount: 300_000, year: 2024 }], '500000'],
    ['lines that are not a list', 'FY 2024 = $300,000.00', '500000'],
    ['a raw figure in words', ['FY 2024 = $300,000.00'], 'pending'],
    ['a raw figure that is not text', ['FY 2024 = $300,000.00'], 500_000],
  ])('is unknown with %s', (_case, lines, total) => {
    const raw = rawAward({ fundsObligated: lines, fundsObligatedAmt: total });
    expect(read(raw).unreadableFields).toEqual([expect.stringMatching(/^fundsObligated(?:Amt)?$/)]);
    expect(read(raw).row.money).toBeUndefined();
    expect(summary(raw).obligated_amount).toBeUndefined();
    expect(detail(raw)).toMatchObject({
      obligations_by_fiscal_year: [],
      title: expect.any(String),
    });
    expect(detail(raw).obligated_amount).toBeUndefined();
  });

  it('skips null and empty lines', () => {
    expect(money([null, '', 'FY 2024 = $300,000.00'])).toMatchObject({ obligated: 300_000 });
  });

  it('skips a line of spaces', () => {
    expect(money(['  ', 'FY 2024 = $300,000.00'])).toMatchObject({ obligated: 300_000 });
  });

  it('leaves out an estimated total of 0', () => {
    expect(detail(rawAward({ estimatedTotalAmt: '0' })).estimated_total).toBeUndefined();
    expect(detail(rawAward({ estimatedTotalAmt: '0.00' })).estimated_total).toBeUndefined();
  });
});

describe('investigators', () => {
  const people = (overrides: RawAward) => {
    const { co_pis, former_investigators, pi } = summary(rawAward(overrides));
    return { co_pis, former_investigators, pi };
  };

  it('drops the address after each name, and the word null in its place', () => {
    expect(
      people({
        coPDPI: ['Rowan Achterberg null', 'Sasha  Oyelaran-Finch soyelaran@example.edu'],
        pi: ['Avery Q Lindqvist null'],
      }),
    ).toEqual({
      co_pis: ['Rowan Achterberg', 'Sasha Oyelaran-Finch'],
      former_investigators: [],
      pi: 'Avery Q Lindqvist',
    });
  });

  it('keeps a person whose name is Null', () => {
    expect(people({ coPDPI: ['Jordan Null jnull@example.edu'] }).co_pis).toEqual(['Jordan Null']);
  });

  it('lists former investigators apart, without the suffix', () => {
    expect(
      people({
        coPDPI: ['Rowan Achterberg (Former) rachterberg@example.edu', 'Sasha Oyelaran null'],
        pi: ['Avery Q Lindqvist alindqvist@example.edu', 'Noor Vasquez-Hale (Former) null'],
      }),
    ).toEqual({
      co_pis: ['Sasha Oyelaran'],
      former_investigators: ['Noor Vasquez-Hale', 'Rowan Achterberg'],
      pi: 'Avery Q Lindqvist',
    });
  });

  it('does not call an investigator former who is still on the award in another role', () => {
    expect(
      people({
        coPDPI: ['Noor Vasquez-Hale null', 'Rowan Achterberg (Former) null'],
        pi: [
          'Avery Q Lindqvist null',
          'Noor Vasquez-Hale (Former) null',
          'Avery Q Lindqvist (Former) null',
        ],
      }),
    ).toEqual({
      co_pis: ['Noor Vasquez-Hale'],
      former_investigators: ['Rowan Achterberg'],
      pi: 'Avery Q Lindqvist',
    });
  });

  it('lists a second current investigator as a co-investigator', () => {
    expect(
      people({
        coPDPI: [],
        pi: ['Avery Q Lindqvist alindqvist@example.edu', 'Noor Vasquez-Hale nvasquez@example.edu'],
      }),
    ).toEqual({ co_pis: ['Noor Vasquez-Hale'], former_investigators: [], pi: 'Avery Q Lindqvist' });
  });

  it('takes the name from pi[] when pdPIName is blank', () => {
    expect(people({ coPDPI: [], pdPIName: '' })).toEqual({
      co_pis: [],
      former_investigators: [],
      pi: 'Avery Q Lindqvist',
    });
  });

  it('gives no investigator when only co-investigators are named', () => {
    expect(people({ pdPIName: '', pi: [] })).toEqual({
      co_pis: ['Rowan Achterberg'],
      former_investigators: [],
      pi: undefined,
    });
  });

  it("leaves out NSF's placeholder names in pi[] and coPDPI[]", () => {
    expect(
      people({
        coPDPI: ['DATA NOT AVAILABLE null', 'name not available (Former) null'],
        pdPIName: 'name not available',
        pi: ['name not available null'],
      }),
    ).toEqual({ co_pis: [], former_investigators: [], pi: undefined });
  });
});

describe('an awardee', () => {
  const holder = (raw: RawAward) => {
    const { awardee, performance_site } = detail(raw);
    return { awardee, site: performance_site };
  };
  const PERSON = { kind: 'person', name: 'Marisol Vantongeren', state: 'VT' };

  it.each([
    ['their name in reverse', 'Vantongeren, Marisol'],
    ['their name in capitals', 'MARISOL VANTONGEREN'],
    ['their name with accents and punctuation', 'Vantongerén,  Marisol.'],
    ['their name without the space', 'MarisolVantongeren'],
    ["NSF's placeholder", 'Fellowships'],
    ["NSF's placeholder in capitals", 'FELLOWSHIPS '],
    ['nothing', ''],
  ])('who is a fellow has no site when NSF gives %s', (_case, perfLocation) => {
    expect(holder(rawFellow({ perfLocation }))).toEqual({ awardee: PERSON, site: undefined });
  });

  it('who is a fellow keeps the name and state of a host institution, never its city or district', () => {
    expect(
      holder(
        rawFellow({
          perfCity: 'RIVERBEND',
          perfDistrictCode: 'MA05',
          perfLocation: 'Riverbend Institute',
          perfStateCode: 'MA',
        }),
      ),
    ).toEqual({ awardee: PERSON, site: { name: 'Riverbend Institute', state: 'MA' } });
  });

  it('who is a fellow is a person although the surname is not in the awardee name', () => {
    const { awardee } = holder(
      rawFellow({
        awardeeAddress: '1 ELM ST',
        awardeeName: 'Marisol V.',
        piLastName: 'Vantongeren',
      }),
    );
    expect(awardee).toEqual({ kind: 'person', name: 'Marisol V.', state: 'VT' });
  });

  it.each([
    ['no name and no address', { awardeeAddress: '', awardeeName: 'DATA NOT AVAILABLE' }],
    ["NSF's name for a traveler", { awardeeAddress: '', awardeeName: 'Travel Award' }],
    ["NSF's name for a person", { awardeeAddress: '', awardeeName: 'INDIVIDUAL AWARD' }],
    ['the surname in its name', { awardeeName: 'Lindqvist, Avery Q' }],
    [
      'the surname of several words in its name',
      { awardeeName: 'Ana De La Cruz', piLastName: 'De La Cruz' },
    ],
    ['the surname with an accent in its name', { awardeeName: 'Ana Munoz', piLastName: 'Muñoz' }],
  ])('without a UEI is a person with %s, so the city is withheld', (_case, overrides) => {
    const { awardee, site } = holder(rawAward({ ueiNumber: '', ...overrides }));
    expect(awardee).toMatchObject({ kind: 'person', state: 'WA' });
    expect(awardee.city).toBeUndefined();
    expect(site?.city).toBeUndefined();
    expect(site?.congressional_district).toBeUndefined();
  });

  it.each([
    ['a small company', 'Tidepool Instruments LLC', 'Lindqvist'],
    ['a company whose name only starts with the surname', 'Lindqvistson Marine LLC', 'Lindqvist'],
    ['named for travel', 'Courtesy Travel Service', 'Lindqvist'],
  ])('without a UEI is an organization when it is %s', (_case, awardeeName, piLastName) => {
    const raw = rawAward({ awardeeName, piLastName, ueiNumber: '' });
    // NSF often has no address for an organization in awards from before about 2000.
    expect(holder({ ...raw, awardeeAddress: '' }).awardee.kind).toBe('organization');
    expect(holder(raw).awardee).toMatchObject({
      city: 'NORTHFIELD',
      kind: 'organization',
    });
  });

  it('with a UEI is an organization whatever its name and award type', () => {
    expect(
      holder(rawAward({ awardeeName: 'Lindqvist Marine LLC', transType: 'Fellowship Award' }))
        .awardee,
    ).toMatchObject({ city: 'NORTHFIELD', kind: 'organization', uei: 'ABCDEFGHJKL1' });
  });
});

describe('a performance site', () => {
  const site = (overrides: RawAward) => detail(rawAward(overrides)).performance_site;

  it('has no district when NSF gives only the state', () => {
    expect(site({ perfDistrictCode: 'WA' })).toEqual({
      city: 'NORTHFIELD',
      name: 'Northfield State University',
      state: 'WA',
    });
  });

  it('keeps an at-large district', () => {
    expect(site({ perfDistrictCode: 'AK00' })?.congressional_district).toBe('AK00');
  });

  it('can be a name alone', () => {
    expect(site({ perfCity: '', perfDistrictCode: '', perfStateCode: '' })).toEqual({
      name: 'Northfield State University',
    });
  });
});

describe('a publication', () => {
  it.each([
    ['bare', '10.5555/Reef.12'],
    ['a doi: prefix', 'doi:10.5555/reef.12'],
    ['a DOI: prefix and a space', 'DOI: 10.5555/reef.12'],
    ['DOI and a space', 'DOI 10.5555/reef.12'],
    ['a resolver link', 'https://doi.org/10.5555/reef.12'],
    ['an old resolver link', 'http://dx.doi.org/10.5555/reef.12'],
    ['a resolver link in capitals', 'HTTPS://DOI.ORG/10.5555/REEF.12'],
    ['a resolver link without a scheme', 'doi.org/10.5555/reef.12'],
    ['a doubled resolver link', 'https://doi.org/https://doi.org/10.5555/reef.12'],
    ['a doubled resolver link of two kinds', 'https://doi.org/http://dx.doi.org/10.5555/reef.12'],
    ['a resolver link before a doi: prefix', 'https://doi.org/doi:10.5555/reef.12'],
    ['a trailing note', '10.5555/reef.12 (in press)'],
    ['a trailing period', '10.5555/reef.12.'],
    ['a trailing comma', '10.5555/reef.12,'],
    ['a trailing semicolon', '10.5555/reef.12;'],
    ['spaces around it', '  10.5555/reef.12  '],
  ])('has a DOI from %s', (_case, dgtlObjId) => {
    const { doi, other_identifier } = publication({ dgtlObjId }) ?? {};
    expect(doi).toBe('10.5555/reef.12');
    expect(other_identifier).toBeUndefined();
  });

  it.each([
    ['an ISSN', '0028-0836'],
    ["a publisher's link", 'https://journals.example.com/reefs/10.5555/12'],
    ['a registrant that is too short', '10.555/reef.12'],
    ['a DOI without a suffix', '10.5555/'],
    ['a word', 'Pending'],
  ])('keeps %s as another identifier', (_case, dgtlObjId) => {
    const { doi, other_identifier } = publication({ dgtlObjId }) ?? {};
    expect(doi).toBeUndefined();
    expect(other_identifier).toBe(dgtlObjId);
  });

  it.each(['', '  ', 'https://doi.org/', 'http://dx.doi.org/', 'doi:'])(
    'has no identifier when NSF gives %j',
    (dgtlObjId) => {
      const { doi, other_identifier } = publication({ dgtlObjId }) ?? {};
      expect([doi, other_identifier]).toEqual([undefined, undefined]);
    },
  );

  it.each([
    ['221', '234', '221-234'],
    ['221', '', '221'],
    ['', '234', '234'],
    ['221', '221', '221'],
    ['221-234', '234', '221-234'],
    ['e1001', 'e1012', 'e1001-e1012'],
    ['', '', undefined],
  ])('joins pages %j and %j', (artPageNum, endPageNum, pages) => {
    expect(publication({ artPageNum, endPageNum })?.pages).toBe(pages);
  });

  it('can lack every field', () => {
    const { publication_count, publications } = detail(rawAward({ jrnl: [{}] }));
    expect(publication_count).toBe(1);
    expect(JSON.parse(JSON.stringify(publications))).toEqual([{}]);
  });

  it('is read when NSF sends its numbers as numbers', () => {
    const raw = rawAward({
      jrnl: [
        rawPublication({
          artPageNum: 221,
          endPageNum: 234,
          jrnlVol: 12,
          jrnlYr: 2014,
          parPblcId: 10_500_001,
        }),
        rawPublication(),
      ],
    });
    expect(read(raw).unreadableFields).toEqual([]);
    expect(detail(raw).publications).toMatchObject([
      {
        full_text_url: 'https://par.nsf.gov/biblio/10500001',
        pages: '221-234',
        volume: '12',
        year: '2014',
      },
      { year: '2025' },
    ]);
  });

  it('has contact details masked in each text field', () => {
    const contact = 'by alindqvist@example.edu or 206-555-0100';
    const masked = 'by [email withheld] or [phone withheld]';
    expect(
      publication({
        artPageNum: contact,
        artTitl: contact,
        auth: contact,
        dgtlObjId: contact,
        endPageNum: '',
        jrnlTitl: contact,
        jrnlVol: contact,
        jrnlYr: contact,
      }),
    ).toMatchObject({
      authors: masked,
      journal: masked,
      other_identifier: masked,
      pages: masked,
      title: masked,
      volume: masked,
      year: masked,
    });
  });

  it('has no DOI when what looks like one holds an address', () => {
    const cited = publication({ dgtlObjId: '10.5555/alindqvist@example.edu' });
    expect(cited?.doi).toBeUndefined();
    expect(cited?.other_identifier).toContain('[email withheld]');
    expect(JSON.stringify(cited)).not.toContain('example.edu');
  });

  it('keeps an old DOI that ends in @', () => {
    const doi = '10.5555/(sici)1097-4571(1999)50:1<3::aid-reef2>3.0.co;2-@';
    expect(publication({ dgtlObjId: doi })?.doi).toBe(doi);
  });

  it.each([
    'https://example.edu/~alindqvist@example.edu/reefs.pdf',
    'https://example.edu/reefs?to=alindqvist%40example.edu',
    'mailto:alindqvist@example.edu',
    'https://example.edu/reefs?tel=206-555-0100',
    'https://example.edu/reefs?to=alindqvist%EF%BC%A0example.edu',
  ])('drops the link %s', (srceUri) => {
    expect(publication({ srceUri })?.url).toBeUndefined();
  });

  it.each([
    'https://journals.example.edu/reefs/206/555-0100',
    'https://doi.org/10.5555/206/555-0100',
    'http://www.example.edu/reefs/221-234%202014.pdf',
  ])('keeps the link %s, whose digits are no phone number', (srceUri) => {
    expect(publication({ srceUri })?.url).toBe(srceUri);
  });

  it.each(['javascript:alert(1)', 'not a link', '/reefs.pdf'])(
    'drops %s, which is no web address',
    (srceUri) => {
      expect(publication({ srceUri })?.url).toBeUndefined();
    },
  );
});

describe('a summary', () => {
  it('holds what a list of results shows', () => {
    const record = summary(rawAward());
    expect(AwardSummarySchema.safeParse(record).success).toBe(true);
    expect(record.abstract_snippet).toBe(
      'This project measures how coral reefs recover after bleaching.',
    );
    for (const field of ['abstract', 'estimated_total', 'publications', 'performance_site'])
      expect(record).not.toHaveProperty(field);
    expect(record.awardee).not.toHaveProperty('parent_uei');
  });

  it('has contact details masked in the title', () => {
    expect(summary(rawAward({ title: 'Reefs, contact alindqvist@example.edu' })).title).toBe(
      'Reefs, contact [email withheld]',
    );
  });

  describe('snippet', () => {
    const snippet = (abstractText: string | undefined) =>
      summary(rawAward({ abstractText })).abstract_snippet;

    it('is absent without an abstract', () => {
      expect(snippet(undefined)).toBeUndefined();
      expect(snippet('   ')).toBeUndefined();
    });

    it('is the whole abstract up to 300 characters, on one line', () => {
      expect(snippet('Corals\n  bleach.')).toBe('Corals bleach.');
      expect(snippet('a'.repeat(300))).toBe('a'.repeat(300));
    });

    it('is the first 300 characters of a longer one, with an ellipsis', () => {
      expect(snippet(`${'a'.repeat(300)}b`)).toBe(`${'a'.repeat(300)}…`);
      expect(snippet(`${'a'.repeat(299)} b`)).toBe(`${'a'.repeat(299)}…`);
    });

    it('does not split a character that takes two code units', () => {
      expect(snippet(`${'a'.repeat(299)}🪸 reef`)).toBe(`${'a'.repeat(299)}…`);
    });

    it('shows no part of an address that the cut would fall in', () => {
      for (let lead = 270; lead <= 300; lead++) {
        const text = snippet(`${'a'.repeat(lead - 1)} alindqvist@example.edu wrote this.`);
        expect(text).not.toMatch(/alind|example/);
      }
    });
  });
});
