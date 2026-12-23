/**
 * @fileoverview What each country is called, and the codes it goes by. NSF's codes are FIPS 10-4,
 * which differ from ISO 3166 for many countries: its `BD` is Bermuda, `AU` Austria, `IS` Israel,
 * and `SZ` Switzerland.
 * @module services/nsf/countries
 */

import { foldName } from './fold-name.js';

interface Country {
  /** Every code NSF uses for it, as the comma list its filters take. */
  codes: string;
  /** Whether it is a US territory, which NSF files as a state. */
  isUsTerritory: boolean;
  /** Its name wherever this server shows one. */
  name: string;
}

/** The ISO code is blank for a country that has none today. The other names are for reading only. */
type CountryRow = readonly [name: string, codes: string, iso: string, ...otherNames: string[]];

const US_TERRITORIES: readonly CountryRow[] = [
  ['American Samoa', 'AQ', 'AS'],
  ['Guam', 'GQ', 'GU'],
  ['Northern Mariana Islands', 'CQ', 'MP'],
  ['Puerto Rico', 'RQ', 'PR'],
  ['US Virgin Islands', 'VQ', 'VI', 'United States Virgin Islands', 'Virgin Islands'],
];

/**
 * Every other country and territory where people live, by both lists. Without the islands where
 * nobody does, `AT` means only Austria: in FIPS it is Ashmore and Cartier Islands.
 */
