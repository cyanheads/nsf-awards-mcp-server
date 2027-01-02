/**
 * @fileoverview What the filters can't find or mix up, and what to try when they find nothing.
 * @module services/nsf/filter-notices
 */

import type { AppliedFilters, AwardFilterInput, NormalizedFilters } from './award-filters.js';
import { isAwardNumbers } from './award-numbers.js';
import { otherFilings } from './countries.js';
import { HISTORICAL_BEFORE, HISTORICAL_LOAD, initialOf, isOneWord } from './filter-parameters.js';
import { plainLetters } from './fold-name.js';
import type { RewrittenQuery } from './query-grammar.js';
import { FELLOWSHIP, retiredAlnNote } from './reference-data.js';
import { searchableText } from './spellings.js';

/** Abstracts are rare on awards made before this date. */
const FIRST_ABSTRACTS = '1990-01-01';

/** Nearly every award that expired later has a country on file. */
const COUNTRY_KNOWN_FROM = '1980-01-01';

/** What the filters were made from. */
interface Origin {
  /** The one fiscal year whose money is wanted, which rules out awards that had expired by then. */
  fiscalYear: number | undefined;
  /** Whether any `programs` entry was sent as a code (or matched the 4-letter code fallback). */
  hasRawProgramCode: boolean;
  /** The filters as they were sent. */
  input: AwardFilterInput;
  /** What NSF's lists said about organizations and programs. */
  lookupNotices: string[];
  /** Codes resolved via NSF's live program lookup (excluding bundled acronyms and raw codes). */
  lookupProgramCodes: string[];
  query: RewrittenQuery | undefined;
  /** NSF's awardee filing name when `performance_site` matches a known official institution name. */
  siteAlternateName: string | undefined;
}

/** Everything a caller should know about these filters, by when it holds. */
export function explainFilters(
  applied: AppliedFilters,
  origin: Origin,
): Pick<NormalizedFilters, 'matchNotices' | 'noMatchHints' | 'notices'> {
  const { fiscalYear, lookupNotices, query, siteAlternateName } = origin;
  const hasTwin = hasOtherForm(applied.awardee_name) || hasOtherForm(applied.performance_site);
  return {
    matchNotices: shortFormNotices(applied),
    noMatchHints: noMatchHints(applied, origin),
    notices: [
      ...(query?.notices ?? []),
      /[\p{L}\p{N}][+#]/u.test(query?.sent ?? '') &&
        'NSF ignores + and # in query, so C++ and C# find the same awards as C.',
      ...oneSpellingNotice(applied),
      siteAlternateName !== undefined &&
        `NSF also records this institution as ${siteAlternateName}; repeat the call with that name as performance_site to check.`,
      hasTwin &&
        'NSF records some names with & and others with and; repeat the call with the other form for the rest.',
      applied.performance_site !== undefined &&
        applied.award_type === FELLOWSHIP &&
        'NSF gives a host institution for about nine in ten fellows who started in 2012 or later and almost none before, so earlier fellows are missing here.',
      ...lookupNotices,
      missesHistorical(applied) &&
        'NSF gives no award date for most awards from before 1976, so this window misses them; choose those by start_date_from and start_date_to.',
      ...countryNotices(applied, fiscalYear),
    ].filter((notice) => notice !== false),
  };
}

// --- Awards from before 1976 ---------------------------------------------------------------------

/** Filters by what NSF has for hardly any award from before 1976, so none of those can match. */
const LATER_ONLY = [
  'aln',
  'award_type',
  'awardee_uei',
  'awardee_parent_uei',
  'directorate',
  'division',
  'performance_country',
  'performance_district',
  'performance_site',
  'performance_state',
  'person_last_name',
  'program_officer',
  'programs',
] as const satisfies (keyof AppliedFilters)[];

/** Whether the filters but for the dates leave room for awards from before 1976. */
const canBeHistorical = (applied: AppliedFilters) =>
  applied.status !== 'active' &&
  applied.status !== 'terminated' &&
  LATER_ONLY.every((name) => applied[name] === undefined);

/** Whether only an award-date window that ends before the day of that load keeps those awards out. */
function missesHistorical(applied: AppliedFilters) {
  const { award_date_from: from = '', award_date_to: to } = applied;
  return (
    to !== undefined && to < HISTORICAL_LOAD && from < HISTORICAL_BEFORE && canBeHistorical(applied)
  );
}

// --- Awardees and sites --------------------------------------------------------------------------

/**
 * Whether an institution was named by an acronym (`MIT`, `mit`, `M.I.T.`) or a university by a short
 * form (`UC Berkeley`, `UT Austin`). NSF finds either in the name of another organization.
 */
const isShortForm = (name = '') =>
  /^(?:[A-Z]{2,6}|[a-z]{2,3}|[Uu][A-Za-z]{1,2}[ -].+)$/.test(name.replaceAll('.', ''));

/** Notices about a name given as a short form, for a search that finds something. */
function shortFormNotices({ awardee_name: awardee, performance_site: site }: AppliedFilters) {
  const notices: string[] = [];
  if (isShortForm(awardee))
    notices.push(
      'awardee_name looks like a short form, which can match other organizations, so check which awardees it found. If they are wrong, send the full name NSF records, such as Massachusetts Institute of Technology for MIT.',
    );
  if (isShortForm(site))
    notices.push(
      'performance_site looks like a short form, which can match other institutions and miss the one you mean, so check which sites it found. If they are wrong or few, send the full name NSF records, such as University of California-Berkeley for UC Berkeley.',
    );
  return notices;
}

/**
 * Whether NSF can have a name both with `&` and with `and`, which it finds apart. In an abbreviation
 * such as `A&M` or `AT&T`, where one letter stands beside it, `&` has no other form.
 */
const hasOtherForm = (name = '') =>
  / and /i.test(name) || /[\p{L}\p{N}]{2}[.,)]? ?& ?[\p{L}\p{N}]{2}/u.test(name);

