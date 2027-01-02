/**
 * @fileoverview Tests for what an analysis keeps of an award row.
 * @module tests/services/cohort/cohort-row.test
 */

import { describe, expect, it } from 'vitest';
import { type RawAward, rawAward, rawFellow } from '../../helpers/award-rows.js';
import { cohortRow } from '../../helpers/cohort-rows.js';

describe('an award to an organization', () => {
  it('keeps its number, date, type, codes, names, and money', () => {
    expect(cohortRow(rawAward())).toMatchObject({
      awardDate: '2024-07-15',
      awardee: {
        kind: 'organization',
        name: 'Northfield State University',
        uei: 'ABCDEFGHJKL1',
        parentUei: 'ABCDEFGHJKL2',
      },
      awardType: 'Standard Grant',
      directorate: { code: '06000000', name: 'GEO: Directorate for Geosciences' },
      division: { code: '06040000', name: 'OCE: Division Of Ocean Sciences' },
      id: '2400001',
      managingProgram: '165000',
      money: {
        obligatedCents: 50_000_000,
        years: [
          { cents: 30_000_000, fiscalYear: 2024 },
          { cents: 20_000_000, fiscalYear: 2025 },
        ],
      },
      country: 'United States',
      performanceCountry: 'United States',
      performanceSite: 'Northfield State University',
      pi: 'Avery Q Lindqvist',
      piId: '000900001',
      programNames: 'BIOLOGICAL OCEANOGRAPHY',
      programOfficer: 'Morgan Tellier',
      state: 'WA',
      terminated: false,
    });
  });

  it('with only the fields NSF always sends has nothing made up', () => {
    const row = cohortRow({
      activeAwd: 'true',
      // Without an address the award would be taken for a person's.
      awardeeAddress: '100 COLLEGE WAY',
      id: '2400001',
      title: 'Reef survey',
      transType: 'Contract',
    });
    expect(row).toMatchObject({
      awardee: { kind: 'organization' },
      awardType: 'Contract',
      id: '2400001',
      terminated: false,
    });
    expect(row.awardee).not.toHaveProperty('name');
    expect(row.awardee).not.toHaveProperty('uei');
    expect(row.awardee).not.toHaveProperty('parentUei');
    for (const absent of [
      row.awardDate,
      row.directorate.code,
      row.directorate.name,
      row.division.code,
      row.division.name,
      row.managingProgram,
      row.money?.obligatedCents,
      row.performanceCountry,
      row.performanceSite,
      row.piId,
      row.programOfficer,
      row.state,
      row.country,
    ])
      expect(absent).toBeUndefined();
    expect(row.money?.years).toEqual([]);
  });

  it.each<[RawAward, string | undefined]>([
    [{ divAbbr: '' }, 'Division Of Ocean Sciences'],
    [{ orgLongName2: '' }, 'OCE'],
    [{ divAbbr: '', orgLongName2: '' }, undefined],
  ])('with %j names its division %s', (overrides, name) => {
    const { division } = cohortRow(rawAward(overrides));
    expect(division.code).toBe('06040000');
    expect(division.name).toBe(name);
  });

  it('reads codes in one case, so that both spellings are one group', () => {
    const row = cohortRow(
      rawAward({ awardeeStateCode: 'wa', managingPec: '017y00', progEleCode: '017y00,017Y00' }),
    );
    expect(row).toMatchObject({
      managingProgram: '017Y00',
      elementCodes: '017Y00',
      state: 'WA',
    });
  });

  it.each([
    ['37', true],
    ['12', false],
    ['', false],
  ])('with status code "%s" is terminated: %s', (awdSpAttnCode, terminated) => {
    expect(cohortRow(rawAward({ awdSpAttnCode })).terminated).toBe(terminated);
  });

  it.each<RawAward>([
    { fundsObligated: ['FY 2024 = $300,000.00', 'FY 2025: 200000'] },
    { fundsObligatedAmt: 'pending' },
    { fundsObligated: 'FY 2024 = $300,000.00' },
  ])('with %j has unknown money, not a part of it', (overrides) => {
    const row = cohortRow(rawAward(overrides));
    expect(row.id).toBe('2400001');
    expect(row.money).toBeUndefined();
  });
});

describe('an award to a person', () => {
  it.each<[string, RawAward]>([
    ['a fellow', {}],
    ['a fellow with an address', { awardeeAddress: '12 HOLLOW LANE' }],
    [
      'a fellow whose surname is not in the awardee name',
      { awardeeAddress: '12 HOLLOW LANE', awardeeName: 'Marisol V.' },
    ],
    [
      'an award of another type in the name of its investigator',
      { awardeeAddress: '12 HOLLOW LANE', transType: 'Standard Grant' },
    ],
    [
      'an award of another type without an address',
      { awardeeName: 'Individual Award', transType: 'Standard Grant' },
    ],
  ])('from %s keeps state and country, not home city, district, or site', (_case, overrides) => {
    const row = cohortRow(rawFellow({ perfCountryCode: 'SW', ...overrides }));
    expect(row).toMatchObject({
      awardee: { kind: 'person' },
      country: 'United States',
      performanceCountry: undefined,
      performanceSite: undefined,
      piId: '000900001',
      programOfficer: 'Morgan Tellier',
      state: 'VT',
    });
    expect(JSON.stringify(row)).not.toMatch(/HOLLOW|VT00|Sweden/i);
  });

  it('keeps the host institution name, state, and country for a fellow at a host', () => {
    const row = cohortRow(
      rawFellow({
        perfCity: 'CAMBRIDGE',
        perfCountryCode: 'SW',
        perfDistrictCode: 'MA05',
        perfLocation: 'Riverbend Institute',
        perfStateCode: 'MA',
      }),
    );
    expect(row).toMatchObject({
      awardee: { kind: 'person' },
      performanceCountry: 'Sweden',
      performanceDistrict: undefined,
      performanceSite: 'Riverbend Institute',
      performanceState: 'MA',
      programOfficer: 'Morgan Tellier',
    });
    expect(JSON.stringify(row)).not.toMatch(/CAMBRIDGE|MA05/i);
  });

  it('is not what a fellowship to an organization with a UEI is', () => {
    const row = cohortRow(rawAward({ transType: 'Fellowship Award' }));
    expect(row.awardee).toMatchObject({ kind: 'organization', uei: 'ABCDEFGHJKL1' });
  });
});

it('has no date where NSF writes the first day of 1900', () => {
  const none = '01/01/1900';
  expect(cohortRow(rawAward({ date: none, expDate: none, startDate: none }))).toMatchObject({
    awardDate: undefined,
    expirationDate: undefined,
    startDate: undefined,
  });
});

it('keeps no contact detail', () => {
  const written = rawAward({
    title: 'Reefs &amp; tides, alindqvist&#64;example.edu or alind<i>qvist</i>@example.edu',
  });
  expect(cohortRow(written).title).toBe('Reefs & tides, [email withheld] or [email withheld]');
  const rows = JSON.stringify([rawAward(), rawFellow(), written].map(cohortRow));
  expect(rows).not.toMatch(/@|&#|COLLEGE WAY|99999|555010/);
});
