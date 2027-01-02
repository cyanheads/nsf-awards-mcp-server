/**
 * @fileoverview The SQL side of an analysis: puts the awards behind its totals on a DuckDB canvas as
 * two tables, and keeps with them what they hold.
 * @module services/cohort/cohort-tables
 */

import { randomInt } from 'node:crypto';
import { type Context, z } from '@cyanheads/mcp-ts-core';
import type {
  CanvasInstance,
  ColumnSchema,
  ColumnType,
  DataCanvas,
} from '@cyanheads/mcp-ts-core/canvas';
import { config } from '@cyanheads/mcp-ts-core/config';
import { McpError } from '@cyanheads/mcp-ts-core/errors';
import { AppliedFiltersSchema } from '@/services/nsf/award-filters.js';
import { toDollars } from '@/services/nsf/award-mapper.js';
import { type Breakdowns, centsByYear, fiscalYearOf, type TotaledRow } from './breakdowns.js';
import { CallerSql } from './caller-sql.js';
import type { Cohort } from './cohort.js';

// --- Tables --------------------------------------------------------------------------------------

/** One row per award. */
const AWARD_COLUMNS = {
  id: 'VARCHAR',
  title: 'VARCHAR',
  pi: 'VARCHAR',
  pi_id: 'VARCHAR',
  awardee: 'VARCHAR',
  awardee_kind: 'VARCHAR',
  awardee_uei: 'VARCHAR',
  awardee_parent_uei: 'VARCHAR',
  awardee_state: 'VARCHAR',
  awardee_country: 'VARCHAR',
  performance_site: 'VARCHAR',
  performance_state: 'VARCHAR',
  performance_country: 'VARCHAR',
  performance_district: 'VARCHAR',
  directorate: 'VARCHAR',
  division: 'VARCHAR',
  division_code: 'VARCHAR',
  managing_program_code: 'VARCHAR',
  managing_program_name: 'VARCHAR',
  program_names: 'VARCHAR',
  program_officer: 'VARCHAR',
  program_element_codes: 'VARCHAR',
  program_reference_codes: 'VARCHAR',
  award_type: 'VARCHAR',
  award_date: 'DATE',
  start_date: 'DATE',
  expiration_date: 'DATE',
  award_fiscal_year: 'INTEGER',
  active: 'BOOLEAN',
  terminated: 'BOOLEAN',
  obligated_amount: 'DOUBLE',
  reported_obligated: 'DOUBLE',
  estimated_total: 'DOUBLE',
} as const satisfies Record<string, ColumnType>;

/** One row per award and fiscal year, for the awards whose money NSF splits by year. */
const OBLIGATION_COLUMNS = {
  award_id: 'VARCHAR',
  fiscal_year: 'INTEGER',
  amount: 'DOUBLE',
} as const satisfies Record<string, ColumnType>;

/** A value for every column; an absent one becomes `NULL`. */
type TableRow<Columns> = Record<keyof Columns, boolean | number | string | undefined>;

/** Stated, because DuckDB would guess a type from the first rows, which can all be `NULL`. */
const schemaOf = (columns: Record<string, ColumnType>): ColumnSchema[] =>
  Object.entries(columns).map(([name, type]) => ({ name, type }));

function toAwardRow(
  award: TotaledRow,
  programNames: ReadonlyMap<string, string>,
): TableRow<typeof AWARD_COLUMNS> {
  const { awardDate, awardee, directorate, division, money } = award;
  return {
    id: award.id,
    title: award.title,
    pi: award.pi,
    pi_id: award.piId,
    awardee: awardee.name,
    awardee_kind: awardee.kind,
    awardee_uei: awardee.kind === 'organization' ? awardee.uei : undefined,
    awardee_parent_uei: awardee.kind === 'organization' ? awardee.parentUei : undefined,
    awardee_state: award.state,
    awardee_country: award.country,
    performance_site: award.performanceSite,
    performance_state: award.performanceState,
    performance_country: award.performanceCountry,
    performance_district: award.performanceDistrict,
    directorate: directorate.abbreviation,
    division: division.abbreviation,
    division_code: division.code,
    managing_program_code: award.managingProgram,
    managing_program_name: award.managingProgram && programNames.get(award.managingProgram),
    program_names: award.programNames,
    program_officer: award.programOfficer,
    program_element_codes: award.elementCodes,
    program_reference_codes: award.referenceCodes,
    award_type: award.awardType,
    award_date: awardDate,
    start_date: award.startDate,
    expiration_date: award.expirationDate,
    award_fiscal_year: awardDate === undefined ? undefined : fiscalYearOf(awardDate),
    active: award.active,
    terminated: award.terminated,
    obligated_amount: toDollars(money.obligatedCents),
    reported_obligated: toDollars(money.reportedCents),
    estimated_total: toDollars(award.estimatedCents),
  };
}

