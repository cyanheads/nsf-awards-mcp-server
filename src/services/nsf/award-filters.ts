/**
 * @fileoverview The award filters shared by every tool that selects awards: their input schema,
 * and their normalization.
 * @module services/nsf/award-filters
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { ErrorFactoryOptions } from '@cyanheads/mcp-ts-core/errors';
import { isAwardNumbers } from './award-numbers.js';
import { hasContacts } from './contact-details.js';
import { countriesCalled } from './countries.js';
import { explainFilters } from './filter-notices.js';
import { toParameters } from './filter-parameters.js';
import { plainLetters } from './fold-name.js';
import type { CategoryRequest, NsfParameter } from './nsf-client.js';
import type { OrganizationLevel, OrganizationList } from './organizations.js';
import type { Program, ProgramResolution } from './programs.js';
import { MAX_QUERY_LENGTH, rewriteQuery } from './query-grammar.js';
import { AWARD_TYPES, FELLOWSHIP, STATES } from './reference-data.js';
import {
  institutionApostrophes,
  plainDashes,
  searchableText,
  straightApostrophes,
  unquoted,
} from './spellings.js';

const STATUSES = ['any', 'active', 'expired', 'terminated'] as const;

/** Most characters of any filter but `query`. The longest name NSF gives an awardee has under 100. */
const MAX_TEXT_LENGTH = 300;
/** Most entries of a list filter: more than there are states, and than anyone names programs. */
const MAX_LIST_ENTRIES = 100;

// --- Input ---------------------------------------------------------------------------------------

/** For the front of an optional string input, since some clients send blanks for what they leave out. */
export const blankAsUnset = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/** For the front of a list input, since a lone string can only be a list of one. Blank is unset. */
export function loneAsList(value: unknown): unknown {
  const sent = blankAsUnset(value);
  return typeof sent === 'string' ? [sent] : sent;
}

/** A string input where blank means unset. */
export function optionalText(description: string) {
  return z.preprocess(blankAsUnset, z.string().trim().optional()).describe(description);
}

/** One of `values` in any letter case, where blank means unset. */
export function optionalChoice<const T extends readonly [string, ...string[]]>(
  values: T,
  description: string,
) {
  return z
    .preprocess((value) => {
      if (typeof value !== 'string') return value;
      const wanted = value.trim().toLowerCase();
      if (wanted === '') return;
      return values.find((choice) => choice.toLowerCase() === wanted) ?? value;
    }, z.enum(values).optional())
    .describe(description);
}

const textList = (description: string) =>
  z.preprocess(loneAsList, z.array(z.string()).optional()).describe(description);
const dollars = (description: string) =>
  z.preprocess(blankAsUnset, z.number().int().min(0).optional()).describe(description);
const flag = (description: string) =>
  z.preprocess(blankAsUnset, z.boolean().optional()).describe(description);

/**
 * Filters of a set of awards. `status` and `include_co_pi` have no schema default, so a caller that
 * left one out can be told from one that sent it; {@link normalizeFilters} applies the default.
 */
