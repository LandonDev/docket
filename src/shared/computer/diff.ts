/**
 * The observation diff (docs/computer-protocol.md §4.4) on observation text: a port of
 * native/tc-computer/Sources/AXText/Diff.swift, held to it by the shared fixtures in
 * src/main/server/computer/fixtures/diff/ (diff.test.ts here, DiffFixtureTests.swift there).
 * Swift builds its base from the AX reader's rows; here both reads are full texts that
 * `formatObservation` wrote, parsed back with `parseObservation`.
 *
 * Also the browser's visible clip (§4.3, §25.5): one screen above and three below.
 */
import {
  formatDocumentLine,
  formatHeader,
  formatLine,
  formatOthers,
  MENU_CLOSED_NOTE,
  parseObservation,
  type ObservationLine,
  type ParsedObservation
} from './observation'
import { OBSERVATION_BUDGET, OBSERVATION_TEXT } from './protocol'

/** Why a read came back whole: Swift's `FullReason`. */
export type FullReason =
  'first' | 'windowChanged' | 'moved' | 'reordered' | 'tooLarge' | 'unsaid' | 'menuBar'

export type DiffResult =
  | { kind: 'full'; text: string; reason: FullReason }
  | { kind: 'diff'; text: string }
  | { kind: 'unchanged'; text: string }

interface BaseLine {
  /** the shown parent's number, 0 at the top */
  parent: number
  /** `[3] text area = "…"` without geometry; a range member `[7] ruler marker` */
  body: string
  role: string
  /** the first number of the range line it showed in */
  range?: number
}

/** Swift's `Base` and the rows of `Layout` the diff prints from, read off one full text. */
interface Base {
  parsed: ParsedObservation
  lines: Map<number, BaseLine>
  order: Map<number, number[]>
  /** container → its `… n more` line; 0 → the `(truncated: …)` line */
  summaries: Map<number, string>
  stubs: Map<number, string[]>
  menus: Map<number, string>
  notes: Set<number>
  /** element number → its row in `parsed.lines` */
  rows: Map<number, number>
  others: string | null
  document: string | null
}

const indent = (depth: number): string =>
  ' '.repeat(OBSERVATION_TEXT.indentSpaces * Math.min(depth, OBSERVATION_TEXT.maxDepth))
const bytes = (s: string): number => new TextEncoder().encode(s).length
const depthOf = (l: ObservationLine): number => ('depth' in l ? l.depth : 0)
/** A line as printed at depth 0: Swift's `layout.body(r)`. */
const bodyOf = (l: ObservationLine): string => formatLine('depth' in l ? { ...l, depth: 0 } : l)

function readBase(text: string): Base {
  const parsed = parseObservation(text)
  const b: Base = {
    parsed,
    lines: new Map(),
    order: new Map(),
    summaries: new Map(),
    stubs: new Map(),
    menus: new Map(),
    notes: new Set(),
    rows: new Map(),
    others: parsed.others.length ? formatOthers(parsed.others) : null,
    document: parsed.header.document
      ? formatDocumentLine({ ...parsed.header.document, changed: false })
      : null
  }
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V): void =>
    void (m.get(k) ?? m.set(k, []).get(k)!).push(v)
  // the element shown at each depth, for the parent of the next deeper line
  const stack: number[] = []
  parsed.lines.forEach((l, r) => {
    const d = depthOf(l)
    const p = d === 0 ? 0 : (stack[d - 1] ?? 0)
    switch (l.type) {
      case 'element':
        b.lines.set(l.index, { parent: p, body: bodyOf({ ...l, frame: undefined }), role: l.role })
        push(b.order, p, l.index)
        b.rows.set(l.index, r)
        stack.length = d
        stack[d] = l.index
        break
      case 'range':
        for (let i = l.first; i <= l.last; i++) {
          b.lines.set(i, { parent: p, body: `[${i}] ${l.role}`, role: l.role, range: l.first })
          push(b.order, p, i)
        }
        break
      case 'menuBar':
        b.menus.set(l.index, bodyOf(l))
        break
      case 'more':
        b.summaries.set(p, bodyOf(l))
        break
      case 'stub':
        push(b.stubs, p, bodyOf(l))
        break
      case 'note':
        b.notes.add(p)
        break
      case 'truncated':
        b.summaries.set(0, bodyOf(l))
        break
    }
  })
  return b
}

