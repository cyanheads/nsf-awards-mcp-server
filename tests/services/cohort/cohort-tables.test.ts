/**
 * @fileoverview Tests for staging a finished cohort on a real DuckDB canvas: what both tables hold,
 * where they go, and what a failure leaves behind.
 * @module tests/services/cohort/cohort-tables.test
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import {
  createMockContext,
  type MockContextLogger,
  type MockContextOptions,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TotaledRow } from '@/services/cohort/breakdowns.js';
import {
  findCohortTables,
  getCohortTables,
  initCohortTables,
  type StagedTables,
  type Staging,
} from '@/services/cohort/cohort-tables.js';
import type { NormalizedFilters } from '@/services/nsf/award-filters.js';
import { type RawAward, rawAward, rawFellow } from '../../helpers/award-rows.js';
import { awardRow } from '../../helpers/cohort-rows.js';
import { cohortOf, filtersOf, pageFor, takeFrom } from '../../helpers/cohorts.js';
import { cents, useSqlTables } from '../../helpers/sql-tables.js';

const sql = useSqlTables();
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

interface StageOptions {
  canvasId?: string;
  ctx?: Context;
  filters?: NormalizedFilters;
  signal?: AbortSignal;
}

/** Reads the awards into a cohort, finishes it, and stages what it hands over. */
function stage(raws: RawAward[], options: StageOptions = {}): Promise<Staging> {
  const { canvasId, ctx = createMockContext(), filters = filtersOf(), signal } = options;
  const cohort = cohortOf(raws.length, { filters });
  cohort.canvasId = canvasId;
  const range = takeFrom(cohort, raws.length);
  cohort.receive(range, pageFor(range, raws.map(awardRow)));
  let staging: Promise<Staging> | undefined;
  cohort.finish((awards: TotaledRow[], breakdowns) => {
    staging = getCohortTables().stage({ awards, breakdowns, cohort }, ctx, signal);
  });
  if (!staging) throw new Error('The cohort did not finish.');
  return staging;
}

/** The tables of a staging that works. */
async function staged(raws: RawAward[], options?: StageOptions): Promise<StagedTables> {
  const staging = await stage(raws, options);
  if (!staging.ok) throw new Error(`Nothing was staged: ${staging.reason}.`);
  return staging.tables;
}

const canvasOf = (canvasId: string, options?: MockContextOptions) =>
  sql.canvas.acquire(canvasId, createMockContext(options));
const rowsOf = async ({ canvasId }: { canvasId: string }, select: string) =>
  (await (await canvasOf(canvasId)).query(select)).rows;
const tableNames = async (canvasId: string) =>
  (await (await canvasOf(canvasId)).describe()).map(({ name }) => name).toSorted();
const canvasCount = (tenantId = 'default') =>
  sql.canvas.countForTenant(createMockContext({ tenantId }));

/** Calls `effect` as the table with this number is about to be registered. */
function onRegistration(number: number, effect: () => void): void {
  const provider = sql.canvas.getProvider();
  const register = provider.registerTable.bind(provider);
  let count = 0;
  vi.spyOn(provider, 'registerTable').mockImplementation(async (...sent) => {
    count += 1;
    if (count === number) effect();
    return await register(...sent);
  });
}

/** An error whose message quotes a row, as one from the engine can. */
const engineError = () => new Error('Could not append Avery Q Lindqvist, zyxRow, to column pi');

/** An award for which NSF gives nothing but what every row has. */
const SPARSE: RawAward = {
  activeAwd: 'false',
  id: '2400009',
  title: 'Untitled',
  transType: 'Contract',
};

