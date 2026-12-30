import type { SessionMeta } from '@shared/events'
import { legacyActivity } from '@shared/statusWords'
import { LIVE_STATUSES } from '@shared/session-lifecycle'
import { currentLag, DEFAULT_IDLE_THRESHOLD_MS, untilLoopIdle } from './stalls'

/**
 * The thread scheduler (CLAUDE.md "Master threads"): a thread is created
 * `queued` and started later, instead of being refused, for one of two
 * reasons (three, for a thread another host started here). Its `after` sibling has not finished: met when the sibling has
 * settled in `done`, or `idle` after at least one turn, or was archived or
 * deleted; one that errored, stopped or paused keeps the waiter queued and
 * the waiter's line says so. Or the host is at its running cap
 * (admission.ts): every live harness process counts, roots and subagents,
 * in starting, running, waiting or watching, plus idle rows still holding
 * a handle (`liveIds`); warm processes and queued rows never do. Or, for
 * a thread a given or managed computer started or spawned here, that computer is at its own
 * cap on this one (`callerCap`, no limit for his own computers: the Mac bridge's `macBridge.maxThreads.<id>`,
 * else `crossHost.maxThreads.<id>`): its first start waits in line, held as
 * a paused tree's rows are (`heldBack`), with the line "Waiting for a free
 * slot", until one of that host's threads here frees a slot.
 *
 * `admit` is the registry's question whenever a send needs a harness that
 * is not there (a first message, a thread whose handle the idle sweep
 * dropped). `after` and the boot hold apply to a root's first message when
 * its create opted in (`optIn`); the cap applies to every start. A send on
 * a focused thread (`focused`) is admitted over the cap, up to
 * FOCUSED_OVER_CAP such, so the person is never held. `tick` starts queued
 * rows as their `after` is met and slots free, on every meta
 * change (settle, archive, delete, status) and after boot once the
 * BootResumer has done its resume (`holdUntil`), helpers of a thread at work
 * first (`ranked`). A pass reserves the slots
 * of the starts it picks before launching them (`inFlight`), so a burst of
 * passes never starts more than the cap. Starting is the registry's
 * `startQueued`: the same path a first message takes, so the status moves
 * off `queued` through `starting`; `session.start` (Start now) calls it
 * directly, past `after` and past the cap.
 *
 * Every queued row's `activity` line (what the rail, the board and the
 * working strip read) is "Queued  waiting for <sibling title>" (with
 * "(errored)", "(stopped)" or "(paused)" appended) for an `after` wait, and
 * "Queued  120 of 120 running, 4 ahead" for the cap, recomputed on every tick and
 * pushed only when it changed (a place that only moved, once per LINE_GAP_MS).
 *
 * Who goes first (`ranked`), and why a thread waiting on its helpers holds
 * no slot (`slots`, `retake`): docs/agents/master-threads.md "The queue".
 *
 * An idle thread still holding its harness holds a slot, so while rows
 * wait on the cap the pass asks the registry to put down the longest-idle
 * harnesses (`reclaimIdle`, what the idle sweep does, only
 * sooner); the next send on such a thread resumes it. That is how a
 * settle frees a slot.
 *
 * Passes follow the loop: while it keeps up, a burst of changes is one pass
 * on the next microtask; while it lags (a fleet's meta storm), each pass
 * waits for a quiet loop (untilLoopIdle) and comes at most once per
 * PASS_GAP_MS.
 */

