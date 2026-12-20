/** A plan or report kept in place is read for a search from its start, this much and no more. */
export const PLACE_WORDS_BYTES = 256 * 1024
/** And this many of them a search. */
export const PLACE_FILES_MAX = 200
/** The words he types, as resource search reads them: letters and digits only, each a word's start, all of them. */
export function termsOf(text: string): string[] {
  return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, 12)
}
/** An FTS5 query that cannot carry an operator: every term quoted, each a prefix. Empty when nothing is searchable. */
export function ftsQuery(text: string) {
  return termsOf(text)
    .map((t) => `"${t}"*`)
    .join(' ')
}
/** And this many bytes in all a search, read fresh: a file unchanged since its last read is not read again (host.ts `placeWords`). */
export const PLACE_BYTES_MAX = 16 * 1024 * 1024
/** The kept words of all plans kept in place, in memory, at most this many bytes (`wordsCost`): the oldest go first. */
export const PLACE_CACHE_BYTES = 64 * 1024 * 1024
/** About what sorted words hold in memory: two bytes a letter and a string's own cost each. */
export function wordsCost(words: readonly string[]) {
  return words.reduce((n, w) => n + 2 * w.length + 32, 0)
}
/** A text's words, sorted, for `termsHold`. */
export function wordsOf(words: string): string[] {
  return [...new Set(words.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].sort()
}
/** Whether every term starts some word of `sorted` (from `wordsOf`): a binary search for each. */
export function termsHold(terms: readonly string[], sorted: readonly string[]) {
  return (
    terms.length > 0 &&
    terms.every((t) => {
      let lo = 0
      let hi = sorted.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (sorted[mid]! < t) lo = mid + 1
        else hi = mid
      }
      return lo < sorted.length && sorted[lo]!.startsWith(t)
    })
  )
}
/** The same test over words read in place (a plan or a report kept on this host). */
export function wordsHold(text: string, words: string) {
  return termsHold(termsOf(text), wordsOf(words))
}
