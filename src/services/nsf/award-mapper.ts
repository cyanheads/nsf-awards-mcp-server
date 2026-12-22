/**
 * @fileoverview Reads NSF's award rows and turns them into the records the tools return: ISO dates,
 * reconciled money, clean identifiers, and no contact details.
 * @module services/nsf/award-mapper
 */

import { z } from '@cyanheads/mcp-ts-core';
import { isRecord } from '@cyanheads/mcp-ts-core/utils';
import { hasContacts, maskContacts } from './contact-details.js';
import { foldName } from './fold-name.js';
import { hasContent, htmlToMarkdown } from './html-to-markdown.js';

const SNIPPET_LENGTH = 300;
/** `awdSpAttnCode` of an award NSF ended early. */
const TERMINATED_CODE = '37';
/** Text NSF stores where it has no value. */
const PLACEHOLDERS = new Set(['data not available', 'name not available']);
/** What NSF calls the awardee when a person holds the award and it gives no name. */
const UNNAMED_PERSON = /^(?:individual|travel) award$/i;
/** What NSF adds to the name of an investigator who left the award. */
const FORMER = /\s*\(Former\)$/i;
/** Raw figures round to whole dollars, so fiscal-year lines may exceed them by this much. */
const ROUNDING_CENTS = 100;
/** Of the first year NSF had money. */
const FIRST_FISCAL_YEAR = 1950;

// --- NSF's row -----------------------------------------------------------------------------------

/** Free text. A blank is absent, and so is the word `null`, which NSF puts in some old records. */
const text = z
  .string()
  .nullish()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed === 'null' ? undefined : trimmed || undefined;
  });

/** Names and titles, which NSF pads with runs of spaces. */
const line = text.transform((value) =>
  value === undefined || isPlaceholder(value) ? undefined : oneLine(value),
);

/** Comma-joined codes. NSF repeats some of them in another case. */
const codes = text.transform((value) => [
  ...new Set(
    (value ?? '')
      .split(',')
      .map((code) => code.trim().toUpperCase())
      .filter(Boolean),
  ),
]);

const code = codes.transform(([first]) => first);

const isoDate = z.iso.date();

/** `MM/DD/YYYY` to ISO; anything else but a blank is unreadable. */
const date = text.transform((value, context) => {
  if (value === undefined) return;
  const [, month, day, year] = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(value) ?? [];
  const iso = `${year}-${month}-${day}`;
  if (isoDate.safeParse(iso).success) return iso;
  context.addIssue({ code: 'custom', message: 'not MM/DD/YYYY' });
  return z.NEVER;
});

/** `Name email` in one string, as NSF lists investigators; the address is dropped here. */
const people = z
  .array(z.string().nullable())
  .nullish()
  .transform((entries) =>
    (entries ?? [])
      .map((entry) =>
        oneLine(entry ?? '')
          .split(' ')
          .filter((word) => word !== 'null' && !word.includes('@'))
          .join(' '),
      )
      .filter((name) => name !== '' && !isPlaceholder(name.replace(FORMER, ''))),
  );

/** Text in a publication. A year or a page sent as a number must not cost the whole list. */
const citationText = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((value) => value?.toString().trim() || undefined);

const publicationRow = z.object({
  artPageNum: citationText,
  artTitl: citationText,
  auth: citationText,
  dgtlObjId: citationText,
  endPageNum: citationText,
  jrnlTitl: citationText,
  jrnlVol: citationText,
  jrnlYr: citationText,
  parPblcId: citationText,
  srceUri: citationText,
});

/**
 * The fields this server reads. Zod drops every other one, so contact fields and anything NSF adds
 * never reach a result.
 */
