import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { ClientRequest, SessionBatchResult } from '@shared/contract'
import {
  BATCH_STEP_LOG_LINES,
  BatchRulesSchema,
  DEFAULT_BATCH_RULES,
  DEFAULT_BATCH_STEPS,
  NEEDS_DETAIL_MAX,
  NEEDS_TITLE_MAX,
  NEEDS_YOU_OPEN_MAX,
  emptyBatch,
  emptyStep,
  rulesLine,
  stepsProblem,
  JOB_BATCH_RULES,
  jobBatchProblem,
  type RulesBy,
  withLandStep,
  type BatchAdoptResult,
  type BatchBoard,
  type BatchPushState,
  type BatchRules,
  type BatchState,
  type BatchStep,
  type BatchStepSpec,
  type BatchTimeline,
  type FeedSeen,
  type MasterBriefs,
  type NeedsYou
} from '@shared/contract-batch'
import { looksAtWork, showingCount, type LooksDoc } from '@shared/looks'
import type { DeployStatus, HostJobStatus, HostLogPush } from '@shared/contract-host'
import { StandingPatchSchema } from '@shared/rules'
import { RULE_ROLES, hasStandingPatch, standingLine, type EffectiveRules, type RolePick, type StandingPatch } from '@shared/standingRules'
import type { SessionMeta } from '@shared/events'
import { fencedSession, sessionScopeOf } from '@shared/work/ids'
import { STALE_WATCH_MS } from '@shared/watch'
import { gateLine, type GateNotice, gateFailureDetail } from '@shared/gate'
import { ADOPT_THREAD_TOOL_NAME, ARCHIVE_THREADS_TOOL_NAME, BATCH_GATE_TOOL_NAME, BATCH_RULES_TOOL_NAME, DEPLOY_WATCH_TOOL_NAME, GATE_TEXT_TAIL, NEEDS_YOU_TOOL_NAME, logTail } from '@shared/gate'
import { PUBLISH_PHASES, PhaseTracker, deployProgress, formatDuration, redProofsNotice } from '@shared/releasePhases'
import { gateQueue, Kept, LeftQueue, lineOf, type GateQueue, type GateWait } from './gateQueue'
import { runGateStep, type GateRunResult } from './gateRun'
import { commandShell, posixShell, shellLine, type ShellSpec } from './loginShell'
import { adoptTree, killTree, treeSpawnOptions } from './procTree'
import { spawnLowered } from './childPriority'
import { encodeAgentId, isRemoteAgentId } from '@shared/contract-crosshost'
import type { RemoteBatchAction, RemoteChildRecord, RemoteLanding } from './crossHostAgents'
import { MergeRefusal, ShuttingDown, branchOf, fastForwardFromOrigin, fastForwardMerge, fetchFastForward, missingFrom, revParse, type MergeResult } from './mergeBranch'
import type { Landed } from './mergeReview'
import type { SessionBatchAction } from './sessionBatch'
import type { SessionRegistry } from './sessions'
import { isMasterSession, isSubMaster } from './orchestration'

/**
 * A master thread's batch (contract-batch.ts): the steps its children
 * never run themselves, run by the app under the rules the master wrote.
 *
 * The rules (`batch_rules` from the master, `batch.setRules` from a person):
 * `land` as-they-finish (merge_branch fast-forwards each child's branch as
 * it lands) or all-at-once (merge_branch answers HELD and records the
 * branch; the engine lands them in landing order at the end, each rebased
 * and checked again once an earlier one has moved the target, and one
 * that no longer applies reported and left held); `steps`,
 * the list in order, each a built-in kind or a `shell` of the master's
 * own; `then` notify (a notice row on the master and a wake) or
 * archive-children (the same, and every done child archived). The
 * built-in kinds: `gate` (the commit tier once on the project checkout at
 * the project branch's head); `release` (`bun scripts/release.ts
 * --notes-file <tmp> --push` after a green gate, the notes bounded by
 * boundNotes: the tag, and master with it pushed to origin); `publish` (the Mac's publish job for that commit: over the
 * peer link from the box, remote/peerPublish.ts, or the Mac's own
 * Publisher when the master lives on the Mac, remote/macPublish.ts
 * LocalPublish); `deploy` (the box's deploy trigger, docs/box.md "Deploy
 * from the app": v1.0.N when published, master otherwise; from the Mac
 * over its link to the box, remote/peerDeploy.ts). A `shell` step runs its
 * `run` through the login shell in its `cwd` (default the project
 * checkout) on the host's gate queue, its stdout and stderr streamed into
 * the step's log, exit 0 passes; `when: 'each-landing'` runs it again
 * after every landing instead of at the end. The default list is land,
 * gate, release.
 *
 * Each step's telemetry on the wire (contract-batch.ts): the publish step
 * counts the script's phases (releasePhases.ts: gate, build, sign,
 * pack, upload, feed, and the app's own update) with the running one as
 * the label and every line in its log; the deploy step counts box-update's
 * stages; the gate and release steps the gate's lines. A green publish or
 * a green deploy of a v1.0.N tells the installed Mac app to fetch it that
 * second (`announce`: releaseAnnounce.ts), and the final <batch-report>
 * names what each step did with its time.
 *
 * The engine runs when the last child is done: every unarchived root
 * carrying the masterId is `done`, or `idle` with a turn completed. A
 * child that errored or stopped blocks the end, `blocked` names it and the
 * master is told once; so does a child on a host that does not answer,
 * whatever it last said, until the host is read again (checkHosts). Steps run in order on the host's gate queue, each
 * with its own log, progress and times on the wire (the board draws a
 * console under each running step's row); a red step stops the rest and the master is
 * told; the engine arms again when a child changes or a new one appears.
 * `batch_gate` is the master's way to run the gate and release steps
 * early, with children still out (left out of the land step).
 *
 * The deploy restarts this very process on the box, so the row is
 * persisted before the trigger fires and `resumeAfterBoot` reads the
 * trigger's files to close the step, run the steps after it and `then`.
 * State lives in one settings row per master (`batch:<masterId>`);
 * `pending` is computed from the sessions table on every read. Every
 * change is pushed as `batch` (contract.ts), coalesced to at most four
 * pushes a second while a step's log streams, each step's log as the lines
 * since the last push (`{ from, lines }`; `batch.get` is the whole state). `open(masterId)` is what
 * keeps the master `watching` (sessions.ts): children exist and the engine
 * has not finished with them. The batch's membership moves through
 * `adopt` (an existing root joins) and `archive` (the children leave, the
 * master stays).
 */

/** A set whose members are held by count: each add needs its own delete. */
class Holds {
  private readonly n = new Map<string, number>()
  has(key: string): boolean {
    return this.n.has(key)
  }
  add(key: string): void {
    this.n.set(key, (this.n.get(key) ?? 0) + 1)
  }
  delete(key: string): void {
    const left = (this.n.get(key) ?? 0) - 1
    if (left > 0) this.n.set(key, left)
    else this.n.delete(key)
  }
}

/** The unarchived root threads of a master, oldest first: the registry's
 *  index by master (sessions.ts), never a decorated list of every thread. */
export function batchChildren(registry: Pick<SessionRegistry, 'batchChildren'>, masterId: string): SessionMeta[] {
  return registry.batchChildren(masterId)
}

/** What names a batch step's run on the gate queue: its master and the step's id. The label it shows ("Tests Batch")
 *  may be another batch's too. */
export const stepRunKey = (masterId: string, stepId: string): string => `${masterId}/${stepId}`

/** How many times a gate and its release go round again by themselves when the branch moved between them. The two
 *  are one turn at the queue, so only something outside it moves the branch then (a push from another host, a commit
 *  made by hand): after these rounds the master is told. */
export const MOVED_ROUNDS = 2
/** How often the end looks again while a thread's landing is still out. */
const FLIGHT_POLL_MS = 250
/** A held branch withdrawn while its merge waited its turn at the queue. */
class HoldGone extends Error {}

/** Whether a thread of this type lands a branch of its own: the land step
 *  counts these; a planning thread has no branch, a chat or research
 *  thread counts only once it landed or holds one, a Work build never
 *  lands (its work is the job's files, not a branch), and a prototype
 *  never lands (merge_branch refuses it). */
export function canLand(s: Pick<SessionMeta, 'threadType' | 'scope'>): boolean {
  return (s.threadType === 'implementation' || s.threadType === 'orchestration') && s.scope !== 'work'
}

/** A prototype thread of the batch, here or on another host (docs/agents/prototype-threads.md). */
const isPrototype = (m: { local?: Pick<SessionMeta, 'threadType'> | null; remote?: { threadType?: string | null } | null }): boolean =>
  (m.local?.threadType ?? m.remote?.threadType) === 'prototype'

/** A branch merge_branch held under all-at-once: what the engine merges at the end. */
export interface HeldLanding {
  sessionId: string
  cwd: string
  branch: string
  target: string
  push: boolean
  subjects: string[]
  /** A thread on another host: its host pushed the branch to origin, the end merges it from there. */
  host?: string
  /** The commit the landing checked (reviewed and typechecked): the end merges it and no other, whatever the branch has become since. A hold without one (made before every hold recorded it, 2026-12-06, or sent by an older host) is not merged at the end: its thread lands again. */
  head?: string
  /** A commit an earlier pass of the end rebased `head` to and moved the branch to, cut short before its step passed (`landHeld`'s `rebased`): the next pass gates that commit instead of refusing the branch as moved. */
  rebased?: string
}

/** One thread of the batch, on this host or another: what the engine reads of it. */
export interface BatchMember {
  /** the engine's key: the session id here, `<env>:<id>` on another host */
  id: string
  sessionId: string
  environmentId: string | null
  title: string
  status: SessionMeta['status']
  local: SessionMeta | null
  remote: RemoteChildRecord | null
}

/** The batch's children on other hosts (crossHostAgents.ts), as the engine needs them. */
export interface RemoteBatchLike {
  children(masterId: string): RemoteChildRecord[]
  /** their state as their hosts see it now; a host out of reach is named */
  refresh(masterId: string): Promise<{ children: RemoteChildRecord[]; unreachable: string[] }>
  /** `atRest`: an archive its host makes only while the thread is still at rest there. `away`: an archive whose host is
   *  out of reach; the thread left the batch here, and its host archives it once it answers */
  act(
    masterId: string,
    action: RemoteBatchAction,
    ids?: readonly string[],
    opts?: { atRest?: boolean }
  ): Promise<{ succeeded: string[]; failed: { sessionId: string; error: string }[]; away?: string[] }>
  /** roots of other hosts, as `<envId>:<sessionId>`, into the batch */
  adopt(master: SessionMeta, ids: readonly string[]): Promise<{ adopted: string[]; refused: { sessionId: string; why: string }[] }>
  hostName?(id: string): string | null
  /** the archives owed to hosts that were out of reach, made on those that answer now (the minute watch) */
  retry?(): void | Promise<void>
}

/** What the row keeps beyond the wire shape: each landed child's branch and subjects (the notes), the held landings, the deploy in flight. */
export interface StoredBatch {
  masterId: string
  rules: BatchRules
  /** the telemetry of `withLandStep(rules.steps)`, in that order */
  steps: BatchStep[]
  landed: string[]
  held: string[]
  blocked: BatchState['blocked']
  finishedAt: number | null
  /** the engine runs on the next all-done; cleared when it starts, set by a landing, a hold, a rules call or an adoption since */
  armed: boolean
  /** the children when the end last started; a child not in it arms the engine. null: a row from before this field, filled at the next review */
  ranChildren: string[] | null
  branches: Record<string, string>
  subjects: Record<string, string[]>
  /** when each thread last landed: the checks after each landing are owed again once it works in a later turn (eta/host.ts). A row from before this field has none */
  landedAt?: Record<string, number>
  holds: Record<string, HeldLanding>
  /** the release this cycle cut: "1.0.N" */
  version: string | null
  /** the branch's head as that release left it, read in the release's own turn at the queue: what a publish ships */
  released?: string
  /** the ref the deploy trigger was fired with, until the step closes */
  deployRef: string | null
  /** the id that deploy was asked for under, written with deployRef before the trigger fires: its follower closes on that deploy's statuses alone */
  deployId?: string | null
  /** deploy_watch: the box deploy this master hears the end of, until it ends (kept across the restart the deploy makes); `id` the deploy's own, when its host names one */
  deployWatch: { target: string | null; at: number; id?: string | null } | null
  /** the land step's left-out count at the end, for the done line after a restart */
  leftOut: number
  /** when the master was last told the batch had stalled (checkStalls); movement after it re-arms the watch */
  stallToldAt: number | null
  /** what the master raised that only he can do (needs_you), oldest first; an expired one is dropped at the next write */
  needs: NeedsYou[]
  /** a batch that came from a job, its rules made under that rule (`jobMaster`): a row without it is from before and is put right once */
  jobRules?: true
  /** the master or the person wrote these rules (batch_rules, batch.setRules); false while they are the ones the row started with. A row from before this field reads as stated. */
  stated: boolean
  /** what the batches under this one landed (a sub-master's, and those under it): the landing thread's id to its subjects. The row keeps them, so they outlast an archived sub-master. */
  below: Record<string, string[]>
  /** a branch landed while the end (or batch_gate) held the batch: it is not in what the end's next step would run on, so the end gives way (deferForLanding); cleared when an end starts */
  landedLate?: true
  /** batch_gate's run is out: one lost to a restart is told to call batch_gate again, not to set the rules */
  gateCall?: true
  /** the deploy step that passed and whose later steps (and `then`) are still owed: written with the pass, cleared with what ends them, so a restart between runs them once */
  afterDeploy?: string
  /** the commits threads on other hosts landed, as their hosts named them (newest last, capped): once origin is
   *  taken in, the project branch must hold each, or the batch's steps would run without one (`syncOrigin`) */
  farCommits?: { id: string; branch: string; sha: string }[]
}

/** A sub-master's rules until it or its master writes others: land only.
 *  A master in another master's batch never gates or releases on its own;
 *  the batch above it runs those once (docs/master-threads.md "Sub-masters"). */
export const SUB_MASTER_BATCH_RULES: BatchRules = { land: 'as-they-finish', steps: [DEFAULT_BATCH_STEPS[0]], then: 'notify' }

/** The rules a master's batch starts with: a sub-master's land only, else the default (land, gate, release). */
export const startingRulesFor = (master: Pick<SessionMeta, 'id' | 'parentId' | 'isMaster' | 'masterId'> | null | undefined): BatchRules =>
  master && isSubMaster(master) ? SUB_MASTER_BATCH_RULES : DEFAULT_BATCH_RULES

/** A batch thread at work or yet to start: while a master has one, its editing tools refuse it (masterEditRefusal). */
const AT_WORK = new Set<SessionMeta['status']>(['queued', 'starting', 'running', 'waiting', 'watching', 'paused'])

/** The row nobody has run: every step pending, nothing landed (a proof's seed starts from this). */
export const freshRow = (masterId: string, rules: BatchRules = DEFAULT_BATCH_RULES): StoredBatch => ({
  ...emptyBatch(masterId, [], rules),
  armed: true,
  ranChildren: [],
  branches: {},
  subjects: {},
  holds: {},
  version: null,
  deployRef: null,
  deployWatch: null,
  leftOut: 0,
  stallToldAt: null,
  needs: [],
  stated: false,
  below: {}
})

/** The outcome of the Mac's publish job (remote/peerPublish.ts). */
export interface PublishRun {
  ok: boolean
  exit: number | null
  version: string | null
  text: string
}

/** What the engine needs of the publish job: remote/peerPublish.ts on the box, remote/macPublish.ts's LocalPublish on the Mac. */
export interface PublishLike {
  resolveMac(sessionId: string): string
  start(
    sessionId: string,
    args: { sha: string; branch: string; version: string; notes: string },
    onLine: (line: string) => void
  ): { done: Promise<PublishRun>; stop: () => Promise<void> }
}

/** What the engine needs of the deploy: hostJobs.ts's DeployTrigger on the box, remote/peerDeploy.ts on the Mac. */
export interface DeployLike {
  /** `id`: the deploy's own, which its statuses name (HostJobStatus.id) */
  deploy(ref: string, id?: string): Promise<unknown>
  status(): DeployStatus | Promise<DeployStatus>
  subscribe(connection: number, send: (push: HostLogPush) => void): () => void
}

/** A shell step's process: its lines, its exit, and Stop (the process group). */
export interface ShellRun {
  done: Promise<{ code: number | null; signal: string | null }>
  stop: () => void
}

export interface BatchesDeps {
  /** this host's environment id, stamped on the local children of `batch.get` */
  environmentId?: string
  registry: Pick<SessionRegistry, 'batchChildren' | 'get' | 'getProject' | 'append'> & {
    /** has the person written into the thread: an idle child with a user turn but no completed one blocks as `no-turn` */
    hasUserText?: (id: string) => boolean
    /** has the thread finished a turn: an idle child counts as done only then (a fresh thread between its first row and its first turn is idle too) */
    hasCompletedTurn?(sessionId: string): boolean
    /** did the thread's last turn end on a person's Stop: an idle child with no completed turn then blocks as `interrupted` ("was stopped"), not `no-turn` */
    lastTurnStopped?(sessionId: string): boolean
    /** a child stopped on a usage limit or a cut turn that the host resumes by itself (limitResume.ts): it blocks the end, and the master is not told until the host gives up */
    resumesItself?(sessionId: string): boolean
    /** when the thread last moved (its last row), for the stall watch */
    lastActivityAt?(sessionId: string): number
    setArchived?(sessionId: string, archived: boolean): Promise<void>
    deliverAgentReport?(sessionId: string, report: { text: string; agentId: string; title: string; status: string }): void
    /** an outcome of the batch is news: the master reads unread until he looks (docs/agents/read-and-unread.md "Quiet wakes") */
    markUnread?(sessionIds: readonly string[]): void
    /** the batch closed with nothing coming: a master left watching idles (sessions.ts) */
    masterIdle?(sessionId: string): void
    onMeta?(listener: (session: SessionMeta) => void): () => void
    onRemoved?(listener: (sessionIds: string[]) => void): () => void
    /** adopt: an existing root thread takes the master's id (and startedBy when it had none) */
    setBatchMembership?(sessionId: string, masterId: string): void
    /** archive: the fleet's own action over many threads, with its resource cleanup */
    batch?(action: SessionBatchAction, ids: readonly string[], options?: { cleanup?: boolean }): Promise<SessionBatchResult>
    /** the master's standing rules (masterRules.ts): read as its threads obey them, and set by `batch_rules`' standing fields */
    masterRules?: Pick<SessionRegistry['masterRules'], 'effectiveOf'>
    patchStanding?(sessionId: string, patch: StandingPatch): EffectiveRules
  }
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
    settingsWithPrefix?(prefix: string): Map<string, string>
  }
  /** Why a recipe row cannot run (no host serves the model, an effort off its ladder), or null (orchestration.ts recipePickProblem). */
  checkPick?: (pick: RolePick) => string | null
  runGate?: typeof runGateStep
  queue?: GateQueue
  /** the branch a checkout is on; tests pass their own */
  branchOf?: typeof branchOf
  /** a ref's commit in a checkout */
  revParse?: typeof revParse
  /** the fast-forward of a held branch at the end (mergeBranch.ts) */
  merge?: typeof fastForwardMerge
  /** a held branch of this host landed at the end as a landing is (mergeReview.ts `landHeld`): fast-forward while
   *  the target still leads to the held commit, else rebased, gated again and merged; `checked` hears the rebased
   *  commit once its step passed and before it merges; `signal` is the engine closing. Absent, `merge` alone */
  landHeld?: (
    thread: SessionMeta,
    hold: HeldLanding & { head: string },
    opts: { checked: (head: string) => void; rebased: (head: string) => void; signal: AbortSignal }
  ) => Promise<MergeResult & { rebased: boolean }>
  /** the fast-forward of a held branch another host pushed to origin (mergeBranch.ts) */
  mergeFromOrigin?: typeof fastForwardFromOrigin
  /** the project checkout brought up to origin after a child on another host landed there (mergeBranch.ts) */
  fetchFastForward?: typeof fetchFastForward
  /** which of the commits a ref lacks (mergeBranch.ts) */
  missingFrom?: typeof missingFrom
  /** the batch's children on other hosts; absent where there are none */
  remote?: RemoteBatchLike
  /** where a thread's landing stands while merge_branch still runs for it, else null (mergeReview.ts `landing`): such a child is not done */
  landing?: (sessionId: string) => string | null
  /** the Mac's publish job over the peer link; absent where there is no peer link */
  publish?: PublishLike
  /** the box's deploy trigger (hostJobs.ts `host.deploy`); absent where there is none */
  deploy?: DeployLike
  /** a prototype thread's looks and picks (looks.ts): one with looks pinned that watches only its own preview has stopped, and Archive done leaves one showing looks he has not picked from */
  looks?: (sessionId: string) => LooksDoc
  /** the master raised a thing only he can do (needs_you): one notice to his phone (remote/notifier.ts needsYou) */
  needsYou?: (masterId: string, item: NeedsYou) => void
  /** the master's timeline (batchTimeline.ts): each landing, and each step that began or ended */
  timeline?: { landed(masterId: string, sessionId: string, title: string): void; step(masterId: string, step: BatchStep): void }
  /** a release landed (a green publish, a green deploy of a v1.0.N): the installed app fetches it now (releaseAnnounce.ts) */
  announce?: (version: string) => void
  /** this host's running version ("1.0.N"): a publish step found running at boot passed when the host restarted into its version */
  version?: string
  /** a shell step's process; the default runs `run` through the login shell in `cwd`, its own process group */
  shell?: (run: string, cwd: string, onLine: (line: string) => void) => ShellRun
  now?: () => number
  /** how often at most the `batch` push goes out while a log streams (ms) */
  pushEveryMs?: number
}

