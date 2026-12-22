/**
 * @fileoverview Keeps the cohorts that callers can come back to with a cursor.
 * @module services/cohort/cohort-store
 */

import type { Cohort } from './cohort.js';

/** How long a cohort stays after its last use. */
const KEEP_MS = 30 * 60 * 1_000;
/** An unfinished cohort holds its rows, on the order of 10 MB when full. */
const MOST_UNFINISHED = 8;
const MOST_FINISHED = 64;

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
   * Keeps a cohort for 30 minutes from now. To make room, the least recently used one of its kind
   * that no call is reading goes, and never this one.
   */
  keep(cohort: Cohort): void {
    this.dropExpired();
    this.touch(cohort);
    const alike = [...this.kept.values()]
      .map((kept) => kept.cohort)
      .filter(({ isFinished }) => isFinished === cohort.isFinished);
    const surplus = alike.length - (cohort.isFinished ? MOST_FINISHED : MOST_UNFINISHED);
    const idle = alike.filter((other) => other !== cohort && other.readers === 0);
    for (const { cursor } of idle.slice(0, Math.max(surplus, 0))) this.kept.delete(cursor);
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
