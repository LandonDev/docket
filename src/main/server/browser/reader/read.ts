import { clipVisible } from '@shared/computer/diff'
import type { ObservationLine } from '@shared/computer/observation'
import { observationText, readTree, type AxNode, type IndexBook, type ReadTree } from '../box/ax'
import { capSecrets, maskValues, SECRET_FIELDS_MAX, SECRET_MAX_CHARS } from '../mask'
import { frameNodes, pageFrames, type PageFrames } from './frames'
import type { CdpLink } from './link'

/** What one read of a page found: the observation text (masked, before any tail), and what acting on it needs. */
export interface PageRead {
  text: string
  tree: ReadTree
  frames: PageFrames
  title: string
  url: string
  loading: boolean
  width: number
  height: number
  /** element lines cut under the visible clip */
  below: number
  /** values typed in password fields now: dotted out of this and every later answer */
  secrets: string[]
  ms: number
}

export interface ReadOptions {
  /** the page's key in the book: refs are `<page>:<frame>:<backend>` */
  page: string
  /** the header's `app` word: the page id and its address */
  label: (url: string) => string
  others: string[]
  /** only this element's subtree */
  root?: number
  /** the whole page, not only what is on screen and near it */
  full?: boolean
  /** every field's value whole in `tree` */
  whole?: boolean
  budget?: number
}

interface LayoutSnapshot {
  documents: { nodes: { backendNodeId?: number[] }; layout: { nodeIndex: number[]; bounds: number[][] } }[]
}

/** Each main-frame node's box top and height in document pixels, by backend id: one call for the whole page. */
async function rectsOf(link: CdpLink, sid: string): Promise<Map<number, { y: number; h: number }>> {
  const out = new Map<number, { y: number; h: number }>()
  const snap = await link.send<LayoutSnapshot>('DOMSnapshot.captureSnapshot', { computedStyles: [] }, sid).catch(() => null)
  const doc = snap?.documents[0]
  if (!doc) return out
  const ids = doc.nodes.backendNodeId ?? []
  doc.layout.nodeIndex.forEach((node, i) => {
    const b = doc.layout.bounds[i]
    const id = ids[node]
    if (b && id !== undefined && !out.has(id)) out.set(id, { y: b[1]!, h: b[3]! })
  })
  return out
}

/** The values in the page's password fields, to be dotted out of everything the thread reads (T3's `dottedPattern`). */
async function passwordValues(link: CdpLink, frames: PageFrames): Promise<string[]> {
  const values: string[] = []
  await Promise.all(
    // the page's password fields in its own order, each value cut: a page cannot make this read large. Twenty decoy
    // fields beside a real one are all read, so none of them hides it (mask.ts keeps what was seen first).
    [...frames.passwords].slice(0, SECRET_FIELDS_MAX).map(async (key) => {
      const cut = key.lastIndexOf(':')
      const frame = frames.frames.find((f) => f.key === key.slice(0, cut))
      if (!frame) return
      try {
        const { object } = await link.send<{ object: { objectId?: string } }>('DOM.resolveNode', { backendNodeId: Number(key.slice(cut + 1)) }, frame.sid)
        if (!object.objectId) return
        const r = await link.send<{ result: { value?: unknown } }>('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: `function () { return String(this.value).slice(0, ${SECRET_MAX_CHARS}) }`, returnByValue: true }, frame.sid)
        if (typeof r.result.value === 'string' && r.result.value) values.push(r.result.value)
      } catch {
        // gone since the walk: nothing to hide
      }
    })
  )
  return capSecrets(values)
}

/** A page's title as an answer carries it: a page cannot make a header long. */
export const TITLE_MAX = 200
export const cutTitle = (title: string): string => (title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX)}…` : title)

/**
 * One read of a page into §4.1's lines: the frames walked once, the trees of every frame, the layout and the page's
 * facts read side by side. A page read is clipped to what is on screen, one screen above and three below, unless it
 * asks for the whole page or a subtree.
 */
export async function readPage(link: CdpLink, sid: string, oopifs: ReadonlyMap<string, string>, book: IndexBook, o: ReadOptions): Promise<PageRead> {
  const started = performance.now()
  const clip = o.root === undefined && !o.full
  // Start all main-frame reads (including DOMSnapshot when clipping) simultaneously instead of serially.
  const [frames, mainAx, metrics, state, rects] = await Promise.all([
    pageFrames(link, sid, oopifs),
    link.send<{ nodes: AxNode[] }>('Accessibility.getFullAXTree', {}, sid).catch(() => ({ nodes: [] as AxNode[] })),
    link.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number; pageY: number } }>('Page.getLayoutMetrics', {}, sid),
    link.send<{ result: { value?: { ready: string; title: string; url: string } } }>(
      'Runtime.evaluate',
      { expression: '({ready: document.readyState, title: document.title, url: location.href})', returnByValue: true },
      sid
    ),
    clip ? rectsOf(link, sid) : Promise.resolve(new Map<number, { y: number; h: number }>())
  ])
  const width = Math.max(1, Math.round(metrics.cssVisualViewport.clientWidth))
  const height = Math.max(1, Math.round(metrics.cssVisualViewport.clientHeight))
  const pageY = metrics.cssVisualViewport.pageY
  const raw = state.result.value ?? { ready: 'complete', title: '', url: '' }
  const [nodes, secrets] = await Promise.all([
    frameNodes(link, frames.frames, mainAx.nodes),
    frames.passwords.size > 0 ? passwordValues(link, frames) : Promise.resolve([] as string[])
  ])
  const facts = { ready: raw.ready, title: cutTitle(String(raw.title ?? '')), url: String(raw.url ?? '').slice(0, 2_000) }
  let tree = readTree(nodes, book, { page: o.page, passwords: frames.passwords, ...(o.root !== undefined ? { root: o.root } : {}), ...(o.whole ? { whole: true } : {}) })
  let below = 0
  if (clip && rects.size > 0) {
    const byIndex = new Map<number, { y: number; h: number }>()
    for (let i = 0; i < tree.kept.length; i++) {
      const k = tree.kept[i]!
      if (k.frame === '' && k.backend !== null) {
        const r = rects.get(k.backend)
        if (r) byIndex.set(k.line.index, r)
      }
    }
    const lines: ObservationLine[] = tree.kept.map((k) => ({ type: 'element' as const, ...k.line }))
    const cut = clipVisible(lines, byIndex, { top: pageY, height })
    const keep = new Set<number>()
    for (let i = 0; i < cut.lines.length; i++) {
      const l = cut.lines[i]!
      if (l.type === 'element') keep.add(l.index)
    }
    below = cut.below
    tree = { kept: tree.kept.filter((k) => keep.has(k.line.index)), focused: tree.focused !== null && keep.has(tree.focused) ? tree.focused : null }
  }
  const t = observationText({ app: o.label(facts.url), window: facts.title, width, height, loading: facts.ready !== 'complete', others: o.others }, tree, null, o.budget)
  return { text: maskValues(t.text, secrets), tree, frames, title: facts.title, url: facts.url, loading: facts.ready !== 'complete', width, height, below, secrets, ms: Math.round(performance.now() - started) }
}