const ROW_PREFIX = 'batch:'
/** What a call that needs the engine hears once it is closed (dispose). */
const CLOSED = 'this host is shutting down; ask again once it is back'
/** How many far landings' commits a row keeps (`farCommits`): the newest, enough for any one batch. */
const FAR_COMMITS_MAX = 64
const DONE = new Set<SessionMeta['status']>(['done'])
const BLOCKS: Partial<Record<SessionMeta['status'], 'errored' | 'stopped' | 'paused'>> = { error: 'errored', stopped: 'stopped', paused: 'paused' }
type BlockWhy = 'errored' | 'stopped' | 'failed' | 'paused' | 'no-turn' | 'interrupted'
type MemberLike = { id: string; local?: SessionMeta | null; remote?: { threadType?: string | null } | null }
/** What blocks the end on one child: errored, stopped, paused, or idle on a
 *  turn that ended in a failure (a usage limit, a refused route: the row's
 *  `failure`). An idle child after a capped turn did no work; counting it
 *  done once ended a batch with nothing new, every time the child retried.
 *  `noTurn` says whether an idle child has a user turn but no completed one:
 *  it blocks too, as `interrupted` ("was stopped") when `interrupted` says a
 *  person's Stop ended that turn, else as `no-turn`. A prototype never
 *  blocks: it shows looks and lands nothing, so the batch's end does not
 *  wait on a press for it. */
function blockOf(
  m: MemberLike & { status: SessionMeta['status'] },
  noTurn?: (m: MemberLike) => boolean,
  interrupted?: (m: MemberLike) => boolean
): BlockWhy | null {
  if (isPrototype(m)) return null
  if (m.local && m.local.status === 'idle' && m.local.failure) return 'failed'
  const base = BLOCKS[m.status]
  if (base) return base
  if (m.local && m.local.status === 'idle' && noTurn?.(m)) return interrupted?.(m) ? 'interrupted' : 'no-turn'
  return null
}
/** A thread on another host is done when its host said so, or when it went idle (its host reports a settle only after a
 *  turn), and its host does not say a landing still runs for it. */
const REMOTE_DONE = new Set<SessionMeta['status']>(['done', 'idle'])
/** The connection number the engine subscribes to the deploy log with (never a socket's). */
const DEPLOY_LOG_CONNECTION = -7
/** The connection deploy_watch's one follower subscribes with, for every master that asked. */
const DEPLOY_WATCH_CONNECTION = -8
const PUSH_EVERY_MS = 250
/** How often the stall watch looks (checkStalls). */
export const STALL_CHECK_MS = 60_000

/** `run` through the login shell in `cwd`, detached so Stop kills the whole process group. */
export function spawnShellStep(run: string, cwd: string, onLine: (line: string) => void, shellOrFile: ShellSpec | string = commandShell()): ShellRun {
  const shell = typeof shellOrFile === 'string' ? posixShell(shellOrFile) : shellOrFile
  // A batch step runs below the server (childPriority.ts).
  const child = adoptTree(spawnLowered('job')(shell.file, shell.args(shellLine(run, shell)), { cwd, ...treeSpawnOptions(), ...shell.options, stdio: ['ignore', 'pipe', 'pipe'], env: process.env }))
  for (const stream of [child.stdout, child.stderr]) {
    if (stream) createInterface({ input: stream }).on('line', onLine)
  }
  const done = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
    child.once('error', (err) => {
      onLine(`✗ ${err.message}`)
      resolve({ code: null, signal: null })
    })
    child.once('close', (code, signal) => resolve({ code, signal }))
  })
  const stop = (): void => {
    if (child.pid === undefined) return
    if (!killTree(child.pid, 'SIGTERM')) {
      try {
        child.kill('SIGTERM')
      } catch {
        // already gone
      }
    }
  }
  return { done, stop }
}

type StepsOutcome = 'done' | 'failed' | 'handed-off' | 'deferred'

export class Batches {
  private readonly rows = new Map<string, StoredBatch>()
  /** The children each master's last state named: a removal among them re-pushes the state. */
  private readonly listed = new Map<string, Set<string>>()
  private readonly listeners = new Set<(state: BatchState, push: BatchPushState) => void>()
  /** per step (`<master>\0<step>`): the log line count the last push went out at */
  private readonly logSent = new Map<string, number>()
  private readonly runGate: typeof runGateStep
  private readonly queue: GateQueue
  private readonly branchOf: typeof branchOf
  private readonly revParse: typeof revParse
  private readonly mergeFromOrigin: typeof fastForwardFromOrigin
  private readonly fetchFastForward: typeof fetchFastForward
  private readonly missingFrom: typeof missingFrom
  private readonly merge: typeof fastForwardMerge
  private readonly shell: NonNullable<BatchesDeps['shell']>
  private readonly now: () => number
  private readonly pushEveryMs: number
  /** one batch_gate, engine run or landing run at a time per master; counted, so a landing run inside another never releases it */
  private readonly gating = new Holds()
  /** the masters whose gating is their own batch_gate call (its end is a report) */
  private readonly gateCalls = new Set<string>()
  /** a gate or release step's place in the gate queue while it waits, per master */
  private readonly waits = new Map<string, GateWait>()
  /** masters whose review is queued behind the current microtask */
  private readonly dirty = new Set<string>()
  /** the blocked reports already delivered: `<child>:<why>` */
  private readonly toldBlocked = new Set<string>()
  /** the publish in flight per master, for Stop */
  private readonly publishing = new Map<string, { stop: () => Promise<void> }>()
  /** the shell steps in flight: `<master>/<step>` → Stop */
  private readonly shells = new Map<string, { stop: () => void; stopped: boolean }>()
  /** the each-landing runs per master, serialized */
  private readonly landingRuns = new Map<string, Promise<void>>()
  /** The checks each landing's run still has to start, one list a run in the line, in order: a check leaves its
   *  list as it starts. What the expected times count behind the check that runs (`landingLeft`). */
  private readonly landingWaits = new Map<string, string[][]>()
  private readonly timesListeners = new Set<(masterId: string) => void>()
  /** the deploy log follower per master */
  private readonly following = new Map<string, () => void>()
  /** deploy_watch's follower of the deploy log, while any master watches */
  private deployWatcher: { off: () => void; last: string } | null = null
  /** coalesced pushes: rows changed since the last push, and the trailing timer */
  private readonly pushPending = new Set<string>()
  private pushTimer: NodeJS.Timeout | null = null
  private lastPush = 0
  private detach: (() => void) | null = null

  constructor(private readonly deps: BatchesDeps) {
    this.runGate = deps.runGate ?? runGateStep
    this.queue = deps.queue ?? gateQueue()
    this.branchOf = deps.branchOf ?? branchOf
    this.revParse = deps.revParse ?? revParse
    this.merge = deps.merge ?? fastForwardMerge
    this.mergeFromOrigin = deps.mergeFromOrigin ?? fastForwardFromOrigin
    this.fetchFastForward = deps.fetchFastForward ?? fetchFastForward
    this.missingFrom = deps.missingFrom ?? missingFrom
    this.shell = deps.shell ?? spawnShellStep
    this.now = deps.now ?? Date.now
    this.pushEveryMs = deps.pushEveryMs ?? PUSH_EVERY_MS
    for (const [key, raw] of deps.store.settingsWithPrefix?.(ROW_PREFIX) ?? []) {
      const row = parseRow(raw)
      if (row) this.rows.set(row.masterId, row)
      else deps.store.setSetting(key, null)
    }
  }