const awardRow = z.object({
  id: z.string().trim().min(1),
  title: line,
  transType: text,
  activeAwd: z.enum(['true', 'false']).transform((value) => value === 'true'),
  /** Whether this is one of the awards from before 1976 that NSF loaded on one day in 2004. */
  histAwd: text.transform((value) => value === 'true'),
  abstractText: text,
  awardeeName: line,
  awardeeCity: line,
  awardeeStateCode: code,
  awardeeCountryCode: code,
  /** Kept only as whether NSF has one. */
  awardeeAddress: text.transform((value) => value !== undefined),
  ueiNumber: code,
  parentUeiNumber: code,
  perfLocation: line,
  perfCity: line,
  perfStateCode: code,
  perfDistrictCode: code,
  pdPIName: line,
  piLastName: line,
  pi: people,
  coPDPI: people,
  poName: line,
  dirAbbr: line,
  orgCodeDir: code,
  /** Name of the directorate. */
  orgLongName: line,
  divAbbr: line,
  orgCodeDiv: code,
  /** Name of the division. */
  orgLongName2: line,
  managingPec: code,
  progEleCode: codes,
  fundProgramName: line,
  progRefCode: codes,
  program: line,
  cfdaNumber: codes,
  fundsObligated: z.unknown().optional(),
  fundsObligatedAmt: z.unknown().optional(),
  estimatedTotalAmt: text.transform((value, context) => {
    if (value === undefined) return;
    const cents = parseCents(value);
    if (cents !== undefined) return cents;
    context.addIssue({ code: 'custom', message: 'not an amount' });
    return z.NEVER;
  }),
  date,
  startDate: date,
  expDate: date,
  latestAmendmentDate: date,
  jrnl: z
    .array(publicationRow)
    .nullish()
    .transform((rows) => rows ?? []),
  projectOutComesReport: text,
  awdSpAttnCode: code,
  awdSpAttnDesc: line,
});

const REQUIRED_FIELDS = new Set(['id', 'activeAwd']);

/** An award's money in integer cents. */
interface AwardMoney {
  /** What NSF has committed, less what it took back. Absent when NSF gives no figure at all. */
  obligatedCents?: number;
  /** NSF's own total, which can still hold money it took back. */
  reportedCents?: number;
  /** Obligations by fiscal year; empty when they can't account for `obligatedCents`. */
  years: { cents: number; fiscalYear: number }[];
}

/** One award as NSF sent it, read but not yet shaped for a tool. Holds no contact field. */
export type AwardRow = Omit<
  z.output<typeof awardRow>,
  'fundsObligated' | 'fundsObligatedAmt' | 'histAwd'
> & {
  /** Absent when a money field could not be read, which makes every figure of the award unknown. */
  money?: AwardMoney;
};

/**
 * Reads one row. An optional field of an unexpected type or format becomes absent and is named in
 * `unreadableFields`. Returns `undefined` for a row that is not an award.
 */
export function readAwardRow(
  value: unknown,
): { row: AwardRow; unreadableFields: string[] } | undefined {
  if (!isRecord(value)) return;
  const unreadableFields: string[] = [];
  let parsed = awardRow.safeParse(value);
  if (!parsed.success) {
    const failed = new Set(parsed.error.issues.map(({ path }) => String(path[0])));
    if (!failed.isDisjointFrom(REQUIRED_FIELDS)) return;
    unreadableFields.push(...failed);
    parsed = awardRow.safeParse(
      Object.fromEntries(Object.entries(value).filter(([field]) => !failed.has(field))),
    );
    if (!parsed.success) return;
  }
  const { fundsObligated, fundsObligatedAmt, histAwd, ...row } = parsed.data;
  // The award date of these is the day of the load, not of the award.
  if (histAwd) row.date = undefined;
  const money = readMoney(fundsObligated, fundsObligatedAmt);
  if (typeof money === 'string') return { row, unreadableFields: [...unreadableFields, money] };
  return { row: { ...row, money }, unreadableFields };
}

// --- Money ---------------------------------------------------------------------------------------

/**
 * Reconciles NSF's total with its fiscal-year lines and keeps the smaller, because the total often
 * keeps money NSF later took back. Returns the name of the field that can't be read, if one can't:
 * skipping the bad part would make the figure quietly wrong.
 */