export const awardFilterShape = {
  query: optionalText(
    'Words to find in the title or abstract. Words are joined with AND. Use "quoted phrases", * and ? wildcards, OR, NOT, and parentheses. AND in any case needs a term on each side. Quote "and" to search it as a word. Example: ("machine learning" OR "deep learning") climate. A word matches only as written: microb* finds microbe, microbes, and microbial. A trailing ? on a word is also searched without it, and after punctuation, quotes, or parentheses is removed. An accented word is also searched without its accents: El Niño finds El Nino, not the reverse. Names, places, and award numbers have their own inputs.',
  ),
  title_only: flag('Match query against titles only. Needs query.'),
  person_last_name: optionalText(
    "Investigator's last name, in full. Matches by name only, so different people can share a result. Muñoz finds Munoz and O'Brien finds OBrien, not the reverse.",
  ),
  person_first_name: optionalText(
    "Investigator's first name as NSF records it, such as Christopher, not Chris. One letter finds every first name that starts with it. José finds Jose and D'Arcy finds DArcy, not the reverse. Needs person_last_name.",
  ),
  include_co_pi: flag('Also match co-investigators when a person name is given. Default true.'),
  program_officer: optionalText(
    'Name of the NSF program officer; Last, First is normalized to First Last. A last name alone works and can match several officers. Accents and apostrophes are searched only as typed; NSF records most without accents and some without apostrophes.',
  ),
  awardee_name: optionalText(
    "Organization that received the award, as a phrase from the name NSF records, such as University of California-Berkeley. A leading The is stripped and common official names that differ from NSF's filing are mapped; short names such as UC Berkeley and MIT find other organizations or none.",
  ),
  awardee_uei: optionalText(
    "Direct recipient's Unique Entity ID (12 ASCII letters or digits). Exact, unlike awardee_name, but many older awards have none.",
  ),
  awardee_parent_uei: optionalText(
    "Parent organization's Unique Entity ID (12 ASCII letters or digits). Copy awardee.parent_uei from a search result or nsf_get_awards. Only awards with that recorded parent match. With awardee_uei, both IDs must match.",
  ),
  awardee_country: optionalText(
    "Awardee's country, by its name in English, such as United Kingdom. A two-letter code works too, unless it means one country in NSF's list and another in ISO 3166, as AU does. US territories go in awardee_states. NSF gives no country for most awards from before 1976.",
  ),
  awardee_states: textList("Two-letter codes of the awardee's state or territory. Any may match."),
  performance_site: optionalText(
    'Institution where the work is done, as a phrase from the name NSF records, such as Oak Ridge National Laboratory. A leading The is stripped. Never a city. Finds fellows at a host institution, which NSF gives for most who started in 2012 or later and almost none before. Awards from before 1976 have no site. Cannot be sent with performance_district.',
  ),
  performance_state: optionalText(
    "Two-letter code of the state where the work is done, which can differ from the awardee's state.",
  ),
  performance_country: optionalText(
    "Country where the work is done, by its name in English, which can differ from the awardee's country. A two-letter code works too unless ambiguous between NSF's FIPS 10-4 codes and ISO 3166; US territories go in performance_state.",
  ),
  performance_district: optionalText(
    'Congressional district where the work is done, such as WA07. Use 00 for an at-large seat. Leaves out awards to individuals, such as fellowships, which NSF often files under a home address, so it cannot be sent with person_last_name, performance_site, or award_type Fellowship Award.',
  ),
  directorate: optionalText('NSF directorate, by abbreviation (MPS), name, or 8-digit code.'),
  division: optionalText(
    'NSF division, by abbreviation (MMS), name, or 8-digit code. NSF renumbered its divisions in 2026, so one field can have an old and a new code; nsf_list_reference topic organizations shows both.',
  ),
  programs: textList(
    'NSF programs or NSF-wide initiatives, by name, acronym, or code: Computational Mathematics, LTER, CAREER, 127100, 1045. Any listed program may match, including one that only co-funds the award, and any listed initiative; with both kinds, an award must match one of each. applied_filters shows every code used.',
  ),
  aln: optionalText('Assistance Listing Number, such as 47.049.'),
  award_type: optionalChoice(
    AWARD_TYPES,
    'Kind of award, such as Standard Grant or Fellowship Award.',
  ),
  status: optionalChoice(
    STATUSES,
    'active and expired compare the expiration date with today, so active includes awards that have not started and some that NSF ended early. terminated finds awards NSF ended early. Default any.',
  ),
  min_obligated: dollars(
    "Smallest amount obligated so far, in dollars, inclusive. Compares NSF's reported figure.",
  ),
  max_obligated: dollars(
    "Largest amount obligated so far, in dollars, inclusive. Compares NSF's reported figure.",
  ),
  award_date_from: optionalText(
    'Earliest award date. Federal fiscal year 2025 is 2024-10-01 to 2025-09-30.',
  ),
  award_date_to: optionalText(
    'Latest award date. Federal fiscal year 2025 is 2024-10-01 to 2025-09-30.',
  ),
  start_date_from: optionalText('Earliest start date (YYYY-MM-DD).'),
  start_date_to: optionalText('Latest start date (YYYY-MM-DD).'),
  expiration_date_from: optionalText('Earliest expiration date (YYYY-MM-DD).'),
  expiration_date_to: optionalText('Latest expiration date (YYYY-MM-DD).'),
};

export type AwardFilterInput = z.output<z.ZodObject<typeof awardFilterShape>>;

