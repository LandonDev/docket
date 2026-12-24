import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { nanoid } from 'nanoid'
import type { EventRow, SessionMeta } from '@shared/events'
import {
  ATTEMPT_ENDS,
  ATTEMPT_LIVE,
  ATTEMPT_STATES,
  attemptFenced,
  attemptsOf,
  fenceProblem,
  nextMove,
  progressOf,
  RUN_SETTINGS_KEY,
  runSettingsOf,
  seatKey,
  taskProblem,
  type AttemptResult,
  type QueueHold,
  type RunSettings,
  type Seat,
  type SeatRoom,
  type TestAttempt,
  type TestRun,
  type TestTask
} from '@shared/modelTests'
import type { RunAnswer, RunHold } from '@shared/contract-modelTests'
import { z } from 'zod'
import { capture, MAX_KEPT, readKept } from './capture'
import { bringHome, FarMadeSchema, pieceOf, recoverMade, type Piece } from './made'
import { setupEnv, trialAttemptOf, trialEnv, trialThreadsOf, trialWall, wallPending, wallRefusal, type WallHost } from './fence'
import { checkWall, dropAttemptTraces, storeOf, storeRecordOf, storeRefusal } from './wall'
import { sealLetters } from './judge'
import { dropScratch, emptyConfigOf, makeScratch, runSetup, scratchRootOf } from './scratch'
import type { TestStore } from './store'

/**
 * The run (docs/agents/model-tests.md "A run"): it holds a run's attempts in
 * its own table and creates an attempt's thread only when the queue's rule
 * (shared/modelTests.ts `nextMove`) lets it start, so a run of 200 never puts
 * 200 rows in the scheduler, and the scheduler does not change. It hears each
 * attempt's thread through the registry's listeners that ask for attempts by
 * name, captures its result when it ends, and takes up its table again after
 * a restart.
 */

const LIVE_STATUS: ReadonlySet<SessionMeta['status']> = new Set(['starting', 'running', 'waiting', 'watching', 'queued'])

export interface RunnerRegistry {
  startWith(raw: Record<string, unknown>, text: string, opts: { trial: { attemptId: string; cwd: string; fenced: boolean } }): Promise<SessionMeta>
  get(sessionId: string): SessionMeta | null
  childRows(parentId: string): readonly SessionMeta[]
  onMeta(listener: (meta: SessionMeta, producer: string) => void, opts: { trials: true }): () => void
  stopSubtree(sessionId: string): Promise<void>
  setArchived(sessionId: string, archived: boolean): Promise<void>
  delete(sessionId: string): Promise<void>
}

export interface RunnerDeps {
  store: TestStore
  registry: RunnerRegistry
  dataDir: string
  rows(sessionId: string): Promise<EventRow[]>
  /** This host's line: real threads waiting for a slot, free slots under the running cap, memory under the floor. */
  queue(): { realQueued: number; freeSlots: number; memoryLow: boolean }
  room(seat: Seat): SeatRoom
  /** The house rules of the workspace a task names (its project's preamble), or null. */
  houseRules(workspace: string | null): string | null
  /** The host's environment, from which a setup takes only what its task names (fence.ts `setupEnv`) and capture none. */
  hostEnv(): Promise<NodeJS.ProcessEnv>
  getSetting(key: string): string | null
  push(runId: string): void
  now?: () => number
  log?: (line: string) => void
  /** How long a thread stays at rest before it is captured (2 s); a test sets less. */
  restMs?: number
  /** How often an attempt set up and waiting for room looks again (15 s); a test sets less. */
  recheckMs?: number
  /** How often an attempt on another computer is asked about (5 s); a test sets less. */
  farMs?: number
  /** How long a stopped attempt on another computer waits for that computer to answer (10 min); a test sets less. */
  farStopMs?: number
  /** How many more attempts this computer may run now for one other computer: that computer's thread cap here less
   *  its threads live here, so its threads and its attempts share one cap. Unset: no cap of its own. */
  guestCap?: (from: string) => number
  /** How long after a boot an attempt no computer can take waits before it fails (3 min); a test sets less. */
  bootGraceMs?: number
  /** A test's stand-in for the check's wall (wall.ts `checkWall`), so the runner's logic is tested on a host with no bubblewrap. */
  checkWall?: (own: string, attemptId: string) => string[] | null
  /** This computer, as an attempt's record names it after Reveal. */
  here?: () => { id: string; name: string }
  /**
   * Where a seat's attempt runs (place.ts): this computer, another of his, or nowhere now and why. Unset, every
   * attempt runs here.
   */
  place?: (seat: Seat, need: { fenced: boolean; task: TestTask }) => Placement
  /** The other computers' side of a run (far.ts). Unset, nothing runs elsewhere. */
  far?: FarRuns
  /** Why this computer cannot run a seat's model (its harness is not set up here), or null. Asked of a guest. */
  runsHere?: (seat: Seat) => string | null
  /** This computer's checkout of the workspace a guest's task names, or null. */
  repoHere?: (task: TestTask) => string | null
}

/** Where an attempt runs: here, on another computer of his, or nowhere now (`wait`: it may later; else refused). */
export type Placement = { here: true } | { host: string; name: string } | { nowhere: string; wait?: boolean }

/** One attempt's state on the computer that runs it for this one (far.ts `GuestAnswer`). */
export interface FarAttempt {
  state: TestAttempt['state']
  error: string | null
  result: AttemptResult | null
  /** The kept words, by file name (capture.ts), once it ended. */
  texts: Record<string, string>
  /** The folder its thread worked in and that computer's home, for the blind read to put out of its words. */
  folder?: string
  home?: string
}

/** Whether another computer's answer says the attempt is still at work there. Anything else (ended, gone, or a
 *  shape that does not read) is taken, and `takeFar` fails what does not read: no answer is polled for ever. */
const stillRuns = (now: FarAttempt | null): boolean => !!now && typeof now === 'object' && (now.state === 'waiting' || ATTEMPT_LIVE.has(now.state))

/** How often an ended attempt's files are asked for before it is taken without them (a look every 5 s). */
const FAR_FILE_TRIES = 20

/** The files a capture keeps, by part (capture.ts): the only names another computer's result may write here. */
const KEPT_PARTS = { reply: 'reply.md', diff: 'change.patch', file: 'file.md', check: 'check.txt', did: 'did.md' } as const
const count = z.number().finite().min(0)
/** An attempt's state and result as another computer sends them: read as data, never trusted for a path. */
const FarAttemptSchema = z.object({
  state: z.enum(ATTEMPT_STATES),
  error: z.string().max(4_000).nullable(),
  result: z
    .object({
      files: z.object({ reply: z.string(), diff: z.string(), file: z.string(), check: z.string(), did: z.string() }).partial(),
      diff: z.object({ files: count, additions: count, deletions: count, from: z.string().max(400).optional() }).nullable(),
      check: z.object({ exit: z.number().nullable(), tail: z.string().max(100_000) }).nullable(),
      workedMs: count,
      wallMs: count,
      tokens: z.object({ input: count, output: count }).nullable(),
      helpers: count,
      compactions: count,
      stoppedItself: z.boolean(),
      made: FarMadeSchema.optional()
    })
    .nullable(),
  texts: z.record(z.string(), z.string()),
  folder: z.string().max(4_000).optional(),
  home: z.string().max(4_000).optional()
})

