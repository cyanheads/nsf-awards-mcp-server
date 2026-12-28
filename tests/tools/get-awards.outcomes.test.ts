/**
 * @fileoverview Outcomes report formatting on both surfaces of nsf_get_awards.
 * @module tests/tools/get-awards.outcomes.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { expect, it } from 'vitest';
import { getAwardsTool } from '@/mcp-server/tools/definitions/get-awards.tool.js';
import { awardsBody, rawAward } from '../helpers/award-rows.js';
import { AWARDS, succeed, useFakeNsf } from '../helpers/fake-nsf.js';
import { textOf } from '../helpers/tool-results.js';

const nsf = useFakeNsf();

it.each([
  ['person@', 'example.', 'edu'],
  ['person', '@', 'example', '.', 'edu'],
  ['person [at]', 'example', '.edu'],
  ['person＠', 'example．', 'edu'],
  ['person@', 'mail.', 'example.', 'science'],
  ['person@', 'lab42.', 'edu'],
])('masks a split address starting with %s without losing cells', async (...parts) => {
  const cells = ['Lab', ...parts, 'More'];
  const projectOutComesReport = `<table><tr><td>${cells.join('</td><td>')}</td></tr></table>`;
  nsf.answer(AWARDS, () => Response.json(awardsBody([rawAward({ projectOutComesReport })])));
  const result = await succeed(() =>
    runToolContract(getAwardsTool, { ids: ['2400001'], include: ['project_outcomes'] }),
  );
  const row = `| Lab | \\[email withheld\\] |${'  |'.repeat(parts.length - 1)} More |`;
  expect(result.structuredContent).toMatchObject({
    awards: [{ project_outcomes: expect.stringContaining(row) }],
  });
  expect(textOf(result)).toContain(`> ${row}`);
  expect(JSON.stringify(result)).not.toContain('person');
});

it('quotes every row, retaining powers and withholding contacts on both surfaces', async () => {
  const projectOutComesReport =
    '<table><tr><td>Power</td><td>Call</td><td></td><td></td></tr><tr><td>10<sup>30</sup></td><td>206</td><td>555</td><td>0100</td></tr></table>';
  nsf.answer(AWARDS, () => Response.json(awardsBody([rawAward({ projectOutComesReport })])));
  const result = await succeed(() =>
    runToolContract(getAwardsTool, { ids: ['2400001'], include: ['project_outcomes'] }),
  );
  expect(result.structuredContent).toMatchObject({
    awards: [
      {
        has_project_outcomes: true,
        project_outcomes:
          '| Power | Call |  |  |\n| --- | --- | --- | --- |\n| 10^30 | \\[phone withheld\\] |  |  |',
      },
    ],
  });
  expect(textOf(result)).toContain(
    '\n> | Power | Call |  |  |\n> | --- | --- | --- | --- |\n> | 10^30 | \\[phone withheld\\] |  |  |',
  );
});
