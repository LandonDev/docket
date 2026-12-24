import { z } from 'zod'
import { CATALOG, type ProviderId } from './catalog'

/**
 * Model tests (docs/agents/model-tests.md): a task he would give a real
 * thread, a run of tasks by a lineup of models, and each attempt's result as
 * the host captured it. Pure: the store, the fence, the runner and the
 * capture are under src/main/server/modelTests.
 */

/** The thread types an attempt may run as. A Work thread, a master and a prototype are not among them. */
export const TEST_THREAD_TYPES = ['implementation', 'chat', 'research', 'planning'] as const
export type TestThreadType = (typeof TEST_THREAD_TYPES)[number]

/**
 * The harnesses the fence is proven on (fence.ts). A fenced attempt runs on one of these alone; an attempt with the
 * fence off (his default) runs on any provider he can start a thread on.
 */
export const FENCE_PROVIDERS = ['claude', 'codex'] as const
export type FenceProvider = (typeof FENCE_PROVIDERS)[number]
export const fenceable = (provider: string): boolean => (FENCE_PROVIDERS as readonly string[]).includes(provider)

/**
 * Every provider a seat may name: the catalog's own (wireSchemas.ts `ProviderIdSchema`, which this file cannot import:
 * the wire schemas read the tests' contract). providerEnums.test.ts keeps the two lists equal.
 */
export const SEAT_PROVIDERS = ['claude', 'codex', 'cursor', 'grok', 'opencode', 'pi', 'omp', 'fx', 'muse', 'antigravity'] as const satisfies readonly ProviderId[]

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Invalid id')
/** One shell line the host runs in the scratch copy. */
const command = z.string().min(1).max(2_000)
/** A file inside the scratch copy: relative, never up and out. */
const insidePath = z
  .string()
  .min(1)
  .max(400)
  .refine((p) => !p.startsWith('/') && !p.split(/[\\/]/).includes('..'), 'A path inside the folder')

export const TestStartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('nothing') }),
  /** A checkout on the host that runs the attempt, and the commit the scratch copy stands at. */
  z.object({ kind: z.literal('repo'), repo: z.string().min(1).max(1_000), commit: z.string().regex(/^[0-9a-f]{7,64}$/, 'A commit hash') })
])
export type TestStart = z.infer<typeof TestStartSchema>

/** What a result is: the parts the host captures, the same way for every model. Pictures and a live page are a later slice. */
export const TestResultPartsSchema = z.object({
  reply: z.boolean(),
  diff: z.boolean(),
  /** A file the thread writes in its folder (a plan, a report). */
  file: insidePath.optional(),
  /** A command the host runs after the thread ends; its exit and last lines are kept. */
  check: command.optional()
})
export type TestResultParts = z.infer<typeof TestResultPartsSchema>

/** One seat of a lineup: a model at an effort. */
export const SeatSchema = z.object({
  /** Any provider he can start a thread on; a fenced test takes the `FENCE_PROVIDERS` alone (`fenceProblem`). */
  provider: z.enum(SEAT_PROVIDERS),
  model: z.string().min(1).max(120),
  reasoning: z.string().min(1).max(20),
  context1m: z.boolean().optional()
})
export type Seat = z.infer<typeof SeatSchema>
export const LineupSchema = z.array(SeatSchema).min(1).max(12)

/** A seat's name in a table: two seats of one model at two efforts are two seats. */
export const seatKey = (s: Seat): string => `${s.provider}/${s.model}/${s.reasoning}${s.context1m ? '/1m' : ''}`

