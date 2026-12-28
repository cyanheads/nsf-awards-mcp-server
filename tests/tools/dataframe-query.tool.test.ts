/**
 * @fileoverview Tests for `nsf_dataframe_query` on a real DuckDB canvas: rows and pages on both
 * surfaces, and every statement it refuses.
 * @module tests/tools/dataframe-query.tool.test
 */

import { assertReadOnlyQuery } from '@cyanheads/mcp-ts-core/canvas';
import { databaseError, JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { nsfSends } from '../helpers/analysis.js';
import { rawAward } from '../helpers/award-rows.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';
import {
  analyzeWithSql,
  type CallContext,
  call,
  datasetOf,
  describeCanvas,
  numbers,
  numbersCanvas,
  query,
  readFailure,
  refusal,
  rowsOf,
  startCall,
  turn,
  untilSettled,
  useSqlTables,
} from '../helpers/sql-tables.js';
import { unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();
const sql = useSqlTables();
afterEach(() => {
  vi.restoreAllMocks();
});

const NO_ROWS = 'The query ran and returned no rows. Check filter values with SELECT DISTINCT.';
const GOES_ON =
  'The result goes on, but offset reaches only its first 10,000 rows. For later ones, put LIMIT and OFFSET in the SQL and leave offset at 0.';

/** A canvas without tables, for SQL that makes its own rows. */
const emptyCanvas = async () => (await sql.canvas.acquire(undefined, createMockContext())).canvasId;

const AWARDS = [
  rawAward({ id: '2400001', title: 'Kelp forest canopies' }),
  rawAward({
    awardeeName: 'Riverbend Institute',
    fundsObligated: ['FY 2025 = $1,234.50'],
    fundsObligatedAmt: '1235',
    id: '2400002',
    title: 'Tidal marsh sediments',
    ueiNumber: 'ABCDEFGHJKL3',
  }),
];

async function stageAwards() {
  nsfSends(nsf, AWARDS);
  return datasetOf((await analyzeWithSql({ aln: '47.050' })).output);
}

/** The cells of the table in `content[]`, header first, as a reader of Markdown sees them. */
function cellsOf(text: string): string[][] {
  return text
    .split('\n')
    .filter((line) => line.startsWith('|') && !/^\|[ :|-]+\|$/.test(line))
    .map((line) =>
      line
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((cell) => unescapeMarkdown(cell.trim())),
    );
}

describe('rows', () => {
  it('are values that JSON can hold, in the form of their type', async () => {
    const { output } = await query(
      await emptyCanvas(),
      `SELECT COUNT(*) AS bigint, 12.30::DECIMAL(6, 2) AS decimal, 7::INTEGER AS integer, 0.5::DOUBLE AS double, TRUE AS boolean, DATE '2024-10-01' AS date, NULL AS nothing, '' AS blank, [1, 2]::INTEGER[] AS list, {'a': 'b'} AS struct`,
    );
    expect(output).toEqual({
      columns: [
        'bigint',
        'decimal',
        'integer',
        'double',
        'boolean',
        'date',
        'nothing',
        'blank',
        'list',
        'struct',
      ],
      rows: [
        {
          bigint: '1',
          blank: '',
          boolean: true,
          date: '2024-10-01',
          decimal: '12.30',
          double: 0.5,
          integer: 7,
          list: [1, 2],
          nothing: null,
          struct: { a: 'b' },
        },
      ],
    });
  });

  it('are the same in content[], as a table with null spelled out', async () => {
    const { text } = await query(
      await emptyCanvas(),
      `SELECT * FROM (VALUES (1, 'coral', NULL, [1, 2], TRUE), (2, '', DATE '2024-10-01', NULL, FALSE)) AS t(id, title, day, list, flag) ORDER BY id`,
    );
    expect(cellsOf(text)).toEqual([
      ['id', 'title', 'day', 'list', 'flag'],
      ['1', 'coral', 'null', '[1,2]', 'true'],
      ['2', '', '2024-10-01', 'null', 'false'],
    ]);
  });

  it('of the staged tables show every value on both surfaces', async () => {
    const { awards_table: awards, canvas_id } = await stageAwards();
    const { output, text } = await query(canvas_id, `SELECT * FROM ${awards} ORDER BY id`);
    expect(output.columns).toHaveLength(30);
    expect(output.rows).toMatchObject([
      { id: '2400001', obligated_amount: 500_000, title: 'Kelp forest canopies' },
      { id: '2400002', obligated_amount: 1_234.5, title: 'Tidal marsh sediments' },
    ]);
    const [header, ...lines] = cellsOf(text);
    expect(header).toEqual(output.columns);
    expect(lines).toEqual(
      output.rows.map((row) => output.columns.map((column) => String(row[column]))),
    );
  });

  it('cannot act as Markdown or break the table', async () => {
    const values = ['**bold** | [x](https://evil.example.com)', '<b>html</b>', '`code`', ' edge '];
    const { output, text } = await query(
      await emptyCanvas(),
      `SELECT '${values[0]}' AS "a | b", '${values[1]}' AS "*c*", '${values[2]}' AS d, '${values[3]}' AS e`,
    );
    expect(Object.values(output.rows[0] ?? {})).toEqual(values);
    expect(text).not.toMatch(/(?<!\\)(?:\*\*bold|\]\(https:|<b>|`code)/);
    const [header, line] = cellsOf(text);
    expect(header).toEqual(['a | b', '*c*', 'd', 'e']);
    expect(line).toEqual(values);
  });

  it.each<[string, string]>([
    ['a value', `SELECT 'one' || chr(10) || 'two' AS a, NULL AS b, 3 AS c`],
    ['a value with a carriage return', `SELECT 'one' || chr(13) || 'two' AS a, NULL AS b, 3 AS c`],
    ['the name of a column', `SELECT 'one' AS "a\n1", NULL AS b, 3 AS c`],
    ['a value beside a fence', `SELECT '\`\`\`\`' || chr(10) || '\`\`\`' AS a, NULL AS b, 3 AS c`],
  ])('are JSON in a fence when a line breaks in %s', async (_case, select) => {
    const { output, text } = await query(await emptyCanvas(), select);
    const [, fence = '', json = ''] = /^(`{3,})json\n([\s\S]+?)\n\1$/m.exec(text) ?? [];
    expect(JSON.parse(json)).toEqual({ columns: output.columns, rows: output.rows });
    // A fence inside a value is shorter than the one around it.
    expect(json).not.toContain(fence);
  });

  it('come from any form of SELECT', async () => {
    const { awards_table: awards, canvas_id } = await stageAwards();
    const statements = [
      `SELECT id FROM ${awards} ORDER BY id LIMIT 1;`,
      `WITH kelp AS (SELECT id FROM ${awards} WHERE title LIKE 'Kelp%') SELECT * FROM kelp -- mine`,
      `FROM ${awards} SELECT id ORDER BY id LIMIT 1`,
      `(SELECT id FROM ${awards.toUpperCase()} WHERE obligated_amount > 2000)`,
      `/* "a" */ SELECT id FROM ${awards} WHERE title = 'Kelp forest canopies' ; -- it's; mine`,
      `SELECT DISTINCT id FROM ${awards} UNION SELECT id FROM ${awards} ORDER BY 1 LIMIT 1`,
    ];
    for (const statement of statements)
      expect(await rowsOf(canvas_id, statement)).toEqual([{ id: '2400001' }]);
  });

  it('come from the statements that describe a table', async () => {
    const { canvas_id, obligations_table: obligations } = await stageAwards();
    const names = ['award_id', 'fiscal_year', 'amount'];
    for (const verb of ['DESCRIBE', 'SHOW', 'SUMMARIZE']) {
      const rows = await rowsOf(canvas_id, `${verb} ${obligations}`);
      expect(rows.map((row) => row.column_name)).toEqual(names);
    }
    expect(await rowsOf(canvas_id, `TABLE ${obligations}`)).toHaveLength(3);
    const pivoted = `PIVOT ${obligations} ON fiscal_year IN (2024, 2025) USING sum(amount)`;
    expect((await query(canvas_id, pivoted)).output.columns).toEqual(['award_id', '2024', '2025']);
  });

  it('keep the order of the SQL on every page', async () => {
    const canvasId = await numbersCanvas(sql);
    const statement = 'SELECT n % 7 AS a, n FROM numbers ORDER BY a DESC, n';
    const expected = Array.from({ length: 12_000 }, (_, n) => ({ a: n % 7, n })).sort(
      (one, other) => other.a - one.a || one.n - other.n,
    );
    for (const offset of [0, 999, 4_321, 9_000]) {
      const { output } = await query(canvasId, statement, { limit: 1_000, offset });
      expect(output.rows).toEqual(expected.slice(offset, offset + 1_000));
    }
  });
});

describe('columns that share a name', () => {
  it('keep their keys and values across pages', async () => {
    const canvasId = await emptyCanvas();
    const sql = 'SELECT n AS id, n + 10 AS id FROM (VALUES (1), (2), (3)) t(n) ORDER BY n';
    for (const offset of [0, 1, 2]) {
      const { output, text } = await query(canvasId, sql, { limit: 1, offset });
      expect(output.columns).toEqual(['id', 'id:1']);
      expect(output.rows).toEqual([{ id: offset + 1, 'id:1': offset + 11 }]);
      expect(output.next_offset).toBe(offset < 2 ? offset + 1 : undefined);
      expect(cellsOf(text)).toEqual([
        ['id', 'id:1'],
        [String(offset + 1), String(offset + 11)],
      ]);
    }
  });

  it('are numbered, on both surfaces, and lose no value', async () => {
    const { output, text } = await query(await emptyCanvas(), `SELECT 1 AS id, 2 AS id, 3 AS id`);
    expect(output).toEqual({
      columns: ['id', 'id:1', 'id:2'],
      rows: [{ id: 1, 'id:1': 2, 'id:2': 3 }],
    });
    expect(cellsOf(text)).toEqual([
      ['id', 'id:1', 'id:2'],
      ['1', '2', '3'],
    ]);
  });

  it('can have the name of what every object has, or differ in case', async () => {
    const statement = 'SELECT 1 AS constructor, 2 AS constructor, 3 AS a, 4 AS "A"';
    expect(await rowsOf(await emptyCanvas(), statement)).toEqual([
      { A: 4, a: 3, constructor: 1, 'constructor:1': 2 },
    ]);
  });

  it('come from a join of the two tables', async () => {
    const dataset = await stageAwards();
    const { output } = await query(
      dataset.canvas_id,
      `SELECT a.id, b.id FROM ${dataset.awards_table} a, ${dataset.awards_table} b ORDER BY ALL`,
    );
    expect(output.columns).toEqual(['id', 'id:1']);
    expect(output.rows.map((row) => [row.id, row['id:1']])).toEqual([
      ['2400001', '2400001'],
      ['2400001', '2400002'],
      ['2400002', '2400001'],
      ['2400002', '2400002'],
    ]);
  });

  it.each<[string, string]>([
    ['the number is taken', `SELECT 1 AS id, 2 AS id, 3 AS "id:1"`],
    ['no object can have the name', `SELECT 1 AS "__proto__"`],
  ])('are refused when %s', async (_case, select) => {
    const { error, text } = await refusal(await emptyCanvas(), select);
    const recovery = 'Give every column of the SELECT its own name with AS.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { reason: 'invalid_sql', recovery: { hint: recovery } },
      message: 'Two result columns share a name, or one cannot be used.',
    });
    expect(text).toContain(recovery);
  });
});

describe('a page', () => {
  it('has 25 rows by default and says where the next one starts', async () => {
    const canvasId = await numbersCanvas(sql);
    const pages = [await query(canvasId, numbers(60))];
    for (let last = pages[0]; last?.output.next_offset !== undefined; last = pages.at(-1))
      pages.push(await query(canvasId, numbers(60), { offset: last.output.next_offset }));
    expect(pages.map(({ output }) => [output.rows.length, output.next_offset])).toEqual([
      [25, 25],
      [25, 50],
      [10, undefined],
    ]);
    expect(pages.flatMap(({ output }) => output.rows.map(({ n }) => n))).toEqual(
      Array.from({ length: 60 }, (_, index) => index),
    );
    expect(pages[0]?.text).toContain('**Next offset:** 25');
    expect(pages[2]?.text).not.toContain('Next offset');
    for (const { output } of pages) expect(output).not.toHaveProperty('notice');
  });

  it('that ends with the last row is the last page', async () => {
    const canvasId = await numbersCanvas(sql);
    const whole = await query(canvasId, numbers(10), { limit: 10 });
    expect(whole.output.rows).toHaveLength(10);
    expect(whole.output).not.toHaveProperty('next_offset');
    const cut = await query(canvasId, numbers(11), { limit: 10 });
    expect(cut.output.rows).toHaveLength(10);
    expect(cut.output.next_offset).toBe(10);
  });

  it('respects a LIMIT of the SQL', async () => {
    const canvasId = await numbersCanvas(sql);
    const { output } = await query(canvasId, `${numbers(100)} LIMIT 30`, { offset: 25 });
    expect(output.rows).toEqual([25, 26, 27, 28, 29].map((n) => ({ n })));
    expect(output).not.toHaveProperty('next_offset');
  });

  it.each([1_001, 1e20])('of %d rows is cut to 1,000, with a notice', async (limit) => {
    const { output, text } = await query(await numbersCanvas(sql), numbers(2_500), { limit });
    expect(output.rows).toHaveLength(1_000);
    expect(output.next_offset).toBe(1_000);
    const notice = `limit ${limit} was reduced to 1,000, the most one call returns.`;
    expect(output.notice).toBe(notice);
    expect(unescapeMarkdown(text)).toContain(notice);
  });

  it('without rows has its columns, and advice on both surfaces', async () => {
    const { output, text } = await query(await emptyCanvas(), `SELECT 1 AS n WHERE FALSE`);
    expect(output).toEqual({ columns: ['n'], notice: NO_ROWS, rows: [] });
    expect(cellsOf(text)).toEqual([['n']]);
    expect(unescapeMarkdown(text)).toContain(NO_ROWS);
  });

  it('without rows says so whatever its offset', async () => {
    const page = { offset: 50 };
    const { output } = await query(await emptyCanvas(), `SELECT 1 AS n WHERE FALSE`, page);
    expect(output.notice).toBe(NO_ROWS);
  });

  it.each<[number, number, string]>([
    [1_011, 5_000, 'offset 5000 is past the end, because the query returns 1,011 rows.'],
    [1, 1, 'offset 1 is past the end, because the query returns 1 row.'],
  ])('of %i rows from offset %i is past the end', async (count, offset, notice) => {
    const { output, text } = await query(await numbersCanvas(sql), numbers(count), { offset });
    expect(output).toEqual({ columns: ['n'], notice, rows: [] });
    expect(unescapeMarkdown(text)).toContain(notice);
  });

  it.each([{ limit: 0 }, { limit: 2.5 }, { limit: -1 }, { offset: -1 }, { offset: 0.5 }])(
    'of %j is refused as input',
    async (page) => {
      const input = { canvas_id: await emptyCanvas(), sql: 'SELECT 1', ...page };
      const { error } = readFailure(await call(dataframeQueryTool, input));
      expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    },
  );
});

describe('row 10,000', () => {
  it.each<[string, number, { limit?: number; offset: number }, number[], boolean]>([
    ['is the last of a result that ends there', 10_000, { offset: 9_998 }, [9_998, 9_999], false],
    ['is the last that offset reaches', 10_001, { offset: 9_998 }, [9_998, 9_999], true],
    [
      'ends a page that would go past it',
      12_000,
      { limit: 5, offset: 9_997 },
      [9_997, 9_998, 9_999],
      true,
    ],
    ['is followed by nothing, although there is more', 12_000, { offset: 10_000 }, [], true],
    ['is followed by nothing far past it', 12_000, { offset: 500_000 }, [], true],
  ])('%s', async (_case, count, page, rows, goesOn) => {
    const { output, text } = await query(await numbersCanvas(sql), numbers(count), page);
    expect(output.rows).toEqual(rows.map((n) => ({ n })));
    expect(output).not.toHaveProperty('next_offset');
    if (!goesOn) return expect(output).not.toHaveProperty('notice');
    expect(output.notice).toBe(GOES_ON);
    expect(unescapeMarkdown(text)).toContain(GOES_ON);
  });

  it('is not named before a page gets there', async () => {
    const page = { limit: 1_000, offset: 8_999 };
    const { output } = await query(await numbersCanvas(sql), numbers(12_000), page);
    expect(output.next_offset).toBe(9_999);
    expect(output).not.toHaveProperty('notice');
  });

  it('is no limit to SQL that pages by itself, as the notice says', async () => {
    const later = `${numbers(12_000)} LIMIT 2 OFFSET 11998`;
    expect(await rowsOf(await numbersCanvas(sql), later)).toEqual([{ n: 11_998 }, { n: 11_999 }]);
  });

  it('and a limit that was cut are told in one notice', async () => {
    const page = { limit: 1_001, offset: 9_500 };
    const { output } = await query(await numbersCanvas(sql), numbers(12_000), page);
    expect(output.rows).toHaveLength(500);
    expect(output.notice).toBe(
      `limit 1001 was reduced to 1,000, the most one call returns. ${GOES_ON}`,
    );
  });
});

describe('a refusal', () => {
  const { NotFound, ValidationError } = JsonRpcErrorCode;
  type Statements = (tables: { awards: string; obligations: string }) => string[];

  /** Real SQL for every reason that real SQL reaches. */
  const REFUSED: [reason: string, code: number, Statements][] = [
    ['missing_table', NotFound, () => ['SELECT * FROM awards_zzzzzz', 'SELECT * FROM awards']],
    [
      'invalid_sql',
      ValidationError,
      ({ awards }) => [
        `SELECT city FROM ${awards}`,
        `SELECT nosuch(id) FROM ${awards}`,
        `SELECT id, SUM(obligated_amount) FROM ${awards}`,
        `SELECT FROM WHERE`,
      ],
    ],
    ['sql_parse_error', ValidationError, () => [`SELECT json_deserialize_sql('{"a": 1}')`]],
    [
      'sql_execution_error',
      ValidationError,
      ({ awards }) => [
        `SELECT CAST(title AS INTEGER) FROM ${awards}`,
        `SELECT regexp_matches(title, '(') FROM ${awards}`,
        `SELECT 9223372036854775807 + obligated_amount::BIGINT FROM ${awards}`,
      ],
    ],
    [
      'non_select_statement',
      ValidationError,
      ({ awards }) => [
        `DROP TABLE ${awards}`,
        `DELETE FROM ${awards}`,
        `UPDATE ${awards} SET obligated_amount = 0`,
        `INSERT INTO ${awards} SELECT * FROM ${awards}`,
        `ALTER TABLE ${awards} RENAME TO mine`,
        `CREATE TABLE mine AS SELECT 1 AS n`,
        `COPY ${awards} TO 'awards.csv'`,
        `ATTACH 'other.db'`,
        `SET memory_limit = '90GB'`,
        `PRAGMA show_tables`,
        `INSTALL httpfs`,
        `EXPLAIN SELECT 1`,
        `SELEC 1`,
        ' ',
      ],
    ],
    [
      'multi_statement',
      ValidationError,
      ({ awards }) => [`SELECT 1; SELECT 2`, `SELECT 1; DROP TABLE ${awards}`],
    ],
    [
      'sql_read_only',
      ValidationError,
      () => [
        `SELECT * FROM 'awards.csv'`,
        `SELECT * FROM '/etc/passwd'`,
        `SELECT * FROM 'https://example.com/awards.parquet'`,
      ],
    ],
    [
      'denied_function',
      ValidationError,
      () => [
        `SELECT * FROM read_csv('awards.csv')`,
        `SELECT * FROM read_text('/etc/passwd')`,
        `SELECT * FROM "read_json"('https://example.com')`,
        `SELECT * FROM glob('*')`,
        `SELECT current_setting('memory_limit')`,
        `SELECT * FROM query_table('awards')`,
      ],
    ],
    [
      'plan_operator_not_allowed',
      ValidationError,
      () => [
        `SELECT * FROM information_schema.tables`,
        `SELECT * FROM duckdb_settings()`,
        `SELECT * FROM sqlite_master`,
        `SHOW TABLES`,
      ],
    ],
  ];

  /** Values of the rows that no statement above holds. */
  const VALUES = [
    'Kelp forest canopies',
    'Tidal marsh sediments',
    'Northfield State University',
    'Riverbend Institute',
    'Lindqvist',
    'ABCDEFGHJKL',
    '2400001',
    '2400002',
    '1234.5',
    'BIOLOGICAL OCEANOGRAPHY',
  ];

  it.each(REFUSED)('%s is on both surfaces with what to do', async (reason, code, statements) => {
    const dataset = await stageAwards();
    const tables = { awards: dataset.awards_table, obligations: dataset.obligations_table };
    for (const statement of statements(tables)) {
      const { error, text } = await refusal(dataset.canvas_id, statement);
      expect({ code: error.code, reason: error.data.reason, statement }).toEqual({
        code,
        reason,
        statement,
      });
      const hint = error.data.recovery?.hint ?? '';
      expect(hint).toMatch(/\w+ \w+ \w+/);
      expect(text).toContain(`reason ${reason}`);
      const plain = unescapeMarkdown(text).replaceAll('`', '');
      expect(plain).toContain(hint);
      // The first line, since an engine error goes on to quote the statement.
      expect(plain).toContain(error.message.split('\n')[0]);

      // DuckDB quotes one value when it can't convert it. No other refusal repeats a row.
      if (reason !== 'sql_execution_error')
        for (const value of VALUES) expect(text + JSON.stringify(error)).not.toContain(value);
    }
    // Whatever it was, the tables are as they were.
    const { tables: left } = (await describeCanvas(dataset.canvas_id)).output;
    expect(left.map(({ name, row_count }) => [name, row_count]).toSorted()).toEqual([
      [dataset.awards_table, 2],
      [dataset.obligations_table, 3],
    ]);
  });

  it('for a failed cast names the value, so that the caller can find it', async () => {
    const { awards_table: awards, canvas_id } = await stageAwards();
    const { error, text } = await refusal(
      canvas_id,
      `SELECT CAST(title AS INTEGER) FROM ${awards} WHERE id = '2400002'`,
    );
    expect(error.message).toContain("'Tidal marsh sediments'");
    // The engine runs the SQL inside a statement of the server, which the caller never sent.
    expect(text + JSON.stringify(error)).not.toMatch(/query\(|LINE \d/);
    for (const value of VALUES.filter((value) => !value.startsWith('Tidal') && value !== '2400002'))
      expect(text).not.toContain(value);
  });

  it('denied_function_in_plan is on both surfaces with what to do', async () => {
    // The framework refuses such functions by name first, so only its own check of a plan gives
    // this reason. It runs here on a plan that hides one.
    vi.spyOn(sql.canvas.getProvider(), 'query').mockImplementation(async () => {
      assertReadOnlyQuery({
        planJson: [{ children: [], extra_info: { Function: 'READ_CSV' }, name: 'SEQ_SCAN' }],
        statementCount: 1,
        statementType: 'SELECT',
      });
      throw new Error('The plan was allowed.');
    });
    const { error, text } = await refusal(await emptyCanvas(), 'SELECT * FROM hidden');
    expect(error).toMatchObject({
      code: ValidationError,
      data: { reason: 'denied_function_in_plan', recovery: { hint: expect.any(String) } },
    });
    expect(text).toContain(error.data.recovery?.hint);
    expect(text).toContain('reason denied_function_in_plan');
  });

  it('distinguishes a canvas memory error from a column limit on both surfaces', async () => {
    const canvasId = await emptyCanvas();
    vi.spyOn(sql.canvas.getProvider(), 'query').mockRejectedValueOnce(
      databaseError('Out of Memory Error', { reason: 'query_out_of_memory' }),
    );
    const { error, text } = await refusal(canvasId, 'SELECT 1');
    const hint =
      'Filter rows before aggregating or joining, or select fewer columns. Concurrent queries share canvas memory, so a small query may succeed on retry.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.DatabaseError,
      data: { reason: 'query_out_of_memory', recovery: { hint } },
    });
    expect(text).toContain(hint);
  });

  it('is declared for every reason, with the recovery of the design', () => {
    const FIX = 'Call nsf_dataframe_describe for column names and types, then correct the SQL.';
    const SELECT_ONLY = 'Send one SELECT that reads only the tables nsf_dataframe_describe lists.';
    const declared = dataframeQueryTool.errors?.map(({ code, reason, recovery }) => [
      reason,
      code,
      recovery,
    ]);
    expect(declared).toEqual([
      [
        'canvas_not_found',
        NotFound,
        'Call nsf_analyze_funding to stage awards, then use the canvas_id it returns.',
      ],
      [
        'missing_table',
        NotFound,
        'Call nsf_dataframe_describe with this canvas_id to see its tables.',
      ],
      ['invalid_sql', ValidationError, FIX],
      ['sql_parse_error', ValidationError, FIX],
      ['sql_execution_error', ValidationError, FIX],
      [
        'cancelled',
        JsonRpcErrorCode.Timeout,
        'Filter or aggregate before joining so the query reads fewer rows, then run it again.',
      ],
      [
        'sql_busy',
        JsonRpcErrorCode.ServiceUnavailable,
        'Wait a few seconds, then send the same query again.',
      ],
      [
        'result_too_large',
        ValidationError,
        'Select at most 500 columns, then run the query again.',
      ],
      [
        'query_out_of_memory',
        JsonRpcErrorCode.DatabaseError,
        'Filter rows before aggregating or joining, or select fewer columns. Concurrent queries share canvas memory, so a small query may succeed on retry.',
      ],
      ['non_select_statement', ValidationError, SELECT_ONLY],
      ['multi_statement', ValidationError, SELECT_ONLY],
      ['sql_read_only', ValidationError, SELECT_ONLY],
      [
        'denied_function',
        ValidationError,
        'Leave out the function the message names. To list years, use FROM range(2015, 2026) AS years(year); write other values out, as in unnest([2023, 2024, 2025]).',
      ],
      ['denied_function_in_plan', ValidationError, SELECT_ONLY],
      ['plan_operator_not_allowed', ValidationError, SELECT_ONLY],
      [
        'limit_too_large',
        ValidationError,
        'Call again with limit at or below the maximum in the message, then page with next_offset.',
      ],
    ]);
  });
});

