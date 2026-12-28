/**
 * @fileoverview Tests for finding and masking email addresses and phone numbers in free text.
 * @module tests/services/nsf/contact-details.test
 */

import { describe, expect, it } from 'vitest';
import { hasContacts, maskContacts } from '@/services/nsf/contact-details.js';
import { growth } from '../../helpers/count-steps.js';

const EMAILS = [
  'alindqvist@example.edu',
  'A.Lindqvist+reef@mail.example.edu',
  'avery_lindqvist@example-lab.example.com',
  'alindqvist [at] example.edu',
  'alindqvist[at]example.edu',
  'alindqvist(at)example.edu',
  'alindqvist (AT) example.edu',
  'alindqvist @ example.\nedu',
  'alindqvist [at] example . edu',
  'alindqvist@mail.example .edu',
  'alindqvist@mail.example. edu',
  'alindqvist@lab42. edu',
  'alindqvist [at] example [dot] edu',
  'alindqvist\uFF20example.edu',
  'alindqvist\uFF20example\uFF0Eedu',
  'alindqvist AT example DOT edu',
  'alindqvist AT mail DOT example DOT edu',
  'alindqvist AT mail.example DOT edu',
  'alindqvist AT example [dot] edu',
  'alindqvist@example DOT edu',
  'alindqvist AT example DOT ac DOT uk',
  'alindqvist AT example DOT ac DOT in',
  'ALINDQVIST AT EXAMPLE DOT EDU',
  "o'lindqvist@example.edu",
  'o\u2019lindqvist@example.edu',
  "a.d'lindqvist-o'reef@example.edu",
];

const PHONES = [
  '206-555-0100',
  '206.555.0100',
  '206 555 0100',
  '(206) 555-0100',
  '(206)555-0100',
  '(206) 555.0100',
  '(206)-555-0100',
  '206 555-0100',
  '1-206-555-0100',
  '1 (206) 555-0100',
  '+1 206 555 0100',
  '+1 (206) 555-0100',
  '+12065550100',
  '+44 20 7946 0958',
  '+44 (0)20 7946 0958',
  '+33 1 99 00 12 34',
  '206/555-0100',
  '206 / 555-0100',
  '206/555 0100',
  '206/555.0100',
  '1 206/555-0100',
  '+1 206/555-0100',
  '206 - 555 - 0100',
  '206- 555-0100',
  '1 - 206 - 555 - 0100',
  '+1 206 - 555 - 0100',
  '(206) 555 - 0100',
  '(206) - 555 - 0100',
  '(206)/555-0100',
  '206-555 0100',
  '1-206-555 0100',
  '\uFF12\uFF10\uFF16-555-0100',
];

