/**
 * @fileoverview Tests for resolving NSF directorates and divisions, and for the cached list of them.
 * @module tests/services/nsf/organizations.test
 */

import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { NsfCall } from '@/services/nsf/nsf-client.js';
import { getNsfServices } from '@/services/nsf/nsf-services.js';
import {
  ORGANIZATION_ABBREVIATIONS,
  OrganizationDirectory,
  type OrganizationLevel,
  OrganizationList,
} from '@/services/nsf/organizations.js';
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
      ['division', '10010000'],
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

  describe('a name', () => {
    it.each([
      ['directorate', 'Engineering', '07000000'],
      ['directorate', 'directorate for geosciences', '06000000'],
      ['directorate', 'Social, Behavioral & Economic Sciences', '04000000'],
      ['division', 'Chemistry', '03240000'],
      ['division', 'Division of Chemistry', '03240000'],
      ['division', 'Mathematical Sciences', '03040000'],
      ['division', 'Information and Intelligent Systems', '05020000'],
      ['division', 'Office of Advanced Cyberinfrastructure', '05260000'],
    ] as const)('resolves %s %s to %s', (level, name, code) => {
      expect(list.resolve(level, name)).toMatchObject({ code, ok: true });
    });

    it('gets the notice of its abbreviation', () => {
      expect(list.resolve('division', 'Chemistry')).toEqual(list.resolve('division', 'CHE'));
      expect(list.resolve('division', 'Mathematical Sciences')).toEqual(
        list.resolve('division', 'DMS'),
      );
    });

    it.each([
      ['directorate', 'Polar Programs', ['14000000', '25000000']],
      // An old and a 2026 division whose abbreviations differ, so no notice could name the other.
      ['division', 'Materials Research', ['03070000', '03220000']],
    ] as const)('is refused as a %s when %s fits several', (level, name, codes) => {
      const match = list.resolve(level, name);
      expect(match.ok).toBe(false);
      for (const code of codes) expect('message' in match && match.message).toContain(code);
    });

    it.each(['Office of', 'the', 'Mathematical'])('is unknown when it is only %s', (name) => {
      expect(list.resolve('directorate', name)).toMatchObject({
        message: expect.stringMatching(/not on NSF's list/),
        ok: false,
      });
    });
  });

  it.each([
    ['division', 'MPS', 'directorate'],
    ['division', 'Engineering', 'directorate'],
    ['directorate', 'Chemistry', 'division'],
    ['division', '03000000', 'directorate'],
    ['directorate', 'MMS', 'division'],
    ['directorate', '03210000', 'division'],
  ] as const)('refuses %s %s and names the input to use', (level, value, right) => {
    expect(list.resolve(level, value)).toEqual({
      message: expect.stringMatching(new RegExp(`\\b${level}\\b.*\\b${right}\\b`)),
      ok: false,
    });
  });

  function noticeFor(value: string, level: OrganizationLevel = 'division'): string {
    const match = list.resolve(level, value);
    return match.ok ? (match.notice ?? '') : '';
  }

  describe('notice for a division from before 2026', () => {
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

    it('is absent in a directorate without a 2026 division', () => {
      expect(noticeFor('10010000')).toBe('');
    });
  });

  describe('notice for a 2026 division', () => {
    const created = (division: string) =>
      `${division} was created in the 2026 reorganization and holds awards still running then.`;

    it.each(['MMS', 'Mathematical Science Section', '03210000'])(
      "lists its directorate's older divisions, sent as %s",
      (value) => {
        expect(noticeFor(value)).toBe(
          `${created('MMS 03210000')} Most awards that had already ended are under one of the older divisions of MPS: PHY 03010000, AST 03020000, DMS 03040000, OSI 03060000, DMR 03070000, CHE 03090000; repeat the call with the one for this field.`,
        );
      },
    );

    it.each([
      ['SCP', 'SBE: SMA 04010000, NCSE 04030000, BCS 04040000, SES 04050000;'],
      ['GCP', 'GEO: RISE 06010000, AGS 06020000, EAR 06030000, OCE 06040000, OPP 06090000;'],
      ['SSB', 'TIP: TF 15010000, ITE 15020000, TI 15030000;'],
    ])('lists those of %s', (abbreviation, divisions) => {
      expect(noticeFor(abbreviation)).toContain(`under one of the older divisions of ${divisions}`);
    });

    it('names the older divisions called like its directorate when that has none', () => {
      expect(noticeFor('PPCP')).toBe(
        `${created('PPCP 25200000')} Most awards that had already ended are under OPP 01020000, OPP 01150000, OPP 06090000, which share the name of its directorate; repeat the call with each code for those.`,
      );
      expect(noticeFor('IACP')).toBe(
        `${created('IACP 22200000')} Most awards that had already ended are under OIA 01060000, which shares the name of its directorate; repeat the call with that code for those.`,
      );
    });

    it('sends the caller to a topic search when the list has no older division for it', () => {
      expect(noticeFor('RIRI')).toBe(
        `${created('RIRI 24500000')} NSF lists no older division for it, so search by topic to find the codes of awards that had already ended.`,
      );
    });

    it('is there for every one of them', () => {
      const divisions = list.entries().filter(({ isFrom2026 }) => isFrom2026);
      expect(divisions).toHaveLength(43);
      for (const { code } of divisions) expect(noticeFor(code), code).not.toBe('');
    });

    it('does without a directorate that the list lacks', () => {
      const orphans = new OrganizationList([
        ['03040000', 'DMS - Division Of Mathematical Sciences'],
        ['03210000', 'MMS - Mathematical Science Section'],
      ]);
      expect(orphans.resolve('division', 'MMS')).toMatchObject({
        notice: expect.stringContaining('older divisions of its directorate: DMS 03040000;'),
      });
    });
  });

  describe('notice for a directorate', () => {
    it('names the divisions elsewhere that have its abbreviation or name', () => {
      const polar =
        'shares its name with the divisions OPP 01020000, OPP 01150000, OPP 06090000, whose awards are not part of this directorate; for those, send each code as division instead.';
      expect(noticeFor('OPP', 'directorate')).toBe(`OPP 14000000 ${polar}`);
      expect(noticeFor('PPCC', 'directorate')).toBe(`PPCC 25000000 ${polar}`);
      expect(noticeFor('IACC', 'directorate')).toBe(
        'IACC 22000000 shares its name with the division OIA 01060000, whose awards are not part of this directorate; for those, send that code as division instead.',
      );
    });

    it('is absent for every other', () => {
      const others = list
        .entries()
        .filter(({ code, level }) => level === 'directorate' && !/^(?:14|22|25)/.test(code));
      expect(others.map(({ code }) => code)).toContain('03000000');
      for (const { code } of others) expect(noticeFor(code, 'directorate'), code).toBe('');
    });
  });

  it('labels a code with its abbreviation and name', () => {
    expect(list.label('03210000')).toBe('MMS: Mathematical Science Section');
    expect(list.label('99990000')).toBe('99990000');
  });
});

describe('ORGANIZATION_ABBREVIATIONS', () => {
  it('holds each abbreviation of the bundled list without its name', () => {
    for (const abbreviation of ['MPS', 'DMR', 'MRS', 'OPP', 'EF', 'RIRI', 'EES'])
      expect(ORGANIZATION_ABBREVIATIONS).toContain(abbreviation);
    for (const other of ['HRD', 'NSF', 'Office', ''])
      expect(ORGANIZATION_ABBREVIATIONS).not.toContain(other);
    expect([...ORGANIZATION_ABBREVIATIONS].filter((text) => !/^[A-Z]{2,5}$/.test(text))).toEqual(
      [],
    );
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
