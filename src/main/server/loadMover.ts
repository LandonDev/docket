import type { SessionMeta } from '@shared/events'
import type { HostEntry, HostsAnswer } from '@shared/hostFacts'
import { hasRoom, isTight, numbersOf, pressureWords } from '@shared/hostPressure'
import { NEAR, weightOf } from '@shared/hostRoom'
import { defaultOrder, placeable, plainWords } from './placement'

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
/** Threads that leave one computer, and that arrive at one, in `MOVE_WINDOW_MS`: its load is read again first. */
export const MOVES_PER_PASS = 2
/** The window of `MOVES_PER_PASS`: a minute, the time a load average and four reads of a computer's facts take. */
export const MOVE_WINDOW_MS = 60_000
/** A computer is still tight once it has been tight this long: two of its own 15 s reads, never one seen twice. */
export const STILL_TIGHT_MS = 30_000
/** A thread whose move was refused for a passing reason (it began a turn) is asked again after this long. */
export const RETRY_MS = 2 * 60_000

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
  /** No move is asked of it before this time (a move of it was refused a moment ago), or null. */
  notBefore?: number | null
  /** The master whose batch it is in. */
  masterId?: string
}

/** A computer as the rule reads it. */
export interface MoverHost {
  id: string
  name: string
  /** Tight by its own word for `STILL_TIGHT_MS` now: still tight, not a spike. */
  tight: boolean
  /** Tight by its own word at this read, however briefly: never a target. */
  tightNow?: boolean
  /** Threads the app moved off it, and onto it, in the last `MOVE_WINDOW_MS`. */
  left?: number
  arrived?: number
  /** Room to take moved work: every measure under the table's `room` line, and a free slot. */
  room: boolean
  /** How full it counts as (placement.ts `weightOf`), and what one more thread adds to that. */
  weight?: number
  step?: number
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
 * The moves of one pass, pure, over every open batch's threads at once (two masters share one computer's slots).
 * For each computer that is still tight: its threads at rest that the app may place, has not moved in the last
 * `MOVE_EVERY_MS` and was not refused a moment ago, until two have left it within the minute; each to the computer with
 * the most free room, by the measure placement reads (his order between near equals), that fits, has room, is not tight
 * at this read, has a slot left after the moves already chosen and has taken fewer than two within the minute. A thread is never moved to a computer that is tight or
 * between the lines, so it goes back where it came from only when that computer has room again and its new one is
 * tight, and then no sooner than `MOVE_EVERY_MS` after.
 */
export function movesFor(
  threads: readonly MoverThread[],
  hosts: readonly MoverHost[],
  order: readonly string[],
  now: number,
  /** Whether a computer serves the thread as it runs (its provider, model and effort): a target must. */
  serves: (thread: MoverThread, host: MoverHost) => boolean = () => true
): Move[] {
  const place = new Map(order.map((id, i) => [id, i]))
  const ranked = [...hosts].sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const slots = new Map(hosts.map((h) => [h.id, h.free]))
  const arrived = new Map(hosts.map((h) => [h.id, h.arrived ?? 0]))
  const weight = new Map(hosts.map((h) => [h.id, h.weight ?? 0]))
  const out: Move[] = []
  for (const from of hosts.filter((h) => h.tight)) {
    let gone = from.left ?? 0
    for (const thread of threads) {
      if (gone >= MOVES_PER_PASS) break
      if (thread.host !== from.id || !thread.atRest || !thread.movable) continue
      if (thread.movedAt !== null && now - thread.movedAt < MOVE_EVERY_MS) continue
      if (thread.notBefore != null && now < thread.notBefore) continue
      const able = ranked.filter((h) => h.id !== from.id && h.fits && h.room && !h.tight && !h.tightNow && (slots.get(h.id) ?? 0) > 0 && (arrived.get(h.id) ?? 0) < MOVES_PER_PASS && serves(thread, h))
      const least = Math.min(...able.map((h) => weight.get(h.id)!))
      const to = able.find((h) => weight.get(h.id)! <= least + NEAR)
      // No computer for this thread (none serves its model): the next thread may still have one.
      if (!to) continue
      slots.set(to.id, (slots.get(to.id) ?? 0) - 1)
      weight.set(to.id, weight.get(to.id)! + (to.step ?? 0))
      arrived.set(to.id, (arrived.get(to.id) ?? 0) + 1)
      out.push({ thread, from, to })
      gone++
    }
  }
  return out
}

