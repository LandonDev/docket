import { existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent } from '@shared/events'
import { DRAIN_RELEASE_MS, drainLine, isWaitCall, minutesLeft, underLimit, type DrainFact, type DrainHold } from '@shared/updateDrain'

/**
 * The drain before an update's restart (docs/agents/linux-agent-host.md "The
 * drain before a restart").
 *
 * An update used to restart the host under every running turn: 55 restarts in
 * 12 days cut 616 turns, each in the middle of whatever it ran. Now the
 * updater asks first (`DrainDoor`, a file beside the deploy trigger's), and
 * this host:
 *
 *  1. starts no new turn (`closeAdmission`: a send that would open one waits
 *     queued, with its words kept, and starts after the restart);
 *  2. lets each running turn reach a stopping point: its own end, or the end
 *     of the tool call in flight. A thread that reaches the end of a call is
 *     parked there (`park`: its harness is put down between two steps, its
 *     row and its place in the restart ledger kept, so the boot brings it
 *     back as it does a cut turn, with a line that says it was parked). A
 *     thread inside a call that only waits (isWaitCall) is parked at once. A
 *     thread whose model is writing, with no call open, is left to finish the
 *     sentence: it ends its turn or opens a call, and is parked at the
 *     window's end if it did neither;
 *  3. gives a thread's own background commands the same window: a thread is
 *     not parked while one runs, and one still running when the window ends
 *     ends with the harness, named in the thread's line after the restart.
 *     Waiting is the better half of the choice because most end soon: on the
 *     box's record a background command runs a median 3 minutes, and 72% end
 *     within five. One that has already run past the ceiling is a server or
 *     a watcher (14% of those end in the next five minutes), and a monitor
 *     or a cron never ends: none of these is waited for (`waitedFor`);
 *  4. holds the restart for a gate, a release, a landing or a publish on this
 *     host (`holds`) until it ends, up to the ceiling, then goes and says so.
 *     While publishes alone hold it, new turns start as ever (`publishOnly`):
 *     a batch's deploy asks beside its own publish at every release, and a
 *     publish (a Mac's work, and here at most the Windows files' build) needs
 *     no thread to stop for it. The door closes once the last one ends, and the window runs from then;
 *  5. says go (`ready`), and expects the restart. Nothing here outlives the
 *     process, so a crash mid-drain boots a host that drains nothing; and a
 *     host that said go and saw no restart within DRAIN_RELEASE_MS, or whose
 *     asker took its request back, opens again and resumes what it parked
 *     (`release`): no path leaves it refusing turns.
 *
 * A second ask while one drain runs joins it: one window, one go.
 *
 * Everything the registry and the engines know comes through `DrainDeps`, so
 * the rules are tested on fakes (updateDrain.test.ts).
 */

/** One thread with a harness up, as the drain reads it. */
export interface DrainThread {
  id: string
  /** `starting`: its harness boots or its message is on its way, so it stands nowhere yet. `watching`: its turn is over and it waits on its own commands. */
  status: 'running' | 'starting' | 'watching'
  /** Tool calls in flight that do work (not waits). */
  calls: number
  /** Calls in flight that only wait. */
  waits: number
  /** Its background items still running. */
  jobs: DrainJob[]
}

/** A background item of a thread: a command, a subagent, a workflow, a monitor, a cron. */
export interface DrainJob {
  label: string
  startedAt: number
  kind: string
}

export interface DrainDeps {
  threads(): DrainThread[]
  /** Put the thread's harness down where it stands, kept for the boot's resume; `jobs`: what ends with it. */
  park(id: string, jobs: string[]): Promise<void>
  /** No restart came: bring a parked thread back. */
  resume(id: string): Promise<void>
  holds(): DrainHold[]
  closeAdmission(closed: boolean): void
  times(): { windowMs: number; ceilingMs: number }
  /** The fact moved (null: no drain): host facts and the door's files say it. */
  onFact?(fact: DrainFact | null, line: string | null): void
  log?(line: string): void
  now?: () => number
  releaseMs?: number
  tickMs?: number
}

export interface DrainOutcome {
  target: string | null
  tookMs: number
  /** Threads parked at a stopping point. */
  parked: string[]
  /** Threads still inside a call when the window ended: the restart cuts them, as before. */
  cut: string[]
  /** Background commands still running at the end. */
  jobs: number
  /** Steps still running at the ceiling: the restart cuts them, and the update says so. */
  heldPast: DrainHold[]
  /** Which rule ended the wait. */
  why: 'clear' | 'window' | 'ceiling' | 'off' | 'now'
}

