/**
 * @fileoverview Checks the bundled code lists against facts from outside this server.
 * @module tests/services/nsf/reference-data.test
 */

import { describe, expect, it } from 'vitest';
import { BUNDLED_PROGRAMS, COUNTRIES, SIZE_BANDS, STATES } from '@/services/nsf/reference-data.js';

describe('states', () => {
  it('are the 50 states, the capital, and the eight territories and associated states', () => {
    const outside = ['AS', 'DC', 'FM', 'GU', 'MH', 'MP', 'PR', 'PW', 'VI'];
    expect(outside.filter((code) => !STATES.has(code))).toEqual([]);
    expect(STATES.size - outside.length).toBe(50);
  });

  it.each([
    ['AK', 'Alaska'],
    ['MO', 'Missouri'],
    ['MS', 'Mississippi'],
    ['NE', 'Nebraska'],
    ['DC', 'District of Columbia'],
    ['MP', 'Northern Mariana Islands'],
  ])('%s is %s', (code, name) => {
    expect(STATES.get(code)).toBe(name);
  });
});

describe('countries', () => {
  // In ISO 3166 each of these codes is another country, or none.
  it.each([
    ['AS', 'Australia'],
    ['AU', 'Austria'],
    ['BD', 'Bermuda'],
    ['CH', 'China'],
    ['CI', 'Chile'],
    ['EI', 'Ireland'],
    ['GM', 'Germany'],
    ['IS', 'Israel'],
    ['JA', 'Japan'],
    ['KS', 'South Korea'],
    ['NI', 'Nigeria'],
    ['RS', 'Russia'],
    ['SF', 'South Africa'],
    ['SP', 'Spain'],
    ['SW', 'Sweden'],
    ['SZ', 'Switzerland'],
    ['UK', 'United Kingdom'],
  ])('use FIPS 10-4, where %s is %s', (code, name) => {
    expect(COUNTRIES.get(code)).toBe(name);
  });

  it('name each country once', () => {
    expect(new Set(COUNTRIES.values()).size).toBe(COUNTRIES.size);
  });
});

it('size bands meet without a gap, upper bounds inclusive', () => {
  expect([...SIZE_BANDS]).toEqual([
    ['1', 'Up to $50,000'],
    ['2', 'Over $50,000, to $100,000'],
    ['3', 'Over $100,000, to $500,000'],
    ['4', 'Over $500,000, to $1,000,000'],
    ['5', 'Over $1,000,000'],
  ]);
});

it('no two bundled programs share a name or a code', () => {
  const names = BUNDLED_PROGRAMS.flatMap((program) => program.names.map((n) => n.toLowerCase()));
  const codes = BUNDLED_PROGRAMS.flatMap((program) => program.codes.map(({ code }) => code));
  expect(new Set(names).size).toBe(names.length);
  expect(new Set(codes).size).toBe(codes.length);
});
