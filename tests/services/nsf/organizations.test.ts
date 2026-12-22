/**
 * @fileoverview Tests for resolving NSF directorates and divisions, and for the cached list of them.
 * @module tests/services/nsf/organizations.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { NsfCall } from '@/services/nsf/nsf-client.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import { OrganizationDirectory, type OrganizationList } from '@/services/nsf/organizations.js';
import { neverAnswer, ORGANIZATIONS, settle, succeed, useFakeNsf } from '../../helpers/fake-nsf.js';

const HOUR_MS = 3_600_000;

const call: NsfCall = { ctx: createMockContext(), deadlineAt: Number.POSITIVE_INFINITY };

describe('OrganizationList', () => {
  /** The copy the server carries, which it uses when NSF's list can't be read. */
  let list: OrganizationList;
  beforeAll(async () => {
    list = await new OrganizationDirectory({ organizationNames: async () => undefined }).load(call);
  });

  describe('a code', () => {
    it.each([
      ['directorate', '03000000'],
      ['division', '03210000'],
    ] as const)('is used as sent as a %s', (level, code) => {
      expect(list.resolve(level, code)).toEqual({ code, ok: true });
    });

    it.each([
      ['directorate', '99000000'],
      ['division', '03990000'],
    ] as const)("is used with a notice when NSF's list lacks it as a %s", (level, code) => {
      expect(list.resolve(level, code)).toEqual({
        code,
        notice: expect.stringMatching(new RegExp(`NSF's.*list.*\\b${code}\\b`)),
        ok: true,
      });
    });

    it.each(['01150000', '01020000'])('%s is known although NSF leaves it off its list', (code) => {
      const match = list.resolve('division', code);
      expect(match).toMatchObject({ code, ok: true });
      expect('notice' in match && match.notice).not.toMatch(/list does not have/);
    });
  });

  describe('an abbreviation', () => {
    it.each([
      ['directorate', 'MPS', '03000000'],
      ['directorate', 'mps', '03000000'],
      ['directorate', 'GEO', '06000000'],
      ['division', 'MMS', '03210000'],
      ['division', 'mms', '03210000'],
      ['division', 'DGE', '11010000'],
    ] as const)('resolves %s %s to %s', (level, abbreviation, code) => {
      expect(list.resolve(level, abbreviation)).toMatchObject({ code, ok: true });
    });

    it.each([
      ['AST', '03230000', '03020000'],
      ['CBET', '07220000', '07020000'],
      ['CHE', '03240000', '03090000'],
      ['CMMI', '07230000', '07030000'],
      ['ECCS', '07210000', '07010000'],
      ['EEC', '07240000', '07050000'],
      ['OAC', '05260000', '05090000'],
      ['PHY', '03250000', '03010000'],
    ])('%s resolves to its 2026 code and names the old one', (abbreviation, current, old) => {
      expect(list.resolve('division', abbreviation)).toEqual({
        code: current,
        notice: `${abbreviation} names two divisions. This used ${current}, which holds awards still running at the 2026 reorganization; most awards that had already ended are under ${old}, so repeat the call with that code for the rest.`,
        ok: true,
      });
    });

    it('is refused when it has several codes and none from 2026', () => {
      const match = list.resolve('division', 'OPP');
      expect(match.ok).toBe(false);
      const message = 'message' in match ? match.message : '';
      expect(message).toMatch(/\bdivision\b/);
      for (const code of ['06090000', '01150000', '01020000'])
        expect(message).toMatch(new RegExp(`${code} \\([^)]*Polar Programs`));
    });

    it.each(['directorate', 'division'] as const)(
      'is refused as an unknown %s without being repeated',
      (level) => {
        const match = list.resolve(level, 'zyxq');
        expect(match).toEqual({ message: expect.stringMatching(level), ok: false });
        expect('message' in match && match.message).not.toMatch(/zyxq/i);
      },
    );
  });

  it.each([
    ['division', 'MPS', 'directorate'],
    ['division', '03000000', 'directorate'],
    ['directorate', 'MMS', 'division'],
    ['directorate', '03210000', 'division'],
  ] as const)('refuses %s %s and names the input to use', (level, value, right) => {
    expect(list.resolve(level, value)).toEqual({
      message: expect.stringMatching(new RegExp(`\\b${level}\\b.*\\b${right}\\b`)),
      ok: false,
    });
  });

  describe('notice for a division from before 2026', () => {
    function noticeFor(value: string): string {
      const match = list.resolve('division', value);
      return match.ok ? (match.notice ?? '') : '';
    }

    it("lists its directorate's 2026 divisions", () => {
      const notice = noticeFor('DMS');
      expect(notice).toMatch(
        /^Awards still running at the 2026 reorganization moved from 03040000 to one of /,
      );
      for (const division of [
        'MMS 03210000',
        'MRS 03220000',
        'AST 03230000',
        'CHE 03240000',
        'PHY 03250000',
      ])
        expect(notice).toContain(division);
      // Nothing that is older, or belongs to another directorate.
      expect(notice).not.toMatch(/\b03[01]\d{5}\b(?<!03040000)/);
      expect(notice).not.toMatch(/\b(?!03)\d{8}\b/);
    });

    it('names only the 2026 division with the same abbreviation', () => {
      expect(noticeFor('03020000')).toBe(
        'Awards still running at the 2026 reorganization moved from 03020000 to AST 03230000; repeat the call with the new code for those.',
      );
    });

    it.each([
      ['06090000', '01020000 and 01150000'],
      ['01150000', '01020000 and 06090000'],
      ['01020000', '01150000 and 06090000'],
    ])('sends a caller of OPP %s to %s', (code, others) => {
      expect(noticeFor(code)).toBe(
        `OPP awards are also filed under ${others}; repeat the call with each code for the rest.`,
      );
    });

    it('is the same for a code and its abbreviation', () => {
      expect(noticeFor('03040000')).toBe(noticeFor('DMS'));
      expect(noticeFor('03230000')).toBe(noticeFor('AST'));
    });

    it('is absent for a 2026 division and in a directorate without one', () => {
      expect(noticeFor('MMS')).toBe('');
      // The third and fourth digits of a 2026 division start at 20.
      expect(noticeFor('03200000')).toBe('');
      expect(noticeFor('10010000')).toBe('');
    });
  });

  it('labels a code with its abbreviation and name', () => {
    expect(list.label('03210000')).toBe('MMS: Mathematical Science Section');
    expect(list.label('99990000')).toBe('99990000');
  });
});

