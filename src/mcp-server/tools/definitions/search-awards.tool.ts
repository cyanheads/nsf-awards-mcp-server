/**
 * @fileoverview Searches NSF awards with filters, with optional counts over every match.
 * @module mcp-server/tools/definitions/search-awards.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import {
  AppliedFiltersSchema,
  awardFilterShape,
  blankAsUnset,
  normalizeFilters,
  optionalChoice,
} from '@/services/nsf/award-filters.js';
import { AwardSummarySchema, isPerson, toSummary } from '@/services/nsf/award-mapper.js';
import { countryName } from '@/services/nsf/countries.js';
import {
  agreesWith,
  countRows,
  REACHABLE_MATCHES,
  sumOfSizes,
} from '@/services/nsf/match-counts.js';
import type { CategoryCounts } from '@/services/nsf/nsf-client.js';
import { filterLookups, getNsfServices } from '@/services/nsf/nsf-services.js';
import type { OrganizationList } from '@/services/nsf/organizations.js';
import { AWARD_TYPE_CODES, SIZE_BANDS, STATES } from '@/services/nsf/reference-data.js';
import { clampLimit, limitInput, offsetInput } from '../clamp-limit.js';
import {
  INDIVIDUALS_LEFT_OUT,
  renderAppliedFilters,
  renderNotice,
  renderSummary,
  unreadableMoneyNotice,
} from '../render-award.js';
import { renderTable } from '../render-table.js';

const NAME = 'nsf_search_awards';
const LIMIT_CAP = 250;
const SORTS = ['newest', 'award_number'] as const;

const facet = (description: string) =>
  z
    .array(
      z
        .object({
          key: z.string().describe('Code, empty when NSF has none.'),
          label: z.string().describe('What the code stands for.'),
          count: z.number().describe('Matching awards.'),
        })
        .describe('One value.'),
    )
    .describe(description);

const FacetsSchema = z.object({
  by_state: facet("Awardee's state or territory."),
  by_country: facet(
    "Awardee's country, by FIPS 10-4 code. To list its awards, send the label as awardee_country, not the key, which is often another country in ISO 3166.",
  ),
  by_directorate: facet('Directorate.'),
  by_award_type: facet('Kind of award.'),
  by_size_band: facet("Size, by NSF's reported figure."),
});

type Facets = z.infer<typeof FacetsSchema>;

const FACET_TITLES = {
  by_state: 'State',
  by_country: 'Country',
  by_directorate: 'Directorate',
  by_award_type: 'Award type',
  by_size_band: 'Size',
} as const satisfies Record<keyof Facets, string>;

export const searchAwardsTool = tool(NAME, {
  title: 'Search NSF awards',
  description:
    'Search US National Science Foundation awards (grants, cooperative agreements, contracts, fellowships) from the 1950s on by topic, person, institution, place, program, directorate, award type, size, status, or date. Filters combine with AND. query reads titles and abstracts only, and awards before about 1990 rarely have an abstract. Results are ordered by start date or award number, never by relevance, so narrow with filters instead of treating the first rows as the best matches. Set facets to count every match by state, country, directorate, award type, and size. NSF serves only the first 10,000 matches of a search. For dollar totals use nsf_analyze_funding; for full records use nsf_get_awards.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    ...awardFilterShape,
    sort: optionalChoice(
      SORTS,
      'newest is latest start date first; its pages can repeat or miss an award. award_number is stable, for reading a whole list; awards from before 2000 come last.',
    ),
    facets: z
      .preprocess(blankAsUnset, z.boolean().default(false))
      .describe('Also count every match by state, country, directorate, award type, and size.'),
    offset: offsetInput('Matches to skip. Use next_offset from the previous page.'),
    limit: limitInput(
      25,
      'Awards to return. Default 25; a larger value returns at most 250 and says so.',
    ),
  }),
  output: z.object({
    total: z
      .number()
      .describe('Awards matching the filters. Past 3,000 the count can be off slightly.'),
    total_is_lower_bound: z
      .boolean()
      .describe('True when NSF stopped counting at 10,000 and more may match.'),
    awards: z.array(AwardSummarySchema).describe('Matching awards on this page.'),
    next_offset: z
      .number()
      .optional()
      .describe('Offset of the next page. Absent when no more can be read.'),
    facets: FacetsSchema.optional().describe('Counts over every match, when asked for.'),
  }),
  enrichment: {
    applied_filters: AppliedFiltersSchema.extend({
      sort: z.enum(SORTS).describe('Order of the results.'),
    }).describe('Filters as understood, with codes resolved and defaults filled in.'),
    notice: z.string().optional().describe('What to know about this result, or to try next.'),
  },
  enrichmentTrailer: {
    applied_filters: { render: renderAppliedFilters },
    notice: { render: renderNotice },
  },
  errors: [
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
      when: 'limit is over the cap and NSF_CLAMP_LIMITS is false.',
      recovery:
        'Call again with limit at or below the maximum in the message, then page with next_offset.',
    },
    {
      reason: 'nsf_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: true,
      thrownBy: 'service',
      when: 'NSF could not be reached, or answered with an HTTP error or a web page.',
      recovery:
        'Retry the same call in a few minutes. NSF usually schedules maintenance between Friday night and Sunday noon.',
    },
    {
      reason: 'nsf_timeout',
      code: JsonRpcErrorCode.Timeout,
      retryable: true,
      thrownBy: 'service',
      when: "NSF did not finish answering inside the call's time budget.",
      recovery: 'Retry with a smaller limit.',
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
      when: 'A response did not have the expected shape.',
      recovery:
        "NSF's format changed, so a retry fails until this server is updated. Search or open the award at https://www.nsf.gov/awardsearch/ instead.",
    },
  ],

  async handler(input, ctx) {
    const { client, organizations } = getNsfServices();
    const call = client.startCall(ctx);
    const { facets: wantsFacets, offset } = input;
    const sort = input.sort ?? 'newest';

    const clamp = clampLimit(
      { cap: LIMIT_CAP, control: 'limit', tool: NAME, value: input.limit },
      ctx,
    );
    if (!clamp.ok) throw ctx.fail('limit_too_large', clamp.message);
    const result = await normalizeFilters(input, filterLookups(call));
    if (!result.ok) throw ctx.fail(result.reason, result.message, result.data, result.options);
    const { applied, matchNotices, noMatchHints, notices, parameters } = result.filters;
    ctx.enrich({ applied_filters: { ...applied, sort } });

    const inDistrict = applied.performance_district !== undefined;
    const isReachable = offset < REACHABLE_MATCHES;
    const awardParameters =
      sort === 'award_number'
        ? [...parameters.awards, { input: 'sort', name: 'sortKey', value: 'awardNumber' }]
        : parameters.awards;
    const [page, earlyCounts] = await Promise.all([
      client.readAwards(
        {
          count: isReachable ? Math.min(clamp.limit, REACHABLE_MATCHES - offset) : 0,
          offset: isReachable ? offset : 0,
          parameters: awardParameters,
        },
        call,
      ),
      wantsFacets && !inDistrict ? client.countCategories(parameters.refine, call) : undefined,
    ]);

    /*
     * The filter leaves out fellowships, but some people hold an award of another type, and NSF
     * counts those. In a set small enough to single one out, everything is read and counted here.
     */
    const isCountedHere = inDistrict && page.total <= LIMIT_CAP;
    const everyRow = !isCountedHere
      ? []
      : page.rows.length === page.total
        ? page.rows
        : (await client.readAwards({ count: page.total, parameters: awardParameters }, call)).rows;
    const organizationRows = everyRow.filter((row) => !isPerson(row));

    const stoppedCounting = page.total >= REACHABLE_MATCHES;
    const counts =
      earlyCounts ??
      (!isCountedHere && (stoppedCounting || (wantsFacets && inDistrict))
        ? await client.countCategories(parameters.refine, call)
        : undefined);
    const agreed = counts && agreesWith(page.total, counts) ? counts : undefined;
    const checked = isCountedHere ? countRows(organizationRows) : agreed;
    const counted = stoppedCounting && agreed ? sumOfSizes(agreed) : page.total;
    const total = isCountedHere ? organizationRows.length : counted;
    const totalIsLowerBound = stoppedCounting && !agreed;

    const rowsAsSent = isCountedHere
      ? organizationRows.slice(offset, offset + clamp.limit)
      : page.rows;
    const rows = inDistrict ? rowsAsSent.filter((row) => !isPerson(row)) : rowsAsSent;
    const position = offset + rowsAsSent.length;
    const hasMore = position < total || totalIsLowerBound;
    const nextOffset =
      hasMore && rowsAsSent.length > 0 && position < REACHABLE_MATCHES ? position : undefined;

    const all: (string | false | undefined)[] = [
      clamp.notice,
      ...notices,
      ...(total === 0 ? ['No awards match.', ...noMatchHints] : matchNotices),
      hasMore && position >= REACHABLE_MATCHES
        ? 'NSF serves only the first 10,000 matches. Split the search by start_date_from and start_date_to to reach the rest; only a part without start_date_from holds the awards whose start date NSF does not know.'
        : total > 0 && offset >= total && 'offset is past the last match; total is still correct.',
      nextOffset !== undefined &&
        sort === 'newest' &&
        'Pages in this order can repeat or miss an award. For a complete list, use sort award_number.',
      total > 0 &&
        applied.person_last_name !== undefined &&
        'Matches are by name and can mix different people; compare pi_id (for the lead investigator), awardee, and field.',
      inDistrict && INDIVIDUALS_LEFT_OUT,
      inDistrict &&
        !isCountedHere &&
        'total can still count a few of them, so a page can hold fewer awards than limit.',
      unreadableMoneyNotice(rows),
      wantsFacets &&
        !checked &&
        "Counts by category are unavailable: NSF's counting service failed or disagreed with the search.",
      totalIsLowerBound &&
        !wantsFacets &&
        'NSF stops counting at 10,000 and its counting service gave no better figure, so total is a minimum.',
    ];
    const notice = all.filter(Boolean).join(' ');
    if (notice) ctx.enrich({ notice });

    return {
      total,
      total_is_lower_bound: totalIsLowerBound,
      awards: rows.map(toSummary),
      next_offset: nextOffset,
      facets:
        wantsFacets && checked ? toFacets(checked, await organizations.load(call)) : undefined,
    };
  },

  format: ({ awards, facets, next_offset, total, total_is_lower_bound }) => {
    const parts = [
      `**Total:** ${total_is_lower_bound ? 'at least ' : ''}${total.toLocaleString('en-US')} (lower bound: ${total_is_lower_bound ? 'yes' : 'no'}) · **On this page:** ${awards.length}${next_offset === undefined ? '' : ` · **Next offset:** ${next_offset}`}`,
    ];
    if (facets) parts.push(...renderFacets(facets));
    parts.push(...awards.map(renderSummary));
    return [{ type: 'text', text: parts.join('\n\n') }];
  },
});

