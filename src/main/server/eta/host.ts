import { STACK_MAX } from '../gateQueue'
import { passOf } from '@shared/batchPass'
import type { DatabaseSync } from 'node:sqlite'
import type { BatchStep } from '@shared/contract-batch'
import {
  ActivityTimeSchema,
  ETA_SUMMARY_LIMIT,
  type EtaSummariesResult,
  PLANNED_MAX,
  type AgentEta,
  type BatchEta,
  type Eta,
  type EtaMoveWhy,
  type EtaCause,
  type EtaPast,
  type MetaEta,
  type PlannedThread,
  type ThreadEta,
  type Usual, type EtaReport, type EtaProgress, type EtaStage } from '@shared/contract-eta'
import { causeWords, clockWords, durationWords, etaLine, etaMoveWords, etaWords, moveCause, rangeWords, statusTimeClash } from '@shared/etaWords'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { landsBranch, type LandFacts } from '@shared/openedRepos'
import { isSettleReport } from '@shared/session-lifecycle'
import { FENCED_TITLE, fencedSession, sessionScopeOf, titleInLine, wordsReach } from '@shared/work/ids'
import { earliest, moved, settle, threadEta, type KnownWaits, type Shown, type Told } from './estimate'
import { budgeted, FORECAST_BUDGET_MS, ForecastStopped, pass } from './bound'
import { notePlan, whyMoved, type ScheduleGlance as Glance, PLAN_HOLD_MAX_MS, planShape, stands } from './schedule'
import { ESTIMATE_MAX_MINUTES, kindOf, whoOf, type Who } from './kinds'
import { classifyCommand, commandKey } from './commands'
import { STEP_DEFAULT_MS, halfLifeOf, loadStretch, seedOperations } from './operations'
import { percentOf } from '@shared/etaPercent'
import { setJobBrief, setSubBrief } from './like'
import { plansFor, whyAt, type PlanWhy } from './plans'
import { BRIEF_MIN, classLine, jobBrief, MASTER_AGAIN, MASTER_GIVE, roleWords, SUB_ROLE_MIN, subBrief } from './brief'
import { etaReport } from './report'
import { leftOf, Model, phiInv, subKey, SubModel, type Stats } from './model'
import type { RunPlan } from '@shared/runPlan'
import { matchTitle, outlook, sameTitle, sameWords, type Length, type Outlook, type OutlookChild, type OutlookInput } from './outlook'
import { factsOf, learn, REPLAY_MIN_MS } from './replay'
import { askLine, askNow, askedNow, RESUMED_MS, SCOPE_CHARS, type AskEvent, type Asked } from './restate'
import { persistentEta } from './persistent'
import { PERSISTENT_REFRESH_MS, runsPersistent } from '@shared/catalog'
import { Observations } from './observations'
import jobSeed from './jobSeed.json'
import { jobCause } from './job'
import { jobLength, masterEstimate, PlanJudgments, ratioKey, recipeFor, stepKey, stepLength, stepWorkspace } from './jobSchedule'
import { betweenTurns, reviewHistory, type BranchState } from './between'
import { JobHost } from './jobHost'
import { jobsFor, type JobRow, recordJob } from './jobs'
import type { ReviewRule } from '@shared/standingRules'
import { resetOf, slotFor, waitsFor } from './waits'
import { roundsFor, recordRound } from './rounds'
import { EtaHistory } from './history'
import { yieldUntilIdle } from '../stalls'
import { ESTIMATE_WORDS_VERSION, WORK_ROWS, foldRefusal, foldReviewer, foldTrack, isWorking, newTrack, prevWorkSql, REVIEW_ASK_SQL, sawWork, turnAt, workedAt, type Track, type TrackFact } from './track'
import { calibKey, calibrate, JOB_RANGE_Z, landingKey, ownLevel, phaseKey, RANGE_UP_Z, runKey, startLength, workLeft, type Blend, type WorkFacts } from './work'
import seed from './seed.json'

/**
 * The host's expected times (docs/agents/etas.md): one track per root
 * thread, folded from its rows as they are appended; the model, seeded
 * from the threads already finished and taught by every step, run, landing
 * and batch step that ends here; and what is shown, held steady and said
 * to be late when its time passes.
 *
 * Nothing here wakes a thread or raises a notice to the person. A time
 * that moves by a quarter of what was left is one line in its master's
 * timeline and one line the master reads at its next wake.
 */

const MIN = 60_000
const FINISH_GRACE_MS = 30_000
const Z90 = phiInv(0.9)

/** How often every thread still out is looked at again with no row to prompt it. */
export const ETA_TICK_MS = 30_000
/** Looks made back to back with no turn of the loop between them: past this many over `LOOK_CHAIN_MS`, the next waits a turn. */
export const LOOK_CHAIN_MAX = 50
export const LOOK_CHAIN_MS = 200
/** One batch's part of the half-minute look that holds the loop this long has a stall line. */
export const TICK_SLOW_MS = 100
/** The newest samples kept on disk; older ones have long been outweighed. */
const SAMPLES_KEPT = 20_000
/** The newest samples kept of subagents' keys (`sub-…`), apart from the threads': subagents outnumber threads many
 *  times over, and in one window their samples would push out what a thread's time rests on. */
const SUB_SAMPLES_KEPT = 20_000
/** How long a subagent's track is kept once it has come to rest: a follow-up message reads its rows again. */
const SUB_TRACK_REST_MS = 10 * MIN
/** The windows the report is made over, in days. */
const REPORT_DAYS = [7, 30] as const
/** The newest runs and host starts kept for the report (`eta_runs`, `eta_boots`). */
const RUNS_KEPT = 20_000
/** The looks kept for the percent's score: fifty a run at most, so some thousand runs. */
const PERCENTS_KEPT = 60_000
const BOOTS_KEPT = 2_000
/** The newest samples kept of one command key: commands end by the thousand a day, and would else push out everything a thread's time rests on. */
const COMMAND_SAMPLES_KEPT = 300
/** The rows of a thread the track is folded from (the same cut as scripts/eta-history.ts reads). */
export const TRACK_ROWS_SQL = `json_extract(payload, '$.type') IN ('status', 'turn-complete', 'user-text', 'status-update', 'agent-spawned')
  OR (json_extract(payload, '$.type') = 'tool-result' AND length(json_extract(payload, '$.output')) < 400)
  OR (json_extract(payload, '$.type') = 'tool-call' AND json_extract(payload, '$.partial') IS NULL AND json_extract(payload, '$.parentCallId') IS NULL
      AND (json_extract(payload, '$.name') IN ('TodoWrite', 'update_plan', 'TaskCreate', 'TaskUpdate') OR json_extract(payload, '$.name') LIKE '%merge_branch'))`
/** A user message's text is cut to its length and what it says of reviews (track.ts `reviewAsk`): the fold reads no words.
 *  A status carries when the work last showed life before it (`prev`, track.ts `prevWorkSql`; `{events}` is the
 *  table read, db.ts `readRows`), so a stretch a dead harness left "running" is not read as work. */
export const TRACK_PAYLOAD_SQL = `CASE json_extract(payload, '$.type')
  WHEN 'user-text' THEN json_object('type', 'user-text', 'newPass', json_extract(payload, '$.newPass'), 'chars', length(json_extract(payload, '$.text')),
    'directReview', ${REVIEW_ASK_SQL.direct}, 'asks', ${REVIEW_ASK_SQL.asks}, 'noLimit', ${REVIEW_ASK_SQL.noLimit}, 'capped', ${REVIEW_ASK_SQL.capped})
  WHEN 'status' THEN json_set(payload, '$.prev', ${prevWorkSql('{events}')})
  WHEN 'tool-result' THEN json_object('type', 'tool-result', 'callId', json_extract(payload, '$.callId'), 'output', substr(json_extract(payload, '$.output'), 1, 40))
  ELSE payload END`
/** The most rows one track is read from: a longer thread is folded from its first. */
export const TRACK_ROWS_MAX = 50_000
/** The newest gate runs kept for "how long a check has been taking tonight". */
const GATE_RUNS_KEPT = 5
/** The percent done a thread's time is said with at this instant, where it carries one (`ThreadEta.progress`).
 *  `released`: as the told move releases it (its floor off): a move's own line is what lets the percent fall. */
function saidPercent(eta: Pick<Eta, 'at'>, now: number, released = false): number | undefined {
  const t = eta as Partial<Pick<ThreadEta, 'progress' | 'asOf'>>
  return t.progress && t.asOf !== undefined ? percentOf(released ? { ...t.progress, floor: undefined } : t.progress, t.asOf, now) : undefined
}

/** The calls that write a thread's task list: a restatement comes by one of them. */
const TASK_TOOLS: ReadonlySet<string> = new Set(['TaskCreate', 'TaskUpdate', 'TodoWrite', 'update_plan'])
/** A restatement answers an ask that went out this lately. */
const ASK_ANSWER_MS = 15 * MIN
/** The middle of a few lengths. */
const middle = (runs: readonly number[]): number => [...runs].sort((a, b) => a - b)[Math.floor((runs.length - 1) / 2)]
/** The landings kept for the line's reading (`lineWait`): how many, how fresh one must be to count, and how few make a reading. */
const LINE_RECENT_KEPT = 8
const LINE_RECENT_MS = 90 * MIN
const LINE_RECENT_MIN = 3
/** What a run on the merge queue takes with nothing known of any: a landing ahead cost about this at the middle (operations.md §3.2). */
const GATE_RUN_MS = 2.5 * MIN
/** A command shorter than this teaches nothing: nobody waits on it. */
const COMMAND_MIN_MS = 2_000
/** A command the harness moved to the background, or began there: the task its result names. */
const BACKGROUND_ID = /(?:running in (?:the )?background with ID:?\s*|moved to the background \(ID:?\s*|backgrounded[^\n]{0,40}?\bID:?\s+)([A-Za-z0-9_-]+)/
/** The tools that change files in a checkout: after one, its next whole typecheck is the slow kind. */
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'apply_patch'])
/** The commands that change a checkout's tree under it. */
const TREE_MOVES = new Set(['git_rebase', 'git_merge', 'git_pull', 'bun_install'])
const LIMITS = new Set(['rate_limited', 'quota'])

export interface EtasDeps {
  db: DatabaseSync
  /** A thread's decorated meta (registry.get); null when gone. */
  meta(sessionId: string): SessionMeta | null
  /** An indexed row with its failure fold. Avoid decorating a Work root or loading a watching master's batch. */
  summaryMeta?(sessionId: string): SessionMeta | null
  latestPost?(sessionId: string): { line: string; at: number } | null
  /** The master's unarchived root threads here (registry.batchChildren). */
  children(masterId: string): SessionMeta[]
  /** A session's own subagents as the index holds them, undecorated, archived ones too (registry.childRows): which
   *  of them to ask after is read from each one's status alone (`agentsDue`). Absent: the live ones its meta lists. */
  agents?(parentId: string): readonly Pick<SessionMeta, 'id' | 'status' | 'archived'>[]
  /** A session's row as the index holds it, undecorated (registry.rowOf): for a walk up its parents. Absent: `meta`. */
  row?(sessionId: string): Pick<SessionMeta, 'id' | 'parentId'> | null
  /** The threads this batch landed that are archived now: each is done, and a planned thread may still wait for it by title. */
  archived?(masterId: string): { id: string; title: string; at?: number }[]
  /** When the batch was last all done (batch.ts `passFloor`): where its current pass starts. */
  passFloor?(masterId: string): number | null
  /** The rows the track reads, oldest first, read off the loop (TRACK_ROWS_SQL, TRACK_PAYLOAD_SQL). */
  readRows(sessionId: string): Promise<EventRow[]>
  onEvent?(listener: (row: EventRow) => void): () => void
  onMeta?(listener: (meta: SessionMeta) => void): () => void
  /** Whether the master may read a thread of its batch, so its moved time says its title (work/scope.ts `readsNow`). Absent: by `wordsReach`. */
  names?(masterId: string, sessionId: string): boolean
  onRemoved?(listener: (sessionIds: string[]) => void): () => void
  /** How many runs are ahead of the thread's landing in the gate queue; null when it waits for none. */
  gateAhead?(sessionId: string): number | null
  /** The runs ahead of a thread's waiting landing, in order, each with its label and the running one with how long it has run (gateQueue.ts `aheadRuns`); absent: each is priced alike. */
  gateAheadRuns?(sessionId: string): QueueRun[] | null
  /** Every run on the merge queue's line of the thread's repo now, in order (gateQueue.ts `line`): what its landing
   *  still to come would stand behind if it joined now. Another repo's runs are never ahead of it. */
  gateLine?(sessionId: string): QueueRun[]
  /** The host's 1-minute load average; absent or 0: not known, and nothing is stretched by it. */
  load?(): number
  /** How long the thread's own check has been running on the gate queue, in ms; null when it is not the one running. */
  gateRunning?(sessionId: string): number | null
  /** Where a batch step's run stands on the gate queue, by the run's own key (batch.ts `stepRunKey`: the master and the step's id): running and for how long, waiting and behind how many, or not on it. */
  stepQueue?(masterId: string, stepId: string): { running: number } | { ahead: number } | null
  /** The host's slots: its cap and how many are held now (admission.ts `state`), and which threads hold them
   *  (the scheduler's `live`). Without `live`, a thread at work is taken to hold one. */
  slots?(): { cap: number; running: number; live?: ReadonlySet<string> }
  /** Whether a queued thread's `after` sibling is done (then it waits for a slot). */
  afterMet?(meta: SessionMeta): boolean
  /**
   * The scheduler's own line (scheduler.ts `line`): every thread on this host that waits to start, whatever its
   * batch, in the order it admits them, and whether it admits no one now (memory short, or the boot's resume
   * holding every start).
   */
  line?(): { queued: SessionMeta[]; closed: boolean }
  /** Whether a thread's result is a landing the batch's each-landing checks then run after (it works toward a
   *  branch of its own, and the batch merges branches as they finish), as when it last landed, 0 for not yet
   *  (batch.ts `owesChecks`); null when its result is no such landing. One that landed and works again in a later
   *  turn owes a run again: the engine runs the checks after every landing. */
  lands?(masterId: string, thread: LandFacts & { id: string }): number | null
  /** The checks still to start after a landing, by step id in the order they will run, an id once a run in the
   *  line (batch.ts `landingLeft`). */
  landingLeft?(masterId: string): readonly string[]
  /** The batch's steps (batch.ts `stepsOf`). */
  steps?(masterId: string): readonly BatchStep[]
  /** The ids of its steps that run after each landing, not at the batch's end (batch.ts `eachLanding`). */
  eachLanding?(masterId: string): readonly string[]
  /** The id of the step that starts with the one before it, not after it (batch.ts `beside`: the publish and the deploy). */
  beside?(masterId: string): string | null
  /**
   * Whether a thread of a batch here has its result, as the batch's own end reads it (batch.ts `threadDone`): a
   * completed turn, no failure, no subagent still at work, no landing in flight, a sub-master's own batch closed.
   * Absent (a test), the part of that rule a meta alone can say.
   */
  done?(meta: SessionMeta): boolean
  /** The masters with a batch still open (batch.ts `openMasters`). */
  openMasters?(): string[]
  /** Whether one master is among them, read from its batch alone (batch.ts `batchOpen`): every look at a batch asks it. */
  batchOpen?(masterId: string): boolean
  /** One fact for the master's timeline (batchTimeline.ts `eta`). */
  fact?(masterId: string, entry: { at: number; sessionId?: string; title?: string; eta: number; was?: number; why?: EtaMoveWhy; cause?: EtaCause; text?: string }): void
  /** A line the master reads at its next wake, never a turn (registry.whisper). */
  whisper?(masterId: string, line: string): void
  /** A host line for a thread's open turn and no other (registry.whisperLive, `running`): true once it is handed to the model
   *  (Claude Code: at the turn's next tool result, `untilRead`), false when its harness did not take it or the turn
   *  ended before it was read. Nothing is held for either: a line about a task of that turn is never read in the next. */
  ask?(sessionId: string, line: string): Promise<boolean>
  /** Whether the thread's landing is in flight, by the merge service's word (mergeReview.ts `landing`): a call a steer
   *  let go leaves it running. Absent: the track's call out is all that is known. */
  landingLive?(sessionId: string): boolean
  /** The merge queue's line a thread's landing joins (gateQueue.ts `lineName` of its checkout): the newest landings
   *  are kept and read by it, so a slow repo's night says nothing of another's. Absent: one line for all. */
  repoOf?(sessionId: string): string | null
  /** The batch's threads on other hosts as this host last recorded them: `id` is `<environmentId>:<sessionId>`.
   *  `down`: its host is out of reach now, so what it last said is no word on where it stands. */
  farKnown?(masterId: string): { id: string; title: string; status: string; down?: boolean; /** it works toward a branch the batch lands (`landable`) */ lander?: boolean; /** as `lands` answers for a thread here: when it last landed, 0 for not yet, null or absent when its result is no landing that owes checks */ landed?: number | null }[]
  /** Their times, as each one's own host works them out (`eta.board` over the link), by the same id; a host out of
   *  reach answers none. `states`: each thread's state as its own host has it now, in the same answer as its time
   *  (`FarState`): this host's record of a thread may be older than what its host is doing. */
  farTimes?(masterId: string): Promise<{ times: Record<string, ThreadEta>; /** the hosts that answered this read */ answered: readonly string[]; states?: Record<string, FarState>; /** the hosts whose answer says where threads stand (absent: those with a state in `states`) */ stating?: readonly string[] }>
  /** Whether a thread is a master of its own whose batch is not finished (batch.ts `subBatchOpen`): the batch above waits for that batch, not for the thread's own turn. */
  subOpen?(meta: SessionMeta): boolean
  /** How many branches a batch that lands all at once holds for its end now (batch.ts `mergeOwed`); null for a
   *  batch that lands as its threads finish. The end merges them, and those its threads still out will hold, in
   *  one pass once every thread has its result, before the end steps. */
  mergeOwed?(masterId: string): number | null
  /** Whether a thread works toward a branch the batch lands (batch.ts `canLand`); absent, an implementation thread does. */
  landable?(thread: LandFacts): boolean
  /** Local Git evidence for a completed turn. No network or checkout changes. */
  branchState?(thread: SessionMeta): Promise<Exclude<BranchState, 'pending'>>
  /** His timezone, as his desktop last reported it (zone.ts). */
  zone?(): string
  /** A line for the stall log (stalls.ts): a forecast stopped, a chain of looks cut, a slow look. */
  stall?(line: string): void
  now?: () => number
  /** How long a batch step of each kind takes before this host has run one, in ms; absent: the box's own measured table (operations.ts STEP_DEFAULT_MS). */
  stepDefaults?: Record<string, number>
  opensAt?(meta: SessionMeta): number | null
  localDeploy?(): number | 'installed' | null
  reviewRule?(meta: SessionMeta): ReviewRule | null
}

/** One look at a batch: what the outlook was given (the same look can be counted from another moment), what it
 *  said, the batch's threads here and their times, and every thread of the batch by id, here and on other hosts. */
interface Look {
  given: OutlookInput
  out: Outlook
  children: SessionMeta[]
  times: Map<string, ThreadEta | null>
  names: Map<string, string>
}

/** Where a batch's thread stands on the host that runs it, as that host says with its time (`eta.board`'s
 *  `states`): its status, the turn it is in (`Track.turn`), and the turn it last landed in (-1: landed, in a
 *  turn not known). */
export interface FarState {
  open?: boolean
  status: string
  turn?: number
  landed?: number
}

/** A sub-master's time on the board above: its own turn's, and never before its batch's finish. */
function joinEta(own: ThreadEta | null, finish: Eta): ThreadEta {
  // A slip is said only of the row's own promise: the batch's is its own board's to say, and a number borrowed
  // from it would be counted from a plan this row never showed.
  // from it would be counted from a plan this row never showed. Nor is its own turn's: the row has shown now one
  // and now the other, so a slip from the turn's private promise may be from a time the row never gave.
  if (!own) return { at: finish.at, low: finish.low, high: finish.high, asOf: finish.asOf, basis: finish.basis }
  const { slip: _slip, ...rest } = own
  if (own.at >= finish.at) return rest
  return { ...rest, at: finish.at, low: Math.max(own.low, finish.low), high: Math.max(own.high, finish.high) }
}

/** What the batches of one flush share (`flushLooks`): a thread's time does not turn on which batch asks for it. */
class Once {
  readonly metas = new Map<string, SessionMeta | null>()
  readonly lengths = new Map<string, Length | null>()
  /** `due`: the deploy the time was worked out with; `reach`: one due from here on changes nothing in it (`thread`). */
  readonly times = new Map<string, { eta: ThreadEta | null; due: number; reach: number }>()
}

interface Planned extends PlannedThread {
  /** when the master named it */
  at: number
}

interface Shot {
  worked: number
  raw: number
  /** the answer as it was shown, after correction */
  left: number
  /** what was added to the reading for a review with no round limit */
  more?: number
  key: string
  /** the percent done a reader was said with it, before any hold (`percentOf` of the progress sent, its floor left off); absent where none was said */
  pct?: number
}

export class Etas {
  readonly model: Model
  private readonly jobHost: JobHost
  /** The same table as a subagent reads and teaches it: trees of its own, the root threads' behind them (model.ts `SubModel`). */
  private readonly subModel: SubModel
  readonly blend: Blend | null
  /** The weights fitted on finished subagents (the seed's `subBlend`); null: an even hand of the two readings. */
  readonly subBlend: Blend | null
  private readonly tracks = new Map<string, Track>()
  private readonly loading = new Map<string, { done: Promise<void>; live: EventRow[] }>()
  /** by thread: which words asked it for its minutes (`asked`, `eta_words`) */
  private readonly wordsOf = new Map<string, number>()
  /** the threads whose time as last shown was the start table's (`thread`) */
  private readonly startShown = new Set<string>()
  /** by thread: what its percent is made of as last worked out, sent or not (a batch's percent reads it), with the instant it is as of */
  private readonly progress = new Map<string, { progress: EtaProgress; asOf: number }>()
  /** by thread, and by `batch:<master>`: the percent as it last rose, and the time it stood with (`heldProgress`) */
  private readonly percents = new Map<string, { run: number; at: number; asOf: number; late: boolean; sent: EtaProgress; sentAsOf: number; /** when the plan it is judged against was last told (`plan.asOf`) */ toldAt?: number }>()
  /** by thread with its result: how long it worked (`doneWork`) */
  private readonly doneWorked = new Map<string, number>()
  /** by master: which of its batches its percent is of. A batch with no finish ends one, so a batch opened again holds nothing from the last */
  private readonly batchRun = new Map<string, number>()
  /** The subagents this host holds something of (a track, a state heard), each with when it was last heard of:
   *  known without a read of the registry, so the half-minute look passes them by and lets go of the ones long at
   *  rest (`sweepAgents`). */
  private readonly subs = new Map<string, number>()
  /** by session: itself and the threads above it (`lineOf`) */
  private readonly lines = new Map<string, readonly string[]>()
  private readonly shown = new Map<string, Shown<ThreadEta> & { boardPlan?: Told }>()
  private readonly finishes = new Map<string, Shown<Eta>>()
  /** what each master was last told of a thread's time (`''` is the batch's own), and what the thread looked like then */
  private readonly told = new Map<string, { told: Told; glance: Glance }>()
  /** what was said of each batch thread's finish, kept: the time first said, each told move, its end (history.ts) */
  private readonly observations: Observations
  private readonly history: EtaHistory
  /** the answers remembered along each thread's run, with the run they belong to (its start) */
  private readonly shots = new Map<string, { run: number; shots: Shot[] }>()
  /** the minutes a master gave a thread while it was planned */
  private readonly plannedMinutes = new Map<string, number>()
  private readonly planned = new Map<string, Planned[]>()
  private readonly commands = new Map<string, CommandRun & { at: number; load: number }>()
  /** commands that run in the background, by thread and task id */
  private readonly background = new Map<string, CommandRun & { at: number; load: number }>()
  /** by checkout: whether its tree changed since the last whole typecheck there (`commandRun`) */
  private readonly treeChanged = new Map<string, boolean>()
  private readonly stepSeen = new Map<string, string>()
  /** the newest runs on the merge queue, by what each was (`gateKind`), at the length it would have had on a quiet box */
  private readonly gateRuns = new Map<string, number[]>()
  /** What each thread was last asked about its minutes (restate.ts), the asks on their way to a harness, and the kept row of each thread's newest ask until it is answered. */
  private readonly askedOf = new Map<string, Asked>()
  private readonly asking = new Set<string>()
  private readonly askRow = new Map<string, { row: number; at: number; run: number; why: string }>()
  /** What happened to a thread in its run that changes what is left (restate.ts `AskEvent`), and when it last stopped working: by its track, and gone with it. */
  private readonly events = new WeakMap<Track, { run: number; list: AskEvent[]; rest?: number }>()
  /** The threads of each master's batch at its last report, and those it has sent back since (`linesFor`). */
  private readonly reported = new Map<string, { known: Set<string>; back: Set<string> }>()
  /** The newest landings that went through on this host, by the merge queue's line they took (`repoOf`): when each
   *  merged and how long it took from its call. */
  private readonly landings = new Map<string, { at: number; took: number }[]>()
  /** The threads whose time shown counts a line at the merge queue for a landing still to come. */
  private readonly lineShown = new Set<string>()
  private readonly threadListeners = new Set<(sessionIds: string[], together?: boolean, forecast?: { masterId: string; rev: number }) => void>()
  private readonly batchListeners = new Set<(masterId: string, eta: BatchEta, rev: number) => void>()
  /** The number of each batch's forecast as last told: its head carries it, and so do the rows that left with it,
   *  so a reader can hold a row until its head arrives and draw one forecast, never half of one. */
  private readonly revs = new Map<string, number>()
  private readonly finishListeners = new Set<(masterId: string, eta: Eta | null) => void>()
  /** Each master's finish as its listeners last heard it: the time and whether it was late. */
  private readonly finishTold = new Map<string, string>()
  /** Where each batch's plan is counted from: the moment it last moved, and its shape then (schedule.ts). */
  private readonly anchors = new Map<string, { at: number; shape: string }>()
  /** Each root thread's state as last heard (`stateOf`): a change is looked at at once in every batch it may move. */
  private readonly heard = new Map<string, string>()
  /** The far threads last seen on a host out of reach: away until that host answers a read begun after it came back. */
  private readonly farAway = new Set<string>()
  /** How many reads of other hosts had begun when each far thread was last seen out of reach: only a read begun
   *  after that says anything of it since (one that was out when its host dropped carries what it said before). */
  private readonly farLeft = new Map<string, number>()
  private farReads = 0
  /** Each batch's far threads as their own hosts last said they stand. */
  private readonly farStates = new Map<string, Record<string, FarState>>()
  /** The read each far thread's host last answered for it: what is kept of the thread is that answer's. */
  private readonly farAnswered = new Map<string, number>()
  /** the reads in a row a far thread's host, in reach, has not answered */
  private readonly farSilent = new Map<string, number>()
  /** This host's record of each far thread as last seen, and how many reads had begun when it last changed: an
   *  answer to a read begun since is newer than the record, one from before it is not known to be. */
  private readonly farSeen = new Map<string, { status: string; read: number }>()
  /** The batches whose far threads are to be read again once the read that is out has answered. */
  private readonly farWant = new Set<string>()
  /** The turn each thread was in when it last landed (`Track.turn`), noted as the landing is made on the host
   *  that runs the thread and kept in `eta_landed`; -1 where its rows were not read. */
  private readonly landedTurn = new Map<string, number>()
  /** when a landing whose turn could not be named yet was asked for (`renoteLanding`) */
  private readonly landedAsked = new Map<string, number>()
  /** The batches being looked at now: a master and a sub-master that named each other would ask in a circle. */
  private readonly looking = new Set<string>()
  /** How long each batch step's last run on the gate queue took, by the run's key, as the queue said when it
   *  ended: its length is that, never the time since the step began to wait its turn. */
  private readonly stepTook = new Map<string, { ms: number; load: number }>()
  private readonly batchSent = new Map<string, string>()
  /** the times of each batch's threads on other hosts, as their hosts last answered */
  private readonly farTimes = new Map<string, Record<string, ThreadEta>>()
  private samplesSince = 0
  /** how many samples each key has had on this host, whatever they weigh now (a sample's weight fades; that it was judged does not) */
  private readonly judged = new Map<string, number>()
  /** the threads that have taken a planned entry's place, `<masterId>:<thread id>` → the entry's title: each takes one, once */
  private readonly bound = new Map<string, string>()
  /** when each batch's all-at-once landing pass was first seen running with every thread done */
  private readonly landPass = new Map<string, number>()
  /** one look at a batch serves every row of a board answer */
  /** The batches with a read of their far threads' times out (`readFar`). */
  private readonly farReading = new Set<string>()
  /** When each batch's far threads were last asked for (`readFar`): an expired time asks again, never in a loop. */
  private readonly farAsked = new Map<string, number>()
  /** The batches to look at again once this turn's events are in, each with its rows' times as they stood (`lookNow`). */
  private readonly dirty = new Set<string>()
  /** Each batch's rows as they were last told with a forecast (a mark of each time): what a new forecast is set
   *  against. Never the look kept for reads, which a board opened by someone else may have made since. */
  private readonly rowsTold = new Map<string, Map<string, string>>()
  private flushing = false
  /** What a flush has worked out, whoever asked (`flushLooks`); null outside one. */
  private once: Once | null = null
  /** The batches the flush under way has still to tell, each with the rows of it that are to leave (`withForecast`). */
  private readonly toCome = new Map<string, ((rev?: number, also?: readonly string[]) => void)[]>()
  /** How far ahead a deploy's restart would have met the work of the threads timed since `thread` last cleared it. */
  private reach = 0
  private closed = false
  private readonly looks = new Map<string, { at: number; until: number; look: Look; batch: BatchEta }>()
  private readonly now: () => number
  private timer: NodeJS.Timeout | null = null
  private offs: ((() => void) | undefined)[] = []

