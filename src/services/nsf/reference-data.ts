/**
 * @fileoverview Code lists NSF uses but doesn't publish in one place: states, award types, size
 * bands, assistance listings, and the programs its own lookup can't find by acronym.
 * @module services/nsf/reference-data
 */

/** Two-letter codes NSF accepts for a US state or territory. */
export const STATES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    AK: 'Alaska',
    AL: 'Alabama',
    AR: 'Arkansas',
    AS: 'American Samoa',
    AZ: 'Arizona',
    CA: 'California',
    CO: 'Colorado',
    CT: 'Connecticut',
    DC: 'District of Columbia',
    DE: 'Delaware',
    FL: 'Florida',
    FM: 'Micronesia',
    GA: 'Georgia',
    GU: 'Guam',
    HI: 'Hawaii',
    IA: 'Iowa',
    ID: 'Idaho',
    IL: 'Illinois',
    IN: 'Indiana',
    KS: 'Kansas',
    KY: 'Kentucky',
    LA: 'Louisiana',
    MA: 'Massachusetts',
    MD: 'Maryland',
    ME: 'Maine',
    MH: 'Marshall Islands',
    MI: 'Michigan',
    MN: 'Minnesota',
    MO: 'Missouri',
    MP: 'Northern Mariana Islands',
    MS: 'Mississippi',
    MT: 'Montana',
    NC: 'North Carolina',
    ND: 'North Dakota',
    NE: 'Nebraska',
    NH: 'New Hampshire',
    NJ: 'New Jersey',
    NM: 'New Mexico',
    NV: 'Nevada',
    NY: 'New York',
    OH: 'Ohio',
    OK: 'Oklahoma',
    OR: 'Oregon',
    PA: 'Pennsylvania',
    PR: 'Puerto Rico',
    PW: 'Palau',
    RI: 'Rhode Island',
    SC: 'South Carolina',
    SD: 'South Dakota',
    TN: 'Tennessee',
    TX: 'Texas',
    UT: 'Utah',
    VA: 'Virginia',
    VI: 'Virgin Islands',
    VT: 'Vermont',
    WA: 'Washington',
    WI: 'Wisconsin',
    WV: 'West Virginia',
    WY: 'Wyoming',
  }),
);

/** NSF files a few awards in US territories under these FIPS codes, and the rest under the postal one. */
const TERRITORY_CODES: ReadonlyMap<string, string> = new Map([
  ['AQ', 'AS'],
  ['CQ', 'MP'],
  ['GQ', 'GU'],
  ['RQ', 'PR'],
  ['VQ', 'VI'],
]);

/** The postal code for a code in one of NSF's state fields. Other text there comes back as it is. */
export function postalState(filed: string): string {
  return TERRITORY_CODES.get(filed) ?? filed;
}

/** Every code NSF files a state or territory under, its postal code first. */
export function filedStates(postal: string): string[] {
  const others = [...TERRITORY_CODES].filter(([, state]) => state === postal);
  return [postal, ...others.map(([filed]) => filed)];
}

/** NSF's ten award types, mapped to the code its counting service uses. */
export const AWARD_TYPE_CODES = {
  'Standard Grant': '0',
  GAA: '1',
  'Continuing Grant': '2',
  'Cooperative Agreement': '3',
  'Interagency Agreement': '4',
  Contract: '5',
  'Fixed Amount Award': '6',
  'Fellowship Award': '7',
  'Contract-BOA/Task Order': '9',
  'Contract Interagency Agreement': 'C',
} as const;

/** The name of an award type as NSF spells it. */
export type AwardType = keyof typeof AWARD_TYPE_CODES;

/** The one type of award that people hold in their own name. */
export const FELLOWSHIP = 'Fellowship Award' satisfies AwardType;

export const AWARD_TYPES = Object.keys(AWARD_TYPE_CODES) as [AwardType, ...AwardType[]];

/** Size bands of the counting service, over NSF's reported figure. Upper bounds are inclusive. */
export const SIZE_BANDS: ReadonlyMap<string, string> = new Map([
  ['1', 'Up to $50,000'],
  ['2', 'Over $50,000, to $100,000'],
  ['3', 'Over $100,000, to $500,000'],
  ['4', 'Over $500,000, to $1,000,000'],
  ['5', 'Over $1,000,000'],
]);