// --- Applied filters -----------------------------------------------------------------------------

const appliedText = (description: string) => z.string().optional().describe(description);

const ProgramSchema = z
  .object({
    code: z.string().describe('Code used.'),
    kind: z
      .enum(['program', 'initiative'])
      .describe('program for a budget line that funds awards, initiative for a tag across them.'),
    name: z
      .string()
      .optional()
      .describe("NSF's name for it. Absent for a code NSF's program lists do not name."),
  })
  .describe('One program or initiative.');

/** The filters as understood: codes resolved, values normalized, defaults filled in. */
export const AppliedFiltersSchema = z.object({
  query: appliedText('Query as sent to NSF.'),
  title_only: z.literal(true).optional().describe('Set when only titles were searched.'),
  person_last_name: appliedText(
    'Last name. One word with an accent or apostrophe was also searched without it.',
  ),
  person_first_name: appliedText(
    'First name. One word with an accent or apostrophe was also searched without it.',
  ),
  include_co_pi: z.boolean().optional().describe('Whether co-investigators matched too.'),
  program_officer: appliedText('Program officer.'),
  awardee_name: appliedText('Awardee phrase as sent to NSF, without accents.'),
  awardee_uei: appliedText('Awardee UEI.'),
  awardee_parent_uei: appliedText('Recorded parent organization UEI.'),
  awardee_country: appliedText('Awardee country.'),
  awardee_states: z.array(z.string()).optional().describe('Awardee states.'),
  performance_site: appliedText(
    'Phrase as sent to NSF for the institution where the work is done.',
  ),
  performance_state: appliedText('State where the work is done.'),
  performance_country: appliedText('Country where the work is done.'),
  performance_district: appliedText('Congressional district where the work is done.'),
  directorate: appliedText('Directorate code.'),
  division: appliedText('Division code.'),
  programs: z.array(ProgramSchema).optional().describe('Every program and initiative code used.'),
  aln: appliedText('Assistance Listing Number.'),
  award_type: z.enum(AWARD_TYPES).optional().describe('Award type.'),
  status: z.enum(STATUSES).describe('Status.'),
  min_obligated: z.number().optional().describe('Smallest amount in dollars.'),
  max_obligated: z.number().optional().describe('Largest amount in dollars.'),
  award_date_from: appliedText('Earliest award date.'),
  award_date_to: appliedText('Latest award date.'),
  start_date_from: appliedText('Earliest start date.'),
  start_date_to: appliedText('Latest start date.'),
  expiration_date_from: appliedText('Earliest expiration date.'),
  expiration_date_to: appliedText('Latest expiration date.'),
});

export type AppliedFilters = z.infer<typeof AppliedFiltersSchema>;

/** What a tool needs to run a search and explain it. */
export interface NormalizedFilters {
  applied: AppliedFilters;
  /** Notices about what was found, for a search that finds something. */
  matchNotices: string[];
  /** What to try when nothing matches, given these filters. */
  noMatchHints: string[];
  /** Notices that hold whatever the search finds. */
  notices: string[];
  parameters: { awards: NsfParameter[]; refine: CategoryRequest };
}

/** Usable filters, or the declared error to throw. A message never repeats a filter's value. */
type FilterResult = { ok: true; filters: NormalizedFilters } | FilterFailure;

interface FilterFailure {
  /** Sent to the caller beside the message. */
  data?: { candidates: Program[] };
  message: string;
  ok: false;
  options?: ErrorFactoryOptions;
  reason:
    | 'ambiguous_program'
    | 'invalid_filter'
    | 'program_lookup_unavailable'
    | 'unknown_program'
    | 'unsupported_query';
}

/** Lists kept at NSF, asked for only when a filter needs them. */
export interface FilterLookups {
  organizations(): Promise<OrganizationList>;
  programs(entries: string[]): Promise<ProgramResolution>;
}

/** Carries a refusal out of the normalizers to {@link normalizeFilters}. */
class Refusal extends Error {
  readonly failure: FilterFailure;
  constructor(message: string, details: Partial<Omit<FilterFailure, 'message' | 'ok'>> = {}) {
    super(message);
    this.failure = { reason: 'invalid_filter', ...details, message, ok: false };
  }
}

