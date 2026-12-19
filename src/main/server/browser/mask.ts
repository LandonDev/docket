// From T3 Code's `dottedPattern` in apps/server/src/preview/ServerBrowserPage.ts (MIT, Copyright (c) 2026 T3 Tools Inc.;
// THIRD-PARTY-NOTICES.md). Playwright's own quoting is gone: our lines quote names as JSON does.

export const MASKED_VALUE = '••••••••'

/**
 * One pattern for every value typed into a password field of the page, in each form a read could carry it (as is,
 * JSON-escaped), longest first so a form inside another never leaves the rest showing. A short value (under four
 * characters) matches only as a whole word, so it does not mask unrelated text. Undefined when there is nothing to hide.
 */
export function dottedPattern(values: readonly string[]): RegExp | undefined {
  const sources = values
    .filter((value) => value.length > 0)
    .flatMap((value) => {
      const json = JSON.stringify(value).slice(1, -1)
      return [...new Set([value, json])].map((form) => ({ form, word: value.length < 4 }))
    })
    .sort((a, b) => b.form.length - a.form.length)
    .map(({ form, word }) => {
      const literal = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return word ? `(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])` : literal
    })
  return sources.length ? new RegExp(sources.join('|'), 'gu') : undefined
}

/** What a page can make main hold and match on: at most this many password values, each cut to this length. */
export const SECRETS_MAX = 16
export const SECRET_MAX_CHARS = 256

/** The values kept for a page, newest last: each once, cut to size, the oldest let go past the cap. A page with a
 *  thousand password fields, or one a megabyte long, costs main no more than sixteen short ones. */
export function capSecrets(values: readonly string[]): string[] {
  const cut = values.filter((v) => v.length > 0).map((v) => v.slice(0, SECRET_MAX_CHARS))
  return [...new Set(cut.reverse())].slice(0, SECRETS_MAX).reverse()
}

/** The text with every password value of the page dotted out: applied to every answer before it is cut to size. */
export function maskValues(text: string, values: readonly string[]): string {
  const dotted = dottedPattern(values)
  return dotted ? text.replace(dotted, MASKED_VALUE) : text
}