export interface SchedulerRegistry {
  /** One stored row, raw (not decorated), archived ones included; null when gone. */
  session(sessionId: string): SessionMeta | null
  /** The unarchived queued threads, roots and subagents, raw: a pass reads only these, never the whole table. */
  queued(): SessionMeta[]
  /** Has the thread sent at least one user message (a turn happened or is held)? */
  hasUserText(sessionId: string): boolean
  /** Boot a queued thread and send its stored first message. False, or a throw, is no start: the row may still be queued. */
  startQueued(sessionId: string): Promise<boolean>
  /** A queued row's line changed: push its meta again. */
  setQueuedLine(sessionId: string, line: QueuedLine | null): void
  /** Is this master's batch unfinished: open, or stopped on a red end step (batch.ts unfinished)? A sibling waiting on a master waits for its batch too. */
  batchOpen?(masterId: string): boolean
  onMeta(listener: (session: SessionMeta) => void): () => void
  onRemoved(listener: (sessionIds: string[]) => void): () => void
  /** The ids holding a running slot now (from the index and the live handles, never a table read); the scheduler adds the starts it reserved. */
  liveIds?(): Set<string>
  /** The threads inside a wait on their own helpers now (wait_for_agent in an open turn): each keeps its harness and
   *  holds no slot while the wait lasts. */
  blocked?(): ReadonlySet<string>
  /** The ids a wait in flight of a running thread names (its subagents, a master's batch threads). */
  awaited?(): ReadonlySet<string>
  /** Of the threads blocked on their helpers, those whose wait cannot return now: every thread it names is here and
   *  none can run (paused, or queued behind a paused tree or sibling). They hold no place in the waiting room. */
  stuck?(): ReadonlySet<string>
  /** The running cap (admission.ts); absent: no cap. */
  cap?(): number
  /** A watching thread the idle sweep parked (sessions.ts `parked`): its wake takes back the slot it gave up. */
  parked?(sessionId: string): boolean
  /** Available memory is under the floor: nothing new is admitted. */
  memoryLow?(): boolean
  /** Put down up to `n` idle harnesses to free slots for the queue; when
   *  fewer were old enough, `nextAt` is when the next one will be. */
  reclaimIdle?(n: number): { freed: number; nextAt: number | null }
  /** A queued thread held back by the host for now (any thread of a tree he paused): no candidate. */
  heldBack?(sessionId: string): boolean
  /** What a thread that carries a job waits for before its job's home can be asked ("Waiting for LifeOS"), null for
   *  nothing (work/home/jobWait.ts): it is queued with those words and starts by itself once that is over. */
  jobWait?(sessionId: string): string | null
  /** The cap a thread another host started here counts against (crossHostThreads.ts `callerCap`): at most `max` of
   *  the threads of `key` (that host) hold a slot at once; its first start waits in line past that. Null: no such cap. */
  callerCap?(sessionId: string): CallerCap | null
  /** A model-test attempt or its helper that may not start now (modelTests/runner.ts `trialHold`): it waits in line
   *  and holds no slot, and real threads behind it go first. Every other thread: false. */
  trialHold?(sessionId: string): boolean
  log?(line: string): void
}

export type Admission = 'start' | 'queue'

/** A calling host's cap on this one: `key` names the host, `max` how many of its threads may be live at once, `live`
 *  the ones that are (by status: starting, running, waiting or watching; an idle one that keeps its harness is not). */
export type CallerCap = { key: string; max: number; live: () => ReadonlySet<string> }

/** Passes at most this often while the loop lags. */
export const PASS_GAP_MS = 250

/** Focused threads a send may start past the cap at once. */
export const FOCUSED_OVER_CAP = 2

/** How soon a row held for its job's home is looked at again. */
export const JOB_LOOK_MS = 2_000

/** A queued row's place in line is pushed at most this often: every start moves every row behind it. */
export const LINE_GAP_MS = 15_000

/** A thread held at the cap this long ranks with the helpers: one busy tree never starves another master's roots. */
export const ROOT_FLOOR_MS = 20 * 60_000

/** Past the floor, a row goes through the waiting room while fewer than this many times the cap wait on helpers. */
export const ROOM_FLOOR_TIMES = 2

export type AfterState =
  | { met: true }
  | { met: false; title: string; why: 'running' | 'errored' | 'stopped' | 'paused' | 'queued' }

export class ThreadScheduler {
  private readonly lines = new Map<string, QueuedLine>()
  /** Queued ids whose start is in flight, so a pass never starts one twice. */
  private readonly inFlight = new Set<string>()
  private held = false
  private dirty = false
  private running: Promise<void> | null = null
  private detach: (() => void) | null = null
  private reclaimTimer: ReturnType<typeof setTimeout> | null = null
  /** A start left its row queued: the next look waits for this timer, never a pass at once. */
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  /** A row waits for its job's home: nothing here changes when that is up, so a pass asks again. */
  private jobTimer: ReturnType<typeof setTimeout> | null = null
  /** The order threads were queued in, for threads created in the same millisecond. */
  private readonly order = new Map<string, number>()
  private orderSeq = 0
  /** Threads a focused send started past the cap, while they stay live. */
  private readonly overCap = new Set<string>()
  private lastPassAt = Number.NEGATIVE_INFINITY
  private disposed = false
  /** The queued ids whose pushed line says a place in line, and when places last went out. */
  private readonly placed = new Map<string, 'cap' | 'room'>()
  private placesAt = Number.NEGATIVE_INFINITY
  private placesTimer: ReturnType<typeof setTimeout> | null = null
  /** How often a place in line is pushed (LINE_GAP_MS); tests set their own. */
  lineGapMs = LINE_GAP_MS
  /** When each queued thread was first held at the cap, for the floor (ROOT_FLOOR_MS). In memory: a restart starts it again. */
  private readonly cappedSince = new Map<string, number>()
  /** A pass when the next row held at the cap reaches ROOT_FLOOR_MS: a host whose threads all wait has no change to run one. */
  private floorTimer: ReturnType<typeof setTimeout> | null = null
  /** The threads whose wait on their helpers ended and that wait for their slot back, in the order they asked. */
  private readonly backs: Array<{ id: string; grant: () => void }> = []
  /** The clock; tests set their own. */
  now: () => number = () => Date.now()