describe('the awards table', () => {
  it('has a row for each award, with a value of every column', async () => {
    const tables = await staged([rawAward()]);
    expect(await rowsOf(tables, `SELECT * FROM ${tables.awardsTable}`)).toEqual([
      {
        active: true,
        award_date: '2024-07-15',
        award_fiscal_year: 2024,
        award_type: 'Standard Grant',
        awardee: 'Northfield State University',
        awardee_country: 'United States',
        awardee_kind: 'organization',
        awardee_state: 'WA',
        awardee_uei: 'ABCDEFGHJKL1',
        awardee_parent_uei: 'ABCDEFGHJKL2',
        directorate: 'GEO',
        division: 'OCE',
        division_code: '06040000',
        estimated_total: 750_000,
        expiration_date: '2027-09-30',
        id: '2400001',
        managing_program_code: '165000',
        managing_program_name: 'BIOLOGICAL OCEANOGRAPHY',
        obligated_amount: 500_000,
        performance_country: 'United States',
        performance_district: 'WA07',
        performance_site: 'Northfield State University',
        performance_state: 'WA',
        pi: 'Avery Q Lindqvist',
        pi_id: '000900001',
        program_element_codes: '165000',
        program_names: 'BIOLOGICAL OCEANOGRAPHY',
        program_officer: 'Morgan Tellier',
        program_reference_codes: '1045,9150',
        reported_obligated: 500_000,
        start_date: '2024-10-01',
        terminated: false,
        title: 'Coral reef recovery after bleaching',
      },
    ]);
  });

  it('is NULL where NSF gives nothing', async () => {
    const tables = await staged([SPARSE]);
    const [row = {}] = await rowsOf(tables, `SELECT * FROM ${tables.awardsTable}`);
    const given = Object.entries(row).filter(([, value]) => value !== null);
    expect(Object.fromEntries(given)).toEqual({
      active: false,
      award_type: 'Contract',
      // A row without an address and a UEI can't be told from a fellow's.
      awardee_kind: 'person',
      id: '2400009',
      program_element_codes: '',
      program_reference_codes: '',
      terminated: false,
      title: 'Untitled',
    });
    expect(Object.keys(row)).toHaveLength(33);
  });

  it('has the same types when the first rows are all NULL', async () => {
    // More rows than the framework would look at to guess a type.
    const sparse = Array.from({ length: 101 }, (_, index) => ({
      ...SPARSE,
      id: String(2_300_000 + index),
    }));
    const tables = await staged([...sparse, rawAward()]);
    const described = await (await canvasOf(tables.canvasId)).describe();
    const typesOf = (table: string) =>
      described
        .find(({ name }) => name === table)
        ?.columns.map(({ engineType, name }) => `${name} ${engineType}`);
    expect(typesOf(tables.awardsTable)).toEqual([
      'id VARCHAR',
      'title VARCHAR',
      'pi VARCHAR',
      'pi_id VARCHAR',
      'awardee VARCHAR',
      'awardee_kind VARCHAR',
      'awardee_uei VARCHAR',
      'awardee_parent_uei VARCHAR',
      'awardee_state VARCHAR',
      'awardee_country VARCHAR',
      'performance_site VARCHAR',
      'performance_state VARCHAR',
      'performance_country VARCHAR',
      'performance_district VARCHAR',
      'directorate VARCHAR',
      'division VARCHAR',
      'division_code VARCHAR',
      'managing_program_code VARCHAR',
      'managing_program_name VARCHAR',
      'program_names VARCHAR',
      'program_officer VARCHAR',
      'program_element_codes VARCHAR',
      'program_reference_codes VARCHAR',
      'award_type VARCHAR',
      'award_date DATE',
      'start_date DATE',
      'expiration_date DATE',
      'award_fiscal_year INTEGER',
      'active BOOLEAN',
      'terminated BOOLEAN',
      'obligated_amount DOUBLE',
      'reported_obligated DOUBLE',
      'estimated_total DOUBLE',
    ]);
    expect(typesOf(tables.obligationsTable)).toEqual([
      'award_id VARCHAR',
      'fiscal_year INTEGER',
      'amount DOUBLE',
    ]);
    // The one award with values is the last, so a guessed type would have lost them.
    expect(
      await rowsOf(
        tables,
        `SELECT award_date + 1 AS next_day, obligated_amount / 4 AS quarter FROM ${tables.awardsTable} WHERE award_date IS NOT NULL`,
      ),
    ).toEqual([{ next_day: '2024-07-16', quarter: 125_000 }]);
  });

  it('names the country of the awardee, one name for all of its codes, and NULL without one', async () => {
    const tables = await staged([
      rawAward({ awardeeCountryCode: 'GM', id: '2400001', perfCountryCode: 'US' }),
      rawAward({ awardeeCountryCode: 'ge', id: '2400002' }),
      rawAward({ awardeeCountryCode: 'XU', id: '2400003' }),
      rawAward({ awardeeCountryCode: '', id: '2400004' }),
    ]);
    expect(
      await rowsOf(
        tables,
        `SELECT awardee_country AS country, COUNT(*)::INTEGER AS n FROM ${tables.awardsTable} GROUP BY 1 ORDER BY 1`,
      ),
    ).toEqual([
      { country: 'Germany', n: 2 },
      { country: null, n: 2 },
    ]);
  });

  it('keeps pi_id with leading zeros, even without pi, and NULL when absent or blank', async () => {
    const tables = await staged([
      rawAward({ id: '2400001', piId: '000163637' }),
      rawAward({ coPDPI: [], id: '9705236', pdPIName: '', pi: [], piId: '000252612' }),
      rawAward({ id: '49100422C0021', piId: '', transType: 'Contract' }),
    ]);
    expect(
      await rowsOf(tables, `SELECT id, pi, pi_id FROM ${tables.awardsTable} ORDER BY id`),
    ).toEqual([
      { id: '2400001', pi: 'Avery Q Lindqvist', pi_id: '000163637' },
      { id: '49100422C0021', pi: 'Avery Q Lindqvist', pi_id: null },
      { id: '9705236', pi: null, pi_id: '000252612' },
    ]);
  });

  it('names performance_country for organizations from all FIPS codes and NULL when absent or unknown', async () => {
    const tables = await staged([
      rawAward({ id: '2400001', perfCountryCode: 'GM' }),
      rawAward({ id: '2400002', perfCountryCode: 'ge' }),
      rawAward({ id: '2400003', perfCountryCode: 'UK' }),
      rawAward({ id: '2400004', perfCountryCode: 'XU' }),
      rawAward({ id: '2400005', perfCountryCode: '' }),
    ]);
    expect(
      await rowsOf(
        tables,
        `SELECT performance_country AS country, COUNT(*)::INTEGER AS n FROM ${tables.awardsTable} GROUP BY 1 ORDER BY 1`,
      ),
    ).toEqual([
      { country: 'Germany', n: 2 },
      { country: 'United Kingdom', n: 1 },
      { country: null, n: 2 },
    ]);
  });

  it('counts a fiscal year from October', async () => {
    const tables = await staged([
      rawAward({ date: '09/30/2024', id: '2400001' }),
      rawAward({ date: '10/01/2024', id: '2400002' }),
      rawAward({ date: '', id: '2400003' }),
    ]);
    expect(
      await rowsOf(tables, `SELECT award_fiscal_year AS y FROM ${tables.awardsTable} ORDER BY id`),
    ).toEqual([{ y: 2024 }, { y: 2025 }, { y: null }]);
  });

  it('keeps codes in lists that SQL can split', async () => {
    const tables = await staged([
      rawAward({ id: '2400001', progEleCode: '165000, 119500', progRefCode: '1045, 9150' }),
      rawAward({ id: '2400002', progRefCode: '10450' }),
    ]);
    const having = (column: string, code: string) =>
      rowsOf(
        tables,
        `SELECT id FROM ${tables.awardsTable} WHERE list_contains(string_split(${column}, ','), '${code}')`,
      );
    expect(await having('program_reference_codes', '1045')).toEqual([{ id: '2400001' }]);
    expect(await having('program_element_codes', '119500')).toEqual([{ id: '2400001' }]);
  });

  it('marks an award that NSF ended early', async () => {
    const tables = await staged([
      rawAward({ awdSpAttnCode: '37', id: '2400001' }),
      rawAward({ activeAwd: 'false', id: '2400002' }),
    ]);
    expect(
      await rowsOf(tables, `SELECT terminated, active FROM ${tables.awardsTable} ORDER BY id`),
    ).toEqual([
      { active: true, terminated: true },
      { active: false, terminated: false },
    ]);
  });

  it('populates managing_program_name from cohort names and PROGRAM_ELEMENT_NAMES, leaving unknown and blank NULL', async () => {
    const tables = await staged([
      rawAward({
        fundProgramName: 'APPLIED INVENTION',
        id: '2400001',
        managingPec: '118100',
        progEleCode: '118100',
      }),
      rawAward({
        fundProgramName: 'OTHER PROGRAM',
        id: '2400002',
        managingPec: '191Y00',
        progEleCode: '797000',
      }),
      rawAward({
        fundProgramName: 'INFRASTRUCTURE PROGRAM, ALGEBRA,NUMBER THEORY,AND COM',
        id: '2400003',
        managingPec: '126400',
        progEleCode: '126000, 126400',
      }),
      rawAward({
        fundProgramName: 'OTHER PROGRAM',
        id: '2400004',
        managingPec: '370Y00',
        progEleCode: '797000',
      }),
      rawAward({
        id: '2400005',
        managingPec: '',
      }),
    ]);
    expect(
      await rowsOf(
        tables,
        `SELECT id, managing_program_code AS code, managing_program_name AS name FROM ${tables.awardsTable} ORDER BY id`,
      ),
    ).toEqual([
      { code: '118100', id: '2400001', name: 'APPLIED INVENTION' },
      { code: '191Y00', id: '2400002', name: 'Racial Equity in STEM Ed' },
      { code: '126400', id: '2400003', name: 'ALGEBRA,NUMBER THEORY,AND COM' },
      { code: '370Y00', id: '2400004', name: null },
      { code: null, id: '2400005', name: null },
    ]);
  });
});

