/**
 * @fileoverview Server-specific environment variables, parsed once on first use.
 * @module config/server-config
 */

import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  clampLimits: z
    .stringbool()
    .default(true)
    .describe('Lower a count above its cap instead of rejecting it.'),
  dropsTables: z
    .stringbool()
    .default(false)
    .describe('Register nsf_dataframe_drop when SQL tables are on.'),
});

type ServerConfig = z.infer<typeof ServerConfigSchema>;

const VARIABLES = {
  clampLimits: 'NSF_CLAMP_LIMITS',
  dropsTables: 'NSF_DATAFRAME_DROP_ENABLED',
} satisfies Record<keyof ServerConfig, string>;

let config: ServerConfig | undefined;

/**
 * Called in `setup()`, so an invalid value stops startup with a message naming the variable.
 * @throws `ConfigurationError` when a variable does not parse.
 */
export function getServerConfig(): ServerConfig {
  config ??= parseEnvConfig(ServerConfigSchema, VARIABLES);
  return config;
}

/*
 * What decides which tools are registered. Tool definitions read these while they load, where an
 * error is a bare stack, so an invalid value counts as off here and is reported from `setup()`.
 */

const DropGateSchema = z.object({
  dropsTables: ServerConfigSchema.shape.dropsTables.catch(false),
});

/** Whether `NSF_DATAFRAME_DROP_ENABLED` asks for `nsf_dataframe_drop`. */
export function dropsTables(): boolean {
  return parseEnvConfig(DropGateSchema, { dropsTables: VARIABLES.dropsTables }).dropsTables;
}

const CanvasGateSchema = z.object({ provider: z.enum(['none', 'duckdb']).catch('none') });

/** Whether the framework's `CANVAS_PROVIDER_TYPE` asks for DuckDB. */
export function usesDuckdb(): boolean {
  const { provider } = parseEnvConfig(CanvasGateSchema, { provider: 'CANVAS_PROVIDER_TYPE' });
  return provider === 'duckdb';
}