  /** Is the person looking at this thread? The server wires it to the windows' focus (focus.ts). */
  focused: (sessionId: string) => boolean = () => false

  constructor(private readonly reg: SchedulerRegistry) {}

  /** Follow the registry: every meta change and removal schedules a tick. */
  attach(): () => void {
    if (this.detach) return this.detach
    const offMeta = this.reg.onMeta(() => this.schedule())
    const offRemoved = this.reg.onRemoved(() => this.schedule())
    this.detach = () => {
      offMeta()
      offRemoved()
      this.detach = null
    }
    return this.detach
  }

  /** The host starts no turn for now, and why, as each waiting row says it (an update's drain, updateDrain.ts). */
  private closedLine: QueuedLine | null = null

  /** Close the door to new turns with the words a waiting row shows, or open it (null) and start what waited. */
  close(detail: string | null): void {
    const was = this.closedLine
    this.closedLine = detail === null ? null : queuedLine(detail)
    if (was?.line !== this.closedLine?.line) this.schedule()
  }

  get closed(): boolean {
    return this.closedLine !== null
  }

  /** Hold every start until the promise settles (the boot resume), then tick. */
  holdUntil(until: Promise<unknown>): void {
    this.held = true
    void until.finally(() => {
      this.held = false
      this.schedule()
    })
  }

  /**
   * Hold every start from now until the returned call: the host's start, whose cut turns come back first. `maxMs` is the
   * longest it holds, so a boot that hangs cannot keep the line for good (batch.ts holds its batches the same way).
   */
  holdForBoot(maxMs: number): () => void {
    const boot = Promise.withResolvers<void>()
    const limit = setTimeout(() => {
      this.reg.log?.(`[scheduler] the boot resume has not ended in ${Math.round(maxMs / 1000)} s: queued threads start now`)
      boot.resolve()
    }, maxMs)
    limit.unref?.()
    this.holdUntil(boot.promise)
    return () => {
      clearTimeout(limit)
      boot.resolve()
    }
  }

  /** The sibling a thread waits for, as it stands. */
  afterState(session: Pick<SessionMeta, 'after'>): AfterState {
    if (!session.after) return { met: true }
    const sibling = this.reg.session(session.after)
    // Gone or archived: nothing left to wait for.
    if (!sibling || sibling.archived) return { met: true }
    // A master (a sub-master he stopped, idle with its threads still at work) is done only once its batch is.
    const open = !!sibling.isMaster && !!this.reg.batchOpen?.(sibling.id)
    if (sibling.status === 'done' && !open) return { met: true }
    if (sibling.status === 'idle' && !open && this.reg.hasUserText(sibling.id)) return { met: true }
    const why =
      sibling.status === 'error'
        ? 'errored'
        : sibling.status === 'stopped'
          ? 'stopped'
          : sibling.status === 'paused'
            ? 'paused'
            : sibling.status === 'queued'
              ? 'queued'
              : 'running'
    return { met: false, title: sibling.title, why }
  }

  /** The cap in force; Infinity with no admission control. */
  cap(): number {
    return this.reg.cap?.() ?? Number.POSITIVE_INFINITY
  }

  /** Every id with a harness up or booting, the reserved starts included. */
  live(): Set<string> {
    const ids = new Set(this.reg.liveIds?.() ?? [])
    for (const id of this.inFlight) ids.add(id)
    return ids
  }

  /**
   * The slots taken: every live harness but the threads blocked on their own helpers (`blocked`). A parent inside
   * wait_for_agent does no work until a helper reports, so its slot goes to the queue; the moment its wait returns
   * it asks for a slot back (`retake`) and waits for no queued thread: only for a thread at work to settle or to
   * start a wait of its own. No thread holds a slot while it waits on one that has none, so the line cannot lock.
   */
  slots(live: ReadonlySet<string> = this.live()): number {
    let n = live.size
    for (const id of this.reg.blocked?.() ?? []) if (live.has(id) && !this.inFlight.has(id)) n--
    return n
  }

