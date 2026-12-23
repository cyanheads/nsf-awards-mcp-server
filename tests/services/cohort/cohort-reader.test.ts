/**
 * @fileoverview Tests for the time rule of an analysis: how many awards each page asks for, when a
 * call stops, and what it leaves behind. NSF is simulated at speeds chosen so that the sizes and
 * times can be worked out on paper.
 * @module tests/services/cohort/cohort-reader.test
 */

import { requestCancelled, timeout } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, type MockContextLogger } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cohort } from '@/services/cohort/cohort.js';
import { CohortReader } from '@/services/cohort/cohort-reader.js';
import { awardList, awardsStarting, cohortOf, filtersOf } from '../../helpers/cohorts.js';
import { failure, settle, succeed } from '../../helpers/fake-nsf.js';
import { outage, SimulatedNsf, type Trouble } from '../../helpers/simulated-nsf.js';

const CALL_MS = 50_000;
const START = Date.UTC(2026, 11, 1, 12);
/** A clock of its own, so a reader that looked at the system's would be 56 years off. */
const now = () => Date.now() - START;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
});

/** NSF with `count` awards that arrive at `msPerRow`, and a reader of it. */
function setUp(count: number, msPerRow: SimulatedNsf['msPerRow'] = 1) {
  const nsf = new SimulatedNsf(awardList(count), now);
  nsf.msPerRow = msPerRow;
  const reader = new CohortReader(nsf, now);
  const read = (cohort: Cohort, ctx = createMockContext()) =>
    reader.read(cohort, { ctx, deadlineAt: now() + CALL_MS });
  return { cohort: cohortOf(count), nsf, read };
}

/** Reads until the cohort is complete, one call after the other. */
async function readToEnd(cohort: Cohort, read: (cohort: Cohort) => Promise<number>) {
  const calls: { elapsedMs: number; read: number }[] = [];
  while (!cohort.finish()) {
    if (calls.length === 20) throw new Error('Still unfinished after 20 calls.');
    const { elapsedMs, outcome } = await settle(() => read(cohort));
    if (!outcome.ok) throw outcome.error;
    calls.push({ elapsedMs, read: outcome.value });
  }
  return calls;
}

/** Award places NSF sent, in order. Every place once means that nothing was read twice. */
const placesSent = ({ pages, pageSize }: SimulatedNsf, total: number) =>
  pages
    .filter(({ outcome }) => outcome === 'arrived')
    .flatMap(({ count, offset }) =>
      Array.from(
        { length: Math.min(count, pageSize, total - offset) },
        (_, index) => offset + index,
      ),
    )
    .toSorted((a, b) => a - b);
const everyPlace = (total: number) => Array.from({ length: total }, (_, index) => index);

describe('a read', () => {
  it('of a short list is one page in the order of award numbers', async () => {
    const { nsf, read } = setUp(60);
    const chosen = { input: 'aln', name: 'cfdaNumber', value: '47.050' };
    const cohort = cohortOf(60, { filters: filtersOf({ aln: '47.050' }, [chosen]) });
    expect(await succeed(() => read(cohort))).toBe(60);
    expect(nsf.requests).toEqual([[0, 60, 0]]);
    expect(nsf.pages[0]?.parameters).toEqual([chosen, { name: 'sortKey', value: 'awardNumber' }]);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 60 });
  });

  it('of no award asks for nothing', async () => {
    const { cohort, nsf, read } = setUp(0);
    expect(await succeed(() => read(cohort))).toBe(0);
    expect(nsf.pages).toEqual([]);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 0 });
  });

  it('of a longer list has three pages under way at a time', async () => {
    // 100 rows arrive in 5 s, so 200 fit in 10 s.
    const { cohort, nsf, read } = setUp(950, 50);
    const { elapsedMs, outcome } = await settle(() => read(cohort));
    expect(outcome).toEqual({ ok: true, value: 950 });
    expect(nsf.requests).toEqual([
      [0, 100, 0],
      [100, 100, 0],
      [200, 100, 0],
      [300, 200, 5_000],
      [500, 200, 5_000],
      [700, 200, 5_000],
      [900, 50, 15_000],
    ]);
    expect(nsf.mostAtOnce).toBe(3);
    expect(elapsedMs).toBe(17_500);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 950, cents: 47_500_000_000 });
    expect(cohort.isOffCount).toBe(false);
  });

  it('counts as one while it lasts, so that the store keeps its cohort', async () => {
    const { cohort, read } = setUp(950, 50);
    const first = read(cohort);
    const second = read(cohort);
    expect(cohort.readers).toBe(2);
    await vi.runAllTimersAsync();
    await Promise.all([first, second]);
    expect(cohort.readers).toBe(0);
  });
});

