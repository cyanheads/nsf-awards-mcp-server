/**
 * @fileoverview Tests for `nsf_get_awards` against a fake NSF.
 * @module tests/tools/get-awards.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAwardsTool } from '@/mcp-server/tools/definitions/get-awards.tool.js';
import type { AwardDetail } from '@/services/nsf/award-mapper.js';
import { awardsBody, type RawAward, rawAward, rawFellow } from '../helpers/award-rows.js';
import {
  AWARDS,
  neverAnswer,
  notification,
  queryOf,
  succeed,
  useFakeNsf,
  webPage,
} from '../helpers/fake-nsf.js';
import { rawPublication } from '../helpers/publication-rows.js';
import { leavesOf, textOf, unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();

interface Output {
  awards: AwardDetail[];
  deferred_ids: string[];
  not_found: { id: string; reason: string }[];
  notice?: string;
}

/** Makes NSF hold these awards. It sends the ones a request names, `pageSize` at most. */
function nsfHolds(rows: RawAward[], pageSize = Number.POSITIVE_INFINITY): void {
  nsf.answerAll(AWARDS, (request) => {
    const wanted = new Set(queryOf(request).id?.split(','));
    const found = rows.filter(({ id }) => wanted.has(String(id)));
    return Response.json(awardsBody(found.slice(0, pageSize), found.length));
  });
}

async function getAwards(ids: string[], include?: ('project_outcomes' | 'publications')[]) {
  const result = await succeed(() =>
    runToolContract(getAwardsTool, { ids, ...(include && { include }) }),
  );
  expect(result.isError, textOf(result)).toBeFalsy();
  // A client gets JSON, which has no key for an undefined value.
  const output: Output = JSON.parse(JSON.stringify(result.structuredContent));
  return { output, text: textOf(result) };
}

/** Seven-digit award numbers from 2500000 up. */
const numbers = (count: number) =>
  Array.from({ length: count }, (_, index) => String(2_500_000 + index));

