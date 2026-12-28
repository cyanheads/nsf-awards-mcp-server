/**
 * @fileoverview Rewrites a Boolean query into one that means the same under NSF's own rules, or
 * refuses it. NSF reads a space as OR, ignores parentheses, and applies NOT to the whole result.
 * @module services/nsf/query-grammar
 */

import {
  asksFor,
  countSmallDigits,
  isBareWord,
  otherSpellings,
  searchableText,
  stripTrailingQuestions,
  stripTypedTrailingQuestions,
  withoutTrailingQuestion,
} from './spellings.js';

/** A piece of the query as NSF gets it, and as the caller typed it. */
interface Typed {
  text: string;
  typed: string;
}

/** One side of an OR: every `include` term must match and no `exclude` term may. */
interface Alternative {
  exclude: Typed[];
  include: Typed[];
}

/** What NSF can answer: awards that hold every term of any match, and none of those left out. */
interface NsfQuery {
  leftOut: Typed[];
  matches: Typed[][];
}

type Expression =
  | { type: 'term'; term: Typed }
  | { type: 'not'; operand: Expression }
  | { type: 'and' | 'or'; operands: Expression[] };

/** A query as NSF takes it. */
export interface RewrittenQuery {
  /** What is sent for the words the caller chose, without other spellings of them. */
  asWritten: string;
  /** Whether some match needs more than one term, so fewer words could find more. */
  joinsTerms: boolean;
  notices: string[];
  ok: true;
  sent: string;
}

/** The query to send, or why it can't be expressed. */
type QueryRewrite =
  | RewrittenQuery
  | {
      ok: false;
      /** Queries quoted in `message` for the caller to send back. */
      literals: string[];
      message: string;
    };

const MAX_ALTERNATIVES = 32;
/** Most characters of a query, as given and as sent. */
export const MAX_QUERY_LENGTH = 1_500;
const MISSING_TERM =
  'query is missing a word to search. Put a word on each side of AND and OR, after NOT, and inside parentheses.';
const TOO_LONG = `query is longer than ${MAX_QUERY_LENGTH.toLocaleString('en-US')} characters once written out for NSF. Use fewer words or fewer alternatives.`;
const TOO_MANY = `query expands to more than ${MAX_ALTERNATIVES} alternatives. Use fewer OR terms inside parentheses.`;
const UNBALANCED_PARENTHESIS = 'query has a parenthesis without its partner. Close or remove it.';

const LOWER_CASE_OPERATORS = new Map([
  ['or', 'Lower-case "or" was searched as a word; write OR to match either term.'],
  ['not', 'Lower-case "not" was searched as a word; write NOT to leave a term out.'],
]);

/** A wildcard in a phrase. A question mark after its last word is punctuation there. */
const QUOTED_WILDCARD = /^".*(?:\*|\?[\p{L}\p{N}])/u;
const QUOTED_WILDCARD_NOTICE =
  'NSF ignores * and ? inside quotes, so "deep learn*" finds only the exact words deep learn. Write a word with a wildcard outside the quotes.';

const AFTER_A_NUMBER = 'NSF drops a small digit that follows a number, so 10⁶ is searched as 10.';
const TRAILING_QUESTION_FALLBACK_NOTICE =
  'NSF reads ? as a one-letter wildcard, so a word ending in ? was also searched without it.';
const TRAILING_QUESTION_REMOVED_NOTICE =
  'NSF reads ? as a one-letter wildcard, so a trailing ? was removed.';

/** Carries a refusal out of the recursive parser to {@link rewriteQuery}. */
class Refusal extends Error {
  readonly literals: string[];
  constructor(message: string, literals: string[] = []) {
    super(message);
    this.literals = literals;
  }
}

/** Parses `query` with ordinary Boolean meaning and writes the equivalent NSF query. */
export function rewriteQuery(query: string): QueryRewrite {
  try {
    if (query.length > MAX_QUERY_LENGTH) throw new Refusal(TOO_LONG);
    const tokenized = tokenize(query);
    const parsed = parse(tokenized.tokens);
    const alternatives = expand(parsed.expression, false);
    const written = toNsfQuery(alternatives);
    if (written.matches.flat().every(findsNothing)) throw new Refusal(MISSING_TERM);
    const asWritten = emit(written);
    if (asWritten.length > MAX_QUERY_LENGTH) throw new Refusal(TOO_LONG);
    const spelled = addSpellings(written, asWritten);
    const strippedQuestionMark = tokenized.strippedQuestionMark || parsed.strippedQuestionMark;
    return {
      ok: true,
      asWritten,
      joinsTerms: written.matches.some((terms) => terms.length > 1),
      notices: [
        ...[...LOWER_CASE_OPERATORS]
          .filter(([word]) => tokenized.tokens.some(({ text }) => isLowerCaseOperator(text, word)))
          .map(([, notice]) => notice),
        ...(tokenized.tokens.some(({ text }) => QUOTED_WILDCARD.test(text))
          ? [QUOTED_WILDCARD_NOTICE]
          : []),
        ...smallDigitNotices(written),
        ...(strippedQuestionMark ? [TRAILING_QUESTION_REMOVED_NOTICE] : []),
        ...spelled.notices,
      ],
      sent: spelled.sent,
    };
  } catch (error) {
    if (error instanceof Refusal)
      return { ok: false, literals: error.literals, message: error.message };
    throw error;
  }
}