/**
 * Checks and normalizes the filters. NSF ignores many malformed values without saying so, so
 * everything is checked here, and all that needs no request is checked before the first one. A
 * `fiscalYear` is the one year whose money is wanted, which rules out awards that had expired by then.
 */
export async function normalizeFilters(
  input: AwardFilterInput,
  lookups: FilterLookups,
  fiscalYear?: number,
): Promise<FilterResult> {
  try {
    checkSizes(input);
    checkCombinations(input);
    const query = input.query === undefined ? undefined : readQuery(input.query);
    const checked = checkValues(input, query?.sent);
    const entries = readPrograms(input.programs);
    const organizations = await resolveOrganizations(
      {
        directorate: bareText('directorate', input.directorate),
        division: bareText('division', input.division),
      },
      lookups,
    );
    const programs = await resolvePrograms(entries, lookups);

    const applied = { ...checked, ...organizations.codes, programs: programs.used };
    return {
      ok: true,
      filters: {
        applied,
        ...explainFilters(applied, {
          fiscalYear,
          hasRawProgramCode: programs.hasRawCode,
          input,
          lookupNotices: [...organizations.notices, ...programs.notices],
          lookupProgramCodes: programs.lookupCodes,
          query,
          siteAlternateName: officialAwardeeAlias(applied.performance_site),
        }),
        parameters: toParameters(applied),
      },
    };
  } catch (error) {
    if (error instanceof Refusal) return error.failure;
    throw error;
  }
}

/** Every filter but organizations and programs, whose codes NSF's lists decide. */
function checkValues(input: AwardFilterInput, query: string | undefined): AppliedFilters {
  const uei = (name: 'awardee_uei' | 'awardee_parent_uei') =>
    matching(
      name,
      input[name],
      /^[A-Za-z0-9]{12}$/,
      '12 letters or digits (A-Z, a-z, 0-9)',
    )?.toUpperCase();
  const applied: AppliedFilters = {
    query,
    title_only: input.title_only || undefined,
    person_last_name: bareText('person_last_name', input.person_last_name),
    person_first_name: bareText('person_first_name', input.person_first_name),
    include_co_pi: input.person_last_name === undefined ? undefined : (input.include_co_pi ?? true),
    program_officer: programOfficerText(input.program_officer),
    awardee_name: awardeeText(input.awardee_name),
    awardee_uei: uei('awardee_uei'),
    awardee_parent_uei: uei('awardee_parent_uei'),
    awardee_country: country('awardee_country', input.awardee_country),
    awardee_states: stateCodes('awardee_states', input.awardee_states),
    performance_site: institutionText('performance_site', input.performance_site),
    performance_state:
      input.performance_state && stateCode('performance_state', input.performance_state),
    performance_country: country('performance_country', input.performance_country),
    performance_district: district(input.performance_district),
    directorate: undefined,
    division: undefined,
    programs: undefined,
    aln: matching('aln', input.aln, /^47\.\d{3}$/, 'a number such as 47.049'),
    award_type: input.award_type,
    status: input.status ?? 'any',
    min_obligated: input.min_obligated,
    max_obligated: input.max_obligated,
    award_date_from: calendarDate('award_date_from', input.award_date_from),
    award_date_to: calendarDate('award_date_to', input.award_date_to),
    start_date_from: calendarDate('start_date_from', input.start_date_from),
    start_date_to: calendarDate('start_date_to', input.start_date_to),
    expiration_date_from: calendarDate('expiration_date_from', input.expiration_date_from),
    expiration_date_to: calendarDate('expiration_date_to', input.expiration_date_to),
  };
  checkRanges(applied);
  return applied;
}

async function resolveOrganizations(
  wanted: Record<OrganizationLevel, string | undefined>,
  lookups: FilterLookups,
): Promise<{ codes: Partial<Record<OrganizationLevel, string>>; notices: string[] }> {
  const codes: Partial<Record<OrganizationLevel, string>> = {};
  const notices: string[] = [];
  for (const level of ['directorate', 'division'] as const) {
    const value = wanted[level];
    if (value === undefined) continue;
    const match = (await lookups.organizations()).resolve(level, value);
    if (!match.ok) throw new Refusal(match.message);
    if (match.notice) notices.push(match.notice);
    codes[level] = match.code;
  }
  return { codes, notices };
}

