/**
 * @fileoverview Tests for the server's environment variables.
 * @module tests/config/server-config.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Loads the framework before the first test, so that no test's time limit has to cover it.
import '@/config/server-config.js';

/** The config is parsed once per process, so each case loads the module again. */
async function configWith(value: string | undefined) {
  vi.stubEnv('NSF_CLAMP_LIMITS', value);
  const { getServerConfig } = await import('@/config/server-config.js');
  return getServerConfig;
}

describe('getServerConfig', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, '', 'true', 'TRUE', '1', 'yes', 'on'])(
    'clamps limits with %j',
    async (value) => {
      const getServerConfig = await configWith(value);
      expect(getServerConfig().clampLimits).toBe(true);
    },
  );

  it.each(['false', 'FALSE', '0', 'no', 'off'])('rejects limits with %j', async (value) => {
    const getServerConfig = await configWith(value);
    expect(getServerConfig().clampLimits).toBe(false);
  });

  it('names the variable that does not parse', async () => {
    const getServerConfig = await configWith('sometimes');
    expect(getServerConfig).toThrowError(
      expect.objectContaining({
        code: JsonRpcErrorCode.ConfigurationError,
        message: expect.stringContaining('NSF_CLAMP_LIMITS'),
      }),
    );
  });

  it('keeps the first value it read', async () => {
    const getServerConfig = await configWith('false');
    getServerConfig();
    vi.stubEnv('NSF_CLAMP_LIMITS', 'true');
    expect(getServerConfig().clampLimits).toBe(false);
  });
});
