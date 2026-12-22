/**
 * @fileoverview Totals the money of a set of awards and breaks it down, over as many calls as the
 * set needs.
 * @module mcp-server/tools/definitions/analyze-funding.tool
 */

import { type Context, tool, z } from '@cyanheads/mcp-ts-core';
import { CanvasIdSchema } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { sqlGate } from '@/config/sql-gate.js';
import type { Breakdowns, Group, YearTotal } from '@/services/cohort/breakdowns.js';
import { Cohort } from '@/services/cohort/cohort.js';
import { type CohortTables, findCohortTables } from '@/services/cohort/cohort-tables.js';
import {
  type AppliedFilters,
  AppliedFiltersSchema,
  type AwardFilterInput,
  awardFilterShape,
  blankAsUnset,
  type NormalizedFilters,
  normalizeFilters,
  optionalText,
} from '@/services/nsf/award-filters.js';
import { toDollars } from '@/services/nsf/award-mapper.js';
import { agreesWith, REACHABLE_MATCHES, sumOfSizes } from '@/services/nsf/match-counts.js';
import type { CategoryCounts } from '@/services/nsf/nsf-client.js';
import { filterLookups, getNsfServices } from '@/services/nsf/nsf-services.js';
import type { OrganizationList } from '@/services/nsf/organizations.js';
import { clampLimit, limitInput, offsetInput } from '../clamp-limit.js';
import {
  dollars,
  field,
  INDIVIDUALS_LEFT_OUT,
  joinFields,
  renderAppliedFilters,
  renderNotice,
} from '../render-award.js';
import { renderTable } from '../render-table.js';

const NAME = 'nsf_analyze_funding';
const TOP_CAP = 500;

const awardCount = z.number().describe('Awards.');
const obligated = z.number().describe('Dollars, net of money NSF took back.');

const yearTotals = (description: string) =>
  z
    .array(
      z
        .object({
          fiscal_year: z.number().describe('Federal fiscal year, October through September.'),
          obligated,
          award_count: awardCount,
        })
        .describe('One year.'),
    )
    .optional()
    .describe(description);

const groupList = z.array(
  z
    .object({
      key: z.string().describe('Code or name, empty when NSF has none.'),
      label: z
        .string()
        .optional()
        .describe('What the key stands for, when that says more and NSF gives a name.'),
      award_count: awardCount,
      obligated,
    })
    .describe('One group.'),
);

const pagedGroups = (description: string) =>
  z
    .object({
      group_count: z.number().describe('Groups in the whole list.'),
      rows: groupList.describe('Groups from top_offset on, largest amount first.'),
    })
    .optional()
    .describe(description);

const OutputSchema = z.object({
  complete: z
    .boolean()
    .describe('Whether every award was read. Totals and breakdowns are present only then.'),
  cohort_total: z.number().describe("NSF's count of matching awards."),
  awards_read: z.number().describe('Awards read so far.'),
  cursor: z
    .string()
    .optional()
    .describe('For the next call, while there is more to read or to page.'),
  awards_totaled: z.number().optional().describe('Awards behind every figure below.'),
  unreadable_awards: z
    .array(z.string())
    .optional()
    .describe('Award numbers left out of every figure, because their money could not be read.'),
  obligated_total: z
    .number()
    .optional()
    .describe('Dollars NSF has committed to these awards over their whole life, net.'),
  unallocated_amount: z
    .number()
    .optional()
    .describe('Part of obligated_total that NSF does not split by year.'),
  median_obligated: z
    .number()
    .optional()
    .describe('Median dollars of an award. Absent without awards.'),
  terminated: z
    .object({ award_count: awardCount, obligated })
    .optional()
    .describe('Awards NSF ended early.'),
  by_obligation_year: yearTotals('Money by the year NSF committed it.'),
  by_award_year: yearTotals('Whole-life money by the year of the award date.'),
  by_directorate: groupList.optional().describe('Directorates by code, always whole.'),
  by_award_type: groupList.optional().describe('Kinds of award, always whole.'),
  by_division: pagedGroups('Divisions by code.'),
  by_program: pagedGroups('Managing programs by code, so each dollar counts once.'),
  by_awardee: pagedGroups(
    'Awardees by Unique Entity ID, or by name without one. People are one group, individuals.',
  ),
  by_state: pagedGroups("Awardee's state or territory."),
  next_top_offset: z
    .number()
    .optional()
    .describe('top_offset for the next rows of the four paged lists. Absent when none has more.'),
  dataset: z
    .object({
      canvas_id: z.string().describe('Canvas that holds both tables.'),
      awards_table: z.string().describe('Table with one row per award.'),
      obligations_table: z.string().describe('Table with one row per award and fiscal year.'),
      expires_at: z
        .string()
        .describe('When the canvas expires if it is not used again (ISO 8601).'),
    })
    .optional()
    .describe('SQL tables of the awards behind every figure. Absent when there are none.'),
});

