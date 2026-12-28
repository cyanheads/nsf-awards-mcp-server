/**
 * @fileoverview Tests for reading the HTML that NSF passes on as plain text.
 * @module tests/services/nsf/plain-text.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeEntities, plainAbstract, plainTitle } from '@/services/nsf/plain-text.js';
import { growth } from '../../helpers/count-steps.js';

/** `end` after enough text for a title of `length` characters, where NSF may have cut it. */
const upTo = (length: number, end: string) => 'reef '.repeat(60).slice(end.length - length) + end;

describe('plainTitle', () => {
  describe('as NSF sends one', () => {
    it.each([
      ['drought in C <sub>3</sub> grasslands', 'drought in C3 grasslands'],
      ['reserves in <i>Pinus edulis</i>', 'reserves in Pinus edulis'],
      ['alewives ( &lt;i&gt;Alosa pseudoharengus&lt;/i&gt; )', 'alewives (Alosa pseudoharengus)'],
      [
        'decouple &lt;scp&gt;N&lt;sub&gt;2&lt;/sub&gt;&lt;/scp&gt; fixation',
        'decouple N2 fixation',
      ],
      [
        'in Bi <sub>2</sub> Se <sub>3</sub> /MoS <sub>2</sub> 2D Heterostructures',
        'in Bi2Se3/MoS2 2D Heterostructures',
      ],
      ['Formation of CO <sub>2</sub> Hydrates', 'Formation of CO2 Hydrates'],
      ['and N <sub>2</sub> O Sources', 'and N2O Sources'],
      ['Study of <sup>3</sup> He(n,p) <sup>3</sup> H reaction', 'Study of 3He(n,p) 3H reaction'],
      ['Csp <sup>3</sup> -Csp <sup>3</sup> Coupling', 'Csp3-Csp3 Coupling'],
      ['the 1 <sup>1</sup> B <sub>u</sub> and', 'the 1 1Bu and'],
      ['Cosmic Rays <i>E</i>  10 <sup>19.2</sup> eV', 'Cosmic Rays E 10^19.2 eV'],
      ['Structure of Ru <sub>2</sub> <sup>6+</sup> Complexes', 'Structure of Ru2^6+ Complexes'],
      ['Binding to  <sub>2</sub> -Adrenoreceptor', 'Binding to 2-Adrenoreceptor'],
      ['<i>trans</i> - <i>meta</i> -Vinylbenzyl', 'trans-meta-Vinylbenzyl'],
      ['composite <math><mi>d</mi></math> -wave', 'composite d-wave'],
      [
        "of <math><mmultiscripts><mi mathvariant='normal'>Fe</mi><mprescripts/><none/><mn>51</mn></mmultiscripts></math> for",
        'of 51Fe for',
      ],
      [
        "at the <math display='inline'><msup><mn>10</mn><mrow><mo></mo><mn>14</mn></mrow></msup></math> Level",
        'at the 10^14 Level',
      ],
      ['apatite (U&amp;#8211;Th)', 'apatite (U–Th)'],
      ['The evolution of< i> Scaptomyza</i>', 'The evolution of Scaptomyza'],
      ['amplitudes in N&lt;4 SYM', 'amplitudes in N<4 SYM'],
      ['TiO <sub>2</sub> As a catalyst', 'TiO2 As a catalyst'],
    ])('%s', (raw, title) => {
      expect(plainTitle(raw)).toBe(title);
    });
  });

  it.each([
    'Techniques at 0.2<z<1.2',
    'members to the <RHO> Ophiuchi Cluster',
    'p < 0.05',
    'x<y and y>z',
    '<10 nm',
    'a<b>c',
    'z<i>5 and n<p>2',
    'Texas A&M and AT&T',
    'R&D; done',
    '&copy 2020',
    'Decays of $B^+ \\to K^{*0}\\pi^+$ and $\\mathrm{H}_2$ for $x_{i}<y$ & $^{13}$C',
    'a <subset> of <mix>',
  ])('without markup is unchanged: %s', (title) => {
    expect(plainTitle(title)).toBe(title);
  });

  it('loses runs of spaces and nothing else without markup', () => {
    expect(plainTitle('  Heat  tolerance\n in\tcorals ')).toBe('Heat tolerance in corals');
    expect(plainTitle('')).toBe('');
  });

  it.each([
    ['sent as text once more', 'Teaching &amp;lt;canvas&amp;gt;', 'Teaching <canvas>'],
    [
      'and named like a tag',
      'The &amp;lt;sub&amp;gt; element and &amp;amp;',
      'The <sub> element and &',
    ],
    ['not in the list', 'Teaching &lt;canvas&gt;', 'Teaching <canvas>'],
  ])('keeps an element it is about, %s', (_case, raw, title) => {
    expect(plainTitle(raw)).toBe(title);
  });

  describe('a tag', () => {
    it.each([
      ['in capitals', 'in <I>Pinus</I> at x <SUB>i</SUB>', 'in Pinus at xi'],
      ['with attributes', '<span class="a" id=b>Reefs</span>', 'Reefs'],
      ['that closes itself', 'Reefs<br/>and tides <i/>', 'Reefs and tides'],
      ['that closes nothing', 'Reefs</sub> and</mi> tides</none>', 'Reefs and tides'],
      ['that nothing closes', 'Reefs <em>and CO <sub>2', 'Reefs and CO2'],
      ['closed in the wrong order', 'H <sub>2<i></sub>O</i>', 'H2O'],
      ['around a tag', '<b><i>Pinus</i></b> stands', 'Pinus stands'],
      ['around nothing', 'Reefs <i></i> and tides', 'Reefs and tides'],
      ['with more than one space after its bracket', 'for x<  i> y', 'for x< i> y'],
    ])('%s', (_case, raw, title) => {
      expect(plainTitle(raw)).toBe(title);
    });

    it('named by one letter counts when as many close as open', () => {
      expect(plainTitle('a <b>c</b> d')).toBe('a c d');
      expect(plainTitle('a<b>c, <i>Pinus</i>')).toBe('a<b>c, Pinus');
      expect(plainTitle('a<b>c</b> and d<b>e')).toBe('a<b>c</b> and d<b>e');
    });
  });

  describe('a space beside a tag', () => {
    it.each([
      ['stays between words', 'the <i>Pinus</i> stands', 'the Pinus stands'],
      ['goes after an opening bracket', '[ <i>Pinus</i> ]', '[Pinus]'],
      [
        'goes before closing punctuation',
        '<i>Pinus</i> , <i>Abies</i> : <i>x</i> ?',
        'Pinus, Abies: x?',
      ],
      ['goes after a hyphen that ends a word', 'non- <i>Pinus</i>', 'non-Pinus'],
      ['goes before a hyphen that a word follows', '<i>Pinus</i> -like', 'Pinus-like'],
      ['goes before a dash that a word follows', '<i>U</i> –Th', 'U–Th'],
      ['stays around a dash between words', '<i>Pinus</i> – a review', 'Pinus – a review'],
      ['goes around a slash alone', '<i>Pinus</i> / <i>Abies</i>', 'Pinus/Abies'],
      ['stays before a hyphen alone and a word', '<i>cis</i> - and', 'cis - and'],
    ])('%s', (_case, raw, title) => {
      expect(plainTitle(raw)).toBe(title);
    });
  });

  describe('a script', () => {
    it.each([
      ['starts the title', '<sup>13</sup> C shifts', '13C shifts'],
      ['starts a word after a comma', 'N, <sub>x</sub> yz', 'N, xyz'],
      ['starts a word after a hyphen', 'Two-bond- <sup>13</sup> C', 'Two-bond-13C'],
      ['is a mass number', 'with <sup>18</sup> O and', 'with 18O and'],
      ['is a mass number after a formula', 'H <sub>2</sub> <sup>18</sup> O loss', 'H2 18O loss'],
      [
        'is a mass number that nothing sets apart',
        'H<sub>2</sub><sup>18</sup>O loss',
        'H2^18O loss',
      ],
      ['is no mass number before a word', 'fig <sup>3</sup> Heat', 'fig3 Heat'],
      ['is no mass number after ten', 'over 10 <sup>9</sup> K', 'over 10^9 K'],
      ['is no mass number after an orbital', 'an f <sup>3</sup> U ion', 'an f3 U ion'],
      ['is no mass number with four digits', 'at x <sup>1234</sup> H atoms', 'at x1234 H atoms'],
      ['is a charge', 'Li <sup>+</sup> /H <sup>+</sup> exchange', 'Li+/H+ exchange'],
      ['is a mark on a name', 'Zheng Y<sup>&</sup>, Quinn AH<sup>&</sup>', 'Zheng Y&, Quinn AH&'],
      ['is before OH', 'Mg <sub>3</sub> OH films', 'Mg3OH films'],
      ['is before a word with O', 'N <sub>2</sub> Over corals', 'N2 Over corals'],
      ['is before symbols and a script', 'Fe <sub>2</sub> SiO <sub>4</sub>', 'Fe2SiO4'],
      ['is before symbols at the end', 'Zn <sub>4</sub> SbTe', 'Zn4SbTe'],
      ['is before symbols in brackets', '(Fe <sub>3</sub> C) at', '(Fe3C) at'],
      ['is before a symbol and a word', 'Fe <sub>3</sub> C to', 'Fe3 C to'],
    ])('%s', (_case, raw, title) => {
      expect(plainTitle(raw)).toBe(title);
    });
  });

  describe('a power', () => {
    it.each([
      ['with a sign', '10 <sup>-14</sup> s', '10^-14 s'],
      [
        'with a sign in an element of its own',
        '<msup><mn>10</mn><mrow><mo>−</mo><mn>14</mn></mrow></msup>',
        '10^−14',
      ],
      ['with a letter', '2 <sup>n+1</sup> states', '2^n+1 states'],
      ['inside another tag', '10 <sup><i>19</i></sup> eV', '10^19 eV'],
      ['beside a subscript', '<msubsup><mi>A</mi><mn>2</mn><mn>3</mn></msubsup>', 'A2^3'],
      [
        'after the base of a nuclide',
        '<mmultiscripts><mi>Fe</mi><mn>2</mn><mn>3</mn><mprescripts/><mn>26</mn><mn>56</mn></mmultiscripts>',
        '26^56Fe2^3',
      ],
      ['without a digit', 'the 5 <sup>th</sup> reef', 'the 5th reef'],
      ['after a letter', 'over m <sup>2</sup> plots', 'over m2 plots'],
      ['below the line', '10 <sub>19</sub> eV', '1019 eV'],
    ])('%s', (_case, raw, title) => {
      expect(plainTitle(raw)).toBe(title);
    });
  });

  describe('MathML', () => {
    it.each([
      ['is joined without spaces', '<math><mi>T</mi><mo>=</mo><mn>3</mn></math>', 'T=3'],
      [
        'may be laid out in lines',
        '<math>\n <msup>\n  <mn>10</mn>\n  <mn>14</mn>\n </msup>\n</math> Hz',
        '10^14 Hz',
      ],
      ['has a space for mspace', '<math><mn>5</mn><mspace width="4pt"/><mi>K</mi></math>', '5 K'],
      ['keeps a space it holds as text', '<math><mn>5</mn><mtext> K</mtext></math>', '5 K'],
      [
        'puts a term and its parity around the letter',
        '<mmultiscripts><mi>P</mi><mrow><mn>1</mn><mo>/</mo><mn>2</mn></mrow><none/><mprescripts/><none/><mn>2</mn></mmultiscripts>',
        '2P1/2',
      ],
      [
        'puts a nuclide in a script of another',
        '<mmultiscripts><mi>A</mi><mprescripts/><none/><mrow><mmultiscripts><mi>B</mi><mprescripts/><none/><mn>7</mn></mmultiscripts></mrow></mmultiscripts>',
        '7BA',
      ],
      [
        'reads on from the base, not from what went before it',
        '<math><mmultiscripts><mi>Li</mi><mprescripts/><none/><mn>7</mn></mmultiscripts></math> <sup>+</sup>',
        '7Li+',
      ],
      ['has no mfrac, which stays', '<mfrac><mn>1</mn><mn>2</mn></mfrac>', '<mfrac>12</mfrac>'],
    ])('%s', (_case, raw, title) => {
      expect(plainTitle(raw)).toBe(title);
    });
  });

  describe('at the length NSF cuts', () => {
    it.each([
      [
        'a closing tag',
        '<math><mmultiscripts><mi>Fe</mi><mprescripts/><none/><mn>51</mn></mmul',
        '51Fe',
      ],
      ['a tag with attributes', 'Reefs of <math><mi mathvar', 'Reefs of'],
      ['a bracket', 'a (C <sub>2</sub> NAP <', 'a (C2NAP'],
      ['the only tag', 'corals in C <su', 'corals in C'],
      ['an element', 'corals in <i>Pinus edu', 'corals in Pinus edu'],
      ['an escaped tag', 'corals in &lt;i&gt;Pinus&lt;/', 'corals in Pinus'],
    ])('drops %s it ends inside of and says that more is missing', (_case, end, shown) => {
      const title = plainTitle(upTo(255, end));
      expect(title.endsWith(`${shown}…`)).toBe(true);
      expect(title).not.toContain('<');
    });

    it.each([
      ['no markup', 'corals', 'reef corals'],
      ['a tag that is closed', 'in <i>Pinus</i>', 'in Pinus'],
      ['a tag that closes itself', '<math><mrow/><mi>K</mi></math>', 'reef K'],
      ['a comparison', 'where x<y', 'where x<y'],
      ['a comparison with a letter that is also a tag', 'for a<b and n=3', 'for a<b and n=3'],
    ])('has no mark with %s', (_case, end, shown) => {
      expect(plainTitle(upTo(255, end)).endsWith(shown)).toBe(true);
    });

    it('is unchanged without markup', () => {
      const title = upTo(255, 'corals');
      expect(plainTitle(title)).toBe(title);
    });

    it('begins at 250 characters', () => {
      expect(plainTitle(upTo(250, 'in <i>Pinus'))).toMatch(/in Pinus…$/);
      expect(plainTitle(upTo(249, 'in <i>Pinus'))).toMatch(/in <i>Pinus$/);
      expect(plainTitle(upTo(249, 'corals <su'))).toMatch(/corals <su$/);
    });
  });

  it('loses no letter, digit, or sign, whatever tags stand between them', async () => {
    const words = ['O', 'Fe', '10', '-', '/', '(', ')', ',', 'x<y', '<RHO>', 'A&M', 'of', '^', 's'];
    const names = ['sub', 'sup', 'em', 'math', 'msup', 'mn', 'mrow', 'mmultiscripts', 'msubsup'];
    const tags = names.flatMap((name) => [`<${name}>`, `</${name}>`]);
    const part = fc.constantFrom(
      ...words,
      ...[...tags, '<mprescripts/>', '<none/>', '<mspace/>', '<br>', ' ', '  '].map((text) => ({
        text,
      })),
    );
    /** Everything but the spaces, the marks this adds, and the order, which a prescript changes. */
    const kept = (text: string) => [...text.replace(/[\s^…]/g, '')].sort().join('');
    await fc.assert(
      fc.property(fc.array(part, { maxLength: 60 }), (parts) => {
        const raw = parts.map((each) => (typeof each === 'string' ? each : each.text)).join('');
        const text = parts.filter((each) => typeof each === 'string').join('');
        expect(kept(plainTitle(raw))).toBe(kept(text));
      }),
      { numRuns: 500, seed: 20_261_222 },
    );
  });

  it.each([
    '<',
    '<i ',
    '<i>',
    '<sub>',
    '</sub>',
    '<sup>1',
    'O <sub>2</sub> ',
    '<sup>1</sup><i></i>',
    '<msup>',
    '<mmultiscripts>',
    '<mmultiscripts><mi>a</mi><mprescripts/>',
    '&amp;amp;',
  ])('does twice the work for twice as many %s', async (text) => {
    expect(await growth((size) => plainTitle(text.repeat(size)), 500)).toBeLessThan(2.1);
  });

  it.each(['<', '<sub>', '<mmultiscripts>'])('gets through 100,000 characters of %s', (text) => {
    const long = text.repeat(100_000 / text.length);
    expect(plainTitle(`${long} corals`)).toContain('corals');
  });
});

