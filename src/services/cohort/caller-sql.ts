/**
 * @fileoverview Runs the SQL a caller sends, within what one call may take of a server that others
 * share: no function that makes much out of little, no page too large to answer with, and two
 * statements at a time.
 * @module services/cohort/caller-sql
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { CanvasInstance } from '@cyanheads/mcp-ts-core/canvas';
import { config } from '@cyanheads/mcp-ts-core/config';
import { McpError } from '@cyanheads/mcp-ts-core/errors';

/**
 * Largest page, by the names and values in it as text. 1,000 awards with every column take about
 * 1.3 MB when all their titles are long.
 */
const MOST_BYTES = 4_000_000;
/** Ten awards tables side by side have 260. DuckDB takes seconds to plan a page of 1,000. */
const MOST_COLUMNS = 500;

/**
 * Statements that run at once. Each holds one of Node's four worker threads, which the staging of
 * tables and every DNS lookup need too.
 */
const MOST_RUNNING = 2;
const MOST_WAITING = 8;
/** Longest wait for a turn. */
const WAIT_MS = 20_000;
/** Longest a statement may run once it has its turn. The two together are what an analysis may take. */
const QUERY_MS = 30_000;

// --- Functions -----------------------------------------------------------------------------------

/**
 * Functions no statement may call. DuckDB works out a call on constants while it prepares a
 * statement, which nothing can stop, so these are refused before that.
 *
 * Taken from what `duckdb_functions()` lists in DuckDB 2.0.1, by calling each with a large count.
 */
const REFUSED = new Set([
  // A long value or many rows from a small count.
  'array_resize',
  'bitstring',
  'bitstring_agg',
  'histogram_values',
  'json_pretty',
  'list_resize',
  'lpad',
  'repeat',
  'repeat_row',
  'rpad',
  // A value that can double with every member of a list.
  'array_reduce',
  'list_reduce',
  'reduce',
  // A wait.
  'pg_sleep',
  'sleep_ms',
  // SQL, or the name of a function, held in a string.
  'aggregate',
  'array_aggr',
  'array_aggregate',
  'json_execute_serialized_sql',
  'json_serialize_plan',
  'list_aggr',
  'list_aggregate',
  'query',
]);

/** Refused in place of a table, where it makes as many rows as it is told. It is also an aggregate. */
const REFUSED_AS_TABLE = 'histogram';

/**
 * Allowed only in place of a table, as in `FROM range(2015, 2026) AS years(year)`. There DuckDB makes
 * the rows a batch at a time while the statement runs, where the time limit reaches. In an
 * expression it makes the whole list at once, and already while it prepares the statement.
 */
const SERIES = new Set(['generate_series', 'range']);

