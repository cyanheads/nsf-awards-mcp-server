/**
 * @fileoverview Checks the bundled code lists against facts from outside this server.
 * @module tests/services/nsf/reference-data.test
 */

import { describe, expect, it } from 'vitest';
import { countriesCalled } from '@/services/nsf/countries.js';
import { PROGRAM_ELEMENT_NAMES, PROGRAM_REFERENCE_NAMES } from '@/services/nsf/program-codes.js';
import {
  BUNDLED_PROGRAMS,
  filedStates,
  postalState,
  SIZE_BANDS,
  STATES,
} from '@/services/nsf/reference-data.js';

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

  it('that are US territories have a second code, the one NSF has for them as countries', () => {
    const doubled = [...STATES.keys()].filter((state) => filedStates(state).length > 1);
    expect(doubled).toEqual(['AS', 'GU', 'MP', 'PR', 'VI']);
    for (const state of doubled) {
      const [postal, filed = ''] = filedStates(state);
      expect([postal, postalState(filed), postalState(state)]).toEqual([state, state, state]);
      const territory = countriesCalled(STATES.get(state) ?? '');
      expect(territory).toMatchObject([{ codes: filed, isUsTerritory: true }]);
    }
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
  const folded = BUNDLED_PROGRAMS.flatMap((program) =>
    program.names.map((n) =>
      n
        .toLowerCase()
        .replaceAll('&', 'and')
        .replace(/[^a-z0-9]/g, ''),
    ),
  );
  const codes = BUNDLED_PROGRAMS.flatMap((program) => program.codes.map(({ code }) => code));
  expect(new Set(names).size).toBe(names.length);
  expect(new Set(folded).size).toBe(folded.length);
  expect(new Set(codes).size).toBe(codes.length);
});

describe('generated program code maps', () => {
  it('hold expected NSF program element and reference names without placeholders', () => {
    expect(PROGRAM_ELEMENT_NAMES.get('191Y00')).toBe('Racial Equity in STEM Ed');
    expect(PROGRAM_ELEMENT_NAMES.get('127100')).toBe('COMPUTATIONAL MATHEMATICS');
    expect(PROGRAM_ELEMENT_NAMES.get('126400')).toBe('ALGEBRA,NUMBER THEORY,AND COM');
    expect(PROGRAM_ELEMENT_NAMES.get('132000')).toBe('Economics');
    expect(PROGRAM_ELEMENT_NAMES.get('370Y00')).toBeUndefined();

    expect(PROGRAM_REFERENCE_NAMES.get('1045')).toBe('CAREER-Faculty Erly Career Dev');
    expect(PROGRAM_REFERENCE_NAMES.get('6890')).toBe('RECOVERY ACT ACTION');
    expect(PROGRAM_REFERENCE_NAMES.get('9999')).toBeUndefined();

    for (const [code, name] of PROGRAM_ELEMENT_NAMES) {
      expect(code).toHaveLength(6);
      expect(name.toLowerCase()).not.toBe('data not available');
    }
    for (const [code, name] of PROGRAM_REFERENCE_NAMES) {
      expect(code).toHaveLength(4);
      expect(name.toLowerCase()).not.toBe('data not available');
    }
  });
});