  /** Every change: the whole state, and the push with each step's log as the lines since the last one. */
  onChange(listener: (state: BatchState, push: BatchPushState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Follow the registry: a child's status change, archive or removal reviews its batch. */
  attach(): () => void {
    if (this.detach) return this.detach
    const offMeta = this.deps.registry.onMeta?.((m) => {
      if (m.masterId && !m.parentId) this.schedule(m.masterId)
    })
    const offRemoved = this.deps.registry.onRemoved?.((ids) => {
      for (const [masterId, row] of this.rows) {
        this.schedule(masterId)
        // A deleted child leaves the board now: its last state still named
        // it, and the review saves (and pushes) only when the block moves.
        if (ids.some((id) => this.listed.get(masterId)?.has(id))) this.touch(row)
      }
    })
    this.detach = () => {
      offMeta?.()
      offRemoved?.()
      this.detach = null
    }
    return this.detach
  }

  /** After the BootResumer: a deploy that was running when this process
   *  restarted (the deploy restarts the box's service) is closed from the
   *  trigger's files, or followed on, and the rest runs; a publish, a gate,
   *  a release or a shell step in flight is lost with the process and its
   *  step says so. The land step is no process: it is open from the first
   *  landing until the end closes it, so one found open lost nothing, and
   *  the end stays (or is again) armed for it. A batch the restart left
   *  with nothing to move it is looked at once. */
  async resumeAfterBoot(): Promise<void> {
    if (this.disposed) return
    if ([...this.rows.values()].some((r) => r.deployWatch)) this.followWatch()
    /** the batches to look at once: their threads may all be done, and no settle is coming to review them */
    const look = new Set<string>()
    for (const row of this.rows.values()) {
      const master = this.deps.registry.get(row.masterId)
      const publish = this.byKind(row, 'publish')
      if (publish && this.step(row, publish.id).status === 'running') {
        if (row.version && this.deps.version === row.version) {
          // The Mac restarted into the release its own publish step made: the step is done, the rest waits for a message.
          this.end(row, publish.id, 'passed', `v${row.version} published; this host restarted into it`)
          this.save(row)
          if (master) this.tell(master, 'done', `The batch's publish of v${row.version} landed and this host restarted into it; the steps after it did not run. Call batch_rules to run the end of the batch again if the rules name a deploy.`)
          continue
        }
        this.end(row, publish.id, 'failed', 'the host restarted during the publish; its outcome is on the Mac')
        this.save(row)
        if (master) this.tell(master, 'failed', `The batch's publish was running on the Mac when this host restarted; check the Mac's publish log, then call batch_rules to run the end of the batch again.`)
        continue
      }
      // It waited on a host out of reach, and the watch that read the host again was the old process's: the new one
      // reads it, and until it has, the host counts as out of reach (a review that reads no host keeps the block).
      if (row.blocked?.why === 'unreachable') {
        this.hostChecks.add(row.masterId)
        if (row.blocked.environmentId) this.unreachable.set(row.masterId, new Set([row.blocked.environmentId]))
      }
      if (row.steps.some((s) => s.kind === 'land' && s.status === 'running')) {
        // Open with the end not armed: the end itself was merging what it held. A merge is safe to make twice, so the end runs again.
        if (!row.armed) {
          row.armed = true
          this.save(row)
        }
        look.add(row.masterId)
      }
      // Any other step running at the restart (a shell command, the gate,
      // the release) is lost with the process: failed, the master told, so
      // the batch never stays open on a step nobody runs. A deploy is the
      // one step the host can follow after a restart (below).
      const lostAll = row.steps.filter((s) => s.status === 'running' && s.kind !== 'deploy' && s.kind !== 'publish' && s.kind !== 'land')
      const lost = lostAll.at(-1)
      for (const s of lostAll) this.end(row, s.id, 'failed', 'the host restarted during the step')
      if (lost) {
        this.save(row)
        look.add(row.masterId)
        if (master) this.tell(master, 'failed', `The batch's step "${lost.name}" was running when this host restarted, and that run is lost. ${this.afterLost(row, lost)}`)
      }
      const deploy = this.byKind(row, 'deploy')
      if (row.afterDeploy) {
        // The deploy passed and the restart came before what follows it was done: it runs now, once. Unless a step
        // after it was running (lost above, which ended it) or a landing armed a new cycle, which runs it all again.
        if (deploy && deploy.id === row.afterDeploy && !row.armed && this.step(row, deploy.id).status === 'passed') {
          this.gating.add(row.masterId)
          this.logLine(row, deploy.id, '== host restarted; the steps after the deploy run now')
          void this.stepsAfterDeploy(row, deploy, true)
          continue
        }
        delete row.afterDeploy
        this.save(row)
      }
      if (!deploy || this.step(row, deploy.id).status !== 'running' || !row.deployRef) continue
      this.gating.add(row.masterId)
      this.logLine(row, deploy.id, `== host restarted; following the deploy of ${row.deployRef}`)
      void this.followDeploy(row, deploy)
    }
    for (const row of this.rows.values()) {
      const id = row.masterId
      if (this.gating.has(id)) continue
      if (this.hostChecks.has(id)) this.schedule(id)
      else if (look.has(id) && row.armed) {
        const members = this.members(id)
        // Only a batch whose threads here are all done: one still out reviews it when it settles, and a blocked one
        // was told why. A thread on another host is not asked by what was last seen of it: its settle may have been
        // sent while this host was down, and the review reads its host.
        if (members.length && members.every((m) => !m.local || this.memberDone(m))) this.schedule(id)
      }
    }
  }

  /** What follows a step lost to a restart, in the words the master is
   *  told: a step that runs after each landing runs after the next one; an
   *  armed end runs by itself; otherwise only a rules call runs it again. */
  private afterLost(row: StoredBatch, lost: BatchStep): string {
    if (this.specs(row).find((s) => s.id === lost.id)?.when === 'each-landing') return 'It runs again after the next landing.'
    if (row.gateCall) return `It was your ${BATCH_GATE_TOOL_NAME} run: call ${BATCH_GATE_TOOL_NAME} again.`
    if (row.armed) return "The batch's end runs again once every thread is done."
    return `Set the rules again with ${BATCH_RULES_TOOL_NAME} (the same steps will do) to run the batch's end again.`
  }

  // ── reads ────────────────────────────────────────────────────────────

  /** The live state: the persisted steps and landings, the pending children from the sessions table. */
  get(masterId: string): BatchState {
    const row = this.row(masterId)
    const members = this.members(masterId)
    const ids = members.map((m) => m.id)
    this.listed.set(masterId, new Set(ids))
    const known = (id: string): boolean => ids.includes(id) || (!isRemoteAgentId(id) && !!this.deps.registry.get(id))
    return {
      masterId,
      rules: { ...row.rules, steps: row.rules.steps.map((s) => ({ ...s })) },
      steps: row.steps.map((s) => ({ ...s, log: [...s.log], ...(s.progress ? { progress: { ...s.progress } } : {}) })),
      landed: row.landed.filter(known),
      landedCount: row.landed.length,
      pending: ids.filter((id) => !row.landed.includes(id)),
      held: row.held.filter(known),
      blocked: row.blocked,
      done: members.filter((m) => this.archivable(m)).map((m) => m.id),
      finishedAt: row.finishedAt,
      needs: this.openNeeds(row),
      children: members.map((m) => ({
        sessionId: m.sessionId,
        environmentId: m.environmentId ?? this.deps.environmentId ?? 'local',
        title: m.title,
        status: m.status,
        threadType: m.local?.threadType ?? m.remote?.threadType ?? null,
        provider: m.local?.provider ?? m.remote?.provider ?? '',
        model: m.local?.model ?? m.remote?.model ?? '',
        ...(m.local?.reasoning ?? m.remote?.reasoning ? { reasoning: m.local?.reasoning ?? m.remote?.reasoning } : {}),
        ...(m.remote ? { seenAt: m.remote.seenAt, linkDown: this.unreachable.get(masterId)?.has(m.remote.environmentId) ?? false } : {})
      }))
    }
  }

  /**
   * The batch's steps and needs-you items as held, or as stored for a batch the engine has not loaded, without
   * loading it: no row is kept, nothing is listed and no thread is read (reading a batch's threads decorates them,
   * and decorating a watching master loads its batch), so the stall watch and the pushes are what they were before
   * the read. For a reader that must change nothing (the menu bar's brief, mastersBrief.ts).
   */
  peek(masterId: string): Pick<BatchState, 'steps' | 'needs' | 'landed' | 'landedCount' | 'finishedAt' | 'blocked'> {
    const row = this.rows.get(masterId) ?? parseRow(this.deps.store.getSetting(`${ROW_PREFIX}${masterId}`)) ?? freshRow(masterId)
    // `landed` as stored, in landing order: the reader names the threads it still knows (mastersMenu.ts `landedOf`).
    return { steps: row.steps, needs: this.openNeeds(row), landed: row.landed, landedCount: row.landed.length, finishedAt: row.finishedAt, blocked: row.blocked }
  }

  /** The batch's children here and on other hosts, oldest first by what this host knows. */
  members(masterId: string): BatchMember[] {
    const local: BatchMember[] = batchChildren(this.deps.registry, masterId).map((s) => ({
      id: s.id,
      sessionId: s.id,
      environmentId: null,
      title: s.title,
      status: s.status,
      local: s,
      remote: null
    }))
    const remote: BatchMember[] = (this.deps.remote?.children(masterId) ?? []).map((r) => ({
      id: encodeAgentId(r.environmentId, r.sessionId),
      sessionId: r.sessionId,
      environmentId: r.environmentId,
      title: r.title,
      status: r.status,
      local: null,
      remote: r
    }))
    return [...local, ...remote]
  }

  /** Whether the master or he wrote the rules (StoredBatch.stated): a successor carries only steps someone wrote (masterSuccessor.ts). */
  stated(masterId: string): boolean {
    return this.row(masterId).stated
  }

  /** The rules as they stand. */
  rules(masterId: string): BatchRules {
    const row = this.row(masterId)
    return { ...row.rules, steps: row.rules.steps.map((s) => ({ ...s })) }
  }

  /** Set some or all of the rules (the `batch_rules` tool, `batch.setRules`).
   *  A steps list keeps the telemetry of every step whose id and kind stay. */
  setRules(masterId: string, patch: Partial<BatchRules>, by: RulesBy = 'person'): BatchState {
    const row = this.row(masterId)
    const next = BatchRulesSchema.parse({ ...row.rules, ...patch })
    if (next.summary !== undefined && !next.summary.trim()) delete next.summary
    const job = this.jobMaster(masterId)
    const problem = stepsProblem(next.steps) ?? (job ? jobBatchProblem(job, next, row.rules.steps, by) : null)
    if (problem) throw new Error(problem)
    row.rules = next
    row.stated = true
    row.steps = reconcileSteps(row.steps, withLandStep(next.steps))
    row.armed = true
    this.save(row)
    this.schedule(masterId)
    return this.get(masterId)
  }

  /** Is the batch still the master's business: children exist and the
   *  engine has not run on them all done (sessions.ts keeps such a master
   *  `watching` instead of `idle`). */
  open(masterId: string): boolean {
    const members = this.members(masterId)
    if (members.length === 0) return false
    if (this.gating.has(masterId)) return true
    const row = this.row(masterId)
    return !this.allDone(members) || row.armed || row.steps.some((s) => s.status === 'running')
  }

  /** The masters here whose batch is open (open()): the status watch's list (boardDigest.ts tellStale). */
  openMasters(): string[] {
    return [...this.rows.keys()].filter((id) => {
      const master = this.deps.registry.get(id)
      return !!master?.isMaster && !master.archived && this.open(id)
    })
  }

  /** Whether a thread is a master of its own whose batch is not finished: the batch above does not end on it
   *  (`done`), and its expected time is that batch's, never its own turn's (eta/host.ts). */
  subBatchOpen(meta: SessionMeta): boolean {
    return isSubMaster(meta) && this.subOpen(meta.id)
  }

  /**
   * How many branches a batch that lands all at once holds for its end now; null for one that lands as its
   * threads finish. The pass that merges them (and those its threads still out will hold) starts once every
   * thread has its result and runs before the end steps: the expected times count it there (eta/host.ts).
   */
  mergeOwed(masterId: string): number | null {
    const row = this.rows.get(masterId)
    if (!row || row.rules.land !== 'all-at-once') return null
    return row.held.length
  }

  /** Whether a thread of a batch here has its result, as the batch's end reads it (`done`): what the expected
   *  times take for "it is finished" (eta/host.ts), so a planned thread never starts on a thread the end still waits for. */
  threadDone(meta: SessionMeta): boolean {
    return this.done(meta)
  }

  /**
   * The checks still to start after a landing, by step id in the order they will run: the rest of the run in hand,
   * then every check of each landing's run waiting its turn (an id repeats, once a run). A check keeps the outcome
   * of the landing before until it runs again, so its status alone does not say it is still to come.
   */
  landingLeft(masterId: string): string[] {
    return (this.landingWaits.get(masterId) ?? []).flat()
  }

  /** Told when what a batch's expected times rest on moves: a landing's run of checks joins the line or ends, a step begins or ends, the batch closes. */
  onTimesMoved(listener: (masterId: string) => void): () => void {
    this.timesListeners.add(listener)
    return () => this.timesListeners.delete(listener)
  }

  private timesMoved(masterId: string): void {
    for (const l of this.timesListeners) {
      try {
        l(masterId)
      } catch {
        // a listener's fault is not the run's
      }
    }
  }

  /**
   * Whether a thread's result is a landing the checks after each landing then run after: it works toward a
   * branch of its own (`canLand`) and the batch merges branches as they finish (held for the end, a landing runs
   * none of them). The answer is when it last landed (the run of that landing is on the line: `landingLeft`),
   * 0 for one that has not: the checks run after every landing, so a thread that landed and works again in a
   * later turn owes them again, and whoever counts them needs the moment. Infinity for a landing recorded before
   * the moment was kept. Null when its result is no such landing.
   */
  owesChecks(masterId: string, thread: { id: string; threadType?: string | null; scope?: string | null }): number | null {
    const row = this.rows.get(masterId)
    if (!row || row.rules.land === 'all-at-once') return null
    if (!canLand({ threadType: (thread.threadType ?? null) as SessionMeta['threadType'], scope: (thread.scope ?? undefined) as SessionMeta['scope'] })) return null
    if (!row.landed.includes(thread.id)) return 0
    return row.landedAt?.[thread.id] ?? Infinity
  }

  /** The ids of the batch's steps that run after each landing, not at its end: no part of the end's chain of times. */
  eachLanding(masterId: string): string[] {
    return (this.rows.get(masterId)?.rules.steps ?? []).filter((s) => s.when === 'each-landing').map((s) => s.id)
  }

  /** The batch's steps as held, without building the state (boardDigest.ts: a step's time moves the batch). */
  stepsOf(masterId: string): readonly BatchStep[] {
    return this.rows.get(masterId)?.steps ?? []
  }

  /** A batch thread at work or yet to start (queued, starting, running,
   *  waiting, watching or paused), here or on another host, or a
   *  sub-master he stopped over a batch still open; null when none is.
   *  While one is, the master does not edit (masterEditRefusal). */
  liveChild(masterId: string): BatchMember | null {
    return this.members(masterId).find((m) => this.atWork(m) || (!!m.local && isSubMaster(m.local) && this.subOpen(m.local.id))) ?? null
  }

  /** At work or yet to start. A prototype that watches only the preview it left running has stopped (looks.ts `looksAtWork`): the master edits again. */
  private atWork(m: BatchMember): boolean {
    if (m.status === 'watching' && m.local && isPrototype(m)) return looksAtWork(m.local, this.deps.looks?.(m.local.id).looks.length ?? 0)
    return AT_WORK.has(m.status)
  }

  /** Pause or Resume on the master reaching the batch's children on other hosts (sessions.ts cascadeBatch runs the local ones). */
  async cascade(masterId: string, action: 'pause' | 'resume'): Promise<void> {
    if (!this.deps.remote || this.deps.remote.children(masterId).length === 0) return
    const r = await this.deps.remote.act(masterId, action)
    for (const f of r.failed) console.log(`[batch] ${action} of ${f.sessionId} failed: ${f.error}`)
  }

  /** Stop a running step that can be stopped: a shell step's process group, or the Mac's publish job. */
  async stopStep(masterId: string, stepId: string): Promise<{ stopped: boolean }> {
    const shell = this.shells.get(`${masterId}/${stepId}`)
    if (shell) {
      shell.stopped = true
      shell.stop()
      return { stopped: true }
    }
    const row = this.row(masterId)
    const spec = this.specs(row).find((s) => s.id === stepId)
    if (spec?.kind !== 'publish') return { stopped: false }
    const run = this.publishing.get(masterId)
    if (!run) return { stopped: false }
    await run.stop()
    return { stopped: true }
  }

  // ── membership ───────────────────────────────────────────────────────

  /** Existing unarchived root threads join the batch (`batch.adopt`, the
   *  `adopt_thread` tool): each takes the master's id, and `startedBy` when
   *  it had none, so its next settle reaches the master. Refused: the
   *  master itself, another master, a subagent, an archived thread, a
   *  thread of another batch, an unknown id. Never throws. */
  adopt(masterId: string, sessionIds: readonly string[]): BatchAdoptResult {
    const master = this.deps.registry.get(masterId)
    const adopted: string[] = []
    const refused: BatchAdoptResult['refused'] = []
    if (!master || !master.isMaster || master.parentId) {
      for (const id of sessionIds) refused.push({ sessionId: id, why: `${masterId} is not a master thread` })
      return { adopted, refused, state: this.get(masterId) }
    }
    for (const id of new Set(sessionIds)) {
      const s = this.deps.registry.get(id)
      const why = !s
        ? 'unknown thread'
        : s.id === masterId
          ? 'it is the master itself'
          : s.parentId
            ? 'it is a subagent'
            : s.isMaster
              ? 'it is a master thread'
              : s.archived
                ? 'it is archived'
                : s.masterId && s.masterId !== masterId
                  ? `it is in the batch of ${s.masterId}`
                  : null
      if (why) {
        refused.push({ sessionId: id, why })
        continue
      }
      if (s!.masterId !== masterId) this.deps.registry.setBatchMembership?.(id, masterId)
      adopted.push(id)
    }
    if (adopted.length) {
      const row = this.row(masterId)
      row.armed = true
      this.save(row)
      this.schedule(masterId)
    }
    return { adopted, refused, state: this.get(masterId) }
  }

  /** `batch.adopt` over ids of this host and `<envId>:<sessionId>` ids of other hosts (adopted there over the link). Never throws. */
  async adoptAll(masterId: string, sessionIds: readonly string[]): Promise<BatchAdoptResult> {
    const remote = sessionIds.filter((id) => isRemoteAgentId(id))
    const local = this.adopt(masterId, sessionIds.filter((id) => !isRemoteAgentId(id)))
    if (!remote.length) return local
    const master = this.deps.registry.get(masterId)
    const far =
      master && master.isMaster && !master.parentId && this.deps.remote
        ? await this.deps.remote.adopt(master, remote)
        : { adopted: [], refused: remote.map((id) => ({ sessionId: id, why: !this.deps.remote ? 'threads on other hosts are not available here' : `${masterId} is not a master thread` })) }
    return { adopted: [...local.adopted, ...far.adopted], refused: [...local.refused, ...far.refused], state: this.get(masterId) }
  }

  /** The `adopt_thread` tool: one thread into the caller's batch, here or (`<envId>:<sessionId>`) on another host. Never throws. */
  async adoptTool(master: SessionMeta, args: { threadId: string }): Promise<string> {
    const refusal = this.refusal(master, ADOPT_THREAD_TOOL_NAME)
    if (refusal) return refusal
    const result = await this.adoptAll(master.id, [args.threadId])
    if (result.refused.length) return `refused: ${result.refused[0].why}`
    const title = isRemoteAgentId(args.threadId) ? this.members(master.id).find((m) => m.id === args.threadId)?.title : this.deps.registry.get(args.threadId)?.title
    return `Adopted "${title ?? args.threadId}" (${args.threadId}) into your batch: its settles reach you from here, and it counts toward the batch's end.`
  }

  /** The batch's children leave (`batch.archive`): `done` = the done ones
   *  (done, or idle after a turn), `all` = every one, the live ones
   *  stopped first; through the fleet's own batch action, four at a time,
   *  with its resource cleanup when asked. The master stays. */
  async archive(masterId: string, which: 'done' | 'all', removeResources = false): Promise<SessionBatchResult> {
    // One whose host is out of reach left the batch here, which is what the board asked; its host archives it once it answers.
    const { result, away } = await this.archiveAll(masterId, which, removeResources)
    return { ...result, succeeded: [...result.succeeded, ...away] }
  }

  private async archiveAll(masterId: string, which: 'done' | 'all', removeResources = false): Promise<{ result: SessionBatchResult; away: string[] }> {
    const children = batchChildren(this.deps.registry, masterId)
    const targets = (which === 'all' ? children : children.filter((s) => this.archivable(this.asMember(s)))).map((s) => s.id)
    let result: SessionBatchResult = { attempted: [], succeeded: [], failed: [] }
    if (targets.length && this.deps.registry.batch) {
      if (which === 'all') {
        // The queued ones leave first: stopping a sibling meets their
        // `after`, and the scheduler started them before their archive came.
        const queued = children.filter((s) => s.status === 'queued').map((s) => s.id)
        if (queued.length) result = await this.deps.registry.batch('archive', queued, { cleanup: removeResources })
        const live = children.filter((s) => !this.done(s) && s.status !== 'queued').map((s) => s.id)
        if (live.length) await this.deps.registry.batch('stop', live)
      }
      const rest = await this.deps.registry.batch('archive', targets.filter((id) => !result.attempted.includes(id)), { cleanup: removeResources })
      result = { attempted: [...result.attempted, ...rest.attempted], succeeded: [...result.succeeded, ...rest.succeeded], failed: [...result.failed, ...rest.failed] }
    }
    // The children on other hosts: each archived on its host (a live one stopped there first).
    const remote = this.members(masterId).filter((m) => m.remote && (which === 'all' || this.archivable(m)))
    let away: string[] = []
    if (remote.length && this.deps.remote) {
      const r = await this.deps.remote.act(masterId, 'archive', remote.map((m) => m.id))
      away = r.away ?? []
      result = { attempted: [...result.attempted, ...remote.map((m) => m.id)], succeeded: [...result.succeeded, ...r.succeeded], failed: [...result.failed, ...r.failed] }
    }
    // Only a far thread out of the batch here takes its hold with it: a local one archived still lands at the end.
    this.leave(this.row(masterId), away)
    this.schedule(masterId)
    return { result, away }
  }

  /** The `archive_threads` tool: the batch's done or all (`archive`), or
   *  named threads of it, here or (`<envId>:<sessionId>`) on another host.
   *  A master archives; it never deletes (the person's, docs/master-threads.md).
   *  Never throws. */
  async archiveTool(master: SessionMeta, args: { which?: 'done' | 'all'; threadIds?: string[] }): Promise<string> {
    const refusal = this.refusal(master, ARCHIVE_THREADS_TOOL_NAME)
    if (refusal) return refusal
    const named = [...new Set(args.threadIds ?? [])]
    if (!args.which === !named.length) return 'refused: pass `which` (done or all) or `threadIds`, one of them'
    const members = this.members(master.id)
    const titleOf = (id: string): string => `"${members.find((m) => m.id === id || m.sessionId === id)?.title || id}"`
    const refused: string[] = []
    let result: SessionBatchResult = { attempted: [], succeeded: [], failed: [] }
    /** far threads whose host was out of reach: out of the batch here, archived on their host once it answers */
    let away: string[] = []
    if (args.which) ({ result, away } = await this.archiveAll(master.id, args.which))
    else {
      const local: string[] = []
      const far: string[] = []
      for (const id of named) {
        const m = members.find((x) => x.id === id)
        if (m) (m.remote ? far : local).push(id)
        else refused.push(`${id} (${this.notMember(id)})`)
      }
      if (local.length && this.deps.registry.batch) result = await this.deps.registry.batch('archive', local)
      if (far.length && this.deps.remote) {
        const r = await this.deps.remote.act(master.id, 'archive', far)
        away = r.away ?? []
        result = { attempted: [...result.attempted, ...far], succeeded: [...result.succeeded, ...r.succeeded], failed: [...result.failed, ...r.failed] }
      }
      this.schedule(master.id)
      this.leave(this.row(master.id), [...result.succeeded, ...away])
    }
    const lines: string[] = []
    if (result.succeeded.length) lines.push(`Archived ${result.succeeded.length}: ${result.succeeded.map(titleOf).join(', ')}.`)
    if (away.length) lines.push(`Out of your batch, its host out of reach: ${away.map(titleOf).join(', ')}. ${away.length === 1 ? 'It stays' : 'They stay'} on that host, and ${away.length === 1 ? 'is' : 'are'} archived there once it answers.`)
    if (!result.succeeded.length && !away.length && !refused.length && !result.failed.length) lines.push(args.which === 'done' ? 'Nothing to archive: no thread of your batch is done.' : 'Nothing to archive: your batch has no threads.')
    if (result.failed.length) lines.push(`Failed: ${result.failed.map((f) => `${titleOf(f.sessionId)} (${f.error})`).join(', ')}.`)
    if (refused.length) lines.push(`Refused: ${refused.join(', ')}.`)
    return lines.join(' ')
  }

  /** Threads taken out of the batch by name (`archive_threads` with ids), or far ones out of it here while their
   *  host was out of reach: a hold of theirs the end has not begun to merge goes with them (one merging now
   *  finishes, and the end records it). A thread archived as done, or by him from the rail, keeps its hold: it was
   *  told its work is recorded, and the end lands it. */
  private leave(row: StoredBatch, ids: readonly string[]): void {
    const gone = ids.filter((id) => row.holds[id] && !this.merging.has(`${row.masterId}\0${id}`))
    if (!gone.length) return
    const land = this.landId(row)
    for (const id of gone) {
      this.logLine(row, land, `${row.holds[id].branch}: its thread left the batch, so its held branch does not land`)
      delete row.holds[id]
      row.held = row.held.filter((x) => x !== id)
    }
    this.save(row)
  }

  /** Why an id is no thread of this master's batch, in the words a refusal uses. */
  private notMember(id: string): string {
    if (isRemoteAgentId(id)) return 'not a thread of your batch on that host'
    const s = this.deps.registry.get(id)
    if (!s) return 'no such thread here'
    if (s.archived) return 'already archived'
    if (s.parentId) return 'a subagent: it is archived with its thread'
    return 'not in your batch'
  }

  /**
   * Proof seam: set a row as the engine would have written it (persisted
   * and pushed). The iOS test server and the fixture capture seed a batch
   * mid-run with it; nothing in the app calls it.
   */
  seedRow(row: StoredBatch): BatchState {
    this.save(row)
    return this.get(row.masterId)
  }

  private row(masterId: string): StoredBatch {
    let row = this.rows.get(masterId)
    let stored = !!row
    if (!row) {
      row = parseRow(this.deps.store.getSetting(`${ROW_PREFIX}${masterId}`)) ?? undefined
      stored = !!row
      row ??= freshRow(masterId, this.jobMaster(masterId) ? JOB_BATCH_RULES : startingRulesFor(this.deps.registry.get(masterId)))
      this.rows.set(masterId, row)
    }
    if (!row.jobRules) this.jobRow(row, stored)
    return row
  }

  /**
   * A job batch's row takes the job rule once (`jobRules`). One kept from before such a batch had rules of its own is
   * put right: a Work master's whatever it held (it has no checkout to run a step in), a marked master's when it
   * holds the code default, which nobody chose then.
   */
  private jobRow(row: StoredBatch, stored: boolean): void {
    const job = this.jobMaster(row.masterId)
    if (!job) return
    const codeDefault = JSON.stringify(row.rules.steps) === JSON.stringify(DEFAULT_BATCH_RULES.steps)
    if (stored && (job === 'work' ? !!jobBatchProblem('work', row.rules, [], 'person') : codeDefault)) {
      row.rules = { ...JOB_BATCH_RULES, ...(job === 'marked' ? { land: row.rules.land } : {}), then: row.rules.then, ...(row.rules.summary ? { summary: row.rules.summary } : {}) }
      row.steps = reconcileSteps(row.steps, withLandStep(row.rules.steps))
    }
    row.jobRules = true
  }

  /**
   * A master whose batch came from a job (docs/agents/workspace-links.md "A batch that came from a job"): a Work
   * master, whose batch is the code threads it started across a link, or a marked code master. Null for his own.
   * A Work master has no code checkout: its end merges and fetches nothing here.
   */
  private jobMaster(masterId: string): 'work' | 'marked' | null {
    const master = this.deps.registry.get(masterId)
    if (!master || !fencedSession(master)) return null
    return sessionScopeOf(master) === 'work' ? 'work' : 'marked'
  }

  /** Persist the row and push it (coalesced). Not once the engine is closed: the store may be closed with it,
   *  and what the row last said (a step still running) is what the next boot reads (resumeAfterBoot). */
  private save(row: StoredBatch): void {
    if (this.disposed) return
    this.rows.set(row.masterId, row)
    this.deps.store.setSetting(`${ROW_PREFIX}${row.masterId}`, JSON.stringify(row))
    this.touch(row)
  }

  /** The `batch` push, at most one per pushEveryMs per burst: the first at once, the rest trailing. */
  private touch(row: StoredBatch): void {
    if (this.disposed) return
    this.pushPending.add(row.masterId)
    const since = this.now() - this.lastPush
    if (since >= this.pushEveryMs) return this.flush()
    if (!this.pushTimer) {
      this.pushTimer = setTimeout(() => this.flush(), Math.max(1, this.pushEveryMs - since))
      this.pushTimer.unref?.()
    }
  }

  /** Push every changed row now (tests call it to see the trailing push). */
  flush(): void {
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.pushTimer = null
    // A step still in flight when the engine was disposed (a test's hung
    // gate released at teardown) must not write to a closed store.
    if (this.disposed) return
    this.lastPush = this.now()
    const ids = [...this.pushPending]
    this.pushPending.clear()
    for (const id of ids) {
      const row = this.rows.get(id)
      if (!row) continue
      // A streamed log is persisted with its push, not on every line.
      this.deps.store.setSetting(`${ROW_PREFIX}${id}`, JSON.stringify(row))
      const state = this.get(id)
      const push = this.pushState(state)
      for (const l of this.listeners) l(state, push)
    }
  }

  /** The state with each step's log cut to the lines since the last push
   *  (the first push of a process sends what the step holds). */
  private pushState(state: BatchState): BatchPushState {
    return {
      ...state,
      steps: state.steps.map(({ log, ...step }) => {
        const count = step.logCount ?? log.length
        const base = count - log.length
        const key = `${state.masterId}\0${step.id}`
        const sent = this.logSent.get(key)
        const from = sent === undefined || sent > count ? base : Math.max(sent, base)
        this.logSent.set(key, count)
        return { ...step, log: { from, lines: log.slice(from - base) } }
      })
    }
  }

  // ── the steps' telemetry ─────────────────────────────────────────────

  /** The rules' steps with a land step first. */
  private specs(row: StoredBatch): BatchStepSpec[] {
    return withLandStep(row.rules.steps)
  }

  /** The one step of a built-in kind, when the list has it. */
  private byKind(row: StoredBatch, kind: Exclude<BatchStepSpec['kind'], 'shell'>): BatchStepSpec | null {
    return this.specs(row).find((s) => s.kind === kind) ?? null
  }

  private landId(row: StoredBatch): string {
    return this.byKind(row, 'land')!.id
  }

  private step(row: StoredBatch, id: string): BatchStep {
    let step = row.steps.find((s) => s.id === id)
    if (!step) {
      const spec = this.specs(row).find((s) => s.id === id) ?? { id, name: id, kind: 'shell' as const }
      row.steps = reconcileSteps(row.steps, this.specs(row))
      step = row.steps.find((s) => s.id === id) ?? emptyStep(spec)
      if (!row.steps.includes(step)) row.steps.push(step)
    }
    return step
  }

  /** A step starts: its log and progress start afresh. The land step keeps
   *  its log across cycles: its lines are the landings, which stay. */
  private begin(row: StoredBatch, id: string, detail: string): void {
    if (this.disposed) return
    const step = this.step(row, id)
    step.status = 'running'
    step.detail = detail
    step.at = this.now()
    step.startedAt = this.now()
    this.timesMoved(row.masterId)
    delete step.endedAt
    if (step.kind !== 'land') {
      delete step.progress
      step.log = []
      step.logCount = 0
      this.logSent.delete(`${row.masterId}\0${id}`)
    }
    this.deps.timeline?.step(row.masterId, step)
  }

  private end(row: StoredBatch, id: string, status: 'passed' | 'failed' | 'skipped', detail: string): void {
    if (this.disposed) return
    // A red step ends the run: nothing after the deploy is owed any more.
    if (status === 'failed') delete row.afterDeploy
    const step = this.step(row, id)
    step.status = status
    step.detail = detail
    step.at = this.now()
    step.endedAt = this.now()
    this.deps.timeline?.step(row.masterId, step)
    this.timesMoved(row.masterId)
  }

  private detail(row: StoredBatch, id: string, detail: string): void {
    const step = this.step(row, id)
    step.detail = detail
    step.at = this.now()
  }

  private reset(row: StoredBatch, id: string): void {
    const i = row.steps.findIndex((s) => s.id === id)
    if (i >= 0) row.steps[i] = emptyStep(row.steps[i])
    this.logSent.delete(`${row.masterId}\0${id}`)
  }

  private logLine(row: StoredBatch, id: string, line: string): void {
    const step = this.step(row, id)
    step.logCount = (step.logCount ?? step.log.length) + 1
    step.log.push(line)
    if (step.log.length > BATCH_STEP_LOG_LINES) step.log.splice(0, step.log.length - BATCH_STEP_LOG_LINES)
    this.touch(row)
  }

  private progress(row: StoredBatch, id: string, p: NonNullable<BatchStep['progress']>): void {
    this.step(row, id).progress = p
    this.touch(row)
  }

  /** The children with a branch to land: implementation and orchestration
   *  threads, and any other that landed or holds a branch. A planning
   *  thread has none, so the land step never counts it. */
  private landers(row: StoredBatch, members = this.members(row.masterId)): BatchMember[] {
    // A child on another host says it is a Work thread by its record (crossHostAgents.ts `work`).
    const scopeOf = (m: BatchMember): SessionMeta['scope'] => (m.local ? m.local.scope : m.remote?.work ? 'work' : undefined)
    return members.filter((m) => canLand({ threadType: (m.local?.threadType ?? m.remote?.threadType ?? null) as SessionMeta['threadType'], scope: scopeOf(m) }) || row.landed.includes(m.id) || row.held.includes(m.id))
  }

  private leftOut(row: StoredBatch, members?: BatchMember[]): number {
    return this.landers(row, members).filter((m) => !row.landed.includes(m.id)).length
  }

  private landDetail(row: StoredBatch, leftOut = 0): string {
    const total = this.landers(row).length
    const n = row.landed.length
    if (n === 0 && total === 0) return 'nothing landed'
    return `${n} of ${Math.max(total, n)} landed${leftOut ? `, ${leftOut} left out` : ''}`
  }

  // ── land ─────────────────────────────────────────────────────────────

  /** merge_branch landed a child's branch (mergeReview.ts onLanded): the
   *  landing is recorded, then the each-landing steps run. */
  landed(l: Landed): void {
    const masterId = l.session.masterId
    if (!masterId || this.disposed) return
    const row = this.row(masterId)
    this.record(row, l.session.id, l.branch, l.subjects)
    this.save(row)
    this.runLandingSteps(row)
    this.schedule(masterId)
  }

  private record(row: StoredBatch, sessionId: string, branch: string, subjects: string[], arm = true): void {
    const masterId = row.masterId
    const land = this.landId(row)
    // A landing after the end, after a red step, or after any end step ran:
    // the steps after land run again on the new head. What landed before
    // stays landed (it is on the branch); only the steps reopen. An
    // each-landing step keeps its last outcome until it runs again.
    this.reopen(row)
    if (!row.landed.includes(sessionId)) row.landed.push(sessionId)
    row.landedAt = { ...row.landedAt, [sessionId]: this.now() }
    const members = this.members(masterId)
    this.deps.timeline?.landed(masterId, sessionId, members.find((m) => m.id === sessionId)?.title ?? '')
    row.held = row.held.filter((id) => id !== sessionId)
    delete row.holds[sessionId]
    row.branches[sessionId] = branch
    row.subjects[sessionId] = subjects
    if (arm) row.armed = true
    // Landed while the end holds the batch: what the end's next step runs on would lack it, or hold it unchecked.
    if (arm && this.gating.has(masterId)) row.landedLate = true
    if (this.step(row, land).status !== 'running') this.begin(row, land, '')
    this.logLine(row, land, `${branch} landed${isRemoteAgentId(sessionId) ? ` on ${this.hostName(sessionId)}` : ''}`)
    this.progress(row, land, { done: row.landed.length, total: Math.max(members.length, row.landed.length) })
    this.detail(row, land, this.landDetail(row))
    this.landedBelow(masterId, sessionId, subjects)
  }

  /** The end steps back to pending after a landing, unless they are running now. */
  private reopen(row: StoredBatch): void {
    const endSteps = this.specs(row).filter((s) => s.kind !== 'land' && s.when !== 'each-landing')
    if ((row.finishedAt || endSteps.some((s) => this.step(row, s.id).status !== 'pending')) && !this.gating.has(row.masterId)) {
      for (const s of endSteps) this.reset(row, s.id)
      row.finishedAt = null
      row.version = null
      row.deployRef = null
      row.deployId = null
    }
  }

  /** A sub-master's batch landed a branch: the project head moved for the
   *  batch above too, so its row keeps the landing (its notes, its early
   *  gate) and its end steps run again once every thread is done. Only
   *  within one project: a batch gates and releases its own checkout. */
  private landedBelow(masterId: string, sessionId: string, subjects: string[], seen = new Set<string>()): void {
    const master = this.deps.registry.get(masterId)
    if (!master || !isSubMaster(master) || seen.has(masterId)) return
    seen.add(masterId)
    const top = this.deps.registry.get(master.masterId!)
    const leaf = this.deps.registry.get(sessionId)
    // A leaf that names another project landed in another checkout (one with none took its master's).
    if (!top || top.projectId !== master.projectId || (leaf?.projectId && leaf.projectId !== top.projectId)) return
    const above = this.row(top.id)
    this.reopen(above)
    above.below[sessionId] = subjects
    above.armed = true
    if (this.gating.has(top.id)) above.landedLate = true
    this.save(above)
    this.schedule(top.id)
    this.landedBelow(top.id, sessionId, subjects, seen)
  }

  /** The name of the host an encoded id lives on, for the log. */
  private hostName(encoded: string): string {
    const env = encoded.slice(0, encoded.indexOf(':'))
    return this.deps.remote?.hostName?.(env) ?? env
  }

  /**
   * A batch thread on another host is landing through that host's
   * merge_branch (crossHostAgents.ts landing → here): `ask` before its
   * fast-forward, held under all-at-once (its host pushed the branch to
   * origin; the end merges it from there), else let through; `landed`
   * after a merge that went through, recorded under `<env>:<id>` so the
   * land step fetches origin before the gate.
   */
  remoteLanding(l: RemoteLanding): { hold: boolean } {
    // A closed engine gives no answer: "not held" would let a branch of a batch that lands all at once merge now.
    if (this.disposed) throw new Error(CLOSED)
    const row = this.row(l.masterId)
    const id = encodeAgentId(l.environmentId, l.sessionId)
    const land = this.landId(row)
    if (l.phase === 'ask' && l.withdraw) {
      // His Stop came while that host asked: the hold its ask recorded is let go of, unless the end has begun to merge
      // it or it names another commit. Nothing is recorded; the answer is what holds now.
      const h = row.holds[id]
      if (!h) return { hold: false }
      if ((h.head ?? null) !== (l.sha ?? null) || this.merging.has(`${l.masterId}\0${id}`)) return { hold: true }
      delete row.holds[id]
      row.held = row.held.filter((x) => x !== id)
      this.logLine(row, land, `${l.branch} let go of: its thread on ${this.hostName(id)} was stopped while it landed`)
      this.detail(row, land, row.held.length ? `${row.held.length} held for the end${row.landed.length ? `, ${row.landed.length} landed` : ''}` : this.landDetail(row))
      this.save(row)
      this.schedule(l.masterId)
      return { hold: false }
    }
    if (l.phase === 'ask') {
      if (row.rules.land !== 'all-at-once') return { hold: false }
      if (!row.held.includes(id)) row.held.push(id)
      // A marked thread's host names the commit it checked (`sha` on an ask): the end merges that one from origin.
      row.holds[id] = { sessionId: id, cwd: '', branch: l.branch, target: l.target, push: true, subjects: l.subjects, host: l.environmentId, ...(l.sha ? { head: l.sha } : {}) }
      row.armed = true
      if (this.step(row, land).status !== 'running') this.begin(row, land, '')
      this.logLine(row, land, `${l.branch} held for the end (pushed to origin from ${this.hostName(id)})`)
      this.detail(row, land, `${row.held.length} held for the end${row.landed.length ? `, ${row.landed.length} landed` : ''}`)
      this.save(row)
      this.schedule(l.masterId)
      return { hold: true }
    }
    this.record(row, id, l.branch, l.subjects)
    // The commit its host landed, kept: the steps here run on origin's head, which must hold it (`syncOrigin`).
    if (l.sha) row.farCommits = [...(row.farCommits ?? []).filter((c) => c.sha !== l.sha), { id, branch: l.branch, sha: l.sha }].slice(-FAR_COMMITS_MAX)
    this.save(row)
    this.runLandingSteps(row)
    this.schedule(l.masterId)
    return { hold: false }
  }

  /** The `each-landing` steps, in order, after a landing: serialized per
   *  master, holding the gating so the end waits for them; a red one tells
   *  the master and never blocks the end. The hold is taken when the run
   *  joins the line, not when its turn comes: a review already queued, or
   *  one between two landings' runs, once started the end ahead of them. */
  private runLandingSteps(row: StoredBatch): void {
    const specs = this.specs(row).filter((s) => s.when === 'each-landing')
    if (specs.length === 0) return
    const masterId = row.masterId
    this.gating.add(masterId)
    // This run's checks, each still to start: counted from the moment the run joins the line.
    const waits = specs.map((s) => s.id)
    this.landingWaits.set(masterId, [...(this.landingWaits.get(masterId) ?? []), waits])
    this.timesMoved(masterId)
    const prev = this.landingRuns.get(masterId) ?? Promise.resolve()
    const run = prev.then(async () => {
      try {
        if (this.disposed) return
        const master = this.deps.registry.get(masterId)
        const project = master?.projectId ? this.deps.registry.getProject(master.projectId) : null
        if (!master || !project) return
        for (const spec of specs) {
          // Off the list as it begins (`begin` tells, with the step running): never neither still to start nor running.
          waits.shift()
          const ok = await this.runShell(master, row, spec, project.cwd)
          if (!ok) {
            const step = this.step(row, spec.id)
            this.tell(master, 'failed', `The batch's step "${spec.name}" FAILED after a landing: ${step.detail}\n\n${logTail(step.log.join('\n'), GATE_TEXT_TAIL)}`)
            break
          }
        }
      } finally {
        // Done, cut short by a red check, or never begun: nothing of this run is still to start.
        const line = (this.landingWaits.get(masterId) ?? []).filter((w) => w !== waits)
        if (line.length) this.landingWaits.set(masterId, line)
        else this.landingWaits.delete(masterId)
        this.timesMoved(masterId)
        this.gating.delete(masterId)
        this.schedule(masterId)
      }
    })
    this.landingRuns.set(masterId, run.catch(() => undefined))
  }

  /** merge_branch asks before a batch child's fast-forward: under
   *  all-at-once the landing is recorded and held, and the answer is the
   *  text the child reads; under as-they-finish, null (merge now). */
  hold(session: SessionMeta, landing: Omit<HeldLanding, 'sessionId'>): string | null {
    if (!session.masterId) return null
    // As for a far landing (remoteLanding): no answer from a closed engine, so the landing refuses and nothing merges.
    if (this.disposed) throw new Error(CLOSED)
    const row = this.row(session.masterId)
    if (row.rules.land !== 'all-at-once') return null
    const land = this.landId(row)
    if (!row.held.includes(session.id)) row.held.push(session.id)
    row.holds[session.id] = { sessionId: session.id, ...landing }
    row.armed = true
    if (this.step(row, land).status !== 'running') this.begin(row, land, '')
    this.logLine(row, land, `${landing.branch} held for the end`)
    this.detail(row, land, `${row.held.length} held for the end${row.landed.length ? `, ${row.landed.length} landed` : ''}`)
    this.save(row)
    this.schedule(session.masterId)
    return `HELD: the batch lands all at once; the master will merge ${landing.branch} when every thread is done. Your work is recorded; you are done with it.`
  }

  // ── the end of the batch ─────────────────────────────────────────────

  /** A planning thread whose plan is complete is done only once its build
   *  exists: the build starts after the plan settles (planFlow.ts), and in
   *  that gap the batch must not end on the plan alone. */
  /** Done: `done`, or idle after a completed turn with no failure and no
   *  subagent still working (an idle root over live subagents is watching
   *  them, not done: the board files it with the work, and Archive done
   *  must not archive it and kill them, V3-C F02). */
  private done(s: SessionMeta): boolean {
    // A prototype holds the batch open only while it works: once it has stopped (showing looks, waiting on his
    // pick, failed, paused, cut mid-turn) it is no unfinished work of the batch, whatever he does with the looks.
    // One no message has reached yet has not started: a thread is idle between its create and its first send
    // (its row and its `starting` status land together, sessions.ts `send`), and the end must not run in that gap.
    if (s.threadType === 'prototype') {
      if (looksAtWork(s, this.deps.looks?.(s.id).looks.length ?? 0)) return false
      return s.status !== 'idle' || !!s.failure || (this.deps.registry.hasUserText?.(s.id) ?? true)
    }
    if (s.threadType === 'planning' && s.planCompletedAt && !s.implementationId) return false
    // A landing still in flight (a steer took its call away and the turn ended): the branch is not in yet.
    if (this.deps.landing?.(s.id)) return false
    // A sub-master is done when its own batch is: one he stopped idles over an open batch, and the batch above must not end on it.
    if (isSubMaster(s) && this.subOpen(s.id)) return false
    if (DONE.has(s.status)) return true
    if (s.status !== 'idle' || s.failure) return false
    if ((s.background?.agents.length ?? 0) > 0) return false
    return this.deps.registry.hasCompletedTurn?.(s.id) ?? true
  }

  /** A sub-master's own batch is not finished: still open, or stopped on a
   *  red step (a merge that failed, a step of its own). The batch above
   *  does not end on it, and its master does not edit over it. */
  private subOpen(masterId: string): boolean {
    // Two masters naming each other would ask in a circle.
    if (this.asking.has(masterId)) return false
    this.asking.add(masterId)
    try {
      const row = this.row(masterId)
      // A red each-landing step is a report, never a stop: the end ran past it.
      const stops = new Set(this.specs(row).filter((spec) => spec.when !== 'each-landing').map((spec) => spec.id))
      return this.open(masterId) || row.steps.some((step) => step.status === 'failed' && stops.has(step.id))
    } finally {
      this.asking.delete(masterId)
    }
  }
  private readonly asking = new Set<string>()

  private memberDone(m: BatchMember): boolean {
    if (m.local) return this.done(m.local)
    // Its landing still runs on its host (merge_branch let its call go and the turn ended): the branch is not in yet.
    // Nor one stopped on a usage limit that its host resumes by itself (`resumes`): it is not finished, only paused there.
    return isPrototype(m) ? !looksAtWork(m) : REMOTE_DONE.has(m.status) && !m.remote?.landing && !m.remote?.resumes
  }

  /** Done, and nothing of his still waits in it: what Archive done and
   *  `archive-children` take. One whose branch the batch holds stays until
   *  the end has landed it. A prototype that is showing looks stays
   *  until he has picked one (looks.ts): archiving it would take the looks
   *  off his board. One on another host stays, its looks being that host's
   *  to know. */
  private archivable(m: BatchMember): boolean {
    if (!this.memberDone(m)) return false
    // Its branch is held for the end: that still waits in it, and archiving it as done must not lose it.
    const masterId = m.local?.masterId ?? m.remote?.masterId
    if (masterId && this.rows.get(masterId)?.holds[m.id]) return false
    if (!isPrototype(m)) return true
    if (!m.local) return false
    const doc = this.deps.looks?.(m.local.id)
    return !doc || showingCount(m.local, doc) === 0
  }

  private asMember(s: SessionMeta): BatchMember {
    return { id: s.id, sessionId: s.id, environmentId: null, title: s.title, status: s.status, local: s, remote: null }
  }

  private allDone(members: BatchMember[]): boolean {
    return members.every((m) => this.memberDone(m))
  }

  /** the holds the end has begun to merge (`<master>\0<thread>`): a withdraw comes too late for one of them */
  private readonly merging = new Set<string>()
  /** hosts whose children could not be reached at the last read of them, per master */
  private readonly unreachable = new Map<string, Set<string>>()
  /** masters whose next review reads the far hosts again, whatever else holds: one was out of reach (checkHosts) */
  private readonly hostChecks = new Set<string>()
  /** the reads of far hosts per master: the line they run in, how many were asked, whether one is out, and the one that waits to start (readHosts) */
  private readonly hostReading = new Map<string, { tail: Promise<unknown>; asked: number; out: boolean; waiting: { n: number; read: ReturnType<RemoteBatchLike['refresh']> } | null }>()

  /** One read of a master's far hosts at a time, and at most one more
   *  waiting behind it, which every ask made meanwhile shares: an answer
   *  never lands (crossHostAgents.ts writes it into the records) out of the
   *  order it was asked in, and whoever asks gets a read begun after the
   *  ask. `n` is the read's number: the caller goes on only while it is
   *  still the last one asked (`lastRead`). */
  private async readHosts(masterId: string): Promise<{ unreachable: string[]; n: number }> {
    const line = this.hostReading.get(masterId) ?? { tail: Promise.resolve(), asked: 0, out: false, waiting: null }
    this.hostReading.set(masterId, line)
    if (!line.waiting) {
      const mine = { n: ++line.asked, read: null as unknown as ReturnType<RemoteBatchLike['refresh']> }
      mine.read = line.tail.then(async () => {
        if (line.waiting === mine) line.waiting = null
        // Closed while it waited its turn: no host is asked, and the review that waits returns on the same flag.
        if (this.disposed) return { children: [], unreachable: [] }
        line.out = true
        try {
          return await this.deps.remote!.refresh(masterId)
        } finally {
          line.out = false
        }
      })
      line.waiting = mine
      line.tail = mine.read.catch(() => undefined)
    }
    const { n, read } = line.waiting
    const { unreachable } = await read
    return { unreachable, n }
  }

  /** Is read `n` still the last one asked for this master? A later ask decides on a newer read. */
  private lastRead(masterId: string, n: number): boolean {
    return this.hostReading.get(masterId)?.asked === n
  }

  /** What the last read of the far hosts found out of reach; a change is pushed, so the board's rows say it (`linkDown`). */
  private setUnreachable(row: StoredBatch, hosts: readonly string[]): void {
    const before = this.unreachable.get(row.masterId)
    const same = (before?.size ?? 0) === hosts.length && hosts.every((h) => before!.has(h))
    if (hosts.length) this.unreachable.set(row.masterId, new Set(hosts))
    else this.unreachable.delete(row.masterId)
    if (!same) this.touch(row)
  }

  /** One pass of the host watch (the stall watch's timer): a batch that
   *  found a host out of reach reads it again, since a thread there that
   *  was done sends nothing to say the host is back; not while a read of
   *  its hosts is still out. Answers the masters it looked at. */
  checkHosts(): string[] {
    // A far thread whose landing ran at the last read sends nothing when it ends (a landing that does not land reports
    // nothing): its host is read again too.
    const landing = [...this.rows.keys()].filter((id) => (this.deps.remote?.children(id) ?? []).some((r) => r.landing))
    // A read still out or waiting is this look already: a new ask each minute would outrun a slow host and no answer would ever be the last asked.
    const ids = [...new Set([...this.unreachable.keys(), ...landing])].filter((id) => {
      const line = this.hostReading.get(id)
      return !line?.out && !line?.waiting
    })
    for (const id of ids) {
      this.hostChecks.add(id)
      this.schedule(id)
    }
    return ids
  }

  /** Something changed for a master's batch: review it soon, once per burst. */
  schedule(masterId: string): void {
    if (this.disposed || this.dirty.has(masterId)) return
    this.dirty.add(masterId)
    void Promise.resolve().then(() => {
      this.dirty.delete(masterId)
      this.review(masterId).catch((err) => console.log(`[batch] ${masterId}: ${err instanceof Error ? err.message : String(err)}`))
    })
  }

  /** Blocked by an errored or stopped child (the master told once), or
   *  all done and armed: run the steps. Nothing otherwise. */
  async review(masterId: string): Promise<void> {
    if (this.disposed) return
    const master = this.deps.registry.get(masterId)
    if (!master || master.archived || !master.isMaster) return
    const row = this.row(masterId)
    let members = this.members(masterId)
    // The end runs once per cycle. What opens a new one: a landing (record,
    // hold, a far landing), a rules call (setRules), an adopted child, or a
    // child that was not in the batch when the end last ran. A child that
    // merely moves and goes idle again does not: it once re-ran the gate and
    // the release every ten minutes on a thread retrying a capped turn.
    // Decided before the far hosts are read: a child that arms the end is
    // one more reason to read them.
    if (row.ranChildren === null) {
      row.ranChildren = members.map((m) => m.id)
      this.save(row)
    } else if (!row.armed && members.some((m) => !row.ranChildren!.includes(m.id))) {
      row.armed = true
      this.save(row)
    }
    // The children on other hosts, as their hosts see them now, once the
    // local ones are done (their settles reach here on their own; this is
    // the check that nothing moved unseen), or when the host watch asks
    // (checkHosts). A host out of reach blocks. Every end is behind this
    // read: with a far child, what lets the end run below lets this run.
    const remote = members.filter((m) => m.remote)
    // Due until a read of the hosts begins: a review that reads none (the end holds the batch) leaves it due.
    const again = this.hostChecks.has(masterId)
    if (!remote.length) {
      this.hostChecks.delete(masterId)
      this.setUnreachable(row, [])
    } else if (this.deps.remote && !this.gating.has(masterId) && (again || (row.armed && members.filter((m) => m.local).every((m) => this.memberDone(m))))) {
      this.hostChecks.delete(masterId)
      const read = await this.readHosts(masterId)
      if (this.disposed) return
      // Another ask came while this read was out: that review decides, on a read begun after this one.
      if (!this.lastRead(masterId, read.n)) return
      this.setUnreachable(row, read.unreachable)
      members = this.members(masterId)
      // A far thread that joined while the hosts were read was not in the read: look again.
      if (members.some((m) => m.remote && !remote.some((r) => r.id === m.id))) return this.schedule(masterId)
    }
    // A host that does not answer holds the end whatever its thread last
    // said: one last seen done may have started again unseen (his message
    // there, a resume after a limit), and a release cut past it cannot be
    // taken back. The one still out is named first.
    const down = this.unreachable.get(masterId)
    const onDown = down ? members.filter((m) => m.remote && down.has(m.remote.environmentId)) : []
    const away = onDown.find((m) => !this.memberDone(m)) ?? onDown[0]
    // An idle child with a user turn but no completed one ended without
    // completing (interrupted, max turns): nobody would ever move it.
    const noTurn = (m: MemberLike): boolean =>
      !!m.local && (this.deps.registry.hasUserText?.(m.id) ?? false) && !(this.deps.registry.hasCompletedTurn?.(m.id) ?? true)
    const interrupted = (m: MemberLike): boolean => this.deps.registry.lastTurnStopped?.(m.id) ?? false
    const blocker = members.find((m) => blockOf(m, noTurn, interrupted))
    const blocked: BatchState['blocked'] = blocker
      ? { sessionId: blocker.id, why: blockOf(blocker, noTurn, interrupted)! }
      : away
        ? { sessionId: away.id, why: 'unreachable', environmentId: away.environmentId! }
        : null
    if (JSON.stringify(blocked) !== JSON.stringify(row.blocked)) {
      row.blocked = blocked
      this.save(row)
    }
    if (blocked) {
      const key = `${blocked.sessionId}:${blocked.why}`
      if (!this.toldBlocked.has(key) && !this.deps.registry.resumesItself?.(blocked.sessionId)) {
        this.toldBlocked.add(key)
        const who = blocker ?? away!
        const where = who.environmentId ? ` on ${this.deps.remote?.hostName?.(who.environmentId) ?? who.environmentId}` : ''
        this.tell(
          master,
          'blocked',
          blocked.why === 'unreachable'
            ? `${
                this.memberDone(who)
                  ? `The batch's end waits: batch thread "${who.title}" (${who.id})${where} was last seen done, but its host is out of reach (the link is down) and it may have started again unseen. The batch's steps run once the host answers and every thread is done.`
                  : `The batch cannot finish yet: batch thread "${who.title}" (${who.id})${where} is out of reach (the link to its host is down). It stays in the batch; the batch's steps run once the host is back and every thread is done.`
              } If that host is gone for good, take the thread out with ${ARCHIVE_THREADS_TOOL_NAME}: it leaves the batch here, and is archived on its host once that host answers.`
            : `The batch cannot finish: batch thread "${who.title}" (${who.id})${where} ${
                blocked.why === 'failed'
                  ? `failed: ${who.local?.failure?.summary ?? 'its last turn ended in an error'}`
                  : blocked.why === 'paused'
                    ? 'is paused: Resume it or remove it'
                    : blocked.why === 'no-turn'
                      ? 'ended its turn without completing: send it a message or remove it'
                      : blocked.why === 'interrupted'
                        ? 'was stopped: send it a message or remove it'
                        : blocked.why
              }. Fix it (a message, a new thread) or take it out of the batch (archive_threads); the batch's steps run once every thread is done.`,
          blocked.why === 'unreachable'
        )
      }
      return
    }
    if (members.length === 0 || !row.armed || this.gating.has(masterId)) {
      if (master.status === 'watching' && !this.open(masterId)) this.deps.registry.masterIdle?.(masterId)
      return
    }
    if (!this.allDone(members)) return
    await this.finish(master, row, members)
  }

  /** A branch held and not yet landed (the end's pass over the holds takes
   *  them all, so one found after it was made while the end ran), or one
   *  that landed while the end ran (`landedLate`: a landing that waited its
   *  turn behind the gate and its release, which are one turn at the queue,
   *  merges before the steps after them, or before the end's last word; one
   *  behind a gate no release directly follows merges before the next step).
   *  The end gives way
   *  to it: no step still to start runs, nothing is archived, the batch is
   *  not called done, and the cycle it armed lands it and runs the steps on
   *  the head that has it. True when the end defers. */
  private deferForLanding(row: StoredBatch): boolean {
    if (!row.landedLate && !row.held.some((id) => row.holds[id])) return false
    row.armed = true
    delete row.afterDeploy
    this.save(row)
    return true
  }

  /** The land step (what was held, in landing order), then the steps the
   *  rules name in order; a red one stops the rest. */
  private async finish(master: SessionMeta, row: StoredBatch, members: BatchMember[]): Promise<void> {
    // A Work master has no code checkout: nothing is held for it (its batch lands as they finish), nothing is fetched,
    // and its list is the land step alone, so the end closes that step and tells it.
    const work = sessionScopeOf(master) === 'work'
    const project = work ? { cwd: '', branch: null } : master.projectId ? this.deps.registry.getProject(master.projectId) : null
    if (!project) return
    row.armed = false
    row.ranChildren = members.map((m) => m.id)
    row.finishedAt = null
    // This end runs on every landing so far: only one after this moment makes it give way.
    delete row.landedLate
    this.gating.add(master.id)
    let handedOff = false
    try {
      const target = work ? null : (project.branch ?? (await this.branchOf(project.cwd)))
      // Closed since the end began (here and at each wait below): it stops where it stands and writes nothing more.
      if (this.disposed) return
      const land = this.landId(row)
      // land: merge what was held, in landing order; a branch held on
      // another host comes from origin, into the project checkout here.
      if (this.step(row, land).status !== 'running') this.begin(row, land, this.landDetail(row))
      // A branch another host pushed lands only by fast-forward (merged from origin as it was held), so those go
      // first, while the target is where they were checked; this host's own, which can rebase, follow.
      const toMerge = [...row.held.filter((id) => row.holds[id]?.host), ...row.held.filter((id) => !row.holds[id]?.host)]
      /** the held branches this pass did not land, each with why: they stay held, and the master is told every one */
      const out: { branch: string; why: string }[] = []
      /** the branch whose merge may have moved the target, where the pass stopped, and the branches after it, never tried */
      let stoppedAt: string | null = null
      const untried: string[] = []
      for (const [i, id] of toMerge.entries()) {
        let h = row.holds[id]
        if (!h) continue
        // Read at the merge, not from the list above: a far thread whose record left the batch since it held is no
        // longer the batch's to land, nor a local one that names another master now. A local thread only
        // archived (or deleted since) was told its work is recorded, and lands.
        const here = h.host ? null : this.deps.registry.get(id)
        if (h.host ? !this.members(master.id).some((m) => m.id === id) : !!here && here.masterId !== master.id) {
          this.leave(row, [id])
          continue
        }
        if (stoppedAt) {
          untried.push(h.branch)
          continue
        }
        this.progress(row, land, { done: i, total: toMerge.length, label: h.branch })
        let result: MergeResult & { rebased?: boolean }
        try {
          // A hold with no commit to its name (made before holds recorded one, or sent by a host that does not send
          // it) would merge whatever the branch has become: its thread lands it again, and that hold names the commit.
          if (!h.head) throw new Error(`it was held without the commit that was checked${h.host ? ` (${this.hostName(id)} runs an older Docket)` : ''}, so the branch as it stands now may hold work nobody checked; call merge_branch on its thread again`)
          // Every held branch was checked on the target as it stood at its hold, so once the first has merged the
          // next is no fast-forward: a branch of this host lands as a landing whose target moved does (rebased,
          // gated again, then merged). One another host pushed is merged from origin as it was held, or not at all.
          const thread = h.host ? null : this.deps.registry.get(id)
          // Rebased and checked again: the hold names that commit before it merges, so a pass cut short after the
          // merge (a restart, a push refused) lands that commit and no other at the next one.
          const checked = (head: string): void => {
            if (this.disposed || row.holds[id] !== h) return
            const { rebased: _was, ...rest } = h
            h = { ...rest, head }
            row.holds[id] = h
            this.save(row)
          }
          // Moved to a rebased commit before its step: kept on the hold, so a pass cut short there gates that commit next.
          const rebased = (head: string): void => {
            if (this.disposed || row.holds[id] !== h) return
            h = { ...h, rebased: head }
            row.holds[id] = h
            this.save(row)
          }
          const key = `${master.id}\0${id}`
          try {
            // A merge that moves the project branch takes its turn at the queue like any landing, so it cannot move the
            // checkout under another batch's gate or release (`landHeld` takes its own turn).
            // Until its turn comes the hold can still be withdrawn (his Stop, the thread taken out): read again then.
            const held = h
            // The line of the repo the merge moves: the project's for a far host's landing (taken from origin into the
            // project checkout), else the hold's own checkout's (an adopted child may land on another repo).
            const line = await lineOf(h.host ? project.cwd : held.cwd)
            const turn = <T>(fn: () => Promise<T>): Promise<T> =>
              this.queue.run(
                `land ${held.branch}`,
                () => {
                  if (row.holds[id] !== held) throw new HoldGone()
                  this.merging.add(key)
                  return fn()
                },
                undefined,
                undefined,
                this.closing.signal,
                undefined,
                { what: 'land', line }
              )
            if (!h.host && this.deps.landHeld && thread) this.merging.add(key)
            result = h.host
              ? await turn(() => this.mergeFromOrigin(project.cwd, held.branch, held.target, held.push, held.head, this.closing.signal))
              : this.deps.landHeld && thread
                ? await this.deps.landHeld(thread, { ...h, head: h.head }, { checked, rebased, signal: this.closing.signal })
                : await turn(() => this.merge(held.cwd, held.branch, held.target, held.push, held.head))
          } finally {
            this.merging.delete(key)
          }
        } catch (err) {
          // The host closing (this engine, or the landing's own close before it): no merge failed. The land step stays
          // running, so the next boot runs the end again, and a merge is safe to make twice.
          if (this.disposed || err instanceof ShuttingDown || err instanceof LeftQueue) return
          // Withdrawn while it waited its turn: no longer the batch's to land.
          if (err instanceof HoldGone) continue
          const why = err instanceof Error ? err.message : String(err)
          this.logLine(row, land, `✗ ${h.branch}: ${why}`)
          out.push({ branch: h.branch, why })
          // A merge that may have moved the target (merged here with the push refused, or a target nobody could
          // read back) ends the pass: the next branch would land on a target nobody is sure of. Any other branch
          // that does not land is left held and the pass goes on: the ones after it may still apply.
          if (err instanceof MergeRefusal && (err.merged || err.unknown)) stoppedAt = h.branch
          continue
        }
        if (this.disposed) return
        // A hold names the commit that was checked, and that commit (or its rebase, gated again) is what merged. A
        // branch that has moved past it holds work nobody reviewed or typechecked: it stays out, and the row and the log say so.
        const landedAt = result.rebased ? result.sha : h.head!
        const past = !h.host && (await this.revParse(h.cwd, h.branch).then((now) => now !== landedAt, () => false))
        // A merge made as the engine closed is not recorded: the next boot finds the land step open and merges it again, which moves nothing.
        if (this.disposed) return
        // Its thread called merge_branch again while this hold landed: the newer hold is another landing, kept for the next pass.
        const newer = row.holds[id] !== h ? row.holds[id] : null
        // This pass is the end for what it merges itself: only a landing or a hold from outside it arms another.
        this.record(row, id, h.branch, h.subjects, false)
        if (newer) {
          row.held.push(id)
          row.holds[id] = newer
          row.armed = true
        }
        const rebased = result.rebased ? ` (rebased onto ${h.target} first)` : ''
        if (!h.host) this.deps.registry.append(id, { type: 'notice', kind: 'batch', message: `Merged by the batch: ${h.branch} → ${h.target} at ${result.sha.slice(0, 10)}${result.pushed ? ', pushed' : ''}${rebased}${past ? `. ${h.branch} has commits after it: they were not checked and did not land` : ''}` })
        else this.logLine(row, land, `${h.branch} merged from origin at ${result.sha.slice(0, 10)}`)
        if (result.rebased) this.logLine(row, land, `${h.branch} was rebased onto ${h.target} and checked again before it merged, at ${result.sha.slice(0, 10)}`)
        if (past) this.logLine(row, land, `${h.branch}: only ${landedAt.slice(0, 10)}, the commit that was held, merged; later commits were not checked and did not land`)
        this.save(row)
      }
      if (out.length) {
        // What to do next, by what went wrong: a branch that did not apply is its thread's to fix; a merge whose push
        // was refused (or whose target could not be read) is fixed in the checkout, and the end is run again.
        const fixes = out.filter((o) => o.branch !== stoppedAt)
        const next = [
          fixes.length ? `Rebase ${fixes.length === 1 ? 'it' : 'each'} on ${fixes.length === 1 ? 'a child' : 'its thread'} and call merge_branch there again; the batch finishes once every thread is done.` : '',
          stoppedAt ? `The pass stopped at ${stoppedAt}: put that right in ${project.cwd} (the push, or the state of ${target ?? 'the project branch'}), then set the rules again with ${BATCH_RULES_TOOL_NAME} (the same steps will do) to run the batch's end again.${untried.length ? ` Not tried, still held: ${untried.join(', ')}.` : ''}` : ''
        ]
          .filter(Boolean)
          .join(' ')
        const what =
          out.length === 1
            ? `The batch's merge of ${out[0].branch} failed: ${out[0].why}.`
            : `The batch could not land ${out.length} held branches; they stay held.\n${out.map((o) => `- ${o.branch}: ${o.why}`).join('\n')}\n`
        return this.fail(master, row, land, `${what}${out.length === 1 ? ' ' : ''}${next}`)
      }
      // A child on another host landed through its own host's merge_branch,
      // which pushed: the checkout here takes the project branch's origin
      // head before the gate and the release run on it.
      if (target && row.landed.some((id) => isRemoteAgentId(id))) {
        const why = await this.syncOrigin(master, row, project.cwd, target)
        if (this.disposed) return
        if (why) return this.fail(master, row, land, `The batch could not bring ${project.cwd} up to origin/${target}: ${why}. Put that right, then call batch_rules to run the batch's end again.`)
      }
      if (this.disposed) return
      // A hold made while this pass ran (a thread that held its branch again as its earlier hold landed, or one
      // that held its first after the pass began) is not in yet: the land step stays open and no later step runs
      // (a gate, a release, the archive of its thread) until the pass it armed has landed it. The end's exit looks again.
      if (this.deferForLanding(row)) return
      row.leftOut = this.leftOut(row, members)
      this.progress(row, land, { done: row.landed.length, total: Math.max(this.landers(row, members).length, row.landed.length) })
      this.end(row, land, 'passed', this.landDetail(row, row.leftOut))
      this.save(row)
      // Nobody wrote these steps (they are the ones the row started with),
      // no thread of the batch lands a branch (a research thread, a plan
      // with no build, a chat) and nothing landed here or below (a landed
      // thread archived since still counts: the row keeps it): a chat
      // that pinned itself by starting a research thread must not gate or
      // release the project on its way out. Steps a master or the person
      // wrote run as written, and an implementation thread always counts,
      // landed or not (below).
      if (!row.stated && row.landed.length === 0 && row.held.length === 0 && this.landers(row, members).length === 0 && Object.keys(row.below).length === 0) {
        for (const spec of this.specs(row)) if (spec.kind !== 'land' && spec.when !== 'each-landing') this.end(row, spec.id, 'skipped', 'nothing landed')
        this.save(row)
        await this.thenPhase(master, row)
        return
      }
      const outcome = await this.runSteps(master, row, project, target, 0)
      if (outcome === 'handed-off') {
        handedOff = true
        return
      }
      // 'deferred': a branch was held while the steps ran; the end's exit below looks again, and that pass lands it.
      if (outcome === 'failed' || outcome === 'deferred') return
      await this.thenPhase(master, row)
    } finally {
      if (!handedOff) {
        this.gating.delete(master.id)
        // A landing that came while the end ran armed the batch and found the review shut: look again.
        if (row.armed) this.schedule(master.id)
      }
    }
  }

  /** The proofs that ran after a live release: a line in the step's log, and a red row a report to the master. */
  private proofsDone(master: SessionMeta, row: StoredBatch, stepId: string, phases: PhaseTracker, version: string): void {
    const notice = redProofsNotice(version, phases.proofs)
    if (notice) {
      this.logLine(row, stepId, `== ${notice}`)
      this.tell(master, 'done', notice)
    } else if (phases.failed.has('proofs')) {
      const text = `The proofs after v${version} are red; the step's log has the rows. The release stays live.`
      this.logLine(row, stepId, `== ${text}`)
      this.tell(master, 'done', text)
    } else if (phases.times.has('proofs')) this.logLine(row, stepId, `== the proofs after v${version} are green in ${formatDuration(phases.times.get('proofs')!)}`)
  }

  private fail(master: SessionMeta, row: StoredBatch, stepId: string, text: string): void {
    // A step that already failed with its own detail (a gate's failing step
    // and its first error line) keeps it; the long sentence is the master's.
    const step = this.step(row, stepId)
    if (step.status === 'failed' && step.detail) step.at = this.now()
    else this.end(row, stepId, 'failed', text.split('\n')[0].slice(0, 160))
    this.save(row)
    this.tell(master, 'failed', text)
  }

  /** The steps from index `from` of the list, the land step and the
   *  each-landing ones passed over: each by its kind. 'handed-off' when
   *  the deploy fired (the process may not survive it; `followDeploy`
   *  continues after it). */
  private async runSteps(
    master: SessionMeta,
    row: StoredBatch,
    project: { cwd: string; branch: string | null },
    target: string | null,
    from: number
  ): Promise<StepsOutcome> {
    // The gate keeps its turn at the queue for the release after it; however the steps end, the line is let go.
    const turn: { kept: Kept | null } = { kept: null }
    try {
      return await this.stepsFrom(master, row, project, target, from, turn)
    } finally {
      turn.kept?.release()
    }
  }

  private async stepsFrom(
    master: SessionMeta,
    row: StoredBatch,
    project: { cwd: string; branch: string | null },
    target: string | null,
    from: number,
    turn: { kept: Kept | null }
  ): Promise<StepsOutcome> {
    const specs = this.specs(row)
    const skip = (id: string, why: string): void => {
      this.end(row, id, 'skipped', why)
      this.save(row)
    }
    /** the head this pass's gate ran on: the release tags it, or nothing */
    let judged: string | undefined
    /** where this pass's gate stands in the list, and the rounds it went again because the branch moved under its release */
    let gateAt = -1
    let rounds = 0
    // The steps run on the project checkout at the project branch's head,
    // which does not depend on how the branches got there: a child that
    // fast-forwarded the branch itself never called merge_branch, and
    // "nothing landed" is a detail on the land step, never a reason to
    // skip the rest.
    for (let i = from; i < specs.length; i++) {
      // Closed between two steps: the next one does not start.
      if (this.disposed) return 'failed'
      const spec = specs[i]
      if (spec.kind === 'land' || spec.when === 'each-landing') continue
      // A branch held since the land step closed is not in what this step would run on. A step already running
      // when the hold came runs to its end; the next one does not start.
      if (this.deferForLanding(row)) return 'deferred'
      switch (spec.kind) {
        case 'gate': {
          if (!target || (await this.branchOf(project.cwd)) !== target) {
            this.begin(row, spec.id, '')
            this.fail(master, row, spec.id, `The project checkout at ${project.cwd} is not on ${target ?? 'the project branch'}; check it out there, then call batch_rules to run the batch's end again.`)
            return 'failed'
          }
          // A release right after it rides the gate's turn: no landing goes in between, so the commit judged is the commit tagged.
          turn.kept?.release()
          const next = specs.slice(i + 1).find((s) => s.kind !== 'land' && s.when !== 'each-landing')
          turn.kept = next?.kind === 'release' ? new Kept() : null
          gateAt = i
          const gate = await this.runStep(master, row, spec, { cwd: project.cwd, branch: target, defer: true, head: true, ...(turn.kept ? { keep: turn.kept } : {}) })
          if (gate.deferred) return 'deferred'
          // The branch gained a commit while the gate ran, from outside the queue: the gate goes again on it.
          if (gate.advanced && rounds < MOVED_ROUNDS) {
            rounds++
            i--
            continue
          }
          if (gate.off) {
            this.fail(master, row, spec.id, `The batch's gate ${gate.ms ? 'is no pass' : 'did not run'}: ${gate.off}. Put it back on ${target}, then call batch_rules to run the batch's end again.`)
            return 'failed'
          }
          judged = gate.head
          if (!gate.ok) {
            this.fail(master, row, spec.id, `The batch's gate FAILED at ${failedAt(gate.log)} in ${fmtMs(gate.ms)}${gate.waited}; nothing was tagged.\n\n${logTail(gate.log, GATE_TEXT_TAIL)}\n\nFix it on a child branch and land it; the gate runs again once every thread is done.`)
            return 'failed'
          }
          break
        }
        case 'release': {
          const notes = this.notes(master, row)
          // The release tags the head this pass's gate judged, or nothing.
          const release = await this.runStep(master, row, spec, {
            cwd: project.cwd,
            branch: target!,
            notes,
            defer: true,
            ...(judged !== undefined ? { expect: judged } : {}),
            ...(turn.kept ? { follow: turn.kept } : {})
          })
          if (release.deferred) return 'deferred'
          // Moved though no landing could go in between: something outside the queue did it. The gate goes again on
          // the new head by itself, then the master hears.
          // Only when the release directly follows its gate: a step written between them is not run a second time.
          if (release.moved !== undefined && !release.off && gateAt === i - 1 && rounds < MOVED_ROUNDS) {
            rounds++
            i = gateAt - 1
            continue
          }
          if (release.off || release.moved !== undefined) {
            const why = release.off ?? `${target} moved after the gate ${rounds ? `${rounds + 1} times running ` : ''}(${release.moved ? `now ${release.moved.slice(0, 10)}` : 'its head could not be read'}): a commit the gate did not judge`
            this.fail(master, row, spec.id, `The batch's release tagged nothing: ${why}. Set the rules again with ${BATCH_RULES_TOOL_NAME} (the same steps will do) to run the batch's end again.`)
            return 'failed'
          }
          if (!release.ok) {
            this.fail(master, row, spec.id, `The batch's release FAILED: ${lastLine(release.log)}\n\n${logTail(release.log, GATE_TEXT_TAIL)}`)
            return 'failed'
          }
          // Nothing new since the last tag: the step is skipped, and a
          // publish or deploy after it takes the existing v1.0.N.
          const out = releaseOutcome(release.log)
          row.version = out ? versionOf(out.tag) : null
          if (release.tip) row.released = release.tip
          else delete row.released
          this.save(row)
          break
        }
        case 'publish': {
          if (!row.version) {
            skip(spec.id, 'needs a release')
            break
          }
          if (!this.deps.publish) {
            this.begin(row, spec.id, '')
            this.fail(master, row, spec.id, 'The batch asked for a publish, but this host has no peer link to a Mac.')
            return 'failed'
          }
          let mac: string
          try {
            mac = this.deps.publish.resolveMac(master.id)
          } catch (err) {
            this.begin(row, spec.id, '')
            this.fail(master, row, spec.id, `The batch's publish cannot run: ${err instanceof Error ? err.message : String(err)}`)
            return 'failed'
          }
          const now = await this.revParse(project.cwd, target!)
          if (this.disposed) return 'failed'
          // Held while the head was read: the publish would ship a commit that lacks the branch.
          if (this.deferForLanding(row)) return 'deferred'
          // A landing that waited behind the release has moved the branch since: the gate did not judge that head.
          // The gate and the release go again on it (the same rounds as a moved head), and the publish ships what
          // they pass; with no round left, the publish names the release's own commit, which the Mac checks.
          if (row.released && now !== row.released && gateAt >= 0 && specs[gateAt + 1]?.kind === 'release' && rounds < MOVED_ROUNDS) {
            rounds++
            i = gateAt - 1
            continue
          }
          const sha = row.released ?? now
          this.begin(row, spec.id, `v${row.version} on ${mac === 'this Mac' ? 'this Mac' : 'the Mac'}`)
          const phases = new PhaseTracker(PUBLISH_PHASES)
          this.progress(row, spec.id, { done: 0, total: PUBLISH_PHASES.length, label: 'pulling' })
          this.save(row)
          // The step passes when the feed serves the release (the total line);
          // the proofs that follow it report on their own, and never fail it.
          let live!: () => void
          const isLive = new Promise<'live'>((resolve) => (live = () => resolve('live')))
          const run = this.deps.publish.start(master.id, { sha, branch: target!, version: row.version, notes: this.notes(master, row) }, (line) => {
            this.logLine(row, spec.id, line)
            if (!phases.feed(line) || this.step(row, spec.id).status !== 'running') return
            this.progress(row, spec.id, phases.progress())
            if (phases.live) live()
          })
          this.publishing.set(master.id, run)
          const settled = (): void => void (this.publishing.get(master.id) === run && this.publishing.delete(master.id))
          let outcome: PublishRun | 'live'
          try {
            outcome = await Promise.race([run.done, isLive])
          } catch (err) {
            settled()
            this.fail(master, row, spec.id, `The Mac's publish (${mac}) failed: ${err instanceof Error ? err.message : String(err)}`)
            return 'failed'
          }
          if (this.disposed) return 'failed'
          if (outcome === 'live') {
            const published = phases.version ?? row.version
            void run.done.then(
              () => this.proofsDone(master, row, spec.id, phases, published),
              (err) => this.logLine(row, spec.id, `== the proofs after v${published} did not report: ${err instanceof Error ? err.message : String(err)}`)
            ).finally(() => {
              settled()
              this.save(row)
            })
          } else settled()
          if (outcome !== 'live' && !outcome.ok) {
            this.fail(master, row, spec.id, `The Mac's publish of v${row.version} FAILED (exit ${outcome.exit ?? '?'}): ${outcome.text}`)
            return 'failed'
          }
          const version = (outcome === 'live' ? phases.version : outcome.version) ?? row.version
          const took = formatDuration(this.now() - (this.step(row, spec.id).startedAt ?? this.now()))
          this.logLine(row, spec.id, `== v${version} published in ${took}${phases.summary() ? ` (${phases.summary()})` : ''}`)
          this.progress(row, spec.id, { done: PUBLISH_PHASES.length, total: PUBLISH_PHASES.length })
          this.end(row, spec.id, 'passed', `v${version} published in ${took}`)
          this.save(row)
          this.deps.announce?.(version)
          break
        }
        case 'deploy': {
          if (!specs.slice(0, i).some((s) => s.kind === 'release')) {
            skip(spec.id, 'needs a release')
            break
          }
          if (!this.deps.deploy) {
            this.begin(row, spec.id, '')
            this.fail(master, row, spec.id, 'The batch asked for a box deploy, but this host has no deploy trigger (docs/box.md "Deploy from the app").')
            return 'failed'
          }
          const publish = this.byKind(row, 'publish')
          const ref = publish && this.step(row, publish.id).status === 'passed' && row.version ? `v${row.version}` : target!
          row.deployRef = ref
          // Its own id, kept with the ref before the trigger fires: the follower closes on this deploy's end and no other's.
          const id = randomUUID()
          row.deployId = id
          this.begin(row, spec.id, `${ref} requested`)
          this.logLine(row, spec.id, `== deploy ${ref} requested`)
          // Persisted before the trigger fires: the deploy restarts this process.
          this.save(row)
          this.flush()
          try {
            await this.deps.deploy.deploy(ref, id)
          } catch (err) {
            row.deployRef = null
            row.deployId = null
            this.fail(master, row, spec.id, `The box deploy was refused: ${err instanceof Error ? err.message : String(err)}`)
            return 'failed'
          }
          void this.followDeploy(row, spec)
          return 'handed-off'
        }
        case 'shell': {
          const ok = await this.runShell(master, row, spec, project.cwd, true)
          if (ok === 'deferred') return 'deferred'
          if (!ok) {
            const step = this.step(row, spec.id)
            this.save(row)
            this.tell(master, 'failed', `The batch's step "${spec.name}" FAILED: ${step.detail}\n\n${logTail(step.log.join('\n'), GATE_TEXT_TAIL)}\n\nFix it (land the fix, or call batch_rules once it is fixed outside the batch) to run the end of the batch again.`)
            return 'failed'
          }
          break
        }
      }
    }
    return 'done'
  }

  /** Follow the deploy trigger's log and exit into the step, then the
   *  steps after it and `then`. Holds the gating until it closes. */
  private async followDeploy(row: StoredBatch, spec: BatchStepSpec): Promise<void> {
    const deploy = this.deps.deploy
    const master = this.disposed ? null : this.deps.registry.get(row.masterId)
    if (!deploy || !master) {
      this.gating.delete(row.masterId)
      return
    }
    this.following.get(row.masterId)?.()
    let partial = ''
    const feed = (text: string): void => {
      partial += text
      const parts = partial.split('\n')
      partial = parts.pop() ?? ''
      for (const line of parts) {
        if (!line.trim()) continue
        this.logLine(row, spec.id, line)
        this.progress(row, spec.id, deployProgress(this.step(row, spec.id).log))
      }
    }
    let closed = false
    const close = (status: DeployStatus): void => {
      // The log's snapshot and the status read can both see the exit: close once. A closed engine closes nothing: the next boot follows the deploy.
      if (closed || this.disposed) return
      closed = true
      this.following.get(row.masterId)?.()
      this.following.delete(row.masterId)
      const ours = row.deployRef ?? ''
      const ref = status.target ?? ours
      row.deployRef = null
      if (!sameDeploy(row.deployId, status)) {
        // The box speaks of another deploy: ours ended where this host could not see it (a second ran since), or
        // never reached the trigger (a restart between the row's write and the request). Its outcome is not known.
        row.deployId = null
        this.end(row, spec.id, 'failed', 'its outcome is not known here')
        this.save(row)
        this.tell(
          master,
          'failed',
          `The box deploy of ${ours} cannot be followed: the box reports another deploy since (${status.target ?? 'none'}, ${status.phase === 'done' ? `ended${status.exit === null ? '' : ` with exit ${status.exit}`}` : status.phase}), so whether ours ran and how it ended is not known here. Check the box (host.deployStatus), then call ${BATCH_RULES_TOOL_NAME} to run the batch's end again.`
        )
        this.gating.delete(row.masterId)
        this.schedule(row.masterId)
        return
      }
      row.deployId = null
      if (status.exit === 0) {
        const step = this.step(row, spec.id)
        const took = formatDuration(this.now() - (step.startedAt ?? this.now()))
        this.logLine(row, spec.id, `== ${ref} deployed in ${took}`)
        this.progress(row, spec.id, { done: deployProgress(step.log).total, total: deployProgress(step.log).total })
        this.end(row, spec.id, 'passed', `${ref} deployed in ${took}`.trim())
        // Owed with the pass, in the same write: a restart before the steps after it are done runs them at boot.
        row.afterDeploy = spec.id
        this.save(row)
        if (/^v\d+\.\d+\.\d+$/.test(ref)) this.deps.announce?.(ref.slice(1))
        void this.stepsAfterDeploy(row, spec)
      } else {
        this.end(row, spec.id, 'failed', status.exit === null ? 'the deploy did not run' : `exit ${status.exit}`)
        this.save(row)
        this.tell(master, 'failed', `The box deploy of ${ref} FAILED${status.exit === null ? '' : ` (exit ${status.exit})`}: ${status.last ?? lastLine(this.step(row, spec.id).log.join('\n'))}`)
        this.gating.delete(row.masterId)
        // A landing (or a hold) that came while the deploy ran armed the batch: its cycle starts now, not at some later nudge.
        this.schedule(row.masterId)
      }
    }
    /** A status settles the step once it is that deploy's end, or names another deploy (a pending or running one
     *  that is not ours means ours is over). */
    const heard = (status: DeployStatus): void => {
      if (status.phase === 'done') close(status)
      else if (status.phase === 'idle') close({ ...status, exit: null })
      else if (!sameDeploy(row.deployId, status)) close(status)
    }
    const off = deploy.subscribe(DEPLOY_LOG_CONNECTION, (push) => {
      if (push.append) feed(push.append)
      heard(push.status as DeployStatus)
    })
    this.following.set(row.masterId, off)
    let now: DeployStatus
    try {
      now = await deploy.status()
    } catch (err) {
      // The box is out of reach right now (its deploy restarts it): the pushes close the step when it is back.
      this.logLine(row, spec.id, `== waiting for the box: ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    heard(now)
  }

  /** The steps after a deploy that passed, then `then`; the gating the deploy held is let go at the end, and the
   *  batch looked at again: a landing while they ran (or the deploy did) armed a cycle that starts now. `resumed`:
   *  at boot, a step that ended after the deploy did is not run again. */
  private async stepsAfterDeploy(row: StoredBatch, spec: BatchStepSpec, resumed = false): Promise<void> {
    try {
      const master = this.disposed ? null : this.deps.registry.get(row.masterId)
      const project = master?.projectId ? this.deps.registry.getProject(master.projectId) : null
      if (!master || !project) {
        if (!this.disposed && row.afterDeploy) {
          delete row.afterDeploy
          this.save(row)
        }
        return
      }
      const target = project.branch ?? (await this.branchOf(project.cwd))
      const specs = this.specs(row)
      let from = specs.findIndex((s) => s.id === spec.id) + 1
      const deployed = this.step(row, spec.id).endedAt ?? 0
      while (resumed && from < specs.length && ['passed', 'skipped'].includes(this.step(row, specs[from].id).status) && (this.step(row, specs[from].id).endedAt ?? 0) >= deployed) from++
      const outcome = await this.runSteps(master, row, project, target, from)
      if (outcome === 'done') await this.thenPhase(master, row)
    } finally {
      this.gating.delete(row.masterId)
      this.schedule(row.masterId)
    }
  }

  /** `then`: the done row and the wake, the children archived when asked. */
  /** Waits while a thread of the batch has a landing out on this host; false when the engine closed meanwhile. */
  private async landingsEnd(row: StoredBatch): Promise<boolean> {
    while (batchChildren(this.deps.registry, row.masterId).some((s) => this.deps.landing?.(s.id))) {
      await new Promise((r) => setTimeout(r, FLIGHT_POLL_MS))
      if (this.disposed) return false
    }
    return !this.disposed
  }

  private async thenPhase(master: SessionMeta, row: StoredBatch): Promise<void> {
    if (this.disposed) return
    // A thread of the batch whose landing is still out (it waited its turn behind the gate and the release): the
    // batch is not done until that landing has ended; one that landed arms the next cycle (below).
    if (!(await this.landingsEnd(row))) return
    // A branch held while the last step ran: the batch is not done, and its thread is not archived with its hold out.
    if (this.deferForLanding(row)) return
    const outcome = (s: BatchStep): string | null => {
      if (s.status === 'skipped' && s.kind === 'release') return s.detail
      if (s.status !== 'passed') return null
      // Each step with its time: the detail already says it for publish, deploy and a shell step.
      const took = s.startedAt !== undefined && s.endedAt !== undefined && !/ in \d/.test(s.detail) ? ` in ${formatDuration(s.endedAt - s.startedAt)}` : ''
      const text = `${s.detail}${took}`
      return s.kind === 'gate' ? `gate ${text}` : s.kind === 'shell' ? `${s.name} ${text}` : text
    }
    const line = [...new Set([this.landDetail(row, row.leftOut), ...row.steps.filter((s) => s.kind !== 'land').map(outcome)].filter(Boolean))].join(', ')
    // The archive comes before the batch is called done: each one is a wait in which a thread can hold a branch
    // again, and from the last of them to the report below nothing waits.
    /** what this end archived, as the report counts it */
    let archived = 0
    if (row.rules.then === 'archive-children') {
      for (const id of batchChildren(this.deps.registry, row.masterId).map((s) => s.id)) {
        if (this.disposed || this.deferForLanding(row)) return
        // Read again at its turn: one that started again while an earlier one was archived is no longer done.
        const s = this.deps.registry.get(id)
        if (!s || s.archived || s.masterId !== row.masterId || !this.archivable(this.asMember(s)) || !this.deps.registry.setArchived) continue
        await this.deps.registry.setArchived(s.id, true)
        archived++
      }
      if (this.disposed || this.deferForLanding(row)) return
      if (this.deps.remote && this.members(row.masterId).some((m) => m.remote)) {
        // The far hosts read now: the end can take half an hour, and no far thread says when it starts again. Each
        // one the read finds done is archived alone, and only if it is still at rest when its host takes the call.
        const { unreachable } = await this.readHosts(row.masterId)
        for (const m of this.members(row.masterId)) {
          if (this.disposed || this.deferForLanding(row)) return
          if (!m.remote || unreachable.includes(m.remote.environmentId) || !this.archivable(m)) continue
          const r = await this.deps.remote.act(row.masterId, 'archive', [m.id], { atRest: true })
          archived += r.succeeded.length
        }
        if (this.disposed || this.deferForLanding(row)) return
      }
    }
    // A landing that began while the done threads were archived: the batch is still not done.
    if (!(await this.landingsEnd(row)) || this.deferForLanding(row)) return
    row.finishedAt = this.now()
    delete row.afterDeploy
    this.save(row)
    this.timesMoved(row.masterId)
    this.deps.registry.append(master.id, { type: 'notice', kind: 'batch', message: `Batch done: ${line}` })
    this.tell(
      master,
      'done',
      `The batch is done: ${line}.${row.rules.then === 'archive-children' ? ` ${archived === 1 ? 'The one done thread is' : `The ${archived} done threads are`} archived.` : ''} Tell the person what landed and what is left, then end your turn.`
    )
  }

  /** A wake for the master: the batch's news as an agent report (sessions.ts delivers it idle or at the next settle).
   *  An outcome marks the master unread; a `quiet` one (a host out of reach, a stall) only wakes it. */
  private tell(master: SessionMeta, status: 'done' | 'failed' | 'blocked', text: string, quiet = false): void {
    if (this.disposed) return
    if (!quiet) this.deps.registry.markUnread?.([master.id])
    this.deps.registry.deliverAgentReport?.(master.id, {
      agentId: master.id,
      title: 'Batch',
      status,
      text: `<batch-report>\n${text}\n</batch-report>`
    })
  }

  // ── the tools ────────────────────────────────────────────────────────

  /** Who may call: a master thread of a project. Null when the caller is. */
  private refusal(master: SessionMeta, tool: string): string | null {
    if (!master.isMaster || master.parentId) return `refused: ${tool} is for a master thread; this thread is not pinned as one`
    // A batch that came from a job never runs the gate or the release on a thread's word, with notes the thread wrote: the steps run at the end, as he listed them.
    if (fencedSession(master) && tool === BATCH_GATE_TOOL_NAME) return `refused: ${tool} is not offered to a master whose batch came from a job; the batch's steps run when its threads are done`
    // A Work master's batch runs in no checkout of its own (jobMaster): it needs no project.
    if (sessionScopeOf(master) === 'work') return null
    const project = master.projectId ? this.deps.registry.getProject(master.projectId) : null
    if (!project) return 'refused: this thread has no project'
    return null
  }

  /** The items still open: none past its expiry. */
  private openNeeds(row: StoredBatch, now = this.now()): NeedsYou[] {
    return row.needs.filter((n) => n.expiresAt === undefined || n.expiresAt > now).map((n) => ({ ...n }))
  }

  /** `needs_you`: raise a thing only he can do (five open at most), clear one, or list them. Never throws. */
  needsYouTool(master: SessionMeta, args: { title?: string; detail?: string; expiresInMinutes?: number; clear?: string } = {}): string {
    if (!master.isMaster || master.parentId) return `refused: ${NEEDS_YOU_TOOL_NAME} is for a master thread; this thread is not pinned as one`
    const row = this.row(master.id)
    const now = this.now()
    const open = this.openNeeds(row, now)
    if (args.clear) {
      if (!open.some((n) => n.id === args.clear)) return `no open item ${args.clear}`
      row.needs = open.filter((n) => n.id !== args.clear)
      this.save(row)
      return `cleared ${args.clear}`
    }
    const title = args.title?.replace(/\s+/g, ' ').trim()
    if (!title) return open.length ? open.map((n) => `${n.id}: ${n.title}`).join('\n') : 'nothing open'
    const detail = args.detail?.replace(/\s+/g, ' ').trim()
    if (title.length > NEEDS_TITLE_MAX) return `refused: the title is ${title.length} characters; at most ${NEEDS_TITLE_MAX}, starting with what he must do`
    if (detail && detail.length > NEEDS_DETAIL_MAX) return `refused: the detail is ${detail.length} characters; at most ${NEEDS_DETAIL_MAX}`
    if (open.length >= NEEDS_YOU_OPEN_MAX) return `refused: ${NEEDS_YOU_OPEN_MAX} items are open; clear one first`
    let id = `n${now.toString(36)}`
    while (row.needs.some((n) => n.id === id)) id = `${id}x`
    const minutes = args.expiresInMinutes
    const item: NeedsYou = {
      id,
      title,
      ...(detail ? { detail } : {}),
      at: now,
      ...(minutes && minutes > 0 ? { expiresAt: now + Math.round(minutes * 60_000) } : {})
    }
    row.needs = [...open, item]
    this.save(row)
    this.deps.needsYou?.(master.id, item)
    return `raised ${id}: it shows under Needs you on your board, with a notice to his phone unless he has this thread open. Clear it with ${NEEDS_YOU_TOOL_NAME} {"clear": "${id}"} once it is done.`
  }

  /** `batch.clearNeed`: he clears an item himself (the board's Dismiss). An id that is not open changes nothing. */
  clearNeed(masterId: string, id: string): BatchState {
    const row = this.row(masterId)
    const open = this.openNeeds(row)
    if (open.some((n) => n.id === id)) {
      row.needs = open.filter((n) => n.id !== id)
      this.save(row)
    }
    return this.get(masterId)
  }

  /**
   * `batch_rules`: with no field, the rules as they stand; else set and
   * answer. The step fields are the batch's own row; `standing` (recipe,
   * review, tests, ask, lines) is the master's standing rules
   * (masterRules.ts), which every thread of the batch obeys. Nothing is
   * set unless every field passes. Never throws.
   */
  rulesTool(master: SessionMeta, args: Partial<BatchRules> & { standing?: StandingPatch } = {}): string {
    const refused = this.refusal(master, BATCH_RULES_TOOL_NAME)
    if (refused) return refused
    const { standing = {}, ...patch } = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== null)) as Partial<BatchRules> & { standing?: StandingPatch }
    const registry = this.deps.registry
    const standingNow = (): string => {
      const rules = registry.masterRules?.effectiveOf(master.id)
      return rules ? `${standingLine(rules)}${rules.lines.length ? ` (${rules.lines.map((l) => `"${l}"`).join('; ')})` : ''}` : ''
    }
    if (Object.keys(patch).length === 0 && !hasStandingPatch(standing)) {
      const rules = this.rules(master.id)
      const kept = standingNow()
      return `Rules: ${rulesLine(rules)}${rules.summary ? ` — "${rules.summary}"` : ''}.${kept ? ` Standing rules: ${kept}.` : ''}`
    }
    const issues = (error: { issues: { path: PropertyKey[]; message: string }[] }): string => `refused: ${error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
    const parsed = BatchRulesSchema.partial().safeParse(patch)
    if (!parsed.success) return issues(parsed.error)
    const kept = StandingPatchSchema.safeParse(standing)
    if (!kept.success) return issues({ issues: kept.error.issues.map((i) => ({ ...i, path: ['standing', ...i.path] })) })
    if (hasStandingPatch(kept.data)) {
      if (!registry.patchStanding) return 'refused: standing rules are not available here'
      for (const role of RULE_ROLES) {
        const pick = kept.data.recipe?.[role]
        const why = pick ? this.deps.checkPick?.(pick) : null
        if (why) return `refused: standing.recipe.${role}: ${why}`
      }
    }
    const said: string[] = []
    if (Object.keys(patch).length) {
      let state: BatchState
      try {
        state = this.setRules(master.id, parsed.data, 'thread')
      } catch (err) {
        return `refused: ${err instanceof Error ? err.message : String(err)}`
      }
      const n = state.pending.length + state.landed.length
      said.push(`Rules set: ${rulesLine(state.rules)}${state.rules.summary ? ` — "${state.rules.summary}"` : ''}. The app runs the steps when every thread of the batch is done${n ? ` (${n} now)` : ''}.`)
    }
    if (hasStandingPatch(kept.data)) {
      registry.patchStanding!(master.id, kept.data)
      const started = this.members(master.id).length
      said.push(
        `Standing rules set: ${standingNow()}. Every new thread of the batch reads them in its first message${started ? `; the ${started} already in it hear what changed at their next turn` : ''}. app_start_thread fills a call that names no model from the recipe. Do not copy them into a brief.`
      )
    }
    return `${said.join(' ')} State them to the person.`
  }

  /** The `batch_gate` tool: the gate and release steps now, with children
   *  still out left out. It answers at once with where the run stands and
   *  the outcome comes later as a <batch-report> (`gateRun`), so the
   *  master's turn never holds through the queue, the gate and the release.
   *  A call while the batch's steps run answers their state and starts
   *  nothing. Never throws. */
  async gate(master: SessionMeta, args: { notes?: string; release?: boolean } = {}): Promise<string> {
    if (this.disposed) return `refused: ${CLOSED}`
    const refused = this.refusal(master, BATCH_GATE_TOOL_NAME)
    if (refused) return refused
    const project = this.deps.registry.getProject(master.projectId!)!
    const row = this.row(master.id)
    if (this.gating.has(master.id)) {
      return this.gateCalls.has(master.id)
        ? `Already running, nothing new started: ${this.runWords(row, ['gate', 'release'])}. The <batch-report> comes when it ends; end your turn.`
        : `The batch's own steps are running, nothing new started: ${this.runWords(row)}.`
    }
    // A landing from below counts once it is in this checkout: one pushed on another host reaches it at that batch's own end.
    if (row.landed.length === 0 && !Object.keys(row.below).some((id) => !isRemoteAgentId(id))) return `refused: nothing has landed yet; children land through merge_branch first`
    const gateSpec = this.byKind(row, 'gate')
    if (!gateSpec) return `refused: the batch's steps name no gate; add one with ${BATCH_RULES_TOOL_NAME}`
    const releaseSpec = this.byKind(row, 'release')
    this.gating.add(master.id)
    let target: string | null
    try {
      target = project.branch ?? (await this.branchOf(project.cwd))
      const onBranch = await this.branchOf(project.cwd)
      // Closed while the checkout was read: no run starts, and no report is promised.
      if (this.disposed) {
        this.gating.delete(master.id)
        return `refused: ${CLOSED}`
      }
      if (!target || onBranch !== target) {
        this.gating.delete(master.id)
        this.schedule(master.id)
        return `refused: the project checkout at ${project.cwd} is on ${onBranch ?? 'a detached HEAD'}, not ${target ?? 'the project branch'}`
      }
    } catch (err) {
      this.gating.delete(master.id)
      this.schedule(master.id)
      return `refused: ${err instanceof Error ? err.message : String(err)}`
    }
    this.gateCalls.add(master.id)
    row.gateCall = true
    this.save(row)
    // Runs on to its first wait (the queue's place is set by then); its end is a report.
    void this.gateRun(master, row, gateSpec, releaseSpec, { cwd: project.cwd, branch: target }, args)
    const release = releaseSpec && args.release !== false ? ', then the release' : ''
    return `Started: ${this.runWords(row, ['gate'])}${release}. You are told how it ends by a <batch-report>; end your turn now, do not wait or poll.`
  }