async function resolvePrograms(
  entries: string[],
  lookups: FilterLookups,
): Promise<{
  hasRawCode: boolean;
  lookupCodes: string[];
  notices: string[];
  used?: Program[];
}> {
  if (!entries.some(Boolean)) return { hasRawCode: false, lookupCodes: [], notices: [] };
  const resolution = await lookups.programs(entries);
  if (!resolution.ok) {
    const { candidates, cause, message, reason } = resolution;
    throw new Refusal(message, {
      reason,
      ...(candidates && { data: { candidates } }),
      ...(cause && { options: { cause } }),
    });
  }
  const { hasRawCode, lookupCodes, notices, programs } = resolution;
  const hasBothKinds = new Set(programs.map(({ kind }) => kind)).size > 1;
  return {
    hasRawCode,
    lookupCodes,
    notices: hasBothKinds
      ? [
          ...notices,
          'programs holds a program and an initiative, so each award matches one of each; send them in separate calls to match either.',
        ]
      : notices,
    used: programs,
  };
}

// --- Checks --------------------------------------------------------------------------------------

const tooLong = (name: string, most: number) =>
  `${name} is longer than ${most.toLocaleString('en-US')} characters. Shorten it.`;

/**
 * Refuses a value too long to be real, and a list no one would write, before anything reads them.
 * `query` has a limit of its own in {@link readQuery}.
 */
function checkSizes(input: AwardFilterInput): void {
  for (const name of Object.keys(awardFilterShape) as (keyof AwardFilterInput)[]) {
    if (name === 'query') continue;
    const value = input[name];
    if (typeof value === 'string' && value.length > MAX_TEXT_LENGTH)
      throw new Refusal(tooLong(name, MAX_TEXT_LENGTH));
    if (!Array.isArray(value)) continue;
    if (value.length > MAX_LIST_ENTRIES)
      throw new Refusal(
        `${name} has more than ${MAX_LIST_ENTRIES} entries. Send ${MAX_LIST_ENTRIES} or fewer.`,
      );
    const long = value.findIndex((entry) => entry.trim().length > MAX_TEXT_LENGTH);
    if (long !== -1) throw new Refusal(tooLong(`Entry ${long + 1} of ${name}`, MAX_TEXT_LENGTH));
  }
}

/** Why `inputs` can't be sent together, when one of them would place people by where they live. */
const wouldPlaceFellows = (inputs: string) =>
  `${inputs} cannot be sent together, because NSF often files a fellow under a home address. Use performance_state or awardee_states instead.`;

function checkCombinations(input: AwardFilterInput): void {
  if (input.title_only && input.query === undefined)
    throw new Refusal('title_only needs query. Send the words to find in query.');
  if (input.person_first_name !== undefined && input.person_last_name === undefined)
    throw new Refusal('person_first_name needs person_last_name.');
  if (input.person_last_name !== undefined && input.performance_district !== undefined)
    throw new Refusal(wouldPlaceFellows('person_last_name and performance_district'));
  // NSF files some fellows at a site with their own name.
  if (input.performance_site !== undefined && input.performance_district !== undefined)
    throw new Refusal(wouldPlaceFellows('performance_site and performance_district'));
  if (input.award_type === FELLOWSHIP && input.performance_district !== undefined)
    throw new Refusal(wouldPlaceFellows('award_type Fellowship Award and performance_district'));
}

function checkRanges(applied: AppliedFilters): void {
  const ranges = [
    ['min_obligated', 'max_obligated'],
    ['award_date_from', 'award_date_to'],
    ['start_date_from', 'start_date_to'],
    ['expiration_date_from', 'expiration_date_to'],
  ] as const;
  for (const [low, high] of ranges) {
    const [from, to] = [applied[low], applied[high]];
    if (from !== undefined && to !== undefined && from > to)
      throw new Refusal(`${low} is past ${high}. Swap them.`);
  }
}

