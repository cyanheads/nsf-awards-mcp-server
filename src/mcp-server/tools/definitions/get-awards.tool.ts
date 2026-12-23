/**
 * @fileoverview Reads full NSF award records by award number.
 * @module mcp-server/tools/definitions/get-awards.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { loneAsList } from '@/services/nsf/award-filters.js';
import {
  AWARD_SECTIONS,
  AwardDetailSchema,
  type AwardRow,
  toDetail,
} from '@/services/nsf/award-mapper.js';
import { type AwardNumberReading, readAwardNumbers } from '@/services/nsf/award-numbers.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import { ORGANIZATION_ABBREVIATIONS } from '@/services/nsf/organizations.js';
import {
  outcomesNotice,
  renderDetail,
  renderNotice,
  unreadableMoneyNotice,
} from '../render-award.js';

/** Awards one call reads. Records can carry hundreds of publications, which NSF sends slowly. */
const IDS_PER_CALL = 75;

/** Entries one call takes. Each can hold several award numbers. */
const ENTRIES_PER_CALL = 1_000;

export const getAwardsTool = tool('nsf_get_awards', {
  title: 'Get NSF award records',
  description:
    "Get full NSF award records by award number: abstract, investigators, awardee, performance site, program and reference codes, and obligations by fiscal year. Set include for publications (citations with DOIs and free full-text links) and the project outcomes report; both can be long. obligated_amount is the smaller of NSF's reported figure and the sum of the fiscal-year obligations, because the reported figure often keeps money NSF later took back; reported_obligated is NSF's own number. What leads to no award comes back in not_found, and notice names each number that might be another award than the one meant.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    ids: z
      .preprocess(loneAsList, z.array(z.string()).min(1).max(ENTRIES_PER_CALL))
      .describe(
        'Award numbers as papers print them: 1420634, DMR-1420634, NSF Award No. 1420634, or 09-06392. An nsf.gov or api.nsf.gov award link and ASST_NON_1420634_049 also work. One entry can hold several numbers, such as 1420634, 1454151, each written in full. The first 75 numbers are read; the rest come back in deferred_ids.',
      ),
    include: z
      .preprocess(loneAsList, z.array(z.enum(AWARD_SECTIONS)).default([]))
      .describe(
        "Long sections to add. publications can hold hundreds of citations, so check publication_count first; project_outcomes is the grantee's final public report.",
      ),
  }),
  output: z.object({
    awards: z
      .array(AwardDetailSchema.describe('One award.'))
      .describe('Awards found, in the order asked for.'),
    not_found: z
      .array(
        z
          .object({
            id: z
              .string()
              .describe('Award number, or the whole entry as sent when it could not be read.'),
            reason: z
              .enum(['no_such_award', 'not_an_award_number'])
              .describe('Whether NSF has no such award, or the entry is not an award number.'),
          })
          .describe('One number or entry.'),
      )
      .describe(
        'Numbers NSF has no award for, and entries that could not be read as award numbers.',
      ),
    deferred_ids: z
      .array(z.string())
      .describe('Award numbers not looked up yet. Send them in another call.'),
  }),
  enrichment: {
    notice: z.string().optional().describe('What to know about this result, or to do next.'),
  },
  enrichmentTrailer: { notice: { render: renderNotice } },
  errors: [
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
      recovery: 'Retry with fewer ids. Awards with long publication lists take longest.',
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
        'Call again with fewer ids to find the one NSF rejects, and open that award at https://www.nsf.gov/awardsearch/ instead.',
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

  async handler({ ids, include }, ctx) {
    const { client } = getNsfServices();
    const call = client.startCall(ctx);
    const entries = ids.map((id) => ({ id: id.trim(), readings: readAwardNumbers(id) }));
    const readings = entries.flatMap((entry) => entry.readings);
    const numbers = [...new Set(readings.map(({ number }) => number))];
    const wanted = numbers.slice(0, IDS_PER_CALL);

    const { rows, total } =
      wanted.length === 0
        ? { rows: [], total: 0 }
        : await client.readAwards(
            {
              count: wanted.length,
              parameters: [{ input: 'ids', name: 'id', value: wanted.join(',') }],
            },
            call,
          );
    const unreadable = new Set(entries.flatMap((entry) => (entry.readings[0] ? [] : entry.id)));
    const byNumber = new Map(rows.map((row) => [row.id, row]));
    const found = wanted.flatMap((number) => byNumber.get(number) ?? []);
    const missing = wanted.filter((number) => !byNumber.has(number));
    // A page shorter than NSF's own count says nothing about the numbers left out of it.
    const isWholeBatch = rows.length >= total;
    const unknown = isWholeBatch ? missing : [];
    const deferred = [...(isWholeBatch ? [] : missing), ...numbers.slice(IDS_PER_CALL)];

    const nextIds =
      deferred.length > ENTRIES_PER_CALL
        ? `deferred_ids, ${ENTRIES_PER_CALL.toLocaleString('en-US')} at a time,`
        : 'deferred_ids';

    const all: (string | false | undefined)[] = [
      !isWholeBatch
        ? `NSF sent only part of this batch; call again with ${nextIds} for the rest.`
        : deferred.length > 0 &&
          `Read the first ${IDS_PER_CALL} numbers; call again with ${nextIds} for the rest.`,
      doubtfulNotice(readings, byNumber),
      linkedOnlyNotice(readings),
      unreadable.size > 0 &&
        'Some entries are not award numbers. Send each as seven digits, such as 1420634, or with its division, such as DMR-1420634.',
      unknown.length > 0 &&
        'Some numbers match no award. NSF lists only funded awards; search by title or awardee with nsf_search_awards.',
    ];
    const awards = found.map((row) => toDetail(row, include));
    if (awards.length > 0) {
      if (include.includes('publications') && awards.every((a) => a.publication_count === 0))
        all.push('None of these awards lists publications.');
      if (include.includes('project_outcomes')) all.push(outcomesNotice(awards));
    }
    all.push(unreadableMoneyNotice(found));
    const notice = all.filter(Boolean).join(' ');
    if (notice) ctx.enrich({ notice });

    return {
      awards,
      not_found: [
        ...unknown.map((id) => ({ id, reason: 'no_such_award' as const })),
        ...Array.from(unreadable, (id) => ({ id, reason: 'not_an_award_number' as const })),
      ],
      deferred_ids: deferred,
    };
  },

  format: ({ awards, deferred_ids, not_found }) => {
    const parts = awards.map(renderDetail);
    if (not_found.length > 0)
      parts.push(
        `**Not found:** ${not_found.map(({ id, reason }) => `${escapeMarkdownInline(id)} (${reason})`).join(', ')}`,
      );
    if (deferred_ids.length > 0) parts.push(`**Deferred:** ${deferred_ids.join(', ')}`);
    return [{ type: 'text', text: parts.join('\n\n') }];
  },
});