type Output = z.infer<typeof OutputSchema>;

export const analyzeFundingTool = tool(NAME, {
  title: 'Total NSF funding',
  description:
    'Total NSF money for a set of awards and break it down by fiscal year, directorate, division, program, awardee, state, and award type. Takes the nsf_search_awards filters and needs at least one. It reads every matching award, up to 9,999, which can take most of a minute. A large set returns complete: false with a cursor and no totals; call again with that cursor to continue. Date filters choose awards, not dollars: obligated_total is the whole-life money of the chosen awards. For money obligated in one fiscal year, set award_date_from six fiscal years earlier (2018-10-01 for fiscal 2025), leave out award_date_to, and read that year in by_obligation_year. Figures are net of money NSF took back, so a past year can be lower than first reported. An obligation is money committed, not spent.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    ...awardFilterShape,
    top: limitInput(
      10,
      'Rows in each of by_division, by_program, by_awardee, and by_state. Default 10; a larger value returns at most 500 and says so.',
    ),
    top_offset: offsetInput(
      'Rows to skip in those four lists. Use next_top_offset with the cursor from the previous call.',
    ),
    cursor: optionalText(
      'Continues an unfinished count or pages the breakdowns of a finished one. Send it alone or with the same filters. Lasts 30 minutes after its last use.',
    ),
    canvas_id: z
      .preprocess(blankAsUnset, CanvasIdSchema.optional())
      .describe(
        sqlGate.offBecause === undefined
          ? 'Canvas from an earlier call, to stage this set beside that one for SQL.'
          : 'Leave this out. This installation has no canvas.',
      ),
  }),
  output: OutputSchema,
  enrichment: {
    applied_filters: AppliedFiltersSchema.describe(
      'Filters as understood, with codes resolved and defaults filled in.',
    ),
    notice: z.string().optional().describe('What to know about this result, or to try next.'),
  },
  enrichmentTrailer: {
    applied_filters: { render: renderAppliedFilters },
    notice: { render: renderNotice },
  },
  errors: [
    {
      reason: 'no_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Neither a filter nor a cursor was sent.',
      recovery: 'Send at least one filter, such as awardee_states or programs.',
    },
    {
      reason: 'cohort_too_large',
      code: JsonRpcErrorCode.ValidationError,
      when: '10,000 or more awards match.',
      recovery:
        'Split the set by start_date_from and start_date_to, which every award has, and add the results, or narrow it with a directorate or state.',
    },
    {
      reason: 'cursor_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The cursor expired, was displaced, belongs to another tenant, or the server restarted.',
      recovery:
        'Call nsf_analyze_funding again with the original filters and no cursor; the count starts over.',
    },
    {
      reason: 'cursor_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: "A filter sent with the cursor differs from the cursor's own.",
      recovery: 'Send the cursor alone to continue, or drop the cursor to analyze the new filters.',
    },
    {
      reason: 'canvas_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: false,
      when: 'canvas_id was sent and this installation has no canvas.',
      recovery: 'Call again without canvas_id; totals and breakdowns do not need one.',
    },
    {
      reason: 'canvas_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'canvas_id is unknown or expired, checked before reading any award.',
      recovery: 'Call again without canvas_id to start a new canvas.',
    },
    {
      reason: 'invalid_filter',
      code: JsonRpcErrorCode.ValidationError,
      when: "A filter value is malformed, unknown, ambiguous, missing its partner, or sent beside one it can't join.",
      recovery:
        'Correct the input named in the message and call again. nsf_list_reference lists the valid organization codes, award types, and assistance listings.',
    },
    {
      reason: 'unsupported_query',
      code: JsonRpcErrorCode.ValidationError,
      when: "query cannot be expressed in NSF's search, or holds contact details.",
      recovery:
        'Rewrite query using the message. Call nsf_list_reference with topic query_syntax for examples.',
    },
    {
      reason: 'unknown_program',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An entry in programs fits no program or initiative.',
      recovery:
        'Send one distinctive word of the name, since NSF shortens many, or a code. nsf_get_awards lists the codes of any award from the program.',
    },
    {
      reason: 'ambiguous_program',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A name in programs fits several codes.',
      recovery:
        'Call again with the code you mean from the message. Several of one kind match any of them.',
    },
    {
      reason: 'program_lookup_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: true,
      when: "NSF's program lookup failed and a name needed it.",
      recovery:
        'Retry in a few minutes, or send program codes, which need no lookup; nsf_get_awards lists the codes of any award from the program.',
    },
    {
      reason: 'limit_too_large',
      code: JsonRpcErrorCode.ValidationError,
      when: 'top is over the cap and NSF_CLAMP_LIMITS is false.',
      recovery:
        'Call again with top at or below the maximum in the message, then page with top_offset.',
    },
    {
      reason: 'nsf_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: true,
      thrownBy: 'service',
      when: 'NSF could not be reached, or answered with an HTTP error or a web page, or it sent a page without awards where there must be some.',
      recovery:
        'Retry the same call in a few minutes. NSF usually schedules maintenance between Friday night and Sunday noon.',
    },
    {
      reason: 'nsf_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      thrownBy: 'service',
      when: "NSF did not finish answering inside the call's time budget.",
      recovery:
        'Call nsf_analyze_funding again with the same cursor or filters; NSF is sometimes slow.',
    },
    {
      reason: 'nsf_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      retryable: true,
      thrownBy: 'service',
      when: "NSF answered 429, or this server's request queue is full.",
      recovery: 'Wait for retryAfter seconds, then retry the same call.',
    },
    {
      reason: 'nsf_rejected_request',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: false,
      thrownBy: 'service',
      when: 'NSF answered with an error notification.',
      recovery:
        'Remove the input the message names. If it names none, simplify query or drop filters one at a time, then call again.',
    },
    {
      reason: 'nsf_format_changed',
      code: JsonRpcErrorCode.SerializationError,
      retryable: false,
      thrownBy: 'service',
      when: 'A response, or the money on more than half the awards, did not have the expected shape.',
      recovery:
        "NSF's format changed, so a retry fails until this server is updated. Search or open the award at https://www.nsf.gov/awardsearch/ instead.",
    },
  ],

  async handler(input, ctx) {
    const { client, cohortReader, cohorts, organizations } = getNsfServices();
    const call = client.startCall(ctx);
    const { canvas_id: canvasId, cursor, top, top_offset: topOffset, ...filters } = input;

    const clamp = clampLimit({ cap: TOP_CAP, control: 'top', tool: NAME, value: top }, ctx);
    if (!clamp.ok) throw ctx.fail('limit_too_large', clamp.message);

    const sql = findCohortTables();
    if (canvasId !== undefined) {
      if (!sql)
        throw ctx.fail('canvas_unavailable', `There is no canvas because ${sqlGate.offBecause}.`);
      if (!(await sql.find(canvasId, ctx)))
        throw ctx.fail('canvas_not_found', 'This canvas is unknown or has expired.');
    }

    const normalize = async (wanted: AwardFilterInput) => {
      const result = await normalizeFilters(wanted, filterLookups(call));
      if (!result.ok) throw ctx.fail(result.reason, result.message, result.data, result.options);
      return result.filters;
    };

    let cohort: Cohort;
    if (cursor === undefined) {
      const normalized = await normalize(filters);
      const { applied, parameters } = normalized;
      if (parameters.awards.length === 0)
        throw ctx.fail('no_filter', 'There is no filter to choose awards by.');
      ctx.enrich({ applied_filters: applied });

      const { total } = await client.readAwards({ count: 0, parameters: parameters.awards }, call);
      if (total >= REACHABLE_MATCHES) {
        const counts = await client.countCategories(parameters.refine, call);
        const checked = counts && agreesWith(total, counts) ? counts : undefined;
        const hint = checked && narrowingHint(checked, await organizations.load(call));
        throw ctx.fail(
          'cohort_too_large',
          'Too many awards match for one analysis.',
          hint ? { recovery: { hint } } : undefined,
        );
      }
      cohort = new Cohort({ filters: normalized, input: filters, tenantId: ctx.tenantId, total });
    } else {
      const known = cohorts.find(cursor, ctx.tenantId);
      if (!known) throw ctx.fail('cursor_not_found', 'No analysis is kept under this cursor.');
      const sent = sentFilters(filters);
      if (
        Object.keys(sent).length > 0 &&
        !choosesSameAwards(await normalize({ ...known.input, ...sent }), known.filters)
      )
        throw ctx.fail('cursor_mismatch', "The filters are not the cursor's own.");
      ctx.enrich({ applied_filters: known.filters.applied });
      cohort = known;
    }

    const isPaging = cohort.isFinished;
    if (canvasId !== undefined) cohort.canvasId = canvasId;

    const arrived = await cohortReader.read(cohort, call);
    // A caller that has gone leaves the rows for the next call instead of tables nobody asked for.
    ctx.signal.throwIfAborted();
    const breakdowns = cohort.finish(
      sql &&
        ((awards, summary) => {
          if (awards.length === 0) return;
          // Behind a cursor another call may want the tables, so this caller can't stop them.
          const signal = cursor === undefined ? ctx.signal : undefined;
          cohort.tables = sql.stage({ awards, breakdowns: summary, cohort }, ctx, signal);
        }),
    );
    const page = { offset: topOffset, size: clamp.limit };
    const figures = breakdowns && toFigures(breakdowns, page);
    const hasMore = !figures || figures.next_top_offset !== undefined;
    if (hasMore) cohorts.keep(cohort);
    const tables =
      breakdowns && breakdowns.awardsTotaled > 0
        ? await tablesOf(cohort, { isPaging, sent: canvasId, sql }, ctx)
        : undefined;

    const shown = cohort.shownCounts;
    const notice = [
      clamp.notice,
      ...cohort.filters.notices,
      ...(breakdowns
        ? finishedNotices(cohort, breakdowns)
        : [
            arrived === 0 && cohort.hasUnread
              ? "No awards arrived before this call's time ran out. Call nsf_analyze_funding again with this cursor; if that reads none either, wait a few minutes."
              : `Read ${count(shown.awardsRead)} of ${count(shown.total)} awards. Call nsf_analyze_funding again with this cursor; totals come when every award has been read.`,
          ]),
      cohort.filters.applied.performance_district !== undefined && INDIVIDUALS_LEFT_OUT,
      figures?.next_top_offset !== undefined &&
        'Call again with this cursor and top_offset to read more rows of each breakdown.',
      tables?.notice,
    ]
      .filter(Boolean)
      .join(' ');
    if (notice) ctx.enrich({ notice });

    return {
      complete: breakdowns !== undefined,
      cohort_total: shown.total,
      awards_read: shown.awardsRead,
      cursor: hasMore ? cohort.cursor : undefined,
      ...figures,
      dataset: tables?.dataset,
    };
  },

  format: (result) => {
    const { by_award_year, by_obligation_year, dataset, terminated } = result;
    const figures = joinFields([
      field('Obligated', dollars(result.obligated_total)),
      field('Of that not split by year', dollars(result.unallocated_amount)),
      field('Median award', dollars(result.median_obligated)),
      field('Awards totaled', result.awards_totaled?.toString()),
    ]);
    const parts = [
      joinFields([
        field('Complete', result.complete ? 'yes' : 'no'),
        field('Matching awards', String(result.cohort_total)),
        field('Awards read', String(result.awards_read)),
      ]),
      figures,
      terminated &&
        joinFields([
          field('Terminated awards', String(terminated.award_count)),
          field('Obligated to them', dollars(terminated.obligated)),
        ]),
      field('Unreadable awards, left out', result.unreadable_awards?.join(', ')),
      by_obligation_year && renderYears('By year of obligation', by_obligation_year),
      by_award_year && renderYears('By year of award', by_award_year),
      result.by_directorate && renderGroups('By directorate', result.by_directorate),
      result.by_award_type && renderGroups('By award type', result.by_award_type),
      result.by_division && renderPage('By division', result.by_division),
      result.by_program && renderPage('By managing program', result.by_program),
      result.by_awardee && renderPage('By awardee', result.by_awardee),
      result.by_state && renderPage('By state', result.by_state),
      dataset &&
        joinFields([
          `**Canvas:** \`${dataset.canvas_id}\``,
          `**Awards table:** \`${dataset.awards_table}\``,
          `**Obligations table:** \`${dataset.obligations_table}\``,
          field('Expires', dataset.expires_at),
        ]),
      joinFields([
        result.cursor ? `**Cursor:** \`${result.cursor}\`` : '',
        field('Next top offset', result.next_top_offset?.toString()),
      ]),
    ];
    return [{ type: 'text', text: parts.filter(Boolean).join('\n\n') }];
  },
});

