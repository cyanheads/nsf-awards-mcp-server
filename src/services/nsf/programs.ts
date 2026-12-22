/**
 * @fileoverview Turns the names, acronyms, and codes of NSF programs and NSF-wide initiatives into
 * the codes NSF's search takes. NSF keeps two lists, and a caller need not know which one holds a
 * name.
 * @module services/nsf/programs
 */

import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { foldName } from './fold-name.js';
import type { NsfCall, NsfClient, ProgramListing } from './nsf-client.js';
import { BUNDLED_PROGRAMS } from './reference-data.js';

const KEEP_MS = 24 * 60 * 60 * 1_000;
const KEPT_NAMES = 500;
const LISTED_CANDIDATES = 100;

/** `program` for a budget line that funds awards, `initiative` for a tag across programs. */
export type ProgramKind = 'program' | 'initiative';

/** A code to search with. `name` is absent when the caller sent the code itself. */
export interface Program {
  code: string;
  kind: ProgramKind;
  name?: string | undefined;
}

/** The codes to search with, or the declared error to throw. A message never repeats an entry. */
export type ProgramResolution =
  | { ok: true; notices: string[]; programs: Program[] }
  | {
      ok: false;
      candidates?: Program[];
      cause?: McpError;
      message: string;
      reason: 'ambiguous_program' | 'program_lookup_unavailable' | 'unknown_program';
    };

/** What one name stands for. `isWhole` is false when it is only part of the one name found. */
type Match =
  | { type: 'one'; isWhole: boolean; program: Program; tag?: string | undefined }
  | { type: 'several'; candidates: Program[] }
  | { type: 'none' };

const bundled = new Map(
  BUNDLED_PROGRAMS.flatMap(({ codes, names }) => {
    const programs = codes.map(({ code, name }) => toProgram(code, name));
    return names.map((name) => [comparable(name), programs] as const);
  }),
);

/** Resolves the entries of the `programs` filter and remembers what NSF's lookup said. */
export class ProgramDirectory {
  private readonly client: Pick<NsfClient, 'lookUpPrograms' | 'readAwards' | 'withSideBudget'>;
  private readonly now: () => number;
  /**
   * By name in lower case, oldest first. Spacing and punctuation stay, because NSF's lookup can miss
   * one spelling of a name and find another.
   */
  private readonly known = new Map<string, { match: Match; until: number }>();

  constructor(client: ProgramDirectory['client'], now: () => number = Date.now) {
    this.client = client;
    this.now = now;
  }

  /**
   * Resolves every entry but blank ones, one after the other so a long list can't fill the request
   * queue, and stops at the first that fits no program or several.
   * @throws the client's cancellation error when the caller has gone.
   */
  async resolve(entries: string[], call: NsfCall): Promise<ProgramResolution> {
    const programs = new Map<string, Program>();
    const notices = new Set<string>();
    let lookups: NsfCall | undefined;

    for (const [index, entry] of entries.entries()) {
      if (entry === '') continue;
      const place = `Entry ${index + 1} of programs`;
      const known = isCode(entry)
        ? [toProgram(entry.toUpperCase())]
        : bundled.get(comparable(entry));
      if (known) {
        for (const program of known)
          if (!programs.get(program.code)?.name) programs.set(program.code, program);
        continue;
      }

      lookups ??= this.client.withSideBudget(call);
      let match: Match;
      try {
        match = await this.match(entry, lookups);
      } catch (cause) {
        if (call.ctx.signal.aborted || !(cause instanceof McpError)) throw cause;
        const message = `${place} is a name, and NSF's program lookup did not answer.`;
        return { ok: false, cause, message, reason: 'program_lookup_unavailable' };
      }
      switch (match.type) {
        case 'none':
          return {
            ok: false,
            message: `${place} fits no NSF program or initiative.`,
            reason: 'unknown_program',
          };
        case 'several':
          return ambiguous(place, match.candidates);
        case 'one': {
          const { isWhole, program, tag } = match;
          programs.set(program.code, program);
          if (!isWhole)
            notices.add(
              `${place} matched part of one name, ${codeAndName(program)}; send a code if that is the wrong program.`,
            );
          if (tag)
            notices.add(
              `${program.name ?? program.code} is also reference code ${tag}, which tags awards in and outside the program; send ${tag} to search by the tag.`,
            );
        }
      }
    }
    return { ok: true, notices: [...notices], programs: [...programs.values()] };
  }

