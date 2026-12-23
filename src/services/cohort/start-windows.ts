/**
 * @fileoverview Cuts a set of awards into windows of start dates. NSF serves nothing past the
 * 10,000th match of one query, and its filters know a start date for every award: `1900-01-01` for
 * one it lacks, which only a window without a first day takes in.
 * @module services/cohort/start-windows
 */

import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { MOST_TOTALED, REACHABLE_MATCHES } from '@/services/nsf/match-counts.js';
import type { NsfParameter } from '@/services/nsf/nsf-client.js';
import { usDate } from '@/services/nsf/us-date.js';
import type { CountedList } from './award-list.js';

/**
 * Awards in a window at most, which leaves room for the ones NSF adds while the window is read. In
 * its busiest months it makes about 2,300 awards of every kind.
 */
const WINDOW_SIZE = 9_500;

/** Counts under way at a time, which leaves searches one of the connections they share. */
const COUNTS_AT_ONCE = 2;

const START = 'startDateStart';
const END = 'startDateEnd';

const DAY_MS = 86_400_000;
const dayOf = (isoDate: string) => Date.parse(isoDate) / DAY_MS;
/** Most sets are split well by a first cut in the middle of these. No award starts after 2030 yet. */
const [USUAL_FROM, USUAL_TO] = [dayOf('1980-01-01'), dayOf('2030-12-31')];
const YEAR = 365;

/** Awards that start in a span of days, which are numbered from 1970. */
interface Window {
  /** The first day, or none when the window has no beginning. */
  from: number | undefined;
  /** Whether this is a part of the set that was cut, and not one as the caller asked for it. */
  isCut: boolean;
  /** The query of that whole part. */
  part: NsfParameter[];
  to: number | undefined;
  /** NSF's count, once it was asked. */
  total: number | undefined;
}

/** A window with NSF's count of it. */
type CountedWindow = Window & { total: number };

/** Counts the matches of one query, or resolves to `undefined` when NSF took too long. */
export type CountMatches = (parameters: NsfParameter[]) => Promise<number | undefined>;

/** The search for windows of one set. It keeps what was counted, so a later call can go on. */
export class StartWindows {
  /** Each part in the order of its dates. */
  private windows: Window[];

  /** @param parts Queries that share no award. One that NSF can serve whole stays as it is. */
  constructor(parts: CountedList[]) {
    this.windows = parts.map(({ parameters, total }) => ({
      from: dayIn(parameters, START),
      isCut: false,
      part: parameters,
      to: dayIn(parameters, END),
      total,
    }));
  }

  /**
   * The lists to read, with neighbors joined: `undefined` while a window is too long or not counted,
   * and for a set that can't be totaled.
   */
  lists(): CountedList[] | undefined {
    return this.joined()?.map((window) => ({
      parameters: parametersOf(window),
      total: window.total,
    }));
  }

  /** Cuts the list at `index` in the next round, because NSF now counts more in it than it serves. */
  reopen(index: number): void {
    this.windows =
      this.joined()?.map((window, at) =>
        at === index ? { ...window, total: REACHABLE_MATCHES } : window,
      ) ?? this.windows;
  }

  private joined(): CountedWindow[] | undefined {
    if (this.excess) return;
    const joined: CountedWindow[] = [];
    for (const window of this.windows) {
      const { part, to, total } = window;
      if (total === undefined || isTooLong(window)) return;
      const last = joined.at(-1);
      if (last?.part === part && last.total + total <= WINDOW_SIZE)
        joined[joined.length - 1] = { ...last, to, total: last.total + total };
      else joined.push({ ...window, total });
    }
    return joined;
  }

  /** Why the set can't be totaled: it has too many awards, or too many that start on one day. */
  get excess(): 'day' | 'set' | undefined {
    // A window that NSF stopped counting holds at least as many as it counted.
    if (this.windows.reduce((sum, { total = 0 }) => sum + total, 0) > MOST_TOTALED) return 'set';
    const isOneDay = ({ from, to }: Window) => from !== undefined && from === to;
    return this.windows.some((window) => isTooLong(window) && isOneDay(window)) ? 'day' : undefined;
  }

