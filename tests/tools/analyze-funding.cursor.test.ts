/**
 * @fileoverview Tests for `nsf_analyze_funding` over several calls: what an unfinished call returns,
 * how its cursor continues the count, and how the cursor of a finished set pages its breakdowns.
 * @module tests/tools/analyze-funding.cursor.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  disposeNsfServices,
  getNsfServices,
  initNsfServices,
} from '@/services/nsf/nsf-services.js';
import {
  type AnalysisInput,
  type AnalysisOutput,
  analysisFailure,
  analyze,
  analyzeToEnd,
  bareAwards,
  figuresOf,
  nsfSends,
  rawAwards,
  readAnalysis,
  startAnalysis,
  worth,
} from '../helpers/analysis.js';
import { awardsBody, type RawAward, rawFellow } from '../helpers/award-rows.js';
import { cohortOf } from '../helpers/cohorts.js';
import { AWARDS, REFINE, settle, useFakeNsf, webPage } from '../helpers/fake-nsf.js';
import { queriesTo } from '../helpers/sent-queries.js';
import { unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();

const MINUTE = 60_000;
const FILTERS = { aln: '47.050' };
/**
 * At this speed 100 awards take 25 s and 40 take 10 s, so the first call reads three pages of 100
 * and six of 40, and the second twelve of 40.
 */
const SLOW = 250;
const FIRST_CALL = 540;
const SECOND_CALL = 1_020;

/** Awards that differ in amount, year, awardee, state, and program. */
const varied = (count: number) =>
  rawAwards(
    count,
    (index): RawAward => ({
      awardeeName: `University ${index % 40}`,
      awardeeStateCode: ['WA', 'OR', 'AK', ''][index % 4],
      date: `${index % 2 === 0 ? '09' : '10'}/15/20${10 + (index % 14)}`,
      fundsObligated:
        index % 11 === 0
          ? []
          : [`FY 2020 = $${1_000 + index}.37`, `FY 2021 = -$${(index % 7) * 10}.10`],
      fundsObligatedAmt: index % 13 === 0 ? 'pending' : String(2_000 + index),
      managingPec: index % 7 === 0 ? '118100' : '165000',
      ueiNumber: `ABCDEFGHJK${10 + (index % 40)}`,
    }),
  );

/** What an unfinished call must not contain, since a partial sum would mislead. */
const TOTALS = [
  'awards_totaled',
  'by_award_type',
  'by_award_year',
  'by_awardee',
  'by_directorate',
  'by_division',
  'by_obligation_year',
  'by_program',
  'by_state',
  'collaborative_awards',
  'largest_awards',
  'median_obligated',
  'next_top_offset',
  'obligated_total',
  'terminated',
  'unallocated_amount',
  'unreadable_awards',
  'unsplit_awards',
] as const satisfies (keyof AnalysisOutput)[];

/** Places in the list that NSF was asked for, with the ones asked for twice named twice. */
const placesAskedFor = () =>
  queriesTo(nsf, AWARDS)
    .filter(({ rpp }) => rpp !== '0')
    .flatMap(({ offset, rpp }) =>
      Array.from({ length: Number(rpp) }, (_, index) => Number(offset) + index),
    )
    .toSorted((a, b) => a - b);
const everyPlace = (total: number) => Array.from({ length: total }, (_, index) => index);