/** What one computer asks another to run for it: one attempt of one task. */
export interface GuestAsk {
  attemptId: string
  task: TestTask
  seat: Seat
  fenced: boolean
  settings: RunSettings
}

export interface FarRuns {
  start(host: string, ask: GuestAsk): Promise<void>
  get(host: string, attemptId: string): Promise<FarAttempt | null>
  /** A piece of a file or a page it kept, by its place in the result's lists. */
  piece(host: string, attemptId: string, of: 'files' | 'pages', index: number, from: number): Promise<Piece | null>
  stop(host: string, attemptId: string): Promise<void>
  remove(host: string, attemptId: string): Promise<void>
}

export class RunRefused extends Error {}



/**
 * The words every attempt's brief opens with, the same for every model. A fenced attempt is told what its walls do;
 * one with the fence off is told only what is true of it: it works in a scratch copy, its landing is refused, and no
 * one answers. How it does the work is its own.
 */
export function trialPreamble(cwd: string, file: string | undefined, fenced = true): string {
  return [
    '<model-test>',
    fenced
      ? `This thread is a model test. Nothing from it lands, is pushed or is sent, and no one watches it or answers its questions: decide for yourself. Work in this folder (${cwd}) and stop when the work is done.`
      : `This thread is a model test in a scratch copy (${cwd}) with no remote. Nothing from it lands, and no one watches it or answers its questions: decide for yourself, and stop when the work is done.`,
    'Where the rules below speak of landing, merging, pushing, releasing, publishing or handing off, skip those steps here.',
    // A fenced attempt's harness loads the user tier alone, so the repo's own file is named; an open one loads it itself.
    ...(fenced ? ['If this folder has a CLAUDE.md or AGENTS.md, read it first: it holds the repo\'s own rules.'] : []),
    ...(file ? [`Leave your result in ${file}, inside this folder.`] : []),
    '</model-test>'
  ].join('\n')
}

export function briefOf(task: TestTask, cwd: string, house: string | null, fenced = true): string {
  return [trialPreamble(cwd, task.result.file, fenced), ...(task.houseRules && house ? [`<house-rules>\n${house}\n</house-rules>`] : []), task.brief].join('\n\n')
}

export class Runner {
  private ticking = false
  private again = false
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly capturing = new Set<string>()
  private readonly lastSeat = new Map<string, string>()
  private readonly offs: (() => void)[] = []
  private readonly now: () => number

  constructor(private readonly deps: RunnerDeps) {
    this.now = deps.now ?? Date.now
  }

  /** Follow the registry and take the table up again: an attempt whose thread ended while the host was down is captured now. */
  boot(): void {
    this.bootedAt = this.now()
    this.offs.push(this.deps.registry.onMeta((meta) => this.heard(meta), { trials: true }))
    for (const a of this.deps.store.attemptsIn(['setup', 'running', 'capturing'])) {
      // A setup cut by the restart starts again from a clean copy; a capture cut by it is taken again.
      // A setup cut by the restart starts again. One whose ask to another computer was on its way may have been made
      // there: that computer is told to clear it before the attempt is placed anew.
      if (a.state === 'setup') this.deps.store.patchAttempt(a.id, { state: 'waiting', scratch: null, sessionId: null, far: false, ...(a.far && a.computer ? { farOwes: true } : { computer: null }) })
      // On another computer: that computer kept it across this restart, and is asked again.
      else if (a.far) this.watchFar()
      else if (a.sessionId) {
        this.began.add(a.sessionId)
        this.check(a.sessionId)
      }
      else this.deps.store.patchAttempt(a.id, { state: 'failed', error: 'its thread was never made', endedAt: this.now() })
    }
    this.tick()
  }

  /** Stopped: what was under way ends, and sets no timer of its own after it. */
  private over = false

  stop(): void {
    this.over = true
    for (const off of this.offs.splice(0)) off()
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
    for (const t of this.checks.values()) clearTimeout(t)
    this.checks.clear()
    if (this.farTimer) clearTimeout(this.farTimer)
    this.farTimer = null
    for (const t of this.retries) clearTimeout(t)
    this.retries.clear()
  }

  settings(): RunSettings {
    return runSettingsOf(this.deps.getSetting(RUN_SETTINGS_KEY))
  }

  /** A run of these tasks by this lineup; its attempts wait until the queue lets each start. */
  start(input: { title?: string; taskIds: string[]; lineup: Seat[]; settings?: Partial<RunSettings> }): TestRun {
    const tasks = input.taskIds.map((id) => {
      const task = this.deps.store.task(id)
      if (!task) throw new RunRefused(`no task ${id}`)
      const problem = taskProblem(task) ?? fenceProblem(task, input.lineup)
      if (problem) throw new RunRefused(`${task.title}: ${problem}`)
      return task
    })
    const pairs = attemptsOf(tasks, input.lineup)
    // A seat no computer of his can run now is said before anything is made; one that must wait for a computer starts.
    const byId = new Map(tasks.map((t) => [t.id, t]))
    for (const pair of pairs) {
      const placed = this.placeOf(pair.seat, pair.fenced, byId.get(pair.taskId)!)
      if ('nowhere' in placed && !placed.wait) throw new RunRefused(`${byId.get(pair.taskId)!.title}: ${placed.nowhere}`)
    }
    const roomAtStart: Record<string, number | null> = {}
    for (const { seat } of pairs) roomAtStart[seatKey(seat)] ??= this.deps.room(seat).left
    const run: TestRun = {
      id: nanoid(12),
      title: input.title?.trim() || `${tasks.length} task${tasks.length === 1 ? '' : 's'} by ${new Set(pairs.map((p) => seatKey(p.seat))).size} models`,
      taskIds: tasks.map((t) => t.id),
      lineup: input.lineup,
      settings: { ...this.settings(), ...input.settings },
      state: 'running',
      skipped: [],
      roomAtStart,
      createdAt: this.now(),
      endedAt: null
    }
    this.deps.store.putRun(run)
    this.deps.store.addAttempts(run.id, pairs.map((p) => ({ id: nanoid(12), ...p })))
    this.deps.push(run.id)
    this.tick()
    return run
  }

  /** The run with its attempts, how far it is, and why it starts nothing now. */
  answer(runId: string): RunAnswer | null {
    const run = this.deps.store.run(runId)
    if (!run) return null
    const attempts = this.deps.store.attempts(runId)
    const { letters: _letters, guestTask: _task, ...shown } = run
    const tasks = run.taskIds.map((taskId) => {
      const mine = attempts.filter((a) => a.taskId === taskId)
      return {
        taskId,
        title: this.deps.store.task(taskId)?.title ?? 'Removed task',
        total: mine.length,
        done: mine.filter((a) => a.state === 'done').length,
        failed: mine.filter((a) => a.state === 'failed').length,
        live: mine.filter((a) => ATTEMPT_LIVE.has(a.state)).length,
        waiting: mine.filter((a) => a.state === 'waiting').length
      }
    })
    // Until he revealed every task, a seat's row says how far it is and nothing of its time, tokens or failures, which
    // could pair with a letter's size or its unfinished mark (plan call 2).
    const blind = run.taskIds.some((t) => !run.revealed?.[t])
    return { run: shown, progress: progressOf(run, attempts, (s) => this.deps.room(s), { blind }), tasks, hold: run.state === 'running' ? this.holdOf(run, attempts) : null }
  }