describe('award numbers', () => {
  it.each([
    ['2400001', '2400001'],
    ['DMR-2400001', '2400001'],
    ['dmr-2400001', '2400001'],
    ['NSF 2400001', '2400001'],
    ['  2400001  ', '2400001'],
    ['https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2400001', '2400001'],
    ['https://www.nsf.gov/awardsearch/showAward?AWD_ID=2400001&HistoricalAwards=false', '2400001'],
    ['nsf.gov/awardsearch/showAward?AWD_ID=2400001', '2400001'],
    ['ASST_NON_2400001_049', '2400001'],
    ['ASST_NON_2400001_4900', '2400001'],
    ['644371', '0644371'],
    ['44371', '0044371'],
    ['DMR-644371', '0644371'],
    ['0644371', '0644371'],
    ['64E5091', '64E5091'],
    ['000c055', '000C055'],
    ['ASST_NON_64E5091_049', '64E5091'],
    ['https://www.nsf.gov/awardsearch/show-award/?AWD_ID=000C055', '000C055'],
  ])('%j is read as %s', async (id, number) => {
    nsfHolds([rawAward({ id: number })]);
    const { output } = await getAwards([id]);
    expect(queryOf(nsf.requests[0])).toMatchObject({ id: number, rpp: '1' });
    expect(output.awards.map((award) => award.id)).toEqual([number]);
    expect(output.not_found).toEqual([]);
  });

  it.each([
    'coral reefs',
    'corals',
    'CORALS7',
    '64E50911',
    '4437',
    '24000011',
    '2400001 2400002',
    'https://www.example.com/?AWD_ID=2400001',
    'https://www.nsf.gov/awardsearch/?AWD_ID=24000011',
    'R01-CA-2400001-02',
    '',
  ])('%j is not one, and NSF is not asked', async (id) => {
    const { output, text } = await getAwards([id]);
    expect(output).toMatchObject({
      awards: [],
      deferred_ids: [],
      not_found: [{ id, reason: 'not_an_award_number' }],
    });
    expect(text).toContain('not_an_award_number');
    expect(nsf.requests).toHaveLength(0);
  });

  it('come back in the order asked for, each once', async () => {
    nsfHolds(['2500001', '2500002', '2500003'].map((id) => rawAward({ id })));
    const { output } = await getAwards([
      '2500003',
      'NSF 2500001',
      '2500003',
      '2500002',
      'DMR-2500001',
    ]);
    expect(output.awards.map(({ id }) => id)).toEqual(['2500003', '2500001', '2500002']);
    expect(nsf.requests).toHaveLength(1);
    expect(queryOf(nsf.requests[0])).toMatchObject({ id: '2500003,2500001,2500002', rpp: '3' });
  });

  it('that match nothing are told apart from text that is no number', async () => {
    nsfHolds([rawAward()]);
    const { output, text } = await getAwards(['coral', '9999999', '2400001']);
    expect(output.awards).toHaveLength(1);
    expect(output.not_found.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: '9999999', reason: 'no_such_award' },
      { id: 'coral', reason: 'not_an_award_number' },
    ]);
    expect(output.notice).toBe(
      'Some numbers match no award. NSF lists only funded awards; search by title or awardee with nsf_search_awards.',
    );
    expect(text).toMatch(/9999999 \(no\\?_such\\?_award\)/);
    expect(text).toMatch(/coral \(not\\?_an\\?_award\\?_number\)/);
  });

  it('that are no numbers are listed once each', async () => {
    const { output, text } = await getAwards(['coral', ' coral ', 'reef', 'coral']);
    expect(output.not_found).toEqual([
      { id: 'coral', reason: 'not_an_award_number' },
      { id: 'reef', reason: 'not_an_award_number' },
    ]);
    expect(text.match(/coral/g)).toHaveLength(1);
  });

  it('past the first 75 are deferred', async () => {
    const ids = numbers(76);
    nsfHolds(ids.map((id) => rawAward({ id })));
    const { output, text } = await getAwards(ids);
    expect(output.awards.map(({ id }) => id)).toEqual(ids.slice(0, 75));
    expect(output.deferred_ids).toEqual(['2500075']);
    expect(output.not_found).toEqual([]);
    expect(output.notice).toBe(
      'Read the first 75 numbers; call again with deferred_ids for the rest.',
    );
    expect(queryOf(nsf.requests[0]).rpp).toBe('75');
    expect(queryOf(nsf.requests[0]).id?.split(',')).toHaveLength(75);
    expect(text).toContain('2500075');
  });

  it('up to 75 are all read, whatever else is in the list', async () => {
    const ids = numbers(75);
    nsfHolds(ids.map((id) => rawAward({ id })));
    const { output } = await getAwards(['coral', ...ids, ...ids]);
    expect(output.awards).toHaveLength(75);
    expect(output.deferred_ids).toEqual([]);
    expect(output.notice).toBeUndefined();
  });

  it('NSF leaves off a short page are deferred, never called unknown', async () => {
    const ids = numbers(80);
    nsfHolds(
      ids.map((id) => rawAward({ id })),
      25,
    );
    const { output } = await getAwards(ids);
    expect(output.awards.map(({ id }) => id)).toEqual(ids.slice(0, 25));
    expect(output.not_found).toEqual([]);
    expect(output.deferred_ids).toEqual(ids.slice(25));
    expect(output.notice).toContain('deferred_ids');
  });

  it('must number 1 to 1,000', async () => {
    for (const ids of [[], numbers(1_001)])
      expect(await runToolContract(getAwardsTool, { ids })).toMatchObject({
        isError: true,
        structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
      });
    nsfHolds([]);
    const { output } = await getAwards(numbers(1_000));
    expect(output.not_found).toHaveLength(75);
    expect(output.deferred_ids).toHaveLength(925);
  });
});

