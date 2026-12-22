/**
 * @fileoverview Answers of NSF's two program lookups: the list of six-character program elements
 * and the list of four-character reference codes.
 * @module tests/helpers/program-lists
 */

import type { FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import type { useFakeNsf } from './fake-nsf.js';

/** A code, NSF's short name for it, and its long name, which is often blank or null. */
export type RawProgram = readonly [code: string, name: string, longName?: string | null];

/** The four requests for one name: each list, for the name as given and with a trailing `*`. */
export function lookupRoutes(term: string): string[] {
  return [term, `${term}*`].flatMap((words) => [
    `/v2/pgmElesLookup/${encodeURIComponent(words)}/false/3000`,
    `/v2/pgmRefsLookup/${encodeURIComponent(words)}/3000`,
  ]);
}

/**
 * Makes NSF find these programs for `term`, each on the list its code belongs to. `starting` is what
 * it finds with a trailing `*`, by default the same.
 */
export function nsfFindsPrograms(
  nsf: ReturnType<typeof useFakeNsf>,
  term: string,
  asGiven: readonly RawProgram[],
  starting = asGiven,
): void {
  const [elements = '', references = '', elementsStarting = '', referencesStarting = ''] =
    lookupRoutes(term);
  nsf.answerAll(elements, elementRows(asGiven));
  nsf.answerAll(references, referenceRows(asGiven));
  nsf.answerAll(elementsStarting, elementRows(starting));
  nsf.answerAll(referencesStarting, referenceRows(starting));
}

const elementRows =
  (programs: readonly RawProgram[]): FetchMockResponder =>
  () =>
    Response.json(
      programs
        .filter(([code]) => code.length === 6)
        .map(([id, name, longName = '']) => ({
          id,
          pgmEleLongName: longName,
          pgmEleName: padded(name),
        })),
    );

const referenceRows =
  (programs: readonly RawProgram[]): FetchMockResponder =>
  () =>
    Response.json(
      programs
        .filter(([code]) => code.length === 4)
        .map(([id, name, longName = '']) => ({
          id,
          pgmRefLongName: longName,
          pgmRefName: padded(name),
        })),
    );

/** NSF pads short names with spaces to one width. */
const padded = (name: string) => name.padEnd(30);