describe('the size of a page', () => {
  it('follows the page that ended last', async () => {
    // The first page brings 100 rows in 2 s, the second in 8 s, and the third in 16 s.
    const speeds = [20, 80, 160];
    const { cohort, nsf, read } = setUp(5_000, (_page, index) => speeds[index] ?? 1_000);
    await settle(() => read(cohort));
    expect(nsf.requests.slice(0, 6)).toEqual([
      [0, 100, 0],
      [100, 100, 0],
      [200, 100, 0],
      [300, 500, 2_000],
      [800, 125, 8_000],
      [925, 62, 16_000],
    ]);
  });

  it('is 500 at most', async () => {
    const { cohort, nsf, read } = setUp(3_000, 5);
    expect(await succeed(() => read(cohort))).toBe(3_000);
    expect(nsf.pages.map(({ count }) => count)).toEqual([
      100, 100, 100, 500, 500, 500, 500, 500, 200,
    ]);
  });

  it('allows for the time before the first row', async () => {
    // 4 s of waiting and 1 s of rows: at that pace 10 s are worth 200 rows, not 1,000.
    const { cohort, nsf, read } = setUp(600, 10);
    nsf.openMs = 4_000;
    await settle(() => read(cohort));
    expect(nsf.requests.slice(3)).toEqual([
      [300, 200, 5_000],
      [500, 100, 5_000],
    ]);
  });

  it('is what NSF sends when it caps its pages at 25 rows', async () => {
    const { cohort, nsf, read } = setUp(950, 20);
    nsf.pageSize = 25;
    const { outcome } = await settle(() => read(cohort));
    expect(outcome).toEqual({ ok: true, value: 950 });
    expect(nsf.pages).toHaveLength(38);
    expect(placesSent(nsf, 950)).toEqual(everyPlace(950));
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 950 });
    expect(cohort.isOffCount).toBe(false);
  });
});

describe('the end of a call', () => {
  it('is near 45 s, which the last pages are sized for', async () => {
    // 125 rows fit in 10 s. At 38 s there are 7 s left, which is enough for 87.
    const { cohort, nsf, read } = setUp(5_000, 80);
    const { elapsedMs, outcome } = await settle(() => read(cohort));
    expect(nsf.requests).toEqual([
      [0, 100, 0],
      [100, 100, 0],
      [200, 100, 0],
      ...[8_000, 18_000, 28_000].flatMap((at, round) =>
        [0, 1, 2].map((page) => [300 + (round * 3 + page) * 125, 125, at]),
      ),
      [1_425, 87, 38_000],
      [1_512, 87, 38_000],
      [1_599, 87, 38_000],
    ]);
    expect(outcome).toEqual({ ok: true, value: 1_686 });
    expect(elapsedMs).toBe(44_960);
    expect(cohort).toMatchObject({ awardsRead: 1_686, hasUnread: true });
    expect(cohort.finish()).toBeUndefined();
  });

  it('comes earlier when a page would have to start after 40 s', async () => {
    // Pages end at 20.5 s, 30.34 s, and 40.18 s.
    const { cohort, nsf, read } = setUp(5_000, 205);
    const { elapsedMs } = await settle(() => read(cohort));
    expect(nsf.requests.slice(3)).toEqual([
      [300, 48, 20_500],
      [348, 48, 20_500],
      [396, 48, 20_500],
      [444, 48, 30_340],
      [492, 48, 30_340],
      [540, 48, 30_340],
    ]);
    expect(elapsedMs).toBe(40_180);
  });

  it('aborts what is under way at 50 s, and the next call asks for less until it gets through', async () => {
    // A row takes 2 s, so the first pages would need 200 s.
    const { cohort, nsf, read } = setUp(300, 2_000);
    const next = async () => {
      const from = nsf.pages.length;
      const { elapsedMs, outcome } = await settle(() => read(cohort));
      const pages = nsf.pages
        .slice(from)
        .map(({ count, offset, outcome }) => [offset, count, outcome]);
      return { elapsedMs, outcome, pages };
    };
    expect(await next()).toEqual({
      elapsedMs: 50_000,
      outcome: { ok: true, value: 0 },
      pages: [
        [0, 100, 'aborted'],
        [100, 100, 'aborted'],
        [200, 100, 'aborted'],
      ],
    });
    // 100 rows in 50 s make 20 in 10 s.
    expect(await next()).toEqual({
      elapsedMs: 40_000,
      outcome: { ok: true, value: 60 },
      pages: [
        [0, 20, 'arrived'],
        [20, 20, 'arrived'],
        [40, 20, 'arrived'],
      ],
    });
    // Those took 40 s, which makes 5 in 10 s, but a page never asks for fewer than 10.
    expect(await next()).toEqual({
      elapsedMs: 40_000,
      outcome: { ok: true, value: 60 },
      pages: [60, 70, 80, 90, 100, 110].map((offset) => [offset, 10, 'arrived']),
    });
    expect(await readToEnd(cohort, read)).toHaveLength(3);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 300 });
  });

  it('comes at 230 KB/s after about 2,300 average awards, and 9,999 take 5 calls', async () => {
    // 12.4 KB a row: 250 rows and the overhead of a page make 14 s.
    const { cohort, nsf, read } = setUp(9_999, 54);
    nsf.openMs = 500;
    const calls = await readToEnd(cohort, read);
    expect(calls).toHaveLength(5);
    for (const call of calls.slice(0, 4)) {
      expect(call.read).toBeGreaterThan(2_150);
      expect(call.read).toBeLessThan(2_500);
    }
    expect(Math.max(...calls.map(({ elapsedMs }) => elapsedMs))).toBeLessThanOrEqual(50_000);
    expect(placesSent(nsf, 9_999)).toEqual(everyPlace(9_999));
  });

  it.each([
    ['950 average awards at 230 KB/s', 950, 54, 27_000],
    ['950 average awards at 460 KB/s', 950, 27, 16_000],
    ['332 heavy awards at 230 KB/s', 332, 282, 40_000],
    ['332 heavy awards at 460 KB/s', 332, 141, 21_000],
  ])('comes with everything read for %s', async (_case, count, msPerRow, withinMs) => {
    const { cohort, nsf, read } = setUp(count, msPerRow);
    nsf.openMs = 500;
    const [call, ...more] = await readToEnd(cohort, read);
    expect(more).toEqual([]);
    expect(call?.elapsedMs).toBeLessThan(withinMs);
  });
});