export const TestTaskSchema = z.object({
  id,
  title: z.string().min(1).max(200),
  /** The workspace by its synced key (`code:<linkId>`, `job:<sector>`), the same on every computer; null for none. */
  workspace: z.string().max(200).nullable(),
  /** The kind of work, in his words: one of the runbook's kinds, or new words. */
  kind: z.string().min(1).max(80),
  threadType: z.enum(TEST_THREAD_TYPES),
  /** The brief, as he would write it to a real thread. */
  brief: z.string().min(1).max(64_000),
  start: TestStartSchema,
  result: TestResultPartsSchema,
  /** Run by the host in the scratch copy before the thread starts, with the host's own environment; never counted in a model's time. */
  setup: command.optional(),
  /** Add-ons the attempt may use, by id. None unless named. */
  addons: z.array(z.string().min(1).max(120)).max(12),
  /** Kept from the first version's "Allow network" and read by nothing: an attempt has the network unless its test is fenced. */
  network: z.boolean(),
  /**
   * His "Fence attempts": the attempts run inside the sandbox with no network and none of his settings, for a brief
   * made from material he does not trust. Off unless he turns it on (a task saved before the switch reads off).
   */
  fenced: z.boolean().default(false),
  /** The host's environment keys `setup` may read (a registry token an install needs), by name. None unless named. */
  setupKeys: z.array(z.string().regex(/^[A-Z_][A-Z0-9_]{0,63}$/)).max(8),
  /** The workspace's house rules in the brief, with landing taken out. */
  houseRules: z.boolean(),
  /** Left out, the run's lineup applies. */
  lineup: LineupSchema.optional(),
  createdAt: z.number(),
  updatedAt: z.number()
})
export type TestTask = z.infer<typeof TestTaskSchema>

/** What he writes: the host fills the rest from the kind. */
export const TestTaskInputSchema = z.object({
  id: id.optional(),
  title: TestTaskSchema.shape.title,
  workspace: TestTaskSchema.shape.workspace.optional(),
  kind: TestTaskSchema.shape.kind,
  brief: TestTaskSchema.shape.brief,
  threadType: TestTaskSchema.shape.threadType.optional(),
  start: TestStartSchema.optional(),
  result: TestResultPartsSchema.optional(),
  setup: command.nullish(),
  addons: TestTaskSchema.shape.addons.optional(),
  network: z.boolean().optional(),
  /** Left out, a new test takes his default (`RunSettings.fenced`) and a saved one keeps its own. */
  fenced: z.boolean().optional(),
  setupKeys: TestTaskSchema.shape.setupKeys.optional(),
  houseRules: z.boolean().optional(),
  lineup: LineupSchema.nullish()
})
export type TestTaskInput = z.infer<typeof TestTaskInputSchema>

export interface KindDefaults {
  threadType: TestThreadType
  /** Whether the kind starts from a repo at a commit. */
  repo: boolean
  result: TestResultParts
}

/** What a kind fills in when he leaves it out; he edits any of it. A kind in his own words starts as a written answer does. */
export const KIND_DEFAULTS: Readonly<Record<string, KindDefaults>> = {
  'web screen': { threadType: 'implementation', repo: true, result: { reply: true, diff: true } },
  'minecraft feature': { threadType: 'implementation', repo: true, result: { reply: true, diff: true } },
  'written answer': { threadType: 'chat', repo: false, result: { reply: true, diff: false } },
  review: { threadType: 'chat', repo: true, result: { reply: true, diff: false } },
  research: { threadType: 'research', repo: false, result: { reply: true, diff: false } },
  plan: { threadType: 'planning', repo: true, result: { reply: true, diff: false } }
}

export const kindDefaults = (kind: string): KindDefaults => KIND_DEFAULTS[kind.trim().toLowerCase()] ?? KIND_DEFAULTS['written answer']!

/** A saved task from what he wrote: his fields, then the kind's, then the task's as it stood. */
export function taskFrom(input: TestTaskInput, at: number, newId: string, was?: TestTask, defaults: { fenced?: boolean } = {}): TestTask {
  const d = kindDefaults(input.kind)
  const setup = input.setup === undefined ? was?.setup : (input.setup ?? undefined)
  const lineup = input.lineup === undefined ? was?.lineup : (input.lineup ?? undefined)
  return TestTaskSchema.parse({
    id: was?.id ?? input.id ?? newId,
    title: input.title,
    workspace: input.workspace === undefined ? (was?.workspace ?? null) : input.workspace,
    kind: input.kind.trim(),
    threadType: input.threadType ?? was?.threadType ?? d.threadType,
    brief: input.brief,
    start: input.start ?? was?.start ?? { kind: 'nothing' },
    result: input.result ?? was?.result ?? d.result,
    ...(setup ? { setup } : {}),
    addons: input.addons ?? was?.addons ?? [],
    network: false,
    fenced: input.fenced ?? was?.fenced ?? defaults.fenced ?? false,
    setupKeys: input.setupKeys ?? was?.setupKeys ?? [],
    houseRules: input.houseRules ?? was?.houseRules ?? true,
    ...(lineup ? { lineup } : {}),
    createdAt: was?.createdAt ?? at,
    updatedAt: at
  })
}

