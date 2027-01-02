/**
 * @fileoverview Reads award numbers in the forms that papers, USAspending, and NSF's own pages print
 * them, one or several to an entry.
 * @module services/nsf/award-numbers
 */

import { ORGANIZATION_ABBREVIATIONS } from './organizations.js';
import { unquoted } from './spellings.js';

/** One award number in an entry. */
export interface AwardNumberReading {
  /**
   * What was read, when the number might be another award. It holds only letters, digits, spaces, and
   * the punctuation in {@link LEAD}, whatever else the entry has.
   */
  doubtful?: string;
  /** The number is from a link, and the text after it holds others that could be award numbers. */
  hasOtherNumbers?: true;
  /** Letters before the number, in capitals: divisions, programs, or another funder's. */
  letters: string[];
  /** Seven characters, as NSF files it. */
  number: string;
}

/** Divisions NSF has renamed or closed, and programs that papers put where the division goes. */
const OTHER_NSF_LETTERS =
  'ACI ANIR ANT ASC ATM BES BIR BNS BSR CAREER CCR CDA CDI CMS CPS CRCNS CTS DCB DCR DDM DMC DMI DMREF DPP EAGER ECS EFRI EHR EIA EPS ERC ESI ESIE FRG GER GRFP HRD IBN ICER IGERT IIA III INT IOB IRES IRI LTER LTREB MCS MDR MIP MRI MRSEC MSS NCR NNCI NRI NRT OCI OMA PCM PFI PHYS PIRE PLR RAPID REC REU RTG RUI SATC SBR SCI SHF STC TUES';
const NSF_LETTERS: ReadonlySet<string> = new Set([
  ...ORGANIZATION_ABBREVIATIONS,
  ...OTHER_NSF_LETTERS.split(' '),
]);

/** NSF's letters that others join to seven digits too: OPP1114791 is a Gates Foundation grant. */
const SHARED_LETTERS: ReadonlySet<string> = new Set(['OPP', 'RI']);

/**
 * Seven digits, less the leading zeros that papers often drop, or on some awards from before 1976
 * one letter in the third or fourth place, as in 64E5091. No division has a single letter.
 */
const NUMBER = String.raw`(?:\d{7}|\d\d(?:\d[a-z]|[a-z]\d)\d{3}|\d{5,6})`;
/** NUMBER, or two digits of the year, a hyphen, and five more. A solicitation has fewer: 23-561. */
const PRINTED = String.raw`(?:\d\d-\d{5}|${NUMBER})`;

/** An award's page, with the parameters that can follow the number. */
const PAGE_LINK = String.raw`(?:https?://)?(?:www\.)?nsf\.gov/\S*?[?&]AWD_ID=(?<page>${NUMBER})(?!\w)(?:&(?:amp;)?[a-z_]+=[^\s,;&/]*)*`;
const API_LINK = String.raw`(?:https?://)?api\.nsf\.gov/services/v1/awards/(?<api>${NUMBER})(?!\w)(?:/projectoutcomes)?(?:\.[a-z]+)?(?:\?[^\s,;]*)?`;
const USASPENDING_ID = String.raw`ASST_NON_(?<assistance>${NUMBER})_\d{3,4}(?!\w)`;

const NUMBER_FORM = new RegExp(
  String.raw`${PAGE_LINK}|${API_LINK}|${USASPENDING_ID}|(?<printed>${PRINTED})(?![\da-z])`,
  'iy',
);
const LEADING_LINK = new RegExp(String.raw`^\s*${PAGE_LINK}`, 'i');
const ANY_NUMBER = new RegExp(String.raw`(?<!\d)${PRINTED}(?!\d)`, 'i');

