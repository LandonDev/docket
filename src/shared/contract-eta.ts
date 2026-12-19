import { z } from 'zod'

/**
 * Expected times on the wire (docs/agents/etas.md): when a thread's result
 * and each of its steps is expected, when a batch is done, and what has not
 * started. Every time is an instant (epoch ms). The reader says it, on a
 * 12-hour clock in its own timezone (etaWords.ts); no formatted time ever
 * crosses the wire.
 *
 * The host works them out (src/main/server/eta/): a thread's steps are its
 * task list, the thread may end each task's name with its own minutes ("(40m)"),
 * and the host corrects those from the threads already finished and adds
 * the waits it knows.
 */

/** A wait the host knows of and counted into a time, never a guess. */
export const EtaWaitSchema = z.object({
  /** the gate queue behind `ahead` runs; a usage limit until its reset (`until`); its sibling; a free slot; the batch's steps before it */
  kind: z.enum(['gate-queue', 'limit', 'sibling', 'slot', 'steps']),
  /** how long the wait is expected to hold it from now */
  ms: z.number().int(),
  until: z.number().int().optional(),
  ahead: z.number().int().optional()
})
export type EtaWait = z.infer<typeof EtaWaitSchema>

/** What a time rests on, for the hover (etaWords.ts `basisWords`). */
export const EtaBasisSchema = z.object({
  /** `estimates`: the thread's own minutes, corrected; `history`: finished threads like it and its pace so far; `measured`: a step's own past runs */
  from: z.enum(['estimates', 'history', 'measured']),
  /** how many finished steps or threads stand behind it */
  samples: z.number().int(),
  /** how the thread's own estimates have run: 1.4 is 40% over; absent without estimates */
  ratio: z.number().optional(),
  waits: z.array(EtaWaitSchema).optional(),
  /** its review has no round limit: the far end of the range (`high`) was widened by this many ms for it. Not doubt about the time: a reader of the spread takes it off */
  noLimit: z.number().int().optional(),
  /** the time waits for subagents the thread has out: how many of them have a time, and when the last is due. Absent where its own work ends later than they do */
  agents: z.object({ count: z.number().int(), until: z.number().int() }).optional(),
  /** Renewable Persistent allowance. It never determines a finish. */
  persistent: z.boolean().optional(),
  /** Older hosts used the end of the allowance as the forecast. */
  budget: z.boolean().optional(),
  holds: z.array(z.object({ kind: z.string(), ms: z.number().int(), until: z.number().int().optional(), ahead: z.number().int().optional() })).optional()
})
export type EtaBasis = z.infer<typeof EtaBasisSchema>

/** One expected time and its doubt. No `Eta` at all means no basis: show nothing. */
export const EtaSchema = z.object({
  /** when it is expected; never before `asOf` */
  at: z.number().int(),
  /** the range 8 in 10 land inside */
  low: z.number().int(),
  high: z.number().int(),
  /** when the host worked it out */
  asOf: z.number().int(),
  /** the time it promised has passed with no result: `at` is the new estimate, and this how many ms later than
   *  that promise it is (the slip a reader sets beside the time; never how long the promise is overdue). The
   *  promise is the plan as last told: the first time shown, or the time a move worth telling put in its place
   *  before it passed (the timeline says that move, "Now about 9:30 AM"); once passed it stands until the result */
  slip: z.number().int().optional(),
  /** what hosts before `slip` sent, under two meanings (how long the promise was overdue, then the slip): no
   *  host sends it now and no reader words it, so a number from an older host is never said as the slip */
  late: z.number().int().optional(),
  basis: EtaBasisSchema
})
export type Eta = z.infer<typeof EtaSchema>

/**
 * What a percent done is made of (etaPercent.ts `percentOf`), on the worked clock the times are made on: the work
 * behind it at the instant of the time it rides with (`Eta.asOf`), the whole the estimator expects (that and the
 * middle of what is left), and how many clocks run (a thread's: 1 while it works, 0 stopped or waiting to start; a
 * batch's: its threads at work). The reader counts on from them, so no number goes stale between pushes.
 */
export const EtaProgressSchema = z.object({
  /** ms of work behind it, as of `asOf`: counted back from the host's instant at `rate`, so it may be below zero where the clock stood still for part of the time since */
  worked: z.number().int(),
  /** ms of work expected in all */
  total: z.number().int(),
  rate: z.number().int(),
  /** the percent it held when the time last slipped by less than a move worth telling: it says no less until the work catches up */
  floor: z.number().int().optional()
})
export type EtaProgress = z.infer<typeof EtaProgressSchema>

