/**
 * @fileoverview Property tests for `nsf_list_reference`.
 * @module tests/fuzz/list-reference.fuzz.test
 */

import { fuzzTool } from '@cyanheads/mcp-ts-core/testing/fuzz';
import { expect, it } from 'vitest';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { ORGANIZATIONS, useFakeNsf } from '../helpers/fake-nsf.js';

const nsf = useFakeNsf();

it('nsf_list_reference survives generated and hostile input', async () => {
  nsf.answerAll(ORGANIZATIONS, () =>
    Response.json({ '03000000': 'MPS - Directorate for Mathematical and Physical Sciences' }),
  );
  const report = await fuzzTool(listReferenceTool, {
    numAdversarial: 60,
    numRuns: 60,
    seed: 20_261_222,
  });
  expect(report.crashes).toEqual([]);
  expect(report.leaks).toEqual([]);
  expect(report.prototypePollution).toBe(false);
});