describe('a canvas', () => {
  async function expectNotFound(canvasId: string, context?: CallContext) {
    const input = { canvas_id: canvasId, sql: 'SELECT 1' };
    const { error, text } = readFailure(await call(dataframeQueryTool, input, context));
    const recovery = 'Call nsf_analyze_funding to stage awards, then use the canvas_id it returns.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'canvas_not_found', recovery: { hint: recovery } },
      message: 'This canvas is unknown or has expired.',
    });
    expect(text).toContain(error.message);
    expect(text).toContain(recovery);
  }

  it('that nobody made is not found', async () => {
    await expectNotFound('AbCdEfGh-_');
  });

  it('of another tenant is not found', async () => {
    const canvasId = await emptyCanvas();
    await expectNotFound(canvasId, { tenantId: 'other-lab' });
    expect(await rowsOf(canvasId, 'SELECT 1 AS n')).toEqual([{ n: 1 }]);
  });

  it('is not found a day after its last query', async () => {
    const canvasId = await emptyCanvas();
    const HOUR = 3_600_000;
    vi.setSystemTime(Date.now() + 23 * HOUR);
    await rowsOf(canvasId, 'SELECT 1');
    vi.setSystemTime(Date.now() + 23 * HOUR);
    await rowsOf(canvasId, 'SELECT 1');
    vi.setSystemTime(Date.now() + 24 * HOUR);
    await expectNotFound(canvasId);
  });

  it('has tables that no other canvas sees', async () => {
    const { awards_table: awards } = await stageAwards();
    const { error } = await refusal(await emptyCanvas(), `SELECT * FROM ${awards}`);
    expect(error.data.reason).toBe('missing_table');
  });
});