/** A step not done, in the order of the thread's list. */
export const EtaStepSchema = z.object({
  name: z.string(),
  status: z.enum(['pending', 'in_progress']),
  /** when it is expected to end; absent with no basis */
  at: z.number().int().optional(),
  /** the thread's own estimate for it, in minutes, when it gave one */
  minutes: z.number().optional()
})
export type EtaStep = z.infer<typeof EtaStepSchema>

/**
 * A step the host counts after a thread's own list: its review, and its landing (docs/agents/etas.md "Review and
 * landing from the start"). Parts of the time said, never added to it: runs like it had them, and this says where
 * in the time they lie. Absent where the thread's own list names the step, or where runs like it seldom have one.
 */
export const EtaAfterSchema = z.object({
  kind: z.enum(['review', 'landing']),
  /** `in_progress`: the thread is in it now (a reviewer is out, or it has called to land) */
  status: z.enum(['pending', 'in_progress']),
  /** when it is expected to end; a landing's is the result's own time */
  at: z.number().int().optional(),
  /** a review: how many rounds one like it runs in the middle, never fewer than it has begun */
  rounds: z.number().int().optional()
})
export type EtaAfter = z.infer<typeof EtaAfterSchema>

// Job stages are strings so older readers can ignore a stage they do not know.
export const EtaStageSchema = z.object({
  now: z.string(),
  by: z.string().optional(),
  round: z.number().int().optional(),
  rounds: z.number().optional(),
  cap: z.number().int().optional(),
  between: z.boolean().optional(),
  ends: z.object({ build: z.number().int().optional(), review: z.number().int().optional(), landing: z.number().int().optional() }).optional(),
  /** Show the range in the time's place: thin evidence and a range at most 90 minutes wide (the host's `rangeShown`). */
  weak: z.boolean().optional()
})
export type EtaStage = z.infer<typeof EtaStageSchema>

/** The most steps a thread's time lists. */
export const ETA_STEPS_MAX = 12

/** A thread's result, the step it is on and every step left. */
export const ThreadEtaSchema = EtaSchema.extend({
  /** The last task closed but the turn is still running. */
  finishing: z.boolean().optional(),
  /** the step it is on, with when that ends */
  step: z.object({ name: z.string(), at: z.number().int().optional() }).optional(),
  /** every step not done, ETA_STEPS_MAX at most; `more` counts the rest */
  steps: z.array(EtaStepSchema).optional(),
  more: z.number().int().optional(),
  /** its review and its landing, in that order, where the host counts them after its list */
  after: z.array(EtaAfterSchema).optional(),
  /** a thread that has not started: when it is expected to */
  startAt: z.number().int().optional(),
  /** how far through its run it is (`percentOf(progress, asOf, now)`). Absent where a percent would not mean enough: a thread at work with no task list */
  progress: EtaProgressSchema.optional(),
  job: EtaStageSchema.optional()
})
export type ThreadEta = z.infer<typeof ThreadEtaSchema>

/**
 * A subagent's time, short, for its line under its thread's row on a board (docs/agents/etas.md "Subagents"): when
 * its result is expected, and what its percent is made of (`percentOf(progress, asOf, now)`).
 */
export const AgentEtaSchema = z.object({
  /** The last task closed but the turn is still running. */
  finishing: z.boolean().optional(),
  at: z.number().int(),
  asOf: z.number().int(),
  /** as `Eta.slip` */
  slip: z.number().int().optional(),
  progress: EtaProgressSchema.optional(),
  stage: z.string().optional()
})
export type AgentEta = z.infer<typeof AgentEtaSchema>

/** A thread's time, short, on its own meta: its header, the rail, a notice. */
export const MetaEtaSchema = z.object({
  /** The last task closed but the turn is still running. */
  finishing: z.boolean().optional(),
  at: z.number().int(),
  /** as `Eta.slip` */
  slip: z.number().int().optional(),
  /** the step it is on */
  step: z.string().optional(),
  stage: z.string().optional()
})
export type MetaEta = z.infer<typeof MetaEtaSchema>

