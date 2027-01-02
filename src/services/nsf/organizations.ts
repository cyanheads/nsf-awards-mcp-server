/**
 * @fileoverview NSF directorates and divisions: the list NSF serves over a bundled copy, and the
 * resolution of an abbreviation, name, or code to the one code NSF's search takes.
 * @module services/nsf/organizations
 */

import { foldName } from './fold-name.js';
import type { NsfCall, NsfClient } from './nsf-client.js';

/** NSF's list as served in December 2026, used until a live copy is read. */
const BUNDLED_NAMES: ReadonlyArray<readonly [string, string]> = [
  ['00010000', 'NSB - National Science Board'],
  ['00020000', 'OIG - Office Of Inspector General'],
  ['01000000', 'OD - Office of the Director'],
  ['01010000', 'OGC - Office of General Counsel'],
  ['01050000', 'OLPA - Office of Legislative and Public Affiars'],
  ['01060000', 'OIA - Office of Integrative Activities'],
  ['01070000', 'OCR - Office of Civil Rights'],
  ['01090000', 'OISE - Office of International Science and Engineering'],
  ['01130000', 'CRSP - Office of the Chief of Research Security Strategy and Policy'],
  ['02000000', 'IRM - Office of Information & Resource Management'],
  ['02040000', 'HRM - Division Of Human Resource Management'],
  ['02060000', 'DAS - Division Of Administrative Services'],
  ['02090000', 'DIS - Division Of Information Systems'],
  ['03000000', 'MPS - Directorate for Mathematical and Physical Sciences'],
  ['03010000', 'PHY - Division Of Physics'],
  ['03020000', 'AST - Division Of Astronomical Sciences'],
  ['03040000', 'DMS - Division Of Mathematical Sciences'],
  ['03060000', 'OSI - Office of Strategic Initiatives (OSI)'],
  ['03070000', 'DMR - Division Of Materials Research'],
  ['03090000', 'CHE - Division Of Chemistry'],
  ['03200000', 'MCP - MPS - Core Programs'],
  ['03210000', 'MMS - Mathematical Science Section'],
  ['03220000', 'MRS - Materials Research Section'],
  ['03230000', 'AST - Astronomical Science Section'],
  ['03240000', 'CHE - Chemistry Section'],
  ['03250000', 'PHY - Physics Section'],
  ['04000000', 'SBE - Directorate for Social, Behavioral and Economic Sciences'],
  ['04010000', 'SMA - SBE Office of Multidisciplinary Activities'],
  ['04030000', 'NCSE - National Center for Science and Engineering Statistics.'],
  ['04040000', 'BCS - Division of Behavioral and Cognitive Sciences'],
  ['04050000', 'SES - Division of Social and Economic Sciences'],
  ['04200000', 'SCP - SBE - Core Programs'],
  ['05000000', 'CISE - Directorate for Computer and Information Science and Engineering'],
  ['05010000', 'CCF - Division of Computing and Communication Foundations'],
  ['05020000', 'IIS - Division of Information & Intelligent Systems'],
  ['05050000', 'CNS - Division Of Computer and Network Systems'],
  ['05090000', 'OAC - Office of Advanced Cyberinfrastructure (OAC)'],
  ['05100000', 'ITR - CISE Information Technology Research'],
  ['05200000', 'CCP - CISE - Core Programs'],
  ['05210000', 'HCCE - Human Centered Computing & Education'],
  ['05220000', 'SSF - Software & Systems Foundations'],
  ['05230000', 'CAIF - Computing & AI Foundations'],
  ['05240000', 'CPIS - Cyber, Physical, & Intelligent Systems'],
  ['05250000', 'CST - Center Scale & Testbeds'],
  ['05260000', 'OAC - Office of Advanced Cyberinfrastructure'],
  ['06000000', 'GEO - Directorate for Geosciences'],
  ['06010000', 'RISE - Integrative and Collaborative Education and Research (ICER)'],
  ['06020000', 'AGS - Division of Atmospheric and Geospace Sciences'],
  ['06030000', 'EAR - Division Of Earth Sciences'],
  ['06040000', 'OCE - Division Of Ocean Sciences'],
  ['06090000', 'OPP - Office of Polar Programs (OPP)'],
  ['06200000', 'GCP - GEO - Core Programs'],
  ['07000000', 'ENG - Directorate for Engineering'],
  ['07010000', 'ECCS - Division of Electrical, Communications and Cyber Systems'],
  ['07020000', 'CBET - Division of Chemical, Bioengineering, Environmental, and Transport Systems'],
  ['07030000', 'CMMI - Division of Civil, Mechanical, and Manufacturing Innovation'],
  ['07040000', 'EFMA - Office of Emerging Frontiers in Research and Innovation (EFRI)'],
  ['07050000', 'EEC - Division of Engineering Education and Centers'],
  ['07070000', 'IIP - Division of Industrial Innovation and Partnerships'],
  ['07200000', 'ENCP - ENG - Core Programs'],
  ['07210000', 'ECCS - Electrical, Communications, & Computing Systems'],
  ['07220000', 'CBET - Chemical, Bioengineering, Energy, & Transport Systems'],
  ['07230000', 'CMMI - Civil, Mechanical, & Manufacturing Innovation'],
  ['07240000', 'EEC - Engineering Education Centers'],
  ['08000000', 'BIO - Directorate for Biological Sciences'],
  ['08010000', 'DEB - Division Of Environmental Biology'],
  ['08040000', 'EF - Emerging Frontiers'],
  ['08070000', 'MCB - Division of Molecular and Cellular Biosciences'],
  ['08080000', 'DBI - Division of Biological Infrastructure'],
  ['08090000', 'IOS - Division Of Integrative Organismal Systems'],
  ['08200000', 'BCP - BIO - Core Programs'],
  ['08210000', 'EPP - Evolutionary Patterns & Processes'],
  ['08220000', 'CDP - Cell Development & Physiology'],
  ['08230000', 'MBS - Molecular Biosciences'],
  ['08240000', 'IIC - Infrastructure, Institutes, & Centers'],
  ['08250000', 'IFG - Innovation Tools, Informatics, & Functional Genomics'],
  ['08260000', 'OIE - Organismal Interactions & Ecology'],
  ['10000000', 'BFA - Office of Budget, Finance, & Award Management'],
  ['10010000', 'DOB - Budget Division'],
  ['10020000', 'DFM - Division of Financial Management'],
  ['10030000', 'DGA - Division of Grants and Agreements'],
  ['10040000', 'DACS - Division of Acquisition & Cooperative Support'],
  ['10050000', 'DIAS - Division of Institution & Award Support'],
  ['10060000', 'RIO - Research Infrastructure Office'],
  ['11000000', 'EDU - Directorate for STEM Education'],
  ['11010000', 'DGE - Division Of Graduate Education'],
  ['11040000', 'DUE - Division Of Undergraduate Education'],
  ['11060000', 'EES - Div. of Equity for Excellence in STEM'],
  ['11090000', 'DRL - Division of Research on Learning in Formal and Informal Settings (DRL)'],
  ['11200000', 'EDCP - EDU - Core Programs'],
  ['11210000', 'WTC - Workforce & Talent Continuum Section'],
  ['11220000', 'SFT - Scholarships, Fellowships, and Traineeships Section'],
  ['11230000', 'EIT - Education Innovation & Translation Section'],
  ['11240000', 'ECBT - Education Capacity Building & Transformation Section'],
  ['12000000', 'NCO - National Coordination Office (NCO)'],
  ['13000000', 'NNCO - National Nanotechnology Coordinating Office'],
  ['14000000', 'OPP - Office Of Polar Programs'],
  ['14010000', 'ARC - Arctic Sciences Division'],
  ['15000000', 'TIP - Directorate for Technology, Innovation, and Partnerships'],
  ['15010000', 'TF - Technology Frontiers'],
  ['15020000', 'ITE - Innovation and Technology Ecosystems'],
  ['15030000', 'TI - Translational Impacts'],
  ['15200000', 'TCP - TIP - Core Programs'],
  ['15210000', 'ET - Emerging Technologies Section'],
  ['15220000', 'SSB - Start-ups and Small Businesses Section'],
  ['15230000', 'PFT - Pathways for Translation Section'],
  ['15240000', 'TA - Technology Accelerators Section'],
  ['15250000', 'WCB - Workforce and Capacity Building Section'],
  ['15260000', 'RI - Regional Innovation Section'],
  ['15270000', 'SPH - Strategic Partnerships Hub'],
  ['16000000', 'OCIO - Office of the Chief Information Officer'],
  ['16020000', 'DES - Division of Enterprise Services'],
  ['22000000', 'IACC - Office of Integrative Activities'],
  ['22200000', 'IACP - OIA - Core Programs'],
  ['24000000', 'RICC - Office of Research Infrastructure'],
  ['24500000', 'RIRI - ORI - Research Infrastructure'],
  ['25000000', 'PPCC - Office of Polar Programs'],
  ['25200000', 'PPCP - OPP - Core Programs'],
];