describe('without a turn in the queue', () => {
  /** Another analysis whose pages never arrive takes every connection. */
  function holdConnections(nsf: SimulatedNsf, read: (cohort: Cohort) => Promise<number>) {
    nsf.msPerRow = 1_000_000;
    return read(cohortOf(300));
  }

  it('a first call ends at 40 s with nothing read and nothing lost', async () => {
    const { cohort, nsf, read } = setUp(300);
    const other = holdConnections(nsf, read);
    await vi.advanceTimersByTimeAsync(5_000);
    const { elapsedMs, outcome } = await settle(() => read(cohort));
    expect(outcome).toEqual({ ok: true, value: 0 });
    // `settle` runs the clock until both have ended, but measures this call alone.
    expect(elapsedMs).toBe(40_000);
    expect(nsf.pages).toHaveLength(3);
    expect(await other).toBe(0);
    expect(cohort.take(500)).toMatchObject({ end: 300, start: 0 });
  });

  it('a continued call keeps what was read before', async () => {
    const { cohort, nsf, read } = setUp(5_000, 80);
    await settle(() => read(cohort));
    const before = { read: cohort.awardsRead, sent: nsf.pages.length };
    const other = holdConnections(nsf, read);
    const { elapsedMs, outcome } = await settle(() => read(cohort));
    await other;
    expect(outcome).toEqual({ ok: true, value: 0 });
    expect(elapsedMs).toBe(40_000);
    expect(nsf.pages.length - before.sent).toBe(3);
    expect(cohort.awardsRead).toBe(before.read);

    nsf.msPerRow = 1;
    await readToEnd(cohort, read);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 5_000 });
    expect(cohort.isOffCount).toBe(false);
  });

  it('a page holds no place, so its range goes to whoever gets there first', async () => {
    const { cohort, nsf, read } = setUp(1_000, 50);
    const other = holdConnections(nsf, read);
    const waiting = read(cohort);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(nsf.pages).toHaveLength(3);
    expect(cohort.take(1_000)).toMatchObject({ end: 1_000, start: 0 });
    await vi.runAllTimersAsync();
    expect(await Promise.all([other, waiting])).toEqual([0, 0]);
  });

  it('a page whose turn comes after all is taken asks for nothing', async () => {
    // One connection is free, so two pages of this read wait while the first takes everything.
    const { cohort, nsf, read } = setUp(80, 100);
    const other = cohortOf(200);
    nsf.msPerRow = (_page, index) => (index < 2 ? 200 : 100);
    const holding = read(other);
    const outcome = await succeed(() => read(cohort));
    expect(outcome).toBe(80);
    await holding;
    expect(nsf.pages).toHaveLength(3);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 80 });
  });
});