/** Functions whose pattern can ask for any width. */
const PATTERNED = new Set(['format', 'printf']);
/** A width of five digits, or one taken from an argument, as `%*d` and `{:{}}` do. */
const WIDE_PATTERN = /\d{5}|\*|\{[^}]*\{/;

const WrittenPatternSchema = z.object({
  arguments: z.tuple(
    [
      z.object({
        expression: z.object({
          literal: z.object({ kind: z.literal('STRING'), text: z.string() }),
        }),
      }),
    ],
    z.unknown(),
  ),
});

/** Why a statement may not run, by the first call in it that is refused. */
function refusedCall(tree: unknown): string | undefined {
  const left = [tree];
  while (left.length > 0) {
    const node = left.pop();
    if (typeof node !== 'object' || node === null) continue;
    const { function: table, function_name: called } = node as Record<string, unknown>;
    if (typeof called === 'string') {
      const name = called.toLowerCase();
      if (REFUSED.has(name)) return notAvailable(name);
      if (SERIES.has(name))
        return `The function ${name} works only in place of a table, as in FROM range(2015, 2026) AS years(year).`;
      if (PATTERNED.has(name)) {
        const pattern = WrittenPatternSchema.safeParse(node).data?.arguments[0].expression.literal;
        if (!pattern || WIDE_PATTERN.test(pattern.text))
          return `The function ${name} takes only a pattern written out as one string, with no width over 9,999 or from an argument.`;
      }
    }
    if (typeof table === 'object' && table !== null && 'function_name' in table) {
      const name = String(table.function_name).toLowerCase();
      if (name === REFUSED_AS_TABLE) return notAvailable(name);
      if (SERIES.has(name)) {
        // Its arguments are expressions, so they are still checked.
        left.push({ ...node, function: { ...table, function_name: undefined } });
        continue;
      }
    }
    for (const child of Object.values(node)) left.push(child);
  }
  return;
}

const notAvailable = (name: string) => `The function ${name} is not available here.`;

// --- Statements ----------------------------------------------------------------------------------

/** One page of what a SELECT returns. */
interface PageRequest {
  /** Rows on the page. With 0, only whether there is a row at `start`. */
  size: number;
  sql: string;
  /** Rows before it. */
  start: number;
}

interface Page {
  /** Names of the columns as the SELECT gives them, so one can repeat. */
  columns: string[];
  hasMore: boolean;
  ok: true;
  /** How many rows there are. Known only when the page is past the last one. */
  rowCount?: number;
  /** The values of each row, in the order of `columns`. */
  rows: unknown[][];
}

/** Why a statement gave no page, for the tool to throw. */
interface Refusal {
  message: string;
  ok: false;
  reason: 'cancelled' | 'denied_function' | 'result_too_large' | 'sql_busy';
}

const refuse = (reason: Refusal['reason'], message: string): Refusal => ({
  message,
  ok: false,
  reason,
});

/** What `json_serialize_sql` makes of a text: its statements, or none when one is not a SELECT. */
const ParsedSchema = z.object({ statements: z.array(z.unknown()).default([]) });

const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

/**
 * A page and, with each row, the bytes up to its end. Once they pass the most a page may hold,
 * every value is NULL, so what is too large never leaves the engine. The caller's SQL goes in as a
 * string, which it can't break out of, and its columns get names that can't clash.
 */
function pageSql({ size, sql, start }: PageRequest, columns: string[]): string {
  const names = columns.map((_, index) => `c${index}`);
  const namesBytes = columns.reduce((sum, name) => sum + Buffer.byteLength(name), 0);
  const valuesBytes = `coalesce(list_sum([${names.map((name) => `strlen(${name}::VARCHAR)`)}]), 0)`;
  return `
    SELECT ${names.map((name) => `CASE WHEN bytes <= ${MOST_BYTES} THEN ${name} END AS ${name}`)}, bytes
    FROM (
      SELECT *, sum(${namesBytes} + ${valuesBytes}) OVER (ROWS UNBOUNDED PRECEDING) AS bytes
      FROM (SELECT * FROM query(${quoted(sql)}) AS q(${names}) LIMIT ${size + 1} OFFSET ${start})
    )`;
}

async function readPage(
  canvas: CanvasInstance,
  request: PageRequest,
  signal: AbortSignal,
): Promise<Page | Refusal> {
  const { size, sql, start } = request;
  const mostRows = config.canvas.defaultRowLimit;

  // Only parses, so the calls in it are known before any of them can run.
  const parsed = await canvas.query(`SELECT json_serialize_sql(${quoted(sql)}) AS tree`, {
    signal,
  });
  const tree = ParsedSchema.parse(JSON.parse(String(parsed.rows[0]?.tree)));
  if (tree.statements.length !== 1) {
    // Anything but one SELECT. The canvas refuses it before it prepares it, and says why.
    await canvas.query(sql, { rowLimit: 1, signal });
    throw new Error('The canvas ran a statement that does not parse as one SELECT.');
  }
  const refused = refusedCall(tree);
  if (refused !== undefined) return refuse('denied_function', refused);

  const described = await canvas.query(`DESCRIBE ${sql}`, {
    rowLimit: Math.min(MOST_COLUMNS, mostRows),
    signal,
  });
  if (described.truncated)
    return refuse(
      'result_too_large',
      `This SELECT returns more than ${count(MOST_COLUMNS)} columns, the most one call returns.`,
    );
  const columns = described.rows.map(({ column_name }) => String(column_name));

  const result = await inOwnWords(
    canvas.query(pageSql(request, columns), { rowLimit: Math.min(size + 1, mostRows), signal }),
  );
  // One row more than the page has tells whether there are others.
  const hasMore = result.rowCount > size || result.truncated === true;
  const rows = result.rows.slice(0, size);
  const bytes = Number(rows.at(-1)?.bytes ?? 0);
  if (bytes > MOST_BYTES)
    return refuse(
      'result_too_large',
      `${rows.length === 1 ? 'This row holds' : `These ${count(rows.length)} rows hold`} ${megabytes(bytes)} MB, and one call returns at most ${megabytes(MOST_BYTES)} MB.`,
    );

  const page: Page = {
    columns,
    hasMore,
    ok: true,
    rows: rows.map((row) => columns.map((_, index) => row[`c${index}`])),
  };
  if (start === 0 || hasMore || rows.length > 0) return page;
  const counted = await inOwnWords(
    canvas.query(`SELECT count(*) AS n FROM (SELECT 1 FROM query(${quoted(sql)}) LIMIT ${start})`, {
      signal,
    }),
  );
  return { ...page, rowCount: Number(counted.rows[0]?.n) };
}

/**
 * Cuts the line of SQL that DuckDB quotes under an error, because it is the line of the statement
 * around the caller's.
 */
async function inOwnWords<T>(running: Promise<T>): Promise<T> {
  try {
    return await running;
  } catch (error) {
    if (!(error instanceof McpError)) throw error;
    const [message = ''] = error.message.split('\n\nLINE ');
    const { binderMessage: _quoted, ...data } = error.data ?? {};
    throw new McpError(error.code, message, data, { cause: error });
  }
}

const count = (value: number) => value.toLocaleString('en-US');
const megabytes = (bytes: number) =>
  (bytes / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 1 });

