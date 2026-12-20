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