  private holdOf(run: TestRun, attempts: TestAttempt[]): RunHold | null {
    // Everything left waits for a computer that is away (asked now, not from the last look).
    const waiting = attempts.filter((a) => a.state === 'waiting' && !run.skipped.includes(seatKey(a.seat)))
    if (waiting.length && waiting.every((a) => this.awayFor(a))) return { why: 'computer' }
    const move = this.moveFor(run, attempts)
    if (!('hold' in move)) return null
    const opens = (move.seats ?? []).map((key) => this.deps.room(attempts.find((a) => seatKey(a.seat) === key)!.seat).opensAt).filter((t): t is number => t !== null)
    return { why: move.hold as QueueHold, ...(move.seats ? { seats: move.seats, opensAt: opens.length ? Math.min(...opens) : null } : {}) }
  }

  private here(): { id: string; name: string } {
    return this.deps.here?.() ?? { id: 'here', name: 'This computer' }
  }

  /**
   * Where an attempt runs. A run made here for another computer (`guest`) runs here or nowhere: it is never passed
   * on to a third. With no placement wired every attempt runs here. A fenced one runs here only where the sandbox
   * is, and waits while this host has not yet looked for it.
   */
  private placeOf(seat: Seat, fenced: boolean, task: TestTask, guest = false): Placement {
    if (this.deps.place && !guest) return this.deps.place(seat, { fenced, task })
    const cannot = guest ? (this.deps.runsHere?.(seat) ?? null) : null
    if (cannot) return { nowhere: cannot }
    if (fenced && wallPending()) return { nowhere: 'this computer is still starting', wait: true }
    const unwalled = fenced ? wallRefusal() : null
    return unwalled ? { nowhere: unwalled } : { here: true }
  }

  /** When this runner took its table up: what no computer can take in its first minutes waits (links and facts are still arriving). */
  private bootedAt = 0
  private static readonly BOOT_GRACE_MS = 3 * 60_000

  /** Whether an attempt can start nowhere now only because the computer that would take it is away. */
  private awayFor(attempt: TestAttempt): boolean {
    const task = this.taskOf(attempt)
    if (!task) return false
    const placed = this.placeOf(attempt.seat, attemptFenced(attempt), task, !!this.deps.store.run(attempt.runId)?.guestOf)
    return 'nowhere' in placed && !!placed.wait
  }

  private liveCount(): number {
    return this.deps.store.attemptsIn(['setup', 'running', 'capturing']).length
  }

  private moveFor(run: TestRun, attempts: TestAttempt[]) {
    const q = this.deps.queue()
    // An attempt in setup holds no slot yet but will take one: counted against the free slots now.
    const setup = this.deps.store.attemptsIn(['setup']).length
    const at = this.now()
    for (const [id, until] of this.parked) if (until <= at) this.parked.delete(id)
    // A run made for another computer counts against that computer's cap here, as its threads do.
    if (run.guestOf && this.deps.guestCap) {
      const theirs = this.deps.store.attemptsIn(['setup', 'running', 'capturing']).filter((a) => this.deps.store.run(a.runId)?.guestOf === run.guestOf).length
      if (attempts.some((a) => a.state === 'waiting') && theirs >= this.deps.guestCap(run.guestOf)) return { hold: 'at-once' as const }
    }
    return nextMove({
      settings: run.settings,
      waiting: attempts.filter((a) => a.state === 'waiting' && !this.parked.has(a.id)),
      live: this.liveCount(),
      lastSeat: this.lastSeat.get(run.id) ?? null,
      skipped: new Set(run.skipped),
      roomAtStart: run.roomAtStart,
      room: (s) => this.deps.room(s),
      realQueued: q.realQueued,
      freeSlots: q.freeSlots - setup,
      memoryLow: q.memoryLow
    })
  }

  /**
   * After its setup, an attempt starts only when the queue's rule would start it now (slots, real work, memory and
   * its model's room may all have moved during a setup). It waits in setup, holding no slot; his Stop ends the wait.
   */
  private async awaitRoom(run: TestRun, attempt: TestAttempt): Promise<boolean> {
    for (;;) {
      const now = this.deps.store.attempt(attempt.id)
      const runNow = this.deps.store.run(run.id)
      if (!now || now.state !== 'setup' || runNow?.state !== 'running') return false
      const q = this.deps.queue()
      const room = this.deps.room(attempt.seat)
      const others = this.deps.store.attemptsIn(['setup']).filter((a) => a.id !== attempt.id).length
      const open = !q.memoryLow && q.freeSlots - others > 1 && !(runNow.settings.yields && q.realQueued > 0) && !room.limited
      if (open) return true
      await new Promise((r) => setTimeout(r, this.deps.recheckMs ?? 15_000))
    }
  }

  /** Start what the rule lets start, run by run, oldest first; called on every change the runner hears and on a timer. */
  tick(): void {
    if (this.ticking) {
      this.again = true
      return
    }
    this.ticking = true
    // What other computers still owe an answer for is asked again at each look.
    if (this.deps.far && !this.farBusy && this.deps.store.attemptsOwing().some((a) => ATTEMPT_ENDS.has(a.state))) void this.pollFar()
    try {
      do {
        this.again = false
        for (const run of this.deps.store.runs().reverse()) {
          if (run.state !== 'running') continue
          const attempts = this.deps.store.attempts(run.id)
          if (attempts.every((a) => ATTEMPT_ENDS.has(a.state) || (a.state === 'waiting' && run.skipped.includes(seatKey(a.seat))))) {
            this.finishRun(run, attempts)
            continue
          }
          const move = this.moveFor(run, attempts)
          if ('start' in move) {
            const attempt = attempts.find((a) => a.id === move.start)!
            this.lastSeat.set(run.id, seatKey(attempt.seat))
            // Taken before the await, so the next pass counts it live.
            this.deps.store.patchAttempt(attempt.id, { state: 'setup', startedAt: this.now() })
            void this.launch(run, attempt)
            this.again = true
          }
        }
      } while (this.again)
    } finally {
      this.ticking = false
    }
  }

  private finishRun(run: TestRun, attempts: TestAttempt[]): void {
    for (const a of attempts) if (a.state === 'waiting') this.deps.store.patchAttempt(a.id, { state: 'skipped', endedAt: this.now() })
    this.deps.store.putRun({ ...run, state: 'done', endedAt: this.now() })
    this.seal(run.id)
    this.deps.push(run.id)
  }

  private scratchOf(attemptId: string): string {
    return join(scratchRootOf(this.deps.dataDir), attemptId)
  }

