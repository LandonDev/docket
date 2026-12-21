import type { Failure } from '@shared/events'
import { decideResume, RESUME_NIGHT_MS, RESUME_STALE_MS, resumeReason, staleAt, stopWhyOf, triesCounted, underCap, type GiveUpWhy, type ResumeDecision, type StopView } from '@shared/limitResume'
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
 * resumed once it is a day old: no old thread wakes by surprise. The one
 * stop that waits longer is a limit that knows its reset (a weekly window
 * out until Monday): it waits to that reset and a night past it (`staleAt`).
 */

/** What the resumer asks of the registry. */
export interface ResumerHost {
  /** The thread as the rule reads it, without the ledger's parts; null when it is gone. */
  view(sessionId: string): Pick<StopView, 'failed' | 'atRest' | 'archived' | 'paused' | 'room' | 'fallback' | 'liftsAt' | 'blind' | 'resetsAt'> | null
  rootOf(sessionId: string): string
  /** The thread and every thread under it. */
  treeOf?(sessionId: string): string[]
  /** The thread and every thread above it, up to its root. */
  lineOf?(sessionId: string): string[]
  /** The failure's own line, for the nudge. */
  summaryOf(sessionId: string): string | null
  /** What the host did about the stop before the resume (a switch of account), for the nudge; null with nothing to say. */
  reasonOf?(sessionId: string): string | null
  /** Continue these stopped threads of one root, and no other; `fallback` are those that go on as Opus 5.6.
   *  Each thread has its own nudge's reason and its own count of the night (`made`, this resume included).
   *  `still` says whether a thread's stop is the very one this resume was claimed for: asked before each step that changes the thread.
   *  Answers the threads whose nudge went out; one that was stopped or switched off meanwhile keeps its stop. */
  resume(
    rootId: string,
    sessionIds: string[],
    reason: (sessionId: string) => string,
    made: (sessionId: string) => number,
    fallback: string[],
    still: (sessionId: string) => boolean
  ): Promise<string[]>
  /** Stamp the thread's failure with what the host owes it; null takes the stamp off. Answers whether the stamp moved. */
  mark(sessionId: string, resume: NonNullable<Failure['resume']> | null): boolean
  /** The host resumes it no more: the thread says why. */
  gaveUp(sessionId: string, why: GiveUpWhy, made: number, sent: number): void
  /** The parent's report of the thread's settle, held back while the host owed it a resume. */
  report(sessionId: string): void
  /** The host gave the thread up at the failure itself (its night already spent): whoever hears of it beyond the
   *  settle's own report (a far owner) is told, without a second report to a parent here. */
  ended?(sessionId: string): void
  /** The resumer let go of a stop: what was parked for the thread may go in. */
  released(sessionId: string): void
  /** The computer's switch. */
  enabled(): boolean
  /** A Fable stop of a thread that went back to Fable inside the night: its fall back to Opus 5.6 is no resume of the
   *  night (shared/fableReturn.ts), so the cap never refuses it. */
  free?(sessionId: string, failure?: Failure): boolean
}

export const RESUME_TICK_MS = 30_000
/** How many trees resume at once, and the pause between two of one worker's. */
export const RESUME_WIDTH = 3
export const RESUME_GAP_MS = 500

