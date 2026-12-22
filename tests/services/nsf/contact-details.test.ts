/**
 * @fileoverview Tests for finding and masking email addresses and phone numbers in free text.
 * @module tests/services/nsf/contact-details.test
 */

import { describe, expect, it } from 'vitest';
import { hasContacts, maskContacts } from '@/services/nsf/contact-details.js';

const EMAILS = [
  'alindqvist@example.edu',
  'A.Lindqvist+reef@mail.example.edu',
  'avery_lindqvist@example-lab.example.com',
  'alindqvist [at] example.edu',
  'alindqvist[at]example.edu',
  'alindqvist(at)example.edu',
  'alindqvist (AT) example.edu',
  'alindqvist [at] example [dot] edu',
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
];

/** Text that looks a little like a contact detail and is none. */
const LOOKALIKES = [
  ['a page range before a year', 'Reef Studies 12, 221-234 2014'],
  ['a page range before a year, in brackets', 'Reef Studies 12, 221-234 (2014)'],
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

  it('reads long hostile text in linear time', () => {
    const inputs = [
      'a'.repeat(200_000),
      'a@'.repeat(100_000),
      `a@${'b.'.repeat(100_000)}`,
      '206 '.repeat(50_000),
      `${'10.1234/'.repeat(25_000)}206-555-0100`,
      `x${' '.repeat(200_000)}@`,
      '+1'.repeat(100_000),
      'a@b [dot] '.repeat(20_000),
    ];
    for (const input of inputs) maskContacts(input);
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
  ])('finds the detail in %s', (url) => {
    expect(hasContacts(url)).toBe(true);
  });

  it('accepts a percent sign that starts no code', () => {
    expect(hasContacts('100% of corals, %zz')).toBe(false);
  });
});