describe('a set too large for one call', () => {
  it('comes back unfinished, with a cursor and no totals', async () => {
    nsfSends(nsf, rawAwards(1_200), { msPerRow: SLOW });
    const { elapsedMs, outcome } = await settle(() => startAnalysis(FILTERS));
    if (!outcome.ok) throw outcome.error;
    const { output, text } = readAnalysis(outcome.value);
    expect(elapsedMs).toBeLessThanOrEqual(51_000);
    expect(output).toMatchObject({
      applied_filters: { aln: '47.050', status: 'any' },
      awards_read: FIRST_CALL,
      cohort_total: 1_200,
      complete: false,
    });
    expect(output.cursor).toMatch(/^[0-9a-f]{32}$/);
    for (const field of TOTALS) expect(output).not.toHaveProperty(field);
    const notice =
      'Read 540 of 1,200 awards. Call nsf_analyze_funding again with this cursor; totals come when every award has been read.';
    expect(output.notice).toContain(notice);
    expect(unescapeMarkdown(text)).toContain(notice);
    expect(text).toContain(`\`${output.cursor}\``);
    expect(text).not.toContain('$');
  });

  it('gives the totals of an uninterrupted read once it is continued to the end', async () => {
    // 100 awards take 40 s and 25 take 10 s: three pages of 100, then twelve of 25, then the rest.
    const awards = varied(650);
    const paced = nsfSends(nsf, awards, { msPerRow: 400 });
    const results = await analyzeToEnd({ ...FILTERS, top: 40 });
    expect(results.map(({ awards_read }) => awards_read)).toEqual([300, 600, 650]);
    const last = results.at(-1)!;
    expect(placesAskedFor()).toEqual(everyPlace(650));
    // The set is counted once, by the first call.
    expect(queriesTo(nsf, AWARDS).filter(({ rpp }) => rpp === '0')).toHaveLength(1);

    paced.msPerRow = 0;
    const { output: atOnce } = await analyze(FILTERS);
    expect(atOnce.complete).toBe(true);
    expect(figuresOf(last)).toEqual(figuresOf(atOnce));

    // Worked out here from the same numbers, in cents.
    let [cents, split] = [0, 0];
    for (const [index] of awards.entries()) {
      if (index % 13 === 0) continue;
      const lines = (1_000 + index) * 100 + 37 - ((index % 7) * 1_000 + 10);
      cents += index % 11 === 0 ? (2_000 + index) * 100 : lines;
      split += index % 11 === 0 ? 0 : lines;
    }
    expect(last).toMatchObject({
      awards_totaled: 600,
      obligated_total: cents / 100,
      unallocated_amount: (cents - split) / 100,
      unreadable_awards: { length: 50 },
    });
  });

  it('counts no person of a district as read, so the number never goes down', async () => {
    // Three pages of 100 in the first call, eight of those awards to people, then the last five.
    const people = new Set([3, 50, 99, 120, 121, 250, 251, 299]);
    const awards = rawAwards(305).map((award, index) =>
      people.has(index) ? rawFellow({ id: award.id, transType: 'Standard Grant' }) : award,
    );
    nsfSends(nsf, awards, { msPerRow: 400 });
    const results = await analyzeToEnd({ performance_district: 'WA07' });
    expect(results.map(({ awards_read, cohort_total }) => [awards_read, cohort_total])).toEqual([
      [292, 500],
      [297, 297],
    ]);
    expect(results[0]?.notice).toContain('Read 292 of 500 awards.');
  });

  it('does not ask again for a filter, a count, or a list', async () => {
    const paced = nsfSends(nsf, rawAwards(1_200), { msPerRow: SLOW });
    const { output } = await analyze(FILTERS);
    const before = nsf.requests.length;
    paced.msPerRow = 0;
    const next = await analyze({ cursor: output.cursor });
    expect(next.output).toMatchObject({
      applied_filters: { aln: '47.050', status: 'any' },
      awards_totaled: 1_200,
      complete: true,
    });
    const queries = queriesTo(nsf, AWARDS).slice(before);
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries)
      expect(query).toMatchObject({ cfdaNumber: '47.050', sortKey: 'awardNumber' });
    expect(nsf.requests).toHaveLength(before + queries.length);
  });

  it('has no cursor any more once everything is on the page', async () => {
    const paced = nsfSends(nsf, rawAwards(1_200), { msPerRow: SLOW });
    const { output } = await analyze(FILTERS);
    paced.msPerRow = 0;
    const last = await analyze({ cursor: output.cursor, top: 500 });
    expect(last.output).toMatchObject({
      awards_totaled: 1_200,
      complete: true,
      largest_awards: { award_count: 500, rows: { length: 500 } },
    });
    expect(last.output).not.toHaveProperty('cursor');
    expect(last.output.notice).not.toContain('Call nsf_analyze_funding again');
  });

  it('reads a heavy program in one call at 230 KB/s, about 25 s', async () => {
    // 950 awards of 12.4 KB each.
    nsfSends(nsf, rawAwards(950), { msPerRow: 54 });
    const { elapsedMs, outcome } = await settle(() => startAnalysis({ programs: ['165000'] }));
    if (!outcome.ok) throw outcome.error;
    expect(readAnalysis(outcome.value).output).toMatchObject({ awards_read: 950, complete: true });
    expect(elapsedMs).toBeLessThan(27_000);
  });
});