/** A thread the master said it will start (`plan_threads`), until it starts. */
export const PlannedThreadSchema = z.object({
  /** the host's id for the entry */
  id: z.string(),
  title: z.string(),
  threadType: z.string().optional(),
  /** what it waits for, in the master's words: titles of threads or steps */
  after: z.array(z.string()).optional(),
  /** the master's own estimate of its length */
  minutes: z.number().optional(),
  /** a run plan's thread (runPlan/): its round's name, "Round 2" where it has none; absent in a one-round plan */
  round: z.string().optional(),
  /** a run plan's thread that names its own model: read for its length in place of the recipe's */
  pick: z.object({ model: z.string(), reasoning: z.string().optional() }).optional()
})
export type PlannedThread = z.infer<typeof PlannedThreadSchema>

/** What has not started, with when it should start and end. */
export const ComingSchema = z.object({
  /** a thread the master will start, or one of the batch's own steps (test, release, publish, deploy) */
  kind: z.enum(['planned', 'step']),
  /** What supplied a planned job's length, history or master. */
  from: z.string().optional(),
  id: z.string(),
  title: z.string(),
  threadType: z.string().optional(),
  /** a run plan's thread: the round it starts in, as `PlannedThread.round` (an old build ignores it) */
  round: z.string().optional(),
  /** a step's kind (`BatchStepSpec.kind`) */
  stepKind: z.string().optional(),
  after: z.array(z.string()).optional(),
  /**
   * A check the batch's rules run after each landing, still owed: it runs once more after the landing of the
   * thread named (`after`: the last one to merge), or after a landing already made (no name). Its `id` is the
   * step's behind `landing:`, since the step itself may be a row already (it ran after an earlier landing).
   */
  landing: z.object({ after: z.string().optional() }).optional(),
  startAt: z.number().int().optional(),
  eta: EtaSchema.optional()
})
export type Coming = z.infer<typeof ComingSchema>

/** The whole batch: when it is done and what has not started, in the order it is expected. */
export const BatchEtaSchema = z.object({
  /** when the batch is done: its slowest path through the running threads, the ones waiting behind them, the planned ones and its steps. Absent with no basis */
  finish: EtaSchema.optional(),
  /**
   * Why there is no finish, where the host knows what holds it: the first thing with no time by name and how many
   * more there are (`no-time`), a step that failed (`failed`), or a name a planned thread waits for that is no
   * thread of the batch (`missing`: the title is that name). Absent with a finish, with nothing left to do, and
   * from a host that does not say.
   */
  heldBy: z.object({ title: z.string(), more: z.number().int(), why: z.enum(['no-time', 'failed', 'missing']) }).optional(),
  /** how far through its work the batch is, over its threads and what is coming, each by its expected work (`percentOf(progress, finish.asOf, now)`); only with a finish */
  progress: EtaProgressSchema.optional(),
  coming: z.array(ComingSchema)
})
export type BatchEta = z.infer<typeof BatchEtaSchema>

/** Why a time moved, for the timeline's line (etaWords.ts `etaMoveWords`). */
export const ETA_MOVE_WHYS = ['step-late', 'step-early', 'more-work', 'less-work', 'gate-failed', 'review-round', 'limit', 'queue', 'late', 'estimate', 'thread-started', 'other'] as const
export const EtaMoveWhySchema = z.enum(ETA_MOVE_WHYS)
export type EtaMoveWhy = z.infer<typeof EtaMoveWhySchema>

/** More detail for readers that know this cause. Older readers still get why. */
export const EtaCauseSchema = z.object({
  kind: z.string(),
  count: z.number().int().optional(),
  titles: z.array(z.string()).max(3).optional(),
  round: z.number().int().optional(),
  score: z.number().optional(),
  why: z.string().optional()
})
export type EtaCause = z.infer<typeof EtaCauseSchema>

/** How long a thing of a known kind has been taking (`eta.usual`): a check, a landing, a review round, a batch step, a command. */
export const UsualSchema = z.object({
  median: z.number().int(),
  low: z.number().int(),
  high: z.number().int(),
  samples: z.number().int()
})
export type Usual = z.infer<typeof UsualSchema>

// ── the tools' shapes (apptools.ts, scripts/app-mcp-bridge.mjs) ───────

