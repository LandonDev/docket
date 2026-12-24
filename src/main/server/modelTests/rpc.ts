import { allows, type Principal } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import { MODEL_TESTS_WRITES, type AttemptAnswer, type ModelTestsMethod } from '@shared/contract-modelTests'
import { RUN_SETTINGS_KEY, runSettingsOf, taskFrom, type EstimateFacts, estimateRun, type RunSettings, type TestRun, type TestTask } from '@shared/modelTests'
import { nanoid } from 'nanoid'
import { readKept } from './capture'
import type { Judge } from './judge'
import type { Runner } from './runner'
import type { TestStore } from './store'

/**
 * The `tests.*` handlers (contract-modelTests.ts), kept out of index.ts's
 * switch so they test without a server.
 */

export const TESTS_NOT_HIM = 'forbidden: only the owner makes a test task or starts, stops or removes a run, from a window of his; a thread, a tool or a computer cannot'

/**
 * Whether this caller may write: his window, or a client key of his that holds admin. A task names a command the
 * host runs and a run spends his limits, so no thread's shell (the local socket on a host with no desktop), no
 * computer's link and no MCP key may.
 */
export function testsWriteRefusal(principal: Principal, at: { desktop: boolean; peer: boolean }): string | null {
  if (at.peer) return TESTS_NOT_HIM
  // An isolated copy's owner key (`ownerKey`, branch only-your-window-can-press) presses as its window would: a proof's, never on his data.
  if (principal.kind === 'local') return (principal.ownWindow === true && at.desktop) || (principal as { ownerKey?: true }).ownerKey === true ? null : TESTS_NOT_HIM
  if (principal.audience !== 'client' || principal.caps.includes('pending') || !allows(principal.caps, 'admin')) return TESTS_NOT_HIM
  return null
}

export interface TestsRpcDeps {
  store: TestStore
  runner: Runner
  judge: Judge
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
  estimateFacts: EstimateFacts
  now?: () => number
}

type Outcome = { handled: true; result: unknown } | { handled: false }
const done = (value: unknown): Outcome => ({ handled: true, result: value ?? null })

const isTestsMethod = (method: string): method is ModelTestsMethod => method.startsWith('tests.')

export async function handleTests(req: ClientRequest, deps: TestsRpcDeps, caller: { principal: Principal; desktop: boolean; peer: boolean }): Promise<Outcome> {
  if (!isTestsMethod(req.method)) return { handled: false }
  if (MODEL_TESTS_WRITES.has(req.method)) {
    const refused = testsWriteRefusal(caller.principal, caller)
    if (refused) throw new Error(refused)
  }
  const now = deps.now ?? Date.now
  const { store, runner } = deps
  const tasksOf = (ids: string[]): TestTask[] => ids.map((id) => store.task(id)).filter((t): t is TestTask => !!t)
  switch (req.method) {
    case 'tests.tasks.list':
      return done({ tasks: store.tasks() })
    case 'tests.tasks.set': {
      const input = req.params.task
      const was = input.id ? store.task(input.id) : null
      // A new test he did not say the fence of takes his default (off unless he set it); a saved one keeps its own.
      const task = taskFrom(input, now(), nanoid(12), was ?? undefined, { fenced: runSettingsOf(deps.getSetting(RUN_SETTINGS_KEY)).fenced })
      store.putTask(task)
      return done({ task })
    }
    case 'tests.tasks.remove':
      store.removeTask(req.params.id)
      return done({ tasks: store.tasks() })
    case 'tests.settings.get':
      return done({ settings: runSettingsOf(deps.getSetting(RUN_SETTINGS_KEY)) })
    case 'tests.settings.set': {
      const settings: RunSettings = { ...runSettingsOf(deps.getSetting(RUN_SETTINGS_KEY)), ...req.params.settings }
      deps.setSetting(RUN_SETTINGS_KEY, JSON.stringify(settings))
      return done({ settings })
    }
    case 'tests.run.estimate': {
      const settings = { ...runSettingsOf(deps.getSetting(RUN_SETTINGS_KEY)), ...req.params.settings }
      return done(estimateRun(tasksOf(req.params.taskIds), req.params.lineup, settings, deps.estimateFacts))
    }
    case 'tests.run.start': {
      const run = runner.start({ ...(req.params.title ? { title: req.params.title } : {}), taskIds: req.params.taskIds, lineup: req.params.lineup, ...(req.params.settings ? { settings: req.params.settings } : {}) })
      return done(runner.answer(run.id))
    }
    case 'tests.run.list':
      // A run made here for another computer is that computer's to list and judge.
      return done({ runs: store.runs().filter((run) => !run.guestOf).map((run) => ({ ...withoutLetters(run), progress: runner.answer(run.id)!.progress })) })
    case 'tests.run.get': {
      const answer = runner.answer(req.params.runId)
      if (!answer) throw new Error(`no run ${req.params.runId}`)
      return done(answer)
    }
    case 'tests.run.stop':
      await runner.stopRun(req.params.runId)
      return done(runner.answer(req.params.runId))
    case 'tests.run.skip':
      runner.skip(req.params.runId, req.params.seat)
      return done(runner.answer(req.params.runId))
    case 'tests.run.remove':
      await runner.remove(req.params.runId)
      return done(null)
    case 'tests.attempt.get': {
      const attempt = store.attempt(req.params.attemptId)
      if (!attempt) throw new Error(`no attempt ${req.params.attemptId}`)
      // Its words beside its model would pair a letter with a model: only after his Reveal on its task.
      if (!deps.judge.mayShow(attempt)) throw new Error(ATTEMPT_BLIND)
      const out = runner.outOf(attempt.runId, attempt.id)
      const files = attempt.result?.files ?? {}
      const read = (name?: string) => readKept(out, name)
      const parts = { reply: read(files.reply), diff: read(files.diff), file: read(files.file), check: read(files.check), did: read(files.did) }
      const answer: AttemptAnswer = {
        attempt,
        task: store.task(attempt.taskId),
        result: attempt.result,
        reply: parts.reply?.text ?? null,
        diff: parts.diff?.text ?? null,
        file: parts.file?.text ?? null,
        check: parts.check?.text ?? null,
        did: parts.did?.text ?? null,
        cut: Object.values(parts).some((p) => p?.cut)
      }
      return done(answer)
    }
    case 'tests.judge.list':
      return done(deps.judge.list(req.params.runId))
    case 'tests.judge.get':
      // A run from before its pages were kept: they are read back from its threads now, once.
      await runner.recover(req.params.runId, req.params.taskId)
      return done(deps.judge.get(req.params.runId, req.params.taskId))
    case 'tests.judge.file':
      return done(deps.judge.file(req.params.runId, req.params.taskId, req.params.letter, req.params.file, req.params.from))
    case 'tests.judge.set':
      return done(deps.judge.set(req.params.runId, req.params.taskId, req.params.judgment))
    case 'tests.judge.history':
      return done(deps.judge.history(req.params.runId, req.params.taskId))
    case 'tests.reveal':
      return done(deps.judge.reveal(req.params.runId, req.params.taskId))
  }
  return { handled: false }
}

export const ATTEMPT_BLIND = 'blind: an attempt\'s words and its model are shown together only after Reveal on its task; judge it under its letter (tests.judge.get)'

/** A run's read carries no letters: they pair with a model only at Reveal. */
function withoutLetters(run: TestRun): TestRun {
  const { letters: _letters, guestTask: _task, ...rest } = run
  return rest
}
