/**
 * @fileoverview Tests for `nsf_analyze_funding` where `NSF_CLAMP_LIMITS=false`. The setting is read
 * once per process, so these tests have a file of their own.
 * @module tests/tools/analyze-funding.strict.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { analysisFailure, analyze, nsfSends, rawAwards } from '../helpers/analysis.js';
import { useFakeNsf } from '../helpers/fake-nsf.js';

const nsf = useFakeNsf();
beforeAll(() => {
  vi.stubEnv('NSF_CLAMP_LIMITS', 'false');
});
afterAll(() => {
  vi.unstubAllEnvs();
});

it('a top over 500 is refused before any request, on both surfaces', async () => {
  const { error, text } = await analysisFailure({ aln: '47.050', top: 501 });
  const recovery =
    'Call again with top at or below the maximum in the message, then page with top_offset.';
  expect(error).toMatchObject({
    code: JsonRpcErrorCode.ValidationError,
    data: { reason: 'limit_too_large', recovery: { hint: recovery } },
    message: expect.stringMatching(/\btop\b.*\b500\b/),
  });
  expect(text).toMatch(/\btop\b.*\b500\b/);
  expect(text).toContain(recovery);
  expect(nsf.requests).toHaveLength(0);
});

it('a top of 500 is served', async () => {
  nsfSends(nsf, rawAwards(3));
  const { output } = await analyze({ aln: '47.050', top: 500 });
  expect(output).toMatchObject({ awards_totaled: 3, complete: true });
});
