/**
 * @fileoverview Totals and groups over a complete set of awards. Pure, and in integer cents, so
 * parts add up to their total exactly.
 * @module services/cohort/breakdowns
 */

import type { CohortRow } from '@/services/nsf/award-mapper.js';
import { STATES } from '@/services/nsf/reference-data.js';

/** Awards that share a key. An empty key holds the ones for which NSF gives none. */
export interface Group {
  awardCount: number;
  cents: number;
  key: string;
  /** What the key stands for. Absent when nothing names it, or when the key says it. */
  label: string | undefined;
}

/** Awards and money of one federal fiscal year. */
export interface YearTotal {
  awardCount: number;
  cents: number;
  fiscalYear: number;
}

/** Every figure of an analysis. Groups are whole lists, largest amount first. */
export interface Breakdowns {
  /** Awards behind every figure here. */
  awardsTotaled: number;
  byAwardee: Group[];
  byAwardType: Group[];
  /** By the date of the award, with its whole-life money. */
  byAwardYear: YearTotal[];
  byDirectorate: Group[];
  byDivision: Group[];
  /** By the year NSF committed the money. Adds up to `cents` less `unallocatedCents`. */
  byObligationYear: YearTotal[];
  byProgram: Group[];
  byState: Group[];
  cents: number;
  /** Awards that only list a program asked for, while another one manages them. */
  coFunded: { awardCount: number; cents: number };
  /** Awards to people that were dropped before anything was counted. */
  leftOutCount: number;
  /** Absent without awards. */
  medianCents: number | undefined;
  terminated: { awardCount: number; cents: number };
  /** Money of awards whose fiscal-year lines are missing or don't fit their total. */
  unallocatedCents: number;
  /** Awards without a date, which `byAwardYear` can't place. */
  undatedCount: number;
  /** Awards left out of every figure, because their money could not be read. */
  unreadable: string[];
}

export interface BreakdownScope {
  /** Drops awards held by individuals before anything is counted or named. */
  leavesOutPeople: boolean;
  /** Program elements the awards were chosen by. */
  programs: ReadonlySet<string>;
}

/** An award that counts toward every figure. */
export type TotaledRow = CohortRow & { money: NonNullable<CohortRow['money']> };

/** The awards behind the figures of {@link summarize}, in the order of `rows`. */
export function totaledRows(rows: Iterable<CohortRow>, scope: BreakdownScope): TotaledRow[] {
  return rowsInScope(rows, scope).filter(hasMoney);
}

/** Totals and groups `rows`, in an order of its own, so the result doesn't depend on theirs. */
export function summarize(rows: Iterable<CohortRow>, scope: BreakdownScope): Breakdowns {
  // Newest first, because a group is labeled by its first award and awardees change their names.
  const all = [...rows];
  const inScope = rowsInScope(all, scope).sort(
    (a, b) => compare(b.awardDate ?? '', a.awardDate ?? '') || compare(a.id, b.id),
  );
  const awards = inScope.filter(hasMoney).map(({ money, ...row }) => ({
    ...row,
    cents: money.obligatedCents ?? 0,
    years: money.years,
  }));

  const programNames = namesOfPrograms(awards);
  const dated = awards.flatMap(({ awardDate, cents }) =>
    awardDate ? [{ cents, fiscalYear: fiscalYearOf(awardDate) }] : [],
  );
  const committed = awards.flatMap(({ years }) => centsByYear(years));

  return {
    awardsTotaled: awards.length,
    byAwardee: groupBy(awards, ({ awardee }) =>
      awardee.kind === 'person'
        ? { key: 'individuals', label: 'Awards to individuals' }
        : { key: awardee.uei ?? awardee.name, label: awardee.uei && awardee.name },
    ),
    byAwardType: groupBy(awards, ({ awardType }) => ({ key: awardType })),
    byAwardYear: byYear(dated),
    byDirectorate: groupBy(awards, ({ directorate: { code, name } }) => ({
      key: code,
      label: name,
    })),
    byDivision: groupBy(awards, ({ division: { code, name } }) => ({ key: code, label: name })),
    byObligationYear: byYear(committed),
    byProgram: groupBy(awards, ({ managingProgram }) => ({
      key: managingProgram,
      label: managingProgram && programNames.get(managingProgram),
    })),
    byState: groupBy(awards, ({ state }) => ({ key: state, label: state && STATES.get(state) })),
    cents: totalOf(awards).cents,
    coFunded: totalOf(
      scope.programs.size === 0
        ? []
        : awards.filter(
            ({ managingProgram }) => managingProgram && !scope.programs.has(managingProgram),
          ),
    ),
    leftOutCount: all.length - inScope.length,
    medianCents: medianOf(awards.map(({ cents }) => cents)),
    terminated: totalOf(awards.filter(({ terminated }) => terminated)),
    unallocatedCents: totalOf(awards.filter(({ years }) => years.length === 0)).cents,
    undatedCount: awards.length - dated.length,
    unreadable: inScope.filter((row) => !hasMoney(row)).map(({ id }) => id),
  };
}

