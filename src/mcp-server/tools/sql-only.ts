/**
 * @fileoverview Keeps the dataframe tools out of `tools/list` where they could only fail.
 * @module mcp-server/tools/sql-only
 */

import { disabledTool } from '@cyanheads/mcp-ts-core';
import { sqlGate } from '@/config/sql-gate.js';

/** `definition` as it is when SQL tables are on, and disabled when they are off. */
export function sqlOnly<T extends Parameters<typeof disabledTool>[0]>(definition: T): T {
  if (sqlGate.offBecause === undefined) return definition;
  return disabledTool(definition, {
    hint: 'CANVAS_PROVIDER_TYPE=duckdb',
    reason: `SQL tables are off because ${sqlGate.offBecause}.`,
  });
}