const RETIRED_ALN_NOTE =
  'Inactive. NSF files its old awards under current listings, so aln finds none; USAspending keeps this number.';

/** NSF's assistance listings, under the titles SAM.gov gives them. */
export const ASSISTANCE_LISTINGS: ReadonlyArray<{
  aln: string;
  /** Inactive. NSF files its old awards under current listings, so `aln` finds none; USAspending keeps this number. */
  isRetired?: true;
  /** Extra guidance for finding awards that USAspending files under this inactive listing. */
  retiredHint?: string;
  title: string;
}> = [
  { aln: '47.041', title: 'Engineering' },
  { aln: '47.049', title: 'Mathematical and Physical Sciences' },
  { aln: '47.050', title: 'Geosciences' },
  { aln: '47.070', title: 'Computer and Information Science and Engineering' },
  { aln: '47.074', title: 'Biological Sciences' },
  { aln: '47.075', title: 'Social, Behavioral, and Economic Sciences' },
  { aln: '47.076', title: 'STEM Education (formerly Education and Human Resources)' },
  { aln: '47.078', title: 'Polar Programs' },
  { aln: '47.079', title: 'International Science and Engineering' },
  { aln: '47.080', isRetired: true, title: 'Office of Cyberinfrastructure' },
  {
    aln: '47.081',
    isRetired: true,
    title: 'Office of Experimental Program to Stimulate Competitive Research',
  },
  {
    aln: '47.082',
    isRetired: true,
    retiredHint: 'For Recovery Act awards, send 6890 in programs.',
    title: 'Trans-NSF Recovery Act Research Support',
  },
  { aln: '47.083', title: 'Integrative Activities' },
  { aln: '47.084', title: 'Technology, Innovation, and Partnerships' },
];

const RETIRED_ALN_NOTES: ReadonlyMap<string, string> = new Map(
  ASSISTANCE_LISTINGS.filter(({ isRetired }) => isRetired).map(({ aln, retiredHint }) => [
    aln,
    retiredHint ? `${RETIRED_ALN_NOTE} ${retiredHint}` : RETIRED_ALN_NOTE,
  ]),
);

/** Why an inactive assistance listing matches no awards at NSF, or `undefined` for other values. */
export function retiredAlnNote(aln: string): string | undefined {
  return RETIRED_ALN_NOTES.get(aln);
}

/** A program under the names people use, with NSF's codes and names for it. */
interface BundledProgram {
  codes: ReadonlyArray<{ code: string; name: string }>;
  names: readonly string[];
  /** Shown when resolved by name or acronym, never when the code itself was sent. */
  notice?: string;
}

/**
 * Programs whose acronym NSF's lookup misses, buries among unrelated codes, or takes for another
 * program. Each code was read on award rows.
 */