function readMoney(lines: unknown, total: unknown): AwardMoney | string {
  if (!(lines == null || Array.isArray(lines))) return 'fundsObligated';
  const years: AwardMoney['years'] = [];
  let isMisdated = false;
  for (const entry of lines ?? []) {
    if (entry == null || String(entry).trim() === '') continue;
    const [, year, sign, amount = ''] =
      /^\s*FY\s*(\d{1,4})\s*=\s*(-?\$-?)([\d,]+(?:\.\d+)?)\s*$/.exec(String(entry)) ?? [];
    const cents = parseCents(amount);
    if (year === undefined || sign === undefined || cents === undefined) return 'fundsObligated';
    const fiscalYear = Number(year);
    if (fiscalYear < FIRST_FISCAL_YEAR) isMisdated = true;
    else years.push({ cents: sign.includes('-') ? -cents : cents, fiscalYear });
  }

  if (!(total == null || typeof total === 'string')) return 'fundsObligatedAmt';
  const reportedCents = total?.trim() ? parseCents(total) : undefined;
  if (total?.trim() && reportedCents === undefined) return 'fundsObligatedAmt';

  const allocated = years.reduce((sum, { cents }) => sum + cents, 0);
  // Such a line, `FY 550` on one award, is a slip only when the others make up the whole total.
  if (
    isMisdated &&
    (reportedCents === undefined || Math.abs(allocated - reportedCents) > ROUNDING_CENTS)
  )
    return 'fundsObligated';

  if (years.length === 0)
    return reportedCents === undefined
      ? { years }
      : { obligatedCents: reportedCents, reportedCents, years };
  if (reportedCents === undefined) return { obligatedCents: allocated, years };
  return allocated <= reportedCents + ROUNDING_CENTS
    ? { obligatedCents: allocated, reportedCents, years }
    : { obligatedCents: reportedCents, reportedCents, years: [] };
}

/** `477,767.00`, with or without `$` and a minus sign, in cents. */
function parseCents(value: string): number | undefined {
  const [, sign, whole, fraction = ''] =
    /^(-?\$?-?)(\d[\d,]*)(?:\.(\d{1,2}))?$/.exec(value.trim()) ?? [];
  if (sign === undefined || whole === undefined) return;
  const cents = Number(whole.replaceAll(',', '')) * 100 + Number(fraction.padEnd(2, '0'));
  return sign.includes('-') ? -cents : cents;
}

/** An amount that may be unknown, from the integer cents this server computes in. */
export const toDollars = (cents: number | undefined) =>
  cents === undefined ? undefined : cents / 100;

// --- Tool records --------------------------------------------------------------------------------

const awardeeShape = {
  name: z.string().optional().describe('Awardee, as NSF records it.'),
  kind: z
    .enum(['organization', 'person'])
    .describe('person when an individual holds the award, as fellows do.'),
  city: z.string().optional().describe('City of an organization. Withheld for a person.'),
  state: z.string().optional().describe('Two-letter state or territory code.'),
  uei: z.string().optional().describe('Unique Entity ID, for awardee_uei.'),
};

