/**
 * @fileoverview Reads letters without their accents, and folds a name to the words two spellings of
 * it share.
 * @module services/nsf/fold-name
 */

/** Latin letters that Unicode does not take apart into a plain letter and an accent. */
const WHOLE_LETTERS = new Map([
  ['ø', 'o'],
  ['Ø', 'O'],
  ['ł', 'l'],
  ['Ł', 'L'],
  ['đ', 'd'],
  ['Đ', 'D'],
  ['ı', 'i'],
  ['ß', 'ss'],
  ['ẞ', 'SS'],
  ['æ', 'ae'],
  ['Æ', 'Ae'],
  ['œ', 'oe'],
  ['Œ', 'Oe'],
  ['ð', 'd'],
  ['Ð', 'D'],
  ['þ', 'th'],
  ['Þ', 'Th'],
]);

/**
 * `text` with plain Latin letters, as NSF writes most names. Marks of other scripts stay, because
 * there they make another letter, as in `й`.
 */
export function plainLetters(text: string): string {
  return text
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .replace(/[øØłŁđĐıßẞæÆœŒðÐþÞ]/g, (letter) => WHOLE_LETTERS.get(letter) ?? letter)
    .normalize('NFC');
}

/** Lower-case words without accents or punctuation, for comparing names. */
export function foldName(value: string): string {
  return plainLetters(value)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