/** The tool calls open in each thread's turn, by what the transcript says: a call opens once its input is whole, its result closes it, a settle closes all. */
export class OpenCalls {
  private readonly open = new Map<string, Map<string, string>>()

  /** A thread's event. True when it closed a call and left no working call open: the end of the call in flight. */
  observe(sessionId: string, event: AgentEvent): boolean {
    if (event.type === 'tool-call') {
      if (event.partial) return false
      const calls = this.open.get(sessionId) ?? new Map<string, string>()
      calls.set(event.callId, event.name)
      this.open.set(sessionId, calls)
      return false
    }
    if (event.type === 'tool-result') {
      const calls = this.open.get(sessionId)
      if (!calls?.delete(event.callId)) return false
      if (!calls.size) this.open.delete(sessionId)
      return this.counts(sessionId).calls === 0
    }
    if (event.type === 'status' && event.status !== 'running' && event.status !== 'starting' && event.status !== 'waiting') this.open.delete(sessionId)
    return false
  }

  counts(sessionId: string): { calls: number; waits: number } {
    let calls = 0
    let waits = 0
    for (const name of this.open.get(sessionId)?.values() ?? []) {
      if (isWaitCall(name)) waits++
      else calls++
    }
    return { calls, waits }
  }

  forget(sessionId: string): void {
    this.open.delete(sessionId)
  }
}

/** The jobs worth the window: commands, subagents and workflows younger than the ceiling. */
export function waitedFor(jobs: readonly DrainJob[], now: number, ceilingMs: number): DrainJob[] {
  return jobs.filter((j) => j.kind !== 'monitor' && j.kind !== 'cron' && now - j.startedAt < ceilingMs)
}

export class UpdateDrain {
  private phase: 'idle' | 'draining' | 'ready' = 'idle'
  private target: string | null = null
  private startedAt = 0
  private windowAt = 0
  private ceilingAt = 0
  private ceilingMs = 0
  private windowMs = 0
  /** A step held the restart with the ceiling further off than a window: no thread was parked meanwhile. */
  private deferred = false
  /** Threads this drain parked, with the commands that ended with each. */
  private readonly parked = new Map<string, string[]>()
  private readonly parking = new Set<Promise<void>>()
  /** Threads that reached the end of a call since the drain began. */
  private readonly atCallEnd = new Set<string>()
  /** The window's end, not a stopping point, parked a thread. */
  private forced = false
  private releaseMs = DRAIN_RELEASE_MS
  private waiters: ((outcome: DrainOutcome) => void)[] = []
  private outcome: DrainOutcome | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private releaseTimer: ReturnType<typeof setTimeout> | null = null
  private lastFact = ''
  /** Whether the host starts no new turns now, as `closeAdmission` was last told. */
  private closed = false