const summaryShape = {
  id: z.string().describe('Award number.'),
  title: z.string().optional().describe('Award title.'),
  pi: z.string().optional().describe('Principal investigator.'),
  co_pis: z.array(z.string()).describe('Co-investigators.'),
  former_investigators: z.array(z.string()).describe('Investigators who have left the award.'),
  awardee: z.object(awardeeShape).describe('Who received the award.'),
  managing_program_code: z
    .string()
    .optional()
    .describe('Code of the program that manages the award, for programs.'),
  program_names: z
    .string()
    .optional()
    .describe(
      'Names of the funding programs, as NSF joins them. A name can hold a comma, so they may not line up with codes.',
    ),
  directorate: z.string().optional().describe('Directorate abbreviation.'),
  division: z.string().optional().describe('Division abbreviation.'),
  division_code: z.string().optional().describe('Division code, for division.'),
  alns: z.array(z.string()).describe('Assistance Listing Numbers.'),
  award_type: z
    .string()
    .optional()
    .describe('Kind of award. Absent on most awards from before 1976, like award_date.'),
  award_date: z.string().optional().describe('Date NSF made the award (YYYY-MM-DD).'),
  start_date: z.string().optional().describe('Start date (YYYY-MM-DD).'),
  expiration_date: z.string().optional().describe('Expiration date (YYYY-MM-DD).'),
  obligated_amount: z
    .number()
    .optional()
    .describe('Dollars NSF has committed so far, net of money it took back.'),
  active: z.boolean().describe('Whether the expiration date is still ahead.'),
  terminated: z.boolean().describe('Whether NSF ended the award early.'),
  publication_count: z.number().describe('Publications nsf_get_awards can return.'),
  has_project_outcomes: z
    .boolean()
    .describe('Whether nsf_get_awards can return an outcomes report.'),
  award_url: z.string().describe('Award page on nsf.gov.'),
};

/** One award in a list of search results. */
export const AwardSummarySchema = z
  .object({
    ...summaryShape,
    abstract_snippet: z
      .string()
      .optional()
      .describe('First 300 characters of the abstract. Ends with … when there is more.'),
  })
  .describe('One award.');

const PublicationSchema = z.object({
  title: z.string().optional().describe('Title.'),
  authors: z.string().optional().describe('Authors, as reported.'),
  journal: z.string().optional().describe('Journal or venue.'),
  year: z.string().optional().describe('Year.'),
  volume: z.string().optional().describe('Volume.'),
  pages: z.string().optional().describe('Pages.'),
  doi: z.string().optional().describe('DOI without a resolver.'),
  other_identifier: z
    .string()
    .optional()
    .describe("What NSF's DOI field held when it was not a DOI, such as an ISSN."),
  url: z.string().optional().describe('Link the grantee gave.'),
  full_text_url: z.string().optional().describe("Free full text in NSF's repository."),
});

/** One full award record. */
export const AwardDetailSchema = z.object({
  ...summaryShape,
  awardee: z
    .object({
      ...awardeeShape,
      parent_uei: z.string().optional().describe('Unique Entity ID of the parent organization.'),
    })
    .describe('Who received the award.'),
  abstract: z.string().optional().describe('Abstract. Rare before about 1990.'),
  program_officer: z.string().optional().describe('NSF program officer.'),
  performance_site: z
    .object({
      name: z.string().optional().describe('Institution or place.'),
      city: z.string().optional().describe('City.'),
      state: z.string().optional().describe('Two-letter state or territory code.'),
      congressional_district: z
        .string()
        .optional()
        .describe('Congressional district, such as WA07, for performance_district.'),
    })
    .optional()
    .describe('Where the work is done. For a person, only a host institution and its state.'),
  program_element_codes: z
    .array(z.string())
    .describe('Codes of every program that funds the award, for programs.'),
  program_reference_codes: z
    .array(z.string())
    .describe('Codes of NSF-wide initiatives on the award, for programs.'),
  program_reference_names: z
    .string()
    .optional()
    .describe('Names of the initiatives, as NSF joins them. They do not line up with codes.'),
  obligations_by_fiscal_year: z
    .array(
      z
        .object({
          fiscal_year: z.number().describe('Federal fiscal year, October through September.'),
          amount: z
            .number()
            .describe('Dollars committed that year; negative when NSF took some back.'),
        })
        .describe('One fiscal year.'),
    )
    .describe("Commitments by year. Empty when NSF's yearly lines do not fit its total."),
  reported_obligated: z
    .number()
    .optional()
    .describe("NSF's own total in dollars, which can keep money it took back."),
  estimated_total: z
    .number()
    .optional()
    .describe('Dollars NSF expected the award to reach when it made it.'),
  nsf_status_note: z.string().optional().describe("NSF's note on the status of the award."),
  latest_amendment_date: z.string().optional().describe('Date of the last amendment (YYYY-MM-DD).'),
  publications: z
    .array(PublicationSchema.describe('One publication.'))
    .optional()
    .describe('Publications the grantee reported. Present when included.'),
  project_outcomes: z
    .string()
    .optional()
    .describe('Final public report from the grantee, as Markdown. Present when included.'),
});