function isLowerCaseOperator(token: string, word: string): boolean {
  return token !== word.toUpperCase() && token.toLowerCase() === word;
}

/** What became of small digits. A term to leave out can't make an award go missing. */
function smallDigitNotices({ leftOut, matches }: NsfQuery): string[] {
  const terms = [...matches.flat(), ...leftOut];
  const isFullSize = ({ text, typed }: Typed) => countSmallDigits(typed) > countSmallDigits(text);
  const outcome = matches.flat().some(isFullSize) ? 'be missing' : 'still be found';
  return [
    ...(terms.some(isFullSize)
      ? [
          `NSF drops small digits, so this search wrote them full size, as CO2 for CO₂. An award whose own text has CO₂ is indexed as CO and can ${outcome} here.`,
        ]
      : []),
    ...(terms.some(({ text }) => countSmallDigits(text) > 0) ? [AFTER_A_NUMBER] : []),
  ];
}

/**
 * Phrases with their quotes, parentheses, and words. Drops trailing `?` directly attached to a
 * closing quote or parenthesis before whitespace is discarded, while leaving spaced `?` as a lone
 * wildcard to be refused.
 */
function tokenize(query: string): { strippedQuestionMark: boolean; tokens: Typed[] } {
  const text = query.replace(/[“”„‟]/g, '"').replace(/[\s\\]+/g, ' ');
  if (text.split('"').length % 2 === 0)
    throw new Refusal('query has a double quote without its partner. Close or remove it.');
  const tokens: Typed[] = [];
  let strippedQuestionMark = false;
  let prevToken = '';
  let prevEnd = -1;
  for (const match of text.matchAll(/"[^"]*"|[()]|[^\s()"]+/g)) {
    const typed = match[0];
    const start = match.index;
    if (
      start === prevEnd &&
      (prevToken === ')' || prevToken.startsWith('"')) &&
      /^\?+$/.test(typed)
    ) {
      strippedQuestionMark = true;
      prevEnd = start + typed.length;
      continue;
    }
    tokens.push({ text: searchableText(typed), typed });
    prevToken = typed;
    prevEnd = start + typed.length;
  }
  return { strippedQuestionMark, tokens };
}

/** Whether a term is only a fraction sign or the like: a number to Unicode, and no term to NSF. */
const findsNothing = ({ text }: Typed) => !/[\p{L}\p{Nd}\p{Nl}]/u.test(text);

/** The term to send for one token, or `undefined` for a token with nothing to search. */
function toTerm({ text, typed }: Typed): { strippedQuestionMark: boolean; term?: Typed } {
  if (/^[*?]+$/.test(typed))
    throw new Refusal(
      'query has a wildcard on its own. Attach * or ? to a word, as in climat*, or remove it.',
    );
  if (!/[\p{L}\p{N}]/u.test(text)) return { strippedQuestionMark: false };
  if (text.startsWith('"') || isBareWord(text))
    return { strippedQuestionMark: false, term: { text, typed } };
  if (typed.startsWith('-'))
    throw new Refusal('query has a word that starts with a hyphen. To leave a word out, use NOT.');
  const strippedQuestionMark = text.endsWith('?');
  const cleanText = strippedQuestionMark ? stripTrailingQuestions(text) : text;
  const cleanTyped = strippedQuestionMark ? stripTypedTrailingQuestions(typed) : typed;
  if (/[*?]/.test(cleanText))
    throw new Refusal(
      'query has a wildcard in a word that also holds punctuation, which NSF splits apart. Use * and ? only in a word of letters and digits.',
    );
  return {
    strippedQuestionMark,
    term: { text: `"${cleanText}"`, typed: `"${cleanTyped}"` },
  };
}

