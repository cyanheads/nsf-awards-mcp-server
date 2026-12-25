/**
 * @fileoverview Count inputs: a schema that sets no maximum, and the cap applied in the handler.
 * @module mcp-server/tools/clamp-limit
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import { createCounter } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '@/config/server-config.js';
import { blankAsUnset } from '@/services/nsf/award-filters.js';

const clamped = createCounter('nsf.limit.clamped', 'Counts lowered to the most a tool returns');

/** A count to serve, or the message of a `limit_too_large` error. */
type ClampedLimit = { ok: true; limit: number; notice?: string } | { ok: false; message: string };

/**
 * A whole number of 1 or more. `z.number().int()` would also advertise and enforce the largest safe
 * integer, and reject a bigger count that {@link clampLimit} can serve.
 */
function positiveWholeNumber() {
  return z
    .number()
    .min(1)
    .check((context) => {
      if (!Number.isInteger(context.value))
        context.issues.push({
          code: 'invalid_type',
          expected: 'int',
          format: 'safeint',
          input: context.value,
        });
    })
    .meta({ type: 'integer' });
}

/** A whole number of 1 or more, defaulting when left out or blank. */
export function limitInput(defaultValue: number, description: string) {
  return z
    .preprocess(blankAsUnset, positiveWholeNumber().default(defaultValue))
    .describe(description);
}

/**
 * A whole number of 1 or more with no schema default, so the handler can tell whether the caller
 * sent it.
 */
export function optionalLimitInput(description: string) {
  return z.preprocess(blankAsUnset, positiveWholeNumber().optional()).describe(description);
}

/** How many rows to skip, 0 when left out or blank. */
export function offsetInput(description: string) {
  return z.preprocess(blankAsUnset, z.number().int().min(0).default(0)).describe(description);
}

/**
 * How many rows to skip with no schema default, so the handler can tell whether the caller sent it.
 */
export function optionalOffsetInput(description: string) {
  return z.preprocess(blankAsUnset, z.number().int().min(0).optional()).describe(description);
}

/** Lowers `value` to `cap`, or refuses it when `NSF_CLAMP_LIMITS` is `false`. */
export function clampLimit(
  { cap, control, tool, value }: { cap: number; control: string; tool: string; value: number },
  ctx: Pick<Context, 'log'>,
): ClampedLimit {
  if (value <= cap) return { ok: true, limit: value };
  const most = cap.toLocaleString('en-US');
  if (!getServerConfig().clampLimits)
    return { ok: false, message: `${control} ${value} is over the maximum of ${most}.` };
  ctx.log.info('Lowered a count to its cap', { cap, control, requested: value, tool });
  clamped.add(1, { control, tool });
  return {
    ok: true,
    limit: cap,
    notice: `${control} ${value} was reduced to ${most}, the most one call returns.`,
  };
}
