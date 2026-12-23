/**
 * @fileoverview Tests for folding two spellings of a name to the same words.
 * @module tests/services/nsf/fold-name.test
 */

import { expect, it } from 'vitest';
import { foldName, plainLetters } from '@/services/nsf/fold-name.js';

it.each([
  ['Vantongeren, Marisol', 'vantongeren marisol'],
  ['  SÖREN—Ångström  ', 'soren angstrom'],
  // The accent as a character of its own, as some systems store it.
  ['Se\u0301bastien', 'sebastien'],
  ['Bio-Geo/Chemistry (BGC)', 'bio geo chemistry bgc'],
  ['Phase II: 2026', 'phase ii 2026'],
  ['Институт Океана', 'институт океана'],
  ['Groß, ŁUKASZ Sørensen', 'gross lukasz sorensen'],
  ['--', ''],
])('foldName reads %j as %j', (name, words) => {
  expect(foldName(name)).toBe(words);
});

it.each([
  ['Mayagüez', 'Mayaguez'],
  ['Muñoz-Pérez', 'Munoz-Perez'],
  ['Nguyễn', 'Nguyen'],
  ['Se\u0301bastien', 'Sebastien'],
  ['Łódź Øst Đorđe Işık', 'Lodz Ost Dorde Isik'],
  ['Groß STRAẞE', 'Gross STRASSE'],
  ['Ærø Œuvre cœur', 'Aero Oeuvre coeur'],
  ['Þórður Ðað', 'Thordur Dad'],
  ['Hawaiʻi O’Brien 10 µm', 'Hawaiʻi O’Brien 10 µm'],
  ['Институт йод', 'Институт йод'],
  ['한국 が Έρευνα', '한국 が Έρευνα'],
  ['Coral Reefs', 'Coral Reefs'],
])('plainLetters reads %s as %s', (text, plain) => {
  expect(plainLetters(text)).toBe(plain);
});