// --- Filters -------------------------------------------------------------------------------------

/** The filters a caller sent beside a cursor. A list of blanks is unset, like a blank string. */
function sentFilters(filters: AwardFilterInput): AwardFilterInput {
  return Object.fromEntries(
    Object.entries(filters).filter(([, value]) =>
      Array.isArray(value) ? value.some((member) => member.trim()) : value !== undefined,
    ),
  );
}

/** The filters that hold several codes, which NSF reads in any order. A comma elsewhere is text. */
const LISTS: ReadonlySet<string> = new Set<keyof AwardFilterInput>(['awardee_states', 'programs']);

/**
 * Whether two sets of filters ask NSF for the same awards, whatever the order of their lists, and
 * whether a program was sent by name or by code.
 */
function choosesSameAwards(a: NormalizedFilters, b: NormalizedFilters): boolean {
  const [first, second] = [a, b].map(({ parameters }) =>
    JSON.stringify(
      parameters.awards.map(({ input, name, value }) => [
        name,
        input && LISTS.has(input) ? value.split(',').sort() : value,
      ]),
    ),
  );
  return first === second;
}

/** Real numbers to narrow by, unless every match is in one directorate already. */
function narrowingHint(
  counts: CategoryCounts,
  organizations: OrganizationList,
): string | undefined {
  if (counts.directorate.length < 2) return;
  const list = counts.directorate
    .toSorted((a, b) => b.count - a.count)
    .map(
      ({ count: awards, key }) =>
        `${key === '' ? 'none given' : organizations.label(key).split(':', 1)[0]} ${count(awards)}`,
    )
    .join(', ');
  return `${count(sumOfSizes(counts))} awards match and this tool totals at most 9,999. Split the set by start_date_from and start_date_to, which every award has, and add the results. By directorate: ${list}.`;
}