const toObligationRows = ({ id, money }: TotaledRow): TableRow<typeof OBLIGATION_COLUMNS>[] =>
  centsByYear(money.years).map(({ cents, fiscalYear }) => ({
    award_id: id,
    fiscal_year: fiscalYear,
    amount: cents / 100,
  }));

// --- What the tables hold ------------------------------------------------------------------------

/** The set of awards behind a pair of tables. */
export const CohortRecordSchema = z.object({
  filters: AppliedFiltersSchema.describe('Filters that chose the awards.'),
  cohort_total: z.number().describe("NSF's count of matching awards."),
  awards_read: z.number().describe('Awards read.'),
  obligated_total: z
    .number()
    .describe(
      'Dollars obligated to the awards in the table, net: over their whole life, or in fiscal_year when that is there.',
    ),
  fiscal_year: z
    .number()
    .optional()
    .describe(
      'The one fiscal year that obligated_total covers. The table still holds the whole life of each award.',
    ),
  read_at: z.string().describe('When the last award was read (ISO 8601).'),
});

type CohortRecord = z.infer<typeof CohortRecordSchema>;

/** One key for both tables of a pair, which share a suffix. */
const recordKey = (canvasId: string, tableName: string) =>
  `cohort/${canvasId}/${tableName.slice(tableName.lastIndexOf('_') + 1)}`;

// --- Staging -------------------------------------------------------------------------------------

/** A pair of tables and the canvas that holds them. */
export interface StagedTables {
  awardsTable: string;
  canvasId: string;
  /** Whether the canvas asked for was gone, so they are on a new one. */
  isMoved: boolean;
  obligationsTable: string;
  record: CohortRecord;
}

/** Where the tables of a cohort are, or why it has none, worded to follow a colon. */
export type Staging = { ok: true; tables: StagedTables } | { ok: false; reason: string };

/** What {@link CohortTables.stage} stages. */
interface StagingSource {
  awards: TotaledRow[];
  breakdowns: Breakdowns;
  cohort: Cohort;
}

/** What is known of a canvas made here. */
interface MadeCanvas {
  /** Pairs of tables on their way to it. */
  stagings: number;
  tenantId: string | undefined;
  usedAt: number;
}

/** Tables of finished cohorts on the framework's canvases. Exists only while SQL is on. */
export class CohortTables {
  /** Runs what callers ask of the tables. Staging never waits for it. */
  readonly callerSql = new CallerSql();
  private readonly canvas: DataCanvas;
  /** Canvases made here, the least recently used first. Some can have expired since. */
  private readonly made = new Map<string, MadeCanvas>();

  constructor(canvas: DataCanvas) {
    this.canvas = canvas;
  }

  /**
   * A canvas of the caller's tenant, kept alive by the look. `undefined` when it expired or made
   * room for another.
   */
  async find(canvasId: string, ctx: Context): Promise<CanvasInstance | undefined> {
    try {
      const canvas = await this.canvas.acquire(canvasId, ctx);
      const known = this.made.get(canvasId);
      if (known) this.touch(canvasId, known);
      return canvas;
    } catch (error) {
      if (reasonOf(error) === 'canvas_not_found') return;
      throw error;
    }
  }

  /**
   * A new canvas. While the tenant has as many as the framework allows, its least recently used one
   * made here goes, but none that tables are being staged on.
   */
  private async make(ctx: Context, signal: AbortSignal): Promise<CanvasInstance> {
    const oldest = Date.now() - config.canvas.ttlMs;
    for (const [canvasId, { usedAt }] of this.made) {
      if (usedAt > oldest) break;
      this.made.delete(canvasId);
    }
    for (;;) {
      try {
        const canvas = await this.canvas.acquire(undefined, ctx, { signal });
        this.touch(canvas.canvasId, { stagings: 0, tenantId: ctx.tenantId, usedAt: 0 });
        return canvas;
      } catch (error) {
        if (reasonOf(error) !== 'canvas_capacity_exhausted') throw error;
        const [unused] =
          this.made
            .entries()
            .find(([, { stagings, tenantId }]) => stagings === 0 && tenantId === ctx.tenantId) ??
          [];
        if (unused === undefined) throw error;
        await this.drop(unused, ctx);
      }
    }
  }

  /** Makes a canvas the most recently used. */
  private touch(canvasId: string, canvas: MadeCanvas): void {
    canvas.usedAt = Date.now();
    this.made.delete(canvasId);
    this.made.set(canvasId, canvas);
  }

  private async drop(canvasId: string, ctx: Context): Promise<void> {
    this.made.delete(canvasId);
    await this.canvas.drop(canvasId, ctx);
  }