describe('a set in windows of start dates', () => {
  const noRealCount = () => nsf.answerAll(REFINE, () => new Response('', { status: 404 }));
  /** Awards that all start in 2026, which takes six rounds of counts to find out. */
  const inOneYear = (count: number) =>
    bareAwards(count, (index) => ({
      startDate: `${String((index % 12) + 1).padStart(2, '0')}/01/2026`,
    }));
  const COUNTING =
    'At least 10,000 awards match, and NSF had not finished counting them when this call ended. Call nsf_analyze_funding again with this cursor to go on.';
  /** Lets three pages through, enough to show that the set is being read. */
  const threePages = (offset: number) => (offset >= 300 ? webPage(503) : undefined);
  const countsSent = () => queriesTo(nsf, AWARDS).filter(({ rpp }) => rpp === '0').length;

  it('gets on with every call, and is totaled as one by the last', async () => {
    noRealCount();
    // Award 1 gets $1, award 2 $2, and so on.
    const awards = bareAwards(10_400, (index) => worth(index + 1));
    nsfSends(nsf, awards, { isDated: true, msPerRow: 20 });
    const results = await analyzeToEnd(FILTERS);
    // 100 awards take 2 s, so later pages have 500 and take 10 s. The first window ends with one of
    // 360 at 29.2 s, which leaves its connection time for 500 more and then 290.
    expect(results.map(({ awards_read }) => awards_read)).toEqual([6_450, 10_400]);
    expect(results.map(({ cohort_total }) => cohort_total)).toEqual([10_400, 10_400]);
    expect(results.at(-1)).toMatchObject({
      awards_totaled: 10_400,
      median_obligated: 5_200.5,
      obligated_total: 54_085_200,
    });
    // The whole set and its halves are counted by the first call, and no window again.
    expect(countsSent()).toBe(3);
  });

  it('that NSF counts too slowly for one call is counted further by the next', async () => {
    noRealCount();
    const paced = nsfSends(nsf, inOneYear(12_000), { countMs: 9_000, isDated: true });
    const { elapsedMs, outcome } = await settle(() => startAnalysis(FILTERS));
    if (!outcome.ok) throw outcome.error;
    const { output, text } = readAnalysis(outcome.value);
    expect(elapsedMs).toBe(45_000);
    expect(output).toMatchObject({ awards_read: 0, cohort_total: 10_000, complete: false });
    expect(output.cursor).toMatch(/^[0-9a-f]{32}$/);
    for (const field of TOTALS) expect(output).not.toHaveProperty(field);
    expect(output.notice).toContain(COUNTING);
    expect(unescapeMarkdown(text)).toContain(COUNTING);
    const counted = countsSent();
    Object.assign(paced, { countMs: 0, respond: threePages });
    const next = await analyze({ cursor: output.cursor });
    expect(next.output).toMatchObject({ awards_read: 300, cohort_total: 12_000, complete: false });
    expect(next.output.notice).toContain('Read 300 of 12,000 awards.');
    // Every window once: one count for the set and two for each of five rounds.
    expect([counted, countsSent()]).toEqual([9, 11]);
  });

  it('that turns out too large only in a later call is refused there', async () => {
    noRealCount();
    const paced = nsfSends(nsf, inOneYear(25_001), { countMs: 9_000, isDated: true });
    const { output } = await analyze(FILTERS);
    expect(output.notice).toContain(COUNTING);
    paced.countMs = 0;
    for (let call = 0; call < 2; call += 1) {
      const { error } = await analysisFailure({ cursor: output.cursor });
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'cohort_too_large' },
      });
    }
    expect(queriesTo(nsf, AWARDS).every(({ rpp }) => rpp === '0')).toBe(true);
  });

  it('whose windows are not counted in time gives a cursor, not an error', async () => {
    noRealCount();
    nsf.answer(AWARDS, () => Response.json(awardsBody([], 10_000)));
    const paced = nsfSends(nsf, inOneYear(12_000), { countMs: 60_000, isDated: true });
    const { output } = await analyze(FILTERS);
    expect(output).toMatchObject({ awards_read: 0, complete: false });
    expect(output.notice).toContain(COUNTING);
    Object.assign(paced, { countMs: 0, respond: threePages });
    const next = await analyze({ cursor: output.cursor });
    expect(next.output).toMatchObject({ awards_read: 300, cohort_total: 12_000 });
  });

  it('fails when NSF is down as its windows are counted', async () => {
    noRealCount();
    nsf.answer(AWARDS, () => Response.json(awardsBody([], 10_000)));
    nsf.answerAll(AWARDS, () => webPage(503));
    const { error } = await analysisFailure(FILTERS);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'nsf_unavailable', retryable: true },
    });
  });

  it('is counted beside a search, which never waits behind it for long', async () => {
    noRealCount();
    nsfSends(nsf, inOneYear(12_000), { countMs: 2_000, isDated: true, respond: threePages });
    const analysis = startAnalysis(FILTERS);
    await vi.advanceTimersByTimeAsync(5_000);
    // Two counts are under way, and the third connection is free.
    const { client } = getNsfServices();
    const search = client.readAwards(
      { count: 0, parameters: [] },
      client.startCall(createMockContext()),
    );
    let isDone = false;
    void search.then(() => {
      isDone = true;
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(isDone).toBe(true);
    await vi.runAllTimersAsync();
    expect(readAnalysis(await analysis).output.awards_read).toBe(300);
  });
});