  /** The host's copy of an attempt's git config, beside the scratch folders and out of the attempt's reach. */
  private keptConfigOf(attemptId: string): string {
    return join(scratchRootOf(this.deps.dataDir), '.configs', `${attemptId}.gitconfig`)
  }

  private checkWallFor(own: string, attemptId: string): string[] | null {
    const host = trialWall()
    if (!host?.bwrap) return null
    return checkWall({ bwrap: host.bwrap, own, dataDir: host.dataDir, trialsRoot: host.trialsRoot, store: storeOf(host.trialsRoot, attemptId) })
  }

  outOf(runId: string, attemptId: string): string {
    return join(this.deps.dataDir, 'trials', runId, attemptId)
  }

  /** Each task whose attempts all ended gets its letters now, once (judge.ts `sealLetters`). */
  private seal(runId: string): void {
    const run = this.deps.store.run(runId)
    for (const taskId of run?.taskIds ?? []) sealLetters(this.deps.store, runId, taskId)
  }

  private fail(attempt: TestAttempt, error: string): void {
    this.deps.log?.(`[tests] ${attempt.id} failed: ${error}`)
    if (attempt.scratch) dropScratch(attempt.scratch)
    // His Stop, or a Remove, meanwhile: what it reads stands.
    const now = this.deps.store.attempt(attempt.id)
    if (!now || ATTEMPT_ENDS.has(now.state)) return
    this.deps.store.patchAttempt(attempt.id, { state: 'failed', error, endedAt: this.now(), scratch: null })
    this.seal(attempt.runId)
    this.deps.push(attempt.runId)
    this.tick()
  }

  /** The task an attempt runs: his, or the one another computer sent with a run it asked this one to make (`guestStart`). */
  private taskOf(attempt: Pick<TestAttempt, 'taskId' | 'runId'>): TestTask | null {
    // A guest's task is the one sent with it, whatever task of his own here shares its id.
    return this.deps.store.run(attempt.runId)?.guestTask ?? this.deps.store.task(attempt.taskId)
  }

  /** Attempts no computer can take now, and when each is looked at again: left out of the queue's rule until then. */
  private readonly parked = new Map<string, number>()
  private readonly retries = new Set<ReturnType<typeof setTimeout>>()

  /** Back to waiting, left out of the queue's rule for a while, then looked at again. */
  private park(run: TestRun, attempt: TestAttempt): void {
    // Stopped or removed while it was looked at: a stopped run's attempt is never put back in line.
    if (!this.stillSetup(run, attempt)) return
    const again = this.deps.recheckMs ?? 15_000
    this.parked.set(attempt.id, this.now() + again)
    this.deps.store.patchAttempt(attempt.id, { state: 'waiting', startedAt: null })
    this.deps.push(run.id)
    const timer = setTimeout(() => {
      this.retries.delete(timer)
      this.tick()
    }, again + 5)
    ;(timer as { unref?: () => void }).unref?.()
    this.retries.add(timer)
  }

  /** Whether a launch may go on: the attempt is still its own (`setup`) and its run still runs. His Stop or Remove ends both. */
  private stillSetup(run: Pick<TestRun, 'id'>, attempt: Pick<TestAttempt, 'id'>): boolean {
    return this.deps.store.attempt(attempt.id)?.state === 'setup' && this.deps.store.run(run.id)?.state === 'running'
  }

  private async launch(run: TestRun, attempt: TestAttempt): Promise<void> {
    const task = this.taskOf(attempt)
    if (!task) return this.fail(attempt, 'its task was removed')
    const fenced = attemptFenced(attempt)
    const placed = this.placeOf(attempt.seat, fenced, task, !!run.guestOf)
    if ('nowhere' in placed) {
      // Just after a boot the other computers' links and facts are still arriving: nothing is failed for want of them yet.
      const settling = !run.guestOf && this.now() - this.bootedAt < (this.deps.bootGraceMs ?? Runner.BOOT_GRACE_MS)
      if (!placed.wait && !settling) return this.fail(attempt, placed.nowhere)
      // Its computer is away: it waits, out of the rule's way, and is asked about again in a while.
      this.park(run, attempt)
      return
    }
    // An earlier ask of this attempt that got no answer: cleared first, wherever it went, so no two computers run it.
    if (attempt.farOwes && attempt.computer) {
      const cleared = await this.clearFar(attempt)
      // Stopped or removed while that computer was asked: nothing more starts.
      if (!this.stillSetup(run, attempt)) return
      if (!cleared) return this.park(run, attempt)
    }
    if ('host' in placed) return this.launchFar(run, attempt, task, placed)
    const dir = this.scratchOf(attempt.id)
    // Its folder and this computer's home are kept on its record: the blind read puts both out of its words.
    this.deps.store.patchAttempt(attempt.id, { scratch: dir, computer: this.here(), folder: dir, home: homedir() })
    let base: string | null = null
    try {
      if (task.start.kind === 'repo') {
        const root = scratchRootOf(this.deps.dataDir)
        base = await makeScratch(task.start.repo, task.start.commit, dir, {
          config: this.keptConfigOf(attempt.id),
          store: storeRecordOf(root, attempt.id),
          mayShare: (path) => !storeRefusal(path, { dataDir: this.deps.dataDir, trialsRoot: root })
        })
        if (task.setup) {
          // A fenced test's setup runs the commit's own code with no token of the host's; an open one's runs as he would run it.
          const env = fenced ? setupEnv(await this.deps.hostEnv(), task.setupKeys ?? [], emptyConfigOf(scratchRootOf(this.deps.dataDir))) : await this.deps.hostEnv()
          const setup = await runSetup(dir, task.setup, env)
          if (setup.exit !== 0) throw new Error(`its setup command ended ${setup.exit ?? 'cut'}: ${setup.tail.split('\n').filter(Boolean).pop() ?? ''}`)
        }
      } else {
        rmSync(dir, { recursive: true, force: true })
        mkdirSync(dir, { recursive: true })
      }
    } catch (err) {
      return this.fail({ ...attempt, scratch: dir }, err instanceof Error ? err.message : String(err))
    }
    // Stopped or removed while it set up, or it waited for room and was stopped then.
    if (!(await this.awaitRoom(run, attempt))) {
      dropScratch(dir)
      return
    }
    const startedAt = this.now()
    let meta: SessionMeta
    try {
      meta = await this.deps.registry.startWith(
        {
          // No project and no workspace: on no list, in no batch, mirrored nowhere, its folder the host's word.
          workspaceId: null,
          provider: attempt.seat.provider,
          model: attempt.seat.model,
          reasoning: attempt.seat.reasoning,
          context1m: !!attempt.seat.context1m,
          threadType: task.threadType,
          title: `Model test · ${task.title}`
        },
        briefOf(task, dir, this.deps.houseRules(task.workspace), fenced),
        { trial: { attemptId: attempt.id, cwd: dir, fenced } }
      )
    } catch (err) {
      return this.fail({ ...attempt, scratch: dir }, err instanceof Error ? err.message : String(err))
    }
    // His Stop or Remove while the thread was being made found no thread to stop: it is stopped and deleted now, with
    // anything it already started, so no attempt runs on with nothing left that could stop it.
    if (!this.stillSetup(run, attempt)) {
      const made = [meta.id, ...trialThreadsOf(attempt.id).filter((id) => id !== meta.id)]
      await this.deps.registry.stopSubtree(meta.id).catch(() => {})
      for (const id of made) await this.deps.registry.delete(id).catch(() => {})
      dropScratch(dir)
      dropAttemptTraces(scratchRootOf(this.deps.dataDir), attempt.id, dir)
      return
    }
    this.deps.store.patchAttempt(attempt.id, { state: 'running', sessionId: meta.id, startedAt })
    // It may have begun while startWith ran: look at it once now.
    const live = this.deps.registry.get(meta.id)
    if (live) this.heard(live)
    this.bases.set(attempt.id, base)
    const minutes = run.settings.minutes
    if (minutes) this.timers.set(attempt.id, setTimeout(() => void this.cut(attempt.id), minutes * 60_000))
    this.deps.push(run.id)
  }