// --- Turns ---------------------------------------------------------------------------------------

/** Lets {@link MOST_RUNNING} go at once and {@link MOST_WAITING} wait, first come, first served. */
class Turns {
  private free = MOST_RUNNING;
  private readonly waiting: (() => void)[] = [];

  /** Whether a turn came. It didn't when too many wait, the wait got too long, or `signal` aborted. */
  async take(signal: AbortSignal): Promise<boolean> {
    if (this.free > 0) {
      this.free -= 1;
      return true;
    }
    if (this.waiting.length === MOST_WAITING) return false;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    const go = () => resolve(true);
    const giveUp = () => {
      const place = this.waiting.indexOf(go);
      if (place === -1) return;
      this.waiting.splice(place, 1);
      resolve(false);
    };
    const late = AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]);
    this.waiting.push(go);
    late.addEventListener('abort', giveUp);
    try {
      return await promise;
    } finally {
      late.removeEventListener('abort', giveUp);
    }
  }

  /** Hands a turn on. */
  give(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.free += 1;
  }
}

/** Runs the statements of every caller, on any canvas. */
export class CallerSql {
  private readonly turns = new Turns();

  /**
   * Reads one page of a SELECT.
   *
   * DuckDB heeds an interrupt only between steps, so a statement can outlast its time. The caller
   * gets an answer when the time is up, and the turn stays taken until the engine is done, so that
   * statements nobody can stop never hold more threads than there are turns.
   * @throws the framework's `McpError` for SQL it refuses or that fails, and the reason of `signal`
   * once that aborts.
   */
  async read(
    canvas: CanvasInstance,
    request: PageRequest,
    signal: AbortSignal,
  ): Promise<Page | Refusal> {
    signal.throwIfAborted();
    const hasTurn = await this.turns.take(signal);
    if (!hasTurn) {
      signal.throwIfAborted();
      return refuse('sql_busy', 'This server is running as many queries as it can.');
    }

    const timeUp = AbortSignal.timeout(QUERY_MS);
    const stop = AbortSignal.any([signal, timeUp]);
    const { promise: stopped, reject } = Promise.withResolvers<never>();
    stop.addEventListener('abort', () => reject(stop.reason), { once: true });
    const reading = readPage(canvas, request, stop).finally(() => this.turns.give());
    try {
      return await Promise.race([reading, stopped]);
    } catch (error) {
      signal.throwIfAborted();
      if (!timeUp.aborted) throw error;
      return refuse(
        'cancelled',
        `The query was still running after ${QUERY_MS / 1_000} seconds, so it was stopped.`,
      );
    }
  }
}
