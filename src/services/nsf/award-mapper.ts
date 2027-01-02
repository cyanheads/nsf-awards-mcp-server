/**
 * @fileoverview Reads NSF's award rows and turns them into the records the tools return: ISO dates,
 * reconciled money, clean identifiers, and no contact details.
 * @module services/nsf/award-mapper
 */

import { z } from '@cyanheads/mcp-ts-core';
import { isRecord } from '@cyanheads/mcp-ts-core/utils';
import { hasContacts, maskContacts } from './contact-details.js';
import { countryName } from './countries.js';
import { foldName } from './fold-name.js';
import { hasContent, htmlToMarkdown } from './html-to-markdown.js';
import { decodeEntities, plainAbstract, plainTitle } from './plain-text.js';
import { PROGRAM_ELEMENT_NAMES } from './program-codes.js';
import { publicationIdentifiers } from './publication-identifiers.js';
import { FELLOWSHIP, postalState } from './reference-data.js';

const SNIPPET_LENGTH = 300;
/** NSF kept this many characters of an outcomes report until mid-2016, and put `...` after them. */
const CUT_REPORT_LENGTH = 4_000;
/** NSF caps an outcomes report at this many characters of HTML, cutting mid-tag without `...`. */
const MAX_REPORT_LENGTH = 500_000;
/** NSF's own line after the text of every whole report. */
const REPORT_FOOTER = /Last Modified: \d\d\/\d\d\/\d{4}/;
/** `awdSpAttnCode` of an award NSF ended early. */
const TERMINATED_CODE = '37';
/** Text NSF stores where it has no value. */
const PLACEHOLDERS = new Set(['data not available', 'name not available']);
/** What NSF calls the awardee when a person holds the award and it gives no name. */
const UNNAMED_PERSON = /^(?:individual|travel) award$/i;
/** A word in the name of a firm or an institution, and never in a person's. */
const ORGANIZATION_WORD =
  /\b(?:associates|college|company|consultants|corp|corporation|foundation|inc|incorporated|institute|laboratories|laboratory|llc|ltd|society|university)\b/i;
/** What NSF adds to the name of an investigator who left the award. */
const FORMER = /\s*\(Former\)$/i;
/** Raw figures round to whole dollars, so each fiscal-year line adds this much rounding slack. */
const ROUNDING_CENTS = 100;
/** IEEE 754 binary32 half-ULP relative precision (2^-24), matching NSF's float32 `fundsObligatedAmt`. */
const FLOAT32_HALF_ULP = 2 ** -24;
/** Of the first year NSF had money. */
const FIRST_FISCAL_YEAR = 1950;

// --- NSF's row -----------------------------------------------------------------------------------

/**
 * A string as `read` turns it into plain text. A blank is absent, and so is the word `null`, which
 * NSF puts in some old records.
 */
const textFrom = (read: (raw: string) => string) =>
  z
    .string()
    .nullish()
    .transform((value) => {
      const plain = value && read(value).trim();
      return plain === 'null' ? undefined : plain || undefined;
    });

/**
 * Text in any field but the outcomes report. Entities are decoded here, before anything compares or
 * masks it, so an address written with them is masked and a name means the same person.
 */
const text = textFrom(decodeEntities);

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

const stateCode = code.transform((value) => value && postalState(value));
const districtCode = code.transform((value) => value?.replace(/^[A-Z]{2}(?=\d\d$)/, postalState));

const isoDate = z.iso.date();

/** NSF began in 1950. An older date is one it lacks, written as `01/01/1900`, or a slip. */
const FIRST_DATE = '1950-01-01';

/** `MM/DD/YYYY` to ISO; anything else but a blank is unreadable. */
const date = text.transform((value, context) => {
  if (value === undefined) return;
  const [, month, day, year] = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(value) ?? [];
  const iso = `${year}-${month}-${day}`;
  if (isoDate.safeParse(iso).success) return iso < FIRST_DATE ? undefined : iso;
  context.addIssue({ code: 'custom', message: 'not MM/DD/YYYY' });
  return z.NEVER;
});