const COUNTRIES: readonly CountryRow[] = [
  ['Afghanistan', 'AF', 'AF'],
  ['Albania', 'AL', 'AL'],
  ['Algeria', 'AG', 'DZ'],
  ['Andorra', 'AN', 'AD'],
  ['Angola', 'AO', 'AO'],
  ['Anguilla', 'AV', 'AI'],
  ['Antarctica', 'AY', 'AQ'],
  ['Antigua and Barbuda', 'AC', 'AG'],
  ['Argentina', 'AR', 'AR'],
  ['Armenia', 'AM', 'AM'],
  ['Aruba', 'AA', 'AW'],
  ['Australia', 'AS', 'AU'],
  ['Austria', 'AU', 'AT'],
  ['Azerbaijan', 'AJ', 'AZ'],
  ['Bahamas', 'BF', 'BS'],
  ['Bahrain', 'BA', 'BH'],
  ['Bangladesh', 'BG', 'BD'],
  ['Barbados', 'BB', 'BB'],
  ['Belarus', 'BO', 'BY'],
  ['Belgium', 'BE', 'BE'],
  ['Belize', 'BH', 'BZ'],
  ['Benin', 'BN', 'BJ'],
  ['Bermuda', 'BD', 'BM'],
  ['Bhutan', 'BT', 'BT'],
  ['Bolivia', 'BL', 'BO'],
  ['Bosnia and Herzegovina', 'BK', 'BA', 'Bosnia'],
  ['Botswana', 'BC', 'BW'],
  ['Brazil', 'BR', 'BR'],
  ['British Virgin Islands', 'VI', 'VG'],
  ['Brunei', 'BX', 'BN', 'Brunei Darussalam'],
  ['Bulgaria', 'BU', 'BG'],
  ['Burkina Faso', 'UV', 'BF'],
  ['Burundi', 'BY', 'BI'],
  ['Cabo Verde', 'CV', 'CV', 'Cape Verde'],
  ['Cambodia', 'CB', 'KH'],
  ['Cameroon', 'CM', 'CM'],
  ['Canada', 'CA', 'CA'],
  ['Cayman Islands', 'CJ', 'KY'],
  ['Central African Republic', 'CT', 'CF'],
  ['Chad', 'CD', 'TD'],
  ['Chile', 'CI', 'CL'],
  ['China', 'CH', 'CN', "People's Republic of China", 'PRC'],
  ['Christmas Island', 'KT', 'CX'],
  ['Cocos Islands', 'CK', 'CC'],
  ['Colombia', 'CO', 'CO'],
  ['Comoros', 'CN', 'KM'],
  ['Congo (Brazzaville)', 'CF', 'CG', 'Republic of the Congo'],
  ['Congo (Kinshasa)', 'CG', 'CD', 'Democratic Republic of the Congo', 'DR Congo', 'DRC', 'Zaire'],
  ['Cook Islands', 'CW', 'CK'],
  ['Costa Rica', 'CS', 'CR'],
  ["Côte d'Ivoire", 'IV', 'CI', 'Ivory Coast'],
  ['Croatia', 'HR', 'HR'],
  ['Cuba', 'CU', 'CU'],
  ['Curaçao', 'UC', 'CW'],
  ['Cyprus', 'CY', 'CY'],
  ['Czechia', 'EZ', 'CZ', 'Czech Republic'],
  ['Czechoslovakia', 'CZ', ''],
  ['Denmark', 'DA', 'DK'],
  ['Djibouti', 'DJ', 'DJ'],
  ['Dominica', 'DO', 'DM'],
  ['Dominican Republic', 'DR', 'DO'],
  ['Ecuador', 'EC', 'EC'],
  ['Egypt', 'EG', 'EG'],
  ['El Salvador', 'ES', 'SV'],
  ['Equatorial Guinea', 'EK', 'GQ'],
  ['Eritrea', 'ER', 'ER'],
  ['Estonia', 'EN', 'EE'],
  ['Eswatini', 'WZ', 'SZ', 'Swaziland'],
  ['Ethiopia', 'ET', 'ET'],
  ['Falkland Islands', 'FK', 'FK'],
  ['Faroe Islands', 'FO', 'FO'],
  ['Fiji', 'FJ', 'FJ'],
  ['Finland', 'FI', 'FI'],
  ['France', 'FR', 'FR'],
  ['French Guiana', 'FG', 'GF'],
  ['French Polynesia', 'FP', 'PF'],
  ['Gabon', 'GB', 'GA'],
  ['Gambia', 'GA', 'GM'],
  ['Georgia', 'GG', 'GE'],
  ['Germany', 'GM,GE,BZ', 'DE', 'Federal Republic of Germany'],
  ['Ghana', 'GH', 'GH'],
  ['Gibraltar', 'GI', 'GI'],
  ['Greece', 'GR', 'GR'],
  ['Greenland', 'GL', 'GL'],
  ['Grenada', 'GJ', 'GD'],
  ['Guadeloupe', 'GP', 'GP'],
  ['Guatemala', 'GT', 'GT'],
  ['Guernsey', 'GK', 'GG'],
  ['Guinea', 'GV', 'GN'],
  ['Guinea-Bissau', 'PU', 'GW'],
  ['Guyana', 'GY', 'GY'],
  ['Haiti', 'HA', 'HT'],
  ['Honduras', 'HO', 'HN'],
  ['Hong Kong', 'HK', 'HK'],
  ['Hungary', 'HU', 'HU'],
  ['Iceland', 'IC', 'IS'],
  ['India', 'IN', 'IN'],
  ['Indonesia', 'ID', 'ID'],
  ['Iran', 'IR', 'IR', 'Islamic Republic of Iran'],
  ['Iraq', 'IZ', 'IQ'],
  ['Ireland', 'EI', 'IE', 'Republic of Ireland'],
  ['Isle of Man', 'IM', 'IM'],
  ['Israel', 'IS', 'IL'],
  ['Italy', 'IT', 'IT'],
  ['Jamaica', 'JM', 'JM'],
  ['Japan', 'JA', 'JP'],
  ['Jersey', 'JE', 'JE'],
  ['Jordan', 'JO', 'JO'],
  ['Kazakhstan', 'KZ', 'KZ'],
  ['Kenya', 'KE', 'KE'],
  ['Kiribati', 'KR', 'KI'],
  ['Kosovo', 'KV', ''],
  ['Kuwait', 'KU', 'KW'],
  ['Kyrgyzstan', 'KG', 'KG'],
  ['Laos', 'LA', 'LA', "Lao People's Democratic Republic"],
  ['Latvia', 'LG', 'LV'],
  ['Lebanon', 'LE', 'LB'],
  ['Lesotho', 'LT', 'LS'],
  ['Liberia', 'LI', 'LR'],
  ['Libya', 'LY', 'LY'],
  ['Liechtenstein', 'LS', 'LI'],
  ['Lithuania', 'LH', 'LT'],
  ['Luxembourg', 'LU', 'LU'],
  ['Macau', 'MC', 'MO', 'Macao'],
  ['Madagascar', 'MA', 'MG'],
  ['Malawi', 'MI', 'MW'],
  ['Malaysia', 'MY', 'MY'],
  ['Maldives', 'MV', 'MV'],
  ['Mali', 'ML', 'ML'],
  ['Malta', 'MT', 'MT'],
  ['Marshall Islands', 'RM', 'MH'],
  ['Martinique', 'MB', 'MQ'],
  ['Mauritania', 'MR', 'MR'],
  ['Mauritius', 'MP', 'MU'],
  ['Mayotte', 'MF', 'YT'],
  ['Mexico', 'MX', 'MX'],
  ['Micronesia', 'FM', 'FM', 'Federated States of Micronesia'],
  ['Moldova', 'MD', 'MD', 'Republic of Moldova'],
  ['Monaco', 'MN', 'MC'],
  ['Mongolia', 'MG', 'MN'],
  ['Montenegro', 'MJ', 'ME'],
  ['Montserrat', 'MH', 'MS'],
  ['Morocco', 'MO', 'MA'],
  ['Mozambique', 'MZ', 'MZ'],
  ['Myanmar', 'BM', 'MM', 'Burma'],
  ['Namibia', 'WA', 'NA'],
  ['Nauru', 'NR', 'NR'],
  ['Nepal', 'NP', 'NP'],
  ['Netherlands', 'NL', 'NL', 'Holland'],
  ['Netherlands Antilles', 'NT', ''],
  ['New Caledonia', 'NC', 'NC'],
  ['New Zealand', 'NZ', 'NZ'],
  ['Nicaragua', 'NU', 'NI'],
  ['Niger', 'NG', 'NE'],
  ['Nigeria', 'NI', 'NG'],
  ['Niue', 'NE', 'NU'],
  ['Norfolk Island', 'NF', 'NF'],
  ['North Korea', 'KN', 'KP', "Democratic People's Republic of Korea", 'DPRK'],
  ['North Macedonia', 'MK', 'MK', 'Macedonia'],
  ['Norway', 'NO', 'NO'],
  ['Oman', 'MU', 'OM'],
  ['Pakistan', 'PK', 'PK'],
  ['Palau', 'PS', 'PW'],
  ['Panama', 'PM', 'PA'],
  ['Papua New Guinea', 'PP', 'PG'],
  ['Paraguay', 'PA', 'PY'],
  ['Peru', 'PE', 'PE'],
  ['Philippines', 'RP', 'PH'],
  ['Pitcairn', 'PC', 'PN'],
  ['Poland', 'PL', 'PL'],
  ['Portugal', 'PO', 'PT'],
  ['Qatar', 'QA', 'QA'],
  ['Réunion', 'RE', 'RE'],
  ['Romania', 'RO', 'RO'],
  ['Russia', 'RS', 'RU', 'Russian Federation'],
  ['Rwanda', 'RW', 'RW'],
  ['Saint Barthélemy', 'TB', 'BL'],
  ['Saint Helena', 'SH', 'SH'],
  ['Saint Kitts and Nevis', 'SC', 'KN'],
  ['Saint Lucia', 'ST', 'LC'],
  ['Saint Martin', 'RN', 'MF'],
  ['Saint Pierre and Miquelon', 'SB', 'PM'],
  ['Saint Vincent and the Grenadines', 'VC', 'VC'],
  ['Samoa', 'WS', 'WS'],
  ['San Marino', 'SM', 'SM'],
  ['São Tomé and Príncipe', 'TP', 'ST'],
  ['Saudi Arabia', 'SA', 'SA'],
  ['Senegal', 'SG', 'SN'],
  ['Serbia', 'RI', 'RS'],
  ['Seychelles', 'SE', 'SC'],
  ['Sierra Leone', 'SL', 'SL'],
  ['Singapore', 'SN', 'SG'],
  ['Sint Maarten', 'NN', 'SX'],
  ['Slovakia', 'LO', 'SK', 'Slovak Republic'],
  ['Slovenia', 'SI', 'SI'],
  ['Solomon Islands', 'BP', 'SB'],
  ['Somalia', 'SO', 'SO'],
  ['South Africa', 'SF', 'ZA'],
  ['South Korea', 'KS', 'KR', 'Korea', 'Republic of Korea'],
  ['South Sudan', 'OD', 'SS'],
  ['Spain', 'SP', 'ES'],
  ['Sri Lanka', 'CE', 'LK'],
  ['Sudan', 'SU', 'SD'],
  ['Suriname', 'NS', 'SR'],
  ['Svalbard', 'SV', 'SJ'],
  ['Sweden', 'SW', 'SE'],
  ['Switzerland', 'SZ', 'CH'],
  ['Syria', 'SY', 'SY', 'Syrian Arab Republic'],
  ['Taiwan', 'TW', 'TW'],
  ['Tajikistan', 'TI', 'TJ'],
  ['Tanzania', 'TZ', 'TZ', 'United Republic of Tanzania'],
  ['Thailand', 'TH', 'TH'],
  ['Timor-Leste', 'TT', 'TL', 'East Timor'],
  ['Togo', 'TO', 'TG'],
  ['Tokelau', 'TL', 'TK'],
  ['Tonga', 'TN', 'TO'],
  ['Trinidad and Tobago', 'TD', 'TT'],
  ['Tunisia', 'TS', 'TN'],
  ['Türkiye', 'TU', 'TR', 'Turkey'],
  ['Turkmenistan', 'TX', 'TM'],
  ['Turks and Caicos Islands', 'TK', 'TC'],
  ['Tuvalu', 'TV', 'TV'],
  ['Uganda', 'UG', 'UG'],
  ['Ukraine', 'UP', 'UA'],
  ['United Arab Emirates', 'AE', 'AE', 'UAE'],
  ['United Kingdom', 'UK', 'GB', 'Great Britain', 'Britain'],
  ['United States', 'US', 'US', 'United States of America', 'USA', 'America'],
  ['Uruguay', 'UY', 'UY'],
  ['Uzbekistan', 'UZ', 'UZ'],
  ['Vanuatu', 'NH', 'VU'],
  ['Vatican City', 'VT', 'VA', 'Holy See'],
  ['Venezuela', 'VE', 'VE'],
  ['Vietnam', 'VM', 'VN'],
  ['Wallis and Futuna', 'WF', 'WF'],
  [
    'West Bank and Gaza',
    'WE,GZ',
    'PS',
    'Palestine',
    'State of Palestine',
    'Palestinian Territories',
    'West Bank',
    'Gaza',
    'Gaza Strip',
  ],
  ['Western Sahara', 'WI', 'EH'],
  ['Yemen', 'YM', 'YE'],
  ['Yugoslavia', 'YO', ''],
  ['Zambia', 'ZA', 'ZM'],
  ['Zimbabwe', 'ZI', 'ZW'],
];