export const PLAN_THREADS_TOOL = 'plan_threads'
/** The most threads a master may hold as planned. */
export const PLANNED_MAX = 40
export const PLAN_THREADS_DESCRIPTION =
  "Master only. Your run plan: the threads you will start, in rounds, each with its brief, model, review and computer where they differ from your rules. It waits for his Start; then the host starts each thread itself, in order, and tells you its id. Titles with no brief only list what is coming on the board."
/** Its params' words, shared by the claude tool (contract-runplan.ts `PLAN_THREADS_SHAPE`) and the bridge's copy. */
export const PLAN_THREADS_PARAMS = {
  basedOn: 'The plan rev you last read. Refused when he changed the plan after it: the answer carries his changes.',
  threads:
    'The whole plan: every thread still to start. Each: title, threadType, brief (its first message) or briefPath (a file read once), and where it differs from your rules: round, model with reasoning, review, computer, after (ids or titles it waits for), minutes.',
  rounds: 'With threads: the rounds in order, each {id, name, begins: landed | rest | press}. None: one round.',
  changes: 'In place of threads: add, drop, set, move, addRound, setRound, dropRound. By id, as the last answer gave them.',
  end: 'The end steps you propose, as batch_rules takes them. They wait for his Start with the rest.',
  note: 'One line on why this shape.',
  atOnce: 'At most this many of the plan threads live at once.',
  ifLimited: 'The model to use when one is out.'
} as const

// ── how a finished thread's times went ───────────────────────────────

/** The most told moves a history carries: the newest ones, with a count of those left out (`more`). */
export const PAST_MOVES_MAX = 4

/** A time that was said: when, and the time. `on`: the step the thread was on then. */
export const EtaSaidSchema = z.object({ at: z.number().int(), eta: z.number().int(), on: z.string().optional(), /** the percent done the time was said with, where one was said (etaPercent.ts) */ percent: z.number().int().optional() })

/** A told move of a thread's time: when, from what to what, and why (`step` names the step where one is the cause). */
export const EtaPastMoveSchema = EtaSaidSchema.extend({ was: z.number().int(), why: EtaMoveWhySchema, cause: EtaCauseSchema.optional(), step: z.string().optional() })
export type EtaPastMove = z.infer<typeof EtaPastMoveSchema>

/**
 * The expected times of a thread's last run beside the truth (eta/history.ts), for a thread at rest: the time
 * first said, each told move (the moves the timeline tells: `moved`), and when the run ended, which is when the
 * thread came to rest after its turn, the moment a Landed row's clock says. Instants only: the reader says them
 * in its own zone (etaWords.ts `pastLines`). `kept: false`: this host kept no times for the thread (it ended
 * before the host kept any); then only `finish` may stand. `kept` with no `first`: no time was ever said for it.
 */
export const EtaPastSchema = z.object({
  kept: z.boolean(),
  first: EtaSaidSchema.optional(),
  /** oldest first, the newest `PAST_MOVES_MAX` */
  moves: z.array(EtaPastMoveSchema),
  /** told moves left out, between `first` and `moves` */
  more: z.number().int().optional(),
  finish: z.number().int().optional(),
  job: z.object({ startedAt: z.number().int(), endedAt: z.number().int().optional(), end: z.string().optional(), runs: z.number().int() }).optional()
})
export type EtaPast = z.infer<typeof EtaPastSchema>

// ── the reads ─────────────────────────────────────────────────────────

/** One read for the visible activity rows on one host. Keep the detailed steps and basis on eta.get. */
export const ETA_SUMMARY_LIMIT = 100
export const ActivityTimeSchema = ThreadEtaSchema.pick({
  at: true, low: true, high: true, asOf: true, slip: true, finishing: true, step: true, progress: true
})
export type ActivityTime = z.infer<typeof ActivityTimeSchema>
export const EtaSummarySchema = z.object({
  sessionId: z.string().min(1),
  /** SessionMeta.busySince. Null for a queued thread or a batch whose master is at rest. */
  run: z.number().int().nullable(),
  phase: z.enum(['thread', 'queued', 'review', 'landing', 'finishing', 'batch', 'held']),
  time: ActivityTimeSchema.nullable(),
  latestStep: z.string().optional(),
  heldBy: BatchEtaSchema.shape.heldBy,
  job: EtaStageSchema.optional()
})
export type EtaSummary = z.infer<typeof EtaSummarySchema>
export const EtaSummariesResultSchema = z.object({
  asOf: z.number().int(),
  rows: z.array(EtaSummarySchema).max(ETA_SUMMARY_LIMIT)
})
export type EtaSummariesResult = z.infer<typeof EtaSummariesResultSchema>