/**
 * The name of each program that some award names. NSF joins codes and names in the same order, but a
 * name can hold a comma, so lists of different lengths say nothing. An award with one program is the
 * surer source, so those come first.
 */
function namesOfPrograms(
  awards: Pick<CohortRow, 'elementCodes' | 'programNames'>[],
): Map<string, string> {
  const alone: [code: string, name: string][] = [];
  const listed: [code: string, name: string][] = [];
  for (const { elementCodes, programNames } of awards) {
    if (!elementCodes || !programNames) continue;
    const codes = elementCodes.split(',');
    const [only = '', ...others] = codes;
    if (others.length === 0) {
      alone.push([only, programNames]);
      continue;
    }
    const names = programNames.split(',').map((name) => name.trim());
    if (names.length === codes.length)
      for (const [index, code] of codes.entries()) listed.push([code, names[index] ?? '']);
  }
  const byCode = new Map<string, string>();
  for (const [code, name] of [...alone, ...listed])
    if (name && !byCode.has(code)) byCode.set(code, name);
  return byCode;
}

function rowsInScope(rows: Iterable<CohortRow>, { leavesOutPeople }: BreakdownScope): CohortRow[] {
  return [...rows].filter(({ awardee }) => !(leavesOutPeople && awardee.kind === 'person'));
}

/** False when a money field could not be read. */
function hasMoney(row: CohortRow): row is TotaledRow {
  return row.money !== undefined;
}

/** What NSF committed to one award in each year, since it can list a year more than once. */
export function centsByYear(
  years: TotaledRow['money']['years'],
): { cents: number; fiscalYear: number }[] {
  return [...Map.groupBy(years, ({ fiscalYear }) => fiscalYear)].map(([fiscalYear, lines]) => ({
    cents: totalOf(lines).cents,
    fiscalYear,
  }));
}

function totalOf(items: { cents: number }[]): { awardCount: number; cents: number } {
  return { awardCount: items.length, cents: items.reduce((sum, { cents }) => sum + cents, 0) };
}

/** Oldest year first. */
function byYear(items: { cents: number; fiscalYear: number }[]): YearTotal[] {
  return [...Map.groupBy(items, ({ fiscalYear }) => fiscalYear)]
    .map(([fiscalYear, group]) => ({ fiscalYear, ...totalOf(group) }))
    .sort((a, b) => a.fiscalYear - b.fiscalYear);
}

function groupBy<T extends { cents: number }>(
  awards: T[],
  groupOf: (award: T) => { key: string | undefined; label?: string | undefined },
): Group[] {
  return [...Map.groupBy(awards, (award) => groupOf(award).key ?? '')]
    .map(([key, group]) => ({
      ...totalOf(group),
      key,
      label:
        key === ''
          ? 'Not given'
          : group.map((award) => groupOf(award).label || undefined).find(Boolean),
    }))
    .sort((a, b) => b.cents - a.cents || compare(a.key, b.key));
}

/** To the cent, with the two middle amounts averaged. */
function medianOf(amounts: number[]): number | undefined {
  const sorted = amounts.toSorted((a, b) => a - b);
  const upper = sorted[Math.floor(sorted.length / 2)];
  const lower = sorted[Math.ceil(sorted.length / 2) - 1];
  if (upper === undefined || lower === undefined) return;
  return Math.round((lower + upper) / 2);
}

/** Federal fiscal year 2025 runs from 2024-10-01 to 2025-09-30. */
export function fiscalYearOf(isoDate: string): number {
  return Number(isoDate.slice(0, 4)) + (Number(isoDate.slice(5, 7)) >= 10 ? 1 : 0);
}

/** By code unit, so the order doesn't depend on the locale of the machine. */
function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