describe('plainAbstract', () => {
  it.each([
    ['decodes entities', 'High &#948;18O and ef&#64257;cient', 'High δ18O and efﬁcient'],
    ['decodes what was escaped twice', '3 &amp;#177; 1', '3 ± 1'],
    ['reads a line break', 'One<br>two<br />three&lt;BR&gt;four', 'One\ntwo\nthree\nfour'],
    [
      'keeps other tags',
      '<i>One</i> <http://example.com> <brand>',
      '<i>One</i> <http://example.com> <brand>',
    ],
    ['keeps an element it is about', 'the &amp;lt;br&amp;gt; element', 'the <br> element'],
    ['keeps its white space', 'One.\r\n\r\n  Two.', 'One.\r\n\r\n  Two.'],
  ])('%s', (_case, raw, abstract) => {
    expect(plainAbstract(raw)).toBe(abstract);
  });
});

describe('decodeEntities', () => {
  it.each([
    ['a name', 'Estuaries &amp; Coasts', 'Estuaries & Coasts'],
    ['a number', '&#40;08&#41;', '(08)'],
    ['a hexadecimal number', 'jane&#x40;example.edu', 'jane@example.edu'],
    ['an entity escaped once more', 'G3&amp;#58; Genes', 'G3: Genes'],
    ['one that is escaped twice more, but for its last form', '&amp;amp;#58;', '&#58;'],
  ])('reads %s', (_case, raw, text) => {
    expect(decodeEntities(raw)).toBe(text);
  });

  it.each(['A&M', 'AT&T', 'Q&A; B', '&copy 2020', '&#64 x', '&amp', '&;'])('keeps %s', (text) => {
    expect(decodeEntities(text)).toBe(text);
  });
});
