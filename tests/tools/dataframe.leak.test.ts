/**
 * @fileoverview Follows a marker in every contact field of an award row into the SQL tables, their
 * errors, and the logs. None may get there, whatever a query asks for.
 * @module tests/tools/dataframe.leak.test
 */

import { inspect } from 'node:util';
import { createMockContext, type MockContextLogger } from '@cyanheads/mcp-ts-core/testing';
import { logger } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { type AnalysisInput, nsfSends } from '../helpers/analysis.js';
import { type RawAward, rawAward, rawFellow } from '../helpers/award-rows.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';
import { rawPublication } from '../helpers/publication-rows.js';
import {
  analyzeWithSql,
  datasetOf,
  describeCanvas,
  query,
  refusal,
  rowsOf,
  untilSettled,
  useSqlTables,
} from '../helpers/sql-tables.js';

const nsf = useFakeNsf();
const sql = useSqlTables();

/** What the framework and the server write down outside `ctx.log`. */
let logged: unknown[] = [];
beforeEach(() => {
  logged = [];
  for (const level of ['debug', 'info', 'notice', 'warning', 'error', 'crit'] as const)
    vi.spyOn(logger, level).mockImplementation((...record: unknown[]) => {
      logged.push([level, ...record]);
    });
});
afterEach(() => {
  vi.restoreAllMocks();
});
const logs = () => inspect(logged, { depth: 8, maxStringLength: null });

/** A marker in every field that holds a contact detail or free text. */
const MARKED: RawAward = {
  abstractText: 'Contact zyxAbstract@example.edu or 206-555-0121 about corals.',
  awardeeAddress: 'zyxAwardeeStreet 1',
  awardeeCity: 'zyxAwardeeCity',
  awardeeDistrict: 'zyxAwardeeDistrict',
  awardeeDistrictCode: 'zyxAwardeeDistrictCode',
  awardeePhone: '2065550111',
  awardeeZipCode: '999990112',
  coPDPI: ['Rowan Achterberg zyxCoPi@example.edu', 'Imre Castellane zyxCoPi&#64;example.edu'],
  jrnl: [rawPublication({ artTitl: 'zyxPublication@example.edu', auth: 'zyxAuthor@example.edu' })],
  perfAddress: 'zyxPerfStreet 1',
  perfCity: 'zyxPerfCity',
  perfZipCode: '999990113',
  pdPIName: '',
  pi: ['Avery Q Lindqvist zyxPi&#64;example.edu'],
  piEmail: 'zyxPiEmail@example.edu',
  piHomeAddress: 'zyxUnmappedAddress',
  poEmail: 'zyxPoEmail@example.gov',
  poPhone: '7035550115',
  projectOutComesReport: '<p>Write to zyxOut<b>comes@exam</b>ple.edu.</p>',
  title:
    'Coral reefs, zyxTitle@example.edu, 206 555 0126, zyxTitleEntity&#64;example.edu, zyxTitleTwice&amp;#64;example.edu, zyxTit<i>leTag</i>@example.edu',
};
/** A marked word, or the end of a marked number. */
const MARKER = /zyx\w*|01[12]\d\b/gi;

const FELLOW_HOME: RawAward = {
  ...MARKED,
  awardeeAddress: '',
  awardeeDistrictCode: 'VT00',
  perfDistrictCode: 'VT00',
};
/** A university, a fellow at home, a fellow at a host institution, and one that can't be read. */
const AWARDS = [
  rawAward({ ...MARKED, id: '2400001' }),
  rawFellow({ ...FELLOW_HOME, id: '2400002', perfCountryCode: 'SW' }),
  rawFellow({
    ...FELLOW_HOME,
    id: '2400003',
    perfCountryCode: 'SW',
    perfLocation: 'Riverbend Institute',
  }),
  rawAward({ ...MARKED, fundsObligated: ['zyxMoney@example.edu'], id: '2400004' }),
];

async function stage(input: AnalysisInput = { aln: '47.050' }) {
  nsfSends(nsf, AWARDS);
  return datasetOf((await analyzeWithSql(input)).output);
}

const expectNoMarker = (text: string) => expect(text.match(MARKER) ?? []).toEqual([]);

describe('contact details', () => {
  it('are in no column of either table, on either surface', async () => {
    expect(JSON.stringify(AWARDS).match(MARKER)?.length).toBeGreaterThan(60);
    const { awards_table: awards, canvas_id, obligations_table: obligations } = await stage();
    for (const [table, count] of [
      [awards, 3],
      [obligations, 4],
    ] as const) {
      const { output, text } = await query(canvas_id, `SELECT * FROM ${table}`);
      expect(output.rows).toHaveLength(count);
      expectNoMarker(JSON.stringify(output) + text);
      // DuckDB is asked too, over the whole row.
      const found = await rowsOf(
        canvas_id,
        `SELECT 1 FROM ${table} AS t WHERE regexp_matches(t::VARCHAR, 'zyx|@|555.?01', 'i')`,
      );
      expect(found).toEqual([]);
    }
    const titles = await rowsOf(canvas_id, `SELECT DISTINCT title FROM ${awards}`);
    expect(titles).toEqual([
      {
        title:
          'Coral reefs, [email withheld], [phone withheld], [email withheld], [email withheld], [email withheld]',
      },
    ]);
    expectNoMarker(logs());
  });

  it('are in no list of the tables, which has no column for a city or an address', async () => {
    const { canvas_id } = await stage();
    const { output, text } = await describeCanvas(canvas_id);
    expectNoMarker(JSON.stringify(output) + text);
    const columns = output.tables.flatMap((table) => table.columns.map(({ name }) => name));
    expect(columns).toHaveLength(36);
    expect(columns).toEqual(
      expect.arrayContaining([
        'pi_id',
        'program_officer',
        'performance_site',
        'performance_country',
        'awardee_parent_uei',
      ]),
    );
    expect(columns.filter((name) => /city|address|zip|mail|phone|abstract/.test(name))).toEqual([]);
  });

  it('are not in the error of a query that fails on a marked row', async () => {
    const { awards_table: awards, canvas_id } = await stage();
    for (const failing of ['CAST(title AS INTEGER)', 'error(title)', 'CAST(t::VARCHAR AS DATE)']) {
      const { error, text } = await refusal(canvas_id, `SELECT ${failing} FROM ${awards} AS t`);
      expect(error.data.reason).toBe('sql_execution_error');
      // It does quote the row, so the marker would show if the table had one.
      expect(error.message).toContain('[email withheld]');
      expectNoMarker(JSON.stringify(error) + text);
    }
    expectNoMarker(logs());
  });
});