describe('money', () => {
  const MONEY = [
    // Two lines of one year, one of them negative: $0.30 in 2024 and -$0.05 in 2025.
    rawAward({
      fundsObligated: ['FY 2024 = $0.10', 'FY 2025 = -$0.05', 'FY 2024 = $0.20'],
      fundsObligatedAmt: '1',
      id: '2400001',
    }),
    // Lines above the raw figure, so the figure counts and isn't split.
    rawAward({ fundsObligated: ['FY 2024 = $900'], fundsObligatedAmt: '500', id: '2400002' }),
    // No lines.
    rawAward({ fundsObligated: [], fundsObligatedAmt: '40000', id: '2400003' }),
    // Neither.
    rawAward({ fundsObligated: [], fundsObligatedAmt: '', id: '2400004' }),
    // Unreadable.
    rawAward({ fundsObligated: ['FY 2024 = lots'], id: '2400005' }),
  ];

  it('is what NSF committed beside what it reports', async () => {
    const tables = await staged(MONEY);
    const rows = await rowsOf(
      tables,
      `SELECT id, obligated_amount AS net, reported_obligated AS raw FROM ${tables.awardsTable} ORDER BY id`,
    );
    expect(rows).toEqual([
      { id: '2400001', net: 0.25, raw: 1 },
      { id: '2400002', net: 500, raw: 500 },
      { id: '2400003', net: 40_000, raw: 40_000 },
      { id: '2400004', net: null, raw: null },
    ]);
  });

  it('is split into one row a year, for the awards NSF splits', async () => {
    const tables = await staged(MONEY);
    const rows = await rowsOf(
      tables,
      `SELECT * FROM ${tables.obligationsTable} ORDER BY award_id, fiscal_year`,
    );
    expect(rows.map((row) => ({ ...row, amount: cents(row.amount) }))).toEqual([
      { amount: 30, award_id: '2400001', fiscal_year: 2024 },
      { amount: -5, award_id: '2400001', fiscal_year: 2025 },
    ]);
  });

  it('that no award has by year leaves an empty obligations table', async () => {
    const tables = await staged([rawAward({ fundsObligated: [] })]);
    const [row] = await rowsOf(tables, `SELECT COUNT(*) AS n FROM ${tables.obligationsTable}`);
    expect(row).toEqual({ n: '0' });
  });
});

