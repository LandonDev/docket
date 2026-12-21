/**
 * A page in her answer (docs/agents/sister.md "Her answers"): data she writes in a ```page fence, drawn by the window
 * from the app's own parts. Never markup, never an address: every field is words or a number, drawn as text, so a page
 * fetches nothing and links nowhere. The shapes are the house kit's (plans/r7-house-kit.md, "The parts") for the
 * parts she may use, so the kit can draw the same data once it lands (`pageKitPort`, SisterPage.tsx). No pictures:
 * she has no picture read until slice S3. Checked by hand, field by field: anything else makes it no page.
 */
export type PageCell = string | number
export type SisterPagePart =
  | string
  | { heading: string; detail?: string }
  | { table: { columns: string[]; rows: PageCell[][] } }
  | { facts: [string, PageCell][] }
  | { scores: { value: PageCell; label: string; note?: string }[] }
  | { bars: [string, number][]; unit?: string }
  | { timeline: ([string, string] | [string, string, string])[] }
export type SisterPage = { title: string; parts: SisterPagePart[] }

/** A cell as the page shows it: a number in his locale's grouping, words as they are, nothing for a missing cell. */
export const cellWords = (c: PageCell | undefined): string => (c === undefined ? '' : typeof c === 'number' ? c.toLocaleString() : c)

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, max: number, min = 0): v is string => typeof v === 'string' && v.length >= min && v.length <= max
const opt = (v: unknown, max: number) => v === undefined || str(v, max)
const cell = (v: unknown): v is PageCell => str(v, 400) || (typeof v === 'number' && Number.isFinite(v))
const only = (o: Obj, keys: string[]) => Object.keys(o).every((k) => keys.includes(k))
const list = (v: unknown, min: number, max: number): v is unknown[] => Array.isArray(v) && v.length >= min && v.length <= max

function part(p: unknown): boolean {
  if (typeof p === 'string') return p.length <= 2_000
  if (!isObj(p)) return false
  if ('heading' in p) return only(p, ['heading', 'detail']) && str(p.heading, 200, 1) && opt(p.detail, 400)
  if ('table' in p) {
    const t = p.table
    return (
      only(p, ['table']) &&
      isObj(t) &&
      only(t, ['columns', 'rows']) &&
      list(t.columns, 1, 8) &&
      t.columns.every((c) => str(c, 80)) &&
      list(t.rows, 0, 200) &&
      t.rows.every((r) => list(r, 0, 8) && r.every(cell))
    )
  }
  if ('facts' in p) return only(p, ['facts']) && list(p.facts, 1, 40) && p.facts.every((f) => list(f, 2, 2) && str(f[0], 120) && cell(f[1]))
  if ('scores' in p)
    return only(p, ['scores']) && list(p.scores, 1, 4) && p.scores.every((s) => isObj(s) && only(s, ['value', 'label', 'note']) && cell(s.value) && str(s.label, 80) && opt(s.note, 120))
  if ('bars' in p)
    return only(p, ['bars', 'unit']) && opt(p.unit, 20) && list(p.bars, 1, 40) && p.bars.every((b) => list(b, 2, 2) && str(b[0], 120) && typeof b[1] === 'number' && Number.isFinite(b[1]) && b[1] >= 0)
  if ('timeline' in p) return only(p, ['timeline']) && list(p.timeline, 1, 60) && p.timeline.every((t) => list(t, 2, 3) && str(t[0], 40) && t.slice(1).every((w) => str(w, 400)))
  return false
}

/** Her page's JSON, or null when it is not a page she may draw. */
export function parsePage(raw: string): SisterPage | null {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isObj(data) || !only(data, ['title', 'parts']) || !str(data.title, 200, 1) || !list(data.parts, 1, 40) || !data.parts.every(part)) return null
  return data as SisterPage
}