/** Pre-order over shown elements under `from`, not `from` itself. */
function walk(order: Map<number, number[]>, from: number, visit: (i: number) => void): void {
  for (const c of order.get(from) ?? []) {
    visit(c)
    walk(order, c, visit)
  }
}

/** Roots in reading order, a run of one range line's members kept together. */
function runs(roots: number[], lines: Map<number, BaseLine>): number[][] {
  const out: number[][] = []
  for (const i of roots) {
    const r = lines.get(i)?.range
    const run = out.at(-1)
    const last = run?.at(-1)
    if (r !== undefined && last !== undefined && lines.get(last)?.range === r && last === i - 1)
      run!.push(i)
    else out.push([i])
  }
  return out
}

const sameMap = <V>(a: Map<number, V>, b: Map<number, V>, eq: (x: V, y: V) => boolean): boolean =>
  a.size === b.size && [...a].every(([k, v]) => b.has(k) && eq(v, b.get(k)!))
const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i])

/**
 * §4.4 `auto`: `prev` is the full text of the last read returned for this page (whatever kind it
 * answered as; null when none), `next` the full text just read. `navigated` drops the base, as an
 * epoch change does. Answers the whole text, the diff, or the header with ` · no changes`.
 */
export function diffObservation(
  prev: string | null,
  next: string,
  opts: { navigated?: boolean } = {}
): DiffResult {
  if (prev === null || opts.navigated) return { kind: 'full', text: next, reason: 'first' }
  const base = readBase(prev)
  const now = readBase(next)
  const full = (reason: FullReason): DiffResult => ({ kind: 'full', text: next, reason })

  if (!sameMap(base.menus, now.menus, (a, b) => a === b)) return full('menuBar')
  // the shown picture must change only by what the grammar can say
  for (const [i, line] of now.lines)
    if (base.lines.has(i) && base.lines.get(i)!.parent !== line.parent) return full('moved')
  for (const [p, kids] of now.order) {
    const common = kids.filter((i) => base.lines.has(i))
    const before = (base.order.get(p) ?? []).filter((i) => now.lines.has(i))
    if (!sameList(common, before)) return full('reordered')
  }
  if (!sameMap(base.stubs, now.stubs, sameList)) return full('moved')

  const out: string[] = []
  // removed: each gone subtree by its root, a gone run of range members as one range line
  const gone = (i: number): boolean => !now.lines.has(i)
  const removedRoots: number[] = []
  walk(base.order, 0, (i) => {
    if (gone(i) && !(base.lines.get(i)!.parent !== 0 && gone(base.lines.get(i)!.parent)))
      removedRoots.push(i)
  })
  for (const run of runs(removedRoots, base.lines)) {
    if (run.length > 1) {
      out.push(`- [${run[0]}]–[${run.at(-1)}] ${run.length} × ${base.lines.get(run[0])!.role}`)
      continue
    }
    let inside = 0
    walk(base.order, run[0], () => inside++)
    out.push(`- ${base.lines.get(run[0])!.body}${inside > 0 ? ` (and ${inside} inside)` : ''}`)
  }

  // changed: the new line under its own number; a container whose summary moved carries it one level under
  const summaryChanged = new Set<number>()
  for (const [k, s] of now.summaries)
    if (k !== 0 && base.lines.has(k) && base.summaries.get(k) !== s) summaryChanged.add(k)
  for (const k of base.summaries.keys())
    if (k !== 0 && now.lines.has(k) && !now.summaries.has(k)) summaryChanged.add(k)
  // a menu that took or lost the closed-menu note says it under its `~` line
  for (const k of new Set([...base.notes, ...now.notes]))
    if (base.notes.has(k) !== now.notes.has(k) && base.lines.has(k) && now.lines.has(k))
      summaryChanged.add(k)
  const shown = (i: number): string => {
    const r = now.rows.get(i)
    return r === undefined ? now.lines.get(i)!.body : bodyOf(now.parsed.lines[r])
  }
  walk(now.order, 0, (i) => {
    const old = base.lines.get(i)
    const line = now.lines.get(i)
    if (!old || !line) return
    const moved = summaryChanged.has(i)
    if (old.body === line.body && !moved) return
    out.push(`~ ${shown(i)}`)
    if (moved && now.summaries.has(i)) out.push(indent(1) + now.summaries.get(i))
    if (moved && now.notes.has(i)) out.push(indent(1) + MENU_CLOSED_NOTE)
  })

  // added: each new subtree by its root, siblings next to each other in one group
  const added = (i: number): boolean => !base.lines.has(i)
  const addedRoots: number[] = []
  walk(now.order, 0, (i) => {
    const p = now.lines.get(i)!.parent
    if (added(i) && !(p !== 0 && added(p))) addedRoots.push(i)
  })
  let lastGroup: { parent: number; after: number } | null = null
  for (const run of runs(addedRoots, now.lines)) {
    const first = now.lines.get(run[0])!
    const siblings = now.order.get(first.parent) ?? []
    const at = siblings.indexOf(run[0])
    if (!lastGroup || lastGroup.parent !== first.parent || lastGroup.after !== at - 1)
      out.push(first.parent === 0 ? '+ at top:' : `+ in [${first.parent}]:`)
    lastGroup = { parent: first.parent, after: siblings.indexOf(run.at(-1)!) }
    const r = now.rows.get(run[0])
    if (run.length > 1)
      out.push(indent(1) + `[${run[0]}]–[${run.at(-1)}] ${run.length} × ${first.role}`)
    else if (r === undefined) out.push(indent(1) + first.body)
    else out.push(...subtreeLines(now.parsed.lines, r))
  }

  const footer = now.summaries.get(0)
  if (footer !== undefined && footer !== base.summaries.get(0)) out.push(footer)
  if (base.summaries.has(0) && footer === undefined) return full('unsaid')
  if (base.others && !now.others) return full('unsaid')
  if (now.others && now.others !== base.others) out.unshift(now.others)
  // the document line only when it changed: a diff never names an unchanged document
  if (base.document && !now.document) return full('unsaid')
  if (now.document && now.document !== base.document)
    out.unshift(formatDocumentLine({ ...now.parsed.header.document!, changed: true }))

  if (!out.length)
    return { kind: 'unchanged', text: formatHeader({ ...now.parsed.header, change: 'unchanged' }) }
  const text = [formatHeader({ ...now.parsed.header, change: 'diff' }), ...out].join('\n')
  const size = bytes(text)
  if (
    size > OBSERVATION_BUDGET.diffMaxShare * bytes(next) ||
    size > OBSERVATION_BUDGET.diffMaxBytes
  )
    return full('tooLarge')
  return { kind: 'diff', text }
}