  /**
   * Room for a start that is no one's turn yet (a focus boot): under the
   * cap with nothing queued, memory clear and the boot resume done. Never
   * the focused send's exemption: browsing threads must not crowd out a
   * queue. A sister holds no running slot (`ignoreCap: true`) so she skips
   * only the running-thread cap while still obeying low memory, a held
   * line and a waiting queue.
   */
  hasRoom(opts: { ignoreCap?: boolean } = {}): boolean {
    if (this.held || this.closedLine || this.reg.memoryLow?.()) return false
    if (this.reg.queued().some((s) => !this.reg.jobWait?.(s.id))) return false
    return opts.ignoreCap ? true : this.slots() < this.cap()
  }

  /** The threads up and waiting on helpers that hold a place in the waiting room: blocked, live, and not stuck. */
  private waitingUp(live: ReadonlySet<string>): number {
    const stuck = this.reg.stuck?.() ?? new Set<string>()
    let n = 0
    for (const id of this.reg.blocked?.() ?? []) if (live.has(id) && !this.inFlight.has(id) && !stuck.has(id)) n++
    return n
  }

  /**
   * A thread whose wait on its helpers has its answer takes a slot back: `grant` runs, in this call when one is free
   * with no one ahead (or he is looking at the thread: the focused exemption), else from the pass that frees one,
   * before any queued thread. It keeps its harness all along, so the memory floor does not hold it. Returns the cancel (a message or the turn's end took it out of line).
   */
  retake(sessionId: string, grant: () => void): () => void {
    const live = this.live()
    if ((this.backs.length === 0 && this.slots(live) < this.cap()) || this.focusedOver(sessionId, live)) {
      grant()
      return () => {}
    }
    const entry = { id: sessionId, grant }
    this.backs.push(entry)
    this.schedule()
    return () => {
      const at = this.backs.indexOf(entry)
      if (at >= 0) this.backs.splice(at, 1)
    }
  }

  /** How many threads wait for their slot back, and this one's place among them (-1: not in line). */
  backLine(sessionId: string): { ahead: number; running: number; cap: number } | null {
    const ahead = this.backs.findIndex((b) => b.id === sessionId)
    return ahead < 0 ? null : { ahead, running: this.slots(), cap: this.cap() }
  }

  /** Running slots taken and threads queued, for admission.get. */
  counts(): { running: number; queued: number } {
    return { running: this.slots(), queued: this.reg.queued().length }
  }

  /**
   * The registry's question on a send, and at create before the eager
   * boot. `first` and `optIn` (the create asked to queue, or a master made
   * it) bring `after` and the boot hold in; the cap applies to every start
   * that needs a harness (`harness`: one is already up or booting, so its
   * slot is held). While the door is closed (an update drains), every send
   * that would open a turn waits, a harness up or not; `opens: false` is a
   * message into a turn already open, which goes in.
   */
  admit(
    session: Pick<SessionMeta, 'id' | 'after' | 'parentId'>,
    opts: { first?: boolean; optIn?: boolean; harness?: boolean; opens?: boolean } = {}
  ): Admission {
    if (this.closedLine && opts.opens !== false) {
      this.noteQueued(session.id)
      return 'queue'
    }
    if (!session.parentId && opts.optIn && opts.first !== false) {
      // The boot resume is still bringing threads back: wait for the picture to settle.
      if (this.held) return 'queue'
      if (!this.afterState(session).met) {
        this.noteQueued(session.id)
        return 'queue'
      }
    }
    // A far caller at its cap here: the first start waits in line for one of its threads to end, focused or not.
    if (opts.first !== false && this.atCallerCap(session.id)) {
      this.noteQueued(session.id)
      return 'queue'
    }
    if (opts.harness) return 'start'
    // A job whose home cannot be asked yet: the message is kept and goes by itself.
    if (this.reg.jobWait?.(session.id)) {
      this.noteQueued(session.id)
      return 'queue'
    }
    // A model-test thread never takes a slot real work waits for (modelTests/runner.ts).
    if (this.reg.trialHold?.(session.id)) {
      this.noteQueued(session.id)
      return 'queue'
    }
    if (this.takeSlot(session.id)) return 'start'
    this.noteQueued(session.id)
    return 'queue'
  }

  /** Remember when a thread joined the queue: oldest first breaks a createdAt tie by it. */
  noteQueued(sessionId: string): void {
    if (!this.order.has(sessionId)) this.order.set(sessionId, ++this.orderSeq)
  }

  /** Whether a thread not yet started would pass its far caller's cap (`callerCap`) by starting now. */
  private atCallerCap(sessionId: string): boolean {
    const cap = this.reg.callerCap?.(sessionId)
    if (!cap || this.inFlight.has(sessionId)) return false
    const live = cap.live()
    return !live.has(sessionId) && this.holdingSlots(cap, live) >= cap.max
  }

  /** The threads of one far caller live now, its reserved starts included. */
  private holdingSlots(cap: CallerCap, live: ReadonlySet<string>): number {
    let n = live.size
    for (const id of this.inFlight) if (!live.has(id) && this.reg.callerCap?.(id)?.key === cap.key) n++
    return n
  }