/** Text that looks a little like a contact detail and is none. */
const LOOKALIKES = [
  ['a page range before a year', 'Reef Studies 12, 221-234 2014'],
  ['a page range before a year, in brackets', 'Reef Studies 12, 221-234 (2014)'],
  ['a page range before a year, after volume 1', 'Reef Studies 1 221-234 2014'],
  ['a page range before an old year', 'Reef Studies 12, 221-234 1898'],
  ['one page before a year', 'Reef Studies 12, 221-221 2014'],
  ['a spaced page range before a year', 'Reef Studies 12, 221 - 234 2014'],
  ['a DOI with slashes', '10.5555/206/555-0100'],
  ['a link with slashes', 'https://journals.example.edu/reefs/206/555-0100'],
  ['a link with slashes and no scheme', 'www.example.edu/reefs/206/555-0100'],
  ['a date with slashes', '10/01/2024 - 09/30/2025'],
  ['a grant of another agency', 'R01-GM123456, N00014-12-1-0345, W911NF-12-1-0123'],
  ['a grant with slashes', 'EP/K032518/1 and SFB 1123/456-2014'],
  ['a grant with a slash and a hyphen', 'DFG 436/113-7450'],
  ['a range and a number', '100-250 1500-seat rooms'],
  ['a range from 200 and a number', '200-199 1500 km'],
  ['spaced ranges', '100 - 200 - 1500 K'],
  ['a grant of digits', '2012-67013-19397'],
  ['three numbers with slashes', 'ratios of 206/555/0100'],
  ['AT in capitals', 'CLIMATE STUDIES AT THE SOUTH POLE. EDUCATION FOLLOWS.'],
  ['DOT in capitals', 'ELECTRONS AT QUANTUM DOT INTERFACES'],
  ['DOT before a short word', 'Engineers AT the DOT in Olympia'],
  ['DOT before a short word in capitals', 'ELECTRONS AT QUANTUM DOT IN A MAGNETIC FIELD'],
  ['an abbreviated department', 'Work AT state DOT offices'],
  ['a web address after AT', 'LEARN MORE AT EXAMPLE.COM'],
  ['at and dot in lower case', 'corals at each quantum dot community'],
  ['an apostrophe', "the reef's 30 corals"],
  ['a bare DOI', '10.5555/reef.2025.12'],
  ['a DOI made of digits', '10.5555/206-555-0100'],
  ['a DOI with digits and periods', '10.5555/206.555.0100'],
  ['a DOI link', 'https://doi.org/10.5555/12345678.2025.1234567'],
  ['a DOI with a number in parentheses', '10.5555/0021-9991(80)90033-9'],
  ['an award number', 'award 1420634'],
  ['award numbers in a list', '1420634, 1420635 and 0644371'],
  ['a prefixed award number', 'DMR-1420634'],
  ['an ISSN', '0028-0836'],
  ['an ISBN', '978-3-16-148410-0'],
  ['an ORCID iD', '0000-0002-1825-0097'],
  ['a declination', '+18 35 09.06'],
  ['a date range', '2014-2018'],
  ['an amount', '$1,206,555.01'],
  ['a handle', '@coralreefs'],
  ['an at sign between words', 'corals @ 30 m depth'],
  ['a measurement at the end of a sentence', 'Samples @ 30. Results follow.'],
  ['a location at the end of a sentence', 'Fieldwork @ NSF. Results follow.'],
] as const;