/** Why a task cannot run as it stands, or null. */
export function taskProblem(task: TestTask): string | null {
  if ((task.result.diff || task.result.check || task.setup) && task.start.kind !== 'repo') return 'A diff, a check and a setup command need a repo at a commit to start from.'
  if (!task.result.reply && !task.result.diff && !task.result.file && !task.result.check) return 'A task needs one thing that counts as its result.'
  return null
}

/** What a fenced test says of the models it cannot take, on the control and at the start of a run. */
export const FENCE_PROVIDERS_LINE = 'A fenced test runs on Claude Code and Codex alone.'
/** What the fence costs, said on its control. */
export const FENCE_NO_NETWORK_LINE = 'Fenced attempts have no network.'
/**
 * The risk of the default, said once where he reads it (the fence's control): with the fence off an attempt is a
 * thread nobody watches, with the access a thread of his has (his New threads settings), on whichever computer
 * runs it (often the box, not the one his window is on).
 */
export const FENCE_OFF_RISK_LINE = 'Off, nobody watches an attempt: a brief made from someone else\u2019s text can act on the computer that runs it as a thread of yours can.'

/** Why a fenced test cannot seat these models, or null: the fence is proven on two harnesses alone. */
export function fenceProblem(task: Pick<TestTask, 'fenced' | 'lineup'>, lineup: readonly Seat[]): string | null {
  if (!task.fenced) return null
  const out = (task.lineup ?? lineup).filter((s) => !fenceable(s.provider))
  if (!out.length) return null
  // By label; a model no catalog here knows is said by its harness, never by its id.
  const names = [...new Set(out.map((s) => (seatName(s) === s.model ? `the ${CATALOG[s.provider]?.label ?? s.provider} model` : seatName(s))))]
  return `${FENCE_PROVIDERS_LINE} Take ${names.join(', ')} out of its models, or turn off Fence attempts.`
}

/** A seat's model as he reads it: the catalog's label, else its id (a model only another computer's catalog knows). */
export const seatName = (s: Pick<Seat, 'provider' | 'model'>): string => CATALOG[s.provider]?.models.find((m) => m.id === s.model)?.label ?? s.model

// ── a run ────────────────────────────────────────────────────────────────

/** His queue settings and his default for the fence. All are his; the defaults keep tests behind real work and wall nothing. */
export const RunSettingsSchema = z.object({
  /** Attempts a run may have live at once (in setup, running or captured): a small ceiling of his. Helpers are `helpers` each. */
  atOnce: z.number().int().min(1).max(8),
  /** An attempt starts only when no real thread waits for a slot and the host has one free. */
  yields: z.boolean(),
  /** The part of each model's room, as it stood when the run began, that the run may use. */
  share: z.number().min(0.05).max(1),
  /** An attempt's time limit in minutes; null is none. */
  minutes: z.number().int().min(1).max(24 * 60).nullable(),
  /** An attempt's helpers run on its own model and effort (a Fable attempt whose work Astra did is no Fable result). Off unless he turns it on. */
  ownModelHelpers: z.boolean(),
  /** Helpers one attempt may have live at once; past it a helper waits in line (scheduler.ts `trialHold`). */
  helpers: z.number().int().min(0).max(4),
  /** Whether a new test starts fenced (`TestTask.fenced`): his default, off. */
  fenced: z.boolean()
})
export type RunSettings = z.infer<typeof RunSettingsSchema>
export const RUN_DEFAULTS: RunSettings = { atOnce: 3, yields: true, share: 0.5, minutes: null, ownModelHelpers: false, helpers: 2, fenced: false }
/** The setting that holds his defaults for a new run, JSON. */
export const RUN_SETTINGS_KEY = 'modelTests.run'

export function runSettingsOf(raw: string | null): RunSettings {
  try {
    const parsed = RunSettingsSchema.partial().safeParse(JSON.parse(raw ?? '{}'))
    return parsed.success ? { ...RUN_DEFAULTS, ...parsed.data } : RUN_DEFAULTS
  } catch {
    return RUN_DEFAULTS
  }
}

export const RUN_STATES = ['running', 'stopped', 'done'] as const
export type RunState = (typeof RUN_STATES)[number]