/** The line a master's model reads: "Moved "Fix the parser" to Mac mini (env_…:id): tempcode-box was at 96% memory."
 *  A title and a computer's name are words someone else chose: each goes in as one plain line (`plainWords`). */
export const movedLine = (move: Move, newId?: string): string =>
  `Moved "${plainWords(move.thread.title)}" to ${plainWords(move.to.name)}${newId ? ` (${newId})` : ''}: ${plainWords(move.from.name)} was ${move.from.why ?? 'tight'}.`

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
  /**
   * The folder its work is in, which the move carries: its own worktree, by this computer's resources ledger. Null
   * when it cannot move for load: it is on another computer (that computer's ledger is not read from here), its
   * work is in the shared checkout or in several worktrees, or it holds something that lives on its computer (a dev
   * server on a port, an isolated instance, a simulator, a computer session).
   */
  cwd: string | null
  /** The link id of its own project, or null when that project is not linked (then it does not move). */
  project: string | null
}

/**
 * The folder a thread's work is in, for a move that must carry it: null when it may not move for load. A build
 * thread starts in the project's shared checkout and makes a worktree of its own; the move's default carries the
 * folder the thread started in, which would be the shared checkout: someone else's changes, and none of its own.
 * So: exactly one live worktree of its own on this computer is its work; with none, a thread whose own folder is
 * not the shared checkout carries that; anything else stays (no worktree and the shared checkout, or several
 * worktrees). A thread that holds something living on a computer (a dev server on a port, an isolated instance, a
 * simulator, a computer session, anywhere) stays too: it would be left behind with no owner beside it.
 */
export function workFolderOf(
  session: { cwd: string },
  projectCwd: string | null,
  resources: readonly { kind: string; identifier: string; environmentId: string; removedAt: number | null }[],
  self: string,
  exists: (path: string) => boolean
): string | null {
  const live = resources.filter((r) => r.removedAt === null)
  if (live.some((r) => r.kind !== 'worktree')) return null
  if (live.some((r) => r.environmentId !== self)) return null
  if (live.length > 1) return null
  // Its own folder somewhere that is neither the shared checkout nor its one worktree: its work is in two places.
  if (live.length === 1 && session.cwd !== projectCwd && session.cwd !== live[0].identifier) return null
  const folder = live.length === 1 ? live[0].identifier : session.cwd !== projectCwd ? session.cwd : null
  return folder && folder.startsWith('/') && exists(folder) ? folder : null
}

export interface LoadMoverDeps {
  environmentId: string
  /** "Balance across my computers". */
  on: () => boolean
  /** Every computer of his with its facts and his order (crossHostAgents.ts `fleet`). */
  fleet: () => Promise<HostsAnswer | null>
  /** A computer was sent a thread: placement counts it there until that computer says its threads again. */
  arrived?: (host: string) => void
  /** Whether a computer can be reached from here now. */
  reachable: (host: string) => boolean
  /** The masters of this computer whose batches are open. */
  masters: () => SessionMeta[]
  members: (masterId: string) => MoverMember[]
  /** Whether a computer serves a thread as it runs now (its catalog holds the thread's provider, model and effort):
   *  a thread is never moved where its model does not run. */
  serves: (host: string, threadId: string) => boolean
  /** Whether the app may place a thread (marked at its start, crossHostAgents.ts `movable`). */
  movable: (id: string) => boolean
  /** The mark follows the thread to its new id. */
  markMovable: (id: string) => void
  /** The batch's own move of a member at rest, carrying `cwd` (batch.ts `moveForLoad`): its new id, whether it
   *  rejoined the batch there, or the refusal in words. */
  move: (masterId: string, id: string, to: string, cwd: string) => Promise<{ moved: string | null; adopted?: false; words: string }>
  /** Why a moved thread is where it is, kept for `check_agent` (crossHostAgents.ts `notePlaced`). */
  note?: (masterId: string, id: string, why: string) => void
  /** One line to the master's model at its next turn (sessions.ts `whisper`). */
  tell: (masterId: string, line: string) => void
  getSetting: (key: string) => string | null
  setSetting: (key: string, value: string | null) => void
  now?: () => number
  log?: (line: string) => void
}

