/**
 * @fileoverview Tests for the totals and groups of an analysis, on sets small enough to add up by
 * hand. Every row goes through the mapper, so the money rules are part of what is tested.
 * @module tests/services/cohort/breakdowns.test
 */

import { describe, expect, it } from 'vitest';
import {
  type BreakdownScope,
  type Group,
  isCollaborativeTitle,
  summarize,
  totaledRows,
} from '@/services/cohort/breakdowns.js';
import { type RawAward, rawAward, rawFellow, rawHistorical } from '../../helpers/award-rows.js';
import { cohortRow } from '../../helpers/cohort-rows.js';

function breakDown(raws: RawAward[], scope: Partial<BreakdownScope> = {}) {
  return summarize(raws.map(cohortRow), { leavesOutPeople: false, programs: new Set(), ...scope });
}

/** Money with one line, all of it in fiscal year 2025. */
const worth = (dollars: number): RawAward => ({
  fundsObligated: [`FY 2025 = $${dollars}`],
  fundsObligatedAmt: String(dollars),
});

const RIVERBEND: RawAward = {
  awardeeName: 'Riverbend Institute',
  awardeeStateCode: 'OR',
  dirAbbr: 'MPS',
  divAbbr: 'DMS',
  managingPec: '118100',
  orgCodeDir: '03000000',
  orgCodeDiv: '03040000',
  orgLongName: 'Directorate for Mathematical and Physical Sciences',
  orgLongName2: 'Division Of Mathematical Sciences',
  progEleCode: '118100',
  fundProgramName: 'APPLIED INVENTION',
  ueiNumber: 'ABCDEFGHJKL3',
};

/** `[key, awards, cents]` of each group, in order. */
const figuresOf = (groups: Group[]) =>
  groups.map(({ awardCount, cents, key }) => [key, awardCount, cents]);
/** `[key, label]` of each group, in order. */
const labelsOf = (groups: Group[]) => groups.map(({ key, label }) => [key, label]);

describe('a small set', () => {
  const awards = [
    rawAward({
      date: '09/30/2024',
      fundsObligated: ['FY 2024 = $300,000.00', 'FY 2025 = $200,000.00'],
      id: '2400001',
    }),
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
      fundsObligated: ['FY 2025 = $80,000.00', 'FY 2026 = -$5,000.25'],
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
    rawAward({ fundsObligated: ['FY 2024: 900000'], id: '2400006' }),
  ];
  const result = breakDown(awards);

  it('is totaled without the award whose money cannot be read', () => {
    expect(result).toMatchObject({
      awardsTotaled: 5,
      cents: 85_300_025,
      medianCents: 10_000_050,
      terminated: { awardCount: 1, cents: 7_499_975 },
      unallocatedCents: 4_000_000,
      undatedCount: 0,
      unreadable: ['2400006'],
    });
  });

  it('is split by the year NSF committed the money', () => {
    expect(result.byObligationYear).toEqual([
      { awardCount: 2, cents: 43_800_000, fiscalYear: 2024 },
      { awardCount: 3, cents: 38_000_050, fiscalYear: 2025 },
      { awardCount: 1, cents: -500_025, fiscalYear: 2026 },
    ]);
  });

  it('is split by the year of the award with its whole money', () => {
    expect(result.byAwardYear).toEqual([
      { awardCount: 2, cents: 63_800_000, fiscalYear: 2024 },
      { awardCount: 3, cents: 21_500_025, fiscalYear: 2025 },
    ]);
  });

  it('is split by organization, program, awardee, state, and type, largest first', () => {
    expect(figuresOf(result.byDirectorate)).toEqual([
      ['06000000', 3, 73_800_050],
      ['03000000', 2, 11_499_975],
    ]);
    expect(figuresOf(result.byDivision)).toEqual([
      ['06040000', 3, 73_800_050],
      ['03040000', 2, 11_499_975],
    ]);
    expect(figuresOf(result.byProgram)).toEqual([
      ['165000', 3, 73_800_050],
      ['118100', 2, 11_499_975],
    ]);
    expect(figuresOf(result.byAwardee)).toEqual([
      ['ABCDEFGHJKL1', 2, 60_000_050],
      ['individuals', 1, 13_800_000],
      ['ABCDEFGHJKL3', 2, 11_499_975],
    ]);
    expect(figuresOf(result.byState)).toEqual([
      ['WA', 2, 60_000_050],
      ['VT', 1, 13_800_000],
      ['OR', 2, 11_499_975],
    ]);
    expect(figuresOf(result.byAwardType)).toEqual([
      ['Standard Grant', 3, 61_499_975],
      ['Fellowship Award', 1, 13_800_000],
      ['Continuing Grant', 1, 10_000_050],
    ]);
  });

  it('says what each key stands for', () => {
    expect(labelsOf(result.byDirectorate)).toEqual([
      ['06000000', 'GEO: Directorate for Geosciences'],
      ['03000000', 'MPS: Directorate for Mathematical and Physical Sciences'],
    ]);
    expect(labelsOf(result.byDivision)).toEqual([
      ['06040000', 'OCE: Division Of Ocean Sciences'],
      ['03040000', 'DMS: Division Of Mathematical Sciences'],
    ]);
    expect(labelsOf(result.byProgram)).toEqual([
      ['165000', 'BIOLOGICAL OCEANOGRAPHY'],
      ['118100', 'APPLIED INVENTION'],
    ]);
    expect(labelsOf(result.byAwardee)).toEqual([
      ['ABCDEFGHJKL1', 'Northfield State University'],
      ['individuals', 'Awards to individuals'],
      ['ABCDEFGHJKL3', 'Riverbend Institute'],
    ]);
    expect(labelsOf(result.byState)).toEqual([
      ['WA', 'Washington'],
      ['VT', 'Vermont'],
      ['OR', 'Oregon'],
    ]);
    // The key says it already.
    expect(result.byAwardType.map(({ label }) => label)).toEqual([undefined, undefined, undefined]);
  });

  it('is the same in any order', () => {
    const [first, second, ...rest] = awards.map(cohortRow);
    const scope = { leavesOutPeople: false, programs: new Set<string>() };
    for (const order of [
      [...rest, second!, first!],
      [second!, ...rest.toReversed(), first!],
    ])
      expect(summarize(order, scope)).toEqual(result);
  });
});