/** What `eta.get` answers: a thread's time, null with no basis; and for a batch's thread at rest, how its times went. */
export const EtaGetResultSchema = z.object({ eta: ThreadEtaSchema.nullable(), past: EtaPastSchema.optional() })
export type EtaGetResult = z.infer<typeof EtaGetResultSchema>

/** What `eta.board` answers: every thread of a master's batch on this host that has a time, and the batch's outlook. */
/** Where a thread stands on the host that runs it, said in the same answer as its time: the host that runs its
 *  batch may hold an older record of it. `turn`: the turn it is in, counted from its first message; `landed`:
 *  the turn it last landed in (-1: it landed, in a turn not known). */
export const EtaThreadStateSchema = z.object({ status: z.string(), turn: z.number().int().optional(), landed: z.number().int().optional(), open: z.boolean().optional() })
export const EtaBoardResultSchema = z.object({ threads: z.record(z.string(), ThreadEtaSchema), batch: BatchEtaSchema, states: z.record(z.string(), EtaThreadStateSchema).optional() })
export type EtaBoardResult = z.infer<typeof EtaBoardResultSchema>

/** What `eta.usual` answers. */
export const EtaUsualResultSchema = z.object({ usual: UsualSchema.nullable() })
export type EtaUsualResult = z.infer<typeof EtaUsualResultSchema>

/** One model's own minutes over a window of the report (`eta.report`): the builds that gave minutes for every step, set against what they took. */
export const EtaReportOwnSchema = z.object({
  family: z.string(),
  harness: z.string(),
  /** which words asked for the minutes (the host's ESTIMATE_WORDS_VERSION) */
  words: z.number().int(),
  /** first runs of builds of five minutes or more that came to a clean end, and how many of them gave minutes */
  builds: z.number().int(),
  gave: z.number().int(),
  /** what a run took over what its thread said: the middle, and the 10th and 90th point; null where none gave minutes */
  ratio: z.number().nullable(),
  low: z.number().nullable(),
  high: z.number().nullable(),
  /** the share within twice as said either way, as said and after the host's level as it stood at the run's end */
  within: z.number().nullable(),
  corrected: z.number().nullable()
})
export type EtaReportOwn = z.infer<typeof EtaReportOwnSchema>

/**
 * How a model kept its minutes true over the window (docs/agents/etas.md "Minutes kept true"): how often the host
 * asked it (a line into its turn at a moment it knew more: restate.ts) and how often it then said its minutes
 * again inside a quarter of an hour; how many of its builds restated at all; and, for the restatements of runs
 * that ended in the window, how far the host's reckoning of the work's end was from the end just before and just
 * after, in the middle (the work left alone: no wait, nothing held, so not the time a board showed).
 */
export const EtaReportRestateSchema = z.object({
  family: z.string(),
  harness: z.string(),
  asked: z.number().int(),
  answered: z.number().int(),
  /** first runs of builds of five minutes or more that came to a clean end, and how many of them restated at least once */
  builds: z.number().int(),
  restated: z.number().int(),
  /** restatements set beside their run's end, and the middle miss of the host's reckoning before and after, in ms; null with none */
  judged: z.number().int(),
  before: z.number().int().nullable(),
  after: z.number().int().nullable()
})
export type EtaReportRestate = z.infer<typeof EtaReportRestateSchema>

/** Absolute errors, in minutes for a finish and percentage points for progress. */
const FinishScoreSchema = z.object({ miss: z.number(), withinTen: z.number(), onTime: z.number() })
export const EtaAccuracySchema = z.object({
  scope: z.enum(['board', 'threads', 'persistent', 'agents', 'batches']),
  /** Absent on totals. */
  tier: z.string().optional(),
  family: z.string().optional(),
  finishes: z.number().int(),
  first: FinishScoreSchema.optional(),
  half: FinishScoreSchema.optional(),
  last: FinishScoreSchema.optional(),
  /** One observation nearest each actual active-time mark, within ten points. */
  marks: z.array(z.object({ point: z.number(), runs: z.number().int(), displayed: z.number().int(), miss: z.number() }))
})
export type EtaAccuracy = z.infer<typeof EtaAccuracySchema>

