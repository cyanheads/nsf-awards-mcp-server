/**
 * @fileoverview Raw award rows in the shape NSF sends them, for people and places that don't exist.
 * Every contact field is filled, so a test sees it if one gets through.
 * @module tests/helpers/award-rows
 */

/** A row as NSF sends it. Every scalar is a string; NSF leaves out keys it has nothing for. */
export type RawAward = Record<string, unknown>;

/** An award to a university, with one co-investigator and no publications or outcomes report. */
export function rawAward(overrides: RawAward = {}): RawAward {
  return {
    id: '2400001',
    title: 'Coral reef  recovery after bleaching',
    transType: 'Standard Grant',
    activeAwd: 'true',
    histAwd: 'false',
    agency: 'NSF',
    abstractText: 'This project measures how coral reefs recover after bleaching.',
    awardee: 'NORTHFIELD STATE UNIVERSITY',
    awardeeName: 'Northfield State University',
    awardeeAddress: '100 COLLEGE WAY',
    awardeeCity: 'NORTHFIELD',
    awardeeStateCode: 'WA',
    awardeeZipCode: '999990001',
    awardeeCountryCode: 'US',
    awardeeDistrict: '07',
    awardeeDistrictCode: 'WA07',
    awardeePhone: '2065550100',
    ueiNumber: 'ABCDEFGHJKL1',
    parentUeiNumber: 'ABCDEFGHJKL2',
    perfLocation: 'Northfield State University',
    perfAddress: '100 COLLEGE WAY',
    perfCity: 'NORTHFIELD',
    perfStateCode: 'WA',
    perfZipCode: '999990001',
    perfCountryCode: 'US',
    perfDistrict: '07',
    perfDistrictCode: 'WA07',
    pdPIName: 'Avery Q Lindqvist',
    piFirstName: 'Avery',
    piMiddeInitial: 'Q',
    piLastName: 'Lindqvist',
    piEmail: 'alindqvist@example.edu',
    piId: '000900001',
    pi: ['Avery Q Lindqvist alindqvist@example.edu'],
    coPDPI: ['Rowan Achterberg rachterberg@example.edu'],
    poName: 'Morgan Tellier',
    poEmail: 'mtellier@example.gov',
    poPhone: '7035550101',
    dirAbbr: 'GEO',
    orgCodeDir: '06000000',
    orgLongName: 'Directorate for Geosciences',
    divAbbr: 'OCE',
    orgCodeDiv: '06040000',
    orgLongName2: 'Division Of Ocean Sciences',
    managingPec: '165000',
    progEleCode: '165000',
    fundProgramName: 'BIOLOGICAL OCEANOGRAPHY',
    progRefCode: '1045, 9150',
    program: 'CAREER-Faculty Erly Career Dev, EXP PROG TO STIM COMP RES',
    cfdaNumber: '47.050',
    fundsObligated: ['FY 2024 = $300,000.00', 'FY 2025 = $200,000.00'],
    fundsObligatedAmt: '500000',
    estimatedTotalAmt: '750000',
    date: '07/15/2024',
    initAmendmentDate: '07/15/2024',
    latestAmendmentDate: '08/01/2025',
    startDate: '10/01/2024',
    expDate: '09/30/2027',
    ...overrides,
  };
}

/** A fellowship held in the fellow's own name, filed at the fellow's own city and district. */
export function rawFellow(overrides: RawAward = {}): RawAward {
  return rawAward({
    id: '2400002',
    title: 'Postdoctoral Research Fellowship in Biology',
    transType: 'Fellowship Award',
    awardee: '',
    awardeeName: 'Marisol Vantongeren',
    awardeeAddress: '',
    awardeeCity: 'LITTLE HOLLOW',
    awardeeStateCode: 'VT',
    awardeeDistrict: '00',
    awardeeDistrictCode: 'VT00',
    awardeePhone: '',
    ueiNumber: '',
    parentUeiNumber: '',
    perfLocation: 'Vantongeren, Marisol',
    perfAddress: '',
    perfCity: 'LITTLE HOLLOW',
    perfStateCode: 'VT',
    perfDistrict: '00',
    perfDistrictCode: 'VT00',
    pdPIName: 'Marisol Vantongeren',
    piFirstName: 'Marisol',
    piMiddeInitial: '',
    piLastName: 'Vantongeren',
    piEmail: 'mvantongeren@example.com',
    pi: ['Marisol Vantongeren mvantongeren@example.com'],
    coPDPI: [],
    fundsObligated: ['FY 2024 = $138,000.00'],
    fundsObligatedAmt: '138000',
    estimatedTotalAmt: '138000',
    ...overrides,
  });
}

/**
 * An award from before 1976, which NSF loaded on one day in 2004 with little more than a title, an
 * awardee, a state, one amount, and the dates it ran. Its award date is the day of that load.
 */
export function rawHistorical(overrides: RawAward = {}): RawAward {
  const blank = Object.fromEntries(Object.keys(rawAward()).map((field) => [field, '']));
  return {
    ...blank,
    id: '5800001',
    title: 'Tide pool survey',
    activeAwd: 'false',
    histAwd: 'true',
    awardeeName: 'Northfield State College',
    awardeeStateCode: 'WA',
    pi: undefined,
    coPDPI: undefined,
    program: 'null',
    progRefCode: 'null',
    fundsObligated: undefined,
    fundsObligatedAmt: '5000',
    estimatedTotalAmt: '0',
    date: '04/13/2004',
    initAmendmentDate: '04/13/2004',
    startDate: '01/01/1958',
    expDate: '01/01/1960',
    ...overrides,
  };
}

/** What NSF puts after the text of an outcomes report, with the photo gallery that can follow. */
export const REPORT_FOOTER =
  '<br>\n<p>\n\t\t\t\t      \tLast Modified: 05/12/2014<br>\n\t\t\t\t\tModified by: Avery Q Lindqvist</p>\n</div>';
export const REPORT_GALLERY =
  '<div class="imageGallery"><a original="/por/images/reef-800width.jpg"><img src="/por/images/reef-66width.jpg" alt="Reef"></a><div class="imageCaptionContainer">A recovering reef</div></div>';

/** A report as NSF sends one: the text, then the footer. */
export const rawReport = (text: string, rest = '') =>
  `<div class="porColContainerWBG">\n<div class="porContentCol">${text}${REPORT_FOOTER}${rest}</div>`;

/** A report from before mid-2016, of which NSF kept 4,000 characters. */
export function cutReport(report: string): string {
  if (report.length <= 4_000) throw new Error('NSF does not cut a report this short.');
  return `${report.slice(0, 4_000)}...`;
}

/** The envelope of `/v1/awards.json`. `totalCount` defaults to the number of rows. */
export function awardsBody(rows: RawAward[], totalCount = rows.length) {
  return { response: { award: rows, metadata: { offset: 0, rpp: rows.length, totalCount } } };
}