export const BUNDLED_PROGRAMS: readonly BundledProgram[] = [
  {
    names: ['CAREER', 'Faculty Early Career Development'],
    codes: [{ code: '1045', name: 'CAREER-Faculty Erly Career Dev' }],
  },
  {
    names: ['REU', 'Research Experiences for Undergraduates'],
    codes: [
      { code: '9250', name: 'REU SITE-Res Exp for Ugrd Site' },
      { code: '9251', name: 'REU SUPP-Res Exp for Ugrd Supp' },
    ],
  },
  {
    names: ['RUI', 'Research in Undergraduate Institutions'],
    codes: [{ code: '9229', name: 'RES IN UNDERGRAD INST-RESEARCH' }],
  },
  {
    names: ['RAPID', 'Rapid Response Research'],
    codes: [{ code: '7914', name: 'RAPID' }],
  },
  {
    names: ['EAGER', 'Early-concept Grants for Exploratory Research'],
    codes: [{ code: '7916', name: 'EAGER' }],
  },
  {
    names: [
      'EPSCoR',
      'Established Program to Stimulate Competitive Research',
      'Experimental Program to Stimulate Competitive Research',
    ],
    codes: [{ code: '9150', name: 'EXP PROG TO STIM COMP RES' }],
  },
  {
    names: ['AI', 'Artificial Intelligence'],
    codes: [{ code: '075Z', name: 'Artificial Intelligence (AI)' }],
  },
  {
    names: ['LTER', 'Long-Term Ecological Research'],
    codes: [
      { code: '119500', name: 'LONG TERM ECOLOGICAL RESEARCH' },
      // Of awards from before 1989.
      { code: '112600', name: 'LONG-TERM ECOLOGICAL RES (LTER)' },
    ],
  },
  {
    names: ['GRFP', 'Graduate Research Fellowship', 'Graduate Research Fellowship Program'],
    codes: [{ code: '717200', name: 'Graduate Research Fellowship' }],
  },
  {
    names: ['MRI', 'Major Research Instrumentation'],
    codes: [{ code: '118900', name: 'Major Research Instrumentation' }],
  },
  {
    names: ['SBIR', 'Small Business Innovation Research'],
    codes: [
      { code: '537100', name: 'SBIR Phase I' },
      { code: '537300', name: 'SBIR Phase II' },
    ],
  },
  {
    names: ['STTR', 'Small Business Technology Transfer'],
    codes: [
      { code: '150500', name: 'STTR Phase I' },
      { code: '159100', name: 'STTR Phase II' },
    ],
  },
  {
    names: ['ATE', 'Advanced Technological Education'],
    codes: [{ code: '741200', name: 'Advanced Tech Education Prog' }],
  },
  {
    names: ['MRSEC', 'Materials Research Science and Engineering Centers'],
    codes: [{ code: '173500', name: 'MATERIALS RSCH SCI & ENG CENT' }],
  },
  {
    names: ['LSAMP', 'Louis Stokes Alliances for Minority Participation'],
    codes: [{ code: '913300', name: 'Alliances-Minority Participat.' }],
  },
  {
    names: ['SaTC', 'Secure and Trustworthy Cyberspace'],
    codes: [{ code: '806000', name: 'Secure &Trustworthy Cyberspace' }],
  },
  {
    names: ['IGERT', 'Integrative Graduate Education and Research Traineeship'],
    codes: [{ code: '133500', name: 'IGERT FULL PROPOSALS' }],
  },
  {
    names: ['HBCU-UP', 'Historically Black Colleges and Universities Undergraduate Program'],
    codes: [{ code: '159400', name: 'Hist Black Colleges and Univ' }],
  },
  {
    names: [
      'CRII',
      'CISE Research Initiation Initiative',
      'Computer and Information Science and Engineering Research Initiation Initiative',
    ],
    codes: [{ code: '8228', name: 'CISE Resrch Initiatn Initiatve' }],
  },
  {
    names: ['SGER', 'Small Grants for Exploratory Research'],
    codes: [{ code: '9237', name: 'SMALL GRANTS-EXPLORATORY RSRCH' }],
  },
  {
    names: [
      'CIF',
      'Communications and Information Foundations',
      'Communication and Information Foundations',
    ],
    codes: [{ code: '779700', name: 'Comm & Information Foundations' }],
  },
  {
    names: [
      'CREST',
      'Centers of Research Excellence in Science and Technology',
      'Centers for Research Excellence in Science and Technology',
    ],
    codes: [{ code: '913100', name: 'Centers for Rsch Excell in S&T' }],
  },
  {
    names: [
      'TCUP',
      'Tribal Colleges and Universities Program',
      'Tribal College and University Program',
    ],
    codes: [{ code: '174400', name: 'Tribal College & Univers Prog' }],
  },
  {
    names: ['NEON', 'National Ecological Observatory Network'],
    codes: [{ code: '795900', name: 'MacroSysBIO & NEON-Enabled Sci' }],
    notice:
      "795900 covers research that uses NEON, not the observatory's own facility awards such as 2217817; search NEON in query with title_only: true for the rest.",
  },
  {
    names: [
      'GK-12',
      'Graduate Teaching Fellows in K-12 Education',
      'Graduate STEM Fellows in K-12 Education',
    ],
    codes: [{ code: '717900', name: 'GRAD TEACHING FELLOWS IN K-12' }],
  },
  {
    names: ['RCN', 'Research Coordination Networks', 'Research Coordination Network'],
    codes: [{ code: '1664', name: 'RESEARCH COORD NETWK IN BIO SC' }],
    notice:
      '1664 covers Research Coordination Networks in biology (251 of 480 awards with RCN in the title); search RCN in query with title_only: true for the rest.',
  },
];