  /** Where the batch's running step stands, in words: its name and detail,
   *  who it queues behind, and how long it has run or waited. */
  private runWords(row: StoredBatch, kinds?: BatchStepSpec['kind'][]): string {
    const step = row.steps.find((s) => s.status === 'running' && s.kind !== 'land' && (!kinds || kinds.includes(s.kind)))
    if (!step) return 'starting'
    const wait = this.waits.get(row.masterId)
    // Queued with nothing ahead: the queue starts it on the next tick.
    const detail = step.detail === 'queued' && !wait ? 'starting' : step.detail
    const behind = wait ? ` behind ${wait.ahead.join(', ')}` : ''
    const ran = step.startedAt !== undefined ? this.now() - step.startedAt : 0
    return `${step.name} ${detail}${behind}${ran >= 1000 ? `, ${fmtMs(ran)} so far` : ''}`
  }

  /**
   * The project checkout takes origin's head of the target, for what threads on other hosts landed there, in one turn
   * of the gate queue (no landing here moves the target meanwhile) and bound to the target's own ref, the engine's
   * close read at the move. Then the target must hold every commit those hosts named: one landed on its host and never
   * pushed (merge_branch with push: false there) is not on origin, and the steps would run without it. Null when
   * done, else why, in the land step's log too.
   */
  private async syncOrigin(master: SessionMeta, row: StoredBatch, cwd: string, target: string): Promise<string | null> {
    const land = this.landId(row)
    // The project's repo's line: the sync moves the target there, as a landing would.
    const line = await lineOf(cwd)
    const why = await this.queue
      .run(
        `origin ${master.title}`,
        async (): Promise<string | null> => {
          if (this.disposed) return CLOSED
          try {
            const r = await this.fetchFastForward(cwd, target, this.closing.signal)
            if (this.disposed) return CLOSED
            this.logLine(row, land, `fetched origin: ${target} at ${r.sha.slice(0, 10)}${r.merged ? '' : ' (already there)'}`)
          } catch (err) {
            return err instanceof Error ? err.message : String(err)
          }
          const far = (row.farCommits ?? []).filter((c) => row.landed.includes(c.id))
          const lacking = far.length ? await this.missingFrom(cwd, `refs/heads/${target}`, far.map((c) => c.sha)) : []
          if (!lacking.length) return null
          const named = far.filter((c) => lacking.includes(c.sha)).map((c) => `${c.branch} landed on ${this.hostName(c.id)} as ${c.sha.slice(0, 10)}`)
          return `${named.join('; ')}, and ${target} here does not hold it after taking origin's: it landed on its host only. Push ${target} there`
        },
        undefined,
        undefined,
        undefined,
        `${master.id}/origin`,
        { line }
      )
      .catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
    if (why && !this.disposed) {
      this.logLine(row, land, `✗ origin: ${why}`)
      this.save(row)
    }
    return why
  }