/** Recursive descent over `or := and ("OR" and)*`, `and := unary (("AND")? unary)*`. */
function parse(tokens: Typed[]): { expression: Expression; strippedQuestionMark: boolean } {
  let position = 0;
  let strippedQuestionMark = false;
  const next = () => tokens[position]?.text;

  const combine = (type: 'and' | 'or', operands: Expression[]): Expression => {
    const [first] = operands;
    if (!first) throw new Refusal(MISSING_TERM);
    return operands.length === 1 ? first : { type, operands };
  };
  const endsGroup = (token: string | undefined) =>
    token === undefined || token === ')' || token === 'OR';

  const parseOr = (): Expression => {
    const operands = [parseAnd()];
    while (next() === 'OR') {
      position++;
      operands.push(parseAnd());
    }
    return combine('or', operands);
  };

  const parseAnd = (): Expression => {
    const operands: Expression[] = [];
    let needsOperand = false;
    while (!endsGroup(next())) {
      if (next()?.toLowerCase() === 'and') {
        if (operands.length === 0) throw new Refusal(MISSING_TERM);
        position++;
        needsOperand = true;
        continue;
      }
      const operand = parseUnary();
      if (!operand) continue;
      operands.push(operand);
      needsOperand = false;
    }
    if (needsOperand) throw new Refusal(MISSING_TERM);
    // `½ inch` would find nothing, and `climate OR ½` finds climate.
    const findable = operands.filter(
      (operand) => operand.type !== 'term' || !findsNothing(operand.term),
    );
    return combine('and', findable.length > 0 ? findable : operands);
  };

  const parseUnary = (): Expression | undefined => {
    const token = tokens[position++];
    if (token === undefined) return;
    if (token.text === 'NOT') {
      if (next()?.toLowerCase() === 'and') throw new Refusal(MISSING_TERM);
      const operand = endsGroup(next()) ? undefined : parseUnary();
      if (!operand) throw new Refusal(MISSING_TERM);
      return { type: 'not', operand };
    }
    if (token.text === '(') {
      const group = parseOr();
      if (tokens[position++]?.text !== ')') throw new Refusal(UNBALANCED_PARENTHESIS);
      return group;
    }
    const converted = toTerm(token);
    if (converted.strippedQuestionMark) strippedQuestionMark = true;
    return converted.term === undefined ? undefined : { type: 'term', term: converted.term };
  };

  const expression = parseOr();
  if (position < tokens.length) throw new Refusal(UNBALANCED_PARENTHESIS);
  return { expression, strippedQuestionMark };
}

/** Disjunctive normal form, pushing NOT down to the terms. */
function expand(expression: Expression, negated: boolean): Alternative[] {
  switch (expression.type) {
    case 'term':
      return [
        negated
          ? { exclude: [expression.term], include: [] }
          : { exclude: [], include: [expression.term] },
      ];
    case 'not':
      return expand(expression.operand, !negated);
    case 'and':
    case 'or': {
      const parts = expression.operands.map((operand) => expand(operand, negated));
      const alternatives =
        (expression.type === 'or') !== negated ? parts.flat() : parts.reduce(product);
      return limited(alternatives);
    }
  }
}

function product(left: Alternative[], right: Alternative[]): Alternative[] {
  return limited(
    left.flatMap((a) =>
      right.map((b) => ({
        exclude: uniqueTerms([...a.exclude, ...b.exclude]),
        include: uniqueTerms([...a.include, ...b.include]),
      })),
    ),
  );
}

function limited(alternatives: Alternative[]): Alternative[] {
  if (alternatives.length > MAX_ALTERNATIVES) throw new Refusal(TOO_MANY);
  return alternatives;
}

/** NSF can exclude a term only from the whole result, so every alternative must exclude the same. */
function toNsfQuery(alternatives: Alternative[]): NsfQuery {
  if (alternatives.some(({ include }) => include.length === 0))
    throw new Refusal(
      'query says only what to leave out, on its own or on one side of OR. Add a word to find there, as in climate NOT policy.',
    );
  const excluded = uniqueTerms(alternatives.flatMap(({ exclude }) => exclude));
  const leavesOut = ({ exclude }: Alternative, term: Typed) =>
    exclude.some(({ text }) => text === term.text);
  const misplaced = excluded.find((term) => alternatives.some((a) => !leavesOut(a, term)));
  if (misplaced === undefined)
    return { leftOut: excluded, matches: alternatives.map(({ include }) => include) };
  const anyOf = (some: Alternative[]) =>
    unique(some.map(({ include }) => include.map(({ typed }) => typed).join(' '))).join(' OR ');
  const scope = anyOf(alternatives.filter((a) => leavesOut(a, misplaced)));
  const words = excluded.map(({ typed }) => typed);
  const suggestion = `(${anyOf(alternatives)}) ${words.map((word) => `NOT ${word}`).join(' ')}`;
  const problem =
    scope === anyOf(alternatives)
      ? `NSF cannot leave out only the awards that hold ${words.join(' and ')} together. To leave out awards with any of them, write`
      : `NOT ${misplaced.typed} applies only to ${scope} here. To exclude ${words.length === 1 ? 'it' : 'every NOT term'} from every match, write`;
  throw new Refusal(`${problem} ${suggestion}.`, [suggestion]);
}

