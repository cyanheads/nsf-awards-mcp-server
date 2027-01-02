/**
 * @fileoverview Tests for listing NSF's directorates and divisions.
 * @module tests/services/nsf/organizations.entries.test
 */

import { describe, expect, it } from 'vitest';
import { OrganizationList } from '@/services/nsf/organizations.js';

/** A short list in NSF's own text, out of order. */
const list = new OrganizationList([
  ['03210000', 'MMS - Mathematical Science Section'],
  ['01000000', 'OD - Office of the Director'],
  ['03000000', 'MPS - Directorate for Mathematical and Physical Sciences'],
  ['03200000', 'MCP - MPS - Core Programs'],
  ['03070000', 'DMR - Division Of Materials Research'],
  ['00010000', 'NSB - National Science Board'],
  ['04190000', ' OLD - Last Number Before 2026 '],
]);

describe('entries', () => {
  it('put each directorate right before its divisions, by code', () => {
    expect(list.entries().map(({ code }) => code)).toEqual([
      '00010000',
      '01000000',
      // Seen on awards but missing from NSF's list, so the server adds them.
      '01020000',
      '01150000',
      '03000000',
      '03070000',
      '03200000',
      '03210000',
      '04190000',
    ]);
  });

  const entry = (code: string) => list.entries().find((organization) => organization.code === code);

  it('describe a directorate', () => {
    expect(entry('03000000')).toEqual({
      code: '03000000',
      directorate: undefined,
      isFrom2026: false,
      label: 'MPS: Directorate for Mathematical and Physical Sciences',
      level: 'directorate',
    });
  });

  it('describe a division under its directorate', () => {
    expect(entry('03210000')).toEqual({
      code: '03210000',
      directorate: 'MPS',
      isFrom2026: true,
      label: 'MMS: Mathematical Science Section',
      level: 'division',
    });
  });

  it.each([
    ['03070000', false],
    ['04190000', false],
    ['03200000', true],
  ])('date %s by its third and fourth digits', (code, isFrom2026) => {
    expect(entry(code)?.isFrom2026).toBe(isFrom2026);
  });

  it('keep a dash inside a name', () => {
    expect(entry('03200000')?.label).toBe('MCP: MPS - Core Programs');
  });

  it('list a division without a directorate as a division', () => {
    expect(entry('00010000')).toMatchObject({ directorate: undefined, level: 'division' });
  });

  it.each(['01020000', '01150000'])('put polar programs %s under the director', (code) => {
    expect(entry(code)).toMatchObject({
      directorate: 'OD',
      label: 'OPP: Office of Polar Programs',
    });
  });

  it("prefer NSF's own name for a code the server adds", () => {
    const live = new OrganizationList([['01150000', 'OPP - Polar Office']]);
    expect(live.entries().find(({ code }) => code === '01150000')?.label).toBe('OPP: Polar Office');
  });

  it('attach former names to successor entries and omit them elsewhere', () => {
    const withFormer = new OrganizationList([
      ['05090000', 'OAC - Office of Advanced Cyberinfrastructure (OAC)'],
      ['05260000', 'OAC - Office of Advanced Cyberinfrastructure'],
      [
        '07020000',
        'CBET - Division of Chemical, Bioengineering, Environmental, and Transport Systems',
      ],
      ['07220000', 'CBET - Chemical, Bioengineering, Energy, & Transport Systems'],
      ['11000000', 'EDU - Directorate for STEM Education'],
      ['11090000', 'DRL - Division of Research on Learning in Formal and Informal Settings (DRL)'],
    ]);
    const of = (code: string) => withFormer.entries().find((item) => item.code === code);
    expect(of('11000000')?.formerNames).toEqual([
      { abbreviation: 'EHR', name: 'Education and Human Resources' },
    ]);
    expect(of('05090000')?.formerNames).toEqual([
      { abbreviation: 'ACI', name: 'Advanced Cyberinfrastructure' },
      { abbreviation: 'OCI', name: 'Office of Cyberinfrastructure' },
    ]);
    expect(of('07020000')?.formerNames).toEqual([
      { abbreviation: 'BES', name: 'Bioengineering and Environmental Systems' },
      { abbreviation: 'CTS', name: 'Chemical and Transport Systems' },
    ]);
    expect(of('11090000')?.formerNames).toEqual([
      { abbreviation: 'ESIE', name: 'Elementary, Secondary, and Informal Education' },
    ]);
    expect(of('05260000')).not.toHaveProperty('formerNames');
    expect(of('07220000')).not.toHaveProperty('formerNames');
    expect(of('01020000')).not.toHaveProperty('formerNames');
    expect(of('01150000')).not.toHaveProperty('formerNames');
  });
});