describe('a call that reads nothing', () => {
  const NOTHING =
    "No awards arrived before this call's time ran out. Call nsf_analyze_funding again with this cursor; if that reads none either, wait a few minutes.";

  it('because its pages were too heavy asks for less on the next', async () => {
    nsfSends(nsf, rawAwards(300), { msPerRow: 2_000 });
    const first = await analyze(FILTERS);
    expect(first.output).toMatchObject({ awards_read: 0, cohort_total: 300, complete: false });
    expect(first.output.notice).toContain(NOTHING);
    // 100 awards were asked for in 50 s, so the next pages hold 20 and take 40 s.
    const second = await analyze({ cursor: first.output.cursor });
    expect(second.output.awards_read).toBe(60);
    expect(second.output.notice).toContain('Read 60 of 300 awards.');
  });

  it('because others hold every connection gets a cursor, not an error', async () => {
    const paced = nsfSends(nsf, rawAwards(300), { msPerRow: 1_000_000 });
    const holding = startAnalysis(FILTERS);
    await vi.advanceTimersByTimeAsync(3_000);
    const waiting = startAnalysis({ aln: '47.049' });
    await vi.runAllTimersAsync();
    readAnalysis(await holding);
    const { output } = readAnalysis(await waiting);
    expect(output).toMatchObject({ awards_read: 0, complete: false });
    expect(output.notice).toContain(NOTHING);
    // Two counts and the three pages of the first analysis.
    expect(nsf.requests).toHaveLength(5);

    paced.msPerRow = 0;
    const next = await analyze({ cursor: output.cursor });
    expect(next.output).toMatchObject({ awards_totaled: 300, complete: true });
  });

  it('because NSF is down fails, and its cursor still works afterwards', async () => {
    const paced = nsfSends(nsf, rawAwards(1_200), { msPerRow: SLOW });
    const { output } = await analyze(FILTERS);
    paced.respond = () => webPage(503);
    const { error } = await analysisFailure({ cursor: output.cursor });
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'nsf_unavailable', retryable: true },
    });
    paced.respond = undefined;
    paced.msPerRow = 0;
    const last = await analyze({ cursor: output.cursor });
    expect(last.output).toMatchObject({ awards_totaled: 1_200, complete: true });
  });
});

it('an outage after some awards arrived keeps them and gives a cursor', async () => {
  const paced = nsfSends(nsf, rawAwards(1_200), { msPerRow: 5 });
  paced.respond = (offset) => (offset >= 300 ? webPage(503) : undefined);
  const { elapsedMs, outcome } = await settle(() => startAnalysis(FILTERS));
  if (!outcome.ok) throw outcome.error;
  const { output } = readAnalysis(outcome.value);
  expect(output).toMatchObject({ awards_read: 300, complete: false });
  expect(output.notice).toContain('Read 300 of 1,200 awards.');
  expect(elapsedMs).toBeLessThan(5_000);

  paced.respond = undefined;
  const last = await analyze({ cursor: output.cursor });
  expect(last.output).toMatchObject({ awards_totaled: 1_200, complete: true });
  expect(last.output.notice).not.toContain("NSF's list changed");
});