// --- SQL tables ----------------------------------------------------------------------------------

/** The tables of a finished cohort while they can be queried, and what to say about them. */
async function tablesOf(
  cohort: Cohort,
  call: {
    /** Whether the cohort was finished before this call. */
    isPaging: boolean;
    /** The `canvas_id` of this call. */
    sent: string | undefined;
    sql: CohortTables | undefined;
  },
  ctx: Context,
): Promise<{ dataset?: Output['dataset']; notice: string }> {
  if (!call.sql || !cohort.tables)
    return {
      notice: `SQL tables are off because ${sqlGate.offBecause}; use top and top_offset for more rows.`,
    };
  const staging = await cohort.tables;
  ctx.signal.throwIfAborted();
  if (!staging.ok)
    return {
      notice: `The totals are complete, but the awards could not be staged for SQL: ${staging.reason}.`,
    };

  const { awardsTable, canvasId, isMoved, obligationsTable } = staging.tables;
  const canvas = await call.sql.open(staging.tables, ctx);
  if (!canvas)
    return {
      notice:
        'The SQL tables of this analysis expired with their canvas. Call nsf_analyze_funding again with its filters and no cursor to stage them anew.',
    };
  if (call.isPaging) {
    const there = new Set((await canvas.describe({ signal: ctx.signal })).map(({ name }) => name));
    if (!there.has(awardsTable) || !there.has(obligationsTable))
      return {
        notice:
          'A SQL table of this analysis was dropped. Call nsf_analyze_funding again with its filters and no cursor to stage both anew.',
      };
  }
  const notices = [
    'Use nsf_dataframe_describe, then nsf_dataframe_query, for other breakdowns.',
    isMoved &&
      !call.isPaging &&
      'The canvas these tables were meant for expired, so they are on a new one.',
    call.sent !== undefined &&
      call.sent !== canvasId &&
      (call.isPaging || !isMoved) &&
      'The tables stay on the canvas in dataset, where they were staged when the last award was read; the canvas_id sent was not used.',
  ];
  return {
    dataset: {
      canvas_id: canvasId,
      awards_table: awardsTable,
      obligations_table: obligationsTable,
      expires_at: canvas.expiresAt,
    },
    notice: notices.filter(Boolean).join(' '),
  };
}

