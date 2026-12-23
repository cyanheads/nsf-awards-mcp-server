/**
 * @fileoverview Tests for the SQL tables of `nsf_analyze_funding` on a real DuckDB canvas: that they
 * hold the awards behind the totals, where they are staged, and what happens to them when a canvas
 * expires, a staging fails, or a caller leaves.
 * @module tests/tools/analyze-funding.tables.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { dataframeDropTool } from '@/mcp-server/tools/definitions/dataframe-drop.tool.js';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { Cohort } from '@/services/cohort/cohort.js';
import {
  type AnalysisInput,
  type AnalysisOutput,
  bareAwards,
  figuresOf,
  nsfSends,
  rawAwards,
  readAnalysis,
  worth,
} from '../helpers/analysis.js';
import { type RawAward, rawAward, rawFellow } from '../helpers/award-rows.js';
import { REFINE, useFakeNsf } from '../helpers/fake-nsf.js';
import {
  analyzeWithSql,
  type CallContext,
  call,
  cents,
  datasetOf,
  describeCanvas,
  readFailure,
  refusal,
  rowsOf,
  startCall,
  untilSettled,
  useSqlTables,
} from '../helpers/sql-tables.js';
import { textOf, unescapeMarkdown } from '../helpers/tool-results.js';

// As in a deployment with SQL, so that the tools are registered and described for it.
vi.hoisted(() => vi.stubEnv('CANVAS_PROVIDER_TYPE', 'duckdb'));

const nsf = useFakeNsf();
const sql = useSqlTables();
afterEach(() => {
  vi.restoreAllMocks();
});

const MINUTE = 60_000;
const FILTERS = { aln: '47.050' };
/** At this speed the first call reads 540 awards. */
const SLOW = 250;
const FIRST_CALL = 540;

const READY = 'Use nsf_dataframe_describe, then nsf_dataframe_query, for other breakdowns.';
const MOVED = 'The canvas these tables were meant for expired, so they are on a new one.';
const STAYED =
  'The tables stay on the canvas in dataset, where they were staged when the last award was read; the canvas_id sent was not used.';
const EXPIRED =
  'The SQL tables of this analysis expired with their canvas. Call nsf_analyze_funding again with its filters and no cursor to stage them anew.';
const DROPPED =
  'A SQL table of this analysis was dropped. Call nsf_analyze_funding again with its filters and no cursor to stage both anew.';
const failed = (reason: string) =>
  `The totals are complete, but the awards could not be staged for SQL: ${reason}.`;

const RIVERBEND: RawAward = {
  awardeeName: 'Riverbend Institute',
  awardeeStateCode: 'OR',
  dirAbbr: 'MPS',
  divAbbr: 'DMS',
  managingPec: '118100',
  orgCodeDir: '03000000',
  orgCodeDiv: '03040000',
  ueiNumber: 'ABCDEFGHJKL3',
};

/**
 * Six awards. Five have money that can be read:
 *
 * | Award | 2024 | 2025 | 2026 | Not split |
 * |:--|--:|--:|--:|--:|
 * | 2400001 | 300,000.10 | 200,000.20 | | |
 * | 2400002 | | 100,000.50 | | |
 * | 2400003, terminated | | 80,000 | -5,000.75 | |
 * | 2400004 | | | | 40,000 |
 * | 2400005, a fellow | 138,000 | | | |
 *
 * By year 438,000.10, 380,000.70, and -5,000.75, so 813,000.05 by year and 853,000.05 in all.
 */
const LEDGER = [
  rawAward({
    date: '09/30/2024',
    fundsObligated: ['FY 2024 = $300,000.10', 'FY 2025 = $200,000.20'],
    fundsObligatedAmt: '500001',
    id: '2400001',
  }),
  rawAward({
    date: '10/01/2024',
    fundsObligated: ['FY 2025 = $100,000.50'],
    fundsObligatedAmt: '100001',
    id: '2400002',
    transType: 'Continuing Grant',
  }),
  rawAward({
    ...RIVERBEND,
    awdSpAttnCode: '37',
    date: '02/01/2025',
    fundsObligated: ['FY 2025 = $80,000.00', 'FY 2026 = -$5,000.75'],
    fundsObligatedAmt: '80000',
    id: '2400003',
  }),
  rawAward({
    ...RIVERBEND,
    date: '03/01/2025',
    fundsObligated: [],
    fundsObligatedAmt: '40000',
    id: '2400004',
  }),
  rawFellow({ id: '2400005' }),
  rawAward({ fundsObligatedAmt: 'pending', id: '2400006' }),
];

/** Awards of 12 awardees, so that every breakdown takes two pages of ten. */
const paged = rawAwards(12, (index) => ({
  ...worth(1_000 + index),
  ueiNumber: `ABCDEFGHJK${10 + index}`,
}));
/** 1,000 + … + 1,011. */
const PAGED_TOTAL = 12_066;

