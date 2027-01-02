/**
 * @fileoverview Crawls NSF's program element and reference code lookup endpoints and generates
 * `src/services/nsf/program-codes.ts`.
 * @module scripts/refresh-program-codes
 *
 * @example
 * bun run scripts/refresh-program-codes.ts
 */

import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const BASE_URL = 'https://api.nsf.gov/services';
const OUTPUT_PATH = resolve(import.meta.dirname, '../src/services/nsf/program-codes.ts');

const INITIAL_PREFIXES = [...'abcdefghijklmnopqrstuvwxyz0123456789'];
const CHILD_CHARS = [...'abcdefghijklmnopqrstuvwxyz0123456789 -.&'];

const ELEMENT_CAP = 300;
const REFERENCE_CAP = 2_500;
const MAX_DEPTH = 12;
const CONCURRENCY = 3;
const DELAY_MS = 120;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RETRIES = 3;
const LINE_WIDTH = 100;
/** Placeholder strings NSF writes in place of a real program name. */
const PLACEHOLDERS = new Set(['data not available', 'name not available', 'none', 'null']);

interface LookupRow {
  id?: unknown;
  pgmEleLongName?: unknown;
  pgmEleName?: unknown;
  pgmRefLongName?: unknown;
  pgmRefName?: unknown;
}

interface CrawlTarget {
  cap: number;
  codeLength: number;
  kind: 'elements' | 'references';
  longKey: 'pgmEleLongName' | 'pgmRefLongName';
  route: '/v2/pgmElesLookup' | '/v2/pgmRefsLookup';
  shortKey: 'pgmEleName' | 'pgmRefName';
  suffix: '/false/3000' | '/3000';
}

interface CrawlResult {
  cappedLeaves: string[];
  codes: Map<string, string>;
  requests: number;
}

class NonRetryableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

class FatalHttpError extends Error {
  readonly status: number;

  constructor(status: number, url: string) {
    super(`Aborted crawl on HTTP ${status} for ${url}`);
    this.name = 'FatalHttpError';
    this.status = status;
  }
}

const ELEMENTS_TARGET: CrawlTarget = {
  cap: ELEMENT_CAP,
  codeLength: 6,
  kind: 'elements',
  longKey: 'pgmEleLongName',
  route: '/v2/pgmElesLookup',
  shortKey: 'pgmEleName',
  suffix: '/false/3000',
};

const REFERENCES_TARGET: CrawlTarget = {
  cap: REFERENCE_CAP,
  codeLength: 4,
  kind: 'references',
  longKey: 'pgmRefLongName',
  route: '/v2/pgmRefsLookup',
  shortKey: 'pgmRefName',
  suffix: '/3000',
};

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function collapse(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status >= 500;
}

function isLookupRow(value: unknown): value is LookupRow {
  return typeof value === 'object' && value !== null;
}