export type AwardSummary = z.infer<typeof AwardSummarySchema>;
export type AwardDetail = z.infer<typeof AwardDetailSchema>;
export type Publication = z.infer<typeof PublicationSchema>;

/** Sections of a full record that are long enough to be asked for. */
export const AWARD_SECTIONS = ['publications', 'project_outcomes'] as const;
type AwardSection = (typeof AWARD_SECTIONS)[number];

/** An award as search lists it. */
export function toSummary(row: AwardRow): AwardSummary {
  return { ...toCommon(row), abstract_snippet: snippetOf(row.abstractText) };
}

/** A full record, with the long sections only when asked for. */
export function toDetail(row: AwardRow, sections: readonly AwardSection[]): AwardDetail {
  const common = toCommon(row);
  return {
    ...common,
    awardee: { ...common.awardee, parent_uei: row.parentUeiNumber },
    abstract: row.abstractText && maskContacts(row.abstractText),
    program_officer: row.poName,
    performance_site: performanceSiteOf(row),
    program_element_codes: row.progEleCode,
    program_reference_codes: row.progRefCode,
    program_reference_names: row.program,
    obligations_by_fiscal_year: (row.money?.years ?? []).map(({ cents, fiscalYear }) => ({
      fiscal_year: fiscalYear,
      amount: cents / 100,
    })),
    reported_obligated: toDollars(row.money?.reportedCents),
    estimated_total: toDollars(row.estimatedTotalAmt || undefined),
    nsf_status_note: row.awdSpAttnDesc,
    latest_amendment_date: row.latestAmendmentDate,
    publications: sections.includes('publications') ? row.jrnl.map(toPublication) : undefined,
    project_outcomes: sections.includes('project_outcomes') ? outcomesOf(row) : undefined,
  };
}

/** A code NSF groups awards by, and what it stands for. */
interface NamedCode {
  code: string | undefined;
  name: string | undefined;
}

/** A directorate or division. Its `name` starts with the abbreviation. */
interface NamedOffice extends NamedCode {
  abbreviation: string | undefined;
}

/**
 * What an analysis keeps of an award: enough to total it, to group it, and to fill its row of the
 * awards table. Text is masked, and no city or address is kept.
 */
export interface CohortRow {
  active: boolean;
  awardDate: string | undefined;
  /** A person has no UEI. */
  awardee:
    | { kind: 'person'; name?: string }
    | { kind: 'organization'; name?: string; uei?: string };
  awardType: string | undefined;
  directorate: NamedOffice;
  division: NamedOffice;
  /** Comma-joined codes of every program that funds the award. */
  elementCodes: string;
  estimatedCents: number | undefined;
  expirationDate: string | undefined;
  id: string;
  managingProgram: string | undefined;
  money: AwardMoney | undefined;
  /** Never a person's. */
  performanceDistrict: string | undefined;
  /** For a person, only the state of a host institution. */
  performanceState: string | undefined;
  pi: string | undefined;
  /** Names of the programs in `elementCodes`, as NSF joins them: with commas, which a name can hold. */
  programNames: string | undefined;
  /** Comma-joined codes of the NSF-wide initiatives on the award. */
  referenceCodes: string;
  startDate: string | undefined;
  /** The awardee's. */
  state: string | undefined;
  terminated: boolean;
  title: string | undefined;
}

