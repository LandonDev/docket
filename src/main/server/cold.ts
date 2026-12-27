import type { SessionMeta } from '@shared/events'
import type { Store } from './db'
import { yieldUntilIdle } from './stalls'

/**
 * The cold file (db.ts): archived threads' logs leave `events` so every
 * scan of the hot table covers only live work. Two pieces live here:
 *
 * - ColdMover drains `store.coldBacklog()` in the background — archived
 *   sessions whose rows are still hot — in bounded transactions with a
 *   quiet loop awaited between them (yieldUntilIdle), so neither boot nor
 *   the loop waits on a 2M-row move. Resumable: a session half-moved when the app quit is in the
 *   backlog again next boot, and the copy is idempotent.
 *   It also finishes what an unarchive of a long thread left for later
 *   (`store.tidyBacklog()`): the thread's cold rows and their index rows,
 *   cleared in the same bounded transactions, so reviving a 30,000-row
 *   thread holds the loop for one small flip instead of 0.4 s.
 * - sweepArchive archives whole idle thread trees (root and descendants)
 *   after `idleDays` without a touch, sparing anything a person or a
 *   harness still holds, and drops their checkpoint dirs.
 */

/** Rows a step of the move takes, its two transactions run without a break: each row is written to the other file and to
 *  both files' indexes, so 5,000 of them held the loop for some 1,700 to 3,000 pages. */
const MOVE_ROWS = 500
/** Rows a transaction of the tidy clears. It writes far less a row, and smaller steps would double its pages in all. */
const TIDY_ROWS = 5_000

export interface MoverOptions {
  /** rows a step, of the move and the tidy alike */
  batch?: number
  yieldNow?: () => Promise<void>
  onProgress?: (info: { sessionId: string; moved: number; done: boolean }) => void
}

export class ColdMover {
  private running: Promise<void> | null = null
  private again = false
  constructor(
    private readonly store: Store,
    private readonly opts: MoverOptions = {}
  ) {}

  /** Start a drain, or ask the running one to look again when it ends.
   *  Resolves when the backlog it saw is empty. */
  kick(): Promise<void> {
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = this.drain().finally(() => {
      this.running = null
      if (this.again) {
        this.again = false
        void this.kick()
      }
    })
    return this.running
  }

  private async drain(): Promise<void> {
    const { batch } = this.opts
    const yieldNow = this.opts.yieldNow ?? (() => yieldUntilIdle())
    const { toCold, toHot } = this.store.coldBacklog()
    for (const id of toHot) {
      const moved = this.store.moveToHot(id)
      this.opts.onProgress?.({ sessionId: id, moved, done: true })
      await yieldNow()
    }
    for (const id of toCold) {
      for (;;) {
        // Unarchived while we worked: its rows came back with the flip.
        if (!this.store.getSession(id)?.archived) break
        const { moved, done } = this.store.moveToCold(id, batch ?? MOVE_ROWS)
        this.opts.onProgress?.({ sessionId: id, moved, done })
        if (done) break
        await yieldNow()
      }
      await yieldNow()
    }
    for (const id of this.store.tidyBacklog()) {
      for (;;) {
        const { cleared, done } = this.store.tidyCold(id, batch ?? TIDY_ROWS)
        this.opts.onProgress?.({ sessionId: id, moved: cleared, done })
        if (done) break
        await yieldNow()
      }
      await yieldNow()
    }
  }
}

// ── archive sweep ────────────────────────────────────────────────────

export const ARCHIVE_IDLE_DAYS_KEY = 'archive.idleDays'
export const DEFAULT_ARCHIVE_IDLE_DAYS = 7
/** A settled subagent subtree under a root that stays live archives after
 *  this long on its own: a root worked on all week otherwise keeps every
 *  finished child in the live list (6,198 of them under one workspace on
 *  2026-10-17), and each list and board mount ships them all. */
export const DEFAULT_SUBAGENT_IDLE_DAYS = 1

/** Statuses that mean a harness (or a person) still holds the thread. */
const LIVE = new Set<SessionMeta['status']>(['running', 'starting', 'waiting', 'paused', 'watching'])

export interface SweepInput {
  sessions: readonly SessionMeta[]
  now: number
  idleDays: number
  /** Window for a settled subagent subtree under a root that stays; default DEFAULT_SUBAGENT_IDLE_DAYS. */
  subagentIdleDays?: number
  /** sessions with queued messages */
  queued: ReadonlySet<string>
  /** sessions in a saved workspace snapshot's open tabs */
  open: ReadonlySet<string>
  /** threads the Outbox still holds something for (work/outbox/awaited.ts) */
  waits?: (session: SessionMeta) => boolean
}

/**
 * The sessions to archive: every unarchived member of a tree whose root
 * is idle past the window, where no member is pinned, live, queued, on
 * screen or waiting on his press in the Outbox. A tree is judged whole —
 * a subagent touched yesterday keeps its week-old root, and a live root
 * keeps all its descendants. Under a root that stays, a subagent subtree settled past the shorter subagent window
 * (nothing in it held in any of those ways) archives on its own.
 */