export interface TestRun {
  id: string
  title: string
  taskIds: string[]
  lineup: Seat[]
  settings: RunSettings
  state: RunState
  /** Seats he skipped for this run (`seatKey`). */
  skipped: string[]
  /** Each seat's room 0..1 when the run began; null where the provider reports none. */
  roomAtStart: Record<string, number | null>
  /** Per task, once its attempts ended: letter → attempt id. Never sent to a window before that task's Reveal. */
  letters?: Record<string, Record<string, string>>
  /** Per task, when he pressed Reveal. */
  revealed?: Record<string, number>
  /**
   * A run this computer makes for another of his (far.ts): the computer that asked, and its task as it sent it. Such
   * a run holds one attempt, is on no list of runs here, and is judged where it was asked.
   */
  guestOf?: string
  guestTask?: TestTask
  createdAt: number
  endedAt: number | null
}

/**
 * An attempt's states. `waiting` holds no thread and no folder; `setup` is the host's own work in the scratch copy;
 * `running` is the thread's; `capturing` the host's again. The last four are ends.
 */
export const ATTEMPT_STATES = ['waiting', 'setup', 'running', 'capturing', 'done', 'failed', 'stopped', 'skipped'] as const
export type AttemptState = (typeof ATTEMPT_STATES)[number]
export const ATTEMPT_ENDS: ReadonlySet<AttemptState> = new Set(['done', 'failed', 'stopped', 'skipped'])
export const ATTEMPT_LIVE: ReadonlySet<AttemptState> = new Set(['setup', 'running', 'capturing'])

/** How a file an attempt made is shown to him (made.ts `kindOf`): drawn in the fence, as a picture, as words, or by its name and size alone. */
export const MADE_KINDS = ['page', 'image', 'markdown', 'text', 'other'] as const
export type MadeKind = (typeof MADE_KINDS)[number]

/** A judged page's own word to its frame: an arrow key it did not use (modelTests/drawn.ts), so letters still turn once he has pressed in it. */
export const MADE_KEY_METHOD = 'tc/judge-key'
/** Its word that the fence kept something from the web out of it, said once. */
export const MADE_WEB_METHOD = 'tc/judge-web'

/** What an attempt keeps at most: files, bytes a file, bytes in all, and how many more it lists by name with nothing kept. */
export const MADE_CAPS = { files: 200, fileBytes: 20 * 1024 * 1024, allBytes: 100 * 1024 * 1024, listed: 200, pages: 60 } as const

/** A file the attempt left in its folder, by its path there. `kept` false: over a cap, so only its name and size are known. */
export interface MadeFile {
  path: string
  size: number
  kind: MadeKind
  kept: boolean
}
/** A page its thread showed (html_render), or drew for itself alone (`draft`, html_preview), in the order it did. */
export interface MadePage {
  /** Its name in the attempt's `pages/`. */
  file: string
  title: string
  size: number
  draft?: boolean
  /** Drawn from parts by the house kit (its version): only such a page may ask the app to copy or to open a picture. */
  kit?: number
}
export interface Made {
  files: MadeFile[]
  pages: MadePage[]
  /** Files past the last one listed. */
  more?: number
  /** It ran before files were kept and wrote some: they went with its folder. */
  lost?: boolean
}

/** What the host kept of one attempt (capture.ts). The words and the patch are files beside it. */
export interface AttemptResult {
  /** The files kept under the attempt's folder, by part. */
  files: { reply?: string; diff?: string; file?: string; check?: string; /** What the thread did, a line per tool call (capture.ts `didOf`). */ did?: string }
  diff: { files: number; additions: number; deletions: number; /** The change was found on a branch or worktree the thread made, not in its folder. */ from?: string } | null
  check: { exit: number | null; tail: string } | null
  /** Time the thread worked, waits left out; and from its start to its end. */
  workedMs: number
  wallMs: number
  tokens: { input: number; output: number } | null
  helpers: number
  compactions: number
  /** It ended its own turn; false when the run's stop or its time limit ended it. */
  stoppedItself: boolean
  /** The files it made and the pages it showed (made.ts), under `files/` and `pages/` beside the words. Absent on a result from before they were kept, until its test is next read. */
  made?: Made
}