/** The first and last day, `YYYY-MM-DD`, on which something happened to a group of awards. */
type Period = readonly [first: string, last: string];

/** Awards of a country from before 1994 that NSF can have under other names. */
interface OtherFilings {
  expired: Period;
  /** When NSF made them. */
  made: Period;
  names: readonly string[];
  started: Period;
}

const AS_YUGOSLAVIA: OtherFilings = {
  names: ['Yugoslavia'],
  made: ['1967-06-05', '1991-06-20'],
  started: ['1967-06-30', '1991-10-01'],
  expired: ['1973-04-30', '1994-10-01'],
};
const AS_CZECHOSLOVAKIA: OtherFilings = {
  names: ['Czechoslovakia'],
  made: ['1993-01-08', '1993-05-19'],
  started: ['1993-01-15', '1993-06-01'],
  expired: ['1995-05-01', '1996-06-01'],
};

/** The dates are those of the awards NSF had under each name in December 2026. */
const OTHER_FILINGS: ReadonlyMap<string, OtherFilings> = new Map([
  ['Bosnia and Herzegovina', AS_YUGOSLAVIA],
  ['Croatia', AS_YUGOSLAVIA],
  ['Czechia', AS_CZECHOSLOVAKIA],
  [
    'Czechoslovakia',
    {
      names: ['Czechia'],
      made: ['1993-05-15', '1993-05-15'],
      started: ['1993-05-15', '1993-05-15'],
      expired: ['1996-05-15', '1996-05-15'],
    },
  ],
  ['Kosovo', AS_YUGOSLAVIA],
  ['Montenegro', AS_YUGOSLAVIA],
  ['North Macedonia', AS_YUGOSLAVIA],
  ['Serbia', AS_YUGOSLAVIA],
  ['Slovakia', AS_CZECHOSLOVAKIA],
  ['Slovenia', AS_YUGOSLAVIA],
  [
    'Yugoslavia',
    {
      names: ['Bosnia and Herzegovina', 'Croatia', 'Serbia', 'Slovenia'],
      made: ['1971-06-29', '1993-12-16'],
      started: ['1971-06-29', '1993-12-01'],
      expired: ['1973-04-30', '1996-11-30'],
    },
  ],
]);