const canvasCount = () => sql.canvas.countForTenant(createMockContext());
const isoIn = (milliseconds: number) => new Date(Date.now() + milliseconds).toISOString();

/** Runs `before` each time a table is about to be registered, with the number of the table. */
function onRegistration(before: (number: number) => Promise<void> | void) {
  const provider = sql.canvas.getProvider();
  const register = provider.registerTable.bind(provider);
  let count = 0;
  return vi.spyOn(provider, 'registerTable').mockImplementation(async (...sent) => {
    count += 1;
    await before(count);
    return await register(...sent);
  });
}

/** Holds the first table back until it is released. */
function holdRegistration() {
  const gate = Promise.withResolvers<void>();
  const reached = Promise.withResolvers<void>();
  const registrations = onRegistration(async () => {
    reached.resolve();
    await gate.promise;
  });
  return { reached: reached.promise, registrations, release: gate.resolve };
}

/** The first call of a set of 560 awards, 20 of which are left for the next one: a single page. */
async function readAllButOnePage() {
  const nsfAwards = nsfSends(nsf, rawAwards(560), { msPerRow: SLOW });
  const { output } = await analyzeWithSql(FILTERS);
  expect(output).toMatchObject({ awards_read: FIRST_CALL, complete: false });
  nsfAwards.msPerRow = 0;
  return output.cursor!;
}

/** Checks the tables against the figures of the analysis they came with. */
async function expectTablesToMatch(output: AnalysisOutput) {
  const { awards_table: awards, canvas_id, obligations_table: obligations } = datasetOf(output);
  const [row = {}] = await rowsOf(
    canvas_id,
    `SELECT COUNT(*) AS n, SUM(obligated_amount) AS total, (SELECT SUM(amount) FROM ${obligations}) AS split FROM ${awards}`,
  );
  expect(row.n).toBe(String(output.awards_totaled));
  expect(cents(row.total)).toBe(cents(output.obligated_total));
  expect(cents(row.split) + cents(output.unallocated_amount)).toBe(cents(output.obligated_total));
}