it('a page that fails once and then arrives is counted once', async () => {
  let failures = 1;
  nsfSends(nsf, rawAwards(700), {
    msPerRow: 5,
    respond: (offset) => (offset === 100 && failures-- > 0 ? webPage(500) : undefined),
  });
  const { output } = await analyze(FILTERS);
  expect(output).toMatchObject({ awards_read: 700, awards_totaled: 700, complete: true });
  expect(output.notice).not.toContain("NSF's list changed");
});

describe('the breakdowns of a finished set', () => {
  /** 25 awardees, the first with the most money. */
  const awards = rawAwards(25, (index) => ({
    ...worth(1_000 - index),
    ueiNumber: `ABCDEFGHJK${10 + index}`,
  }));

  it('are paged with the cursor without asking NSF again', async () => {
    nsfSends(nsf, awards);
    const first = (await analyze({ ...FILTERS, top: 10 })).output;
    const sent = nsf.requests.length;
    const pages = [first];
    for (let last = first; last.next_top_offset !== undefined; last = pages.at(-1)!)
      pages.push(
        (await analyze({ cursor: last.cursor, top: 10, top_offset: last.next_top_offset })).output,
      );
    expect(nsf.requests).toHaveLength(sent);
    expect(pages.map(({ next_top_offset }) => next_top_offset)).toEqual([10, 20, undefined]);
    expect(pages.flatMap(({ by_awardee }) => by_awardee?.rows.map(({ key }) => key))).toEqual(
      Array.from({ length: 25 }, (_, index) => `ABCDEFGHJK${10 + index}`),
    );
    for (const page of pages)
      expect(page).toMatchObject({
        awards_read: 25,
        awards_totaled: 25,
        by_awardee: { group_count: 25 },
        cohort_total: 25,
        complete: true,
        obligated_total: 24_700,
      });
    expect(pages.at(-1)).not.toHaveProperty('cursor');
  });

  it('can be read again from the start with the same cursor', async () => {
    nsfSends(nsf, awards);
    const { output } = await analyze(FILTERS);
    await analyze({ cursor: output.cursor, top_offset: 20 });
    const again = await analyze({ cursor: output.cursor });
    expect(figuresOf(again.output)).toEqual(figuresOf(output));
  });

  it('keep saying what is special about the set', async () => {
    nsfSends(nsf, [
      ...awards.slice(1),
      ...rawAwards(1, () => ({ fundsObligatedAmt: 'pending', ueiNumber: 'ABCDEFGHJKZZ' })),
    ]);
    const { output } = await analyze({ award_date_from: '2020-01-01' });
    const next = await analyze({ cursor: output.cursor, top_offset: 10 });
    for (const part of ['1 award is left out of every figure', 'whole-life money'])
      expect(next.output.notice).toContain(part);
  });
});