describe('float32 rounding tolerance in fiscal-year and whole-life totals', () => {
  const LARGE_FY2025: RawAward[] = [
    rawAward({
      id: '1647375',
      fundsObligated: [
        'FY 2016 = $12,385,000.00',
        'FY 2017 = $44,941,328.00',
        'FY 2018 = $38,550,000.00',
        'FY 2019 = $45,210,000.00',
        'FY 2020 = $41,268,500.00',
        'FY 2021 = $48,680,000.00',
        'FY 2022 = $50,627,000.00',
        'FY 2023 = $53,113,656.00',
        'FY 2024 = $59,035,864.00',
        'FY 2025 = $54,760,000.00',
        'FY 2026 = $48,430,000.00',
      ],
      fundsObligatedAmt: '497001344',
    }),
    rawAward({
      id: '1647378',
      fundsObligated: [
        'FY 2016 = $426,592.00',
        'FY 2017 = $31,672,862.00',
        'FY 2018 = $39,960,000.00',
        'FY 2019 = $41,152,500.00',
        'FY 2020 = $34,481,792.00',
        'FY 2021 = $36,020,000.00',
        'FY 2022 = $36,149,936.00',
        'FY 2023 = $54,698,032.00',
        'FY 2024 = $50,167,560.00',
        'FY 2025 = $54,087,272.00',
        'FY 2026 = $55,302,884.00',
      ],
      fundsObligatedAmt: '434119424',
    }),
    rawAward({
      id: '2334267',
      fundsObligated: [
        'FY 2023 = $3,000,000.00',
        'FY 2024 = $8,661,255.00',
        'FY 2025 = $7,000,000.00',
        'FY 2026 = $21,202,812.00',
      ],
      fundsObligatedAmt: '39864064',
    }),
    // True mismatch (+$13,708) stays unsplit.
    rawAward({
      id: '2334508',
      fundsObligated: ['FY 2025 = $113,708.00'],
      fundsObligatedAmt: '100000',
    }),
  ];

  it('includes large float32-rounded awards in fiscal_year totals and keeps true mismatches unsplit', () => {
    const fy2025 = breakDown(LARGE_FY2025, { fiscalYear: 2025 });
    expect(fy2025.awardsTotaled).toBe(3);
    expect(fy2025.cents).toBe((54_760_000 + 54_087_272 + 7_000_000) * 100);
    expect(fy2025.unsplit).toEqual({ awardCount: 1, cents: 10_000_000 });

    const wholeLife = breakDown(LARGE_FY2025);
    const byYearSum = wholeLife.byObligationYear.reduce((sum, { cents }) => sum + cents, 0);
    expect(wholeLife.unallocatedCents).toBe(10_000_000);
    expect(byYearSum + (wholeLife.unallocatedCents ?? 0)).toBe(wholeLife.cents);
  });
});

describe('no awards', () => {
  it('total zero, and have no median', () => {
    const result = breakDown([]);
    expect(result).toMatchObject({
      awardsTotaled: 0,
      cents: 0,
      coFunded: { awardCount: 0, cents: 0 },
      collaborativeAwards: 0,
      terminated: { awardCount: 0, cents: 0 },
      unallocatedCents: 0,
      undatedCount: 0,
      unreadable: [],
    });
    expect(result.medianCents).toBeUndefined();
    for (const list of [
      result.byAwardee,
      result.byAwardType,
      result.byAwardYear,
      result.byDirectorate,
      result.byDivision,
      result.byObligationYear,
      result.byProgram,
      result.byState,
    ])
      expect(list).toEqual([]);
  });
});

describe('a fiscal year', () => {
  it.each([
    ['09/30/2024', 2024],
    ['10/01/2024', 2025],
    ['12/31/2024', 2025],
    ['01/01/2025', 2025],
    ['09/30/2025', 2025],
    ['10/01/1999', 2000],
  ])('of an award made on %s is %i', (date, fiscalYear) => {
    expect(breakDown([rawAward({ date })]).byAwardYear).toEqual([
      { awardCount: 1, cents: 50_000_000, fiscalYear },
    ]);
  });

  it('counts an award once when NSF has several lines for that year', () => {
    const result = breakDown([
      rawAward({
        fundsObligated: [
          'FY 2024 = $0.10',
          'FY 2024 = $0.20',
          'FY 2025 = $1.00',
          'FY 2024 = -$0.05',
        ],
        fundsObligatedAmt: '2',
      }),
    ]);
    expect(result.byObligationYear).toEqual([
      { awardCount: 1, cents: 25, fiscalYear: 2024 },
      { awardCount: 1, cents: 100, fiscalYear: 2025 },
    ]);
  });

  it('does not count an award whose lines for it cancel out', () => {
    const result = breakDown([
      rawAward({
        fundsObligated: ['FY 2024 = $9.00', 'FY 2025 = $5.00', 'FY 2025 = -$5.00'],
        fundsObligatedAmt: '9',
        id: '2400001',
      }),
      rawAward({ ...worth(7), id: '2400002' }),
      rawAward({
        fundsObligated: ['FY 2023 = $0.00', 'FY 2024 = $1.00', 'FY 2025 = -$0.50'],
        fundsObligatedAmt: '1',
        id: '2400003',
      }),
    ]);
    expect(result.byObligationYear).toEqual([
      { awardCount: 2, cents: 1_000, fiscalYear: 2024 },
      { awardCount: 2, cents: 650, fiscalYear: 2025 },
    ]);
    expect(result).toMatchObject({ awardsTotaled: 3, cents: 1_650 });
  });

  it('comes from NSF’s lines, not from the date of the award', () => {
    const result = breakDown([
      rawAward({ date: '07/15/2019', fundsObligated: ['FY 2022 = $7.00'], fundsObligatedAmt: '7' }),
    ]);
    expect(result.byObligationYear.map((year) => year.fiscalYear)).toEqual([2022]);
    expect(result.byAwardYear.map((year) => year.fiscalYear)).toEqual([2019]);
  });

  it('is unknown for an award without a date, which every other figure still counts', () => {
    const result = breakDown([
      rawAward({ ...worth(10), date: '', id: '2400001' }),
      rawAward({ ...worth(20), date: 'July 2024', id: '2400002' }),
      rawAward({ ...worth(5), id: '2400003' }),
    ]);
    expect(result).toMatchObject({ awardsTotaled: 3, cents: 3_500, undatedCount: 2 });
    expect(result.byAwardYear).toEqual([{ awardCount: 1, cents: 500, fiscalYear: 2024 }]);
    expect(result.byObligationYear).toEqual([{ awardCount: 3, cents: 3_500, fiscalYear: 2025 }]);
  });
});

