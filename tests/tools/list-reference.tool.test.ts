/**
 * @fileoverview Tests for `nsf_list_reference`. What it says is checked against facts kept
 * elsewhere: NSF's own rules, and what the other tools take, send, and serve.
 * @module tests/tools/list-reference.tool.test
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { toolContractSuite } from '@cyanheads/mcp-ts-core/testing/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeFundingTool } from '@/mcp-server/tools/definitions/analyze-funding.tool.js';
import { getAwardsTool } from '@/mcp-server/tools/definitions/get-awards.tool.js';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import { nsfHolds } from '../helpers/award-matches.js';
import { awardsBody, rawAward } from '../helpers/award-rows.js';
import { countsBody } from '../helpers/category-counts.js';
import {
  AWARDS,
  neverAnswer,
  ORGANIZATIONS,
  REFINE,
  succeed,
  useFakeNsf,
  webPage,
} from '../helpers/fake-nsf.js';
import { queriesTo } from '../helpers/sent-queries.js';
import { leavesOf, textOf, unescapeMarkdown } from '../helpers/tool-results.js';

const nsf = useFakeNsf();

type Topic = z.input<typeof listReferenceTool.input>['topic'];
const FIXED_TOPICS: Topic[] = [
  'award_types',
  'assistance_listings',
  'query_syntax',
  'fields',
  'coverage',
];

interface Entry {
  created_2026?: true;
  details?: string;
  directorate?: string;
  name?: string;
  value: string;
}
interface Output {
  entries: Entry[];
  notice?: string;
  topic: string;
}

async function list(topic: Topic, contains?: string) {
  const result = await succeed(() =>
    runToolContract(listReferenceTool, { topic, ...(contains !== undefined && { contains }) }),
  );
  expect(result.isError, textOf(result)).toBeFalsy();
  // A client gets JSON, which has no key for an undefined value.
  const output: Output = JSON.parse(JSON.stringify(result.structuredContent));
  const entry = (value: string) => output.entries.find((candidate) => candidate.value === value);
  return {
    entry,
    output,
    text: textOf(result),
    values: output.entries.map(({ value }) => value),
  };
}

const NSF_LIST = {
  '03210000': 'MMS - Mathematical Science Section',
  '03000000': 'MPS - Directorate for Mathematical and Physical Sciences',
  '00010000': 'NSB - National Science Board',
  '01000000': 'OD - Office of the Director',
  '03040000': 'DMS - Division Of Mathematical Sciences',
  '04000000': 'SBE - Directorate for Social, Behavioral and Economic Sciences',
  '05020000': 'IIS - Division of Information & Intelligent Systems',
};
const BUNDLED =
  "NSF's live list has not been read yet, so these are its codes as of December 2026.";
const NO_ENTRY = 'No entry matches. Call again without contains to see the whole topic.';

describe('organizations', () => {
  describe("from NSF's list", () => {
    beforeEach(() => {
      nsf.answerAll(ORGANIZATIONS, () => Response.json(NSF_LIST));
    });

    it('are every directorate and division by code, with the filter that takes it', async () => {
      const { output } = await list('organizations');
      expect(output).toEqual({
        entries: [
          { details: 'division', name: 'NSB: National Science Board', value: '00010000' },
          { details: 'directorate', name: 'OD: Office of the Director', value: '01000000' },
          {
            details: 'division',
            directorate: 'OD',
            name: 'OPP: Office of Polar Programs',
            value: '01020000',
          },
          {
            details: 'division',
            directorate: 'OD',
            name: 'OPP: Office of Polar Programs',
            value: '01150000',
          },
          {
            details: 'directorate',
            name: 'MPS: Directorate for Mathematical and Physical Sciences',
            value: '03000000',
          },
          {
            details: 'division',
            directorate: 'MPS',
            name: 'DMS: Division Of Mathematical Sciences',
            value: '03040000',
          },
          {
            created_2026: true,
            details: 'division',
            directorate: 'MPS',
            name: 'MMS: Mathematical Science Section',
            value: '03210000',
          },
          {
            details: 'directorate',
            name: 'SBE: Directorate for Social, Behavioral and Economic Sciences',
            value: '04000000',
          },
          {
            details: 'division',
            name: 'IIS: Division of Information & Intelligent Systems',
            value: '05020000',
          },
        ],
        topic: 'organizations',
      });
      expect(nsf.requests.map(({ url }) => url)).toEqual([
        'https://api.nsf.gov/services/v2/orgNames',
      ]);
    });

    it('are asked for once a day', async () => {
      await list('organizations');
      await list('organizations', 'polar');
      expect(nsf.requests).toHaveLength(1);
    });

    it.each([
      ['Information and Intelligent Systems', ['05020000']],
      ['information & intelligent', ['05020000']],
      ['Social, Behavioral, and Economic Sciences', ['04000000']],
      ['economic social', ['04000000']],
      ['MATHEMATICAL section', ['03210000']],
      ['Mathématical section', ['03210000']],
      ['  polar   programs ', ['01020000', '01150000']],
      // Each word can be in a field of its own: abbreviation of the parent, kind, and code.
      ['mps division', ['03040000', '03210000']],
      ['0321', ['03210000']],
      ['2026', ['03210000']],
      ['', undefined],
      ['   ', undefined],
    ])('that hold the words %j', async (contains, codes) => {
      const { output, values } = await list('organizations', contains);
      if (codes) expect(values).toEqual(codes);
      else expect(values).toHaveLength(9);
      expect(output).not.toHaveProperty('notice');
    });
  });

  it.each<[string, () => Response]>([
    ['is down', () => webPage(503)],
    ['sends something else', () => Response.json({ error: 'gone' })],
  ])('come from the bundled copy, with a notice, when NSF %s', async (_case, respond) => {
    nsf.answerAll(ORGANIZATIONS, respond);
    const { entry, output, text } = await list('organizations');
    // The 118 codes NSF listed in December 2026, and two it leaves off.
    expect(output.entries).toHaveLength(120);
    expect(output.notice).toBe(BUNDLED);
    expect(text).toContain(BUNDLED);
    expect(entry('07220000')).toEqual({
      created_2026: true,
      details: 'division',
      directorate: 'ENG',
      name: 'CBET: Chemical, Bioengineering, Energy, & Transport Systems',
      value: '07220000',
    });
    for (const code of ['00010000', '00020000'])
      expect(entry(code)).not.toHaveProperty('directorate');
  });

  it('get both notices when the bundled copy holds no match either', async () => {
    nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));
    const { output } = await list('organizations', 'astrology');
    expect(output).toMatchObject({ entries: [], notice: `${BUNDLED} ${NO_ENTRY}` });
  });

  it('each carry a code the filter named in details takes', async () => {
    nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));
    const { output } = await list('organizations');
    const { client, organizations } = getNsfServices();
    const known = await organizations.load(client.startCall(createMockContext()));
    for (const { details, value } of output.entries) {
      const level = details?.split(';', 1)[0];
      expect(level, value).toMatch(/^(?:directorate|division)$/);
      expect(known.resolve(level as 'directorate' | 'division', value), value).toMatchObject({
        code: value,
        ok: true,
      });
    }
  });

  it('show former names in details on successor entries and match them via contains on both surfaces', async () => {
    nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));
    const { entry, text } = await list('organizations');
    expect(entry('11000000')?.details).toBe(
      'directorate; formerly EHR (Education and Human Resources)',
    );
    expect(entry('05090000')?.details).toBe(
      'division; formerly ACI (Advanced Cyberinfrastructure), OCI (Office of Cyberinfrastructure)',
    );
    expect(entry('07020000')?.details).toBe(
      'division; formerly BES (Bioengineering and Environmental Systems), CTS (Chemical and Transport Systems)',
    );
    expect(entry('11090000')?.details).toBe(
      'division; formerly ESIE (Elementary, Secondary, and Informal Education)',
    );
    expect(text).toContain('directorate; formerly EHR (Education and Human Resources)');
    expect(text).toContain(
      'division; formerly ACI (Advanced Cyberinfrastructure), OCI (Office of Cyberinfrastructure)',
    );

    for (const [query, expected] of [
      ['EHR', ['11000000']],
      ['Education and Human Resources', ['11000000']],
      ['HRD', ['11060000']],
      ['Human Resource Development', ['11060000']],
      ['Office of Cyberinfrastructure', ['05090000', '05260000']],
      ['PLR', ['06090000']],
      ['ATM', ['06020000']],
      ['BES', ['07020000']],
      ['Bioengineering & Environmental Systems', ['07020000']],
      ['CMS', ['07030000']],
      ['ESIE', ['11090000']],
      ['Elementary', ['11090000']],
    ] as const) {
      const result = await list('organizations', query);
      expect(result.values, query).toEqual(expected);
      expect(result.text, query).toContain(expected[0]);
    }
    // Short abbreviations that also appear as substrings in other names (Capacity, Impacts, Officer, Social).
    for (const [query, expected] of [
      ['ACI', '05090000'],
      ['CTS', '07020000'],
      ['OCI', '05090000'],
      ['ICER', '06010000'],
    ] as const) {
      const result = await list('organizations', query);
      expect(result.values, query).toContain(expected);
      expect(result.text, query).toContain(expected);
    }

    expect(entry('07030000')?.details).not.toContain('DMI');
    const dmi = await list('organizations', 'formerly DMI');
    expect(dmi.values).toEqual([]);
    expect(dmi.output.notice).toContain(NO_ENTRY);
  });

  it('that the caller stops waiting for are cancelled', async () => {
    nsf.answerAll(ORGANIZATIONS, neverAnswer);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_000);
    const result = await succeed(() =>
      runToolContract(
        listReferenceTool,
        { topic: 'organizations' },
        { context: { signal: controller.signal } },
      ),
    );
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
  });
});

it.each(FIXED_TOPICS)('%s needs no request and gives each value once', async (topic) => {
  const { output, values } = await list(topic);
  expect(output.topic).toBe(topic);
  expect(values.length).toBeGreaterThan(0);
  expect(new Set(values).size).toBe(values.length);
  expect(output).not.toHaveProperty('notice');
  expect(nsf.requests).toHaveLength(0);
});

it('award_types are the ten that award_type takes', async () => {
  const { values } = await list('award_types');
  expect(values.toSorted()).toEqual([
    'Continuing Grant',
    'Contract',
    'Contract Interagency Agreement',
    'Contract-BOA/Task Order',
    'Cooperative Agreement',
    'Fellowship Award',
    'Fixed Amount Award',
    'GAA',
    'Interagency Agreement',
    'Standard Grant',
  ]);
  for (const value of values)
    expect(searchAwardsTool.input.parse({ award_type: value }).award_type).toBe(value);
});

it('assistance_listings are the titles SAM.gov gives, three of them inactive', async () => {
  const { entry, output, text } = await list('assistance_listings');
  expect(output.entries.map(({ name, value }) => [value, name])).toEqual([
    ['47.041', 'Engineering'],
    ['47.049', 'Mathematical and Physical Sciences'],
    ['47.050', 'Geosciences'],
    ['47.070', 'Computer and Information Science and Engineering'],
    ['47.074', 'Biological Sciences'],
    ['47.075', 'Social, Behavioral, and Economic Sciences'],
    ['47.076', 'STEM Education (formerly Education and Human Resources)'],
    ['47.078', 'Polar Programs'],
    ['47.079', 'International Science and Engineering'],
    ['47.080', 'Office of Cyberinfrastructure'],
    ['47.081', 'Office of Experimental Program to Stimulate Competitive Research'],
    ['47.082', 'Trans-NSF Recovery Act Research Support'],
    ['47.083', 'Integrative Activities'],
    ['47.084', 'Technology, Innovation, and Partnerships'],
  ]);
  const INACTIVE =
    'Inactive. NSF files its old awards under current listings, so aln finds none; USAspending keeps this number.';
  const RECOVERY = `${INACTIVE} For Recovery Act awards, send 6890 in programs.`;
  expect(entry('47.080')?.details).toBe(INACTIVE);
  expect(entry('47.081')?.details).toBe(INACTIVE);
  expect(entry('47.082')?.details).toBe(RECOVERY);
  expect(
    output.entries.filter(({ details }) => details !== undefined).map(({ value }) => value),
  ).toEqual(['47.080', '47.081', '47.082']);
  const plain = unescapeMarkdown(text);
  expect(plain).toContain(INACTIVE);
  expect(plain).toContain(RECOVERY);
  expect((await list('assistance_listings', '6890')).values).toEqual(['47.082']);
  expect((await list('assistance_listings', 'USAspending')).values).toEqual([
    '47.080',
    '47.081',
    '47.082',
  ]);
});

describe('query_syntax', () => {
  // docs/design.md, Query Grammar.
  it.each([
    ['coral reef bleaching', 'coral AND reef AND bleaching'],
    [
      '("machine learning" OR "deep learning") climate',
      '"machine learning" AND climate OR "deep learning" AND climate',
    ],
    ['quantum sensing NOT computing', 'quantum AND sensing NOT computing'],
    ['(climate OR ocean) NOT policy', 'climate OR ocean NOT policy'],
    ['machine-learning', '"machine-learning"'],
    ['CO₂', 'CO2'],
    ['"El Niño"', '"El Niño" OR "El Nino"'],
    ['dark matter?', 'dark AND matter? OR dark AND matter'],
    ['self-assembly?', '"self-assembly"'],
  ])('shows %s as sent', async (query, sent) => {
    const { entry } = await list('query_syntax');
    expect(entry(query)?.details).toContain(`Sent to NSF as: ${sent}`);
  });

  it.each([
    ['climate OR ocean NOT policy', /write \(climate OR ocean\) NOT policy/],
    ['nano-*', /wildcard/],
    ['-computing', /hyphen/],
    ['NOT policy', /leave out/],
    ['ice AND ...', /missing a word/],
    ['ice NOT and snow', /missing a word/],
  ])('shows %s as refused, and why', async (query, why) => {
    const { entry } = await list('query_syntax');
    expect(entry(query)?.details).toMatch(/^Refused: /);
    expect(entry(query)?.details).toMatch(why);
  });

  it('says that a lower-case or is a word', async () => {
    const { entry } = await list('query_syntax');
    expect(entry('climate or ocean')?.details).toContain(
      'Lower-case "or" was searched as a word; write OR to match either term.',
    );
  });

  it('is what nsf_search_awards does with every example', async () => {
    const { output } = await list('query_syntax');
    nsf.answerAll(AWARDS, () => Response.json(awardsBody([rawAward()])));
    let refusals = 0;
    for (const { details = '', value: query } of output.entries) {
      const result = await succeed(() => runToolContract(searchAwardsTool, { query }));
      const refusal = /^Refused: (.*)$/s.exec(details)?.[1];
      if (refusal) {
        refusals++;
        expect(result.structuredContent, query).toMatchObject({
          error: { data: { reason: 'unsupported_query' }, message: refusal },
        });
      } else {
        const sent = /Sent to NSF as: (.*)$/s.exec(details)?.[1] ?? query;
        expect(queriesTo(nsf, AWARDS).at(-1)?.Keyword).toBe(sent);
      }
    }
    expect(refusals).toBe(6);
    expect(queriesTo(nsf, AWARDS)).toHaveLength(output.entries.length - 6);
  });
});

describe('fields', () => {
  it('are fields that a record or an analysis has', async () => {
    const { values } = await list('fields');
    const award = getAwardsTool.output.shape.awards.element.shape;
    const known = new Set([
      ...Object.keys(award),
      ...Object.keys(award.awardee.shape).map((name) => `awardee.${name}`),
      ...Object.keys(analyzeFundingTool.output.shape),
    ]);
    expect(values.filter((value) => !known.has(value))).toEqual(['[email withheld]']);
  });

  it.each([
    [
      'obligated_amount',
      /not dollars spent.*yearly sum.*rounding.*reported total without a yearly split/,
    ],
    ['reported_obligated', /min_obligated, max_obligated.*Search.*differs.*full records and SQL/],
    ['obligations_by_fiscal_year', /October through September.*exceeds.*rounding/],
    ['active', /expiration_date.*not started is active/],
    ['terminated', /can still show the full award\. Reinstated awards/],
    [
      'by_obligation_year',
      /by the fiscal year NSF committed them.*one year, send fiscal_year and no date filter.*first day of the first year as expiration_date_from and no other date filter.*after expiration.*unallocated_amount/,
    ],
    ['by_award_year', /awards made in each fiscal year, whenever the money was committed/],
    ['fiscal_year', /money NSF committed in that .*unsplit_awards.*from 1978/],
    [
      'obligated_total',
      /their whole-life money\. With fiscal_year, only what NSF committed in that/,
    ],
    ['unallocated_amount', /With by_obligation_year it adds to obligated_total.*unsplit_awards/],
    ['unsplit_awards', /whole-life dollars.*in no other figure/],
    ['largest_awards', /largest first.*ends at 500 awards.*individual has no awardee/],
    [
      'collaborative_awards',
      /collaborative.*If partner awards.*fewer than awards.*dollars are not counted twice/,
    ],
    ['pi_id', /nine-digit.*lead.*leading zeros.*former PI.*transfer.*two.*does not filter/i],
    [
      'awardee.kind',
      /city of a person is withheld.*host institution \(name only in search rows; with state and country in full records and SQL\)/,
    ],
    ['[email withheld]', /\[phone withheld\].*never returned/],
  ])('say of %s what the figures rest on', async (field, meaning) => {
    const { entry } = await list('fields');
    expect(entry(field)?.details).toMatch(meaning);
  });

  it('name the marks that stand for contact details in a record', async () => {
    const { entry } = await list('fields');
    const title = 'Reefs reef@example.edu 206-555-0100';
    nsf.answerAll(AWARDS, () => Response.json(awardsBody([rawAward({ title })])));
    const result = await succeed(() => runToolContract(getAwardsTool, { ids: ['2400001'] }));
    expect(result.structuredContent).toMatchObject({
      awards: [{ title: 'Reefs [email withheld] [phone withheld]' }],
    });
    expect(entry('[email withheld]')?.details).toContain('[phone withheld]');
  });
});

describe('coverage', () => {
  it('names each filter that misses awards from before 1976', async () => {
    const { entry } = await list('coverage');
    expect(entry('Awards before 1976')?.details).toContain(
      'Filters on award date, award type, person, program, directorate, division, country, or place of performance miss them',
    );
  });

  it.each([
    /declined proposals/,
    /success rate/,
    /reviewers/,
    /not spent/i,
    /USAspending/,
    /before 1990/i,
    /public domain/,
    /Courtesy: U\.S\. National Science Foundation/,
    /collaborative.*if partner awards.*fewer than awards.*title_only/i,
  ])('speaks of %s', async (what) => {
    const { output } = await list('coverage');
    expect(output.entries.map(({ details, value }) => `${value}: ${details}`).join('\n')).toMatch(
      what,
    );
  });

  it('points to NSF funding rates on both structuredContent and content[] without escaping the URL', async () => {
    const expected =
      'NSF does not publish declined proposals, reviewers, or reviews, so a success rate cannot be worked out from awards. NSF publishes its own funding rates at https://www.nsf.gov/about/nsf-by-the-numbers.';
    const { entry, text } = await list('coverage');
    expect(entry('Funded awards only')?.details).toBe(expected);
    expect(text).toContain(expected);
    expect((await list('coverage', 'funding rates')).values).toEqual(['Funded awards only']);
  });

  it('says how many matches nsf_search_awards serves', async () => {
    const { entry } = await list('coverage');
    expect(entry('10,000 matches')?.details).toContain(
      'nsf_search_awards serves the first 10,000 matches',
    );
    nsfHolds(nsf, 36_246);
    nsf.answerAll(REFINE, () => Response.json(countsBody({ sizes: [['3', 36_246]] })));
    const rowsFrom = async (offset: number) => {
      const result = await succeed(() => runToolContract(searchAwardsTool, { offset }));
      return (result.structuredContent as { awards: unknown[] }).awards.length;
    };
    expect(await rowsFrom(9_999)).toBe(1);
    expect(await rowsFrom(10_000)).toBe(0);
  });

  it('says how many awards nsf_analyze_funding totals', async () => {
    const { entry } = await list('coverage');
    expect(entry('10,000 matches')?.details).toContain(
      'nsf_analyze_funding totals at most 25,000 awards',
    );
    nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));
    // NSF counts 10,000 of either set, and its counting service the real number. Nothing else
    // comes, so the second call ends unfinished.
    for (const total of [25_001, 25_000]) {
      nsf.answer(AWARDS, () => Response.json(awardsBody([], 10_000)));
      nsf.answer(REFINE, () => Response.json(countsBody({ sizes: [['3', total]] })));
    }
    nsf.answerAll(AWARDS, neverAnswer);
    const analyze = async () => {
      const result = await succeed(() => runToolContract(analyzeFundingTool, { query: 'coral' }));
      return result.structuredContent;
    };
    expect(await analyze()).toMatchObject({ error: { data: { reason: 'cohort_too_large' } } });
    expect(await analyze()).toMatchObject({ awards_read: 0, complete: false });
  });
});

describe('contains', () => {
  it.each([',,,', '""', '“ , ”', "''", '‘   ’'])(
    'refuses %j before reading organizations',
    async (contains) => {
      const result = await succeed(() =>
        runToolContract(listReferenceTool, { contains, topic: 'organizations' }),
      );
      expect(nsf.requests).toHaveLength(0);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ValidationError,
          data: {
            reason: 'invalid_filter',
            recovery: { hint: expect.stringContaining('omit contains') },
          },
        },
      });
      const plain = unescapeMarkdown(textOf(result));
      expect(plain).toContain('invalid_filter');
      expect(plain).toContain('omit contains');
    },
  );

  it.each<[Topic, string, string]>([
    ['award_types', '“Fellowship Award”', 'Fellowship Award'],
    ['award_types', '"contract‑boa/task order"', 'Contract-BOA/Task Order'],
    ['award_types', 'Contract BOA/Task Order', 'Contract-BOA/Task Order'],
    ['award_types', '“Contract — BOA/Task Order”', 'Contract-BOA/Task Order'],
    ['award_types', 'Contract--BOA', 'Contract-BOA/Task Order'],
    ['award_types', '‘FÉLLOWSHIP—award’', 'Fellowship Award'],
    ['assistance_listings', "'social–behavioral, & economic'", '47.075'],
    ['assistance_listings', '«Trans‐NSF»', '47.082'],
    ['fields', '"estimated_total"', 'estimated_total'],
    ['organizations', '“mps–core”', '03200000'],
    ['organizations', '"MPS – Core"', '03200000'],
    ['organizations', 'MPS –Core', '03200000'],
    ['organizations', 'MPS– Core', '03200000'],
    ['organizations', 'MPS\u00a0– - Core', '03200000'],
  ])('matches pasted %s words in %j', async (topic, contains, value) => {
    nsf.answerAll(ORGANIZATIONS, () => Response.json({ '03200000': 'MPS - MPS Core' }));
    const { text, values } = await list(topic, contains);
    expect(values).toEqual([value]);
    expect(text).toContain(value);
  });

  it.each<[Topic, string, string[]]>([
    ['award_types', '-', ['Contract-BOA/Task Order']],
    ['award_types', 'Contract,Order', ['Contract-BOA/Task Order']],
    ['assistance_listings', '47.049', ['47.049']],
    ['query_syntax', '-computing', ['-computing']],
    ['query_syntax', 'nano-*', ['nano-*']],
    ['query_syntax', '*', ['climat*', 'nano-*']],
    ['query_syntax', '?', ['wom?n', 'dark matter?', 'self-assembly?', 'nano-*']],
  ])('keeps literal matches in %s for %j', async (topic, contains, values) => {
    expect((await list(topic, contains)).values).toEqual(values);
  });

  it.each<[Topic, string, string[]]>([
    ['award_types', 'agreement CONTRACT interagency', ['Contract Interagency Agreement']],
    ['assistance_listings', '47.08 inactive office', ['47.080', '47.081']],
    ['assistance_listings', 'social behavioral & economic', ['47.075']],
    ['fields', 'unallocated', ['by_obligation_year', 'unallocated_amount']],
    ['fields', '"unallocated_amount"', ['by_obligation_year', 'unallocated_amount']],
    ['fields', 'pi_id', ['pi_id']],
    ['fields', 'collaborative', ['collaborative_awards']],
    ['coverage', 'public domain', ['Reuse and credit']],
    ['coverage', 'collaborative title_only', ['Collaborative awards']],
  ])('of %s keeps the entries that hold all of %j', async (topic, contains, values) => {
    expect((await list(topic, contains)).values).toEqual(values);
  });

  it('that no entry holds gives a notice instead of an error', async () => {
    const { output, text } = await list('assistance_listings', 'geosciences astrology');
    expect(output).toEqual({ entries: [], notice: NO_ENTRY, topic: 'assistance_listings' });
    expect(text).toContain(NO_ENTRY);
  });
});

it('takes no other topic', async () => {
  const result = await runToolContract(listReferenceTool, { topic: 'programs' as Topic });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: JsonRpcErrorCode.InvalidParams } },
  });
  expect(unescapeMarkdown(textOf(result))).toContain('assistance_listings');
});

describe('content[]', () => {
  it.each<Topic>(['organizations', ...FIXED_TOPICS])(
    'shows every value of %s in one table',
    async (topic) => {
      nsf.answerAll(ORGANIZATIONS, () => new Response('', { status: 404 }));
      const { output, text } = await list(topic);
      const plain = unescapeMarkdown(text);
      const rows = plain.split('\n').filter((line) => line.startsWith('| `'));
      expect(rows).toHaveLength(output.entries.length);
      for (const [index, entry] of output.entries.entries()) {
        for (const { path, value } of leavesOf(entry))
          expect(rows[index], path).toContain(value === true ? '| yes |' : String(value));
        if (topic === 'organizations' && !entry.created_2026)
          expect(rows[index]).not.toContain('| yes |');
      }
      expect(plain).toContain(topic);
      expect(plain).toMatch(new RegExp(`Entries:\\W+${output.entries.length}\\b`));
      expect(text).not.toMatch(/undefined|null/);
      // Every line of the table has as many columns as its heading.
      const columns = text
        .split('\n')
        .filter((line) => line.startsWith('|'))
        .map((line) => line.match(/(?<!\\)\|/g)?.length);
      expect(new Set(columns).size).toBe(1);
    },
  );

  it('lets no name from NSF act as Markdown', async () => {
    nsf.answerAll(ORGANIZATIONS, () =>
      Response.json({ '03000000': 'MPS - [Sciences](https://evil.example.com) | **x**' }),
    );
    const { text } = await list('organizations', 'evil');
    expect(text).not.toMatch(/(?<!\\)\]\(https:\/\/evil/);
    expect(text).not.toContain('**x**');
    expect(text).toContain('\\|');
  });
});

describe('contract', () => {
  // The suite awaits each call by itself, so the fake clock has to move on its own.
  beforeEach(() => {
    vi.setTimerTickMode('nextTimerAsync');
    nsf.answerAll(ORGANIZATIONS, () => webPage(500));
  });

  toolContractSuite(listReferenceTool, {
    success: [
      ...FIXED_TOPICS.map((topic) => ({ input: { topic }, name: `lists ${topic}` })),
      { input: { topic: 'organizations' }, name: 'lists organizations with NSF down' },
      {
        expected: { entries: [] },
        input: { contains: 'astrology', topic: 'coverage' },
        name: 'returns a page without results',
      },
    ],
  });
});
