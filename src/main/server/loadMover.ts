import type { SessionMeta } from '@shared/events'
import type { HostEntry, HostsAnswer } from '@shared/hostFacts'
import { hasRoom, numbersOf, pressureWords } from '@shared/hostPressure'
import { defaultOrder, placeable } from './placement'

/**
 * The mover (docs/agents/several-computers.md "Moving for load"): a batch thread at rest on a tight computer is moved
 * to one of his computers with room, by the app, and its master is told in one line. His words, 2026-12-21: "watch
 * their performance on the machine and auto load balance". Placement by load decides where a thread starts; this
 * decides where one that already started goes on.
 *
 * It never touches a turn: only a thread at rest moves, through the batch's own move (`move_thread`'s, both ends
 * judging it as they judge his). It moves only a thread the app could have placed (`movable`, marked at its start by
 * the rule placement by load reads), so a thread sent somewhere by name, by a need or by `here` stays where he or its
 * master put it. Nothing here stops, pauses, signals or restarts a thread or a computer.
 */

/** One move a thread at most in this long, so two computers near the line never pass a thread back and forth. */
export const MOVE_EVERY_MS = 15 * 60_000
/** Threads moved off one tight computer in one pass: its facts are read again before more leave it. */
export const MOVES_PER_PASS = 2

/** A batch thread as the rule reads it. */
export interface MoverThread {
  id: string
  title: string
  /** The computer it is on. */
  host: string
  /** Idle between turns: no turn, no ask, no helper at work, no landing. */
  atRest: boolean
  /** The app may place it (marked at its start): nothing names its computer. */
  movable: boolean
  /** When the app last moved it, or null. */
  movedAt: number | null
}

/** A computer as the rule reads it. */
export interface MoverHost {
  id: string
  name: string
  /** Tight by its own word at this pass and the one before: still tight, not a spike. */
  tight: boolean
  /** Room to take moved work: every measure under the table's `room` line, and a free slot. */
  room: boolean
  /** Slots a thread from here may still take there. */
  free: number
  /** May take this batch's threads: his own, reachable, holding the project. */
  fits: boolean
  /** Why it is tight, in the table's words ("at 96% memory"). */
  why: string | null
}

export interface Move {
  thread: MoverThread
  from: MoverHost
  to: MoverHost
}

/**
 * The moves of one pass, pure. For each computer that is still tight: its threads at rest that the app may place and
 * has not moved in the last `MOVE_EVERY_MS`, two at most, each to the first computer in his order that fits, has
 * room and a slot left after the moves already chosen. A thread is never moved to a computer that is itself tight or
 * between the lines, so it goes back where it came from only when that computer has room again and its new one is
 * tight, and then no sooner than `MOVE_EVERY_MS` after.
 */
export function movesFor(threads: readonly MoverThread[], hosts: readonly MoverHost[], order: readonly string[], now: number): Move[] {
  const place = new Map(order.map((id, i) => [id, i]))
  const ranked = [...hosts].sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const left = new Map(hosts.map((h) => [h.id, h.free]))
  const out: Move[] = []
  for (const from of hosts.filter((h) => h.tight)) {
    let moved = 0
    for (const thread of threads) {
      if (moved >= MOVES_PER_PASS) break
      if (thread.host !== from.id || !thread.atRest || !thread.movable) continue
      if (thread.movedAt !== null && now - thread.movedAt < MOVE_EVERY_MS) continue
      const to = ranked.find((h) => h.id !== from.id && h.fits && h.room && !h.tight && (left.get(h.id) ?? 0) > 0)
      if (!to) break
      left.set(to.id, (left.get(to.id) ?? 0) - 1)
      out.push({ thread, from, to })
      moved++
    }
  }
  return out
}

/** The line a master's model reads: "Moved "Fix the parser" to Mac mini: tempcode-box was at 96% memory." */
export const movedLine = (move: Move): string => `Moved "${move.thread.title}" to ${move.to.name}: ${move.from.name} was ${move.from.why ?? 'tight'}.`

/** A batch member as the engine is handed it (batch.ts `members`, narrowed). */
export interface MoverMember {
  id: string
  sessionId: string
  /** null: on this computer */
  environmentId: string | null
  title: string
  status: SessionMeta['status']
  /** A helper at work under it, a landing under way, or anything else that makes "idle" not rest. */
  busy: boolean
}

export interface LoadMoverDeps {
  environmentId: string
  /** "Balance across my computers". */
  on: () => boolean
  /** Every computer of his with its facts and his order (crossHostAgents.ts `fleet`). */
  fleet: () => Promise<HostsAnswer | null>
  /** Whether a computer can be reached from here now. */
  reachable: (host: string) => boolean
  /** The masters of this computer whose batches are open. */
  masters: () => SessionMeta[]
  members: (masterId: string) => MoverMember[]
  /** The link id of the master's project, or null when it is not linked (then nothing moves). */
  projectOf: (master: SessionMeta) => string | null
  /** Whether the app may place a thread (marked at its start, crossHostAgents.ts `movable`). */
  movable: (id: string) => boolean
  /** The mark follows the thread to its new id. */
  markMovable: (id: string) => void
  /** The batch's own move of a member at rest (batch.ts `moveForLoad`): its new id, or the refusal in words. */
  move: (masterId: string, id: string, to: string) => Promise<{ moved: string | null; words: string }>
  /** One line to the master's model at its next turn (sessions.ts `whisper`). */
  tell: (masterId: string, line: string) => void
  getSetting: (key: string) => string | null
  setSetting: (key: string, value: string | null) => void
  now?: () => number
  log?: (line: string) => void
}