  // ── an attempt on another computer (far.ts) ──────────────────────────────

  /** The attempt goes to another computer of his: that computer's own runner makes its copy, runs it, and keeps its result until this one takes it. */
  private async launchFar(run: TestRun, attempt: TestAttempt, task: TestTask, placed: { host: string; name: string }): Promise<void> {
    const far = this.deps.far
    if (!far) return this.fail(attempt, `it would run on ${placed.name}, and this computer cannot ask it`)
    const startedAt = this.now()
    const computer = { id: placed.host, name: placed.name }
    // Written before the ask goes out, so a restart in between knows which computer to tell.
    this.deps.store.patchAttempt(attempt.id, { far: true, computer })
    try {
      await far.start(placed.host, { attemptId: attempt.id, task, seat: attempt.seat, fenced: attemptFenced(attempt), settings: run.settings })
    } catch (err) {
      // No answer is not "not made": the computer is told to clear it, now and until it answers. Owed from this
      // moment on disk, so a restart before the clear is answered still tells it.
      this.deps.store.patchAttempt(attempt.id, { farOwes: true })
      void this.clearFar({ ...attempt, far: true, computer })
      return this.fail({ ...attempt, computer }, `${placed.name}: ${err instanceof Error ? err.message : String(err)}`)
    }
    // Stopped while the ask was on its way: the other computer is told.
    if (this.deps.store.attempt(attempt.id)?.state !== 'setup' || this.deps.store.run(run.id)?.state !== 'running') {
      void this.clearFar({ ...attempt, far: true, computer })
      return
    }
    this.deps.store.patchAttempt(attempt.id, { state: 'running', far: true, computer, startedAt })
    this.deps.push(run.id)
    this.watchFar()
  }

  /** How long a stopped attempt waits for its computer to answer before it reads stopped with nothing kept. */
  private static readonly FAR_STOP_MS = 10 * 60_000
  private farTimer: ReturnType<typeof setTimeout> | null = null
  private farBusy = false

  /** Look at the attempts other computers run, now and every few seconds while there is one. */
  private watchFar(): void {
    if (this.farTimer) return
    this.farTimer = setTimeout(() => {
      this.farTimer = null
      void this.pollFar()
    }, this.deps.farMs ?? 5_000)
    ;(this.farTimer as { unref?: () => void }).unref?.()
  }

  private farAttempts(): TestAttempt[] {
    return this.deps.store.attemptsIn(['running', 'capturing']).filter((a) => a.far && a.computer)
  }

  /** Each attempt on another computer, asked how it stands: one that ended is taken (its words and numbers) and cleared there. */
  async pollFar(): Promise<void> {
    const far = this.deps.far
    if (!far || this.farBusy) return
    this.farBusy = true
    try {
      for (const attempt of this.farAttempts()) {
        let now: FarAttempt | null
        try {
          now = await far.get(attempt.computer!.id, attempt.id)
        } catch {
          // Its computer is away: asked again at the next look, however long that is.
          continue
        }
        if (stillRuns(now)) {
          // His Stop did not reach it, or it has not ended yet: told again, its result taken once it has.
          if (attempt.state === 'capturing') await far.stop(attempt.computer!.id, attempt.id).catch(() => {})
          continue
        }
        // Its files did not all come (the link dropped): taken again at the next look, and not cleared there before.
        if (await this.takeFar(attempt, now)) void this.clearFar(attempt)
      }
      // A stopped attempt whose computer has not answered for long enough reads stopped with nothing kept, so its
      // test can be judged; that computer is still told to stop and clear it when it is back.
      for (const attempt of this.farAttempts()) {
        if (attempt.state !== 'capturing' || this.now() - (attempt.endedAt ?? this.now()) < (this.deps.farStopMs ?? Runner.FAR_STOP_MS)) continue
        this.deps.store.patchAttempt(attempt.id, { state: 'stopped', error: `${attempt.computer!.name} could not be reached to stop it`, farOwes: true })
        this.seal(attempt.runId)
        this.deps.push(attempt.runId)
      }
      // What another computer may still hold of an attempt that ended here (a stop or a clear it did not answer). One
      // that waits to run again clears its own, in `launch`, before it is placed.
      for (const attempt of this.deps.store.attemptsOwing()) if (ATTEMPT_ENDS.has(attempt.state)) await this.clearFar(attempt)
    } finally {
      this.farBusy = false
    }
    if (this.farAttempts().length) this.watchFar()
  }

  /**
   * Tell the computer that ran an attempt (or was asked to) to stop it and clear it. Whether it answered: until it
   * does the attempt keeps `farOwes`, and every look (a tick, a poll, a boot) asks again.
   */
  private async clearFar(attempt: TestAttempt): Promise<boolean> {
    const far = this.deps.far
    const host = attempt.computer?.id
    if (!far || !host) return false
    try {
      await far.stop(host, attempt.id)
      await far.remove(host, attempt.id)
      if (this.deps.store.attempt(attempt.id)?.farOwes) this.deps.store.patchAttempt(attempt.id, { farOwes: false })
      return true
    } catch {
      if (this.deps.store.attempt(attempt.id)) this.deps.store.patchAttempt(attempt.id, { farOwes: true })
      return false
    }
  }

  /** Attempts whose files are on their way home now: a poll and his Stop never take one twice at once. */
  private readonly taking = new Set<string>()
  /** How often each one's files did not all come. */
  private readonly tries = new Map<string, number>()

