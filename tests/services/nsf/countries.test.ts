/**
 * @fileoverview Checks what countries are called, and which one a name or a code means, against facts
 * from outside this server.
 * @module tests/services/nsf/countries.test
 */

import { describe, expect, it } from 'vitest';
import {
  countriesCalled,
  countryCodes,
  countryName,
  otherFilings,
} from '@/services/nsf/countries.js';

const LETTERS = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
const EVERY_CODE = LETTERS.flatMap((first) => LETTERS.map((second) => first + second));
const namesFor = (text: string) => countriesCalled(text).map(({ name }) => name);

describe('a code of NSF', () => {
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
    ['YO', 'Yugoslavia'],
    ['CZ', 'Czechoslovakia'],
    ['GE', 'Germany'],
    ['BZ', 'Germany'],
  ])('is FIPS 10-4, where %s is %s', (code, name) => {
    expect(countryName(code)).toBe(name);
  });

  it('that no list has gets no name', () => {
    expect(['XU', 'UR', 'QQ', undefined].map(countryName)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  // `/v2/refine` without a filter, December 2026. What XU stands for is not known, and the one award
  // with UR, once the code of the Soviet Union, is in Montevideo.
  it('is known for every country NSF files awards under', () => {
    const inUse =
      'US BD IN YO CA UK FR SI PL HR GM EG PK HU UY SW SZ NZ AS AU GE DA JA AR CZ IS IT MX TS NL BR RI BK CI RQ RS AQ CM EN FI FM PM BE BU BZ CE CH CO CY EZ ID IR JM KE PE PO SF SP TU TW VE';
    expect(inUse.split(' ').filter((code) => !countryName(code))).toEqual([]);
  });

  it('is sent with the others of its country', () => {
    expect(countryCodes('Germany')).toBe('GM,GE,BZ');
    expect(countryCodes('Austria')).toBe('AU');
    for (const code of EVERY_CODE) {
      const name = countryName(code);
      if (name) expect(countryCodes(name)?.split(','), name).toContain(code);
    }
  });
});

describe('a name', () => {
  it.each([
    ['United Kingdom', 'United Kingdom'],
    ['united kingdom', 'United Kingdom'],
    ['Great Britain', 'United Kingdom'],
    ['USA', 'United States'],
    ['U.S.A.', 'United States'],
    ['United States of America', 'United States'],
    ['Korea', 'South Korea'],
    ['Republic of Korea', 'South Korea'],
    ['Czech Republic', 'Czechia'],
    ['Turkey', 'Türkiye'],
    ['turkiye', 'Türkiye'],
    ['The Netherlands', 'Netherlands'],
    ['Ivory Coast', "Côte d'Ivoire"],
    ['Côte d’Ivoire', "Côte d'Ivoire"],
    ['St. Lucia', 'Saint Lucia'],
    ['Trinidad & Tobago', 'Trinidad and Tobago'],
    ['Viet Nam', 'Vietnam'],
    ['Micronesia', 'Micronesia'],
    ['Georgia', 'Georgia'],
  ])('%s means %s', (text, name) => {
    expect(namesFor(text)).toEqual([name]);
  });

  it.each(['England', 'Atlantis', 'Europe', 'Congo', 'Texas', 'DEU', 'G', ''])(
    '%j means no one country',
    (text) => {
      expect(namesFor(text)).toEqual([]);
    },
  );

  it.each(['Puerto Rico', 'Guam', 'RQ', 'PR', 'US Virgin Islands', 'Virgin Islands'])(
    '%s is a US territory',
    (text) => {
      expect(countriesCalled(text)).toMatchObject([{ isUsTerritory: true }]);
    },
  );

  it.each(['Micronesia', 'Palau', 'Marshall Islands', 'United States'])(
    '%s is a country of its own',
    (text) => {
      expect(countriesCalled(text)).toMatchObject([{ isUsTerritory: false }]);
    },
  );
});

describe('a two-letter code', () => {
  it.each([
    ['UK', 'United Kingdom'],
    ['uk', 'United Kingdom'],
    ['U.K.', 'United Kingdom'],
    ['US', 'United States'],
    ['FR', 'France'],
    ['CA', 'Canada'],
    ['JA', 'Japan'],
    ['SW', 'Sweden'],
    // In ISO 3166 alone.
    ['DE', 'Germany'],
    ['JP', 'Japan'],
    ['DK', 'Denmark'],
    ['AT', 'Austria'],
  ])('%s has one meaning, %s', (code, name) => {
    expect(namesFor(code)).toEqual([name]);
  });

  it.each([
    ['AU', 'Austria', 'Australia'],
    ['GB', 'Gabon', 'United Kingdom'],
    ['CH', 'China', 'Switzerland'],
    ['CN', 'Comoros', 'China'],
    ['ES', 'El Salvador', 'Spain'],
    ['KR', 'Kiribati', 'South Korea'],
    ['SE', 'Seychelles', 'Sweden'],
    ['ZA', 'Zambia', 'South Africa'],
    ['BD', 'Bermuda', 'Bangladesh'],
    ['GM', 'Germany', 'Gambia'],
    ['CZ', 'Czechoslovakia', 'Czechia'],
    ['AQ', 'American Samoa', 'Antarctica'],
    // Not short for Saint when it stands alone.
    ['ST', 'Saint Lucia', 'São Tomé and Príncipe'],
  ])("%s is %s in NSF's list and %s in ISO 3166", (code, nsf, iso) => {
    expect(namesFor(code)).toEqual([nsf, iso]);
  });

  it('is no country twice, and every country is found by its own name', () => {
    for (const code of EVERY_CODE)
      for (const name of namesFor(code)) expect(namesFor(name), name).toEqual([name]);
    // Counted by comparing the two lists: 71 codes are different countries in them.
    expect(EVERY_CODE.filter((code) => namesFor(code).length === 2)).toHaveLength(71);
  });
});

it('a state that is gone and those it became point to each other', () => {
  expect(otherFilings('Croatia')?.names).toEqual(['Yugoslavia']);
  expect(otherFilings('Slovakia')?.names).toEqual(['Czechoslovakia']);
  expect(otherFilings('Germany')).toBeUndefined();
  for (const name of ['Yugoslavia', 'Czechoslovakia']) {
    const others = otherFilings(name)?.names ?? [];
    expect(others.length).toBeGreaterThan(0);
    for (const other of others) expect(otherFilings(other)?.names).toEqual([name]);
  }
});