/** Codes NSF puts on awards but leaves off its list. */
const SUPPLEMENT: ReadonlyArray<readonly [string, string]> = [
  ['01020000', 'OPP - Office of Polar Programs'],
  ['01150000', 'OPP - Office of Polar Programs'],
];

/** Bundled code to abbreviation, used for award-number prefixes and former-name fallbacks. */
const BUNDLED_ABBREVIATIONS: ReadonlyMap<string, string> = new Map(
  [...BUNDLED_NAMES, ...SUPPLEMENT].map(([code, text]) => [code, text.slice(0, text.indexOf(' '))]),
);

/** Every abbreviation on the list that comes with the server. */
export const ORGANIZATION_ABBREVIATIONS: ReadonlySet<string> = new Set(
  BUNDLED_ABBREVIATIONS.values(),
);

/** A former abbreviation and official name that moved to a successor code. */
interface FormerOrganization {
  abbreviation: string;
  name: string;
}

interface FormerEntry extends FormerOrganization {
  code: string;
}

/** Renamed directorates and divisions whose awards NSF moved under one successor code. */
const FORMER_NAMES: readonly FormerEntry[] = [
  { abbreviation: 'EHR', code: '11000000', name: 'Education and Human Resources' },
  { abbreviation: 'HRD', code: '11060000', name: 'Human Resource Development' },
  { abbreviation: 'ACI', code: '05090000', name: 'Advanced Cyberinfrastructure' },
  {
    abbreviation: 'ICER',
    code: '06010000',
    name: 'Integrative and Collaborative Education and Research',
  },
  { abbreviation: 'PLR', code: '06090000', name: 'Polar Programs' },
  { abbreviation: 'ATM', code: '06020000', name: 'Atmospheric Sciences' },
  { abbreviation: 'BES', code: '07020000', name: 'Bioengineering and Environmental Systems' },
  { abbreviation: 'CTS', code: '07020000', name: 'Chemical and Transport Systems' },
  { abbreviation: 'CMS', code: '07030000', name: 'Civil and Mechanical Systems' },
  { abbreviation: 'OCI', code: '05090000', name: 'Office of Cyberinfrastructure' },
  {
    abbreviation: 'ESIE',
    code: '11090000',
    name: 'Elementary, Secondary, and Informal Education',
  },
];

