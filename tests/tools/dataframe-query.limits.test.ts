/**
 * @fileoverview Tests for what one `nsf_dataframe_query` call may take of the server: how long its
 * SQL is, which functions it can call, and how much it gets back.
 * @module tests/tools/dataframe-query.limits.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { nsfSends, rawAwards } from '../helpers/analysis.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';
import {
  analyzeWithSql,
  call,
  datasetOf,
  numbersCanvas,
  query,
  readFailure,
  refusal,
  rowsOf,
  useSqlTables,
} from '../helpers/sql-tables.js';
import { unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();
const sql = useSqlTables();
afterEach(() => {
  vi.restoreAllMocks();
});

const emptyCanvas = async () => (await sql.canvas.acquire(undefined, createMockContext())).canvasId;

/** Every statement the canvas was given to run, in order. */
const statementsSent = () => {
  const running = vi.spyOn(sql.canvas.getProvider(), 'query');
  return () => running.mock.calls.map(([, statement]) => statement);
};

describe('the length of sql', () => {
  const padded = (length: number) => `SELECT 1 AS n${' '.repeat(length - 13)}`;

  it('can be 20,000 characters', async () => {
    expect(await rowsOf(await emptyCanvas(), padded(20_000))).toEqual([{ n: 1 }]);
  });

  it('is refused past that before the canvas sees it', async () => {
    const sent = statementsSent();
    const input = { canvas_id: await emptyCanvas(), sql: padded(20_001) };
    const { error, text } = readFailure(await call(dataframeQueryTool, input));
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(unescapeMarkdown(text)).toContain('at most 20,000 characters');
    expect(sent()).toEqual([]);
  });
});