describe('a page that fails', () => {
  const failing =
    (...indexes: number[]): SimulatedNsf['trouble'] =>
    (_page, index) =>
      indexes.includes(index) ? { afterMs: 1_000, error: outage() } : undefined;

  it('after others arrived ends the call early, without an error', async () => {
    const { cohort, nsf, read } = setUp(2_000, 50);
    nsf.trouble = failing(4);
    const ctx = createMockContext();
    const { elapsedMs, outcome } = await settle(() => read(cohort, ctx));
    // Three pages of 100, then two of 200 that were under way beside the one that failed.
    expect(outcome).toEqual({ ok: true, value: 700 });
    expect(elapsedMs).toBe(15_000);
    expect(nsf.pages).toHaveLength(6);
    expect((ctx.log as MockContextLogger).calls).toMatchObject([
      { data: { reason: 'nsf_unavailable' }, level: 'warning' },
    ]);

    // Its range is the first the next call reads.
    nsf.trouble = () => undefined;
    await settle(() => read(cohort));
    expect(nsf.pages[6]?.offset).toBe(500);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 2_000 });
    expect(placesSent(nsf, 2_000)).toEqual(everyPlace(2_000));
  });

  it('before others arrive does not hide what they bring', async () => {
    const { cohort, nsf, read } = setUp(2_000, 50);
    nsf.trouble = failing(0);
    expect(await succeed(() => read(cohort))).toBe(200);
    expect(nsf.pages).toHaveLength(3);
  });

  it('is thrown when no award arrived, and the cohort can still be read', async () => {
    const { cohort, nsf, read } = setUp(2_000, 50);
    nsf.trouble = failing(0, 1, 2);
    const ctx = createMockContext();
    const { elapsedMs, outcome } = await settle(() => read(cohort, ctx));
    expect(outcome).toMatchObject({ error: { data: { reason: 'nsf_unavailable' } }, ok: false });
    expect(elapsedMs).toBe(1_000);
    expect(nsf.pages).toHaveLength(3);
    expect(cohort).toMatchObject({ awardsRead: 0, readers: 0 });

    nsf.trouble = () => undefined;
    expect(await succeed(() => read(cohort))).toBe(2_000);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 2_000 });
  });

  it('is thrown when the pages beside it ran out of time', async () => {
    const { cohort, nsf, read } = setUp(300, 1_000);
    nsf.trouble = failing(1);
    const { elapsedMs, outcome } = await settle(() => read(cohort));
    expect(outcome).toMatchObject({ error: { data: { reason: 'nsf_unavailable' } }, ok: false });
    expect(elapsedMs).toBe(50_000);
  });

  it('at first and arrives on the second try costs only the wait', async () => {
    const { cohort, nsf, read } = setUp(900, 10);
    nsf.trouble = (_page, index) => (index === 1 ? { afterMs: 500, isRetried: true } : undefined);
    expect(await succeed(() => read(cohort))).toBe(900);
    // The second try, a second later, takes the range of the first, and nobody else has read it.
    expect(nsf.requests.filter(([offset]) => offset === 100)).toEqual([
      [100, 100, 0],
      [100, 100, 1_500],
    ]);
    expect(placesSent(nsf, 900)).toEqual(everyPlace(900));
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 900 });
  });
});

describe('a list that changes during the read', () => {
  /** Swaps the list 3 s into the read, while the first three pages are under way. */
  function changeTo(nsf: SimulatedNsf, list: SimulatedNsf['list']) {
    setTimeout(() => {
      nsf.list = list;
    }, 3_000);
  }

  it('and grows at its end is read to the new end', async () => {
    const { cohort, nsf, read } = setUp(950, 50);
    changeTo(nsf, awardList(1_200));
    expect(await succeed(() => read(cohort))).toBe(1_200);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 1_200 });
    expect(cohort).toMatchObject({ awardsRead: 1_200, isOffCount: true, total: 1_200 });
  });

  it('and gains an award before the read ones counts the repeated one once', async () => {
    const { cohort, nsf, read } = setUp(950, 50);
    const [added] = awardList(1, () => ({ id: '2399999' }));
    changeTo(nsf, [added!, ...nsf.list]);
    // The award at place 299 moved to 300 and comes twice; the added one at place 0 never comes.
    expect(await succeed(() => read(cohort))).toBe(951);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 950 });
    expect(cohort).toMatchObject({ awardsRead: 950, isOffCount: true, total: 951 });
  });

  it('and shrinks ends at the new end', async () => {
    const { cohort, nsf, read } = setUp(950, 50);
    changeTo(nsf, nsf.list.slice(0, 700));
    expect(await succeed(() => read(cohort))).toBe(700);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 700 });
    expect(cohort).toMatchObject({ awardsRead: 700, isOffCount: true, total: 700 });
  });

  it('or is shorter than NSF counts ends where the awards do', async () => {
    const { nsf, read } = setUp(4_990, 5);
    nsf.total = 5_000;
    const cohort = cohortOf(5_000);
    expect(await succeed(() => read(cohort))).toBe(4_990);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 4_990 });
    expect(cohort).toMatchObject({ awardsRead: 4_990, isOffCount: true, total: 5_000 });
    expect(nsf.pages.filter(({ offset }) => offset >= 4_990)).toHaveLength(1);
  });
});