function readQuery(query: string) {
  if (query.length > MAX_QUERY_LENGTH)
    throw new Refusal(tooLong('query', MAX_QUERY_LENGTH), { reason: 'unsupported_query' });
  // As sent, and as typed too, since the refusal of a misplaced NOT quotes that.
  if (hasContacts(searchableText(query)) || hasContacts(query))
    throw new Refusal(
      'query holds an email address or phone number, which this server does not search for. Use person_last_name or awardee_name.',
      { reason: 'unsupported_query' },
    );
  const rewrite = rewriteQuery(query);
  if (!rewrite.ok && isAwardNumbers(query))
    throw new Refusal(
      'query is a link to an award or an award number, which NSF does not search for. Call nsf_get_awards with it.',
      { reason: 'unsupported_query' },
    );
  if (!rewrite.ok)
    throw new Refusal(rewrite.message, {
      options: { literals: rewrite.literals },
      reason: 'unsupported_query',
    });
  return rewrite;
}

/**
 * Bare entries in the caller's order, in plain letters (NSF records no program name with accents).
 * A blank one stays, so that a message can count places.
 */
function readPrograms(entries: string[] = []): string[] {
  return entries.map((entry, index) =>
    entry.trim() === '' ? '' : plainLetters(bareText(`Entry ${index + 1} of programs`, entry)),
  );
}

/** A name or an abbreviation in the characters NSF writes names in, without quotes. */
function bareText(name: string, value: string): string;
function bareText(name: string, value: string | undefined): string | undefined;
function bareText(name: string, value: string | undefined): string | undefined {
  if (value === undefined) return;
  return checkBareText(name, plainDashes(straightApostrophes(searchableText(value))));
}

/**
 * Institutions starting with `The ` whose shorter name matches other awardees in NSF's database
 * (e.g., `College of New Jersey` matches Ramapo and Stockton).
 */
const KEEP_LEADING_THE = new Set(['the college of new jersey']);

/**
 * Official institution names that differ from NSF's awardee filing name, keyed in lowercase after
 * accent folding, dash/apostrophe normalization, and leading `The ` removal.
 */
const OFFICIAL_AWARDEE_NAMES = new Map<string, string>([
  ['pennsylvania state university', 'Pennsylvania State Univ'],
  ['university of colorado boulder', 'University of Colorado at Boulder'],
  ['university of illinois urbana-champaign', 'University of Illinois at Urbana-Champaign'],
  ['rochester institute of technology', 'Rochester Institute of Tech'],
  ['stony brook university', 'SUNY at Stony Brook'],
  ['georgia institute of technology', 'Georgia Tech Research Corporation'],
  ['purdue university west lafayette', 'Purdue University'],
  ['university of washington seattle', 'University of Washington'],
  ['virginia tech', 'Virginia Polytechnic Institute and State University'],
  ['university at buffalo', 'SUNY at Buffalo'],
  ['university of illinois chicago', 'University of Illinois at Chicago'],
  ['university at albany', 'SUNY at Albany'],
  ['city college of new york', 'CUNY City College'],
  ['binghamton university', 'SUNY at Binghamton'],
  ['american museum of natural history', 'American Museum Natural History'],
  ['university corporation for atmospheric research', 'University Corporation For Atmospheric Res'],
  ['st. louis university', 'Saint Louis University'],
  [
    'north carolina a&t state university',
    'North Carolina Agricultural & Technical State University',
  ],
  ['university of colorado denver', 'University of Colorado at Denver'],
  ['cuny graduate center', 'CUNY Graduate School University Center'],
  ['florida a&m university', 'Florida Agricultural and Mechanical University'],
]);

/** Generational suffixes that follow a comma in a personal name rather than `Last, First`. */
const GENERATIONAL_SUFFIX = /^(?:(?:jr|sr)\.?|ii|iii|iv|v)$/i;

/**
 * Drops a leading `The ` when meaningful text follows, except names whose shorter form mixes in
 * other institutions.
 */
function withoutLeadingThe(name: string): string {
  if (!/^the /i.test(name) || KEEP_LEADING_THE.has(name.toLowerCase())) return name;
  const rest = name.slice(4);
  return /[\p{L}\p{N}]/u.test(rest) ? rest : name;
}

/** NSF's awardee filing name for an official institution name, if it differs. */
function officialAwardeeAlias(name: string | undefined): string | undefined {
  return name === undefined ? undefined : OFFICIAL_AWARDEE_NAMES.get(name.toLowerCase());
}

/**
 * An organization or site name in the plain characters NSF records: accents folded first so
 * macrons next to an ʻokina become plain vowels before ʻokina removal, then straight apostrophes,
 * ASCII hyphens, and leading `The ` removal.
 */
