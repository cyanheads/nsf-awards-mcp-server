/**
 * @fileoverview What each filter is called on NSF's two routes, and the form its value takes there.
 * @module services/nsf/filter-parameters
 */

import type { AppliedFilters, NormalizedFilters } from './award-filters.js';
import { countryCodes } from './countries.js';
import { plainLetters } from './fold-name.js';
import type { NsfParameter } from './nsf-client.js';
import type { ProgramKind } from './programs.js';
import { AWARD_TYPE_CODES, AWARD_TYPES, FELLOWSHIP, filedStates } from './reference-data.js';
import { usDate } from './us-date.js';

/** NSF marks a terminated award only with this phrase. */
const TERMINATION_PHRASE = '"Administratively Terminated Award"';

/**
 * NSF loaded its records of awards from before 1976 on this day and gives it as their award date. It
 * marks them with `histAwd`, which only the award route can filter by.
 */
export const HISTORICAL_LOAD = '2004-04-13';
/** Every award from before this day is one of those. */
export const HISTORICAL_BEFORE = '1976-01-01';

/** A district under every code NSF files its state under. */
const filedDistricts = (district: string | undefined) =>
  district &&
  filedStates(district.slice(0, 2))
    .map((state) => state + district.slice(2))
    .join(',');

/** NSF's name for each filter on the award route, and on the counting route where it differs. */
export function toParameters(applied: AppliedFilters): NormalizedFilters['parameters'] {
  const awards: NsfParameter[] = [];
  const refine: NsfParameter[] = [];
  const add = (
    input: keyof AppliedFilters,
    value: string | undefined,
    name: string,
    counting: { name: string } = { name },
  ) => {
    if (value === undefined) return;
    awards.push({ input, name, value });
    refine.push({ input, name: counting.name, value });
  };
  const quoted = (value: string | undefined) => value && `"${value}"`;
  const amount = (value: number | undefined) => value?.toString();

  add('query', applied.query, 'Keyword');
  add('title_only', applied.title_only && 'true', 'AwardTitleOnly');
  add('person_last_name', wholeWord(applied.person_last_name), 'pi.pi_last_name');
  const firstName = applied.person_first_name;
  add('person_first_name', initialOf(firstName) ?? wholeWord(firstName), 'pi.pi_frst_name');
  add('include_co_pi', applied.include_co_pi ? 'true' : undefined, 'IncludeCoPI');
  add('program_officer', quoted(applied.program_officer), 'poName', { name: 'sign_blck_name' });
  add('awardee_name', quoted(applied.awardee_name), 'awardeeName', { name: 'organization' });
  add('awardee_uei', applied.awardee_uei, 'ueiNumber', { name: 'inst.org_uei_num' });
  add('awardee_parent_uei', applied.awardee_parent_uei, 'parentUeiNumber', {
    name: 'inst.org_prnt_uei_num',
  });
  const countries = applied.awardee_country && countryCodes(applied.awardee_country);
  add('awardee_country', countries, 'awardeeCountryCode', { name: 'inst.ctry_code' });
  const states = applied.awardee_states?.flatMap(filedStates).join(',');
  add('awardee_states', states, 'awardeeStateCode', { name: 'inst.st_code' });
  add('performance_site', quoted(applied.performance_site), 'perfLocation', {
    name: 'perf_inst.perf_inst_name',
  });
  const siteStates = applied.performance_state && filedStates(applied.performance_state).join(',');
  add('performance_state', siteStates, 'perfStateCode', { name: 'perf_inst.perf_st_code' });
  const siteCountries = applied.performance_country && countryCodes(applied.performance_country);
  add('performance_country', siteCountries, 'perfCountryCode', {
    name: 'perf_inst.perf_ctry_code',
  });
  add('performance_district', filedDistricts(applied.performance_district), 'perfDistrictCode', {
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
  // By code, because `transType` matches part of a name: `Contract` finds three types of award.
  add('award_type', applied.award_type && AWARD_TYPE_CODES[applied.award_type], 'awd_istr_code');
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
  // NSF leaves fellowships out itself, so not even a count can place a fellow in a district. Only
  // `transType` takes a list.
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

/** Whether an award-date window catches awards from before 1976 only by the day NSF loaded them. */
function catchesHistoricalByMistake({ award_date_from: from, award_date_to: to }: AppliedFilters) {
  return (
    from !== undefined &&
    from >= HISTORICAL_BEFORE &&
    from <= HISTORICAL_LOAD &&
    (to === undefined || to >= HISTORICAL_LOAD)
  );
}

/** Whether NSF can take a name in several spellings: only one of a single word. */
export const isOneWord = (name: string) => /^[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*$/u.test(name);

/**
 * NSF finds every name that starts with a bare one, so `Li` finds Liu. In quotes it matches a whole
 * word, which finds hyphenated names too. Several words in quotes each match alone. So one word can
 * bring its spellings without accents or apostrophes, and names of several words, hyphens, or
 * periods stay bare.
 */
const wholeWord = (name: string | undefined) => {
  if (!name || !isOneWord(name)) return name;
  const joined = name.replaceAll("'", '');
  return `"${[...new Set([name, plainLetters(name), joined, plainLetters(joined)])].join(' ')}"`;
};

/** The letter of a first name given as an initial, for every name that starts with it. */
export const initialOf = (name = '') => /^(\p{L})\.?$/u.exec(name)?.[1];
