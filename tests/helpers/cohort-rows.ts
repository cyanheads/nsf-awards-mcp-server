/**
 * @fileoverview Awards as an analysis reads them, and generated ones whose money is known before
 * NSF's strings are made from it.
 * @module tests/helpers/cohort-rows
 */

import * as fc from 'fast-check';
import {
  type AwardRow,
  type CohortRow,
  readAwardRow,
  toCohortRow,
} from '@/services/nsf/award-mapper.js';
import { type RawAward, rawAward } from './award-rows.js';

/** A raw row as the NSF client hands it on. */
export function awardRow(raw: RawAward): AwardRow {
  const read = readAwardRow(raw);
  if (!read) throw new Error('This row is not an award.');
  return read.row;
}

/** A raw row as an analysis counts it. */
export const cohortRow = (raw: RawAward): CohortRow => toCohortRow(awardRow(raw));

/** An award and the money it stands for, worked out from numbers instead of NSF's text. */
export interface KnownAward {
  /** What NSF has committed, or `undefined` when its money can't be read. */
  cents: number | undefined;
  raw: RawAward;
  /** The part of `cents` that NSF splits by year. */
  splitCents: number;
}

/** `-1234.50` dollars as NSF writes a line, with the minus sign on either side of `$`. */
function lineOf(fiscalYear: number, cents: number, isSignFirst: boolean): string {
  const [whole = '', fraction = ''] = (Math.abs(cents) / 100).toFixed(2).split('.');
  const amount = `${Number(whole).toLocaleString('en-US')}.${fraction}`;
  const sign = cents < 0 ? '-' : '';
  return `FY ${fiscalYear} = ${isSignFirst ? `${sign}$` : `$${sign}`}${amount}`;
}

const line = fc.record({
  cents: fc.integer({ max: 900_000_000, min: -90_000_000 }),
  fiscalYear: fc.integer({ max: 2026, min: 2018 }),
  isSignFirst: fc.boolean(),
});

const day = fc
  .record({
    day: fc.integer({ max: 28, min: 1 }),
    month: fc.integer({ max: 12, min: 1 }),
    year: fc.integer({ max: 2026, min: 2015 }),
  })
  .map(
    ({ day, month, year }) =>
      `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}/${year}`,
  );

/** Few values each, so that groups form, with blanks and missing names among them. */
const place = fc.record({
  awardeeAddress: fc.constantFrom('100 COLLEGE WAY', '100 COLLEGE WAY', ''),
  awardeeName: fc.constantFrom(
    'Northfield State University',
    'Riverbend Institute',
    'Tidewater Lab',
    '',
  ),
  awardeeStateCode: fc.constantFrom('WA', 'OR', 'AK', ''),
  awdSpAttnCode: fc.constantFrom('', '', '37', '12'),
  date: fc.oneof({ arbitrary: day, weight: 9 }, { arbitrary: fc.constant(''), weight: 1 }),
  divAbbr: fc.constantFrom('OCE', 'EAR', ''),
  managingPec: fc.constantFrom('165000', '118100', '119500', ''),
  orgCodeDir: fc.constantFrom('06000000', '03000000', ''),
  orgCodeDiv: fc.constantFrom('06040000', '06030000', ''),
  progEleCode: fc.constantFrom('165000', '118100', '118100, 165000', ''),
  transType: fc.constantFrom('Standard Grant', 'Continuing Grant', 'Fellowship Award'),
  ueiNumber: fc.constantFrom('ABCDEFGHJKL1', 'ABCDEFGHJKL3', 'ABCDEFGHJKL5', ''),
});

/**
 * Money by the design's three cases: without lines NSF's own total counts, lines that add up to it
 * or less count themselves, and lines that add up to more leave the total unsplit.
 */
const money = fc
  .record({
    /** How NSF's total differs from the sum of the lines, in whole dollars. */
    difference: fc.oneof(
      fc.constantFrom(-6, -2, -1, 0, 1, 2, 6),
      fc.integer({ max: 5_000_000, min: -5_000_000 }),
    ),
    isBlank: fc.boolean(),
    lines: fc.array(line, { maxLength: 5 }),
  })
  .map(({ difference, isBlank, lines }) => {
    const split = lines.reduce((sum, { cents }) => sum + cents, 0);
    // NSF's totals are whole dollars.
    const reported = isBlank ? undefined : Math.trunc(split / 100) * 100 + difference * 100;
    const fields = {
      fundsObligated: lines.map(({ cents, fiscalYear, isSignFirst }) =>
        lineOf(fiscalYear, cents, isSignFirst),
      ),
      fundsObligatedAmt: reported === undefined ? '' : String(reported / 100),
    };
    if (lines.length === 0) return { cents: reported ?? 0, fields, splitCents: 0 };
    const absLines = lines.reduce((sum, { cents }) => sum + Math.abs(cents), 0);
    const tolerance =
      reported === undefined ? 0 : lines.length * 100 + 2 ** -24 * (Math.abs(reported) + absLines);
    return reported === undefined || split <= reported + tolerance
      ? { cents: split, fields, splitCents: split }
      : { cents: reported, fields, splitCents: 0 };
  });

const unreadable = fc.constantFrom(
  { fundsObligated: ['FY 2024 = $1,000.00', 'FY 2025: 500'], fundsObligatedAmt: '1500' },
  { fundsObligated: ['FY 2024 = $1,000.00'], fundsObligatedAmt: 'pending' },
);

/** Awards numbered from 2400000 up in the order of the list. About one in ten has no readable money. */
export function knownAwards(size: { maxLength: number; minLength?: number }) {
  const award = fc.record({
    funds: fc.oneof(
      { arbitrary: money, weight: 9 },
      {
        arbitrary: unreadable.map((fields) => ({ cents: undefined, fields, splitCents: 0 })),
        weight: 1,
      },
    ),
    place,
  });
  return fc.array(award, { ...size, size: 'max' }).map((awards) =>
    awards.map(
      ({ funds: { cents, fields, splitCents }, place }, index): KnownAward => ({
        cents,
        raw: rawAward({ ...place, ...fields, id: String(2_400_000 + index) }),
        splitCents,
      }),
    ),
  );
}