  /** A slot for this start: one free under the cap, or a focused thread's exemption. */
  private takeSlot(sessionId: string): boolean {
    const live = this.live()
    if (live.has(sessionId)) return true
    // A parked watch was admitted once: it wakes past the cap, never past the memory floor.
    if (this.reg.parked?.(sessionId) && !this.reg.memoryLow?.()) return true
    // A free slot is owed first to a thread back from its wait (`retake`), and goes to no thread that no one waits
    // for while as many threads as the cap wait on helpers (`waitingRoom`).
    const taken = this.slots(live)
    if (!this.reg.memoryLow?.() && this.backs.length === 0 && taken < this.cap() && this.waitingRoom(sessionId, this.waitingUp(live))) return true
    return this.focusedOver(sessionId, live)
  }

  /**
   * The bound on processes: while as many threads as the cap wait on helpers (a wait that cannot return not
   * counted), a thread no one waits for starts only once it has been held ROOT_FLOOR_MS, and then only while
   * fewer than ROOM_FLOOR_TIMES the cap wait. A helper is never held by this (its parent would wait on it for good);
   * helpers go deepest first, which keeps each level of a tree within the cap on its own.
   */
  private waitingRoom(sessionId: string, waiting: number): boolean {
    if (waiting < this.cap() || this.throughRoom(sessionId, waiting)) return true
    const s = this.reg.session(sessionId)
    return !!s && this.helper(s, this.reg.awaited?.() ?? new Set<string>())
  }

  /** A row held ROOT_FLOOR_MS goes through a full waiting room, up to ROOM_FLOOR_TIMES the cap waiting: the way out of
   *  waits the host cannot see will not return (a far agent on a host asleep, an `all` wait on one child he paused). */
  private throughRoom(sessionId: string, waiting: number): boolean {
    return this.pastFloor(sessionId) && waiting < this.cap() * ROOM_FLOOR_TIMES
  }

  /** Held at the cap or the waiting room ROOT_FLOOR_MS: it goes first, and through the waiting room. A wait that never
   *  returns (on a child he paused, a far host asleep) would otherwise hold every new thread for good. */
  private pastFloor(sessionId: string): boolean {
    return (this.cappedSince.get(sessionId) ?? Infinity) <= this.now() - ROOT_FLOOR_MS
  }

  /** The focused thread's exemption: he is looking at it, and up to FOCUSED_OVER_CAP such run past the cap. */
  private focusedOver(sessionId: string, live: ReadonlySet<string>): boolean {
    if (!this.focused(sessionId)) return false
    for (const id of this.overCap) if (!live.has(id)) this.overCap.delete(id)
    if (this.overCap.has(sessionId)) return true
    if (this.overCap.size >= FOCUSED_OVER_CAP) return false
    this.overCap.add(sessionId)
    return true
  }

  /** Something changed: run a pass soon, coalescing bursts into one. */
  schedule(): void {
    if (this.disposed) return
    this.dirty = true
    if (this.running) return
    this.running = this.loop().finally(() => {
      this.running = null
      // A change that landed between the loop's end and here is not lost.
      if (this.dirty) this.schedule()
    })
  }

