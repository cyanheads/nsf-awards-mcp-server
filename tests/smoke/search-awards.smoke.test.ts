/**
 * @fileoverview Runs `nsf_search_awards` once from input to rendered text.
 * @module tests/smoke/search-awards.smoke.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { nsfHolds } from '../helpers/award-matches.js';
import { succeed, useFakeNsf } from '../helpers/fake-nsf.js';
import { textOf } from '../helpers/tool-results.js';

const nsf = useFakeNsf();

it('nsf_search_awards finds awards', async () => {
  nsfHolds(nsf, 1);
  const result = await succeed(() =>
    runToolContract(searchAwardsTool, { programs: ['CAREER'], query: 'coral reef' }),
  );
  expect(result.structuredContent).toMatchObject({
    applied_filters: { programs: [{ code: '1045' }], query: 'coral AND reef', sort: 'newest' },
    awards: [{ id: '2400000', obligated_amount: 500_000 }],
    total: 1,
  });
  expect(textOf(result)).toContain('Coral reef recovery after bleaching');
});