type LimitStore = Pick<Store, 'putLimitStop' | 'listLimitStops' | 'dropLimitStop' | 'addLimitResume' | 'countLimitResumes'> &
  Partial<Pick<Store, 'putLimitHeard' | 'limitHeardAt' | 'markLimitResumesSent' | 'countLimitResumesSent' | 'chargeLimitResume'>>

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

  /** These threads' stops as the table has them now: a move landed them here, or took them away. */
  reload(sessionIds: readonly string[]): void {
    const ids = new Set(sessionIds)
    for (const id of ids) this.stops.delete(id)
    for (const row of this.store.listLimitStops()) if (ids.has(row.sessionId)) this.stops.set(row.sessionId, row)
    this.kick()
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

  /** Host resumes the thread's tree has had tonight that count for this thread: since the night began, or since he
   *  last wrote to it or to a thread above it (`heard`), whichever is later. */
  made(sessionId: string): number {
    // His newest word to it or to a thread above it: a subagent started after he wrote to its parent shares that start.
    // A resume made in the very moment he spoke came before his word.
    const heard = Math.max(0, ...(this.host.lineOf?.(sessionId) ?? [sessionId]).map((id) => this.store.limitHeardAt?.(id) ?? 0))
    const since = Math.max(this.now() - RESUME_NIGHT_MS, heard ? heard + 1 : 0)
    // The tries of this thread: a sibling's do not spend its night.
    return this.store.countLimitResumes(this.host.rootOf(sessionId), since, sessionId)
  }

  /** The night's count as the rule reads it: none for a stop whose resume costs nothing (`free`). */
  private counted(sessionId: string): { made: number; sent: number } {
    return this.host.free?.(sessionId) ? { made: 0, sent: 0 } : { made: this.made(sessionId), sent: this.sent(sessionId) }
  }

  /** Of `made`, the tries whose nudge the harness took: "resumed" is said of these alone. */
  sent(sessionId: string): number {
    if (!this.store.countLimitResumesSent) return this.made(sessionId)
    const heard = Math.max(0, ...(this.host.lineOf?.(sessionId) ?? [sessionId]).map((id) => this.store.limitHeardAt?.(id) ?? 0))
    const since = Math.max(this.now() - RESUME_NIGHT_MS, heard ? heard + 1 : 0)
    return this.store.countLimitResumesSent(this.host.rootOf(sessionId), since, sessionId)
  }

  /** The thread's newest try went in: its harness took the nudge (marked as each send returns, a tree's others still going). */
  wentIn(rootId: string, sessionId: string): void {
    this.store.markLimitResumesSent?.(rootId, [sessionId])
  }

  /** The stamp of a stop the host gave up: why, what it tried, and how many went in. */
  private spent(sessionId: string, why: GiveUpWhy): NonNullable<Failure['resume']> {
    return { made: this.made(sessionId), state: 'spent', why, sent: this.sent(sessionId) }
  }

  /** The stamp of a stop the host owes a resume: its night's count, and when the host gives it up if nothing changes
   *  (a day after the stop, or a night past the reset its row shows). The strip says "resume then" by it. */
  owed(sessionId: string): NonNullable<Failure['resume']> {
    const row = this.stops.get(sessionId)
    const stamp = { made: this.made(sessionId), state: 'owed' as const }
    return row ? { ...stamp, until: staleAt({ why: row.why, stoppedAt: row.stoppedAt, resetsAt: this.host.view(sessionId)?.resetsAt }) } : stamp
  }

  private decide(row: LimitStopRow): ResumeDecision {
    const view = this.host.view(row.sessionId)
    if (!view) return { do: 'drop' }
    return decideResume(
      { ...view, why: row.why, stoppedAt: row.stoppedAt, ...(row.triedAt !== undefined ? { triedAt: row.triedAt } : {}), ...this.counted(row.sessionId), enabled: this.host.enabled() },
      this.now(),
      this.opts.waits?.()
    )
  }

  /** A failure landed on a thread (never a person's Stop): a stop when the
   *  host can resume it, and the end of an older stop when it cannot. Answers
   *  the stamp the failure's row carries, null when the host owes nothing. A
   *  cap already spent is said at once. */
  stopped(sessionId: string, failure: Failure, opts: { limitKnown?: boolean } = {}): NonNullable<Failure['resume']> | null {
    if (this.closed) return null
    const why = stopWhyOf(failure)
    // A limit the host cannot watch (a provider with no accounts on file) would wait for room it can never see.
    if (!why || (why !== 'cut' && opts.limitKnown === false)) {
      this.forget(sessionId)
      return null
    }
    const row: LimitStopRow = { sessionId, why, stoppedAt: this.now(), told: false }
    this.put(row)
    // The fallback has its own switch: a Fable thread may be owed a resume with this one off.
    if (!this.host.enabled() && !(why === 'limit' && this.host.view(sessionId)?.fallback)) return null
    const made = this.made(sessionId)
    // The failure's row is not written yet, so no reset is known: a day, until the first restamp reads the stop's own.
    if (this.host.free?.(sessionId, failure) || this.underCap(sessionId, why)) return { made, state: 'owed', until: row.stoppedAt + RESUME_STALE_MS }
    this.put({ ...row, told: true })
    const stamp = this.spent(sessionId, 'cap')
    // The notice is a row of its own, written once the failure's row has landed.
    setTimeout(() => {
      if (this.closed || !this.stops.get(sessionId)?.told) return
      this.host.gaveUp(sessionId, 'cap', made, stamp.sent ?? made)
      // The settle's own report goes to a parent here; one on another host hears the give-up as its own report, a
      // watching child's too (whose settle reports nothing).
      this.host.ended?.(sessionId)
    }, 0).unref?.()
    return stamp
  }

  /** Whether the night's cap leaves this thread one more try: a stop that waits for room counts the nudges that
   *  went in alone (shared/limitResume.ts `triesCounted`). */
  private underCap(sessionId: string, why: LimitStopRow['why'] | undefined = this.stops.get(sessionId)?.why): boolean {
    if (this.host.free?.(sessionId)) return true
    return underCap(why ? triesCounted(why, this.made(sessionId), this.sent(sessionId)) : this.made(sessionId))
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
   *  must not let a parked report wake it), and a restart knows it too. A pause marks it so (`pause`): his Resume of
   *  the tree gives it back (`unpaused`); a Stop after it makes it his for good. */
  halted(sessionIds: readonly string[], opts: { pause?: boolean } = {}): void {
    for (const id of sessionIds) {
      const row = this.stops.get(id)
      if (!row || (row.halted && (opts.pause || !row.paused))) continue
      // What the pause found, so his Resume puts back just that: given up already, owed (its report held back), or
      // owed nothing (its report already went).
      const found: NonNullable<LimitStopRow['paused']> = row.told ? 'told' : this.owes(id) ? 'owed' : 'off'
      const { paused: _paused, ...rest } = row
      this.put({ ...rest, halted: true, ...(opts.pause ? { paused: found } : {}) })
      this.host.mark(id, null)
    }
  }

  /** He resumed a tree he had paused: each of these threads still stopped on what the pause found is the host's
   *  again, judged as any stop; one the host will not resume (its switch is off, its night spent) tells its parent
   *  now, as the settle the pause held back. A thread his Stop halted stays his. */
  unpaused(sessionIds: readonly string[]): void {
    for (const id of sessionIds) {
      const row = this.stops.get(id)
      if (!row?.halted || !row.paused) continue
      const { halted: _halted, paused: found, ...rest } = row
      // Given up before the pause: it stays so, its stamp back, and nothing is told twice.
      if (found === 'told') {
        this.put({ ...rest, told: true })
        this.host.mark(id, { made: this.made(id), state: 'spent' })
        continue
      }
      const back: LimitStopRow = { ...rest, told: false }
      this.put(back)
      const decision = this.decide(back)
      if (decision.do === 'drop') {
        this.settle(back, decision)
        continue
      }
      if (this.owes(id)) {
        this.host.mark(id, this.owed(id))
        continue
      }
      // Owed nothing now (the switch is off) or past the cap: settled as the rule says, and the parent hears it.
      if (decision.do === 'give-up') this.settle(back, decision)
      else {
        // Its parent hears it only if the pause held its report back; one owed nothing before had its report already.
        if (found === 'owed') this.host.report(id)
        this.host.released(id)
      }
    }
    this.kick(0)
  }

  /** He wrote to this thread, or pressed Continue on it: its night's count starts over, for it and every thread
   *  under it, and a stop of theirs the host had given up on is owed again. A sibling keeps its own count. */
  heard(sessionId: string): void {
    const tree = this.host.treeOf?.(sessionId) ?? [sessionId]
    this.store.putLimitHeard?.(tree, this.now(), this.now() - RESUME_NIGHT_MS)
    for (const id of tree) {
      const row = this.stops.get(id)
      if (!row?.told || row.halted) continue
      this.put({ ...row, told: false })
      if (this.owes(id)) this.host.mark(id, this.owed(id))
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
        this.host.mark(row.sessionId, this.owed(row.sessionId))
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

  /** One more resume, counted against each of these threads (the root is claimed for the order alone), when the cap
   *  allows it for every one of them; none named counts against the whole tree. */
  /** `take`, and the try's time on each stop it charges, in one write. */
  private charge(rootId: string, rows: readonly LimitStopRow[]): boolean {
    const ids = rows.map((r) => r.sessionId)
    if (!rows.every((row) => this.underCap(row.sessionId, row.why))) return false
    if (this.store.chargeLimitResume) this.store.chargeLimitResume(rootId, this.now(), this.now() - RESUME_NIGHT_MS, rows)
    else {
      this.store.addLimitResume(rootId, this.now(), this.now() - RESUME_NIGHT_MS, ids)
      for (const row of rows) this.store.putLimitStop(row)
    }
    for (const row of rows) this.stops.set(row.sessionId, row)
    return true
  }

  take(rootId: string, sessionIds: readonly string[] = []): boolean {
    if (!(sessionIds.length ? sessionIds : [rootId]).every((id) => this.underCap(id))) return false
    this.store.addLimitResume(rootId, this.now(), this.now() - RESUME_NIGHT_MS, sessionIds)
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
    const stamp = this.spent(row.sessionId, decision.why)
    const made = stamp.made
    this.put({ ...row, told: true })
    this.host.mark(row.sessionId, stamp)
    this.host.gaveUp(row.sessionId, decision.why, made, stamp.sent ?? made)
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
    // The try is charged with its time on each stop, in one write: a restart before the try ends finds both, and
    // waits its clock from the try rather than from the stop.
    const at = this.now()
    const charged = due.map((d) => ({ ...d, row: { ...d.row, triedAt: at } }))
    const ids = charged.map((d) => d.row.sessionId)
    if (!charged.length || !this.charge(rootId, charged.map((d) => d.row))) return false
    this.inFlight.add(rootId)
    const fallback = charged.filter((d) => d.fallback).map((d) => d.row.sessionId)
    const byId = new Map(charged.map((d) => [d.row.sessionId, d]))
    // Each thread is told what stopped it: a sibling that only waited out a dropped turn never hears it moved to Opus.
    const reason = (id: string): string => {
      const d = byId.get(id)
      return this.host.reasonOf?.(id) ?? resumeReason(d?.fallback ? 'fallback' : (d?.row.why ?? 'limit'), this.host.summaryOf(id))
    }
    this.log(`resuming ${rootId} (${this.made(ids[0])} tonight) for ${charged.map((d) => `${d.row.sessionId} (${d.fallback ? 'fallback' : d.row.why})`).join(', ')}`)
    try {
      const claimed = new Map(charged.map((d) => [d.row.sessionId, d.row]))
      // Each thread whose nudge went in is marked so the moment it is taken: the notice row's count and any give-up
      // later say "resumed" of these alone.
      const nudged = await this.host.resume(rootId, ids, reason, (id) => this.made(id), fallback, (id) => !this.closed && this.stops.get(id) === claimed.get(id))
      this.store.markLimitResumesSent?.(rootId, nudged)
      // A continue that went out cleared the failure: that stop is over (one that failed again is a new row already).
      // A thread the resume passed by (stopped, or its switch turned off, meanwhile) keeps its row.
      for (const { row } of charged) {
        if (this.stops.get(row.sessionId) !== row) continue
        if (nudged.includes(row.sessionId)) this.forget(row.sessionId)
        // Counted and not sent, the stop unchanged (no new failure came): the next try waits its clock from now.
        else this.put({ ...row, triedAt: this.now() })
      }
      return nudged.length > 0
    } catch (err) {
      // The row stays: the next look tries again, later, until the cap.
      this.log(`resume of ${rootId} failed: ${err instanceof Error ? err.message : String(err)}`)
      // The stale limit stays on the first stop.
      for (const { row } of charged) if (this.stops.get(row.sessionId) === row) this.put({ ...row, triedAt: this.now() })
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
