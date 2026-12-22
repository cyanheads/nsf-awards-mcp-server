/**
 * @fileoverview Tests for turning the HTML of an outcomes report into Markdown.
 * @module tests/services/nsf/html-to-markdown.test
 */

import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from '@/services/nsf/html-to-markdown.js';

describe('htmlToMarkdown', () => {
  describe('text', () => {
    it.each([
      [
        'paragraphs',
        '<p>Corals bleach.</p><p>They recover.</p>',
        'Corals bleach.\n\nThey recover.',
      ],
      ['text without tags', 'Corals bleach.', 'Corals bleach.'],
      ['text between paragraphs', '<p>One</p>two<p>Three</p>', 'One\n\ntwo\n\nThree'],
      ['a line break', '<p>One<br>two</p>', 'One\\\ntwo'],
      ['two line breaks', '<p>One<br /><br />Two</p>', 'One\n\nTwo'],
      [
        'bold and italic',
        '<b>One</b> <strong>two</strong> <i>three</i> <em>four</em>',
        '**One** **two** *three* *four*',
      ],
      ['bold italic', '<b><i>Both</i></b>', '***Both***'],
      ['spaces inside bold', '<p>a<b> bold </b>word</p>', 'a **bold** word'],
      ['a heading', '<h2>Findings</h2><p>Corals recover.</p>', '**Findings**\n\nCorals recover.'],
      ['subscripts and superscripts', 'CO<sub>2</sub> over 10 m<sup>2</sup>', 'CO2 over 10 m2'],
      ['entities', '5 &lt; 6 &amp; 7&nbsp;m', '5 < 6 & 7 m'],
      ['an entity written as text', '&amp;amp;', '\\&amp;'],
      ['runs of white space', '<p>\n  Corals \t bleach.\n</p>', 'Corals bleach.'],
      ['Markdown marks in the text', '5 * 6 [a](b) `c`', '5 \\* 6 \\[a\\](b) \\`c\\`'],
      ['a line that looks like a heading', '<p># 1 reef</p>', '\\# 1 reef'],
      ['a line that looks like a list item', '<p>2014. A year</p>', '2014\\. A year'],
    ])('converts %s', (_case, html, markdown) => {
      expect(htmlToMarkdown(html)).toBe(markdown);
    });

    it.each(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])('makes %s a bold line', (tag) => {
      expect(htmlToMarkdown(`<${tag}>Findings</${tag}>`)).toBe('**Findings**');
    });
  });

  describe('lists', () => {
    it.each([
      ['bullets', '<ul><li>One</li><li>Two</li></ul>', '- One\n- Two'],
      ['numbers', '<ol><li>One</li><li>Two</li></ol>', '1. One\n2. Two'],
      ['paragraphs in items', '<ul><li><p>One</p></li><li><p>Two</p></li></ul>', '- One\n- Two'],
      ['white space between items', '<ul>\n  <li>One</li>\n  <li>Two</li>\n</ul>', '- One\n- Two'],
      ['items without a list around them', '<li>One</li><li>Two</li>', '- One\n- Two'],
      ['a list between paragraphs', '<p>A</p><ul><li>One</li></ul><p>B</p>', 'A\n\n- One\n\nB'],
      [
        'three levels',
        '<ul><li>One<ol><li>Deep<ul><li>Deeper</li></ul></li><li>Deep too</li></ol></li><li>Two</li></ul>',
        '- One\n  1. Deep\n     - Deeper\n  2. Deep too\n- Two',
      ],
    ])('converts %s', (_case, html, markdown) => {
      expect(htmlToMarkdown(html)).toBe(markdown);
    });
  });

  describe('links and images', () => {
    it.each([
      [
        'a link',
        '<a href="https://data.example.edu/reefs">the data</a>',
        '[the data](<https://data.example.edu/reefs>)',
      ],
      [
        "a link relative to NSF's site",
        '<a href="/awardsearch/reefs">the award</a>',
        '[the award](<https://www.nsf.gov/awardsearch/reefs>)',
      ],
      [
        'an image',
        '<img src="/images/reef.jpg" alt="A reef">',
        '![A reef](<https://www.nsf.gov/images/reef.jpg>)',
      ],
      [
        'a gallery of two images',
        '<div><a original="/images/reef-800width.jpg" href="#"><img src="/images/reef-66width.jpg" alt="Reef"></a><div class="photoCount">1/2</div></div><div><a original="/images/atoll-800width.jpg" href="#"><img src="/images/atoll-66width.jpg" alt="Atoll"></a><div class="photoCount">2/2</div></div>',
        '![Reef](<https://www.nsf.gov/images/reef-800width.jpg>)\n\n![Atoll](<https://www.nsf.gov/images/atoll-800width.jpg>)',
      ],
      ['a script link', '<a href="javascript:alert(1)">a word</a>', 'a word'],
      ['a link to a place on the page', '<a href="#top">a word</a>', 'a word'],
    ])('converts %s', (_case, html, markdown) => {
      expect(htmlToMarkdown(html)).toBe(markdown);
    });
  });

  describe('markup that is not part of the report', () => {
    it.each([
      ['a comment', '<!-- draft -->Corals recover.'],
      ['a style sheet', '<style>p { margin: 0 }</style>Corals recover.'],
      ['a script', '<script>track("reef")</script>Corals recover.'],
      [
        'Office data',
        '<xml><w:WordDocument><w:View>Normal</w:View><w:Zoom>0</w:Zoom></w:WordDocument></xml>Corals recover.',
      ],
      ['unknown tags', '<o:p>Corals</o:p> <font color="red">recover.</font>'],
    ])('drops %s', (_case, html) => {
      expect(htmlToMarkdown(html)).toBe('Corals recover.');
    });

    it.each([
      ['nothing', ''],
      ['blank paragraphs', '<p>&nbsp;</p><p><br></p>'],
      ['an unfinished comment', '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Nor'],
      ['an unfinished style sheet', '<style>p.MsoNormal, li.MsoNormal { margin: 0in; mso-pag'],
      ['unfinished Office data', '<xml><w:WordDocument><w:View>Normal</w:View><w:Zoo'],
    ])('is empty for %s', (_case, html) => {
      expect(htmlToMarkdown(html)).toBe('');
    });
  });

  describe('contact details', () => {
    const EMAIL = '\\[email withheld\\]';
    const PHONE = '\\[phone withheld\\]';

    it.each([
      ['an address', '<p>Write to alindqvist@example.edu now.</p>', `Write to ${EMAIL} now.`],
      ['a phone number', '<p>Call 206-555-0100 now.</p>', `Call ${PHONE} now.`],
      ['an address split by a tag', '<p>alind<b>qvist@exam</b>ple.edu now</p>', `${EMAIL} now`],
      [
        'an address split by three tags',
        '<p>To <i>alindqvist</i><span>@</span><u>example</u>.edu now</p>',
        `To *${EMAIL}* now`,
      ],
      ['a phone number split by a tag', '<p>Call 206-<b>555</b>-0100 now</p>', `Call ${PHONE} now`],
      ['an address written with an entity', '<p>alindqvist&#64;example.edu</p>', EMAIL],
      [
        'an address in a list item',
        '<ul><li>alindqvist<b>@example.edu</b></li></ul>',
        `- ${EMAIL}`,
      ],
    ])('masks %s', (_case, html, markdown) => {
      expect(htmlToMarkdown(html)).toBe(markdown);
    });

    it.each([
      ['a mailto link', '<a href="mailto:alindqvist@example.edu">Avery Lindqvist</a>'],
      ['a tel link', '<a href="tel:+12065550100">Avery Lindqvist</a>'],
      [
        'a web link that holds an address',
        '<a href="https://example.edu/?to=alindqvist@example.edu">Avery Lindqvist</a>',
      ],
      [
        'a web link that holds an encoded address',
        '<a href="https://example.edu/?to=alindqvist%40example.edu">Avery Lindqvist</a>',
      ],
    ])('keeps only the text of %s', (_case, html) => {
      expect(htmlToMarkdown(html)).toBe('Avery Lindqvist');
    });

    it('masks the text of a mailto link', () => {
      expect(
        htmlToMarkdown('<a href="mailto:alindqvist@example.edu">alindqvist@example.edu</a>'),
      ).toBe(EMAIL);
    });

    it('masks the description of an image and drops an image whose address holds a detail', () => {
      expect(htmlToMarkdown('<img src="/reef.jpg" alt="By alindqvist@example.edu">')).toBe(
        `![By ${EMAIL}](<https://www.nsf.gov/reef.jpg>)`,
      );
      expect(htmlToMarkdown('<p>A<img src="/alindqvist@example.edu.jpg"></p>')).toBe('A');
    });

    it.each([
      ['no-break spaces', '<p>Call 206&nbsp;555&nbsp;0100 now.</p>'],
      ['a no-break space after the area code', '<p>Call (206)&nbsp;555-0100 now.</p>'],
      ['a line break in the source', '<p>Call (206)\n  555-0100 now.</p>'],
      ['an international number', '<p>Call +44&nbsp;20&nbsp;7946&nbsp;0958 now.</p>'],
    ])('masks a phone number with %s', (_case, html) => {
      expect(htmlToMarkdown(html)).toBe(`Call ${PHONE} now.`);
    });

    it.each([
      ['a soft hyphen', '<p>alindqvist@exam&shy;ple.edu</p>'],
      ['a zero-width space', '<p>alindqvist@exam&#8203;ple.edu</p>'],
    ])('masks an address with %s inside', (_case, html) => {
      expect(htmlToMarkdown(html)).toBe(EMAIL);
    });
  });
});