  constructor(private readonly deps: DrainDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  get active(): boolean {
    return this.phase !== 'idle'
  }

  /** The threads this drain has parked: the registry reads it for a thread's line after the restart. */
  parkedIds(): string[] {
    return [...this.parked.keys()]
  }

  /**
   * Begin, or join the drain that runs: the promise settles when the host says go. A window of 0 says go at once and
   * closes nothing.
   */
  /** `limitS`: the most the asker waits (the ask's third line): the window and the ceiling stay under it. */
  begin(target: string | null = null, opts: { releaseMs?: number; limitS?: number | null } = {}): Promise<DrainOutcome> {
    if (this.phase === 'ready' && this.outcome) return Promise.resolve(this.outcome)
    if (this.phase === 'draining') return new Promise((resolve) => this.waiters.push(resolve))
    const { windowMs, ceilingMs } = underLimit(this.deps.times(), opts.limitS ?? null)
    const now = this.now()
    if (windowMs <= 0) {
      this.deps.log?.('[drain] off (a window of 0): the update restarts at once')
      return Promise.resolve({ target, tookMs: 0, parked: [], cut: [], jobs: 0, heldPast: [], why: 'off' })
    }
    this.phase = 'draining'
    this.target = target
    this.startedAt = now
    this.windowAt = now + windowMs
    this.ceilingMs = Math.max(windowMs, ceilingMs)
    this.windowMs = windowMs
    this.deferred = false
    this.ceilingAt = now + this.ceilingMs
    this.outcome = null
    this.parked.clear()
    this.atCallEnd.clear()
    this.forced = false
    this.releaseMs = opts.releaseMs ?? this.deps.releaseMs ?? DRAIN_RELEASE_MS
    const later = this.publishOnly(this.deps.holds(), now)
    if (!later) this.close(true)
    this.deps.log?.(`[drain] begun${target ? ` for ${target}` : ''}: ${later ? 'a publish holds it, and turns start until that ends; then' : 'no new turns;'} running turns get ${Math.round(windowMs / 1000)} s to reach a stopping point`)
    const promise = new Promise<DrainOutcome>((resolve) => this.waiters.push(resolve))
    this.timer = setInterval(() => this.tick(), this.deps.tickMs ?? 1000)
    this.timer.unref?.()
    this.tick()
    return promise
  }

  private close(closed: boolean): void {
    if (closed === this.closed) return
    this.closed = closed
    this.deps.closeAdmission(closed)
  }

  /** Publishes and nothing else hold the restart, with the ceiling more than a window away: turns still start. */
  private publishOnly(holds: readonly DrainHold[], now: number): boolean {
    return holds.length > 0 && holds.every((h) => h.kind === 'publish') && this.ceilingAt - now > this.windowMs
  }

  /**
   * His Restart now: the host says go at once. A thread at a stopping point is parked first; what is still inside a
   * command, and any step that holds the restart, is cut by it, and the update's log says which. False with no drain.
   */
  goNow(why: string): boolean {
    if (this.phase !== 'draining') return false
    this.deps.log?.(`[drain] go now (${why})`)
    this.close(true)
    const threads = this.deps.threads()
    const cut: string[] = []
    for (const t of threads) {
      if (t.status === 'watching') continue
      if (t.status === 'running' && t.calls === 0) this.park(t)
      else cut.push(t.id)
    }
    this.finish({ cut, jobs: threads.reduce((n, t) => n + (t.status === 'watching' ? t.jobs.length : 0), 0), heldPast: this.deps.holds(), why: 'now' })
    return true
  }

  /** A thread's call ended with none of its working calls left open (OpenCalls.observe): its stopping point. */
  callEnded(sessionId: string): void {
    if (this.phase !== 'draining') return
    this.atCallEnd.add(sessionId)
    this.tick()
  }

  /** Something moved (a settle, a step's end): look again. */
  nudge(): void {
    if (this.phase === 'draining') this.tick()
  }

  private tick(): void {
    if (this.phase !== 'draining') return
    const now = this.now()
    const holds = this.deps.holds()
    // One way: once shut, a publish that begins later opens nothing (threads may be parked by then).
    if (!this.publishOnly(holds, now)) this.close(true)
    // A gate, a release, a landing or a publish holds the restart: the threads work on (no new turn starts, but while
    // publishes alone hold it), and are
    // parked only once nothing holds it or the ceiling is a window away, so a long hold never idles the whole host.
    if (holds.length && this.ceilingAt - now > this.windowMs) {
      this.deferred = true
      const live = this.deps.threads()
      const running = live.filter((t) => t.status !== 'watching').length
      const jobs = live.reduce((n, t) => n + waitedFor(t.jobs, now, this.ceilingMs).length, 0)
      this.say({ phase: 'draining', ...(this.target ? { target: this.target } : {}), threads: running, jobs: running ? 0 : jobs, holds: holds.map((h) => h.kind), minutes: minutesLeft(this.ceilingAt, now) })
      return
    }
    // The hold is over (or the ceiling near): the threads get their window from now, never past the ceiling.
    if (this.deferred) {
      this.deferred = false
      // A call's end seen during the hold is stale: the thread worked on since, and may be writing now. Only an end
      // that comes from here on is a stopping point.
      this.atCallEnd.clear()
      this.windowAt = Math.min(this.ceilingAt, Math.max(this.windowAt, now + this.windowMs))
    }
    const pastWindow = now >= this.windowAt
    const threads = this.deps.threads()
    const live = new Set(threads.map((t) => t.id))
    // A parked thread with a harness again (his message went into it): it runs, and is no longer this drain's.
    for (const id of [...this.parked.keys()]) if (live.has(id)) this.parked.delete(id)
    const waiting: DrainThread[] = []
    let jobs = 0
    for (const t of threads) {
      const waited = waitedFor(t.jobs, now, this.ceilingMs).length
      if (t.status === 'watching') {
        // Its turn is over; its commands get the window, and end with the harness after it.
        jobs += waited
        continue
      }
      if (t.status === 'starting' || t.calls > 0) {
        this.atCallEnd.delete(t.id)
        waiting.push(t)
        continue
      }
      // No working call in flight. At a call's end, inside a wait, or with the window over, it is parked; a thread
      // whose model is writing is left to end its turn or open its next call.
      if (!(this.atCallEnd.has(t.id) || t.waits > 0 || pastWindow)) {
        waiting.push(t)
        continue
      }
      if (waited && !pastWindow) {
        jobs += waited
        waiting.push(t)
        continue
      }
      // Parked by the clock, mid-sentence or with a command still running: the window ended this wait.
      if (!(this.atCallEnd.has(t.id) || t.waits > 0) || waited) this.forced = true
      this.park(t)
    }
    const pastCeiling = now >= this.ceilingAt
    const clear = waiting.length === 0 && jobs === 0 && holds.length === 0
    if (clear || (pastWindow && holds.length === 0) || pastCeiling) {
      // What is left is inside a command, or booting: the restart cuts it, as every restart did before.
      const cut = waiting.map((t) => t.id)
      const why = pastCeiling && holds.length ? 'ceiling' : this.forced || cut.length || jobs ? 'window' : 'clear'
      this.finish({ cut, jobs, heldPast: pastCeiling ? holds : [], why })
      return
    }
    // Past the window a step still holds the restart: the threads left are counted until they stop or the ceiling comes.
    this.say({ phase: 'draining', ...(this.target ? { target: this.target } : {}), threads: waiting.length, jobs, holds: holds.map((h) => h.kind), minutes: minutesLeft(holds.length || pastWindow ? this.ceilingAt : this.windowAt, now) })
  }

  private park(t: DrainThread): void {
    const jobs = t.jobs.map((j) => j.label)
    this.parked.set(t.id, jobs)
    this.atCallEnd.delete(t.id)
    const run = this.deps
      .park(t.id, jobs)
      .catch((err) => {
        this.parked.delete(t.id)
        this.deps.log?.(`[drain] ${t.id} was not parked: ${err instanceof Error ? err.message : String(err)}`)
      })
      .finally(() => this.parking.delete(run))
    this.parking.add(run)
  }

  private finish(end: Pick<DrainOutcome, 'cut' | 'jobs' | 'heldPast' | 'why'>): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.phase = 'ready'
    const settle = (): void => {
      // Released while the last harness was being put down: nothing is said go.
      if (this.phase !== 'ready') return
      const outcome: DrainOutcome = { target: this.target, tookMs: this.now() - this.startedAt, parked: [...this.parked.keys()], ...end }
      this.outcome = outcome
      this.deps.log?.(`[drain] ready in ${Math.round(outcome.tookMs / 1000)} s (${outcome.why}): ${outcomeWords(outcome)}`)
      this.say({ phase: 'ready', ...(this.target ? { target: this.target } : {}), threads: 0, jobs: 0, holds: [], minutes: 1 })
      for (const resolve of this.waiters.splice(0)) resolve(outcome)
      // The restart is expected now. One that never comes must not leave the host closed.
      this.releaseTimer = setTimeout(() => void this.release('no restart came'), this.releaseMs)
      this.releaseTimer.unref?.()
    }
    // Every harness being put down is down before the host says go.
    void Promise.allSettled([...this.parking]).then(settle)
  }

