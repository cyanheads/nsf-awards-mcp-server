/**
 * @fileoverview Reads the decoded DOI field of one NSF citation.
 * @module services/nsf/publication-identifiers
 */

import type { Publication } from './award-mapper.js';
import { hasContacts, maskIdentifierContacts } from './contact-details.js';

type Identifiers = Pick<Publication, 'doi' | 'additional_dois' | 'other_identifier'>;

const DOI = /^10\.\d{4,9}\/./;
const PREFIX = /^(?:[\s.,;:?/{([=]|https?:\/\/|(?:dx\.|www\.)?doi\.org\/|doi(?=[\s.,;:?/{([=]))+/i;

/** Keep a comma inside a suffix unless the next part starts a complete DOI. */
function* parts(value: string) {
  let start = 0;
  let cursor = 0;
  while (cursor < value.length) {
    // A prefix can itself span commas. Visit each prefix once, even when no DOI follows.
    const body = cursor + (PREFIX.exec(value.slice(cursor))?.[0].length ?? 0);
    const comma = value.indexOf(',', body);
    const end = comma < 0 ? value.length : comma;
    if (cursor > 0 && DOI.test(normalize(value.slice(body, end)))) {
      yield value.slice(start, cursor - 1);
      start = cursor;
    }
    cursor = end + 1;
  }
  yield value.slice(start);
}

function normalize(raw: string): string {
  const token = raw.replace(PREFIX, '').split(/\s/, 1)[0]?.toLowerCase() ?? '';
  const value = /[.,;\]})]$|\?ref=pdf$|\.dpuf$/.test(token) ? trimTail(token) : token;
  const half = value.slice(0, value.length / 2);
  return DOI.test(half) && half === value.slice(value.length / 2) ? half : value;
}

/** The last significant character includes a closing bracket only if it has a partner. */
function trimTail(token: string): string {
  let round = 0;
  let square = 0;
  let curly = 0;
  let end = 0;
  for (const match of token.matchAll(/\?ref=pdf|#sthash\.[\w-]+\.dpuf|./g)) {
    const char = match[0];
    if (char.length > 1 || '.,;'.includes(char)) continue;
    if (char === '(') round++;
    if (char === '[') square++;
    if (char === '{') curly++;
    if (char === ')' && !round) continue;
    if (char === ']' && !square) continue;
    if (char === '}' && !curly) continue;
    if (char === ')') round--;
    if (char === ']') square--;
    if (char === '}') curly--;
    end = match.index + 1;
  }
  return token.slice(0, end);
}

/** Mask each rejected identifier independently so neighboring DOIs remain usable. */
export function publicationIdentifiers(value: string | undefined): Identifiers {
  if (!value) return {};
  const distinct = new Set<string>();
  const other: string[] = [];
  for (const part of parts(value)) {
    const candidate = normalize(part);
    if (!candidate) continue;
    if (DOI.test(candidate) && !hasContacts(candidate)) distinct.add(candidate);
    else other.push(maskIdentifierContacts(part).replace(/\s+/g, ' ').trim());
  }
  const [doi, ...additional] = distinct;
  return {
    ...(doi && { doi }),
    ...(additional.length && { additional_dois: additional }),
    ...(other.length && { other_identifier: other.join(', ') }),
  };
}