// --- Results -------------------------------------------------------------------------------------

function toFigures(breakdowns: Breakdowns, { offset, size }: { offset: number; size: number }) {
  const { byAwardee, byDivision, byProgram, byState } = breakdowns;
  const pageOf = (groups: Group[]) => ({
    group_count: groups.length,
    rows: groups.slice(offset, offset + size).map(toGroup),
  });
  const longest = Math.max(
    ...[byAwardee, byDivision, byProgram, byState].map((groups) => groups.length),
  );
  return {
    awards_totaled: breakdowns.awardsTotaled,
    unreadable_awards: breakdowns.unreadable,
    obligated_total: breakdowns.cents / 100,
    unallocated_amount: breakdowns.unallocatedCents / 100,
    median_obligated: toDollars(breakdowns.medianCents),
    terminated: {
      award_count: breakdowns.terminated.awardCount,
      obligated: breakdowns.terminated.cents / 100,
    },
    by_obligation_year: breakdowns.byObligationYear.map(toYear),
    by_award_year: breakdowns.byAwardYear.map(toYear),
    by_directorate: breakdowns.byDirectorate.map(toGroup),
    by_award_type: breakdowns.byAwardType.map(toGroup),
    by_division: pageOf(byDivision),
    by_program: pageOf(byProgram),
    by_awardee: pageOf(byAwardee),
    by_state: pageOf(byState),
    next_top_offset: longest > offset + size ? offset + size : undefined,
  } satisfies Partial<Output>;
}

