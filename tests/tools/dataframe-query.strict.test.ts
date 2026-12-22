/**
 * @fileoverview Tests for `nsf_dataframe_query` where `NSF_CLAMP_LIMITS=false`. The setting is read
 * once per process, so these tests have a file of their own.
 * @module tests/tools/dataframe-query.strict.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { call, query, readFailure, useSqlTables } from '../helpers/sql-tables.js';

const sql = useSqlTables();
beforeAll(() => {
  vi.stubEnv('NSF_CLAMP_LIMITS', 'false');
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const newCanvas = async () => (await sql.canvas.acquire(undefined, createMockContext())).canvasId;
const ROWS = 'SELECT range::INTEGER AS n FROM range(1200) ORDER BY n';

it('a limit over 1,000 is refused on both surfaces, and nothing runs', async () => {
  const canvasId = await newCanvas();
  const running = vi.spyOn(sql.canvas.getProvider(), 'query');
  const result = await call(dataframeQueryTool, { canvas_id: canvasId, limit: 1_001, sql: ROWS });
  const { error, text } = readFailure(result);
  const recovery =
    'Call again with limit at or below the maximum in the message, then page with next_offset.';
  expect(error).toMatchObject({
    code: JsonRpcErrorCode.ValidationError,
    data: { reason: 'limit_too_large', recovery: { hint: recovery } },
    message: 'limit 1001 is over the maximum of 1,000.',
  });
  expect(text).toContain(error.message);
  expect(text).toContain(recovery);
  expect(running).not.toHaveBeenCalled();
});

it('a limit of 1,000 is served', async () => {
  const { output } = await query(await newCanvas(), ROWS, { limit: 1_000 });
  expect(output.rows).toHaveLength(1_000);
  expect(output.next_offset).toBe(1_000);
  expect(output).not.toHaveProperty('notice');
});