  /**
   * Counts the next two windows side by side. Once all are counted, it halves those that are too long
   * first. One that NSF did not count in time is counted in the next round.
   * @throws the first failure of `count`, after every count has ended, and `nsf_unavailable` when NSF
   * counts no award in any window of a part it counted 10,000 in. Those are counted again too.
   */
  async countRound(count: CountMatches): Promise<void> {
    if (this.windows.every(({ total }) => total !== undefined))
      this.windows = this.windows.flatMap((window) =>
        isTooLong(window) ? halvesOf(window) : [window],
      );
    const counts = this.windows
      .filter(({ total }) => total === undefined)
      .slice(0, COUNTS_AT_ONCE)
      .map(async (window) => {
        const total = await count(parametersOf(window));
        // Another call can have counted it meanwhile and be reading by that number.
        window.total ??= total;
      });
    for (const outcome of await Promise.allSettled(counts))
      if (outcome.status === 'rejected') throw outcome.reason;

    for (const windows of Map.groupBy(this.windows, ({ part }) => part).values())
      if (windows.every(({ isCut, total }) => isCut && total === 0)) {
        for (const window of windows) window.total = undefined;
        throw serviceUnavailable('NSF counted no awards where it had counted at least 10,000.', {
          reason: 'nsf_unavailable',
        });
      }
  }
}

/** Whether NSF can't serve all of a window, or could stop to while it is read. */
function isTooLong({ from, isCut, to, total = 0 }: Window): boolean {
  const canBeCut = from === undefined || from !== to;
  return total >= REACHABLE_MATCHES || (isCut && canBeCut && total > WINDOW_SIZE);
}

/**
 * Cuts a window in the middle. Where it has no first or last day, the days its awards likely start on
 * stand in, which decides how many counts the search takes but never what a window holds.
 */
function halvesOf(window: Window): [Window, Window] {
  const likely = likelyDays(window.part);
  const end = window.to ?? likely.to;
  const from =
    window.from ??
    (likely.from !== undefined && likely.from < end
      ? likely.from
      : Math.min(USUAL_FROM, end - 10 * YEAR));
  const to = window.to ?? (likely.to > from ? likely.to : from + 10 * YEAR);
  const middle = Math.floor((from + to) / 2);
  const half = { ...window, isCut: true, total: undefined };
  return [
    { ...half, to: middle },
    { ...half, from: middle + 1 },
  ];
}

/**
 * The days between which most awards of a query start, by its other dates: few start before they are
 * made or over a year after, and few run for more than five years.
 */
function likelyDays(parameters: NsfParameter[]): { from: number | undefined; to: number } {
  const madeFrom = dayIn(parameters, 'dateStart');
  const madeTo = dayIn(parameters, 'dateEnd');
  const expiresFrom = dayIn(parameters, 'expDateStart');
  return {
    from: madeFrom ?? (expiresFrom === undefined ? undefined : expiresFrom - 5 * YEAR),
    to: madeTo === undefined ? USUAL_TO : madeTo + YEAR,
  };
}

/** The query of a window: that of its part, with the days of the window for any it had. */
function parametersOf({ from, isCut, part, to }: Window): NsfParameter[] {
  if (!isCut) return part;
  const bound = (name: string, day: number | undefined): NsfParameter[] =>
    day === undefined
      ? []
      : [{ name, value: usDate(new Date(day * DAY_MS).toISOString().slice(0, 10)) }];
  const others = part.filter(({ name }) => name !== START && name !== END);
  return [...others, ...bound(START, from), ...bound(END, to)];
}

/** The day that a date parameter names. */
function dayIn(parameters: NsfParameter[], name: string): number | undefined {
  const value = parameters.find((parameter) => parameter.name === name)?.value;
  if (value === undefined) return;
  const [month, day, year] = value.split('/');
  return dayOf(`${year}-${month}-${day}`);
}