const toGroup = ({ awardCount: awards, cents, key, label }: Group) => ({
  key,
  label,
  award_count: awards,
  obligated: cents / 100,
});

const toYear = ({ awardCount: awards, cents, fiscalYear }: YearTotal) => ({
  fiscal_year: fiscalYear,
  obligated: cents / 100,
  award_count: awards,
});

function finishedNotices(cohort: Cohort, breakdowns: Breakdowns): (string | false)[] {
  const { applied, noMatchHints } = cohort.filters;
  const shown = cohort.shownCounts;
  if (shown.total === 0) return ['No awards match.', ...noMatchHints];
  const { coFunded, undatedCount, unreadable } = breakdowns;
  return [
    applied.person_last_name !== undefined &&
      'Matches are by name and can mix different people, so this is not yet the total of one person; narrow it by awardee or division.',
    unreadable.length > 0 &&
      `${awards(unreadable.length)} left out of every figure, because NSF's money field could not be read: ${unreadable.join(', ')}. See ${unreadable.length === 1 ? 'it' : 'each'} at its nsf.gov award page.`,
    (applied.award_date_from ?? applied.award_date_to) !== undefined &&
      'These totals are the whole-life money of awards dated in that window. by_obligation_year covers only those awards, so a fiscal year in it is complete only when the window starts six fiscal years earlier and runs through today.',
    coFunded.awardCount > 0 &&
      `${count(coFunded.awardCount)} of these awards (${compactDollars(coFunded.cents / 100)}) ${coFunded.awardCount === 1 ? 'is' : 'are'} managed by another program and only co-funded by ${isOneProgram(applied) ? 'this one' : 'the ones in programs'}; by_program shows them.`,
    undatedCount > 0 && `${awards(undatedCount)} missing from by_award_year, having no award date.`,
    cohort.isOffCount &&
      `NSF's list changed or its count was off while this was read: ${count(shown.awardsRead)} of ${count(shown.total)} awards were read.`,
  ];
}