describe('a page without awards', () => {
  /** Leaves the page that starts at `offset` empty as long as `isEmpty` says. */
  const emptyAt =
    (offset: number, isEmpty: () => boolean): SimulatedNsf['trouble'] =>
    (page): Trouble | undefined =>
      page.offset === offset && isEmpty() ? { rows: [] } : undefined;

  it('in the middle of the list is asked for again once awards come after it', async () => {
    const { cohort, nsf, read } = setUp(950, 50);
    let empty = 1;
    nsf.trouble = emptyAt(100, () => empty-- > 0);
    expect(await succeed(() => read(cohort))).toBe(950);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 950 });
    expect(cohort.isOffCount).toBe(false);
  });

  it('that stays empty in the middle fails every call, never a short total', async () => {
    const { cohort, nsf, read } = setUp(950, 50);
    nsf.trouble = emptyAt(100, () => true);
    await settle(() => read(cohort));
    expect(cohort.finish()).toBeUndefined();
    for (let call = 0; call < 3; call += 1) await settle(() => read(cohort));
    expect(await failure(() => read(cohort))).toMatchObject({
      data: { reason: 'nsf_unavailable' },
    });
    expect(cohort.finish()).toBeUndefined();
    expect(cohort.awardsRead).toBeGreaterThan(0);
  });

  it('at the start of the list fails', async () => {
    const { cohort, nsf, read } = setUp(60);
    nsf.trouble = () => ({ rows: [] });
    expect(await failure(() => read(cohort))).toMatchObject({
      data: { reason: 'nsf_unavailable' },
    });
    expect(cohort.finish()).toBeUndefined();
  });

  it('whose count says that nothing matches any more is not the end of the list', async () => {
    const { cohort, nsf, read } = setUp(950, 50);
    nsf.trouble = ({ offset }) => (offset >= 300 ? { rows: [], total: 0 } : undefined);
    expect(await succeed(() => read(cohort))).toBe(300);
    expect(cohort.finish()).toBeUndefined();
    expect(cohort.total).toBe(950);
    expect(await failure(() => read(cohort))).toMatchObject({
      data: { reason: 'nsf_unavailable' },
    });
  });
});

describe('a caller who leaves', () => {
  it('stops the pages under way at once, and their ranges can be read again', async () => {
    const { cohort, nsf, read } = setUp(2_000, 50);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 9_000);
    const { elapsedMs, outcome } = await settle(() =>
      read(cohort, createMockContext({ signal: controller.signal })),
    );
    expect(outcome.ok).toBe(false);
    expect(elapsedMs).toBe(9_000);
    expect(nsf.pages.slice(3)).toMatchObject([
      { endedAt: 9_000, outcome: 'aborted' },
      { endedAt: 9_000, outcome: 'aborted' },
      { endedAt: 9_000, outcome: 'aborted' },
    ]);
    expect(cohort).toMatchObject({ awardsRead: 300, readers: 0 });

    expect(await succeed(() => read(cohort))).toBe(1_700);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 2_000 });
    expect(placesSent(nsf, 2_000)).toEqual(everyPlace(2_000));
  });

  it('gets the cancellation even when it looks like a failed page after others arrived', async () => {
    const { cohort, read } = setUp(2_000, 50);
    const controller = new AbortController();
    const cancelled = requestCancelled('The caller has gone.');
    setTimeout(() => controller.abort(cancelled), 9_000);
    const ctx = createMockContext({ signal: controller.signal });
    expect(await failure(() => read(cohort, ctx))).toBe(cancelled);
    expect(cohort.awardsRead).toBe(300);
  });

  it('does not disturb another call on the same cohort', async () => {
    const { cohort, nsf, read } = setUp(2_000, 50);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 9_000);
    const leaving = read(cohort, createMockContext({ signal: controller.signal })).catch(
      () => 'left',
    );
    const staying = read(cohort);
    await vi.runAllTimersAsync();
    expect(await leaving).toBe('left');
    await staying;
    await readToEnd(cohort, read);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 2_000 });
    expect(placesSent(nsf, 2_000)).toEqual(everyPlace(2_000));
  });
});