  /** What the other computer kept of an attempt, written here as a local capture writes it. False: not all of it came, and it is to be asked again. */
  private async takeFar(attempt: TestAttempt, now: FarAttempt | null): Promise<boolean> {
    const was = this.deps.store.attempt(attempt.id)
    if (!was || ATTEMPT_ENDS.has(was.state)) return true
    if (this.taking.has(attempt.id)) return false
    if (!now) {
      this.fail(attempt, `${attempt.computer?.name ?? 'its computer'} no longer has it`)
      return true
    }
    // Another computer's word is read as data: only the shape a capture makes, only a capture's file names, each cut
    // at a capture's size.
    const read = FarAttemptSchema.safeParse(now)
    if (!read.success || !ATTEMPT_ENDS.has(read.data.state)) {
      this.fail(attempt, `${attempt.computer?.name ?? 'its computer'} sent a result that does not read`)
      return true
    }
    const got = read.data
    const out = this.outOf(attempt.runId, attempt.id)
    mkdirSync(out, { recursive: true })
    let made = got.result?.made
    if (made && attempt.computer) {
      const host = attempt.computer.id
      this.taking.add(attempt.id)
      try {
        made = await bringHome(out, made, (of, index, from) => this.deps.far!.piece(host, attempt.id, of, index, from))
        this.tries.delete(attempt.id)
      } catch (err) {
        // The link dropped mid-way: all of it is asked for again. One that answers how the attempt stands and still
        // cannot send its files is not asked for ever: the words are taken, and each file reads not kept.
        const tries = (this.tries.get(attempt.id) ?? 0) + 1
        this.tries.set(attempt.id, tries)
        if (tries < FAR_FILE_TRIES) return false
        this.tries.delete(attempt.id)
        this.deps.log?.(`[tests] ${attempt.id}: its files did not come from ${attempt.computer.name}: ${err instanceof Error ? err.message : String(err)}`)
        made = { ...made, pages: [], files: made.files.map((f) => ({ ...f, kept: false })) }
      } finally {
        this.taking.delete(attempt.id)
      }
      // Removed, or ended another way, while its files came: what it reads stands, and nothing of it is left behind.
      const still = this.deps.store.attempt(attempt.id)
      if (!still) rmSync(out, { recursive: true, force: true })
      if (!still || ATTEMPT_ENDS.has(still.state)) return true
    }
    const files: AttemptResult['files'] = {}
    for (const [part, name] of Object.entries(KEPT_PARTS)) {
      const text = got.texts[name]
      if (typeof text !== 'string' || got.result?.files[part as keyof typeof KEPT_PARTS] !== name) continue
      writeFileSync(join(out, name), text.length > MAX_KEPT ? text.slice(0, MAX_KEPT) : text)
      files[part as keyof typeof KEPT_PARTS] = name
    }
    // His Stop reads `stopped`; an end the other computer gave reads as it gave it.
    const state = this.deps.store.attempt(attempt.id)?.state === 'capturing' && got.state === 'done' ? 'stopped' : got.state
    this.deps.store.patchAttempt(attempt.id, {
      state,
      result: got.result ? { ...got.result, files, ...(made ? { made } : {}) } : null,
      error: got.error,
      endedAt: this.now(),
      ...(got.folder ? { folder: got.folder } : {}),
      ...(got.home ? { home: got.home } : {})
    })
    this.seal(attempt.runId)
    this.deps.push(attempt.runId)
    this.tick()
    return true
  }

  /** The commit each live attempt started at (null without a repo); read again from its folder after a restart. */
  private readonly bases = new Map<string, string | null>()

  private async baseOf(attempt: TestAttempt, task: TestTask): Promise<string | null> {
    if (this.bases.has(attempt.id)) return this.bases.get(attempt.id) ?? null
    return task.start.kind === 'repo' ? task.start.commit : null
  }

  /**
   * A meta change of an attempt's thread, or of any thread that carries its mark (a helper, a helper's helper, a
   * thread one of them started): look at the attempt again once it rests.
   */
  private heard(meta: SessionMeta): void {
    const attemptId = trialAttemptOf(meta.id)
    if (!attemptId) return
    const root = this.deps.store.attempt(attemptId)?.sessionId ?? null
    if (root && root !== meta.id) return this.check(root)
    if (LIVE_STATUS.has(meta.status) && meta.status !== 'queued') this.began.add(meta.id)
    this.check(meta.id)
  }

  /** The other threads of an attempt: every one that carries its mark but its root, live, ended or archived. */
  private othersOf(rootId: string): string[] {
    const attemptId = trialAttemptOf(rootId)
    return attemptId ? trialThreadsOf(attemptId).filter((id) => id !== rootId) : []
  }

  private checks = new Map<string, ReturnType<typeof setTimeout>>()
  /** Attempts' threads seen at work: only one that began can be done. A restart counts every thread its table says ran. */
  private readonly began = new Set<string>()

  /** At rest (its turn over, no helper at work, nothing in the background) for two seconds: captured. Any start in between waits again. */
  private check(sessionId: string): void {
    if (this.over) return
    clearTimeout(this.checks.get(sessionId))
    this.checks.set(
      sessionId,
      setTimeout(() => {
        this.checks.delete(sessionId)
        const attempt = this.deps.store.attemptOfSession(sessionId)
        if (!attempt || !(attempt.state === 'running' || attempt.state === 'capturing')) return
        // Not begun: made, its first message not yet taken (a thread at rest before it ever ran is not done).
        if (!this.began.has(sessionId)) return
        if (this.busy(sessionId)) return
        void this.finish(attempt, true)
      }, this.deps.restMs ?? 2_000)
    )
    ;(this.checks.get(sessionId) as { unref?: () => void } | undefined)?.unref?.()
  }

  private busy(sessionId: string): boolean {
    const meta = this.deps.registry.get(sessionId)
    if (!meta) return false
    if (LIVE_STATUS.has(meta.status)) return true
    return this.othersOf(sessionId).some((id) => {
      const other = this.deps.registry.get(id)
      return !!other && !other.archived && LIVE_STATUS.has(other.status)
    })
  }

  /** His time limit: the thread is stopped and what it did is kept. */
  private async cut(attemptId: string): Promise<void> {
    const attempt = this.deps.store.attempt(attemptId)
    if (!attempt?.sessionId || attempt.state !== 'running') return
    await this.stopThreads(attempt.sessionId)
    await this.finish(attempt, false)
  }