describe('a query without end', () => {
  /** Two trillion rows. */
  const ENDLESS =
    'SELECT COUNT(*) AS n FROM numbers a, numbers b, numbers c WHERE (a.n + b.n) % 7 = c.n % 5';

  /** Puts the time limit of the next query into the hands of the test. */
  function holdTimeLimit() {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    const end = () => limit.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    return { end, timeout };
  }

  /** Starts it, and comes back once the canvas has it and it has not ended. */
  async function start(canvasId: string, context?: CallContext) {
    const running = vi.spyOn(sql.canvas.getProvider(), 'query');
    const result = startCall(dataframeQueryTool, { canvas_id: canvasId, sql: ENDLESS }, context);
    // The canvas parses it, then describes it, then runs it.
    while (running.mock.calls.length < 3) await turn();
    for (let turns = 0; turns < 50; turns += 1) await turn();
    expect(running.mock.settledResults[2]?.type).toBe('incomplete');
    /** What the engine made of it, which comes after the answer to the caller. */
    const engine = running.mock.results[2]?.value;
    return { engine, result };
  }

  it('is stopped after 30 seconds, and the canvas goes on', async () => {
    const canvasId = await numbersCanvas(sql);
    const { end, timeout } = holdTimeLimit();
    const { engine, result } = await start(canvasId);
    end();
    const { error, text } = readFailure(await untilSettled(result));
    await expect(engine).rejects.toMatchObject({ data: { reason: 'cancelled' } });
    expect(timeout.mock.calls).toEqual([[30_000]]);
    const recovery =
      'Filter or aggregate before joining so the query reads fewer rows, then run it again.';
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'cancelled', recovery: { hint: recovery }, retryable: false },
      message: 'The query was still running after 30 seconds, so it was stopped.',
    });
    expect(text).toContain(error.message);
    expect(text).toContain(recovery);
    vi.restoreAllMocks();
    expect(await rowsOf(canvasId, 'SELECT 1 AS n')).toEqual([{ n: 1 }]);
  });

  it('is stopped when its caller leaves, which is no timeout', async () => {
    const canvasId = await numbersCanvas(sql);
    const leaving = new AbortController();
    const { engine, result } = await start(canvasId, { signal: leaving.signal });
    leaving.abort();
    const { error } = readFailure(await untilSettled(result));
    await expect(engine).rejects.toMatchObject({ data: { reason: 'cancelled' } });
    expect(error.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(error.message).not.toContain('30 seconds');
    expect(await rowsOf(canvasId, 'SELECT 1 AS n')).toEqual([{ n: 1 }]);
  });
});