/** An award as an analysis counts and stages it. */
export function toCohortRow(row: AwardRow): CohortRow {
  const site = performanceSiteOf(row);
  const named = (abbreviation: string | undefined, name: string | undefined) =>
    [abbreviation, name].filter(Boolean).join(': ') || undefined;
  return {
    id: row.id,
    title: row.title && maskContacts(row.title),
    pi: investigatorsOf(row).pi,
    awardDate: row.date,
    startDate: row.startDate,
    expirationDate: row.expDate,
    active: row.activeAwd,
    terminated: isTerminated(row),
    awardee: {
      ...(row.awardeeName && { name: row.awardeeName }),
      ...(isPerson(row)
        ? { kind: 'person' }
        : { kind: 'organization', ...(row.ueiNumber && { uei: row.ueiNumber }) }),
    },
    awardType: row.transType,
    directorate: {
      abbreviation: row.dirAbbr,
      code: row.orgCodeDir,
      name: named(row.dirAbbr, row.orgLongName),
    },
    division: {
      abbreviation: row.divAbbr,
      code: row.orgCodeDiv,
      name: named(row.divAbbr, row.orgLongName2),
    },
    managingProgram: row.managingPec,
    programNames: row.fundProgramName,
    elementCodes: row.progEleCode.join(','),
    referenceCodes: row.progRefCode.join(','),
    state: row.awardeeStateCode,
    performanceState: site?.state,
    performanceDistrict: site?.congressional_district,
    money: row.money,
    estimatedCents: row.estimatedTotalAmt || undefined,
  };
}

const isTerminated = (row: AwardRow) => row.awdSpAttnCode === TERMINATED_CODE;

/**
 * Whether the award is held by an individual, in practice a fellow or a traveler. NSF then files the
 * person's own address as the awardee's and usually as the performance site. A blank address alone
 * says nothing: NSF lacks one for many organizations in awards from before about 2000.
 */
export function isPerson(row: AwardRow): boolean {
  if (row.ueiNumber) return false;
  if (row.transType === 'Fellowship Award') return true;
  if (!row.awardeeName) return !row.awardeeAddress;
  const surname = row.piLastName && foldName(row.piLastName);
  return (
    UNNAMED_PERSON.test(row.awardeeName) ||
    Boolean(surname && ` ${foldName(row.awardeeName)} `.includes(` ${surname} `))
  );
}

function investigatorsOf(
  row: AwardRow,
): Pick<AwardSummary, 'co_pis' | 'former_investigators' | 'pi'> {
  const investigators = [...row.pi, ...row.coPDPI].map((name) => ({
    isFormer: FORMER.test(name),
    name: name.replace(FORMER, ''),
  }));
  const current = investigators.filter(({ isFormer }) => !isFormer).map(({ name }) => name);
  const pi = row.pdPIName ?? (row.pi.some((name) => name === current[0]) ? current[0] : undefined);
  // NSF also marks someone former in one role who is still on the award in the other.
  const left = investigators.filter(
    ({ isFormer, name }) => isFormer && name !== pi && !current.includes(name),
  );
  return {
    pi,
    co_pis: unique(current.filter((name) => name !== pi)),
    former_investigators: unique(left.map(({ name }) => name)),
  };
}

function toCommon(row: AwardRow): Omit<AwardSummary, 'abstract_snippet'> {
  const holder = isPerson(row) ? 'person' : 'organization';
  return {
    id: row.id,
    title: row.title && maskContacts(row.title),
    ...investigatorsOf(row),
    awardee: {
      name: row.awardeeName,
      kind: holder,
      city: holder === 'person' ? undefined : row.awardeeCity,
      state: row.awardeeStateCode,
      uei: row.ueiNumber,
    },
    managing_program_code: row.managingPec,
    program_names: row.fundProgramName,
    directorate: row.dirAbbr,
    division: row.divAbbr,
    division_code: row.orgCodeDiv,
    alns: row.cfdaNumber,
    award_type: row.transType,
    award_date: row.date,
    start_date: row.startDate,
    expiration_date: row.expDate,
    obligated_amount: toDollars(row.money?.obligatedCents),
    active: row.activeAwd,
    terminated: isTerminated(row),
    publication_count: row.jrnl.length,
    has_project_outcomes: hasContent(row.projectOutComesReport ?? ''),
    award_url: `https://www.nsf.gov/awardsearch/show-award/?AWD_ID=${encodeURIComponent(row.id)}`,
  };
}