  private async finish(attempt: TestAttempt, stoppedItself: boolean): Promise<void> {
    if (this.capturing.has(attempt.id)) return
    this.capturing.add(attempt.id)
    clearTimeout(this.timers.get(attempt.id))
    this.timers.delete(attempt.id)
    try {
      const task = this.taskOf(attempt)
      this.deps.store.patchAttempt(attempt.id, { state: 'capturing' })
      if (!task || !attempt.sessionId) return this.fail(attempt, 'its task was removed')
      const fenced = attemptFenced(attempt)
      const rows = await this.deps.rows(attempt.sessionId)
      const helpers = this.helpersOf(attempt.sessionId)
      const helperRows = await Promise.all(helpers.map((id) => this.deps.rows(id)))
      const meta = this.deps.registry.get(attempt.sessionId)
      const endedAt = this.now()
      const result = await capture({
        task,
        provider: meta?.provider ?? attempt.seat.provider,
        rows,
        helperRows,
        threads: [attempt.sessionId, ...helpers],
        dir: attempt.scratch,
        base: await this.baseOf(attempt, task),
        out: this.outOf(attempt.runId, attempt.id),
        startedAt: attempt.startedAt ?? endedAt,
        endedAt,
        stoppedItself,
        // A fenced attempt's check runs model-written code inside the wall with no credential; an open one's runs as its thread did.
        checkEnv: fenced ? trialEnv(await this.deps.hostEnv(), emptyConfigOf(scratchRootOf(this.deps.dataDir))) : await this.deps.hostEnv(),
        checkWall: !fenced ? [] : attempt.scratch ? (this.deps.checkWall ?? ((own, id) => this.checkWallFor(own, id)))(attempt.scratch, attempt.id) : null,
        keptConfig: task.start.kind === 'repo' ? this.keptConfigOf(attempt.id) : null,
        keptStore: storeOf(scratchRootOf(this.deps.dataDir), attempt.id)
      })
      if (attempt.scratch) dropScratch(attempt.scratch)
      const failed = meta?.status === 'error'
      this.deps.store.patchAttempt(attempt.id, { state: failed ? 'failed' : 'done', result, endedAt, scratch: null, ...(failed ? { error: 'its thread ended on an error' } : {}) })
      await this.deps.registry.setArchived(attempt.sessionId, true).catch(() => {})
      // A thread it started by another way than a spawn is no child of its root: archived with it all the same.
      for (const id of helpers) if (this.deps.registry.get(id) && !this.deps.registry.get(id)!.archived) await this.deps.registry.setArchived(id, true).catch(() => {})
      this.seal(attempt.runId)
      this.deps.push(attempt.runId)
    } catch (err) {
      this.fail(attempt, `capture failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      this.capturing.delete(attempt.id)
      this.bases.delete(attempt.id)
      this.tick()
    }
  }

  private readonly recovering = new Map<string, Promise<void>>()

  /**
   * A result captured before what an attempt made was kept (release 565 and older): its pages are taken now from the
   * threads that showed them, which are archived and not gone, once, when its test is read. The files it wrote went
   * with its folder, and its record says so.
   */
  async recover(runId: string, taskId: string): Promise<void> {
    await Promise.all(
      this.deps.store.attempts(runId).filter((a) => a.taskId === taskId && ATTEMPT_ENDS.has(a.state) && a.result && !a.result.made).map((a) => {
        let run = this.recovering.get(a.id)
        if (!run) {
          run = this.recoverOne(a).catch((err) => this.deps.log?.(`[tests] ${a.id}: its pages could not be read back: ${err instanceof Error ? err.message : String(err)}`)).finally(() => this.recovering.delete(a.id))
          this.recovering.set(a.id, run)
        }
        return run
      })
    )
  }

  private async recoverOne(attempt: TestAttempt): Promise<void> {
    const out = this.outOf(attempt.runId, attempt.id)
    // Every thread that carries its mark, its root first: a helper's pages are its own. One another computer ran left none here.
    const ids = [...new Set([...(attempt.sessionId ? [attempt.sessionId] : []), ...trialThreadsOf(attempt.id)])]
    const threads = await Promise.all(ids.map(async (id) => ({ id, rows: await this.deps.rows(id).catch(() => []) })))
    const made = await recoverMade({ threads, out }, readKept(out, attempt.result?.files.did, MAX_KEPT)?.text ?? '', !!attempt.result?.files.diff)
    const now = this.deps.store.attempt(attempt.id)
    if (now?.result && !now.result.made) this.deps.store.patchAttempt(attempt.id, { result: { ...now.result, made } })
  }

  /** Every other thread of the attempt, for its tokens, its record and its count of helpers. */
  private helpersOf(rootId: string): string[] {
    return this.othersOf(rootId).filter((id) => !!this.deps.registry.get(id))
  }

  /** Stop the attempt's root with its children, and every other thread that carries its mark. */
  private async stopThreads(rootId: string): Promise<void> {
    await this.deps.registry.stopSubtree(rootId).catch(() => {})
    for (const id of this.othersOf(rootId)) {
      const meta = this.deps.registry.get(id)
      if (meta && LIVE_STATUS.has(meta.status)) await this.deps.registry.stopSubtree(id).catch(() => {})
    }
  }

  /** His Stop: the run's threads stop, what they did is kept, nothing waiting starts. */
  async stopRun(runId: string): Promise<void> {
    const run = this.deps.store.run(runId)
    if (!run) throw new RunRefused(`no run ${runId}`)
    this.deps.store.putRun({ ...run, state: 'stopped', endedAt: this.now() })
    const attempts = this.deps.store.attempts(runId)
    for (const a of attempts) if (a.state === 'waiting') this.deps.store.patchAttempt(a.id, { state: 'stopped', endedAt: this.now() })
    await Promise.all(
      attempts
        .filter((a) => ATTEMPT_LIVE.has(a.state))
        .map(async (a): Promise<void> => {
          if (a.state === 'setup') {
            // An ask to another computer may be on its way: that computer is told to clear it, across a restart too.
            const asked = !!a.far && !!a.computer
            this.deps.store.patchAttempt(a.id, { state: 'stopped', endedAt: this.now(), ...(asked ? { farOwes: true } : {}) })
            if (asked) void this.clearFar(a)
            return
          }
          if (a.far && a.computer) return this.stopFar(a)
          if (a.sessionId) await this.stopThreads(a.sessionId)
          await this.finish({ ...a }, false)
        })
    )
    // Captured ones read `stopped`: he stopped them.
    for (const a of this.deps.store.attempts(runId)) if (a.state === 'done' && a.result && !a.result.stoppedItself) this.deps.store.patchAttempt(a.id, { state: 'stopped' })
    this.seal(runId)
    this.deps.push(runId)
  }

  /**
   * His Stop of an attempt another computer runs: it is told to stop, and what it kept is taken once it says it has
   * ended. Until then (the computer is away, or still ending it) the attempt stays `capturing` and `pollFar` tells it
   * again and takes its result, so a slow answer loses nothing; after `FAR_STOP_MS` it reads stopped with nothing kept.
   */
  private async stopFar(attempt: TestAttempt): Promise<void> {
    const far = this.deps.far
    const host = attempt.computer!.id
    this.deps.store.patchAttempt(attempt.id, { state: 'capturing', endedAt: this.now() })
    if (!far) {
      this.deps.store.patchAttempt(attempt.id, { state: 'stopped', error: `${attempt.computer!.name} could not be reached to stop it`, farOwes: true })
      return
    }
    try {
      await far.stop(host, attempt.id)
      const now = await far.get(host, attempt.id)
      if (stillRuns(now)) return this.watchFar()
      if (await this.takeFar(attempt, now)) void this.clearFar(attempt)
      else this.watchFar()
    } catch {
      this.watchFar()
    }
  }

  // ── a run made here for another computer (far.ts serves these) ───────────

  /** The run this computer keeps for an attempt another asked it to make. */
  static guestRunId(attemptId: string): string {
    return `g_${attemptId}`.slice(0, 64)
  }

  /**
   * Another computer of his asks this one to run one attempt: a run of its own here, under this computer's queue
   * rules (its cap, its real work first), with the task as sent. Asked twice, it is made once.
   */
  guestStart(ask: GuestAsk, from: string): void {
    const runId = Runner.guestRunId(ask.attemptId)
    const held = this.deps.store.run(runId)
    // Asked twice by the same computer, it is made once; another computer's ask of the same id is refused.
    if (held) {
      if (held.guestOf !== from) throw new RunRefused('that attempt is already here')
      return
    }
    if (this.deps.store.attempt(ask.attemptId)) throw new RunRefused('that attempt is already here')
    const problem = taskProblem(ask.task) ?? fenceProblem({ fenced: ask.fenced, lineup: [ask.seat] }, [ask.seat])
    if (problem) throw new RunRefused(problem)
    // Here or nowhere: a guest is never passed on to a third computer.
    // A host that has not yet looked for its sandbox takes the ask and lets the attempt wait for the answer (`placeOf`).
    const unwalled = ask.fenced && !wallPending() ? wallRefusal() : null
    if (unwalled) throw new RunRefused(unwalled)
    const cannot = this.deps.runsHere?.(ask.seat) ?? null
    if (cannot) throw new RunRefused(cannot)
    const repo = ask.task.start.kind === 'repo' ? (this.deps.repoHere?.(ask.task) ?? null) : null
    if (ask.task.start.kind === 'repo' && !repo) throw new RunRefused('this computer has no checkout of that workspace')
    const task: TestTask = { ...ask.task, fenced: ask.fenced, ...(ask.task.start.kind === 'repo' ? { start: { ...ask.task.start, repo: repo! } } : {}) }
    const own = this.settings()
    const run: TestRun = {
      id: runId,
      title: task.title,
      taskIds: [task.id],
      lineup: [ask.seat],
      // The work's settings are the asker's (his time limit); what protects this computer is its own or the stricter:
      // how many run at once, real work first, how many helpers each may have.
      settings: { ...ask.settings, atOnce: own.atOnce, yields: own.yields || ask.settings.yields, helpers: Math.min(own.helpers, ask.settings.helpers) },
      state: 'running',
      skipped: [],
      roomAtStart: { [seatKey(ask.seat)]: this.deps.room(ask.seat).left },
      createdAt: this.now(),
      endedAt: null,
      guestOf: from,
      guestTask: task
    }
    this.deps.store.putRun(run)
    this.deps.store.addAttempts(run.id, [{ id: ask.attemptId, taskId: task.id, seat: ask.seat, fenced: ask.fenced }])
    this.tick()
  }

  /** How a guest attempt stands, with its kept words once it ended. Null: not here (never made, or cleared). */
  guestGet(attemptId: string, from: string): FarAttempt | null {
    const attempt = this.deps.store.attempt(attemptId)
    if (!attempt || this.deps.store.run(attempt.runId)?.guestOf !== from) return null
    const texts: Record<string, string> = {}
    if (ATTEMPT_ENDS.has(attempt.state)) {
      const out = this.outOf(attempt.runId, attempt.id)
      for (const name of Object.values(attempt.result?.files ?? {})) {
        const kept = name ? readKept(out, name) : null
        if (kept) texts[name!] = kept.cut ? `${kept.text}\n… cut` : kept.text
      }
    }
    return { state: attempt.state, error: attempt.error, result: attempt.result, texts, ...(attempt.folder ? { folder: attempt.folder } : {}), ...(attempt.home ? { home: attempt.home } : {}) }
  }

  /** A piece of what a guest attempt made, for the computer that asked for it. */
  async guestPiece(attemptId: string, of: 'files' | 'pages', index: number, from: number, asker: string): Promise<Piece | null> {
    const attempt = this.deps.store.attempt(attemptId)
    if (!attempt || this.deps.store.run(attempt.runId)?.guestOf !== asker || !ATTEMPT_ENDS.has(attempt.state)) return null
    return pieceOf(this.outOf(attempt.runId, attempt.id), attempt.result?.made, of, index, from)
  }

  private guestRunOf(attemptId: string, from: string): TestRun | null {
    const run = this.deps.store.run(Runner.guestRunId(attemptId))
    return run?.guestOf === from ? run : null
  }

  async guestStop(attemptId: string, from: string): Promise<void> {
    const run = this.guestRunOf(attemptId, from)
    if (run?.state === 'running') await this.stopRun(run.id)
  }

  async guestRemove(attemptId: string, from: string): Promise<void> {
    const run = this.guestRunOf(attemptId, from)
    if (run) await this.remove(run.id)
  }

  skip(runId: string, seat: Seat): void {
    const run = this.deps.store.run(runId)
    if (!run) throw new RunRefused(`no run ${runId}`)
    const key = seatKey(seat)
    if (!run.skipped.includes(key)) this.deps.store.putRun({ ...run, skipped: [...run.skipped, key] })
    for (const a of this.deps.store.attempts(runId)) if (a.state === 'waiting' && seatKey(a.seat) === key) this.deps.store.patchAttempt(a.id, { state: 'skipped', endedAt: this.now() })
    this.seal(runId)
    this.deps.push(runId)
    this.tick()
  }

  /** The run, its threads, its scratch copies and its results go. */
  async remove(runId: string): Promise<void> {
    if (this.deps.store.run(runId)?.state === 'running') await this.stopRun(runId)
    for (const a of this.deps.store.attempts(runId)) {
      if (a.scratch) dropScratch(a.scratch)
      if (a.sessionId) {
        const others = this.othersOf(a.sessionId)
        await this.deps.registry.delete(a.sessionId).catch(() => {})
        for (const id of others) if (this.deps.registry.get(id)) await this.deps.registry.delete(id).catch(() => {})
      }
      // What another computer still keeps of it goes too. One that is away now keeps its copy: the run's rows go here,
      // so nothing is left to ask it again from (said in the log).
      if ((a.far || a.farOwes) && a.computer) void this.clearFar(a).then((cleared) => cleared || this.deps.log?.(`[tests] ${a.id}: ${a.computer!.name} did not answer the clear; it keeps its copy of the attempt`))
    }
    rmSync(join(this.deps.dataDir, 'trials', runId), { recursive: true, force: true })
    const root = scratchRootOf(this.deps.dataDir)
    // The folder its thread ran in, as recorded when it was made: its transcripts are named after that path.
    for (const a of this.deps.store.attempts(runId)) dropAttemptTraces(root, a.id, a.scratch ?? this.scratchOf(a.id))
    this.deps.store.removeRun(runId)
    this.deps.push(runId)
  }
}

/** What the wall reads of this host and of his tasks and runs (fence.ts `WallHost`), from the store. */
export function trialWallHost(store: TestStore, o: { bwrap: string | null; dataDir: string; signInVisible?: boolean; pending?: boolean }): WallHost {
  return {
    bwrap: o.bwrap,
    ...(o.pending ? { pending: true } : {}),
    dataDir: o.dataDir,
    trialsRoot: scratchRootOf(o.dataDir),
    ownModelHelpers: (attemptId) => {
      const a = store.attempt(attemptId)
      return a ? store.run(a.runId)?.settings.ownModelHelpers !== false : true
    },
    signInVisible: !!o.signInVisible,
    runOf: (attemptId) => {
      const a = store.attempt(attemptId)
      const run = a ? store.run(a.runId) : null
      return run ? { yields: run.settings.yields !== false, helpers: run.settings.helpers ?? 2 } : null
    }
  }
}