/** A row and every line under it, one level under an added marker. */
function subtreeLines(lines: ObservationLine[], root: number): string[] {
  const d = depthOf(lines[root])
  const out = [indent(1) + bodyOf(lines[root])]
  for (
    let r = root + 1;
    r < lines.length && lines[r].type !== 'truncated' && depthOf(lines[r]) > d;
    r++
  ) {
    const l = lines[r]
    out.push(indent(depthOf(l) - d + 1) + bodyOf(l))
  }
  return out
}

/** The caller's closing line when the clip cut elements below. */
export const MORE_BELOW = (n: number): string =>
  `… ${n} more below: browser_find or browser_read {full}`

/**
 * The visible clip (§4.3 inside a web area): keep element lines whose rect (CSS px, by element
 * number) meets the band from one screen above the viewport to three screens below it. A line
 * with no rect stays, every ancestor of a kept line stays so depths hold, and a line that is not
 * an element (a summary, a stub, a range) goes with its parent. `below` counts element lines cut
 * under the band.
 */
export function clipVisible(
  lines: ObservationLine[],
  rects: ReadonlyMap<number, { y: number; h: number }>,
  viewport: { top: number; height: number }
): { lines: ObservationLine[]; below: number } {
  const lo = viewport.top - viewport.height
  const hi = viewport.top + 4 * viewport.height
  const keep = lines.map(() => false)
  const parentRow: number[] = []
  const stack: number[] = []
  lines.forEach((l, r) => {
    const d = depthOf(l)
    parentRow[r] = l.type === 'truncated' || d === 0 ? -1 : (stack[d - 1] ?? -1)
    if (l.type !== 'element') return
    stack.length = d
    stack[d] = r
    const rect = rects.get(l.index)
    if (rect && (rect.y + rect.h <= lo || rect.y >= hi)) return
    for (let a = r; a >= 0 && !keep[a]; a = parentRow[a]) keep[a] = true
  })
  const below = lines.filter(
    (l, r) => l.type === 'element' && !keep[r] && rects.get(l.index)!.y >= hi
  ).length
  return {
    lines: lines.filter((l, r) =>
      l.type === 'element' ? keep[r] : parentRow[r] === -1 || keep[parentRow[r]]
    ),
    below
  }
}
