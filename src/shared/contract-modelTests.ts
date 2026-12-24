import { z } from 'zod'
import { JudgmentInputSchema, LineupSchema, RunSettingsSchema, SeatSchema, TestTaskInputSchema, type AttemptResult, type Judgment, type MadeKind, type QueueHold, type RunEstimate, type RunProgress, type RunSettings, type TestAttempt, type TestRun, type TestTask } from './modelTests'

/**
 * Model tests on the wire (docs/agents/model-tests.md). The host that keeps
 * them is the settings home (the box): a window on another computer asks it
 * over the link (`'link'` rows in contract-relay.ts). Reads take `read`,
 * writes `admin`, and every write is his own press besides (modelTests/rpc.ts
 * `testsWriteRefusal`): a task may name a command the host runs, so no
 * thread, tool or computer may write one or start a run.
 *
 * Blind by construction: `tests.judge.*` answers letters and results, scrubbed
 * of every model's name, and no model, provider, thread, attempt id, computer,
 * time or tokens. A run's own read (`tests.run.*`) names each attempt's model but
 * carries none of its results' words or shape, and `tests.attempt.get` answers
 * only after he pressed Reveal on that task, so no two reads pair a letter
 * with a model before Reveal.
 */
const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })
const none = z.object({}).strict()
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid id')
const runRef = z.object({ runId: id }).strict()
const runShape = { taskIds: z.array(id).min(1).max(200), lineup: LineupSchema, settings: RunSettingsSchema.partial().optional() }

export const ModelTestsRequestSchemas = [
  request('tests.tasks.list', none),
  request('tests.tasks.set', z.object({ task: TestTaskInputSchema }).strict()),
  request('tests.tasks.remove', z.object({ id }).strict()),
  /** His defaults for a new run's queue. */
  request('tests.settings.get', none),
  request('tests.settings.set', z.object({ settings: RunSettingsSchema.partial() }).strict()),
  /** What a run would take, before it starts: nothing is made. */
  request('tests.run.estimate', z.object(runShape).strict()),
  request('tests.run.start', z.object({ title: z.string().max(200).optional(), ...runShape }).strict()),
  request('tests.run.list', none),
  request('tests.run.get', runRef),
  /** Stops the run's threads and keeps what was captured. */
  request('tests.run.stop', runRef),
  /** Leaves one seat's waiting attempts out of this run. */
  request('tests.run.skip', z.object({ runId: id, seat: SeatSchema }).strict()),
  /** The run, its threads, its scratch copies and its results go. */
  request('tests.run.remove', runRef),
  /** One attempt with its captured words and its model: refused until he pressed Reveal on its task. */
  request('tests.attempt.get', z.object({ attemptId: id }).strict()),
  // ── judging, blind until Reveal (modelTests/judge.ts) ──
  /** The run's tasks as he judges them: letters, how far judged, revealed or not. No model, time or tokens. */
  request('tests.judge.list', runRef),
  /** One task's results under its letters, scrubbed of every model's name, with his latest judgement. */
  request('tests.judge.get', z.object({ runId: id, taskId: id }).strict()),
  /** One file a letter's attempt made, by its place in `BlindResult.files`: words scrubbed, or (`from`) its bytes from there. */
  request('tests.judge.file', z.object({ runId: id, taskId: id, letter: z.string().regex(/^[A-Z]$/), file: z.number().int().min(0).max(1_000), from: z.number().int().min(0).optional() }).strict()),
  /** A judgement, part done or whole: a new revision each save. */
  request('tests.judge.set', z.object({ runId: id, taskId: id, judgment: JudgmentInputSchema }).strict()),
  request('tests.judge.history', z.object({ runId: id, taskId: id }).strict()),
  /** Which model each letter was, with its time and tokens: one task, or every task of the run. */
  request('tests.reveal', z.object({ runId: id, taskId: id.optional() }).strict())
] as const

export type ModelTestsRequest = z.infer<(typeof ModelTestsRequestSchemas)[number]>
export type ModelTestsMethod = ModelTestsRequest['method']

/** The methods that change something or make the host run something: his press alone. */
export const MODEL_TESTS_WRITES: ReadonlySet<ModelTestsMethod> = new Set(['tests.tasks.set', 'tests.tasks.remove', 'tests.settings.set', 'tests.run.start', 'tests.run.stop', 'tests.run.skip', 'tests.run.remove', 'tests.judge.set', 'tests.reveal'])

export const MODEL_TESTS_CAPS: Record<ModelTestsMethod, 'read' | 'admin'> = {
  'tests.tasks.list': 'read',
  'tests.tasks.set': 'admin',
  'tests.tasks.remove': 'admin',
  'tests.settings.get': 'read',
  'tests.settings.set': 'admin',
  'tests.run.estimate': 'read',
  'tests.run.start': 'admin',
  'tests.run.list': 'read',
  'tests.run.get': 'read',
  'tests.run.stop': 'admin',
  'tests.run.skip': 'admin',
  'tests.run.remove': 'admin',
  'tests.attempt.get': 'read',
  'tests.judge.list': 'read',
  'tests.judge.get': 'read',
  'tests.judge.file': 'read',
  'tests.judge.set': 'admin',
  'tests.judge.history': 'read',
  'tests.reveal': 'admin'
}

