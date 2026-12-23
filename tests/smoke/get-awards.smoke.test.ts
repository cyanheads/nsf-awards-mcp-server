/**
 * @fileoverview Runs `nsf_get_awards` once from input to rendered text.
 * @module tests/smoke/get-awards.smoke.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getAwardsTool } from '@/mcp-server/tools/definitions/get-awards.tool.js';
import { awardsBody, rawAward } from '../helpers/award-rows.js';
import { AWARDS, succeed, useFakeNsf } from '../helpers/fake-nsf.js';
import { textOf } from '../helpers/tool-results.js';

const nsf = useFakeNsf();

it('nsf_get_awards reads an award', async () => {
  nsf.answer(AWARDS, () => Response.json(awardsBody([rawAward()])));
  const result = await succeed(() =>
    runToolContract(getAwardsTool, { ids: ['NSF Award No. DMR\u20132400001'] }),
  );
  expect(result.structuredContent).toMatchObject({
    awards: [{ id: '2400001', obligated_amount: 500_000, pi: 'Avery Q Lindqvist' }],
    deferred_ids: [],
    not_found: [],
  });
  expect(textOf(result)).toContain('Coral reef recovery after bleaching');
});
