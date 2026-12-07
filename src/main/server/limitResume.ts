import type { Failure } from '@shared/events'
import { decideResume, RESUME_NIGHT_MS, resumeReason, stopWhyOf, underCap, type ResumeDecision, type StopView } from '@shared/limitResume'
import type { LimitStopRow, Store } from './db'

/**
 * Threads keep themselves alive (docs/agents/provider-traffic.md "Threads
 * resume by themselves"). A thread whose turn ended on a usage limit, or was
 * cut by the provider, is recorded here as a stop the host owes a resume.
 * Every half minute, and at once when the accounts' room moves, each stop is
 * judged by the one rule (`decideResume`, src/shared/limitResume.ts): the
 * stopped threads of a tree continue with one short nudge when their model
 * has room again (a limit) or their clock has run (a cut), at most three
 * times a night per root tree; after that the thread waits for the person
 * and says why. Every host resume goes through `resumeTree`, which claims
 * the root, judges each stop again and counts the resume, so no path resumes
 * a tree twice at once or past the cap.
 *
 * Both tables are on disk (`limit_stops`, `limit_resumes`), so a restart
 * neither forgets a stopped thread nor hands a tree three fresh tries. A
 * stop is made only by a failure that lands while this host runs, and never
 * resumed once it is a day old: no old thread wakes by surprise.
 */

/** What the resumer asks of the registry. */
export interface ResumerHost {
  /** The thread as the rule reads it, without the ledger's parts; null when it is gone. */
  view(sessionId: string): Pick<StopView, 'failed' | 'atRest' | 'archived' | 'paused' | 'room' | 'fallback' | 'liftsAt'> | null
  rootOf(sessionId: string): string
  /** The failure's own line, for the nudge. */
  summaryOf(sessionId: string): string | null
  /** What the host did about the stop before the resume (a switch of account), for the nudge; null with nothing to say. */
  reasonOf?(sessionId: string): string | null
  /** Continue these stopped threads of one root, and no other; `fallback` are those that go on as Opus 5.5.
   *  `still` says whether a thread's stop is the very one this resume was claimed for: asked before each step that changes the thread.
   *  Answers the threads whose nudge went out; one that was stopped or switched off meanwhile keeps its stop. */
  resume(rootId: string, sessionIds: string[], reason: string, made: number, fallback: string[], still: (sessionId: string) => boolean): Promise<string[]>
  /** Stamp the thread's failure with what the host owes it; null takes the stamp off. Answers whether the stamp moved. */
  mark(sessionId: string, resume: NonNullable<Failure['resume']> | null): boolean
  /** The host resumes it no more: the thread says why. */
  gaveUp(sessionId: string, why: 'cap' | 'stale', made: number): void
  /** The parent's report of the thread's settle, held back while the host owed it a resume. */
  report(sessionId: string): void
  /** The resumer let go of a stop: what was parked for the thread may go in. */
  released(sessionId: string): void
  /** The computer's switch. */
  enabled(): boolean
}

export const RESUME_TICK_MS = 30_000
/** How many trees resume at once, and the pause between two of one worker's. */
export const RESUME_WIDTH = 3
export const RESUME_GAP_MS = 500

type LimitStore = Pick<Store, 'putLimitStop' | 'listLimitStops' | 'dropLimitStop' | 'addLimitResume' | 'countLimitResumes' | 'clearLimitResumes'>

export class LimitResumer {
  private readonly stops = new Map<string, LimitStopRow>()
  private timer: ReturnType<typeof setInterval> | null = null
  private soon: { timer: ReturnType<typeof setTimeout>; at: number } | null = null
  private running: Promise<void> | null = null
  private again = false
  private closed = false
  /** Held until the server says the boot resumer has claimed its threads: nothing looks before then. */
  private held = false
  /** Roots whose resume is out: booting a harness, sending the nudge. */
  private readonly inFlight = new Set<string>()