  /** batch_gate's run: the gate, then the release unless asked not to; its
   *  outcome told to the master as a <batch-report>, after the gating is
   *  released so the wake sees the batch as it now stands. */
  private async gateRun(
    master: SessionMeta,
    row: StoredBatch,
    gateSpec: BatchStepSpec,
    releaseSpec: BatchStepSpec | null,
    at: { cwd: string; branch: string },
    args: { notes?: string; release?: boolean }
  ): Promise<void> {
    let out: { ok: boolean; text: string }
    try {
      out = await this.gateSteps(master, row, gateSpec, releaseSpec, at, args)
    } catch (err) {
      out = { ok: false, text: `the run broke: ${err instanceof Error ? err.message : String(err)}` }
    } finally {
      this.gating.delete(master.id)
      this.gateCalls.delete(master.id)
      this.waits.delete(master.id)
      // A child that settled while the gate held the batch: the end runs now if it is due.
      this.schedule(master.id)
    }
    // The engine closed while the run was out: nothing is read or told. The step is still running in the store,
    // and the next boot tells the master it was lost (resumeAfterBoot).
    if (this.disposed) return
    // Cleared with the report, in one synchronous stretch: a restart lands before both or after both.
    delete row.gateCall
    this.save(row)
    const live = this.deps.registry.get(master.id)
    if (live && !live.archived) this.tell(live, out.ok ? 'done' : 'failed', `${BATCH_GATE_TOOL_NAME}: ${out.text}`)
  }