// --- Countries -----------------------------------------------------------------------------------

/** Notices about awards of a country that NSF has under no country, or under another name of it. */
function countryNotices(applied: AppliedFilters, fiscalYear: number | undefined): string[] {
  const { awardee_country: name } = applied;
  if (name === undefined) return [];
  const yearStart = fiscalYear === undefined ? '' : `${fiscalYear - 1}-10-01`;
  const {
    award_date_from: madeFrom = '',
    start_date_from: startedFrom = '',
    expiration_date_from: expiredFrom = yearStart,
  } = applied;

  const notices: string[] = [];
  if (
    canBeHistorical(applied) &&
    madeFrom < HISTORICAL_BEFORE &&
    startedFrom < HISTORICAL_BEFORE &&
    expiredFrom < COUNTRY_KNOWN_FROM
  )
    notices.push(
      `NSF gives no country for about 111,800 awards, nearly all from before 1976, ${
        name === 'United States'
          ? 'so this misses them. Most have a state; choose those by awardee_states without awardee_country.'
          : 'so older ones can be missing here.'
      }`,
    );
  const others = otherFilings(name);
  if (
    others &&
    applied.status !== 'active' &&
    reaches(others.made, madeFrom, applied.award_date_to) &&
    reaches(others.started, startedFrom, applied.start_date_to) &&
    reaches(others.expired, expiredFrom, applied.expiration_date_to)
  ) {
    const names = new Intl.ListFormat('en', { type: 'disjunction' }).format(others.names);
    notices.push(
      `NSF may have awards of ${name} from before 1994 under ${names}; repeat the call with ${others.names.length === 1 ? 'that name' : 'each of those names'} as awardee_country to check.`,
    );
  }
  return notices;
}

/** Whether a window, open at the end without a `to`, has a day of the period. */
const reaches = ([first, last]: readonly [string, string], from: string, to = last) =>
  from <= last && first <= to;

// --- People -----------------------------------------------------------------------------------------

const hasAccents = (name: string) => plainLetters(name) !== name;

/**
 * Names the inputs whose accents, apostrophes, or periods went to NSF only as typed. NSF reads OR
 * in a name as a name, records some program officers with accents or apostrophes (and ignores
 * periods in `poName`), and strips the period from a single-letter `person_first_name` initial.
 */
function oneSpellingNotice(applied: AppliedFilters): string[] {
  const { person_first_name: first, person_last_name: last, program_officer: officer } = applied;
  const singleLast = last && !isOneWord(last) ? last : undefined;
  const singleFirst = first && !isOneWord(first) ? first : undefined;
  const isInitial = first !== undefined && initialOf(first) !== undefined;

  const checks: ReadonlyArray<{
    accent: boolean;
    apostrophe: boolean;
    input: string;
    period: boolean;
  }> = [
    {
      input: 'person_last_name',
      accent: Boolean(singleLast && hasAccents(singleLast)),
      apostrophe: Boolean(singleLast?.includes("'")),
      period: Boolean(last?.includes('.')),
    },
    {
      input: 'person_first_name',
      accent: Boolean(first && (isInitial || singleFirst) && hasAccents(first)),
      apostrophe: Boolean(singleFirst?.includes("'")),
      period: Boolean(first && !isInitial && first.includes('.')),
    },
    {
      input: 'program_officer',
      accent: Boolean(officer && hasAccents(officer)),
      apostrophe: Boolean(officer?.includes("'")),
      period: false,
    },
  ];

  const names = checks
    .filter(({ accent, apostrophe, period }) => accent || apostrophe || period)
    .map(({ input }) => input);
  if (names.length === 0) return [];

  const hasAccent = checks.some(({ accent }) => accent);
  const someMarks = [
    checks.some(({ apostrophe }) => apostrophe) && 'apostrophes',
    checks.some(({ period }) => period) && 'periods',
  ].filter(Boolean);

  const parts = [
    hasAccent && 'most names without accents',
    someMarks.length > 0 &&
      `${hasAccent ? 'some' : 'some names'} without ${someMarks.join(' or ')}`,
  ].filter(Boolean);

  return [
    `${new Intl.ListFormat('en').format(names)} ${names.length === 1 ? 'was' : 'were'} searched only as typed, because NSF takes one spelling here. It records ${parts.join(' and ')}, so repeat the call without them.`,
  ];
}

