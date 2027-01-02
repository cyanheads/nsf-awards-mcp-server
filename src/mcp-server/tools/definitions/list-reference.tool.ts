/**
 * @fileoverview Explains the codes, query syntax, fields, and coverage behind the other tools.
 * @module mcp-server/tools/definitions/list-reference.tool
 */

import { type Context, tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline, markdown } from '@cyanheads/mcp-ts-core/utils';
import type { AwardDetail } from '@/services/nsf/award-mapper.js';
import { plainLetters } from '@/services/nsf/fold-name.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import { rewriteQuery } from '@/services/nsf/query-grammar.js';
import {
  ASSISTANCE_LISTINGS,
  AWARD_TYPES,
  type AwardType,
  retiredAlnNote,
} from '@/services/nsf/reference-data.js';
import { renderTable } from '../render-table.js';

const EntrySchema = z
  .object({
    value: z
      .string()
      .describe('Code, filter value, example query, or field name, or what the entry is about.'),
    name: z.string().optional().describe('What the code stands for.'),
    details: z
      .string()
      .optional()
      .describe(
        'What to know about it. For an organization, the filter that takes its code, followed by any former names that resolve to it.',
      ),
    directorate: z.string().optional().describe('Abbreviation of the directorate of a division.'),
    created_2026: z
      .literal(true)
      .optional()
      .describe('Set on a division created in the 2026 reorganization.'),
  })
  .describe('One entry.');

type Entry = z.infer<typeof EntrySchema>;

// --- Topics --------------------------------------------------------------------------------------

/** What sets each type apart, or `undefined` where the name already says all there is to say. */
const AWARD_TYPE_NOTES: Record<AwardType, string | undefined> = {
  'Standard Grant': 'Support for a set period, with no stated plan to add more.',
  GAA: "NSF's documentation lists this type without explaining it.",
  'Continuing Grant':
    'Funded in steps, usually a year at a time, so obligated_amount grows while NSF adds more.',
  'Cooperative Agreement': 'Like a grant, but with NSF substantially involved in the work.',
  'Interagency Agreement': 'Agreement with another federal agency.',
  Contract: 'Purchase of goods or services.',
  'Fixed Amount Award': 'A set amount, paid without regard to actual costs.',
  'Fellowship Award':
    'Held by a fellow in their own name, or by a university that supports fellows. Cannot be sent with performance_district.',
  'Contract-BOA/Task Order': 'Order placed under a basic ordering agreement.',
  'Contract Interagency Agreement': undefined,
};

/** Queries with what each finds. How NSF gets it, or why it is refused, comes from the rewrite. */
const QUERY_EXAMPLES: ReadonlyArray<{ meaning?: string; query: string }> = [
  { query: 'coral reef bleaching', meaning: 'Every word must appear.' },
  { query: '"coral reef" bleaching', meaning: 'Quotes keep words together as a phrase.' },
  {
    query: '("machine learning" OR "deep learning") climate',
    meaning: 'Either phrase, along with climate.',
  },
  {
    query: 'quantum sensing NOT computing',
    meaning: 'Both words, leaving out awards that mention computing.',
  },
  { query: '(climate OR ocean) NOT policy', meaning: 'Either word, never with policy.' },
  {
    query: 'climat*',
    meaning: '* stands for any ending, so this finds climate and climatology.',
  },
  { query: 'wom?n', meaning: '? stands for one letter, so this finds woman and women.' },
  {
    query: 'dark matter?',
    meaning: 'A trailing ? on a word is searched both as a wildcard and without it.',
  },
  {
    query: 'self-assembly?',
    meaning: 'A trailing ? after punctuation, quotes, or parentheses is removed.',
  },
  {
    query: 'machine-learning',
    meaning: 'A word with a hyphen is searched as a phrase, so this finds machine learning too.',
  },
  { query: 'CO₂', meaning: 'A small digit is searched full size.' },
  {
    query: '"El Niño"',
    meaning:
      'An accent or apostrophe is searched in its other spellings too, so this finds El Nino. El Nino does not find El Niño.',
  },
  {
    query: 'title:quantum',
    meaning:
      'NSF has no field prefixes, so this is searched as text. Use title_only or another named input.',
  },
  { query: 'climate or ocean' },
  { query: 'climate OR ocean NOT policy' },
  { query: 'NOT policy' },
  { query: 'ice AND ...' },
  { query: 'ice NOT and snow' },
  { query: '-computing' },
  { query: 'nano-*' },
];