export function archivable(input: SweepInput): string[] {
  const cutoff = input.now - input.idleDays * 86_400_000
  const subCutoff = input.now - (input.subagentIdleDays ?? DEFAULT_SUBAGENT_IDLE_DAYS) * 86_400_000
  const kids = new Map<string | null, SessionMeta[]>()
  for (const s of input.sessions) {
    const list = kids.get(s.parentId) ?? []
    list.push(s)
    kids.set(s.parentId, list)
  }
  const subtree = (top: SessionMeta): SessionMeta[] => {
    const tree: SessionMeta[] = []
    const stack = [top]
    while (stack.length) {
      const s = stack.pop()!
      tree.push(s)
      for (const k of kids.get(s.id) ?? []) stack.push(k)
    }
    return tree
  }
  const holds = (s: SessionMeta): boolean =>
    s.pinned || LIVE.has(s.status) || input.queued.has(s.id) || input.open.has(s.id)
  // An item that waits keeps its thread and the ones above it, never the settled children beside it.
  const heldBy = (tree: SessionMeta[]): boolean => tree.some((s) => holds(s) || !!input.waits?.(s))
  const touched = (tree: SessionMeta[]): number => Math.max(...tree.map((s) => s.updatedAt))
  const out: string[] = []
  for (const root of kids.get(null) ?? []) {
    const tree = subtree(root)
    if (tree.every((s) => s.archived)) continue
    if (!heldBy(tree) && touched(tree) <= cutoff) {
      for (const s of tree) if (!s.archived) out.push(s.id)
      continue
    }
    // A root someone holds (pinned, on screen, queued, still working) keeps
    // its board whole. A root that merely sat idle this week sheds each
    // settled child subtree past the subagent window.
    if (holds(root)) continue
    const stack = [...(kids.get(root.id) ?? [])]
    while (stack.length) {
      const child = stack.pop()!
      const sub = subtree(child)
      if (sub.every((s) => s.archived)) continue
      if (!heldBy(sub) && touched(sub) < subCutoff) {
        for (const s of sub) if (!s.archived) out.push(s.id)
        continue
      }
      for (const k of kids.get(child.id) ?? []) stack.push(k)
    }
  }
  return out
}

/** Session ids in every window's saved workspace snapshot: the leaves of
 *  each tab's layout plus the session stubs. Tolerant of shape drift —
 *  the snapshot is the renderer's and this only needs the ids. */
export function openSessionIds(snapshots: Iterable<string>): Set<string> {
  const ids = new Set<string>()
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const n = node as { type?: unknown; id?: unknown; children?: unknown }
    if (n.type === 'leaf' && typeof n.id === 'string') ids.add(n.id)
    if (Array.isArray(n.children)) for (const c of n.children) walk(c)
  }
  for (const raw of snapshots) {
    let snap: { tabs?: unknown; sessions?: unknown }
    try {
      snap = JSON.parse(raw) as typeof snap
    } catch {
      continue
    }
    if (Array.isArray(snap.tabs))
      for (const tab of snap.tabs) walk((tab as { layout?: unknown })?.layout)
    if (Array.isArray(snap.sessions))
      for (const s of snap.sessions) {
        const id = (s as { id?: unknown })?.id
        if (typeof id === 'string') ids.add(id)
      }
  }
  return ids
}

export interface SweepHost {
  store: Store
  list(): SessionMeta[]
  queueList(id: string): { length: number }
  setArchived(id: string, archived: boolean): Promise<void>
  checkpoints: { discard(id: string): Promise<void> } | null
  /** which threads the Outbox still holds something for, read at the pass */
  outboxWaits?(): Promise<(session: SessionMeta) => boolean>
}

export function archiveIdleDays(store: Store): number {
  const raw = Number(store.getSetting(ARCHIVE_IDLE_DAYS_KEY))
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_ARCHIVE_IDLE_DAYS
}

/** One pass: archive what `archivable` names, one thread per loop turn,
 *  and drop each one's checkpoint dir. Returns the ids archived. */
export async function sweepArchive(
  host: SweepHost,
  opts: { now?: number; yieldNow?: () => Promise<void> } = {}
): Promise<string[]> {
  const yieldNow = opts.yieldNow ?? (() => yieldUntilIdle())
  const waits = await host.outboxWaits?.()
  const sessions = host.list()
  const ids = archivable({
    ...(waits ? { waits } : {}),
    sessions,
    now: opts.now ?? Date.now(),
    idleDays: archiveIdleDays(host.store),
    queued: new Set(sessions.filter((s) => host.queueList(s.id).length > 0).map((s) => s.id)),
    open: openSessionIds(host.store.settingsWithPrefix('renderer.workspaceSnapshot.v1').values())
  })
  for (const id of ids) {
    try {
      await host.setArchived(id, true)
      await host.checkpoints?.discard(id)
    } catch (error) {
      console.error('[archive] sweep failed for', id, error)
    }
    await yieldNow()
  }
  return ids
}