// --- No match ------------------------------------------------------------------------------------

function noMatchHints(
  applied: AppliedFilters,
  {
    hasRawProgramCode,
    input: { awardee_name: awardee, query: typed },
    lookupProgramCodes,
    query,
  }: Origin,
): string[] {
  const isNumber = typed !== undefined && isAwardNumbers(typed);
  const words = isNumber ? undefined : query;
  const hints = words ? wordHints(words, applied) : [];
  if (isNumber) hints.push('For an award number, call nsf_get_awards.');
  if (applied.awardee_parent_uei)
    hints.push(
      'Only awards with a recorded parent match awardee_parent_uei. Copy awardee.parent_uei from a search result or nsf_get_awards. For a direct recipient, try awardee_uei alone.',
    );
  if (hasRawProgramCode)
    hints.push(
      'NSF matches nothing for a program code it does not know or that only manages awards; try the program by name.',
    );
  if (lookupProgramCodes.length > 0)
    hints.push(
      `programs resolved to ${lookupProgramCodes.join(', ')}, which NSF's program filter may match nothing under; search the program name in query with title_only: true and copy the codes from matching awards.`,
    );
  if (applied.awardee_name)
    hints.push(
      'awardee_name must be part of the name NSF records, such as Massachusetts Institute of Technology for MIT. Try the campus or city word alone (Boulder, Urbana-Champaign, Stony Brook); some universities are recorded as their foundation.',
    );
  if (awardee && hasAccents(searchableText(awardee)))
    hints.push(
      'awardee_name was searched without accents, as NSF records organizations. For a person who holds an award, use person_last_name.',
    );
  if (
    applied.awardee_states &&
    applied.awardee_country &&
    applied.awardee_country !== 'United States'
  )
    hints.push(
      'awardee_states holds US states and territories only, and an award must match awardee_country too; send one of them.',
    );
  if (
    applied.performance_country &&
    applied.performance_country !== 'United States' &&
    (applied.performance_state || applied.performance_district)
  ) {
    const what =
      applied.performance_state && applied.performance_district
        ? 'performance_state and performance_district hold US states, territories, and districts'
        : applied.performance_state
          ? 'performance_state holds US states and territories'
          : 'performance_district holds US congressional districts';
    hints.push(`${what} only, and an award must match performance_country too; send one of them.`);
  }
  // Its other two associated states have no award, by state or by country.
  if (applied.awardee_states?.includes('FM'))
    hints.push(
      'NSF files awardees in Micronesia by country, so send Micronesia as awardee_country instead of FM as a state.',
    );
  if (applied.performance_site)
    hints.push(
      'performance_site must be part of the institution name NSF records, such as University of California-Berkeley for UC Berkeley, or try the campus or city word alone (Boulder, Urbana-Champaign, Stony Brook).',
    );
  if (applied.program_officer?.includes(' '))
    hints.push(
      'NSF often records a program officer with a middle initial or a short first name; try the last name alone.',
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
  const retiredAln = applied.aln && retiredAlnNote(applied.aln);
  if (retiredAln) hints.push(retiredAln);
  const dates = [
    applied.award_date_from,
    applied.award_date_to,
    applied.start_date_from,
    applied.start_date_to,
    applied.expiration_date_from,
    applied.expiration_date_to,
  ];
  if (words && dates.some((date) => date !== undefined && date < FIRST_ABSTRACTS))
    hints.push('Awards before about 1990 rarely have an abstract to search.');
  return hints;
}

/** What to try with the words of a query. */
function wordHints({ asWritten, joinsTerms }: RewrittenQuery, applied: AppliedFilters): string[] {
  const hints: string[] = [];
  if (joinsTerms) hints.push('Try OR between terms or fewer words.');
  // Phrases aside, since NSF takes no wildcard in one.
  if (/\p{L}{3,}(?![\p{L}*?])/u.test(asWritten.replace(/"[^"]*"|\b(?:AND|OR|NOT)\b/g, '')))
    hints.push(
      'Each word matches only as written, so end it with * for its other forms: microb* finds microbe, microbes, and microbial.',
    );
  if (applied.title_only) hints.push('Drop title_only to search abstracts too.');
  if (/\w:\w/.test(asWritten)) hints.push('NSF has no field prefixes; use the named inputs.');
  return hints;
}