describe('the tables', () => {
  it('add up to the totals, by hand and in the result', async () => {
    nsfSends(nsf, LEDGER);
    const { output } = await analyzeWithSql(FILTERS);
    const { awards_table: awards, canvas_id, obligations_table: obligations } = datasetOf(output);
    const amounts = async (select: string) =>
      (await rowsOf(canvas_id, select)).map(({ amount, key, n }) => [key, cents(amount), n]);

    const total = await amounts(
      `SELECT 'all' AS key, SUM(obligated_amount) AS amount, COUNT(*) AS n FROM ${awards}`,
    );
    expect(total).toEqual([['all', 85_300_005, '5']]);
    expect(cents(output.obligated_total)).toBe(85_300_005);
    expect(output.awards_totaled).toBe(5);

    const byYear = await amounts(
      `SELECT fiscal_year AS key, SUM(amount) AS amount, COUNT(*) AS n FROM ${obligations} GROUP BY 1 ORDER BY 1`,
    );
    expect(byYear).toEqual([
      [2024, 43_800_010, '2'],
      [2025, 38_000_070, '3'],
      [2026, -500_075, '1'],
    ]);
    expect(
      output.by_obligation_year?.map((year) => [
        year.fiscal_year,
        cents(year.obligated),
        String(year.award_count),
      ]),
    ).toEqual(byYear);
    // What the obligations table leaves out is the money NSF doesn't split.
    expect(output.unallocated_amount).toBe(40_000);

    const byAwardYear = await amounts(
      `SELECT award_fiscal_year AS key, SUM(obligated_amount) AS amount, COUNT(*) AS n FROM ${awards} GROUP BY 1 ORDER BY 1`,
    );
    expect(byAwardYear).toEqual([
      [2024, 63_800_030, '2'],
      [2025, 21_499_975, '3'],
    ]);
    expect(
      output.by_award_year?.map((year) => [
        year.fiscal_year,
        cents(year.obligated),
        String(year.award_count),
      ]),
    ).toEqual(byAwardYear);

    const byDivision = await amounts(
      `SELECT division_code AS key, SUM(obligated_amount) AS amount, COUNT(*) AS n FROM ${awards} GROUP BY 1 ORDER BY 2 DESC`,
    );
    expect(byDivision).toEqual([
      ['06040000', 73_800_080, '3'],
      ['03040000', 11_499_925, '2'],
    ]);
    expect(
      output.by_division?.rows.map((group) => [
        group.key,
        cents(group.obligated),
        String(group.award_count),
      ]),
    ).toEqual(byDivision);

    const terminated = await amounts(
      `SELECT terminated AS key, SUM(obligated_amount) AS amount, COUNT(*) AS n FROM ${awards} WHERE terminated GROUP BY 1`,
    );
    expect(terminated).toEqual([[true, 7_499_925, '1']]);
    expect(output.terminated).toEqual({ award_count: 1, obligated: 74_999.25 });
  });

  it('are one pair for a set in windows, with every award once', async () => {
    nsf.answerAll(REFINE, () => new Response('', { status: 404 }));
    // Award 1 gets $1, award 2 $2, and so on.
    nsfSends(
      nsf,
      bareAwards(10_400, (index) => worth(index + 1)),
      { isDated: true },
    );
    const { output } = await analyzeWithSql(FILTERS);
    const { awards_table: awards, canvas_id, obligations_table: obligations } = datasetOf(output);
    expect(await describeCanvas(canvas_id)).toMatchObject({ output: { tables: { length: 2 } } });
    const [row] = await rowsOf(
      canvas_id,
      `SELECT COUNT(*) AS n, COUNT(DISTINCT id) AS ids, SUM(obligated_amount) AS total, SUM((year(start_date) = 1990)::INT) AS early, (SELECT COUNT(DISTINCT award_id) FROM ${obligations}) AS split FROM ${awards}`,
    );
    expect(row).toEqual({
      early: '4160',
      ids: '10400',
      n: '10400',
      split: '10400',
      total: 54_085_200,
    });
    // Each amount is on the award it belongs to.
    expect(
      await rowsOf(
        canvas_id,
        `SELECT COUNT(*) AS n FROM ${awards} WHERE obligated_amount <> id::INT - 2399999`,
      ),
    ).toEqual([{ n: '0' }]);
    await expectTablesToMatch(output);
  });

  it('leave out the awards that no figure counts', async () => {
    nsfSends(nsf, LEDGER);
    const { output } = await analyzeWithSql(FILTERS);
    const { awards_table: awards, canvas_id, obligations_table: obligations } = datasetOf(output);
    expect(output.unreadable_awards).toEqual(['2400006']);
    expect(await rowsOf(canvas_id, `SELECT id FROM ${awards} ORDER BY id`)).toEqual(
      ['2400001', '2400002', '2400003', '2400004', '2400005'].map((id) => ({ id })),
    );
    const ids = await rowsOf(
      canvas_id,
      `SELECT DISTINCT award_id AS id FROM ${obligations} ORDER BY id`,
    );
    expect(ids).toEqual(['2400001', '2400002', '2400003', '2400005'].map((id) => ({ id })));
  });

  it('of one fiscal year hold the awards it counts, with their whole lives', async () => {
    nsfSends(nsf, LEDGER, { isDated: true });
    const { output, text } = await analyzeWithSql({ ...FILTERS, fiscal_year: 2025 });
    const { awards_table: awards, canvas_id, obligations_table: obligations } = datasetOf(output);
    expect(output).toMatchObject({
      awards_totaled: 3,
      obligated_total: 380_000.7,
      unreadable_awards: ['2400006'],
      unsplit_awards: { award_count: 1, obligated: 40_000 },
    });
    expect(
      await rowsOf(canvas_id, `SELECT id, obligated_amount FROM ${awards} ORDER BY id`),
    ).toEqual([
      { id: '2400001', obligated_amount: 500_000.3 },
      { id: '2400002', obligated_amount: 100_000.5 },
      { id: '2400003', obligated_amount: 74_999.25 },
    ]);
    expect(
      await rowsOf(
        canvas_id,
        `SELECT fiscal_year, COUNT(*) AS n FROM ${obligations} GROUP BY 1 ORDER BY 1`,
      ),
    ).toEqual([
      { fiscal_year: 2024, n: '1' },
      { fiscal_year: 2025, n: '3' },
      { fiscal_year: 2026, n: '1' },
    ]);

    // The notice says how to get the figures of the year, and it works.
    const advice = `The tables hold the whole life of each award, so for fiscal 2025 alone filter ${obligations} by fiscal_year = 2025.`;
    expect(output.notice).toContain(`${READY} ${advice}`);
    expect(unescapeMarkdown(text)).toContain(advice);
    const [row] = await rowsOf(
      canvas_id,
      `SELECT SUM(amount) AS amount FROM ${obligations} WHERE fiscal_year = 2025`,
    );
    expect(cents(row?.amount)).toBe(cents(output.obligated_total));

    const { output: described, text: shown } = await describeCanvas(canvas_id);
    for (const { cohort } of described.tables)
      expect(cohort).toMatchObject({
        awards_read: 6,
        fiscal_year: 2025,
        obligated_total: 380_000.7,
      });
    expect(unescapeMarkdown(shown)).toContain(
      '**Obligated:** $380,000.70 · **In fiscal year:** 2025 ·',
    );
  });

  it('are none, and no word of SQL is said, when no award has money in the year', async () => {
    nsfSends(nsf, LEDGER, { isDated: true });
    const registrations = onRegistration(() => undefined);
    const { output } = await analyzeWithSql({ ...FILTERS, fiscal_year: 2022 });
    expect(output).toMatchObject({ awards_totaled: 0, complete: true, fiscal_year: 2022 });
    expect(output).not.toHaveProperty('dataset');
    expect(output.notice).not.toMatch(/dataframe|SQL|tables/);
    expect(registrations).not.toHaveBeenCalled();
    expect(await canvasCount()).toBe(0);
  });

  it('hold NULL for an award without a figure, which the median counts as 0', async () => {
    nsfSends(nsf, [
      rawAward({ fundsObligated: [], fundsObligatedAmt: '', id: '2400001' }),
      rawAward({ ...worth(100), id: '2400002' }),
      rawAward({ ...worth(300), id: '2400003' }),
    ]);
    const { output } = await analyzeWithSql(FILTERS);
    const { awards_table: awards, canvas_id } = datasetOf(output);
    expect(output).toMatchObject({ awards_totaled: 3, median_obligated: 100 });
    const [row] = await rowsOf(
      canvas_id,
      `SELECT median(obligated_amount) AS known, median(coalesce(obligated_amount, 0)) AS as_the_tool, COUNT(obligated_amount) AS figures, COUNT(*) AS awards FROM ${awards}`,
    );
    expect(row).toEqual({ as_the_tool: 100, awards: '3', figures: '2', known: 200 });
  });

  it('count an award once a year when they are joined, as the query tool warns', async () => {
    nsfSends(nsf, LEDGER.slice(0, 1));
    const { output } = await analyzeWithSql(FILTERS);
    const { awards_table: awards, canvas_id, obligations_table: obligations } = datasetOf(output);
    const [row = {}] = await rowsOf(
      canvas_id,
      `SELECT SUM(a.obligated_amount) AS joined, SUM(o.amount) AS amounts FROM ${awards} a JOIN ${obligations} o ON o.award_id = a.id`,
    );
    expect([cents(row.joined), cents(row.amounts)]).toEqual([2 * 50_000_030, 50_000_030]);
    expect(dataframeQueryTool.description).toContain('counts an award once per year');
  });

  it('of a district hold nobody', async () => {
    nsfSends(nsf, [rawAward(), rawFellow({ id: '2400009', transType: 'Standard Grant' })]);
    const { output } = await analyzeWithSql({ performance_district: 'WA07' });
    const { awards_table: awards, canvas_id, obligations_table: obligations } = datasetOf(output);
    expect(await rowsOf(canvas_id, `SELECT id, awardee_kind FROM ${awards}`)).toEqual([
      { awardee_kind: 'organization', id: '2400001' },
    ]);
    expect(await rowsOf(canvas_id, `SELECT DISTINCT award_id FROM ${obligations}`)).toEqual([
      { award_id: '2400001' },
    ]);
    await expectTablesToMatch(output);
  });
});

