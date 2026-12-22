/**
 * @fileoverview Reads full NSF award records by award number.
 * @module mcp-server/tools/definitions/get-awards.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { blankAsUnset } from '@/services/nsf/award-filters.js';
import { AWARD_SECTIONS, AwardDetailSchema, toDetail } from '@/services/nsf/award-mapper.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import { renderDetail, renderNotice, unreadableMoneyNotice } from '../render-award.js';

/** Awards one call reads. Records can carry hundreds of publications, which NSF sends slowly. */
const IDS_PER_CALL = 75;

/** `1420634`, `DMR-1420634`, `NSF 1420634`, an nsf.gov link, and `ASST_NON_1420634_049`. */
const ID_FORMS = [
  /^(?:[a-z]{2,5}[- ]?)?(\d{5,7}|\d\d[\da-z]{2}\d{3})$/i,
  /^ASST_NON_(\d{5,7}|\d\d[\da-z]{2}\d{3})_\d{3,4}$/i,
  /^(?:https?:\/\/)?(?:www\.)?nsf\.gov\/\S*[?&]AWD_ID=(\d{5,7}|\d\d[\da-z]{2}\d{3})(?!\w)/i,
];

export const getAwardsTool = tool('nsf_get_awards', {
  title: 'Get NSF award records',
  description:
    "Get full NSF award records by award number: abstract, investigators, awardee, performance site, program and reference codes, and obligations by fiscal year. Set include for publications (citations with DOIs and free full-text links) and the project outcomes report; both can be long. obligated_amount is the smaller of NSF's reported figure and the sum of the fiscal-year obligations, because the reported figure often keeps money NSF later took back; reported_obligated is NSF's own number. Numbers that match nothing come back in not_found.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    ids: z
      .array(z.string())
      .min(1)
      .max(1_000)
      .describe(
        'Award numbers, such as 1420634. DMR-1420634, NSF 1420634, an nsf.gov award link, and ASST_NON_1420634_049 also work. The first 75 are read; the rest come back in deferred_ids.',
      ),
    include: z
      .preprocess(blankAsUnset, z.array(z.enum(AWARD_SECTIONS)).default([]))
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
            id: z.string().describe('Award number, or the text sent when it is not one.'),
            reason: z
              .enum(['no_such_award', 'not_an_award_number'])
              .describe('Whether NSF has no such award, or the text is not an award number.'),
          })
          .describe('One number.'),
      )
      .describe('Numbers that led to no award.'),
    deferred_ids: z.array(z.string()).describe('Numbers not read yet. Send them in another call.'),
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
    const asked = ids.map((id) => ({ id: id.trim(), number: toAwardNumber(id.trim()) }));
    const numbers = [...new Set(asked.flatMap(({ number }) => number ?? []))];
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
    const malformed = new Set(asked.flatMap(({ id, number }) => (number ? [] : id)));
    const byNumber = new Map(rows.map((row) => [row.id, row]));
    const found = wanted.flatMap((number) => byNumber.get(number) ?? []);
    const missing = wanted.filter((number) => !byNumber.has(number));
    // A page shorter than NSF's own count says nothing about the numbers left out of it.
    const isWholeBatch = rows.length >= total;
    const unknown = isWholeBatch ? missing : [];
    const deferred = [...(isWholeBatch ? [] : missing), ...numbers.slice(IDS_PER_CALL)];

    const all: (string | false | undefined)[] = [
      !isWholeBatch
        ? 'NSF sent only part of this batch; call again with deferred_ids for the rest.'
        : deferred.length > 0 &&
          `Read the first ${IDS_PER_CALL} numbers; call again with deferred_ids for the rest.`,
      unknown.length > 0 &&
        'Some numbers match no award. NSF lists only funded awards; search by title or awardee with nsf_search_awards.',
    ];
    const awards = found.map((row) => toDetail(row, include));
    if (awards.length > 0) {
      if (include.includes('publications') && awards.every((a) => a.publication_count === 0))
        all.push('None of these awards lists publications.');
      if (include.includes('project_outcomes') && awards.every((a) => !a.has_project_outcomes))
        all.push('None of these awards has an outcomes report yet.');
    }
    all.push(unreadableMoneyNotice(found));
    const notice = all.filter(Boolean).join(' ');
    if (notice) ctx.enrich({ notice });

    return {
      awards,
      not_found: [
        ...unknown.map((id) => ({ id, reason: 'no_such_award' as const })),
        ...Array.from(malformed, (id) => ({ id, reason: 'not_an_award_number' as const })),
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

/**
 * The number in any form NSF or USAspending prints: seven digits, less the leading zeros they often
 * drop, or on some awards from before 1976 a letter or two among them, as in 64E5091.
 */
function toAwardNumber(value: string): string | undefined {
  for (const form of ID_FORMS) {
    const number = form.exec(value)?.[1];
    if (number) return number.toUpperCase().padStart(7, '0');
  }
  return;
}