/** When the app last moved a thread, kept by the thread's id where it is now. */
export const MOVED_PREFIX = 'balance.moved.'

/** The engine on a master's computer: one pass a minute, and soon after a thread comes to rest or a computer's load moves. */
export class LoadMover {
  /** Computers tight at the pass before: a move needs two passes in a row. */
  private tightBefore = new Set<string>()
  private running: Promise<void> | null = null
  private timer: NodeJS.Timeout | null = null
  private disposed = false

  constructor(private readonly deps: LoadMoverDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** A pass soon: a thread came to rest, or a computer's facts moved. Many asks in a moment are one pass. */
  soon(afterMs = 2_000): void {
    if (this.disposed || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.tick()
    }, afterMs)
    this.timer.unref?.()
  }

  dispose(): void {
    this.disposed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** One pass over every open batch here. Passes never overlap; a failure moves nothing and is logged. */
  tick(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    this.running ??= this.pass()
      .catch((err) => this.deps.log?.(`pass failed: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => {
        this.running = null
      })
    return this.running
  }

  private movedAt(id: string): number | null {
    const at = Number(this.deps.getSetting(`${MOVED_PREFIX}${id}`))
    return Number.isFinite(at) && at > 0 ? at : null
  }

  private async pass(): Promise<void> {
    if (!this.deps.on()) {
      this.tightBefore = new Set()
      return
    }
    const masters = this.deps.masters()
    if (!masters.length) return
    const table = await this.deps.fleet()
    if (!table) return
    const self = this.deps.environmentId
    const tightNow = new Set(table.hosts.filter((h) => (h.facts.load?.tight.length ?? 0) > 0).map((h) => h.environmentId))
    const still = new Set([...tightNow].filter((id) => this.tightBefore.has(id)))
    this.tightBefore = tightNow
    if (!still.size) return
    const order = table.order.length ? table.order : defaultOrder(table.hosts)
    for (const master of masters) {
      const project = this.deps.projectOf(master)
      if (!project) continue
      const hosts = table.hosts.map((h) => this.hostOf(h, self, project, still))
      const threads: MoverThread[] = this.deps.members(master.id).map((m) => ({
        id: m.id,
        title: m.title,
        host: m.environmentId ?? self,
        atRest: m.status === 'idle' && !m.busy,
        movable: this.deps.movable(m.id),
        movedAt: this.movedAt(m.id)
      }))
      for (const move of movesFor(threads, hosts, order, this.now())) {
        if (this.disposed) return
        const done = await this.deps.move(master.id, move.thread.id, move.to.id)
        if (!done.moved) {
          // Refused by an end or by the batch (it began a turn meanwhile, the far computer would not take it): it
          // stays, and is not asked again for a quarter hour.
          this.deps.setSetting(`${MOVED_PREFIX}${move.thread.id}`, String(this.now()))
          this.deps.log?.(`"${move.thread.title}" stays on ${move.from.name}: ${done.words.slice(0, 200)}`)
          continue
        }
        this.deps.setSetting(`${MOVED_PREFIX}${move.thread.id}`, null)
        this.deps.setSetting(`${MOVED_PREFIX}${done.moved}`, String(this.now()))
        this.deps.markMovable(done.moved)
        this.deps.tell(master.id, movedLine(move))
        this.deps.log?.(`${movedLine(move)} (${move.thread.id} is ${done.moved})`)
      }
    }
  }

  private hostOf(h: HostEntry, self: string, project: string, still: ReadonlySet<string>): MoverHost {
    const own = h.environmentId === self
    const numbers = numbersOf(h.facts)
    const holds = !!h.facts.checkouts?.rows.some((r) => r.project === project && !r.notGit)
    return {
      id: h.environmentId,
      name: h.name,
      tight: still.has(h.environmentId),
      // A computer that says no numbers is not known to have room: nothing is moved onto a guess.
      room: !!numbers && !numbers.tight.length && hasRoom(numbers),
      free: h.facts.threads?.free ?? 0,
      fits: h.link === 'up' && (own || (placeable(h.kind) && this.deps.reachable(h.environmentId) && holds)),
      why: numbers ? pressureWords(numbers) : null
    }
  }
}

let current: LoadMover | null = null
export function setLoadMover(m: LoadMover | null): void {
  current = m
}
export function loadMoverNow(): LoadMover | null {
  return current
}