describe('money', () => {
  it.each<[string, RawAward, number, number]>([
    [
      'without lines is NSF’s total, not split by year',
      { fundsObligated: [], fundsObligatedAmt: '700' },
      70_000,
      70_000,
    ],
    [
      'whose lines add to less is the lines',
      { fundsObligated: ['FY 2024 = $600.00'], fundsObligatedAmt: '700' },
      60_000,
      0,
    ],
    [
      'whose lines exceed the total by a dollar is the lines',
      { fundsObligated: ['FY 2024 = $701.00'], fundsObligatedAmt: '700' },
      70_100,
      0,
    ],
    [
      'whose lines exceed the total by more is the total, not split by year',
      { fundsObligated: ['FY 2024 = $701.01'], fundsObligatedAmt: '700' },
      70_000,
      70_000,
    ],
    [
      'that NSF took back altogether is nothing',
      { fundsObligated: ['FY 2023 = $700.00', 'FY 2024 = $-700.00'], fundsObligatedAmt: '700' },
      0,
      0,
    ],
  ])('%s', (_case, money, cents, unallocatedCents) => {
    const result = breakDown([rawAward(money)]);
    expect(result).toMatchObject({ awardsTotaled: 1, cents, medianCents: cents, unallocatedCents });
    const byYear = result.byObligationYear.reduce((sum, year) => sum + year.cents, 0);
    expect(byYear).toBe(cents - unallocatedCents);
  });

  it('that NSF leaves blank counts as an award with no money', () => {
    const result = breakDown([
      rawAward({ fundsObligated: [], fundsObligatedAmt: '', id: '2400001' }),
      rawAward({ ...worth(30), id: '2400002' }),
      rawAward({ ...worth(50), id: '2400003' }),
    ]);
    expect(result).toMatchObject({
      awardsTotaled: 3,
      cents: 8_000,
      medianCents: 3_000,
      unallocatedCents: 0,
      unreadable: [],
    });
    expect(figuresOf(result.byAwardee)).toEqual([['ABCDEFGHJKL1', 3, 8_000]]);
  });

  it('that cannot be read leaves the award out of every list', () => {
    const result = breakDown([
      rawAward({ ...worth(30), id: '2400001' }),
      rawAward({
        ...RIVERBEND,
        awdSpAttnCode: '37',
        date: '07/15/2010',
        fundsObligatedAmt: 'pending',
        id: '2400002',
        transType: 'Contract',
      }),
    ]);
    expect(result.unreadable).toEqual(['2400002']);
    expect(result).toMatchObject({
      awardsTotaled: 1,
      cents: 3_000,
      terminated: { awardCount: 0, cents: 0 },
      undatedCount: 0,
    });
    expect(result.byAwardYear).toEqual([{ awardCount: 1, cents: 3_000, fiscalYear: 2024 }]);
    expect(JSON.stringify(result)).not.toMatch(/ABCDEFGHJKL3|03000000|118100|Contract|"OR"/);
  });

  it.each([
    ['one award', [70], 7_000],
    ['an odd number of awards', [10, 70, 20], 2_000],
    ['an even number, between the middle two', [10, 20, 40, 900], 3_000],
    ['an even number, to the cent', [0.1, 0.3], 20],
  ])('has a median for %s', (_case, amounts, medianCents) => {
    const awards = amounts.map((amount, index) =>
      rawAward({
        fundsObligated: [`FY 2025 = $${amount.toFixed(2)}`],
        fundsObligatedAmt: String(Math.ceil(amount)),
        id: String(2_400_000 + index),
      }),
    );
    expect(breakDown(awards).medianCents).toBe(medianCents);
  });
});

describe('a list of groups', () => {
  it('puts equal amounts in the order of their keys', () => {
    const awards = ['WA', 'AK', 'OR', 'TX'].map((awardeeStateCode, index) =>
      rawAward({
        ...worth(awardeeStateCode === 'TX' ? 9 : 5),
        awardeeStateCode,
        id: String(2_400_000 + index),
      }),
    );
    expect(figuresOf(breakDown(awards).byState)).toEqual([
      ['TX', 1, 900],
      ['AK', 1, 500],
      ['OR', 1, 500],
      ['WA', 1, 500],
    ]);
  });

  it('puts a group that gave money back last', () => {
    const awards = [
      rawAward({
        awardeeStateCode: 'AK',
        fundsObligated: ['FY 2025 = -$5.00'],
        fundsObligatedAmt: '10',
        id: '2400001',
      }),
      rawAward({
        awardeeStateCode: 'WA',
        fundsObligated: [],
        fundsObligatedAmt: '',
        id: '2400002',
      }),
    ];
    expect(figuresOf(breakDown(awards).byState)).toEqual([
      ['WA', 1, 0],
      ['AK', 1, -500],
    ]);
  });

  it('gathers awards without a code or name under an empty key', () => {
    const result = breakDown([
      rawAward({
        awardeeName: '',
        awardeeStateCode: '',
        managingPec: '',
        orgCodeDir: '',
        orgCodeDiv: '',
        ueiNumber: '',
      }),
    ]);
    for (const list of [
      result.byAwardee,
      result.byDirectorate,
      result.byDivision,
      result.byProgram,
      result.byState,
    ])
      expect(list).toEqual([{ awardCount: 1, cents: 50_000_000, key: '', label: 'Not given' }]);
  });

  it('has no label for a state NSF alone knows', () => {
    expect(labelsOf(breakDown([rawAward({ awardeeStateCode: 'QQ' })]).byState)).toEqual([
      ['QQ', undefined],
    ]);
  });
});