describe('filters sent with a cursor', () => {
  it('keeps campuses separate and sends the parent on both fiscal-year counts and pages', async () => {
    const expired = { date: '11/01/2024', expDate: '01/01/1900', ueiNumber: 'ABCDEFGHJKL3' };
    const rows = rawAwards(2, (i) => (i === 0 ? {} : expired));
    nsfSends(nsf, rows, { isDated: true });
    const { output, text } = await analyze({
      awardee_parent_uei: 'abcdefghjkl2',
      fiscal_year: 2025,
    });
    expect(output.obligated_total).toBe(400_000);
    expect(output.by_awardee?.rows.map(({ key }) => key).sort()).toEqual([
      'ABCDEFGHJKL1',
      'ABCDEFGHJKL3',
    ]);
    expect(output.applied_filters.awardee_parent_uei).toBe('ABCDEFGHJKL2');
    expect(unescapeMarkdown(text)).toContain('awardee_parent_uei ABCDEFGHJKL2');
    const sent = queriesTo(nsf, AWARDS);
    expect(sent).toHaveLength(4);
    for (const query of sent) expect(query.parentUeiNumber).toBe('ABCDEFGHJKL2');
  });

  const ORIGINAL: AnalysisInput = {
    awardee_parent_uei: 'ABCDEFGHJKL2',
    awardee_states: ['WA', 'OR'],
    performance_country: 'Germany',
    programs: ['LTER', 'CAREER', '165000'],
    query: 'coral reef',
    status: 'active',
  };
  const many = rawAwards(15, (index) => ({ ueiNumber: `ABCDEFGHJK${10 + index}` }));

  it.each<[string, AnalysisInput]>([
    ['the same', ORIGINAL],
    ['a lowercase parent', { awardee_parent_uei: 'abcdefghjkl2' }],
    ['a country code for the same performance_country', { performance_country: 'de' }],
    ['a part of them', { status: 'active' }],
    ['lists in another order', { awardee_states: ['OR', 'WA'] }],
    ['full names of states', { awardee_states: ['Oregon', 'wa'] }],
    ['codes in place of program names', { programs: ['1045', '165000', '119500', '112600'] }],
    ['blanks', { aln: ' ', awardee_states: ['', ' '], programs: [], query: '' }],
    ['a default that was left out', { title_only: false }],
  ])('work when they are %s', async (_case, filters) => {
    nsfSends(nsf, many);
    const { output } = await analyze(ORIGINAL);
    const next = await analyze({ ...filters, cursor: output.cursor, top_offset: 10 });
    expect(next.output.by_awardee?.rows).toHaveLength(5);
    expect(next.output.applied_filters).toEqual(output.applied_filters);
  });

  it.each<[string, AnalysisInput]>([
    ['another value', { awardee_states: ['CA'] }],
    ['another performance_country', { performance_country: 'France' }],
    ['another parent', { awardee_parent_uei: 'X5NKD2NFF2V3' }],
    ['a part of a list', { awardee_states: ['WA'] }],
    ['a longer list', { programs: ['LTER', 'CAREER', '165000', '118100'] }],
    ['a filter that was not there', { aln: '47.050' }],
    ['a changed default', { status: 'any' }],
    ['a changed setting', { title_only: true }],
    ['another query', { query: 'coral' }],
  ])('are refused when they are %s', async (_case, filters) => {
    nsfSends(nsf, many);
    const { output } = await analyze(ORIGINAL);
    const sent = nsf.requests.length;
    const { error, text } = await analysisFailure({ ...filters, cursor: output.cursor });
    const recovery =
      'Send the cursor alone to continue, or drop the cursor to analyze the new filters.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'cursor_mismatch', recovery: { hint: recovery } },
    });
    expect(text).toContain(recovery);
    expect(nsf.requests).toHaveLength(sent);
    // The cursor itself is still good.
    expect((await analyze({ cursor: output.cursor })).output.complete).toBe(true);
  });

  it('are refused when a name has the same parts in another order', async () => {
    nsfSends(nsf, many);
    const { output } = await analyze({ awardee_name: 'Reef, Kelp, Sand, Inc' });
    const { error } = await analysisFailure({
      awardee_name: 'Reef, Sand, Kelp, Inc',
      cursor: output.cursor,
    });
    expect(error.data.reason).toBe('cursor_mismatch');
  });

  it('are checked as filters first', async () => {
    nsfSends(nsf, many);
    const { output } = await analyze(ORIGINAL);
    const { error } = await analysisFailure({ aln: 'zyx', cursor: output.cursor });
    expect(error.data.reason).toBe('invalid_filter');
  });

  describe('and a fiscal_year', () => {
    const YEAR: AnalysisInput = { aln: '47.050', fiscal_year: 2025, status: 'terminated' };

    it.each<[string, AnalysisInput]>([
      ['no year', {}],
      ['its own year', { fiscal_year: 2025 }],
      ['its own year and filters', YEAR],
      ['its filters alone', { aln: '47.050', status: 'terminated' }],
      ['a blank year', { fiscal_year: '' as unknown as number }],
    ])('page a finished year with %s', async (_case, sent) => {
      nsfSends(nsf, many, { isDated: true });
      const { output } = await analyze(YEAR);
      expect(output).toMatchObject({ fiscal_year: 2025, obligated_total: 3_000_000 });
      const requests = nsf.requests.length;
      const next = await analyze({ ...sent, cursor: output.cursor, top_offset: 10 });
      expect(next.output).toMatchObject({ fiscal_year: 2025, obligated_total: 3_000_000 });
      expect(next.output.by_awardee?.rows).toHaveLength(5);
      expect(nsf.requests).toHaveLength(requests);
    });

    it.each<[string, AnalysisInput, AnalysisInput]>([
      ['another year', YEAR, { fiscal_year: 2024 }],
      ['a year no analysis covers', YEAR, { fiscal_year: 1950 }],
      ['a year for whole lives', { aln: '47.050' }, { fiscal_year: 2025 }],
      [
        'a year for whole lives chosen by date',
        { expiration_date_from: '2024-10-01' },
        { fiscal_year: 2025 },
      ],
      ['a year for whole lives chosen by status', { status: 'active' }, { fiscal_year: 2025 }],
      ['a date filter', YEAR, { expiration_date_from: '2024-10-01' }],
      ['a date filter and its own year', YEAR, { award_date_to: '2030-01-01', fiscal_year: 2025 }],
      ['another status', YEAR, { status: 'active' }],
    ])('are refused as another set when they are %s', async (_case, original, sent) => {
      nsfSends(nsf, many, { isDated: true });
      const { output } = await analyze(original);
      const requests = nsf.requests.length;
      const { error } = await analysisFailure({ ...sent, cursor: output.cursor });
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'cursor_mismatch' },
      });
      expect(nsf.requests).toHaveLength(requests);
      expect((await analyze({ cursor: output.cursor })).output.complete).toBe(true);
    });

    it('continue an unfinished year, which shows it from the first call on', async () => {
      const awards = rawAwards(900, (index) =>
        index % 100 === 0 ? { date: '11/01/2024', expDate: '01/01/1900' } : {},
      );
      const paced = nsfSends(nsf, awards, { isDated: true, msPerRow: 250 });
      const first = await analyze({ aln: '47.050', fiscal_year: 2025 });
      expect(first.output).toMatchObject({ cohort_total: 900, complete: false, fiscal_year: 2025 });
      for (const total of TOTALS) expect(first.output).not.toHaveProperty(total);
      expect(first.text).toContain('**Fiscal year:** 2025');
      paced.msPerRow = 0;
      const last = await analyze({ cursor: first.output.cursor, fiscal_year: 2025 });
      expect(last.output).toMatchObject({
        awards_read: 900,
        awards_totaled: 900,
        complete: true,
        fiscal_year: 2025,
        obligated_total: 180_000_000,
      });
    });
  });

  it('can leave out the name that goes with a first name', async () => {
    nsfSends(nsf, many);
    const { output } = await analyze({
      person_first_name: 'Avery',
      person_last_name: 'Lindqvist',
    });
    const next = await analyze({ cursor: output.cursor, person_first_name: 'Avery' });
    expect(next.output.complete).toBe(true);
  });

  it('that would stop matching co-investigators are another set', async () => {
    nsfSends(nsf, many);
    const { output } = await analyze({ person_last_name: 'Lindqvist' });
    const same = await analyze({ cursor: output.cursor, include_co_pi: true });
    expect(same.output.complete).toBe(true);
    const { error } = await analysisFailure({ cursor: output.cursor, include_co_pi: false });
    expect(error.data.reason).toBe('cursor_mismatch');
  });
});