  private async match(name: string, call: NsfCall): Promise<Match> {
    const key = name.toLowerCase();
    const known = this.known.get(key);
    if (known && this.now() < known.until) return known.match;

    let match = bestMatch(comparable(name), await this.lookUp(name, call));
    // NSF's lookup reads names only, so a code of four letters looks like a word that fits none.
    if (match.type === 'none' && /^[A-Z]{4}$/i.test(name)) {
      const code = name.toUpperCase();
      const parameters = [{ input: 'programs', name: 'ProgRefCode', value: code }];
      const { total } = await this.client.readAwards({ count: 0, parameters }, call);
      if (total > 0) match = { type: 'one', isWhole: true, program: toProgram(code) };
    }

    this.known.delete(key);
    this.known.set(key, { match, until: this.now() + KEEP_MS });
    const [oldest] = this.known.keys();
    if (this.known.size > KEPT_NAMES && oldest !== undefined) this.known.delete(oldest);
    return match;
  }

  /**
   * Asks both lists for the name and for names that start with it: `computational math` misses
   * Computational Mathematics, and `computational math*` misses names with the words further on.
   */
  private async lookUp(name: string, call: NsfCall): Promise<ProgramListing[]> {
    const term = name.replace(/[/\\*?\s]+/g, ' ').trim();
    const answers = await Promise.all(
      [term, `${term}*`].flatMap((words) => [
        this.client.lookUpPrograms('elements', words, call),
        this.client.lookUpPrograms('references', words, call),
      ]),
    );
    return [...new Map(answers.flat().map((listing) => [listing.code, listing])).values()];
  }
}

/**
 * The one code that carries the name in full, or the only code found. A reference code that is a
 * found program element without its last two zeros is that program's own tag, so it is no rival.
 */
function bestMatch(key: string, listings: ProgramListing[]): Match {
  const byCode = new Map(listings.map((listing) => [listing.code, listing]));
  const found = listings
    .filter(({ code }) => !byCode.has(`${code}00`))
    .map(({ code, names }) => {
      const tag = code.endsWith('00') ? byCode.get(code.slice(0, -2)) : undefined;
      return {
        type: 'one' as const,
        isWhole: [...names, ...(tag?.names ?? [])].flatMap(namesIn).includes(key),
        program: toProgram(code, names[0]),
        tag: tag?.code,
      };
    });
  const whole = found.filter(({ isWhole }) => isWhole);
  const matches = whole.length > 0 ? whole : found;
  const [first, second] = matches;
  if (!first) return { type: 'none' };
  if (!second) return first;
  const candidates = matches
    .map(({ program }) => program)
    .sort((a, b) => b.kind.localeCompare(a.kind) || a.code.localeCompare(b.code));
  return { type: 'several', candidates };
}

function ambiguous(place: string, all: Program[]): ProgramResolution {
  const candidates = all.slice(0, LISTED_CANDIDATES);
  const lead = all.length > candidates.length ? `. The first ${candidates.length} are` : ':';
  const list = candidates.map(describeProgram).join(', ');
  return {
    ok: false,
    candidates,
    message: `${place} fits ${all.length} codes${lead} ${list}.`,
    reason: 'ambiguous_program',
  };
}

/** `127100 COMPUTATIONAL MATHEMATICS (program)`. */
export function describeProgram(program: Program): string {
  return `${codeAndName(program)} (${program.kind})`;
}

function codeAndName({ code, name }: Program): string {
  return name ? `${code} ${name}` : code;
}

/** Six characters for a program element, four for a reference code, with at least one digit. */
function isCode(entry: string): boolean {
  return /^(?:[A-Z\d]{4}|[A-Z\d]{6})$/i.test(entry) && /\d/.test(entry);
}

function toProgram(code: string, name?: string): Program {
  return { code, kind: code.length === 4 ? 'initiative' : 'program', name };
}

/** A name without case, accents, punctuation, or spacing. NSF writes `&` where people write `and`. */
function comparable(name: string): string {
  return words(name).join('');
}

function words(name: string): string[] {
  return foldName(name.replaceAll('&', ' and ')).split(' ');
}

/**
 * Every comparable name in one of NSF's: the whole, and both halves where one abbreviates the
 * other, as in `CPS-Cyber-Physical Systems` and `Artificial Intelligence (AI)`. In `SaTC: STARSS`
 * the acronym belongs to a larger program, so it names nothing here.
 */
function namesIn(name: string): string[] {
  const halves = Array.from(name.matchAll(/[-:]/g), ({ index }) => [
    name.slice(0, index),
    name.slice(index + 1),
  ]);
  const [, title, acronym] = /^(.+)\(([^()]+)\)$/.exec(name) ?? [];
  if (title && acronym) halves.push([acronym, title]);
  return [
    comparable(name),
    ...halves.flatMap(([short = '', long = '']) =>
      abbreviates(short, long) ? [comparable(short), comparable(long)] : [],
    ),
  ];
}

const SMALL_WORDS = new Set(['and', 'for', 'in', 'of', 'the', 'to']);

function abbreviates(acronym: string, title: string): boolean {
  const letters = comparable(acronym);
  if (letters.length < 2) return false;
  const all = words(title);
  return [all, all.filter((word) => !SMALL_WORDS.has(word))].some((some) =>
    some
      .map((word) => word.charAt(0))
      .join('')
      .includes(letters),
  );
}
