/**
 * @fileoverview Keeps the cohorts that callers can come back to with a cursor.
 * @module services/cohort/cohort-store
 */

import type { Cohort } from './cohort.js';

/** How long a cohort stays after its last use. */
const KEEP_MS = 30 * 60 * 1_000;
/** Rows that all unfinished cohorts hold together: three full ones, at about 38 MB each. */
const MOST_ROWS = 80_000;
/** What a cohort counts for at least, since one without rows takes some memory too. */
const LEAST_ROWS = 100;
/** Each keeps its figures and its 500 largest awards, about 0.2 MB. */
const MOST_FINISHED = 64;

const rowsOf = ({ awardsRead }: Cohort) => Math.max(awardsRead, LEAST_ROWS);

/** Cohorts by cursor, in the memory of this process. */
export class CohortStore {
  private readonly now: () => number;
  /** Least recently used first. */
  private readonly kept = new Map<string, { cohort: Cohort; usedAt: number }>();

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** The cohort behind a cursor of this tenant, unless it expired or was displaced. */
  find(cursor: string, tenantId: string | undefined): Cohort | undefined {
    this.dropExpired();
    const cohort = this.kept.get(cursor)?.cohort;
    if (!cohort || cohort.tenantId !== tenantId) return;
    this.touch(cohort);
    return cohort;
  }

  /**
   * Keeps a cohort for 30 minutes from now. To make room, the least recently used of its kind go,
   * but none that a call is reading, and never this one. Of the unfinished, those that have read
   * nothing go first, and one that has read nothing displaces no other kind.
   */
  keep(cohort: Cohort): void {
    this.dropExpired();
    this.touch(cohort);
    const alike = [...this.kept.values()]
      .map((kept) => kept.cohort)
      .filter(({ isFinished }) => isFinished === cohort.isFinished);
    const idle = alike.filter((other) => other !== cohort && other.readers === 0);
    if (cohort.isFinished) {
      const surplus = Math.max(alike.length - MOST_FINISHED, 0);
      for (const { cursor } of idle.slice(0, surplus)) this.kept.delete(cursor);
      return;
    }

    let surplus = alike.reduce((sum, other) => sum + rowsOf(other), 0) - MOST_ROWS;
    const candidates = idle.filter(({ awardsRead }) => awardsRead === 0);
    if (cohort.awardsRead > 0) candidates.push(...idle.filter(({ awardsRead }) => awardsRead > 0));
    for (const other of candidates) {
      if (surplus <= 0) return;
      this.kept.delete(other.cursor);
      surplus -= rowsOf(other);
    }
  }

  private touch(cohort: Cohort): void {
    this.kept.delete(cohort.cursor);
    this.kept.set(cohort.cursor, { cohort, usedAt: this.now() });
  }

  private dropExpired(): void {
    const oldest = this.now() - KEEP_MS;
    for (const [cursor, { cohort, usedAt }] of this.kept)
      if (usedAt < oldest && cohort.readers === 0) this.kept.delete(cursor);
  }
}