describe('dataset', () => {
  it('names the canvas, both tables, and when it ends, on both surfaces', async () => {
    nsfSends(nsf, LEDGER);
    const { output, text } = await analyzeWithSql(FILTERS);
    const dataset = datasetOf(output);
    const suffix = dataset.awards_table.slice(-6);
    expect(dataset).toEqual({
      awards_table: `awards_${suffix}`,
      canvas_id: expect.stringMatching(/^[\w-]{10}$/),
      expires_at: isoIn(24 * 60 * MINUTE),
      obligations_table: `obligations_${suffix}`,
    });
    for (const name of [dataset.canvas_id, dataset.awards_table, dataset.obligations_table])
      expect(text).toContain(`\`${name}\``);
    expect(unescapeMarkdown(text)).toContain(dataset.expires_at);
    expect(output.notice).toContain(READY);
    expect(unescapeMarkdown(text)).toContain(READY);
  });

  it('is absent, and so is every word of SQL, until the last award is read', async () => {
    const nsfAwards = nsfSends(nsf, rawAwards(560), { msPerRow: SLOW });
    const { output, text } = await analyzeWithSql(FILTERS);
    expect(output.complete).toBe(false);
    expect(output).not.toHaveProperty('dataset');
    expect(output.notice).not.toMatch(/SQL|dataframe/);
    expect(text).not.toMatch(/Canvas|dataframe/);
    expect(canvasCount()).toBe(0);

    nsfAwards.msPerRow = 0;
    const last = await analyzeWithSql({ cursor: output.cursor });
    expect(last.output.complete).toBe(true);
    await expectTablesToMatch(last.output);
    expect(canvasCount()).toBe(1);
  });

  it.each<[string, AnalysisInput, RawAward[]]>([
    ['nothing matches', FILTERS, []],
    [
      'every match is a person in a district',
      { performance_district: 'VT00' },
      [rawFellow({ transType: 'Standard Grant' })],
    ],
  ])('is absent, and no canvas is made, when %s', async (_case, input, awards) => {
    nsfSends(nsf, awards);
    const { output } = await analyzeWithSql(input);
    expect(output).toMatchObject({ awards_totaled: 0, complete: true });
    expect(output).not.toHaveProperty('dataset');
    expect(output.notice).not.toMatch(/SQL|dataframe/);
    expect(canvasCount()).toBe(0);
  });

  it('is on every page of a finished set, and each page keeps the canvas alive', async () => {
    nsfSends(nsf, paged);
    const { output: first } = await analyzeWithSql(FILTERS);
    vi.setSystemTime(Date.now() + 20 * MINUTE);
    const { output: second } = await analyzeWithSql({ cursor: first.cursor, top_offset: 10 });
    expect(second.by_awardee?.rows).toHaveLength(2);
    expect(second.notice).toContain(READY);
    expect(datasetOf(second)).toEqual({
      ...datasetOf(first),
      expires_at: isoIn(24 * 60 * MINUTE),
    });
    expect(canvasCount()).toBe(1);
  });
});

