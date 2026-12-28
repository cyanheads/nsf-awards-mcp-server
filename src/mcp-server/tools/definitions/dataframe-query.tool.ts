/**
 * @fileoverview Runs one read-only SELECT over the SQL tables on a canvas.
 * @module mcp-server/tools/definitions/dataframe-query.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { config } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdown } from '@cyanheads/mcp-ts-core/utils';
import { getCohortTables } from '@/services/cohort/cohort-tables.js';
import { clampLimit, limitInput, offsetInput } from '../clamp-limit.js';
import { field, renderNotice } from '../render-award.js';
import { renderTable } from '../render-table.js';
import { sqlOnly } from '../sql-only.js';

const NAME = 'nsf_dataframe_query';
const LIMIT_CAP = 1_000;
const SQL_CAP = 20_000;

const FIX_THE_SQL = 'Call nsf_dataframe_describe for column names and types, then correct the SQL.';
const SELECT_ONLY = 'Send one SELECT that reads only the tables nsf_dataframe_describe lists.';

export const dataframeQueryTool = sqlOnly(
  tool(NAME, {
    title: 'Query funding tables with SQL',
    description:
      'Run one read-only SQL SELECT (DuckDB dialect) over tables staged by nsf_analyze_funding. Call nsf_dataframe_describe first for table and column names. Add ORDER BY when paging, because without it row order can change between calls. Sum obligated_amount from an awards table, or amount from an obligations table; summing obligated_amount after joining the two counts an award once per year.',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    input: z.object({
      canvas_id: CanvasIdSchema.describe('Canvas that holds the tables.'),
      sql: z
        .string()
        .min(1)
        .max(
          SQL_CAP,
          `Expected at most ${SQL_CAP.toLocaleString('en-US')} characters. Join a staged table instead of listing its values.`,
        )
        .describe(
          'One SELECT statement. Example: SELECT awardee, SUM(obligated_amount) AS total FROM awards_k3f9x2 GROUP BY awardee ORDER BY total DESC.',
        ),
      offset: offsetInput('Result rows to skip. Use next_offset with the same sql.'),
      limit: limitInput(
        25,
        'Rows to return. Default 25; a larger value returns at most 1,000 and says so.',
      ),
    }),
    output: z.object({
      columns: z
        .array(z.string())
        .describe('Column names in order. A repeated name gets a number, as in id:1.'),
      rows: z
        .array(z.looseObject({}).describe('One row, by column name.'))
        .describe(
          'Rows from offset on. BIGINT values such as COUNT(*), and DECIMAL values, are strings; dates are YYYY-MM-DD.',
        ),
      next_offset: z.number().optional().describe('offset for the next rows. Absent at the end.'),
    }),
    enrichment: {
      notice: z.string().optional().describe('What to know about this result, or to try next.'),
    },
    enrichmentTrailer: { notice: { render: renderNotice } },
    errors: [
      {
        reason: 'canvas_not_found',
        code: JsonRpcErrorCode.NotFound,
        when: 'The canvas is unknown or expired.',
        recovery: 'Call nsf_analyze_funding to stage awards, then use the canvas_id it returns.',
      },
      {
        reason: 'missing_table',
        code: JsonRpcErrorCode.NotFound,
        thrownBy: 'service',
        when: 'A named table is not on the canvas.',
        recovery: 'Call nsf_dataframe_describe with this canvas_id to see its tables.',
      },
      {
        reason: 'invalid_sql',
        code: JsonRpcErrorCode.ValidationError,
        thrownBy: 'service',
        when: 'The SELECT does not parse or names an unknown column or function.',
        recovery: FIX_THE_SQL,
      },
      {
        reason: 'sql_parse_error',
        code: JsonRpcErrorCode.ValidationError,
        thrownBy: 'service',
        when: 'The SELECT does not parse.',
        recovery: FIX_THE_SQL,
      },
      {
        reason: 'sql_execution_error',
        code: JsonRpcErrorCode.ValidationError,
        thrownBy: 'service',
        when: 'The SELECT failed on a value in the tables.',
        recovery: FIX_THE_SQL,
      },
      {
        reason: 'cancelled',
        code: JsonRpcErrorCode.Timeout,
        retryable: false,
        when: 'The query was still running after 30 seconds.',
        recovery:
          'Filter or aggregate before joining so the query reads fewer rows, then run it again.',
      },
      {
        reason: 'sql_busy',
        code: JsonRpcErrorCode.ServiceUnavailable,
        retryable: true,
        when: 'Two other queries ran and this one got no turn within 20 seconds, or too many were waiting already.',
        recovery: 'Wait a few seconds, then send the same query again.',
      },
      {
        reason: 'result_too_large',
        code: JsonRpcErrorCode.ValidationError,
        when: 'The SELECT returns over 500 columns.',
        recovery: 'Select at most 500 columns, then run the query again.',
      },
      {
        reason: 'query_out_of_memory',
        code: JsonRpcErrorCode.DatabaseError,
        thrownBy: 'service',
        when: 'DuckDB ran out of canvas memory while checking or running the query.',
        recovery:
          'Filter rows before aggregating or joining, or select fewer columns. Concurrent queries share canvas memory, so a small query may succeed on retry.',
      },
      {
        reason: 'non_select_statement',
        code: JsonRpcErrorCode.ValidationError,
        thrownBy: 'service',
        when: 'The statement is not a SELECT.',
        recovery: SELECT_ONLY,
      },
      {
        reason: 'multi_statement',
        code: JsonRpcErrorCode.ValidationError,
        thrownBy: 'service',
        when: 'sql holds more than one statement.',
        recovery: SELECT_ONLY,
      },
      {
        reason: 'sql_read_only',
        code: JsonRpcErrorCode.ValidationError,
        thrownBy: 'service',
        when: 'The SELECT reads a file.',
        recovery: SELECT_ONLY,
      },
      {
        reason: 'denied_function',
        code: JsonRpcErrorCode.ValidationError,
        when: 'The SELECT calls a function that reads files, the network, or engine settings, runs SQL held in a string, waits, or makes long values or many rows from a count.',
        recovery:
          'Leave out the function the message names. To list years, use FROM range(2015, 2026) AS years(year); write other values out, as in unnest([2023, 2024, 2025]).',
      },
      {
        reason: 'denied_function_in_plan',
        code: JsonRpcErrorCode.ValidationError,
        thrownBy: 'service',
        when: 'The SELECT calls such a function by another name.',
        recovery: SELECT_ONLY,
      },
      {
        reason: 'plan_operator_not_allowed',
        code: JsonRpcErrorCode.ValidationError,
        thrownBy: 'service',
        when: 'The SELECT reads something other than the staged tables.',
        recovery: SELECT_ONLY,
      },
      {
        reason: 'limit_too_large',
        code: JsonRpcErrorCode.ValidationError,
        when: 'limit is over the cap and NSF_CLAMP_LIMITS is false.',
        recovery:
          'Call again with limit at or below the maximum in the message, then page with next_offset.',
      },
    ],

    async handler({ canvas_id: canvasId, limit, offset, sql }, ctx) {
      const clamp = clampLimit({ cap: LIMIT_CAP, control: 'limit', tool: NAME, value: limit }, ctx);
      if (!clamp.ok) throw ctx.fail('limit_too_large', clamp.message);
      const tables = getCohortTables();
      const canvas = await tables.find(canvasId, ctx);
      if (!canvas) throw ctx.fail('canvas_not_found', 'This canvas is unknown or has expired.');

      const most = config.canvas.defaultRowLimit;
      const start = Math.min(offset, most);
      const end = Math.min(offset + clamp.limit, most);
      const page = await tables.callerSql.read(
        canvas,
        { size: end - start, sql, start },
        ctx.signal,
      );
      if (!page.ok) throw ctx.fail(page.reason, page.message);

      const columns = rowKeysOf(page.columns);
      if (!columns)
        throw ctx.fail('invalid_sql', 'Two result columns share a name, or one cannot be used.', {
          recovery: { hint: 'Give every column of the SELECT its own name with AS.' },
        });

      const { hasMore, rowCount } = page;
      const isAtMost = end === most;
      const isEmpty = page.rows.length === 0 && !hasMore;
      const notice = [
        clamp.notice,
        isEmpty &&
          !rowCount &&
          'The query ran and returned no rows. Check filter values with SELECT DISTINCT.',
        rowCount &&
          `offset ${offset} is past the end, because the query returns ${count(rowCount)} ${rowCount === 1 ? 'row' : 'rows'}.`,
        hasMore &&
          isAtMost &&
          `The result goes on, but offset reaches only its first ${count(most)} rows. For later ones, put LIMIT and OFFSET in the SQL and leave offset at 0.`,
      ]
        .filter(Boolean)
        .join(' ');
      if (notice) ctx.enrich({ notice });

      return {
        columns,
        rows: page.rows.map((row) =>
          Object.fromEntries(columns.map((column, index) => [column, row[index]])),
        ),
        next_offset: hasMore && !isAtMost ? end : undefined,
      };
    },

    format: ({ columns, next_offset, rows }) => {
      const parts = [renderRows(columns, rows), field('Next offset', next_offset?.toString())];
      return [{ type: 'text', text: parts.filter(Boolean).join('\n\n') }];
    },
  }),
);

/**
 * The keys of the values of a row: a name that repeats gets a number. Undefined when two values
 * would share a key, or one would have none.
 */