describe('maskContacts', () => {
  it.each(EMAILS)('masks %s', (email) => {
    expect(maskContacts(`Write to ${email}, or visit.`)).toBe(
      'Write to [email withheld], or visit.',
    );
  });

  it.each(PHONES)('masks %s', (phone) => {
    expect(maskContacts(`Call ${phone}, or visit.`)).toBe('Call [phone withheld], or visit.');
  });

  it.each(LOOKALIKES)('leaves %s', (_case, text) => {
    expect(maskContacts(text)).toBe(text);
  });

  it('leaves a DOI whose groups of digits follow a letter', () => {
    const text = 'See 10.5555/reef.206.555.0100 for the data.';
    expect(maskContacts(text)).toBe(text);
  });

  it.each([
    ['no-break spaces', '206\u00A0555\u00A00100'],
    ['a no-break space after the area code', '(206)\u00A0555-0100'],
    ['a line break after the area code', '(206)\n555-0100'],
    ['no-break hyphens', '206\u2011555\u20110100'],
    ['en dashes', '206\u2013555\u20130100'],
    ['a run of spaces', '206  555  0100'],
    ['an invisible character', '206-55\u200B5-0100'],
  ])('masks a phone number with %s', (_case, phone) => {
    expect(maskContacts(`Call ${phone}, or visit.`)).toBe('Call [phone withheld], or visit.');
  });

  it('masks a phone number after a slash that is not part of a DOI', () => {
    expect(maskContacts('Phone/fax/206-555-0100')).toBe('Phone/fax/[phone withheld]');
  });

  it.each(['a soft hyphen', 'a zero-width space'])('masks an address with %s inside', (kind) => {
    const hidden = kind === 'a soft hyphen' ? '\u00AD' : '\u200B';
    expect(maskContacts(`Mail alindqvist@exam${hidden}ple.edu now.`)).toBe(
      'Mail [email withheld] now.',
    );
  });

  it.each([
    ['a tag inside', 'By alind<i>qvist</i>@example.edu now', 'By [email withheld] now'],
    ['a tag before it', 'By <i>alindqvist</i>@example.edu now', 'By <i>[email withheld] now'],
    ['tags around the sign', 'By alindqvist <b>@</b> example.edu now', 'By [email withheld] now'],
    [
      'a tag of any name',
      'By alindqvist<wbr class="x">@example.edu now',
      'By [email withheld] now',
    ],
    ['a comment inside', 'By alindqvist<!-- at -->@example.edu now', 'By [email withheld] now'],
    ['an entity', 'By alindqvist&#64;example.edu now', 'By [email withheld] now'],
    ['an entity at its end', 'By alindqvist@example.ed&#117; now', 'By [email withheld] now'],
    ['an entity nobody sees', 'By alindqvist&shy;@example.edu now', 'By [email withheld] now'],
    [
      'entities for spaces and dashes',
      'Call (206)&nbsp;555&#8209;0100 now',
      'Call [phone withheld] now',
    ],
    ['tags between digits', 'Call 206-<b>555</b>-0100 now', 'Call [phone withheld] now'],
    [
      'a tag that holds it',
      '<a href="mailto:alindqvist@example.edu">Avery</a>',
      '<a href="mailto:[email withheld]">Avery</a>',
    ],
    ['only brackets around it', 'Avery <alindqvist@example.edu>', 'Avery <[email withheld]>'],
    [
      'one in a tag and one that a tag divides',
      '<a title="alindqvist@example.edu">a</a>lindqvist@example.edu',
      '<a title="[email withheld]">[email withheld]',
    ],
  ])('masks a detail with %s and keeps the text beside it', (_case, text, masked) => {
    expect(maskContacts(text)).toBe(masked);
  });

  it.each([
    'over 5 <i>m</i> @ 30 <b>m</b> depth',
    'for x<y@z and a<b',
    'award 24<b>00001</b>, 1420634',
    'AT&T &amp; R&D; &foo; &#64 reefs.edu',
    '10.5555/206<b>-555</b>-0100',
  ])('leaves markup that hides no detail: %s', (text) => {
    expect(maskContacts(text)).toBe(text);
  });

  it('keeps the spacing and dashes around a detail', () => {
    expect(
      maskContacts('Reefs\u00A0\u2013  call\n\n206\u2013555\u20130100\u00A0\u2014 today'),
    ).toBe('Reefs\u00A0\u2013  call\n\n[phone withheld]\u00A0\u2014 today');
  });

  it('masks a number that follows a DOI', () => {
    expect(maskContacts('See 10.5555/reef.2025 or call 206-555-0100.')).toBe(
      'See 10.5555/reef.2025 or call [phone withheld].',
    );
  });

  it('masks a number after a slash that is outside a link', () => {
    expect(maskContacts('Phone/fax/206/555-0100, https://example.edu/reefs')).toBe(
      'Phone/fax/[phone withheld], https://example.edu/reefs',
    );
  });

  it('keeps the quotation marks around an address', () => {
    expect(maskContacts("Mail 'alindqvist@example.edu' now.")).toBe("Mail '[email withheld]' now.");
  });

  it('keeps what follows the ending of an address', () => {
    expect(maskContacts('Mail alindqvist AT example DOT edu in May.')).toBe(
      'Mail [email withheld] in May.',
    );
  });

  it('masks each number but the ones in a DOI', () => {
    expect(
      maskContacts(
        '206-555-0100 10.5555/206-555-0101 206-555-0102 10.5555/1 10.5555/206.555.0103 206-555-0104',
      ),
    ).toBe(
      '[phone withheld] 10.5555/206-555-0101 [phone withheld] 10.5555/1 10.5555/206.555.0103 [phone withheld]',
    );
  });

  it.each([
    ['DOIs and phone numbers', '10.5555/a 206-555-0100 '],
    ['phone numbers in DOIs', '10.5555/206-555-0100 '],
    ['links and phone numbers with slashes', 'https://example.edu/ 206/555-0100 '],
    ['addresses', 'a@example.edu '],
    ['addresses across cells', 'a @ lab.\nexample.\nedu '],
    ['tags', '<b>'],
    ['tags that divide addresses', 'a<b>@</b>example.edu '],
    ['entities', '&#64;'],
  ])('does twice the work for twice the text of %s', async (_case, text) => {
    expect(await growth((size) => maskContacts(text.repeat(size)), 500)).toBeLessThan(2.1);
  });

  it.each([
    ['a word', 'a'],
    ['at signs', 'a@'],
    ['parts of a domain', 'b.', 'a@'],
    ['groups of digits', '206 '],
    ['a DOI that never ends', '10.1234/'],
    ['spaces', ' ', 'x'],
    ['plus signs', '+1'],
    ['spelled dots', 'a@b [dot] '],
    ['apostrophes', "a'"],
    ['AT', 'AT '],
    ['AT and DOT', 'a AT b DOT '],
    ['DOT', 'b DOT ', 'a AT '],
    ['slashes', '206/'],
    ['hyphens', '206 - '],
    ['percent codes', '%40'],
    ['tags', '<b>'],
    ['tags that never end', '<b '],
    ['a tag that never ends', 'a', '<b '],
    ['comments that never end', '<!--'],
    ['entities', '&nbsp;'],
    ['entities that never end', '&#1'],
    ['an entity that never ends', '1', '&#'],
  ])('gets through a long run of %s', (_case, text, before = '') => {
    const long = before + text.repeat(200_000 / text.length);
    expect(hasContacts(`${long} | alindqvist@example.edu`)).toBe(true);
  });

  it('masks every detail in a text and keeps the rest', () => {
    expect(
      maskContacts(
        'Avery (alindqvist@example.edu, 206-555-0100) and Rowan (rachterberg@example.edu) lead award 2400001.',
      ),
    ).toBe(
      'Avery ([email withheld], [phone withheld]) and Rowan ([email withheld]) lead award 2400001.',
    );
  });

  it('keeps a sentence end after a detail', () => {
    expect(maskContacts('Mail alindqvist@example.edu. Call 206.555.0100.')).toBe(
      'Mail [email withheld]. Call [phone withheld].',
    );
  });

  it('returns text without a detail unchanged', () => {
    expect(maskContacts('')).toBe('');
    expect(maskContacts('Corals bleach.\n\nThey recover.')).toBe('Corals bleach.\n\nThey recover.');
  });
});