describe('canvas_id', () => {
  it('puts a set beside an earlier one, for one query over both', async () => {
    const nsfAwards = nsfSends(
      nsf,
      rawAwards(2, () => worth(100)),
    );
    const first = datasetOf((await analyzeWithSql(FILTERS)).output);
    nsfAwards.awards = rawAwards(3, () => worth(7));
    const { output } = await analyzeWithSql({ aln: '47.074', canvas_id: first.canvas_id });
    const second = datasetOf(output);
    expect(second.canvas_id).toBe(first.canvas_id);
    expect(second.awards_table).not.toBe(first.awards_table);
    expect(output.notice).not.toMatch(/canvas/i);
    expect(canvasCount()).toBe(1);
    expect(
      await rowsOf(
        first.canvas_id,
        `SELECT s, SUM(obligated_amount) AS total FROM (SELECT 1 AS s, * FROM ${first.awards_table} UNION ALL SELECT 2, * FROM ${second.awards_table}) GROUP BY s ORDER BY s`,
      ),
    ).toEqual([
      { s: 1, total: 200 },
      { s: 2, total: 21 },
    ]);
  });

  it('that is blank is unset', async () => {
    nsfSends(nsf, LEDGER);
    for (const blank of ['', '  ']) {
      const { output } = await analyzeWithSql({ ...FILTERS, canvas_id: blank });
      expect(output.dataset).toBeDefined();
    }
    expect(canvasCount()).toBe(2);
  });

  it('of the wrong shape is refused as input', async () => {
    const result = await call(analyzeFundingTool, { ...FILTERS, canvas_id: 'awards_k3f9x2' });
    expect(readFailure(result).error).toMatchObject({
      code: JsonRpcErrorCode.InvalidParams,
      message: expect.stringContaining('canvas_id'),
    });
    expect(nsf.requests).toHaveLength(0);
  });

  describe('that is gone', () => {
    const recovery = 'Call again without canvas_id to start a new canvas.';

    async function expectNotFound(input: AnalysisInput, context?: CallContext) {
      const sent = nsf.requests.length;
      const { error, text } = readFailure(await call(analyzeFundingTool, input, context));
      expect(error).toMatchObject({
        code: JsonRpcErrorCode.NotFound,
        data: { reason: 'canvas_not_found', recovery: { hint: recovery } },
        message: 'This canvas is unknown or has expired.',
      });
      expect(text).toContain(error.message);
      expect(text).toContain(recovery);
      expect(nsf.requests).toHaveLength(sent);
    }

    it('is refused before NSF is asked for anything', async () => {
      await expectNotFound({ ...FILTERS, canvas_id: 'AbCdEfGh-_' });
    });

    it('is refused when it belongs to another tenant', async () => {
      nsfSends(nsf, LEDGER);
      const { output } = await analyzeWithSql(FILTERS, { tenantId: 'reef-lab' });
      const { canvas_id } = datasetOf(output);
      await expectNotFound({ ...FILTERS, canvas_id }, { tenantId: 'other-lab' });
    });

    it('is refused beside a cursor, which still works without it', async () => {
      const cursor = await readAllButOnePage();
      await expectNotFound({ canvas_id: 'AbCdEfGh-_', cursor });
      const { output } = await analyzeWithSql({ cursor });
      expect(output).toMatchObject({ awards_totaled: 560, complete: true });
      expect(output.notice).not.toContain(MOVED);
      await expectTablesToMatch(output);
    });
  });

  it('sent while a set is being read becomes its target', async () => {
    const cursor = await readAllButOnePage();
    const other = datasetOf((await analyzeWithSql(FILTERS)).output);
    const { output } = await analyzeWithSql({ canvas_id: other.canvas_id, cursor });
    expect(datasetOf(output).canvas_id).toBe(other.canvas_id);
    expect(output.notice).not.toMatch(/canvas/i);
    expect((await describeCanvas(other.canvas_id)).output.tables).toHaveLength(4);
  });

  it('replaces the target that an earlier call named', async () => {
    const nsfAwards = nsfSends(nsf, LEDGER);
    const target = async () => datasetOf((await analyzeWithSql(FILTERS)).output).canvas_id;
    const [first, second] = [await target(), await target()];
    Object.assign(nsfAwards, { awards: rawAwards(560), msPerRow: SLOW });
    const { output } = await analyzeWithSql({ ...FILTERS, canvas_id: first });
    nsfAwards.msPerRow = 0;
    const last = await analyzeWithSql({ canvas_id: second, cursor: output.cursor });
    expect(datasetOf(last.output).canvas_id).toBe(second);
    expect((await describeCanvas(first)).output.tables).toHaveLength(2);
    expect((await describeCanvas(second)).output.tables).toHaveLength(4);
  });

  it('sent once the set is finished moves nothing, and the notice says so', async () => {
    nsfSends(nsf, paged);
    const { output: first } = await analyzeWithSql(FILTERS);
    const other = datasetOf((await analyzeWithSql(FILTERS)).output);
    const page = { cursor: first.cursor, top_offset: 10 };

    const elsewhere = await analyzeWithSql({ ...page, canvas_id: other.canvas_id });
    expect(datasetOf(elsewhere.output).canvas_id).toBe(datasetOf(first).canvas_id);
    expect(elsewhere.output.notice).toContain(STAYED);
    expect(unescapeMarkdown(elsewhere.text)).toContain(STAYED);
    expect((await describeCanvas(other.canvas_id)).output.tables).toHaveLength(2);

    const same = await analyzeWithSql({ ...page, canvas_id: datasetOf(first).canvas_id });
    expect(same.output.notice).toContain(READY);
    expect(same.output.notice).not.toContain(STAYED);
  });
});

