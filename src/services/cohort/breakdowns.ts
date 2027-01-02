/**
 * @fileoverview Totals and groups over a complete set of awards. Pure, and in integer cents, so
 * parts add up to their total exactly.
 * @module services/cohort/breakdowns
 */

import type { CohortRow } from '@/services/nsf/award-mapper.js';
import { PROGRAM_ELEMENT_NAMES } from '@/services/nsf/program-codes.js';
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

/** One award of a ranking by money. */
interface RankedAward {
  awardDate: string | undefined;
  /** Absent for an award to a person, since no ranking by money names one. */
  awardee: string | undefined;
  cents: number;
  id: string;
  terminated: boolean;
  title: string | undefined;
}

/** Awards in a ranking at most, because every analysis that can still be paged keeps its own. */
const MOST_RANKED = 500;

/**
 * Every figure of an analysis: of the whole life of its awards, or of one fiscal year when its scope
 * names one. Groups are whole lists, largest amount first.
 */
export interface Breakdowns {
  /** Awards behind every figure here but `unsplit`. */
  awardsTotaled: number;
  byAwardee: Group[];
  byAwardType: Group[];
  /** By the date of the award, whenever its money was committed. */
  byAwardYear: YearTotal[];
  byDirectorate: Group[];
  byDivision: Group[];
  /**
   * By the year NSF committed the money, without the awards whose lines for a year cancel out. Adds
   * up to `cents`, less `unallocatedCents` for whole lives.
   */
  byObligationYear: YearTotal[];
  byProgram: Group[];
  byState: Group[];
  cents: number;
  /** Awards that only list a program asked for, while another one manages them. */
  coFunded: { awardCount: number; cents: number };
  /** Totaled awards whose title carries an NSF collaborative-project marker. */
  collaborativeAwards: number;
  /** The largest of the awards behind the figures, the largest first: {@link MOST_RANKED} at most. */
  largest: RankedAward[];
  /** Awards to people that were dropped before anything was counted. */
  leftOutCount: number;
  /** Absent without awards. */
  medianCents: number | undefined;
  terminated: { awardCount: number; cents: number };
  /**
   * Money of awards whose fiscal-year lines are missing or don't fit their total. Absent for one
   * year, whose total holds none of it.
   */
  unallocatedCents: number | undefined;
  /** Awards without a date, which `byAwardYear` can't place. */
  undatedCount: number;
  /** Awards left out of every figure, because their money could not be read. */
  unreadable: string[];
  /**
   * Awards with money that no line gives a year, with their whole-life money. For one year they are
   * in no other figure, because nobody can tell what belongs to it. Absent for whole lives.
   */
  unsplit: { awardCount: number; cents: number } | undefined;
}

export interface BreakdownScope {
  /** Counts only the money of this fiscal year, and only awards that have some. */
  fiscalYear?: number | undefined;
  /** Drops awards held by individuals before anything is counted or named. */
  leavesOutPeople: boolean;
  /** Program elements the awards were chosen by. */
  programs: ReadonlySet<string>;
}

/** An award whose money could be read, with the whole-life money. */
export type TotaledRow = CohortRow & { money: NonNullable<CohortRow['money']> };

/** The awards behind the figures of {@link summarize}, in the order of `rows`. */
export function totaledRows(rows: Iterable<CohortRow>, scope: BreakdownScope): TotaledRow[] {
  return rowsInScope(rows, scope)
    .filter(hasMoney)
    .filter((row) => scope.fiscalYear === undefined || yearsInScope(row, scope).length > 0);
}

