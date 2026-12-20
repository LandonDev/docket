import type { AxNode } from '../box/ax'
import { refuse, type CdpLink } from './link'

/** One frame of a page (`pageFrames`): '' is the page's own. */
export interface FrameCtx {
  key: string
  /** the DevTools session that serves its nodes ('' is the page itself) */
  sid: string
  /** a frame of the page's process: its id, for reading its own tree through the page's session */
  axFrame?: string
  /** the frame its owner element is in, and that element */
  parent: string | null
  owner: number | null
  /** where its viewport's (0, 0) is on the page */
  offset: [number, number]
}

export interface DomNode {
  nodeName: string
  backendNodeId: number
  frameId?: string
  attributes?: string[]
  children?: DomNode[]
  shadowRoots?: DomNode[]
  pseudoElements?: DomNode[]
  contentDocument?: DomNode
}

export const attr = (n: DomNode, name: string): string | undefined => {
  const a = n.attributes ?? []
  for (let i = 0; i < a.length; i += 2) if (a[i] === name) return a[i + 1]
  return undefined
}

export interface PageFrames {
  frames: FrameCtx[]
  /** password fields of every frame, keyed `<frame>:<backend>` */
  passwords: Set<string>
  /** each node's parent in its frame by the same key (a shadow root's is its host, a pseudo-element's its element) */
  parents: Map<string, number>
}

/**
 * Every frame of the page, the page's own first: where its nodes are served (a frame of the page's process through
 * the page's session, one of another site through its own child session, `oopifs`), which element owns it, and where
 * its pixels sit on the page (an out-of-process frame's boxes are its own viewport's). Moved from the box service.
 */
export async function pageFrames(link: CdpLink, sid: string, oopifs: ReadonlyMap<string, string>): Promise<PageFrames> {
  const frames: FrameCtx[] = []
  const passwords = new Set<string>()
  const parents = new Map<string, number>()
  const visit = async (session: string, key: string, parent: string | null, owner: number | null, offset: [number, number], depth: number): Promise<void> => {
    frames.push({ key, sid: session, parent, owner, offset })
    const { root } = await link.send<{ root: DomNode }>('DOM.getDocument', { depth: -1, pierce: true }, session)
    const remote: { frame: string; owner: number; parent: string }[] = []
    const walk = (n: DomNode, at: string, up: number | null): void => {
      if (up !== null) parents.set(`${at}:${n.backendNodeId}`, up)
      if (n.nodeName === 'INPUT' && attr(n, 'type')?.toLowerCase() === 'password') passwords.add(`${at}:${n.backendNodeId}`)
      if (n.frameId && (n.nodeName === 'IFRAME' || n.nodeName === 'FRAME')) {
        if (n.contentDocument) {
          frames.push({ key: n.frameId, sid: session, axFrame: n.frameId, parent: at, owner: n.backendNodeId, offset })
          walk(n.contentDocument, n.frameId, null)
        } else if (oopifs.has(n.frameId)) remote.push({ frame: n.frameId, owner: n.backendNodeId, parent: at })
      }
      if (n.children) for (const c of n.children) walk(c, at, n.backendNodeId)
      if (n.shadowRoots) for (const c of n.shadowRoots) walk(c, at, n.backendNodeId)
      if (n.pseudoElements) for (const c of n.pseudoElements) walk(c, at, n.backendNodeId)
    }
    walk(root, key, null)
    if (depth >= 3) return
    for (const r of remote) {
      const box = await link.send<{ model: { content: number[] } }>('DOM.getBoxModel', { backendNodeId: r.owner }, session).catch(() => null)
      if (box) await visit(oopifs.get(r.frame)!, r.frame, r.parent, r.owner, [offset[0] + box.model.content[0]!, offset[1] + box.model.content[1]!], depth + 1).catch(() => {})
    }
  }
  await visit(sid, '', null, null, [0, 0], 0)
  return { frames, passwords, parents }
}

/** The page's tree with each frame's own read in under the element that owns it. Optionally reuses an already-fetched main-frame AX tree. */
export async function frameNodes(link: CdpLink, frames: readonly FrameCtx[], preMain?: AxNode[]): Promise<AxNode[]> {
  if (frames.length === 1 && preMain) {
    // Fast path: single-frame page with main AX tree already fetched in parallel with pageFrames
    return preMain.map((n) => (n.frame === '' ? n : { ...n, frame: '' }))
  }
  const all: AxNode[] = []
  const reads = await Promise.all(
    frames.map((f, i) =>
      i === 0 && preMain
        ? Promise.resolve({ nodes: preMain })
        : link.send<{ nodes: AxNode[] }>('Accessibility.getFullAXTree', f.axFrame ? { frameId: f.axFrame } : {}, f.sid).catch(() => ({ nodes: [] as AxNode[] }))
    )
  )
  for (const [i, f] of frames.entries()) {
    const prefix = f.key ? `${f.key}|` : ''
    const raw = reads[i]!.nodes
    const nodes: AxNode[] = new Array(raw.length)
    for (let j = 0; j < raw.length; j++) {
      const n = raw[j]!
      if (!prefix) {
        nodes[j] = { ...n, frame: '' }
      } else {
        const kids = n.childIds
        const mappedKids = kids ? new Array<string>(kids.length) : []
        if (kids) for (let k = 0; k < kids.length; k++) mappedKids[k] = `${prefix}${kids[k]}`
        nodes[j] = { ...n, nodeId: `${prefix}${n.nodeId}`, childIds: mappedKids, frame: f.key }
      }
    }
    if (f.owner !== null) {
      const inner = new Set<string>()
      for (let j = 0; j < nodes.length; j++) {
        const kids = nodes[j]!.childIds
        if (kids) for (let k = 0; k < kids.length; k++) inner.add(kids[k]!)
      }
      const owner = all.find((n) => n.frame === f.parent && n.backendDOMNodeId === f.owner)
      if (owner) {
        const top: string[] = []
        for (let j = 0; j < nodes.length; j++) {
          const nid = nodes[j]!.nodeId
          if (!inner.has(nid)) top.push(nid)
        }
        owner.childIds = [...(owner.childIds ?? []), ...top]
      }
    }
    for (let j = 0; j < nodes.length; j++) all.push(nodes[j]!)
  }
  return all
}