async function fetchLookup(url: string, abort: AbortController): Promise<LookupRow[]> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (abort.signal.aborted) throw abort.signal.reason;
    if (attempt > 0) await sleep(1_000 * 2 ** (attempt - 1));
    try {
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal,
      });
      if (response.status === 403 || response.status === 429) {
        const fatal = new FatalHttpError(response.status, url);
        abort.abort(fatal);
        throw fatal;
      }
      if (isRetryableStatus(response.status)) {
        lastError = new Error(`HTTP ${response.status} for ${url}`);
        continue;
      }
      if (!response.ok) {
        throw new NonRetryableError(`Unexpected HTTP ${response.status} for ${url}`);
      }
      const parsed: unknown = await response.json();
      if (!Array.isArray(parsed)) {
        throw new NonRetryableError(`Non-array JSON response for ${url}`);
      }
      if (!parsed.every(isLookupRow)) {
        throw new NonRetryableError(`Non-object row in JSON response for ${url}`);
      }
      return parsed;
    } catch (error) {
      if (
        error instanceof FatalHttpError ||
        error instanceof NonRetryableError ||
        abort.signal.aborted
      ) {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function nextChildren(prefix: string, rows: LookupRow[], target: CrawlTarget): string[] {
  const chars = new Set(CHILD_CHARS);
  const lowerPrefix = prefix.toLowerCase();
  for (const row of rows) {
    const name = collapse(row[target.shortKey]) || collapse(row[target.longKey]);
    const lower = name.toLowerCase();
    if (!lower.startsWith(lowerPrefix) || lower.length <= lowerPrefix.length) continue;
    const next = lower[lowerPrefix.length];
    // Skip path-breaking or wildcard characters in URL path segments.
    if (next && !/[/\\*?%#\t\r\n]/.test(next)) chars.add(next);
  }
  if (prefix.endsWith(' ')) chars.delete(' ');
  return [...chars].map((ch) => `${prefix}${ch}`);
}

async function crawlTarget(target: CrawlTarget): Promise<CrawlResult> {
  const codes = new Map<string, string>();
  const cappedLeaves: string[] = [];
  const queued = new Set<string>();
  const queue: { exact?: boolean; prefix: string }[] = [];
  const abort = new AbortController();
  let requests = 0;

  const enqueue = (prefix: string, exact = false) => {
    const key = `${exact ? '=' : '*'}:${prefix}`;
    if (queued.has(key)) return;
    queued.add(key);
    queue.push({ exact, prefix });
  };

  for (const ch of INITIAL_PREFIXES) enqueue(ch);

  let active = 0;
  let fatalError: unknown;

  const recordRows = (rows: LookupRow[]) => {
    for (const row of rows) {
      const code = typeof row.id === 'string' ? row.id.trim().toUpperCase() : '';
      const name = collapse(row[target.shortKey]) || collapse(row[target.longKey]);
      if (code.length !== target.codeLength || !name || PLACEHOLDERS.has(name.toLowerCase()))
        continue;
      if (!codes.has(code)) codes.set(code, name);
    }
  };

  const worker = async () => {
    for (;;) {
      if (fatalError !== undefined || abort.signal.aborted) return;
      const item = queue.shift();
      if (!item) {
        if (active === 0) return;
        await sleep(25);
        continue;
      }
      active += 1;
      try {
        const term = item.exact ? item.prefix : `${item.prefix}*`;
        const url = `${BASE_URL}${target.route}/${encodeURIComponent(term)}${target.suffix}`;
        const rows = await fetchLookup(url, abort);
        requests += 1;
        recordRows(rows);
        if (!item.exact && rows.length >= target.cap) {
          if (item.prefix.length >= 2) enqueue(item.prefix, true);
          if (item.prefix.length >= MAX_DEPTH) {
            cappedLeaves.push(item.prefix);
          } else {
            for (const child of nextChildren(item.prefix, rows, target)) enqueue(child);
          }
        }
        await sleep(DELAY_MS);
      } catch (error) {
        fatalError ??= error;
        abort.abort(error);
        return;
      } finally {
        active -= 1;
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (fatalError !== undefined) throw fatalError;
  return { cappedLeaves, codes, requests };
}

/** Matches Biome's single-quote preference, switching to double quotes when avoiding `\'`. */
function formatJsString(value: string): string {
  const escaped = value
    .replaceAll('\\', '\\\\')
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll('\t', '\\t');
  if (escaped.includes("'") && !escaped.includes('"')) return `"${escaped}"`;
  return `'${escaped.replaceAll("'", "\\'")}'`;
}

function formatEntries(entries: readonly [string, string][]): string {
  return entries
    .map(([code, name]) => {
      const key = formatJsString(code);
      const val = formatJsString(name);
      const oneLine = `  [${key}, ${val}],`;
      if (oneLine.length <= LINE_WIDTH) return oneLine;
      return `  [\n    ${key},\n    ${val},\n  ],`;
    })
    .join('\n');
}

function renderModule(
  elements: readonly [string, string][],
  references: readonly [string, string][],
): string {
  return [
    '/**',
    ' * @fileoverview Generated lookup tables mapping NSF program element and reference codes to their',
    ' * short names. Regenerate with `bun run scripts/refresh-program-codes.ts`.',
    ' * @module services/nsf/program-codes',
    ' */',
    '',
    '/** Six-character NSF program element codes mapped to their trimmed short names. */',
    'export const PROGRAM_ELEMENT_NAMES: ReadonlyMap<string, string> = new Map([',
    formatEntries(elements),
    ']);',
    '',
    '/** Four-character NSF program reference codes mapped to their trimmed short names. */',
    'export const PROGRAM_REFERENCE_NAMES: ReadonlyMap<string, string> = new Map([',
    formatEntries(references),
    ']);',
    '',
  ].join('\n');
}

function sortEntries(map: Map<string, string>): [string, string][] {
  return [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

async function runTarget(target: CrawlTarget): Promise<CrawlResult> {
  console.log(`Crawling ${target.kind} (${target.route})...`);
  const result = await crawlTarget(target);
  const capped =
    result.cappedLeaves.length > 0
      ? ` (capped at depth ${MAX_DEPTH}: ${result.cappedLeaves.join(', ')})`
      : '';
  console.log(
    `  ${target.kind}: ${result.codes.size} codes in ${result.requests} requests${capped}`,
  );
  return result;
}

async function main(): Promise<void> {
  const elementsResult = await runTarget(ELEMENTS_TARGET);
  const referencesResult = await runTarget(REFERENCES_TARGET);

  const elements = sortEntries(elementsResult.codes);
  const references = sortEntries(referencesResult.codes);
  const content = renderModule(elements, references);
  await writeFile(OUTPUT_PATH, content, 'utf8');

  const totalRequests = elementsResult.requests + referencesResult.requests;
  const bytes = Buffer.byteLength(content, 'utf8');
  console.log(
    `Wrote ${OUTPUT_PATH} (${elements.length} elements, ${references.length} references, ${totalRequests} requests, ${bytes} bytes).`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(import.meta.filename);

if (isDirectRun) {
  await main();
}
