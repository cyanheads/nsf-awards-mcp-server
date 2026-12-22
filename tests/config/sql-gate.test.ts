/**
 * @fileoverview Tests for what turns SQL tables on: the environment, and whether DuckDB loads.
 * @module tests/config/sql-gate.test
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Loads the framework before the first test, so that no test's time limit has to cover it.
import '@/config/sql-gate.js';

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.doUnmock('@duckdb/node-api');
  vi.unstubAllEnvs();
});

/** The gate is settled as its module loads, so each case loads it again. */
async function gateWith(provider: string | undefined) {
  vi.stubEnv('CANVAS_PROVIDER_TYPE', provider);
  return (await import('@/config/sql-gate.js')).sqlGate;
}

const breakDuckdb = () =>
  vi.doMock('@duckdb/node-api', () => {
    throw new Error('dlopen failed: no suitable image found');
  });

describe('SQL tables', () => {
  it('are on when the variable asks for DuckDB and it loads', async () => {
    expect(await gateWith('duckdb')).toEqual({});
  });

  // An unset placeholder is what some clients send for an option nobody filled in.
  it.each([undefined, '', 'none', 'sqlite', 'true', 'DuckDB', `\${user_config.canvas}`])(
    'are off, and nothing throws, with %j',
    async (provider) => {
      expect(await gateWith(provider)).toEqual({
        offBecause: 'CANVAS_PROVIDER_TYPE is not duckdb',
      });
    },
  );

  it('are off when DuckDB does not load, and the gate keeps what went wrong', async () => {
    breakDuckdb();
    const gate = await gateWith('duckdb');
    expect(gate.offBecause).toBe('DuckDB could not be loaded');
    // The test runner wraps the error of a module that fails to load.
    expect((gate.loadError as Error).cause).toMatchObject({
      message: 'dlopen failed: no suitable image found',
    });
  });

  it('do not even try DuckDB where the variable leaves it out', async () => {
    breakDuckdb();
    const gate = await gateWith('none');
    expect(gate).toEqual({ offBecause: 'CANVAS_PROVIDER_TYPE is not duckdb' });
  });
});

describe('dropping tables', () => {
  async function dropsWith(value: string | undefined) {
    vi.stubEnv('NSF_DATAFRAME_DROP_ENABLED', value);
    return await import('@/config/server-config.js');
  }

  it.each(['true', 'TRUE', '1', 'yes', 'on'])('is asked for with %j', async (value) => {
    const { dropsTables } = await dropsWith(value);
    expect(dropsTables()).toBe(true);
  });

  it.each([undefined, '', 'false', '0', 'no', 'off'])('is not with %j', async (value) => {
    const { dropsTables } = await dropsWith(value);
    expect(dropsTables()).toBe(false);
  });

  it('is off with a value that does not parse, which only the start of the server reports', async () => {
    const { dropsTables, getServerConfig } = await dropsWith('sometimes');
    expect(dropsTables()).toBe(false);
    expect(getServerConfig).toThrowError(/NSF_DATAFRAME_DROP_ENABLED/);
  });
});