describe('a canvas that expires', () => {
  it('while the set is read is replaced by a new one, with a notice', async () => {
    await sql.restart({ CANVAS_ABSOLUTE_CAP_MS: 60 * MINUTE, CANVAS_TTL_MS: 5 * MINUTE });
    const nsfAwards = nsfSends(nsf, LEDGER);
    const target = datasetOf((await analyzeWithSql(FILTERS)).output).canvas_id;
    Object.assign(nsfAwards, { awards: rawAwards(560), msPerRow: SLOW });
    const { output } = await analyzeWithSql({ ...FILTERS, canvas_id: target });
    expect(output.complete).toBe(false);

    vi.setSystemTime(Date.now() + 6 * MINUTE);
    nsfAwards.msPerRow = 0;
    const last = await analyzeWithSql({ cursor: output.cursor, top: 1 });
    expect(last.output).toMatchObject({ awards_totaled: 560, obligated_total: 280_000_000 });
    expect(datasetOf(last.output).canvas_id).not.toBe(target);
    expect(last.output.notice).toContain(MOVED);
    expect(unescapeMarkdown(last.text)).toContain(MOVED);
    await expectTablesToMatch(last.output);
  });

  it('takes the tables of a finished set with it, and the pages say how to get them back', async () => {
    await sql.restart({ CANVAS_ABSOLUTE_CAP_MS: 60 * MINUTE, CANVAS_TTL_MS: 5 * MINUTE });
    nsfSends(nsf, paged);
    const { output: first } = await analyzeWithSql(FILTERS);
    expect(datasetOf(first).expires_at).toBe(isoIn(5 * MINUTE));
    const { canvas_id } = datasetOf(first);

    vi.setSystemTime(Date.now() + 5 * MINUTE);
    const { output, text } = await analyzeWithSql({ cursor: first.cursor, top_offset: 10 });
    expect(output).toMatchObject({ complete: true, obligated_total: PAGED_TOTAL });
    expect(output.by_awardee?.rows).toHaveLength(2);
    expect(output).not.toHaveProperty('dataset');
    expect(output.notice).toContain(EXPIRED);
    expect(output.notice).not.toContain(READY);
    expect(unescapeMarkdown(text)).toContain(EXPIRED);
    expect((await refusal(canvas_id, 'SELECT 1')).error.data.reason).toBe('canvas_not_found');

    // As the notice says.
    const again = await analyzeWithSql(FILTERS);
    expect(datasetOf(again.output).canvas_id).not.toBe(canvas_id);
  });

  it('does so an hour after it was made, however much it is used', async () => {
    await sql.restart({ CANVAS_ABSOLUTE_CAP_MS: 60 * MINUTE, CANVAS_TTL_MS: 40 * MINUTE });
    nsfSends(nsf, paged);
    const { output: first } = await analyzeWithSql(FILTERS);
    const madeAt = Date.now();
    const pageAt = async (minutes: number) => {
      vi.setSystemTime(madeAt + minutes * MINUTE);
      return (await analyzeWithSql({ cursor: first.cursor, top_offset: 10 })).output;
    };
    expect(datasetOf(await pageAt(25)).expires_at).toBe(isoIn(35 * MINUTE));
    expect((await pageAt(50)).dataset).toBeDefined();
    expect((await pageAt(60)).notice).toContain(EXPIRED);
  });
});