/** An element's box in the page's pixels (its frame's offset added), or null when it is not laid out. */
export async function boxOf(link: CdpLink, f: FrameCtx, backend: number): Promise<{ x: number; y: number; w: number; h: number } | null> {
  try {
    const { model } = await link.send<{ model: { border: number[] } }>('DOM.getBoxModel', { backendNodeId: backend }, f.sid)
    const xs = model.border.filter((_, i) => i % 2 === 0)
    const ys = model.border.filter((_, i) => i % 2 === 1)
    const x = Math.round(Math.min(...xs) + f.offset[0])
    const y = Math.round(Math.min(...ys) + f.offset[1])
    return { x, y, w: Math.max(0, Math.round(Math.max(...xs) + f.offset[0]) - x), h: Math.max(0, Math.round(Math.max(...ys) + f.offset[1]) - y) }
  } catch {
    return null
  }
}

/**
 * What a click at this point would land on must be the element meant. The page's own hit test is the truth (as
 * `elementFromPoint` answers it: a layer that takes no pointer events is clicked through, and a node in a user-agent
 * shadow tree is its control's): the node hit must be the element, inside it, or an element that holds it, never a
 * control laid over its centre from beside it. It follows the point into each frame the read shows; a frame it cannot
 * follow (a plugin, one not attached yet) is refused. Moved from the box service.
 */
export async function landsOn(link: CdpLink, read: PageFrames, [x, y]: [number, number], node: { backend: number | null; frame: string } | null, index?: number, browserName = 'the box browser'): Promise<void> {
  const { frames: inPage, parents } = read
  let at = inPage[0]!
  let hit: { backendNodeId: number; frameId?: string } | null = null
  let where = at
  let pseudo = false
  for (let depth = 0; depth < 4; depth++) {
    try {
      // The box model, the click and the frame offsets are in the window's coordinates; the hit test reads the page's,
      // so the frame's own scroll is added (live, 2026-11-29: Forms' builder scrolls its document 33 px, and every
      // small button low in it read as covered by what lay 33 px above it).
      const { cssLayoutViewport: scroll } = await link.send<{ cssLayoutViewport: { pageX: number; pageY: number } }>('Page.getLayoutMetrics', {}, at.sid)
      hit = await link.send<{ backendNodeId: number; frameId?: string }>('DOM.getNodeForLocation', { x: Math.round(x - at.offset[0] + scroll.pageX), y: Math.round(y - at.offset[1] + scroll.pageY), includeUserAgentShadowDOM: true, ignorePointerEventsNone: false }, at.sid)
    } catch {
      return refuse('out_of_bounds', `nothing on the page is at ${x},${y}`, { coordinate: [x, y] })
    }
    // a frame of this session's process is reached by the hit test itself; its nodes say which
    where = inPage.find((c) => c.sid === at.sid && c.axFrame !== undefined && c.axFrame === hit!.frameId) ?? at
    const { node: under } = await link.send<{ node: { nodeName: string; pseudoType?: string } }>('DOM.describeNode', { backendNodeId: hit.backendNodeId }, at.sid)
    pseudo = under.pseudoType !== undefined
    if (['OBJECT', 'EMBED'].includes(under.nodeName)) refuse('action_unsupported', `that point is on an embedded plugin, which ${browserName} does not read`)
    if (under.nodeName !== 'IFRAME' && under.nodeName !== 'FRAME') break
    const next = inPage.find((c) => c.owner === hit!.backendNodeId && c.parent === where.key && c.sid !== at.sid)
    if (!next) refuse('action_unsupported', `that point is inside an embedded frame ${browserName} has not read; read the window again`)
    at = next!
  }
  if (!node || node.backend === null || !hit) return
  // a pseudo-element (a card's ::after laid over its input) is its element's own box, as elementFromPoint answers
  const struck = pseudo ? parents.get(`${where.key}:${hit.backendNodeId}`) : hit.backendNodeId
  /** whether `b` is `a` or holds it, in the target's frame */
  const holds = (b: number, a: number): boolean => {
    for (let n: number | undefined = a, hops = 0; n !== undefined && hops < 4096; n = parents.get(`${node.frame}:${n}`), hops++) if (n === b) return true
    return false
  }
  const linked = where.key === node.frame && struck !== undefined && (holds(node.backend, struck) || holds(struck, node.backend))
  if (!linked) refuse('action_unsupported', `something else covers ${index !== undefined ? `[${index}]` : 'that element'} at its centre; read the window again`, index !== undefined ? { element: index } : {})
}