const FORMER_BY_ABBREVIATION: ReadonlyMap<string, FormerEntry> = new Map(
  FORMER_NAMES.map((entry) => [entry.abbreviation, entry]),
);
const FORMER_BY_FIELD: ReadonlyMap<string, FormerEntry> = new Map(
  FORMER_NAMES.map((entry) => [fieldOf(entry.name), entry]),
);
const FORMER_BY_CODE: ReadonlyMap<string, readonly FormerOrganization[]> = new Map(
  Map.groupBy(FORMER_NAMES, ({ code }) => code)
    .entries()
    .map(([code, entries]) => [
      code,
      entries.map(({ abbreviation, name }) => ({ abbreviation, name })),
    ]),
);

/** Industrial Innovation and Partnerships: split into TI and EEC; `07070000` holds leftovers. */
const IIP_CODE = '07070000';
const IIP_NOTICE =
  'Most former IIP awards moved out of 07070000: NSF files SBIR, STTR, PFI, and I-Corps under TI 15030000, and Industry-University Cooperative Research Centers (IUCRC, 576100) under EEC 07050000; repeat the call with those codes for the rest.';

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;

/** NSF's two organization levels. */
export type OrganizationLevel = 'directorate' | 'division';

interface Organization {
  abbreviation: string;
  code: string;
  name: string;
}