describe('a table that was dropped', () => {
  it.each(['awards_table', 'obligations_table'] as const)(
    '(%s) takes dataset off later pages, which say how to get it back',
    async (dropped) => {
      nsfSends(nsf, paged);
      const { output: first } = await analyzeWithSql(FILTERS);
      const { canvas_id, [dropped]: table_name } = datasetOf(first);
      await call(dataframeDropTool, { canvas_id, table_name });

      const { output, text } = await analyzeWithSql({ cursor: first.cursor, top_offset: 10 });
      expect(output).toMatchObject({ complete: true, obligated_total: PAGED_TOTAL });
      expect(output).not.toHaveProperty('dataset');
      expect(output.notice).toContain(DROPPED);
      expect(output.notice).not.toContain(READY);
      expect(unescapeMarkdown(text)).toContain(DROPPED);

      // As the notice says.
      await expectTablesToMatch((await analyzeWithSql(FILTERS)).output);
    },
  );
});

describe('a staging that fails', () => {
  const engineFails = () =>
    onRegistration((number) => {
      if (number === 2) throw new Error('Could not append zyxRow to column amount');
    });

  it('costs the tables and nothing else', async () => {
    nsfSends(nsf, paged);
    const whole = (await analyzeWithSql(FILTERS)).output;
    engineFails();
    const { output, text } = await analyzeWithSql(FILTERS);
    expect(output).not.toHaveProperty('dataset');
    const { dataset: _dataset, ...figures } = figuresOf(whole);
    expect(figuresOf(output)).toEqual(figures);
    expect(output.obligated_total).toBe(PAGED_TOTAL);
    const notice = failed('an internal error occurred');
    expect(output.notice).toContain(notice);
    expect(output.notice).not.toContain(READY);
    expect(unescapeMarkdown(text)).toContain(notice);
    expect(text + JSON.stringify(output)).not.toContain('zyxRow');
    // Only the canvas of the first analysis is left.
    expect(canvasCount()).toBe(1);

    // The rows are gone, so the pages of this set say the same.
    const next = await analyzeWithSql({ cursor: output.cursor, top_offset: 10 });
    expect(next.output.notice).toContain(notice);
    expect(next.output.obligated_total).toBe(PAGED_TOTAL);
  });

  it('on a canvas that was there leaves its other tables alone', async () => {
    nsfSends(nsf, LEDGER);
    const kept = datasetOf((await analyzeWithSql(FILTERS)).output);
    engineFails();
    const { output } = await analyzeWithSql({ ...FILTERS, canvas_id: kept.canvas_id });
    expect(output.complete).toBe(true);
    expect(output).not.toHaveProperty('dataset');
    const { tables } = (await describeCanvas(kept.canvas_id)).output;
    expect(tables.map(({ name }) => name).toSorted()).toEqual([
      kept.awards_table,
      kept.obligations_table,
    ]);
  });

  it('because the server is full says so', async () => {
    await sql.restart({ CANVAS_MAX_CANVASES_PER_TENANT: 1 });
    nsfSends(nsf, LEDGER);
    // Not made by an analysis, so none can take its place.
    await sql.canvas.acquire(undefined, createMockContext());
    const { output } = await analyzeWithSql(FILTERS);
    expect(cents(output.obligated_total)).toBe(85_300_005);
    expect(output).not.toHaveProperty('dataset');
    expect(output.notice).toContain(failed('this server holds as many canvases as it allows'));
  });

  it('never happens for want of room: the canvas used least recently expires', async () => {
    await sql.restart({ CANVAS_MAX_CANVASES_PER_TENANT: 1 });
    nsfSends(nsf, LEDGER);
    const first = datasetOf((await analyzeWithSql(FILTERS)).output);
    const second = datasetOf((await analyzeWithSql(FILTERS)).output);
    expect(
      await rowsOf(second.canvas_id, `SELECT 1 AS n FROM ${second.awards_table} LIMIT 1`),
    ).toEqual([{ n: 1 }]);
    const { error } = await refusal(first.canvas_id, 'SELECT 1');
    expect(error).toMatchObject({
      data: { reason: 'canvas_not_found' },
      message: 'This canvas is unknown or has expired.',
    });
  });
});

describe('calls that share a cursor', () => {
  it('stage a set once, and all return the same tables', async () => {
    const cursor = await readAllButOnePage();
    const { reached, registrations, release } = holdRegistration();
    const finishing = startCall(analyzeFundingTool, { cursor });
    await untilSettled(reached);
    // The set is finished by now and its tables are under way.
    const waiting = startCall(analyzeFundingTool, { cursor });
    release();
    const results = await untilSettled(Promise.all([finishing, waiting]));
    const [first, second] = results.map((result) => readAnalysis(result).output);
    expect(first?.complete && second?.complete).toBe(true);
    expect(datasetOf(second!)).toEqual(datasetOf(first!));
    expect(registrations).toHaveBeenCalledTimes(2);
    expect(canvasCount()).toBe(1);
    await expectTablesToMatch(first!);
  });

  it('do so too when they end the set in the same turn', async () => {
    const cursor = await leaveAfterTheLastPage(await readAllButOnePage());
    const registrations = onRegistration(() => {});
    const calls = [1, 2, 3].map(() => startCall(analyzeFundingTool, { cursor }));
    const results = await untilSettled(Promise.all(calls));
    const datasets = results.map((result) => datasetOf(readAnalysis(result).output));
    expect(datasets[1]).toEqual(datasets[0]);
    expect(datasets[2]).toEqual(datasets[0]);
    expect(registrations).toHaveBeenCalledTimes(2);
    expect(canvasCount()).toBe(1);
  });
});

