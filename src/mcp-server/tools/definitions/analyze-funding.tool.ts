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
import { queriesOf, refusalOf } from '@/services/cohort/fiscal-year-set.js';
import {
  AppliedFiltersSchema,
  type AwardFilterInput,
  awardFilterShape,
  blankAsUnset,
  type NormalizedFilters,
  normalizeFilters,
  optionalText,
} from '@/services/nsf/award-filters.js';
import { toDollars } from '@/services/nsf/award-mapper.js';
import {
  agreesWith,
  MOST_TOTALED,
  REACHABLE_MATCHES,
  sumOfSizes,
} from '@/services/nsf/match-counts.js';
import type { NsfParameter } from '@/services/nsf/nsf-client.js';
import { filterLookups, getNsfServices } from '@/services/nsf/nsf-services.js';
import {
  count,
  finishedNotices,
  NARROW_YEAR,
  narrowingHint,
  ONE_DAY,
  SPLIT_BY_START,
} from '../analysis-notices.js';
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
  fiscal_year: z
    .number()
    .optional()
    .describe(
      'The one fiscal year whose money the figures count. Absent when they count the whole life of each award.',
    ),
  cohort_total: z
    .number()
    .describe(
      "NSF's count of matching awards; with fiscal_year, of those that can have money in it. At 10,000 with none read, more can match.",
    ),
  awards_read: z.number().describe('Awards read so far.'),
  cursor: z
    .string()
    .optional()
    .describe('For the next call, while there is more to read or to page.'),
  awards_totaled: z
    .number()
    .optional()
    .describe(
      'Awards the figures count. With fiscal_year, those with money in it, without any whose additions and cuts in that year cancel out.',
    ),
  unreadable_awards: z
    .array(z.string())
    .optional()
    .describe('Award numbers left out of every figure, because their money could not be read.'),
  obligated_total: z
    .number()
    .optional()
    .describe(
      'Dollars NSF has committed to these awards, net: over their whole life, or in fiscal_year alone.',
    ),
  unallocated_amount: z
    .number()
    .optional()
    .describe('Part of obligated_total that NSF does not split by year. Absent with fiscal_year.'),
  unsplit_awards: z
    .object({
      award_count: awardCount,
      obligated: z.number().describe('Dollars over their whole life.'),
    })
    .optional()
    .describe(
      'Only with fiscal_year: awards whose money NSF does not split by year. Some of it can belong to that year. In no other figure.',
    ),
  median_obligated: z
    .number()
    .optional()
    .describe('Median dollars of an award. Absent without awards.'),
  terminated: z
    .object({ award_count: awardCount, obligated })
    .optional()
    .describe('Awards NSF ended early.'),
  collaborative_awards: z
    .number()
    .optional()
    .describe(
      'Totaled awards whose title carries an NSF collaborative marker. NSF funds each institution on a collaborative project as a separate award, so projects are fewer than awards.',
    ),
  by_obligation_year: yearTotals(
    'Money by the year NSF committed it. With fiscal_year, that year alone.',
  ),
  by_award_year: yearTotals(
    'Money by the year of the award date, whenever it was committed. With fiscal_year, only the money of that year.',
  ),
  by_directorate: groupList.optional().describe('Directorates by code, always whole.'),
  by_award_type: groupList.optional().describe('Kinds of award, always whole.'),
  by_division: pagedGroups(
    'Divisions by code. One field can have two rows, an old code and a 2026 one.',
  ),
  by_program: pagedGroups('Managing programs by code, so each dollar counts once.'),
  by_awardee: pagedGroups(
    'Awardees by Unique Entity ID, or by name without one. An award without a UEI joins a UEI row when its name and state match exactly one UEI in the set without conflicting countries, so a UEI row can hold more awards than awardee_uei returns. People are one group, individuals.',
  ),
  by_state: pagedGroups("Awardee's state or territory."),
  largest_awards: z
    .object({
      award_count: z.number().describe('Awards in the whole list, 500 at most.'),
      rows: z
        .array(
          z
            .object({
              id: z.string().describe('Award number, for nsf_get_awards.'),
              title: z.string().optional().describe('Title. Absent when NSF has none.'),
              awardee: z
                .string()
                .optional()
                .describe('Organization that holds it. Absent for an award to an individual.'),
              award_date: z.string().optional().describe('Day NSF made it, when known.'),
              obligated,
              terminated: z.boolean().describe('Whether NSF ended it early.'),
            })
            .describe('One award.'),
        )
        .describe('Awards from top_offset on, largest amount first.'),
    })
    .optional()
    .describe('The largest of the awards behind obligated_total, by the money it counts.'),
  next_top_offset: z
    .number()
    .optional()
    .describe('top_offset for the next rows of the five paged lists. Absent when none has more.'),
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
    .describe(
      'SQL tables of the awards behind every figure. With fiscal_year they still hold whole lives, and leave out unsplit_awards. Absent when there are none.',
    ),
});