function toFacets(counts: CategoryCounts, organizations: OrganizationList): Facets {
  const awardTypes = new Map<string, string>(
    Object.entries(AWARD_TYPE_CODES).map(([name, code]) => [code, name]),
  );
  const labeled = (
    buckets: CategoryCounts[keyof CategoryCounts],
    label: (key: string) => string | undefined,
  ) =>
    buckets.map(({ count, key }) => ({
      key,
      label: key === '' ? 'Not given' : (label(key) ?? key),
      count,
    }));
  return {
    by_state: labeled(counts.state, (key) => STATES.get(key)),
    by_country: labeled(counts.country, countryName),
    by_directorate: labeled(counts.directorate, (key) => organizations.label(key)),
    by_award_type: labeled(counts.awardType, (key) => awardTypes.get(key)),
    by_size_band: labeled(counts.sizeBand, (key) => SIZE_BANDS.get(key)),
  };
}

function renderFacets(facets: Facets): string[] {
  return (Object.keys(FACET_TITLES) as (keyof Facets)[]).map((name) =>
    renderTable(
      [FACET_TITLES[name], 'Code', 'Awards'],
      facets[name].map(({ count, key, label }) => [
        escapeMarkdownInline(label),
        escapeMarkdownInline(key),
        String(count),
      ]),
      1,
    ),
  );
}
