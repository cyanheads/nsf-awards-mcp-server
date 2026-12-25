/**
 * @fileoverview Tests for count inputs and the cap applied to them.
 * @module tests/tools/clamp-limit.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { createMockContext, type MockContextLogger } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Loads the framework before the first test, so that no test's time limit has to cover it.
import '@/mcp-server/tools/clamp-limit.js';

const counted = vi.hoisted(() => [] as { attributes: unknown; by: number; name: string }[]);

// Counters go to a telemetry exporter, which is outside this server, so a recorder takes its place.
vi.mock('@cyanheads/mcp-ts-core/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  createCounter: (name: string) => ({
    add: (by: number, attributes: unknown) => counted.push({ attributes, by, name }),
  }),
}));

const loadModule = () => import('@/mcp-server/tools/clamp-limit.js');

/** What a search would pass for its `limit`. */
const searchLimit = (value: number) => ({
  cap: 250,
  control: 'limit',
  tool: 'nsf_search_awards',
  value,
});

beforeEach(() => {
  counted.length = 0;
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('limitInput', () => {
  it('defaults, and takes any whole number from 1 up', async () => {
    const { limitInput } = await loadModule();
    const input = limitInput(25, 'Awards to return.');
    expect(input.parse(undefined)).toBe(25);
    expect(input.parse(1)).toBe(1);
    expect(input.parse(1_000)).toBe(1_000);
    expect(input.parse(1e20)).toBe(1e20);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '25', null])(
    'rejects %j',
    async (value) => {
      const { limitInput } = await loadModule();
      expect(limitInput(25, 'Awards to return.').safeParse(value).success).toBe(false);
    },
  );

  it('advertises an integer with a minimum, a default, and no maximum', async () => {
    const { limitInput } = await loadModule();
    const schema = z.toJSONSchema(z.object({ limit: limitInput(25, 'Awards to return.') }), {
      io: 'input',
    });
    expect(schema.properties?.limit).toEqual({
      default: 25,
      description: 'Awards to return.',
      minimum: 1,
      type: 'integer',
    });
  });
});

describe('optionalLimitInput and optionalOffsetInput', () => {
  it('leave omitted and blank inputs undefined with no schema default', async () => {
    const { optionalLimitInput, optionalOffsetInput } = await loadModule();
    const limit = optionalLimitInput('Citations to return.');
    const offset = optionalOffsetInput('Citations to skip.');

    for (const unset of [undefined, '', '   ']) {
      expect(limit.parse(unset)).toBeUndefined();
      expect(offset.parse(unset)).toBeUndefined();
    }
    expect(limit.parse(1)).toBe(1);
    expect(limit.parse(1e20)).toBe(1e20);
    expect(offset.parse(0)).toBe(0);
    expect(offset.parse(100)).toBe(100);

    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '25', null])
      expect(limit.safeParse(bad).success).toBe(false);
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '0', null])
      expect(offset.safeParse(bad).success).toBe(false);

    const schema = z.toJSONSchema(
      z.object({ publications_limit: limit, publications_offset: offset }),
      { io: 'input' },
    );
    expect(schema.required).toBeUndefined();
    expect(schema.properties?.publications_limit).toEqual({
      description: 'Citations to return.',
      minimum: 1,
      type: 'integer',
    });
    expect(schema.properties?.publications_offset).toEqual({
      description: 'Citations to skip.',
      maximum: Number.MAX_SAFE_INTEGER,
      minimum: 0,
      type: 'integer',
    });
  });
});

describe('clampLimit', () => {
  it.each([1, 249, 250])('serves %i under a cap of 250 without a notice', async (value) => {
    const { clampLimit } = await loadModule();
    const ctx = createMockContext();
    expect(clampLimit(searchLimit(value), ctx)).toEqual({ limit: value, ok: true });
    expect((ctx.log as MockContextLogger).calls).toEqual([]);
    expect(counted).toEqual([]);
  });

  it('lowers a larger count, with a notice, one log line, and one count', async () => {
    const { clampLimit } = await loadModule();
    const ctx = createMockContext();
    expect(clampLimit(searchLimit(1_000), ctx)).toEqual({
      limit: 250,
      notice: 'limit 1000 was reduced to 250, the most one call returns.',
      ok: true,
    });
    expect((ctx.log as MockContextLogger).calls).toHaveLength(1);
    expect(counted).toEqual([
      {
        attributes: { control: 'limit', tool: 'nsf_search_awards' },
        by: 1,
        name: 'nsf.limit.clamped',
      },
    ]);
  });

  it('lowers a count past the largest safe integer', async () => {
    const { clampLimit } = await loadModule();
    expect(clampLimit(searchLimit(1e20), createMockContext())).toMatchObject({
      limit: 250,
      ok: true,
    });
  });

  describe('with NSF_CLAMP_LIMITS=false', () => {
    beforeEach(() => {
      vi.stubEnv('NSF_CLAMP_LIMITS', 'false');
    });

    it('refuses a larger count and names the input and the maximum', async () => {
      const { clampLimit } = await loadModule();
      const result = clampLimit(searchLimit(251), createMockContext());
      expect(result).toMatchObject({ ok: false });
      expect('message' in result && result.message).toMatch(/\blimit\b.*\b250\b/);
      expect(counted).toEqual([]);
    });

    it('still serves a count at the cap', async () => {
      const { clampLimit } = await loadModule();
      expect(clampLimit(searchLimit(250), createMockContext())).toEqual({ limit: 250, ok: true });
    });
  });
});
