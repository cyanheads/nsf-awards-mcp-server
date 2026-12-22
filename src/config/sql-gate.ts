/**
 * @fileoverview Decides once whether SQL tables are on: only when `CANVAS_PROVIDER_TYPE` is `duckdb`
 * and DuckDB, an optional dependency, loads. The framework would first load it for the first table,
 * long after the tools that need it were registered.
 * @module config/sql-gate
 */

import { usesDuckdb } from './server-config.js';

interface SqlGate {
  /** What loading DuckDB failed with. */
  loadError?: unknown;
  /** Why SQL is off, worded to follow `because`. Absent when it is on. */
  offBecause?: string;
}

async function checkSql(): Promise<SqlGate> {
  if (!usesDuckdb()) return { offBecause: 'CANVAS_PROVIDER_TYPE is not duckdb' };
  try {
    await import('@duckdb/node-api');
    return {};
  } catch (loadError) {
    return { loadError, offBecause: 'DuckDB could not be loaded' };
  }
}

/** Settled before any module that imports it runs, so tool definitions can depend on it. */
export const sqlGate = await checkSql();