describe('a person', () => {
  it('has a state and a name, and no city, district, or UEI, with host country only for a host institution', async () => {
    const tables = await staged([
      rawFellow({ id: '2400001', parentUeiNumber: 'ABCDEFGHJKL2', perfCountryCode: 'UK' }),
      rawFellow({ id: '2400002', perfCountryCode: 'SW', perfLocation: 'Fellowships' }),
      rawFellow({
        id: '2400003',
        perfCountryCode: 'SW',
        perfLocation: 'Riverbend Institute',
        perfStateCode: 'OR',
      }),
    ]);
    const rows = await rowsOf(
      tables,
      `SELECT pi_id, awardee, awardee_kind, awardee_uei, awardee_parent_uei, awardee_state, awardee_country, performance_site, performance_state, performance_country, performance_district, program_officer FROM ${tables.awardsTable} ORDER BY id`,
    );
    const fellow = {
      awardee: 'Marisol Vantongeren',
      awardee_country: 'United States',
      awardee_kind: 'person',
      awardee_state: 'VT',
      awardee_uei: null,
      awardee_parent_uei: null,
      performance_district: null,
      pi_id: '000900001',
      program_officer: 'Morgan Tellier',
    };
    expect(rows).toEqual([
      // The site is the fellow, then NSF's placeholder, then a host institution.
      { ...fellow, performance_country: null, performance_site: null, performance_state: null },
      { ...fellow, performance_country: null, performance_site: null, performance_state: null },
      {
        ...fellow,
        performance_country: 'Sweden',
        performance_site: 'Riverbend Institute',
        performance_state: 'OR',
      },
    ]);
  });

  it('is in no table of a district', async () => {
    const tables = await staged(
      [
        rawAward({ id: '2400001', piId: '000900001' }),
        rawFellow({ id: '2400002', piId: '000988776', transType: 'Standard Grant' }),
        rawFellow({ id: '2400003', perfLocation: 'Riverbend Institute', piId: '000988777' }),
      ],
      { filters: filtersOf({ performance_district: 'WA07' }) },
    );
    const { awardsTable, obligationsTable } = tables;
    expect(await rowsOf(tables, `SELECT id, pi_id FROM ${awardsTable}`)).toEqual([
      { id: '2400001', pi_id: '000900001' },
    ]);
    expect(await rowsOf(tables, `SELECT DISTINCT award_id FROM ${obligationsTable}`)).toEqual([
      { award_id: '2400001' },
    ]);
  });
});

