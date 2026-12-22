/**
 * @fileoverview The award filters shared by every tool that selects awards: their input schema,
 * their normalization, and the parameter names each NSF route gives them.
 * @module services/nsf/award-filters
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { ErrorFactoryOptions } from '@cyanheads/mcp-ts-core/errors';
import { hasContacts } from './contact-details.js';
import type { CategoryRequest, NsfParameter } from './nsf-client.js';
import type { OrganizationLevel, OrganizationList } from './organizations.js';
import type { Program, ProgramKind, ProgramResolution } from './programs.js';
import { MAX_QUERY_LENGTH, rewriteQuery } from './query-grammar.js';
import { AWARD_TYPE_CODES, AWARD_TYPES, type AwardType, STATES } from './reference-data.js';

const STATUSES = ['any', 'active', 'expired', 'terminated'] as const;

/** NSF marks a terminated award only with this phrase. */
const TERMINATION_PHRASE = '"Administratively Terminated Award"';

/** The one type of award that people hold in their own name. */
const FELLOWSHIP: AwardType = 'Fellowship Award';

/** Abstracts are rare on awards made before this date. */
const FIRST_ABSTRACTS = '1990-01-01';

/**
 * NSF loaded its records of awards from before 1976 on this day and gives it as their award date. It
 * marks them with `histAwd`, which only the award route can filter by.
 */
const HISTORICAL_LOAD = '2004-04-13';
const HISTORICAL_BEFORE = '1976-01-01';

/** Most characters of any filter but `query`. The longest name NSF gives an awardee has under 100. */
const MAX_TEXT_LENGTH = 300;
/** Most entries of a list filter: more than there are states, and than anyone names programs. */
const MAX_LIST_ENTRIES = 100;

// --- Input ---------------------------------------------------------------------------------------

/** For the front of an optional string input, since some clients send blanks for what they leave out. */
export const blankAsUnset = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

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
  z.preprocess(blankAsUnset, z.array(z.string()).optional()).describe(description);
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
    'Words to find in the title or abstract. Words are joined with AND. Use "quoted phrases", * and ? wildcards, OR, NOT, and parentheses. Example: ("machine learning" OR "deep learning") climate. A word matches only as written: microb* finds microbe, microbes, and microbial. Names, places, and award numbers have their own inputs.',
  ),
  title_only: flag('Match query against titles only.'),
  person_last_name: optionalText(
    "Investigator's last name, in full. Matches by name only, so different people can share a result.",
  ),
  person_first_name: optionalText(
    "Investigator's first name as NSF records it, such as Christopher, not Chris. One letter finds every first name that starts with it. Needs person_last_name.",
  ),
  include_co_pi: flag('Also match co-investigators when a person name is given. Default true.'),
  program_officer: optionalText('Full name of the NSF program officer.'),
  awardee_name: optionalText(
    'Organization that received the award, as a phrase from the name NSF records, such as University of California-Berkeley. Short names such as UC Berkeley and MIT find other organizations or none.',
  ),
  awardee_uei: optionalText(
    "Awardee's 12-character Unique Entity ID. Exact, unlike awardee_name, but many older awards have none.",
  ),
  awardee_states: textList("Two-letter codes of the awardee's state or territory. Any may match."),
  performance_state: optionalText(
    "Two-letter code of the state where the work is done, which can differ from the awardee's state.",
  ),
  performance_district: optionalText(
    'Congressional district where the work is done, such as WA07. Use 00 for an at-large seat. Leaves out awards to individuals, such as fellowships, which NSF often files under a home address.',
  ),
  directorate: optionalText('NSF directorate, as an abbreviation (MPS) or 8-digit code.'),
  division: optionalText(
    'NSF division, as an abbreviation (MMS) or 8-digit code. NSF renumbered its divisions in 2026, so one field can have an old and a new code; nsf_list_reference topic organizations shows both.',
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
    name: z.string().optional().describe("NSF's name for it. Absent when the code was sent."),
  })
  .describe('One program or initiative.');