  /**
   * The update is not coming (its asker took the request back, or said go and nothing restarted): open again and
   * bring back what was parked. Safe to call at any time.
   */
  async release(why: string): Promise<void> {
    if (this.phase === 'idle') return
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = null
    const parked = [...this.parked.keys()]
    const waiters = this.waiters.splice(0)
    const outcome: DrainOutcome = this.outcome ?? { target: this.target, tookMs: this.now() - this.startedAt, parked, cut: [], jobs: 0, heldPast: [], why: 'window' }
    this.phase = 'idle'
    this.outcome = null
    this.parked.clear()
    this.atCallEnd.clear()
    this.close(false)
    this.deps.log?.(`[drain] released (${why}): turns start again${parked.length ? `, ${parked.length} parked ${parked.length === 1 ? 'thread goes' : 'threads go'} on` : ''}`)
    this.say(null)
    for (const resolve of waiters) resolve(outcome)
    await Promise.allSettled([...this.parking])
    await Promise.allSettled(parked.map((id) => this.deps.resume(id).catch((err) => this.deps.log?.(`[drain] ${id} did not come back: ${err instanceof Error ? err.message : String(err)}`))))
  }

  private say(fact: DrainFact | null): void {
    const line = fact ? drainLine(fact) : null
    // A fact that reads the same is not said again: it moves when a count does, or a minute passes.
    const key = fact ? `${fact.phase}|${line}` : ''
    if (key === this.lastFact) return
    this.lastFact = key
    this.deps.onFact?.(fact, line)
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.timer = null
    this.releaseTimer = null
  }
}