describe('the tables of a cohort', () => {
  it('share a suffix that SQL takes without quotes', async () => {
    const { awardsTable, obligationsTable } = await staged([rawAward()]);
    expect(awardsTable).toMatch(/^awards_[0-9a-z]{6}$/);
    expect(obligationsTable).toBe(awardsTable.replace('awards_', 'obligations_'));
  });

  it('get a canvas of their own unless one is named', async () => {
    const first = await staged([rawAward()]);
    const second = await staged([rawAward()]);
    expect(first.canvasId).toMatch(/^[\w-]{10}$/);
    expect(second.canvasId).not.toBe(first.canvasId);
    expect([first.isMoved, second.isMoved]).toEqual([false, false]);
  });

  it('go beside those of another cohort, and replace none', async () => {
    const first = await staged([rawAward({ fundsObligated: ['FY 2024 = $100'], id: '2400001' })]);
    const second = await staged(
      [
        rawAward({ fundsObligated: ['FY 2025 = $20'], id: '2400002' }),
        rawAward({ fundsObligated: ['FY 2025 = $3'], id: '2400003' }),
      ],
      { canvasId: first.canvasId },
    );
    expect(second).toMatchObject({ canvasId: first.canvasId, isMoved: false });
    expect(await tableNames(first.canvasId)).toEqual(
      [
        first.awardsTable,
        first.obligationsTable,
        second.awardsTable,
        second.obligationsTable,
      ].toSorted(),
    );
    expect(
      await rowsOf(
        first,
        `SELECT s, SUM(obligated_amount) AS total FROM (SELECT 1 AS s, * FROM ${first.awardsTable} UNION ALL SELECT 2 AS s, * FROM ${second.awardsTable}) GROUP BY s ORDER BY s`,
      ),
    ).toEqual([
      { s: 1, total: 100 },
      { s: 2, total: 23 },
    ]);
  });

  it('go to a new canvas when the one named is gone', async () => {
    const first = await staged([rawAward()]);
    await sql.canvas.drop(first.canvasId, createMockContext());
    const second = await staged([rawAward()], { canvasId: first.canvasId });
    expect(second.isMoved).toBe(true);
    expect(second.canvasId).not.toBe(first.canvasId);
    expect(await tableNames(second.canvasId)).toHaveLength(2);
  });

  it('come with a record of the set', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 12), toFake: ['Date'] });
    const { record } = await staged(
      [
        rawAward({ id: '2400001' }),
        rawAward({ fundsObligated: ['FY 2024 = $0.10', 'FY 2025 = $0.20'], id: '2400002' }),
        rawAward({ fundsObligatedAmt: 'pending', id: '2400003' }),
      ],
      { filters: filtersOf({ aln: '47.050', awardee_states: ['WA'] }) },
    );
    expect(record).toEqual({
      awards_read: 3,
      cohort_total: 3,
      filters: { aln: '47.050', awardee_states: ['WA'], status: 'any' },
      obligated_total: 500_000.3,
      read_at: '2026-12-01T12:00:00.000Z',
    });
  });
});

