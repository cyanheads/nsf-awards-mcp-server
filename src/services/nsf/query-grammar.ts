/**
 * @fileoverview Rewrites a Boolean query into one that means the same under NSF's own rules, or
 * refuses it. NSF reads a space as OR, ignores parentheses, and applies NOT to the whole result.
 * @module services/nsf/query-grammar
 */

/** One side of an OR: every `include` term must match and no `exclude` term may. */
interface Alternative {
  exclude: string[];
  include: string[];
}

type Expression =
  | { type: 'term'; term: string }
  | { type: 'not'; operand: Expression }
  | { type: 'and' | 'or'; operands: Expression[] };

/** The query to send, or why it can't be expressed. */
export type QueryRewrite =
  | {
      ok: true;
      /** Whether some match needs more than one term, so fewer words could find more. */
      joinsTerms: boolean;
      notices: string[];
      sent: string;
    }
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
    const tokens = tokenize(query);
    const alternatives = expand(parse(tokens), false);
    checkExclusions(alternatives);
    const sent = emit(alternatives);
    if (sent.length > MAX_QUERY_LENGTH) throw new Refusal(TOO_LONG);
    return {
      ok: true,
      joinsTerms: alternatives.some(({ include }) => include.length > 1),
      notices: [...LOWER_CASE_OPERATORS]
        .filter(([word]) => tokens.some((token) => isLowerCaseOperator(token, word)))
        .map(([, notice]) => notice),
      sent,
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

/** Phrases with their quotes, parentheses, and words. */
function tokenize(query: string): string[] {
  const text = query.replace(/[“”„‟]/g, '"').replace(/[\s\\]+/g, ' ');
  if (text.split('"').length % 2 === 0)
    throw new Refusal('query has a double quote without its partner. Close or remove it.');
  return text.match(/"[^"]*"|[()]|[^\s()"]+/g) ?? [];
}

/** The term to send for one token, or `undefined` for a token with nothing to search. */
function toTerm(token: string): string | undefined {
  if (/^[*?]+$/.test(token))
    throw new Refusal(
      'query has a wildcard on its own. Attach * or ? to a word, as in climat*, or remove it.',
    );
  if (!/[\p{L}\p{N}]/u.test(token)) return;
  if (token.startsWith('"') || /^[\p{L}\p{N}*?]+$/u.test(token)) return token;
  if (token.startsWith('-'))
    throw new Refusal('query has a word that starts with a hyphen. To leave a word out, use NOT.');
  if (/[*?]/.test(token))
    throw new Refusal(
      'query has a wildcard in a word that also holds punctuation, which NSF splits apart. Use * and ? only in a word of letters and digits.',
    );
  return `"${token}"`;
}

/** Recursive descent over `or := and ("OR" and)*`, `and := unary (("AND")? unary)*`. */
function parse(tokens: string[]): Expression {
  let position = 0;

  const combine = (type: 'and' | 'or', operands: Expression[]): Expression => {
    const [first] = operands;
    if (!first) throw new Refusal(MISSING_TERM);
    return operands.length === 1 ? first : { type, operands };
  };
  const endsGroup = (token: string | undefined) =>
    token === undefined || token === ')' || token === 'OR';

  const parseOr = (): Expression => {
    const operands = [parseAnd()];
    while (tokens[position] === 'OR') {
      position++;
      operands.push(parseAnd());
    }
    return combine('or', operands);
  };

  const parseAnd = (): Expression => {
    const operands: Expression[] = [];
    while (!endsGroup(tokens[position])) {
      if (tokens[position]?.toLowerCase() === 'and') {
        position++;
        if (operands.length === 0 || endsGroup(tokens[position])) throw new Refusal(MISSING_TERM);
        continue;
      }
      const operand = parseUnary();
      if (operand) operands.push(operand);
    }
    return combine('and', operands);
  };

  const parseUnary = (): Expression | undefined => {
    const token = tokens[position++];
    if (token === undefined) return;
    if (token === 'NOT') {
      const operand = endsGroup(tokens[position]) ? undefined : parseUnary();
      if (!operand) throw new Refusal(MISSING_TERM);
      return { type: 'not', operand };
    }
    if (token === '(') {
      const group = parseOr();
      if (tokens[position++] !== ')') throw new Refusal(UNBALANCED_PARENTHESIS);
      return group;
    }
    const term = toTerm(token);
    return term === undefined ? undefined : { type: 'term', term };
  };

  const expression = parseOr();
  if (position < tokens.length) throw new Refusal(UNBALANCED_PARENTHESIS);
  return expression;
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
        exclude: unique([...a.exclude, ...b.exclude]),
        include: unique([...a.include, ...b.include]),
      })),
    ),
  );
}

function limited(alternatives: Alternative[]): Alternative[] {
  if (alternatives.length > MAX_ALTERNATIVES) throw new Refusal(TOO_MANY);
  return alternatives;
}

/** NSF can exclude a term only from the whole result, so every alternative must exclude the same. */
function checkExclusions(alternatives: Alternative[]): void {
  if (alternatives.some(({ include }) => include.length === 0))
    throw new Refusal(
      'query says only what to leave out, on its own or on one side of OR. Add a word to find there, as in climate NOT policy.',
    );
  const excluded = unique(alternatives.flatMap(({ exclude }) => exclude));
  const misplaced = excluded.find((term) => alternatives.some((a) => !a.exclude.includes(term)));
  if (misplaced === undefined) return;
  const anyOf = (some: Alternative[]) =>
    unique(some.map(({ include }) => include.join(' '))).join(' OR ');
  const scope = anyOf(alternatives.filter(({ exclude }) => exclude.includes(misplaced)));
  const suggestion = `(${anyOf(alternatives)}) ${excluded.map((term) => `NOT ${term}`).join(' ')}`;
  const problem =
    scope === anyOf(alternatives)
      ? `NSF cannot leave out only the awards that hold ${excluded.join(' and ')} together. To leave out awards with any of them, write`
      : `NOT ${misplaced} applies only to ${scope} here. To exclude ${excluded.length === 1 ? 'it' : 'every NOT term'} from every match, write`;
  throw new Refusal(`${problem} ${suggestion}.`, [suggestion]);
}

function emit(alternatives: Alternative[]): string {
  const included = unique(alternatives.map(({ include }) => include.join(' AND '))).join(' OR ');
  const excluded = alternatives[0]?.exclude.map((term) => ` NOT ${term}`).join('') ?? '';
  return included + excluded;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
