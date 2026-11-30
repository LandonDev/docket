import type { WorkingPush } from '@shared/contract-work-working'
import type { CanvasSource } from '@shared/work'
import type { Caller } from './modules'
import { pathCheckedHere, type WorkingKeeper, type WorkingTouch } from './working'

/**
 * The watch wire (docs/agents/work-subagent-file.md "Watching"): a socket that shows a Work thread asks
 * `work.watch` for its pane, and from then on hears `work.touch` for that pane alone, as its subagents' tool calls
 * land. A subscription, never a broadcast: no socket that did not ask hears a touch, and none hears one whose source
 * its fence does not admit. Per socket, the newest touch for each item and agent goes out at most four times a second,
 * the last one always; `seq` rises per pane. Subscriptions end with their socket and when Work turns off.
 */

/** The least time between two touches of one item and agent to one socket. */
export const TOUCH_GAP_MS = 250

type Send = (p: WorkingPush) => void
/** A socket's send, as the router hands it: it takes any Work push. */
type SocketSend = (p: import('@shared/contract-work').WorkPush) => void

interface Watcher {
  send: Send
  by: Caller
  /** the newest touch not yet sent, by item (or ref) and agent */
  waiting: Map<string, { write?: WorkingPush; other?: WorkingPush }>
  /** when each key last went out */
  sentAt: Map<string, number>
  timer: ReturnType<typeof setTimeout> | null
  off: (() => void) | null
}

export interface WatchDeps {
  /** this host, for which paths it checks itself (`pathCheckedHere`) */
  host: string
  /** the fence: whether `by` may name this path (ctx.reaches) */
  reaches(by: Caller, path: string): boolean
  now?(): number
}

export class WatchHub {
  /** pane → its watchers, keyed by the socket's own send */
  private panes = new Map<string, Map<Send, Watcher>>()
  private seqs = new Map<string, number>()

  constructor(
    private readonly keeper: WorkingKeeper,
    private readonly deps: WatchDeps
  ) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** Whether the caller's fence admits a source: a path only where the fence reaches it; LifeOS, Google and the rest name no path. */
  admits(by: Caller, source: CanvasSource): boolean {
    const path = pathCheckedHere(source, this.deps.host)
    return !path || this.deps.reaches(by, path)
  }

  /** Starts or stops one socket's watch of a pane; a socket's going ends it. Answers the names a start reads. */
  set(socket: { send: SocketSend; signal?: AbortSignal }, by: Caller, pane: string, on: boolean): { by: string; ref: string; kind: import('@shared/work').CanvasKind; title: string }[] {
    let watchers = this.panes.get(pane)
    const had = watchers?.get(socket.send)
    if (!on) {
      if (had) this.drop(pane, had)
      return []
    }
    if (!had) {
      if (!watchers) this.panes.set(pane, (watchers = new Map()))
      const watcher: Watcher = { send: socket.send, by, waiting: new Map(), sentAt: new Map(), timer: null, off: null }
      if (socket.signal) {
        const gone = (): void => this.drop(pane, watcher)
        if (socket.signal.aborted) return []
        socket.signal.addEventListener('abort', gone, { once: true })
        watcher.off = () => socket.signal?.removeEventListener('abort', gone)
      }
      watchers.set(socket.send, watcher)
    }
    return this.keeper.names(pane, (source) => this.admits(by, source))
  }

  private drop(pane: string, watcher: Watcher): void {
    if (watcher.timer) clearTimeout(watcher.timer)
    watcher.off?.()
    const watchers = this.panes.get(pane)
    watchers?.delete(watcher.send)
    if (watchers && !watchers.size) this.panes.delete(pane)
  }

  /** How many sockets watch a pane (a test's and the doctor's count). */
  watching(pane: string): number {
    return this.panes.get(pane)?.size ?? 0
  }

