/**
 * @fileoverview Tests for folding two spellings of a name to the same words.
 * @module tests/services/nsf/fold-name.test
 */

import { expect, it } from 'vitest';
import { foldName } from '@/services/nsf/fold-name.js';

it.each([
  ['Vantongeren, Marisol', 'vantongeren marisol'],
  ['  SÖREN—Ångström  ', 'soren angstrom'],
  // The accent as a character of its own, as some systems store it.
  ['Se\u0301bastien', 'sebastien'],
  ['Bio-Geo/Chemistry (BGC)', 'bio geo chemistry bgc'],
  ['Phase II: 2026', 'phase ii 2026'],
  ['Институт Океана', 'институт океана'],
  ['--', ''],
])('foldName reads %j as %j', (name, words) => {
  expect(foldName(name)).toBe(words);
});
