/**
 * @fileoverview Tests for the Markdown that award tools share. Full records are covered through
 * `nsf_get_awards`.
 * @module tests/tools/render-award.test
 */

import { describe, expect, it } from 'vitest';
import {
  outcomesNotice,
  renderAppliedFilters,
  renderDetail,
  renderNotice,
  renderSummary,
  unreadableMoneyNotice,
} from '@/mcp-server/tools/render-award.js';
import { readAwardRow, toDetail, toSummary } from '@/services/nsf/award-mapper.js';
import { cutReport, type RawAward, rawAward, rawFellow, rawReport } from '../helpers/award-rows.js';
import { rawPublication } from '../helpers/publication-rows.js';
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

  it('is a linked heading, six lines when performance_site is present, and the snippet', () => {
    const [heading, ...rest] = renderSummary(toSummary(read(rawAward()))).split('\n');
    expect(heading).toBe(
      '### [Coral reef recovery after bleaching](<https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2400001>)',
    );
    expect(rest).toHaveLength(8);
    expect(rest.slice(0, 5).every((line) => line.endsWith('\\'))).toBe(true);
    expect(rest[5]).toBe('**Performance site:** Northfield State University');
    expect(rest.slice(6)).toEqual([
      '',
      'This project measures how coral reefs recover after bleaching.',
    ]);
  });

  it('shows program officer and omits performance site for a fellow at home, and shows host site for a fellow at a host', () => {
    const home = renderSummary(toSummary(read(rawFellow())));
    expect(home).toContain('Marisol Vantongeren (person, VT, United States)');
    expect(home).toContain('**Program officer:** Morgan Tellier');
    expect(home).not.toContain('Performance site');
    // Without performance_site, five metadata lines precede the blank line and snippet.
    const [, ...homeRest] = home.split('\n');
    expect(homeRest).toHaveLength(7);

    const host = renderSummary(
      toSummary(read(rawFellow({ perfLocation: 'Riverbend *Host* Institute' }))),
    );
    expect(host).toContain('**Performance site:** Riverbend \\*Host\\* Institute');
  });

  it('renders program officer and performance site once each in renderDetail', () => {
    const text = renderDetail(toDetail(read(rawAward()), []));
    expect(text.match(/\*\*Program officer:\*\*/g)).toHaveLength(1);
    expect(text.match(/\*\*Performance site:\*\*/g)).toHaveLength(1);
    expect(text).toContain('**Program officer:** Morgan Tellier');
    expect(text).toContain(
      '**Performance site:** Northfield State University, NORTHFIELD, WA, United States',
    );
  });

  it('shows the country of an awardee, and nothing in its place without one', () => {
    const abroad = { awardeeCity: 'OXFORD', awardeeName: 'University of Oxford' };
    const shown = (awardeeCountryCode: string) =>
      renderSummary(
        toSummary(read(rawAward({ ...abroad, awardeeCountryCode, awardeeStateCode: '' }))),
      );
    expect(shown('UK')).toContain('University of Oxford (organization, OXFORD, United Kingdom)');
    expect(shown('')).toContain('University of Oxford (organization, OXFORD)');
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

  it('renders managing_program_code beside managing_program_name, or bare when unnamed', () => {
    const named = renderSummary(toSummary(read(rawAward({ managingPec: '191Y00' }))));
    expect(named).toContain('**Managing program:** 191Y00 Racial Equity in STEM Ed');

    const detailNamed = renderDetail(toDetail(read(rawAward({ managingPec: '191Y00' })), []));
    expect(detailNamed).toContain('**Managing program:** 191Y00 Racial Equity in STEM Ed');

    const bare = renderSummary(toSummary(read(rawAward({ managingPec: '370Y00' }))));
    expect(bare).toContain('**Managing program:** 370Y00 · **Programs:**');

    const escaped = renderSummary(
      toSummary(read(rawAward({ fundProgramName: 'A *Star* Program', managingPec: '165000' }))),
    );
    expect(escaped).toContain('**Managing program:** 165000 A \\*Star\\* Program');
  });

  it('renders PI ID on the people line when present, even without PI, and omits it when absent', () => {
    const withBoth = renderSummary(toSummary(read(rawAward({ piId: '000197912' }))));
    expect(withBoth).toContain('**PI:** Avery Q Lindqvist · **PI ID:** 000197912 · **Co-PIs:**');
    const detailWithBoth = renderDetail(toDetail(read(rawAward({ piId: '000197912' })), []));
    expect(detailWithBoth).toContain(
      '**PI:** Avery Q Lindqvist · **PI ID:** 000197912 · **Co-PIs:**',
    );

    const orphan = renderSummary(
      toSummary(read(rawAward({ coPDPI: [], pdPIName: '', pi: [], piId: '000252612' }))),
    );
    expect(orphan).toContain('**PI:** not given · **PI ID:** 000252612\\');

    const withoutId = renderSummary(toSummary(read(rawAward({ piId: '' }))));
    expect(withoutId).toContain('**PI:** Avery Q Lindqvist · **Co-PIs:**');
    expect(withoutId).not.toContain('PI ID');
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

describe('an outcomes report', () => {
  const REPORTS = {
    cut: cutReport(rawReport(`<p>${'Reefs recover. '.repeat(400)}</p>`)),
    emptied: cutReport(rawReport(`<!--${'mso '.repeat(1_200)}-->`)),
    none: undefined,
    whole: rawReport('<p>Reefs recover.</p>'),
  };
  const award = (kind: keyof typeof REPORTS, id = '2400001') =>
    toDetail(read(rawAward({ id, projectOutComesReport: REPORTS[kind] })), ['project_outcomes']);

  it.each([
    ['cut', /\n\n\*\*Project outcomes report \(cut off by NSF\)\*\*\n\n> Reefs recover\. /],
    ['emptied', /\n\n\*\*Project outcomes report \(cut off by NSF\)\*\*$/],
    ['whole', /\n\n\*\*Project outcomes report\*\*\n\n> Reefs recover\.\n>/],
  ] as const)('that is %s has its own heading', (kind, end) => {
    expect(renderDetail(award(kind))).toMatch(end);
  });

  it('that does not exist has no heading', () => {
    expect(renderDetail(award('none'))).not.toContain('Project outcomes report');
  });

  const EMPTY_CUT = (ids: string) =>
    `NSF has an outcomes report for ${ids}, but cut it before any text; its API returns none of it.`;
  const PARTIAL_CUT = (ids: string) =>
    `NSF cut off the outcomes report of ${ids}; its API does not have the rest.`;

  it('is spoken of when NSF cut it or when no award has one', () => {
    expect(outcomesNotice([award('cut'), award('emptied', '2400002')])).toBe(
      `${PARTIAL_CUT('2400001')} ${EMPTY_CUT('2400002')}`,
    );
    expect(outcomesNotice([award('none'), award('emptied', '2400002')])).toBe(EMPTY_CUT('2400002'));
    expect(outcomesNotice([award('cut'), award('cut', '2400002')])).toBe(
      PARTIAL_CUT('2400001, 2400002'),
    );
    expect(outcomesNotice([award('emptied'), award('emptied', '2400002')])).toBe(
      EMPTY_CUT('2400001, 2400002'),
    );
    expect(outcomesNotice([award('none'), award('none', '2400002')])).toBe(
      'None of these awards has an outcomes report yet.',
    );
    expect(outcomesNotice([award('none'), award('whole', '2400002')])).toBeUndefined();
  });
});

describe('renderDetail publications paging', () => {
  it('escapes Markdown in each DOI of a citation', () => {
    const record = toDetail(read(rawAward({ jrnl: [{}] })), ['publications']);
    record.publications = [{ doi: '10.5555/a', additional_dois: ['10.5555/[b]', '10.5555/c*d'] }];
    expect(renderDetail(record)).toContain(
      'doi:10.5555/a · doi:10.5555/\\[b\\] · doi:10.5555/c\\*d',
    );
  });

  const pubs = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      rawPublication({ artTitl: `Paper ${i + 1}`, parPblcId: String(10_500_001 + i) }),
    );

  it('shows full count without next offset when all citations fit', () => {
    const record = toDetail(read(rawAward({ jrnl: pubs(2) })), ['publications'], {
      limit: 100,
      offset: 0,
    });
    const text = renderDetail(record);
    expect(text).toContain('**Publications: 2**');
    expect(text).not.toContain('Next publications offset');
  });

  it('shows slice count and unformatted publications_next_offset when more citations remain', () => {
    const record = toDetail(read(rawAward({ jrnl: pubs(1_050) })), ['publications'], {
      limit: 100,
      offset: 900,
    });
    expect(record.publications_next_offset).toBe(1_000);
    const text = renderDetail(record);
    expect(text).toContain('**Publications: 100 of 1050** · **Next publications offset:** 1000');
    const plain = unescapeMarkdown(text);
    expect(plain).toContain(String(record.publications_next_offset));
  });

  it('shows slice count without next offset on the last page or past the end', () => {
    const last = toDetail(read(rawAward({ jrnl: pubs(25) })), ['publications'], {
      limit: 10,
      offset: 20,
    });
    expect(renderDetail(last)).toContain('**Publications: 5 of 25**');
    expect(renderDetail(last)).not.toContain('Next publications offset');

    const past = toDetail(read(rawAward({ jrnl: pubs(25) })), ['publications'], {
      limit: 10,
      offset: 30,
    });
    const pastText = renderDetail(past);
    expect(pastText).toContain('**Publications: 0 of 25**');
    expect(pastText).not.toContain('Next publications offset');
    expect(pastText).not.toContain('\n- ');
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