describe('a function', () => {
  const RECOVERY =
    'Leave out the function the message names. To list years, use FROM range(2015, 2026) AS years(year); write other values out, as in unnest([2023, 2024, 2025]).';
  const messageFor = (name: string) =>
    name === 'range' || name === 'generate_series'
      ? `The function ${name} works only in place of a table, as in FROM range(2015, 2026) AS years(year).`
      : `The function ${name} is not available here.`;

  /** One harmless call of each function that is refused. */
  const REFUSED: Record<string, string> = {
    aggregate: `SELECT aggregate([1, 2], 'sum')`,
    array_aggr: `SELECT array_aggr([1, 2], 'sum')`,
    array_aggregate: `SELECT array_aggregate([1, 2], 'sum')`,
    array_reduce: 'SELECT array_reduce([1, 2], lambda a, b: a + b)',
    array_resize: 'SELECT array_resize([1], 2)',
    bitstring: `SELECT bitstring('1', 3)`,
    bitstring_agg: 'SELECT bitstring_agg(1, 0, 9)',
    generate_series: 'SELECT generate_series(1, 3)',
    histogram_values: 'SELECT * FROM histogram_values(t, n)',
    json_execute_serialized_sql: `SELECT * FROM json_execute_serialized_sql(json_serialize_sql('SELECT 1'))`,
    json_pretty: `SELECT json_pretty('[1]')`,
    json_serialize_plan: `SELECT json_serialize_plan('SELECT 1')`,
    list_aggr: `SELECT list_aggr([1, 2], 'sum')`,
    list_aggregate: `SELECT list_aggregate([1, 2], 'sum')`,
    list_reduce: 'SELECT list_reduce([1, 2], lambda a, b: a + b)',
    list_resize: 'SELECT list_resize([1], 2)',
    lpad: `SELECT lpad('x', 3, ' ')`,
    pg_sleep: 'SELECT pg_sleep(0)',
    query: `SELECT * FROM query('SELECT 1')`,
    range: 'SELECT range(3)',
    reduce: 'SELECT reduce([1, 2], lambda a, b: a + b)',
    repeat: `SELECT repeat('x', 3)`,
    repeat_row: 'SELECT * FROM repeat_row(1, num_rows := 3)',
    rpad: `SELECT rpad('x', 3, ' ')`,
    sleep_ms: 'SELECT sleep_ms(0)',
  };

  async function expectRefused(statement: string, message: string) {
    const canvasId = await emptyCanvas();
    const sent = statementsSent();
    const { error, text } = await refusal(canvasId, statement);
    expect({ statement, ...error }).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'denied_function', recovery: { hint: RECOVERY } },
      message,
      statement,
    });
    expect(unescapeMarkdown(text)).toContain(message);
    expect(unescapeMarkdown(text)).toContain(RECOVERY);
    // DuckDB can work out a call while it prepares a statement, so it may only have parsed this one.
    expect(sent()).toEqual([expect.stringMatching(/^SELECT json_serialize_sql\('/)]);
  }

  it.each(Object.entries(REFUSED))(
    '%s is refused before anything is prepared',
    async (name, statement) => {
      await expectRefused(statement, messageFor(name));
    },
  );

  it('is one that DuckDB has', async () => {
    const canvas = await sql.canvas.acquire(await emptyCanvas(), createMockContext());
    // Straight to the engine, which lists its functions only outside the framework's checks.
    const provider = sql.canvas.getProvider() as unknown as {
      canvases: Map<
        string,
        { controlConnection: { runAndReadAll(sql: string): Promise<{ getRows(): [string][] }> } }
      >;
    };
    const engine = provider.canvases.get(canvas.canvasId)?.controlConnection;
    const listed = await engine?.runAndReadAll(
      'SELECT DISTINCT function_name FROM duckdb_functions()',
    );
    const known = new Set(listed?.getRows().map(([name]) => name));
    expect(Object.keys(REFUSED).filter((name) => !known.has(name))).toEqual([]);
  });

  it.each<[string, string, string]>([
    ['in capitals', `SELECT REPEAT('x', 3)`, 'repeat'],
    ['in quotes', `SELECT "RePeat"('x', 3)`, 'repeat'],
    ['before a comment', `SELECT repeat/* ( */ -- )\n('x', 3)`, 'repeat'],
    ['by its schema', `SELECT main.repeat('x', 3)`, 'repeat'],
    ['by its catalog', `SELECT system.main.repeat('x', 3)`, 'repeat'],
    ['after a dot', `SELECT 'x'.repeat(3)`, 'repeat'],
    ['in the argument of a table', 'SELECT * FROM range(len(range(3)))', 'range'],
    ['in a list beside a table', 'SELECT range(3) FROM range(3)', 'range'],
    ['in a lateral join', `SELECT * FROM (SELECT 1) a, LATERAL (SELECT repeat('x', 3))`, 'repeat'],
    ['in a lambda', `SELECT list_transform([1], lambda x: repeat('a', x))`, 'repeat'],
    ['in a CTE', 'WITH a AS (SELECT range(3)) SELECT 1', 'range'],
    ['in the bounds of a page', 'SELECT 1 LIMIT len(range(3))', 'range'],
    ['in an order', 'SELECT 1 AS n ORDER BY sleep_ms(0)', 'sleep_ms'],
    ['in a filter', 'SELECT count(*) FILTER (WHERE len(range(3)) > 1)', 'range'],
    ['in a branch of a union', 'SELECT 1 UNION ALL SELECT len(range(3))', 'range'],
    ['as a table that has an ordinary namesake', 'SELECT * FROM histogram(t, n)', 'histogram'],
  ])('is found %s', async (_case, statement, name) => {
    await expectRefused(statement, messageFor(name));
  });

  it('that lists years fills the gaps of a result', async () => {
    const statement =
      'SELECT year, count(n) AS awards FROM range(2015, 2019) AS years(year) LEFT JOIN (SELECT 2014 + n AS y, n FROM numbers WHERE n IN (1, 3)) ON y = year GROUP BY year ORDER BY year';
    expect(await rowsOf(await numbersCanvas(sql), statement)).toEqual([
      { awards: '1', year: '2015' },
      { awards: '0', year: '2016' },
      { awards: '1', year: '2017' },
      { awards: '0', year: '2018' },
    ]);
    expect(
      await rowsOf(await emptyCanvas(), 'SELECT * FROM (SELECT 1) a, generate_series(1, 2) s(n)'),
    ).toMatchObject([{ n: '1' }, { n: '2' }]);
  });

  it('that lists a trillion rows as a table is read a page at a time', async () => {
    const statement = 'SELECT n FROM range(1000000000000) AS r(n)';
    const { output } = await query(await emptyCanvas(), statement, { limit: 2, offset: 5 });
    expect(output.rows).toEqual([{ n: '5' }, { n: '6' }]);
  });

  it('is not seen in a string, a comment, or a name', async () => {
    const statement = `SELECT 'repeat(1, 2)' AS repeat, range.sleep_ms AS "lpad(1)" FROM (SELECT 7 AS sleep_ms) AS range -- range(3)`;
    expect(await rowsOf(await emptyCanvas(), statement)).toEqual([
      { 'lpad(1)': 7, repeat: 'repeat(1, 2)' },
    ]);
  });

  it.each<[string, unknown]>([
    [`format('\${:,.2f} in {}', 1234.5, 2025)`, '$1,234.50 in 2025'],
    [`format('FY 2025: {:>4}', 7)`, 'FY 2025:    7'],
    [`printf('%d%% of %.1f', 40, 2.5)`, '40% of 2.5'],
    ['unnest([2025])', 2025],
    ['cardinality(histogram(1))', '1'],
    [`list_sum(list_transform(string_split('1,2', ','), lambda x: x::INTEGER))`, '3'],
    ['bar(1, 0, 2, 4)', '██  '],
  ])('%s works', async (expression, value) => {
    expect(await rowsOf(await emptyCanvas(), `SELECT ${expression} AS v`)).toEqual([{ v: value }]);
  });

  it.each([
    [`format('{:>30000}', 1)`, 'format'],
    [`format('{:>{}}', 1, 30000)`, 'format'],
    [`format('{:>' || '30000' || '}', 1)`, 'format'],
    [`printf('%30000d', 1)`, 'printf'],
    [`printf('%*d', 30000, 1)`, 'printf'],
    [`printf(p) FROM (SELECT '%30000d' AS p)`, 'printf'],
  ])('%s is refused for its width', async (expression, name) => {
    await expectRefused(
      `SELECT ${expression}`,
      `The function ${name} takes only a pattern written out as one string, with no width over 9,999 or from an argument.`,
    );
  });
});

describe('a page', () => {
  /** Every number of the table in one text of 60,889 characters. */
  const TEXT = `(SELECT string_agg(n::VARCHAR, ',') AS s FROM numbers)`;
  const RECOVERY =
    'Select fewer columns, lower limit, or shorten long values with left(column, 200), then run it again.';

  /** The characters of every answer the canvas gave, as JSON. */
  function charactersRead() {
    const running = vi.spyOn(sql.canvas.getProvider(), 'query');
    return async () => {
      const answers = await Promise.all(running.mock.results.map(({ value }) => value));
      return answers.reduce((sum: number, { rows }) => sum + JSON.stringify(rows).length, 0);
    };
  }

  async function expectTooLarge(input: { limit?: number; sql: string }, message: string) {
    const canvasId = await numbersCanvas(sql);
    const read = charactersRead();
    const result = await call(dataframeQueryTool, { canvas_id: canvasId, ...input });
    const answered = JSON.stringify(result).length;
    expect(answered, 'characters answered').toBeLessThan(5_000);
    const { error, text } = readFailure(result);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'result_too_large', recovery: { hint: RECOVERY } },
      message,
    });
    expect(unescapeMarkdown(text)).toContain(message);
    expect(unescapeMarkdown(text)).toContain(RECOVERY);
    return await read();
  }

  it('of 4 MB is served, and a larger one is refused before it leaves the engine', async () => {
    const wide = `SELECT n, s FROM numbers, ${TEXT} ORDER BY n`;
    const { output } = await query(await numbersCanvas(sql), wide, { limit: 60 });
    expect(output.rows).toHaveLength(60);
    expect(output.rows.at(-1)?.n).toBe(59);
    expect(String(output.rows.at(-1)?.s)).toHaveLength(60_889);
    vi.restoreAllMocks();

    const message = 'These 1,000 rows hold 60.9 MB, and one call returns at most 4 MB.';
    expect(await expectTooLarge({ limit: 1_000, sql: wide }, message)).toBeLessThan(4_200_000);
  });

  it('is measured from its own first row', async () => {
    // The 100 rows before the page hold 6 MB, more than a page may.
    const wide = `SELECT n, s FROM numbers, ${TEXT} WHERE n < 200 ORDER BY n`;
    const { output } = await query(await numbersCanvas(sql), wide, { limit: 50, offset: 100 });
    expect(output.rows.map(({ n }) => n)).toEqual(Array.from({ length: 50 }, (_, i) => 100 + i));
    expect(output.next_offset).toBe(150);
  });

  it('of one long value is refused by name', async () => {
    const statement = `SELECT string_agg(s, '') AS all FROM numbers, ${TEXT} WHERE n < 100`;
    const read = await expectTooLarge(
      { sql: statement },
      'This row holds 6.1 MB, and one call returns at most 4 MB.',
    );
    expect(read).toBeLessThan(20_000);
  });

  it('counts the values of lists and structs, and the names of columns', async () => {
    const list = `SELECT n, l FROM numbers, (SELECT list(n) AS l FROM numbers) ORDER BY n`;
    await expectTooLarge(
      { limit: 100, sql: list },
      'These 100 rows hold 7.3 MB, and one call returns at most 4 MB.',
    );
    vi.restoreAllMocks();
    const name = 'n'.repeat(9_000);
    await expectTooLarge(
      { limit: 1_000, sql: `SELECT NULL AS "${name}" FROM numbers` },
      'These 1,000 rows hold 9 MB, and one call returns at most 4 MB.',
    );
  });

  it('works as the recovery says', async () => {
    const short = `SELECT n, left(s, 200) AS s FROM numbers, ${TEXT} ORDER BY n`;
    const { output } = await query(await numbersCanvas(sql), short, { limit: 1_000 });
    expect(output.rows).toHaveLength(1_000);
    expect(String(output.rows[0]?.s)).toHaveLength(200);
  });

  it('of 1,000 awards with every column is served, however long their text', async () => {
    const title = 'Collaborative Research: Coral reef recovery after bleaching '.repeat(3);
    const programs = 'BIOLOGICAL OCEANOGRAPHY, LONG TERM ECOLOGICAL RESEARCH, '.repeat(10);
    nsfSends(
      nsf,
      rawAwards(1_001, () => ({ program: programs, title })),
    );
    const { awards_table, canvas_id } = datasetOf((await analyzeWithSql({ aln: '47.050' })).output);
    const page = { limit: 1_000 };
    const { output } = await query(canvas_id, `SELECT * FROM ${awards_table} ORDER BY id`, page);
    expect(output.rows).toHaveLength(1_000);
    expect(output.columns).toHaveLength(29);
    expect(output.next_offset).toBe(1_000);
    expect(output.rows.map(({ id }) => id)).toEqual(
      Array.from({ length: 1_000 }, (_, index) => String(2_400_000 + index)),
    );
  });

  it('of 500 columns is served, and one of more is refused before it runs', async () => {
    const columns = (count: number) =>
      `SELECT ${Array.from({ length: count }, (_, index) => `n AS n${index}`)} FROM numbers`;
    const canvasId = await numbersCanvas(sql);
    const { output } = await query(canvasId, columns(500), { limit: 1 });
    expect(output.columns).toHaveLength(500);
    const sent = statementsSent();
    const { error, text } = await refusal(canvasId, columns(501));
    expect(error).toMatchObject({
      data: { reason: 'result_too_large', recovery: { hint: RECOVERY } },
      message: 'This SELECT returns more than 500 columns, the most one call returns.',
    });
    expect(unescapeMarkdown(text)).toContain(error.message);
    expect(sent().map((statement) => statement.split(' ')[0])).toEqual(['SELECT', 'DESCRIBE']);
  });
});
