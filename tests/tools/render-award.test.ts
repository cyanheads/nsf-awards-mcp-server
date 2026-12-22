/**
 * @fileoverview Tests for the Markdown that award tools share. Full records are covered through
 * `nsf_get_awards`.
 * @module tests/tools/render-award.test
 */

import { describe, expect, it } from 'vitest';
import {
  renderAppliedFilters,
  renderNotice,
  renderSummary,
  unreadableMoneyNotice,
} from '@/mcp-server/tools/render-award.js';
import { readAwardRow, toSummary } from '@/services/nsf/award-mapper.js';
import { type RawAward, rawAward, rawFellow } from '../helpers/award-rows.js';
import { leavesOf, unescapeMarkdown } from '../helpers/tool-results.js';

function read(raw: RawAward) {
  const result = readAwardRow(raw);
  if (!result) throw new Error('The row was not read as an award.');
  return result.row;
}

describe('renderSummary', () => {
  it('shows every value of an award', () => {
    const award = toSummary(
      read(
        rawAward({
          pi: ['Avery Q Lindqvist null', 'Noor Vasquez-Hale (Former) null'],
          projectOutComesReport: '<p>Corals recover.</p>',
        }),
      ),
    );
    const text = unescapeMarkdown(renderSummary(award));
    for (const { path, value } of leavesOf(award)) {
      if (typeof value === 'boolean') continue;
      expect(text, path).toContain(path === '/obligated_amount' ? '$500,000' : String(value));
    }
    expect(text).toMatch(/Active:\W+yes.*Terminated:\W+no/);
    expect(text).toMatch(/Outcomes report:\W+yes/);
  });

  it('is a linked heading, five lines, and the snippet', () => {
    const [heading, ...rest] = renderSummary(toSummary(read(rawAward()))).split('\n');
    expect(heading).toBe(
      '### [Coral reef recovery after bleaching](<https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2400001>)',
    );
    expect(rest).toHaveLength(7);
    expect(rest.slice(0, 4).every((line) => line.endsWith('\\'))).toBe(true);
    expect(rest.slice(5)).toEqual([
      '',
      'This project measures how coral reefs recover after bleaching.',
    ]);
  });

  it('shows a fellow without a city', () => {
    expect(renderSummary(toSummary(read(rawFellow())))).toContain(
      'Marisol Vantongeren (person, VT)',
    );
  });

  it('keeps a snippet from acting as Markdown', () => {
    const award = toSummary(
      read(rawAward({ abstractText: '# Reefs *now* [here](https://example.com)' })),
    );
    expect(renderSummary(award)).toMatch(
      /\n\\# Reefs \\\*now\\\* \\\[here\\\]\(https:\/\/example\.com\)$/,
    );
  });

  it('ends after the lines without an abstract', () => {
    expect(renderSummary(toSummary(read(rawAward({ abstractText: '' }))))).not.toContain('\n\n');
  });

  it('uses the number as the link text of an award with a blank title', () => {
    expect(renderSummary(toSummary(read(rawAward({ title: ' ' }))))).toMatch(/^### \[2400001\]\(/);
  });
});

describe('unreadableMoneyNotice', () => {
  const unreadable = (id: string) => read(rawAward({ fundsObligatedAmt: 'pending', id }));

  it('is absent when every figure could be read', () => {
    expect(unreadableMoneyNotice([])).toBeUndefined();
    // An award without any money field is not an unreadable one.
    expect(
      unreadableMoneyNotice([
        read(rawAward()),
        read(rawAward({ fundsObligated: [], fundsObligatedAmt: '' })),
      ]),
    ).toBeUndefined();
  });

  it('names one award', () => {
    expect(unreadableMoneyNotice([read(rawAward()), unreadable('1234567')])).toBe(
      "NSF's money field could not be read for 1234567; see its award page.",
    );
  });

  it('names several', () => {
    expect(unreadableMoneyNotice([unreadable('1234567'), unreadable('1234568')])).toMatch(
      /1234567.*1234568/,
    );
  });
});

describe('renderNotice', () => {
  it('quotes a notice with its marks escaped', () => {
    expect(renderNotice('Write (climate OR *ocean*).\n# Now')).toBe(
      '> Write (climate OR \\*ocean\\*).\\\n> \\# Now',
    );
  });

  it('is empty without one', () => {
    expect(renderNotice(undefined)).toBe('');
  });
});

describe('renderAppliedFilters', () => {
  it('lists each filter with its value, escaped, and leaves out unset ones', () => {
    const text = renderAppliedFilters({
      awardee_states: ['WA', 'OR'],
      person_last_name: undefined,
      query: 'climat* AND ocean',
      status: 'any',
      title_only: true,
    });
    expect(text).toContain('climat\\* AND ocean');
    const plain = unescapeMarkdown(text);
    for (const part of ['awardee_states WA, OR', 'query climat* AND ocean', 'title_only true'])
      expect(plain).toContain(part);
    expect(plain).not.toMatch(/person_last_name|undefined/);
  });
});