  /** A pass after PASS_GAP_MS: the loop yields to a timer first. */
  private scheduleLater(): void {
    if (this.disposed || this.retryTimer) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.schedule()
    }, PASS_GAP_MS)
    this.retryTimer.unref?.()
  }

  /** Run a pass now and wait for it (tests). */
  tick(): Promise<void> {
    this.schedule()
    return this.running ?? Promise.resolve()
  }

  private async loop(): Promise<void> {
    // Off the caller's stack: a burst of changes becomes one pass.
    await Promise.resolve()
    while (this.dirty) {
      if (currentLag().meanMs >= DEFAULT_IDLE_THRESHOLD_MS) {
        const gap = this.lastPassAt + PASS_GAP_MS - Date.now()
        await Promise.all([gap > 0 ? new Promise((r) => setTimeout(r, gap)) : null, untilLoopIdle()])
        // Disposed while it waited: nothing may start now.
        if (this.disposed) return
      }
      this.dirty = false
      this.lastPassAt = Date.now()
      try {
        await this.pass()
      } catch (error) {
        this.reg.log?.(`[scheduler] pass failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * A queued thread someone at work waits for: its parent's row is live (running, or watching for its helpers), a
   * running thread's wait names it (`awaited`: a master's wait on a batch thread), or another host's thread spawned
   * it here and waits for it there, out of this host's sight. A paused, stopped, idle or queued parent gives its
   * children no place.
   */
  private helper(s: Pick<SessionMeta, 'id' | 'parentId'>, awaited: ReadonlySet<string>): boolean {
    if (awaited.has(s.id)) return true
    if (!s.parentId) return false
    const parent = this.reg.session(s.parentId)
    if (parent) return !parent.archived && LIVE_STATUSES.has(parent.status)
    return !!this.reg.callerCap?.(s.id)
  }

  /** How many of a thread's ancestors this host knows: a helper's helper is deeper than its parent. */
  private depth(s: Pick<SessionMeta, 'parentId'>): number {
    let depth = 0
    for (let at = s.parentId; at && depth < 16; at = this.reg.session(at)?.parentId ?? null) depth++
    return depth
  }

  /**
   * The threads that wait to start, in the order a pass takes them, and which of them someone at work waits for
   * (`helpers`). First any thread held at the cap for ROOT_FLOOR_MS that is no helper, so a busy tree starves no
   * other master's threads; then the helpers (`helper`), the deepest first: a helper's own helpers go before its
   * siblings, since each sibling started is one more thread up and waiting; then the rest. Within each by age, then
   * the order they joined, then id. A batch's roots are always older than the helpers they spawn: by age alone
   * every root took a slot and then waited on helpers still in line behind the other roots (2026-12-19: the box
   * full and idle for 3.6 hours).
   */
  private ranked(): { queued: SessionMeta[]; helpers: Set<string> } {
    const queued = this.reg.queued()
    const awaited = this.reg.awaited?.() ?? new Set<string>()
    const helpers = new Set<string>()
    const rank = new Map<string, number>()
    for (const s of queued) {
      if (this.helper(s, awaited)) {
        helpers.add(s.id)
        // Deeper sorts sooner: 1 for the deepest this host could hold, toward 2 for a root someone waits for.
        rank.set(s.id, 2 - Math.min(this.depth(s), 16) / 16)
      } else rank.set(s.id, this.pastFloor(s.id) ? 0 : 3)
    }
    queued.sort(
      (a, b) =>
        rank.get(a.id)! - rank.get(b.id)! ||
        a.createdAt - b.createdAt ||
        (this.order.get(a.id) ?? Infinity) - (this.order.get(b.id) ?? Infinity) ||
        a.id.localeCompare(b.id)
    )
    return { queued, helpers }
  }

  private ordered(): SessionMeta[] {
    return this.ranked().queued
  }

  /**
   * The line as a pass would meet it now, for whoever forecasts starts (eta/host.ts): the waiting threads in
   * admission order, and whether no thread is admitted at all (the boot's resume holds every start, or memory is
   * short: a pass then gives out no slot, however many are free).
   */
  line(): { queued: SessionMeta[]; closed: boolean } {
    return { queued: this.ordered(), closed: this.held || this.closedLine !== null || (this.reg.memoryLow?.() ?? false) }
  }

  private async pass(): Promise<void> {
    const { queued, helpers } = this.ranked()
    const queuedIds = new Set(queued.map((s) => s.id))
    for (const id of this.inFlight) if (!queuedIds.has(id)) this.inFlight.delete(id)
    for (const id of this.order.keys()) if (!queuedIds.has(id)) this.order.delete(id)
    for (const id of this.cappedSince.keys()) if (!queuedIds.has(id)) this.cappedSince.delete(id)
    const live = this.live()
    let taken = this.slots(live)
    const cap = this.cap()
    const low = this.reg.memoryLow?.() ?? false
    // A thread back from its wait goes first, short memory or not: it starts no process.
    while (this.backs.length > 0 && taken < cap) {
      taken++
      this.backs.shift()!.grant()
    }
    const back = this.backs.length
    // Short memory with nothing at work: one helper may start, so harnesses waiting on helpers never hold memory
    // under the floor with their helpers locked out for good. A thread no one waits for still waits for memory.
    const spare = low && taken === 0
    let free = low ? (spare ? 1 : 0) : cap - taken
    // The threads up and waiting on their helpers: no thread that no one waits for starts while they are as many
    // as the cap (`waitingRoom`).
    let waiting = this.waitingUp(live)
    const waitingNow = waiting
    const ceiled: string[] = []
    const starts: SessionMeta[] = []
    const capped: string[] = []
    const lines = new Map<string, QueuedLine>()
    // Each far caller's room under its cap here, counted once a pass and spent by the starts it picks.
    const room = new Map<string, number>()
    for (const s of queued) {
      if (this.inFlight.has(s.id)) continue
      if (this.reg.heldBack?.(s.id)) {
        lines.set(s.id, QUEUED)
        continue
      }
      const callerCap = this.reg.callerCap?.(s.id) ?? null
      if (callerCap && !room.has(callerCap.key)) room.set(callerCap.key, callerCap.max - this.holdingSlots(callerCap, callerCap.live()))
      if (callerCap && room.get(callerCap.key)! <= 0) {
        lines.set(s.id, SLOT_WAIT)
        continue
      }
      const after = this.afterState(s)
      if (!after.met) {
        lines.set(s.id, waitingLine(after))
        continue
      }
      if (this.held) {
        lines.set(s.id, QUEUED)
        continue
      }
      if (this.closedLine) {
        lines.set(s.id, this.closedLine)
        continue
      }
      const job = this.reg.jobWait?.(s.id)
      if (job) {
        lines.set(s.id, queuedLine(job))
        this.lookAgain()
        continue
      }
      // A model-test thread waits while real work does, and the real rows behind it go on (modelTests/runner.ts).
      if (this.reg.trialHold?.(s.id)) {
        lines.set(s.id, SLOT_WAIT)
        continue
      }
      if (free <= 0) {
        capped.push(s.id)
        if (!low && !this.cappedSince.has(s.id)) this.cappedSince.set(s.id, this.now())
        continue
      }
      // A slot is free, and as many threads as the cap already wait on helpers: one more that no one waits for
      // would only be one more process up. The helpers behind it take the slot.
      // Held this long, it goes through: a wait that never returns must not hold every new thread for good.
      if (!helpers.has(s.id) && waiting >= cap && !this.throughRoom(s.id, waiting)) {
        if (!this.cappedSince.has(s.id)) this.cappedSince.set(s.id, this.now())
        ceiled.push(s.id)
        continue
      }
      if (spare && !helpers.has(s.id)) {
        capped.push(s.id)
        continue
      }
      if (!helpers.has(s.id)) waiting++
      free--
      if (callerCap) room.set(callerCap.key, room.get(callerCap.key)! - 1)
      starts.push(s)
    }
    // Rows still wait on the cap: idle harnesses give their slots up, and
    // the next pass starts the rows behind them.
    // A row the waiting room holds cannot use a freed slot: no harness is put down for it.
    const wanted = back + (low ? 0 : capped.length)
    if (wanted > 0 && this.reg.reclaimIdle) {
      const { freed, nextAt } = this.reg.reclaimIdle(wanted)
      if (freed > 0) this.schedule()
      else if (nextAt !== null && !this.reclaimTimer) {
        this.reclaimTimer = setTimeout(() => {
          this.reclaimTimer = null
          this.schedule()
        }, Math.max(0, nextAt - Date.now()))
        this.reclaimTimer.unref?.()
      }
    }
    // Reserve every picked start's slot before any launches.
    for (const s of starts) this.inFlight.add(s.id)
    const running = taken + starts.length
    capped.forEach((id, at) => lines.set(id, capLine(running, cap, low, back + at)))
    // The room's words count the threads waiting now, not the ones this pass starts.
    for (const id of ceiled) lines.set(id, roomLine(running, cap, waitingNow))
    this.armFloor([...capped, ...ceiled])
    for (const s of starts) {
      this.lines.delete(s.id)
      void this.reg
        .startQueued(s.id)
        .catch((error) => {
          this.reg.log?.(`[scheduler] ${s.id}: start failed: ${error instanceof Error ? error.message : String(error)}`)
          return false
        })
        .then((started) => {
          this.inFlight.delete(s.id)
          // A start that left its row queued is no start: no pass may pick it again without a wait.
          if (started) this.schedule()
          else this.scheduleLater()
        })
    }
    // Lines: push only what changed, drop what left the queue. A place in line moves with every start, for every row
    // behind it: a row that already says one takes its new one once per `lineGapMs`, a new reason at once.
    const places = low ? new Set<string>() : new Set([...capped, ...ceiled])
    const ceiledIds = new Set(ceiled)
    const now = Date.now()
    const wait = this.placesAt + this.lineGapMs - now
    let moved = false
    let late = false
    for (const [id, line] of lines) {
      if (this.lines.get(id)?.line === line.line) continue
      // Only a place that moved on the same reason waits; a new reason (the cap's line to the room's) goes at once.
      const kind = ceiledIds.has(id) ? 'room' : 'cap'
      const place = places.has(id) && this.placed.get(id) === kind
      if (place && wait > 0) {
        late = true
        continue
      }
      moved ||= places.has(id)
      this.lines.set(id, line)
      if (places.has(id)) this.placed.set(id, kind)
      else this.placed.delete(id)
      this.reg.setQueuedLine(id, line)
    }
    if (moved) this.placesAt = now
    if (late && !this.placesTimer) {
      this.placesTimer = setTimeout(() => {
        this.placesTimer = null
        this.schedule()
      }, wait)
      this.placesTimer.unref?.()
    }
    for (const id of [...this.lines.keys()]) {
      if (lines.has(id)) continue
      this.lines.delete(id)
      this.placed.delete(id)
      this.reg.setQueuedLine(id, null)
    }
  }

  private lookAgain(): void {
    if (this.jobTimer || this.disposed) return
    this.jobTimer = setTimeout(() => {
      this.jobTimer = null
      this.schedule()
    }, JOB_LOOK_MS)
    this.jobTimer.unref?.()
  }

  /** A pass when the first of these rows reaches the floor, unless one is already set for sooner. */
  private armFloor(held: readonly string[]): void {
    let next = Infinity
    for (const id of held) {
      const since = this.cappedSince.get(id)
      if (since !== undefined && !this.pastFloor(id)) next = Math.min(next, since + ROOT_FLOOR_MS)
    }
    if (next === Infinity || this.disposed) return
    if (this.floorTimer) clearTimeout(this.floorTimer)
    this.floorTimer = setTimeout(() => {
      this.floorTimer = null
      this.schedule()
    }, Math.max(0, next - this.now()))
    this.floorTimer.unref?.()
  }

  /** Why a queued row waits, as it stands now (the line before a pass has pushed one). */
  describe(session: Pick<SessionMeta, 'id' | 'after'>): QueuedLine {
    if (this.atCallerCap(session.id)) return SLOT_WAIT
    const after = this.afterState(session)
    if (!after.met) return waitingLine(after)
    if (this.held) return QUEUED
    if (this.closedLine) return this.closedLine
    const job = this.reg.jobWait?.(session.id)
    if (job) return queuedLine(job)
    return capLine(this.slots(), this.cap(), this.reg.memoryLow?.() ?? false)
  }

  /** The line a queued row carries, null for a row not queued. */
  lineOf(sessionId: string): QueuedLine | null {
    return this.lines.get(sessionId) ?? null
  }

  dispose(): void {
    this.disposed = true
    this.dirty = false
    this.detach?.()
    this.lines.clear()
    this.inFlight.clear()
    this.overCap.clear()
    this.order.clear()
    this.placed.clear()
    this.cappedSince.clear()
    if (this.floorTimer) clearTimeout(this.floorTimer)
    this.floorTimer = null
    // No thread is left waiting on a scheduler that is gone.
    for (const b of this.backs.splice(0)) b.grant()
    if (this.placesTimer) clearTimeout(this.placesTimer)
    this.placesTimer = null
    if (this.reclaimTimer) clearTimeout(this.reclaimTimer)
    this.reclaimTimer = null
    if (this.jobTimer) clearTimeout(this.jobTimer)
    this.jobTimer = null
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }
}

/** Why a queued row waits: `detail` as the row draws it ("Waiting for
 *  memory", "120 of 120 running"; SessionMeta.statusDetail) and `line`, the
 *  legacy activity string old readers take ("Queued  waiting for memory"). */
export type QueuedLine = { line: string; detail: string | null }

const QUEUED: QueuedLine = { line: 'Queued', detail: null }

/** The words of a wait for a slot, a far caller's cap here and a thread back from its wait alike: the board's slot
 *  wait says the same (batchWords.ts `waitWords`). */
export const SLOT_WAIT_WORDS = 'Waiting for a free slot'
const SLOT_WAIT: QueuedLine = queuedLine(SLOT_WAIT_WORDS)

function queuedLine(detail: string): QueuedLine {
  // The legacy line kept its detail lower-case after the word.
  return { line: legacyActivity('Queued', detail[0]!.toLowerCase() + detail.slice(1)), detail }
}

/** A row the waiting room holds (`waitingRoom`): slots are free, but as many threads as the cap wait on helpers. */
function roomLine(running: number, cap: number, waiting: number): QueuedLine {
  return queuedLine(`${running} of ${cap} running, ${waiting} waiting on helpers`)
}

/** A wait on the cap: how many run, and the row's place among the threads the next free slots go to (`ahead`,
 *  absent before a pass has placed it). */
function capLine(running: number, cap: number, low: boolean, ahead?: number): QueuedLine {
  if (low) return queuedLine('Waiting for memory')
  const place = ahead === undefined ? '' : ahead === 0 ? ', next in line' : `, ${ahead} ahead`
  return queuedLine(`${running} of ${cap} running${place}`)
}

function waitingLine(after: Extract<AfterState, { met: false }>): QueuedLine {
  const why = after.why === 'errored' || after.why === 'stopped' || after.why === 'paused' ? ` (${after.why})` : ''
  return queuedLine(`Waiting for ${after.title}${why}`)
}