describe('a label', () => {
  const names = [
    ['2400001', '07/15/2008', 'Northfield Univ: AWDS MADE PRIOR MAY 2010'],
    ['2400002', '07/15/2025', 'Northfield State University'],
    ['2400003', '07/15/2016', 'Northfield College'],
  ] as const;

  it('comes from the newest award of the group, whatever the order of the rows', () => {
    const awards = names.map(([id, date, name]) =>
      rawAward({ awardeeName: name, date, id, orgLongName: `${name} Directorate` }),
    );
    for (const order of [awards, awards.toReversed()]) {
      const result = breakDown(order);
      expect(labelsOf(result.byAwardee)).toEqual([['ABCDEFGHJKL1', 'Northfield State University']]);
      expect(labelsOf(result.byDirectorate)).toEqual([
        ['06000000', 'GEO: Northfield State University Directorate'],
      ]);
    }
  });

  it('comes from a dated award before one without a date', () => {
    const awards = [
      rawAward({ awardeeName: 'Undated Name', date: '', id: '2400001' }),
      rawAward({ awardeeName: 'Dated Name', date: '07/15/1998', id: '2400002' }),
    ];
    expect(labelsOf(breakDown(awards).byAwardee)).toEqual([['ABCDEFGHJKL1', 'Dated Name']]);
  });

  it('is not lost when the newest award lacks the name', () => {
    const awards = [
      rawAward({ date: '07/15/2020', id: '2400001' }),
      rawAward({ awardeeName: '', date: '07/15/2025', id: '2400002' }),
    ];
    expect(labelsOf(breakDown(awards).byAwardee)).toEqual([
      ['ABCDEFGHJKL1', 'Northfield State University'],
    ]);
  });

  it('is absent from an awardee keyed by name', () => {
    const awards = [rawAward({ awardeeName: 'Tidewater Lab', ueiNumber: '' })];
    expect(labelsOf(breakDown(awards).byAwardee)).toEqual([['Tidewater Lab', undefined]]);
  });

  describe('of a program', () => {
    const several = { fundProgramName: 'OCEAN DRILLING, BIOLOGICAL OCEANOGRAPHY' };

    it('comes from its place in the list of an award with several', () => {
      const awards = [rawAward({ ...several, progEleCode: '118100, 165000' })];
      expect(labelsOf(breakDown(awards).byProgram)).toEqual([
        ['165000', 'BIOLOGICAL OCEANOGRAPHY'],
      ]);
    });

    it.each([
      ['a name holds a comma', 'DYNAMICS, CONTROL AND SYSTEM D, UNKNOWN PROGRAM'],
      ['a name is missing', 'OCEAN DRILLING'],
      ['there are no names', ''],
    ])(
      'is absent for an unknown code when %s, so that the lists differ in length',
      (_case, fundProgramName) => {
        const awards = [
          rawAward({ fundProgramName, managingPec: '370Y00', progEleCode: '118100, 370Y00' }),
        ];
        expect(labelsOf(breakDown(awards).byProgram)).toEqual([['370Y00', undefined]]);
      },
    );

    it('falls back to PROGRAM_ELEMENT_NAMES when managingPec is absent from progEleCode or names have commas', () => {
      const awards = [
        rawAward({
          ...worth(300),
          fundProgramName: 'SOME OTHER PROGRAM',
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
          fundProgramName: 'SOME OTHER PROGRAM',
          id: '2400003',
          managingPec: '370Y00',
          progEleCode: '797000',
        }),
      ];
      expect(labelsOf(breakDown(awards).byProgram)).toEqual([
        ['191Y00', 'Racial Equity in STEM Ed'],
        ['126400', 'ALGEBRA,NUMBER THEORY,AND COM'],
        ['370Y00', undefined],
      ]);
    });

    it('prefers an award row name over PROGRAM_ELEMENT_NAMES when both exist', () => {
      const awards = [
        rawAward({
          fundProgramName: 'APPLIED INVENTION',
          managingPec: '118100',
          progEleCode: '118100',
        }),
      ];
      expect(labelsOf(breakDown(awards).byProgram)).toEqual([['118100', 'APPLIED INVENTION']]);
    });

    it('keeps the comma in the name of an award with one program', () => {
      const awards = [rawAward({ fundProgramName: 'DYNAMICS, CONTROL AND SYSTEM D' })];
      expect(labelsOf(breakDown(awards).byProgram)).toEqual([
        ['165000', 'DYNAMICS, CONTROL AND SYSTEM D'],
      ]);
    });

    it('comes first from the awards that list that code alone', () => {
      const awards = [
        rawAward({ ...several, date: '07/15/2025', id: '2400001', progEleCode: '118100, 165000' }),
        rawAward({ date: '07/15/2012', fundProgramName: 'BIOLOGICAL OCEANOGR', id: '2400002' }),
        rawAward({ date: '07/15/2020', id: '2400003' }),
      ];
      expect(labelsOf(breakDown(awards).byProgram)).toEqual([
        ['165000', 'BIOLOGICAL OCEANOGRAPHY'],
      ]);
    });

    it('can come from an award that another program manages', () => {
      const awards = [
        rawAward({
          fundProgramName: 'OCEAN DRILLING',
          id: '2400001',
          managingPec: '165000',
          progEleCode: '118100',
        }),
        rawAward({
          ...several,
          ...worth(1),
          id: '2400002',
          managingPec: '118100',
          progEleCode: '118100, 165000',
        }),
      ];
      expect(labelsOf(breakDown(awards).byProgram)).toEqual([
        ['165000', 'BIOLOGICAL OCEANOGRAPHY'],
        ['118100', 'OCEAN DRILLING'],
      ]);
    });
  });
});