describe('a staging that fails', () => {
  it.each([1, 2])('at table %i leaves no new canvas', async (number) => {
    onRegistration(number, () => {
      throw engineError();
    });
    expect(await stage([rawAward()])).toEqual({ ok: false, reason: 'an internal error occurred' });
    expect(canvasCount()).toBe(0);
  });

  it.each([1, 2])(
    'at table %i leaves a canvas that was there with its own tables',
    async (number) => {
      const kept = await staged([rawAward()]);
      onRegistration(number, () => {
        throw engineError();
      });
      const staging = await stage([rawAward()], { canvasId: kept.canvasId });
      expect(staging).toEqual({ ok: false, reason: 'an internal error occurred' });
      expect(await tableNames(kept.canvasId)).toEqual([kept.awardsTable, kept.obligationsTable]);
    },
  );

  it('is logged without the message of the engine, which can quote a row', async () => {
    const ctx = createMockContext();
    onRegistration(2, () => {
      throw engineError();
    });
    await stage([rawAward()], { ctx });
    const { calls } = ctx.log as MockContextLogger;
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ data: { error: 'Error' }, level: 'warning' });
    expect(JSON.stringify(calls)).not.toMatch(/zyxRow|Lindqvist|append/);
  });

  it('for want of room, while the only canvas is being filled, says so', async () => {
    await sql.restart({ CANVAS_MAX_CANVASES_PER_TENANT: 1 });
    let second: Promise<Staging> | undefined;
    onRegistration(2, () => {
      second = stage([rawAward()]);
    });
    const first = await staged([rawAward()]);
    expect(await second).toEqual({
      ok: false,
      reason: 'this server holds as many canvases as it allows',
    });
    expect(await tableNames(first.canvasId)).toHaveLength(2);
  });

  it('because its caller stopped it leaves nothing', async () => {
    const kept = await staged([rawAward()]);
    for (const canvasId of [undefined, kept.canvasId])
      for (const number of [1, 2]) {
        const controller = new AbortController();
        onRegistration(number, () => controller.abort());
        const staging = await stage([rawAward()], {
          ...(canvasId && { canvasId }),
          signal: controller.signal,
        });
        expect(staging.ok).toBe(false);
        vi.restoreAllMocks();
      }
    expect(canvasCount()).toBe(1);
    expect(await tableNames(kept.canvasId)).toEqual([kept.awardsTable, kept.obligationsTable]);
  });
});