const isOneProgram = ({ programs = [] }: AppliedFilters) =>
  programs.filter(({ kind }) => kind === 'program').length === 1;

const count = (value: number) => value.toLocaleString('en-US');

/** `1 award is`, `2 awards are`. */
const awards = (value: number) => (value === 1 ? '1 award is' : `${count(value)} awards are`);

/** `$63.5M`. */
function compactDollars(amount: number): string {
  return amount.toLocaleString('en-US', {
    currency: 'USD',
    maximumFractionDigits: 1,
    notation: 'compact',
    style: 'currency',
  });
}

// --- Markdown ------------------------------------------------------------------------------------

type OutputGroup = NonNullable<Output['by_directorate']>[number];

function renderYears(title: string, years: NonNullable<Output['by_award_year']>): string {
  return renderFigures(
    `**${title}**`,
    ['Fiscal year', 'Obligated', 'Awards'],
    years.map((year) => [
      String(year.fiscal_year),
      dollars(year.obligated),
      String(year.award_count),
    ]),
  );
}

function renderPage(title: string, list: NonNullable<Output['by_state']>): string {
  return renderGroups(title, list.rows, list.group_count);
}

function renderGroups(title: string, groups: OutputGroup[], groupCount = groups.length): string {
  return renderFigures(
    `**${title}** (groups: ${groupCount})`,
    ['Key', 'Label', 'Obligated', 'Awards'],
    groups.map((group) => [
      escapeMarkdownInline(group.key),
      escapeMarkdownInline(group.label ?? ''),
      dollars(group.obligated),
      String(group.award_count),
    ]),
  );
}

/** A heading with its table, whose last two columns are amounts and counts. */
function renderFigures(heading: string, columns: string[], rows: string[][]): string {
  return rows.length === 0 ? heading : `${heading}\n\n${renderTable(columns, rows, 2)}`;
}