/** The filters as understood: codes resolved, values normalized, defaults filled in. */
export const AppliedFiltersSchema = z.object({
  query: appliedText('Query as sent to NSF.'),
  title_only: z.literal(true).optional().describe('Set when only titles were searched.'),
  person_last_name: appliedText('Last name.'),
  person_first_name: appliedText('First name.'),
  include_co_pi: z.boolean().optional().describe('Whether co-investigators matched too.'),
  program_officer: appliedText('Program officer.'),
  awardee_name: appliedText('Awardee phrase.'),
  awardee_uei: appliedText('Awardee UEI.'),
  awardee_states: z.array(z.string()).optional().describe('Awardee states.'),
  performance_state: appliedText('State where the work is done.'),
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
  /** What to try when nothing matches, given these filters. */
  noMatchHints: string[];
  /** Notices that hold whatever the search finds. */
  notices: string[];
  parameters: { awards: NsfParameter[]; refine: CategoryRequest };
}

/** Usable filters, or the declared error to throw. A message never repeats a filter's value. */
export type FilterResult = { ok: true; filters: NormalizedFilters } | FilterFailure;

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
 * everything is checked here, and all that needs no request is checked before the first one.
 */
export async function normalizeFilters(
  input: AwardFilterInput,
  lookups: FilterLookups,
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
        noMatchHints: noMatchHints(input, applied, query?.joinsTerms ?? false),
        notices: [
          ...(query?.notices ?? []),
          ...(/[\p{L}\p{N}][+#]/u.test(query?.sent ?? '')
            ? ['NSF ignores + and # in query, so C++ and C# find the same awards as C.']
            : []),
          ...organizations.notices,
          ...programs.notices,
          ...(missesHistorical(applied)
            ? [
                'NSF gives no award date for most awards from before 1976, so this window misses them; choose those by start_date_from and start_date_to.',
              ]
            : []),
        ],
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
  const applied: AppliedFilters = {
    query,
    title_only: input.title_only || undefined,
    person_last_name: bareText('person_last_name', input.person_last_name),
    person_first_name: bareText('person_first_name', input.person_first_name),
    include_co_pi: input.person_last_name === undefined ? undefined : (input.include_co_pi ?? true),
    program_officer: bareText('program_officer', input.program_officer),
    awardee_name: bareText('awardee_name', input.awardee_name),
    awardee_uei: matching(
      'awardee_uei',
      input.awardee_uei?.toUpperCase(),
      /^[A-Z0-9]{12}$/,
      '12 letters or digits',
    ),
    awardee_states: list('awardee_states', input.awardee_states, stateCode),
    performance_state:
      input.performance_state && stateCode('performance_state', input.performance_state),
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
): Promise<{ notices: string[]; used?: Program[] }> {
  if (!entries.some(Boolean)) return { notices: [] };
  const resolution = await lookups.programs(entries);
  if (!resolution.ok) {
    const { candidates, cause, message, reason } = resolution;
    throw new Refusal(message, {
      reason,
      ...(candidates && { data: { candidates } }),
      ...(cause && { options: { cause } }),
    });
  }
  const { notices, programs } = resolution;
  const hasBothKinds = new Set(programs.map(({ kind }) => kind)).size > 1;
  return {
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

function checkCombinations(input: AwardFilterInput): void {
  if (input.title_only && input.query === undefined)
    throw new Refusal('title_only needs query. Send the words to find in query.');
  if (input.person_first_name !== undefined && input.person_last_name === undefined)
    throw new Refusal('person_first_name needs person_last_name.');
  if (input.person_last_name !== undefined && input.performance_district !== undefined)
    throw new Refusal(
      'person_last_name and performance_district cannot be sent together, because NSF often files a fellow under a home address. Use performance_state or awardee_states instead.',
    );
  if (input.award_type === FELLOWSHIP && input.performance_district !== undefined)
    throw new Refusal(
      'award_type Fellowship Award and performance_district cannot be sent together, because NSF often files a fellow under a home address. Use performance_state or awardee_states instead.',
    );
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
  if (hasContacts(query))
    throw new Refusal(
      'query holds an email address or phone number, which this server does not search for. Use person_last_name or awardee_name.',
      { reason: 'unsupported_query' },
    );
  const rewrite = rewriteQuery(query);
  if (!rewrite.ok)
    throw new Refusal(rewrite.message, {
      options: { literals: rewrite.literals },
      reason: 'unsupported_query',
    });
  return rewrite;
}

/** Bare entries in the caller's order. A blank one stays, so that a message can count places. */
function readPrograms(entries: string[] = []): string[] {
  return entries.map((entry, index) =>
    entry.trim() === '' ? '' : bareText(`Entry ${index + 1} of programs`, entry),
  );
}

/**
 * A value without double quotes, which this server adds itself where NSF needs them. NSF splits a
 * quoted surname into separate words, so `"De La Cruz"` would match every De, La, and Cruz.
 */
function unquoted(value: string): string {
  return value.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** A name or an abbreviation without quotes. */
function bareText(name: string, value: string): string;
function bareText(name: string, value: string | undefined): string | undefined;
function bareText(name: string, value: string | undefined): string | undefined {
  if (value === undefined) return;
  if (hasContacts(value))
    throw new Refusal(
      `${name} holds an email address or phone number, which this server does not search for.`,
    );
  const bare = unquoted(value);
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

/** Upper-cased, deduplicated members of a list input; a list of blanks is unset. */
function list(
  name: string,
  values: string[] | undefined,
  read: (name: string, value: string) => string,
): string[] | undefined {
  const members = (values ?? []).map((value) => value.trim().toUpperCase()).filter(Boolean);
  if (members.length === 0) return;
  return [...new Set(members.map((value) => read(name, value)))];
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

// --- Award dates ---------------------------------------------------------------------------------

/** Whether an award-date window catches awards from before 1976 only by the day NSF loaded them. */
function catchesHistoricalByMistake({ award_date_from: from, award_date_to: to }: AppliedFilters) {
  return (
    from !== undefined &&
    from >= HISTORICAL_BEFORE &&
    from <= HISTORICAL_LOAD &&
    (to === undefined || to >= HISTORICAL_LOAD)
  );
}

/** Whether an award-date window reaches back before 1976 but not on to the day of that load. */
function missesHistorical({ award_date_from: from, award_date_to: to }: AppliedFilters) {
  return to !== undefined && to < HISTORICAL_LOAD && (from ?? '') < HISTORICAL_BEFORE;
}

// --- People --------------------------------------------------------------------------------------

/**
 * NSF finds every name that starts with a bare one, so `Li` finds Liu. In quotes it matches a whole
 * word, which finds hyphenated names too. Several words in quotes would each match alone, and so
 * would the halves of a hyphenated name, so those stay bare.
 */
const wholeWord = (name: string | undefined) =>
  name && /^[\p{L}\p{M}]+$/u.test(name) ? `"${name}"` : name;

/** The letter of a first name given as an initial, for every name that starts with it. */
const initialOf = (name = '') => /^(\p{L})\.?$/u.exec(name)?.[1];

// --- NSF's names ---------------------------------------------------------------------------------

/** NSF's name for each filter on the award route, and on the counting route where it differs. */
function toParameters(applied: AppliedFilters): NormalizedFilters['parameters'] {
  const awards: NsfParameter[] = [];
  const refine: NsfParameter[] = [];
  const add = (
    input: keyof AppliedFilters,
    value: string | undefined,
    name: string,
    counting: { name?: string; value?: string } = {},
  ) => {
    if (value === undefined) return;
    awards.push({ input, name, value });
    refine.push({ input, name: counting.name ?? name, value: counting.value ?? value });
  };
  const quoted = (value: string | undefined) => value && `"${value}"`;
  const amount = (value: number | undefined) => value?.toString();
  function usDate(value: string): string;
  function usDate(value: string | undefined): string | undefined;
  function usDate(value: string | undefined) {
    return value && `${value.slice(5, 7)}/${value.slice(8)}/${value.slice(0, 4)}`;
  }

  add('query', applied.query, 'Keyword');
  add('title_only', applied.title_only && 'true', 'AwardTitleOnly');
  add('person_last_name', wholeWord(applied.person_last_name), 'pi.pi_last_name');
  const firstName = applied.person_first_name;
  add('person_first_name', initialOf(firstName) ?? wholeWord(firstName), 'pi.pi_frst_name');
  add('include_co_pi', applied.include_co_pi ? 'true' : undefined, 'IncludeCoPI');
  add('program_officer', quoted(applied.program_officer), 'poName', { name: 'sign_blck_name' });
  add('awardee_name', quoted(applied.awardee_name), 'awardeeName', { name: 'organization' });
  add('awardee_uei', applied.awardee_uei, 'ueiNumber', { name: 'inst.org_uei_num' });
  add('awardee_states', applied.awardee_states?.join(','), 'awardeeStateCode', {
    name: 'inst.st_code',
  });
  add('performance_state', applied.performance_state, 'perfStateCode', {
    name: 'perf_inst.perf_st_code',
  });
  add('performance_district', applied.performance_district, 'perfDistrictCode', {
    name: 'perf_inst.perf_st_cong_dist',
  });
  add('directorate', applied.directorate, 'org_code_dir');
  add('division', applied.division, 'org_code_div');
  const programCodes = (kind: ProgramKind) =>
    applied.programs
      ?.filter((program) => program.kind === kind)
      .map(({ code }) => code)
      .join(',') || undefined;
  add('programs', programCodes('program'), 'ProgEleCode');
  add('programs', programCodes('program') && 'Any', 'BooleanElement');
  add('programs', programCodes('initiative'), 'ProgRefCode');
  add('aln', applied.aln, 'cfdaNumber', { name: 'cfda_num' });
  if (applied.award_type)
    add('award_type', applied.award_type, 'transType', {
      name: 'awd_istr_code',
      value: AWARD_TYPE_CODES[applied.award_type],
    });
  if (applied.status === 'active') add('status', 'true', 'ActiveAwards');
  if (applied.status === 'expired') add('status', 'true', 'ExpiredAwards');
  if (applied.status === 'terminated') add('status', TERMINATION_PHRASE, 'keyword');
  add('min_obligated', amount(applied.min_obligated), 'fundsObligatedAmtFrom');
  add('max_obligated', amount(applied.max_obligated), 'fundsObligatedAmtTo');
  add('award_date_from', usDate(applied.award_date_from), 'dateStart');
  add('award_date_to', usDate(applied.award_date_to), 'dateEnd');
  const startFrom = applied.start_date_from;
  if (!catchesHistoricalByMistake(applied))
    add('start_date_from', usDate(startFrom), 'startDateStart');
  else {
    const [input, name] = ['award_date_from', 'startDateStart'];
    awards.push({ input, name: 'histAwd', value: 'false' });
    if (startFrom) awards.push({ input: 'start_date_from', name, value: usDate(startFrom) });
    const counted = startFrom && startFrom > HISTORICAL_BEFORE ? startFrom : HISTORICAL_BEFORE;
    refine.push({ input, name, value: usDate(counted) });
  }
  add('start_date_to', usDate(applied.start_date_to), 'startDateEnd');
  add('expiration_date_from', usDate(applied.expiration_date_from), 'expDateStart');
  add('expiration_date_to', usDate(applied.expiration_date_to), 'expDateEnd');
  if (!applied.performance_district || applied.award_type)
    return { awards, refine: { parameters: refine } };
  // NSF leaves fellowships out itself, so not even a count can place a fellow in a district.
  const input = 'performance_district';
  const others = AWARD_TYPES.filter((type) => type !== FELLOWSHIP);
  return {
    awards: [...awards, { input, name: 'transType', value: others.join(',') }],
    refine: {
      except: { input, name: 'awd_istr_code', value: AWARD_TYPE_CODES[FELLOWSHIP] },
      parameters: refine,
    },
  };
}

// --- No match ------------------------------------------------------------------------------------

function noMatchHints(
  { query }: AwardFilterInput,
  applied: AppliedFilters,
  joinsTerms: boolean,
): string[] {
  const hints: string[] = [];
  if (joinsTerms) hints.push('Try OR between terms or fewer words.');
  // Phrases aside, since NSF takes no wildcard in one.
  if (
    /\p{L}{3,}(?![\p{L}*?])/u.test(applied.query?.replace(/"[^"]*"|\b(?:AND|OR|NOT)\b/g, '') ?? '')
  )
    hints.push(
      'Each word matches only as written, so end it with * for its other forms: microb* finds microbe, microbes, and microbial.',
    );
  if (applied.title_only) hints.push('Drop title_only to search abstracts too.');
  if (query && /^\d{7}$/.test(query)) hints.push('For an award number, call nsf_get_awards.');
  if (query && /\w:\w/.test(query)) hints.push('NSF has no field prefixes; use the named inputs.');
  if (applied.programs?.some(({ name }) => name === undefined))
    hints.push('NSF matches nothing for a program code it does not know; try the program by name.');
  if (applied.awardee_name)
    hints.push(
      'awardee_name must be part of the name NSF records, such as Massachusetts Institute of Technology for MIT. Some universities are recorded as their foundation.',
    );
  if (applied.person_last_name?.includes(' '))
    hints.push('person_last_name has several words; try one of them.');
  if (applied.person_first_name && !initialOf(applied.person_first_name))
    hints.push(
      'person_first_name must be the name NSF records, such as Christopher, not Chris; its first letter alone finds every name that starts with it.',
    );
  if (applied.performance_district && !applied.performance_district.endsWith('00'))
    hints.push(
      'A state with one district has 00, as in VT00, and an award keeps the district it was filed under.',
    );
  if (applied.directorate || applied.division)
    hints.push('Check the code with nsf_list_reference topic organizations.');
  const dates = [
    applied.award_date_from,
    applied.award_date_to,
    applied.start_date_from,
    applied.start_date_to,
    applied.expiration_date_from,
    applied.expiration_date_to,
  ];
  if (query && dates.some((date) => date !== undefined && date < FIRST_ABSTRACTS))
    hints.push('Awards before about 1990 rarely have an abstract to search.');
  return hints;
}