  /**
   * Stages both tables, on the canvas the cohort asks for or on a new one. A failure leaves nothing
   * behind and is a result, because the totals don't depend on the tables.
   * @param signal Stops the work. Leave it out when another call could still want the tables.
   */
  async stage(
    { awards, breakdowns, cohort }: StagingSource,
    ctx: Context,
    signal: AbortSignal = AbortSignal.any([]),
  ): Promise<Staging> {
    try {
      const wanted = cohort.canvasId;
      const kept = wanted === undefined ? undefined : await this.find(wanted, ctx);
      const instance = kept ?? (await this.make(ctx, signal));
      const made = this.made.get(instance.canvasId);
      if (made) made.stagings += 1;
      // Random, because registering a name that is taken would replace its table.
      const suffix = randomInt(36 ** 6)
        .toString(36)
        .padStart(6, '0');
      const awardsTable = `awards_${suffix}`;
      const obligationsTable = `obligations_${suffix}`;
      const programNames = new Map(
        breakdowns.byProgram.flatMap(({ key, label }) =>
          key && label ? [[key, label] as const] : [],
        ),
      );
      try {
        await instance.registerTable(
          awardsTable,
          awards.values().map((award) => toAwardRow(award, programNames)),
          {
            schema: schemaOf(AWARD_COLUMNS),
            signal,
          },
        );
        await instance.registerTable(obligationsTable, awards.values().flatMap(toObligationRows), {
          schema: schemaOf(OBLIGATION_COLUMNS),
          signal,
        });
      } catch (error) {
        if (instance.isNew) await this.drop(instance.canvasId, ctx);
        else for (const name of [awardsTable, obligationsTable]) await instance.drop(name);
        throw error;
      } finally {
        if (made) made.stagings -= 1;
      }
      return {
        ok: true,
        tables: {
          awardsTable,
          canvasId: instance.canvasId,
          isMoved: wanted !== undefined && !kept,
          obligationsTable,
          record: {
            filters: cohort.filters.applied,
            cohort_total: cohort.shownCounts.total,
            awards_read: cohort.shownCounts.awardsRead,
            obligated_total: breakdowns.cents / 100,
            fiscal_year: cohort.fiscalYear,
            read_at: new Date().toISOString(),
          },
        },
      };
    } catch (error) {
      const reason = reasonOf(error);
      // Not the message, because one from the engine can quote a row.
      ctx.log.warning('Could not stage the awards of an analysis', {
        error: error instanceof Error ? error.name : typeof error,
        reason,
      });
      return {
        ok: false,
        reason:
          reason === 'canvas_capacity_exhausted'
            ? 'this server holds as many canvases as it allows'
            : 'an internal error occurred',
      };
    }
  }

  /**
   * The canvas of staged tables, with what they hold on record. `undefined` when it expired.
   *
   * Every call that returns the tables records them, rather than the one that staged them, because
   * `ctx.state` takes nothing from a call whose caller has gone. Tables work without a record.
   */
  async open(
    { awardsTable, canvasId, record }: StagedTables,
    ctx: Context,
  ): Promise<CanvasInstance | undefined> {
    const canvas = await this.find(canvasId, ctx);
    if (!canvas) return;
    try {
      const ttl = Math.ceil(config.canvas.absoluteCapMs / 1_000);
      await ctx.state.set(recordKey(canvasId, awardsTable), record, { ttl });
    } catch (error) {
      ctx.signal.throwIfAborted();
      ctx.log.warning('Could not record what the SQL tables hold', {
        error: error instanceof Error ? error.name : typeof error,
      });
    }
    return canvas;
  }

  /** The cohort behind each table, by table name. */
  async cohortsOf(
    canvasId: string,
    tableNames: string[],
    ctx: Context,
  ): Promise<Map<string, CohortRecord>> {
    const keyed = tableNames.map((name) => [name, recordKey(canvasId, name)] as const);
    const records = await ctx.state.getMany([...new Set(keyed.map(([, key]) => key))]);
    return new Map(
      keyed.flatMap(([name, key]) =>
        records.has(key) ? [[name, CohortRecordSchema.parse(records.get(key))]] : [],
      ),
    );
  }
}

const reasonOf = (error: unknown) => (error instanceof McpError ? error.data?.reason : undefined);

// --- Access --------------------------------------------------------------------------------------

let tables: CohortTables | undefined;

/** Turns SQL on with the framework's canvas, or off without one. */
export function initCohortTables(canvas: DataCanvas | undefined): void {
  tables = canvas && new CohortTables(canvas);
}

/** `undefined` while SQL is off. */
export function findCohortTables(): CohortTables | undefined {
  return tables;
}

/**
 * For the dataframe tools, which are registered only while SQL is on.
 * @throws `Error` while it is off.
 */
export function getCohortTables(): CohortTables {
  if (!tables) throw new Error('SQL tables are off: call initCohortTables() with a canvas first.');
  return tables;
}