describe('include', () => {
  const withSections = rawAward({
    jrnl: [rawPublication()],
    projectOutComesReport: '<p>Corals <b>recover</b>.</p>',
  });

  it('off leaves the long sections out and says what they would hold', async () => {
    nsfHolds([withSections]);
    const { output, text } = await getAwards(['2400001']);
    const [award] = output.awards;
    expect(award).toMatchObject({ has_project_outcomes: true, publication_count: 1 });
    expect(award).not.toHaveProperty('publications');
    expect(award).not.toHaveProperty('project_outcomes');
    expect(text).not.toMatch(/Heat tolerance|recover\*\*/);
    expect(output.notice).toBeUndefined();
  });

  it('adds only the section it names', async () => {
    nsfHolds([withSections]);
    const publications = (await getAwards(['2400001'], ['publications'])).output.awards[0];
    expect(publications?.publications).toHaveLength(1);
    expect(publications).not.toHaveProperty('project_outcomes');
    const outcomes = (await getAwards(['2400001'], ['project_outcomes'])).output.awards[0];
    expect(outcomes?.project_outcomes).toBe('Corals **recover**.');
    expect(outcomes).not.toHaveProperty('publications');
  });

  it('says when no award has what was asked for', async () => {
    nsfHolds([rawAward(), rawFellow()]);
    const { output } = await getAwards(
      ['2400001', '2400002'],
      ['publications', 'project_outcomes'],
    );
    expect(output.notice).toBe(
      'None of these awards lists publications. None of these awards has an outcomes report yet.',
    );
    expect(output.awards[0]?.publications).toEqual([]);
  });

  it('says nothing when one of the awards has it', async () => {
    nsfHolds([withSections, rawFellow()]);
    const { output } = await getAwards(
      ['2400001', '2400002'],
      ['publications', 'project_outcomes'],
    );
    expect(output.notice).toBeUndefined();
  });

  it('does not speak of awards when none was found', async () => {
    nsfHolds([]);
    const { output } = await getAwards(['2400001'], ['publications']);
    expect(output.notice).not.toContain('None of these awards');
  });

  it('takes no other name', async () => {
    const result = await runToolContract(getAwardsTool, {
      ids: ['2400001'],
      include: ['abstracts' as 'publications'],
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
    });
  });
});

describe('money that cannot be read', () => {
  it('leaves the award in, without a figure, and names it', async () => {
    nsfHolds([rawAward({ fundsObligated: ['FY 2024: 300000'] })]);
    const { output, text } = await getAwards(['2400001']);
    const [award] = output.awards;
    expect(award).not.toHaveProperty('obligated_amount');
    expect(award?.obligations_by_fiscal_year).toEqual([]);
    expect(output.notice).toBe(
      "NSF's money field could not be read for 2400001; see its award page.",
    );
    expect(text).toContain("NSF's money field could not be read for 2400001; see its award page.");
  });

  it('names every such award and no other', async () => {
    nsfHolds([
      rawAward({ fundsObligatedAmt: 'pending' }),
      rawAward({ id: '2400003' }),
      rawAward({ fundsObligatedAmt: 'pending', id: '2400004' }),
    ]);
    const { output } = await getAwards(['2400001', '2400003', '2400004']);
    expect(output.notice).toContain('2400001');
    expect(output.notice).toContain('2400004');
    expect(output.notice).not.toContain('2400003');
  });

  it('is told along with the other notices, on both surfaces', async () => {
    nsfHolds([rawAward({ fundsObligatedAmt: 'pending' })]);
    const { output, text } = await getAwards(['2400001', '9999999']);
    for (const part of ['Some numbers match no award.', "NSF's money field could not be read"]) {
      expect(output.notice).toContain(part);
      expect(text).toContain(part);
    }
  });
});

