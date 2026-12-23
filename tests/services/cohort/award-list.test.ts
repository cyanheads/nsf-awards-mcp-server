/**
 * @fileoverview Tests for the one thing a list of awards does differently beside other lists: it can
 * lose the few awards it has. Everything else about its places is tested through the cohort.
 * @module tests/services/cohort/award-list.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { describe, expect, it } from 'vitest';
import { AwardList, type PageRange } from '@/services/cohort/award-list.js';
import { awardList, pageFor } from '../../helpers/cohorts.js';

const CONTRADICTION = {
  code: JsonRpcErrorCode.ServiceUnavailable,
  data: { reason: 'nsf_unavailable' },
};
const listOf = (total: number, isOnly = false) => new AwardList({ parameters: [], total }, isOnly);

function takeFrom(list: AwardList, size: number): PageRange {
  const range = list.take(size);
  if (!range) throw new Error('The list has no place left to hand out.');
  return range;
}

describe('a page without awards and a count of 0', () => {
  it.each([1, 10])('ends a list of %i whose awards moved to another one', (total) => {
    const list = listOf(total);
    const range = takeFrom(list, 100);
    expect(range).toEqual({ end: total, list, start: 0 });
    expect(list.isRead).toBe(false);
    list.receive(range, { rows: [], total: 0 });
    expect(list).toMatchObject({ hasCountMoved: true, hasUnread: false, isRead: true, total: 0 });
  });

  it.each<[string, AwardList]>([
    ['of more awards than move in one read', listOf(11)],
    ['that is all of the set', listOf(1, true)],
  ])('is a failure of NSF in a list %s', (_case, list) => {
    const range = takeFrom(list, 100);
    expect(() => list.receive(range, { rows: [], total: 0 })).toThrow(
      expect.objectContaining(CONTRADICTION),
    );
    list.putBack(range);
    expect(list).toMatchObject({ hasCountMoved: false, hasUnread: true, isRead: false });
    expect(list.take(100)).toEqual(range);
  });
});

it('a page without awards that NSF still counts is a failure in the shortest list too', () => {
  const list = listOf(1);
  const range = takeFrom(list, 100);
  expect(() => list.receive(range, { rows: [], total: 1 })).toThrow(
    expect.objectContaining(CONTRADICTION),
  );
});

it('a list that lost one of its few awards is read to its new end', () => {
  const awards = awardList(4);
  const list = listOf(5);
  const range = takeFrom(list, 100);
  list.receive(range, pageFor(range, awards));
  expect(list).toMatchObject({ hasCountMoved: true, isRead: true, total: 4 });
});
