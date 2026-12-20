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
/** The same test over words read in place (a plan or a report kept on this host). */
export function wordsHold(text: string, words: string) {
  const terms = termsOf(text)
  if (!terms.length) return false
  const found = new Set(words.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
  return terms.every((t) => found.has(t) || [...found].some((w) => w.startsWith(t)))
}