/** Letters and punctuation, up to a digit, a link, or a character no award number is printed with. */
const LEAD =
  /(?:(?!(?:https?:\/\/)?(?:www\.|api\.)?nsf\.gov\/|ASST_NON_)(?:[a-z]+|[\s,;&/#.:()[\]-]))*/iy;
/** What can follow the last number. */
const TAIL = /(?:[\s,;&/.:)\]]|and(?![a-z]))*$/iy;
/** Numbers need one of these between them. */
const SEPARATED = /^[.:)\]]*[\s,;&/]/;
/** A hyphen after a number, on the same line, makes a range or a longer number of it. */
const HYPHENATED = /^(?:[#.:()[\]]|[^\S\n\r])*-/;

const AND = /(?<![a-z])and(?![a-z])/gi;
const WORDS =
  /(?<![a-z])(?:national\s+science\s+foundation|cooperative\s+agreements?|awards?|grants?|contracts?|numbers?|nos?|ids?|awds?|nsf|usa?|u\.s\.(?:a\.)?)(?![a-z])/gi;
/** Letters with a space or a hyphen after them. */
const SET_OFF = /^[a-z]{2,5}(?:-|[^\S\n\r])(?:[#-]|[^\S\n\r])*$/i;

/**
 * Every award number in `entry`, in order, or none when a part of it is not explained by the numbers,
 * the words and letters papers put before them, and what separates them. A link to an award's page
 * can also be followed by any text; then only the linked award is read.
 */
export function readAwardNumbers(entry: string): AwardNumberReading[] {
  const text = asTyped(entry);
  return readWhole(text) ?? readLeadingLink(text) ?? [];
}

/** Whether `text` holds award numbers and nothing else, each read without a doubt. */
export function isAwardNumbers(text: string): boolean {
  const readings = readAwardNumbers(unquoted(text));
  return readings.length > 0 && readings.every(({ doubtful }) => doubtful === undefined);
}

function readWhole(text: string): AwardNumberReading[] | undefined {
  const readings: AwardNumberReading[] = [];
  let isShort = false;
  let at = 0;
  do {
    const lead = matchAt(LEAD, text, at)?.[0] ?? '';
    const form = matchAt(NUMBER_FORM, text, at + lead.length);
    const before = form && readLead(lead, readings.length === 0);
    if (!before) return;

    const { api, assistance, page, printed } = form.groups ?? {};
    const found = (page ?? api ?? assistance ?? printed ?? '').replaceAll('-', '');
    // Someone else's letters are read only in front of a number, never of a link.
    if (before.doubtful && !printed) return;
    // Two short numbers side by side could be anything, such as parts of a longer one.
    isShort ||= found.length < 7;
    if (isShort && readings.length > 0) return;

    // A short number is the only one in its entry. A link can hold anything, so only its number is
    // repeated.
    const short = isShort && (printed ? onOneLine(text) : found);
    const doubtful = short || (before.doubtful && onOneLine(before.doubtful + form[0]));
    readings.push({
      ...(doubtful && { doubtful }),
      letters: before.letters,
      number: asFiled(found),
    });
    at += lead.length + form[0].length;
  } while (!matchAt(TAIL, text, at));
  return readings;
}

/** The letters in front of a number, or `undefined` when something else is there. */
function readLead(
  lead: string,
  isFirst: boolean,
): Pick<AwardNumberReading, 'doubtful' | 'letters'> | undefined {
  if (!isFirst && (!SEPARATED.test(lead) || HYPHENATED.test(lead))) return;

  // Blanked, not removed, so places in `rest` are places in `lead`.
  const withoutAnd = lead.replace(AND, blank);
  const rest = withoutAnd.replace(WORDS, blank);
  const groups = [...rest.matchAll(/[a-z]+/gi)];
  const letters = groups.map(([group]) => group.toUpperCase());
  /** The last letters and what stands between them and the number. */
  const last = rest.slice(groups.at(-1)?.index ?? rest.length);

  if (letters.every((group) => NSF_LETTERS.has(group)))
    return SHARED_LETTERS.has(last.toUpperCase()) ? { doubtful: last, letters } : { letters };
  // Letters that are not NSF's could be anyone's, so nothing else may be there to interpret.
  const isAlone = letters.length === 1 && rest === withoutAnd;
  return isAlone && SET_OFF.test(last) ? { doubtful: last, letters } : undefined;
}

function readLeadingLink(text: string): AwardNumberReading[] | undefined {
  const link = LEADING_LINK.exec(text);
  const found = link?.groups?.page;
  if (!found) return;
  return [
    {
      ...(found.length < 7 && { doubtful: found }),
      ...(ANY_NUMBER.test(text.slice(link[0].length)) && { hasOtherNumbers: true }),
      letters: [],
      number: asFiled(found),
    },
  ];
}

/** `text` as a reader sees it: any dash a hyphen, full-width characters as usual, nothing invisible. */
function asTyped(text: string): string {
  return text
    .replace(/\p{Cf}/gu, '')
    .replace(/[\p{Pd}\u2212]/gu, '-')
    .replace(/[\uFF01-\uFF5E]/g, (wide) => String.fromCharCode(wide.charCodeAt(0) - 0xfee0));
}

function asFiled(number: string): string {
  return number.toUpperCase().padStart(7, '0');
}

function onOneLine(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

function blank(word: string): string {
  return ' '.repeat(word.length);
}

/** What the sticky `pattern` matches at `index` of `text`. */
function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(text);
}