describe('a tenant with as many canvases as the framework allows', () => {
  const find = ({ canvasId }: StagedTables, tenantId = 'default') =>
    getCohortTables().find(canvasId, createMockContext({ tenantId }));

  it('gets tables for every new set, on canvases that stay within the number', async () => {
    await sql.restart({ CANVAS_MAX_CANVASES_PER_TENANT: 3 });
    const all: StagedTables[] = [];
    for (let count = 0; count < 10; count += 1) all.push(await staged([rawAward()]));
    expect(canvasCount()).toBe(3);
    const found = await Promise.all(all.map((tables) => find(tables)));
    expect(found.map(Boolean)).toEqual([...Array(7).fill(false), ...Array(3).fill(true)]);
  });

  it('loses the one used least recently, by a look or by a staging', async () => {
    await sql.restart({ CANVAS_MAX_CANVASES_PER_TENANT: 3 });
    const [first, second, third] = [
      await staged([rawAward()]),
      await staged([rawAward()]),
      await staged([rawAward()]),
    ];
    expect(await find(first)).toBeDefined();
    await staged([rawAward()], { canvasId: second.canvasId });
    const fourth = await staged([rawAward()]);
    expect(await find(third)).toBeUndefined();
    for (const tables of [first, second, fourth]) expect(await find(tables)).toBeDefined();
  });

  it('takes nothing from another tenant', async () => {
    await sql.restart({ CANVAS_MAX_CANVASES_PER_TENANT: 1 });
    const theirs = await staged([rawAward()], { ctx: createMockContext({ tenantId: 'reef-lab' }) });
    await staged([rawAward()]);
    await staged([rawAward()]);
    expect(await find(theirs, 'reef-lab')).toBeDefined();
    expect(canvasCount()).toBe(1);
  });

  it('gets no tables when none of the canvases is from here', async () => {
    await sql.restart({ CANVAS_MAX_CANVASES_PER_TENANT: 1 });
    await sql.canvas.acquire(undefined, createMockContext());
    expect(await stage([rawAward()])).toMatchObject({ ok: false });
    expect(canvasCount()).toBe(1);
  });
});

describe('a canvas', () => {
  const HOUR = 3_600_000;

  it('is found by its tenant only', async () => {
    const { canvasId } = await staged([rawAward()], {
      ctx: createMockContext({ tenantId: 'reef-lab' }),
    });
    const find = (tenantId: string) =>
      getCohortTables().find(canvasId, createMockContext({ tenantId }));
    expect(await find('other-lab')).toBeUndefined();
    expect((await find('reef-lab'))?.canvasId).toBe(canvasId);
    expect([canvasCount('reef-lab'), canvasCount()]).toEqual([1, 0]);
  });

  it('is kept alive by every look, for a day after the last one', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 1), toFake: ['Date'] });
    // A canvas service keeps the clock it was made with.
    await sql.restart({});
    const { canvasId } = await staged([rawAward()]);
    const find = () => getCohortTables().find(canvasId, createMockContext());
    vi.setSystemTime(Date.now() + 23 * HOUR);
    expect((await find())?.expiresAt).toBe('2026-12-02T23:00:00.000Z');
    vi.setSystemTime(Date.now() + 23 * HOUR);
    expect(await find()).toBeDefined();
    vi.setSystemTime(Date.now() + 24 * HOUR);
    expect(await find()).toBeUndefined();
  });

  it('that no canvas could be is an error, not a miss', async () => {
    await expect(getCohortTables().find('zyx', createMockContext())).rejects.toMatchObject({
      data: { reason: 'canvas_id_malformed' },
    });
  });
});