  private async gateSteps(
    master: SessionMeta,
    row: StoredBatch,
    gateSpec: BatchStepSpec,
    releaseSpec: BatchStepSpec | null,
    at: { cwd: string; branch: string },
    args: { notes?: string; release?: boolean }
  ): Promise<{ ok: boolean; text: string }> {
    // Children still unlanded are left out: the land step says so.
    const left = this.leftOut(row)
    row.leftOut = left
    const land = this.landId(row)
    this.end(row, land, 'passed', this.landDetail(row, left))
    // A thread on another host landed there and pushed: this checkout takes origin's head first, as the end does,
    // or the gate judges a head without it and the release's push is refused.
    if ([...row.landed, ...Object.keys(row.below)].some((id) => isRemoteAgentId(id))) {
      const why = await this.syncOrigin(master, row, at.cwd, at.branch)
      if (this.disposed) return { ok: false, text: CLOSED }
      if (why) return { ok: false, text: `nothing ran: ${at.cwd} could not be brought up to origin/${at.branch}, which holds what a thread on another host landed: ${why}. Put that right, then call ${BATCH_GATE_TOOL_NAME} again.` }
    }
    const releasing = args.release !== false && !!releaseSpec
    // The gate and its release are one turn at the queue. A branch that still moved between them was moved from
    // outside it: the pair goes again on the new head by itself, then the master is told.
    for (let round = 0; ; round++) {
      const kept = releasing ? new Kept() : null
      try {
        const out = await this.gateAndRelease(master, row, gateSpec, releaseSpec, at, args, kept, round)
        if (out !== 'moved') return out
      } finally {
        kept?.release()
      }
    }
  }

