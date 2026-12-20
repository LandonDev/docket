import type { SessionMeta } from '@shared/events'
import { STATUS_QUIET_LINE, STATUS_STALE_LINE, statusFreshLine } from './notesPrompts'

/**
 * A master's status kept fresh while its batch moves (docs/master-threads.md
 * "The master is the gatekeeper"). A master posts when it is woken, and a
 * long stretch with no settle leaves its sentence standing while its threads
 * move. So: when the status is older than `STATUS_FRESH_MS`, the master has
 * had no turn for as long, and its batch holds news it has not read since
 * that status, the host wakes it once with that news (`<batch-news>`, read at
 * every wake) and one line asking for a fresh status (`statusFreshLine`).
 *
 * It wakes nobody with nothing new; only a master that watches its batch
 * (never one in a turn, asking, paused, held or failed, nor one he stopped,
 * which idles); never one a message of his or a report is about to wake
 * anyway; never a sub-master, whose status is its master's to pass on; and
 * at most once per `STATUS_FRESH_MS` for a master: a master that had a turn
 * inside that time had its chance to speak, and one that judged nothing
 * worth saying is not asked again until more happens and the time has
 * passed. The line is the wake's own send's: never held, parked or kept on
 * disk, so a wake that does not start says nothing later, when it would no
 * longer be true.
 *
 * Whether he is typing to it is not known to the host. A master is woken by
 * its batch's settles at any moment already, and a message he sends into a
 * live turn reaches it as a steer, so a wake that lands while he types costs
 * him nothing; a message of his that is queued holds the wake back.
 */

/** How old a master's status may grow, while its batch moves and it has news to tell, before the host wakes it for a fresh one. */
export const STATUS_FRESH_MS = 15 * 60_000

export interface StatusWakeFacts {
  /** The master's row; null when it is gone. */
  master: Pick<SessionMeta, 'id' | 'status' | 'isMaster' | 'archived' | 'parentId' | 'masterId'> | null
  /** When it posted its status; null before its first. */
  statusAt: number | null
  /** When it last produced or received anything: its last turn. */
  lastTurnAt: number
  /** When this watch last woke it; 0 before. */
  lastWokenAt: number
}

/** The moment the master last spoke or could have: its status, its last turn, this watch's last wake. */
export function quietSince(facts: StatusWakeFacts): number {
  return Math.max(facts.statusAt ?? 0, facts.lastTurnAt, facts.lastWokenAt)
}

/** Whether a master is one to wake for a fresh status, before its news is read: a master of its own batch that
 *  watches it, quiet for `STATUS_FRESH_MS`. */
export function statusWakeDue(facts: StatusWakeFacts, now: number): boolean {
  const { master } = facts
  if (!master?.isMaster || master.archived || master.parentId) return false
  // A sub-master's status is news to its own master, which says what he should know of it.
  if (master.masterId && master.masterId !== master.id) return false
  // An open batch's master at rest watches; one he stopped idles until its next turn, and is left alone.
  if (master.status !== 'watching') return false
  return now - quietSince(facts) >= STATUS_FRESH_MS
}

export interface StatusWakeDeps {
  /** The masters whose batch is open (batch.ts `openMasters`). */
  openMasters(): string[]
  meta(sessionId: string): SessionMeta | null
  /** When the master posted, from its status facts (boardDigest.ts `postedAt`); null with none, undefined when it
   *  cannot be known now (the reader is down): that master is looked at again at the next pass. */
  statusAt(masterId: string): Promise<number | null | undefined>
  lastTurnAt(masterId: string): number
  /** Whether the batch holds news the master has not read (batchTimeline.ts `unreadNews`), or a moved finish is held for it (eta/host.ts). */
  unreadNews(masterId: string): boolean
  /** Wake a watching master with one line, dropping held lines it stands in for (sessions.ts `wakeSettled`); false when it would not. */
  wake(masterId: string, text: string, drop: readonly string[]): boolean
  now?: () => number
}

export class StatusWake {
  private readonly wokenAt = new Map<string, number>()
  private readonly now: () => number

  constructor(private readonly deps: StatusWakeDeps) {
    this.now = deps.now ?? Date.now
  }

  /** One pass over the open batches; answers the masters woken. */
  async check(): Promise<string[]> {
    const woken: string[] = []
    const open = new Set(this.deps.openMasters())
    for (const id of [...this.wokenAt.keys()]) if (!open.has(id)) this.wokenAt.delete(id)
    for (const masterId of open) {
      const statusAt = await this.deps.statusAt(masterId)
      if (statusAt === undefined) continue
      const now = this.now()
      const facts: StatusWakeFacts = { master: this.deps.meta(masterId), statusAt, lastTurnAt: this.deps.lastTurnAt(masterId), lastWokenAt: this.wokenAt.get(masterId) ?? 0 }
      if (!statusWakeDue(facts, now)) continue
      // Something new to say: what its threads said and did that it has not read.
      if (!this.deps.unreadNews(masterId)) continue
      const minutes = statusAt === null ? null : Math.max(1, Math.round((now - statusAt) / 60_000))
      // The wake's own line says what the held stale line would.
      if (!this.deps.wake(masterId, statusFreshLine(minutes), [STATUS_STALE_LINE, STATUS_QUIET_LINE])) continue
      this.wokenAt.set(masterId, now)
      woken.push(masterId)
    }
    return woken
  }
}

/** How many replies in a row a master may end without a status before the host reminds it (STATUS_QUIET_LINE): he reads
 *  its status, not its transcript, so a master working for many replies in silence leaves him guessing. */
export const QUIET_REPLIES = 2

/**
 * A master's replies since its last post (docs/master-threads.md "The master's status"): each turn of a top master
 * that ends without post_status counts one; a post clears the count. At QUIET_REPLIES, and every QUIET_REPLIES after
 * while it stays silent, the turn's end answers true and the caller whispers STATUS_QUIET_LINE, read at the next wake
 * and never a turn of its own. A line still held when the master posts is dropped (`quiet` false).
 */
export class QuietReplies {
  private readonly counts = new Map<string, number>()

  /** A master's turn ended; `posted`: it called post_status in it. True when the reminder is due now. */
  turnEnded(masterId: string, posted: boolean): boolean {
    if (posted) {
      this.counts.delete(masterId)
      return false
    }
    const n = (this.counts.get(masterId) ?? 0) + 1
    this.counts.set(masterId, n)
    return n % QUIET_REPLIES === 0
  }

  /** It posted mid-turn: a reminder held for it no longer holds. */
  posted(masterId: string): void {
    this.counts.delete(masterId)
  }

  /** Whether the master has replied without a status since its last post: a held reminder is still true. */
  quiet(masterId: string): boolean {
    return (this.counts.get(masterId) ?? 0) >= QUIET_REPLIES
  }

  forget(masterId: string): void {
    this.counts.delete(masterId)
  }
}