describe('content[]', () => {
  it('shows every value of a full record', async () => {
    nsfHolds([
      rawAward({
        awdSpAttnCode: '37',
        awdSpAttnDesc: 'Administratively Terminated Award',
        fundsObligated: ['FY 2024 = $400,000.00', 'FY 2025 = -$50,000.25'],
        jrnl: [
          rawPublication(),
          rawPublication({ artTitl: 'Reef sounds', dgtlObjId: '0028-0836', parPblcId: '10500002' }),
        ],
        pi: [
          'Avery Q Lindqvist alindqvist@example.edu',
          'Noor Vasquez-Hale (Former) nvasquez@example.edu',
        ],
        projectOutComesReport:
          '<p>Corals <b>recover</b> in <a href="https://data.example.edu/r">two years</a>.</p>',
      }),
      rawFellow({ perfLocation: 'Riverbend Institute' }),
    ]);
    const { output, text } = await getAwards(
      ['2400001', '2400002', '9999999', 'coral'],
      ['publications', 'project_outcomes'],
    );
    const plain = unescapeMarkdown(text);
    const leaves = leavesOf(output);
    // The record is a full one, so the check below covers every output field but `deferred_ids`.
    for (const field of [
      'parent_uei',
      'nsf_status_note',
      'other_identifier',
      'estimated_total',
      'notice',
    ])
      expect(
        leaves.some(({ path }) => path.includes(field)),
        field,
      ).toBe(true);
    for (const { path, value } of leaves) {
      if (typeof value === 'boolean') continue;
      const shown = /amount|obligated|estimated_total/.test(path)
        ? `${Number(value) < 0 ? '-' : ''}$${Math.abs(Number(value)).toLocaleString('en-US')}`
        : String(value);
      expect(plain, path).toContain(shown);
    }
  });

  it('shows whether an award is active, was terminated, and has a report', async () => {
    nsfHolds([
      rawAward({ awdSpAttnCode: '37', projectOutComesReport: '<p>Corals recover.</p>' }),
      rawAward({ activeAwd: 'false', id: '2400003' }),
    ]);
    const { text } = await getAwards(['2400001', '2400003']);
    const [first = '', second = ''] = text.split('### ').slice(1);
    expect(first).toMatch(/Active:\W+yes/);
    expect(first).toMatch(/Terminated:\W+yes/);
    expect(first).toMatch(/Outcomes report:\W+yes/);
    expect(second).toMatch(/Active:\W+no/);
    expect(second).toMatch(/Terminated:\W+no/);
    expect(second).toMatch(/Outcomes report:\W+no/);
  });

  it('leaves out the label of a value NSF does not give, except the investigator', async () => {
    nsfHolds([{ activeAwd: 'true', id: '2400001', title: 'Reef survey', transType: 'Contract' }]);
    const { text } = await getAwards(['2400001'], ['publications', 'project_outcomes']);
    expect(text).toMatch(/PI:\W+not given/);
    expect(text).not.toMatch(/undefined|null|NaN|\$/);
    expect(text).not.toMatch(
      /Obligated|UEI|Managing program|Division|ALN|Awarded:|Starts|Expires|Performance site|Program officer|Abstract|Estimated|Status note/,
    );
  });

  it('links the title to the award page', async () => {
    nsfHolds([rawAward()]);
    const { text } = await getAwards(['2400001']);
    expect(text).toContain(
      '### [Coral reef recovery after bleaching](<https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2400001>)',
    );
  });

  it('fences an abstract with more backticks than it holds', async () => {
    const abstractText = 'We ran:\n````\nreef --all\n````\n# not a heading';
    nsfHolds([rawAward({ abstractText })]);
    const { output, text } = await getAwards(['2400001']);
    expect(output.awards[0]?.abstract).toBe(abstractText);
    expect(text).toContain(`\n\`\`\`\`\`text\n${abstractText}\n\`\`\`\`\``);
  });

  it('quotes every line of an outcomes report', async () => {
    nsfHolds([
      rawAward({
        projectOutComesReport: '<p>One</p><ul><li>Two</li></ul><img src="/r.jpg" alt="Reef">',
      }),
    ]);
    const { text } = await getAwards(['2400001'], ['project_outcomes']);
    expect(text).toContain('\n> One\n>\n> - Two\n>\n> ![Reef](<https://www.nsf.gov/r.jpg>)');
  });

  it('lets no upstream or caller text act as Markdown', async () => {
    nsfHolds([
      rawAward({
        awardeeName: '**Bold** University',
        jrnl: [rawPublication({ artTitl: '](https://evil.example.com) [x' })],
        title: 'Reefs](https://evil.example.com)\n# Heading',
      }),
    ]);
    const { text } = await getAwards(
      ['2400001', '[id](https://evil.example.com)'],
      ['publications'],
    );
    expect(text).not.toMatch(/(?<!\\)\]\(https:\/\/evil/);
    expect(text).not.toMatch(/^# Heading/m);
    expect(text).not.toContain('**Bold** University');
    expect(text).toContain('\\*\\*Bold\\*\\* University');
  });

  it('closes with the numbers that were not found and not read', async () => {
    const ids = numbers(76);
    nsfHolds(ids.slice(1).map((id) => rawAward({ id })));
    const { text } = await getAwards(ids);
    const afterRecords = text.slice(text.lastIndexOf('### '));
    expect(afterRecords).toMatch(/2500000 \(no\\?_such\\?_award\)[\s\S]*2500075/);
  });
});

describe('service errors', () => {
  const cases = [
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'nsf_unavailable',
      recovery:
        'Retry the same call in a few minutes. NSF usually schedules maintenance between Friday night and Sunday noon.',
      respond: () => webPage(503),
      retryable: true,
    },
    {
      code: JsonRpcErrorCode.Timeout,
      reason: 'nsf_timeout',
      recovery: 'Retry with fewer ids. Awards with long publication lists take longest.',
      respond: neverAnswer,
      retryable: true,
    },
    {
      code: JsonRpcErrorCode.RateLimited,
      reason: 'nsf_rate_limited',
      recovery: 'Wait for retryAfter seconds, then retry the same call.',
      respond: () => new Response('', { headers: { 'retry-after': '90' }, status: 429 }),
      retryable: true,
    },
    {
      code: JsonRpcErrorCode.ServiceUnavailable,
      reason: 'nsf_rejected_request',
      recovery:
        'Call again with fewer ids to find the one NSF rejects, and open that award at https://www.nsf.gov/awardsearch/ instead.',
      respond: () => notification('AwardAPI-004', 'Invalid value.'),
      retryable: false,
    },
    {
      code: JsonRpcErrorCode.SerializationError,
      reason: 'nsf_format_changed',
      recovery:
        "NSF's format changed, so a retry fails until this server is updated. Search or open the award at https://www.nsf.gov/awardsearch/ instead.",
      respond: () => new Response('{'),
      retryable: false,
    },
  ];

  it.each(cases)('$reason reaches both surfaces with its recovery', async (expected) => {
    nsf.answerAll(AWARDS, expected.respond);
    const result = await succeed(() => runToolContract(getAwardsTool, { ids: ['2400001'] }));
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        error: {
          code: expected.code,
          data: {
            reason: expected.reason,
            recovery: { hint: expected.recovery },
            retryable: expected.retryable,
          },
        },
      },
    });
    expect(textOf(result)).toContain(expected.recovery);
    expect(textOf(result)).toContain(expected.reason);
  });

  it('gives the seconds to wait after a rate limit on both surfaces', async () => {
    nsf.answerAll(
      AWARDS,
      () => new Response('', { headers: { 'retry-after': '90' }, status: 429 }),
    );
    const result = await succeed(() => runToolContract(getAwardsTool, { ids: ['2400001'] }));
    expect(result.structuredContent).toMatchObject({ error: { data: { retryAfter: 90 } } });
    expect(textOf(result)).toMatch(/\b90\b/);
  });

  it('a cancelled call is cancelled, not failed', async () => {
    nsf.answerAll(AWARDS, neverAnswer);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_000);
    const result = await succeed(() =>
      runToolContract(
        getAwardsTool,
        { ids: ['2400001'] },
        { context: { signal: controller.signal } },
      ),
    );
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { error: { code: JsonRpcErrorCode.RequestCancelled } },
    });
  });
});