/** Totals and groups `rows`, in an order of its own, so the result doesn't depend on theirs. */
export function summarize(rows: Iterable<CohortRow>, scope: BreakdownScope): Breakdowns {
  // Newest first, because a group is labeled by its first award and awardees change their names.
  const all = [...rows];
  const inScope = rowsInScope(all, scope).sort(
    (a, b) => compare(b.awardDate ?? '', a.awardDate ?? '') || compare(a.id, b.id),
  );
  const isWholeLife = scope.fiscalYear === undefined;
  const awards = totaledRows(inScope, scope).map((row) => {
    const years = yearsInScope(row, scope);
    return {
      ...row,
      cents: isWholeLife ? (row.money.obligatedCents ?? 0) : totalOf(years).cents,
      years,
    };
  });
  const unsplit = totalOf(
    inScope
      .filter(hasMoney)
      .filter(({ money }) => money.years.length === 0)
      .map(({ money }) => ({ cents: money.obligatedCents ?? 0 }))
      .filter(({ cents }) => cents !== 0),
  );

  const programNames = namesOfPrograms(awards);
  const ueiIndex = indexAwardeeUeis(awards);
  const dated = awards.flatMap(({ awardDate, cents }) =>
    awardDate ? [{ cents, fiscalYear: fiscalYearOf(awardDate) }] : [],
  );
  const committed = awards.flatMap(({ years }) => years);

  return {
    awardsTotaled: awards.length,
    byAwardee: groupBy(awards, (award) => {
      const { awardee } = award;
      if (awardee.kind === 'person') return { key: 'individuals', label: 'Awards to individuals' };
      if (awardee.uei) return { key: awardee.uei, label: awardee.name };
      return { key: joinAwardeeUei(award, ueiIndex) ?? awardee.name };
    }),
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
      label:
        managingProgram &&
        (programNames.get(managingProgram) ?? PROGRAM_ELEMENT_NAMES.get(managingProgram)),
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
    collaborativeAwards: awards.filter(({ title }) => isCollaborativeTitle(title)).length,
    largest: awards
      .toSorted((a, b) => b.cents - a.cents || compare(a.id, b.id))
      .slice(0, MOST_RANKED)
      .map(({ awardDate, awardee, cents, id, terminated, title }) => ({
        awardDate,
        awardee: awardee.kind === 'person' ? undefined : awardee.name,
        cents,
        id,
        terminated,
        title,
      })),
    leftOutCount: all.length - inScope.length,
    medianCents: medianOf(awards.map(({ cents }) => cents)),
    terminated: totalOf(awards.filter(({ terminated }) => terminated)),
    unallocatedCents: isWholeLife ? unsplit.cents : undefined,
    undatedCount: awards.length - dated.length,
    unreadable: inScope.filter((row) => !hasMoney(row)).map(({ id }) => id),
    unsplit: isWholeLife ? undefined : unsplit,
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

/** The years an award counts in: those whose lines don't cancel out, or only the one asked for. */
function yearsInScope({ money }: TotaledRow, { fiscalYear }: BreakdownScope) {
  return centsByYear(money.years).filter(
    (year) => year.cents !== 0 && (fiscalYear === undefined || year.fiscalYear === fiscalYear),
  );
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

/**
 * NSF marks each institutional award of a collaborative project in its title, usually as
 * `Collaborative Research:`, `Collaborative Proposal:`, or `Collaborative Project:`, sometimes
 * after a program prefix or before a dash instead of a colon. Bare `Collaborative` requires a
 * colon, an en/em dash, or a spaced hyphen so hyphenated adjectives like `Collaborative-Learning`
 * do not count.
 */
const COLLABORATIVE_TITLE =
  /\bcollaborative(?:\s+(?:research(?:\s+(?:proposal|project))?|proposal|project)\s*[:\p{Pd}]|\s*[:–—]|\s+-(?:\s|$))/iu;

/** Whether an award title carries an NSF collaborative-project marker. */
export function isCollaborativeTitle(title: string | undefined): boolean {
  return title !== undefined && COLLABORATIVE_TITLE.test(title);
}

interface AwardeeUeiIndex {
  /** Distinct non-empty countries seen on totaled awards of each UEI. */
  countriesByUei: Map<string, Set<string>>;
  /** Distinct UEIs carrying each `(name.toLowerCase(), state)` in `totaledRows`. */
  ueisByStateAndName: Map<string, Map<string, Set<string>>>;
}

function getOrInit<K, V>(map: Map<K, V>, key: K, init: () => V): V {
  let value = map.get(key);
  if (value === undefined) {
    value = init();
    map.set(key, value);
  }
  return value;
}

/**
 * Indexes every `(name.toLowerCase(), state)` and country carried by UEI-bearing organizations in
 * the totaled set, so an award without a UEI joins a UEI row only when it matches one UEI without
 * conflicting countries.
 */
function indexAwardeeUeis(
  awards: Pick<CohortRow, 'awardee' | 'country' | 'state'>[],
): AwardeeUeiIndex {
  const countriesByUei = new Map<string, Set<string>>();
  const ueisByStateAndName = new Map<string, Map<string, Set<string>>>();
  for (const { awardee, country, state } of awards) {
    if (awardee.kind !== 'organization' || !awardee.uei) continue;
    if (country) getOrInit(countriesByUei, awardee.uei, () => new Set()).add(country);
    if (!state || !awardee.name) continue;
    const byName = getOrInit(ueisByStateAndName, state, () => new Map());
    getOrInit(byName, awardee.name.toLowerCase(), () => new Set()).add(awardee.uei);
  }
  return { countriesByUei, ueisByStateAndName };
}

/** The UEI a no-UEI organization award joins, or `undefined` when it must keep its name row. */
function joinAwardeeUei(
  { awardee, country, state }: Pick<CohortRow, 'awardee' | 'country' | 'state'>,
  { countriesByUei, ueisByStateAndName }: AwardeeUeiIndex,
): string | undefined {
  if (!state || !awardee.name) return;
  const ueis = ueisByStateAndName.get(state)?.get(awardee.name.toLowerCase());
  if (ueis?.size !== 1) return;
  const [uei] = ueis;
  if (uei === undefined) return;
  const ueiCountries = countriesByUei.get(uei);
  if (country && ueiCountries && (ueiCountries.size > 1 || !ueiCountries.has(country))) return;
  return uei;
}

/** By code unit, so the order doesn't depend on the locale of the machine. */
function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
