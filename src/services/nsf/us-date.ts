/**
 * @fileoverview The date form NSF's filters take. It ignores any other form without a word.
 * @module services/nsf/us-date
 */

/** `2026-01-31` as `01/31/2026`. */
export function usDate(isoDate: string): string;
export function usDate(isoDate: string | undefined): string | undefined;
export function usDate(isoDate: string | undefined) {
  return isoDate && `${isoDate.slice(5, 7)}/${isoDate.slice(8)}/${isoDate.slice(0, 4)}`;
}
