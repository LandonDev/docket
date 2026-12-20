// From T3 Code's `dottedPattern` in apps/server/src/preview/ServerBrowserPage.ts (MIT, Copyright (c) 2026 T3 Tools Inc.;
// THIRD-PARTY-NOTICES.md). Playwright's own quoting is gone: our lines quote names as JSON does.

export const MASKED_VALUE = '••••••••'

/**
 * One pattern for every value typed into a password field of the page, in each form a read could carry it (as is,
 * JSON-escaped, URL-encoded, form-encoded), longest first so a form inside another never leaves the rest showing. A short value (under four
 * characters) matches only as a whole word, so it does not mask unrelated text. Undefined when there is nothing to hide.
 */
export function dottedPattern(values: readonly string[]): RegExp | undefined {
  const sources = values
    .filter((value) => value.length > 0)
    .flatMap((value) => {
      const json = JSON.stringify(value).slice(1, -1)
      // as a page's address or a form's body carries it too
      const url = encodeURIComponent(value)
      const form = url.replace(/%20/g, '+')
      return [...new Set([value, json, url, form])].map((form) => ({ form, word: value.length < 4 }))
    })
    .sort((a, b) => b.form.length - a.form.length)
    .map(({ form, word }) => {
      const literal = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return word ? `(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])` : literal
    })
  return sources.length ? new RegExp(sources.join('|'), 'gu') : undefined
}

/**
 * What a page can make main hold and match on. A value is at most `SECRET_MAX_CHARS` long, a read takes the values of
 * at most `SECRET_FIELDS_MAX` password fields, and all the values kept for a page are at most `SECRETS_MAX_BYTES`
 * together.
 */
export const SECRET_MAX_CHARS = 256
export const SECRET_FIELDS_MAX = 64
export const SECRETS_MAX_BYTES = 16_384

/**
 * The values kept for a page, in the order given: each once, cut to size, admitted until the bytes are full. A value
 * once kept is never let go for a newer one, so a page cannot push a real value out of the mask by adding password
 * fields after it (twenty decoys, or twenty thousand); the caller gives what it must keep first: what the thread itself
 * typed into a password field, then what earlier reads saw, then this read's.
 */
export function capSecrets(values: readonly string[]): string[] {
  const kept = new Set<string>()
  let bytes = 0
  for (const raw of values) {
    const value = raw.slice(0, SECRET_MAX_CHARS)
    if (!value || kept.has(value)) continue
    const size = Buffer.byteLength(value)
    if (bytes + size > SECRETS_MAX_BYTES) continue
    kept.add(value)
    bytes += size
  }
  return [...kept]
}

/** The text with every password value of the page dotted out: applied to every answer before it is cut to size. */
export function maskValues(text: string, values: readonly string[]): string {
  const dotted = dottedPattern(values)
  return dotted ? text.replace(dotted, MASKED_VALUE) : text
}