  constructor(
    private readonly store: LimitStore,
    private readonly host: ResumerHost,
    /** `waits`: the clock between resumes, in the rule's place (a proof's seam). */
    private readonly opts: { now?: () => number; gapMs?: number; waits?: () => readonly number[] | undefined; log?: (line: string) => void } = {}
  ) {
    for (const row of store.listLimitStops()) this.stops.set(row.sessionId, row)
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  private log(line: string): void {
    ;(this.opts.log ?? console.log)(`[limits] ${line}`)
  }

  /** The stops on file, oldest first. */
  list(): LimitStopRow[] {
    return [...this.stops.values()]
  }

  /** The server holds the resumer at boot: an accounts push that lands before the boot resumer has claimed its threads must not start a look. */
  hold(): void {
    this.held = true
  }

  start(everyMs = RESUME_TICK_MS): void {
    this.held = false
    if (this.timer || this.closed) return
    this.timer = setInterval(() => void this.tick(), everyMs)
    this.timer.unref?.()
  }

  close(): void {
    this.closed = true
    if (this.timer) clearInterval(this.timer)
    if (this.soon) clearTimeout(this.soon.timer)
    this.timer = this.soon = null
  }

  /** Host resumes the root's tree has had tonight. */
  made(rootId: string): number {
    return this.store.countLimitResumes(rootId, this.now() - RESUME_NIGHT_MS)
  }

  private decide(row: LimitStopRow): ResumeDecision {
    const view = this.host.view(row.sessionId)
    if (!view) return { do: 'drop' }
    return decideResume({ ...view, why: row.why, stoppedAt: row.stoppedAt, made: this.made(this.host.rootOf(row.sessionId)), enabled: this.host.enabled() }, this.now(), this.opts.waits?.())
  }

  /** A failure landed on a thread (never a person's Stop): a stop when the
   *  host can resume it, and the end of an older stop when it cannot. Answers
   *  the stamp the failure's row carries, null when the host owes nothing. A
   *  cap already spent is said at once. */
  stopped(sessionId: string, failure: Failure, opts: { limitKnown?: boolean } = {}): NonNullable<Failure['resume']> | null {
    if (this.closed) return null
    const why = stopWhyOf(failure)
    // A limit the host cannot watch (a provider with no accounts on file) would wait for room it can never see.
    if (!why || (why === 'limit' && opts.limitKnown === false)) {
      this.forget(sessionId)
      return null
    }
    const row: LimitStopRow = { sessionId, why, stoppedAt: this.now(), told: false }
    this.put(row)
    // The fallback has its own switch: a Fable thread may be owed a resume with this one off.
    if (!this.host.enabled() && !(why === 'limit' && this.host.view(sessionId)?.fallback)) return null
    const made = this.made(this.host.rootOf(sessionId))
    if (underCap(made)) return { made, state: 'owed' }
    this.put({ ...row, told: true })
    // The notice is a row of its own, written once the failure's row has landed.
    setTimeout(() => {
      if (!this.closed && this.stops.get(sessionId)?.told) this.host.gaveUp(sessionId, 'cap', made)
    }, 0).unref?.()
    return { made, state: 'spent' }
  }

  private put(row: LimitStopRow): void {
    this.stops.set(row.sessionId, row)
    this.store.putLimitStop(row)
  }

  /** The thread is no stop of ours any more. */
  forget(sessionId: string): void {
    if (!this.stops.delete(sessionId)) return
    this.store.dropLimitStop(sessionId)
  }

  /** The person stopped or paused these threads, or took them over: the host resumes them no more. The row stays,
   *  marked his, while the failure shows: what is parked for the thread keeps waiting for his own message (a Stop
   *  must not let a parked report wake it), and a restart knows it too. */
  halted(sessionIds: readonly string[]): void {
    for (const id of sessionIds) {
      const row = this.stops.get(id)
      if (!row || row.halted) continue
      this.put({ ...row, halted: true })
      this.host.mark(id, null)
    }
  }

  /** The person spoke to the tree or pressed Continue: tonight's count starts over. */
  heard(rootId: string): void {
    this.store.clearLimitResumes(rootId)
    for (const row of [...this.stops.values()]) {
      if (!row.told || row.halted || this.host.rootOf(row.sessionId) !== rootId) continue
      this.put({ ...row, told: false })
      if (this.owes(row.sessionId)) this.host.mark(row.sessionId, { made: 0, state: 'owed' })
    }
  }

  /** The computer's switch moved: each waiting stop's stamp follows, and a
   *  stop the host no longer owes lets go of what it held back (the parent's
   *  report, the parked wakes). */
  switched(): void {
    for (const row of [...this.stops.values()]) {
      if (row.told || row.halted) continue
      const decision = this.decide(row)
      if (decision.do === 'wait' || decision.do === 'resume') {
        this.host.mark(row.sessionId, { made: this.made(this.host.rootOf(row.sessionId)), state: 'owed' })
      } else if (decision.do === 'off' && this.host.mark(row.sessionId, null)) {
        // Owed until now: what the host held back for it goes out, once.
        this.host.report(row.sessionId)
        this.host.released(row.sessionId)
      }
    }
    this.kick(0)
  }

  /** Whether the host will still resume this thread by itself. */
  owes(sessionId: string): boolean {
    const row = this.stops.get(sessionId)
    if (!row || row.told || row.halted) return false
    const decision = this.decide(row)
    return decision.do === 'wait' || decision.do === 'resume'
  }

  /** Whether what is parked for the thread (reports, batch wakes) stays
   *  parked: the host owes it a resume, which carries them in its one send;
   *  one is out now; or its night is spent, or he stopped it, and it waits
   *  for the person, whose message carries them. */
  holds(sessionId: string): boolean {
    const row = this.stops.get(sessionId)
    if (!row) return false
    if (this.inFlight.has(this.host.rootOf(sessionId))) return true
    const decision = this.decide(row)
    // A stop about to be given up holds too: no report slips in before it is told.
    return decision.do !== 'drop' && (row.told || row.halted === true || decision.do !== 'off')
  }

  /** Whether a host resume of this root's tree is out now: a person's press on the same threads waits it out. */
  resuming(rootId: string): boolean {
    return this.inFlight.has(rootId)
  }

  /** The thread's stop on the books, by identity: a Stop, a pause or a takeover marks it his (a new row), and a newer failure replaces it. */
  rowOf(sessionId: string): LimitStopRow | undefined {
    return this.stops.get(sessionId)
  }

  /** One more resume of the tree, counted, when the cap allows it. */
  take(rootId: string): boolean {
    if (!underCap(this.made(rootId))) return false
    this.store.addLimitResume(rootId, this.now())
    return true
  }

  /** Look again shortly: the accounts' room moved, a turn settled. The earliest ask wins. */
  kick(delayMs = 250): void {
    if (this.closed || this.held) return
    const at = Date.now() + delayMs
    if (this.soon && this.soon.at <= at) return
    if (this.soon) clearTimeout(this.soon.timer)
    const timer = setTimeout(() => {
      this.soon = null
      void this.tick()
    }, delayMs)
    timer.unref?.()
    this.soon = { timer, at }
  }

  /** Drop or give up, as the rule decided. A dropped stop lets go of what
   *  was parked; one given up keeps it for the person's own message, and the
   *  parent hears the report the host had held back. */
  private settle(row: LimitStopRow, decision: Extract<ResumeDecision, { do: 'drop' | 'give-up' }>): void {
    if (decision.do === 'drop') {
      this.forget(row.sessionId)
      this.host.released(row.sessionId)
      return
    }
    const made = this.made(this.host.rootOf(row.sessionId))
    this.put({ ...row, told: true })
    this.host.mark(row.sessionId, { made, state: 'spent' })
    this.host.gaveUp(row.sessionId, decision.why, made)
    this.host.report(row.sessionId)
    this.log(`${row.sessionId}: not resumed (${decision.why}, ${made} tonight); waiting for the person`)
  }

  /** The one way a host resume goes out. The root is claimed while it runs,
   *  each stop is judged again at the last moment (a Stop, a pause or another
   *  resume may have come between the look and now), and the resume is
   *  counted before anything boots. */
  private async resumeTree(rootId: string, rows: LimitStopRow[]): Promise<boolean> {
    if (this.closed || this.inFlight.has(rootId)) return false
    const due = rows.flatMap((row) => {
      if (this.stops.get(row.sessionId) !== row || row.told || row.halted) return []
      const decision = this.decide(row)
      return decision.do === 'resume' ? [{ row, fallback: decision.fallback }] : []
    })
    if (!due.length || !this.take(rootId)) return false
    this.inFlight.add(rootId)
    const made = this.made(rootId)
    const ids = due.map((d) => d.row.sessionId)
    const fallback = due.filter((d) => d.fallback).map((d) => d.row.sessionId)
    const first = due[0]
    const reason =
      this.host.reasonOf?.(first.row.sessionId) ??
      resumeReason(first.fallback ? 'fallback' : due.some((d) => d.row.why === 'limit') ? 'limit' : 'cut', this.host.summaryOf(first.row.sessionId))
    this.log(`resuming ${rootId} (${first.fallback ? 'fallback' : first.row.why}, ${made} tonight) for ${ids.join(', ')}`)
    try {
      const claimed = new Map(due.map((d) => [d.row.sessionId, d.row]))
      const nudged = await this.host.resume(rootId, ids, reason, made, fallback, (id) => !this.closed && this.stops.get(id) === claimed.get(id))
      // A continue that went out cleared the failure: that stop is over (one that failed again is a new row already).
      // A thread the resume passed by (stopped, or its switch turned off, meanwhile) keeps its row.
      for (const { row } of due) if (nudged.includes(row.sessionId) && this.stops.get(row.sessionId) === row) this.forget(row.sessionId)
      return nudged.length > 0
    } catch (err) {
      // The row stays: the next look tries again, later, until the cap.
      this.log(`resume of ${rootId} failed: ${err instanceof Error ? err.message : String(err)}`)
      for (const { row } of due) if (this.stops.get(row.sessionId) === row) this.put({ ...row, stoppedAt: this.now() })
      return false
    } finally {
      this.inFlight.delete(rootId)
    }
  }

  /** One look at every stop. Trees whose time has come resume a few at a time, so a reset never starts fifty threads in one instant. */
  tick(): Promise<void> {
    if (this.closed || this.held) return Promise.resolve()
    if (this.running) {
      this.again = true
      return this.running
    }
    this.running = this.pass().finally(() => {
      this.running = null
      if (this.again) {
        this.again = false
        this.kick(0)
      }
    })
    return this.running
  }

  private async pass(): Promise<void> {
    const due = new Map<string, LimitStopRow[]>()
    let next: number | null = null
    for (const row of [...this.stops.values()]) {
      const decision = this.decide(row)
      if (row.told || row.halted) {
        // Said already, or his: the row keeps the thread's stamp and its parked wakes until it moves.
        if (decision.do === 'drop') this.settle(row, decision)
      } else if (decision.do === 'wait') {
        if (decision.until !== null && (next === null || decision.until < next)) next = decision.until
      } else if (decision.do === 'resume') {
        const rootId = this.host.rootOf(row.sessionId)
        due.set(rootId, [...(due.get(rootId) ?? []), row])
      } else if (decision.do !== 'off') this.settle(row, decision)
    }
    // A clock that runs out before the next tick gets its own look.
    if (next !== null && next - this.now() < RESUME_TICK_MS) this.kick(Math.max(0, next - this.now()) + 50)
    const queue = [...due]
    const gap = this.opts.gapMs ?? RESUME_GAP_MS
    const worker = async (): Promise<void> => {
      for (let item = queue.shift(); item && !this.closed; item = queue.shift()) {
        await this.resumeTree(item[0], item[1])
        if (queue.length && gap > 0) await new Promise<void>((resolve) => setTimeout(resolve, gap))
      }
    }
    await Promise.all(Array.from({ length: Math.min(RESUME_WIDTH, queue.length) }, worker))
  }
}