describe('a cursor that is gone', () => {
  const recovery =
    'Call nsf_analyze_funding again with the original filters and no cursor; the count starts over.';
  async function expectGone(cursor: string | undefined, tenantId?: string) {
    const sent = nsf.requests.length;
    const { error, text } = await analysisFailure({ cursor }, tenantId ? { tenantId } : {});
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'cursor_not_found', recovery: { hint: recovery } },
    });
    expect(text).toContain(recovery);
    expect(nsf.requests).toHaveLength(sent);
  }
  const unfinished = async (tenantId = 'default') =>
    (await analyze(FILTERS, { tenantId })).output.cursor;

  it('was never given', async () => {
    await expectGone('zyx');
    await expectGone('00000000000000000000000000000000');
  });

  it('was last used more than 30 minutes ago', async () => {
    nsfSends(nsf, rawAwards(1_600), { msPerRow: SLOW });
    const cursor = await unfinished();
    vi.setSystemTime(Date.now() + 29 * MINUTE);
    expect((await analyze({ cursor })).output.awards_read).toBe(SECOND_CALL);
    vi.setSystemTime(Date.now() + 29 * MINUTE);
    expect((await analyze({ cursor })).output.awards_read).toBe(1_500);
    vi.setSystemTime(Date.now() + 31 * MINUTE);
    await expectGone(cursor);
  });

  it('belongs to another tenant', async () => {
    nsfSends(nsf, rawAwards(1_200), { msPerRow: SLOW });
    const cursor = await unfinished('reef-lab');
    await expectGone(cursor, 'other-lab');
    await expectGone(cursor);
    const { output } = await analyze({ cursor }, { tenantId: 'reef-lab' });
    expect(output.awards_read).toBe(SECOND_CALL);
  });

  it('was displaced by later unfinished sets, not for their number but for their rows', async () => {
    nsfSends(nsf, rawAwards(120), { msPerRow: 2_000 });
    const cursors: (string | undefined)[] = [];
    for (let index = 0; index < 9; index += 1) cursors.push(await unfinished());
    expect((await analyze({ cursor: cursors[0] })).output.cursor).toBe(cursors[0]);

    const large = cohortOf(9_999);
    vi.spyOn(large, 'awardsRead', 'get').mockReturnValue(79_150);
    getNsfServices().cohorts.keep(large);
    await expectGone(cursors[1]);
    expect((await analyze({ cursor: cursors[2] })).output.cursor).toBe(cursors[2]);
  });

  it('was given before a restart', async () => {
    nsfSends(nsf, rawAwards(120), { msPerRow: 2_000 });
    const cursor = await unfinished();
    disposeNsfServices();
    initNsfServices();
    await expectGone(cursor);
  });
});