/** When the app last moved a thread, kept by the thread's id where it is now. */
export const MOVED_PREFIX = 'balance.moved.'
/** Until when a thread whose move was refused is left alone, by its id. */
export const REFUSED_PREFIX = 'balance.refused.'

/** The engine on a master's computer: one pass a minute, and soon after a thread comes to rest or a computer's load moves. */
export class LoadMover {
  /** Since when each computer has been tight by its own word, without a break. */
  private readonly tightSince = new Map<string, number>()
  /** When threads left, and arrived at, each computer by this mover: the minute's count. */
  private readonly leftAt = new Map<string, number[]>()
  private readonly arrivedAt = new Map<string, number[]>()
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

  private stamp(prefix: string, id: string): number | null {
    const at = Number(this.deps.getSetting(`${prefix}${id}`))
    return Number.isFinite(at) && at > 0 ? at : null
  }

  private within(times: Map<string, number[]>, host: string, now: number): number {
    const kept = (times.get(host) ?? []).filter((at) => now - at < MOVE_WINDOW_MS)
    if (kept.length) times.set(host, kept)
    else times.delete(host)
    return kept.length
  }

  private async pass(): Promise<void> {
    if (!this.deps.on()) {
      this.tightSince.clear()
      return
    }
    const masters = this.deps.masters()
    if (!masters.length) return
    const table = await this.deps.fleet()
    if (!table) return
    const self = this.deps.environmentId
    const now = this.now()
    const tightNow = new Set(table.hosts.filter((h) => isTight(h.facts)).map((h) => h.environmentId))
    for (const id of [...this.tightSince.keys()]) if (!tightNow.has(id)) this.tightSince.delete(id)
    for (const id of tightNow) if (!this.tightSince.has(id)) this.tightSince.set(id, now)
    const still = new Set([...tightNow].filter((id) => now - this.tightSince.get(id)! >= STILL_TIGHT_MS))
    // Only this computer's own threads are moved: what a thread holds, and which folder its work is in, is read in
    // this computer's ledger. A thread on another computer never moves by this mover; it moves only where its own
    // master runs on that same computer.
    if (!still.has(self)) return
    const order = table.order.length ? table.order : defaultOrder(table.hosts)
    // Every batch here at once: two masters share one computer's slots and one minute's count.
    const threads: (MoverThread & { cwd: string; masterId: string; project: string })[] = []
    for (const master of masters) {
      for (const m of this.deps.members(master.id)) {
        const project = m.project
        if (m.environmentId !== null || !m.cwd || !project) continue
        threads.push({
          id: m.id,
          title: m.title,
          host: self,
          atRest: m.status === 'idle' && !m.busy,
          movable: this.deps.movable(m.id),
          movedAt: this.stamp(MOVED_PREFIX, m.id),
          notBefore: this.stamp(REFUSED_PREFIX, m.id),
          cwd: m.cwd,
          masterId: master.id,
          project
        })
      }
    }
    // One project's threads at a time: a target must hold that project. Slots a move of this pass took on a
    // computer are gone for the next project too.
    const taken = new Map<string, number>()
    for (const project of new Set(threads.map((t) => t.project))) {
      // Held back from new starts (`hosts.held`): nothing is moved onto it either.
      const hosts = table.hosts.filter((h) => h.environmentId === self || !table.held?.includes(h.environmentId)).map((h) => {
        const host = this.hostOf(h, self, project, still, tightNow, now, table.order.length > 0)
        return { ...host, free: Math.max(0, host.free - (taken.get(host.id) ?? 0)) }
      })
      for (const move of movesFor(threads.filter((t) => t.project === project), hosts, order, now, (t, h) => this.deps.serves(h.id, t.id))) {
        if (this.disposed) return
        const thread = move.thread as (typeof threads)[number]
        // An earlier move of this pass took seconds: his switch, the thread and the target are read again, and a
        // thread whose state moved meanwhile, or whose target no longer has room, is left for the next pass.
        if (!(await this.stillHolds(thread, move.to.id, project))) continue
        const done = await this.deps.move(thread.masterId, thread.id, move.to.id, thread.cwd)
        if (!done.moved) {
          // Refused by an end or by the batch (it began a turn meanwhile, the far computer would not take it): it
          // stays, and is asked again in a couple of minutes if all still holds.
          this.deps.setSetting(`${REFUSED_PREFIX}${thread.id}`, String(now + RETRY_MS))
          this.deps.log?.(`"${thread.title}" stays on ${move.from.name}: ${done.words.slice(0, 200)}`)
          continue
        }
        this.deps.arrived?.(move.to.id)
        taken.set(move.to.id, (taken.get(move.to.id) ?? 0) + 1)
        this.leftAt.set(move.from.id, [...(this.leftAt.get(move.from.id) ?? []), now])
        this.arrivedAt.set(move.to.id, [...(this.arrivedAt.get(move.to.id) ?? []), now])
        this.deps.setSetting(`${MOVED_PREFIX}${thread.id}`, null)
        this.deps.setSetting(`${REFUSED_PREFIX}${thread.id}`, null)
        this.deps.setSetting(`${MOVED_PREFIX}${done.moved}`, String(now))
        this.deps.markMovable(done.moved)
        this.deps.note?.(thread.masterId, done.moved, `${move.to.name}: moved for load, ${move.from.name} was ${move.from.why ?? 'tight'}`)
        // It landed. Where it did not rejoin the batch, the master is told that too, with the id that brings it back.
        const rejoin = done.adopted === false ? ` It did not rejoin your batch there: adopt_thread {threadId: "${done.moved}"} brings it back.` : ''
        this.deps.tell(thread.masterId, `${movedLine(move, done.moved)}${rejoin}`)
        this.deps.log?.(`${movedLine(move, done.moved)}${rejoin}`)
      }
    }
  }

