/**
 * @fileoverview Tests for turning the HTML of an outcomes report into Markdown.
 * @module tests/services/nsf/html-to-markdown.test
 */

import { describe, expect, it } from 'vitest';
import { hasContent, htmlToMarkdown } from '@/services/nsf/html-to-markdown.js';
import { countSteps, growth } from '../../helpers/count-steps.js';

/** The report as Markdown, once `hasContent` has said the same of it. */
function convert(html: string): string {
  const markdown = htmlToMarkdown(html);
  expect(hasContent(html)).toBe(markdown !== '');
  return markdown;
}

describe('htmlToMarkdown', () => {
  describe('superscripts', () => {
    it.each([
      ['3<sup>rd</sup> 100<sup>th</sup> 20<sup>o</sup> Name<sup>TM</sup>', '3rd 100th 20o NameTM'],
      ['2 <sup>3</sup>He cm<sup>-3</sup> (1)<sup>2</sup> 1<sub>2</sub>', '2 3He cm-3 (1)2 12'],
      ['10<br><sup>2</sup> 10&nbsp;<sup>2</sup>', '10\\\n2 10 2'],
      ['10<sup>x<br>2</sup>', '10x\\\n2'],
      ['206<sup>-555</sup>-0100', '\\[phone withheld\\]'],
      ['10<sup>30</sup> to 10<sup>2</sup>', '10^30 to 10^2'],
      ['2.4x10<sup>-7</sup>Pa<sup>-1</sup>', '2.4x10^-7Pa-1'],
      ['CO<sub>3</sub><sup>2-</sup>', 'CO3^2-'],
      ['<b>206&#48;</b><sup><span>&#50;</span></sup>', '**2060**^2'],
      ['10<sup><i>2</i></sup>', '10^*2*'],
      ['<a href="/a">10<sup>4</sup></a>', '[10^4](<https://www.nsf.gov/a>)'],
      ['10<sup>2<sup>3', '10^2^3'],
      ['1<sup><sup>3</sup></sup> 1<sup> 3</sup>', '1^3 1 3'],
    ])('reads %s', (html, expected) => {
      expect(convert(html)).toBe(expected);
    });
  });

  describe('tables', () => {
    it('keeps one column as prose', () => {
      expect(convert('<table><tr><td><p>One</p><p>Two</p></td></tr></table>')).toBe('One\n\nTwo');
    });

    it('formats a rectangular table inside a single column of prose', () => {
      const html =
        '<table><tr><td>A<table><tr><td>B</td><td>C</td></tr></table>D</td></tr></table>';
      expect(convert(html)).toBe('A\n\n| B | C |\n| --- | --- |\n\nD');
    });

    it('keeps pipe characters in link and image destinations inside their cells', () => {
      const html =
        '<table><tr><td><a href="/a|b">A</a></td><td><img src="/c|d" alt="B"></td></tr></table>';
      expect(convert(html)).toBe(
        '| [A](<https://www.nsf.gov/a%7Cb>) | ![B](<https://www.nsf.gov/c%7Cd>) |\n| --- | --- |',
      );
    });

    it('masks a contact before joining cells', () => {
      const row = convert('<table><tr><td>206</td><td>555</td><td>0100</td></tr></table>');
      expect(row).toContain('\\[phone withheld\\]');
      expect(row).not.toMatch(/\d/);
    });

    it('uses actual cells, folds paragraphs, and keeps empty cells and inline markup', () => {
      const html =
        '<p>Before</p><table><thead><tr><th colspan="2">A|B</th><th>Year<br>1</th></tr></thead><tbody><tr><td><p><i>First</i></p><p>Second</p></td><td></td></tr><tr><td><a href="/a">Link</a></td><td colspan="2"><img src="/i" alt="Image"></td></tr></tbody></table>After';
      expect(convert(html)).toBe(
        'Before\n\n| **A\\|B** | **Year 1** |\n| --- | --- |\n| *First* Second |  |\n| [Link](<https://www.nsf.gov/a>) | ![Image](<https://www.nsf.gov/i>) |\n\nAfter',
      );
    });

    it.each([
      ['<tr><td>Title</td></tr><tr><td>A</td><td>B</td></tr>', 'Title\\\nA | B'],
      ['<tr><td rowspan="2">A</td><td>B</td></tr>', 'A | B'],
      ['<tr><td><ul><li>A</li><li>B</li></ul></td><td>C</td></tr>', 'A B | C'],
      [
        '<tr><td>A<table><tr><td>B</td><td>C</td></tr></table>D</td><td>E</td></tr>',
        'A B | C D | E',
      ],
      ['<tr><td>10</td><td><sup>2</sup></td></tr>', '| 10 | 2 |\n| --- | --- |'],
      [
        '<tr><td>x</td><td>@</td><td>example.edu</td></tr>',
        '| \\[email withheld\\] |  |  |\n| --- | --- | --- |',
      ],
      ['<tr><td>1</td><td>10<sup>2', '| 1 | 10^2 |\n| --- | --- |'],
      [
        '<tr><td>206</td><td><p>555</p></td><td>0100</td></tr>',
        '| \\[phone withheld\\] |  |  |\n| --- | --- | --- |',
      ],
    ])('keeps cell boundaries in %s', (body, expected) => {
      expect(convert(`<table>${body}</table>`)).toBe(expected);
    });
  });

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
      expect(convert(html)).toBe(markdown);
    });

    it.each(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])('makes %s a bold line', (tag) => {
      expect(convert(`<${tag}>Findings</${tag}>`)).toBe('**Findings**');
    });
  });

  describe('text that looks like markup', () => {
    it.each([
      ['a tag', '&lt;b&gt;', '\\<b>'],
      ['a closing tag', '&lt;<b>/blockquote&gt;</b>x', '\\</blockquote>x'],
      ['a tag cut after its first letter', '<i>&lt;</i>b<i>r&gt;</i>', '\\<b*r>*'],
      ['a tag in three pieces', '&lt;<sub>i</sub>mg<b> src=x&gt;</b>', '\\<img **src=x>**'],
      ['a comment', '&lt;<b>!--</b>x', '\\<!--x'],
      ['an instruction', '&lt;<b>?</b>x', '\\<?x'],
      ['a web address in brackets', '&lt;<u>https://a.example</u>&gt;', '\\<https://a.example>'],
      ['a local address in brackets', '&lt;<b>1@reef&gt;</b>', '\\<**1@reef>**'],
      ['an entity', '&amp;<b>lt;</b>x', '\\&lt;x'],
      ['an entity cut in its name', 'a&amp;l<b>t;</b>x', 'a\\&lt;x'],
      ['a numeric entity', '&amp;<b>#60;</b>x', '\\&#60;x'],
      ['a hexadecimal entity', '&amp;#<b>x3c;</b>x', '\\&#x3c;x'],
      ['a tag after a backslash', '\\&lt;<b>/p&gt;</b>x', '\\\\\\</p>x'],
      ['an image', 'Look!<a href="/reef">here</a>', 'Look\\![here](<https://www.nsf.gov/reef>)'],
      ['a list number', '1<b>.</b> reef', '1\\. reef'],
      ['a list number in brackets', '1<b>)</b> reef', '1\\) reef'],
    ])('stays text in %s, however elements divide it', (_case, html, markdown) => {
      expect(convert(`<p>${html}</p>`)).toBe(markdown);
      expect(convert(`<ul><li>${html}</li></ul>`)).toBe(`- ${markdown}`);
    });

    it.each([
      ['a comparison', 'p &lt; <i>0.05</i>', 'p < *0.05*'],
      ['a comparison without spaces', 'p&lt;<i>0.05</i>', 'p<*0.05*'],
      ['an ampersand', 'R&amp;<b>D</b>', 'R&**D**'],
      [
        'an exclamation',
        'Look! <a href="/reef">Here</a>',
        'Look! [Here](<https://www.nsf.gov/reef>)',
      ],
      ['a decimal number', '1<b>.</b>5 m', '1.5 m'],
    ])('leaves %s as it is', (_case, html, markdown) => {
      expect(convert(html)).toBe(markdown);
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
      expect(convert(html)).toBe(markdown);
    });

    it('indents ten levels, and lines the items of deeper ones up with the tenth', () => {
      const html = Array.from({ length: 13 }, (_, level) => `<ul><li>${level + 1}<br>more`);
      const indents = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 18, 18, 18];
      expect(convert(html.join(''))).toBe(
        indents
          .map((indent, level) => {
            const start = ' '.repeat(indent);
            return `${start}- ${level + 1}\\\n${start}  more`;
          })
          .join('\n'),
      );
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
      [
        'a second image in one gallery link, which has its own address',
        '<a original="/reef-800width.jpg" href="#"><img src="/reef-66width.jpg" alt="Reef"><img src="/atoll.jpg" alt="Atoll"></a>',
        '![Reef](<https://www.nsf.gov/reef-800width.jpg>)![Atoll](<https://www.nsf.gov/atoll.jpg>)',
      ],
      ['a script link', '<a href="javascript:alert(1)">a word</a>', 'a word'],
      ['a link to a place on the page', '<a href="#top">a word</a>', 'a word'],
      [
        'a link whose path holds digits and slashes',
        '<a href="/reefs/206/555-0100">the reef</a>',
        '[the reef](<https://www.nsf.gov/reefs/206/555-0100>)',
      ],
    ])('converts %s', (_case, html, markdown) => {
      expect(convert(html)).toBe(markdown);
    });

    it('puts one link on ten lines at most, and keeps the text of the rest', () => {
      const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
      expect(convert(`<a href="https://example.edu/reef">${lines.join('<br>')}</a>`)).toBe(
        lines
          .map((line, index) => (index < 10 ? `[${line}](<https://example.edu/reef>)` : line))
          .join('\\\n'),
      );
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
      expect(convert(html)).toBe('Corals recover.');
    });

    it.each([
      ['nothing', ''],
      ['blank paragraphs', '<p>&nbsp;</p><p><br></p>'],
      ['an unfinished comment', '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Nor'],
      ['an image without an address', '<p><img alt="Reef"></p>'],
      ['an image counter', '<div class="photoCount">1/2</div>'],
      ['blank cells', '<table><tr><td></td><td> </td></tr></table>'],
      ['an unfinished style sheet', '<style>p.MsoNormal, li.MsoNormal { margin: 0in; mso-pag'],
      ['unfinished Office data', '<xml><w:WordDocument><w:View>Normal</w:View><w:Zoo'],
    ])('is empty for %s', (_case, html) => {
      expect(convert(html)).toBe('');
    });
  });

  describe('a long report', () => {
    it('keeps every word once through nested tables and unfinished superscripts', () => {
      const report = '<table><tr><td>reef</td><td>10<sup>2'.repeat(2_000);
      const markdown = convert(report);
      expect(markdown.match(/reef/g)).toHaveLength(2_000);
      expect(markdown.match(/10\^?2/g)).toHaveLength(2_000);
    });

    it.each([
      ['nested tables', '<table><tr><td>reef</td><td>kelp'],
      ['rows with powers', '<table><tr><td>reef</td><td>10<sup>3</sup></td></tr></table>'],
      ['unfinished superscripts', '10<sup>2'],
      ['contact details on lines of their own', 'a@example.edu<br>'],
      ['contact details divided by tags', '206-<b>555</b>-0100 '],
      ['nested lists', '<ul><li>reef'],
      ['bold and plain words', '<b>reef</b>atoll'],
      ['divided entities', '&amp;<b>lt;</b>x'],
      ['open tags', '<b>reef'],
    ])('costs and gives twice as much for twice as many %s', async (_case, html) => {
      const convertMany = (count: number) => htmlToMarkdown(html.repeat(count));
      expect(await growth(convertMany, 400)).toBeLessThan(2.1);
      expect(convertMany(800).length / convertMany(400).length).toBeLessThan(2.1);
    });

    it.each([
      ['a link', 'href', 'reef<br>'],
      ['a gallery link', 'original', '<img src="/reef.jpg">'],
    ])('does not repeat the address of %s for all it holds', (_case, attribute, content) => {
      const html = `<a ${attribute}="https://example.edu/${'reef'.repeat(2_000)}">${content.repeat(1_000)}</a>`;
      expect(convert(html).length).toBeLessThan(11 * html.length);
    });

    it('keeps the text of 256 open elements and more, and the format up to there', () => {
      const nested = (depth: number) =>
        `${'<div>'.repeat(depth)}<i>reef</i> <xml>Office</xml>atoll<br>kelp`;
      expect(convert(nested(255))).toBe('*reef* atoll\\\nkelp');
      expect(convert(nested(256))).toBe('reef atoll\\\nkelp');
      expect(convert(nested(5_000))).toBe('reef atoll\\\nkelp');
    });

    it('reads on after a form inside a form in that depth', () => {
      expect(convert(`<form>${'<div>'.repeat(300)}${'<form>'.repeat(300)}reef</form>`)).toBe(
        'reef',
      );
    });

    it('is known to hold something as soon as its first word is read', async () => {
      const steps = (rest: number) =>
        countSteps(() => hasContent(`<p>&nbsp;</p><p>Corals</p>${'<p>recover</p>'.repeat(rest)}`));
      await steps(1);
      expect(await steps(1_000)).toBe(await steps(1));
    });
  });

  describe('contact details', () => {
    const EMAIL = '\\[email withheld\\]';
    const PHONE = '\\[phone withheld\\]';

    it('masks each one where several share lines and tags', () => {
      expect(
        convert(
          '<p>Mail a<b>@example.edu</b> or b@exa<i>mple.edu, 206-555</i>-0100<br>or c@example.edu<br>today</p>',
        ),
      ).toBe(`Mail ${EMAIL} or ${EMAIL}*, ${PHONE}*\\\nor ${EMAIL}\\\ntoday`);
    });

    it('masks one that a line break divides, with the break', () => {
      expect(convert('<p>Call (206)<br>555-0100 now</p>')).toBe(`Call ${PHONE} now`);
    });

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
      ['an address with an entity escaped twice', '<p>alindqvist&amp;#64;example.edu</p>', EMAIL],
      [
        'an address with an entity that a tag divides',
        '<p>To alindqvist&amp;<i>#64;</i>example.edu now</p>',
        `To ${EMAIL} now`,
      ],
      [
        'an address with tags written as text',
        '<p>alindqvist&lt;b&gt;@&lt;/b&gt;example.edu</p>',
        EMAIL,
      ],
      [
        'an address in a list item',
        '<ul><li>alindqvist<b>@example.edu</b></li></ul>',
        `- ${EMAIL}`,
      ],
    ])('masks %s', (_case, html, markdown) => {
      expect(convert(html)).toBe(markdown);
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
      [
        'a web link that holds an address with a full-width sign',
        '<a href="https://example.edu/?to=alindqvist\uFF20example.edu">Avery Lindqvist</a>',
      ],
    ])('keeps only the text of %s', (_case, html) => {
      expect(convert(html)).toBe('Avery Lindqvist');
    });

    it('masks the text of a mailto link', () => {
      expect(convert('<a href="mailto:alindqvist@example.edu">alindqvist@example.edu</a>')).toBe(
        EMAIL,
      );
    });

    it('masks the description of an image and drops an image whose address holds a detail', () => {
      expect(convert('<img src="/reef.jpg" alt="By alindqvist@example.edu">')).toBe(
        `![By ${EMAIL}](<https://www.nsf.gov/reef.jpg>)`,
      );
      expect(convert('<p>A<img src="/alindqvist@example.edu.jpg"></p>')).toBe('A');
    });

    it.each([
      ['no-break spaces', '<p>Call 206&nbsp;555&nbsp;0100 now.</p>'],
      ['a no-break space after the area code', '<p>Call (206)&nbsp;555-0100 now.</p>'],
      ['a line break in the source', '<p>Call (206)\n  555-0100 now.</p>'],
      ['an international number', '<p>Call +44&nbsp;20&nbsp;7946&nbsp;0958 now.</p>'],
    ])('masks a phone number with %s', (_case, html) => {
      expect(convert(html)).toBe(`Call ${PHONE} now.`);
    });

    it.each([
      ['a soft hyphen', '<p>alindqvist@exam&shy;ple.edu</p>'],
      ['a zero-width space', '<p>alindqvist@exam&#8203;ple.edu</p>'],
    ])('masks an address with %s inside', (_case, html) => {
      expect(convert(html)).toBe(EMAIL);
    });
  });
});