function rowKeysOf(names: string[]): string[] | undefined {
  const seen = new Map<string, number>();
  const keys = names.map((name) => {
    const repeats = seen.get(name) ?? 0;
    seen.set(name, repeats + 1);
    return repeats === 0 ? name : `${name}:${repeats}`;
  });
  const isUsable = new Set(keys).size === keys.length && !keys.includes('__proto__');
  return isUsable ? keys : undefined;
}

const count = (value: number) => value.toLocaleString('en-US');

/** A table, or JSON when a line break in a value or a name would break one apart. */
function renderRows(columns: string[], rows: Record<string, unknown>[]): string {
  const cells = rows.map((row) => columns.map((column) => toText(row[column])));
  if ([columns, ...cells].flat().some((text) => /[\r\n]/.test(text))) {
    const lines = rows.map((row) => JSON.stringify(row)).join(',\n');
    const json = `{"columns":${JSON.stringify(columns)},"rows":[\n${lines}\n]}`;
    return markdown().codeBlock(json, 'json').build().trim();
  }
  const [header = [], ...body] = [columns, ...cells].map((line) => line.map(escapeMarkdownInline));
  return renderTable(header, body);
}

/** A string as it is; a number, `null`, a list, or a struct as JSON. */
function toText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value ?? null);
}