const byNsfCode = new Map<string, Country>();
const byIsoCode = new Map<string, Country>();
const byName = new Map<string, Country>();
for (const rows of [US_TERRITORIES, COUNTRIES])
  for (const [name, codes, iso, ...otherNames] of rows) {
    const country = { codes, isUsTerritory: rows === US_TERRITORIES, name };
    for (const code of codes.split(',')) byNsfCode.set(code, country);
    if (iso) byIsoCode.set(iso, country);
    for (const each of [name, ...otherNames]) byName.set(nameKey(each), country);
  }

/** The name of the country with this NSF code, or `undefined` for a code that is in no list. */
export function countryName(code: string | undefined): string | undefined {
  return code && byNsfCode.get(code)?.name;
}

/**
 * The countries `text` can mean, by name or two-letter code: none when no list has it, and two for
 * a code that is one country in NSF's list, which comes first, and another in ISO 3166.
 */
export function countriesCalled(text: string): Country[] {
  const key = nameKey(text);
  const code = key.toUpperCase();
  const found = key.length === 2 ? [byNsfCode.get(code), byIsoCode.get(code)] : [byName.get(key)];
  return [...new Set(found)].filter((country) => country !== undefined);
}

/** NSF's codes for a country by the name {@link countriesCalled} gives it. */
export function countryCodes(name: string): string | undefined {
  return byName.get(nameKey(name))?.codes;
}

/** Where else NSF can have awards of the country with this name. */
export function otherFilings(name: string): OtherFilings | undefined {
  return OTHER_FILINGS.get(name);
}

/** What the usual ways to write one name share. */
function nameKey(name: string): string {
  return foldName(name.replaceAll('&', ' and '))
    .replace(/^the /, '')
    .replace(/\bst /g, 'saint ')
    .replaceAll(' ', '');
}