const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

/** The drain's end in one line, for the update's log: what was parked, what the restart will cut, and why it went. */
export function outcomeWords(o: DrainOutcome): string {
  if (o.why === 'off') return 'no drain asked for (the window is 0)'
  if (o.why === 'now' && !o.parked.length && !o.cut.length && !o.jobs && !o.heldPast.length) return 'restart now, as he asked; nothing was running'
  const parts = [`${n(o.parked.length, 'thread', 'threads')} parked at a stopping point`]
  const now = o.why === 'now'
  if (o.cut.length) parts.push(`${n(o.cut.length, 'thread is', 'threads are')} still inside a command${now ? '' : ' after the window'} and will be cut`)
  if (o.jobs) parts.push(`${n(o.jobs, 'background command', 'background commands')} still running will end`)
  if (o.heldPast.length) parts.push(`${n(o.heldPast.length, 'step', 'steps')} still running${now ? '' : ' at the ceiling'} will be cut (${o.heldPast.map((h) => (h.of ? `${h.kind} of ${h.of}` : h.kind)).join(', ')})`)
  if (now) parts.unshift('restart now, as he asked')
  return parts.join('; ')
}

// ── an older updater: the drain from the deploy's log ──────────────────

/** How long a drain begun from the log stays closed with no restart and no end of the deploy. */
export const LOG_DRAIN_RELEASE_MS = 15 * 60_000

/**
 * The installed box-update changes only when he applies stage 85 as root, so a box may run an app that drains under
 * an updater that never asks. Then the app sees the restart coming in the deploy's own log: `TRIAL:` is the trial
 * boot of the new build, after which box-update snapshots the databases and restarts, a minute or two later. The
 * drain begins there. It cannot hold the restart, so what has not reached a stopping point by then is cut as before;
 * what has is parked. A deploy that ends with no restart (a failed trial, a refused version) releases it.
 *
 * One chunk is judged whole: the first read after a boot holds the entire log, trial and commit both, and begins
 * nothing.
 */
export class LogDrain {
  private begun = false

  constructor(
    private readonly drain: Pick<UpdateDrain, 'begin' | 'release'>,
    /** The installed updater asks by itself (hostJobs.ts `updaterDrains`): nothing is begun from the log. */
    private readonly updaterAsks: () => boolean,
    private readonly target: () => string | null = () => null
  ) {}

  heard(lines: readonly string[]): void {
    let at: 'trial' | 'past' | null = null
    for (const line of lines) {
      if (line.startsWith('TRIAL: ')) at = 'trial'
      else if (/^(COMMIT|ROLLBACK|ERROR)\b/.test(line) || line.startsWith('== box-update exited')) at = 'past'
    }
    if (at !== 'trial' || this.begun || this.updaterAsks()) return
    this.begun = true
    void this.drain.begin(this.target(), { releaseMs: LOG_DRAIN_RELEASE_MS })
  }

  /** The deploy the files show ended in this process: no restart came of it. */
  ended(): void {
    if (!this.begun) return
    this.begun = false
    void this.drain.release('the update ended without a restart')
  }
}

// ── the door: the updater's ask, as files ───────────────────────────────

/** The data folder of the box's service, as box-update names it: the one host an update of the box restarts. */
export const BOX_DATA_DIR = '/srv/agents/temp-code-data'

const realOf = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
/** Whether two paths name one folder, links followed (the data folder has a link at its old name). */
export const sameDir = (a: string, b: string): boolean => realOf(a) === realOf(b)