  constructor(private readonly deps: EtasDeps) {
    this.now = deps.now ?? Date.now
    const file = seed as unknown as { blend: Blend | null; subBlend?: Blend | null; stats: Stats }
    const jobs: Stats = jobSeed
    this.model = new Model({ ...file.stats, ...jobs })
    this.subModel = new SubModel(this.model)
    seedOperations(this.model)
    this.blend = file.blend
    this.subBlend = file.subBlend ?? null
    for (const [kind, ms] of Object.entries(deps.stepDefaults ?? STEP_DEFAULT_MS)) if (!this.model.get(`bstep/${kind}`)) this.model.add(`bstep/${kind}`, ms)
    deps.db.exec(`
      CREATE TABLE IF NOT EXISTS eta_samples (at INTEGER NOT NULL, key TEXT NOT NULL, value REAL NOT NULL);
      CREATE INDEX IF NOT EXISTS eta_samples_at ON eta_samples(at);
      CREATE TABLE IF NOT EXISTS eta_planned (master_id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS eta_landed (session_id TEXT PRIMARY KEY, turn INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS eta_words (session_id TEXT PRIMARY KEY, words INTEGER NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS eta_runs (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, ended_at INTEGER NOT NULL, started_at INTEGER NOT NULL, worked INTEGER NOT NULL,
        type TEXT NOT NULL, family TEXT NOT NULL, tier TEXT, harness TEXT, batch INTEGER NOT NULL, first INTEGER NOT NULL, clean INTEGER NOT NULL, tasks INTEGER NOT NULL,
        said INTEGER, words INTEGER NOT NULL, level REAL, steers INTEGER NOT NULL, rounds INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS eta_runs_at ON eta_runs(ended_at);
      DELETE FROM eta_runs WHERE id NOT IN (SELECT MAX(id) FROM eta_runs GROUP BY session_id, started_at);
      CREATE UNIQUE INDEX IF NOT EXISTS eta_runs_run ON eta_runs(session_id, started_at);
      CREATE TABLE IF NOT EXISTS eta_boots (at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS eta_asks (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, run_started INTEGER NOT NULL, at INTEGER NOT NULL, why TEXT NOT NULL,
        family TEXT NOT NULL, harness TEXT, words INTEGER NOT NULL, answered_at INTEGER);
      CREATE INDEX IF NOT EXISTS eta_asks_at ON eta_asks(at);
      CREATE TABLE IF NOT EXISTS eta_restates (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, run_started INTEGER NOT NULL, at INTEGER NOT NULL, asked INTEGER NOT NULL,
        family TEXT NOT NULL, harness TEXT, words INTEGER NOT NULL, before_eta INTEGER, after_eta INTEGER);
      CREATE INDEX IF NOT EXISTS eta_restates_at ON eta_restates(at);
      CREATE TABLE IF NOT EXISTS eta_percent (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL, said INTEGER NOT NULL, truth INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS eta_percent_at ON eta_percent(ended_at);
      CREATE TABLE IF NOT EXISTS eta_line (at INTEGER NOT NULL, repo TEXT NOT NULL, took INTEGER NOT NULL);
    `)
    // A percent said of a subagent is scored apart from a thread's (`scorePercent`): a column added to a table from before it.
    try {
      deps.db.exec(`ALTER TABLE eta_percent ADD COLUMN sub INTEGER NOT NULL DEFAULT 0`)
    } catch {
      // The column is there.
    }
    // The newest landings by their line, as the landing itself reported them (`landed`): the line's reading starts from
    // them after a restart. Samples kept with no line (`landing/u…`) say nothing of which repo's queue was slow.
    try {
      const kept = deps.db.prepare(`SELECT at, repo, took FROM eta_line WHERE at >= ? ORDER BY at`).all(this.now() - LINE_RECENT_MS) as unknown as { at: number; repo: string; took: number }[]
      for (const r of kept) this.keepLanding(r.repo, { at: r.at, took: r.took })
    } catch {
      // None read: the reading begins with the next landings.
    }
    // The restart ledger: one row a start of the host, so how often it restarts is a fact (the report reads it).
    try {
      deps.db.prepare(`INSERT INTO eta_boots (at) VALUES (?)`).run(this.now())
    } catch {
      // A start not noted is one start.
    }
    for (const r of deps.db.prepare(`SELECT session_id, words FROM eta_words`).all() as unknown as { session_id: string; words: number }[]) this.wordsOf.set(r.session_id, r.words)
    this.observations = new Observations(deps.db, this.now(), (err) => this.failed(err), yieldUntilIdle)
    this.history = new EtaHistory(deps.db, (err) => this.failed(err))
    for (const r of deps.db.prepare(`SELECT session_id, turn FROM eta_landed`).all() as unknown as { session_id: string; turn: number }[]) this.landedTurn.set(r.session_id, r.turn)
    const now = this.now()
    // Commands are kept apart (`cmd/…`, the newest of each key: `prune`), so they never push out what a thread's
    // time rests on. Those once kept by a command's first words (`command/…`) say nothing of a kind, and are not read.
    // A subagent's samples (`sub-…`) are kept apart the same way: in the threads' window they would crowd it out.
    const rows = [
      ...(deps.db.prepare(`SELECT at, key, value FROM eta_samples WHERE key NOT LIKE 'cmd/%' AND key NOT LIKE 'command/%' AND key NOT LIKE 'sub-%' ORDER BY at DESC LIMIT ${SAMPLES_KEPT}`).all() as unknown as { at: number; key: string; value: number }[]),
      ...(deps.db.prepare(`SELECT at, key, value FROM eta_samples WHERE key LIKE 'sub-%' ORDER BY at DESC LIMIT ${SUB_SAMPLES_KEPT}`).all() as unknown as { at: number; key: string; value: number }[]),
      ...(deps.db
        .prepare(`SELECT at, key, value FROM (SELECT at, key, value, row_number() OVER (PARTITION BY key ORDER BY at DESC) AS place FROM eta_samples WHERE key LIKE 'cmd/%') WHERE place <= ${COMMAND_SAMPLES_KEPT}`)
        .all() as unknown as { at: number; key: string; value: number }[])
    ].sort((a, b) => b.at - a.at)
    for (const r of rows.reverse()) {
      // A merge-queue run kept before runs were kept by kind and set to a quiet box's length: read by nothing.
      if (r.key === 'gate') continue
      // A master's minutes were first kept under the step ratios' tree: read under their own.
      const key = r.key.replace(/^ratio\/thread\//, 'planRatio/')
      this.model.add(key, r.value, Math.pow(0.5, Math.max(now - r.at, 0) / halfLifeOf(key)))
      this.judged.set(key, (this.judged.get(key) ?? 0) + 1)
    }
    for (const r of deps.db.prepare(`SELECT master_id, json FROM eta_planned`).all() as unknown as { master_id: string; json: string }[]) {
      try {
        this.planned.set(r.master_id, JSON.parse(r.json) as Planned[])
      } catch {
        // A row that does not read is dropped at the next write.
      }
    }
    this.jobHost = new JobHost(deps, this.model, (key, value) => this.sample(key, value), j => this.jobEnded(j), id => this.touch([id]))
  }

  // ── following the host ──────────────────────────────────────────────

  attach(): () => void {
    if (this.timer) return () => this.detach()
    // Nothing here may throw into the registry: a time is never worth a thread's row.
    const guard =
      <A extends unknown[]>(fn: (...args: A) => void) =>
      (...args: A): void => {
        try {
          fn(...args)
        } catch (err) {
          this.failed(err)
        }
      }
    this.offs = [
      roundsFor(this.deps.db).onReading(ids => this.touch(ids)),
      this.deps.onEvent?.(guard((row) => this.onRow(row))),
      this.deps.onMeta?.(guard((meta) => this.onMeta(meta))),
      this.deps.onRemoved?.(guard((ids) => this.forget(ids)))
    ]
    setImmediate(guard(() => { if (!this.closed) this.settleResting() })).unref()
    this.timer = setInterval(guard(() => this.tickSliced()), ETA_TICK_MS)
    this.timer.unref?.()
    return () => this.detach()
  }

  private lastFailure = 0
  private failed(err: unknown): void {
    const now = this.now()
    if (now - this.lastFailure < 60_000) return
    this.lastFailure = now
    console.warn(`[eta] ${err instanceof Error ? err.message : String(err)}`)
  }

  private onMeta(meta: SessionMeta): void {
    this.forgetShared()
    if (meta.parentId) return this.onAgentMeta(meta)
    if (meta.archived) {
      recordJob(this.deps.db, jobs => jobs.closed(meta.id, 'archive', this.now()))
      // An archived thread has no row to time: its track goes, and is read again if it comes back.
      this.progress.delete(meta.id)
      this.percents.delete(meta.id)
      this.tracks.delete(meta.id)
      this.loading.delete(meta.id)
      this.shown.delete(meta.id)
      this.shots.delete(meta.id)
      this.jobHost.forget(meta.id)
      this.branches.delete(meta.id)
      // What rested on it is looked at again, once: a thread that waited for it waits no more, and a batch it
      // held open with no time has one now. A batch's own thread is known to it whether or not its state was ever
      // pushed here (one stopped since before the host started); any other counts only if it was heard of.
      const was = this.heard.get(meta.id)
      if (meta.masterId) this.heard.set(meta.id, ARCHIVED)
      else this.heard.delete(meta.id)
      if (was !== ARCHIVED && (was !== undefined || meta.masterId)) this.lookAround(meta)
      return
    }
    // A status no row of the feed carried: the track takes it, at the time the meta came, so the worked clock stops
    // and starts with the thread. Not at once: the registry tells a settle's meta before its row, and the row is the
    // owner's word (it carries his Stop, which the meta cannot). So the meta's status waits until this turn's rows
    // are in, and a status row that comes first takes its place (`pendingStatus`, `onRow`).
    const track = this.tracks.get(meta.id)
    if (track && !this.loading.has(meta.id)) {
      const pending = this.pendingStatus.get(meta.id)
      const last = pending?.[pending.length - 1]?.status ?? track.status
      if (last !== meta.status) {
        this.pendingStatus.set(meta.id, [...(pending ?? []), { status: meta.status, at: Math.max(this.now(), track.at) }])
        if (!pending) queueMicrotask(() => this.statusFromMeta(meta.id, track))
      }
    }
    // A thread that joined a batch under a planned title takes the entry's place.
    if (meta.masterId) this.bind(meta.masterId, meta.id, meta.title)
    this.touch([meta.id])
    // A thread that stops, starts, asks him, fails or meets a limit changes what a batch can say, as one archived
    // does (above): each batch it may move is looked at now, with the change, so a time that rested on it is
    // moved or taken away in the same breath as its row.
    const state = stateOf(meta)
    const was = this.heard.get(meta.id)
    this.heard.set(meta.id, state)
    if (was !== state) this.lookAround(meta)
  }

  /**
   * A subagent's meta: its track takes a status no row carried, as a root thread's does, and its own time and the
   * time of every thread above it are looked at again (`touch`): the thread that waits for it finishes no sooner.
   * It is in no batch of its own, so nothing of a batch is bound or heard here; a change of its state moves the
   * batch of the thread at its top through that thread's row.
   */
  private onAgentMeta(meta: SessionMeta): void {
    if (meta.archived) {
      this.loading.delete(meta.id)
      const was = this.heard.has(meta.id)
      this.dropAgent(meta.id)
      // The thread above waited for it, or showed its time: looked at again, once.
      if (was) this.touch([meta.id])
      this.agentLeft(meta.id)
      return
    }
    this.subs.set(meta.id, this.now())
    const track = this.tracks.get(meta.id)
    if (track && !this.loading.has(meta.id)) {
      const pending = this.pendingStatus.get(meta.id)
      const last = pending?.[pending.length - 1]?.status ?? track.status
      if (last !== meta.status) {
        this.pendingStatus.set(meta.id, [...(pending ?? []), { status: meta.status, at: Math.max(this.now(), track.at) }])
        if (!pending) queueMicrotask(() => this.statusFromMeta(meta.id, track))
      }
    }
    const state = stateOf(meta)
    const was = this.heard.get(meta.id)
    if (was === state) return
    this.heard.set(meta.id, state)
    this.touch([meta.id])
    // It left its work with no report to the thread above (its watch ended: `isSettleReport` says which moves send
    // one). A move that does send one wakes that thread, whose own next turn is the end of its run: nothing is
    // written here, or its finish would be said a turn early and its one result read as two runs.
    const before = was?.slice(0, was.indexOf('\u0000')) as SessionMeta['status'] | undefined
    if (!isWorking(meta.status) && !isSettleReport(before, meta.status)) this.agentLeft(meta.id)
  }

  /**
   * A subagent left its work and no report of it wakes the thread above (its watch ended, or it was archived). A
   * batch thread above it that was at rest behind it after a completed turn had no finish written while it was
   * out (`unended`); if no subagent of it is out now, its result is in as of this moment, and nothing else will
   * say so: the thread is never woken to end a run of its own.
   */
  private agentLeft(sessionId: string): void {
    for (const id of this.lineOf(sessionId).slice(1)) {
      const track = this.tracks.get(id)
      if (!track?.rest?.turned || !this.history.plan(id)) continue
      const above = this.deps.meta(id)
      if (!above || above.archived || (above.status !== 'idle' && above.status !== 'done')) continue
      this.ended(above, Math.max(this.now(), track.rest.at))
    }
  }

  /** Everything kept of a subagent goes: its track is read from its rows again if it is ever asked after. */
  private dropAgent(sessionId: string): void {
    this.observations.forget(sessionId)
    this.tracks.delete(sessionId)
    this.progress.delete(sessionId)
    this.percents.delete(sessionId)
    this.shown.delete(sessionId)
    this.shots.delete(sessionId)
    this.startShown.delete(sessionId)
    this.lineShown.delete(sessionId)
    this.pendingStatus.delete(sessionId)
    this.heard.delete(sessionId)
    this.subs.delete(sessionId)
  }

  /**
   * The subagents long at rest are let go (`SUB_TRACK_REST_MS` past their last row): a host starts thousands a
   * day and archives few, and what is kept of each would else be held, and looked up, for the host's life. Never
   * one at work, one whose rows are being read, or one at rest with subagents of its own still out (the thread
   * above may be waiting behind it).
   */
  private sweepAgents(now: number): void {
    for (const [id, heardAt] of [...this.subs]) {
      const track = this.tracks.get(id)
      if (this.loading.has(id) || (track && isWorking(track.status))) continue
      if (now - Math.max(track?.at ?? 0, heardAt) < SUB_TRACK_REST_MS) continue
      if (this.agentsOut({ id, background: null })) continue
      this.dropAgent(id)
    }
  }

  /** The statuses a thread's meta told that no row has carried yet, each with when it came (`onMeta`). */
  private readonly pendingStatus = new Map<string, { status: string; at: number }[]>()

  /** The meta's statuses that no row carried by the end of their turn of events: the track takes them, in order. */
  private statusFromMeta(sessionId: string, track: Track): void {
    const pending = this.pendingStatus.get(sessionId)
    this.pendingStatus.delete(sessionId)
    if (!pending || this.closed || this.tracks.get(sessionId) !== track || this.loading.has(sessionId)) return
    try {
      for (const p of pending) {
        if (track.status === p.status) continue
        const facts = foldTrack(track, { type: 'status', status: p.status }, Math.max(p.at, track.at))
        if (facts.length) this.learned(sessionId, facts)
      }
      this.touch([sessionId])
    } catch (err) {
      this.failed(err)
    }
  }

  /** The batches a thread's change may move, each looked at now: its own, and every open one with a thread still to start or a thread its master will start, which may wait for this one or for the slot it holds. */
  private lookAround(meta: Pick<SessionMeta, 'masterId'>): void {
    for (const id of this.around(meta.masterId ? [meta.masterId] : [])) this.lookNow(id)
  }

  /** `own`, and with them every open batch whose times rest on a slot here: one with a thread waiting to start, or with a plan. */
  private around(own: readonly string[]): Set<string> {
    const batches = new Set<string>(own)
    for (const id of new Set([...(this.deps.openMasters?.() ?? []), ...this.planned.keys()])) {
      if (!batches.has(id) && (this.planned.has(id) || this.deps.children(id).some((c) => c.status === 'queued' && !c.archived))) batches.add(id)
    }
    return batches
  }

  /** Only the engine can declare a whole batch finished. */
  batchFinished(masterId: string, at: number): void {
    this.observations.finish(masterId, null, at, null)
    recordJob(this.deps.db, jobs => jobs.batchClosed(masterId, at))
  }

  /**
   * Something every batch's times may rest on has moved with no thread's state changing: the merge queue (who is
   * ahead, how long a run takes) or the checks still to start after a landing (`masterId`: that batch alone).
   * Each open batch is looked at now, and whoever follows its times is told.
   */
  waitsChanged(masterId?: string): void {
    this.forgetShared()
    const open = masterId ? [masterId] : [...new Set([...(this.deps.openMasters?.() ?? []), ...this.planned.keys()])]
    for (const id of open) {
      try {
        this.lookNow(id)
      } catch (err) {
        this.failed(err)
      }
    }
  }

  /**
   * One batch looked at again outside the tick. What was kept of it goes now, so whoever reads its times next
   * reads a fresh look; whoever follows them is told once the events of this turn are in, however many they were
   * (a step's end, the queue's move and the next step's start come in one burst): one look, and one forecast.
   */
  private lookNow(masterId: string): void {
    this.dirty.add(masterId)
    this.looks.delete(masterId)
    if (this.flushing || this.closed) return
    this.flushing = true
    // Whatever asks for looks again from inside a look (a batch above that rests on this one, a far read answered at
    // once, a sample learned) is a ring of microtasks no socket or timer can get between: past a long chain of
    // them, the next look waits a turn of the loop.
    const chain = this.chain
    if (chain && chain.n >= LOOK_CHAIN_MAX && performance.now() - chain.at >= LOOK_CHAIN_MS) {
      this.stalled(`chain:${masterId}`, `eta-chain ${chain.n} looks in ${Math.round(performance.now() - chain.at)}ms with no turn of the loop, the last for batch=${masterId}: the next waits a turn`)
      setImmediate(() => this.flushLooks())
    } else queueMicrotask(() => this.flushLooks())
  }

  /** The looks made since the loop last turned (`lookNow`). */
  private chain: { at: number; n: number } | null = null

  private flushLooks(): void {
    if (!this.chain) {
      this.chain = { at: performance.now(), n: 0 }
      setImmediate(() => (this.chain = null))
    }
    this.chain.n++
    this.flushing = false
    const dirty = [...this.dirty]
    this.dirty.clear()
    if (this.closed) return
    // Every batch marked is looked at here with no turn of the loop between them, and each asks for the threads that
    // hold a slot and those that wait for one: each is worked out once, and nothing of it is kept past this.
    this.once = new Once()
    for (const masterId of dirty) this.toCome.set(masterId, [])
    try {
      const batches = [...dirty]
      for (let i = 0; i < batches.length; i++) {
        const masterId = batches[i]
        const rows = this.toCome.get(masterId) ?? []
        // One whose time ran out on the first try is told nothing yet: it has a second, last one after the others.
        if (i >= dirty.length) this.toCome.delete(masterId)
        try {
          const seen = this.look(masterId, true)
          if (seen.cut) {
            batches.push(masterId)
            continue
          }
          this.toCome.delete(masterId)
          this.tellTogether(masterId, seen)
        } catch (err) {
          this.failed(err)
        }
        this.toCome.delete(masterId)
        for (const send of rows) {
          try {
            this.withForecast(masterId, send)
          } catch (err) {
            this.failed(err)
          }
        }
      }
    } finally {
      this.once = null
      this.toCome.clear()
    }
  }

  /** Something a thread's time rests on moved inside a flush: what was shared of it, or of every thread, goes. */
  private forgetShared(sessionId?: string): void {
    if (!this.once) return
    if (sessionId === undefined) this.once = new Once()
    else {
      this.once.times.delete(sessionId)
      this.once.lengths.delete(sessionId)
    }
  }

  /** A thread's meta, read once a flush. */
  private metaOf(sessionId: string): SessionMeta | null {
    const kept = this.once?.metas.get(sessionId)
    if (kept !== undefined) return kept
    const meta = this.deps.meta(sessionId)
    this.once?.metas.set(sessionId, meta)
    return meta
  }

  /**
   * One forecast told as one: the rows whose time this look moved or took away (a thread that waited for the one
   * that stopped loses its time with the head), then the batch's own times, then its finish to the briefs. All
   * are read off the same look and leave in the same turn, so no head is on screen over a row from the look before.
   */
  private tellTogether(masterId: string, seen = this.look(masterId, true)): { look: Look; batch: BatchEta } {
    // The forecast and its pushes alone: the reads of other hosts and the lines for the master are the tick's.
    const { look, batch } = seen
    // Whatever marked the batch for a look is answered by this one.
    this.dirty.delete(masterId)
    // The rows leave under the number the head will carry, when a head follows them (its own times moved too).
    const forecast = this.batchSent.get(masterId) !== JSON.stringify(batch) ? { masterId, rev: (this.revs.get(masterId) ?? 0) + 1 } : undefined
    const ids = this.rowsMoved(masterId, look)
    if (ids.length) {
      // One listener that throws costs neither the others their rows nor the board its head.
      for (const l of this.threadListeners) {
        try {
          l(ids, true, forecast)
        } catch (err) {
          this.failed(err)
        }
      }
    }
    const told = this.publish(masterId)
    this.tellFinish(masterId)
    return told
  }

  private detach(): void {
    for (const off of this.offs) off?.()
    this.offs = []
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
  }

  /** The host is closing: nothing more is followed or looked at. */
  dispose(): void {
    this.closed = true
    this.jobHost.dispose()
    this.detach()
  }

  /** Threads whose time may have moved (their rows on a board are looked at again). `together`: they moved with a
   *  batch's forecast that is being told now: send them with it, not after a wait. */
  onThreads(listener: (sessionIds: string[], together?: boolean, /** the forecast they left with, when its head follows in this turn */ forecast?: { masterId: string; rev: number }) => void): () => void {
    this.threadListeners.add(listener)
    return () => this.threadListeners.delete(listener)
  }

  /** A batch's outlook moved. */
  onBatch(listener: (masterId: string, eta: BatchEta, /** the forecast's number (`revs`) */ rev: number) => void): () => void {
    this.batchListeners.add(listener)
    return () => this.batchListeners.delete(listener)
  }

  /**
   * A batch's finish as shown moved, came or went (null): what a master's brief elsewhere follows (the Masters
   * page, the menu bar), which reads no board. Told at a look, and only when the instant itself is another (a
   * reader rounds it against its own clock, so the host cannot round for it) or its lateness began or ended: a
   * finish that holds costs nothing.
   */
  onFinish(listener: (masterId: string, eta: Eta | null) => void): () => void {
    this.finishListeners.add(listener)
    return () => this.finishListeners.delete(listener)
  }

  private tellFinish(masterId: string): void {
    const eta = this.finishShown(masterId)
    const mark = eta ? `${eta.at}:${eta.slip ? 1 : 0}` : ''
    if ((this.finishTold.get(masterId) ?? '') === mark) return
    if (mark) this.finishTold.set(masterId, mark)
    else this.finishTold.delete(masterId)
    for (const l of this.finishListeners) l(masterId, eta)
  }

  forget(sessionIds: readonly string[]): void {
    this.forgetShared()
    this.history.forget(sessionIds)
    for (const id of sessionIds) {
      this.observations.forget(id)
      this.jobHost.forget(id)
      this.branches.delete(id)
      this.tracks.delete(id)
      this.loading.delete(id)
      this.startShown.delete(id)
      this.lineShown.delete(id)
      this.askedOf.delete(id)
      this.asking.delete(id)
      this.askRow.delete(id)
      this.pendingStatus.delete(id)
      this.progress.delete(id)
      this.percents.delete(id)
      this.percents.delete(`batch:${id}`)
      this.doneWorked.delete(id)
      this.batchRun.delete(id)
      if (this.wordsOf.delete(id)) {
        try {
          this.deps.db.prepare(`DELETE FROM eta_words WHERE session_id = ?`).run(id)
        } catch {
          // A row left behind names a thread that is gone: read by nothing.
        }
      }
      this.lines.delete(id)
      this.subs.delete(id)
      this.shown.delete(id)
      this.finishes.delete(id)
      this.finishTold.delete(id)
      this.anchors.delete(id)
      this.heard.delete(id)
      this.shots.delete(id)
      this.plannedMinutes.delete(id)
      this.batchSent.delete(id)
      this.farTimes.delete(id)
      this.looks.delete(id)
      this.landPass.delete(id)
      this.rowsTold.delete(id)
      this.revs.delete(id)
      this.farLeft.delete(id)
      this.farSeen.delete(id)
      this.farStates.delete(id)
      this.landedAsked.delete(id)
      if (this.landedTurn.delete(id)) this.deps.db.prepare(`DELETE FROM eta_landed WHERE session_id = ?`).run(id)
      for (const key of [...this.bound.keys()]) if (key.startsWith(`${id}:`) || key.endsWith(`:${id}`)) this.bound.delete(key)
      for (const key of [...this.told.keys()]) if (key.endsWith(`:${id}`) || key.startsWith(`${id}:`)) this.told.delete(key)
      if (this.planned.delete(id)) this.deps.db.prepare(`DELETE FROM eta_planned WHERE master_id = ?`).run(id)
    }
  }

  private alive(sessionId: string, ts: number): void {
    for (const id of this.lineOf(sessionId)) {
      const track = this.tracks.get(id)
      if (track) sawWork(track, ts)
    }
  }

  /**
   * A session and every thread above it, nearest first (itself alone for a root thread): a row a subagent writes
   * is a sign of life for each of them, and a subagent's time that moves is looked at again in each. Kept: a
   * session's parents never change.
   */
  private lineOf(sessionId: string): readonly string[] {
    let line = this.lines.get(sessionId)
    if (line === undefined) {
      const out = [sessionId]
      // Only its parents are read: the index's own row, where the host gives it (`meta` decorates the whole family).
      const rowOf = this.deps.row ?? this.deps.meta
      let meta = rowOf(sessionId)
      if (!meta) return out
      for (let i = 0; meta?.parentId && i < 8 && !out.includes(meta.parentId); i++) {
        out.push(meta.parentId)
        meta = rowOf(meta.parentId)
      }
      line = out
      this.lines.set(sessionId, line)
      if (this.lines.size > 5_000) this.lines.delete(this.lines.keys().next().value!)
    }
    return line
  }

  /** A track for a thread, with the words it was asked for its minutes with. */
  private freshTrack(sessionId: string): Track {
    const track = newTrack()
    track.words = this.wordsOf.get(sessionId) ?? 1
    return track
  }

  /**
   * A build thread was sent the sentence that asks for its minutes, as this build words it (threads.ts
   * `buildListRules`, through `jobBrief`): noted and kept, since its rows do not hold its instructions and its
   * minutes are read at the level of the words that asked for them (track.ts ESTIMATE_WORDS_VERSION).
   */
  private asked(sessionId: string): void {
    if (this.wordsOf.get(sessionId) === ESTIMATE_WORDS_VERSION) return
    this.wordsOf.set(sessionId, ESTIMATE_WORDS_VERSION)
    const track = this.tracks.get(sessionId)
    if (track) track.words = ESTIMATE_WORDS_VERSION
    try {
      this.deps.db.prepare(`INSERT INTO eta_words (session_id, words, at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET words = excluded.words, at = excluded.at`).run(sessionId, ESTIMATE_WORDS_VERSION, this.now())
    } catch (err) {
      this.failed(err)
    }
  }

  private onRow(row: EventRow): void {
    this.forgetShared()
    recordRound(this.deps.db, (rounds) => rounds.observe(this.deps, row))
    const e = row.event
    // A row the work wrote is a sign of life for its thread's worked clock, a subagent's for the thread above it.
    if (WORK_ROWS.has(e.type)) this.alive(row.sessionId, row.ts)
    // The stream's own rows never move a track: out before anything is looked up.
    if (e.type === 'thinking' || (e.type === 'assistant-text' && e.delta) || (e.type === 'tool-call' && e.partial)) return
    if (e.type === 'tool-call' || e.type === 'tool-result' || e.type === 'background-task') this.command(row)
    // A status row is the owner's word on the status: a meta's that waits (`onMeta`) was its echo, or is older.
    if (e.type === 'status' && this.pendingStatus.delete(row.sessionId)) this.pendingStatus.set(row.sessionId, [])
    if (!TRACKED.has(e.type)) return
    if (this.lineOf(row.sessionId).length > 1) this.subs.set(row.sessionId, row.ts)
    const reading = this.loading.get(row.sessionId)
    if (reading) {
      reading.live.push(row)
      return
    }
    const track = this.tracks.get(row.sessionId)
    // A thread first heard of at its first rows is new: its track starts here. One met mid-life is read from its rows.
    if (!track) {
      if (row.seq <= 3) this.tracks.set(row.sessionId, this.freshTrack(row.sessionId))
      else {
        // The row that starts the read is one that happened here: it waits with the others, and teaches when folded.
        void this.ensure(row.sessionId)
        this.loading.get(row.sessionId)?.live.push(row)
        return
      }
    }
    this.fold(row.sessionId, this.tracks.get(row.sessionId)!, row, true)
    this.touch([row.sessionId])
  }

  private fold(sessionId: string, track: Track, row: EventRow, live: boolean): void {
    const e = row.event
    if (e.type === 'agent-spawned') {
      if (this.deps.meta(e.childSessionId)?.agentType === 'reviewer') foldReviewer(track, row.ts)
      return
    }
    const run = track.run?.startedAt
    const restates = track.run?.restates ?? 0
    const estimated = track.estimatedAt
    // What was left by the host's reckoning just before a task-list call, for the record of a restatement.
    const before = live && run !== undefined && e.type === 'tool-call' && !e.partial && TASK_TOOLS.has(e.name) ? this.leftNow(sessionId, track, row.ts) : null
    const was = { working: isWorking(track.status), run }
    // A settle the registry stamped as his Stop (`stopped` on the row) ends no run, live or rebuilt (track.ts).
    const facts = foldTrack(track, e, row.ts)
    this.noted(sessionId, track, row, was, facts, live)
    // It changed minutes it had given: said again what is left (the same run, one more restatement than before).
    if (live && track.run && track.run.startedAt === run && (track.run.restates ?? 0) > restates) this.restated(sessionId, track, row.ts, before)
    // It gave minutes for the first time: the answer to an ask for minutes it had none of, and no restatement.
    else if (live && track.run && track.run.startedAt === run && track.estimatedAt !== estimated) this.firstMinutes(sessionId, track, row.ts)
    // A landing's length is the merge service's to say (`landed`): what a call's reply tells of it is the history's alone.
    const taught = live ? facts.filter((f) => f.fact !== 'landing') : []
    if (taught.length) this.learned(sessionId, taught)
    if (live) recordRound(this.deps.db, (rounds) => rounds.folded(sessionId, e, row.ts, track))
  }

  // ── minutes kept true (restate.ts) ──────────────────────────────────

  /**
   * What a row tells of an event that changes what is left (docs/agents/etas-briefs.md "Event restatements"):
   * findings came back (a round of its own ended not passed, or its master's message began a turn of a run under
   * way or a later one), new instructions reached it mid-run, or it is back at work after half an hour stopped.
   * Kept for the run, and asked about by `checkMinutes`. A row read from the store notes when it stopped alone.
   */
  private noted(sessionId: string, track: Track, row: EventRow, was: { working: boolean; run: number | undefined }, facts: readonly TrackFact[], live: boolean): void {
    const e = row.event
    const run = track.run?.startedAt
    let kept = this.events.get(track)
    if (!kept) this.events.set(track, (kept = { run: run ?? 0, list: [] }))
    if (run !== undefined && kept.run !== run) {
      kept.run = run
      kept.list = []
    }
    const add = (event: AskEvent): void => {
      if (!live || run === undefined) return
      kept.list.push(event)
      if (kept.list.length > 8) kept.list.shift()
    }
    const working = isWorking(track.status)
    if (was.working && !working) kept.rest = row.ts
    else if (!was.working && working) {
      if (kept.rest !== undefined && run === was.run && row.ts - kept.rest >= RESUMED_MS) add({ why: 'resumed', at: row.ts, off: row.ts - kept.rest })
      kept.rest = undefined
    }
    if (e.type === 'user-text') {
      const chars = (e as { chars?: unknown }).chars
      const by = e.by
      if (was.working && run === was.run) {
        if ((typeof chars === 'number' ? chars : (e.text?.length ?? 0)) >= SCOPE_CHARS) add({ why: 'scope', at: row.ts })
      } else if (was.run !== undefined && by?.kind === 'thread' && (by.master ?? this.deps.meta(by.sessionId)?.isMaster)) {
        add({ why: 'findings', at: row.ts })
        // The master sent it back: its next report says so (`linesFor`).
        const masterId = this.deps.meta(sessionId)?.masterId
        if (live && masterId) this.reported.get(masterId)?.back.add(sessionId)
      }
    }
    if (facts.some((f) => f.fact === 'round')) add({ why: 'findings', at: row.ts })
  }

  /**
   * The threads asked about their minutes where they have gone quiet on them (restate.ts `askNow`): a root build
   * at work that this host asked for its minutes, never a master (its run is its batch's wakes), and never one whose
   * landing is in flight by the merge service's word (a steer lets the call go while the landing runs on). The line
   * goes into its open turn alone and starts none (`EtasDeps.ask`). The harness owns the line's life: one ask a thread
   * is out until it is handed to the model or thrown away with a turn that ended first, and only a line handed over
   * counts: the cooldown runs, and the record is written, from that moment. One never read is never asked.
   */
  private checkMinutes(now: number): void {
    const send = this.deps.ask
    if (!send) return
    for (const [id, track] of this.tracks) {
      if (this.asking.has(id) || !this.wordsOf.has(id)) continue
      const meta = this.deps.meta(id)
      if (!meta || meta.parentId || meta.isMaster || meta.archived || meta.status !== 'running') continue
      // Asleep by its own choice until a time it named (`busyWith.until`): an ask is input, and would end the sleep.
      if (meta.busyWith?.until !== undefined) continue
      if (this.deps.landingLive?.(id)) continue
      // A persistent turn is asked twelve hours apart at most (restate.ts): every ask is input to it.
      const ask = askNow(track, now, this.askedOf.get(id), {
        ...(runsPersistent(meta.provider, meta.model, meta.reasoning) ? { gap: PERSISTENT_REFRESH_MS } : {}),
        events: this.events.get(track)?.run === track.run?.startedAt ? this.events.get(track)!.list : [],
        // What its brief asked it to list after the build (`jobBrief`); a Work build lands nothing.
        ...(sessionScopeOf(meta) === 'work' ? {} : { stages: this.reviews(meta) ? ('rounds' as const) : ('landing' as const) })
      })
      const run = track.run?.startedAt
      if (!ask || run === undefined) continue
      // What the ask is of, as it stands when it leaves: it may be read after the thread has moved on.
      const who = whoOf(meta)
      const words = track.words
      this.asking.add(id)
      // Still the thread and the run it was sent to: not removed, not read again from its rows, not in a later run.
      const current = (): boolean => !this.closed && this.tracks.get(id) === track && track.run?.startedAt === run
      const settled = (read: boolean): void => {
        this.asking.delete(id)
        if (!read || !current()) return
        const at = this.now()
        this.askedOf.set(id, askedNow(track, at, this.askedOf.get(id), ask))
        try {
          const row = Number(this.deps.db.prepare(`INSERT INTO eta_asks (session_id, run_started, at, why, family, harness, words) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, run, at, ask.why, who.family, who.harness ?? null, words).lastInsertRowid)
          this.askRow.set(id, { row, at, run, why: ask.why })
        } catch (err) {
          this.failed(err)
        }
      }
      void send(id, askLine(ask)).then(settled, () => settled(false))
    }
  }

  /** When the thread's work would end by the host's reckoning at this instant (the work left alone: no wait, nothing held or settled); null with no basis. */
  private leftNow(sessionId: string, track: Track, at: number): number | null {
    const meta = this.deps.meta(sessionId)
    if (!meta || meta.parentId || !track.run) return null
    try {
      const work = this.workLeftOf(this.facts(meta, track, at))
      return work ? Math.round(at + work.left) : null
    } catch (err) {
      this.failed(err)
      return null
    }
  }

  /**
   * A thread said again what is left (it changed minutes it had given): one row of the record the report reads
   * (`eta_restates`), with when the host reckoned the work would end just before and just after, so a later look
   * can say whether times are truer after a restatement; and the ask it answers, where one went out inside the
   * last quarter of an hour. It reads the reckoning and settles nothing: what is shown is the next look's to move.
   */
  private restated(sessionId: string, track: Track, at: number, before: number | null): void {
    const meta = this.deps.meta(sessionId)
    if (!meta || meta.parentId || !track.run) return
    const after = this.leftNow(sessionId, track, at)
    const ask = this.askRow.get(sessionId)
    const answers = !!ask && ask.run === track.run.startedAt && at - ask.at <= ASK_ANSWER_MS
    const who = whoOf(meta)
    try {
      this.deps.db
        .prepare(`INSERT INTO eta_restates (session_id, run_started, at, asked, family, harness, words, before_eta, after_eta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(sessionId, track.run.startedAt, at, answers ? 1 : 0, who.family, who.harness ?? null, track.words, before, after)
      if (answers) {
        this.deps.db.prepare(`UPDATE eta_asks SET answered_at = ? WHERE id = ? AND answered_at IS NULL`).run(at, ask!.row)
        this.askRow.delete(sessionId)
      }
    } catch (err) {
      this.failed(err)
    }
    // The plan as it now stands, with the class of the reason it gave in its status (plans.ts): numbers alone.
    plansFor(this.deps.db).said(meta, track, at, 'restate', { why: whyAt(this.deps.latestPost?.(sessionId), at) ?? (answers ? this.whyOfAsk(ask!.why) : null), asked: answers ? ask!.row : null })
  }

  /** The reason an answered ask stands for where the thread's status names none. */
  private whyOfAsk(why: string): PlanWhy | null {
    return why === 'findings' || why === 'review' ? 'findings' : why === 'scope' ? 'scope' : why === 'over' ? 'harder' : why === 'held' || why === 'resumed' ? 'blocked' : null
  }

  /** A thread asked for the minutes its list carried none of gave them (no restatement: nothing was there to say again). */
  private firstMinutes(sessionId: string, track: Track, at: number): void {
    const ask = this.askRow.get(sessionId)
    // Its first plan with minutes: one row of the plans said (plans.ts), a subagent's as a root thread's.
    const meta = this.deps.meta(sessionId)
    if (meta && track.run) plansFor(this.deps.db).said(meta, track, at, 'first', { asked: ask && ask.why === 'none' && ask.run === track.run.startedAt && at - ask.at <= ASK_ANSWER_MS ? ask.row : null })
    if (!ask || ask.why !== 'none' || ask.run !== track.run?.startedAt || at - ask.at > ASK_ANSWER_MS) return
    try {
      this.deps.db.prepare(`UPDATE eta_asks SET answered_at = ? WHERE id = ? AND answered_at IS NULL`).run(at, ask.row)
      this.askRow.delete(sessionId)
    } catch (err) {
      this.failed(err)
    }
  }

  /** What ended on this host teaches the model, and is kept. */
  private learned(sessionId: string, facts: readonly TrackFact[]): void {
    const meta = this.deps.meta(sessionId)
    if (!meta) return
    const ctx = whoOf(meta)
    // A persistent run's lengths teach nothing: a day's turn under its family's keys would stretch every time read there.
    const persistent = runsPersistent(meta.provider, meta.model, meta.reasoning)
    for (const fact of facts) {
      // A run's record is written before it teaches: the level kept beside it is the one its minutes were read at.
      if (fact.fact === 'run') this.record(sessionId, fact, ctx)
      if (!persistent) this.teach(fact, ctx)
      if (fact.fact !== 'run') continue
      recordJob(this.deps.db, jobs => jobs.runEnded({ ...meta, landable: this.deps.landable?.(meta) }, fact))
      // Builds stay open through landing. Other batch threads show their provisional
      // end at rest. A stop mid-turn leaves both histories open.
      const whole = ctx.batch && !meta.isMaster && this.canLand(meta)
      if (fact.turned && !whole) {
        this.ended(meta, fact.at)
        if (!meta.isMaster && !meta.failure && !this.agentsOut(meta)) this.observations.finish(sessionId, fact.startedAt, fact.at, fact.took)
      }
      const kept = this.shots.get(sessionId)
      // What the answers given along this run missed by: those nearest a quarter, half and three quarters of its
      // length, each alike, and only of a run of five minutes or more, as the replay judges a finished run
      // (replay.ts). Only the answers given in this very run count: one left by a run that was given up is not
      // judged by the next one's end.
      if (fact.clean && fact.took >= REPLAY_MIN_MS && kept?.run === fact.startedAt) {
        if (!persistent) for (const shot of marksOf(kept.shots, fact.took)) calibrate((key, value) => this.sample(ctx.sub ? subKey(key) : key, value), shot.key, shot, fact.took - shot.worked)
        // Only of a run that truly ended: its turn over and no failure, as its history's finish is (`ended`). A
        // stop after the last task closed is no finish.
        if (fact.turned && !meta.failure) this.scorePercent(sessionId, fact, kept.shots, !!ctx.sub)
      }
      const minutes = ctx.sub ? undefined : this.plannedMinutes.get(sessionId)
      if (!persistent && fact.clean && minutes) this.sample(`planRatio/${ctx.type}`, Math.max(fact.took, 5_000) / (minutes * MIN))
      if (fact.clean) {
        this.shots.delete(sessionId)
        if (!whole) this.shown.delete(sessionId)
        this.plannedMinutes.delete(sessionId)
      }
    }
  }

  /**
   * The percent a run was said along its way, set beside where it truly was, now that its length is known
   * (`eta_percent`: what the report's "said 50: truly where" is read from, so drift shows without a study). Each
   * answer kept along the run (`shoot`) carries the percent a reader was said with it, to the point (`Shot.pct`:
   * `percentOf` of the progress sent, before any hold); the truth is the work behind it over what the run took.
   * Only answers that said one count: none is said for a thread with no task list, nor for a master's own turn.
   * A run's looks go down together or not at all, so a fault never leaves a run sampled only early.
   */
  private scorePercent(sessionId: string, fact: Extract<TrackFact, { fact: 'run' }>, shots: readonly Pick<Shot, 'worked' | 'pct'>[], sub = false): void {
    const said = shots.filter((s): s is { worked: number; pct: number } => s.pct !== undefined && s.worked > 0 && s.worked <= fact.took && fact.took > 0)
    if (!said.length) return
    try {
      this.deps.db
        .prepare(`INSERT INTO eta_percent (session_id, started_at, ended_at, said, truth, sub) VALUES ${said.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`)
        .run(...said.flatMap((s) => [sessionId, fact.startedAt, fact.at, Math.min(Math.max(Math.round(s.pct), 0), 99), Math.min(Math.round((100 * s.worked) / fact.took), 100), sub ? 1 : 0]))
    } catch (err) {
      this.failed(err)
    }
  }

  /** The merge service can finish a job during a turn, or long after it. */
  private jobEnded(j: JobRow): void {
    if (j.scope !== 'lands' || !j.ended_at) return
    const id = j.session_id
    this.branches.delete(id)
    this.history.finish(id, j.ended_at)
    this.observations.finishJob(id, j.started_at, j.ended_at, j.worked)
    this.told.delete(`${j.master_id}:${id}`)
    this.shown.delete(id)
    this.progress.delete(id)
    this.percents.delete(id)
    this.touch([id])
  }

  /**
   * A batch thread came to rest after a completed turn: its run's end in its history, unless it has no result
   * (a turn that failed completes too) or its work goes on without it (a master of its own, stopped with its
   * batch open). Then nothing is written: the run stays open, and nothing is said of how it went.
   */
  private ended(meta: SessionMeta, at: number): void {
    if (!meta.masterId || meta.parentId || this.unended(meta)) return
    if (jobsFor(this.deps.db).open(meta.id)?.scope === 'lands') return
    this.history.finish(meta.id, at)
    this.told.delete(`${meta.masterId}:${meta.id}`)
    // Its row says how its times went from now on: looked at again, whenever this was folded.
    this.touch([meta.id])
  }

  /** A thread at rest that has no result: its turn failed, it is a master of its own whose work goes on (its batch open, or threads named and none started), or a subagent of it is still at work (its report will wake it: the time it keeps meanwhile is that one's). */
  private unended(meta: SessionMeta): boolean {
    return !!meta.failure || !!this.deps.subOpen?.(meta) || (!!meta.isMaster && (this.planned.get(meta.id)?.length ?? 0) > 0) || this.agentsOut(meta)
  }

  /**
   * One row a run that ended here (`eta_runs`): what it was, how long it worked, the minutes its thread gave and
   * the level they were read at. Numbers and kinds only. What the report of how good the times are is made from
   * (report.ts), and what a later change of the words is measured against on live threads. A run is one row: one
   * that came to rest with steps open and was taken up again is written over at its later end.
   */
  private record(sessionId: string, fact: Extract<TrackFact, { fact: 'run' }>, ctx: Who): void {
    if (fact.took < 20_000) return
    this.doneWorked.delete(sessionId)
    try {
      const level = fact.said ? ownLevel({ ...ctx, words: fact.words }, ctx.sub ? this.subModel : this.model).ratio : null
      this.deps.db
        .prepare(
          `INSERT INTO eta_runs (session_id, ended_at, started_at, worked, type, family, tier, harness, batch, first, clean, tasks, said, words, level, steers, rounds)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(session_id, started_at) DO UPDATE SET ended_at = excluded.ended_at, worked = excluded.worked, clean = excluded.clean, tasks = excluded.tasks,
             said = excluded.said, words = excluded.words, level = excluded.level, steers = excluded.steers, rounds = excluded.rounds`
        )
        .run(sessionId, fact.at, fact.startedAt, Math.round(fact.took), ctx.type, ctx.family, ctx.tier ?? null, ctx.harness ?? null, ctx.batch ? 1 : 0, fact.first ? 1 : 0, fact.clean ? 1 : 0, fact.tasks, fact.said ?? null, fact.words, level, fact.steers, fact.rounds)
    } catch (err) {
      this.failed(err)
    }
  }

  private teach(fact: TrackFact, ctx: Who): void {
    // learn() is the one rule of what a fact teaches; a model that records each add keeps it on disk.
    const adds: [string, number][] = []
    const recorder = { add: (key: string, value: number) => void adds.push([key, value]) } as unknown as Model
    learn(recorder, fact, ctx)
    // A subagent's samples are kept in trees of their own (model.ts `subKey`): none is a sample of a root thread's.
    for (const [key, value] of adds) this.sample(ctx.sub ? subKey(key) : key, value)
  }

  /** One sample into the model and onto disk. */
  private sample(key: string, value: number): void {
    if (!(value > 0) || !Number.isFinite(value)) return
    this.model.add(key, value)
    this.judged.set(key, (this.judged.get(key) ?? 0) + 1)
    // What was learned corrects every thread's time, in every batch: each is looked at now, so no board keeps a
    // forecast the next read would not give. (A command's usual length is read where it is shown, and times no thread.)
    if (!key.startsWith('cmd/')) this.waitsChanged()
    try {
      this.deps.db.prepare(`INSERT INTO eta_samples (at, key, value) VALUES (?, ?, ?)`).run(this.now(), key, value)
      if (++this.samplesSince >= 2_000) {
        this.samplesSince = 0
        this.prune()
      }
    } catch {
      // A sample lost to a busy file is one sample.
    }
  }

  /** Old samples go: once a boot has settled (`pruneQuietly`), and every 2,000 samples after. */
  prune(): void {
    for (const step of this.pruneSteps()) step()
  }

  /** The same prune after a boot, a turn of the loop between its deletes: nothing read at boot rests on a row it takes. */
  async pruneQuietly(): Promise<void> {
    for (const step of this.pruneSteps()) {
      await yieldUntilIdle()
      if (this.closed) return
      try {
        step()
      } catch (err) {
        this.failed(err)
      }
    }
  }

  private pruneSteps(): (() => void)[] {
    const old = [
      `DELETE FROM eta_observations WHERE id <= (SELECT MAX(id) - 120000 FROM eta_observations)`,
      `DELETE FROM eta_samples WHERE key LIKE 'command/%'`,
      `DELETE FROM eta_runs WHERE type NOT LIKE 'agent-%' AND id NOT IN (SELECT id FROM eta_runs WHERE type NOT LIKE 'agent-%' ORDER BY ended_at DESC, id DESC LIMIT ${RUNS_KEPT})`,
      `DELETE FROM eta_runs WHERE type LIKE 'agent-%' AND id NOT IN (SELECT id FROM eta_runs WHERE type LIKE 'agent-%' ORDER BY ended_at DESC, id DESC LIMIT ${RUNS_KEPT})`,
      `DELETE FROM eta_boots WHERE rowid NOT IN (SELECT rowid FROM eta_boots ORDER BY at DESC LIMIT ${BOOTS_KEPT})`,
      `DELETE FROM eta_asks WHERE id NOT IN (SELECT id FROM eta_asks ORDER BY at DESC, id DESC LIMIT ${RUNS_KEPT})`,
      `DELETE FROM eta_restates WHERE id NOT IN (SELECT id FROM eta_restates ORDER BY at DESC, id DESC LIMIT ${RUNS_KEPT})`,
      `DELETE FROM eta_percent WHERE sub = 0 AND id NOT IN (SELECT id FROM eta_percent WHERE sub = 0 ORDER BY ended_at DESC, id DESC LIMIT ${PERCENTS_KEPT})`,
      `DELETE FROM eta_percent WHERE sub = 1 AND id NOT IN (SELECT id FROM eta_percent WHERE sub = 1 ORDER BY ended_at DESC, id DESC LIMIT ${PERCENTS_KEPT})`,
      `DELETE FROM eta_line WHERE at < ${this.now() - LINE_RECENT_MS}`,
      `DELETE FROM eta_samples WHERE key NOT LIKE 'cmd/%' AND key NOT LIKE 'sub-%' AND rowid NOT IN (SELECT rowid FROM eta_samples WHERE key NOT LIKE 'cmd/%' AND key NOT LIKE 'sub-%' ORDER BY at DESC LIMIT ${SAMPLES_KEPT})`,
      `DELETE FROM eta_samples WHERE key LIKE 'sub-%' AND rowid NOT IN (SELECT rowid FROM eta_samples WHERE key LIKE 'sub-%' ORDER BY at DESC LIMIT ${SUB_SAMPLES_KEPT})`,
      `DELETE FROM eta_samples WHERE key LIKE 'cmd/%' AND rowid NOT IN (
        SELECT rowid FROM (SELECT rowid, row_number() OVER (PARTITION BY key ORDER BY at DESC) AS place FROM eta_samples WHERE key LIKE 'cmd/%') WHERE place <= ${COMMAND_SAMPLES_KEPT})`
    ]
    return [() => this.history.prune(this.now()), ...old.map((sql) => () => this.deps.db.exec(sql))]
  }

  /**
   * A thread's track, read from its rows the first time it is wanted. The
   * rows appended while the read runs are kept aside: those the read
   * already holds are folded once, as rows that happened here (they teach
   * the model), and the rest follow in order. A read that fails installs
   * nothing: the next ask reads again.
   */
  ensure(sessionId: string): Promise<void> {
    if (this.tracks.has(sessionId)) return Promise.resolve()
    const pending = this.loading.get(sessionId)
    if (pending) return pending.done
    const live: EventRow[] = []
    const done = this.deps.readRows(sessionId).then(
      (rows) => {
        if (this.loading.get(sessionId)?.live !== live) return
        const track = this.freshTrack(sessionId)
        const fresh = new Set(live.map((r) => r.seq))
        let seq = 0
        for (const row of rows) {
          this.fold(sessionId, track, row, fresh.has(row.seq))
          seq = row.seq
        }
        for (const row of live) if (row.seq > seq) this.fold(sessionId, track, row, true)
        // A status that changed while the read ran and that no row of the feed carried (a pause): the track takes
        // it at the time the meta gives, so the stretch since is not counted as work.
        const meta = this.deps.meta(sessionId)
        if (meta && track.status !== meta.status) {
          const at = meta.status === 'paused' && meta.pausedAt ? meta.pausedAt : this.now()
          foldTrack(track, { type: 'status', status: meta.status }, Math.max(at, track.at))
        }
        this.tracks.set(sessionId, track)
        this.loading.delete(sessionId)
        // A run that ended while nothing here was listening (the host went down between the thread's last row and
        // its history's): its rows say when its last turn ended, and the open run takes that end where it came
        // after the last time said of it (an end before that is another run's, or the rows were not read whole).
        // Never for a master of its own, whose end is its batch's, which its rows do not say.
        const plan = meta?.masterId && !meta.isMaster ? this.history.plan(sessionId) : null
        if (meta && plan && track.ended !== undefined && track.ended >= plan.asOf) this.ended(meta, track.ended)
      },
      (err) => {
        if (this.loading.get(sessionId)?.live === live) this.loading.delete(sessionId)
        this.failed(err)
      }
    )
    this.loading.set(sessionId, { done, live })
    return done
  }

  // ── a thread's time ─────────────────────────────────────────────────

  private canLand(meta: SessionMeta): boolean {
    return (this.deps.landable ?? landsBranch)(meta)
  }

  private facts(meta: SessionMeta, track: Track, now: number): WorkFacts {
    const facts = factsOf(track, whoOf(meta), now)
    // A batch thread's result is a landing where it works toward a branch the batch lands; outside a batch the host
    // cannot say, and runs like it do (work.ts `tailOf`).
    return meta.masterId && !meta.parentId ? { ...facts, lands: this.canLand(meta) } : facts
  }

  /**
   * The merge queue as it stands, for a thread that has yet to call to land (docs/agents/etas.md "Review and
   * landing from the start"): how much longer its landing will wait than landings usually take at this hour. The
   * work left has a usual landing in it already, so only what is over that is a wait of its own. Two readings of
   * the line now, the longer taken: what the newest landings here took, call to answer (three or more inside the
   * last hour and a half: the line as landings have met it, its second read before a merge and a refused call
   * with it), and the runs on the queue now less what will have run by the time this thread gets there, each
   * priced by its kind (those runs are ahead of it whatever came before). Null with nothing over the usual, for a
   * thread that will not land, and once its own landing is out (the queue's floor counts that one). A landing
   * that went through is known from the landing itself (`landed`, mergeReview's `onLanded`: the call's start to
   * the merge, whatever the call's answer said and whoever pressed it), kept by the queue's line it took
   * (`repoOf`, `eta_line`) and read back at boot from there, so a restart on a slow night does not forget the
   * night, and one repo's night is no wait of another's.
   */
  private lineWait(meta: SessionMeta, facts: WorkFacts, work: ReturnType<typeof workLeft>, now: number): KnownWaits['line'] {
    if (!work || facts.landing || facts.phase?.land !== undefined) return null
    // Its landing is in flight though no call waits on it (a steer let the call go): the queue's floor is the landing's.
    if (this.deps.landingLive?.(meta.id)) return null
    const listed = facts.steps.findIndex((s) => s.kind === 'land' && s.status !== 'completed')
    const lands = facts.lands ?? (!!work.tail?.land || listed >= 0)
    if (!lands) return null
    // When it will call to land: where its own list names the landing, the end of the step before it (now, where
    // the landing is the step in hand or the first one left); else where the host counts it after the list; else
    // the end of the work.
    let until = work.tail?.land?.from ?? work.left
    if (listed >= 0) {
      const before = work.steps.filter((s) => s.index < listed)
      until = facts.steps[listed].status === 'in_progress' || !before.length ? 0 : before[before.length - 1].until
    }
    const line = this.deps.gateLine?.(meta.id) ?? []
    const ahead = this.gateAheadMs(line)
    // What still stands ahead when it gets there, and then its own check: a call's whole length, as the usual one is.
    const standing = ahead > until ? ahead - until + this.gateEach(this.gateKindOf({ label: 'land', owner: meta.id })) : 0
    // The newest landings of its own line alone: another repo's slow night is no wait of this one's.
    const repo = this.lineKey(meta.id)
    const recent = (repo === null ? [] : (this.landings.get(repo) ?? [])).filter((l) => now - l.at <= LINE_RECENT_MS && l.at <= now)
    const met = recent.length >= LINE_RECENT_MIN ? middle(recent.map((l) => l.took)) : 0
    const usual = this.model.read(landingKey(now + until))?.median ?? 0
    const over = Math.max(standing, met) - usual
    // Where its own list names the landing, that task and those after it end that much later too.
    return over >= MIN && Number.isFinite(over) ? { ms: Math.round(over), ahead: line.length, ...(listed >= 0 ? { step: listed } : {}) } : null
  }

  /** The line a thread's landings are kept and read under: its repo's, else one for all where the host gives none. */
  private lineKey(sessionId: string): string | null {
    return this.deps.repoOf ? this.deps.repoOf(sessionId) : ''
  }

  private keepLanding(repo: string, landing: { at: number; took: number }): void {
    const kept = this.landings.get(repo) ?? []
    kept.push(landing)
    if (kept.length > LINE_RECENT_KEPT) kept.shift()
    this.landings.set(repo, kept)
  }

  /** The length a thread like this runs before it has begun: finished threads of its type and model with a brief of its size. */
  private wholeOf(meta: Pick<SessionMeta, 'threadType' | 'model' | 'reasoning' | 'masterId' | 'provider' | 'isMaster'>, brief: number): Length | null {
    // A thread that has not started: the start table's answer for a first run like it (work.ts `startLength`), else every run of its type.
    const who = { ...whoOf(meta), brief, first: true }
    const read = this.model.read(runKey(who, 0))
    return startLength(who, this.model) ?? (read ? { median: read.median, sd: read.sd, n: read.n } : null)
  }

  /** How long threads of a type started in a batch have taken, as the start table has it; null with too few. */
  private classOf(type: string): Length | null {
    return startLength({ type, batch: true, first: true }, this.model)
  }

  /**
   * The three lines the first message of a build follows its ask for minutes with (threads.ts `buildListRules`;
   * the words are eta/brief.ts `jobBrief`): what jobs like this one have taken on its model, by stage, how many
   * landings wait now and how its model's stated minutes have run. Every number is a past range or a count, never
   * this thread's forecast, and a clause with fewer than five finished samples behind it is left out. A thread in
   * a batch whose rule allows reviews is told how to list a review's rounds, where one was asked for; any other,
   * the landing alone.
   */
  private reviews(meta: SessionMeta): boolean {
    // The batch's review rule, where the host is given it (`reviewRule`): no rounds allowed is no review to list.
    const rule = (this.deps as { reviewRule?: (meta: SessionMeta) => { rounds?: number } | null }).reviewRule?.(meta)
    return !!whoOf(meta).batch && rule?.rounds !== 0
  }

  jobBrief(meta: SessionMeta): string {
    this.asked(meta.id)
    const who = { ...whoOf(meta), first: true, capped: false }
    const minutes = (ms: number): number => Math.max(1, Math.round(ms / MIN))
    const known = (key: string): { median: number; sd: number } | null => {
      const read = this.model.read(key)
      return read && read.n >= BRIEF_MIN ? read : null
    }
    const reviews = this.reviews(meta)
    const work = known(phaseKey('work', who))
    const round = known(`job-review/own/r1/${who.type}/${who.family}`) ?? known('job-review') ?? known('review-round')
    const fixes = known(`job-fix/own/r1/${who.type}/${who.family}`) ?? known('job-fix')
    const landing = known('landing')
    const rounds = known(`job-rounds/${who.type}/${who.family}`) ?? known('job-rounds') ?? known(phaseKey('rounds', who))
    // Its model's level under these words, else under the ones before: what builds that said an hour took.
    const level = [ESTIMATE_WORDS_VERSION, ESTIMATE_WORDS_VERSION - 1].map((words) => ownLevel({ ...who, words }, this.model)).find((l) => l.judged >= BRIEF_MIN)
    return jobBrief({
      reviews,
      work: work && { middle: minutes(work.median), low: minutes(work.median * Math.exp(-Z90 * work.sd)), high: minutes(work.median * Math.exp(Z90 * work.sd)) },
      round: round && minutes(round.median),
      fixes: fixes && minutes(fixes.median),
      landing: landing && minutes(landing.median),
      rounds: rounds && Math.max(1, Math.round(rounds.median)),
      ahead: (this.deps.gateLine?.(meta.id) ?? []).filter((run) => run.label === 'land').length,
      level: level && { said: 60, took: Math.max(1, Math.round(60 * level.ratio)) }
    })
  }

  /**
   * A parent ended a subagent's title with minutes ("Review the payment flow (10m)"): they stand for the child
   * until it has a list of its own, as a master's minutes for a planned thread do, and are one row of the plans
   * said (`kind: 'parent'`).
   */
  expect(child: SessionMeta, minutes: number): void {
    if (!(minutes > 0) || minutes > ESTIMATE_MAX_MINUTES) return
    this.plannedMinutes.set(child.id, minutes)
    plansFor(this.deps.db).said(child, null, this.now(), 'parent', { staged: { build: minutes, review: 0, fixes: 0, landing: 0, rounds: 0, tasks: 0 } })
  }

  /**
   * The line a subagent's task ends with (eta/brief.ts `subBrief`): the minutes its parent gave, and what past
   * agents of its role took on its model once twenty have finished. Empty with neither.
   */
  subBrief(child: Parameters<typeof whoOf>[0], minutes?: number | null): string {
    const who = whoOf({ ...child, parentId: child.parentId ?? 'parent' })
    const read = this.subModel.read(`runAll/${who.type}/${who.family}`)
    const m = (ms: number): number => Math.max(1, Math.round(ms / MIN))
    return subBrief({
      parent: minutes && minutes > 0 ? Math.round(minutes) : null,
      past: read && read.n >= SUB_ROLE_MIN ? { role: roleWords(child.agentType), middle: m(read.median), low: m(read.median * Math.exp(-Z90 * read.sd)), high: m(read.median * Math.exp(Z90 * read.sd)) } : null
    })
  }

  private limitOf(meta: SessionMeta, now: number): KnownWaits['limit'] {
    const f = meta.failure
    const track = this.tracks.get(meta.id)
    const run = track?.run?.startedAt
    const limited = f && LIMITS.has(f.kind) && !isWorking(meta.status)
    const queued = meta.status === 'queued' && !!track?.worked && (!meta.after || this.deps.afterMet?.(meta))
    const reset = limited ? resetOf(f, now, () => this.deps.opensAt?.(meta) ?? null) : now
    const ready = reset === null ? null : Math.max(now, reset)
    const slots = (limited || queued) && ready !== null ? this.deps.slots?.() : null
    const line = slots ? this.deps.line?.() : null
    const slot = slots && line && ready !== null ? slotFor(meta.id, ready, now, slots, line,
      id => this.shown.get(id)?.eta.at, q => this.wholeOf(q, 2000)?.median,
      q => !q.after || !!this.deps.afterMet?.(q)) : null
    const resume = slot && ready !== null && (queued || slot.until > ready) ? slot : undefined
    try {
      const store = waitsFor(this.deps.db)
      store.connect((key, ms) => queueMicrotask(() => this.sample(key, ms)))
      if (run !== undefined) {
        if (isWorking(meta.status)) store.resumedAt(meta.id, run, now)
        if (limited && (!f.resume || f.resume.state === 'owed') && (reset === null || reset > now)) store.see(meta.id, run, now, 'limit', reset)
        else if (queued || resume) store.see(meta.id, run, now, 'resume', resume?.until)
        else store.see(meta.id, run, now, null)
      }
    } catch (error) { this.failed(error) }
    if (!limited && !resume) return null
    return { until: resume?.until ?? reset, reset, resume, room: !limited || f.limit?.room === true, blocked: !!line && !slot }
  }

  /** A check's length tonight: the middle of the newest runs here, else what the model has for one. */
  gateEach(kind?: string): number {
    return this.gateBase(kind) * loadStretch(kind ?? 'gate', this.load())
  }

  /**
   * A run's length on a quiet box: the middle of the newest runs of its kind here, else of every kind (a landing's
   * check is 1 min, a run of the commit tier 3.4, a batch's release 8: the newest five of all of them mixed said
   * little of any), else what the model has, else what a landing ahead has cost.
   */
  private gateBase(kind?: string): number {
    const own = kind ? this.gateRuns.get(kind) : undefined
    if (own?.length) return middle(own)
    // Its own kind's runs from before this boot, ahead of tonight's runs of another kind.
    const kept = kind ? this.model.get(`gate/${kind}`) : undefined
    if (kept && kept.n > 0) return Math.exp(kept.mean)
    const all = [...this.gateRuns.values()].flat()
    if (all.length) return middle(all)
    return this.model.read('gate')?.median ?? GATE_RUN_MS
  }

  /**
   * What the runs ahead of a landing take: each by its own kind, the one running by what is left of it (a fifth of
   * its length at least). Landings waiting one after another share a check (mergeReview.ts `landStack`): the first
   * whose turn comes takes those right behind it, up to `STACK_MAX` in all, so such a row of them costs one check of
   * their kind, not one each. A landing that cannot share (a project thread's, a batch's that holds) is counted the
   * same, since the line does not say which those are: a row of landings may run longer than this says.
   */
  private gateAheadMs(runs: readonly QueueRun[]): number {
    let sum = 0
    let shared: { kind: string; n: number } | null = null
    for (const run of runs) {
      const kind = this.gateKindOf(run)
      const waits = run.running === undefined && !run.key && /^land\b/i.test(run.label)
      if (waits && shared && shared.kind === kind && shared.n < STACK_MAX) {
        shared.n++
        continue
      }
      shared = waits ? { kind, n: 1 } : null
      const each = this.gateEach(kind)
      sum += run.running === undefined ? each : Math.max(each - run.running, each * 0.2)
    }
    return sum
  }

  /** The box's load now, as far as it is known. */
  private load(): number {
    try {
      return this.deps.load?.() ?? 0
    } catch {
      return 0
    }
  }

  /** A gate run ended on this host (gateQueue.ts `onRun`). */
  /**
   * A thread of this host has landed (mergeReview.ts `onLanded`): the turn it is in is noted and kept. Its next
   * landing owes the batch's checks again only from a later turn (`lands`).
   */
  landed(sessionId: string, askedAt?: number): void {
    // The newest landings that went through, each from its call to its merge: the line as landings have met it (`lineWait`).
    const now = this.now()
    const repo = this.lineKey(sessionId)
    const took = askedAt !== undefined && askedAt <= now ? Math.max(now - askedAt, 1_000) : null
    // What a landing takes, call to merge, is taught from here: the merge service's own timing, never a call's reply,
    // which a call that joined a landing under way answers having waited a part of it.
    if (took !== null) this.sample(landingKey(now), took)
    if (took !== null && repo !== null) {
      this.keepLanding(repo, { at: now, took })
      // Kept by its line, so a restart reads the night back for the repo it was.
      try {
        this.deps.db.prepare(`INSERT INTO eta_line (at, repo, took) VALUES (?, ?, ?)`).run(now, repo, took)
      } catch {
        // Kept in memory: a restart reads the line from the next landings.
      }
    }
    // A landing of this run went through: a red gate before it is no cause of a later move (one after it is).
    const run = this.tracks.get(sessionId)?.run
    if (run && (askedAt === undefined || askedAt >= run.startedAt)) delete run.redOpen
    recordJob(this.deps.db, jobs => jobs.landed(sessionId, now, this.deps.meta(sessionId), this.tracks.get(sessionId)))
    this.noteLanding(sessionId, askedAt)
    // Its rows were not read yet: noted as not known now, and again when they are.
    if (!this.tracks.has(sessionId)) void this.ensure(sessionId).then(() => this.renoteLanding(sessionId))
  }

  /**
   * The turn a landing was asked for in, by when that was (`askedAt`, the start of mergeReview's run): it may
   * answer after that turn ended and the next began, or after a later call was refused, and is that turn's all
   * the same. With no such moment, the turn the thread stands in. Where the turn cannot be named (no rows read,
   * a moment before the oldest start kept) it is -1: not known, and the batch says so.
   */
  private noteLanding(sessionId: string, askedAt: number | undefined): void {
    this.forgetShared(sessionId)
    recordRound(this.deps.db, (rounds) => rounds.landed(sessionId, this.now()))
    const track = this.tracks.get(sessionId)
    const turn = !track ? -1 : askedAt === undefined ? track.turn : (turnAt(track, askedAt) ?? -1)
    this.landedTurn.set(sessionId, turn)
    if (turn < 0 && askedAt !== undefined) this.landedAsked.set(sessionId, askedAt)
    else this.landedAsked.delete(sessionId)
    try {
      this.deps.db.prepare(`INSERT OR REPLACE INTO eta_landed (session_id, turn) VALUES (?, ?)`).run(sessionId, turn)
    } catch {
      // Kept in memory; after a restart it is not known, and the batch says so.
    }
  }

  /** A landing noted before its thread's rows were read is named once they are (a first read that failed: at the next look). */
  private renoteLanding(sessionId: string): void {
    const askedAt = this.landedAsked.get(sessionId)
    if (askedAt !== undefined && this.tracks.has(sessionId)) this.noteLanding(sessionId, askedAt)
  }

  /**
   * A landing of the thread ended refused, by the merge service's word (mergeReview's `onFlightEnd`): the run has work
   * it did not count, and may be asked for its minutes again. A call a steer let go is no refusal, whatever it answered.
   */
  refused(sessionId: string, end: { gate?: boolean; askedAt?: number } = {}): void {
    const track = this.tracks.get(sessionId)
    if (!track) return
    // A landing asked for before this run began is an earlier run's: its refusal says nothing of these minutes.
    if (end.askedAt !== undefined && track.run && track.run.startedAt > end.askedAt) return
    foldRefusal(track, this.now(), !!end.gate)
    this.touch([sessionId])
  }

  private readonly branches = new Map<string, { rest: number; at: number; state: BranchState; checking: boolean }>()

  /** Git never runs on the board's clock. A result belongs to one rest
   * only. Recheck an outstanding branch on the next half-minute look. */
  private branchAtRest(meta: SessionMeta, rest: number, now: number): BranchState {
    if (!this.deps.branchState) return 'unknown'
    const id = meta.id
    const last = this.branches.get(id)
    const same = last?.rest === rest
    if (same && (last.checking || now - last.at < ETA_TICK_MS)) return last.state
    const check = { rest, at: now, checking: true, state: same ? last.state : 'pending' as const }
    this.branches.set(id, check)
    void this.deps.branchState(meta).catch(() => 'unknown' as const).then(state => {
      if (this.closed || this.branches.get(id) !== check) return
      check.state = state
      check.checking = false
      check.at = this.now()
      try {
        const current = this.deps.meta(id)
        if (current) this.between(current, jobsFor(this.deps.db).open(id), this.now())
        if (!same || state !== last.state) this.touch([id])
      } catch (err) { this.failed(err) }
    })
    return check.state
  }

  /** Sweep on boot and on the existing timer, including closed batches no
   * board visits. A recorded landing turn needs the child's own turn count. */
  private settleResting(): void {
    const jobs = jobsFor(this.deps.db)
    for (const id of jobs.restingCandidates()) {
      const meta = (this.deps.summaryMeta ?? this.deps.meta)(id)
      if (!meta || meta.archived || (meta.status !== 'idle' && meta.status !== 'done')) continue
      if (this.landedTurn.has(id) && !this.tracks.has(id)) {
        void this.ensure(id).then(() => {
          if (!this.closed && this.tracks.has(id)) {
            const current = this.deps.meta(id)
            if (current) this.between(current, jobs.open(id), this.now())
          }
        }).catch(err => this.failed(err))
      } else this.between(meta, jobs.open(id), this.now())
    }
  }

  private between(meta: SessionMeta, job: JobRow | null, now: number): boolean {
    const id = meta.id
    const track = this.tracks.get(id)
    if (job?.scope !== 'lands' || !meta.masterId || meta.archived || meta.failure ||
      (track?.run && (!track.rest?.turned || track.run.startedAt > track.rest.at)) ||
      (meta.status !== 'idle' && meta.status !== 'done') || this.agentsOut(meta) || this.deps.landingLive?.(id)) return false
    const rest = track?.rest?.turned ? track.rest.at : job.completed
    if (rest == null || rest < job.started_at || (track?.rest && !track.rest.turned && !job.backfilled)) return false
    const landed = this.landedTurn.get(id)
    if (landed !== undefined && !track) return false
    const branch = track && landed !== undefined && landed >= track.turn ? 'landed' : this.branchAtRest(meta, rest, now)
    if (branch === 'pending') return false
    const master = (this.deps.summaryMeta ?? this.deps.meta)(meta.masterId)
    const active = !!master && (master.status === 'running' || master.status === 'starting' || this.agentsOut(master) ||
      this.deps.children(master.id).some(c => c.id !== id && !c.archived && (isWorking(c.status) || this.agentsOut(c))))
    const db = this.deps.db
    const result = betweenTurns({
      branch, master: !!master?.isMaster && !master.archived, active,
      reviewing: roundsFor(db).reading(meta.masterId, id, rest),
      ...reviewHistory(db, meta.masterId, id, job.started_at, now), elapsed: now - rest
    })
    // A fast-forward may have happened since the previous look. Let Git
    // answer before writing a permanent expiry.
    if (result === 'given-up' && this.branches.get(id)?.checking) return false
    if (result === 'landed' || result === 'given-up') {
      this.branches.delete(id)
      recordJob(db, jobs => {
        if (result === 'landed') jobs.landed(id, now)
        else {
          jobs.closed(id, 'expired', now)
          this.jobHost.forget(id)
          this.ended(meta, rest)
          this.shown.delete(id)
          this.progress.delete(id)
          this.percents.delete(id)
          this.touch([id])
        }
      })
    }
    return result === 'between'
  }

  /** Where each thread of a batch stands on this host, for the host that runs the batch (`eta.board`'s `states`). */
  states(masterId: string): Record<string, FarState> {
    const out: Record<string, FarState> = {}
    for (const c of this.deps.children(masterId)) {
      if (c.archived) continue
      const turn = this.tracks.get(c.id)?.turn
      const landed = this.landedTurn.get(c.id)
      // At rest as the batch's own end reads it, where an engine here can say: an idle thread with a failure or a subagent at work is not.
      // A master of its own at rest with a batch open, or with threads named and none started, still has work:
      // it watches, as a master with an open batch does, and the time said for it is that batch's (`outlookNow`).
      const open = !!c.isMaster && !c.failure && (!!this.deps.subOpen?.(c) || (this.planned.get(c.id)?.length ?? 0) > 0)
      // One at rest behind a subagent watches too: its time is that one's (`thread`), which the same answer carries
      // (`board`), so the master's host counts it as it is counted here, not as a thread that stopped.
      const behind = c.status === 'idle' && !c.failure && !!this.shown.get(c.id)?.eta.basis.agents && this.agentsOut(c)
      const status = (open && (c.status === 'idle' || c.status === 'done')) || behind ? 'watching' : c.status === 'idle' && this.deps.done && !this.deps.done(c) ? 'stopped' : c.status
      const job = jobsFor(this.deps.db).open(c.id)
      out[c.id] = { status, ...(this.between(c, job, this.now()) ? { open: true } : {}), ...(turn !== undefined ? { turn } : {}), ...(landed !== undefined ? { landed } : {}) }
    }
    return out
  }

  /** A batch step's run on the gate queue ended (`key`: batch.ts `stepRunKey`): how long it ran and the box's load as it ended, kept until the step is seen over. */
  stepRan(key: string, ms: number): void {
    if (ms > 0) this.stepTook.set(key, { ms, load: this.load() })
    if (this.stepTook.size > 500) this.stepTook.delete(this.stepTook.keys().next().value!)
  }

  /**
   * What a run on the merge queue is. A batch's step by its kind, whatever it is named (a gate called Tests is a
   * gate: the run's key names the master and the step, batch.ts `stepRunKey`); a landing by its thread: `land`
   * for a batch thread's, whose check is a typecheck, `solo` for one outside a batch, which runs the commit tier.
   */
  private gateKindOf(run: Pick<QueueRun, 'label' | 'owner' | 'key'>): string {
    const cut = run.key?.indexOf('/') ?? -1
    if (run.key && cut > 0) {
      const step = this.deps.steps?.(run.key.slice(0, cut)).find((s) => s.id === run.key!.slice(cut + 1))
      if (step) return step.kind
    }
    if (run.owner) return this.deps.meta(run.owner)?.masterId ? 'land' : 'solo'
    return /^land\b/i.test(run.label) || !run.label ? 'land' : (/^[A-Za-z]+/.exec(run.label.trim())?.[0].toLowerCase() ?? 'land').slice(0, 24)
  }

  gateRan(ms: number, run: Pick<QueueRun, 'label' | 'owner' | 'key'> = { label: '' }): void {
    if (!(ms > 1_000)) return
    // Kept by what the run was, at the length it would have had on a quiet box: the load it ran under is put back when it is read.
    const kind = this.gateKindOf(run)
    const base = ms / loadStretch(kind, this.load())
    const runs = this.gateRuns.get(kind) ?? []
    runs.push(base)
    if (runs.length > GATE_RUNS_KEPT) runs.shift()
    this.gateRuns.set(kind, runs)
    this.sample(`gate/${kind}`, base)
  }

  /**
   * The thread's time now, as shown: held steady, late when its promise
   * has passed. Null with no basis, and for a thread whose track is still
   * being read (it follows by `onThreads`). A thread not yet started has
   * none of its own: its time is its batch's schedule's (`look`), the one
   * forecast its row, what waits for it and the head are read from.
   *
   * Inside a flush it is worked out once for every batch that asks (`Once`), but for what turns on when it is asked:
   * one that waits for a slot reads the times other threads were last shown (`limitOf`), a subagent asked after for
   * the thread above it may be cut short (`agentsDue`), and one at rest behind a subagent lets go of its board's plan
   * at each ask (`behindAgents`).
   */
  thread(meta: SessionMeta): ThreadEta | null {
    const once = this.once
    if (!once || this.dueFor.size || meta.archived || meta.failure || meta.status === 'queued') return this.timeNow(meta)
    // A batch looked at earlier in the flush may have moved the deploy this thread's work would meet.
    const due = this.deployDue(this.now()) ?? Infinity
    const kept = once.times.get(meta.id)
    if (kept && (kept.due === due || Math.min(kept.due, due) >= kept.reach)) return kept.eta
    this.reach = 0
    const eta = this.timeNow(meta)
    if (!eta || meta.status !== 'idle') once.times.set(meta.id, { eta, due, reach: this.reach })
    return eta
  }

  /** When this host is next due to restart for a deploy, by the schedules last made (a fresh look here would ask for this thread again); null where a deploy restarts nothing here. */
  private deployDue(now: number): number | null {
    const local = this.deps.localDeploy?.()
    if (!local) return null
    let due = typeof local === 'number' ? local + (this.stepUsual('deploy')?.median ?? 0) : Infinity
    for (const { batch } of this.looks.values()) {
      for (const step of batch.coming) {
        if (step.kind === 'step' && (step.stepKind === 'deploy' || step.stepKind === 'release') && step.eta && step.eta.at > now)
          due = Math.min(due, step.eta.at)
      }
    }
    return due
  }

  private timeNow(meta: SessionMeta): ThreadEta | null {
    if (meta.archived) {
      // Nothing of its percent outlives it: a thread taken out of the archive starts clean.
      this.progress.delete(meta.id)
      this.percents.delete(meta.id)
      return null
    }
    if (meta.parentId && !this.subs.has(meta.id)) this.subs.set(meta.id, this.now())
    const queued = meta.status === 'queued'
    const now = this.now()
    // The subagents it has out, each timed as a thread is: its own result comes no sooner than theirs.
    const agents = this.agentsDue(meta, now)
    // At rest behind them: its turn is over and their report will wake it (batch.ts `done`: it is not done).
    const behind = !!agents && meta.status === 'idle' && !meta.failure
    const track = this.tracks.get(meta.id)
    const store = meta.masterId && !meta.parentId && !meta.isMaster ? jobsFor(this.deps.db) : null
    const open = store?.open(meta.id) ?? null
    if (!track) {
      if (!this.loading.has(meta.id) && (isWorking(meta.status) || queued || behind || !!meta.failure || open?.scope === 'lands')) void this.ensure(meta.id).then(() => this.touch([meta.id]))
      return null
    }
    const limit = this.limitOf(meta, now)
    const between = !behind && !!track.rest?.turned && this.between(meta, open, now)
    if (!isWorking(meta.status) && !limit && !behind && !between) {
      if (track.run && !meta.isMaster && !queued && !track.rest?.turned) {
        this.observations.sample(meta.id, track.run.startedAt, now, null, meta.status, this.facts(meta, track, now))
      }
      this.shown.delete(meta.id)
      return null
    }
    // A thread at rest on a limit goes on with the run it left.
    const facts = this.facts(meta, track, now)
    // Its run over and a subagent still out: its result is that one's report, due when the subagent is.
    if (!track.run && !between) return behind ? this.behindAgents(meta, track, agents!, now) : null
    // A turn can keep talking after its landing. It cannot start a new job.
    const run = track.run?.startedAt ?? open!.recent ?? open!.started_at
    const landed = this.landedTurn.get(meta.id)
    if (facts.lands && !open && (landed === undefined || landed < 0 || landed >= track.turn) && store?.jobAt(meta.id, run)?.closed) return null
    const turn = between ? null : this.workOf(meta.id, facts)
    const job = this.jobHost.forecast(meta, track, facts, now, open, between, turn?.left)
    const started = job?.start ?? open?.started_at ?? run
    const work = job?.work ?? turn
    const working = isWorking(meta.status)
    const gateAhead = working ? (this.deps.gateAhead?.(meta.id) ?? 0) : 0
    const gateRunning = working ? (this.deps.gateRunning?.(meta.id) ?? null) : null
    const aheadRuns = gateAhead ? (this.deps.gateAheadRuns?.(meta.id) ?? null) : null
    const gate = gateAhead || gateRunning !== null ? { ahead: gateAhead, each: this.gateEach(this.gateKindOf({ label: 'land', owner: meta.id })), ...(gateRunning !== null ? { running: gateRunning } : {}), ...(aheadRuns?.length === gateAhead ? { aheadMs: this.gateAheadMs(aheadRuns) } : {}) } : null
    let restart: KnownWaits['restart']
    if (working && !gate && work) {
      this.reach = Math.max(this.reach, now + work.left)
      const due = this.deployDue(now)
      if (due !== null && due >= now && due < now + work.left) {
        try {
          // Other waits can last hours. Never borrow the parent key for a restart.
          const learned = this.model.get('wait/restart')
          const ms = Math.round(learned ? Math.exp(learned.mean) : waitsFor(this.deps.db).restart())
          if (ms > 0) restart = { due: Math.round(due), ms }
        } catch (error) { this.failed(error) }
      }
    }
    // A subagent lands nothing of its own: it waits in no line at the merge queue.
    const waits: KnownWaits = { gate, limit, restart, ...(working && !gate && !meta.parentId ? { line: this.lineWait(meta, facts, work, now) } : {}), ...(agents ? { agents } : {}) }
    const before = this.shown.get(meta.id)
    const closed = working && !job ? track.run?.closedAt : undefined
    const grace = closed !== undefined && now >= closed && now - closed < FINISH_GRACE_MS && before?.run === started
    // With no open step the whole-run prior can replace the last few seconds by hours.
    // Reuse the finish only, never the completed steps or the wait that used to set it.
    const read = threadEta({ now, status: meta.status, work, job: job?.work, steps: between ? [] : track.steps, waits })
    const persistent = runsPersistent(meta.provider, meta.model, meta.reasoning)
    const planned = !facts.steps.length && this.plannedMinutes.has(meta.id)
    let eta = read && persistent && !between ? persistentEta(read, planned || !!gate || !!agents) : read
    if (closed !== undefined && read && !gate && !agents && !read.basis.waits?.length) {
      if (grace && (!eta || eta.at > before.eta.at) && !before.eta.basis.agents && !before.eta.basis.waits?.length) {
        const { at, low, high, asOf, basis } = before.eta
        // A parent must still see a live dependency when the previous finish has passed.
        const due = closed + FINISH_GRACE_MS
        eta = at > now ? { at, low, high, asOf, basis } : { at: due, low: now, high: Math.max(due, high), asOf: now, basis }
      }
      if (eta) eta.finishing = true
    }
    if (persistent && !eta) {
      this.progress.delete(meta.id)
      this.percents.delete(meta.id)
    }
    // A time held from before stands only inside what the host knows: never before the merge queue or a limit's
    // reset allows, and while what the thread runs has gone quiet (runWatch.ts `quietSince`) never sooner than it was.
    // The start table's answer gives way to the running one after the first minute: its range goes with it, though
    // the time may be held.
    const freshRange = this.startShown.has(meta.id) && !work?.start
    const settled = settle(before, eta, started, now, { floor: earliest({ now, status: meta.status, waits }), noSooner: !!meta.busyWith?.quietSince, ...(freshRange ? { freshRange } : {}) })
    // A held time says the waits it was worked out with: a line at the merge queue that came, went or changed by
    // less than a move worth showing is in neither the time nor its words (a hover never names minutes the time
    // shown leaves out).
    if (settled && before && before.run === settled.run && settled.eta.at === before.eta.at && !gate && (waits.line || this.lineShown.has(meta.id))) {
      const { waits: _fresh, ...basis } = settled.eta.basis
      settled.eta = { ...settled.eta, basis: { ...basis, ...(before.eta.basis.waits ? { waits: before.eta.basis.waits } : {}) } }
    }
    if (settled && !gate && settled.eta.basis.waits?.some((w) => w.kind === 'gate-queue')) this.lineShown.add(meta.id)
    else this.lineShown.delete(meta.id)
    if (settled) this.shown.set(meta.id, before?.run === settled.run && before.boardPlan ? { ...settled, boardPlan: before.boardPlan } : settled)
    else this.shown.delete(meta.id)
    if (settled && work?.start) this.startShown.add(meta.id)
    else this.startShown.delete(meta.id)
    // The answer is remembered as it was shown (held, and past the gate's floor): that is what the range is judged
    // around. One shown for a thread at rest on a limit counts a wait, not work, and is not remembered.
    if (settled && facts.lands && !settled.eta.job) {
      settled.eta.job = { now: facts.landing ? 'landing' : 'build', ends: { landing: settled.eta.at } }
    }
    const prior = open && open.recent !== run ? open.worked : 0
    const progressFacts = facts.lands ? { ...facts, worked: job?.worked ?? prior + facts.worked } : facts
    const out = settled ? this.withProgress(meta, track, progressFacts, work, settled.eta, now, behind && !working && !limit, started, job?.work.workLeft) : null
    if (!meta.isMaster) this.observations.sample(meta.id, run, now, out, meta.status, facts, work)
    if (job && settled && !settled.eta.basis.agents && !limit) this.jobHost.shoot(meta.id, now, job.worked, job.work)
    // With it, the percent this very answer says, where it says one to a reader (a master's own turn is said none:
    // its row is its batch's): what the percent's live score is read from, to the point a reader was shown.
    const pct = out?.progress && !meta.isMaster ? percentOf({ ...out.progress, floor: undefined }, out.asOf, now) : undefined
    // Nor is one whose time is a subagent's (`basis.agents`): the run is judged by its own worked clock, which stops
    // when it ends its turn to wait for the report, so that answer would teach the thread's own keys a miss of the
    // subagent's length and score a percent the thread never said of its own work.
    if (work && settled && track.run && isWorking(meta.status) && !settled.eta.basis.agents) {
      // Job duration and progress are never calibration samples of a single turn.
      if (turn) this.shoot(meta.id, track.run.startedAt, facts, { raw: turn.raw, left: job ? turn.left : Math.max(settled.eta.at - now, MIN), ...(turn.more ? { more: turn.more } : {}), ...(!facts.lands && pct !== undefined ? { pct } : {}) })
    }
    return out
  }

  /**
   * A thread's time with how far through its run it is (docs/agents/etas.md "The percent"): the work behind it
   * over the whole the time shown implies, on the worked clock. At work, the whole is the work so far and the time
   * left to the finish shown, so the percent reads 100 at that instant and the two never tell two stories; stopped
   * on a limit the clock stands still, and the whole is the work so far and the work left. Said as of the time's own
   * `asOf`, so nothing here changes while the time is held and the clock runs. Sent only for a thread with a task
   * list: with none, past its first minutes, the percent was 20 points off in the middle over the box's history.
   */
  private withProgress(meta: SessionMeta, track: Track, facts: WorkFacts, work: ReturnType<typeof workLeft>, eta: ThreadEta, now: number, /** at rest behind a subagent, its run still open */ behind = false, started = track.run?.startedAt ?? 0, remaining?: number): ThreadEta {
    const previous = this.percents.get(meta.id)
    if (eta.job?.between && previous?.run === started && previous.sent.rate === 0 && previous.sent.worked === Math.round(facts.worked)) {
      return { ...eta, progress: previous.sent }
    }
    const rate = isWorking(meta.status) && !eta.job?.between && !(eta.job && eta.basis.agents) ? 1 : 0
    // At rest behind a subagent its own clock stands still, as the worked clock it is judged by does: the whole is
    // the work so far and everything to the finish as it stood when the time was last worked out (the wait and what
    // its list has left), so the percent holds through the wait and, when the report wakes it, goes on from there.
    const left = remaining ?? (rate ? eta.at - now : behind ? eta.at - eta.asOf : (work?.left ?? 0))
    const total = Math.max(facts.worked + left, facts.worked + 1_000)
    // As of the time's `asOf`, counted back at the rate it counts on by, so a reader at this instant gets the work
    // behind it exactly, whatever the clock did since then (a stop and a start under a held time: the figure may
    // then be below zero, which a reader with an older clock reads as 0).
    const base = { worked: Math.round(facts.worked - rate * Math.max(now - eta.asOf, 0)), total: Math.round(total), rate }
    const progress = this.heldProgress(meta.id, started, base, eta.asOf, eta, now, this.planOf(meta))
    this.progress.set(meta.id, { progress, asOf: eta.asOf })
    // A subagent says one with no list too: over the box's finished subagents its percent was as near the truth
    // with none (12 points off in the middle) as a thread's is with one (docs/agents/etas.md "Subagents").
    return track.steps.length || meta.parentId || eta.job ? { ...eta, progress } : eta
  }

  /**
   * The subagents a thread has out that have a time (docs/agents/etas.md "Subagents"): how many, when the last of
   * them is due, and the far end of that one's range. Each is timed by `thread`, as any thread is, so the time
   * counted here is the one its own page shows; a subagent's own subagents are counted into it the same way. One
   * with no time (no basis yet, stopped on him) says nothing: the thread above keeps its own. Null with none.
   */
  private agentsDue(meta: SessionMeta, now: number): NonNullable<KnownWaits['agents']> | null {
    // A circle of parents asks no one twice.
    if (this.dueFor.has(meta.id) || this.dueFor.size >= 8) return null
    const ids = this.agentIds(meta)
    if (!ids.length) return null
    this.dueFor.add(meta.id)
    try {
      const due = { count: 0, until: 0, low: 0, high: 0 }
      for (const id of ids) {
        const kid = this.deps.meta(id)
        if (!kid || kid.archived || kid.parentId !== meta.id) continue
        const eta = this.thread(kid)
        if (!eta || eta.at <= now) continue
        due.count++
        // The range is the last one's own: the one the thread above is waiting for at the end.
        if (eta.at >= due.until) Object.assign(due, { until: eta.at, low: eta.low, high: eta.high })
      }
      return due.count ? due : null
    } finally {
      this.dueFor.delete(meta.id)
    }
  }

  /**
   * The subagents of a thread that may have a time: each one at work, and each at rest that has subagents of its
   * own (it may be waiting behind them, as the thread above may be behind it). Read from the index's own rows
   * where the host gives them (`agents`: a status each, no decoration); else the live ones the thread's meta lists.
   */
  private agentIds(meta: Pick<SessionMeta, 'id' | 'background'>): string[] {
    const rows = this.deps.agents?.(meta.id)
    if (!rows) return meta.background?.agents ?? []
    return rows.filter((r) => !r.archived && (isWorking(r.status) || (r.status === 'idle' && this.agentsOut(r)))).map((r) => r.id)
  }

  /** Whether a thread has a subagent at work, at any depth: one at rest counts for the ones at work under it. */
  private agentsOut(meta: Pick<SessionMeta, 'id' | 'background'>, depth = 0): boolean {
    const rows = this.deps.agents?.(meta.id)
    if (!rows) return (meta.background?.agents.length ?? 0) > 0
    return rows.some((r) => !r.archived && (isWorking(r.status) || (r.status === 'idle' && depth < 8 && this.agentsOut({ id: r.id, background: null }, depth + 1))))
  }

  /**
   * The times of a thread's subagents at work, at any depth, by id: what a board's row says on the line of each
   * (boardDigest.ts). Each is the time its own page shows (`thread`), short. Null with none timed.
   */
  agentTimes(meta: SessionMeta): Record<string, AgentEta> | null {
    const out: Record<string, AgentEta> = {}
    const seen = new Set([meta.id])
    const stack: Pick<SessionMeta, 'id' | 'background'>[] = [meta]
    while (stack.length && seen.size <= 64) {
      for (const id of this.agentIds(stack.pop()!)) {
        if (seen.has(id)) continue
        seen.add(id)
        const kid = this.deps.meta(id)
        if (!kid || kid.archived) continue
        stack.push(kid)
        // A line is drawn for one at work: one at rest behind its own subagents is passed through to them.
        const eta = isWorking(kid.status) ? this.thread(kid) : null
        if (eta) out[id] = { stage: eta.job?.now ?? (eta.after?.find(a => a.status === 'in_progress')?.kind ?? 'build'), ...(eta.finishing ? { finishing: true } : {}), at: eta.at, asOf: eta.asOf, ...(eta.slip ? { slip: eta.slip } : {}), ...(eta.progress ? { progress: eta.progress } : {}) }
      }
    }
    return Object.keys(out).length ? out : null
  }

  /** The threads whose subagents are being asked after now (`agentsDue`). */
  private readonly dueFor = new Set<string>()

  /**
   * A thread at rest with its run over and a subagent still out: no work of its own is left to reckon, so its
   * time is the subagent's, held as any time is and never in the past. It is said no percent: its run is over,
   * and the report will begin another, of which nothing is known. Its batch counts it at the work behind it over
   * that and the wait (`batchProgress`), its clock standing still.
   */
  private behindAgents(meta: SessionMeta, track: Track, agents: NonNullable<KnownWaits['agents']>, now: number): ThreadEta {
    const minute = (at: number): number => Math.round(at / MIN) * MIN
    const at = Math.max(minute(agents.until), minute(now) + MIN)
    const eta: ThreadEta = { at, low: Math.min(agents.low, at), high: Math.max(agents.high, at), asOf: now, basis: { from: 'history', samples: 0, agents: { count: agents.count, until: at } } }
    const settled = settle(this.shown.get(meta.id), eta, track.ended ?? 0, now, { floor: at })!
    this.shown.set(meta.id, settled)
    this.startShown.delete(meta.id)
    this.lineShown.delete(meta.id)
    this.percents.delete(meta.id)
    const worked = workedAt(track, now)
    this.progress.set(meta.id, { progress: { worked: Math.round(worked), total: Math.round(Math.max(worked + (settled.eta.at - settled.eta.asOf), worked + 1_000)), rate: 0 }, asOf: settled.eta.asOf })
    return settled.eta
  }

  /**
   * The slipping rule. A percent may fall only when the time moved by a move worth telling since the percent last
   * rose (estimate.ts `moved`: a quarter of what was left and ten minutes at least, or gone late; the threshold
   * that writes a moved-time line). Short of that it holds where it stood (`floor`) until the work catches up: he
   * does not watch 80 become 76 for a time that crept, and is not told 80 when the time moved an hour.
   */
  private heldProgress(key: string, run: number, base: EtaProgress, asOf: number, eta: Pick<Eta, 'at' | 'slip'>, now: number, plan?: Told | null): EtaProgress {
    const pct = percentOf(base, asOf, now)
    const was = this.percents.get(key)
    // What a reader shows at this instant from what was last sent: it has counted on since.
    const shown = was && was.run === run ? percentOf(was.sent, was.sentAsOf, now) : -1
    // A row with an Update to write falls once that Update is written (`tell` moved the plan: its `asOf` is later than
    // the one this percent was held under), never before it and never on a move the line is silent on: a move that
    // undoes itself before the line is written leaves no fall behind. One with no plan (no master, nothing said yet)
    // is judged against the time it last rose with.
    const toldAt = plan?.asOf
    const released = plan ? was?.toldAt !== undefined && plan.asOf > was.toldAt : !!was && moved({ at: was.at, asOf: was.asOf, late: was.late }, eta)
    if (!was || was.run !== run || pct > shown || released) {
      this.percents.set(key, { run, at: eta.at, asOf: now, late: !!eta.slip, sent: base, sentAsOf: asOf, ...(toldAt !== undefined ? { toldAt } : {}) })
      return base
    }
    // A plan first said since it was held (the first time said is no move): it is judged against that plan from now.
    const kept = was.toldAt ?? toldAt
    // The same percent: sent as it is, and the time a move is judged against stays where it was.
    if (pct === shown) {
      this.percents.set(key, { ...was, sent: base, sentAsOf: asOf, ...(kept !== undefined ? { toldAt: kept } : {}) })
      return base
    }
    // Held: the time it stood with stays the one a move is judged against, until the percent rises again.
    const held = { ...base, floor: shown }
    this.percents.set(key, { ...was, sent: held, sentAsOf: asOf, ...(kept !== undefined ? { toldAt: kept } : {}) })
    return held
  }

  /** The plan a batch thread's moves are told against (its history's: the time as last told), null for any other. */
  private planOf(meta: Pick<SessionMeta, 'id' | 'masterId' | 'parentId'>): Told | null {
    return meta.masterId && !meta.parentId ? this.history.plan(meta.id) : null
  }

  /** How long a thread that has its result worked: every run of it as kept (`eta_runs`), else, with none kept, its newest run as its track has it; 0 with neither. */
  private doneWork(sessionId: string): number {
    const runs = this.runsWork(sessionId)
    return runs > 0 ? runs : (this.tracks.get(sessionId)?.worked ?? 0)
  }

  private runsWork(sessionId: string): number {
    let kept = this.doneWorked.get(sessionId)
    if (kept === undefined) {
      try {
        kept = (this.deps.db.prepare(`SELECT COALESCE(SUM(worked), 0) AS ms FROM eta_runs WHERE session_id = ?`).get(sessionId) as { ms: number } | undefined)?.ms ?? 0
      } catch {
        kept = 0
      }
      this.doneWorked.set(sessionId, kept)
      if (this.doneWorked.size > 2_000) this.doneWorked.delete(this.doneWorked.keys().next().value!)
    }
    return kept
  }

  /**
   * How far through its work a batch is: the work behind its threads over the work expected of them and of what is
   * coming (the threads its master will start, the steps not begun), each by its expected work, so a thread of a day
   * weighs more than one of ten minutes. A thread with its result counts whole; one held at a percent counts at it.
   * None with no finish, and none while a thread out has a time and nothing to make a percent of (another host on
   * an older build): never a guess.
   */
  private batchProgress(masterId: string, look: Look, batch: BatchEta, now: number): EtaProgress | null {
    // No finish, no percent; what it held stands for when the finish is back (a thread that asked him a question
    // and went on), and goes when the batch closes (`tickBegin`).
    if (!batch.finish) return null
    const asOf = batch.finish.asOf
    const far = this.farTimes.get(masterId) ?? {}
    let behind = 0
    let total = 0
    let rate = 0
    const counted = new Set<string>()
    const whole = (id: string): void => {
      if (counted.has(id)) return
      counted.add(id)
      const worked = this.doneWork(id)
      behind += worked
      total += worked
    }
    // The percent is of the pass now on (batchPass.ts): a thread done in an earlier pass is no part of it, on
    // either side, or 52 done yesterday would put five started tonight at 93 percent before one has moved.
    // A far thread carries no start here (createdAt 0) and no row: it is live or it is not, with no times.
    const metas = new Map(look.children.map((m) => [m.id, m]))
    const pass = passOf(
      look.given.children.flatMap((c) => (c.outside ? [] : [{ id: c.id, live: !c.done, done: !!c.done, startedAt: c.createdAt || null, restedAt: metas.get(c.id)?.updatedAt ?? null }])),
      this.deps.passFloor?.(masterId)
    )
    for (const c of look.given.children) {
      if (c.outside) continue
      if (c.done) {
        if (pass.ids.has(c.id)) whole(c.id)
        continue
      }
      counted.add(c.id)
      // A master of its own counts as its batch does, where that batch has been looked at; else as its own turn.
      const sub = this.looks.get(c.id)?.batch
      const said = c.far
        ? far[c.id]?.progress
          ? { progress: far[c.id].progress!, asOf: far[c.id].asOf }
          : undefined
        : sub?.progress && sub.finish
          ? { progress: sub.progress, asOf: sub.finish.asOf }
          : look.times.get(c.id)
            ? this.progress.get(c.id)
            : undefined
      if (!said) return null
      const p = said.progress
      const counts = p.worked + p.rate * Math.max(now - said.asOf, 0)
      const held = ((p.floor ?? 0) / 100) * p.total
      // One held at its percent counts at it, and one at the end of its expected work at that: neither clock adds
      // anything until the work catches up or the time moves.
      behind += Math.min(Math.max(counts, held, 0), p.total)
      total += p.total
      if (counts >= held && counts < p.total) rate += p.rate
    }
    // A thread the batch landed and that was archived since is work behind it all the same.
    // In this pass alone: one with no time known counts, as it did before the pass was the measure.
    for (const a of this.deps.archived?.(masterId) ?? []) if (a.at === undefined || pass.since === null || a.at > pass.since) whole(a.id)
    // What is coming and has not begun: a step that runs is under way beside the threads, and counted on neither side.
    const running = new Set(look.out.running)
    for (const c of batch.coming) if (c.eta && c.startAt !== undefined && !running.has(c.id)) total += Math.max(c.eta.at - c.startAt, 0)
    if (!(total > 0)) return null
    const base = { worked: Math.round(behind - rate * Math.max(now - asOf, 0)), total: Math.round(total), rate }
    return this.heldProgress(`batch:${masterId}`, this.batchRun.get(masterId) ?? 0, base, asOf, batch.finish, now, this.told.get(`${masterId}:`)?.told ?? null)
  }

  /** The thread's time, short, for its own header and a master's brief. */
  metaEta(sessionId: string): MetaEta | null {
    const eta = this.shown.get(sessionId)?.eta
    return eta ? { ...(eta.job ? { stage: eta.job.now } : {}), ...(eta.finishing ? { finishing: true } : {}), at: eta.at, ...(eta.slip ? { slip: eta.slip } : {}), ...(eta.step ? { step: eta.step.name } : {}) } : null
  }

  /** The batch's finish as last shown, for a brief that must change nothing (mastersBrief.ts). */
  finishShown(masterId: string): Eta | null {
    return this.finishes.get(masterId)?.eta ?? null
  }

  /** The finish as it stands for a thread (a status row carries it): the batch's for a master, its own otherwise. */
  finishAt(sessionId: string): number | null {
    return this.finishes.get(sessionId)?.eta.at ?? this.shown.get(sessionId)?.eta.at ?? null
  }

  /** A few answers along a run are remembered, each further on than the last, and judged when the run ends. */
  private shoot(sessionId: string, run: number, facts: WorkFacts, work: { raw: number; left: number; more?: number; pct?: number }): void {
    let kept = this.shots.get(sessionId)
    // A new run starts its own: what a run that was given up left behind goes.
    if (kept?.run !== run) {
      kept = { run, shots: [] }
      this.shots.set(sessionId, kept)
    }
    // Each a fifth again as far in as the last, or a quarter of a minute on, whichever is more: one lies within a
    // fifth of any mark of a run of five minutes or of two days.
    const last = kept.shots[kept.shots.length - 1]
    if (kept.shots.length >= SHOTS_MAX || (last && facts.worked < Math.max(last.worked * 1.2, last.worked + 15_000))) return
    kept.shots.push({ worked: facts.worked, raw: work.raw, left: work.left, ...(work.more ? { more: work.more } : {}), key: calibKey(facts), ...(work.pct !== undefined ? { pct: work.pct } : {}) })
  }

  // ── a batch's outlook ───────────────────────────────────────────────

  /** Null: its time ran out where that is no answer. The time was that of the batch that asked (`subFinish`), or
   *  this one is looked at again in the same flush, with what it had worked out kept (`flushLooks`). */
  private outlookOf(masterId: string): Look | null {
    const asked = this.looking.size > 0
    const known = this.once?.times.size ?? 0
    // Marked while it is looked at: a sub-master under it that named it back finds it here and takes no finish from it.
    const outer = !this.looking.has(masterId)
    this.looking.add(masterId)
    const started = performance.now()
    try {
      return budgeted(FORECAST_BUDGET_MS, () => this.outlookNow(masterId))
    } catch (err) {
      const again = this.toCome.has(masterId) && (this.once?.times.size ?? 0) > known
      if ((asked || again) && err instanceof ForecastStopped && err.why === 'time') return null
      // A forecast that went past its count or its time, or threw, gives its batch no time, never the host its loop.
      this.stopped(masterId, err, started)
      return this.noTime(masterId)
    } finally {
      if (outer) this.looking.delete(masterId)
    }
  }

  /** A batch whose forecast stopped: its threads and its finish have no time, and nothing is listed as coming. */
  private noTime(masterId: string): Look {
    let children: SessionMeta[] = []
    try {
      children = this.deps.children(masterId).filter((c) => !c.archived)
    } catch {
      // the batch's threads could not be read either: none listed
    }
    const given: OutlookInput = { now: this.now(), children: [], planned: [], steps: [] }
    const out: Outlook = { coming: [], queued: {}, held: [], missing: [], lengthless: [], running: [] }
    return { given, out, children, times: new Map(children.map((c) => [c.id, null])), names: new Map(children.map((c) => [c.id, c.title])) }
  }

  /** One stall line for a forecast that stopped: the batch, the loop (or what threw), and how long it ran. */
  private stopped(masterId: string, err: unknown, started: number): void {
    const what = err instanceof ForecastStopped ? `loop="${err.loop}" ${err.why === 'bound' ? 'past its count' : 'past its time'}` : `threw="${err instanceof Error ? err.message : String(err)}"`
    this.stalled(`stopped:${masterId}`, `eta-stopped batch=${masterId} ${what} after ${Math.round(performance.now() - started)}ms: no time for it`)
  }

  private readonly stallTold = new Map<string, number>()
  /** A stall line, once a minute for each cause. */
  private stalled(key: string, line: string): void {
    const now = performance.now()
    if (now - (this.stallTold.get(key) ?? -Infinity) < 60_000) return
    this.stallTold.set(key, now)
    if (this.stallTold.size > 200) this.stallTold.delete(this.stallTold.keys().next().value!)
    this.deps.stall?.(line)
  }

  /** A sub-master's own batch as it is expected done; null while it has no finish, or would be asked in a circle. */
  private subFinish(masterId: string): Eta | null {
    if (this.looking.has(masterId)) return null
    return this.look(masterId).batch.finish ?? null
  }

  private judgments?: PlanJudgments

  private outlookNow(masterId: string): Look {
    const now = this.now()
    const children = this.deps.children(masterId).filter((c) => !c.archived)
    const times = new Map<string, ThreadEta | null>()
    // The land step is the threads' own landings (open from the first one held to the last): its time is theirs.
    // A batch the engine has closed runs no step, whatever its stored list still holds; one the master has only
    // planned is yet to open.
    const open = !this.deps.batchOpen || this.deps.batchOpen(masterId) || this.planned.has(masterId)
    const master = this.deps.meta(masterId)
    const workspace = stepWorkspace(this.deps.db, master)
    const jobs = jobsFor(this.deps.db)
    if (!this.judgments && (this.planned.has(masterId) || this.plannedMinutes.size)) {
      this.judgments = new PlanJudgments()
      const off = this.judgments.watch(jobs, (key, value) => this.sample(key, value))
      this.offs.push(() => {
        off()
        this.judgments = undefined
      })
    }
    const batchSteps = open ? (this.deps.steps?.(masterId) ?? []) : []
    const eachLanding = new Set(this.deps.eachLanding?.(masterId) ?? [])
    // The checks still to start after a landing, as the engine has them: one keeps the last landing's outcome
    // until it runs again, so its status does not say it is still to come.
    const landingLeft = this.deps.landingLeft?.(masterId)
    const byId = new Map(batchSteps.map((s) => [s.id, s]))
    const checksLeft = landingLeft?.map((id) => {
      const step = byId.get(id)
      return step ? { id, name: step.name, kind: step.kind, usual: this.stepUsual(step.kind, workspace, step.name) } : { usual: null }
    })
    // The checks the rules run after each landing: one run of them is owed for every landing still to come.
    const landingChecks = batchSteps.filter((s) => eachLanding.has(s.id)).map((s) => ({ id: s.id, name: s.name, kind: s.kind, usual: this.stepUsual(s.kind, workspace, s.name) }))
    // A thread owes a run while its landing is still to come: one that has made none, or one that landed and is
    // in a later turn than the one it landed in (it was sent back, and works again or waits to). The rest of the
    // turn a landing was made in (its report after the merge, a question to him in it, the background work it
    // watches after) is not another landing to come. Which turn it landed in is noted as the landing is made
    // (`landed`, `Track.turn`): no clock is set against another and no look's timing is in it. Where that was never noted (a landing from before this was kept, a thread whose rows are not read)
    // whether it owes is not known: the checks are listed with no time and the batch has no finish, never one
    // that leaves them out.
    const lands = (t: LandFacts & { id: string }): boolean | 'unsure' => {
      if (!open) return false
      const landed = this.deps.lands?.(masterId, t) ?? null
      if (landed === null) return false
      if (landed === 0) return true
      const track = this.tracks.get(t.id)
      if (track) this.renoteLanding(t.id)
      const noted = this.landedTurn.get(t.id)
      if (!track || noted === undefined || noted < 0) return 'unsure'
      return track.turn > noted
    }
    const owing = (owes: boolean | 'unsure'): { lands?: true | 'unsure' } => (owes ? { lands: owes } : {})
    // Who holds a running slot here, as the scheduler counts them; with no count, a thread at work.
    const live = this.deps.slots?.()?.live
    const holds = (c: SessionMeta): boolean => (live ? live.has(c.id) : isWorking(c.status))
    // The threads outside this batch that a queued one here still waits for (the scheduler's own word that the
    // wait is unmet): each is given to the outlook with its own time, or none, so the waiter starts after it.
    const outside = new Map<string, OutlookChild>()
    // A resume reads the finishes of the threads holding slots. Read those first,
    // even when the waiting thread comes first on the board.
    const starts = children.some((c) => c.status === 'queued') || (this.planned.get(masterId)?.length ?? 0) > 0
    const resuming = live?.size && children.some(c => c.failure && LIMITS.has(c.failure.kind) && !isWorking(c.status))
    const slots = starts || resuming ? this.slotsFor(children, now) : undefined
    const holders = new Map<string, ThreadEta | null>()
    if (resuming && live) {
      for (const c of children) if (live.has(c.id) && isWorking(c.status)) holders.set(c.id, this.thread(c))
    }
    const input: OutlookChild[] = children.map((c, n) => {
      pass('look: the batch\'s threads', n, children.length)
      const minutes = this.plannedMinutes.get(c.id)
      if (minutes) this.judgments?.remember(c.id, minutes)
      const base = { id: c.id, title: c.title, createdAt: c.createdAt }
      if (c.status === 'queued') {
        const met = !c.after || (this.deps.afterMet?.(c) ?? false)
        const sibling = !met && c.after && !children.some((x) => x.id === c.after) ? this.metaOf(c.after) : null
        if (sibling && !outside.has(sibling.id)) outside.set(sibling.id, { id: sibling.id, title: sibling.title, createdAt: sibling.createdAt, done: false, outside: true, eta: this.thread(sibling) })
        // One whose start the scheduler has reserved holds its slot already (it is among the `live`).
        return { ...base, done: false, ...owing(lands(c)), ...(live?.has(c.id) ? { holds: true } : {}), queued: { after: met ? null : (c.after ?? null), whole: this.queuedLength(c, masterId) } }
      }
      const own = holders.has(c.id) ? holders.get(c.id)! : this.thread(c)
      // Done as the batch's own end reads it (batch.ts `done`): a thread at rest after a completed turn with no
      // failure, no subagent at work and no landing in flight has its result, whatever its list still holds. A
      // thread that waits for it may start; a message that takes it up again gives it a time again. One idle
      // before its first message, or cut off mid-turn, is not done: with no time it holds what waits for it.
      // A prototype the batch may end over (it waits on his pick) has not delivered what a named thread waits
      // for: it is read by its own state alone.
      // One that has never run has delivered nothing either: the engine's word is asked as well.
      // Nor is one at rest behind a subagent, at any depth (its time is that one's: `thread`): its result is still
      // to come. The batch's own end reads its live subagents alone (batch.ts `done`), so for a chain through a
      // subagent that sleeps behind its own the forecast keeps the thread where the batch's end would not wait.
      const behind = c.status === 'idle' && !!own?.basis.agents
      const atRest = c.status === 'done' || (c.status === 'idle' && !c.failure && !(c.background?.agents.length ?? 0) && !behind)
      const engine = (this.deps.done ? this.deps.done(c) : atRest) && !behind
      // A master whose own board names threads it has started none of has work the engine cannot speak of (no
      // batch is open for it yet): at rest after its turn, it is not done while that plan stands.
      const plans = !!c.isMaster && (this.planned.get(c.id)?.length ?? 0) > 0
      // The scheduler may start a sibling while the master still owes this job a review.
      const waiting = open && !!own?.job?.between
      const done = !waiting && (c.threadType === 'prototype' ? atRest && engine : engine) && !plans
      // A master of its own with a batch still open is not done until that batch is (batch.ts `done`), whatever
      // its own turn has left: its time is its batch's finish where that is later, and none while that batch has none.
      // So is one whose own board has threads it will start and has started none of (no batch is open yet for the
      // engine to speak of). And its own turn is work too: stopped on a question to him, it has no time, whatever
      // its batch's; only at rest after a turn that ended does its batch's finish stand alone.
      // A master with a batch open never idles: its turn over, it is `watching` (sessions.ts), and what its own
      // turn was expected to take is no longer owed.
      const sub = !done && (this.deps.subOpen?.(c) || plans) ? this.subFinish(c.id) : undefined
      const over = atRest || c.status === 'watching'
      // Its turn over, only minutes it stated itself still stand (work it means to do after its batch): a time
      // from how long such turns have run is for the turn that ended.
      // A wait it is in (its own landing in the gate queue) is owed whatever the turn's own length was.
      const tail = !!own?.basis.waits?.length || !!this.tracks.get(c.id)?.landing
      const mine = over && own?.basis.from !== 'estimates' && !tail ? null : own
      const joined = sub === undefined ? own : sub === null || (!own && !over) ? null : joinEta(mine, sub)
      // A master of its own says how far its batch is on its own board: its row here is that batch's finish, and no percent of its turn.
      let eta = joined
      if (sub !== undefined) {
        if (joined?.progress) {
          const { progress: _own, ...rest } = joined
          eta = rest
        }
      }
      times.set(c.id, eta)
      return { ...base, done, eta: done ? null : eta, holds: holds(c), ...(done ? {} : owing(lands(c))) }
    })
    // The threads of other batches that wait for a slot here stand in the same line, in the scheduler's order:
    // each takes its slot in its turn, and is no row and no part of the finish here. Each waits for what it waits
    // for: the thread one of them is `after` is given too, with its own time, so it is ready when that thread is
    // due and not before (left out, it would be no waiter at all, and its slot would go to a younger thread).
    const mine = new Set(children.map((c) => c.id))
    // The scheduler's line matters to a thread still to start and to one the master will start: each needs a slot.
    const line = starts ? this.deps.line?.() : undefined
    for (const [n, c] of (line?.queued ?? []).entries()) {
      pass('look: the host\'s line', n, line!.queued.length)
      if (mine.has(c.id) || c.parentId || c.archived) continue
      const met = !c.after || (this.deps.afterMet?.(c) ?? false)
      outside.set(c.id, { id: c.id, title: c.title, createdAt: c.createdAt, done: false, outside: true, ...(live?.has(c.id) ? { holds: true } : {}), queued: { after: met ? null : (c.after ?? null), whole: this.queuedLength(c, masterId) } })
    }
    for (const c of line?.queued ?? []) {
      if (mine.has(c.id) || !c.after || outside.has(c.after) || mine.has(c.after) || outside.get(c.id)?.queued?.after !== c.after) continue
      const sibling = this.metaOf(c.after)
      if (sibling) outside.set(sibling.id, { id: sibling.id, title: sibling.title, createdAt: sibling.createdAt, done: false, outside: true, eta: this.thread(sibling) })
    }
    input.push(...outside.values())
    const names = new Map(children.map((c) => [c.id, c.title]))
    const far = this.deps.farKnown?.(masterId) ?? []
    // A thread on a host out of reach is not done whatever it last said: it may have started again unseen (the
    // batch's own end holds for it, batch.ts). With no time it holds the finish and what waits for it.
    // One whose host has just come back is still away until that host has answered a read begun after it did:
    // what this host recorded of it is from before the drop, and so is any time kept of it.
    const cached = this.farTimes.get(masterId)
    for (const f of far) {
      if (!f.down) continue
      this.farAway.add(f.id)
      this.farLeft.set(f.id, this.farReads)
      if (cached) delete cached[f.id]
    }
    const away = (f: { id: string; down?: boolean }): boolean => !!f.down || this.farAway.has(f.id)
    // Where each far thread stands. Its own host says so in the same answer as its time (`farStates`), and that
    // is taken over this host's record of it, which may be from its last turn (he sent it back to work on the Mac
    // and the record still says idle). Nothing is taken from the record alone: until its host has answered a read
    // begun after the record last changed (any answer, for one first met), the thread is neither done nor timed,
    // so nothing that waits for it starts on the record's word and no time from an older answer stands under a
    // newer record; its host is asked. A host that sends no state (an older build) settles a thread recorded at
    // rest only by giving no time for it: a time for it, gone by or not, leaves it unresolved.
    const farTimes = this.farTimes.get(masterId) ?? {}
    const farSaid = this.farStates.get(masterId) ?? {}
    let stale = false
    let unresolved = false
    let moved = false
    const farView = far.map((f, n) => {
      pass('look: threads on other hosts', n, far.length)
      const seen = this.farSeen.get(f.id)
      if (seen?.status !== f.status) {
        // First met, any answer of its host's counts as the newer word (the record is from the thread's last
        // report here, at the latest). Once the record moves, only an answer to a read begun since does: what
        // its host said before may be older than the record. It is asked again, once, now.
        this.farSeen.set(f.id, { status: f.status, read: seen ? this.farReads : -1 })
        if (seen) moved = true
      }
      const gone = away(f)
      // A host in reach that has let two reads in a row go by says nothing that still stands.
      const answered = !gone && (this.farAnswered.get(f.id) ?? -Infinity) > this.farSeen.get(f.id)!.read && (this.farSilent.get(f.id) ?? 0) < 2
      if (!gone && !answered) unresolved = true
      const live = answered ? farSaid[f.id] : undefined
      const status = live?.status ?? f.status
      const said = answered ? farTimes[f.id] : undefined
      const fresh = said && said.at > now ? said : null
      if (said && !fresh) stale = true
      const atRest = status === 'done' || status === 'idle'
      const atOdds = !live && atRest && !!said
      if (atOdds) unresolved = true
      const waiting = open && !!live?.open
      const done = answered && atRest && !atOdds && !waiting
      const timed = answered && !atOdds && (isWorking(status) || status === 'queued' || (waiting && atRest))
      // Whether its next landing owes the checks: its own host says which turn it is in and which it landed in.
      const owes: boolean | 'unsure' = !open || f.landed == null ? false : f.landed === 0 ? true : !live || live.turn === undefined || live.landed === undefined || live.landed < 0 ? 'unsure' : live.turn > live.landed
      return { f, done, eta: timed ? fresh : null, owes }
    })
    const farDone = (f: { id: string }): boolean => farView.find((v) => v.f.id === f.id)?.done ?? false
    // But once every thread has its result and the land step still runs, it is the engine's own pass over the
    // held branches (a batch that lands all at once: each rebased and checked again): that is counted, from when
    // it was first seen.
    const land = batchSteps.find((s) => s.kind === 'land' && s.status === 'running')
    if (land && input.every((c) => c.done) && far.every(farDone)) {
      if (!this.landPass.has(masterId)) this.landPass.set(masterId, now)
    } else this.landPass.delete(masterId)
    // Before that, a batch that lands all at once still owes the pass: the branches it holds, and those its
    // threads still out will hold, are merged once every thread has its result, and the end steps run after. It
    // is a step still to start, ahead of them (the engine marks the land step running from the first hold, which
    // is no run of the pass).
    // What will be merged is what is held and what is still to be: every thread still out that works toward a
    // branch, here, on another host (by where its own host says it stands, not this host's record) or named by the
    // master and not yet started.
    const heldNow = this.deps.mergeOwed?.(masterId) ?? null
    const landable = (t: LandFacts): boolean => this.deps.landable?.(t) ?? (t.threadType ?? 'implementation') === 'implementation'
    const out = new Set(input.filter((c) => !c.done && !c.outside).map((c) => c.id))
    const toMerge =
      heldNow !== null &&
      (heldNow > 0 || children.some((c) => out.has(c.id) && landable(c)) || farView.some((v) => !v.done && v.f.lander) || (this.planned.get(masterId) ?? []).some((p) => landable({ threadType: p.threadType ?? 'implementation' })))
    // Whatever the land step last says: one that passed opens again at the next hold (a thread sent back after the pass).
    const merge = !this.landPass.has(masterId) && toMerge ? batchSteps.find((s) => s.kind === 'land') : undefined
    const each = this.gateEach()
    const beside = this.deps.beside?.(masterId) ?? null
    const steps = batchSteps
      .filter((s) => (s.kind === 'land' ? (s === land && this.landPass.has(masterId)) || s === merge : s.status === 'pending' || s.status === 'running'))
      .map((s) => {
        const usual = this.stepUsual(s.kind, workspace, s.name)
        // A step that has begun may still wait its turn on the gate queue: its length starts when its run does.
        // Asked for this batch's own run of the step: another batch may have one on the queue under the same words.
        const queue = s.status === 'running' && s.kind !== 'land' ? (this.deps.stepQueue?.(masterId, s.id) ?? null) : null
        const startedAt = s.kind === 'land' ? this.landPass.get(masterId) : queue && 'running' in queue ? now - queue.running : s.startedAt
        return {
          id: s.id,
          name: s.name,
          kind: s.kind,
          ...(s.status === 'running' && s !== merge && startedAt ? { startedAt } : {}),
          ...(queue && 'ahead' in queue ? { wait: queue.ahead * each } : {}),
          ...(eachLanding.has(s.id) ? { each: true } : {}),
          ...(s.id === beside ? { beside: true } : {}),
          usual
        }
      })
      // The engine lands first whatever order the rules list the steps in: the merge stands ahead of the end steps.
      .sort((a, b) => Number(b.kind === 'land') - Number(a.kind === 'land'))
    const planned = (this.planned.get(masterId) ?? []).map((p) => ({ ...p, ...this.plannedLength(p, master), ...(lands({ id: p.id, threadType: p.threadType ?? 'implementation' }) ? { lands: true as const } : {}) }))
    // The batch's threads on other hosts: known at once from this host's own record, timed as their hosts answer.
    // One that errored or stopped is not done (the batch's end waits on it): with no time it holds the finish open.
    // A time its host gave while it worked says nothing once it has stopped: only a working or queued one keeps it,
    // and none from a host out of reach.
    // A time whose moment has passed is no time: its host has a newer one or none, and counted on it would turn
    // into a fresh promise a minute out (and time whatever waits behind it). Its host is asked again, at most
    // once in ten seconds: a host whose clock runs behind would else be asked without end.
    for (const v of farView) {
      input.push({ id: v.f.id, title: v.f.title, createdAt: 0, done: v.done, far: true, ...(v.done ? {} : { eta: v.eta, ...owing(v.owes) }) })
      names.set(v.f.id, v.f.title)
    }
    // A record that moved is asked about at once (each move once); a time gone by or a thread left unresolved
    // at most once in ten seconds: a host that keeps saying the same would else be asked without end.
    if (moved || ((stale || unresolved) && now - (this.farAsked.get(masterId) ?? 0) >= 10_000)) {
      this.readFar(masterId)
    }
    // A thread the batch landed and that was then archived is done too. It is looked for only by a name that no
    // thread still listed and no planned entry answers to, after them (a live thread always wins a name), and
    // only where the name means one archived landing and no other.
    // A name two live threads could each be meant by is not lost: it stays unresolved, and no landing answers it.
    // A thread outside the batch is none of its threads: its title hides no landing of the batch's own. Nor does
    // the title of the very plan that waits ("Search API client" after "Search API"): a plan never waits for itself.
    const threads = input.filter((c) => !c.outside).map((c) => c.title)
    const covered = (p: Planned, name: string): boolean => threads.some((title) => sameTitle(title, name)) || planned.some((o) => o.id !== p.id && sameTitle(o.title, name))
    const lost = [...new Set(planned.flatMap((p) => (p.after ?? []).filter((name) => !covered(p, name))))]
    // The names more than one archived landing could be meant by: which is not known, and that is no missing name.
    const unsure: string[] = []
    if (lost.length) {
      const archived = this.deps.archived?.(masterId) ?? []
      for (const [n, name] of lost.entries()) {
        const pick = archived[matchTitle(archived.map((a) => a.title), name)]
        // Two archived landings under the same words could each be meant: neither is taken.
        if (!pick || archived.some((a) => a !== pick && sameWords(a.title, pick.title))) {
          if (archived.some((a) => sameTitle(a.title, name))) unsure.push(name)
          continue
        }
        // One entry a name: two plans may each name the same landing in their own words.
        input.push({ id: `${pick.id}#${n}`, title: pick.title, createdAt: 0, done: true, only: name })
      }
    }
    // A failed step stops the steps after it until it is run again. A check after a landing that failed is a
    // report, never a stop: the end runs past it (batch.ts).
    const ends = batchSteps.filter((s) => !eachLanding.has(s.id))
    const stuck = ends.some((s) => s.status === 'failed') && ends.some((s) => s.status === 'pending' || s.status === 'failed')
    const given: OutlookInput = {
      now,
      children: input,
      mergeMs: Math.round(this.gateEach('land')),
      planned,
      steps,
      stuck,
      ...(starts && slots ? { slots: { ...slots, ...(line?.closed ? { closed: true } : {}) } } : {}),
      ...(line ? { line: line.queued.map((c) => c.id) } : {}),
      ...(checksLeft ? { checksLeft } : {}),
      ...(landingChecks.length ? { landingChecks } : {}),
      ...(unsure.length ? { unsure } : {})
    }
    // A thread not yet started has its row's time from the plan as shown (`look`), with what waits for it.
    return { given, out: outlook(given), children, times, names }
  }

  /** How long a batch step of this kind takes: its own runs alone, since a gate says nothing of a publish. */
  private stepUsual(kind: string, workspace?: string | null, name?: string): Length | null {
    const length = stepLength(this.model, kind, workspace, name)
    return length && { ...length, median: length.median * loadStretch(kind, this.load()) }
  }

  /**
   * The host's slots as a batch's waiters meet them: its cap less what is held (below zero on a host over its
   * cap), and when each thread that holds one outside the batch is due. Who holds one is the scheduler's own count
   * where it is given (else a thread at work), and each one's time is read now: a holder that has stopped for him
   * with its harness up has no time, and frees no slot the forecast can count on.
   */
  private slotsFor(children: readonly SessionMeta[], now: number): { free: number; others: number[] } | undefined {
    const slots = this.deps.slots?.()
    if (!slots) return undefined
    const mine = new Set(children.map((c) => c.id))
    const others: number[] = []
    const holders = [...(slots.live ?? this.shown.keys())]
    for (const [n, id] of holders.entries()) {
      pass('look: the host\'s slots', n, holders.length)
      if (mine.has(id)) continue
      const meta = this.metaOf(id)
      if (!meta || meta.parentId || meta.archived || (!slots.live && !isWorking(meta.status))) continue
      const eta = this.thread(meta)
      if (eta && eta.at > now) others.push(eta.at)
    }
    return { free: slots.cap - slots.running, others }
  }

  /** The work left by the table a thread of its kind reads: a subagent's from the subagents' trees and their fit (model.ts `SubModel`). */
  private workLeftOf(facts: WorkFacts): ReturnType<typeof workLeft> {
    return facts.sub ? workLeft(facts, this.subModel, this.subBlend) : workLeft(facts, this.model, this.blend)
  }

  /** What a thread has left as its row says it: its own tasks'; with no list of its own, the minutes its master gave for it, less what it has worked. */
  private workOf(sessionId: string, facts: WorkFacts): ReturnType<typeof workLeft> {
    const work = this.workLeftOf(facts)
    // A master's own minutes for a thread it planned stand in until the thread has a list of its own.
    const minutes = this.plannedMinutes.get(sessionId)
    return work && minutes && !facts.steps.length ? byMinutes(work, this.masterLength(facts.type, minutes), facts.worked) : work
  }

  /**
   * How long a thread not yet started will run: one length, from which its row, everything that waits for it and
   * the head are all timed. It is what the thread itself will show the moment it starts (`workOf`, the working
   * row's own reckoning), so its time does not jump at its start: one that worked before and waits to go on (a
   * resume queued at boot) has what its tasks have left, or its master's minutes less what it worked; a new one
   * its whole length. Which it is, its rows say: until they are read it has no length, and its batch is looked at
   * again when they are. With nothing to reckon from, its master's minutes, else finished threads like it.
   */
  private queuedLength(meta: SessionMeta, masterId: string): Length | null {
    const track = this.tracks.get(meta.id)
    if (!track) {
      if (!this.loading.has(meta.id)) {
        void this.ensure(meta.id).then(() => {
          if (this.tracks.has(meta.id)) this.lookNow(masterId)
        })
      }
      return null
    }
    const kept = this.once?.lengths.get(meta.id)
    if (kept !== undefined) return kept
    const once = this.once
    const length = this.lengthNow(meta, track)
    once?.lengths.set(meta.id, length)
    return length
  }

  private lengthNow(meta: SessionMeta, track: Track): Length | null {
    const now = this.now()
    const facts = this.facts(meta, track, now)
    const open = jobsFor(this.deps.db).open(meta.id)
    const turn = track.run ? this.workOf(meta.id, facts) : null
    const between = !!track.rest?.turned && this.between(meta, open, now)
    const job = track.run || between ? this.jobHost.forecast(meta, track, facts, now, open, between, turn?.left) : null
    const work = job?.work ?? turn
    if (work) return { median: work.left, sd: Math.max(Math.log(Math.max(work.high, work.left) / Math.max(work.left, 1)) / (job?.work ? JOB_RANGE_Z : RANGE_UP_Z), 0.15), n: work.samples }
    const minutes = this.plannedMinutes.get(meta.id)
    const type = meta.threadType ?? 'chat'
    const history = jobLength(this.model, type, meta)
    if (minutes) return this.masterLength(type, minutes, history)
    return history ?? this.wholeOf(meta, track.run?.brief ?? 2_000)
  }

  /** Until three jobs have closed, split the weight on the log scale. */
  private masterLength(type: string, minutes: number, history = jobLength(this.model, type)): Length {
    const key = ratioKey(type)
    const ratio = this.model.get(key)
    return masterEstimate(minutes, history, ratio, this.judged.get(key) ?? ratio?.n ?? 0)
  }

  private plannedLength(p: PlannedThread, master: SessionMeta | null) {
    const type = p.threadType ?? 'implementation'
    // A run plan's thread that names its own model is timed on it; the rest on the recipe's row.
    // (The wire keeps the effort as a word; it was a `Reasoning` when the plan took it.)
    const pick = (p.pick as Parameters<typeof jobLength>[2]) ?? recipeFor(type, master, id => this.deps.meta(id))
    const history = jobLength(this.model, type, pick)
    if (p.minutes) return { whole: this.masterLength(type, p.minutes, history), from: 'master' as const }
    const whole = history ?? this.classOf(type) ?? this.model.read(`runAll/${type}`)
    return { whole, ...(whole ? { from: 'history' as const } : {}) }
  }

  /**
   * One look at a batch, kept for a second and never past the first time it shows: a board answer asks for every
   * row's time and the batch's at once. The plan is counted from where it stood while that still holds
   * (schedule.ts `stands`), else from now.
   */
  private look(masterId: string, fresh = false): { look: Look; batch: BatchEta; cut?: true } {
    const now = this.now()
    const kept = this.looks.get(masterId)
    if (kept && !fresh && now - kept.at < 1_000 && now >= kept.at && now < kept.until) return kept
    const last = this.told.get(`${masterId}:`)
    if (last) notePlan(last.glance, this.planned.get(masterId) ?? [])
    const look = this.outlookOf(masterId)
    if (!look) {
      // The finish it showed stands, and this look is not kept.
      const finish = this.finishShown(masterId)
      return { look: this.noTime(masterId), batch: { ...(finish ? { finish } : {}), coming: [] }, cut: true }
    }
    const shape = planShape(look.out)
    const anchor = this.anchors.get(masterId)
    let stood = false
    // The plan is counted from an earlier moment only a short while: an hour-long thread still to start may read
    // five minutes short, a day-long one never two hours.
    if (anchor && anchor.shape === shape && anchor.at < now && now - anchor.at <= PLAN_HOLD_MAX_MS) {
      const from = this.heldPlan(masterId, look.given, anchor.at)
      if (from && stands(from, look.out, now)) {
        look.out = from
        stood = true
      }
    }
    // A master: it has threads of its own, here or on another host, or a plan, or a finish kept from before.
    const master = look.given.children.some((c) => !c.outside) || this.planned.has(masterId) || this.finishes.has(masterId)
    if (!stood && master) this.anchors.set(masterId, { at: now, shape })
    const settled = this.settleBatch(masterId, look.out)
    let heldBy: BatchEta['heldBy']
    try {
      heldBy = settled.finish ? undefined : this.heldBy(masterId, look, settled)
    } catch {
      // What holds it cannot be named: nothing is said.
    }
    // Reflect the schedule's wait on the same row. Leave the thread's
    // own forecast alone so a second look never charges it twice.
    for (const [id, ms] of look.out.mergeWait ?? []) {
      const eta = look.times.get(id)
      if (!eta) continue
      const waits = [...(eta.basis.waits ?? []), { kind: 'gate-queue' as const, ms }]
      const ends = eta.job?.ends
      const job = ends?.landing ? { ...eta.job!, ends: { ...ends, landing: ends.landing + ms } } : eta.job
      const at = eta.at + ms
      const after = eta.after?.map(step => step.kind === 'landing' ? { ...step, at } : step)
      look.times.set(id, { ...eta, at, low: eta.low + ms, high: eta.high + ms, basis: { ...eta.basis, waits }, ...(job ? { job } : {}), ...(after ? { after } : {}) })
    }
    // The board may have shown a wait that the thread's own clock never saw.
    // Keep its promise through changes to the queue, including an empty queue.
    for (const child of look.children) {
      if (child.isMaster || child.status === 'queued') continue
      const row = look.times.get(child.id)
      const shown = this.shown.get(child.id)
      if (!row || !shown) continue
      const plan = shown.boardPlan
      if (!plan || (now < plan.at && moved(plan, { at: row.at }))) shown.boardPlan = { at: row.at, asOf: now }
      const slip = plan && now >= plan.at && row.at - plan.at >= MIN / 2 ? row.at - plan.at : undefined
      if (slip !== row.slip) {
        const { slip: _own, ...rest } = row
        look.times.set(child.id, slip ? { ...rest, slip } : rest)
      }
    }
    // A thread not yet started: its row's time is the plan's own, the one its dependents and the head rest on.
    // Nothing of it is behind it (0 percent), unless it worked before and waits to go on.
    for (const c of look.children) {
      if (c.status !== 'queued') continue
      const q = look.out.queued[c.id]
      if (!q) {
        look.times.set(c.id, null)
        continue
      }
      const track = this.tracks.get(c.id)
      const job = jobsFor(this.deps.db).open(c.id)
      const prior = (job?.worked ?? 0) - (track?.run && job?.recent === track.run.startedAt ? job.contribution ?? 0 : 0)
      const worked = prior + (track?.run ? track.worked : 0)
      const whole = { worked, total: worked + Math.max(q.eta.at - q.startAt - (look.out.mergeWait?.get(c.id) ?? 0), 1_000), rate: 0 }
      // One that worked before and waits to go on holds its percent by the same rule as when it works.
      const progress = (job || track?.run) && worked > 0 ? this.heldProgress(c.id, job?.started_at ?? track!.run!.startedAt, whole, q.eta.asOf, q.eta, now, this.planOf(c)) : whole
      this.progress.set(c.id, { progress, asOf: q.eta.asOf })
      const row = { ...q.eta, startAt: q.startAt, ...(job || worked === 0 || track?.steps.length ? { progress } : {}) }
      look.times.set(c.id, row)
      if (track?.run && !c.isMaster) this.observations.sample(c.id, track.run.startedAt, now, row, c.status, this.facts(c, track, now))
    }
    const withHeld = heldBy ? { ...settled, heldBy } : settled
    let progress: EtaProgress | null = null
    try {
      // A job may have landed mid-turn. Count work through acceptance,
      // including short runs and excluding anything written after landing.
      if (withHeld.finish) {
        const done = this.deps.db.prepare(`SELECT session_id, SUM(worked) AS ms FROM eta_jobs
          WHERE master_id=? AND scope IN ('lands','batch') GROUP BY session_id`).all(masterId) as { session_id: string; ms: number }[]
        for (const { session_id, ms } of done) {
          this.doneWorked.set(session_id, ms)
          if (this.doneWorked.size > 2000) this.doneWorked.delete(this.doneWorked.keys().next().value!)
        }
      }
      const coming = withHeld.coming.map(c => {
        const wait = look.out.mergeWait?.get(`planned:${c.id}`)
        return wait && c.eta ? { ...c, eta: { ...c.eta, at: c.eta.at - wait } } : c
      })
      progress = this.batchProgress(masterId, look, { ...withHeld, coming }, now)
    } catch (err) {
      this.failed(err)
    }
    const batch = progress ? { ...withHeld, progress } : withHeld
    if (master && this.deps.batchOpen?.(masterId)) {
      this.observations.sample(masterId, null, now, batch.finish ? { ...batch.finish, progress: batch.progress } : null, 'batch')
    }
    // No answer is kept past the first moment it names: read then, that time would be one already gone.
    // The same for a time another host gave, which this look counted on: past its moment it is dropped (`outlookOf`).
    const far = look.given.children.flatMap((c) => (c.far && c.eta ? [c.eta.at] : []))
    const shown = [...[...look.times.values()].flatMap((eta) => (eta ? [eta.at] : [])), ...batch.coming.flatMap((c) => (c.eta ? [c.eta.at] : [])), ...(batch.finish ? [batch.finish.at] : []), ...far]
    // Nor past the moment a plan counted from before stops being held (`PLAN_HOLD_MAX_MS`).
    const held = stood && anchor ? anchor.at + PLAN_HOLD_MAX_MS + 1 : Infinity
    const next = { at: now, until: Math.min(...shown, held, Infinity), look, batch }
    // Kept only for a master: an id that names none costs a look each ask and holds nothing. A look kept from
    // when it was one is not read again.
    if (master || this.finishes.has(masterId)) this.looks.set(masterId, next)
    else this.looks.delete(masterId)
    return next
  }

  /**
   * What holds a batch's finish open, for its head to say in a phrase, and only where it is known for sure: the
   * threads at the root of it by name (one out with no time: stopped, failed, waiting on him, out of reach, or
   * too new to judge), and with them the threads waiting to start with no start in sight, less any that waits
   * behind another thread with no time; else the names planned threads wait for that nothing answers to; else the planned threads
   * with no length of their own; a failed end step; a step nothing is known of. Each cause is counted once, and
   * what merely waits behind one is not another. Undefined when nothing is left to do, and when the cause is one
   * the outlook cannot name (a name two threads could be meant by, planned threads that wait on each other):
   * a wrong reason is worse than none.
   */
  private heldBy(masterId: string, look: Look, batch: BatchEta): BatchEta['heldBy'] {
    const queued = new Map(look.children.filter((c) => c.status === 'queued').map((c) => [c.id, c]))
    const held = new Set(look.out.held)
    const named = (ids: readonly string[]): string[] => ids.flatMap((id) => look.names.get(id) ?? [])
    const roots = named(look.out.held.filter((id) => !queued.has(id)))
    // A waiter behind another waiter with no start has none for that reason alone.
    const waiting = named(look.out.held.filter((id) => queued.has(id) && !(queued.get(id)!.after && held.has(queued.get(id)!.after!))))
    // Both are named: a waiter with no start that follows none of them has a blank time on the board too, and a
    // head that counted the threads at work alone would say fewer than the reader sees.
    const none = [...roots, ...waiting]
    if (none.length) return { title: none[0], more: none.length - 1, why: 'no-time' }
    if (look.out.missing.length) return { title: look.out.missing[0], more: look.out.missing.length - 1, why: 'missing' }
    const blank = batch.coming.filter((c) => c.kind === 'planned' && look.out.lengthless.includes(c.id))
    if (blank.length) return { title: blank[0].title, more: blank.length - 1, why: 'no-time' }
    // A planned thread with no time left unexplained: its cause has no sure name.
    if (batch.coming.some((c) => c.kind === 'planned' && !c.eta)) return undefined
    // The outlook's own test (`stuck`): an end step that failed holds everything behind it.
    const each = new Set(this.deps.eachLanding?.(masterId) ?? [])
    const failed = (this.deps.steps?.(masterId) ?? []).find((s) => !each.has(s.id) && s.status === 'failed')
    if (failed) return { title: failed.name, more: 0, why: 'failed' }
    const steps = batch.coming.filter((c) => c.kind === 'step' && !c.eta)
    return steps.length ? { title: steps[0].title, more: steps.length - 1, why: 'no-time' } : undefined
  }

  /** The plan counted from where it stood (`look`), inside the forecast's time; null when that stopped. */
  private heldPlan(masterId: string, given: OutlookInput, from: number): Outlook | null {
    const started = performance.now()
    try {
      return budgeted(FORECAST_BUDGET_MS, () => outlook({ ...given, from }))
    } catch (err) {
      this.stopped(masterId, err, started)
      return null
    }
  }

  /** The batch's outlook as shown: its finish held steady and late like a thread's. */
  batch(masterId: string): BatchEta {
    return this.look(masterId, true).batch
  }

  /** Same cached look as the board. Reading the head alone never announces every child as seen. */
  summaries(sessionIds: readonly string[]): EtaSummariesResult {
    const rows: EtaSummariesResult['rows'] = []
    for (const sessionId of new Set(sessionIds.slice(0, ETA_SUMMARY_LIMIT))) {
      const meta = (this.deps.summaryMeta ?? this.deps.meta)(sessionId)
      if (!meta || meta.archived) continue
      const run = meta.busySince ?? null
      const post = this.deps.latestPost?.(sessionId)
      const latestStep = post && (run === null || post.at >= run) ? post.line : undefined
      if (meta.isMaster) {
        const { finish, progress, heldBy } = this.look(sessionId).batch
        const time = finish && !heldBy ? ActivityTimeSchema.parse({ ...finish, progress }) : null
        rows.push({ sessionId, run, latestStep, phase: heldBy ? 'held' : 'batch', time, heldBy })
      } else {
        const eta = this.eta(meta)
        const after = eta?.after?.find((s) => s.status === 'in_progress')
        const stage = eta?.job?.now
        const phase = meta.status === 'queued' ? 'queued' : eta?.finishing ? 'finishing' : stage === 'review' || stage === 'fixes' ? 'review' : stage === 'landing' ? 'landing' : after?.kind ?? 'thread'
        rows.push({ sessionId, run, latestStep, phase, ...(eta?.job ? { job: eta.job } : {}), time: eta ? ActivityTimeSchema.parse(eta) : null })
      }
    }
    return { asOf: this.now(), rows }
  }

  /** The board's part in one go: each child's time and the batch's. */
  board(masterId: string): { threads: Map<string, ThreadEta | null>; batch: BatchEta } {
    const { look, batch } = this.look(masterId)
    this.said(masterId, look)
    return { threads: look.times, batch }
  }

  /**
   * Times of a look are given out (a board's answer, a row's digest, a master's report): for a thread with no
   * run open, the first time said, which its history opens with. Only what is given counts: a look worked out
   * for one row says nothing of another's. `ids`: the threads given, all of the look's without.
   */
  private said(masterId: string, look: Look, ids?: readonly string[]): void {
    for (const c of look.children) {
      if (ids && !ids.includes(c.id)) continue
      const eta = look.times.get(c.id)
      if (eta && c.masterId === masterId && !this.history.plan(c.id)) this.firstSaid(masterId, c.id, eta, this.glance(c, eta), this.now())
    }
  }

  /** For a thread's review (reviews/list.ts): where its job stands, and whether its master's readers are out on it now. */
  reviewing(meta: SessionMeta): { stage?: EtaStage; masterReading: boolean } {
    const rest = this.tracks.get(meta.id)?.rest
    const masterReading = !!meta.masterId && !!rest?.turned && roundsFor(this.deps.db).reading(meta.masterId, meta.id, rest.at)
    const stage = this.eta(meta)?.job
    return { ...(stage ? { stage } : {}), masterReading }
  }

  /** A row's time (boardDigest.ts): a batch thread's from its batch's look, so one waiting to start has its start; any other thread's own. */
  eta(meta: SessionMeta): ThreadEta | null {
    // A subagent is in no batch of its own: its time is its own.
    if (meta.parentId) return this.thread(meta)
    if (meta.masterId) {
      const { look } = this.look(meta.masterId)
      this.said(meta.masterId, look, [meta.id])
      return look.times.get(meta.id) ?? null
    }
    return this.thread(meta)
  }

  /**
   * A batch's rows are about to be sent to its boards outside a forecast being told (a row that moved, a task
   * ticked: boardDigest.ts `flush`). Their times are read off the look as it is now, which may be newer than the
   * head the boards hold: then the rows leave under the next forecast's number and its head follows at once, so a
   * board draws the two together. With the head as the boards have it, they leave with no number. Rows of a batch
   * the flush under way has still to tell wait for that: they leave once, with its own look.
   */
  withForecast(masterId: string, send: (rev?: number, also?: readonly string[]) => void): void {
    const waiting = this.toCome.get(masterId)
    if (waiting) return void waiting.push(send)
    const { look, batch } = this.look(masterId)
    const told = this.batchSent.get(masterId)
    if (told === undefined || told === JSON.stringify(batch)) return send()
    // Every row this forecast moved goes under its number, ahead of its head: one that only waits for the row
    // being sent has a new time too, and would else stand under the new head with its old one (`also`).
    const also = this.rowsMoved(masterId, look)
    send((this.revs.get(masterId) ?? 0) + 1, also)
    this.publish(masterId)
    this.tellFinish(masterId)
  }

  /** The rows whose time a look moved or took away since the boards were last told, which are now told. */
  private rowsMoved(masterId: string, look: Look): string[] {
    const after = new Map([...look.times].map(([id, eta]) => [id, rowMark(eta)]))
    const before = this.rowsTold.get(masterId)
    const ids = [...new Set([...(before?.keys() ?? []), ...after.keys()])].filter((id) => (before?.get(id) ?? '') !== (after.get(id) ?? ''))
    this.rowsTold.set(masterId, after)
    for (const id of ids) this.touched.delete(id)
    return ids
  }

  /** The batch's outlook for a board answer. A board that reads it is told when the batch closes, whether or
   *  not a push ever reached it (`tick`). */
  batchEta(masterId: string): BatchEta {
    if (!this.batchSent.has(masterId)) this.batchSent.set(masterId, '')
    return this.look(masterId).batch
  }

  /** The look's finish as shown: the plan's own time (held or moved with the plan, `look`), with its promise and its lateness kept as a thread's are. */
  private settleBatch(masterId: string, out: Outlook): BatchEta {
    const settled = settle(this.finishes.get(masterId), out.finish ?? null, 0, this.now(), { fixed: true })
    if (settled) this.finishes.set(masterId, settled)
    else this.finishes.delete(masterId)
    return { ...(settled ? { finish: settled.eta } : {}), coming: out.coming }
  }

  // ── keeping it current ──────────────────────────────────────────────

  private touched = new Set<string>()
  private flushTimer: NodeJS.Timeout | null = null

  private touch(sessionIds: readonly string[]): void {
    this.forgetShared()
    // A subagent's time is part of the time of every thread above it, and of that thread's row: each is looked at too.
    for (const id of sessionIds) for (const above of this.lineOf(id)) this.touched.add(above)
    if (this.flushTimer) return
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      const ids = [...this.touched]
      this.touched.clear()
      for (const l of this.threadListeners) {
        try {
          l(ids)
        } catch (err) {
          this.failed(err)
        }
      }
      // A thread whose rows moved its time (new minutes, a task done) moves its batch's too: the batch is looked
      // at in the same half second, so its head never stands on the forecast before over a row from this one.
      // So does every batch that waits for a slot one of them holds: a thread of another batch whose time moved
      // frees its slot sooner or later.
      for (const masterId of this.around(ids.flatMap((id) => this.deps.meta(id)?.masterId ?? []))) this.lookNow(masterId)
    }, 500)
    this.flushTimer.unref?.()
  }

  /** Every open batch looked at again: rows that moved are told, a time that moved enough is a fact, and the master reads it at its next wake. */
  tick(): void {
    const now = this.now()
    const open = this.tickBegin(now)
    for (const masterId of open) this.tickOne(masterId, now)
    this.tickEnd(now, new Set(open))
  }

  /** A half-minute look under way, one batch a turn of the loop (`tickSliced`). */
  private ticking = false

  /** The half-minute look as the timer runs it: one batch, then a turn of the loop for sockets and timers, then the next. */
  private tickSliced(): void {
    if (this.ticking || this.closed) return
    const now = this.now()
    const open = this.tickBegin(now)
    this.ticking = true
    const next = (i: number): void => {
      if (this.closed || i >= open.length) {
        this.ticking = false
        if (!this.closed) this.tickEnd(now, new Set(open))
        return
      }
      this.tickOne(open[i], now)
      setImmediate(() => next(i + 1))
    }
    next(0)
  }

  private tickOne(masterId: string, now: number): void {
    const started = performance.now()
    try {
      this.tickMaster(masterId, now)
      this.tellFinish(masterId)
    } catch (err) {
      this.failed(err)
    }
    const ms = performance.now() - started
    if (ms >= TICK_SLOW_MS) this.stalled(`slow:${masterId}`, `eta-slow batch=${masterId} ${Math.round(ms)}ms: its half-minute look held the loop`)
  }

  /** What the half-minute look clears first; the open batches, in turn. */
  private tickBegin(now: number): string[] {
    this.settleResting()
    // A master that has named threads and started none yet has a batch too.
    const open = new Set([...(this.deps.openMasters?.() ?? []), ...this.planned.keys()])
    // A look kept past its second is dropped, and with it whatever a batch that has closed left behind.
    for (const [id, kept] of this.looks) if (now - kept.at > 60_000 || now < kept.at) this.looks.delete(id)
    for (const id of this.finishes.keys()) if (!open.has(id)) this.finishes.delete(id)
    // A batch that has closed holds no percent for the next one its master opens.
    for (const key of this.percents.keys()) {
      if (!key.startsWith('batch:') || open.has(key.slice(6))) continue
      this.percents.delete(key)
      this.batchRun.set(key.slice(6), (this.batchRun.get(key.slice(6)) ?? 0) + 1)
    }
    for (const id of this.anchors.keys()) if (!open.has(id)) this.anchors.delete(id)
    // What a closed batch was last answered with goes with its finish: no board read gives it back.
    for (const id of [...this.looks.keys()]) if (!open.has(id)) this.looks.delete(id)
    for (const id of [...this.rowsTold.keys()]) if (!open.has(id)) this.rowsTold.delete(id)
    // And what other hosts said of a batch that closed, or of a thread no open batch still has.
    for (const id of [...this.farTimes.keys(), ...this.farStates.keys()]) {
      if (open.has(id)) continue
      this.farTimes.delete(id)
      this.farStates.delete(id)
    }
    const farIds = new Set([...open].flatMap((id) => (this.deps.farKnown?.(id) ?? []).map((f) => f.id)))
    for (const kept of [this.farSeen, this.farAnswered, this.farLeft, this.farSilent]) for (const id of [...kept.keys()]) if (!farIds.has(id)) kept.delete(id)
    for (const id of [...this.farAway]) if (!farIds.has(id)) this.farAway.delete(id)
    // A batch that closed has no finish any more and nothing coming: whoever followed it hears so, a board too.
    for (const id of [...this.finishTold.keys()]) if (!open.has(id)) this.tellFinish(id)
    for (const id of [...this.batchSent.keys()]) {
      if (open.has(id)) continue
      this.batchSent.delete(id)
      for (const l of this.batchListeners) l(id, { coming: [] }, 0)
    }
    return [...open]
  }

  /** What the half-minute look does once every open batch has had its turn. */
  private tickEnd(now: number, open: ReadonlySet<string>): void {
    this.history.retry()
    try {
      this.checkMinutes(now)
    } catch (err) {
      this.failed(err)
    }
    // A thread here whose batch is run from another host (or has closed here) has its times kept all the same:
    // the history of a thread is its own host's to keep, and nothing here is told of its moves.
    const elsewhere = new Set<string>()
    this.sweepAgents(now)
    for (const id of this.tracks.keys()) {
      // A subagent is in no batch: passed by with no read of the registry.
      if (this.subs.has(id)) continue
      const meta = this.deps.meta(id)
      if (meta?.masterId && !meta.parentId && !meta.archived && !open.has(meta.masterId) && (isWorking(meta.status) || meta.status === 'queued')) elsewhere.add(meta.masterId)
    }
    for (const masterId of elsewhere) {
      try {
        const { look } = this.look(masterId)
        for (const child of look.children) {
          const eta = look.times.get(child.id)
          if (eta) this.tell(masterId, child.id, child.title, eta, this.glance(child, eta), now, undefined, true)
        }
      } catch (err) {
        this.failed(err)
      }
    }
  }

  private tickMaster(masterId: string, now: number): void {
    this.readFar(masterId)
    // A thread on another host that started under a planned title takes the entry's place, as one here does.
    for (const f of this.deps.farKnown?.(masterId) ?? []) this.bind(masterId, f.id, f.title)
    // As at any other look: the rows this one moved leave with the batch's own times, not half a second after
    // them. A row that only crept is read again with the rest.
    const { look, batch } = this.tellTogether(masterId)
    this.touch(look.children.map((c) => c.id))
    const lines: string[] = []
    const zone = this.deps.zone?.()
    const master = this.deps.meta(masterId)
    for (const child of look.children) {
      const eta = look.times.get(child.id)
      if (!eta) continue
      const line = this.tell(masterId, child.id, child.title, eta, this.glance(child, eta), now, zone)
      // A title is a word too: a thread its master may not read is named by its id, his timeline by its title (A R9-S4).
      const material = !!master && !wordsReach(master, fencedSession(child))
      const name = this.deps.names?.(masterId, child.id) === true ? titleInLine(child.title) : FENCED_TITLE
      if (line) lines.push(material ? `${name} (${child.id})${line.slice(child.title.length)}` : line)
    }
    if (batch.finish) {
      const line = this.tell(masterId, '', '', batch.finish, { limited: false, redGates: 0, redOpen: false, reviewRound: 0, steps: look.children.length + batch.coming.length, estimatedAt: 0, gateAhead: 0, late: !!batch.finish.slip }, now, zone)
      if (line) lines.push(line)
    }
    if (lines.length) this.deps.whisper?.(masterId, `<eta-moved>\n${lines.join('\n')}\n</eta-moved>`)
    this.steps(masterId)
  }

  /** A look at a batch (the one just made, within its second), and its board told when what it says has changed. */
  private publish(masterId: string, fresh = false): { look: Look; batch: BatchEta } {
    const next = this.look(masterId, fresh)
    const json = JSON.stringify(next.batch)
    if (this.batchSent.get(masterId) !== json) {
      this.batchSent.set(masterId, json)
      // A sub-master's batch moved: the batch above rests on its finish, and looks again. Never one that rests on
      // this one in turn (two masters naming each other): each would ask the other again without end.
      const above = this.deps.meta(masterId)?.masterId
      if (above && !this.restsOn(above, masterId)) this.lookNow(above)
      const rev = (this.revs.get(masterId) ?? 0) + 1
      this.revs.set(masterId, rev)
      for (const l of this.batchListeners) {
        try {
          l(masterId, next.batch, rev)
        } catch (err) {
          this.failed(err)
        }
      }
    }
    return next
  }

  /** Whether `masterId` is `under` or a master above it, up at most 64 masters (a chain that loops elsewhere ends there). */
  private restsOn(masterId: string, under: string): boolean {
    let at: string | null | undefined = masterId
    for (let n = 0; at && n < 64; n++) {
      if (at === under) return true
      at = this.deps.meta(at)?.masterId
    }
    return false
  }

  /**
   * The batch's threads on other hosts, asked of their hosts. One read at a time a batch: an answer that comes
   * back after a later one would put an older time over a newer, so no second read leaves while one is out.
   */
  private readFar(masterId: string): void {
    if (!this.deps.farTimes) return
    // One read at a time: asked for while one is out, another leaves when that one has answered (it left before
    // whatever is asked about now).
    if (this.farReading.has(masterId)) {
      this.farWant.add(masterId)
      return
    }
    this.farReading.add(masterId)
    this.farWant.delete(masterId)
    this.farAsked.set(masterId, this.now())
    const read = ++this.farReads
    // The far threads whose hosts are in reach as this read leaves: an answer to it is word from after any drop
    // seen before it left. One seen to drop while the read was out (`farLeft`) is not answered by it: what its
    // host said may be from before the drop, so its time is not taken and it stays away until the next read.
    const leaving = this.deps.farKnown?.(masterId) ?? []
    const reached = leaving.filter((f) => !f.down).map((f) => f.id)
    // One out of reach as the read leaves is not answered by it; one the batch gained while it was out may be.
    const downThen = new Set(leaving.filter((f) => f.down).map((f) => f.id))
    const since = (id: string): boolean => read > (this.farLeft.get(id) ?? 0)
    void this.deps
      .farTimes(masterId)
      .then(
        ({ times: said, answered, states: stood, stating }) => {
          // Each thread's time and state are its own host's answer to this read, where that host answered it and
          // the thread was in reach when the read left (`since`). A host that did not answer says nothing: what
          // was kept of its threads stands as it was, an older answer, until one comes.
          const times: Record<string, ThreadEta> = {}
          const states: Record<string, FarState> = {}
          const before = { times: this.farTimes.get(masterId) ?? {}, states: this.farStates.get(masterId) ?? {} }
          const known = this.deps.farKnown?.(masterId) ?? []
          const hostOf = (id: string): string => id.slice(0, id.indexOf(':'))
          // A host that says where its threads stand (`states`) and says nothing of this one has not answered for
          // it: its word on another thread cannot make this one done. It stays unresolved, named in the head,
          // until its host says where it stands or the engine drops it.
          const states_ = stood ?? {}
          const says = (host: string): boolean => (stating ? stating.includes(host) : Object.keys(states_).some((id) => hostOf(id) === host))
          for (const f of known) {
            const host = hostOf(f.id)
            const heard = answered.includes(host) && since(f.id) && !downThen.has(f.id)
            const spoke = heard && !(says(host) && !states_[f.id])
            const omitted = heard && !spoke
            if (spoke) {
              this.farAnswered.set(f.id, read)
              this.farSilent.delete(f.id)
            }
            // Left out by a host that says where its threads stand: what it said of this one before stands no more.
            else if (omitted) this.farAnswered.delete(f.id)
            else if (!f.down && !answered.includes(host)) this.farSilent.set(f.id, (this.farSilent.get(f.id) ?? 0) + 1)
            const time = spoke ? said[f.id] : omitted ? undefined : before.times[f.id]
            const state = spoke ? stood?.[f.id] : omitted ? undefined : before.states[f.id]
            if (time) times[f.id] = time
            if (state) states[f.id] = state
          }
          if (Object.keys(times).length) this.farTimes.set(masterId, times)
          else this.farTimes.delete(masterId)
          if (Object.keys(states).length) this.farStates.set(masterId, states)
          else this.farStates.delete(masterId)
          // Only a host that answered this read has said anything since: one whose ask failed stays away. And one
          // its host gives a time for (it works) while this host's record still says it is at rest started again
          // while the link was down: it stays away until the record says so too, or its host says where it stands.
          const recorded = new Map(known.map((f) => [f.id, f.status]))
          for (const id of reached) {
            const status = recorded.get(id)
            const atOdds = !states[id] && !!times[id] && (status === 'done' || status === 'idle')
            if (answered.includes(id.slice(0, id.indexOf(':'))) && !atOdds && since(id)) this.farAway.delete(id)
          }
        },
        // The read failed whole: no host answered it, and what was kept stands as it was.
        () => undefined
      )
      .finally(() => {
        this.farReading.delete(masterId)
        // Something moved while this read was out that it cannot answer for: the next one leaves now.
        if (!this.closed && this.farWant.has(masterId)) this.readFar(masterId)
        // What the other hosts said is told as it arrives, a time they no longer give among it: the batch's
        // forecast rests on it, and would else stand on the answer before until the next half minute.
        if (!this.closed) this.lookNow(masterId)
      })
  }

  private glance(meta: SessionMeta, eta: ThreadEta): Glance {
    const track = this.tracks.get(meta.id)
    return {
      wait: eta.basis.holds?.[0]?.kind ?? eta.basis.waits?.find(w => w.ms > 0 && ['gate-queue', 'slot', 'limit'].includes(w.kind))?.kind,
      limited: !!meta.failure && LIMITS.has(meta.failure.kind),
      redGates: track?.run?.redGates ?? 0,
      redOpen: !!track?.run?.redOpen,
      reviewRound: Math.max(track?.review?.round ?? 0, track?.run?.rounds ?? 0),
      steps: track?.steps.length ?? 0,
      estimatedAt: track?.estimatedAt ?? 0,
      // The line it waits in, or the one counted for its landing to come: a longer line is the cause of a later time either way.
      gateAhead: Math.max(this.deps.gateAhead?.(meta.id) ?? 0, eta.basis.waits?.find((w) => w.kind === 'gate-queue')?.ahead ?? 0),
      ...(eta.step ? { step: eta.step.name } : {}),
      late: !!eta.slip
    }
  }

  /**
   * A time against the one last told: a move worth a line is a timeline fact and a line for the master. A
   * thread's plan (the time as last told) is its history's, which is kept: the time first said and each told
   * move are its rows (history.ts), so the timeline's moves and the history's are the same ones, and a move
   * across a restart is still told. The batch's own plan is held here. `quiet`: kept, and told to no one (a
   * thread whose master is not this host's).
   */
  private tell(masterId: string, sessionId: string, title: string, eta: Pick<Eta, 'at' | 'slip' | 'asOf'>, glance: Glance, now: number, zone?: string, quiet = false): string | null {
    const key = `${masterId}:${sessionId}`
    const held = this.told.get(key)
    const plan = sessionId ? this.history.plan(sessionId) : (held?.told ?? null)
    const late = !!eta.slip
    const planned = this.planned.get(masterId) ?? []
    if (!sessionId) glance.planned = planned.map(p => p.id)
    if (!plan) {
      if (sessionId) this.firstSaid(masterId, sessionId, eta, glance, now)
      else this.told.set(key, { told: { at: eta.at, asOf: now, late }, glance })
      return null
    }
    if (!moved(plan, eta)) return null
    const event = sessionId ? this.jobMoveCause(sessionId, plan.asOf) : eta.at > plan.at ? held?.glance.addition : undefined
    const { why, text: step, cause } = whyMoved(held?.glance, glance, eta.at > plan.at, event)
    this.told.set(key, { told: { at: eta.at, asOf: now, late }, glance })
    if (sessionId) this.history.move(sessionId, now, plan.at, eta.at, why, late, step, glance.step, saidPercent(eta, now, true))
    if (quiet) return null
    // The entry's text is the cause alone: a clock time written here would be in this host's zone, not his screen's.
    const text = causeWords(cause) || moveCause(why, step)
    this.deps.fact?.(masterId, { at: now, ...(sessionId ? { sessionId, title } : {}), eta: eta.at, was: plan.at, why, text, ...(cause ? { cause } : {}) })
    const words = etaMoveWords({ eta: eta.at, was: plan.at, why, text }, now, zone)
    return `${sessionId ? title : 'The batch'}: ${words.charAt(0).toLowerCase()}${words.slice(1)}${why === 'other' ? '' : ` (was ${clockWords(plan.at, now, zone)})`}`
  }

  /** A thread with no run open is given a time: its run's first, and what it looked like then (for the cause of its first move). */
  private firstSaid(masterId: string, sessionId: string, eta: Pick<Eta, 'at' | 'slip'>, glance: Glance, now: number): void {
    this.forgetShared(sessionId)
    this.told.set(`${masterId}:${sessionId}`, { told: { at: eta.at, asOf: now, late: !!eta.slip }, glance })
    this.history.first(sessionId, now, eta.at, !!eta.slip, glance.step, saidPercent(eta, now))
  }

  /**
   * How a batch thread's times went, for one at rest (a Landed row's digest, `eta.get`): what its history kept.
   * Null for a thread not at rest (one that works or waits has a time; one stopped or failed has no end), for a
   * subagent and for a thread of no batch. `kept: false` where this host kept nothing for it (it ended before the host kept any).
   */
  past(meta: SessionMeta): EtaPast | null {
    if (meta.parentId || !meta.masterId || meta.archived || (meta.status !== 'idle' && meta.status !== 'done')) return null
    // At rest with its run still open: its rows may hold an end no one here heard (`ensure`).
    if (this.history.plan(meta.id) && !this.tracks.has(meta.id) && !this.loading.has(meta.id)) void this.ensure(meta.id)
    const past = this.history.past(meta.id) ?? { kept: false, moves: [] }
    // A job with no opening forecast still has a finish. An earlier
    // job's last board entry cannot identify this job after a restart.
    const j = this.deps.db.prepare(`SELECT scope, started_at, ended_at, closed, end, runs
      FROM eta_jobs WHERE session_id=? ORDER BY started_at DESC LIMIT 1`).get(meta.id) as Pick<JobRow, 'scope' | 'started_at' | 'ended_at' | 'closed' | 'end' | 'runs'> | undefined
    if (!j || j.scope !== 'lands') return past
    const job = { startedAt: j.started_at, runs: j.runs, ...(j.closed && j.ended_at ? { endedAt: j.ended_at, end: j.end ?? undefined } : {}) }
    const history = past.first && past.first.at >= j.started_at ? past : { kept: past.kept, moves: [] }
    return j.closed ? { ...history, job, finish: j.ended_at ?? undefined } : { kept: past.kept, moves: [], job }
  }

  /** The newest event since the forecast a move is measured from. */
  jobMoveCause(id: string, since: number) {
    const db = this.deps.db
    const start = jobsFor(db).open(id)?.started_at ?? this.tracks.get(id)?.run?.startedAt
    if (start === undefined) return undefined
    const rows = roundsFor(db).of(id, start, this.now()).filter(r => r.how !== 'order')
    return jobCause(rows, Math.max(since, start), plansFor(db).latest(id))
  }

  /** The same for a thread's own view, which has no row to say when it ended: a thread nothing was kept for says when it came to rest, from its rows. */
  async pastOf(meta: SessionMeta): Promise<EtaPast | null> {
    if (!this.past(meta)) return null
    // Its rows are read first: an open run may have an end no one here heard, and one nothing was kept for says
    // when it came to rest.
    await this.ensure(meta.id)
    const past = this.past(meta)
    if (!past || past.kept || past.job) return past
    // Only an end: a thread stopped mid-turn, one that failed, or a master whose work goes on, came to rest and did not finish.
    const rest = this.tracks.get(meta.id)?.rest
    return rest?.turned && !this.unended(meta) ? { ...past, finish: rest.at } : past
  }

  /** A batch step that ended teaches how long its kind takes. */
  private steps(masterId: string): void {
    const workspace = stepWorkspace(this.deps.db, this.deps.meta(masterId))
    for (const step of this.deps.steps?.(masterId) ?? []) {
      const key = `${masterId}:${step.id}`
      const mark = `${step.status}:${step.startedAt ?? 0}`
      if (this.stepSeen.get(key) === mark) continue
      const first = !this.stepSeen.has(key)
      this.stepSeen.set(key, mark)
      // What the queue said of a run is that run's alone: one that failed or was stopped, or a new one beginning
      // under the same id, takes no length from it.
      if (step.status !== 'passed') this.stepTook.delete(`${masterId}/${step.id}`)
      // Only an end seen to happen is learned: one already over when first met was learned before the restart, or never.
      if (first || step.status !== 'passed' || !step.endedAt) continue
      // The land step is open from the first landing: only the engine's own pass at the end has a length.
      if (step.kind === 'land') {
        const since = this.landPass.get(masterId)
        if (since) this.sample(stepKey('land', workspace, step.name), Math.max(step.endedAt - since, 1_000) / loadStretch('land', this.load()))
        this.landPass.delete(masterId)
        continue
      }
      if (!step.startedAt) continue
      // How long its run took on the gate queue, where it ran there (`stepRan`): twenty minutes behind other runs
      // are not five minutes of the step, and would be taught as its length.
      const ran = this.stepTook.get(`${masterId}/${step.id}`)
      this.stepTook.delete(`${masterId}/${step.id}`)
      // Kept at the length it would have had on a quiet box, as `stepUsual` reads it: by the load as its run on the
      // queue ended (the reading the queue's own sample of that run took), else the load now.
      this.sample(stepKey(step.kind, workspace, step.name), Math.max(Math.min(ran?.ms ?? Infinity, step.endedAt - step.startedAt), 1_000) / loadStretch(step.kind, ran?.load ?? this.load()))
    }
  }

  // ── commands and waits of a known kind ──────────────────────────────

  /**
   * A shell command's run is timed by what it is (commands.ts): from its call to its result, and for one begun in
   * the background or moved there at its timeout, to the row that says its task ended (the host once skipped the
   * first, 45% of typechecks and 71% of builds, and cut the second at the timeout). Kept under `cmd/<key>`, and
   * under that by workspace: the same `bun run typecheck` is another job in another repository. A whole typecheck
   * is one of two piles, by whether its checkout's tree changed since the last one there (`treeChanged`).
   */
  private command(row: EventRow): void {
    const e = row.event
    if (e.type === 'tool-call') {
      if (EDIT_TOOLS.has(e.name)) {
        const path = (e.input as { file_path?: unknown; notebook_path?: unknown } | null)?.file_path
        this.treeMoved(typeof path === 'string' ? path : (this.deps.meta(row.sessionId)?.cwd ?? ''))
        return
      }
      if (e.name !== 'Bash' && e.name !== 'shell' && e.name !== 'exec_command') return
      const input = e.input as { command?: unknown; cmd?: unknown; cwd?: unknown; workdir?: unknown } | null
      const command = typeof input?.command === 'string' ? input.command : typeof input?.cmd === 'string' ? input.cmd : null
      if (!command) return
      const meta = this.deps.meta(row.sessionId)
      // Codex names the folder a command runs in beside it.
      const dir = [input?.cwd, input?.workdir].find((d): d is string => typeof d === 'string' && d.startsWith('/'))
      const run = this.commandRun(command, dir ?? meta?.cwd ?? '')
      if (!run) return
      this.commands.set(e.callId, { ...run, ...(run.key ? { key: `${run.key}/${meta?.workspaceId || 'none'}` } : {}), at: row.ts, load: this.load() })
      if (this.commands.size > 2_000) this.commands.delete(this.commands.keys().next().value!)
      return
    }
    if (e.type === 'background-task') {
      const began = this.background.get(`${row.sessionId} ${e.taskId}`)
      if (!began) return
      this.background.delete(`${row.sessionId} ${e.taskId}`)
      // One that failed or was stopped (a host restart ends every one) did not run its length.
      if (e.status === 'completed') this.commandRan(began, row.ts)
      return
    }
    if (e.type !== 'tool-result') return
    const began = this.commands.get(e.callId)
    if (!began) return
    this.commands.delete(e.callId)
    const task = BACKGROUND_ID.exec(String(e.output ?? '').slice(0, 600))?.[1]
    if (task) {
      this.background.set(`${row.sessionId} ${task}`, began)
      if (this.background.size > 2_000) this.background.delete(this.background.keys().next().value!)
      return
    }
    this.commandRan(began, row.ts)
  }

  private commandRan(began: CommandRun & { at: number; load: number }, at: number): void {
    if (began.typecheck) this.treeChanged.set(began.typecheck, false)
    if (began.moves) this.treeMoved(began.moves)
    // Kept at the length it would have had on a quiet box: by the load at its start (`usual` puts the load back).
    if (began.key && at - began.at >= COMMAND_MIN_MS) this.sample(`cmd/${began.key}`, (at - began.at) / loadStretch(began.key, began.load))
  }

  /** What a command is kept as (`CommandRun`). Null for one that is nothing to time and moves no tree. */
  private commandRun(command: string, cwd: string): CommandRun | null {
    const c = classifyCommand(command, cwd)
    const dir = c.dirs.find((d) => d.startsWith('/')) ?? cwd
    const moves = c.kinds.some((k) => TREE_MOVES.has(k)) ? dir : undefined
    const key = commandKey(c)
    if (!key) return moves ? { key: null, moves } : null
    if (key !== 'typecheck') return { key, ...(moves ? { moves } : {}) }
    // A first typecheck in a checkout is the slow kind: nothing is known of its tree.
    return { key: `typecheck/${this.treeChanged.get(dir) === false ? 'unchanged' : 'changed'}`, typecheck: dir }
  }

  /** A file under a checkout changed, or its tree moved: its next whole typecheck is the slow kind. The checkouts known are those a typecheck ran in. */
  private treeMoved(path: string): void {
    for (const dir of this.treeChanged.keys()) if (path === dir || path.startsWith(`${dir}/`)) this.treeChanged.set(dir, true)
  }

  /**
   * How good this host's times have been (`eta.report`): the last 7 days, then the last 30, as numbers the reader
   * says (report.ts, src/shared/etaReportWords.ts). A few indexed reads of what the host kept; asked when he opens
   * a computer's page in Settings, never on a tick.
   */
  report(): EtaReport[] {
    const now = this.now()
    return REPORT_DAYS.map((days) => etaReport(this.deps.db, now, days))
  }

  /** How long a thing of a known kind has been taking (`eta.usual`); null until it has ended three times here, or for a kind nothing is known of. */
  usual(kind: string): Usual | null {
    // A command is asked for by its words (the command itself, or a key as kept): what it is decides its key.
    // A command is asked for by its own words: what it is decides its key (a whole typecheck: the slow kind, the one worth a number).
    const key = kind.startsWith('step/') ? `bstep/${kind.slice(5)}` : kind.startsWith('command/') ? `cmd/${this.commandRun(kind.slice(8), '')?.key ?? ''}` : kind
    if (!/^(gate|landing|review-round|bstep\/[a-z]+|cmd\/.+)$/.test(key)) return null
    const stat = this.model.get(key)
    if (!stat || stat.n < (key.startsWith('cmd/') ? 3 : 1)) return null
    // As it would run now: a kind the box's load slows is stretched by the load at this moment.
    const median = key === 'gate' ? this.gateEach() : Math.exp(stat.mean) * (key.startsWith('cmd/') ? loadStretch(key.slice(4), this.load()) : 1)
    const sd = stat.n >= 2 ? Math.sqrt(stat.m2 / (stat.n - 1)) : 0.5
    return { median: Math.round(median), low: Math.round(median * Math.exp(-Z90 * sd)), high: Math.round(median * Math.exp(Z90 * sd)), samples: Math.round(stat.n) }
  }

  // ── the tools ───────────────────────────────────────────────────────

  /**
   * What a thread is told when it posts a status (apptools.ts `appPostStatus`): the time the board shows for its
   * result (a master's: its batch's finish), so it says "when" from that; and, when its sentence names a clock
   * time that disagrees with the board's by more than the board's own range, that it does. Empty with no time.
   */
  statusNote(caller: SessionMeta, line: string): string {
    const eta = caller.isMaster ? this.finishShown(caller.id) : caller.parentId ? null : this.eta(caller)
    const now = this.now()
    const zone = this.deps.zone?.()
    // The clock is a working root thread's whatever the board has for it.
    if (!eta) return caller.parentId || !isWorking(caller.status) ? '' : this.clockNote(caller, now, zone)
    const shown = `${etaLine(eta, now, zone)}${zoneNote(zone, now)}`
    const what = caller.isMaster ? 'the batch done' : 'your result'
    const clash = statusTimeClash(line, eta, zone, now)
    if (clash) return ` But it names ${clockWords(clash.said, now, zone)}, and the board shows ${what} ${shown}: post it again with the board's time, or say why yours differs.${this.clockNote(caller, now, zone)}`
    return ` The board shows ${what} ${shown}.${this.clockNote(caller, now, zone)}`
  }

  /**
   * A clock for the thread: the time now and how long its run has worked. With them an agent judges how long a
   * thing took almost exactly; without, it misses by 2.6 to 5.4 times (public-knowledge.md TL;DR 5). It rides the
   * answer to a status, which costs no prompt.
   */
  private clockNote(caller: SessionMeta, now: number, zone?: string): string {
    // A master's run is its batch's wakes: the time alone would say nothing it can use.
    if (caller.isMaster) return ''
    const track = this.tracks.get(caller.id)
    const worked = track?.run ? workedAt(track, now) : 0
    return ` It is ${clockWords(now, now, zone)}${zoneNote(zone, now)}${worked >= MIN ? `; this run has worked ${durationWords(worked)}` : ''}.`
  }

  /** `plan_threads`: the master's whole list of threads it will start. */
  planThreads(caller: SessionMeta, args: { threads: unknown }): string {
    if (!caller.isMaster) return 'refused: only a master names the threads it will start.'
    if (!Array.isArray(args.threads)) return 'refused: `threads` is a list (an empty one clears it).'
    if (args.threads.length > PLANNED_MAX) return `refused: at most ${PLANNED_MAX} planned threads.`
    const now = this.now()
    const threads = [...this.deps.children(caller.id), ...(this.deps.farKnown?.(caller.id) ?? [])].map((t) => ({ title: t.title, took: this.bound.get(`${caller.id}:${t.id}`) }))
    const started = threads.map((t) => t.title)
    const words = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    // An entry is one already started when a thread took it, or carries its words; a thread that took another entry does not stand for this one.
    const isStarted = (title: string): boolean => threads.some((t) => (t.took !== undefined ? words(t.took) === words(title) : sameTitle(t.title, title)) || words(t.title) === words(title))
    const before = this.planned.get(caller.id) ?? []
    const next: Planned[] = []
    for (const raw of args.threads as unknown[]) {
      const t = (raw ?? {}) as { title?: unknown; type?: unknown; minutes?: unknown; after?: unknown }
      const title = typeof t.title === 'string' ? t.title.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
      if (!title) return 'refused: every planned thread needs a title.'
      const minutes = typeof t.minutes === 'number' && t.minutes > 0 && t.minutes <= ESTIMATE_MAX_MINUTES ? t.minutes : undefined
      if (t.minutes !== undefined && minutes === undefined) return `refused: "${title}": minutes is a number above 0, at most ${ESTIMATE_MAX_MINUTES}.`
      // One already started, here or on another host, is not planned again.
      if (isStarted(title)) continue
      const kept = before.find((b) => b.title === title)
      const after = Array.isArray(t.after) ? t.after.filter((a): a is string => typeof a === 'string' && !!a.trim()).map((a) => a.trim().slice(0, 120)).slice(0, 8) : []
      next.push({
        id: kept?.id ?? `p${now.toString(36)}${next.length.toString(36)}`,
        title,
        ...(typeof t.type === 'string' && t.type ? { threadType: t.type.slice(0, 40) } : {}),
        ...(after.length ? { after } : {}),
        ...(minutes ? { minutes } : {}),
        at: kept?.at ?? now
      })
    }
    // The board hears the plan as it is stated, its rows with it (a thread that took an entry's minutes), not at
    // the next half-minute look: marked before the list is put away, so what it showed is what the new look is set against.
    this.lookNow(caller.id)
    this.setPlanned(caller.id, next)
    // The plan as the master said it, one row of the plans said (plans.ts); and what its batch held as it did,
    // so a report of a thread added or sent back since can ask for the plan again (`linesFor`).
    plansFor(this.deps.db).said(caller, null, now, 'master', { staged: { build: next.reduce((sum, p) => sum + (p.minutes ?? 0), 0), review: 0, fixes: 0, landing: 0, rounds: 0, tasks: next.length } })
    this.reported.set(caller.id, { known: new Set(this.deps.children(caller.id).map((c) => c.id)), back: new Set() })
    const { look, batch } = this.look(caller.id, true)
    const zone = this.deps.zone?.()
    // A name an entry waits for that matches no thread and no other entry leaves it with no time: the master is told which.
    const names = [...started, ...next.map((p) => p.title), ...(this.deps.archived?.(caller.id) ?? []).map((a) => a.title)]
    const lost = (c: { after?: string[] }): string[] => (c.after ?? []).filter((name) => matchTitle(names, name) < 0)
    const lines = batch.coming
      .filter((c) => c.kind === 'planned')
      .map((c) => {
        if (c.eta) return `- ${c.title}: starts ${etaWords(c.startAt ?? now, now, zone)}, done ${etaWords(c.eta.at, now, zone)}`
        const unknown = lost(c)
        return `- ${c.title}: no time yet${unknown.length ? `: it waits for ${unknown.map((n) => `"${n}"`).join(', ')}, which ${unknown.length === 1 ? 'names' : 'name'} no thread of this batch and no planned one (use its title as it stands)` : ': what it waits for has no time'}`
      })
    const skipped = (args.threads as unknown[]).length - next.length
    return [`noted: ${next.length} planned thread${next.length === 1 ? '' : 's'}${skipped ? ` (${skipped} already started)` : ''}. ${this.finishWords(look, batch, now, zone)}`, ...lines, ...this.classLines(next)].join('\n')
  }

  /**
   * The batch's finish said with what it is made of, so its parts add up for a reader: when every thread is
   * done, then the batch's own steps. With several threads out, "every thread" is later than the last one's own
   * time, since one of them is likely to run long, and the sentence says so.
   */
  /**
   * What a master's minutes are set beside (thread-estimates.md §5): its own were round guesses (300, 600, 1,440)
   * for want of a reference class. For each type it planned: what threads of that type started in a batch have
   * taken here; then what a review round costs and how many a review runs, so it counts the rounds its own rules
   * allow; then, once three are judged, how its own minutes have run. In the tool's answer, which costs no prompt.
   * Once whole jobs are kept (`job/<type>/<family>`, five finished at least), a type's line is the whole job by
   * model, start to landing, with its returns, in place of the start class; and the answer asks for the whole
   * job's minutes and for the plan again when it changes (brief.ts `MASTER_GIVE`, `MASTER_AGAIN`).
   */
  private classLines(planned: readonly Planned[]): string[] {
    if (!planned.length) return []
    const lines: string[] = []
    const minutes = (ms: number): number => Math.max(1, Math.round(ms / MIN))
    const stats = this.model.dump()
    for (const type of new Set(planned.map((p) => p.threadType ?? 'implementation'))) {
      // Whole jobs of this type, by model: the three models with the most finished here.
      const jobs = Object.keys(stats)
        .filter((key) => key.startsWith(`job/${type}/`) && key.split('/').length === 3 && stats[key].n >= BRIEF_MIN)
        .sort((a, b) => stats[b].n - stats[a].n)
        .slice(0, 3)
      for (const key of jobs) {
        const job = this.model.read(key)
        if (!job) continue
        const family = key.split('/')[2]
        const returns = this.model.read(`job-rounds/${type}/${family}`)
        lines.push(classLine({ type, family, job: { middle: minutes(job.median), low: minutes(job.median * Math.exp(-Z90 * job.sd)), high: minutes(job.median * Math.exp(Z90 * job.sd)) }, returns: returns && returns.n >= BRIEF_MIN ? Math.round(returns.median) : null }))
      }
      const like = jobs.length ? null : this.classOf(type)
      const ratio = this.model.get(`planRatio/${type}`)
      const parts = [
        ...(like && like.n >= 20 ? [`${type} threads in a batch here have worked ${durationWords(like.median)} in the middle (${durationWords(like.median * Math.exp(-Z90 * like.sd))} to ${durationWords(like.median * Math.exp(Z90 * like.sd))} for 8 in 10)`] : []),
        ...((this.judged.get(`planRatio/${type}`) ?? 0) >= 3 && ratio ? [`${type} threads here have taken ${Math.exp(ratio.mean).toFixed(1)} times the minutes their master gave`] : [])
      ]
      if (parts.length) lines.push(`For your minutes: ${parts.join('; ')}.`)
    }
    const round = this.model.read('review-round')
    lines.push(`Where he asked for a review, a round (the read and its fixes) is about ${round && round.n >= 10 ? durationWords(round.median) : '10 min under /sol-loop, 25 under /council'}; a review runs 2 to 3 rounds in the middle, 6 at the long end. ${MASTER_GIVE} ${MASTER_AGAIN}`)
    return lines
  }

  private finishWords(look: Look, batch: BatchEta, now: number, zone?: string): string {
    if (!batch.finish) {
      // Why: the threads out with no time and the planned ones with no start, by name.
      const held = look.out.held.flatMap((id) => look.names.get(id) ?? [])
      const none = [...held, ...batch.coming.flatMap((c) => (c.kind === 'planned' && !c.eta ? [c.title] : []))].map((t) => `"${t}"`)
      return none.length ? `The batch has no finish time yet: ${none.slice(0, 4).join(', ')}${none.length > 4 ? ` and ${none.length - 4} more` : ''} ${none.length === 1 ? 'has' : 'have'} no time.` : 'The batch has no finish time yet.'
    }
    const head = `The batch is expected done ${etaLine(batch.finish, now, zone)}${zoneNote(zone, now)}`
    // The breakdown is this look's own: when its threads are done and how long its steps then take, set against
    // the finish shown (which may be held from a look before), so the parts always add up to the time said.
    const fresh = look.out
    const steps = batch.coming.filter((c) => c.kind === 'step' && c.eta)
    if (fresh.threadsAt === undefined || !fresh.finish) {
      const names = (running: boolean): string => steps.filter((c) => fresh.running.includes(c.id) === running).map((c) => c.title).join(', ')
      const parts = [names(true) && `running: ${names(true)}`, names(false) && `left: ${names(false)}`].filter(Boolean)
      return parts.length ? `${head}: its threads are done; ${parts.join('; ')}.` : `${head}.`
    }
    const stepsLen = Math.max(fresh.finish.at - fresh.threadsAt, 0)
    const threadsAt = Math.max(batch.finish.at - stepsLen, now)
    const own = [...[...look.times.values()].flatMap((eta) => (eta ? [eta.at] : [])), ...batch.coming.flatMap((c) => (c.kind === 'planned' && c.eta ? [c.eta.at] : []))]
    const out = own.length
    const last = own.length ? Math.max(...own) : threadsAt
    const long = out > 1 && threadsAt - last >= 10 * MIN ? ` (later than the last one's own time, ${clockWords(last, now, zone)}: with ${out} still to finish, one is likely to run long)` : ''
    // Only what starts after the threads comes "then". A step that already runs is said as running, with its own
    // time; a check still to start that ends before the threads do (one owed after an earlier landing) is said so.
    const underWay = steps.filter((c) => fresh.running.includes(c.id))
    const toStart = steps.filter((c) => !fresh.running.includes(c.id))
    const after = toStart.filter((c) => c.eta!.at > threadsAt)
    const beside = toStart.filter((c) => c.eta!.at <= threadsAt)
    // How long what comes then takes: from when the threads are done, or a step that runs now if that is later
    // (the wait for it is no part of the next step's length).
    const thenLen = Math.max(batch.finish.at - Math.max(threadsAt, ...underWay.map((c) => c.eta!.at)), 0)
    const then = after.length && thenLen >= MIN ? `, then ${after.map((c) => c.title).join(', ')} (${durationWords(thenLen)})` : ''
    const also = beside.length ? `; ${beside.map((c) => c.title).join(', ')} ${beside.length === 1 ? 'is' : 'are'} done before then` : ''
    const runs = underWay.length ? `; ${underWay.map((c) => `${c.title} is running, done ${etaWords(c.eta!.at, now, zone)}`).join(', ')}` : ''
    return `${head}: every thread by ${etaWords(threadsAt, now, zone)}${long}${then}${also}${runs}.`
  }

  /** The list is written before it is shown: a write that fails leaves what was. */
  private setPlanned(masterId: string, list: Planned[]): void {
    if (list.length) this.deps.db.prepare(`INSERT OR REPLACE INTO eta_planned (master_id, json) VALUES (?, ?)`).run(masterId, JSON.stringify(list))
    else this.deps.db.prepare(`DELETE FROM eta_planned WHERE master_id = ?`).run(masterId)
    if (list.length) this.planned.set(masterId, list)
    else this.planned.delete(masterId)
    this.batchSent.delete(masterId)
    this.looks.delete(masterId)
    // A plan stated again is counted from now.
    this.anchors.delete(masterId)
  }

  /**
   * A thread of the batch whose title a planned entry names takes the
   * entry's place, and its minutes: the entry with the same words, else
   * the only one that holds the title or is held by it. Where two entries
   * could be meant neither goes, and the master's next plan_threads says.
   */
  private bind(masterId: string, sessionId: string, title: string): void {
    const key = `${masterId}:${sessionId}`
    // A thread takes one entry, once: a later look never takes a second that its title also fits.
    if (this.bound.has(key)) return
    const list = this.planned.get(masterId)
    if (!list?.length) return
    const at = matchTitle(list.map((p) => p.title), title)
    if (at < 0) return
    const entry = list[at]
    // The list is written first: a write that fails leaves the entry planned and the thread unbound.
    this.setPlanned(masterId, list.filter((p) => p !== entry))
    this.bound.set(key, entry.title)
    if (entry.minutes) this.plannedMinutes.set(sessionId, entry.minutes)
  }

  /**
   * A master's run plan (runPlan/): its threads still to start are the batch's planned list, in place of the titles
   * plan_threads named before. Their waits are said by title, as the outlook reads them; a round's name rides
   * along. A thread the host has started leaves the list and hands its minutes to its session. Written only when the
   * list moved, so a runner's mark does not restart the batch's count.
   */
  setRunPlan(masterId: string, plan: RunPlan): void {
    const live = plan.threads.filter((t) => !t.dropped)
    const title = new Map(live.map((t) => [t.id, t.title]))
    for (const t of live) for (const run of t.runs) if (t.minutes && !this.plannedMinutes.has(run.sessionId)) this.plannedMinutes.set(run.sessionId, t.minutes)
    const rounds = plan.rounds.length > 1 ? new Map(plan.rounds.map((r, i) => [r.id, r.name ?? `Round ${i + 1}`])) : null
    const before = this.planned.get(masterId) ?? []
    const next: Planned[] = live
      .filter((t) => !t.runs.length && !t.starting)
      .map((t) => {
        const after = (t.after ?? []).flatMap((id) => (title.has(id) ? [title.get(id)!] : []))
        return {
          id: t.id,
          title: t.title,
          threadType: t.threadType,
          ...(after.length ? { after } : {}),
          ...(t.minutes ? { minutes: t.minutes } : {}),
          ...(rounds?.get(t.round) ? { round: rounds.get(t.round) } : {}),
          ...(t.pick ? { pick: { model: t.pick.model, ...(t.pick.reasoning ? { reasoning: t.pick.reasoning } : {}) } } : {}),
          at: before.find((b) => b.id === t.id)?.at ?? t.at
        }
      })
    const shape = (list: readonly Planned[]): string => JSON.stringify(list.map(({ at: _at, ...p }) => p))
    if (shape(next) !== shape(before)) this.setPlanned(masterId, next)
  }

  /** The master's planned threads (the board's menu may show or clear them). */
  plannedOf(masterId: string): PlannedThread[] {
    return (this.planned.get(masterId) ?? []).map(({ at: _at, ...p }) => p)
  }

  /**
   * What a master reads of its batch's times, with a thread's report: the threads still out soonest first (`most`
   * of them at most), what has not started, and the finish as the board shows it. Empty with nothing to say.
   */
  linesFor(masterId: string, most = 8): string[] {
    const now = this.now()
    const zone = this.deps.zone?.()
    const { look, batch } = this.look(masterId)
    const out = look.children.flatMap((c) => {
      const eta = look.times.get(c.id)
      return eta ? [{ c, eta }] : []
    })
    out.sort((a, b) => a.eta.at - b.eta.at)
    this.said(masterId, look, out.slice(0, most).map(({ c }) => c.id))
    const lines = out.slice(0, most).map(({ c, eta }) => {
      const step = eta.step ? `on "${eta.step.name}", ` : eta.startAt ? `starts ${etaWords(eta.startAt, now, zone)}, ` : ''
      return `- ${c.title}: ${step}done ${etaLine(eta, now, zone)}${eta.progress ? `, ${percentOf(eta.progress, eta.asOf, now)}% through` : ''}`
    })
    if (out.length > most) lines.push(`- and ${out.length - most} more (list_agents has each one's time)`)
    // A step that already runs is no "then": it is under way beside the threads.
    const running = new Set(look.out.running)
    for (const c of batch.coming.slice(0, most)) lines.push(`- ${c.kind === 'planned' ? 'not started: ' : running.has(c.id) ? 'running: ' : 'then '}${c.title}${c.eta ? `: done ${etaWords(c.eta.at, now, zone)}` : ''}`)
    if (batch.finish) lines.push(`${this.finishWords(look, batch, now, zone)} Likely ${rangeWords(batch.finish.low, batch.finish.high, now, zone)}; the board shows this time.${batch.progress ? ` The batch is ${percentOf(batch.progress, batch.finish.asOf, now)}% through its expected work.` : ''}`)
    // With no finish the master reads why, also when no thread and nothing coming has a time to list.
    else if (lines.length || look.out.held.length) lines.push(this.finishWords(look, batch, now, zone))
    // A thread added or sent back since the master last said its plan: the report asks for the plan again, once.
    const seen = this.reported.get(masterId)
    const ids = look.children.map((c) => c.id)
    if (!seen) this.reported.set(masterId, { known: new Set(ids), back: new Set() })
    else {
      if (seen.back.size || ids.some((id) => !seen.known.has(id))) lines.push(MASTER_AGAIN)
      for (const id of ids) seen.known.add(id)
      seen.back.clear()
    }
    return lines
  }

  /** One thread's time in words, for a row a master lists (list_agents). */
  lineFor(meta: SessionMeta): string | null {
    const eta = this.eta(meta)
    if (!eta) return null
    const now = this.now()
    return `${etaLine(eta, now, this.deps.zone?.())}${zoneNote(this.deps.zone?.(), now)}`
  }

  /** The worked clock of a thread's track, for tests. */
  workedOf(sessionId: string): number | null {
    const t = this.tracks.get(sessionId)
    return t ? workedAt(t, this.now()) : null
  }
}

/** The most answers remembered along one run. */
const SHOTS_MAX = 48
/** The marks of a finished run its answers are judged at: the replay's (replay.ts REPLAY_POINTS). */
const MARKS = [0.25, 0.5, 0.75] as const

/** Of the answers given along a run that worked `took`, the one nearest each mark, when one lies within a fifth of it: each once. */
export function marksOf<S extends { worked: number }>(shots: readonly S[], took: number): S[] {
  const out = new Set<S>()
  for (const mark of MARKS) {
    const at = mark * took
    let best: S | null = null
    for (const shot of shots) if (!best || Math.abs(shot.worked - at) < Math.abs(best.worked - at)) best = shot
    if (best && Math.abs(best.worked - at) <= 0.2 * at) out.add(best)
  }
  return [...out]
}

const TRACKED = new Set<AgentEvent['type']>(['status', 'turn-complete', 'user-text', 'status-update', 'agent-spawned', 'tool-call', 'tool-result'])

/** The zone's short name after a time an agent reads ("Central"), so it never takes it for its own clock. */
/**
 * What of a thread decides whether it has a time and whether another may wait for it: its state, why it stopped,
 * whether its host will take it up again and when, the batch it is in and the thread it waits for.
 */
const ARCHIVED = 'archived'

/** A row's time as a board shows it, for telling whether a new forecast moved it. */
const rowMark = (eta: ThreadEta | null | undefined): string =>
  eta ? `${eta.finishing ?? false}:${eta.at}:${eta.startAt ?? ''}:${eta.slip ?? 0}:${(eta.steps ?? []).map((s) => s.at ?? '').join(',')}:${eta.progress ? `${eta.progress.worked}/${eta.progress.total}/${eta.progress.rate}/${eta.progress.floor ?? ''}` : ''}` : ''

function stateOf(meta: SessionMeta): string {
  const f = meta.failure
  return [meta.status, f?.kind ?? '', f?.resume?.state ?? '', f?.limit?.room ?? '', f?.limit?.resetsAt ?? '', meta.masterId ?? '', meta.after ?? ''].join('\u0000')
}

function zoneNote(zone: string | undefined, now: number): string {
  if (!zone) return ''
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value
    return name ? ` ${name.replace(/ Time$/, '')}` : ''
  } catch {
    return ''
  }
}



/** A thread that has begun under a master's minutes and has no list of its own yet: what is left of those minutes, never nothing, with the range it had kept in proportion. */
function byMinutes<T extends { left: number; raw: number; low: number; high: number }>(work: T, said: Length, worked: number): T {
  const left = Math.max(leftOf(said.median, said.sd, worked), MIN)
  const scale = left / Math.max(work.left, 1)
  return { ...work, left, low: work.low * scale, high: work.high * scale }
}

/** A run on the merge queue as the queue has it (gateQueue.ts `aheadRuns`, `onRun`). */
export interface QueueRun {
  label: string
  owner?: string
  key?: string
  running?: number
}

/** What a command is kept as: its key (null: nothing to time), the checkout a whole typecheck clears, the checkout it changes the tree of. */
interface CommandRun {
  key: string | null
  typecheck?: string
  moves?: string
}

export { kindOf }

/** This host's estimator (one process is one host), for the app tools. */
let current: Etas | null = null
export function etas(): Etas | null {
  return current
}
export function setEtas(e: Etas | null): void {
  current = e
  setJobBrief(e ? (meta) => e.jobBrief(meta) : null)
  setSubBrief(e ? (child, minutes) => e.subBrief(child, minutes) : null)
}