/** Every method crosses the link to the host that keeps the tests. */
export const MODEL_TESTS_RELAY = Object.fromEntries(Object.keys(MODEL_TESTS_CAPS).map((m) => [m, 'link' as const])) as Record<ModelTestsMethod, 'link'>

export interface TasksAnswer {
  tasks: TestTask[]
}
export interface TaskAnswer {
  task: TestTask
}
export interface RunsAnswer {
  runs: (TestRun & { progress: RunProgress })[]
}
/** Why the run starts nothing right now, in the queue's own terms; null while it may. */
export interface RunHold {
  why: QueueHold
  /** For `room`: the seats that are out, and when the first comes back if known. */
  seats?: string[]
  opensAt?: number | null
}
/** How far one task is, counted: never which model each attempt was. */
export interface TaskProgress {
  taskId: string
  title: string
  total: number
  done: number
  failed: number
  live: number
  waiting: number
}
/**
 * A run as a window reads it: counts by model (`progress.seats`) and counts by task (`tasks`), never both on one row,
 * so no read pairs a task's attempt with its model before Reveal. Each attempt with its model is the host's alone.
 */
export interface RunAnswer {
  run: TestRun
  progress: RunProgress
  tasks: TaskProgress[]
  hold: RunHold | null
}
export interface AttemptAnswer {
  attempt: TestAttempt
  task: TestTask | null
  result: AttemptResult | null
  /** The captured words, each cut at 512 KB with `cut` saying so. */
  reply: string | null
  diff: string | null
  file: string | null
  check: string | null
  /** What its thread did, a line per tool call (capture.ts `didOf`): the record of an attempt nobody watched. */
  did: string | null
  cut: boolean
}
export type EstimateAnswer = RunEstimate
export interface SettingsAnswer {
  settings: RunSettings
}

/** A run moved: an attempt started, ended or waits. Sent to his windows; it names no thread. */
export interface ModelTestsPush {
  push: 'tests.run'
  runId: string
}

/** A page of a letter's: one its thread showed, one it drew for itself (`draft`), or an HTML file it left. Drawn in the fenced frame alone. */
export interface BlindPage {
  /** Scrubbed: the title it was shown under, or the file's path. */
  title: string
  /** A fresh address on the host that keeps the tests; it says nothing of the attempt. */
  url: string
  from: 'shown' | 'draft' | 'file'
  /** Drawn from parts by the house kit. */
  kit: boolean
}
/** Any other file a letter's attempt made. */
export interface BlindFile {
  /** Its place for `tests.judge.file`. */
  file: number
  /** Its path in the folder, scrubbed. */
  name: string
  size: number
  kind: MadeKind
  /** False: over a cap, so nothing but its name and size was kept. */
  kept: boolean
  /** A picture's address. */
  url?: string
}
/** `tests.judge.file`: a file's words, or a piece of its bytes and its whole size. */
export type JudgeFileAnswer = { text: string; cut: boolean } | { dataBase64: string; size: number }

/** One letter's result as he judges it. Nothing in it names the model, the thread or the time. */
export interface BlindResult {
  letter: string
  reply: string | null
  diff: string | null
  file: string | null
  check: { exit: number | null; tail: string } | null
  diffStat: { files: number; additions: number; deletions: number } | null
  /** Its thread stopped on an error or his time limit before it was done. */
  unfinished: boolean
  /** A part was cut at 512 KB. */
  cut: boolean
  /** Its pages, in the order it showed them, then its HTML files. */
  pages: BlindPage[]
  /** Its other files. */
  files: BlindFile[]
  /** Files past the last one listed. */
  moreFiles: number
  /** It ran before files were kept, and the ones it wrote are gone. */
  filesLost: boolean
}

/** What Reveal adds, per letter. */
export interface RevealedSeat {
  /** Its attempt, for `tests.attempt.get` (its record of what it did): answered only now that its task is revealed. */
  attemptId: string
  provider: string
  model: string
  reasoning: string
  /** The computer that ran it, by name; null when none took it. */
  computer: string | null
  /** It ran inside the fence. */
  fenced: boolean
  workedMs: number
  wallMs: number
  tokens: { input: number; output: number } | null
}

export interface JudgeTask {
  runId: string
  taskId: string
  title: string
  kind: string
  brief: string
  results: BlindResult[]
  judgment: Judgment | null
  revisions: number
  /** Null until he pressed Reveal on this task. */
  revealed: Record<string, RevealedSeat> | null
}

export interface JudgeListAnswer {
  runId: string
  tasks: {
    taskId: string
    title: string
    kind: string
    /** Null while some of its attempts still run: it cannot be judged yet. */
    letters: string[] | null
    judged: 'none' | 'part' | 'done'
    revealed: boolean
  }[]
  judged: number
  total: number
}