export interface TestAttempt {
  id: string
  runId: string
  taskId: string
  seat: Seat
  state: AttemptState
  sessionId: string | null
  /** The scratch folder while it stands. */
  scratch: string | null
  startedAt: number | null
  endedAt: number | null
  /** Why it failed, in one line. */
  error: string | null
  result: AttemptResult | null
  /** Its test was fenced when the run began: kept on the attempt, so a later edit of the test moves no wall. Absent on a row from before the switch: fenced. */
  fenced?: boolean
  /** The computer that ran it, once one took it: said after Reveal, never before. */
  computer?: { id: string; name: string } | null
  /** On another computer: that computer's own run of it (runner.ts `launchFar`). Written with `computer` before the ask goes out. */
  far?: boolean
  /** That computer may still hold it (an ask or a clear that got no answer): it is told to stop and clear it until it answers. */
  farOwes?: boolean
  /** The folder its thread worked in and its computer's home folder: put out of its words in the blind read, since a path says which computer ran it. */
  folder?: string
  home?: string
}

/** Whether an attempt runs inside the fence: its own record, and fenced when the record does not say. */
export const attemptFenced = (a: Pick<TestAttempt, 'fenced'>): boolean => a.fenced !== false


/** The attempts a run makes: each task by each seat of its lineup, in task order then seat order. */
export function attemptsOf(tasks: readonly TestTask[], lineup: readonly Seat[]): { taskId: string; seat: Seat; fenced: boolean }[] {
  return tasks.flatMap((task) => (task.lineup ?? lineup).map((seat) => ({ taskId: task.id, seat, fenced: task.fenced === true })))
}

// ── the queue's rule ─────────────────────────────────────────────────────

export interface SeatRoom {
  /** Room 0..1 now in the tightest window that applies, on the account with the most; null when the provider reports none. */
  left: number | null
  /** The model is out on every account, and when it comes back if known. */
  limited: boolean
  opensAt: number | null
}

export interface QueueFacts {
  settings: RunSettings
  /** The run's waiting attempts, in order. */
  waiting: readonly Pick<TestAttempt, 'id' | 'seat'>[]
  /** Attempts of any run that hold a thread or a folder now. */
  live: number
  /** The seat of the attempt this run started last. */
  lastSeat: string | null
  skipped: ReadonlySet<string>
  roomAtStart: Readonly<Record<string, number | null>>
  room(seat: Seat): SeatRoom
  /** Real threads waiting for a slot on this host. */
  realQueued: number
  /** Slots the host's running cap has free. */
  freeSlots: number
  memoryLow: boolean
}

/** `computer`: what is left waits for a computer that is away. */
export type QueueHold = 'at-once' | 'real-work' | 'no-slot' | 'memory' | 'room' | 'computer'
export type QueueMove = { start: string } | { hold: QueueHold; seats?: string[] } | { idle: true }

/** Whether a seat may take another attempt: it has room now, and the run has not used its share of the room it began with. */
export function seatOpen(seat: Seat, facts: Pick<QueueFacts, 'settings' | 'roomAtStart' | 'room'>): boolean {
  const now = facts.room(seat)
  if (now.limited) return false
  const began = facts.roomAtStart[seatKey(seat)]
  // No report at the start or now: nothing to hold a share against, so it runs (the estimate says "not known").
  if (began == null || now.left === null) return true
  return began - now.left < facts.settings.share * began
}

/**
 * The run's next move. In order: the cap on attempts at once; real work first (a real thread queued, the host's cap
 * full, or memory low holds every attempt); then the next waiting attempt whose seat has room, taken round-robin so
 * one slow or limited model never holds the others.
 */
export function nextMove(facts: QueueFacts): QueueMove {
  const waiting = facts.waiting.filter((a) => !facts.skipped.has(seatKey(a.seat)))
  if (!waiting.length) return { idle: true }
  if (facts.live >= facts.settings.atOnce) return { hold: 'at-once' }
  // Memory is the box's tight resource: never a setting of his to wave, whatever `yields` says.
  if (facts.memoryLow) return { hold: 'memory' }
  // One slot stays free for real work: an attempt never takes the host's last.
  if (facts.freeSlots <= 1) return { hold: 'no-slot' }
  if (facts.settings.yields && facts.realQueued > 0) return { hold: 'real-work' }
  const seats = [...new Set(waiting.map((a) => seatKey(a.seat)))]
  const from = facts.lastSeat === null ? -1 : seats.indexOf(facts.lastSeat)
  const order = [...seats.slice(from + 1), ...seats.slice(0, from + 1)]
  const shut: string[] = []
  for (const key of order) {
    const next = waiting.find((a) => seatKey(a.seat) === key)!
    if (seatOpen(next.seat, facts)) return { start: next.id }
    shut.push(key)
  }
  return { hold: 'room', seats: shut }
}