/** A directorate or division as the list shows it. */
interface OrganizationEntry {
  code: string;
  /** Abbreviation of a division's directorate. A few divisions have none on NSF's list. */
  directorate?: string | undefined;
  /** Former abbreviations and official names that resolve to this code. */
  formerNames?: readonly FormerOrganization[] | undefined;
  /** Whether it is a division created in the 2026 reorganization. */
  isFrom2026: boolean;
  /** `MMS: Mathematical Science Section`. */
  label: string;
  level: OrganizationLevel;
}

/** The code to search with, or why there isn't one. */
type OrganizationMatch =
  { ok: true; code: string; notice?: string } | { ok: false; message: string };

/** Directorates and divisions by code. */
export class OrganizationList {
  /** Whether this is the copy that came with the server, because NSF has not answered yet. */
  readonly isBundled: boolean;
  private readonly byCode = new Map<string, Organization>();

  /** @param names Codes with NSF's `MMS - Mathematical Science Section` text. */
  constructor(names: Iterable<readonly [string, string]>, isBundled = false) {
    this.isBundled = isBundled;
    for (const [code, text] of [...SUPPLEMENT, ...names]) {
      const [, abbreviation, name] = /^(\S+) - (.+)$/.exec(text.trim()) ?? [];
      if (/^\d{8}$/.test(code) && abbreviation && name)
        this.byCode.set(code, { abbreviation, code, name });
    }
  }

  /** `MPS: Directorate for Mathematical and Physical Sciences`, or the code when it is unknown. */
  label(code: string): string {
    const organization = this.byCode.get(code);
    return organization ? `${organization.abbreviation}: ${organization.name}` : code;
  }

  /** Every organization by code, which puts a directorate right before its divisions. */
  entries(): OrganizationEntry[] {
    return [...this.byCode.keys()].sort().map((code) => {
      const level = levelOf(code);
      const parent = level === 'division' ? this.byCode.get(directorateOf(code)) : undefined;
      const formerNames = FORMER_BY_CODE.get(code);
      return {
        code,
        directorate: parent?.abbreviation,
        ...(formerNames && { formerNames }),
        isFrom2026: isFrom2026(code),
        label: this.label(code),
        level,
      };
    });
  }