/** Continues a set whose last page is left, with a caller who goes once that page has arrived. */
async function leaveAfterTheLastPage(cursor: string): Promise<string> {
  const leaving = new AbortController();
  const receive = Cohort.prototype.receive;
  const spy = vi.spyOn(Cohort.prototype, 'receive').mockImplementation(function (
    this: Cohort,
    ...page
  ) {
    receive.apply(this, page);
    leaving.abort();
  });
  const result = await call(analyzeFundingTool, { cursor }, { signal: leaving.signal });
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockRestore();
  expectCancelled(result);
  return cursor;
}

function expectCancelled(result: Awaited<ReturnType<typeof call>>): void {
  const { error } = readFailure(result);
  expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
  expect(textOf(result)).not.toContain('SQL');
}

describe('a caller who leaves', () => {
  it('after the last page gets no tables, and the next call finishes the set', async () => {
    const cursor = await leaveAfterTheLastPage(await readAllButOnePage());
    expect(canvasCount()).toBe(0);
    const sent = nsf.requests.length;
    const { output } = await analyzeWithSql({ cursor });
    expect(nsf.requests).toHaveLength(sent);
    expect(output).toMatchObject({
      awards_read: 560,
      awards_totaled: 560,
      complete: true,
      obligated_total: 280_000_000,
    });
    await expectTablesToMatch(output);
  });

  it('alone, while the tables of a first call are staged, takes the canvas along', async () => {
    nsfSends(nsf, paged);
    for (const number of [1, 2]) {
      const leaving = new AbortController();
      onRegistration((count) => {
        if (count === number) leaving.abort();
      });
      expectCancelled(await call(analyzeFundingTool, FILTERS, { signal: leaving.signal }));
      expect(canvasCount()).toBe(0);
      vi.restoreAllMocks();
    }
  });

  it('alone, with a canvas of an earlier set, leaves that set as it was', async () => {
    nsfSends(nsf, LEDGER);
    const { canvas_id } = datasetOf((await analyzeWithSql(FILTERS)).output);
    const leaving = new AbortController();
    onRegistration(() => leaving.abort());
    const input = { ...FILTERS, canvas_id };
    expectCancelled(await call(analyzeFundingTool, input, { signal: leaving.signal }));
    expect((await describeCanvas(canvas_id)).output.tables).toHaveLength(2);
  });

  it('while a cursor stages its tables costs the next call nothing', async () => {
    const cursor = await readAllButOnePage();
    const leaving = new AbortController();
    const registrations = onRegistration(() => leaving.abort());
    expectCancelled(await call(analyzeFundingTool, { cursor }, { signal: leaving.signal }));

    const { output } = await analyzeWithSql({ cursor });
    expect(registrations).toHaveBeenCalledTimes(2);
    expect(canvasCount()).toBe(1);
    await expectTablesToMatch(output);
    // The first caller could store nothing, so the record is that of this call.
    const { tables } = (await describeCanvas(datasetOf(output).canvas_id)).output;
    expect(tables.map(({ cohort }) => cohort?.filters)).toEqual([
      { aln: '47.050', status: 'any' },
      { aln: '47.050', status: 'any' },
    ]);
  });

  it('while others wait for the same tables leaves them theirs', async () => {
    const cursor = await readAllButOnePage();
    const { reached, registrations, release } = holdRegistration();
    const [finishing, waiting] = [new AbortController(), new AbortController()];
    const start = (signal?: AbortSignal) =>
      startCall(analyzeFundingTool, { cursor }, signal ? { signal } : {});
    const first = start(finishing.signal);
    await untilSettled(reached);
    const [second, third] = [start(waiting.signal), start()];
    finishing.abort();
    waiting.abort();
    release();
    const results = await untilSettled(Promise.all([first, second, third]));
    expectCancelled(results[0]);
    expectCancelled(results[1]);
    const { output } = readAnalysis(results[2]);
    expect(registrations).toHaveBeenCalledTimes(2);
    await expectTablesToMatch(output);
  });
});

it('the tables of a set read in two calls hold every award once', async () => {
  const cursor = await readAllButOnePage();
  const { output } = await analyzeWithSql({ cursor });
  const { awards_table: awards, canvas_id } = datasetOf(output);
  const rows = await rowsOf(canvas_id, `SELECT id FROM ${awards} ORDER BY id`);
  expect(rows).toEqual(
    Array.from({ length: 560 }, (_, index) => ({ id: String(2_400_000 + index) })),
  );
});
