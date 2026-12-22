/**
 * @fileoverview Tests for `nsf_search_awards` where `NSF_CLAMP_LIMITS=false`. The setting is read
 * once per process, so these tests have a file of their own.
 * @module tests/tools/search-awards.strict.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { nsfHolds } from '../helpers/award-matches.js';
import { AWARDS, succeed, useFakeNsf } from '../helpers/fake-nsf.js';
import { queriesTo } from '../helpers/sent-queries.js';
import { textOf } from '../helpers/tool-results.js';

const nsf = useFakeNsf();
beforeAll(() => {
  vi.stubEnv('NSF_CLAMP_LIMITS', 'false');
});
afterAll(() => {
  vi.unstubAllEnvs();
});

it('a limit over 250 is refused before any request, on both surfaces', async () => {
  const recovery =
    'Call again with limit at or below the maximum in the message, then page with next_offset.';
  const result = await succeed(() => runToolContract(searchAwardsTool, { limit: 251 }));
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'limit_too_large', recovery: { hint: recovery } },
        message: expect.stringMatching(/\blimit\b.*\b250\b/),
      },
    },
  });
  expect(textOf(result)).toMatch(/\blimit\b.*\b250\b/);
  expect(textOf(result)).toContain(recovery);
  expect(nsf.requests).toHaveLength(0);
});

it('a limit of 250 is served', async () => {
  nsfHolds(nsf, 300);
  const result = await succeed(() => runToolContract(searchAwardsTool, { limit: 250 }));
  expect(result.isError).toBeFalsy();
  expect(result.structuredContent).toMatchObject({ awards: { length: 250 }, next_offset: 250 });
  expect(queriesTo(nsf, AWARDS)[0]?.rpp).toBe('250');
});