describe('people', () => {
  const fellows = [
    rawFellow({ id: '2400001' }),
    rawFellow({
      awardeeName: 'Tomas Brightwater',
      awardeeStateCode: 'OR',
      id: '2400002',
      piLastName: 'Brightwater',
    }),
    // Held by a person although NSF calls it a grant.
    rawFellow({ id: '2400003', transType: 'Standard Grant' }),
  ];

  it('are one awardee without a name, and stay in the totals of their states', () => {
    const result = breakDown([...fellows, rawAward({ id: '2400004' })]);
    expect(result.byAwardee).toEqual([
      {
        awardCount: 1,
        cents: 50_000_000,
        key: 'ABCDEFGHJKL1',
        label: 'Northfield State University',
      },
      { awardCount: 3, cents: 41_400_000, key: 'individuals', label: 'Awards to individuals' },
    ]);
    expect(figuresOf(result.byState)).toEqual([
      ['WA', 1, 50_000_000],
      ['VT', 2, 27_600_000],
      ['OR', 1, 13_800_000],
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Vantongeren|Marisol|Brightwater|HOLLOW/);
  });

  it('left out of the scope are in no figure, list, or number of unreadable awards', () => {
    const awards = [
      ...fellows,
      rawFellow({ fundsObligated: ['lots'], id: '2400005', transType: 'Standard Grant' }),
      rawFellow({ date: '', id: '2400006' }),
      rawAward({ id: '2400004' }),
      rawAward({ fundsObligated: ['lots'], id: '2400007' }),
    ];
    const result = breakDown(awards, { leavesOutPeople: true });
    expect(result).toMatchObject({
      awardsTotaled: 1,
      cents: 50_000_000,
      medianCents: 50_000_000,
      undatedCount: 0,
      unreadable: ['2400007'],
    });
    expect(figuresOf(result.byAwardee)).toEqual([['ABCDEFGHJKL1', 1, 50_000_000]]);
    expect(figuresOf(result.byState)).toEqual([['WA', 1, 50_000_000]]);
    expect(figuresOf(result.byAwardType)).toEqual([['Standard Grant', 1, 50_000_000]]);
    expect(result.byObligationYear.map(({ awardCount }) => awardCount)).toEqual([1, 1]);
  });
});

describe('co-funded awards', () => {
  const awards = [
    rawAward({ ...worth(100), id: '2400001' }),
    rawAward({ ...worth(20), id: '2400002', managingPec: '118100', progEleCode: '118100, 165000' }),
    rawAward({ ...worth(3), id: '2400003', managingPec: '119500', progEleCode: '119500, 165000' }),
    rawAward({ ...worth(5), id: '2400004', managingPec: '' }),
    rawAward({ fundsObligatedAmt: 'x', id: '2400005', managingPec: '118100' }),
  ];

  it('are the ones another program manages, which by_program keeps apart', () => {
    const result = breakDown(awards, { programs: new Set(['165000']) });
    expect(result.coFunded).toEqual({ awardCount: 2, cents: 2_300 });
    expect(figuresOf(result.byProgram)).toEqual([
      ['165000', 1, 10_000],
      ['118100', 1, 2_000],
      ['', 1, 500],
      ['119500', 1, 300],
    ]);
  });

  it('are not the ones managed by any of several programs asked for', () => {
    const result = breakDown(awards, { programs: new Set(['165000', '118100']) });
    expect(result.coFunded).toEqual({ awardCount: 1, cents: 300 });
  });

  it('are none when no program was asked for', () => {
    expect(breakDown(awards).coFunded).toEqual({ awardCount: 0, cents: 0 });
  });
});

describe('one fiscal year', () => {
  const awards = [
    rawAward({ date: '09/30/2024', id: '2400001' }),
    rawAward({
      ...RIVERBEND,
      awdSpAttnCode: '37',
      date: '02/01/2025',
      fundsObligated: ['FY 2025 = $80,000.00', 'FY 2026 = $10.00', 'FY 2025 = -$5,000.25'],
      fundsObligatedAmt: '80000',
      id: '2400002',
    }),
    // Its lines for 2025 cancel out.
    rawAward({
      fundsObligated: ['FY 2024 = $9.00', 'FY 2025 = $5.00', 'FY 2025 = -$5.00'],
      fundsObligatedAmt: '9',
      id: '2400003',
    }),
    rawAward({ fundsObligated: ['FY 2024 = $7.00'], fundsObligatedAmt: '7', id: '2400004' }),
    // Two without a split by year: no lines, and lines that add up to more than the total.
    rawAward({ fundsObligated: [], fundsObligatedAmt: '40000', id: '2400005' }),
    rawAward({ fundsObligated: ['FY 2025 = $701.01'], fundsObligatedAmt: '700', id: '2400006' }),
    rawAward({ fundsObligated: [], fundsObligatedAmt: '', id: '2400007' }),
    // NSF took back more than it gave.
    rawAward({
      fundsObligated: ['FY 2020 = $5,000.00', 'FY 2025 = -$1,000.50'],
      fundsObligatedAmt: '5000',
      id: '2400008',
    }),
    rawAward({ fundsObligated: ['FY 2025: 900000'], id: '2400009' }),
    rawFellow({ date: '', fundsObligated: ['FY 2025 = $138,000.00'], id: '2400010' }),
  ];
  const result = breakDown(awards, { fiscalYear: 2025, programs: new Set(['165000']) });

  it('counts only its money, and only the awards that got some', () => {
    expect(result).toMatchObject({
      awardsTotaled: 4,
      cents: 41_199_925,
      coFunded: { awardCount: 1, cents: 7_499_975 },
      // Half a cent between the middle two, $74,999.75 and $138,000.
      medianCents: 10_649_988,
      terminated: { awardCount: 1, cents: 7_499_975 },
      undatedCount: 1,
      unreadable: ['2400009'],
    });
    expect(result.byObligationYear).toEqual([
      { awardCount: 4, cents: 41_199_925, fiscalYear: 2025 },
    ]);
    expect(result.byAwardYear).toEqual([
      { awardCount: 2, cents: 19_899_950, fiscalYear: 2024 },
      { awardCount: 1, cents: 7_499_975, fiscalYear: 2025 },
    ]);
  });

  it('is what every group is ranked by', () => {
    expect(figuresOf(result.byAwardee)).toEqual([
      ['ABCDEFGHJKL1', 2, 19_899_950],
      ['individuals', 1, 13_800_000],
      ['ABCDEFGHJKL3', 1, 7_499_975],
    ]);
    expect(figuresOf(result.byState)).toEqual([
      ['WA', 2, 19_899_950],
      ['VT', 1, 13_800_000],
      ['OR', 1, 7_499_975],
    ]);
    expect(figuresOf(result.byDivision)).toEqual([
      ['06040000', 3, 33_699_950],
      ['03040000', 1, 7_499_975],
    ]);
  });

  it('keeps awards apart whose money has no year, with what they got in their whole life', () => {
    expect(result.unsplit).toEqual({ awardCount: 2, cents: 4_070_000 });
    expect(result.unallocatedCents).toBeUndefined();
    // The same awards over their whole lives count that money themselves.
    const wholeLife = breakDown(awards);
    expect(wholeLife.unallocatedCents).toBe(4_070_000);
    expect(wholeLife.unsplit).toBeUndefined();
  });

  it('hands over the awards it counts, with their whole-life money', () => {
    const rows = totaledRows(awards.map(cohortRow), {
      fiscalYear: 2025,
      leavesOutPeople: false,
      programs: new Set(),
    });
    expect(rows.map(({ id, money }) => [id, money.obligatedCents])).toEqual([
      ['2400001', 50_000_000],
      ['2400002', 7_500_975],
      ['2400008', 399_950],
      ['2400010', 13_800_000],
    ]);
  });

  it('without money totals zero, and has no median and no year', () => {
    const empty = breakDown(awards, { fiscalYear: 2019 });
    expect(empty).toMatchObject({
      awardsTotaled: 0,
      byAwardee: [],
      byAwardYear: [],
      byObligationYear: [],
      cents: 0,
      undatedCount: 0,
      unreadable: ['2400009'],
      unsplit: { awardCount: 2, cents: 4_070_000 },
    });
    expect(empty.medianCents).toBeUndefined();
  });

  it('counts nobody in a district, also among the awards without a split', () => {
    const fellow = rawFellow({ fundsObligated: [], fundsObligatedAmt: '9000', id: '2400011' });
    const scope = { fiscalYear: 2025, leavesOutPeople: true };
    expect(breakDown([...awards, fellow], scope)).toMatchObject({
      awardsTotaled: 3,
      cents: 27_399_925,
      leftOutCount: 2,
      unsplit: { awardCount: 2, cents: 4_070_000 },
    });
  });
});

describe('the largest awards', () => {
  const idsOf = (raws: RawAward[], scope?: Partial<BreakdownScope>) =>
    breakDown(raws, scope).largest.map(({ id }) => id);

  it('run from the largest amount down, equal ones by award number', () => {
    const raws = [
      rawAward({ ...worth(5), id: '2400004' }),
      rawAward({ ...worth(70), id: '2400003' }),
      // NSF took it all back, and more than all of the next.
      rawAward({ ...worth(0), id: '2400002' }),
      rawAward({ fundsObligated: ['FY 2025 = -$1.00'], fundsObligatedAmt: '0', id: '2400001' }),
      rawAward({ ...worth(5), id: '0400004' }),
      rawAward({ fundsObligated: [], fundsObligatedAmt: '', id: '2400005' }),
      rawAward({ ...worth(5), id: '64E5091' }),
      rawAward({ ...worth(900), fundsObligatedAmt: 'pending', id: '2400006' }),
      rawAward({ fundsObligated: [], fundsObligatedAmt: '60', id: '2400007' }),
    ];
    const order = [
      '2400003',
      '2400007',
      '0400004',
      '2400004',
      '64E5091',
      '2400002',
      '2400005',
      '2400001',
    ];
    expect(idsOf(raws)).toEqual(order);
    expect(idsOf(raws.toReversed())).toEqual(order);
  });

  it('say what each is, and leave out what NSF lacks', () => {
    const result = breakDown([
      rawAward({
        awdSpAttnCode: '37',
        id: '2400001',
        title: 'Reefs, write to reef@example.edu  or 206-555-0100',
      }),
      rawAward({ ...worth(9), date: '', id: '2400002', title: '' }),
      rawAward({ ...worth(8), awardeeName: '', id: '2400003' }),
      rawFellow({ ...worth(7), id: '2400004' }),
    ]);
    // `toEqual` takes an undefined field for an absent one, as JSON does.
    expect(result.largest).toEqual([
      {
        awardDate: '2024-07-15',
        awardee: 'Northfield State University',
        cents: 50_000_000,
        id: '2400001',
        terminated: true,
        title: 'Reefs, write to [email withheld] or [phone withheld]',
      },
      {
        awardee: 'Northfield State University',
        cents: 900,
        id: '2400002',
        terminated: false,
      },
      {
        awardDate: '2024-07-15',
        cents: 800,
        id: '2400003',
        terminated: false,
        title: 'Coral reef recovery after bleaching',
      },
      {
        awardDate: '2024-07-15',
        cents: 700,
        id: '2400004',
        terminated: false,
        title: 'Postdoctoral Research Fellowship in Biology',
      },
    ]);
  });

  it('are the 500 largest of a longer list, wherever they came', () => {
    // Amounts of 1 to 1,201, scattered: 7 and 1,201 have no common factor.
    const raws = Array.from({ length: 1_201 }, (_, index) =>
      rawAward({ ...worth(1 + ((index * 7) % 1_201)), id: String(2_400_000 + index) }),
    );
    const { awardsTotaled, largest } = breakDown(raws);
    expect(awardsTotaled).toBe(1_201);
    expect(largest.map(({ cents }) => cents / 100)).toEqual(
      Array.from({ length: 500 }, (_, index) => 1_201 - index),
    );
  });

  it('of one fiscal year are ranked by its money', () => {
    const raws = [
      rawAward({
        fundsObligated: ['FY 2020 = $9,000,000.00', 'FY 2025 = $3.00'],
        fundsObligatedAmt: '9000003',
        id: '2400001',
      }),
      rawAward({ ...worth(5), id: '2400002' }),
      rawAward({ fundsObligated: ['FY 2020 = $80.00'], fundsObligatedAmt: '80', id: '2400003' }),
      rawAward({ fundsObligated: [], fundsObligatedAmt: '7000', id: '2400004' }),
    ];
    expect(idsOf(raws)).toEqual(['2400001', '2400004', '2400003', '2400002']);
    expect(
      breakDown(raws, { fiscalYear: 2025 }).largest.map(({ cents, id }) => [id, cents]),
    ).toEqual([
      ['2400002', 500],
      ['2400001', 300],
    ]);
  });

  it('of a district name nobody', () => {
    const raws = [rawAward({ id: '2400001' }), rawFellow({ id: '2400002' })];
    expect(idsOf(raws, { leavesOutPeople: true })).toEqual(['2400001']);
  });
});

describe('awardees without a UEI', () => {
  it('join a UEI row matching name and state when countries do not conflict, leaving other states apart', () => {
    const awards = [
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
        awardeeName: 'AUGUSTANA COLLEGE',
        awardeeStateCode: 'IL',
        fundsObligatedAmt: '1000',
        id: '6008506',
      }),
      rawHistorical({
        awardeeName: 'Augustana College',
        awardeeStateCode: 'SD',
        fundsObligatedAmt: '47300',
        id: '6324124',
      }),
    ];
    for (const order of [awards, awards.toReversed()]) {
      const result = breakDown(order);
      expect(result.byAwardee).toEqual([
        { awardCount: 3, cents: 22_910_900, key: 'M49LL3GGY7B5', label: 'Augustana College' },
        { awardCount: 1, cents: 4_730_000, key: 'Augustana College', label: undefined },
      ]);
    }
  });

  it('join any historical name carried by a UEI in the totaled set, keeping the newest UEI label', () => {
    const awards = [
      rawAward({
        ...worth(500),
        awardeeName: 'Cornell University',
        awardeeStateCode: 'NY',
        date: '05/01/2020',
        id: '2000001',
        ueiNumber: 'G56PUALJ3KT5',
      }),
      rawAward({
        ...worth(300),
        awardeeName: 'Cornell Univ - State: AWDS MADE PRIOR MAY 2010',
        awardeeStateCode: 'NY',
        date: '04/01/2008',
        id: '0800001',
        ueiNumber: 'G56PUALJ3KT5',
      }),
      rawHistorical({
        awardeeName: 'Cornell Univ - State: AWDS MADE PRIOR MAY 2010',
        awardeeStateCode: 'NY',
        fundsObligatedAmt: '100',
        id: '6000001',
      }),
    ];
    for (const order of [awards, awards.toReversed()]) {
      expect(breakDown(order).byAwardee).toEqual([
        { awardCount: 3, cents: 90_000, key: 'G56PUALJ3KT5', label: 'Cornell University' },
      ]);
    }
  });

  it('join when the UEI side lacks a country and the no-UEI award carries one', () => {
    const awards = [
      rawAward({
        ...worth(500),
        awardeeCountryCode: '',
        awardeeName: 'Augustana College',
        awardeeStateCode: 'IL',
        id: '2000001',
        ueiNumber: 'M49LL3GGY7B5',
      }),
      rawAward({
        ...worth(200),
        awardeeCountryCode: 'US',
        awardeeName: 'Augustana College',
        awardeeStateCode: 'IL',
        id: '2000002',
        ueiNumber: '',
      }),
    ];
    expect(breakDown(awards).byAwardee).toEqual([
      { awardCount: 2, cents: 70_000, key: 'M49LL3GGY7B5', label: 'Augustana College' },
    ]);
  });

  it('stay in their name row when state is missing, countries conflict, or two UEIs share name and state', () => {
    const missingState = breakDown([
      rawAward({
        ...worth(500),
        awardeeName: 'System Office',
        awardeeStateCode: 'MD',
        id: '2000001',
        ueiNumber: 'ABCDEFGHJKL1',
      }),
      rawHistorical({
        awardeeName: 'System Office',
        awardeeStateCode: '',
        fundsObligatedAmt: '100',
        id: '67P6768',
      }),
    ]);
    expect(figuresOf(missingState.byAwardee)).toEqual([
      ['ABCDEFGHJKL1', 1, 50_000],
      ['System Office', 1, 10_000],
    ]);

    const conflictingCountry = breakDown([
      rawAward({
        ...worth(500),
        awardeeCountryCode: 'US',
        awardeeName: 'Border College',
        awardeeStateCode: 'WA',
        id: '2000001',
        ueiNumber: 'ABCDEFGHJKL1',
      }),
      rawAward({
        ...worth(100),
        awardeeCountryCode: 'CA',
        awardeeName: 'Border College',
        awardeeStateCode: 'WA',
        id: '2000002',
        ueiNumber: '',
      }),
    ]);
    expect(figuresOf(conflictingCountry.byAwardee)).toEqual([
      ['ABCDEFGHJKL1', 1, 50_000],
      ['Border College', 1, 10_000],
    ]);

    const ambiguousUei = breakDown([
      rawAward({
        ...worth(500),
        awardeeName: 'Shared Name University',
        awardeeStateCode: 'CA',
        id: '2000001',
        ueiNumber: 'ABCDEFGHJKL1',
      }),
      rawAward({
        ...worth(400),
        awardeeName: 'Shared Name University',
        awardeeStateCode: 'CA',
        id: '2000002',
        ueiNumber: 'ABCDEFGHJKL3',
      }),
      rawHistorical({
        awardeeName: 'Shared Name University',
        awardeeStateCode: 'CA',
        fundsObligatedAmt: '100',
        id: '6000001',
      }),
    ]);
    expect(figuresOf(ambiguousUei.byAwardee)).toEqual([
      ['ABCDEFGHJKL1', 1, 50_000],
      ['ABCDEFGHJKL3', 1, 40_000],
      ['Shared Name University', 1, 10_000],
    ]);
  });

  it('only index UEIs in totaledRows (excluding other fiscal years and unreadable awards) and never join people', () => {
    const byYear = breakDown(
      [
        rawAward({
          awardeeName: 'Augustana College',
          awardeeStateCode: 'IL',
          fundsObligated: ['FY 2024 = $500.00'],
          fundsObligatedAmt: '500',
          id: '2000001',
          ueiNumber: 'M49LL3GGY7B5',
        }),
        rawAward({
          ...worth(200),
          awardeeName: 'Augustana College',
          awardeeStateCode: 'IL',
          id: '2000002',
          ueiNumber: '',
        }),
      ],
      { fiscalYear: 2025 },
    );
    expect(figuresOf(byYear.byAwardee)).toEqual([['Augustana College', 1, 20_000]]);

    const unreadableUei = breakDown([
      rawAward({
        awardeeName: 'Augustana College',
        awardeeStateCode: 'IL',
        fundsObligatedAmt: 'pending',
        id: '2000001',
        ueiNumber: 'M49LL3GGY7B5',
      }),
      rawHistorical({
        awardeeName: 'Augustana College',
        awardeeStateCode: 'IL',
        fundsObligatedAmt: '200',
        id: '6008505',
      }),
    ]);
    expect(figuresOf(unreadableUei.byAwardee)).toEqual([['Augustana College', 1, 20_000]]);

    const personRow = breakDown([
      rawAward({
        ...worth(500),
        awardeeName: 'Marisol Vantongeren',
        awardeeStateCode: 'VT',
        id: '2000001',
        ueiNumber: 'ABCDEFGHJKL1',
      }),
      rawFellow({ ...worth(200), id: '2000002' }),
    ]);
    expect(figuresOf(personRow.byAwardee)).toEqual([
      ['ABCDEFGHJKL1', 1, 50_000],
      ['individuals', 1, 20_000],
    ]);
  });
});