describe('hasContacts', () => {
  it.each([...EMAILS, ...PHONES])('finds %s', (contact) => {
    expect(hasContacts(`text ${contact} text`)).toBe(true);
  });

  it.each(LOOKALIKES)('finds nothing in %s', (_case, text) => {
    expect(hasContacts(text)).toBe(false);
  });

  it.each([
    'https://example.edu/people?mail=alindqvist%40example.edu',
    'https://example.edu/people?call=%2B1%20206%20555%200100',
    'mailto:alindqvist@example.edu',
    'https://example.edu/people?mail=alindqvist%EF%BC%A0example.edu',
    'https://example.edu/people?call=206%E2%80%93555%E2%80%930100',
  ])('finds the detail in %s', (url) => {
    expect(hasContacts(url)).toBe(true);
  });

  it.each(['alindqvist&#64;example.edu', 'alindqvist<b>@</b>example.edu', '206&#45;555&#45;0100'])(
    'finds the detail that markup divides in %s',
    (text) => {
      expect(hasContacts(text)).toBe(true);
    },
  );

  it('accepts a percent sign that starts no code', () => {
    expect(hasContacts('100% of corals, %zz')).toBe(false);
  });

  it('accepts codes that are not text', () => {
    expect(hasContacts('https://example.edu/reefs?key=%FF%C3%28')).toBe(false);
  });
});
