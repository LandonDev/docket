import { actingKind, mayAct, type Caller, type HostKind } from '@shared/computerKind'
import {
  BROWSER_CALL_DEADLINE_MS,
  BROWSER_CALL_METHOD,
  BrowserCallAnswerSchema,
  type BrowserCallParams,
  type BrowserCallTiming
} from '@shared/contract-browsercall'
import type { BrowserRoute } from './bridgeTools'
import type { BrowserResult } from './tools'
import { BROWSER_WORDS } from './words'

/**
 * The caller's half of `browser.call` (docs/agents/browser.md "A page on another computer"): a thread on a computer
 * where pages cannot open drives a page on the linked computer place.ts picks for it. Each tool call is one round trip;
 * the far side (remote/browserCall.ts) judges the call again and runs it. The answer's words cross as they are, refusals
 * and `ownerDrives` among them; its legs go to the journal, never to the model.
 */

/** The box is no kind of computer: its threads ask as one of his own, and the far side's switch for it decides. */
export const BOX_ACTS_AS: Caller = 'own'

export const FAR_WORDS = {
  upload: 'refused: an upload goes only from a thread on the computer that shows the page; this page is on another computer',
  offline: (name: string) => `refused: ${name}, where this thread's pages are, is not answering; try again once it is awake`,
  kind: (name: string) => `refused: this computer may not drive pages on ${name}`,
  notHere: 'refused: this computer takes no browser calls from that computer',
  onComputer: (name: string) => ` Pages open on ${name}, his computer: downloads land there, and uploads are refused.`,
  savedOn: (name: string) => `files saved above are on ${name}`
} as const

export interface FarBrowserDeps {
  /** how this computer asks: its kind, or BOX_ACTS_AS on the box */
  self(): Caller
  /** a computer's kind as the box's host list says it; null for one it does not know */
  kindOf(envId: string): HostKind | null
  /** the one round trip: a peer call on the link (rejects when the computer is offline) */
  call(envId: string, method: typeof BROWSER_CALL_METHOD, params: BrowserCallParams, deadlineMs: number): Promise<unknown>
  /** the root thread's workspace key, for its sign-in jar on the page's computer */
  workspaceOf?(rootId: string): string | undefined
  /** where a thread's pages live (place.ts), or null */
  place(rootId: string): string | null
  /** what he calls a computer */
  name(envId: string): string
  /** one call's legs, journaled */
  journal?(entry: { at: string; tool: string; ok: boolean } & BrowserCallTiming): void
  now?(): number
}

export class FarBrowser {
  /** each root's last call: calls of one thread go one after another, as the engine takes them */
  private readonly tails = new Map<string, Promise<unknown>>()
  private readonly now: () => number

  constructor(private readonly deps: FarBrowserDeps) {
    this.now = deps.now ?? Date.now
  }

  /** The route for a calling thread and its root: the placed computer, or null when none is. */
  routeFor(threadId: string, rootId: string = threadId): BrowserRoute | null {
    const at = this.deps.place(rootId)
    if (!at) return null
    const name = this.deps.name(at)
    return { at, note: FAR_WORDS.onComputer(name), call: (_root, tool, args, reviewer) => this.call(at, threadId, rootId, tool, args, reviewer) }
  }

  /** One tool call to the far computer: checked here, sent once, its words back unchanged. */
  async call(at: string, threadId: string, rootId: string, tool: string, args: Record<string, unknown>, reviewer: boolean): Promise<BrowserResult> {
    const name = this.deps.name(at)
    const kind = this.deps.kindOf(at)
    // The far side judges its own switch for this caller; here only the kinds (forwardRefusal's rule).
    if (!kind || !mayAct(this.deps.self(), actingKind(kind), 'command', { turnedOn: true })) return { text: FAR_WORDS.kind(name) }
    if (reviewer && (tool === 'browser_act' || tool === 'browser_needs_you' || (tool === 'browser_pages' && args['close'])))
      return { text: `${BROWSER_WORDS.refused}: a reviewer reads pages and does not act on them` }
    if (tool === 'browser_act' && hasUpload(args)) return { text: FAR_WORDS.upload }
    const queuedAt = this.now()
    const before = this.tails.get(rootId) ?? Promise.resolve()
    const space = this.deps.workspaceOf?.(rootId)
    const workspace = space && space.length <= 200 ? { workspace: space } : {}
    const run = before.catch(() => {}).then(() => this.once(at, name, { thread: { id: threadId }, rootId, tool, args, reviewer, ...workspace }, queuedAt))
    this.tails.set(rootId, run)
    try {
      return await run
    } finally {
      if (this.tails.get(rootId) === run) this.tails.delete(rootId)
    }
  }

  private async once(at: string, name: string, params: BrowserCallParams, queuedAt: number): Promise<BrowserResult> {
    const sentAt = this.now()
    let raw: unknown
    try {
      raw = await this.deps.call(at, BROWSER_CALL_METHOD, params, BROWSER_CALL_DEADLINE_MS)
    } catch (err) {
      this.journal(params.tool, false, sentAt - queuedAt, this.now() - sentAt, 0)
      const message = err instanceof Error ? err.message : String(err)
      return { text: /offline|not registered|dropped/i.test(err instanceof Error ? `${err.name} ${message}` : message) ? FAR_WORDS.offline(name) : message }
    }
    const answer = BrowserCallAnswerSchema.safeParse(raw)
    const total = this.now() - sentAt
    if (!answer.success) {
      this.journal(params.tool, false, sentAt - queuedAt, total, 0)
      return { text: `refused: ${name} answered something this computer does not read` }
    }
    const { text, image, engineMs } = answer.data
    this.journal(params.tool, true, sentAt - queuedAt, Math.max(0, total - engineMs), engineMs)
    const saved = /^download: .* saved to /m.test(text)
    return { text: saved ? `${text}\n${FAR_WORDS.savedOn(name)}` : text, ...(image ? { image } : {}) }
  }

  private journal(tool: string, ok: boolean, queueMs: number, linkMs: number, engineMs: number): void {
    this.deps.journal?.({ at: new Date(this.now()).toISOString(), tool, ok, queueMs, linkMs, engineMs })
  }
}

/** Whether a browser_act names an upload step. */
export function hasUpload(args: Record<string, unknown>): boolean {
  const steps = args['steps']
  return Array.isArray(steps) && steps.some((s) => !!s && typeof s === 'object' && (s as { do?: unknown }).do === 'upload')
}

/** Set by index.ts on a computer whose threads may drive pages elsewhere; null where none may. */
export const farBrowserHooks: { current: FarBrowser | null } = { current: null }