/**
 * Asks for other spellings of every term while the query stays in its limits, the likeliest of each
 * term first. A spelling that the query leaves out is not searched, and one that it asks for is not
 * left out, so `resume NOT résumé` still finds awards.
 */
function addSpellings(written: NsfQuery, asWritten: string): { notices: string[]; sent: string } {
  const { leftOut } = written;
  const searched = uniqueTerms(written.matches.flat());
  const notSearched: string[] = [];
  const notLeftOut: string[] = [];
  const steps: {
    fromTrailingQuestion?: ReadonlySet<string>;
    missed: string[];
    others: string[];
    respell: (query: NsfQuery, text: string) => NsfQuery;
  }[] = [
    ...leftOut.map((term) => ({
      missed: notLeftOut,
      others: otherSpellings(term.text, term.typed).filter(
        (other) => !searched.some(({ text }) => asksFor(text, other)),
      ),
      respell: (query: NsfQuery, text: string) => ({
        ...query,
        leftOut: uniqueTerms([...query.leftOut, { ...term, text }]),
      }),
    })),
    ...searched.map((term) => {
      const allowed = (other: string) => !leftOut.some(({ text }) => asksFor(other, text));
      const fallbacks = withoutTrailingQuestion(term.text, term.typed).filter(allowed);
      const regular = otherSpellings(term.text, term.typed).filter(allowed);
      return {
        fromTrailingQuestion: fallbacks.length > 0 ? new Set(fallbacks) : undefined,
        missed: notSearched,
        others: unique([...fallbacks, ...regular]),
        respell: (query: NsfQuery, text: string) => ({
          ...query,
          matches: uniqueMatches([...query.matches, ...respelled(query.matches, term, text)]),
        }),
      };
    }),
  ];

  let query = written;
  let sent = asWritten;
  let addedTrailingQuestionFallback = false;
  const most = Math.max(0, ...steps.map(({ others }) => others.length));
  for (let rank = 0; rank < most; rank++)
    for (const { fromTrailingQuestion, missed, others, respell } of steps) {
      const other = others[rank];
      if (other === undefined) continue;
      const longer = respell(query, other);
      const nextSent = emit(longer);
      if (longer.matches.length <= MAX_ALTERNATIVES && nextSent.length <= MAX_QUERY_LENGTH) {
        if (fromTrailingQuestion?.has(other) && nextSent !== sent)
          addedTrailingQuestionFallback = true;
        query = longer;
        sent = nextSent;
      } else missed.push(other);
    }

  const missing = [
    notSearched.length > 0 && `Not searched: ${notSearched.join(', ')}.`,
    notLeftOut.length > 0 && `Not left out: ${notLeftOut.join(', ')}.`,
  ].filter(Boolean);
  return {
    notices: [
      ...(addedTrailingQuestionFallback ? [TRAILING_QUESTION_FALLBACK_NOTICE] : []),
      ...(missing.length > 0
        ? [`There was no room to ask NSF for every spelling. ${missing.join(' ')}`]
        : []),
    ],
    sent,
  };
}

/** The matches that need `term`, with it spelled as `text`. */
function respelled(matches: Typed[][], term: Typed, text: string): Typed[][] {
  return matches
    .filter((terms) => terms.some((each) => each.text === term.text))
    .map((terms) =>
      uniqueTerms(terms.map((each) => (each.text === term.text ? { ...term, text } : each))),
    );
}

function emit({ leftOut, matches }: NsfQuery): string {
  const excluded = leftOut.map(({ text }) => ` NOT ${text}`);
  return uniqueMatches(matches).map(allOf).join(' OR ') + excluded.join('');
}

const allOf = (terms: Typed[]) => terms.map(({ text }) => text).join(' AND ');

function uniqueMatches(matches: Typed[][]): Typed[][] {
  return [...new Map(matches.map((terms) => [allOf(terms), terms])).values()];
}

/** One term for each text. Of two, the one typed in other characters has more spellings to give. */
function uniqueTerms(terms: Typed[]): Typed[] {
  const byText = new Map<string, Typed>();
  for (const term of terms)
    if (!byText.has(term.text) || term.typed !== term.text) byText.set(term.text, term);
  return [...byText.values()];
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