  /** One touch from the keeper: to each socket watching its pane whose fence admits it. */
  touch(t: WorkingTouch): void {
    const watchers = this.panes.get(t.pane)
    if (!watchers?.size) return
    for (const watcher of watchers.values()) {
      // Fenced by the touch's own source, never by the record, which may not keep this thing (a read after a write).
      if (!this.admits(watcher.by, t.source)) continue
      // One clock a pair of item and agent; under it the latest write waits apart from any other touch, so a read, an
      // open or a suggestion never takes a write's place, or its `where`.
      const key = `${t.sessionId}\0${t.item ?? t.ref}`
      // A ref that has just gained its item keeps its clock and what waited under it, so the tab's appearing never
      // lets two touches of one file and author out inside one gap.
      if (t.item) this.carry(watcher, `${t.sessionId}\0${t.ref}`, key)
      const slots = watcher.waiting.get(key) ?? {}
      watcher.waiting.set(key, slots)
      slots[t.effect === 'write' ? 'write' : 'other'] = {
        push: 'work.touch',
        pane: t.pane,
        by: t.sessionId,
        ref: t.ref,
        ...(t.item ? { item: t.item } : {}),
        effect: t.effect,
        ...(t.where ? { where: t.where } : {}),
        seq: 0,
        at: t.at
      }
      this.flush(t.pane, watcher)
    }
  }

  /** Moves a ref's pending touches and send time to its item's key: the newer touch of each slot, the later send time. */
  private carry(watcher: Watcher, from: string, to: string): void {
    if (from === to) return
    const waited = watcher.waiting.get(from)
    if (waited) {
      const into = watcher.waiting.get(to) ?? {}
      for (const slot of ['write', 'other'] as const) {
        const push = waited[slot]
        if (push && (!into[slot] || into[slot]!.at <= push.at)) into[slot] = { ...push, item: to.slice(to.indexOf('\0') + 1) }
      }
      watcher.waiting.set(to, into)
      watcher.waiting.delete(from)
    }
    const sent = watcher.sentAt.get(from)
    if (sent !== undefined) {
      watcher.sentAt.set(to, Math.max(sent, watcher.sentAt.get(to) ?? 0))
      watcher.sentAt.delete(from)
    }
  }

  /** Sends what may go now and sets one timer for the rest: one push a pair a gap, the older-arrived of its write and its other touch first, the last always sent. */
  private flush(pane: string, watcher: Watcher): void {
    const now = this.now()
    let next = Infinity
    for (const [key, slots] of watcher.waiting) {
      const last = watcher.sentAt.get(key)
      if (last !== undefined && now - last < TOUCH_GAP_MS) {
        next = Math.min(next, last + TOUCH_GAP_MS - now)
        continue
      }
      const slot: 'write' | 'other' = slots.write && (!slots.other || slots.write.at <= slots.other.at) ? 'write' : 'other'
      const push = slots[slot]!
      delete slots[slot]
      if (!slots.write && !slots.other) watcher.waiting.delete(key)
      else next = Math.min(next, TOUCH_GAP_MS)
      watcher.sentAt.set(key, now)
      // Seeded from the clock, so a host that restarted never sends a seq below one a window already holds.
      const seq = (this.seqs.get(pane) ?? Date.now()) + 1
      this.seqs.set(pane, seq)
      try {
        watcher.send({ ...push, seq })
      } catch {
        // A socket that cannot take a push is gone; its own signal ends the watch.
      }
    }
    // Keys long sent are forgotten, so the map holds only what may still wait.
    for (const [key, at] of watcher.sentAt) if (now - at >= TOUCH_GAP_MS && !watcher.waiting.has(key)) watcher.sentAt.delete(key)
    if (watcher.timer || next === Infinity) return
    watcher.timer = setTimeout(() => {
      watcher.timer = null
      this.flush(pane, watcher)
    }, next)
  }

  /** Work turned off: every watch ends, and what waited is dropped. */
  clear(): void {
    for (const [pane, watchers] of this.panes) for (const watcher of [...watchers.values()]) this.drop(pane, watcher)
    this.panes.clear()
  }
}