describe('collaborative awards', () => {
  it('count totaled awards carrying a collaborative marker, respecting fiscal_year, people, and unreadable rows', () => {
    const awards = [
      rawAward({
        ...worth(500),
        id: '2400001',
        title: 'Collaborative Research: Pilot Hydrologic Measurement Facility',
      }),
      rawAward({
        ...worth(400),
        id: '2400002',
        title: 'CRCNS US-German Collaborative Research Proposal: Neural mechanisms',
      }),
      rawAward({
        fundsObligated: ['FY 2024 = $300.00'],
        fundsObligatedAmt: '300',
        id: '2400003',
        title: 'Collaborative Project: Kentucky Information Technology Center',
      }),
      rawAward({
        fundsObligatedAmt: 'pending',
        id: '2400004',
        title: 'Collaborative Research: Unreadable Money',
      }),
      rawFellow({
        ...worth(200),
        id: '2400005',
        title: 'Collaborative Research: Individual Award',
      }),
      rawAward({
        ...worth(100),
        id: '2400006',
        title: 'CAREER: Foundations of Collaborative Machine Learning',
      }),
    ];
    expect(breakDown(awards).collaborativeAwards).toBe(4);
    expect(breakDown(awards, { fiscalYear: 2025 }).collaborativeAwards).toBe(3);
    expect(breakDown(awards, { fiscalYear: 2025, leavesOutPeople: true }).collaborativeAwards).toBe(
      2,
    );
    expect(breakDown([]).collaborativeAwards).toBe(0);
  });

  it.each([
    'Collaborative Research: Studying Science Curiosity',
    'COLLABORATIVE RESEARCH: Uppercase Title',
    'Collaborative Research : Spaced Colon',
    'Collaborative Research - Linear Algebra in New Environments (LINE)',
    'Collaborative Research-Unspaced Hyphen',
    'Collaborative Research – En Dash',
    'Collaborative Research — Em Dash',
    'Collaborative Proposal: Efficient Computer Algebra Techniques',
    'Collaborative Proposal - Reforming Physics: Algebra-based Physics',
    'Collaborative Project: Kentucky Information Technology Center',
    'ITR/IM+AP(GEO)Collaborative Project-Creation of a Geospatial Data System',
    'Collaborative Research Proposal: Pilot Hydrologic Measurement Facility',
    'CRCNS US-German Collaborative Research Proposal: Neural mechanisms',
    'Collaborative Research Project: Multi-site Study',
    'Collaborative Research Project - Multi-site Study',
    'D-ISN/Collaborative Research: Mitigating the Harm of Fentanyl',
    'IntBIO Collaborative Research: Assessing drivers',
    '"Collaborative Research: Quoted Title"',
    'Collaborative: Shared Facility',
    'Collaborative : Spaced Colon Bare',
    'Collaborative – En Dash Bare',
    'Collaborative–Unspaced En Dash Bare',
    'Collaborative — Em Dash Bare',
    'Collaborative - Spaced Hyphen Bare',
    'Prefix: Collaborative - Trailing Hyphen',
    'Collaborative -',
  ])('matches collaborative title marker %j', (title) => {
    expect(isCollaborativeTitle(title)).toBe(true);
  });

  it.each([
    undefined,
    '',
    'Coral reef recovery after bleaching',
    'CAREER: Foundations of Collaborative Machine Learning',
    'Research Infrastructure: CC* Data Storage: Rice Collaborative Object Store',
    'NSF INCLUDES Collaborative Change Consortia: Association of Collaborative Communities',
    'A Collaborative-Learning Framework',
    'Collaborative-Filtering Systems',
    'Collaborative- Research',
    'Collaborative -Research',
    'Collaborative\u2011Learning Framework',
    'Noncollaborative Research: Something',
    'ALG: ICollaborative Research: Typo Prefix',
    'CICI:TCR: Enhancing Security and Privacy of Community Cyberinfrastructures for Collaborative Research',
    'Project Incubation: Training Undergraduates in Collaborative Research Ethics',
    'U.S.-Brazil Collaborative Research in Commutative Algebra',
  ])('does not match non-marker title %j', (title) => {
    expect(isCollaborativeTitle(title)).toBe(false);
  });

  it('runs in linear thread-CPU time across 64x growth on worst-case shapes', () => {
    const BASE = 5_000;
    const MAX = 320_000;
    const PAIRS = 5;
    const cpuUs = () => {
      const usage = process.threadCpuUsage();
      return usage.user + usage.system;
    };
    const timePerCall = (input: string, reps: number) => {
      const start = cpuUs();
      for (let i = 0; i < reps; i += 1) isCollaborativeTitle(input);
      return (cpuUs() - start) / reps;
    };

    const shapes: ReadonlyArray<{
      baseReps: number;
      build: (length: number) => string;
      name: string;
    }> = [
      {
        name: 'repeated Collaborative openers',
        baseReps: 120,
        build: (n) => `${'Collaborative '.repeat(Math.ceil(n / 14)).slice(0, n)}x`,
      },
      {
        name: 'repeated Collaborative Research openers',
        baseReps: 120,
        build: (n) => `${'Collaborative Research '.repeat(Math.ceil(n / 23)).slice(0, n)}x`,
      },
      {
        name: 'long whitespace after Collaborative Research',
        baseReps: 80,
        build: (n) =>
          `Collaborative ${' '.repeat(Math.floor(n / 2))}Research${' '.repeat(Math.floor(n / 2))}x`,
      },
      {
        name: 'section newline shape',
        baseReps: 2_000,
        build: (n) => `${'§1 x'.repeat(Math.ceil(n / 4)).slice(0, n)}\ny`,
      },
      {
        name: 'spaces CRLF shape',
        baseReps: 2_000,
        build: (n) => '  \r\n'.repeat(Math.ceil(n / 4)).slice(0, n),
      },
    ];

    for (const { baseReps, build, name } of shapes) {
      const baseInput = build(BASE);
      expect(isCollaborativeTitle(baseInput), name).toBe(false);
      // Warm up JIT / regex compilation before timing.
      for (let i = 0; i < 5; i += 1) isCollaborativeTitle(baseInput);

      let fullSpanRatio = Number.POSITIVE_INFINITY;
      for (let size = BASE * 2; size <= MAX; size *= 2) {
        const factor = size / BASE;
        const largeInput = build(size);
        expect(isCollaborativeTitle(largeInput), `${name} @ ${size}`).toBe(false);
        const largeReps = Math.max(4, Math.floor(baseReps / factor));

        let minRatio = Number.POSITIVE_INFINITY;
        for (let trial = 0; trial < PAIRS; trial += 1) {
          const baseUs = timePerCall(baseInput, baseReps);
          const largeUs = timePerCall(largeInput, largeReps);
          const ratio = largeUs / Math.max(baseUs, 0.05);
          if (ratio < minRatio) minRatio = ratio;
        }
        // Bound per-size growth well below quadratic (factor^2) while allowing normal jitter.
        expect(minRatio, `${name} @ ${size} (${factor}x)`).toBeLessThan(Math.max(factor * 4, 16));
        if (size === MAX) fullSpanRatio = minRatio;
      }
      expect(fullSpanRatio, `${name} full 64x span`).toBeLessThan(256);
    }
  }, 0);
});