describe('a set in windows of start dates', () => {
  /** Two in five start in 1990, the others in 2010, so the set is 4,800 and 7,200. */
  const TWO_WINDOWS = awardsStarting(12_000, (index) =>
    index % 5 < 2 ? '1990-06-15' : '2010-06-15',
  );
  const EARLY = [{ name: 'startDateEnd', value: '07/01/2005' }];
  const LATE = [{ name: 'startDateStart', value: '07/02/2005' }];
  /** All start within a year, so it takes five rounds of two counts to halve them. */
  const ONE_YEAR = awardsStarting(
    12_000,
    (index) => `2026-${String((index % 12) + 1).padStart(2, '0')}-01`,
  );

  function setUpWindows(list: SimulatedNsf['list'], msPerRow = 1) {
    const { nsf, read } = setUp(0, msPerRow);
    nsf.list = list;
    const parameters = [{ input: 'aln', name: 'cfdaNumber', value: '47.050' }];
    // NSF counts no further than 10,000.
    const cohort = cohortOf(10_000, { filters: filtersOf({ aln: '47.050' }, parameters) });
    return { cohort, nsf, parameters, read };
  }
  const askedAt = ({ counts }: SimulatedNsf) => counts.map((count) => count.askedAt);
  const windowOf = (parameters: SimulatedNsf['counts'][number]['parameters']) =>
    parameters.filter(({ name }) => name.startsWith('startDate'));

  it('is counted, then read one window after the other under the same filters', async () => {
    const { cohort, nsf, parameters, read } = setUpWindows(TWO_WINDOWS);
    expect(await succeed(() => read(cohort))).toBe(12_000);
    expect(nsf.counts.map((count) => count.parameters)).toEqual([
      [...parameters, ...EARLY],
      [...parameters, ...LATE],
    ]);
    const byWindow = Map.groupBy(nsf.pages, (page) =>
      page.parameters.map(({ value }) => value).join(),
    );
    expect([...byWindow.keys()]).toEqual([
      '47.050,07/01/2005,awardNumber',
      '47.050,07/02/2005,awardNumber',
    ]);
    // Every place of each window once, and none past its end.
    const places = [...byWindow.values()].map((pages) =>
      pages.flatMap(({ count, offset }) =>
        Array.from({ length: count }, (_, index) => offset + index),
      ),
    );
    expect(places).toEqual([everyPlace(4_800), everyPlace(7_200)]);
    expect(nsf.mostAtOnce).toBe(3);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 12_000, cents: 600_000_000_000 });
    expect(cohort).toMatchObject({ awardsRead: 12_000, isOffCount: false, total: 12_000 });
  });

  it('over several calls gets on with each, in whatever window it stopped', async () => {
    const { cohort, nsf, read } = setUpWindows(TWO_WINDOWS, 27);
    nsf.openMs = 500;
    const progress: number[] = [];
    const offsets: number[] = [];
    while (!cohort.finish()) {
      if (progress.length === 8) throw new Error('Still unfinished after 8 calls.');
      offsets.push(nsf.pages.length);
      const { elapsedMs } = await settle(() => read(cohort));
      expect(elapsedMs).toBeLessThanOrEqual(50_000);
      progress.push(cohort.awardsRead);
      expect(cohort.total).toBe(12_000);
    }
    expect(progress).toEqual(progress.toSorted((a, b) => a - b));
    expect(progress.at(-1)).toBe(12_000);
    // The second call begins in the first window and the third in the second one.
    const firstPages = offsets.map((index) => nsf.pages[index]!);
    expect(firstPages.map((page) => windowOf(page.parameters))).toEqual([EARLY, EARLY, LATE]);
    expect(firstPages.slice(1).every(({ offset }) => offset > 0)).toBe(true);
    // The windows were looked for once.
    expect(nsf.counts).toHaveLength(2);
    expect(nsf.pages.reduce((sum, { count }) => sum + count, 0)).toBe(12_000);
  });

  it('is counted two windows at a time, so that slow counts leave time to read', async () => {
    const { cohort, nsf, read } = setUpWindows(ONE_YEAR);
    nsf.counting = () => ({ afterMs: 5_000 });
    expect(await succeed(() => read(cohort))).toBe(12_000);
    expect(askedAt(nsf)).toEqual([0, 0, 5, 5, 10, 10, 15, 15, 20, 20].map((at) => at * 1_000));
    expect(nsf.pages[0]?.openedAt).toBe(25_000);
  });

  it('is counted two windows at a time also when both halves are too long', async () => {
    // 11,000 awards start in each half, and searches need the third connection.
    const { cohort, nsf, read } = setUpWindows(
      awardsStarting(22_000, (index) => `${1983 + (index % 44)}-01-01`),
    );
    nsf.counting = () => ({ afterMs: 2_000 });
    await settle(() => read(cohort));
    expect(askedAt(nsf)).toEqual([0, 0, 2, 2, 4, 4].map((at) => at * 1_000));
    expect(cohort.total).toBe(22_000);
  });

  it('starts no count after 40 s, and the next call goes on from there', async () => {
    const { cohort, nsf, read } = setUpWindows(ONE_YEAR);
    nsf.counting = () => ({ afterMs: 9_900 });
    const first = await settle(() => read(cohort));
    expect(first).toEqual({ elapsedMs: 49_500, outcome: { ok: true, value: 0 } });
    expect(askedAt(nsf)).toEqual(
      [0, 0, 9.9, 9.9, 19.8, 19.8, 29.7, 29.7, 39.6, 39.6].map((at) => Math.round(at * 1_000)),
    );
    // It was counted, but too late to read a page.
    expect(cohort).toMatchObject({
      awardsRead: 0,
      hasUnread: true,
      isCounted: true,
      total: 12_000,
    });
    expect(nsf.pages).toEqual([]);
    expect(await succeed(() => read(cohort))).toBe(12_000);
    expect(nsf.counts).toHaveLength(10);
  });

  it('that a call could not count is not counted twice by the next', async () => {
    const { cohort, nsf, read } = setUpWindows(ONE_YEAR);
    nsf.counting = () => ({ afterMs: 20_000 });
    const first = await settle(() => read(cohort));
    // The third round would start at 40 s.
    expect(first).toEqual({ elapsedMs: 40_000, outcome: { ok: true, value: 0 } });
    expect(cohort).toMatchObject({ hasUnread: false, isCounted: false, total: 10_000 });
    expect(cohort.finish()).toBeUndefined();
    nsf.counting = () => ({ afterMs: 300 });
    expect(await succeed(() => read(cohort))).toBe(12_000);
    expect(nsf.counts).toHaveLength(10);
    expect(new Set(nsf.counts.map(({ parameters }) => JSON.stringify(parameters))).size).toBe(10);
  });

  it('asks again for the one count that took too long, not for the other', async () => {
    const { cohort, nsf, read } = setUpWindows(TWO_WINDOWS);
    const slow = timeout('NSF did not finish answering in time.', { reason: 'nsf_timeout' });
    nsf.counting = (index) => (index === 1 ? { afterMs: 21_000, error: slow } : { afterMs: 300 });
    expect(await succeed(() => read(cohort))).toBe(12_000);
    expect(nsf.counts.map(({ parameters }) => windowOf(parameters))).toEqual([EARLY, LATE, LATE]);
    expect(askedAt(nsf)).toEqual([0, 0, 21_000]);
  });

  it('ends its call at 50 s when no count ever comes', async () => {
    const { cohort, nsf, read } = setUpWindows(TWO_WINDOWS);
    nsf.counting = () => ({ afterMs: 1_000_000 });
    expect(await settle(() => read(cohort))).toEqual({
      elapsedMs: 50_000,
      outcome: { ok: true, value: 0 },
    });
    expect(cohort).toMatchObject({ isCounted: false, readers: 0 });
  });

  it('fails when NSF fails to count, and a later call goes on', async () => {
    const { cohort, nsf, read } = setUpWindows(ONE_YEAR);
    nsf.counting = (index) => ({ afterMs: 300, ...(index === 3 && { error: outage() }) });
    expect(await failure(() => read(cohort))).toMatchObject({
      data: { reason: 'nsf_unavailable' },
    });
    expect(cohort).toMatchObject({ isCounted: false, readers: 0 });
    expect(nsf.counts).toHaveLength(4);
    nsf.counting = () => ({ afterMs: 300 });
    expect(await succeed(() => read(cohort))).toBe(12_000);
    expect(nsf.counts).toHaveLength(11);
  });

  describe('that NSF counted wrong', () => {
    const FIFTY_YEARS = awardsStarting(22_000, (index) => `${1976 + (index % 50)}-01-01`);

    it.each<[string, number, number]>([
      ['the first window at 0', 0, 0],
      ['a window of the second round at 0', 2, 0],
      ['a window of the second round far too low', 3, 700],
    ])('%s is read whole all the same', async (_case, wrong, total) => {
      const { cohort, nsf, read } = setUpWindows(FIFTY_YEARS);
      nsf.counting = (index) => ({ afterMs: 300, ...(index === wrong && { total }) });
      await readToEnd(cohort, read);
      expect(cohort.finish()).toMatchObject({ awardsTotaled: 22_000 });
      expect(cohort).toMatchObject({ awardsRead: 22_000, total: 22_000 });
    });

    it('at 0 in every window fails, and a later call counts again', async () => {
      const { cohort, nsf, read } = setUpWindows(TWO_WINDOWS);
      nsf.counting = () => ({ afterMs: 300, total: 0 });
      expect(await failure(() => read(cohort))).toMatchObject({
        data: { reason: 'nsf_unavailable' },
      });
      expect(cohort.finish()).toBeUndefined();
      nsf.counting = () => ({ afterMs: 300 });
      expect(await succeed(() => read(cohort))).toBe(12_000);
    });

    it('every time ends the call after the second, with what arrived', async () => {
      const { cohort, nsf, read } = setUpWindows(FIFTY_YEARS);
      nsf.counting = (index) => ({ afterMs: 300, ...(index > 1 && { total: 700 }) });
      expect(await succeed(() => read(cohort))).toBeGreaterThan(0);
      expect(cohort.finish()).toBeUndefined();
      expect(cohort).toMatchObject({ isCounted: false, readers: 0 });
      // Two for the whole set, two for its first half, and two for that half again.
      expect(nsf.counts).toHaveLength(6);
    });

    it('keeps what arrived when the count that follows fails', async () => {
      const { cohort, nsf, read } = setUpWindows(FIFTY_YEARS);
      nsf.counting = (index) => ({
        afterMs: 300,
        ...(index === 0 && { total: 0 }),
        ...(index > 3 && { error: outage() }),
      });
      const arrived = await succeed(() => read(cohort));
      expect(arrived).toBeGreaterThan(0);
      expect(cohort.finish()).toBeUndefined();
      expect(cohort).toMatchObject({ isCounted: false, readers: 0 });
      expect(cohort.awardsRead).toBeLessThanOrEqual(cohort.total);
      nsf.counting = () => ({ afterMs: 300 });
      await readToEnd(cohort, read);
      expect(cohort).toMatchObject({ awardsRead: 22_000, total: 22_000 });
    });
  });

  it('is cut only when it grows past the 10,000th award during the read', async () => {
    const { cohort, nsf, read } = setUp(9_990);
    const grown = awardsStarting(10_050, (index) => `${1976 + (index % 50)}-01-01`);
    nsf.list = grown.slice(0, 9_990);
    nsf.trouble = ({ offset }) => {
      if (offset >= 5_000) nsf.list = grown;
      return;
    };
    await readToEnd(cohort, read);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 10_050 });
    expect(cohort).toMatchObject({ awardsRead: 10_050, total: 10_050 });
  });

  it('stops counting at once for a caller who leaves', async () => {
    const { cohort, nsf, read } = setUpWindows(ONE_YEAR);
    nsf.counting = () => ({ afterMs: 4_000 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 6_000);
    const { elapsedMs, outcome } = await settle(() =>
      read(cohort, createMockContext({ signal: controller.signal })),
    );
    expect(outcome.ok).toBe(false);
    expect(elapsedMs).toBe(6_000);
    expect(cohort.readers).toBe(0);
    expect(await succeed(() => read(cohort))).toBe(12_000);
    // The two counts of the second round were under way.
    expect(nsf.counts).toHaveLength(12);
  });

  it('is read by two calls that both had to wait for its windows', async () => {
    const { cohort, nsf, read } = setUpWindows(TWO_WINDOWS, 5);
    nsf.counting = (index) => ({ afterMs: 1_000 + index * 1_000 });
    const calls = [read(cohort), read(cohort)];
    expect(cohort.readers).toBe(2);
    await vi.runAllTimersAsync();
    const [first = 0, second = 0] = await Promise.all(calls);
    expect(first + second).toBe(12_000);
    expect(Math.min(first, second)).toBeGreaterThan(0);
    expect(nsf.pages.reduce((sum, { count }) => sum + count, 0)).toBe(12_000);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 12_000 });
    expect(cohort.isOffCount).toBe(false);
  });

  it('of 25,000 awards is read to the end, and no page goes past the 10,000th of its window', async () => {
    const { cohort, nsf, read } = setUpWindows(
      awardsStarting(25_000, (index) => `${1976 + (index % 50)}-01-01`),
    );
    await readToEnd(cohort, read);
    expect(cohort.finish()).toMatchObject({ awardsTotaled: 25_000, cents: 1_250_000_000_000 });
    expect(cohort).toMatchObject({ awardsRead: 25_000, isOffCount: false, total: 25_000 });
    for (const { count, offset } of nsf.pages) expect(offset + count).toBeLessThan(10_000);
    expect(nsf.pages.reduce((sum, { count }) => sum + count, 0)).toBe(25_000);
  });

  it('that is too large is not read', async () => {
    const { cohort, nsf, read } = setUpWindows(
      awardsStarting(25_001, (index) => `${1976 + (index % 50)}-01-01`),
    );
    expect(await succeed(() => read(cohort))).toBe(0);
    expect(cohort.windows.excess).toBe('set');
    expect(nsf.pages).toEqual([]);
    const asked = nsf.counts.length;
    // Nor counted again when its cursor comes back.
    expect(await succeed(() => read(cohort))).toBe(0);
    expect(nsf.counts).toHaveLength(asked);
  });

  it.each<[string, number, string, number]>([
    // The second window was not read yet, so the award comes with it, and with the first before.
    ['from the first window to the second is counted once', 0, '2010-06-15', 12_000],
    // The first window was read without it, and the second no longer has it.
    ['from the second window to the first is missed', 11_999, '1990-06-15', 11_999],
  ])('an award that moves %s, and the count is off', async (_case, index, startDate, totaled) => {
    const { cohort, nsf, read } = setUpWindows(TWO_WINDOWS);
    nsf.trouble = (page) => {
      // The list changes as the first page of the second window opens.
      if (windowOf(page.parameters)[0]?.name === 'startDateStart')
        nsf.list = TWO_WINDOWS.with(index, { ...TWO_WINDOWS[index]!, startDate });
      return;
    };
    await settle(() => read(cohort));
    expect(cohort.finish()).toMatchObject({ awardsTotaled: totaled });
    expect(cohort.isOffCount).toBe(true);
  });
});

it('two calls on one cohort read different awards and share the end', async () => {
  const { cohort, nsf, read } = setUp(1_500, 50);
  const calls = [read(cohort), read(cohort)];
  await vi.runAllTimersAsync();
  const [first = 0, second = 0] = await Promise.all(calls);
  expect(first + second).toBe(1_500);
  expect(Math.min(first, second)).toBeGreaterThan(0);
  expect(placesSent(nsf, 1_500)).toEqual(everyPlace(1_500));
  expect(cohort.finish()).toMatchObject({ awardsTotaled: 1_500 });
});