export const EtaJobScoreSchema = z.object({
  scope: z.string(),
  family: z.string().optional(),
  tier: z.string().optional(),
  turns: z.number().int().optional(),
  by: z.string().optional(),
  rounds: z.number().int().optional(),
  jobs: z.number().int(),
  first: FinishScoreSchema.optional(),
  quarter: FinishScoreSchema.optional(),
  half: FinishScoreSchema.optional(),
  threeQuarter: FinishScoreSchema.optional(),
  last: FinishScoreSchema.optional(),
  ratio: z.number().optional(),
  silent: z.number().optional(),
  percent: z.number().optional(),
  marks: z.array(z.object({ point: z.number(), jobs: z.number().int(), miss: z.number() })).optional()
})
export type EtaJobScore = z.infer<typeof EtaJobScoreSchema>

/** How good the times were over the last `days` days, from what the host kept: numbers only (the reader says them: etaReportWords.ts). */
export const EtaReportSchema = z.object({
  accuracy: z.array(EtaAccuracySchema).optional(),
  jobs: z.array(EtaJobScoreSchema).optional(),
  baseline: z.object({ at: z.number(), days: z.number(), jobs: z.array(EtaJobScoreSchema) }).optional(),
  days: z.number().int(),
  own: z.array(EtaReportOwnSchema),
  /** the runs whose times the board kept and that finished in the window (a thread taken up again is two); null with none */
  board: z
    .object({
      runs: z.number().int(),
      /** the share done by the time first said, and by the time last said before the end */
      heldFirst: z.number(),
      heldLast: z.number(),
      /** what a run took from the first time said, over what that time allowed: the middle */
      ratio: z.number().nullable()
    })
    .nullable(),
  /** how often the host started, a day; null where nothing was kept over a day or more */
  bootsPerDay: z.number().nullable(),
  /** how each model kept its minutes true, the most asked first; absent from a host that keeps no such record */
  restate: z.array(EtaReportRestateSchema).optional(),
  /**
   * How true the percent done was, on the runs that ended in the window and were said one: of the looks at which
   * it read near each of `marks` (within ten points), how far through its run the thread truly was (the middle,
   * and the 10th and 90th point); `miss`: the middle distance, in points, over every look. Absent from a host
   * that keeps no such record.
   */
  percent: z
    .object({
      runs: z.number().int(),
      looks: z.number().int(),
      miss: z.number().nullable(),
      marks: z.array(z.object({ said: z.number().int(), looks: z.number().int(), truth: z.number().nullable(), low: z.number().nullable(), high: z.number().nullable() }))
    })
    .optional(),
  plans: z.array(z.object({
    family: z.string(), plans: z.number().int(), staged: z.number().int(), asks: z.number().int(), answered: z.number().int()
  })).optional(),
  /** First forecast miss in minutes in successive weeks. Jobs counts the newer week. */
  drift: z.array(z.object({ family: z.string(), tier: z.string(), was: z.number(), now: z.number(), jobs: z.number().int() })).optional()
})
export type EtaReport = z.infer<typeof EtaReportSchema>

/** What `eta.report` answers: the last 7 days, then the last 30. */
export type EtaReportResult = { reports: EtaReport[] }

// The phone generator reads this subset. Jobs and the comparison window
// belong to desktop Settings. Keep the phone's existing decoder until it
// displays them too (docs/agents/etas-jobs.md).
export const EtaReportResultSchema = z.object({ reports: z.array(EtaReportSchema.omit({ jobs: true, baseline: true, drift: true, plans: true })) })

const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })

export const EtaRequestSchemas = [
  // → EtaGetResult: one root thread's expected result and steps, for its own header.
  request('eta.get', z.object({ sessionId: z.string() })),
  request('eta.summaries', z.object({ sessionIds: z.array(z.string().min(1).max(256)).min(1).max(ETA_SUMMARY_LIMIT) })),
  // → EtaBoardResult: a master's batch in one answer, for a client that does not ask `batch.board`.
  request('eta.board', z.object({ masterId: z.string() })),
  // → EtaUsualResult: how long a thing of a known kind has been taking here: `gate`, `landing`, `review-round`,
  //   `step/<kind>` (a batch step), `command/<its first words>`.
  request('eta.usual', z.object({ kind: z.string().min(1).max(200) })),
  // → EtaReportResult: how good this host's times have been, over 7 and 30 days (Settings, a computer's page).
  request('eta.report', z.object({}))
] as const