describe('contract', () => {
  let canvasId = '';
  beforeEach(async () => {
    canvasId = await emptyCanvas();
  });
  /** The suite takes its inputs before a canvas exists, so its handler gets the real one. */
  const definition: typeof dataframeQueryTool = {
    ...dataframeQueryTool,
    handler: (input, ctx) =>
      dataframeQueryTool.handler(
        input.canvas_id === 'AbCdEfGh-_' ? input : { ...input, canvas_id: canvasId },
        ctx,
      ),
  };
  toolContractSuite(definition, {
    errors: [
      {
        code: JsonRpcErrorCode.NotFound,
        input: { canvas_id: 'AbCdEfGh-_', sql: 'SELECT 1' },
        name: 'reports a canvas that is gone',
        reason: 'canvas_not_found',
      },
      {
        code: JsonRpcErrorCode.ValidationError,
        input: { canvas_id: '0123456789', sql: 'DROP TABLE awards' },
        name: 'refuses a statement that writes',
        reason: 'non_select_statement',
      },
    ],
    success: [
      {
        expected: { columns: ['n'], rows: [{ n: 1 }] },
        input: { canvas_id: '0123456789', sql: 'SELECT 1 AS n' },
        name: 'returns a row without a notice',
      },
      {
        expected: { rows: [] },
        input: { canvas_id: '0123456789', sql: 'SELECT 1 AS n WHERE FALSE' },
        name: 'returns no rows with a notice',
      },
    ],
  });
});
