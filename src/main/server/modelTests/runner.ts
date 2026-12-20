import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { nanoid } from 'nanoid'
import type { EventRow, SessionMeta } from '@shared/events'
import {
  ATTEMPT_ENDS,
  ATTEMPT_LIVE,
  attemptsOf,
  nextMove,
  progressOf,
  RUN_SETTINGS_KEY,
  runSettingsOf,
  seatKey,
  taskProblem,
  type QueueHold,
  type RunSettings,
  type Seat,
  type SeatRoom,
  type TestAttempt,
  type TestRun,
  type TestTask
} from '@shared/modelTests'
import type { RunAnswer, RunHold } from '@shared/contract-modelTests'
import { capture } from './capture'
import { isTrial, NO_NETWORK_YET, setupEnv, trialEnv, trialProviderRefusal, trialWall, wallRefusal, type WallHost } from './fence'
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
  startWith(raw: Record<string, unknown>, text: string, opts: { trial: { attemptId: string; cwd: string } }): Promise<SessionMeta>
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
  /** A test's stand-in for the check's wall (wall.ts `checkWall`), so the runner's logic is tested on a host with no bubblewrap. */
  checkWall?: (own: string, attemptId: string) => string[] | null
}

export class RunRefused extends Error {}

/** The words every attempt's brief opens with, the same for every model. */
export function trialPreamble(cwd: string, file: string | undefined): string {
  return [
    '<model-test>',
    `This thread is a model test. Nothing from it lands, is pushed or is sent, and no one watches it or answers its questions: decide for yourself. Work in this folder (${cwd}) and stop when the work is done.`,
    'Where the rules below speak of landing, merging, pushing, releasing, publishing or handing off, skip those steps here.',
    'If this folder has a CLAUDE.md or AGENTS.md, read it first: it holds the repo\'s own rules.',
    ...(file ? [`Leave your result in ${file}, inside this folder.`] : []),
    '</model-test>'
  ].join('\n')
}