  /** One round of batch_gate's gate and release; 'moved' when the branch moved under the release and the round may go again. */
  private async gateAndRelease(
    master: SessionMeta,
    row: StoredBatch,
    gateSpec: BatchStepSpec,
    releaseSpec: BatchStepSpec | null,
    at: { cwd: string; branch: string },
    args: { notes?: string; release?: boolean },
    kept: Kept | null,
    round: number
  ): Promise<{ ok: boolean; text: string } | 'moved'> {
    const gate = await this.runStep(master, row, gateSpec, { ...at, head: true, ...(kept ? { keep: kept } : {}) })
    // The branch gained a commit while the gate ran, from outside the queue: the gate goes again on it.
    if (gate.advanced && round < MOVED_ROUNDS && !this.disposed) return 'moved'
    if (gate.off) return { ok: false, text: `${gate.ms ? 'no pass' : 'nothing ran'}: ${gate.off}. Put it back on ${at.branch}, then call ${BATCH_GATE_TOOL_NAME} again.` }
    const on = gate.head ? ` on ${gate.head.slice(0, 10)}` : ''
    if (!gate.ok) {
      return {
        ok: false,
        text: `FAILED${on} at ${failedAt(gate.log)} in ${fmtMs(gate.ms)}${gate.waited}; nothing was tagged.\n\n${logTail(gate.log, GATE_TEXT_TAIL)}\n\nFix it on a child branch, land it with merge_branch, and call ${BATCH_GATE_TOOL_NAME} again.`
      }
    }
    // A round after the first says why the run took as long as it did.
    const passed = `passed${on} in ${fmtMs(gate.ms)}${gate.waited}${round ? ` (the gate went again ${round === 1 ? 'once' : 'twice'}: ${at.branch} moved after it)` : ''}`
    if (args.release === false || !releaseSpec) {
      if (releaseSpec) this.reset(row, releaseSpec.id)
      this.save(row)
      return { ok: true, text: `${passed}. ${releaseSpec ? 'Release left for later (release: false).' : "The batch's steps name no release."}` }
    }
    const notes = args.notes?.trim() ? boundNotes(args.notes, []) : this.notes(master, row)
    // The release tags the head the gate judged, or nothing: a branch that landed between the two would ride the tag unchecked.
    const release = await this.runStep(master, row, releaseSpec, { ...at, notes, expect: gate.head ?? '', ...(kept ? { follow: kept } : {}) })
    if (release.off) return { ok: false, text: `${passed}, but nothing was tagged: ${release.off}. Put it back on ${at.branch}, then call ${BATCH_GATE_TOOL_NAME} again.` }
    if (release.moved !== undefined) {
      if (round < MOVED_ROUNDS && !this.disposed) return 'moved'
      return {
        ok: false,
        text: `${passed}, but ${at.branch} moved after it ${round ? `${round + 1} times running ` : ''}(${release.moved ? `now ${release.moved.slice(0, 10)}` : 'its head could not be read'}): a commit came in from outside the queue (a push from another host, or one made by hand) that the gate did not judge, so nothing was tagged. Call ${BATCH_GATE_TOOL_NAME} again.`
      }
    }
    if (!release.ok) return { ok: false, text: `${passed}, but the release FAILED: ${lastLine(release.log)}\n\n${logTail(release.log, GATE_TEXT_TAIL)}` }
    const out = releaseOutcome(release.log)
    row.version = out ? versionOf(out.tag) : null
    this.save(row)
    return { ok: true, text: `${passed}, ${!out ? lastLine(release.log) : out.fresh ? (releaseReach(release.log) ?? `${out.tag} tagged`) : `nothing to release since ${out.tag}`}` }
  }

  /** A gate or release step on the queue: its detail follows the queue
   *  position, then the run's lines stream into its log with the tier's
   *  progress; its outcome lands as a gate row on the master. */
  private async runStep(
    master: SessionMeta,
    row: StoredBatch,
    spec: BatchStepSpec,
    opts: {
      cwd: string
      branch: string
      notes?: string
      /** the batch's end: a branch held, or landed, while the step waited its turn takes its place (deferForLanding) */
      defer?: boolean
      /** read the branch's head as the step's turn begins: what it runs on (`head` in the answer) */
      head?: boolean
      /** run only if the branch's head is this when the turn begins, else nothing runs (`moved`: the head now, '' when unread) */
      expect?: string
      /** a gate: hold the line when it ends for the release queued with the same `Kept` as `follow` */
      keep?: Kept
      follow?: Kept
    }
  ): Promise<{ ok: boolean; log: string; ms: number; waited: string; deferred?: true; head?: string; moved?: string; off?: string; advanced?: true; tip?: string }> {
    const id = spec.id
    const kind = spec.kind as 'gate' | 'release'
    const started = this.now()
    let wait: GateWait | null = null
    // A closed engine starts no run, and a run that ends after the close writes nothing: no row, no notice, no next
    // step. Its step is still running in the store, which is what the next boot reads.
    const closed: GateRunResult & { waited: string } = { ok: false, log: '', ms: 0, exitCode: null, waited: '' }
    if (this.disposed) return closed
    this.begin(row, id, 'queued')
    this.save(row)
    let total = 0
    let done = 0
    let deferred = false
    let head: string | undefined
    let moved: string | undefined
    /** why the checkout was not the branch at the commit the step names, at its turn or (a gate) once it ran */
    let off: string | undefined
    /** a gate whose branch gained a commit while it ran */
    let advanced = false
    /** a release: the branch's head once it ran */
    let tip = ''
    // A release names the box's version to release.ts, for its line on the host half.
    const asked = kind === 'release' ? this.boxVersion() : Promise.resolve(undefined)
    // The project's repo's line: another repo's landings and steps go on beside it.
    const line = await lineOf(opts.cwd)
    if (this.disposed) return closed
    const result = await this.queue.run(
      `${spec.name} ${master.title}`,
      async () => {
        if (this.disposed) return closed
        this.waits.delete(master.id)
        // Its turn has come, and a branch was held while it waited: it does not run on a head that lacks it.
        if (opts.defer && this.deferForLanding(row)) {
          deferred = true
          return closed
        }
        // The project checkout is shared, and another thread may have switched it while this step waited: the step
        // runs in it only while it is on the branch the step names (a release, at the commit it names), else nothing runs.
        const on = await this.branchOf(opts.cwd).catch(() => null)
        if (this.disposed) return closed
        if (on !== opts.branch) {
          off = `the checkout at ${opts.cwd} is on ${on ?? 'a detached HEAD'}, not ${opts.branch}`
          return closed
        }
        if (opts.head || opts.expect !== undefined || kind === 'release') {
          const now = await this.revParse(opts.cwd, opts.branch).catch(() => '')
          if (this.disposed) return closed
          if (opts.expect !== undefined && (!opts.expect || now !== opts.expect)) {
            moved = now
            return closed
          }
          // A gate names the commit it judged, or it judged nothing: the release after it tags that commit alone.
          if (kind === 'gate' && opts.head && !now) {
            off = `the head of ${opts.branch} at ${opts.cwd} could not be read`
            return closed
          }
          if (now) head = now
        }
        this.detail(row, id, kind === 'gate' ? 'running' : 'tagging')
        this.save(row)
        // Asked before the turn came (below), so the queue waits on it only if it is still out.
        const boxVersion = await asked
        if (this.disposed) return closed
        const ran = await this.runGate({
          cwd: opts.cwd,
          step: kind,
          branch: opts.branch,
          notes: opts.notes,
          // release.ts reads the checkout again before and after its own gate, and tags and pushes only that commit's release.
          ...(kind === 'release' && head ? { expect: head } : {}),
          ...(boxVersion ? { boxVersion } : {}),
          push: kind === 'release',
          onLine: (line) => {
            this.logLine(row, id, line)
            const header = /gate: .*?, (\d+) steps?:/.exec(line)
            if (header) total = Number(header[1])
            const start = /› (\S+)/.exec(line)
            if (start) this.progress(row, id, { done, total: Math.max(total, done + 1), label: start[1] })
            const m = /[✓✗–] (\S+)(?: \S+)?/.exec(line)
            if (!m) return
            done++
            this.progress(row, id, { done, total: Math.max(total, done) })
            this.detail(row, id, m[0])
          }
        })
        // A gate passes the commit it ran on, or nothing: a checkout that left the branch, or a branch that moved
        // under it while it ran, judged other files than the head it names.
        if (kind === 'gate' && ran.ok && head) {
          const [now, at] = await Promise.all([this.branchOf(opts.cwd).catch(() => null), this.revParse(opts.cwd, 'HEAD').catch(() => '')])
          if (now !== opts.branch || at !== head) off = `the checkout at ${opts.cwd} left ${opts.branch} at ${head.slice(0, 10)} while the gate ran (it is on ${now ?? 'a detached HEAD'}${at ? ` at ${at.slice(0, 10)}` : ''})`
          // Still on the branch, at another commit: the branch moved under the gate, it was not switched away.
          if (now === opts.branch && at && at !== head) advanced = true
        }
        // The branch as the release left it, read before the line moves on: a landing behind it comes after this.
        if (kind === 'release' && ran.ok) tip = await this.revParse(opts.cwd, opts.branch).catch(() => '')
        return ran
      },
      (w) => {
        wait = w
        this.waits.set(master.id, w)
        this.detail(row, id, `queued, ${ordinal(w.position)} in line`)
        this.save(row)
      },
      undefined,
      undefined,
      stepRunKey(master.id, id),
      { what: kind, line, ...(opts.keep ? { keep: opts.keep } : {}), ...(opts.follow ? { follow: opts.follow } : {}) }
    )
    if (this.disposed) return closed
    if (deferred || moved !== undefined) {
      this.reset(row, id)
      this.save(row)
      return deferred ? { ...closed, deferred: true } : { ...closed, moved: moved! }
    }
    if (off !== undefined) {
      this.end(row, id, 'failed', result.ms ? 'no pass: the checkout moved while it ran' : 'not run: the checkout is elsewhere')
      this.save(row)
      return { ...closed, ms: result.ms, log: result.log, off, ...(advanced ? { advanced: true as const } : {}) }
    }
    const waited = wait ? ` after ${fmtMs(this.now() - started - result.ms)} in the gate queue behind ${(wait as GateWait).ahead.length}` : ''
    // A release with nothing new since the last tag cut nothing: the step
    // is skipped with release.ts's own words, and no gate row says "passed".
    const unchanged = kind === 'release' && result.ok ? releaseOutcome(result.log) : null
    if (unchanged && !unchanged.fresh) {
      this.end(row, id, 'skipped', `nothing to release since ${unchanged.tag}`)
      this.save(row)
      return { ...result, waited }
    }
    // A red run's one line (the failing step and its first error line) is
    // the step's detail, with no duration (the row's clock column has it),
    // and rides the notice as `detail` too.
    const failure = result.ok ? null : gateFailureDetail(kind, result.log, result.firstError)
    const notice: GateNotice = { step: kind, branch: opts.branch, ok: result.ok, log: result.log, at: this.now(), ...(failure ? { detail: failure } : {}) }
    this.deps.registry.append(master.id, { type: 'notice', kind: 'gate', message: gateLine(notice), gate: notice })
    const detail =
      kind === 'release' && result.ok
        ? (releaseReach(result.log) ?? `${releaseTag(result.log) ?? lastLine(result.log)} tagged`)
        : result.ok
          ? `passed in ${fmtMs(result.ms)}`
          : failure!
    this.end(row, id, result.ok ? 'passed' : 'failed', detail)
    this.save(row)
    return { ...result, waited, ...(head ? { head } : {}), ...(tip ? { tip } : {}) }
  }

  /** A shell step on the queue: `run` through the login shell in its cwd
   *  (default the project checkout), every line into the log, exit 0
   *  passes; Stop (`stopStep`) kills its process group and fails it as
   *  "stopped". */
  private async runShell(master: SessionMeta, row: StoredBatch, spec: BatchStepSpec, projectCwd: string, defer = false): Promise<boolean | 'deferred'> {
    const id = spec.id
    const cwd = spec.cwd?.trim() || projectCwd
    const key = `${master.id}/${id}`
    const started = this.now()
    // As for a gate step (runStep): a closed engine starts no command and writes nothing of one that ends after.
    if (this.disposed) return false
    this.begin(row, id, 'queued')
    this.save(row)
    let deferred = false
    // A shell step waits in the project's repo's line, with the batch's gate and release.
    const line = await lineOf(projectCwd)
    if (this.disposed) return false
    const result = await this.queue.run(
      `${spec.name} ${master.title}`,
      async () => {
        if (this.disposed) return { code: null, signal: null, stopped: false }
        // As for a gate step: a branch held while it waited its turn takes its place (the batch's end only).
        if (defer && this.deferForLanding(row)) {
          deferred = true
          return { code: null, signal: null, stopped: false }
        }
        this.detail(row, id, 'running')
        this.logLine(row, id, `$ ${spec.run}`)
        this.save(row)
        const run = this.shell(spec.run ?? '', cwd, (line) => this.logLine(row, id, line))
        const handle = { stop: run.stop, stopped: false }
        this.shells.set(key, handle)
        try {
          return { ...(await run.done), stopped: handle.stopped }
        } finally {
          this.shells.delete(key)
        }
      },
      (w) => {
        this.detail(row, id, `queued, ${ordinal(w.position)} in line`)
        this.save(row)
      },
      undefined,
      undefined,
      stepRunKey(master.id, id),
      { line }
    )
    if (this.disposed) return false
    if (deferred) {
      this.reset(row, id)
      this.save(row)
      return 'deferred'
    }
    const took = fmtMs(this.now() - started)
    const ok = result.code === 0 && !result.stopped
    const last = lastLine(this.step(row, id).log.join('\n'))
    const detail = ok
      ? `passed in ${took}`
      : result.stopped
        ? `stopped after ${took}`
        : `exit ${result.code ?? result.signal ?? '?'} after ${took}${last && !last.startsWith('$ ') ? `, ${last}` : ''}`
    this.logLine(row, id, `== ${spec.name} ${detail}`)
    this.end(row, id, ok ? 'passed' : 'failed', detail)
    this.save(row)
    return ok
  }