/**
 * The updater runs as root and the app does not, so the ask is a file, as the deploy's own request is
 * (hostJobs.ts): box-update writes `<dir>/drain` before the restart (its target, then the data folder of the service
 * it is about to restart) and waits; the app whose data folder that is answers in `drain.ack` at once (an older app
 * writes none, and the updater goes on after a few seconds), says where it stands in `drain.state` (the line, which
 * the updater copies into the deploy log) and writes `drain.done` when the restart may come. The updater taking
 * `drain` away before that takes the ask back. Any other Docket on the machine (a proof's instance, a thread's dev
 * build) reads the same folder and answers nothing: its data folder is another. An ask this user may not read is the
 * box's updater's, for the box's service: until 2026-12-24 box-update wrote it under its umask of 077, so the host saw
 * the file, could not open it and said nothing, and every update restarted it after ten seconds ("the running host did
 * not answer in 10s"). The installed box-update changes only as root, so the host answers such an ask as it stands. The
 * updater clears the files; the
 * app removes none. A `drain` file found at boot is the ask the restart answered: it is left alone until it changes.
 */
export class DrainDoor {
  private timer: ReturnType<typeof setInterval> | null = null
  /** The ask being served (its file's time), or the one found at boot. */
  private seen: number | null
  private serving = false

  constructor(
    private readonly dir: string,
    /** This host's data folder: only an ask that names it is this host's. */
    private readonly dataDir: string,
    private readonly drain: Pick<UpdateDrain, 'begin' | 'release' | 'active'>,
    private readonly opts: { pollMs?: number; log?: (line: string) => void; boxDataDir?: string } = {}
  ) {
    this.seen = this.askAt()
  }

  private askAt(): number | null {
    try {
      return statSync(join(this.dir, 'drain')).mtimeMs
    } catch {
      return null
    }
  }

  /** What the deploy trigger's folder says is being deployed (its `ref` file), for an ask that cannot be read. */
  private refAsked(): string | null {
    try {
      return readFileSync(join(this.dir, 'ref'), 'utf8').trim().slice(0, 120) || null
    } catch {
      return null
    }
  }

  private put(name: string, text: string): void {
    try {
      const tmp = join(this.dir, `.${name}.${process.pid}.tmp`)
      writeFileSync(tmp, `${text}\n`, { mode: 0o644 })
      renameSync(tmp, join(this.dir, name))
    } catch (err) {
      this.opts.log?.(`[drain] could not write ${name}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /** The host's line moved: the updater's log gets it. */
  state(line: string | null): void {
    if (this.serving && line) this.put('drain.state', line)
  }

  start(): void {
    if (this.timer || !existsSync(this.dir)) return
    this.timer = setInterval(() => this.poll(), this.opts.pollMs ?? 1000)
    this.timer.unref?.()
  }

  /** One look at the directory. */
  poll(): void {
    const at = this.askAt()
    if (at === null) {
      this.seen = null
      if (this.serving) {
        this.serving = false
        void this.drain.release('the updater took its request back')
      }
      return
    }
    if (at === this.seen) return
    this.seen = at
    let target: string | null = null
    let data = ''
    let limitS = Number.NaN
    try {
      const lines = readFileSync(join(this.dir, 'drain'), 'utf8').split('\n')
      target = lines[0]?.trim().slice(0, 120) || null
      data = lines[1]?.trim() ?? ''
      limitS = Number(lines[2]?.trim() || Number.NaN)
    } catch (err) {
      // Gone since it was seen: the next look says so.
      if ((err as NodeJS.ErrnoException).code !== 'EACCES') return
      // Root's, unreadable here: box-update names the box's own data folder in it, and no other.
      data = this.opts.boxDataDir ?? BOX_DATA_DIR
      target = this.refAsked()
      this.opts.log?.('[drain] the ask is there and may not be read (written under umask 077): taken as the box\'s own update')
    }
    // Another Docket's update (or an ask that names none): not this host's to answer.
    if (!data || !sameDir(data, this.dataDir)) return
    this.serving = true
    this.put('drain.ack', String(process.pid))
    void this.drain.begin(target, { limitS: Number.isFinite(limitS) ? limitS : null }).then((outcome) => {
      if (this.serving) this.put('drain.done', outcomeWords(outcome))
    })
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
