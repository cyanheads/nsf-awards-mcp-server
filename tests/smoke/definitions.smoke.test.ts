/**
 * @fileoverview Smoke coverage for every definition the server ships.
 * @module tests/smoke/definitions.smoke.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it } from 'vitest';
import { echoTool } from '@/mcp-server/tools/definitions/echo.tool.js';

describe('definition smoke test', () => {
  it('executes the shipped tool definitions', async () => {
    const ctx = createMockContext({ errors: echoTool.errors });
    const result = await echoTool.handler(echoTool.input.parse({ message: 'smoke' }), ctx);
    expect(result).toEqual({ message: 'smoke' });
  });
});