describe('the record of a set', () => {
  const recordsOf = ({ canvasId }: StagedTables, names: string[], ctx: Context) =>
    getCohortTables().cohortsOf(canvasId, names, ctx);

  it('is read back for both tables of the pair, and for no other', async () => {
    const ctx = createMockContext();
    const first = await staged([rawAward()], { filters: filtersOf({ aln: '47.050' }) });
    const second = await staged([rawAward()], {
      canvasId: first.canvasId,
      filters: filtersOf({ aln: '47.074' }),
    });
    for (const tables of [first, second]) await getCohortTables().open(tables, ctx);
    const names = [first.awardsTable, second.obligationsTable, second.awardsTable, 'awards_zyxzyx'];
    const records = await recordsOf(first, names, ctx);
    expect([...records].map(([name, { filters }]) => [name, filters.aln])).toEqual([
      [first.awardsTable, '47.050'],
      [second.obligationsTable, '47.074'],
      [second.awardsTable, '47.074'],
    ]);
  });

  it('stays as long as a canvas can, seven days', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 1), toFake: ['Date'] });
    const ctx = createMockContext();
    const tables = await staged([rawAward()]);
    await getCohortTables().open(tables, ctx);
    const names = [tables.awardsTable];
    vi.setSystemTime(Date.UTC(2026, 11, 7, 23, 59));
    expect((await recordsOf(tables, names, ctx)).size).toBe(1);
    vi.setSystemTime(Date.UTC(2026, 11, 8, 0, 1));
    expect((await recordsOf(tables, names, ctx)).size).toBe(0);
  });

  it('is not needed: a store that fails is logged and the canvas opened', async () => {
    const ctx = createMockContext();
    const tables = await staged([rawAward()]);
    vi.spyOn(ctx.state, 'set').mockRejectedValue(new TypeError('zyxStore is full'));
    const canvas = await getCohortTables().open(tables, ctx);
    expect(canvas?.canvasId).toBe(tables.canvasId);
    const { calls } = ctx.log as MockContextLogger;
    expect(calls).toMatchObject([{ data: { error: 'TypeError' }, level: 'warning' }]);
    expect(JSON.stringify(calls)).not.toContain('zyxStore');
  });

  it('is not written for a caller that has gone, who gets the abort', async () => {
    const controller = new AbortController();
    const ctx = createMockContext({ signal: controller.signal });
    const tables = await staged([rawAward()]);
    controller.abort();
    await expect(getCohortTables().open(tables, ctx)).rejects.toMatchObject({ name: 'AbortError' });
    expect((ctx.log as MockContextLogger).calls).toEqual([]);
  });

  it('of a canvas that expired is not written', async () => {
    const ctx = createMockContext();
    const tables = await staged([rawAward()]);
    await sql.canvas.drop(tables.canvasId, ctx);
    expect(await getCohortTables().open(tables, ctx)).toBeUndefined();
    expect((await recordsOf(tables, [tables.awardsTable], ctx)).size).toBe(0);
  });
});

it('SQL that is off has no tables to give', () => {
  initCohortTables(undefined);
  expect(findCohortTables()).toBeUndefined();
  expect(getCohortTables).toThrow('initCohortTables()');
});