  /** The code for an abbreviation, a name, or an 8-digit code. A refusal never repeats `value`. */
  resolve(level: OrganizationLevel, value: string): OrganizationMatch {
    const wanted = value.toUpperCase();
    if (/^\d{8}$/.test(wanted))
      return levelOf(wanted) === level ? this.accept(wanted) : wrongLevel(level);

    const abbreviated = this.all().filter(
      ({ abbreviation }) => abbreviation.toUpperCase() === wanted,
    );
    const field = abbreviated.length === 0 ? fieldOf(value) : '';
    const named =
      abbreviated.length > 0
        ? abbreviated
        : this.all().filter(({ name }) => fieldOf(name) === field);
    const matches = named.filter(({ code }) => levelOf(code) === level);
    if (matches.length === 0) {
      if (named.length > 0) return wrongLevel(level);
      const former = FORMER_BY_ABBREVIATION.get(wanted) ?? FORMER_BY_FIELD.get(field);
      if (former) return this.acceptFormer(level, former);
      return {
        ok: false,
        message: `${level} is not on NSF's list. Send its full name, an abbreviation such as ${level === 'division' ? 'MMS' : 'MPS'}, or an 8-digit code.`,
      };
    }
    const current = matches.filter(({ code }) => isFrom2026(code));
    const [match, another] = current.length > 0 ? current : matches;
    // Only a shared abbreviation ties a 2026 division to an older one, and the notice goes by it.
    const areOneField = new Set(matches.map(({ abbreviation }) => abbreviation)).size === 1;
    if (match && !another && areOneField) return this.accept(match.code);
    return {
      ok: false,
      message: `${level} has several codes under that abbreviation or name. Send one of them instead: ${matches.map(({ code, name }) => `${code} (${name})`).join(', ')}.`,
    };
  }

  private all(): Organization[] {
    return [...this.byCode.values()];
  }

  private accept(code: string): OrganizationMatch {
    const notice = this.noticeFor(code);
    return { ok: true, code, ...(notice && { notice }) };
  }

  private acceptFormer(level: OrganizationLevel, former: FormerEntry): OrganizationMatch {
    if (levelOf(former.code) !== level) return wrongLevel(level);
    const current =
      this.byCode.get(former.code)?.abbreviation ?? BUNDLED_ABBREVIATIONS.get(former.code);
    const renamed = `${former.abbreviation} is now ${current ? `${current} ` : ''}${former.code}.`;
    const follow = this.noticeFor(former.code);
    return {
      ok: true,
      code: former.code,
      notice: follow ? `${renamed} ${follow}` : renamed,
    };
  }

  /** What to know about a code before trusting that it covers a field. */
  private noticeFor(code: string): string | undefined {
    const organization = this.byCode.get(code);
    if (!organization) return `NSF's organization list does not have ${code}; it was used as sent.`;
    if (levelOf(code) === 'directorate') {
      const divisions = this.divisionsNamedAs(organization);
      if (divisions.length === 0) return;
      const [noun, each] =
        divisions.length > 1 ? ['divisions', 'each code'] : ['division', 'that code'];
      return `${organization.abbreviation} ${code} shares its name with the ${noun} ${codesOf(divisions)}, whose awards are not part of this directorate; for those, send ${each} as division instead.`;
    }
    if (code === IIP_CODE) return IIP_NOTICE;

    const divisions = this.all().filter((other) => levelOf(other.code) === 'division');
    const isNamesake = ({ abbreviation }: Organization) =>
      abbreviation === organization.abbreviation;
    const isInSameDirectorate = (other: Organization) =>
      directorateOf(other.code) === directorateOf(code);
    // Polar programs moved between directorates before 2026 and kept their name.
    const namesakes = divisions.filter((other) => isNamesake(other) && other.code !== code);
    if (!namesakes.every(isInSameDirectorate))
      return `${organization.abbreviation} awards are also filed under ${namesakes.map((other) => other.code).join(' and ')}; repeat the call with each code for the rest.`;

    const otherEra = divisions.filter(
      (other) => isInSameDirectorate(other) && isFrom2026(other.code) !== isFrom2026(code),
    );
    const twin = otherEra.find(isNamesake);
    if (isFrom2026(code))
      return twin
        ? `${organization.abbreviation} names two divisions. This used ${code}, which holds awards still running at the 2026 reorganization; most awards that had already ended are under ${twin.code}, so repeat the call with that code for the rest.`
        : `${organization.abbreviation} ${code} was created in the 2026 reorganization and holds awards still running then. ${this.whereEndedAwardsAre(code, otherEra)}`;
    const successors = twin ? [twin] : otherEra;
    if (successors.length === 0) return;
    return `Awards still running at the 2026 reorganization moved from ${code} to ${successors.length > 1 ? 'one of ' : ''}${codesOf(successors)}; repeat the call with the new code for those.`;
  }