describe('OrganizationDirectory', () => {
  const nsf = useFakeNsf();
  const load = () => {
    const { client, organizations } = getNsfServices();
    return organizations.load(client.startCall(createMockContext()));
  };
  const live = () =>
    Response.json({ '03000000': 'MPS - Physical Sciences', '03770000': 'NEW - New Section' });
  const down = () => new Response('', { status: 404 });

  it("reads NSF's list and keeps the codes that list lacks", async () => {
    nsf.answer(ORGANIZATIONS, live);
    const list = await succeed(load);
    expect(list.resolve('division', 'NEW')).toMatchObject({ code: '03770000', ok: true });
    expect(list.resolve('division', '01150000')).toMatchObject({ ok: true });
    expect(list.label('01150000')).toMatch(/Polar Programs/);
  });

  it('asks NSF once in 24 hours', async () => {
    nsf.answerAll(ORGANIZATIONS, live);
    await succeed(load);
    await vi.advanceTimersByTimeAsync(24 * HOUR_MS - 1);
    await succeed(load);
    expect(nsf.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await succeed(load);
    expect(nsf.requests).toHaveLength(2);
  });

  it('serves the bundled list after a failure and asks again an hour later', async () => {
    nsf.answer(ORGANIZATIONS, down, live);
    expect((await succeed(load)).resolve('division', 'MMS')).toMatchObject({ code: '03210000' });
    await vi.advanceTimersByTimeAsync(HOUR_MS - 1_000);
    await succeed(load);
    expect(nsf.requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await succeed(load)).resolve('division', 'NEW')).toMatchObject({ code: '03770000' });
  });

  it('keeps an older live list when a refresh fails', async () => {
    nsf.answer(ORGANIZATIONS, live, down);
    await succeed(load);
    await vi.advanceTimersByTimeAsync(24 * HOUR_MS);
    expect((await succeed(load)).resolve('division', 'NEW')).toMatchObject({ code: '03770000' });
    expect(nsf.requests).toHaveLength(2);
  });

  it.each([
    ['an empty object', {}],
    ['a list', ['03000000']],
    ['names under other keys', { mps: 'MPS - Physical Sciences' }],
  ])('serves the bundled list when NSF sends %s', async (_case, body) => {
    nsf.answer(ORGANIZATIONS, () => Response.json(body));
    expect((await succeed(load)).resolve('division', 'MMS')).toMatchObject({ code: '03210000' });
  });

  it('asks again right after a caller cancels', async () => {
    nsf.answer(ORGANIZATIONS, neverAnswer, live);
    const controller = new AbortController();
    const { client, organizations } = getNsfServices();
    const ctx = createMockContext({ signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    const { outcome } = await settle(() => organizations.load(client.startCall(ctx)));
    expect(outcome.ok).toBe(false);
    expect((await succeed(load)).resolve('division', 'NEW')).toMatchObject({ code: '03770000' });
  });
});
