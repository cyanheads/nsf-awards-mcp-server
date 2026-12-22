/**
 * @fileoverview Tests for the lifetime of the process-wide NSF services.
 * @module tests/services/nsf/nsf-services.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import {
  disposeNsfServices,
  getNsfServices,
  initNsfServices,
} from '@/services/nsf/nsf-services.js';

describe('NSF services', () => {
  afterEach(disposeNsfServices);

  it('are the same for every caller once created', () => {
    initNsfServices();
    expect(getNsfServices()).toBe(getNsfServices());
  });

  it('take their time from the clock they are given', () => {
    initNsfServices(() => 1_000_000);
    const { deadlineAt } = getNsfServices().client.startCall(createMockContext());
    expect(deadlineAt).toBe(1_050_000);
  });

  it('are missing before they are created and after they are disposed', () => {
    expect(getNsfServices).toThrow(/initNsfServices/);
    initNsfServices();
    disposeNsfServices();
    expect(getNsfServices).toThrow(/initNsfServices/);
  });
});