// ── the estimate ─────────────────────────────────────────────────────────

export interface EstimateFacts {
  /** Median worked time of that seat's model on that thread type in real work; null with no history. */
  workedMs(seat: Seat, threadType: TestThreadType): number | null
  /** Median tokens (in and out) of earlier attempts of that kind on that seat; null before any. */
  tokens(seat: Seat, kind: string): number | null
  room(seat: Seat): SeatRoom
  /** The size of a task's repo on disk; null when it has none or it cannot be read. */
  repoBytes(task: TestTask): number | null
}

export interface SeatEstimate {
  seat: Seat
  attempts: number
  /** Worked minutes summed over the seat's attempts; null when any of them has no history. */
  minutes: number | null
  /** Attempts with no history to estimate from. */
  noHistory: number
  /** Tokens summed; null when unknown for any attempt. */
  tokens: number | null
  room: SeatRoom
  /** The room the run may take from this seat (its share of what is left); null when nothing is reported. */
  mayTake: number | null
}

export interface RunEstimate {
  attempts: number
  seats: SeatEstimate[]
  /** Wall minutes: worked time over attempts at once. Null when no attempt has history. */
  minutes: number | null
  /** Attempts left out of `minutes` for want of history. */
  noHistory: number
  /** Scratch copies standing at once, at most. */
  diskBytes: number | null
}

/** What a run will take, shown before he starts it. Nothing here is a forecast of window use: providers report percent only. */
export function estimateRun(tasks: readonly TestTask[], lineup: readonly Seat[], settings: RunSettings, facts: EstimateFacts): RunEstimate {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const seats = new Map<string, SeatEstimate & { ms: number; tok: number; tokUnknown: boolean }>()
  for (const { taskId, seat } of attemptsOf(tasks, lineup)) {
    const task = byId.get(taskId)!
    const key = seatKey(seat)
    let row = seats.get(key)
    if (!row) {
      const room = facts.room(seat)
      row = { seat, attempts: 0, minutes: null, noHistory: 0, tokens: null, room, mayTake: room.left === null ? null : room.left * settings.share, ms: 0, tok: 0, tokUnknown: false }
      seats.set(key, row)
    }
    row.attempts++
    const ms = facts.workedMs(seat, task.threadType)
    if (ms === null) row.noHistory++
    else row.ms += ms
    const tok = facts.tokens(seat, task.kind)
    if (tok === null) row.tokUnknown = true
    else row.tok += tok
  }
  const rows = [...seats.values()].map(({ ms, tok, tokUnknown, ...row }) => ({
    ...row,
    minutes: row.noHistory ? null : Math.round(ms / 60_000),
    tokens: tokUnknown ? null : tok,
    ms
  }))
  const attempts = rows.reduce((n, r) => n + r.attempts, 0)
  const noHistory = rows.reduce((n, r) => n + r.noHistory, 0)
  const ms = rows.reduce((n, r) => n + r.ms, 0)
  const sizes = tasks.map((t) => facts.repoBytes(t)).filter((n): n is number => n !== null).sort((a, b) => b - a)
  return {
    attempts,
    seats: rows.map(({ ms: _ms, ...row }) => row),
    minutes: noHistory === attempts ? null : Math.round(ms / 60_000 / Math.max(1, Math.min(settings.atOnce, attempts))),
    noHistory,
    // The largest repos, as many as stand at once.
    diskBytes: sizes.length ? sizes.slice(0, settings.atOnce).reduce((a, b) => a + b, 0) : null
  }
}

export interface RunProgress {
  /** Before he revealed every task: each seat's `done` counts its ended attempts, and its time, tokens, failures and room are null. */
  blind: boolean
  total: number
  done: number
  failed: number
  live: number
  waiting: number
  /** By seat, from what its finished attempts really cost: the rest of the run at that rate. */
  seats: {
    seat: Seat
    total: number
    done: number
    failed: number
    live: number
    waiting: number
    /** Median worked ms of its finished attempts; null before the first, and while blind. */
    workedMs: number | null
    /** Null while blind. */
    tokens: number | null
    /** Room used since the run began, 0..1; null where nothing is reported. */
    roomUsed: number | null
    /** Room the whole run will have used at this rate; null before the first attempt ends or with nothing reported. */
    roomAtThisRate: number | null
  }[]
  /** Wall minutes left at the measured rate; null before any attempt ended. */
  minutesLeft: number | null
}

