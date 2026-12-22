/**
 * @fileoverview Runs `nsf_list_reference` once from input to rendered text.
 * @module tests/smoke/list-reference.smoke.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { textOf } from '../helpers/tool-results.js';

it('nsf_list_reference explains a topic', async () => {
  const result = await runToolContract(listReferenceTool, {
    contains: 'geosciences',
    topic: 'assistance_listings',
  });
  expect(result.structuredContent).toMatchObject({
    entries: [{ name: 'Geosciences', value: '47.050' }],
    topic: 'assistance_listings',
  });
  expect(textOf(result)).toContain('Geosciences');
});