type Output = z.infer<typeof OutputSchema>;

export const analyzeFundingTool = tool(NAME, {
  title: 'Total NSF funding',
  description:
    'Total NSF money for a set of awards, break it down by fiscal year, directorate, division, program, awardee, state, and award type, and list the largest awards. Takes the nsf_search_awards filters and fiscal_year, and needs at least one of them. It reads every matching award, up to 25,000, and one call can take most of a minute. A large set takes several calls: until the last, each returns complete: false with a cursor and no totals; call again with that cursor to continue. Figures are the whole-life money of the chosen awards, and date filters choose awards, not dollars. For the money of one fiscal year, such as which institutions got the most in 2025, send fiscal_year instead of a date filter; every figure then counts that year alone. For a trend over several years, set expiration_date_from to the first day of the first one (2020-10-01 for fiscal 2021), leave out every other date filter and status, and read by_obligation_year. Figures are net of money NSF took back, so a past year can be lower than first reported. An obligation is money committed, not spent.',
  annotations: { readOnlyHint: true, openWorldHint: true },
  input: z.object({
    ...awardFilterShape,
    fiscal_year: z
      .preprocess(blankAsUnset, z.number().int().optional())
      .describe(
        'Count only money committed in this federal fiscal year, from 1978 to the one in progress. Fiscal 2025 is 2024-10-01 to 2025-09-30. It chooses awards by their dates itself, so it cannot be sent with a date filter or with status active or expired.',
      ),
    top: limitInput(
      10,
      'Rows in each of by_division, by_program, by_awardee, by_state, and largest_awards. Default 10; a larger value returns at most 500 and says so.',
    ),
    top_offset: offsetInput(
      'Rows to skip in those five lists. Use next_top_offset with the cursor from the previous call.',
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
      when: 'Neither a filter, fiscal_year, nor a cursor was sent.',
      recovery: 'Send at least one filter, such as awardee_states or programs.',
    },
    {
      reason: 'cohort_too_large',
      code: JsonRpcErrorCode.ValidationError,
      when: 'More than 25,000 awards match, or 10,000 or more of them start on one day.',
      recovery: `${SPLIT_BY_START} Or narrow the set with a directorate or state.`,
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
      when: "A filter or fiscal_year sent with the cursor differs from the cursor's own.",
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
    const {
      canvas_id: canvasId,
      cursor,
      fiscal_year: fiscalYear,
      top,
      top_offset: topOffset,
      ...filters
    } = input;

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
      const result = await normalizeFilters(wanted, filterLookups(call), fiscalYear);
      if (!result.ok) throw ctx.fail(result.reason, result.message, result.data, result.options);
      return result.filters;
    };

    const tooLarge = (hint: string | undefined) =>
      ctx.fail(
        'cohort_too_large',
        'Too many awards match for one analysis.',
        hint ? { recovery: { hint } } : undefined,
      );

    let cohort: Cohort;
    if (cursor === undefined) {
      const refusal = fiscalYear === undefined ? undefined : refusalOf(fiscalYear, filters);
      if (refusal !== undefined) throw ctx.fail('invalid_filter', refusal);
      const normalized = await normalize(filters);
      const { applied, parameters } = normalized;
      if (parameters.awards.length === 0 && fiscalYear === undefined)
        throw ctx.fail('no_filter', 'There is no filter to choose awards by.');
      ctx.enrich({ applied_filters: applied });

      const queries =
        fiscalYear === undefined
          ? { awards: [parameters.awards], refine: parameters.refine }
          : queriesOf(fiscalYear, parameters);
      const countOf = async (query: NsfParameter[]) =>
        (await client.readAwards({ count: 0, parameters: query }, call)).total;
      const parts = await Promise.all(
        queries.awards.map(async (query) => ({ parameters: query, total: await countOf(query) })),
      );
      const [main, ...odd] = parts;
      // Nearly all the money of a year is in its main part, and NSF can count 0 when it fails.
      if (main?.total === 0 && odd.some(({ total }) => total > 0))
        main.total = await countOf(main.parameters);
      if (parts.some(({ total }) => total >= REACHABLE_MATCHES)) {
        // The real count, which saves a set that is far too large the search for its windows.
        const counts = await client.countCategories(queries.refine, call);
        const others = odd.reduce((sum, { total }) => sum + total, 0);
        if (counts && agreesWith(REACHABLE_MATCHES, counts)) {
          const matches = sumOfSizes(counts) + others;
          if (matches > MOST_TOTALED)
            throw tooLarge(
              narrowingHint({ counts, fiscalYear, matches }, await organizations.load(call)),
            );
        }
      }
      cohort = new Cohort({
        filters: normalized,
        fiscalYear,
        input: filters,
        parts,
        tenantId: ctx.tenantId,
      });
    } else {
      const known = cohorts.find(cursor, ctx.tenantId);
      if (!known) throw ctx.fail('cursor_not_found', 'No analysis is kept under this cursor.');
      const sent = sentFilters(filters);
      if (
        // Before the filters are put together, which for another year could make a refused pair.
        (fiscalYear !== undefined && fiscalYear !== known.fiscalYear) ||
        (Object.keys(sent).length > 0 &&
          !choosesSameAwards(await normalize({ ...known.input, ...sent }), known.filters))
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
    const { excess } = cohort.windows;
    if (excess) {
      const general = excess === 'day' ? ONE_DAY : undefined;
      throw tooLarge(cohort.fiscalYear === undefined ? general : NARROW_YEAR);
    }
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
      ...(shown.total > 0 ? cohort.filters.matchNotices : []),
      ...(breakdowns
        ? finishedNotices(cohort, breakdowns)
        : [
            !cohort.isCounted
              ? 'At least 10,000 awards match, and NSF had not finished counting them when this call ended. Call nsf_analyze_funding again with this cursor to go on.'
              : arrived === 0 && cohort.hasUnread
                ? "No awards arrived before this call's time ran out. Call nsf_analyze_funding again with this cursor; if that reads none either, wait a few minutes."
                : `Read ${count(shown.awardsRead)} of ${count(shown.total)} awards. Call nsf_analyze_funding again with this cursor; totals come when every award has been read.`,
          ]),
      cohort.filters.applied.performance_district !== undefined && INDIVIDUALS_LEFT_OUT,
      figures?.next_top_offset !== undefined &&
        `Some lists have more rows: call again with this cursor and top_offset ${figures.next_top_offset}.`,
      tables?.notice,
    ]
      .filter(Boolean)
      .join(' ');
    if (notice) ctx.enrich({ notice });

    return {
      complete: breakdowns !== undefined,
      fiscal_year: cohort.fiscalYear,
      cohort_total: shown.total,
      awards_read: shown.awardsRead,
      cursor: hasMore ? cohort.cursor : undefined,
      ...figures,
      dataset: tables?.dataset,
    };
  },

  format: (result) => {
    const { by_award_year, by_obligation_year, dataset, terminated, unsplit_awards } = result;
    const figures = joinFields([
      field('Obligated', dollars(result.obligated_total)),
      field('Of that not split by year', dollars(result.unallocated_amount)),
      field('Median award', dollars(result.median_obligated)),
      field('Awards totaled', result.awards_totaled?.toString()),
      field('Collaborative awards', result.collaborative_awards?.toString()),
    ]);
    const parts = [
      joinFields([
        field('Complete', result.complete ? 'yes' : 'no'),
        field('Fiscal year', result.fiscal_year?.toString()),
        field('Matching awards', String(result.cohort_total)),
        field('Awards read', String(result.awards_read)),
      ]),
      figures,
      terminated &&
        joinFields([
          field('Terminated awards', String(terminated.award_count)),
          field('Obligated to them', dollars(terminated.obligated)),
        ]),
      unsplit_awards &&
        joinFields([
          field('Awards not split by year, left out', String(unsplit_awards.award_count)),
          field('Obligated to them over their whole life', dollars(unsplit_awards.obligated)),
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
      result.largest_awards && renderLargest(result.largest_awards),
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
  const { fiscalYear } = cohort;
  const notices = [
    'Use nsf_dataframe_describe, then nsf_dataframe_query, for other breakdowns.',
    fiscalYear !== undefined &&
      `The tables hold the whole life of each award, so for fiscal ${fiscalYear} alone filter ${obligationsTable} by fiscal_year = ${fiscalYear}.`,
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
  const { byAwardee, byDivision, byProgram, byState, largest } = breakdowns;
  const pageOf = (groups: Group[]) => ({
    group_count: groups.length,
    rows: groups.slice(offset, offset + size).map(toGroup),
  });
  const longest = Math.max(
    ...[byAwardee, byDivision, byProgram, byState, largest].map((list) => list.length),
  );
  return {
    awards_totaled: breakdowns.awardsTotaled,
    unreadable_awards: breakdowns.unreadable,
    obligated_total: breakdowns.cents / 100,
    unallocated_amount: toDollars(breakdowns.unallocatedCents),
    unsplit_awards: breakdowns.unsplit && toAwardTotal(breakdowns.unsplit),
    median_obligated: toDollars(breakdowns.medianCents),
    terminated: toAwardTotal(breakdowns.terminated),
    collaborative_awards: breakdowns.collaborativeAwards,
    by_obligation_year: breakdowns.byObligationYear.map(toYear),
    by_award_year: breakdowns.byAwardYear.map(toYear),
    by_directorate: breakdowns.byDirectorate.map(toGroup),
    by_award_type: breakdowns.byAwardType.map(toGroup),
    by_division: pageOf(byDivision),
    by_program: pageOf(byProgram),
    by_awardee: pageOf(byAwardee),
    by_state: pageOf(byState),
    largest_awards: {
      award_count: largest.length,
      rows: largest.slice(offset, offset + size).map((award) => ({
        id: award.id,
        title: award.title,
        awardee: award.awardee,
        award_date: award.awardDate,
        obligated: award.cents / 100,
        terminated: award.terminated,
      })),
    },
    next_top_offset: longest > offset + size ? offset + size : undefined,
  } satisfies Partial<Output>;
}

const toAwardTotal = ({ awardCount: awards, cents }: Breakdowns['terminated']) => ({
  award_count: awards,
  obligated: cents / 100,
});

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

function renderLargest({ award_count, rows }: NonNullable<Output['largest_awards']>): string {
  return renderFigures(
    `**Largest awards** (awards: ${award_count})`,
    ['Award', 'Title', 'Awardee', 'Award date', 'Terminated', 'Obligated'],
    rows.map((award) => [
      escapeMarkdownInline(award.id),
      escapeMarkdownInline(award.title ?? ''),
      escapeMarkdownInline(award.awardee ?? ''),
      award.award_date ?? '',
      award.terminated ? 'yes' : 'no',
      dollars(award.obligated),
    ]),
    1,
  );
}

/** A heading with its table, whose last `figures` columns are amounts and counts. */
function renderFigures(heading: string, columns: string[], rows: string[][], figures = 2): string {
  return rows.length === 0 ? heading : `${heading}\n\n${renderTable(columns, rows, figures)}`;
}