  /** For a 2026 division without a namesake: the codes NSF's list offers for its field's past. */
  private whereEndedAwardsAre(code: string, older: Organization[]): string {
    const directorate = this.byCode.get(directorateOf(code));
    if (older.length > 0)
      return `Most awards that had already ended are under one of the older divisions of ${directorate?.abbreviation ?? 'its directorate'}: ${codesOf(older)}; repeat the call with the one for this field.`;
    // The 2026 offices were divisions of other directorates before, under the same names.
    const former = directorate ? this.divisionsNamedAs(directorate) : [];
    if (former.length === 0)
      return 'NSF lists no older division for it, so search by topic to find the codes of awards that had already ended.';
    const [share, each] = former.length > 1 ? ['share', 'each code'] : ['shares', 'that code'];
    return `Most awards that had already ended are under ${codesOf(former)}, which ${share} the name of its directorate; repeat the call with ${each} for those.`;
  }

  /** Divisions of other directorates that have a directorate's abbreviation or name. */
  private divisionsNamedAs(directorate: Organization): Organization[] {
    return this.all().filter(
      (other) =>
        levelOf(other.code) === 'division' &&
        directorateOf(other.code) !== directorate.code &&
        (other.abbreviation === directorate.abbreviation ||
          fieldOf(other.name) === fieldOf(directorate.name)),
    );
  }
}

/** Serves the organization list, asking NSF once a day and falling back to the bundled copy. */
export class OrganizationDirectory {
  private readonly client: Pick<NsfClient, 'organizationNames'>;
  private list = new OrganizationList(BUNDLED_NAMES, true);
  private readonly now: () => number;
  private refreshAt = 0;

  constructor(client: Pick<NsfClient, 'organizationNames'>, now: () => number = Date.now) {
    this.client = client;
    this.now = now;
  }

  /**
   * The current list. While one call asks NSF, the others get the list already held; after a
   * failure the next attempt waits an hour.
   * @throws the client's cancellation error when the caller has gone.
   */
  async load(call: NsfCall): Promise<OrganizationList> {
    if (this.now() < this.refreshAt) return this.list;
    this.refreshAt = this.now() + HOUR_MS;
    try {
      const names = await this.client.organizationNames(call);
      if (names) {
        this.list = new OrganizationList(names);
        this.refreshAt = this.now() + DAY_MS;
      }
    } catch (error) {
      this.refreshAt = 0;
      throw error;
    }
    return this.list;
  }
}

/** `Division Of Chemistry` and `Chemistry Section` as `chemistry`, to compare names by their field. */
function fieldOf(name: string): string {
  return foldName(name.replace(/\s*\([^)]*\)$/, '').replaceAll('&', ' and '))
    .replace(/^(?:directorate for|div(?:ision)? of|office of)(?: the)? /, '')
    .replace(/ (?:division|section)$/, '');
}

/** A code ending in six zeros is a directorate; any other is a division of the same two digits. */
function levelOf(code: string): OrganizationLevel {
  return code.endsWith('000000') ? 'directorate' : 'division';
}

/** Code of the directorate that an organization is, or is part of. */
function directorateOf(code: string): string {
  return `${code.slice(0, 2)}000000`;
}

/** `AST 03020000, CHE 03090000`. */
function codesOf(organizations: Organization[]): string {
  return organizations.map(({ abbreviation, code }) => `${abbreviation} ${code}`).join(', ');
}

/** NSF numbered the divisions of its 2026 reorganization from 20 up. */
function isFrom2026(code: string): boolean {
  return Number(code.slice(2, 4)) >= 20;
}

function wrongLevel(level: OrganizationLevel): OrganizationMatch {
  return {
    ok: false,
    message:
      level === 'division'
        ? 'division was given a directorate. Send it as directorate.'
        : 'directorate was given a division. Send it as division.',
  };
}