describe('a fellow', () => {
  it('has no city and no district in SQL, at home or at a host, and shows host state and country only for a host institution', async () => {
    const { awards_table: awards, canvas_id } = await stage();
    const rows = await rowsOf(
      canvas_id,
      `SELECT id, performance_site AS site, performance_district AS district, performance_state AS state, performance_country AS perf_country, awardee_country AS country, program_officer AS officer FROM ${awards} WHERE awardee_kind = 'person' ORDER BY id`,
    );
    expect(rows).toEqual([
      {
        country: 'United States',
        district: null,
        id: '2400002',
        officer: 'Morgan Tellier',
        perf_country: null,
        site: null,
        state: null,
      },
      {
        country: 'United States',
        district: null,
        id: '2400003',
        officer: 'Morgan Tellier',
        perf_country: 'Sweden',
        site: 'Riverbend Institute',
        state: 'VT',
      },
    ]);
    const allRows = await rowsOf(canvas_id, `SELECT * FROM ${awards} ORDER BY id`);
    const homeRow = JSON.stringify(allRows.find((row) => row.id === '2400002'));
    const hostRow = JSON.stringify(allRows.find((row) => row.id === '2400003'));
    expect(homeRow).not.toMatch(/VT00|Sweden|Vantongeren, Marisol/);
    expect(hostRow).not.toMatch(/VT00|Vantongeren, Marisol/);
    expect(hostRow).toContain('Sweden');
  });

  it('is not in the tables of a district at all, by number, name, pi_id, or money', async () => {
    nsfSends(nsf, [
      rawAward({ id: '2400001', piId: '000900001' }),
      rawFellow({ id: '2400002', piId: '000988776', transType: 'Standard Grant' }),
    ]);
    const { output } = await analyzeWithSql({ performance_district: 'VT00' });
    const { awards_table: awards, canvas_id, obligations_table: obligations } = datasetOf(output);
    const dump = JSON.stringify([
      await rowsOf(canvas_id, `SELECT * FROM ${awards}`),
      await rowsOf(canvas_id, `SELECT * FROM ${obligations}`),
    ]);
    expect(dump).toContain('2400001');
    expect(dump).not.toMatch(/2400002|Vantongeren|138000|person|000988776/);
  });
});

it('an award whose money could not be read is in neither table', async () => {
  const { awards_table: awards, canvas_id, obligations_table: obligations } = await stage();
  const [row] = await rowsOf(
    canvas_id,
    `SELECT (SELECT COUNT(*) FROM ${awards} WHERE id = '2400004') AS awards, (SELECT COUNT(*) FROM ${obligations} WHERE award_id = '2400004') AS lines`,
  );
  expect(row).toEqual({ awards: '0', lines: '0' });
});

describe('a log', () => {
  /** What one call writes to `ctx.log`, which the client can read. */
  async function clientLogOf(run: (ctx: ReturnType<typeof createMockContext>) => unknown) {
    const ctx = createMockContext();
    await untilSettled(Promise.resolve(run(ctx)).catch(() => {}));
    return JSON.stringify((ctx.log as MockContextLogger).calls);
  }

  it('of a failed staging repeats nothing of the engine, a filter, or a row', async () => {
    nsfSends(nsf, AWARDS.slice(0, 3));
    vi.spyOn(sql.canvas.getProvider(), 'registerTable').mockRejectedValue(
      new Error('Could not append Marisol Vantongeren, zyxEngine, to column awardee'),
    );
    const input = analyzeFundingTool.input.parse({ awardee_name: 'zyxFilter' });
    const own = await clientLogOf((ctx) => analyzeFundingTool.handler(input, ctx as never));
    expect(own).toContain('Could not stage the awards of an analysis');
    for (const text of [own, logs()]) {
      expectNoMarker(text);
      expect(text).not.toMatch(/Vantongeren|Lindqvist/);
    }
  });

  it('of a query, whether it works or fails, holds no row and no SQL', async () => {
    const { awards_table: awards, canvas_id } = await stage();
    logged = [];
    for (const select of [`SELECT title, pi`, `SELECT CAST(pi AS INTEGER)`]) {
      const input = dataframeQueryTool.input.parse({
        canvas_id,
        limit: 1_001,
        sql: `${select} FROM ${awards}`,
      });
      const own = await clientLogOf((ctx) => dataframeQueryTool.handler(input, ctx as never));
      expect(own).toContain('Lowered a count to its cap');
      for (const text of [own, logs()])
        expect(text).not.toMatch(/Lindqvist|Vantongeren|Coral|SELECT/);
    }
  });
});