/** Fields of an award record. */
const AWARD_FIELDS = {
  pi_id:
    "NSF's nine-digit ID for the lead investigator, kept as a string with leading zeros. It identifies the lead PI, who can differ from a co-PI searched for or remain a former PI after a transfer. One ID is one person, though NSF gave some investigators two. Absent on pre-1976 awards and some contracts and fellowships; NSF does not filter by it.",
  obligated_amount:
    'Dollars NSF has committed so far, not dollars spent. The yearly sum accounts for money NSF took back. It also applies when it exceeds the reported total by no more than rounding allows. A larger excess or missing lines leave the reported total without a yearly split. Absent when no figure can be read.',
  reported_obligated:
    "NSF's own total, which can keep money it took back. min_obligated, max_obligated and size facets use this figure. Search shows it only when it differs from obligated_amount. It appears whenever available in full records and SQL tables.",
  obligations_by_fiscal_year:
    "Dollars committed in each federal fiscal year, which runs October through September and is named for the year it ends. A year is negative when NSF took back more than it committed. Empty when yearly lines are missing or their sum exceeds NSF's total by more than rounding allows.",
  estimated_total:
    'Dollars NSF expected the award to reach when it made it. Supplements can take obligated_amount past it. Absent when NSF gives none.',
  award_date: 'Day NSF made the award. Absent on most awards from before 1976.',
  start_date: 'First day of the award period, which can be after award_date.',
  expiration_date: 'Last day of the award period. It moves when NSF extends the award.',
  latest_amendment_date: 'Day NSF last amended the award, as when it adds money or time.',
  active:
    'True until expiration_date passes. An award that has not started is active, and one NSF ended early can still be.',
  terminated:
    'True when NSF marks the award as ended early. obligated_amount can still show the full award. Reinstated awards seem to lose the mark.',
  nsf_status_note: "NSF's words for that mark, such as Administratively Terminated Award.",
} satisfies Partial<Record<keyof AwardDetail, string>>;

/** Fields of an analysis. */
const ANALYSIS_FIELDS = {
  fiscal_year:
    'In nsf_analyze_funding, totals and breakdowns count only money NSF committed in that federal fiscal year, October through September. Awards with a zero net for the year are excluded. See unsplit_awards for money without a year. Choose from 1978, because earlier records are incomplete, to the year in progress, which is not final.',
  obligated_total:
    'obligated_amount added up over the chosen awards. Date filters choose awards, not dollars, so this is their whole-life money. With fiscal_year, only what NSF committed in that year.',
  by_obligation_year:
    'Dollars of the chosen awards by the fiscal year NSF committed them. Date filters can omit awards. For one year, send fiscal_year and no date filter. For a trend, send the first day of the first year as expiration_date_from and no other date filter or status. This can miss commitments recorded after expiration and money without a yearly split (unallocated_amount).',
  by_award_year:
    'Dollars of the awards made in each fiscal year, whenever the money was committed. With fiscal_year, only what was committed in that year.',
  unallocated_amount:
    'Dollars that NSF gives no usable year for. With by_obligation_year it adds to obligated_total. Absent with fiscal_year, which has unsplit_awards instead.',
  unsplit_awards:
    'With fiscal_year, the awards whose money NSF gives no usable year for, and their whole-life dollars. Some of it can belong to the year asked for, so it is in no other figure.',
  largest_awards:
    'The awards with the most of the money in obligated_total, largest first, and equal ones by award number. The list ends at 500 awards; awards_totaled counts them all. An award to an individual has no awardee here.',
  collaborative_awards:
    'Totaled awards with a collaborative title. If partner awards are in the set, projects are fewer than awards. Each institution has its own award, so dollars are not counted twice.',
};