  /** The version the box runs, as deploy_watch reads it (`deploy.status`), for the release's line on its host half;
   *  undefined with no deploy trigger here or no answer within five seconds. */
  private async boxVersion(): Promise<string | undefined> {
    const deploy = this.deps.deploy
    if (!deploy) return undefined
    let stop = (): void => {}
    const late = new Promise<undefined>((resolve) => {
      const timer = setTimeout(resolve, BOX_VERSION_WAIT_MS)
      stop = () => clearTimeout(timer)
    })
    try {
      return (await Promise.race([Promise.resolve().then(() => deploy.status()).then((s) => s.version || undefined), late])) ?? undefined
    } catch {
      return undefined
    } finally {
      stop()
    }
  }

  /** The `deploy_watch` tool: where the box's deploy stands now and, while
   *  one is pending or running, a <batch-report> to this master when it
   *  ends, so a master never polls host.deployStatus. The watch is kept on
   *  the row: the deploy restarts the box's service, and `resumeAfterBoot`
   *  follows it on. A second call answers the same state. Never throws. */
  async deployWatchTool(master: SessionMeta): Promise<string> {
    if (this.disposed) return `refused: ${CLOSED}`
    if (!master.isMaster || master.parentId) return `refused: ${DEPLOY_WATCH_TOOL_NAME} is for a master thread; this thread is not pinned as one`
    // The box's deploy is no business of a batch that came from a job.
    if (fencedSession(master)) return `refused: ${DEPLOY_WATCH_TOOL_NAME} is not offered to a master whose batch came from a job`
    const deploy = this.deps.deploy
    if (!deploy) return 'refused: this host has no deploy trigger (docs/box.md "Deploy from the app")'
    let now: DeployStatus
    try {
      now = await deploy.status()
    } catch (err) {
      return `refused: the box is out of reach: ${err instanceof Error ? err.message : String(err)}`
    }
    if (this.disposed) return `refused: ${CLOSED}`
    const target = now.target ?? 'the box'
    if (now.phase === 'idle') return `No deploy is running; the box runs ${now.version}.`
    if (now.phase === 'done') {
      const ago = now.finishedAt ? `, ${fmtMs(this.now() - now.finishedAt)} ago` : ''
      return `No deploy is running. The last, of ${target}, ${now.exit === 0 ? 'passed' : `FAILED (exit ${now.exit ?? '?'})`}${ago}; the box runs ${now.version}.`
    }
    const row = this.row(master.id)
    const again = row.deployWatch !== null
    if (!again) {
      row.deployWatch = { target: now.target, at: this.now(), ...(now.id !== undefined ? { id: now.id } : {}) }
      this.save(row)
    }
    this.followWatch()
    const ran = now.startedAt ? this.now() - now.startedAt : 0
    const since = ran >= 1000 ? `, ${fmtMs(ran)} so far` : ''
    return `${again ? 'Already watching: t' : 'T'}he deploy of ${target} is ${now.phase}${since}. You are told how it ends by a <batch-report>; end your turn, do not poll host.deployStatus.`
  }

  /** deploy_watch's one follower: each watching master is told once the
   *  deploy it watches has ended, with the log's last line on a failure, or
   *  that it cannot be followed when the box speaks of another deploy (ours
   *  ended unseen, and one ran since). The follower stays while any master
   *  still watches. */
  private followWatch(): void {
    const deploy = this.deps.deploy
    if (!deploy || this.deployWatcher || this.disposed) return
    const settle = (status: HostJobStatus & { last?: string }): void => {
      if (this.deployWatcher !== watcher || this.disposed) return
      const last = status.last ?? watcher.last
      const took = status.startedAt && status.finishedAt ? ` in ${formatDuration(status.finishedAt - status.startedAt)}` : ''
      for (const row of this.rows.values()) {
        const watch = row.deployWatch
        if (!watch) continue
        const same = sameDeploy(watch.id, status)
        // Its deploy still runs: this master waits on.
        if (same && status.phase !== 'done' && status.phase !== 'idle') continue
        const master = this.deps.registry.get(row.masterId)
        if (master && !master.archived) {
          const ref = (same ? status.target : null) ?? watch.target ?? 'the box'
          if (!same)
            this.tell(
              master,
              'failed',
              `The box deploy of ${watch.target ?? 'the box'} cannot be followed: the box reports another deploy since (${status.target ?? 'none'}, ${status.phase === 'done' ? 'ended' : status.phase}), so how yours ended is not known here. host.deployStatus says where the box stands.`
            )
          else if (status.exit === 0) this.tell(master, 'done', `The box deploy of ${ref} passed${took}.`)
          else this.tell(master, 'failed', `The box deploy of ${ref} FAILED${status.exit === null ? ': it did not run' : ` (exit ${status.exit})`}${took}${last ? `: ${last}` : ''}.`)
        }
        // Cleared once the report is parked (deliverAgentReport writes it before it returns), in the same synchronous
        // stretch: a restart lands before both, and the next boot follows the deploy again, or after both.
        row.deployWatch = null
        this.save(row)
      }
      if (![...this.rows.values()].some((r) => r.deployWatch)) {
        watcher.off()
        this.deployWatcher = null
      }
    }
    const watcher = {
      last: '',
      off: deploy.subscribe(DEPLOY_WATCH_CONNECTION, (push) => {
        if (push.reset) watcher.last = ''
        for (const line of push.append?.split('\n') ?? []) if (line.trim()) watcher.last = line.trim()
        settle(push.status)
      })
    }
    this.deployWatcher = watcher
    // The deploy may have ended before the subscription, or before this process booted.
    void Promise.resolve()
      .then(() => (this.disposed ? null : deploy.status()))
      .then(
        (now) => {
          if (now) settle(now)
        },
        () => {
          // The box is out of reach (its deploy restarts it): the pushes close the watch when it is back.
        }
      )
  }

  /** The release's notes: the master's title, then the landed children's subjects (boundNotes), and those the batches under it landed. */
  notes(master: SessionMeta, row: StoredBatch): string {
    return boundNotes(master.title, [...row.landed.flatMap((id) => row.subjects[id] ?? []), ...Object.values(row.below).flat()])
  }

  // ── the stall watch ──────────────────────────────────────────────────

  private stallTimer: NodeJS.Timeout | null = null

  /** Every minute: a master whose batch has not moved for STALE_WATCH_MS is
   *  told once (checkStalls), and a batch that found a host out of reach
   *  reads it again (checkHosts); stopped with the engine. */
  startStallWatch(everyMs = STALL_CHECK_MS): void {
    if (this.stallTimer) clearInterval(this.stallTimer)
    this.stallTimer = setInterval(() => {
      this.checkStalls()
      this.checkHosts()
      void this.deps.remote?.retry?.()
    }, everyMs)
    this.stallTimer.unref?.()
  }

  /** One pass of the stall watch; answers the masters told. For every open
   *  batch whose master is watching and not blocked (a blocked batch was
   *  told why), the newest movement is taken over the children (their last
   *  row), a far child's last settle, the engine's own steps and the master
   *  itself; older than STALE_WATCH_MS, and nothing moved since the last
   *  report, the master gets one <batch-report> naming every thread with
   *  its state and age. The stamp stays on the row, so a restart does not
   *  repeat it; any movement past it re-arms the watch. */
  checkStalls(now = this.now()): string[] {
    const told: string[] = []
    for (const row of [...this.rows.values()]) {
      const master = this.deps.registry.get(row.masterId)
      if (!master || master.archived || !master.isMaster || master.status !== 'watching') continue
      if (row.blocked || !this.open(row.masterId)) continue
      const members = this.members(row.masterId)
      const moved = (id: string): number => this.deps.registry.lastActivityAt?.(id) ?? 0
      const newest = Math.max(
        moved(master.id),
        ...members.map((m) => (m.remote ? m.remote.seenAt : moved(m.id))),
        ...row.steps.flatMap((s) => [s.startedAt ?? 0, s.endedAt ?? 0])
      )
      if (now - newest <= STALE_WATCH_MS) continue
      if (row.stallToldAt !== null && row.stallToldAt >= newest) continue
      const minutes = (at: number): string => `${Math.max(1, Math.round((now - at) / 60_000))} min`
      const lines = members.map((m) => `"${m.title}" (${m.id}) ${this.stallWord(m, members, minutes(m.remote ? m.remote.seenAt : moved(m.id)))}`)
      row.stallToldAt = now
      this.save(row)
      this.tell(master, 'blocked', `No batch thread has moved for ${minutes(newest)}: ${lines.join(', ')}.`, true)
      told.push(row.masterId)
    }
    return told
  }

  /** A member's state in the stall report, with its age where the state is a live one. */
  private stallWord(m: BatchMember, members: BatchMember[], age: string): string {
    switch (m.status) {
      case 'running':
      case 'starting':
        return `working (last event ${age} ago)`
      case 'watching':
        return `watching (last event ${age} ago)`
      case 'waiting':
        return `waiting on a decision (${age})`
      case 'queued': {
        const after = m.local?.after ? members.find((o) => o.sessionId === m.local!.after) : null
        return after ? `queued (waiting for "${after.title}")` : 'queued'
      }
      case 'paused':
        return 'paused'
      case 'error':
        return 'errored'
      case 'stopped':
        return 'stopped'
      case 'done':
        return 'done'
      default:
        if (isPrototype(m)) return this.archivable(m) ? 'done' : 'showing looks (waiting on his pick)'
        return this.memberDone(m) ? 'done' : 'idle (no turn completed)'
    }
  }

  private disposed = false
  /** aborted at dispose: a held branch's landing in flight stops before its next step (mergeReview.ts `landHeld`) */
  private readonly closing = new AbortController()

  dispose(): void {
    this.disposed = true
    this.closing.abort()
    this.detach?.()
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.pushTimer = null
    if (this.stallTimer) clearInterval(this.stallTimer)
    this.stallTimer = null
    for (const off of this.following.values()) off()
    this.following.clear()
    this.deployWatcher?.off()
    this.deployWatcher = null
  }
}

/** The telemetry for a steps list: what a step with the same id and kind
 *  had, else pending; in the list's order, with the list's names. */
function reconcileSteps(had: readonly BatchStep[], specs: readonly BatchStepSpec[]): BatchStep[] {
  return specs.map((spec) => {
    const old = had.find((s) => s.id === spec.id && s.kind === spec.kind)
    return old ? { ...old, name: spec.name } : emptyStep(spec)
  })
}

/** A row from the fixed-five days: its booleans as a list. */
function legacySteps(rules: Record<string, unknown>): BatchStepSpec[] {
  const steps: BatchStepSpec[] = [DEFAULT_BATCH_STEPS[0]]
  if (rules.gate !== false) steps.push(DEFAULT_BATCH_STEPS[1])
  if (rules.release !== false) steps.push(DEFAULT_BATCH_STEPS[2])
  if (rules.publish === true) steps.push({ id: 'publish', name: 'Publish', kind: 'publish' })
  if (rules.deploy === 'box') steps.push({ id: 'deploy', name: 'Deploy', kind: 'deploy' })
  return steps
}

function parseRow(raw: string | null | undefined): StoredBatch | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Omit<Partial<StoredBatch>, 'rules'> & { rules?: Record<string, unknown> }
    if (!v || typeof v.masterId !== 'string' || !Array.isArray(v.steps)) return null
    const given: Record<string, unknown> = v.rules ?? {}
    const parsed = BatchRulesSchema.safeParse({
      ...DEFAULT_BATCH_RULES,
      ...given,
      steps: Array.isArray(given.steps) ? given.steps : legacySteps(given)
    })
    const rules = parsed.success && !stepsProblem(parsed.data.steps) ? parsed.data : { ...DEFAULT_BATCH_RULES }
    const specs = withLandStep(rules.steps)
    const steps = specs.map((spec) => {
      const s = v.steps!.find((x) => x.id === spec.id) as (Partial<BatchStep> & { status?: string }) | undefined
      if (!s) return emptyStep(spec)
      // A row from before the telemetry: `done` was the passed state.
      const status = ((s.status as string) === 'done' ? 'passed' : s.status) as BatchStep['status']
      return { ...emptyStep(spec), ...s, id: spec.id, name: spec.name, kind: spec.kind, status, log: Array.isArray(s.log) ? s.log : [] }
    })
    return {
      masterId: v.masterId,
      rules,
      steps,
      landed: v.landed ?? [],
      held: v.held ?? [],
      blocked: v.blocked ?? null,
      finishedAt: v.finishedAt ?? null,
      armed: v.armed ?? true,
      ranChildren: Array.isArray(v.ranChildren) ? v.ranChildren : null,
      branches: v.branches ?? {},
      subjects: v.subjects ?? {},
      holds: v.holds ?? {},
      version: v.version ?? null,
      deployRef: v.deployRef ?? null,
      ...(typeof v.deployId === 'string' ? { deployId: v.deployId } : {}),
      deployWatch: v.deployWatch ?? null,
      leftOut: v.leftOut ?? 0,
      stallToldAt: typeof v.stallToldAt === 'number' ? v.stallToldAt : null,
      needs: Array.isArray(v.needs) ? v.needs : [],
      stated: v.stated ?? true,
      below: v.below ?? {},
      ...(v.landedAt && typeof v.landedAt === 'object' ? { landedAt: v.landedAt } : {}),
      ...(v.jobRules === true ? { jobRules: true as const } : {}),
      ...(v.landedLate === true ? { landedLate: true as const } : {}),
      ...(v.gateCall === true ? { gateCall: true as const } : {}),
      ...(typeof v.afterDeploy === 'string' ? { afterDeploy: v.afterDeploy } : {}),
      ...(Array.isArray(v.farCommits) ? { farCommits: v.farCommits } : {})
    }
  } catch {
    return null
  }
}

/** Whether a deploy status speaks of the deploy a follower waits on: by its id, unless the follower has none (a row
 *  or a watch from before ids) or the host names none (a host older than ids), where any deploy is it, as before. */
function sameDeploy(want: string | null | undefined, status: Pick<HostJobStatus, 'id'>): boolean {
  return !want || status.id === undefined || status.id === want
}

function lastLine(log: string): string {
  return log.split('\n').filter((l) => l.trim()).at(-1)?.trim() ?? ''
}

/** The failed step from the gate's own `✗ vitest 40s failed` line, else "the gate". */
function failedAt(log: string): string {
  for (const line of log.split('\n').reverse()) {
    const m = /✗ (\S+)/.exec(line)
    if (m) return m[1]
  }
  return 'the gate'
}

/** What a batch's release.json `notes` may hold: What's New and the GitHub
 *  release read them, and forty landings of paragraph-long subjects once
 *  made a string past Linux's 128 KiB argv limit. */
export const RELEASE_NOTES_MAX = 16 * 1024

/** The batch's release notes on one line: the title, then each subject's
 *  first line, joined by "; " and cut at whole subjects to `max` UTF-8
 *  bytes, "… and N more" naming what was cut. */
export function boundNotes(title: string, subjects: readonly string[], max = RELEASE_NOTES_MAX): string {
  const line = (s: string): string => (s.split('\n')[0] ?? '').replace(/\s+/g, ' ').trim()
  const bytes = (s: string): number => Buffer.byteLength(s)
  const rest = subjects.map(line).filter(Boolean)
  const tail = (n: number): string => `… and ${n} more`
  let out = line(title)
  // A title alone past the bound keeps what fits before the tail.
  const room = max - bytes(`; ${tail(rest.length)}`)
  while (bytes(out) > room) out = out.slice(0, Math.floor(out.length * 0.9))
  const parts = out ? [out] : []
  let size = bytes(out)
  for (let i = 0; i < rest.length; i++) {
    const add = bytes(rest[i]) + (parts.length ? 2 : 0)
    const left = rest.length - i - 1
    const reserve = left ? bytes(`; ${tail(left)}`) : 0
    if (size + add + reserve > max) {
      parts.push(tail(rest.length - i))
      break
    }
    parts.push(rest[i])
    size += add
  }
  return parts.join('; ')
}

/** How long a release step waits for the box's version before it runs without it. */
const BOX_VERSION_WAIT_MS = 5000

/** release.ts's words on what the release takes to reach him (scripts/lib/releaseReach.ts): the line that begins
 *  with its tag ("release-477: needs a full release (Publish): scripts/app-mcp-bridge.mjs changed"), then the box's
 *  ("the box runs 1.0.473: Update it for the host half") when it said one. Null when it said neither: an older
 *  release.ts, whose step still says "release-N tagged". */
export function releaseReach(log: string): string | null {
  const tag = releaseTag(log)
  if (!tag) return null
  const lines = log.split('\n').map((l) => l.trim())
  const reach = lines.find((l) => l.startsWith(`${tag}: `))
  if (!reach) return null
  const box = lines.find((l) => l.startsWith('the box runs '))
  return box ? `${reach}; ${box}` : reach
}

/** release.ts's own answer: its last whole line that says it released ("released v277 (tag release-277, …)") or
 *  that nothing was new ("nothing to release since release-276 (…)"). Read from whole lines, the last one, so a file
 *  the line before it names (the line on what the release takes) never stands in for it. */
function releaseAnswer(log: string): { tag: string; fresh: boolean } | null {
  for (const line of log.split('\n').reverse()) {
    const m = /^(?:released v\d+ \(tag (release-\d+)|nothing to release since (release-\d+))/.exec(line.trim())
    if (m) return m[1] ? { tag: m[1], fresh: true } : { tag: m[2], fresh: false }
  }
  return null
}

/** The tag release.ts cut: "released v277 (tag release-277, …)". */
export function releaseTag(log: string): string | null {
  const answer = releaseAnswer(log)
  return answer?.fresh ? answer.tag : null
}

/** What release.ts answered: the tag it cut (`fresh`), or the tag nothing
 *  new followed ("nothing to release since release-N", scripts/releaseCheck.ts);
 *  null when the log names neither. */
export function releaseOutcome(log: string): { tag: string; fresh: boolean } | null {
  return releaseAnswer(log)
}

const versionOf = (tag: string): string => `1.0.${tag.slice('release-'.length)}`

function fmtMs(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4] ?? 'th'
  return `${n}${s}`
}

export async function handleBatch(
  req: ClientRequest,
  batches: Pick<Batches, 'get' | 'setRules' | 'stopStep' | 'adoptAll' | 'archive'> & Partial<Pick<Batches, 'clearNeed'>>,
  registry: Pick<SessionRegistry, 'batchChildren'>,
  board?: { board(masterId: string, state: () => BatchState): Promise<BatchBoard> },
  timeline?: { page(masterId: string, before?: number, limit?: number): Promise<BatchTimeline> } & Partial<{ seenOf(masterId: string): FeedSeen; markSeen(masterId: string, at: number, also?: readonly number[]): FeedSeen; hasPast(masterId: string): boolean }>,
  masters?: () => Promise<MasterBriefs>
): Promise<{ handled: true; result: unknown } | { handled: false }> {
  switch (req.method) {
    case 'batch.masters':
      return { handled: true, result: (masters ? await masters() : { masters: [], out: [] }) satisfies MasterBriefs }
    case 'batch.timeline':
      if (!timeline) return { handled: true, result: { entries: [], before: null } satisfies BatchTimeline }
      return { handled: true, result: await timeline.page(req.params.masterId, req.params.before, req.params.limit) }
    case 'batch.get':
      return { handled: true, result: batches.get(req.params.masterId) }
    case 'batch.board': {
      const masterId = req.params.masterId
      // What he has seen of the account rides the board's answer, so the head and the rows draw the split at once.
      // Read after the board's one wait, so the answer never lays an older mark over a `board-seen` push sent meanwhile.
      const seen = (): Pick<BatchBoard, 'seen' | 'past'> => ({ ...(timeline?.seenOf ? { seen: timeline.seenOf(masterId) } : {}), ...(timeline?.hasPast ? { past: timeline.hasPast(masterId) } : {}) })
      if (board) {
        const answer = await board.board(masterId, () => batches.get(masterId))
        return { handled: true, result: { ...answer, ...seen() } satisfies BatchBoard }
      }
      return { handled: true, result: { children: batchChildren(registry, masterId), digests: {}, state: batches.get(masterId), ...seen() } satisfies BatchBoard }
    }
    case 'batch.seen':
      if (!timeline?.markSeen) throw new Error('this host keeps no seen mark')
      return { handled: true, result: timeline.markSeen(req.params.masterId, req.params.at, req.params.also) }
    case 'batch.children':
      return { handled: true, result: { children: batchChildren(registry, req.params.masterId) } }
    case 'batch.setRules':
      return { handled: true, result: batches.setRules(req.params.masterId, req.params.rules) }
    case 'batch.stopStep':
      return { handled: true, result: await batches.stopStep(req.params.masterId, req.params.stepId) }
    case 'batch.clearNeed':
      return { handled: true, result: batches.clearNeed?.(req.params.masterId, req.params.id) ?? batches.get(req.params.masterId) }
    case 'batch.adopt':
      return { handled: true, result: await batches.adoptAll(req.params.masterId, req.params.sessionIds) }
    case 'batch.archive':
      return { handled: true, result: await batches.archive(req.params.masterId, req.params.which, req.params.removeResources ?? false) }
    default:
      return { handled: false }
  }
}

/** Set by server/index.ts at boot; the app tools read it. */
let current: Batches | null = null
/** Why a master may not edit right now, or null (drivers/claude.ts asks at
 *  each editing call): a master keeps its editing tools until its batch has
 *  a live thread, and has them back when none is. */
export function masterEditRefusal(session: Pick<SessionMeta, 'id' | 'parentId' | 'isMaster'>): string | null {
  if (!isMasterSession(session)) return null
  const live = current?.liveChild(session.id)
  return live
    ? `Batch thread "${live.title}" (${live.id}) is live, and while one is the master does not edit: send the change to a thread (send_to_agent) or start one for it. The editing tools are yours again when no batch thread is live.`
    : null
}

export function setBatches(b: Batches | null): void {
  current = b
}
export function batches(): Batches | null {
  return current
}