describe('two calls with one cursor', () => {
  it('share the work, and one of them ends it', async () => {
    const paced = nsfSends(nsf, rawAwards(1_500), { msPerRow: SLOW });
    const { output } = await analyze(FILTERS);
    paced.msPerRow = 20;
    const { cursor } = output;
    const calls = [startAnalysis({ cursor }), startAnalysis({ cursor })];
    await vi.runAllTimersAsync();
    const results = (await Promise.all(calls)).map((result) => readAnalysis(result).output);

    const [last] = results.filter(({ complete }) => complete);
    expect(last).toMatchObject({ awards_read: 1_500, awards_totaled: 1_500 });
    // Any other result was given while the last page was still under way, and says how far it got.
    for (const result of results.filter(({ complete }) => !complete)) {
      expect(result.cursor).toBe(cursor);
      expect(result.notice).toContain(
        `Read ${result.awards_read.toLocaleString('en-US')} of 1,500 awards.`,
      );
    }
    expect(placesAskedFor()).toEqual(everyPlace(1_500));
  });

  it('both get the breakdowns of a finished set', async () => {
    nsfSends(
      nsf,
      rawAwards(15, (index) => ({ ueiNumber: `ABCDEFGHJK${10 + index}` })),
    );
    const { output } = await analyze(FILTERS);
    const calls = [0, 10].map((top_offset) => startAnalysis({ cursor: output.cursor, top_offset }));
    await vi.runAllTimersAsync();
    const rows = (await Promise.all(calls)).map(
      (result) => readAnalysis(result).output.by_awardee?.rows.length,
    );
    expect(rows).toEqual([10, 5]);
  });
});

it('a cancelled call leaves its cursor and loses nothing', async () => {
  const paced = nsfSends(nsf, varied(1_300), { msPerRow: SLOW });
  const { output } = await analyze(FILTERS);
  const controller = new AbortController();
  // By then three pages of this call have arrived, and three more are under way.
  setTimeout(() => controller.abort(), 15_000);
  const { elapsedMs, outcome } = await settle(() =>
    startAnalysis({ cursor: output.cursor }, { signal: controller.signal }),
  );
  expect(elapsedMs).toBe(15_000);
  expect(outcome).toMatchObject({
    ok: true,
    value: {
      isError: true,
      structuredContent: { error: { code: JsonRpcErrorCode.RequestCancelled } },
    },
  });

  paced.msPerRow = 0;
  const last = await analyze({ cursor: output.cursor });
  const atOnce = await analyze(FILTERS);
  expect(last.output).toMatchObject({ awards_read: 1_300, complete: true });
  expect(figuresOf(last.output)).toEqual(figuresOf(atOnce.output));
});