const WITHHELD = {
  'awardee.kind':
    'organization, or person when someone holds the award in their own name, as fellows do. The city of a person is withheld, and performance_site gives only a host institution (name only in search rows; with state and country in full records and SQL).',
  '[email withheld]':
    "Stands in text where an email address was, as [phone withheld] does for a phone number. NSF's contact and street-address fields are never returned.",
};

const COVERAGE = {
  'Funded awards only':
    'NSF does not publish declined proposals, reviewers, or reviews, so a success rate cannot be worked out from awards. NSF publishes its own funding rates at https://www.nsf.gov/about/nsf-by-the-numbers.',
  'Money committed, not spent':
    'USAspending has what was paid. It files a grant under its award number, as in ASST_NON_1420634_049.',
  'Collaborative awards':
    'NSF funds each institution on a collaborative project separately, usually under one title. If partner awards occur together, projects are fewer than awards. NSF does not link partners. Search the title in quotes with title_only: true to look for them.',
  'Awards before 1976':
    'Most, about 111,000, have only a title, awardee, state, amount, and start and expiration dates. Filters on award date, award type, person, program, directorate, division, country, or place of performance miss them; choose them by start_date_to, such as 1975-12-31.',
  'Awards before 1990':
    'Few have an abstract, so query can miss them. Some also lack initiative codes or an ALN, and filters on those miss them too.',
  '10,000 matches':
    "nsf_search_awards serves the first 10,000 matches and nsf_analyze_funding totals at most 25,000 awards. Split a larger set by start_date_from and start_date_to; only a part without start_date_from holds the awards whose start date NSF does not know. A set for one fiscal_year is narrowed by directorate, division, or state instead. Past 3,000 matches NSF's count can be off slightly.",
  'Reuse and credit':
    'Award data and abstracts are in the public domain. Publications belong to their publishers, so only citations and links are returned. Credit: Courtesy: U.S. National Science Foundation.',
};

const TOPICS = [
  'organizations',
  'award_types',
  'assistance_listings',
  'query_syntax',
  'fields',
  'coverage',
] as const;

/** Topics that need no request. */
const FIXED_TOPICS: Record<Exclude<(typeof TOPICS)[number], 'organizations'>, Entry[]> = {
  award_types: AWARD_TYPES.map((value) => ({ value, details: AWARD_TYPE_NOTES[value] })),
  assistance_listings: ASSISTANCE_LISTINGS.map(({ aln, title }) => ({
    value: aln,
    name: title,
    details: retiredAlnNote(aln),
  })),
  query_syntax: QUERY_EXAMPLES.map(({ meaning, query }) => ({
    value: query,
    details: explainQuery(query, meaning),
  })),
  fields: toEntries({ ...AWARD_FIELDS, ...ANALYSIS_FIELDS, ...WITHHELD }),
  coverage: toEntries(COVERAGE),
};

function toEntries(meanings: Record<string, string>): Entry[] {
  return Object.entries(meanings).map(([value, details]) => ({ value, details }));
}

/** Says what the query does in the words of the code that rewrites it. */
function explainQuery(query: string, meaning: string | undefined): string {
  const rewrite = rewriteQuery(query);
  if (!rewrite.ok) return `Refused: ${rewrite.message}`;
  return [meaning, ...rewrite.notices, rewrite.sent !== query && `Sent to NSF as: ${rewrite.sent}`]
    .filter(Boolean)
    .join(' ');
}

const BUNDLED_LIST =
  "NSF's live list has not been read yet, so these are its codes as of December 2026.";

async function listOrganizations(ctx: Context): Promise<{ entries: Entry[]; notice?: string }> {
  const { client, organizations } = getNsfServices();
  const list = await organizations.load(client.startCall(ctx));
  const entries = list
    .entries()
    .map(({ code, directorate, formerNames, isFrom2026, label, level }) => ({
      value: code,
      name: label,
      details: formerNames
        ? `${level}; formerly ${formerNames.map(({ abbreviation, name }) => `${abbreviation} (${name})`).join(', ')}`
        : level,
      directorate,
      created_2026: isFrom2026 || undefined,
    }));
  return list.isBundled ? { entries, notice: BUNDLED_LIST } : { entries };
}