/** For a person, the site is reported only when it is a host institution, and never its city. */
function performanceSiteOf(row: AwardRow): AwardDetail['performance_site'] {
  const state = row.perfStateCode;
  if (isPerson(row)) {
    const name = row.perfLocation;
    const isHost =
      name && !isSameName(name, 'Fellowships') && !isSameName(name, row.awardeeName ?? '');
    return isHost ? { name, state } : undefined;
  }
  const site = {
    name: row.perfLocation,
    city: row.perfCity,
    state,
    congressional_district: /^[A-Z]{2}\d\d$/.test(row.perfDistrictCode ?? '')
      ? row.perfDistrictCode
      : undefined,
  };
  return Object.values(site).some(Boolean) ? site : undefined;
}

function toPublication(row: z.output<typeof publicationRow>): Publication {
  return {
    title: maskedLine(row.artTitl),
    authors: maskedLine(row.auth),
    journal: maskedLine(row.jrnlTitl),
    year: maskedLine(row.jrnlYr),
    volume: maskedLine(row.jrnlVol),
    pages: maskedLine(pagesOf(row.artPageNum, row.endPageNum)),
    ...identifierOf(row.dgtlObjId),
    url: webAddress(row.srceUri),
    full_text_url:
      row.parPblcId && `https://par.nsf.gov/biblio/${encodeURIComponent(row.parPblcId)}`,
  };
}

function pagesOf(first: string | undefined, last: string | undefined): string | undefined {
  if (!first || !last) return first ?? last;
  return first === last || first.includes('-') || !/^\w+$/.test(last) ? first : `${first}-${last}`;
}

/**
 * NSF's DOI field mixes bare DOIs, resolver links (some doubled), trailing notes, ISSNs, and other
 * links. What isn't a DOI once cleaned is returned as NSF gave it.
 */
function identifierOf(value: string | undefined): Pick<Publication, 'doi' | 'other_identifier'> {
  if (!value) return {};
  const [cleaned = ''] = value
    .replace(/^(?:https?:\/\/|(?:dx\.|www\.)?doi\.org\/|doi[\s:]+)+/i, '')
    .split(/\s/);
  const doi = cleaned.replace(/[.,;]$/, '').toLowerCase();
  if (doi === '') return {};
  return /^10\.\d{4,9}\/./.test(doi) && !hasContacts(doi)
    ? { doi }
    : { other_identifier: maskedLine(value) };
}

/** An absolute http(s) address that holds no contact detail. */
function webAddress(value: string | undefined): string | undefined {
  if (!value || hasContacts(value)) return;
  const protocol = URL.parse(value)?.protocol;
  return protocol === 'https:' || protocol === 'http:' ? value : undefined;
}

/** The outcomes report, or `undefined` when there is none or it holds only editor markup. */
function outcomesOf(row: AwardRow): string | undefined {
  return (row.projectOutComesReport && htmlToMarkdown(row.projectOutComesReport)) || undefined;
}

/** Cut after masking, so a cut can't leave half an address behind. */
function snippetOf(abstract: string | undefined): string | undefined {
  const snippet = maskedLine(abstract);
  if (snippet === undefined || snippet.length <= SNIPPET_LENGTH) return snippet;
  return `${snippet
    .slice(0, SNIPPET_LENGTH)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd()}…`;
}

function isPlaceholder(value: string): boolean {
  return PLACEHOLDERS.has(value.toLowerCase());
}

function maskedLine(value: string | undefined): string | undefined {
  return value === undefined ? undefined : maskContacts(oneLine(value));
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** True for `Smith, Jane A` beside `Jane A. Smith`, and for `De La Cruz` beside `DeLaCruz`. */
function isSameName(a: string, b: string): boolean {
  const [first = [], second = []] = [a, b].map((name) => foldName(name).split(' '));
  return (
    first.join('') === second.join('') || first.toSorted().join(' ') === second.toSorted().join(' ')
  );
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