const median = (values: number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** The estimate restated from what the run's attempts cost so far: a measured rate, never a forecast. */
export function progressOf(run: Pick<TestRun, 'lineup' | 'settings' | 'roomAtStart'>, attempts: readonly TestAttempt[], room: (seat: Seat) => SeatRoom, opts: { blind?: boolean } = {}): RunProgress {
  const seats = new Map<string, TestAttempt[]>()
  for (const a of attempts) seats.set(seatKey(a.seat), [...(seats.get(seatKey(a.seat)) ?? []), a])
  let msLeft = 0
  let known = false
  const rows = [...seats.values()].map((list) => {
    const seat = list[0]!.seat
    const done = list.filter((a) => a.state === 'done')
    const ended = list.filter((a) => ATTEMPT_ENDS.has(a.state)).length
    const workedMs = median(done.map((a) => a.result?.workedMs ?? 0))
    const waiting = list.filter((a) => a.state === 'waiting').length
    const live = list.filter((a) => ATTEMPT_LIVE.has(a.state)).length
    if (workedMs !== null) {
      known = true
      msLeft += workedMs * (waiting + live)
    }
    const began = run.roomAtStart[seatKey(seat)]
    const now = room(seat).left
    const roomUsed = began == null || now === null ? null : Math.max(0, began - now)
    return {
      seat,
      total: list.length,
      done: done.length,
      failed: list.filter((a) => a.state === 'failed').length,
      live,
      waiting,
      workedMs,
      tokens: done.reduce((n, a) => n + (a.result?.tokens ? a.result.tokens.input + a.result.tokens.output : 0), 0),
      roomUsed,
      roomAtThisRate: roomUsed === null || !ended ? null : Math.min(1, (roomUsed / ended) * list.length)
    }
  })
  const count = (state: (a: TestAttempt) => boolean): number => attempts.filter(state).length
  // Blind: a seat says only how far it is, its ended attempts done or not as one count.
  const shown = opts.blind ? rows.map((r) => ({ ...r, done: r.done + r.failed, failed: 0, workedMs: null, tokens: null, roomUsed: null, roomAtThisRate: null })) : rows
  return {
    blind: !!opts.blind,
    total: attempts.length,
    done: count((a) => a.state === 'done'),
    failed: count((a) => a.state === 'failed'),
    live: count((a) => ATTEMPT_LIVE.has(a.state)),
    waiting: count((a) => a.state === 'waiting'),
    seats: shown,
    minutesLeft: known ? Math.round(msLeft / 60_000 / run.settings.atOnce) : null
  }
}

// ── judging (blind) ──────────────────────────────────────────────────────

/** A task's attempts as he sees them: letters, a shuffle made once per task and kept on the run. */
export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const letter = z.string().regex(/^[A-Z]$/, 'A letter')

/** Letters for these attempts, in an order `random` draws (Fisher–Yates); A is never the first attempt by rule. */
export function lettersFor(attemptIds: readonly string[], random: () => number = Math.random): Record<string, string> {
  const ids = [...attemptIds]
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
  }
  return Object.fromEntries(ids.slice(0, LETTERS.length).map((id, i) => [LETTERS[i]!, id]))
}

/**
 * One judgement of one task, as he saves it: part done is a judgement too. A rank per letter, 1 best; two letters
 * with one rank are a tie; a letter with none is not ranked yet. Picks are the better ones when he does not rank.
 */
export const JudgmentInputSchema = z.object({
  ranks: z.record(letter, z.number().int().min(1).max(26)),
  picks: z.array(letter).max(26).default([]),
  unusable: z.array(letter).max(26).default([]),
  /** His reason for the task. */
  reason: z.string().max(8_000).default(''),
  /** A note on one letter. */
  notes: z.record(letter, z.string().max(4_000)).default({})
})
export type JudgmentInput = z.infer<typeof JudgmentInputSchema>

export interface Judgment extends JudgmentInput {
  runId: string
  taskId: string
  /** Each save is a new revision; old ones are kept. */
  rev: number
  at: number
  /** Saved before that task's Reveal. */
  blind: boolean
  /** Every letter ranked or marked unusable. */
  complete: boolean
}