function institutionText(name: string, value: string | undefined): string | undefined {
  if (value === undefined) return;
  const plain = plainLetters(searchableText(value));
  const checked = checkBareText(name, plainDashes(institutionApostrophes(plain)));
  return withoutLeadingThe(checked);
}

/** An awardee phrase, mapping known official university names to NSF's filing form. */
function awardeeText(value: string | undefined): string | undefined {
  const name = institutionText('awardee_name', value);
  return officialAwardeeAlias(name) ?? name;
}

/**
 * A program officer name, flipping `Last, First` to `First Last` when there is one comma with
 * text on both sides and no generational suffix after it.
 */
function programOfficerText(value: string | undefined): string | undefined {
  const name = bareText('program_officer', value);
  if (name === undefined) return;
  const parts = name.split(',');
  if (parts.length !== 2) return name;
  const before = parts[0]?.trim() ?? '';
  const after = parts[1]?.trim() ?? '';
  if (!before || !after || GENERATIONAL_SUFFIX.test(after)) return name;
  return `${after} ${before}`;
}

function checkBareText(name: string, text: string): string {
  if (hasContacts(text))
    throw new Refusal(
      `${name} holds an email address or phone number, which this server does not search for.`,
    );
  const bare = unquoted(text);
  if (!/[\p{L}\p{N}]/u.test(bare)) throw new Refusal(`${name} has no letters or digits.`);
  return bare;
}

function matching(
  name: string,
  value: string | undefined,
  pattern: RegExp,
  form: string,
): string | undefined {
  if (value === undefined) return;
  const bare = unquoted(value);
  if (pattern.test(bare)) return bare;
  throw new Refusal(`${name} takes ${form}.`);
}

/** The name of the one country `value` means. */
function country(
  field: 'awardee_country' | 'performance_country',
  value: string | undefined,
): string | undefined {
  const text = bareText(field, value);
  if (text === undefined) return;
  const [found, other] = countriesCalled(text);
  if (!found)
    throw new Refusal(
      `${field} fits no single country in NSF's list. Send its full name in English, such as United Kingdom or Congo (Kinshasa).`,
    );
  if (other)
    throw new Refusal(
      `${field} is a code for ${found.name} in NSF's list and for ${other.name} in ISO 3166. Send the name of the country you mean.`,
    );
  if (found.isUsTerritory) {
    const stateField = field === 'awardee_country' ? 'awardee_states' : 'performance_state';
    throw new Refusal(
      `NSF files US territories as states, so send one in ${stateField}, not in ${field}.`,
    );
  }
  return found.name;
}

/** The deduplicated codes of a list of states; a list of blanks is unset. */
function stateCodes(name: string, values: string[] = []): string[] | undefined {
  const members = values.map((value) => value.trim()).filter(Boolean);
  if (members.length === 0) return;
  return [...new Set(members.map((value) => stateCode(name, value)))];
}

function stateCode(name: string, value: string): string {
  const wanted = unquoted(value).toUpperCase();
  if (STATES.has(wanted)) return wanted;
  for (const [code, state] of STATES) if (state.toUpperCase() === wanted) return code;
  throw new Refusal(
    `${name} takes two-letter US state or territory codes such as WA, or full names.`,
  );
}

/** `WA-7`, `WA 07`, and `AK-AL` in NSF's `WA07` form. */
function district(value: string | undefined): string | undefined {
  if (value === undefined) return;
  const [, state = '', seat = ''] =
    /^([A-Z]{2})[ -]?(\d{1,2}|AL)$/.exec(unquoted(value).toUpperCase()) ?? [];
  if (!STATES.has(state))
    throw new Refusal(
      'performance_district must be a state code and a two-digit district, such as WA07, or 00 for an at-large seat.',
    );
  return state + (seat === 'AL' ? '00' : seat.padStart(2, '0'));
}

const isoDate = z.iso.date();

function calendarDate(name: string, value: string | undefined): string | undefined {
  if (value === undefined) return;
  const bare = unquoted(value);
  if (isoDate.safeParse(bare).success) return bare;
  throw new Refusal(`${name} must be a real date written YYYY-MM-DD.`);
}