  /** Whether a move chosen at the start of the pass still stands, read afresh. */
  private async stillHolds(thread: { id: string; masterId: string; cwd: string }, to: string, project: string): Promise<boolean> {
    if (!this.deps.on()) return false
    const m = this.deps.members(thread.masterId).find((x) => x.id === thread.id)
    if (!m || m.environmentId !== null || m.status !== 'idle' || m.busy || m.cwd !== thread.cwd || m.project !== project || !this.deps.movable(m.id)) return false
    const table = await this.deps.fleet()
    const row = table?.hosts.find((h) => h.environmentId === to)
    if (!row || table!.held?.includes(to)) return false
    const tightNow = new Set(isTight(row.facts) ? [to] : [])
    const target = this.hostOf(row, this.deps.environmentId, project, new Set(), tightNow, this.now(), table!.order.length > 0)
    return target.fits && target.room && !target.tightNow && this.deps.serves(to, thread.id)
  }

  private hostOf(h: HostEntry, self: string, project: string, still: ReadonlySet<string>, tightNow: ReadonlySet<string>, now: number, ordered: boolean): MoverHost {
    const own = h.environmentId === self
    const numbers = numbersOf(h.facts)
    const holds = !!h.facts.checkouts?.rows.some((r) => r.project === project && !r.notGit)
    return {
      id: h.environmentId,
      name: h.name,
      tight: still.has(h.environmentId),
      tightNow: tightNow.has(h.environmentId),
      // A computer that says no numbers is not known to have room: nothing is moved onto a guess.
      room: !!numbers && !isTight(h.facts) && hasRoom(numbers),
      weight: weightOf(h, ordered),
      step: numbers && numbers.cores > 0 ? 1 / numbers.cores : 0,
      free: h.facts.threads?.free ?? 0,
      fits: h.link === 'up' && (own || (placeable(h.kind) && this.deps.reachable(h.environmentId) && holds)),
      why: numbers ? pressureWords(numbers) : null,
      left: this.within(this.leftAt, h.environmentId, now),
      arrived: this.within(this.arrivedAt, h.environmentId, now)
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
