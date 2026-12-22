/**
 * @fileoverview Folds a name to the words two spellings of it share.
 * @module services/nsf/fold-name
 */

/** Lower-case words without accents or punctuation, for comparing names. */
export function foldName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