describe('contract', () => {
  // The suite awaits each call by itself, so the fake clock has to move on its own.
  beforeEach(() => {
    vi.setTimerTickMode('nextTimerAsync');
  });

  describe('with awards', () => {
    beforeEach(() => {
      nsfHolds([rawAward({ jrnl: [rawPublication()] }), rawFellow()]);
    });
    toolContractSuite(getAwardsTool, {
      success: [
        { input: { ids: ['2400001', '2400002'] }, name: 'returns a page under the cap' },
        { input: { ids: ['2400001'], include: ['publications'] }, name: 'returns publications' },
        {
          expected: { awards: [], deferred_ids: [] },
          input: { ids: ['9999999'] },
          name: 'returns a page without results',
        },
        { expected: { awards: [] }, input: { ids: ['coral'] }, name: 'returns without asking NSF' },
      ],
    });
  });

  describe('with NSF down', () => {
    beforeEach(() => {
      nsf.answerAll(AWARDS, () => webPage(500));
    });
    toolContractSuite(getAwardsTool, {
      errors: [
        {
          code: JsonRpcErrorCode.ServiceUnavailable,
          input: { ids: ['2400001'] },
          name: 'reports the outage',
          reason: 'nsf_unavailable',
        },
      ],
      success: [],
    });
  });
});