/** Names each award that might not be the one meant, with the text its number was read from. */
function doubtfulNotice(
  readings: AwardNumberReading[],
  rows: ReadonlyMap<string, AwardRow>,
): string | undefined {
  const named = readings.flatMap(({ doubtful, letters, number }) => {
    const row = rows.get(number);
    if (!doubtful || !row) return [];
    const division = otherDivision(letters, row);
    return `${doubtful} read as ${number}${division ? ` (${division})` : ''}`;
  });
  if (named.length === 0) return;
  return `Check that these are the awards you meant: ${[...new Set(named)].join(', ')}.`;
}

/** Names each award read from a link with other numbers behind it, which could be awards too. */
function linkedOnlyNotice(readings: AwardNumberReading[]): string | undefined {
  const linked = readings.flatMap(({ hasOtherNumbers, number }) => (hasOtherNumbers ? number : []));
  if (linked.length === 0) return;
  return `Other numbers follow the link to ${[...new Set(linked)].join(', ')}, and only the linked award was read. Send any other award number as its own entry.`;
}

/** The award's division, when the letters sent with its number are another's. */
function otherDivision(letters: string[], { dirAbbr, divAbbr }: AwardRow): string | undefined {
  const offices = letters.filter((group) => ORGANIZATION_ABBREVIATIONS.has(group));
  const isOther = offices.every((office) => office !== divAbbr && office !== dirAbbr);
  return offices.length > 0 && isOther ? divAbbr : undefined;
}