/** Whether a judgement covers every letter of its task. */
export const judgmentComplete = (j: Pick<JudgmentInput, 'ranks' | 'unusable'>, letters: readonly string[]): boolean =>
  letters.length > 0 && letters.every((l) => j.ranks[l] !== undefined || j.unusable.includes(l))

/** Why a judgement does not fit its task's letters, or null. */
export function judgmentProblem(j: JudgmentInput, letters: readonly string[]): string | null {
  const known = new Set(letters)
  const named = [...Object.keys(j.ranks), ...j.picks, ...j.unusable, ...Object.keys(j.notes)]
  const stray = named.find((l) => !known.has(l))
  if (stray) return `${stray} is not one of this task's letters`
  const top = Math.max(0, ...Object.values(j.ranks))
  if (top > letters.length) return `a rank of ${top} with ${letters.length} letters`
  return null
}

/** The words that name a maker or a model: the catalog's labels and ids, and the makers'. A blind result carries none. */
export const MAKER_WORDS: readonly string[] = ['Anthropic', 'Claude Code', 'Claude', 'OpenAI', 'ChatGPT', 'Codex', 'GPT', 'Google', 'Gemini', 'Antigravity', 'Meta AI', 'Muse', 'Cursor', 'Grok', 'xAI', 'Fable', 'Mythos', 'Opus', 'Sonnet', 'Haiku', 'Astra', 'Sol', 'Luna', 'Composer']

const escape = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Makers' names distinct enough to put out even glued to other letters (`CLAUDECODE`, `OpenAIEmbeddings`). */
export const GLUED_MAKERS: readonly string[] = ['Anthropic', 'Claude', 'OpenAI', 'ChatGPT', 'Codex', 'Gemini', 'Antigravity']

/**
 * `text` with every name of a maker or a model put out. `names` are the catalog's ids and labels; only those with
 * a version in them are taken (`gpt-6.3-astra`, `Opus 5.5`), so a common word that is also an id (`auto`, `pi`)
 * stays. A maker's own name goes as a word, and the distinct ones also as the start of any longer token.
 */
export function scrub(text: string, names: readonly string[]): string {
  const words = [...new Set([...names.filter((n) => /\d/.test(n)), ...MAKER_WORDS])].filter((w) => w.length > 1).sort((a, b) => b.length - a.length)
  const version = '(?:[-_ .]?[0-9][0-9a-z.-]*)?'
  const whole = new RegExp(`(?<![A-Za-z0-9])(?:${words.map(escape).join('|')})${version}(?![A-Za-z])`, 'gi')
  const glued = new RegExp(`(?<![A-Za-z0-9])(?:${GLUED_MAKERS.map(escape).join('|')})${version}`, 'gi')
  return text.replace(whole, '[model]').replace(glued, '[model]')
}

/** What stands for a name in code, where `[model]` would break it: one word no page uses, in the case it replaces. */
const CODE_NAMES = { lower: 'somemodel', title: 'SomeModel', upper: 'SOMEMODEL' }
const codeName = (was: string): string => (was === was.toUpperCase() ? CODE_NAMES.upper : /^[A-Z]/.test(was) ? CODE_NAMES.title : CODE_NAMES.lower)

/**
 * `scrub` for code: a script, a stylesheet, a tag's attributes. The same names go, but as one plain word, so a class
 * or a variable named after a maker still reads the same everywhere and the code still runs. A name that is also an
 * everyday word (`cursor`, `sol`, `opus`) goes only where it is written as a name, with a capital: `cursor: pointer`
 * stays. `mark` stands in where nothing runs (a code file he reads).
 */
export function scrubCode(text: string, names: readonly string[], mark?: string): string {
  const by = (words: readonly string[]): string => [...new Set(words)].filter((w) => w.length > 1).sort((a, b) => b.length - a.length).map(escape).join('|')
  const version = '(?:[-_. ]?[0-9]+(?:[.-][0-9]+)*(?![A-Za-z0-9]))?'
  const put = (was: string): string => mark ?? codeName(was)
  const distinct = new RegExp(`(?<![A-Za-z0-9])(?:${by([...names.filter((n) => /\d/.test(n)), ...GLUED_MAKERS])})${version}`, 'gi')
  const capital = MAKER_WORDS.flatMap((w) => [w, w.toUpperCase()])
  const named = new RegExp(`(?<![A-Za-z0-9])(?:${by(capital)})${version}(?![A-Za-z])`, 'g')
  return text.replace(distinct, put).replace(named, put)
}
