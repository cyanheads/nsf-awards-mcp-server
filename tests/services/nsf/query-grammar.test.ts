/**
 * @fileoverview Tests for the rewrite of a Boolean query into NSF's own search syntax.
 * @module tests/services/nsf/query-grammar.test
 */

import { describe, expect, it } from 'vitest';
import { rewriteQuery } from '@/services/nsf/query-grammar.js';

function sent(query: string): string {
  const result = rewriteQuery(query);
  if (!result.ok) throw new Error(`Refused: ${result.message}`);
  return result.sent;
}

function refusal(query: string) {
  const result = rewriteQuery(query);
  if (result.ok) throw new Error(`Sent: ${result.sent}`);
  return result;
}

/** `count` different words of at least `length` characters. */
function words(count: number, length = 1): string[] {
  return Array.from({ length: count }, (_, index) => `w${index}`.padEnd(length, 'x'));
}

describe('rewriteQuery', () => {
  it.each([
    'permafrost AND ...',
    'trees and §',
    'climate AnD +',
    '(permafrost OR ice) AND ""',
    'ice and ... AND , OR snow',
    '((ice OR snow aNd ™)) ocean',
    'climate NOT AND ocean',
    'climate NOT and',
    'climate NOT NOT ＡｎＤ ocean',
    'climate AND NOT AnD (ice OR snow)',
  ])('refuses a missing operand within its own branch in %s', (query) => {
    expect(refusal(query).message).toContain('missing a word');
  });

  it.each([
    ['permafrost AND AND microbial', 'permafrost AND microbial'],
    ['coral and and reef', 'coral AND reef'],
    ['permafrost AND ... microbial', 'permafrost AND microbial'],
    ['Research AND : ocean', 'Research AND ocean'],
    ['ocean AND – policy', 'ocean AND policy'],
    ['ice AND , snow', 'ice AND snow'],
    ['permafrost AND NOT microbial', 'permafrost NOT microbial'],
    ['climate NOT "and"', 'climate NOT "and"'],
    ['climate NOT or', 'climate NOT or'],
    ['climate AND ½', 'climate'],
    ['ice AnD ... (snow OR hail)?', 'ice AND snow OR ice AND hail'],
    ['ice AND ... self-assembly?', 'ice AND "self-assembly"'],
  ])('keeps the operand in %s', (query, expected) => {
    expect(sent(query)).toBe(expected);
  });

  it.each([
    ['coral reef bleaching', 'coral AND reef AND bleaching'],
    [
      '("machine learning" OR "deep learning") climate',
      '"machine learning" AND climate OR "deep learning" AND climate',
    ],
    ['quantum NOT computing sensing', 'quantum AND sensing NOT computing'],
    ['(climate OR ocean) NOT policy', 'climate OR ocean NOT policy'],
    ['machine-learning', '"machine-learning"'],
  ])('writes %s as %s', (query, expected) => {
    expect(sent(query)).toBe(expected);
  });

  describe('words', () => {
    it.each([
      ['a word', 'coral', 'coral'],
      ['wildcards in a word', 'climat* ?cean', 'climat* AND ?cean'],
      ['letters outside ASCII', 'Ωmega йод', 'Ωmega AND йод'],
      ['a slash', 'AI/ML', '"AI/ML"'],
      ['an apostrophe beside a digit', "5'-UTR", '"5\'-UTR"'],
      ['a plus sign', 'C++ compilers', '"C++" AND compilers'],
      ['curly quotes', '“deep learning” ice', '"deep learning" AND ice'],
      ['a token without a letter or digit', 'R & D policy', 'R AND D AND policy'],
      ['an empty phrase', 'coral ""', 'coral'],
      ['line breaks and tabs', 'coral\n\treef', 'coral AND reef'],
      ['an operator inside a phrase', '"search AND rescue"', '"search AND rescue"'],
    ])('handles %s', (_case, query, expected) => {
      expect(sent(query)).toBe(expected);
    });
  });

  describe('characters', () => {
    it.each([
      ['a subscript', 'CO₂', 'CO2'],
      ['subscripts in and at the end of a word', 'H₂O₂', 'H2O2'],
      ['several small digits together', 'C₆₀', 'C60'],
      ['small digits before a letter', '²³⁸U', '238U'],
      ['a small digit and a small sign', 'Ca²⁺', '"Ca2⁺"'],
      ['a small digit after a small sign', '10⁻⁶ cm⁻¹', '"10⁻6" AND "cm⁻1"'],
      ['a small digit in a phrase', '"CO₂ capture"', '"CO2 capture"'],
      ['a small digit before a wildcard', 'CO₂*', 'CO2*'],
      ['full-width letters', 'ＤＮＡ', 'DNA'],
      ['letters of a mathematical font', '𝐃𝐍𝐀 𝟏𝟎', 'DNA AND 10'],
      ['a Roman numeral of one character', 'type Ⅳ', 'type AND IV'],
      ['a trademark sign', 'Java™', 'Java'],
      ['a trademark sign before a wildcard', 'Java™*', 'Java*'],
      ['the other two signs in a phrase', '"Teflon® coating©"', '"Teflon coating"'],
      ['a sign on its own', 'Java ™ coffee', 'Java AND coffee'],
      ['a sign before a hyphen', 'Teflon ®-based', 'Teflon AND "-based"'],
      ['a sign before a lone wildcard', 'Teflon ™*', 'Teflon'],
      ['a fraction on its own', '½ inch', 'inch'],
      ['a fraction in quotes', '"½" inch', 'inch'],
      ['a full-width operator', 'coral ＯＲ kelp', 'coral OR kelp'],
      ['a group', '(CO₂ OR methane) soil', 'CO2 AND soil OR methane AND soil'],
      ['a word to leave out', 'climate NOT CO₂', 'climate NOT CO2'],
      ['full-width digits before a small one', '１０⁶ cells', '10⁶ AND cells'],
      ['every form together', '"CO₂™ ＤＮＡ" OR 10⁶', '"CO2 DNA" OR 10⁶'],
    ])('rewrites %s', (_case, query, expected) => {
      expect(sent(query)).toBe(expected);
    });

    it.each([
      ['a small digit after a number', '10⁶ cells', '10⁶ AND cells'],
      ['a fraction after a number', '1½ inch', '1½ AND inch'],
      // It finds nothing there, and takes nothing away.
      ['a fraction beside OR', 'climate OR ½', 'climate OR ½'],
      ['a fraction in a group', '(climate OR "½") policy', 'climate AND policy OR "½" AND policy'],
      ['a fraction after NOT', 'climate NOT ½', 'climate NOT ½'],
      ['an ellipsis', 'coral… reef', '"coral…" AND reef'],
      ['a no-break hyphen', 'machine\u2011learning', '"machine\u2011learning"'],
      ['full-width quotes', '＂deep learning＂', '"＂deep" AND "learning＂"'],
      [
        'full-width parentheses',
        '（climate OR ocean） policy',
        '"（climate" OR "ocean）" AND policy',
      ],
      ['a full-width parenthesis in a word', 'climate（change', '"climate（change"'],
      ['a digit in parentheses of one character', 'step⑴', 'step⑴'],
      ['letters of another script', '한국 정책', '한국 AND 정책'],
    ])('keeps %s', (_case, query, expected) => {
      expect(sent(query)).toBe(expected);
    });

    it.each(['½', '¼ ¾', '¼ OR ¾', '(½)', '"½"', '™', '⑴'])(
      'finds nothing to search in %s',
      (query) => {
        expect(refusal(query).message).toMatch(/^query is missing a word to search\./);
      },
    );

    it('quotes the words of a misplaced NOT as they were typed', () => {
      const { literals, message } = refusal('CO₂ OR Ca²⁺ OR "Java™ code" NOT H₂O');
      expect(literals).toEqual(['(CO₂ OR "Ca²⁺" OR "Java™ code") NOT H₂O']);
      expect(message).toContain('NOT H₂O applies only to "Java™ code" here.');
      expect(sent(literals[0] ?? '')).toBe('CO2 OR "Ca2⁺" OR "Java code" NOT H2O');
    });

    it('measures the query as sent, which a rewritten letter can make longer', () => {
      const given = `${'a'.repeat(1_497)}ﬃ`;
      expect(sent(given)).toBe(`${'a'.repeat(1_497)}ffi`);
      expect(refusal(`a${given}`).message).toMatch(/1,500 characters once written out for NSF/);
    });

    const FULL_SIZE =
      'NSF drops small digits, so this search wrote them full size, as CO2 for CO₂. An award whose own text has CO₂ is indexed as CO and can be missing here.';
    const FULL_SIZE_LEFT_OUT =
      'NSF drops small digits, so this search wrote them full size, as CO2 for CO₂. An award whose own text has CO₂ is indexed as CO and can still be found here.';
    const AFTER_A_NUMBER =
      'NSF drops a small digit that follows a number, so 10⁶ is searched as 10.';
    it.each([
      ['CO₂', [FULL_SIZE]],
      ['climate OR "CO₂ capture"', [FULL_SIZE]],
      ['CO₂ NOT H₂O', [FULL_SIZE]],
      ['climate NOT CO₂', [FULL_SIZE_LEFT_OUT]],
      ['10⁶ cells', [AFTER_A_NUMBER]],
      ['climate NOT 10⁶', [AFTER_A_NUMBER]],
      ['CO₂ 10⁶', [FULL_SIZE, AFTER_A_NUMBER]],
      ['１０⁶', [AFTER_A_NUMBER]],
      ['CO2', []],
      ['ＤＮＡ', []],
      ['１０', []],
      ['Java™', []],
      ['½ inch', []],
      ['1½ inch', []],
    ])('has for %s the notices %j', (query, notices) => {
      expect(rewriteQuery(query)).toMatchObject({ notices, ok: true });
    });
  });

  describe('spellings', () => {
    it.each([
      ['an accent', 'café', 'café OR cafe'],
      ['a German accent', 'Schrödinger', 'Schrödinger OR Schrodinger OR Schroedinger'],
      [
        'an accent in a phrase',
        '"Schrödinger equation"',
        '"Schrödinger equation" OR "Schrodinger equation" OR "Schroedinger equation"',
      ],
      ['an accent before a wildcard', 'Schröd*', 'Schröd* OR Schrod* OR Schroed*'],
      ['two accents in a phrase', '"Erdős Rényi"', '"Erdős Rényi" OR "Erdos Renyi"'],
      [
        'two words with accents',
        'Müller café',
        'Müller AND café OR Muller AND café OR Müller AND cafe OR Muller AND cafe OR Mueller AND café OR Mueller AND cafe',
      ],
      ['a letter that is no accent', 'Łojasiewicz', 'Łojasiewicz OR Lojasiewicz'],
      [
        'letters that stand for two',
        'Straße Ærø',
        'Straße AND Ærø OR Strasse AND Ærø OR Straße AND Aero OR Strasse AND Aero',
      ],
      ['an accent of its own', 'Schro\u0308dinger', 'Schrödinger OR Schrodinger OR Schroedinger'],
      ['a typed apostrophe', "Alzheimer's", '"Alzheimer\'s" OR "Alzheimer’s" OR "Alzheimer s"'],
      ['a curly apostrophe', 'Alzheimer’s', '"Alzheimer’s" OR "Alzheimer\'s" OR "Alzheimer s"'],
      [
        'an apostrophe in a phrase',
        '"Alzheimer’s disease"',
        '"Alzheimer’s disease" OR "Alzheimer\'s disease" OR "Alzheimer s disease"',
      ],
      [
        'an apostrophe and an accent',
        'Poincaré’s',
        '"Poincaré’s" OR "Poincare\'s" OR "Poincaré\'s" OR "Poincare’s" OR "Poincare s" OR "Poincaré s"',
      ],
      [
        'an apostrophe that is a letter',
        'Hawaiʻi',
        'Hawaiʻi OR Hawaii OR "Hawai\'i" OR "Hawai’i" OR "Hawai i"',
      ],
      [
        'a Hawaiian name with a straight apostrophe',
        "Hawai'i",
        '"Hawai\'i" OR "Hawaii" OR "Hawai’i" OR "Hawai i"',
      ],
      ['Oʻahu with an ʻokina', 'Oʻahu', 'Oʻahu OR Oahu OR "O\'ahu" OR "O’ahu" OR "O ahu"'],
      ["O'ahu with a straight apostrophe", "O'ahu", '"O\'ahu" OR "Oahu" OR "O’ahu" OR "O ahu"'],
      ['Kauaʻi with an ʻokina', 'Kauaʻi', 'Kauaʻi OR Kauai OR "Kaua\'i" OR "Kaua’i" OR "Kaua i"'],
      ['ʻIolani with a leading ʻokina', 'ʻIolani', 'ʻIolani OR Iolani'],
      ['‘Iolani with a leading curly quote', '‘Iolani', '"‘Iolani" OR "Iolani"'],
      ['Hawaiʻi with a wildcard', 'Hawaiʻi*', 'Hawaiʻi* OR Hawaii*'],
      ['a ligature', 'scientiﬁc', 'scientific OR scientiﬁc'],
      ['a ligature and a small digit', 'eﬃcient-CO₂', '"efficient-CO2" OR "eﬃcient-CO2"'],
      ['a ligature and an accent', 'ﬁancé', 'fiancé OR fiance OR ﬁancé'],
      ['the micro sign', '10 µm', '10 AND µm OR 10 AND μm'],
      ['the Greek letter for it', 'μm', 'μm OR µm'],
      ['an accent beside another word', 'Dirac OR Möbius', 'Dirac OR Möbius OR Mobius OR Moebius'],
      ['one letter in a phrase', '"2 Å"', '"2 Å" OR "2 A"'],
    ])('asks for the others of %s', (_case, query, expected) => {
      expect(sent(query)).toBe(expected);
    });

    it.each(["'", '’', '‘', 'ʼ', 'ʻ', '′', '´', '`', '＇'])(
      'reads %s between two letters as an apostrophe',
      (mark) => {
        const asked = sent(`Alzheimer${mark}s`).split(' OR ');
        for (const spelling of ['"Alzheimer\'s"', '"Alzheimer’s"', '"Alzheimer s"'])
          expect(asked).toContain(spelling);
      },
    );

    it.each([
      ["5'-UTR", '"5\'-UTR"'],
      ['5′UTR', '"5′UTR"'],
      ['‘climate’', '"‘climate’"'],
      ["researchers' code", '"researchers\'" AND code'],
      ['한국', '한국'],
      ['йод', 'йод'],
      ['Έρευνα', 'Έρευνα'],
      // Most awards hold the word a.
      ['5 Å resolution', '5 AND Å AND resolution'],
      ['Å*', 'Å*'],
      // Only a trailing ʻokina/apostrophe between consonants keeps no joined form.
      ['ʻ', 'ʻ'],
      ['ʻʻ', 'ʻʻ'],
    ])('has no other of %s', (query, expected) => {
      expect(rewriteQuery(query)).toMatchObject({ notices: [], sent: expected });
    });

    it.each([
      [
        'both spellings',
        'Schrödinger OR Schrodinger',
        'Schrödinger OR Schrodinger OR Schroedinger',
      ],
      ['both apostrophes', "plan's OR plan’s", '"plan\'s" OR "plan’s" OR "plan s"'],
      ['both in one match', 'café cafe', 'café AND cafe OR cafe'],
      ['a ligature and its letters', 'scientiﬁc OR scientific', 'scientific OR scientiﬁc'],
      ['the letters of a ligature first', 'scientific OR scientiﬁc', 'scientific OR scientiﬁc'],
    ])('asks once for each when the caller wrote %s', (_case, query, expected) => {
      expect(sent(query)).toBe(expected);
    });

    describe('of a word to leave out', () => {
      it.each([
        [
          'are left out too',
          'cancer NOT Schrödinger',
          'cancer NOT Schrödinger NOT Schrodinger NOT Schroedinger',
        ],
        ['are left out once', 'cv NOT résumé NOT resume', 'cv NOT résumé NOT resume'],
        ['stay when asked for', 'resume NOT résumé', 'resume NOT résumé'],
        [
          'stay when asked for in a phrase',
          '"resume writing" NOT résumé',
          '"resume writing" NOT résumé',
        ],
        ['stay when asked for by a wildcard', 'resum* NOT résumé', 'resum* NOT résumé'],
        ['stay when they would match by a wildcard', 'resume NOT résum*', 'resume NOT résum*'],
        ['stay when asked for in capitals', '(RESUME OR cv) NOT résumé', 'RESUME OR cv NOT résumé'],
        [
          'go when only a longer word is asked for',
          'resumes NOT résumé',
          'resumes NOT résumé NOT resume',
        ],
        [
          'go when only a part is asked for',
          'resume NOT "résumé writing"',
          'resume NOT "résumé writing" NOT "resume writing"',
        ],
        ['are not searched', 'résumé NOT resume', 'résumé NOT resume'],
        ['are not searched in another case', 'Hölder NOT holder', 'Hölder OR Hoelder NOT holder'],
        [
          'are not searched in a phrase',
          '"résumé writing" NOT resume',
          '"résumé writing" NOT resume',
        ],
        [
          'leave out the joined Hawaiian spelling too',
          'coral NOT Hawaiʻi',
          'coral NOT Hawaiʻi NOT Hawaii NOT "Hawai\'i" NOT "Hawai’i" NOT "Hawai i"',
        ],
        [
          'keep Hawaii when the query asks for it',
          'Hawaii NOT Hawaiʻi',
          'Hawaii NOT Hawaiʻi NOT "Hawai\'i" NOT "Hawai’i" NOT "Hawai i"',
        ],
        [
          'do not search Hawaii when the query leaves it out',
          'Hawaiʻi NOT Hawaii',
          'Hawaiʻi OR "Hawai\'i" OR "Hawai’i" OR "Hawai i" NOT Hawaii',
        ],
      ])('%s: %s', (_case, query, expected) => {
        expect(sent(query)).toBe(expected);
      });
    });

    it('are left to the suggestion of a refusal, which keeps the words as typed', () => {
      const { literals } = refusal('Schrödinger OR Dirac NOT Möbius');
      expect(literals).toEqual(['(Schrödinger OR Dirac) NOT Möbius']);
    });

    describe('without room for all', () => {
      const NO_ROOM = 'There was no room to ask NSF for every spelling.';

      it('take plain letters for every word first, and name the rest', () => {
        const result = rewriteQuery('naïve café résumé rôle élan fiancé');
        expect(result).toMatchObject({
          notices: [`${NO_ROOM} Not searched: elan, fiance.`],
          ok: true,
        });
        const asked = sent('naïve café résumé rôle élan fiancé').split(' OR ');
        expect(asked).toHaveLength(16);
        expect(asked[0]).toBe('naïve AND café AND résumé AND rôle AND élan AND fiancé');
        expect(asked).toContain('naive AND cafe AND resume AND role AND élan AND fiancé');
      });

      it('take plain letters before German ones', () => {
        const result = rewriteQuery('Müller Schrödinger Möbius Hölder');
        expect(result).toMatchObject({
          notices: [`${NO_ROOM} Not searched: Schroedinger, Moebius, Hoelder.`],
        });
      });

      it('leave a query of 32 alternatives as it was typed', () => {
        const typed = words(32).map((word) => `é${word}`);
        const result = rewriteQuery(typed.join(' OR '));
        expect(result).toMatchObject({
          notices: [
            `${NO_ROOM} Not searched: ${typed.map((word) => word.replaceAll('é', 'e')).join(', ')}.`,
          ],
          ok: true,
          sent: typed.join(' OR '),
        });
      });

      it('fill the last alternative', () => {
        const typed = words(31).join(' OR ');
        expect(rewriteQuery(`${typed} OR café`)).toMatchObject({
          notices: [`${NO_ROOM} Not searched: cafe.`],
        });
        const query = `${words(30).join(' OR ')} OR café`;
        expect(rewriteQuery(query)).toMatchObject({ notices: [], sent: `${query} OR cafe` });
      });

      it('fill the last character', () => {
        const long = 'a'.repeat(1_488);
        const fits = `bé OR ${long}`;
        expect(sent(fits)).toBe(`${fits} OR be`);
        expect(sent(fits)).toHaveLength(1_500);
        expect(rewriteQuery(`${fits}a`)).toMatchObject({
          notices: [`${NO_ROOM} Not searched: be.`],
          sent: `${fits}a`,
        });
      });

      it('say which could not be left out', () => {
        const query = `${'a'.repeat(1_485)} NOT café`;
        expect(rewriteQuery(query)).toMatchObject({
          notices: [`${NO_ROOM} Not left out: cafe.`],
          sent: query,
        });
      });
    });

    it('do not change whether a match needs more than one term', () => {
      expect(rewriteQuery('Alzheimer’s')).toMatchObject({ joinsTerms: false });
      expect(rewriteQuery('café Dirac')).toMatchObject({ joinsTerms: true });
    });

    it('are kept apart from the query as written', () => {
      expect(rewriteQuery('café NOT Möbius')).toMatchObject({ asWritten: 'café NOT Möbius' });
    });
  });

  describe('precedence', () => {
    it.each([
      [
        'AND binds tighter than OR',
        'coral reef OR kelp forest',
        'coral AND reef OR kelp AND forest',
      ],
      ['AND binds tighter on the right', 'coral OR reef AND kelp', 'coral OR reef AND kelp'],
      ['a lower-case and is an operator', 'coral and reef', 'coral AND reef'],
      [
        'a group between words',
        'coral (reef OR atoll) heat',
        'coral AND reef AND heat OR coral AND atoll AND heat',
      ],
      [
        'two groups',
        '(coral OR kelp) (heat OR cold)',
        'coral AND heat OR coral AND cold OR kelp AND heat OR kelp AND cold',
      ],
      ['nested groups', '((coral) OR (kelp (heat)))', 'coral OR kelp AND heat'],
      ['NOT takes one word only', 'NOT policy coral', 'coral NOT policy'],
      ['AND NOT', 'coral AND NOT policy', 'coral NOT policy'],
      ['a repeated word', 'coral coral reef', 'coral AND reef'],
    ])('%s', (_case, query, expected) => {
      expect(sent(query)).toBe(expected);
    });
  });

  describe('NOT over a group', () => {
    it('leaves out each word of an OR group', () => {
      expect(sent('coral NOT (policy OR law)')).toBe('coral NOT policy NOT law');
    });

    it('cancels a double NOT', () => {
      expect(sent('NOT (NOT coral) reef')).toBe('coral AND reef');
    });

    it('turns NOT over an AND of NOTs into alternatives', () => {
      expect(sent('NOT (NOT coral AND NOT kelp)')).toBe('coral OR kelp');
    });

    it('refuses NOT over an AND group, which NSF cannot leave out as a pair', () => {
      expect(refusal('coral NOT (policy law)').ok).toBe(false);
    });
  });

  describe('NOT inside one alternative', () => {
    it('is refused with the query that applies it to every match', () => {
      const { literals, message } = refusal('climate OR ocean NOT policy');
      expect(message).toBe(
        'NOT policy applies only to ocean here. To exclude it from every match, write (climate OR ocean) NOT policy.',
      );
      expect(literals).toEqual(['(climate OR ocean) NOT policy']);
      expect(sent('(climate OR ocean) NOT policy')).toBe('climate OR ocean NOT policy');
    });

    it.each([
      ['coral reef OR kelp NOT policy', 'coral AND reef OR kelp NOT policy'],
      ['coral NOT law OR kelp NOT policy', 'coral OR kelp NOT law NOT policy'],
      ['deep-sea OR "sea ice" NOT policy', '"deep-sea" OR "sea ice" NOT policy'],
      ['coral NOT (policy law)', 'coral NOT policy NOT law'],
    ])('suggests a query NSF can answer for %s', (query, expected) => {
      const [suggestion = ''] = refusal(query).literals;
      expect(sent(suggestion)).toBe(expected);
    });

    it('is accepted when every alternative leaves out the same words', () => {
      expect(sent('coral NOT policy OR kelp NOT policy')).toBe('coral OR kelp NOT policy');
    });
  });

  it.each([
    ['a wildcard in a word that NSF splits', 'zyxnano-*'],
    ['a leading hyphen', 'zyxquantum -zyxcomputing'],
    ['an unbalanced quote', '"zyxopen quote'],
    ['nothing to include', 'NOT zyxpolicy'],
    ['nothing to include in one alternative', 'zyxcoral OR NOT zyxpolicy'],
    ['a parenthesis left open', '(zyxcoral OR zyxkelp'],
    ['a parenthesis never opened', 'zyxcoral) zyxkelp'],
    ['a lone asterisk', '*'],
    ['a lone question mark beside a word', 'zyxcoral ?'],
    ['AND without a left side', 'AND zyxcoral'],
    ['AND without a right side', 'zyxcoral AND'],
    ['OR without a left side', 'OR zyxcoral'],
    ['OR without a right side', 'zyxcoral OR'],
    ['NOT without a word', 'zyxcoral NOT'],
    ['two operators in a row', 'zyxcoral AND OR zyxkelp'],
    ['an empty group', 'zyxcoral ()'],
    ['only punctuation', '-- & !'],
    ['nothing', ''],
  ])('refuses %s, naming the input and quoting nothing', (_case, query) => {
    const { literals, message } = refusal(query);
    expect(message).toMatch(/\bquery\b/);
    expect(message).not.toMatch(/zyx/);
    expect(literals).toEqual([]);
  });

  describe('size', () => {
    it('sends 32 alternatives and refuses 33', () => {
      expect(sent(words(32).join(' OR ')).split(' OR ')).toHaveLength(32);
      expect(refusal(words(33).join(' OR ')).message).toMatch(/\bquery\b.*\b32\b/);
    });

    it('counts the alternatives that groups expand to', () => {
      const groups = (count: number) =>
        words(count)
          .map((word) => `(${word}a OR ${word}b)`)
          .join(' ');
      expect(sent(groups(5)).split(' OR ')).toHaveLength(32);
      expect(refusal(groups(6)).message).toMatch(/\b32\b/);
    });

    it('sends 1,500 characters and refuses 1,501', () => {
      expect(sent('a'.repeat(1_500))).toHaveLength(1_500);
      expect(refusal('a'.repeat(1_501)).message).toMatch(/\bquery\b.*1,500/);
    });

    it('measures the query as sent, which can be longer than the one given', () => {
      const query = words(5, 40)
        .map((word) => `(${word}a OR ${word}b)`)
        .join(' ');
      expect(query.length).toBeLessThan(500);
      expect(refusal(query).message).toMatch(/1,500/);
    });

    it('refuses hundreds of groups at once', () => {
      const query = Array.from({ length: 200 }, () => '(a OR b)').join(' ');
      expect(refusal(query).message).toMatch(/\b(?:32|1,500)\b/);
    });
  });

  describe('lower-case operators', () => {
    it('searches or as a word and says so', () => {
      expect(rewriteQuery('coral or reef')).toMatchObject({
        notices: ['Lower-case "or" was searched as a word; write OR to match either term.'],
        ok: true,
        sent: 'coral AND or AND reef',
      });
    });

    it('searches not as a word and says so', () => {
      expect(rewriteQuery('coral not reef')).toMatchObject({
        notices: [expect.stringMatching(/"not".*\bNOT\b/)],
        ok: true,
        sent: 'coral AND not AND reef',
      });
    });

    it('says both when both are there', () => {
      expect(rewriteQuery('coral or kelp not policy')).toMatchObject({
        notices: [expect.stringContaining('"or"'), expect.stringContaining('"not"')],
      });
    });

    it.each(['coral OR reef', 'coral and reef', '"to be or not to be"', 'oral knots'])(
      'has no notice for %s',
      (query) => {
        expect(rewriteQuery(query)).toMatchObject({ notices: [], ok: true });
      },
    );
  });

  describe('a wildcard inside quotes', () => {
    it.each([
      '"coral reef*"',
      'kelp OR "coral* reef"',
      'kelp NOT "wom?n studies"',
      '“coral reef*”',
    ])('stands for nothing at NSF, so %s says so', (query) => {
      expect(rewriteQuery(query)).toMatchObject({
        notices: [
          'NSF ignores * and ? inside quotes, so "deep learn*" finds only the exact words deep learn. Write a word with a wildcard outside the quotes.',
        ],
        ok: true,
      });
    });

    it.each(['"coral reef" bleach*', '"what is life?"', '"why? a survey"', '"coral reef"'])(
      'is not what %s has',
      (query) => {
        expect(rewriteQuery(query)).toMatchObject({ notices: [], ok: true });
      },
    );
  });

  describe('trailing question mark', () => {
    const ALSO_WITHOUT =
      'NSF reads ? as a one-letter wildcard, so a word ending in ? was also searched without it.';
    const REMOVED = 'NSF reads ? as a one-letter wildcard, so a trailing ? was removed.';

    it.each([
      ['dark matter?', 'dark AND matter? OR dark AND matter', [ALSO_WITHOUT]],
      ['gene?', 'gene? OR gene', [ALSO_WITHOUT]],
      ['café?', 'café? OR café OR cafe OR cafe?', [ALSO_WITHOUT]],
      [
        'Distributed-Computing: What Does it Compute?',
        '"Distributed-Computing:" AND What AND Does AND it AND Compute? OR "Distributed-Computing:" AND What AND Does AND it AND Compute',
        [ALSO_WITHOUT],
      ],
      [
        'What Controls Selenenic Acids? Understanding the Biochemistry of Selenocysteine',
        'What AND Controls AND Selenenic AND Acids? AND Understanding AND the AND Biochemistry AND of AND Selenocysteine OR What AND Controls AND Selenenic AND Acids AND Understanding AND the AND Biochemistry AND of AND Selenocysteine',
        [ALSO_WITHOUT],
      ],
      [
        'Why is there a meridional overturning circulation in the Atlantic Ocean but not in the Pacific?',
        'Why AND is AND there AND a AND meridional AND overturning AND circulation AND in AND the AND Atlantic AND Ocean AND but AND not AND Pacific? OR Why AND is AND there AND a AND meridional AND overturning AND circulation AND in AND the AND Atlantic AND Ocean AND but AND not AND Pacific',
        ['Lower-case "not" was searched as a word; write NOT to leave a term out.', ALSO_WITHOUT],
      ],
      ['Why NOT?', 'Why AND NOT? OR Why AND "NOT"', [ALSO_WITHOUT]],
      [
        'Hawaiʻi?',
        'Hawaiʻi? OR Hawaiʻi OR Hawaii OR "Hawai\'i" OR "Hawai’i" OR "Hawai i" OR Hawaii?',
        [ALSO_WITHOUT],
      ],
      ['Lānaʻi?', expect.stringContaining('Lanai'), [ALSO_WITHOUT]],
      ['self-assembly?', '"self-assembly"', [REMOVED]],
      ['self–assembly?', '"self–assembly"', [REMOVED]],
      ["Alzheimer's?", '"Alzheimer\'s" OR "Alzheimer’s" OR "Alzheimer s"', [REMOVED]],
      ["Hawai'i?", '"Hawai\'i" OR "Hawaii" OR "Hawai’i" OR "Hawai i"', [REMOVED]],
      ['U.S.?', '"U.S."', [REMOVED]],
      ['TGF-β?', '"TGF-β"', [REMOVED]],
      ['"dark matter"?', '"dark matter"', [REMOVED]],
      ['“dark matter”?', '"dark matter"', [REMOVED]],
      ['(dark matter)?', 'dark AND matter', [REMOVED]],
      ['(("dark matter"?))', '"dark matter"', [REMOVED]],
      [
        '"dark matter"? gene?',
        '"dark matter" AND gene? OR "dark matter" AND gene',
        [REMOVED, ALSO_WITHOUT],
      ],
    ])('rewrites %s', (query, expectedSent, notices) => {
      expect(rewriteQuery(query)).toMatchObject({ notices, ok: true, sent: expectedSent });
    });

    it.each([
      ['wom?n', 'wom?n'],
      ['?cean', '?cean'],
      ['"dark matter"?foo', '"dark matter" AND ?foo'],
      ['"hello (world)? there"', '"hello (world)? there"'],
      ['coral NOT matter?', 'coral NOT matter?'],
      ['matter? NOT matter', 'matter? NOT matter'],
    ])('leaves %s unchanged with no trailing-? notice', (query, expectedSent) => {
      expect(rewriteQuery(query)).toMatchObject({ notices: [], ok: true, sent: expectedSent });
    });

    it.each([
      ['wom?n-owned', /punctuation/],
      ['wom?n-owned?', /punctuation/],
      ['nano-*?', /punctuation/],
      ['"dark matter" ?', /on its own/],
      ['(dark matter) ?', /on its own/],
      ['coral ?', /on its own/],
      ['"dark matter"?*', /on its own/],
    ])('still refuses %s', (query, pattern) => {
      expect(refusal(query).message).toMatch(pattern);
    });

    it('drops trailing-? fallback with the no-room notice when budget fills', () => {
      const result = rewriteQuery('naïve café résumé rôle élan matter?');
      expect(result).toMatchObject({
        notices: ['There was no room to ask NSF for every spelling. Not searched: elan, matter.'],
        ok: true,
      });
    });

    it('drops trailing-? fallback at the 32-alternative cap without refusing', () => {
      const query = `${words(31).join(' OR ')} OR matter?`;
      expect(rewriteQuery(query)).toMatchObject({
        notices: ['There was no room to ask NSF for every spelling. Not searched: matter.'],
        ok: true,
        sent: query,
      });
    });
  });

  it.each([
    ['coral reef', true],
    ['coral OR kelp reef', true],
    ['coral OR kelp', false],
    ['"coral reef"', false],
    ['coral NOT policy', false],
  ])('knows whether a match of %s needs more than one term', (query, joinsTerms) => {
    expect(rewriteQuery(query)).toMatchObject({ joinsTerms });
  });
});
