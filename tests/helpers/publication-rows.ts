/**
 * @fileoverview Raw entries of `jrnl[]`, the publications NSF lists inside an award row.
 * @module tests/helpers/publication-rows
 */

import type { RawAward } from './award-rows.js';

/** A publication with every key NSF sends. Any of them can be missing on a real one. */
export function rawPublication(overrides: RawAward = {}): RawAward {
  return {
    artTitl: 'Heat tolerance in  branching corals',
    auth: 'Lindqvist, Avery and Achterberg, Rowan',
    jrnlTitl: 'Journal of Invented Reefs',
    jrnlVol: '12',
    jrnlYr: '2025',
    artPageNum: '221',
    endPageNum: '234',
    dgtlObjId: 'https://doi.org/10.5555/REEF.2025.12',
    srceUri: 'https://journals.example.com/reefs/12/221',
    parPblcId: '10500001',
    ...overrides,
  };
}