/** Everything `contains` can find in an entry. */
function textOf({ created_2026, details, directorate, name, value }: Entry): string {
  return searchable(
    [value, name, details, directorate, created_2026 && 'created 2026'].filter(Boolean).join(' '),
  );
}

/** NSF writes `&` and drops commas and accents where a caller may not, so none may cost a match. */
function searchable(text: string): string {
  return plainLetters(text).toLowerCase().replaceAll('&', ' and ').replaceAll(',', ' ');
}

const QUOTES = new Map([
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
  ['«', '»'],
  ['‹', '›'],
]);

/** Splitting only the filter finds both spaced and dashed names while leaving literal dashes searchable. */
function filterWords(text: string): string[] {
  const phrase =
    text.length >= 2 && QUOTES.get(text.charAt(0)) === text.at(-1) ? text.slice(1, -1) : text;
  return searchable(phrase)
    .replace(/(?<=[\p{L}\p{N}])[\s\p{Pd}]+(?=[\p{L}\p{N}])/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

// --- Tool ----------------------------------------------------------------------------------------

/** One column for each field of an entry. */
const COLUMNS: ReadonlyArray<{ title: string; toCell: (entry: Entry) => string }> = [
  { title: 'Value', toCell: ({ value }) => markdown().inlineCode(value).build() },
  { title: 'Name', toCell: ({ name = '' }) => escapeMarkdownInline(name) },
  { title: 'Details', toCell: ({ details = '' }) => escapeMarkdownInline(details) },
  { title: 'Directorate', toCell: ({ directorate = '' }) => escapeMarkdownInline(directorate) },
  { title: 'Created 2026', toCell: ({ created_2026 }) => (created_2026 ? 'yes' : '') },
];

export const listReferenceTool = tool('nsf_list_reference', {
  title: 'Look up NSF codes and terms',
  description:
    "Explain the codes, fields, and limits behind these tools. organizations lists NSF directorates and divisions with their codes, notes former names, and marks those created in the 2026 reorganization. award_types and assistance_listings list valid filter values. query_syntax shows what query accepts, with examples. fields says what each money, date, and status field means. coverage says what NSF's database holds and leaves out.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    topic: z.enum(TOPICS).describe('What to explain.'),
    contains: z
      .string()
      .optional()
      .describe(
        'Keep entries that hold all these words in any order. Outer quotes are optional. Commas and dashes between words separate them.',
      ),
  }),
  output: z.object({
    topic: z.enum(TOPICS).describe('Topic explained.'),
    entries: z.array(EntrySchema).describe('Every entry, or those that hold the words asked for.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('What to know about this list, or to try next.'),
  },

  errors: [
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'contains has no terms after removing outer quotes and commas.',
      recovery: 'Send a search term or omit contains to list the whole topic.',
    },
  ],

  async handler({ contains = '', topic }, ctx) {
    const filter = contains.trim();
    const words = filterWords(filter);
    if (filter && words.length === 0) throw ctx.fail('invalid_filter');
    const list =
      topic === 'organizations'
        ? await listOrganizations(ctx)
        : { entries: FIXED_TOPICS[topic], notice: undefined };
    const entries = list.entries.filter((entry) => {
      const text = textOf(entry);
      return words.every((word) => text.includes(word));
    });
    const notice = [
      list.notice,
      entries.length === 0 &&
        'No entry matches. Call again without contains to see the whole topic.',
    ]
      .filter(Boolean)
      .join(' ');
    if (notice) ctx.enrich({ notice });
    return { topic, entries };
  },

  format: ({ entries, topic }) => {
    const columns = COLUMNS.filter(({ toCell }) => entries.some((entry) => toCell(entry) !== ''));
    const parts = [`**Topic:** ${topic} · **Entries:** ${entries.length}`];
    if (entries.length > 0)
      parts.push(
        renderTable(
          columns.map(({ title }) => title),
          entries.map((entry) => columns.map(({ toCell }) => toCell(entry))),
        ),
      );
    return [{ type: 'text', text: parts.join('\n\n') }];
  },
});