export function briefOf(task: TestTask, cwd: string, house: string | null): string {
  return [trialPreamble(cwd, task.result.file), ...(task.houseRules && house ? [`<house-rules>\n${house}\n</house-rules>`] : []), task.brief].join('\n\n')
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
    this.offs.push(this.deps.registry.onMeta((meta) => this.heard(meta), { trials: true }))
    for (const a of this.deps.store.attemptsIn(['setup', 'running', 'capturing'])) {
      // A setup cut by the restart starts again from a clean copy; a capture cut by it is taken again.
      if (a.state === 'setup') this.deps.store.patchAttempt(a.id, { state: 'waiting', scratch: null, sessionId: null })
      else if (a.sessionId) {
        this.began.add(a.sessionId)
        this.check(a.sessionId)
      }
      else this.deps.store.patchAttempt(a.id, { state: 'failed', error: 'its thread was never made', endedAt: this.now() })
    }
    this.tick()
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off()
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
    for (const t of this.checks.values()) clearTimeout(t)
    this.checks.clear()
  }

  settings(): RunSettings {
    return runSettingsOf(this.deps.getSetting(RUN_SETTINGS_KEY))
  }

  /** A run of these tasks by this lineup; its attempts wait until the queue lets each start. */
  start(input: { title?: string; taskIds: string[]; lineup: Seat[]; settings?: Partial<RunSettings> }): TestRun {
    const unwalled = wallRefusal()
    if (unwalled) throw new RunRefused(unwalled)
    const tasks = input.taskIds.map((id) => {
      const task = this.deps.store.task(id)
      if (!task) throw new RunRefused(`no task ${id}`)
      const problem = taskProblem(task)
      if (problem) throw new RunRefused(`${task.title}: ${problem}`)
      if (task.network) throw new RunRefused(`${task.title}: ${NO_NETWORK_YET}. Turn off Allow network; its setup command may still fetch.`)
      return task
    })
    for (const task of tasks) for (const seat of task.lineup ?? input.lineup) {
      const refused = trialProviderRefusal(seat.provider)
      if (refused) throw new RunRefused(refused)
    }
    const pairs = attemptsOf(tasks, input.lineup)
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
    const { letters: _letters, ...shown } = run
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
    const move = this.moveFor(run, attempts)
    if (!('hold' in move)) return null
    const opens = (move.seats ?? []).map((key) => this.deps.room(attempts.find((a) => seatKey(a.seat) === key)!.seat).opensAt).filter((t): t is number => t !== null)
    return { why: move.hold as QueueHold, ...(move.seats ? { seats: move.seats, opensAt: opens.length ? Math.min(...opens) : null } : {}) }
  }

  private liveCount(): number {
    return this.deps.store.attemptsIn(['setup', 'running', 'capturing']).length
  }

  private moveFor(run: TestRun, attempts: TestAttempt[]) {
    const q = this.deps.queue()
    // An attempt in setup holds no slot yet but will take one: counted against the free slots now.
    const setup = this.deps.store.attemptsIn(['setup']).length
    return nextMove({
      settings: run.settings,
      waiting: attempts.filter((a) => a.state === 'waiting'),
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
    this.deps.store.patchAttempt(attempt.id, { state: 'failed', error, endedAt: this.now(), scratch: null })
    this.seal(attempt.runId)
    this.deps.push(attempt.runId)
    this.tick()
  }

  private async launch(run: TestRun, attempt: TestAttempt): Promise<void> {
    const task = this.deps.store.task(attempt.taskId)
    if (!task) return this.fail(attempt, 'its task was removed')
    const dir = this.scratchOf(attempt.id)
    this.deps.store.patchAttempt(attempt.id, { scratch: dir })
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
          const setup = await runSetup(dir, task.setup, setupEnv(await this.deps.hostEnv(), task.setupKeys ?? [], emptyConfigOf(scratchRootOf(this.deps.dataDir))))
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
        briefOf(task, dir, this.deps.houseRules(task.workspace)),
        { trial: { attemptId: attempt.id, cwd: dir } }
      )
    } catch (err) {
      return this.fail({ ...attempt, scratch: dir }, err instanceof Error ? err.message : String(err))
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

  /** The commit each live attempt started at (null without a repo); read again from its folder after a restart. */
  private readonly bases = new Map<string, string | null>()

  private async baseOf(attempt: TestAttempt, task: TestTask): Promise<string | null> {
    if (this.bases.has(attempt.id)) return this.bases.get(attempt.id) ?? null
    return task.start.kind === 'repo' ? task.start.commit : null
  }

  /** A meta change of an attempt's thread, or of a helper under one: look again once it rests. */
  private heard(meta: SessionMeta): void {
    if (!isTrial(meta.id)) return
    if (!meta.parentId && LIVE_STATUS.has(meta.status) && meta.status !== 'queued') this.began.add(meta.id)
    if (meta.parentId) return this.check(this.rootOf(meta))
    this.check(meta.id)
  }

  private rootOf(meta: SessionMeta): string {
    let at = meta
    for (let i = 0; at.parentId && i < 16; i++) {
      const up = this.deps.registry.get(at.parentId)
      if (!up) break
      at = up
    }
    return at.id
  }

  private checks = new Map<string, ReturnType<typeof setTimeout>>()
  /** Attempts' threads seen at work: only one that began can be done. A restart counts every thread its table says ran. */
  private readonly began = new Set<string>()

  /** At rest (its turn over, no helper at work, nothing in the background) for two seconds: captured. Any start in between waits again. */
  private check(sessionId: string): void {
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
    return this.deps.registry.childRows(sessionId).some((c) => !c.archived && this.busy(c.id))
  }

  /** His time limit: the thread is stopped and what it did is kept. */
  private async cut(attemptId: string): Promise<void> {
    const attempt = this.deps.store.attempt(attemptId)
    if (!attempt?.sessionId || attempt.state !== 'running') return
    await this.deps.registry.stopSubtree(attempt.sessionId).catch(() => {})
    await this.finish(attempt, false)
  }

  private async finish(attempt: TestAttempt, stoppedItself: boolean): Promise<void> {
    if (this.capturing.has(attempt.id)) return
    this.capturing.add(attempt.id)
    clearTimeout(this.timers.get(attempt.id))
    this.timers.delete(attempt.id)
    try {
      const task = this.deps.store.task(attempt.taskId)
      this.deps.store.patchAttempt(attempt.id, { state: 'capturing' })
      if (!task || !attempt.sessionId) return this.fail(attempt, 'its task was removed')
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
        dir: attempt.scratch,
        base: await this.baseOf(attempt, task),
        out: this.outOf(attempt.runId, attempt.id),
        startedAt: attempt.startedAt ?? endedAt,
        endedAt,
        stoppedItself,
        checkEnv: trialEnv(await this.deps.hostEnv(), emptyConfigOf(scratchRootOf(this.deps.dataDir))),
        checkWall: attempt.scratch ? (this.deps.checkWall ?? ((own, id) => this.checkWallFor(own, id)))(attempt.scratch, attempt.id) : null,
        keptConfig: task.start.kind === 'repo' ? this.keptConfigOf(attempt.id) : null,
        keptStore: storeOf(scratchRootOf(this.deps.dataDir), attempt.id)
      })
      if (attempt.scratch) dropScratch(attempt.scratch)
      const failed = meta?.status === 'error'
      this.deps.store.patchAttempt(attempt.id, { state: failed ? 'failed' : 'done', result, endedAt, scratch: null, ...(failed ? { error: 'its thread ended on an error' } : {}) })
      await this.deps.registry.setArchived(attempt.sessionId, true).catch(() => {})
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

  private helpersOf(rootId: string): string[] {
    const out: string[] = []
    const walk = (id: string, depth: number): void => {
      if (depth > 8) return
      for (const c of this.deps.registry.childRows(id)) {
        out.push(c.id)
        walk(c.id, depth + 1)
      }
    }
    walk(rootId, 0)
    return out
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
            this.deps.store.patchAttempt(a.id, { state: 'stopped', endedAt: this.now() })
            return
          }
          if (a.sessionId) await this.deps.registry.stopSubtree(a.sessionId).catch(() => {})
          await this.finish({ ...a }, false)
        })
    )
    // Captured ones read `stopped`: he stopped them.
    for (const a of this.deps.store.attempts(runId)) if (a.state === 'done' && a.result && !a.result.stoppedItself) this.deps.store.patchAttempt(a.id, { state: 'stopped' })
    this.seal(runId)
    this.deps.push(runId)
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
      if (a.sessionId) await this.deps.registry.delete(a.sessionId).catch(() => {})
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
export function trialWallHost(store: TestStore, o: { bwrap: string | null; dataDir: string; signInVisible?: boolean }): WallHost {
  return {
    bwrap: o.bwrap,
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
