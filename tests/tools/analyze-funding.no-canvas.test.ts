/**
 * @fileoverview Tests for `nsf_analyze_funding` where nobody asked for SQL tables.
 * @module tests/tools/analyze-funding.no-canvas.test
 */

import { vi } from 'vitest';
import { testWithoutSql } from '../helpers/without-sql.js';

vi.hoisted(() => vi.stubEnv('CANVAS_PROVIDER_TYPE', undefined));

testWithoutSql('CANVAS_PROVIDER_TYPE is not duckdb');