/**
 * What NSF has after a name: an email address, or on older awards a phone number, an address that lost
 * its `@`, or a mailbox in a network of the time, such as `FAX: 206/555-0100`, `jdoe vax.example.edu`,
 * `Bitnet:`, or `J.DOE/OMNET`.
 */
const CONTACT_AFTER_NAME =
  / (?:\S*(?:@|\d\d|[:#])|c\/o |(?:[a-z]+ )?[^\s@]*[a-z\d]{2}\.[a-z]{2}[^\s@]*(?= |$)|(?:[A-Za-z]\.\S+ )?\S*(?:[Oo][Mm]|[Bb][Ii][Tt])[Nn][Ee][Tt]|(?:FAX|fax|TEL|tel|EXT|ext)\b(?!-)|Fax Number|[Pp]hone \W?\d).*/;

/** `Name email` in one string, as NSF lists investigators; contact details are dropped here. */
const people = z
  .array(z.string().nullable())
  .nullish()
  .transform((entries) =>
    (entries ?? [])
      .map((entry) => nameOf(oneLine(decodeEntities(entry ?? ''))))
      .filter((name) => name !== '' && !isPlaceholder(name.replace(FORMER, ''))),
  );

/** The name in an entry, with the mark of a former investigator behind it. */
function nameOf(entry: string): string {
  const [before = '', ...after] = ` ${entry}`.split(/ \(Former\)/i);
  const name = [before, ...after]
    .join('')
    .replace(CONTACT_AFTER_NAME, '')
    .split(' ')
    .filter((word) => word !== '' && word !== 'null')
    .join(' ');
  return name !== '' && after.length > 0 ? `${name} (Former)` : name;
}

/** Text in a publication. A year or a page sent as a number must not cost the whole list. */
const citationFrom = (read: (raw: string) => string) =>
  z
    .union([z.string(), z.number()])
    .nullish()
    .transform((value) => read(value?.toString() ?? '').trim() || undefined);

const citationText = citationFrom(decodeEntities);
/** Text that publishers send with HTML and MathML tags. */
const markedText = citationFrom(plainTitle);

const publicationRow = z.object({
  artPageNum: citationText,
  artTitl: markedText,
  auth: markedText,
  dgtlObjId: citationText,
  endPageNum: citationText,
  jrnlTitl: markedText,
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
  abstractText: textFrom(plainAbstract),
  awardeeName: line,
  awardeeCity: line,
  awardeeStateCode: stateCode,
  awardeeCountryCode: code,
  /** Kept only as whether NSF has one. */
  awardeeAddress: text.transform((value) => value !== undefined),
  ueiNumber: code,
  parentUeiNumber: code,
  perfLocation: line,
  perfCity: line,
  perfStateCode: stateCode,
  perfCountryCode: code,
  perfDistrictCode: districtCode,
  pdPIName: line,
  piId: line,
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
  /** HTML as NSF sent it: its parser decodes entities itself, and its length tells if NSF cut it. */
  projectOutComesReport: z
    .string()
    .nullish()
    .transform((html) =>
      ['', 'null'].includes(html?.trim() ?? '') ? undefined : (html ?? undefined),
    ),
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
 * The yearly sum reflects money NSF took back. Keep it even above the reported total within
 * rounding tolerance. A larger excess leaves only the reported total. Return the name of an
 * unreadable field because skipping one part would change the figure.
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
  const tolerance = reportedCents === undefined ? 0 : moneyToleranceCents(reportedCents, years);
  // Such a line, `FY 550` on one award, is a slip only when the others make up the whole total.
  if (
    isMisdated &&
    (reportedCents === undefined || Math.abs(allocated - reportedCents) > tolerance)
  )
    return 'fundsObligated';

  if (years.length === 0)
    return reportedCents === undefined
      ? { years }
      : { obligatedCents: reportedCents, reportedCents, years };
  if (reportedCents === undefined) return { obligatedCents: allocated, years };
  return allocated <= reportedCents + tolerance
    ? { obligatedCents: allocated, reportedCents, years }
    : { obligatedCents: reportedCents, reportedCents, years: [] };
}

/**
 * Maximum rounding gap in cents between NSF's total and its fiscal-year lines: $1 per line for
 * whole-dollar rounding plus 32-bit float rounding on the total and each line's magnitude.
 */
function moneyToleranceCents(reportedCents: number, years: AwardMoney['years']): number {
  const sumAbsLineCents = years.reduce((sum, { cents }) => sum + Math.abs(cents), 0);
  return (
    years.length * ROUNDING_CENTS + FLOAT32_HALF_ULP * (Math.abs(reportedCents) + sumAbsLineCents)
  );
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

const STATE_DESCRIPTION =
  'Two-letter state or territory code. Outside the United States NSF puts other text here, such as ILE-DE-FRANCE.';

const awardeeShape = {
  name: z.string().optional().describe('Awardee, as NSF records it.'),
  kind: z
    .enum(['organization', 'person'])
    .describe('person when an individual holds the award, as fellows do.'),
  city: z.string().optional().describe('City of an organization. Withheld for a person.'),
  state: z.string().optional().describe(STATE_DESCRIPTION),
  country: z
    .string()
    .optional()
    .describe('Country, for awardee_country. Absent when it is not known.'),
  uei: z.string().optional().describe('Unique Entity ID, for awardee_uei.'),
  parent_uei: z
    .string()
    .optional()
    .describe('Unique Entity ID of the recorded parent organization, for awardee_parent_uei.'),
};

const summaryShape = {
  id: z.string().describe('Award number.'),
  title: z.string().optional().describe('Award title.'),
  pi: z.string().optional().describe('Principal investigator.'),
  pi_id: z
    .string()
    .optional()
    .describe(
      "NSF's ID for the lead investigator, who can differ from the person searched for or remain a former PI after a transfer. One ID is one person, though NSF gave some people two.",
    ),
  co_pis: z.array(z.string()).describe('Co-investigators.'),
  former_investigators: z.array(z.string()).describe('Investigators who have left the award.'),
  awardee: z.object(awardeeShape).describe('Who received the award.'),
  managing_program_code: z
    .string()
    .optional()
    .describe('Code of the program that manages the award, for programs.'),
  managing_program_name: z
    .string()
    .optional()
    .describe('Name of the program that manages the award.'),
  program_names: z
    .string()
    .optional()
    .describe(
      'Names of the funding programs, as NSF joins them. A name can hold a comma, so they may not line up with codes.',
    ),
  program_officer: z.string().optional().describe('NSF program officer.'),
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
    reported_obligated: z
      .number()
      .optional()
      .describe(
        "NSF's reported total in dollars when it differs from obligated_amount. min_obligated, max_obligated and size facets use this figure even when transfers leave zero net dollars.",
      ),
    performance_site: z
      .string()
      .optional()
      .describe(
        'Institution or place where the work is done. For a person, only a host institution.',
      ),
    abstract_snippet: z
      .string()
      .optional()
      .describe('First 300 characters of the abstract. Ends with … when there is more.'),
  })
  .describe('One award.');

const PublicationSchema = z.object({
  title: z
    .string()
    .optional()
    .describe(
      'Title, without markup. NSF keeps 255 characters, so a long one is cut, and only some of those end in ….',
    ),
  authors: z
    .string()
    .optional()
    .describe('Authors, as reported. NSF keeps 255 characters, so a long list is cut.'),
  journal: z.string().optional().describe('Journal or venue.'),
  year: z.string().optional().describe('Year.'),
  volume: z
    .string()
    .optional()
    .describe('Volume. NSF keeps seven characters, so a long one is cut.'),
  pages: z
    .string()
    .optional()
    .describe('Pages. NSF keeps nine characters, so a long range can lose its end.'),
  doi: z.string().optional().describe('First available DOI, without a resolver.'),
  additional_dois: z
    .array(z.string().describe('DOI without a resolver.'))
    .optional()
    .describe('Other distinct DOIs in NSF order. Position does not identify a correction.'),
  other_identifier: z
    .string()
    .optional()
    .describe("Other values in NSF's DOI field, such as an ISSN or a masked identifier."),
  url: z.string().optional().describe('Link the grantee gave.'),
  full_text_url: z.string().optional().describe("Free full text in NSF's repository."),
});

/** One full award record. */
export const AwardDetailSchema = z.object({
  ...summaryShape,
  abstract: z.string().optional().describe('Abstract. Rare before about 1990.'),
  performance_site: z
    .object({
      name: z.string().optional().describe('Institution or place.'),
      city: z.string().optional().describe('City.'),
      state: z.string().optional().describe(STATE_DESCRIPTION),
      country: z
        .string()
        .optional()
        .describe('Country, for performance_country. Absent when it is not known.'),
      congressional_district: z
        .string()
        .optional()
        .describe('Congressional district, such as WA07, for performance_district.'),
    })
    .optional()
    .describe(
      'Where the work is done. For a person, only a host institution, with its state and country.',
    ),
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
    .describe(
      "Commitments by year. Empty when the lines are absent or exceed NSF's total by more than rounding allows.",
    ),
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
    .describe(
      'Publications the grantee reported, sliced by publications_offset and publications_limit. Present when included.',
    ),
  publications_next_offset: z
    .number()
    .optional()
    .describe(
      'Offset of the next page of publications for this award. Absent when no more citations remain or publications were not included.',
    ),
  project_outcomes: z
    .string()
    .optional()
    .describe('Final public report from the grantee, as Markdown. Present when included.'),
  project_outcomes_cut_by_nsf: z
    .literal(true)
    .optional()
    .describe(
      "True when NSF cut the end off the report, either at its 4,000-character limit before mid-2016 or at its 500,000-character HTML cap. NSF's API does not have the rest. Absent otherwise.",
    ),
});

export type AwardSummary = z.infer<typeof AwardSummarySchema>;
export type AwardDetail = z.infer<typeof AwardDetailSchema>;
export type Publication = z.infer<typeof PublicationSchema>;

/** Sections of a full record that are long enough to be asked for. */
export const AWARD_SECTIONS = ['publications', 'project_outcomes'] as const;
type AwardSection = (typeof AWARD_SECTIONS)[number];

/** An award as search lists it. */
export function toSummary(row: AwardRow): AwardSummary {
  const { reportedCents, obligatedCents } = row.money ?? {};
  return {
    ...toCommon(row),
    ...(reportedCents !== undefined &&
      reportedCents !== obligatedCents && {
        reported_obligated: toDollars(reportedCents),
      }),
    performance_site: performanceSiteOf(row)?.name,
    abstract_snippet: snippetOf(row.abstractText),
  };
}

/** A slice of an award's publication list. */
export interface PublicationsPage {
  limit: number;
  offset: number;
}

/** A full record, with the long sections only when asked for. */
export function toDetail(
  row: AwardRow,
  sections: readonly AwardSection[],
  publications?: PublicationsPage,
): AwardDetail {
  return {
    ...toCommon(row),
    abstract: row.abstractText && maskContacts(row.abstractText),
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
    ...(sections.includes('publications') && publicationsOf(row.jrnl, publications)),
    ...(sections.includes('project_outcomes') && outcomesOf(row)),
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
    | { kind: 'organization'; name?: string; uei?: string; parentUei?: string };
  awardType: string | undefined;
  /** Name of the awardee's. */
  country: string | undefined;
  directorate: NamedOffice;
  division: NamedOffice;
  /** Comma-joined codes of every program that funds the award. */
  elementCodes: string;
  estimatedCents: number | undefined;
  expirationDate: string | undefined;
  id: string;
  managingProgram: string | undefined;
  money: AwardMoney | undefined;
  /** For a person, only the country of a host institution. */
  performanceCountry: string | undefined;
  /** Never a person's. */
  performanceDistrict: string | undefined;
  /** For a person, only the name of a host institution. */
  performanceSite: string | undefined;
  /** For a person, only the state of a host institution. */
  performanceState: string | undefined;
  pi: string | undefined;
  piId: string | undefined;
  /** Names of the programs in `elementCodes`, as NSF joins them: with commas, which a name can hold. */
  programNames: string | undefined;
  programOfficer: string | undefined;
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
    piId: row.piId,
    awardDate: row.date,
    startDate: row.startDate,
    expirationDate: row.expDate,
    active: row.activeAwd,
    terminated: isTerminated(row),
    awardee: {
      ...(row.awardeeName && { name: row.awardeeName }),
      ...(isPerson(row)
        ? { kind: 'person' }
        : {
            kind: 'organization',
            ...(row.ueiNumber && { uei: row.ueiNumber }),
            ...(row.parentUeiNumber && { parentUei: row.parentUeiNumber }),
          }),
    },
    awardType: row.transType,
    country: countryName(row.awardeeCountryCode),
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
    programOfficer: row.poName,
    elementCodes: row.progEleCode.join(','),
    referenceCodes: row.progRefCode.join(','),
    state: row.awardeeStateCode,
    performanceSite: site?.name,
    performanceState: site?.state,
    performanceCountry: site?.country,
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
  if (row.transType === FELLOWSHIP) return true;
  if (!row.awardeeName) return !row.awardeeAddress;
  // Many a small firm is named for its investigator, such as Lindqvist Marine, Inc.
  if (ORGANIZATION_WORD.test(row.awardeeName)) return false;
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

function toCommon(row: AwardRow): Omit<AwardSummary, 'abstract_snippet' | 'performance_site'> {
  const holder = isPerson(row) ? 'person' : 'organization';
  return {
    id: row.id,
    title: row.title && maskContacts(row.title),
    ...investigatorsOf(row),
    pi_id: row.piId,
    awardee: {
      name: row.awardeeName,
      kind: holder,
      city: holder === 'person' ? undefined : row.awardeeCity,
      state: row.awardeeStateCode,
      country: countryName(row.awardeeCountryCode),
      uei: row.ueiNumber,
      parent_uei: row.parentUeiNumber,
    },
    managing_program_code: row.managingPec,
    managing_program_name: managingProgramNameOf(row),
    program_names: row.fundProgramName,
    program_officer: row.poName,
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

function managingProgramNameOf({
  fundProgramName,
  managingPec,
  progEleCode,
}: Pick<AwardRow, 'fundProgramName' | 'managingPec' | 'progEleCode'>): string | undefined {
  if (!managingPec) return;
  if (fundProgramName) {
    if (progEleCode.length === 1 && progEleCode[0] === managingPec) return fundProgramName;
    const names = fundProgramName.split(',').map((name) => name.trim());
    if (names.length === progEleCode.length) {
      const index = progEleCode.indexOf(managingPec);
      if (index !== -1 && names[index]) return names[index];
    }
  }
  return PROGRAM_ELEMENT_NAMES.get(managingPec);
}

/** For a person, the site is reported only when it is a host institution, and never its city. */
function performanceSiteOf(row: AwardRow): AwardDetail['performance_site'] {
  const state = row.perfStateCode;
  const country = countryName(row.perfCountryCode);
  if (isPerson(row)) {
    const name = row.perfLocation;
    const isHost =
      name && !isSameName(name, 'Fellowships') && !UNNAMED_PERSON.test(name) && !isOwn(name, row);
    return isHost ? { name, state, country } : undefined;
  }
  const site = {
    name: row.perfLocation,
    city: row.perfCity,
    state,
    country,
    congressional_district: /^[A-Z]{2}\d\d$/.test(row.perfDistrictCode ?? '')
      ? row.perfDistrictCode
      : undefined,
  };
  return Object.values(site).some(Boolean) ? site : undefined;
}

/**
 * Whether a site is the person who holds the award. NSF can write the name there in another order,
 * with an initial for a part of it, or with a middle name that no other field has. A real
 * institution starts or ends with some other word.
 */
function isOwn(site: string, row: AwardRow): boolean {
  if (isSameName(site, row.awardeeName ?? '')) return true;
  const names = [row.awardeeName, row.pdPIName, row.piLastName, ...row.pi];
  const parts = new Set(names.flatMap((name) => wordsOf(name?.replace(FORMER, '') ?? '')));
  const initials = new Set(Array.from(parts, ([letter]) => letter));

  // `Lindqvist, Avery` the other way round.
  const words = wordsOf(site.replace(/^([^,]+),(.+)$/, '$2 $1'));
  const [other, ...more] = words.filter((word) => !parts.has(word) && !initials.has(word));
  return (
    words.some((word) => word.length > 1 && parts.has(word)) &&
    (other === undefined || (more.length === 0 && other !== words[0] && other !== words.at(-1)))
  );
}

function publicationsOf(
  rows: AwardRow['jrnl'],
  page?: PublicationsPage,
): Pick<AwardDetail, 'publications' | 'publications_next_offset'> {
  if (!page) return { publications: rows.map(toPublication) };
  const { limit, offset } = page;
  return {
    publications: rows.slice(offset, offset + limit).map(toPublication),
    ...(rows.length - offset > limit && { publications_next_offset: offset + limit }),
  };
}

function toPublication(row: z.output<typeof publicationRow>): Publication {
  return {
    title: maskedLine(row.artTitl),
    authors: maskedLine(row.auth),
    journal: maskedLine(row.jrnlTitl),
    year: maskedLine(row.jrnlYr),
    volume: maskedLine(row.jrnlVol),
    pages: maskedLine(pagesOf(row.artPageNum, row.endPageNum)),
    ...publicationIdentifiers(row.dgtlObjId),
    url: webAddress(row.srceUri),
    full_text_url:
      row.parPblcId && `https://par.nsf.gov/biblio/${encodeURIComponent(row.parPblcId)}`,
  };
}

function pagesOf(first: string | undefined, last: string | undefined): string | undefined {
  if (!first || !last) return first ?? last;
  return first === last || first.includes('-') || !/^\w+$/.test(last) ? first : `${first}-${last}`;
}

/** An absolute http(s) address that holds no contact detail. */
function webAddress(value: string | undefined): string | undefined {
  if (!value || hasContacts(value)) return;
  const protocol = URL.parse(value)?.protocol;
  return protocol === 'https:' || protocol === 'http:' ? value : undefined;
}

/** The outcomes report, unless there is none or it holds only editor markup, and whether NSF cut it. */
function outcomesOf({
  projectOutComesReport: html,
}: AwardRow): Pick<AwardDetail, 'project_outcomes' | 'project_outcomes_cut_by_nsf'> {
  if (html === undefined) return {};
  return {
    project_outcomes: htmlToMarkdown(html) || undefined,
    ...(lostText(html) && { project_outcomes_cut_by_nsf: true }),
  };
}

/** Whether NSF cut text off a report. A cut after the footer costs only photos. */
function lostText(html: string): boolean {
  if (REPORT_FOOTER.test(html)) return false;
  return (
    html.length >= MAX_REPORT_LENGTH ||
    (html.length >= CUT_REPORT_LENGTH && html.trimEnd().endsWith('...'))
  );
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

function wordsOf(name: string): string[] {
  return foldName(name).split(' ');
}

/** True for `Smith, Jane A` beside `Jane A. Smith`, and for `De La Cruz` beside `DeLaCruz`. */
function isSameName(a: string, b: string): boolean {
  const [first = [], second = []] = [a, b].map(wordsOf);
  return (
    first.join('') === second.join('') || first.toSorted().join(' ') === second.toSorted().join(' ')
  );
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
