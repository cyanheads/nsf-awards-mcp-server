/**
 * @fileoverview Tests for `nsf_analyze_funding` where SQL tables were asked for and DuckDB, an
 * optional dependency, does not load.
 * @module tests/tools/analyze-funding.no-duckdb.test
 */

import { vi } from 'vitest';
import { testWithoutSql } from '../helpers/without-sql.js';

vi.hoisted(() => vi.stubEnv('CANVAS_PROVIDER_TYPE', 'duckdb'));
// For the server's own check only. The framework keeps the real one, which the tests compare with.
vi.mock('@duckdb/node-api', () => {
  throw new Error('dlopen failed: no suitable image found');
});

testWithoutSql('DuckDB could not be loaded');
