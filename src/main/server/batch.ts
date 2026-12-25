import { needEnds, resolveSteps } from '@shared/needEnds'
import { isReviewSeat } from './reviews/seats'
import { canCheck, checkUntil, runNeedCheck, type NeedCheck, type CheckResult } from './needCheck'
import type { ArchiveCheck, MemberRequest } from './masterArchive'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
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
  PLAN_NEED_ID,
  emptyBatch,
  emptyStep,
  rulesLine,
  stepsProblem,
  JOB_BATCH_RULES,
  jobBatchProblem,
  shipStepsProblem,
  type ProjectShip,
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
import { runningStep } from '@shared/batchStatus'
import { looksAtWork, showingCount, type LooksDoc } from '@shared/looks'
import { shipFolder } from './shipFolder'
import { sealed } from '@shared/forward'
import { DEPLOY_HELPERS_HINT, type DeployStatus, type HostJobStatus, type HostLogPush } from '@shared/contract-host'
import { StandingPatchSchema } from '@shared/rules'
import { PLAYBOOK_TOOL_NAME } from '@shared/playbook/tool'
import { RULE_ROLES, hasStandingPatch, standingLine, type EffectiveRules, type RolePick, type StandingPatch } from '@shared/standingRules'
import type { ProjectMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import { landsBranch, openedReposOf, type LandFacts } from '@shared/openedRepos'
import { passOf, passThread } from '@shared/batchPass'
import { fencedSession, projectPressRequired, protectedBatchThread, sessionScopeOf } from '@shared/work/ids'
import { JOB_ADOPT_FEATURE } from '@shared/moveFeature'
import { ONE_KIND_WITHHELD } from '@shared/work/scope'
import { STALE_WATCH_MS } from '@shared/watch'
import { gateLine, type GateNotice, gateFailureDetail } from '@shared/gate'
import { ADOPT_THREAD_TOOL_NAME, ARCHIVE_THREADS_TOOL_NAME, BATCH_GATE_TOOL_NAME, BATCH_RULES_TOOL_NAME, DEPLOY_WATCH_TOOL_NAME, GATE_TEXT_TAIL, MOVE_THREAD_TOOL_NAME, NEEDS_YOU_TOOL_NAME, RESTART_ELSEWHERE_TOOL_NAME, logTail } from '@shared/gate'
import { startAgainNow } from './startAgain'
import { loadMoverNow } from './loadMover'
import { PUBLISH_PHASES, PhaseTracker, deployProgress, formatDuration, readRelayAsk, redProofsNotice } from '@shared/releasePhases'
import type { DrainHold } from '@shared/updateDrain'
import { MacCannotSign, MacWentOffline, PUBLISH_DEADLINE_MS, PublishWaits, readAlreadyRunning } from '@shared/contract-publish'
import { foundWords, releaseNumber, shipped, superseded, type ReleaseState } from '@shared/releaseFeed'
import { PublishLock, type Entered, type PublishResult } from './publishLock'
import type { WindowsHalfLike, WinOutcome, WinRun } from './publishWin'
import type { PublishRelayLike, RelayJob, RelayRun } from './publishRelay'
import { gateQueue, Kept, LeftQueue, lineOf, type GateQueue, type GateWait } from './gateQueue'
import { runGateStep, type GateRunResult } from './gateRun'
import { commandShell, posixShell, shellLine, type ShellSpec } from './loginShell'
import { adoptTree, killTree, treeSpawnOptions } from './procTree'
import { spawnLowered } from './childPriority'
import { encodeAgentId, isRemoteAgentId } from '@shared/contract-crosshost'
import type { CrossHostThreadState } from '@shared/contract-crosshost'
import type { RemoteBatchAction, RemoteChildRecord, RemoteLanding } from './crossHostAgents'
import { CROSS_HOST_PROTOCOL } from '@shared/contract-crosshost'
import { worktreeSlug } from '@shared/preamble'
import { NO_MERGE_PREFIX } from './landsNothing'
import { inPlainFolder, landsNoBranchHere } from './plainFolder'
import { MergeRefusal, ShuttingDown, atFirstWrite, branchOf, defaultBranchOf, landingState, fastForwardFromOrigin, fastForwardMerge, fetchFastForward, missingFrom, releaseTagAt, revParse, treeMoved, type MergeResult } from './mergeBranch'
import type { Landed } from './mergeReview'
import type { SessionBatchAction } from './sessionBatch'
import type { SessionRegistry } from './sessions'
import { scopeFactsOf, sameJob, sideOf, wholeMaster, wireJobOf, workspaceOfSession, workspacesLinked, batchGone, isMasterSession, isSubMaster, REVIEW_SEAT_REFUSAL } from './orchestration'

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
  /** every key held, whatever its count: the host's start, until boot has looked at the saved rows (`holdForBoot`) */
  all = false
  has(key: string): boolean {
    return this.all || this.n.has(key)
  }
  /** held by a count of its own: the hold on every key says nothing of this one */
  own(key: string): boolean {
    return this.n.has(key)
  }
  /** every count of a key, dropped at once */
  clear(key: string): void {
    this.n.delete(key)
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

/**
 * A master's count for its Live Activity: the pass now on, as its card counts it (shared/batchPass.ts), so the lock
 * screen and the side column say the same "1 of 5". With no pass on, the whole batch, as before.
 */
export function batchTally(kids: SessionMeta[], floor: number | null, turned: (id: string) => boolean): { done: number; total: number } {
  const pass = passOf(kids.map((k) => passThread(k)), floor)
  if (pass.total) return { done: pass.done, total: pass.total }
  return { done: kids.filter((k) => k.status === 'done' || (k.status === 'idle' && turned(k.id))).length, total: kids.length }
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
/** The batch's master went away (unpinned or archived) while a held merge waited its turn: the merge does not start. */
class MasterGone extends Error {}
/** Why an act of batch_gate's did not start (`actStarts`). */
const NOT_STARTED = 'the master was unpinned or archived'

/** Whether a thread of this type lands a branch of its own: the land step
 *  counts these; a planning thread has no branch, a chat or research
 *  thread counts only once it landed or holds one, a job's build lands
 *  once it opened a repo to change (shared/openedRepos.ts), and a prototype
 *  never lands (merge_branch refuses it). */
export const canLand = landsBranch

/** A far thread's facts for `canLand`, by this host's record of it (crossHostAgents.ts `work`, `opensRepo`). */
export const farFacts = (r: Pick<RemoteChildRecord, 'threadType' | 'work' | 'opensRepo' | 'noBranch'> | null | undefined): LandFacts =>
  ({ threadType: r?.threadType, ...(r?.work ? { scope: 'work' } : {}), opensRepo: !!r?.opensRepo, ...(r?.noBranch ? { noBranch: true } : {}) })

/** The statuses a prototype has settled cleanly in: Archive done may take it (then only once he has nothing to pick). */
const SETTLED_PROTOTYPE: ReadonlySet<string> = new Set(['idle', 'done', 'watching'])

/** `archivable`, judged from a fresh peeked state instead of the record: a shelved row read at the press (`doneNow`,
 *  `archiveAll`), whose cache says nothing an act may trust (I R10-S2, R10-S5). Mirrors the far branch of
 *  `archivable`: a prototype by its host's own word, any other thread done there with nothing owed. */
const archivableNow = (s: CrossHostThreadState): boolean =>
  s.threadType === 'prototype'
    ? s.prototype?.archivable === true && SETTLED_PROTOTYPE.has(s.status) && !s.stopped
    : REMOTE_DONE.has(s.status) && !s.landing && !s.resumes && !s.failed && !s.stopped && !s.kickoff && !s.handoff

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
  /** A far landing's own id (`CrossHostLanding.holdId`): its confirm and withdraw name it. */
  holdId?: string
  /** Asked for and not yet confirmed by its host (the answer may have been lost, and a Stop may follow): the end merges
   *  nothing of it, and its thread is not done, until the confirm comes; a withdraw takes it away. */
  provisional?: true
}

/** One thread of the batch, on this host or another: what the engine reads of it. */
/** What a move of a member did: `moved` its id where it landed (null: it did not move), `adopted: false` when it
 *  landed there and did not rejoin the batch. `words` is the answer `move_thread` gives. */
export type MovedMember = { moved: string | null; adopted?: false; words: string }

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

/** Why a job's master that runs in no repo has no checkout for a step (`homeOf`). */
const NO_ONE_REPO = 'this batch has landed in no repo, or in more than one'

/** A far start in placement: its answer still out (`pending`), or kept by its host and still placed (`placing`, from a
 *  `starting` answer or a read). It holds the end and arms nothing; the host watch reads it until it joins or its host
 *  refuses it. A thread whose harness boots says `starting` without it, and is no placement. */
const inPlacement = (r: RemoteChildRecord): boolean => !!r.pending || !!r.placing

/** The batch's children on other hosts (crossHostAgents.ts), as the engine needs them. */
export interface RemoteBatchLike {
  archiveMember?(id: string, request: MemberRequest): Promise<ArchiveCheck>
  children(masterId: string): RemoteChildRecord[]
  /** their state as their hosts see it now; a host out of reach is named */
  refresh(masterId: string): Promise<{ children: RemoteChildRecord[]; unreachable: string[] }>
  /** a side-effect-free look at named members, answered to the caller alone (one plain thread.list per host; no
   *  record update, no review, nothing resent): how a hand archive is read at the press (crossHostAgents.ts
   *  `peekBatch`, I R9-S1, R10-S2, R10-S5) */
  peek?(masterId: string, ids: readonly string[]): Promise<Map<string, CrossHostThreadState>>
  /** `atRest`: an archive its host makes only while the thread is still at rest there. `away`: an archive whose host is
   *  out of reach; the thread left the batch here, and Docket tries to archive it when its host answers, if at rest */
  act(
    masterId: string,
    action: RemoteBatchAction,
    ids?: readonly string[],
    opts?: { atRest?: boolean }
  ): Promise<{ succeeded: string[]; failed: { sessionId: string; error: string }[]; away?: string[]; unknown?: string[] }>
  /** named far threads the master holds outside its batch (the subagents it spawned there), archived on their hosts:
   *  they count against its cap of threads on other computers. An id it does not hold so is in neither list */
  archiveHeld?(masterId: string, ids: readonly string[]): Promise<{ succeeded: string[]; failed: { sessionId: string; error: string }[] }>
  /** roots of other hosts, as `<envId>:<sessionId>`, into the batch */
  adopt(master: SessionMeta, ids: readonly string[]): Promise<{ adopted: string[]; refused: { sessionId: string; why: string }[] }>
  /** a far thread of the batch moved off its host (move_thread): its record there goes, so the batch reads it where it went */
  movedAway?(masterId: string, environmentId: string, sessionId: string): void
  hostName?(id: string): string | null
  /** whether a host says it takes `what` (its registration's offers, its hello's features) */
  offers?(host: string, what: string): boolean
  /** the archives owed to hosts that were out of reach, made on those that answer now (the minute watch) */
  retry?(): void | Promise<void>
}

/** The two steps that run side by side, by id (`EndPhase` `pair`). */
export type Pair = Record<string, 'owed' | 'passed' | 'red'>
/** What the row keeps beyond the wire shape: each landed child's branch and subjects (the notes), the held landings, the deploy in flight. */
/** Where the end stands once its steps begin to pass (`StoredBatch.phase`). */
export type EndPhase =
  /** The automatic end runs its steps: the run's record, written with each outcome it accepts, so a restart between
   *  two steps resumes from this record alone (never from the step rows, which are for show and may hold an earlier
   *  run's or a batch_gate's results). `run`: this run's id. `next`: the index of the next step it owes. `nothing`: it
   *  decided at its start that no thread lands, so the built-in steps skip. `said`: each accepted step's words, for
   *  its report. `resumeTo`: a resumed run's owed step, while the gate runs again alone to bind the release. `gated`:
   *  whether this run accepted a gate's pass (the only ground for that rebind); a round-13 record has no such field,
   *  and its release is bound to its gate as then. A row
   *  from round 12 has none of these, and resumes as it did then. `pair`: the publish and the deploy run side by side
   *  (`bothSteps`), each by its id: `owed` until it ends, then `passed` (or skipped) or `red`. `next` stays on the
   *  first of the two until both have ended, so a restart goes on with the half that is still owed, and only that. */
  | { at: 'steps'; run?: string; next?: number; nothing?: true; said?: Record<string, string>; resumeTo?: number; gated?: boolean; pair?: Pair }
  | { at: 'after-deploy'; deploy: string }
  /** `line` and `ran`: what the end's steps did, kept as the phase became owed, for its report and its words (a
   *  batch_gate run while the word waits writes the step rows, never these). Absent on a row from before them. */
  | { at: 'owed'; line?: string; ran?: string }

/** One landing's each-landing commands still to start, in order (StoredBatch.landingDebts). */
export interface LandingDebt {
  id: string
  commands: string[]
  /** the project the landing went to, for a job's master that runs in no repo: the commands are its ship steps', and run
   *  in its checkout, whatever the batch lands in since */
  projectId?: string
}

export interface StoredBatch {
  masterId: string
  rules: BatchRules
  /** the telemetry of `withLandStep(rules.steps)`, in that order */
  steps: BatchStep[]
  landed: string[]
  held: string[]
  blocked: BatchState['blocked']
  blockedAt?: number
  finishedAt: number | null
  /** when the batch was last all done, with an end of its own or with none: where the next pass's count starts
   *  (shared/batchPass.ts). Never cleared, as `finishedAt` is at the next landing */
  doneAt?: number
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
  /** this end's runs of the ship steps of the other projects it landed in (`otherShips`), each named `ship:<project>:<step>` */
  shipSteps?: BatchStep[]
  /** the project row each thread here landed in, at its landing (`landed`) */
  landedIn?: Record<string, string[]>
  /** the steps the row held when its project's ship steps first took it (`bindShip`): kept, never run */
  priorSteps?: BatchStepSpec[]
  /** the workspace project whose ship steps the list holds now (`bindShip`): a job's master takes the repo it landed in */
  shipOf?: string
  /** the commit this cycle's release pushed, as release.ts names it ("pushed <branch> at <sha>", `releasedCommit`), else
   *  the branch's head as the release left it, read in its own turn at the queue: what a publish ships and what a
   *  deploy of the branch is bound to */
  released?: string
  /** the publish step waits for a Mac that can publish: which, and since when. Kept across a restart, so the time the
   *  board counts from stays the wait's start */
  publishWait?: { version: string; mac: string; since: number }
  /** the Mac half of this version went live and its Windows files were not yet seen on the release: looked at once
   *  the Mac's own pass is over, built here when they are missing (`windowsTail`), and again after a restart */
  winOwed?: { version: string; sha: string; since: number; tries: number; /** this host builds them: no pass of the Mac's is waited for */ here?: true }
  /** the version whose Windows files this host builds beside the Mac's publish, the Mac told to leave them out
   *  (publishWin.ts `ahead`): kept across a restart, which cuts that build, so they are then built from the tag at once */
  winHere?: string
  /** when this cycle's publish asked its Mac: a restart reads the feed until that ask's deadline */
  publishAsked?: number
  /** the ref the deploy trigger was fired with, until the step closes */
  deployRef: string | null
  /** the id that deploy was asked for under, written with deployRef before the trigger fires: its follower closes on that deploy's statuses alone */
  deployId?: string | null
  /** the commit that deploy must build (the one this cycle's release pushed), written with deployRef */
  deployCommit?: string | null
  /** the deploy in flight went unbound (`DeployStatus.unbound`: the box's helpers, or its app, are older than the
   *  commit check): it passes only if the log shows the released commit went live */
  deployUnbound?: string | null
  /** the master was told once in this batch that the box's updater is older than the commit check */
  helpersTold?: true
  /** deploy_watch: the box deploy this master hears the end of, until it ends (kept across the restart the deploy makes); `id` the deploy's own, when its host names one */
  deployWatch: { target: string | null; at: number; id?: string | null } | null
  /** the land step's left-out count at the end, for the done line after a restart */
  leftOut: number
  /** when the master was last told the batch had stalled (checkStalls); movement after it re-arms the watch */
  stallToldAt: number | null
  /** what the master raised that only he can do (needs_you), oldest first; an expired one is dropped at the next write */
  needs: (NeedsYou & { check?: NeedCheck })[]
  needNews?: { id: string; line: string }[]
  /** a batch that came from a job, its rules made under that rule (`jobMaster`): a row without it is from before and is put right once */
  jobRules?: true
  /** the master or the person wrote these steps (batch_rules, batch.setRules with `steps`); false while they are the ones the row started with. A row from before this field reads as stated. */
  stated: boolean
  /** what the batches under this one landed (a sub-master's, and those under it): the landing thread's id to its subjects. The row keeps them, so they outlast an archived sub-master. */
  below: Record<string, string[]>
  /** a branch landed while the end (or batch_gate) held the batch: it is not in what the end's next step would run on, so the end gives way (deferForLanding); cleared when an end starts */
  landedLate?: true
  /** batch_gate's run is out: one lost to a restart is told to call batch_gate again, not to set the rules. `started`
   *  until a step of it begins, then the step (`gate`, `release`). `true` is an older build's mark, written whatever
   *  step its run had reached: what that run did is not known. */
  gateCall?: true | 'started' | 'gate' | 'release'
  /** The end's one saved phase once its steps begin to pass, written in one statement at each change (`setPhase`).
   *  `after-deploy`: the deploy passed, and the steps after it and the last word are owed (a restart runs what is
   *  left, once). `owed`: every step passed and the last word is owed (the archive and "The batch is done"), which
   *  waits while any known thread is not done or its host cannot be read. None: the steps run (their rows and the guard say so) or no end is open. The batch is open while one
   *  stands; it goes when the completion check passes (`finishedAt`) or a landing hands the work to a new cycle. A row
   *  master saved before it carries `afterDeploy`, read into it by `parseRow`. */
  phase?: EndPhase
  /** when each far thread's newest counted landing landed, by its host's clock: an earlier one's receipt that comes
   *  late is counted (its commit kept) and never takes the newer one's branch and subjects */
  farLandedAt?: Record<string, number>
  /** each landing's own each-landing commands not yet started, in order, saved in one write with the landing; each
   *  leaves its landing's list in the write that starts it (`runLandingSteps`); a restart or a pin replays the rest */
  landingDebts?: LandingDebt[]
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

/** Re-exported from @shared/contract-batch for host callers and tests. */
export { PLAN_NEED_ID }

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
  /** The Mac the publish runs on. Throws `PublishWaits` when none that can publish is reachable now (the step waits
   *  for it), any other error when none ever will be (the step fails with its words). */
  resolveMac(sessionId: string): string
  /** That Mac can be told to leave the Windows files to this host (`leaveWindows`); absent where the publish runs on
   *  this very computer, which builds them beside its own app */
  leavesWindows?: (mac: string) => boolean
  /** told when a computer links again: a waiting publish looks at once, not at its next poll */
  onMacs?: (listener: () => void) => () => void
  start(
    sessionId: string,
    args: { sha: string; branch: string; version: string; notes: string; leaveWindows?: true; relay?: true },
    onLine: (line: string) => void,
    /** the Mac `resolveMac` chose: the run is asked of it alone */
    mac?: string
  ): { done: Promise<PublishRun>; stop: () => Promise<void> }
}

/** What the engine needs of the deploy: hostJobs.ts's DeployTrigger on the box, remote/peerDeploy.ts on the Mac. */
export interface DeployLike {
  /** `id`: the deploy's own, which its statuses name (HostJobStatus.id) */
  /** `commit`: the commit the ref must be when the box fetches it (the one the batch released); another builds nothing */
  /** `live`: the batch's check that its master is still there, read before a second request (it throws to stop it) */
  deploy(ref: string, id?: string, commit?: string, live?: () => void): Promise<unknown>
  /** how many times the link to the box has come back in this process (remote/peerDeploy.ts): a follower that saw it
   *  change lost the stream for a while, and an outcome that names no deploy is not known to be its own. Absent on the
   *  box itself, which follows its own files with no link between. */
  seam?(): number
  /** `live`: an answer from the box now, never one kept from before a link dropped (the release's advice reads it) */
  status(opts?: { live?: boolean }): DeployStatus | Promise<DeployStatus>
  subscribe(connection: number, send: (push: HostLogPush) => void): () => void
}

/** A shell step's process: its lines, its exit, and Stop (the process group). */
export interface ShellRun {
  done: Promise<{ code: number | null; signal: string | null }>
  stop: () => void
}

export interface BatchesDeps {
  /** A verified stamp of the machine running this host. Never the fallback from a copied environment. */
  hardware?: string
  /** this host's environment id, stamped on the local children of `batch.get` */
  environmentId?: string
  registry: Pick<SessionRegistry, 'batchChildren' | 'get' | 'getProject' | 'append'> & Partial<Pick<SessionRegistry, 'listProjects' | 'listWorkspaces' | 'rowOf' | 'hasBatchChildren' | 'archivingMaster' | 'masterArchive'>> & {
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
    deliverAgentReport?(sessionId: string, report: { text: string; agentId: string; title: string; status: string; settle?: boolean; settleKey?: string }): void
    /** an outcome of the batch is news: the master reads unread until he looks (docs/agents/read-and-unread.md "Quiet wakes") */
    markUnread?(sessionIds: readonly string[]): void
    /** the batch closed with nothing coming: a master left watching idles (sessions.ts) */
    masterIdle?(sessionId: string): void
    /** the batch is done: a sibling queued `after` this master looks again (scheduler.ts afterState) */
    batchClosed?(masterId: string): void
    onMeta?(listener: (session: SessionMeta) => void): () => void
    /** a thread pinned as a master, or unpinned (sessions.ts `setMaster`) */
    onPin?(listener: (sessionId: string, master: boolean) => void): () => void
    onRemoved?(listener: (sessionIds: string[]) => void): () => void
    /** adopt: an existing root thread takes the master's id (and startedBy when it had none) */
    setBatchMembership?(sessionId: string, masterId: string, opts?: { earlier?: boolean }): void
    /** archive: the fleet's own action over many threads. It removes no resources (I R15). */
    batch?(action: SessionBatchAction, ids: readonly string[]): Promise<SessionBatchResult>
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
  /** whether a checkout holds a script (`scripts/gate.ts`): steps nobody wrote skip a gate or release a project lacks.
   *  Default: the file on disk; an injected `runGate` reads no checkout, so every script counts as there */
  hasScript?: (cwd: string, path: string) => boolean
  queue?: GateQueue
  /** the branch a checkout is on; tests pass their own */
  worktrees?: (sessionId: string) => { identifier: string; branch?: string | null }[]
  branchOf?: typeof branchOf
  /** a ref's commit in a checkout */
  revParse?: typeof revParse
  /** the tag of the last release a commit names (mergeBranch.ts). Default: git's word; none beside an injected `runGate` */
  releaseTagAt?: typeof releaseTagAt
  /** the fast-forward of a held branch at the end (mergeBranch.ts) */
  merge?: typeof fastForwardMerge
  /** a held branch of this host landed at the end as a landing is (mergeReview.ts `landHeld`): fast-forward while
   *  the target still leads to the held commit, else rebased, gated again and merged; `checked` hears the rebased
   *  commit once its step passed and before it merges; `signal` is the engine closing; `atTurn` is called when its
   *  turn at the queue has come, before anything else, and throws when the hold is gone meanwhile. Absent, `merge` alone */
  landHeld?: (
    thread: SessionMeta,
    hold: HeldLanding & { head: string },
    opts: { checked: (head: string) => void; rebased: (head: string) => void; signal: AbortSignal; atTurn?: () => void; live?: () => void }
  ) => Promise<MergeResult & { rebased: boolean }>
  /** the fast-forward of a held branch another host pushed to origin (mergeBranch.ts) */
  mergeFromOrigin?: typeof fastForwardFromOrigin
  /** the project checkout brought up to origin after a child on another host landed there (mergeBranch.ts) */
  fetchFastForward?: typeof fetchFastForward
  /** which of the commits a ref lacks (mergeBranch.ts) */
  missingFrom?: typeof missingFrom
  /** the app's own clean checkout of a commit for a gate step (mergeReview.ts `gateTree`): the gate judges that
   *  commit's files, never the shared checkout's. Absent (tests), the gate runs in the project checkout */
  gateTree?: (cwd: string, sha: string) => Promise<string>
  /** the ship steps of the workspace project a `projects` row files under, read on the job's home (docs/agents/master-threads.md):
   *  null for none. Absent, or on a host that is not the job's home, every batch runs its own rules, as before */
  ship?: (projectId: string, session?: SessionMeta) => ProjectShip | null
  /** why a checkout a step ran in is no longer the commit (mergeBranch.ts `treeMoved`) */
  treeMoved?: typeof treeMoved
  /** the batch's children on other hosts; absent where there are none */
  remote?: RemoteBatchLike
  /** a thread moved between two computers, on this host's own word (remote/sessionMover.ts `move`): move_thread's */
  move?: (p: { sessionId: string; from: string; to: string; byTool: true | 'job'; cwd?: string }) => Promise<{ sessionId: string; to: string }>
  /** where a thread's landing stands while merge_branch still runs for it, else null (mergeReview.ts `landing`): such a child is not done */
  landing?: (sessionId: string) => string | null
  /** the Mac's publish job over the peer link; absent where there is no peer link */
  publish?: PublishLike
  /** the box's deploy trigger (hostJobs.ts `host.deploy`); absent where there is none */
  deploy?: DeployLike
  /** a prototype thread's looks and picks, and the calls that opened its preview (looks.ts `held`): one with looks pinned that watches only its own preview has stopped, and Archive done leaves one showing looks he has not picked from */
  looks?: (sessionId: string) => LooksDoc
  /** the master raised a thing only he can do (needs_you): one notice to his phone (remote/notifier.ts needsYou) */
  needCleared?: (masterId: string, id: string) => void
  /** A release step named its version: the batch's landed threads, as `landed` keys them (`<session>`, or `<host>:<session>`). The ask list's (askList.ts). */
  released?: (version: string, landed: readonly string[]) => void
  needsYou?: (masterId: string, item: NeedsYou) => void
  /** the master's timeline (batchTimeline.ts): each landing, and each step that began or ended */
  timeline?: { landed(masterId: string, sessionId: string, title: string): void; step(masterId: string, step: BatchStep): void }
  /** a release landed (a green publish, a green deploy of a v1.0.N): the installed app fetches it now (releaseAnnounce.ts) */
  announce?: (version: string) => void
  /** this host's running version ("1.0.N"): a publish step found running at boot passed when the host restarted into its version */
  version?: string
  /** what a release has live, read from where an install reads it (shared/releaseFeed.ts `releaseState`): the publish
   *  step asks it before it asks a Mac and before it says failed. Absent (a test, a host kept off the network), the
   *  feed is never read and a failure is a failure */
  releaseState?: (version: string, verifyWindows?: boolean) => Promise<ReleaseState>
  /** the Windows half built on this host from the release's tag when the Mac's publish left it out (publishWin.ts); absent where it cannot be built */
  windowsHalf?: WindowsHalfLike
  /** the Mac's zip built here from its changed blocks, when its publish asks (publishRelay.ts); absent, the Mac sends it whole */
  relay?: PublishRelayLike
  /** ms between two looks while a publish waits for its Mac (PUBLISH_POLL_MS) */
  publishPollMs?: number
  /** ms between two reads of the feed before a publish is called failed (FEED_REREAD_MS) */
  feedRereadMs?: number
  /** ms the Mac's own Windows pass is given after a restart before this host builds the files (WIN_GRACE_MS) */
  winGraceMs?: number
  /** a shell step's process; the default runs `run` through the login shell in `cwd`, its own process group */
  shell?: (run: string, cwd: string, onLine: (line: string) => void) => ShellRun
  now?: () => number
  /** how often at most the `batch` push goes out while a log streams (ms) */
  pushEveryMs?: number
}

const ROW_PREFIX = 'batch:'
/** The board's id of a step another project's ship steps ran in this end: `ship:<project>:<step>` (no spec id has a colon). */
const SHIP_STEP = 'ship:'
/** The most of a step's output a master's report quotes, in bytes: its last part. */
export const STEP_OUTPUT_MAX = 4_000
/**
 * A step's output as a master's report quotes it: the last STEP_OUTPUT_MAX bytes, with every tag broken (`&lt;`), in
 * any case, so a line a command printed can never close the <batch-report> or open a <user-steer> or <master-message>.
 */
export function stepOutput(text: string): string {
  const bytes = Buffer.from(text, 'utf8')
  const tail = bytes.length > STEP_OUTPUT_MAX ? `…${bytes.subarray(bytes.length - STEP_OUTPUT_MAX).toString('utf8').replace(/^\uFFFD+/, '')}` : text
  return sealed(tail).replace(/<(\/?[a-z][\w:-]*)/gi, '&lt;$1')
}
/** Another project a batch landed in: its ship steps, its checkout and the thread whose landing names it (`otherProjects`). */
type OtherProject = { ship: ProjectShip; cwd: string; branch: string | null; projectId: string; session: SessionMeta | null }
const shipStepId = (ship: ProjectShip, stepId: string): string => `${SHIP_STEP}${ship.id}:${stepId}`
/** What a call that needs the engine hears once it is closed (dispose). */
const CLOSED = 'this host is shutting down; ask again once it is back'
/** batch_gate while boot holds every batch (`holdForBoot`) */
const BOOTING = 'this host has just started and is still reading its batches; call again in a moment'
/** How many far landings' commits a row keeps (`farCommits`): the newest, enough for any one batch. */
const FAR_COMMITS_MAX = 64
const DONE = new Set<SessionMeta['status']>(['done'])
const BLOCKS: Partial<Record<SessionMeta['status'], 'errored' | 'stopped' | 'paused'>> = { error: 'errored', stopped: 'stopped', paused: 'paused' }
type BlockWhy = 'errored' | 'stopped' | 'failed' | 'paused' | 'no-turn' | 'interrupted'
/** Why the last word waits on one thread: the one value the completion check carries to the log and the report. */
type Hold = { m: BatchMember; why: BlockWhy | 'unreachable' | 'landing' | 'working' | 'archive'; error?: string }
type MemberLike = { id: string; local?: SessionMeta | null; remote?: { threadType?: string | null; failed?: boolean; stopped?: boolean; kickoff?: boolean; briefIn?: boolean } | null }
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
  // A far thread its host's read says failed (idle after a failed turn): the same, by its host's word.
  if (m.remote?.failed && REMOTE_DONE.has(m.status)) return 'failed'
  // One its host's read says ran its first turn and completed none (its brief in, `kickoff`): as such a thread here,
  // "was stopped" when his Stop ended it, else "ended its turn without completing".
  if (REMOTE_DONE.has(m.status) && (m.remote?.stopped || (m.remote?.kickoff && m.remote.briefIn))) return m.remote?.stopped ? 'interrupted' : 'no-turn'
  const base = BLOCKS[m.status]
  if (base) return base
  if (m.local && m.local.status === 'idle' && noTurn?.(m)) return interrupted?.(m) ? 'interrupted' : 'no-turn'
  return null
}
/** What blocks the end on one thread, in the master's words. */
function blockReason(why: BlockWhy, who: { local?: SessionMeta | null; remote?: unknown }): string {
  switch (why) {
    case 'failed':
      return `failed: ${who.local?.failure?.summary ?? (who.remote ? 'its last turn on its host ended in an error' : 'its last turn ended in an error')}`
    case 'paused':
      return 'is paused: Resume it or remove it'
    case 'no-turn':
      return 'ended its turn without completing: send it a message or remove it'
    case 'interrupted':
      return 'was stopped: send it a message or remove it'
    default:
      return why
  }
}
/** A thread on another host is done when its host said so, or when it went idle (its host reports a settle only after a
 *  turn), and its host does not say a landing still runs for it. */
const REMOTE_DONE = new Set<SessionMeta['status']>(['done', 'idle'])
/** A far host's refusal of an archive at rest (crossHostThreads.ts `thread.archive`): the thread is at work there again. */
const AT_WORK_AGAIN = /so it was not archived$/
/** The connection number the engine subscribes to the deploy log with (never a socket's). */
const DEPLOY_LOG_CONNECTION = -7
/** The connection deploy_watch's one follower subscribes with, for every master that asked. */
const DEPLOY_WATCH_CONNECTION = -8
const PUSH_EVERY_MS = 250
/** How often the stall watch looks (checkStalls). */
export const STALL_CHECK_MS = 60_000


/** Where the master's playbook says the next move (src/shared/playbook): a report names the chapter for its moment. */
export const pointer = (chapter: 'trouble' | 'computers' | 'ending'): string => `(${PLAYBOOK_TOOL_NAME}: ${chapter})`

/** A report's text with its chapter: a failed or blocked one points at trouble unless it names its own. */
export function withPointer(status: 'done' | 'failed' | 'blocked', text: string): string {
  return status === 'done' || text.includes(`(${PLAYBOOK_TOOL_NAME}: `) ? text : `${text} ${pointer('trouble')}`
}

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
/** What a publish or a deploy step tells the loop that runs the steps: go on, or send the gate and the release round
 *  again on a branch that moved (`round`), or stop. */
type ActOutcome = 'next' | 'round' | Exclude<StepsOutcome, 'done'>
/** Whether a publish or a deploy that finds the branch moved may send the gate and the release round again: `blocked`
 *  says why not, `judged` whether a gate of this pass judged the release at all, `left` whether a round is left. */
interface Rounds {
  blocked: string | null
  judged: boolean
  left: boolean
}
/** The setting that puts the publish and the deploy back one after the other: `off`. */
export const SIDE_BY_SIDE_SETTING = 'batch.publishBesideDeploy'
/** How a publish step ends. */
type PublishEnd = 'passed' | 'failed' | 'skipped'

/** How often a publish that waits for its Mac looks again; a computer linking wakes it sooner (`PublishLike.onMacs`). */
export const PUBLISH_POLL_MS = 15_000
/** The feed is read again this often while a publish waits for its Mac: another computer may have published it. */
const FEED_EVERY_POLLS = 20
/** The wait between two reads of the feed before a publish is called failed: GitHub's latest redirect lagged past a
 *  minute for 1.0.485. */
export const FEED_REREAD_MS = 60_000
/** Reads after the first while the release's own files are public and only the feed lags; one when they are not. */
const FEED_REREADS_LIVE = 5
/** How many times this host builds one release's Windows files: a build a restart cut is run once more, a build that fails is not looped. */
const WIN_TRIES = 2
/** After a restart, how long the Mac's own Windows pass is given before this host builds the files itself. */
export const WIN_GRACE_MS = 12 * 60_000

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
  private readonly releaseTagAt: typeof releaseTagAt
  private readonly mergeFromOrigin: typeof fastForwardFromOrigin
  private readonly fetchFastForward: typeof fetchFastForward
  private readonly missingFrom: typeof missingFrom
  private readonly merge: typeof fastForwardMerge
  private readonly shell: NonNullable<BatchesDeps['shell']>
  private readonly now: () => number
  private readonly pushEveryMs: number
  /** one batch_gate, engine run or landing run at a time per master; counted, so a landing run inside another never releases it */
  private readonly gating = new Holds()
  /** The runs of a master's steps in flight, each counted from inside itself for as long as it runs: the end
   *  (`finish`, `continueEnd`), the completion check, batch_gate's run, a landing's commands. Unlike a hold of the
   *  guard it is never handed on, so a guard held with none of these, no deploy followed and no step running is
   *  held by nothing (`freeStuck`). */
  private readonly working = new Holds()
  /** masters whose automatic end is running its steps (`runSteps`): only a step of that end moves the end's phase,
   *  never a batch_gate run by the master while the last word waits */
  private readonly ending = new Set<string>()
  /** the masters whose gating is their own batch_gate call (its end is a report) */
  private readonly gateCalls = new Set<string>()
  /** a gate or release step's place in the gate queue while it waits, per master */
  private readonly waits = new Map<string, GateWait>()
  /** masters whose review is queued behind the current microtask */
  private readonly dirty = new Set<string>()
  /** the blocked reports already delivered: `<child>:<why>` */
  private readonly toldBlocked = new Set<string>()
  /** far threads whose archive the master was told did not go through, per master: told once until that archive goes
   *  through or the thread leaves the batch, however done it reads meanwhile (`tellOwed`) */
  private readonly archiveTold = new Map<string, Set<string>>()
  /** the publish in flight per master, for Stop */
  private readonly publishing = new Map<string, { stop: () => Promise<void> }>()
  /** one publish at a time on this host, across masters (publishLock.ts) */
  private readonly publishLock = new PublishLock()
  /** masters whose release's Windows half is being looked at or built (`windowsTail`): one at a time each */
  private readonly winTails = new Set<string>()
  /** by master: the Mac's zip being built here from its changed blocks (publishRelay.ts), while its publish may want it */
  private readonly relays = new Map<string, RelayRun>()
  /** the builds of a release's files in flight, Windows' and the relayed zip, stopped at dispose */
  private readonly winBuilds = new Set<{ stop: () => void }>()
  /** by master: the Windows files being made here beside its publish, until the release is live and `windowsTail` takes them */
  private readonly winAhead = new Map<string, WinRun>()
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
    this.releaseTagAt = deps.releaseTagAt ?? (deps.runGate ? async () => null : releaseTagAt)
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
      const row = this.rows.get(m.id)
      if (row?.needs.length && this.pruneNeeds(row, m)) this.save(row)
      if (m.masterId && !m.parentId) this.schedule(m.masterId)
    })
    // Pinned again: its batch is reviewed from the pin itself, so a run stopped while it was gone goes on (`review`).
    const offPin = this.deps.registry.onPin?.((id, master) => {
      if (master) this.schedule(id)
      else {
        const row = this.rows.get(id)
        if (row && this.pruneNeeds(row, null)) this.save(row)
      }
    })
    const offRemoved = this.deps.registry.onRemoved?.((ids) => {
      for (const [masterId, row] of this.rows) {
        if (ids.includes(masterId) && this.pruneNeeds(row, null)) this.save(row)
        this.schedule(masterId)
        // A deleted child leaves the board now: its last state still named
        // it, and the review saves (and pushes) only when the block moves.
        if (ids.some((id) => this.listed.get(masterId)?.has(id))) this.touch(row)
      }
    })
    this.detach = () => {
      offMeta?.()
      offPin?.()
      offRemoved?.()
      this.detach = null
    }
    return this.detach
  }

  /**
   * The host has just started and boot has not looked at the saved rows yet (`resumeAfterBoot`, which runs once the
   * threads cut by the shutdown are resumed): until it has, every batch's guard is held. A row may hold an end cut
   * between two steps, a deploy to follow or a step lost with the old process, and only boot's look knows which. A
   * thread that settled in that gap once had its batch reviewed first: the review took the saved run for one his
   * returned master left, asked for the deploy a second time and followed it, boot followed it too, and one of the
   * two holds was never let go (release 547). Reviews that come meanwhile are kept (`dueUnderGuard`) and run after.
   * The hold has a limit: a boot resume that has not ended in `maxMs` (a thread that never comes back) must not hold
   * every batch for the life of the process, so the look runs then, once, and the log says so.
   */
  holdForBoot(maxMs = BOOT_HOLD_MS): void {
    this.gating.all = true
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null
      if (this.disposed || !this.gating.all) return
      console.log(`[batch] the boot resume has not ended in ${formatDuration(maxMs)}: the batches are looked at now`)
      const look = this.resumeAfterBoot()
      // The look the host asks for when its resume does end is this one: it does not run twice.
      this.bootLooked = true
      look.catch((err) => console.log(`[batch] resume: ${err instanceof Error ? err.message : String(err)}`))
    }, maxMs)
    this.bootTimer.unref?.()
  }
  private bootTimer: NodeJS.Timeout | null = null
  /** batches a landing reached under boot's hold: their end steps reopen at the look (`reopen`) */
  private readonly reopenAtBoot = new Set<string>()
  /** boot's look ran at the hold's limit (`holdForBoot`) */
  private bootLooked = false

  /** After the BootResumer: a deploy that was running when this process
   *  restarted (the deploy restarts the box's service) is closed from the
   *  trigger's files, or followed on, and the rest runs; a publish, a gate,
   *  a release or a shell step in flight is lost with the process and its
   *  step says so. The land step is no process: it is open from the first
   *  landing until the end closes it, so one found open lost nothing, and
   *  the end stays (or is again) armed for it. A batch the restart left
   *  with nothing to move it is looked at once. */
  async resumeAfterBoot(): Promise<void> {
    if (this.disposed || this.bootLooked) return
    if (this.bootTimer) clearTimeout(this.bootTimer)
    this.bootTimer = null
    // Boot's look is this pass over the rows, in one stretch: each run it starts takes its own hold before the next
    // review can run.
    this.gating.all = false
    if ([...this.rows.values()].some((r) => r.deployWatch)) this.followWatch()
    /** rows whose publish boot told the master about: the end waits for his rules call, and is not started again here */
    const publishTold = new Set<string>()
    for (const row of this.rows.values()) {
      const master = this.deps.registry.get(row.masterId)
      if (this.pruneNeeds(row, master)) this.save(row)
      // A landing under boot's hold reset no step (`reopen`). Its batch's end steps reopen now, before anything
      // below reads them, as a landing's always did: a step the restart cut is run again by the cycle the landing
      // armed (not called lost, not waited on, not followed on the feed), and that cycle starts from pending steps.
      // The one row left as it is holds a deploy to follow: the box is still updating, and the end gives way to the
      // landing once the deploy has ended (`landedLate`).
      if (this.reopenAtBoot.has(row.masterId)) {
        const running = this.byKind(row, 'deploy')
        if (!(running && this.step(row, running.id).status === 'running' && row.deployRef)) {
          this.reopen(row)
          this.save(row)
        }
      }
      const publish = this.byKind(row, 'publish')
      // A publish that waited for its Mac when the host went down waits on: the end resumes at it (the run's record
      // owes it), and its board line keeps the wait's start.
      if (publish && this.step(row, publish.id).status === 'running' && row.publishWait && row.phase?.at === 'steps' && this.runRecord(row) && master && !this.gone(row.masterId)) {
        this.gating.add(row.masterId)
        this.logLine(row, publish.id, `== host restarted while the publish waited for ${row.publishWait.mac}; it waits on`)
        void this.resumeSteps(row)
        continue
      }
      // A Windows half owed when the host went down (its build cut, or not yet looked at) is looked at again.
      // A publish step still running holds its own wait for them (`publishLostAtBoot`, `passLive`).
      if (row.winOwed && master && !(publish && this.step(row, publish.id).status === 'running')) {
        const owed = row.winOwed
        const stepId = publish?.id ?? 'publish'
        const project = this.homeOf(master)
        // The Mac's own pass is given the rest of its time first (`windowsTail`).
        if (project && owed) void this.windowsTail(master, row, stepId, project.cwd)
      }
      // The publish and the deploy were out side by side, and the restart (the deploy's own, as a rule) cut one of them
      // or both: the run goes on with what its record says is owed (`bothSteps`).
      if (this.runRecord(row)?.pair) {
        // Gone on with already, by a review that came before this look.
        if (this.working.has(row.masterId)) continue
        this.gating.add(row.masterId)
        void this.resumeSteps(row)
        continue
      }
      // The two were out when a landing took the end's place: the deploy is followed below, and the publish, held
      // before a Mac made anything of it, is the next cycle's.
      if (row.deployRef && publish && [publish, this.byKind(row, 'deploy')].every((s) => s && this.step(row, s.id).status === 'running')) this.reset(row, publish.id)
      if (publish && this.step(row, publish.id).status === 'running') {
        if (row.version && this.deps.version === row.version) {
          // The Mac restarted into the release its own publish step made: the step is done, the rest waits for a message.
          this.end(row, publish.id, 'passed', `v${row.version} published; this host restarted into it`)
          // Its Windows files, when the restart came during the wait for them, are looked at once more.
          const cwd = this.homeOf(master)?.cwd
          if (row.winOwed && master && cwd) void this.windowsTail(master, row, publish.id, cwd)
          // The steps after it wait for a rules call: the end stops here.
          delete row.phase
          this.save(row)
          if (master) this.tell(master, 'done', `The batch's publish of v${row.version} landed and this host restarted into it; the steps after it did not run. Call batch_rules to run the end of the batch again if the rules name a deploy.`)
          publishTold.add(row.masterId)
          continue
        }
        // The process that asked the Mac is gone: the feed says how the publish ended (publishLostAtBoot).
        publishTold.add(row.masterId)
        delete row.publishWait
        // The run ended with its process, and nothing runs the steps after this one: its record goes now, not when
        // the feed has answered. Kept, a review in that wait took it for a run to go on with and asked the Mac again.
        if (row.phase) this.setPhase(row, null)
        if (master && row.version && this.deps.releaseState) {
          void this.publishLostAtBoot(master, row, publish.id)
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
      }
      // Any other step running at the restart (a shell command, the gate,
      // the release) is lost with the process: failed, the master told, so
      // the batch never stays open on a step nobody runs. A deploy is the
      // one step the host can follow after a restart (below).
      // An each-landing command still waiting in line (queued, and owed by a landing: it leaves its landing's debt in the
      // write that starts it) never started: it is pending again, not lost, and the replay runs it. One that started is
      // lost below, and a landing that still owes it runs it again.
      const owedQueued = row.steps.filter((s) => s.status === 'running' && s.detail.startsWith('queued') && (row.landingDebts ?? []).some((d) => d.commands.includes(s.id)))
      for (const s of owedQueued) this.reset(row, s.id)
      if (owedQueued.length) this.save(row)
      // The same for a landing's command in a project beside the batch's (`shipRow`): queued, it is still owed; begun, it
      // is lost and said. An end's own other projects and a batch_gate's are read again by their own runs.
      if (!row.phase && !row.gateCall)
        for (const s of (row.shipSteps ?? []).filter((x) => x.status === 'running')) {
          if (s.detail.startsWith('queued')) this.reset(row, s.id)
          else {
            this.end(row, s.id, 'failed', 'the host restarted during the step')
            if (master) this.tell(master, 'failed', `The step "${s.name}" was running after a landing when this host restarted, and that run is lost. The next landing there runs it again.`)
          }
          this.save(row)
        }
      const lostAll = row.steps.filter((s) => s.status === 'running' && s.kind !== 'deploy' && s.kind !== 'publish' && s.kind !== 'land')
      const lost = lostAll.at(-1)
      // A landing's command lost (each-landing) is its landing's, not the end's: told once below, it leaves the saved end
      // standing, and the other landings' lists stay due for that end to drain.
      const endLost = lostAll.some((s) => this.specs(row).find((x) => x.id === s.id)?.when !== 'each-landing')
      // A step lost while the last word was owed is the master's own batch_gate run (the end's steps had all run): its
      // loss is told, and the end's owed word stands, so boot still goes to the completion check below.
      const manualLost = !!lost && !!row.gateCall && row.phase?.at === 'owed'
      for (const s of lostAll) {
        this.end(row, s.id, 'failed', 'the host restarted during the step')
        // A step that waited in its repo's line kept its place there (gateQueue.ts `keepIn`); failed here, it will not
        // come back for it, so the runs behind it go now.
        this.queue.forgetPlace(stepRunKey(row.masterId, s.id))
      }
      if (lost) {
        this.save(row)
        if (master) this.tell(master, 'failed', `The batch's step "${lost.name}" was running when this host restarted, and that run is lost. ${this.afterLost(row, lost)}`)
      }
      // batch_gate's run did not survive the restart: told once (above, when a step of it was running; here, when it
      // was still taking origin in and no step had begun), and the mark goes with the telling, so a later step of the
      // end lost to a restart is never told to call batch_gate.
      if (row.gateCall) {
        // "Nothing ran" only when the mark proves no step of the run began; else the run ended before its report, and
        // what it did (a release may already be on origin) is not known here.
        if (!lost && master)
          this.tell(
            master,
            'failed',
            row.gateCall === 'started'
              ? `Your ${BATCH_GATE_TOOL_NAME} run was cut off by a restart before its gate began, and nothing ran. Call ${BATCH_GATE_TOOL_NAME} again.`
              : `Your ${BATCH_GATE_TOOL_NAME} run ended before its report reached you (${row.gateCall === true ? 'this host restarted during it, and an older build does not say which of its steps began' : `this host restarted after its ${row.gateCall} began`}), so its outcome is not known here: a release it made may already be on origin. Read the batch's gate and release rows and origin's tags before calling ${BATCH_GATE_TOOL_NAME} again.`
          )
        delete row.gateCall
        this.save(row)
      }
      const deploy = this.byKind(row, 'deploy')
      if (row.phase) {
        const phase = row.phase
        // A deploy the end handed off is followed below; the end's phase stays with it.
        const following = phase.at === 'steps' && !!deploy && this.step(row, deploy.id).status === 'running'
        // The end stood where its phase says when the host went down. Unless a step was lost above, a landing armed a
        // new cycle (which runs it all again) or the batch had finished, it goes on from there, once: an owed last word
        // straight to the completion check, an after-deploy phase to the steps still left after the deploy, and steps
        // with none running to the steps still left.
        // A batch he unpinned or archived is not dispatched, and keeps its phase for a pin again.
        if (this.gone(row.masterId) && !following) continue
        if (master && (!endLost || manualLost) && !row.armed && !row.finishedAt && !following) {
          if (phase.at === 'steps') {
            this.gating.add(row.masterId)
            this.logLine(row, this.landId(row), "== host restarted between two of the end's steps; they run on from where they stood")
            void this.resumeSteps(row)
            continue
          }
          if (phase.at === 'owed') {
            this.gating.add(row.masterId)
            this.working.add(row.masterId)
            void this.thenPhase(master, row).finally(() => {
              this.working.delete(row.masterId)
              this.letGo(row)
            })
            continue
          }
          if (deploy && deploy.id === phase.deploy && this.step(row, deploy.id).status === 'passed') {
            this.gating.add(row.masterId)
            this.logLine(row, deploy.id, '== host restarted; the steps after the deploy run now')
            void this.stepsAfterDeploy(row, deploy, true)
            continue
          }
        }
        if (!following) this.setPhase(row, null)
      }
      if (!deploy || this.step(row, deploy.id).status !== 'running' || !row.deployRef) continue
      this.gating.add(row.masterId)
      this.logLine(row, deploy.id, `== host restarted; following the deploy of ${row.deployRef}`)
      void this.followDeploy(row, deploy, true)
    }
    for (const row of this.rows.values()) {
      const id = row.masterId
      if (this.gating.has(id) || publishTold.has(id)) continue
      if (this.hostChecks.has(id)) this.schedule(id)
      else if (row.armed) {
        const members = this.members(id)
        // Every armed row is looked at once, whatever its land step says: a thread here still out reviews it when it
        // settles, and a blocked one was told why. A thread on another host is not taken by what was last seen of it:
        // its settle may have been sent while this host was down, so the review reads its host afresh.
        if (!members.length || !members.every((m) => !m.local || this.memberDone(m))) continue
        if (members.some((m) => m.remote)) this.hostChecks.add(id)
        this.schedule(id)
      }
    }
    this.reopenAtBoot.clear()
    // The reviews that came while boot held every batch run now; one whose guard a run above holds waits for it to
    // let go (`letGo`), and a lost publish's batch waits for his rules call, as above.
    for (const id of [...this.dueUnderGuard]) {
      if (this.gating.has(id)) continue
      this.dueUnderGuard.delete(id)
      if (!publishTold.has(id)) this.schedule(id)
    }
  }

  /** What follows a step lost to a restart, in the words the master is
   *  told: a step that runs after each landing runs after the next one; an
   *  armed end runs by itself; otherwise only a rules call runs it again. */
  private afterLost(row: StoredBatch, lost: BatchStep): string {
    if (this.specs(row).find((s) => s.id === lost.id)?.when === 'each-landing') return 'It runs again after the next landing.'
    // A release can push its tag and then still be packing when the process ends: that tag may be on origin already.
    if (row.gateCall && lost.kind === 'release')
      return `It was your ${BATCH_GATE_TOOL_NAME} run, and its release may already be on origin (it pushes its tag before it returns): read origin's tags and the batch's release row before calling ${BATCH_GATE_TOOL_NAME} again.`
    if (row.gateCall) return `It was your ${BATCH_GATE_TOOL_NAME} run: call ${BATCH_GATE_TOOL_NAME} again.`
    if (row.armed) return "The batch's end runs again once every thread is done."
    return `Set the rules again with ${BATCH_RULES_TOOL_NAME} (the same steps will do) to run the batch's end again.`
  }

  // ── reads ────────────────────────────────────────────────────────────

  /** Preserve the engine's safety checks. Do not ask for a retry of a
   * child that landed or a failure from a batch that already ended. */
  private visibleBlock(row: StoredBatch): BatchState['blocked'] {
    const block = row.blocked
    if (!block || !['errored', 'failed', 'stopped', 'interrupted'].includes(block.why)) return block
    const at = row.blockedAt ?? 0
    if (row.finishedAt != null && at <= row.finishedAt) return null
    const landing = row.landedAt?.[block.sessionId]
    if (landing && row.landed.includes(block.sessionId) && at <= landing) return null
    return block
  }

  private landingTimes(row: StoredBatch, ids: string[]): Pick<BatchState, 'landedAt'> {
    return ids.length ? { landedAt: Object.fromEntries(ids.map(id => [id, row.landedAt?.[id] ?? 0])) } : {}
  }

  /** The live state: the persisted steps and landings, the pending children from the sessions table. */
  get(masterId: string): BatchState {
    const row = this.row(masterId)
    resolveSteps(row.steps, row.finishedAt, this.specs(row))
    // A read writes nothing: the steps his project holds are shown over the row, which the next set or end binds.
    const bound = this.shipView(row)
    const members = this.members(masterId)
    const ids = members.map((m) => m.id)
    this.listed.set(masterId, new Set(ids))
    const known = (id: string): boolean => ids.includes(id) || (!isRemoteAgentId(id) && !!this.stored(id))
    const landed = row.landed.filter(known)
    return {
      masterId,
      rules: { ...row.rules, steps: bound.rules.map((s) => ({ ...s })) },
      steps: [...bound.steps, ...(row.shipSteps ?? [])].map((s) => ({ ...s, log: [...s.log], ...(s.progress ? { progress: { ...s.progress } } : {}) })),
      landed,
      ...this.landingTimes(row, landed),
      landedCount: row.landed.length,
      pending: ids.filter((id) => !row.landed.includes(id)),
      held: row.held.filter(known),
      blocked: this.visibleBlock(row),
      done: members.filter((m) => this.archivable(m)).map((m) => m.id),
      finishedAt: row.finishedAt,
      needs: this.openNeeds(row),
      // The board shows no row he archived by hand on its host (`byHand`): it comes back with his restore (I R6-S3).
      children: members.filter((m) => !m.remote?.byHand).map((m) => ({
        sessionId: m.sessionId,
        environmentId: m.environmentId ?? this.deps.environmentId ?? 'local',
        title: m.title,
        status: m.status,
        ...(m.local?.agentAsks ? { asks: true } : {}),
        ...(this.busyAtRest(m) ? { busy: true } : {}),
        threadType: m.local?.threadType ?? m.remote?.threadType ?? null,
        provider: m.local?.provider ?? m.remote?.provider ?? '',
        model: m.local?.model ?? m.remote?.model ?? '',
        ...(m.local?.reasoning ?? m.remote?.reasoning ? { reasoning: m.local?.reasoning ?? m.remote?.reasoning } : {}),
        ...(m.remote ? { seenAt: m.remote.seenAt, linkDown: this.unreachable.get(masterId)?.has(m.remote.environmentId) ?? false } : {})
      }))
    }
  }

  /**
   * What a watching master's status line says of its batch: the thread that blocks it, else the step that runs. The
   * same row, steps and block `get` answers with, and no member: a master's row is decorated on every push and every
   * `registry.get` of it, and listing the batch there decorated each of its threads each time (210 for one line).
   * The blocked thread's title is read only when one blocks, and from that thread alone: its stored row here, its
   * record for one on another computer (a blocked batch stays blocked for as long as its master is looked at).
   */
  reasonOf(masterId: string): { blocked: BatchState['blocked']; who?: string; running: Pick<BatchStep, 'name' | 'startedAt'> | null } {
    const row = this.row(masterId)
    resolveSteps(row.steps, row.finishedAt, this.specs(row))
    const blocked = this.visibleBlock(row)
    if (blocked) {
      const id = blocked.sessionId
      const who = this.stored(id)?.title ?? this.deps.remote?.children(masterId).find((r) => encodeAgentId(r.environmentId, r.sessionId) === id)?.title
      return { blocked, ...(who !== undefined ? { who } : {}), running: null }
    }
    // The steps as `get` shows them (his project's over the row's) keep each step's state from the row and add none
    // that runs: with nothing running in the row there is nothing to name, and his project's steps are not read.
    const any = (steps: readonly BatchStep[]): boolean => steps.some((s) => s.status === 'running')
    if (!any(row.steps) && !any(row.shipSteps ?? [])) return { blocked: null, running: null }
    const running = runningStep([...this.shipView(row).steps, ...(row.shipSteps ?? [])])
    return { blocked: null, running: running ? { name: running.name, ...(running.startedAt ? { startedAt: running.startedAt } : {}) } : null }
  }

  /**
   * A thread's row as stored, undecorated, for a read of what the row itself holds (its scope, its link, its project,
   * whether it is a master, archived or there at all). `registry.get` decorates, and a watching master's decoration
   * reads its batch: the engine asked it of its own master on every `row()`.
   */
  private stored(id: string): SessionMeta | null {
    return this.deps.registry.rowOf ? this.deps.registry.rowOf(id) : this.deps.registry.get(id)
  }

  /**
   * The batch's steps and needs-you items as held, or as stored for a batch the engine has not loaded, without
   * loading it: no row is kept, nothing is listed and no thread is read (reading a batch's threads decorates them,
   * and decorating a watching master loads its batch), so the stall watch and the pushes are what they were before
   * the read. For a reader that must change nothing (the menu bar's brief, mastersBrief.ts).
   */
  peek(masterId: string): Pick<BatchState, 'steps' | 'needs' | 'landed' | 'landedAt' | 'landedCount' | 'finishedAt' | 'doneAt' | 'blocked'> {
    const row = this.rows.get(masterId) ?? parseRow(this.deps.store.getSetting(`${ROW_PREFIX}${masterId}`)) ?? freshRow(masterId)
    resolveSteps(row.steps, row.finishedAt, this.specs(row))
    // `landed` as stored, in landing order: the reader names the threads it still knows (mastersMenu.ts `landedOf`).
    return { steps: [...row.steps, ...(row.shipSteps ?? [])], needs: this.openNeeds(row), landed: row.landed, ...this.landingTimes(row, row.landed), landedCount: row.landed.length, finishedAt: row.finishedAt, ...(row.doneAt ? { doneAt: row.doneAt } : {}), blocked: this.visibleBlock(row) }
  }

  /**
   * When the batch was last all done, for a reader on the hot path (a master's row is decorated on every push):
   * the row in memory, else the stored one read once. Null for a batch that has never rested.
   */
  passFloor(masterId: string): number | null {
    const loaded = this.rows.get(masterId)
    if (loaded) return loaded.doneAt ?? loaded.finishedAt ?? null
    let kept = this.floors.get(masterId)
    if (kept === undefined) {
      const row = parseRow(this.deps.store.getSetting(`${ROW_PREFIX}${masterId}`))
      kept = row?.doneAt ?? row?.finishedAt ?? null
      this.floors.set(masterId, kept)
      if (this.floors.size > 500) this.floors.delete(this.floors.keys().next().value!)
    }
    return kept
  }

  /** `passFloor` of the batches not loaded. */
  private readonly floors = new Map<string, number | null>()

  /**
   * The threads this batch landed that are archived now, each dated by its landing. Not by `updatedAt`: every patch
   * of a thread moves that to now, archiving too, so by it each thread of an Archive done would be work of the pass
   * that follows. By the batch's own landing record, so a thread archived unfinished never stands for a landing; a
   * landing on another host (`<host>:<id>`) names no thread here. A landing whose time was not kept takes the
   * thread's start, which no landing comes before.
   */
  archivedLandings(masterId: string): { id: string; title: string; at: number }[] {
    const { landed, landedAt } = this.peek(masterId)
    return landed.flatMap((id) => {
      const s = this.deps.registry.get(id)
      return s?.archived && s.masterId === masterId && !s.parentId ? [{ id: s.id, title: s.title, at: landedAt?.[id] || s.createdAt }] : []
    })
  }

  /** Nothing of the batch is live, as a pass counts it (shared/batchPass.ts): every thread done, or at rest failed or
   *  stopped. A paused thread is live, and so is one on a host out of reach, which may work unseen. */
  private atRest(masterId: string, members: BatchMember[]): boolean {
    const down = this.unreachable.get(masterId)
    return members.every((m) => {
      if (m.remote && down?.has(m.remote.environmentId)) return false
      if (this.memberDone(m)) return true
      const why = blockOf(m, (x) => this.noTurn(x), (x) => this.interrupted(x))
      return !!why && why !== 'paused'
    })
  }

  /**
   * The batch is at rest with no end to run now (all done, or held by a thread failed or stopped): note when, once a rest. A later review of the same rest moves the
   * time only when a thread here has worked since; never set behind a thread's own last work, so one rest asks once.
   */
  private restAt(row: StoredBatch, members: BatchMember[]): void {
    if (!members.length) return
    const last = Math.max(0, ...members.map((m) => m.local?.updatedAt ?? 0))
    if (row.doneAt && row.doneAt >= last) return
    row.doneAt = Math.max(this.now(), last)
    this.save(row)
  }

  /** The ETA and archive checks use the same local refs and target. A
   * build's type alone says nothing about whether it still has commits. */
  async branchState(thread: SessionMeta): Promise<'ahead' | 'landed' | 'missing' | 'unknown'> {
    if (this.deps.store.getSetting(NO_MERGE_PREFIX + thread.id) !== null) return 'missing'
    if (thread.openedRepos?.length) {
      // A read has no work to land. A clean first checkout cannot speak
      // for a pending side fix, or for the repo where the thread started.
      let state: 'landed' | 'missing' | 'unknown' = 'missing'
      for (const repo of thread.openedRepos) {
        if (repo.mode !== 'write' || !repo.branch) continue
        const current = await landingState(repo.base, repo.target, repo.cwd, [repo.branch])
        if (current === 'ahead') return current
        if (current === 'landed') state = current
      }
      if (thread.scope === 'work') return state
      const primary = await this.branchState({ ...thread, openedRepo: undefined, openedRepos: undefined })
      return primary === 'missing' ? state : primary
    }
    const opened = thread.openedRepo
    const project = thread.projectId ? this.deps.registry.getProject(thread.projectId) : null
    const repo = opened?.base ?? project?.cwd ?? thread.cwd
    const target = opened?.target ?? project?.branch ?? await defaultBranchOf(repo)
    if (!target) return inPlainFolder(thread.id) ? 'missing' : 'unknown'
    const trees = this.deps.worktrees?.(thread.id) ?? []
    const names = trees.flatMap(r => r.branch ? [r.branch] : [])
    names.push(worktreeSlug(thread.title))
    return landingState(repo, target, opened?.cwd ?? trees[0]?.identifier ?? thread.cwd, names)
  }

  /** Holds belong to the master. The member's host inspects its own Git refs. */
  archiveHeld(masterId: string, id: string): boolean {
    const row = this.rows.get(masterId) ?? parseRow(this.deps.store.getSetting(ROW_PREFIX + masterId))
    return !!row?.held.includes(id) && !row.landed.includes(id)
  }

  archiveLanding(id: string): boolean {
    return !!this.deps.landing?.(id)
  }

  archiveFarIds(masterId: string): string[] {
    return (this.deps.remote?.children(masterId) ?? []).map(r => encodeAgentId(r.environmentId, r.sessionId))
  }

  archiveMember(id: string, request: MemberRequest): Promise<ArchiveCheck> {
    if (!this.deps.remote?.archiveMember) throw new Error('Reconnect the other computer before archiving this batch.')
    return this.deps.remote.archiveMember(id, request)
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
    // THE SAVED MEMBERSHIP IS THE BATCH'S ONE ANSWER (I R7-S1, R7-S2): a far thread he archived by hand (`byHand`)
    // stays a member here — its hold still lands, and its host is still read. The flag decides only what the board
    // shows (`get`), what Archive done picks (`archivable`, `archiveAll`) and whether its work holds the end
    // (`memberDone`, `atWork`).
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

  /** A child whose turn is over while its landing, or a subagent under it, still works (`BatchChild.busy`). */
  private busyAtRest(m: BatchMember): boolean {
    if (!REMOTE_DONE.has(m.status as SessionMeta['status'])) return false
    return m.local ? !!this.deps.landing?.(m.sessionId) || !!m.local.treeHasLiveWork : !!m.remote?.landing
  }

  /** Whether the master or he wrote the rules (StoredBatch.stated): a successor carries only steps someone wrote (masterSuccessor.ts). */
  stated(masterId: string): boolean {
    return this.row(masterId).stated
  }

  /** The rules as they stand. */
  rules(masterId: string): BatchRules {
    const row = this.row(masterId)
    return { ...row.rules, steps: this.shipView(row).rules.map((s) => ({ ...s })) }
  }

  /** Set some or all of the rules (the `batch_rules` tool, `batch.setRules`).
   *  A steps list keeps the telemetry of every step whose id and kind stay. */
  setRules(masterId: string, patch: Partial<BatchRules>, by: RulesBy = 'person'): BatchState {
    const row = this.row(masterId)
    this.bindShip(row)
    const next = BatchRulesSchema.parse({ ...row.rules, ...patch })
    if (next.summary !== undefined && !next.summary.trim()) delete next.summary
    const job = this.jobMaster(masterId)
    // A project with ship steps holds every master to them, his own press on the batch too: they are set on the project.
    const ship = this.ownShip(this.deps.registry.get(masterId))
    const problem = stepsProblem(next.steps) ?? (ship ? (patch.steps ? shipStepsProblem(next.steps, ship, by) : null) : job ? jobBatchProblem(next, row.rules.steps, by) : null)
    if (problem) throw new Error(problem)
    if (job && patch.startAgainAfter !== undefined) throw new Error("a job's thread is not started again on another computer yet: leave startAgainAfter out")
    // His rules the same as they stand change nothing and arm nothing: a Save that only checked them must not run the end
    // again. The master's own batch_rules call, even with the same steps, is its hand re-run.
    const same = by === 'person' && JSON.stringify(next) === JSON.stringify(row.rules)
    // The start-again rule is no step: setting it alone runs no end again.
    const stepsAlike = JSON.stringify({ ...next, startAgainAfter: undefined }) === JSON.stringify({ ...row.rules, startAgainAfter: undefined })
    if (next.startAgainAfter === undefined) delete next.startAgainAfter
    row.rules = next
    // Only a list of steps states them: a summary or a `then` alone leaves the steps the row started with.
    if (patch.steps) row.stated = true
    row.steps = reconcileSteps(row.steps, withLandStep(next.steps))
    const ruleAlone = 'startAgainAfter' in patch && Object.keys(patch).every((k) => k === 'startAgainAfter')
    if (!same && !(stepsAlike && ruleAlone)) row.armed = true
    this.save(row)
    this.schedule(masterId)
    return this.get(masterId)
  }

  /** Is the batch still the master's business: children exist and the
   *  engine has not run on them all done (sessions.ts keeps such a master
   *  `watching` instead of `idle`). */
  open(masterId: string): boolean {
    // The end stands past its steps (saved, `phase`: the rest after a deploy, or the last word, owed): open whatever the
    // members and the guard say, until the completion check has passed or a landing hands the work to a new cycle. A
    // successor keeps such a master.
    // Read without making a row: open() is asked of threads that are no master too.
    const saved = this.rows.get(masterId) ?? parseRow(this.deps.store.getSetting(`${ROW_PREFIX}${masterId}`))
    if (saved?.phase && !saved.finishedAt) return true
    if (!this.hasMembers(masterId)) return false
    // Its own hold: boot's hold on every batch says nothing of this one.
    if (this.gating.own(masterId)) return true
    // The row's own word first: the threads are listed (each decorated) only when it does not settle it.
    const row = this.row(masterId)
    return row.armed || row.steps.some((s) => s.status === 'running') || !this.allDone(this.members(masterId))
  }

  /** Whether `members` would name any thread, here or on another host, with none decorated. */
  private hasMembers(masterId: string): boolean {
    const here = this.deps.registry.hasBatchChildren?.(masterId) ?? batchChildren(this.deps.registry, masterId).length > 0
    return here || (this.deps.remote?.children(masterId).length ?? 0) > 0
  }

  /** The masters here whose batch is open (open()): the status watch's list (boardDigest.ts tellStale). */
  openMasters(): string[] {
    return [...this.rows.keys()].filter((id) => this.batchOpen(id))
  }

  /** Whether one id is among `openMasters()`, asked of that batch alone: a forecast asks it at every look (eta/host.ts). */
  batchOpen(id: string): boolean {
    if (!this.rows.has(id)) return false
    const master = this.stored(id)
    return !!master?.isMaster && !master.archived && this.open(id)
  }

  /** Whether a thread is a master of its own whose batch is not finished: the batch above does not end on it
   *  (`done`), and its expected time is that batch's, never its own turn's (eta/host.ts). */
  subBatchOpen(meta: SessionMeta): boolean {
    return isSubMaster(meta) && this.subOpen(meta.id)
  }

  /** A master's batch still needs it: open, or stopped on a red end step. A successor neither archives such a
   *  master nor reads its batch as closed (masterSuccessor.ts), as the batch above reads a sub-master. */
  unfinished(masterId: string): boolean {
    return this.subOpen(masterId)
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
  owesChecks(masterId: string, thread: LandFacts & { id: string }): number | null {
    const row = this.rows.get(masterId)
    if (!row || row.rules.land === 'all-at-once') return null
    if (!canLand(thread) || landsNoBranchHere(thread)) return null
    if (!row.landed.includes(thread.id)) return 0
    return row.landedAt?.[thread.id] ?? Infinity
  }

  /** Whether the batch counted a landing of this thread, however the batch lands. */
  hasLanded(masterId: string, threadId: string): boolean {
    return !!this.rows.get(masterId)?.landed.includes(threadId)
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
    // One he archived by hand on its host is shelved, whatever its last recorded status: no live thread of the batch.
    if (m.remote?.byHand) return false
    if (m.status === 'watching' && m.local && isPrototype(m)) return this.protoAtWork(m.local)
    // A far prototype by its own host's word, where that host gives it.
    if (m.status === 'watching' && m.remote?.prototype) return m.remote.prototype.atWork !== false
    return AT_WORK.has(m.status)
  }

  /** Whether a child of the batch on another host waits to start there (sessions.ts pauseRun: the master's Pause is kept). */
  farQueued(masterId: string): boolean {
    return (this.deps.remote?.children(masterId) ?? []).some((r) => r.status === 'queued')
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
    // The Windows files being made beside it end now and their claim is let go, not once the feed has been read. A
    // release already live has taken them (`windowsTail`): Stop then ends the step's wait, and they still go on.
    this.dropAhead(masterId)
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
                  : !fencedSession(master) && protectedBatchThread(s)
                    ? "a job's thread started it, or its sends wait for his press, so this master cannot take it; leave it where it is"
                    : null
      if (why) {
        refused.push({ sessionId: id, why })
        continue
      }
      try {
        if (s!.masterId !== masterId) this.deps.registry.setBatchMembership?.(id, masterId)
      } catch (err) {
        // The fence's word (sessions.ts `assertBatchScope`): a thread of another job, or of none.
        refused.push({ sessionId: id, why: (err instanceof Error ? err.message : String(err)).replace(/^refused: /, '') })
        continue
      }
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

  /**
   * A new Work master takes in the threads it started before its pin (sessions.ts `bringIn` picks them, inside its
   * fence; `setBatchMembership` checks the fence again). Unlike `adopt` this opens no end: work done before the pin
   * runs no step and sends the master no report, so a pin wakes nobody. A thread that would hold the batch now (failed,
   * stopped, paused, no completed turn) stays out: the engine would tell the master to fix it, a turn nobody asked for.
   * A thread still at work joins, and the batch ends on it as on any other. Returns the ids that joined.
   */
  joinEarlier(masterId: string, sessionIds: readonly string[]): string[] {
    const master = this.deps.registry.get(masterId)
    if (this.disposed || !master?.isMaster || master.parentId || master.masterId || sessionScopeOf(master) !== 'work') return []
    const joined: string[] = []
    for (const id of new Set(sessionIds)) {
      const s = this.deps.registry.get(id)
      if (!s || s.id === masterId || s.parentId || s.isMaster || s.archived || s.masterId) continue
      if (blockOf(this.asMember(s), (m) => this.noTurn(m), (m) => this.interrupted(m))) continue
      try {
        this.deps.registry.setBatchMembership?.(id, masterId, { earlier: true })
      } catch {
        continue
      }
      if (this.deps.registry.get(id)?.masterId === masterId) joined.push(id)
    }
    if (!joined.length) return joined
    const row = this.row(masterId)
    const members = this.members(masterId)
    // One that joined done is work of no cycle; one still at work is left for the review, which arms the end on it.
    const rested = members.filter((m) => joined.includes(m.id) && this.memberDone(m)).map((m) => m.id)
    if (row.ranChildren) row.ranChildren = [...new Set([...row.ranChildren, ...rested])]
    // The batch holds nothing else and all of it is done: there is no end to run.
    if (members.every((m) => rested.includes(m.id))) row.armed = false
    this.save(row)
    this.schedule(masterId)
    return joined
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

  /** The `adopt_thread` tool: one thread into the caller's batch, here or (`<envId>:<sessionId>`) on another host. Never throws.
   *  A job's master he started takes any thread of its job (`setBatchMembership` holds the fence); one a thread started
   *  takes only its own starts, and the rest is his to add (the board's `batch.adopt`). */
  async adoptTool(master: SessionMeta, args: { threadId: string }): Promise<string> {
    const refusal = this.refusal(master, ADOPT_THREAD_TOOL_NAME)
    if (refusal) return refusal
    if (isReviewSeat(args.threadId)) return REVIEW_SEAT_REFUSAL
    if (this.narrow(master, ADOPT_THREAD_TOOL_NAME) && this.deps.registry.get(args.threadId)?.startedBy !== master.id)
      return 'refused: a master a thread of the job started adopts only a thread it started; the person adds any other from the board'
    const result = await this.adoptAll(master.id, [args.threadId])
    if (result.refused.length) return `refused: ${result.refused[0].why}`
    const title = isRemoteAgentId(args.threadId) ? this.members(master.id).find((m) => m.id === args.threadId)?.title : this.deps.registry.get(args.threadId)?.title
    return `Adopted "${title ?? args.threadId}" (${args.threadId}) into your batch: its settles reach you from here, and it counts toward the batch's end.`
  }

  /** The batch's children leave (`batch.archive`): `done` = the done ones
   *  (done, or idle after a turn), `all` = every one, the live ones
   *  stopped first; through the fleet's own batch action, four at a time.
   *  A BATCH ARCHIVE NEVER DELETES ANYTHING (I R15): no resource cleanup
   *  runs here — a thread's worktrees, simulators and dev instances are
   *  removed only from its Resources, by name. The master stays. */
  async archive(masterId: string, which: 'done' | 'all'): Promise<SessionBatchResult> {
    // One whose host is out of reach left the batch here, which is what the board asked (`succeeded`), and is not yet
    // archived (`away`, which the board says): Docket tries to archive it when its host answers, if still at rest. One at work again
    // when its turn came is not archived and stays (`left`, which the board says too).
    const { result, away, left, unknown } = await this.archiveAll(masterId, which)
    return { ...result, succeeded: [...result.succeeded, ...away, ...unknown], ...(away.length ? { away } : {}), ...(left.length ? { left } : {}), ...(unknown.length ? { unknown } : {}) }
  }

  private async archiveAll(
    masterId: string,
    which: 'done' | 'all'
  ): Promise<{ result: SessionBatchResult; away: string[]; left: string[]; unknown: string[] }> {
    // Round 12's confirmed-ids wire is withdrawn (I R13): an older hop would silently drop the ids and archive
    // without the bound. The host's own at-press eligibility decides, and the one guard that matters is below the
    // archive: cleanup never destroys work (threadResourcesRemove.ts keeps a worktree with changes).
    const children = batchChildren(this.deps.registry, masterId)
    const targets = (which === 'all' ? children : children.filter((s) => this.archivable(this.asMember(s)))).map((s) => s.id)
    let result: SessionBatchResult = { attempted: [], succeeded: [], failed: [] }
    const add = (r: SessionBatchResult): void => {
      result = { attempted: [...result.attempted, ...r.attempted], succeeded: [...result.succeeded, ...r.succeeded], failed: [...result.failed, ...r.failed] }
    }
    /** done ones that started again before their turn came: his, and they stay */
    const left: string[] = []
    if (targets.length && this.deps.registry.batch) {
      if (which === 'all') {
        // The queued ones leave first: stopping a sibling meets their
        // `after`, and the scheduler started them before their archive came.
        const queued = children.filter((s) => s.status === 'queued').map((s) => s.id)
        if (queued.length) result = await this.deps.registry.batch('archive', queued)
        const live = children.filter((s) => !this.done(s) && s.status !== 'queued').map((s) => s.id)
        if (live.length) await this.deps.registry.batch('stop', live)
        add(await this.deps.registry.batch('archive', targets.filter((id) => !result.attempted.includes(id))))
      } else
        for (const id of targets) {
          // Read again at its turn, as the end's own archive does: an archive stops a live thread, and one he sent back
          // to work while an earlier one was archived is no longer done.
          const s = this.deps.registry.get(id)
          if (!s || s.archived || s.masterId !== masterId) continue
          if (!this.archivable(this.asMember(s))) left.push(id)
          else add(await this.deps.registry.batch('archive', [id]))
        }
    }
    // The children on other hosts: each archived on its host (a live one stopped there first).
    // A HAND ARCHIVE IS READ AT THE PRESS, NEVER TRUSTED FROM THE CACHE FOR AN ACT (I R8-S2, R10-S5): the shelved
    // rows are asked of their owning hosts with the side-effect-free peek, whose answer is this press's alone — no
    // record is written, no review or recovery starts, and no pending start is resent (that stays the archive call's,
    // with its tombstone). A row the peek says he restored is archived by its fresh state; one still archived, or on
    // a host out of reach, keeps its pointer and is left alone. The board's cache may lag until the next full read.
    const shelved = this.members(masterId).filter((m) => m.remote?.byHand).map((m) => m.id)
    const fresh = shelved.length && this.deps.remote?.peek ? await this.deps.remote.peek(masterId, shelved) : new Map<string, CrossHostThreadState>()
    const remote = this.members(masterId).filter((m) => {
      if (!m.remote) return false
      if (m.remote.byHand) {
        const now = fresh.get(m.id)
        if (!now || now.archivedByHand || now.archivedByBatch) return false
        return which === 'all' || archivableNow(now)
      }
      return which === 'all' || this.archivable(m)
    })
    let away: string[] = []
    let unknown: string[] = []
    if (remote.length && this.deps.remote) {
      if (which === 'all') {
        // The pending starts go first, alone: their tombstones land before any review this pass's own touches could
        // schedule, so a recovery read that resends one mid-pass meets the tombstone and is refused — cleanup never
        // starts the thread he is clearing (I R10-S5).
        const pending = remote.filter((m) => m.remote!.pending).map((m) => m.id)
        const rest = remote.filter((m) => !m.remote!.pending).map((m) => m.id)
        for (const ids of [pending, rest]) {
          if (!ids.length) continue
          const r = await this.deps.remote.act(masterId, 'archive', ids)
          away = [...away, ...(r.away ?? [])]
          // A start an older host never answered left the batch here alone: archived nowhere, what happened there unknown.
          unknown = [...unknown, ...(r.unknown ?? [])]
          add({ attempted: ids, succeeded: r.succeeded, failed: r.failed })
        }
      } else
        for (const m of remote) {
          // Archive done's far threads are archived only while their host still finds them at rest by its own rule: one
          // that started again, paused or asked him something since the read stays. A host that runs an older Docket
          // drops that condition and would stop a turn he began there, so its threads stay, said as such.
          if ((m.remote!.hostProtocol ?? 0) < CROSS_HOST_PROTOCOL) {
            add({ attempted: [m.id], succeeded: [], failed: [{ sessionId: m.id, error: 'its host runs an older Docket, which cannot archive only while the thread is at rest' }] })
            continue
          }
          const r = await this.deps.remote.act(masterId, 'archive', [m.id], { atRest: true })
          away = [...away, ...(r.away ?? [])]
          // Its host's refusal of an archive at rest is his work going on there, not a failure.
          const again = r.failed.filter((f) => AT_WORK_AGAIN.test(f.error))
          left.push(...again.map((f) => f.sessionId))
          add({ attempted: [m.id], succeeded: r.succeeded, failed: r.failed.filter((f) => !again.includes(f)) })
        }
    }
    // Only a far thread out of the batch here takes its hold with it: a local one archived still lands at the end.
    this.leave(this.row(masterId), [...away, ...unknown])
    this.schedule(masterId)
    return { result, away, left, unknown }
  }

  /** The `archive_threads` tool: the batch's done or all (`archive`), or
   *  named threads of it, here or (`<envId>:<sessionId>`) on another host.
   *  A master archives; it never deletes (the person's, docs/master-threads.md).
   *  Never throws. */
  async archiveTool(master: SessionMeta, args: { which?: 'done' | 'all'; threadIds?: string[] }): Promise<string> {
    const refusal = this.refusal(master, ARCHIVE_THREADS_TOOL_NAME)
    if (refusal) return refusal
    const named = [...new Set(args.threadIds ?? [])]
    if (named.some(isReviewSeat)) return REVIEW_SEAT_REFUSAL
    if (!args.which === !named.length) return 'refused: pass `which` (done or all) or `threadIds`, one of them'
    const members = this.members(master.id)
    const titleOf = (id: string): string => `"${members.find((m) => m.id === id || m.sessionId === id)?.title || id}"`
    const refused: string[] = []
    let result: SessionBatchResult = { attempted: [], succeeded: [], failed: [] }
    /** far threads whose host was out of reach: out of the batch here, archived on their host once it answers */
    let away: string[] = []
    let left: string[] = []
    /** far starts an older host never answered: out of the batch here, what happened there unknown */
    let unknown: string[] = []
    if (args.which) ({ result, away, left, unknown } = await this.archiveAll(master.id, args.which))
    else {
      const local: string[] = []
      const far: string[] = []
      const others: string[] = []
      for (const id of named) {
        const m = members.find((x) => x.id === id)
        if (m) (m.remote ? far : local).push(id)
        else others.push(id)
      }
      // Not of the batch: a subagent it spawned on another computer is its own to archive; anything else is refused.
      const elsewhere = others.filter(isRemoteAgentId)
      const own = (elsewhere.length && (await this.deps.remote?.archiveHeld?.(master.id, elsewhere))) || { succeeded: [], failed: [] }
      const ownIds = [...own.succeeded, ...own.failed.map((f) => f.sessionId)]
      for (const id of others) if (!ownIds.includes(id)) refused.push(`${id} (${this.notMember(id)})`)
      if (local.length && this.deps.registry.batch) result = await this.deps.registry.batch('archive', local)
      if (far.length && this.deps.remote) {
        const r = await this.deps.remote.act(master.id, 'archive', far)
        away = r.away ?? []
        unknown = r.unknown ?? []
        result = { attempted: [...result.attempted, ...far], succeeded: [...result.succeeded, ...r.succeeded], failed: [...result.failed, ...r.failed] }
      }
      result = { attempted: [...result.attempted, ...ownIds], succeeded: [...result.succeeded, ...own.succeeded], failed: [...result.failed, ...own.failed] }
      this.schedule(master.id)
      this.leave(this.row(master.id), [...result.succeeded, ...away, ...unknown])
    }
    const lines: string[] = []
    if (result.succeeded.length) lines.push(`Archived ${result.succeeded.length}: ${result.succeeded.map(titleOf).join(', ')}.`)
    if (away.length) lines.push(`Out of your batch, its host out of reach: ${away.map(titleOf).join(', ')}. ${away.length === 1 ? 'It stays' : 'They stay'} on that host; Docket tries to archive ${away.length === 1 ? 'it' : 'them'} there when the host answers, if at rest.`)
    if (unknown.length) lines.push(`Out of your batch: ${unknown.map(titleOf).join(', ')}. Its host runs an older Docket, which took the start without answering and cannot find it by this id, so whether it started there is unknown; look on that host.`)
    if (left.length) lines.push(`At work again, so not archived and still in your batch: ${left.map(titleOf).join(', ')}.`)
    if (!result.succeeded.length && !away.length && !unknown.length && !left.length && !refused.length && !result.failed.length) lines.push(args.which === 'done' ? 'Nothing to archive: no thread of your batch is done.' : 'Nothing to archive: your batch has no threads.')
    if (result.failed.length) lines.push(`Failed: ${result.failed.map((f) => `${titleOf(f.sessionId)} (${f.error})`).join(', ')}.`)
    if (refused.length) lines.push(`Refused: ${refused.join(', ')}.`)
    return lines.join(' ')
  }

  /**
   * The `move_thread` tool (lane N5): a thread of the batch, at rest, moved to another of his computers, and adopted
   * into the batch where it lands. Both ends judge the move (shared/moving.ts); this host is the asker. Never throws.
   */
  async moveTool(master: SessionMeta, args: { threadId: string; to: string }): Promise<string> {
    const refusal = this.refusal(master, MOVE_THREAD_TOOL_NAME)
    if (refusal) return refusal
    const narrow = this.narrow(master, MOVE_THREAD_TOOL_NAME)
    if (narrow) return narrow
    return (await this.moveMember(master, args.threadId, args.to)).words
  }

  /**
   * The app's own move of a batch thread at rest, for load (loadMover.ts): the same move `move_thread` makes, with no
   * tool call behind it. Every check of that move stands (a review seat, a member of this batch, at rest by the
   * batch's own word, a protected thread never, and both ends' own judgement of the move). `moved`: its id in the
   * batch where it landed, null when it did not move. Never throws.
   */
  async moveForLoad(masterId: string, threadId: string, to: string, cwd: string): Promise<MovedMember> {
    const master = this.deps.registry.get(masterId)
    if (!master || !master.isMaster || master.parentId || master.archived || this.gone(masterId)) return { moved: null, words: 'refused: its master is gone' }
    return this.moveMember(master, threadId, to, cwd)
  }

  /** `cwd`: the folder whose branch the move carries (the app's move names the thread's own worktree). */
  private async moveMember(master: SessionMeta, threadId: string, to: string, cwd?: string): Promise<MovedMember> {
    const refused = (words: string): MovedMember => ({ moved: null, words })
    if (isReviewSeat(threadId)) return refused(REVIEW_SEAT_REFUSAL)
    if (!this.deps.move) return refused('refused: moving threads is not available here')
    const m = this.members(master.id).find((x) => x.id === threadId)
    if (!m) return refused(`refused: ${threadId} (${this.notMember(threadId)})`)
    const here = this.deps.environmentId ?? 'local'
    const from = m.environmentId ?? here
    if (from === to) return refused(`refused: "${m.title}" is already on that computer`)
    if (m.status !== 'idle' && m.status !== 'done' && m.status !== 'error') return refused(`refused: "${m.title}" is ${m.status}; a thread moves only at rest`)
    // A far member's host checks the frozen rows. Never trust the batch's cached scope.
    // A job's master he started moves its own job's threads as he would: both computers still ask the job's home first.
    // The app's own move for load (`cwd`) stays `true`: it moves no protected thread, a job's among them.
    const job = !cwd && fencedSession(master)
    if (job) {
      // Known before anything moves: a thread the batch could not take back there stays where it is.
      const carried = wireJobOf(this.facts(), master)
      if (!carried || ONE_KIND_WITHHELD.includes(carried.sector)) return refused(`refused: "${m.title}" stays where it is: ${carried ? 'the threads of this job stay on their computer' : 'a thread in no job has none another computer could take it back into your batch by'}; he moves it from its menu`)
      if (m.local && !sameJob(this.facts(), master, m.local)) return refused(`refused: "${m.title}" is not a thread of your job`)
      if (to !== here && !this.deps.remote?.offers?.(to, JOB_ADOPT_FEATURE)) return refused(`refused: "${m.title}" stays where it is: ${this.deps.remote?.hostName?.(to) ?? to} is out of reach, or runs an older Docket that could not give it back to your batch; update it`)
    }
    if (!job && m.local && (projectPressRequired(m.local) || m.local.farStarter === 'project' || m.local.linkFrom?.by === 'thread'))
      return refused("refused: a job's thread started it, or its sends wait for his press, so only he can move it, from a window")
    let moved: { sessionId: string; to: string }
    try {
      moved = await this.deps.move({ sessionId: m.sessionId, from, to, byTool: job ? 'job' : true, ...(cwd ? { cwd } : {}) })
    } catch (err) {
      return refused(`refused: "${m.title}" stays where it is (${err instanceof Error ? err.message.split('\n')[0] : String(err)})`)
    }
    // The batch follows it: its record on the old host goes, and it is adopted where it landed.
    if (m.environmentId) this.deps.remote?.movedAway?.(master.id, m.environmentId, m.sessionId)
    const at = moved.to === here ? moved.sessionId : encodeAgentId(moved.to, moved.sessionId)
    const adopted = await this.adoptAll(master.id, [at])
    this.schedule(master.id)
    const name = this.deps.remote?.hostName?.(moved.to) ?? moved.to
    if (adopted.refused.length) return { moved: at, adopted: false, words: `Moved "${m.title}" to ${name} (${at}), but it did not rejoin your batch there: ${adopted.refused[0].why}. adopt_thread brings it back.` }
    return { moved: at, words: `Moved "${m.title}" to ${name}; it is ${at} in your batch now.` }
  }

  /**
   * Archive done's eligibility as it stands NOW (`batch.done`, asked when the board's menu opens): a hand archive is
   * read at the press, never trusted from the cache for an act (I R10-S2). The shelved rows (`byHand`) are asked of
   * their owning hosts with the side-effect-free peek; one the fresh answer says he restored, and that is at rest by
   * its own host's word, counts. One still archived, or on a host out of reach, stays out. Nothing is written: the
   * board's display may lag a restore until the next full read, and no act depends on that lag.
   */
  async doneNow(masterId: string): Promise<string[]> {
    // THE COUNT IS THE LIVE ELIGIBILITY LIST (I R13-S4): this press-time answer adds only the shelved rows the
    // board has not caught up with — a row he restored on its own host whose shelf flag still hides it here. It
    // never names an ordinary row, so a stale answer can never put back an id the live list dropped.
    const shelved = this.members(masterId).filter((m) => m.remote?.byHand).map((m) => m.id)
    if (!shelved.length || !this.deps.remote?.peek) return []
    const fresh = await this.deps.remote.peek(masterId, shelved)
    return shelved.filter((id) => {
      const now = fresh.get(id)
      return !!now && !now.archivedByHand && !now.archivedByBatch && archivableNow(now)
    })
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

  /** The one door a landing takes to a batch's row: none for a batch whose master he archived, unpinned or deleted
   *  (`batchGone`, or no row), which holds no landing, records none, and runs nothing for one. */
  private liveRow(masterId: string): StoredBatch | null {
    return this.gone(masterId) ? null : this.row(masterId)
  }

  /** The same door for a saved end: a batch whose master he archived, unpinned or deleted (a master this host holds no
   *  row of answers for nothing) runs no step, archives nothing and says nothing; its saved phase stays, so pinned again
   *  it goes on from it. */
  private gone(masterId: string): boolean {
    const master = this.deps.registry.get(masterId)
    return !master || !!this.deps.registry.archivingMaster?.(masterId) || batchGone(master)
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
   * put right when it holds the code default, which nobody chose then.
   */
  private jobRow(row: StoredBatch, stored: boolean): void {
    const job = this.jobMaster(row.masterId)
    if (!job) return
    const codeDefault = JSON.stringify(row.rules.steps) === JSON.stringify(DEFAULT_BATCH_RULES.steps)
    if (stored && codeDefault) {
      row.rules = { ...JOB_BATCH_RULES, land: row.rules.land, then: row.rules.then, ...(row.rules.summary ? { summary: row.rules.summary } : {}) }
      row.steps = reconcileSteps(row.steps, withLandStep(row.rules.steps))
    }
    row.jobRules = true
  }

  /** The ship steps of the project a `projects` row files under (docs/agents/master-threads.md), or null: none written, a
   *  host that is not the job's home, or a read that failed (a batch then runs its own rules, as before). */
  private shipFor(projectId: string | null | undefined, session?: SessionMeta | null): ProjectShip | null {
    if (!projectId || !this.deps.ship) return null
    try {
      // The thread's session goes along, so one born from another job is never filed under this one (`filing`'s check).
      return this.deps.ship(projectId, session ?? undefined)
    } catch {
      return null
    }
  }

  /**
   * The project whose checkout a master's steps run in: its own. A job's master that runs in no repo (a Work thread)
   * has the one its batch landed in, once every landing is in the same one; null with none, or with several, whose
   * projects each run their own ship steps (`otherShips`).
   */
  private homeOf(master: SessionMeta | null | undefined): ProjectMeta | null {
    if (!master) return null
    if (sessionScopeOf(master) !== 'work') return master.projectId ? this.deps.registry.getProject(master.projectId) : null
    // Read without making a row: `ownShip` is asked while one is made.
    const row = this.rows.get(master.id)
    const landings = row ? [...row.landed, ...Object.keys(row.below)] : []
    if (!row || !landings.length) return null
    const ids = new Set(landings.flatMap((id) => row.landedIn?.[id] ?? ['']))
    const [id] = ids
    return ids.size === 1 && id ? this.deps.registry.getProject(id) : null
  }

  /** The ship steps of the project a master's steps run in (`homeOf`), the batch's own steps from then on. */
  private ownShip(master: SessionMeta | null): ProjectShip | null {
    const home = this.homeOf(master)
    return home ? this.shipFor(home.id, sessionScopeOf(master!) === 'work' ? undefined : master) : null
  }

  /**
   * A master whose project has ship steps runs them and no others: the row's steps become his, read fresh from the
   * project each time the batch is read, set or run, so a list a thread wrote into the row never runs. A step's
   * display name the master set is kept while the step is the same.
   */
  private bindShip(row: StoredBatch, endStarts = false): void {
    // An end in flight keeps the list it began with (its shell steps still read his at the spawn): nothing under it moves.
    // The end's own start (`finish`, which holds the guard already) is where the list is taken.
    if ((!endStarts && this.gating.has(row.masterId)) || this.stepRunning(row)) return
    const ship = this.ownShip(this.deps.registry.get(row.masterId))
    // A job's master whose batch has landed in a second repo since: the first one's steps are its project's to run, and
    // the list the batch held before them is the batch's again.
    const back = this.shipLeft(row, ship)
    if (back) {
      row.rules = { ...row.rules, steps: back }
      row.steps = reconcileSteps(row.steps, withLandStep(back))
      delete row.priorSteps
      delete row.shipOf
    }
    if (!ship) return
    row.shipOf = ship.id
    const named = this.shipNamed(row, ship)
    if (JSON.stringify(named) === JSON.stringify(row.rules.steps) && row.stated) return
    // The first time his project's steps take the row, the list it held (his own per-batch steps, perhaps) is kept.
    if (!row.priorSteps) row.priorSteps = row.rules.steps.map((s) => ({ ...s }))
    row.rules = { ...row.rules, steps: named }
    row.stated = true
    row.steps = reconcileSteps(row.steps, withLandStep(named))
  }

  /** The list a job's master with no repo held before the ship steps it holds now, once those are no longer its own. */
  private shipLeft(row: StoredBatch, ship: ProjectShip | null): BatchStepSpec[] | null {
    if (!row.shipOf || row.shipOf === ship?.id || !row.priorSteps) return null
    return sessionScopeOf(this.stored(row.masterId) ?? {}) === 'work' ? row.priorSteps : null
  }

  /** A step of the end's running now; the land step runs from the first landing until the end closes it, and is none. */
  private stepRunning(row: StoredBatch): boolean {
    return row.steps.some((s) => s.status === 'running' && s.kind !== 'land')
  }

  /** His project's steps, with a display name the master set kept while the step is the same. */
  private shipNamed(row: StoredBatch, ship: ProjectShip): BatchStepSpec[] {
    return ship.steps.map((s) => {
      const had = row.rules.steps.find((r) => r.id === s.id && r.kind === s.kind)
      return had ? { ...s, name: had.name } : { ...s }
    })
  }

  /** The rules and steps a read shows, his project's over the row's while no end runs; the row itself is left alone. */
  private shipView(row: StoredBatch): { rules: BatchStepSpec[]; steps: BatchStep[] } {
    if (this.gating.has(row.masterId) || this.stepRunning(row)) return { rules: row.rules.steps, steps: row.steps }
    const ship = this.ownShip(this.stored(row.masterId))
    const back = this.shipLeft(row, ship)
    if (!ship) return back ? { rules: back, steps: reconcileSteps(row.steps, withLandStep(back)) } : { rules: row.rules.steps, steps: row.steps }
    const named = this.shipNamed(row, ship)
    return { rules: named, steps: reconcileSteps(row.steps, withLandStep(named)) }
  }

  /**
   * The other projects this end landed in, each with its ship steps and the checkout it runs them in: a child's own
   * project row here, filed under a workspace project with steps that is not the master's own. Each project once, in
   * his project order. A thread that landed on another computer is not in it: its project's checkout is not here.
   */
  private otherProjects(master: SessionMeta, row: StoredBatch): OtherProject[] {
    const own = this.ownShip(master)
    const home = this.homeOf(master)?.id
    const found = new Map<string, OtherProject>()
    for (const id of row.landed) {
      if (isRemoteAgentId(id)) continue
      // The project the thread landed in, kept at its landing: a thread moved since does not move its landing.
      for (const projectId of row.landedIn?.[id] ?? []) {
        if (!projectId || projectId === home) continue
        const session = this.deps.registry.get(id)
        const ship = this.shipFor(projectId, session)
        if (!ship || ship.id === own?.id || found.has(ship.id)) continue
        const project = this.deps.registry.getProject(projectId)
        if (!project?.cwd) continue
        found.set(ship.id, { ship, cwd: project.cwd, branch: project.branch, projectId, session })
      }
    }
    return [...found.values()].sort((a, b) => a.ship.order - b.ship.order)
  }

  /**
   * The ship steps of every other project the end landed in, each project's in its own checkout, in order (`land`
   * and each-landing steps are their threads' own landings). A red step stops that project's rest; the others go on;
   * the master is told each. A project whose steps all passed in this end (a restart in the middle) is not run again.
   * Publish and deploy are the master's own project's: in another project they are red, and say so. True when every
   * project passed.
   */
  private async otherShips(master: SessionMeta, row: StoredBatch): Promise<boolean> {
    const projects = this.otherProjects(master, row)
    if (!projects.length) return true
    const red: string[] = []
    const passed: string[] = []
    for (const { ship, cwd, branch: own, projectId, session } of projects) {
      if (this.disposed || this.gone(row.masterId)) return false
      const specs = ship.steps.filter((s) => s.kind !== 'land' && s.when !== 'each-landing')
      const views = specs.map((s) => ({ ...s, id: shipStepId(ship, s.id), name: `${ship.name} · ${s.name}` }))
      if (views.length && views.every((v) => row.shipSteps?.find((x) => x.id === v.id)?.status === 'passed')) continue
      row.shipSteps = [...(row.shipSteps ?? []).filter((x) => !views.some((v) => v.id === x.id)), ...views.map((v) => emptyStep(v))]
      this.save(row)
      const branch = own ?? (await this.branchOf(cwd).catch(() => null))
      let gateHead: string | undefined
      let failed: string | null = null
      for (const [i, view] of views.entries()) {
        const spec = specs[i]
        if (spec.kind === 'gate' || spec.kind === 'release') {
          if (!branch || (await this.branchOf(cwd).catch(() => null)) !== branch) {
            this.begin(row, view.id, '')
            this.end(row, view.id, 'failed', `${cwd} is not on ${branch ?? 'its project branch'}`)
            failed = `${view.name}: ${cwd} is not on ${branch ?? 'its project branch'}`
            break
          }
          const ran = await this.runStep(master, row, view, {
            cwd,
            branch,
            ...(spec.kind === 'gate' ? { head: true } : { notes: this.notes(master, row), ...(gateHead ? { expect: gateHead } : {}) })
          })
          if (ran.deferred) return false
          if (spec.kind === 'gate') gateHead = ran.head
          if (!ran.ok) failed = `${view.name} FAILED: ${stepOutput(lastLine(ran.log) || ran.off || 'no pass')}`
        } else if (spec.kind === 'shell') {
          const ok = await this.runShell(master, row, view, cwd, false, undefined, { ship, stepId: spec.id, projectId, session })
          if (ok === 'deferred') return false
          if (!ok) failed = `${view.name} FAILED: ${stepOutput(this.step(row, view.id).detail)}`
        } else {
          this.begin(row, view.id, '')
          this.end(row, view.id, 'failed', `a ${spec.kind} step runs in the master's own project only`)
          failed = `${view.name}: a ${spec.kind} step runs only for a master in ${ship.name} itself; start one there, or run it by hand`
        }
        this.save(row)
        if (failed) break
      }
      if (failed) red.push(failed)
      else passed.push(ship.name)
    }
    if (!red.length) return true
    // As a red step of the end's own: the end stops here, nothing is archived, and the batch is not called done.
    if (row.phase) this.setPhase(row, null)
    this.save(row)
    this.tell(master, 'failed', `The ship steps of another project the batch landed in did not pass; each project's later steps did not run:\n${red.map((r) => `- ${r}`).join('\n')}${passed.length ? `\nPassed: ${passed.join(', ')}.` : ''}\nFix it on a child branch, land it, and the batch's end runs again.`)
    return false
  }

  /** What a master may read of ship steps and say to him: whose its steps are, and each other landed project's, by name. */
  private shipWords(master: SessionMeta): string {
    const own = this.ownShip(master)
    const others = this.otherProjects(master, this.row(master.id))
    // A step's name and kind only: a command he wrote may hold a token, and only his window reads it.
    const line = (ship: ProjectShip): string => ship.steps.map((s) => (s.kind === 'shell' ? `${s.name} (a command of his)` : s.name)).join(' · ')
    return [
      own ? ` These are ${own.name}'s ship steps, his alone: set on the project, never by ${BATCH_RULES_TOOL_NAME}.` : '',
      ...others.map(({ ship, cwd }) => ` ${ship.name} (landed in, at ${cwd}) runs its own ship steps after: ${line(ship)}.`)
    ].join('')
  }

  /** Whether a master carries a job (a Work thread, or a thread of the job in one of its repos): its steps are his alone. */
  private jobMaster(masterId: string): boolean {
    const master = this.stored(masterId)
    return !!master && fencedSession(master)
  }

  /** Why a job's master that a thread started may not call a tool, or null (work/scope.ts `wholeMaster`). */
  private narrow(master: SessionMeta, tool: string): string | null {
    if (wholeMaster((id) => this.deps.registry.get(id), master)) return null
    return `refused: ${tool} is for a master he started, or one a master of his started; a thread of the job started this one. The batch's steps run when its threads are done`
  }

  /** Persist the row and push it (coalesced). Not once the engine is closed: the store may be closed with it,
   *  and what the row last said (a step still running) is what the next boot reads (resumeAfterBoot). */
  private save(row: StoredBatch): void {
    if (this.disposed) return
    resolveSteps(row.steps, row.finishedAt, this.specs(row))
    this.rows.set(row.masterId, row)
    this.floors.delete(row.masterId)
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

  /** Gate notices name the built-in kind. Resolve it against this batch's current end order. */
  noticeSpecs(masterId: string): BatchStepSpec[] {
    const row = this.rows.get(masterId)
    return row ? this.specs(row) : []
  }

  /** The steps running here that a restart would lose, for an update's drain (updateDrain.ts): a gate, a release, a
   *  publish (to the step's end, the Windows files' build on this host included), a command, one waiting in its repo's
   *  line included. Never the deploy (it is the update), nor the land
   *  step (no process: it is open from the first landing to the end). */
  heldSteps(): DrainHold[] {
    const out: DrainHold[] = []
    for (const row of this.rows.values()) {
      for (const s of row.steps) {
        if (s.status !== 'running' || s.kind === 'deploy' || s.kind === 'land') continue
        // A publish that waits for a Mac loses nothing to a restart: the end goes on with the wait (`resumeAfterBoot`).
        if (s.kind === 'publish' && row.publishWait && this.runRecord(row)) continue
        const of = this.deps.registry.get(row.masterId)?.title
        out.push({ kind: s.kind === 'shell' ? 'step' : s.kind, ...(of ? { of } : {}) })
      }
    }
    // Windows files and a relayed zip being built here are cut by a restart whatever their step says (his Stop ended its wait for them).
    if (this.winBuilds.size && !out.some((h) => h.kind === 'publish')) out.push({ kind: 'publish' })
    return out
  }

  /** The one step of a built-in kind, when the list has it. */
  private byKind(row: StoredBatch, kind: Exclude<BatchStepSpec['kind'], 'shell'>): BatchStepSpec | null {
    return this.specs(row).find((s) => s.kind === kind) ?? null
  }

  private landId(row: StoredBatch): string {
    return this.byKind(row, 'land')!.id
  }

  private step(row: StoredBatch, id: string): BatchStep {
    const shipped = id.startsWith(SHIP_STEP) ? row.shipSteps?.find((s) => s.id === id) : undefined
    if (shipped) return shipped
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
    this.newRun(row, id)
    const step = this.step(row, id)
    step.status = 'running'
    step.detail = detail
    step.at = this.now()
    step.startedAt = this.now()
    this.timesMoved(row.masterId)
    delete step.resolved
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
    // The end owns its phase: a red step of the automatic end ends it, and nothing after it is owed any more. A
    // batch_gate run while the last word waits is the master's own check: its result is its own.
    const auto = this.ending.has(row.masterId)
    // A red step of the end's own (while it runs its steps, or the deploy's follower after them) ends the end; one
    // that runs on each landing is no step of the end's.
    if (status === 'failed' && (auto || row.phase?.at === 'steps') && this.specs(row).find((s) => s.id === id)?.when !== 'each-landing') this.stopped(row, id)
    const step = this.step(row, id)
    delete step.resolved
    step.status = status
    step.detail = detail
    step.at = this.now()
    step.endedAt = this.now()
    // An outcome the automatic end accepts goes into its run's record in the same write (the caller saves): the next
    // step it owes, and the step's words. The last step owes the last word instead, so a restart right after it goes
    // straight to the completion check. A deploy that ran writes its own (its follower, after the step).
    if (auto && status !== 'failed' && (step.kind !== 'deploy' || status === 'skipped')) this.accepted(row, step)
    this.deps.timeline?.step(row.masterId, step)
    this.timesMoved(row.masterId)
  }

  /** A red step ends the end: nothing after it is owed. Red beside a publish or a deploy still out, the record stays
   *  until that one ends too, with the red kept, so a restart in between follows it and starts nothing after it. */
  private stopped(row: StoredBatch, id: string): void {
    const rec = this.runRecord(row)
    if (rec?.pair?.[id] && this.besideOut(row, id)) row.phase = { ...rec, pair: { ...rec.pair, [id]: 'red' } }
    else delete row.phase
  }

  /** The step that runs beside `id` and has not ended, or null. */
  private besideOut(row: StoredBatch, id: string): BatchStep | null {
    const pair = this.runRecord(row)?.pair
    const other = pair?.[id] && Object.keys(pair).find((k) => k !== id && pair[k] === 'owed')
    return other ? this.step(row, other) : null
  }

  /** What a red step's report adds while the other of the two still runs. */
  private besideWords(row: StoredBatch, id: string): string {
    const other = this.besideOut(row, id)
    return other?.status === 'running' ? `\n\nThe step "${other.name}" runs beside it and goes on to its own end, which you are told; no step after the two runs.` : ''
  }

  /** A step the automatic end sends round (`accept` said no): its run, real for the commit it judged, is no outcome the
   *  end keeps. Back to pending with its log, so a restart before the next run runs it again, and nothing is owed. */
  private again(row: StoredBatch, id: string, branch: string): void {
    const step = this.step(row, id)
    step.status = 'pending'
    step.detail = `goes again: ${branch} moved while it ran`
    step.at = this.now()
  }

  /** The run's record (`phase: steps` with its `next`), or null on a row from before it. */
  private runRecord(row: StoredBatch): Extract<EndPhase, { at: 'steps' }> | null {
    return row.phase?.at === 'steps' && row.phase.next !== undefined ? row.phase : null
  }

  /** An outcome the end accepts, into the run's record: the next step owed (past a resumed run's owed step while the
   *  gate binds it again), and what the step said; the list's last end step owes the last word instead. */
  private accepted(row: StoredBatch, step: BatchStep): void {
    const specs = this.specs(row)
    const at = specs.findIndex((s) => s.id === step.id)
    const spec = specs[at]
    if (!spec || spec.kind === 'land' || spec.when === 'each-landing' || row.phase?.at === 'owed') return
    const rec = this.runRecord(row)
    const words = this.stepSaid(step)
    const said = { ...(rec?.said ?? {}), ...(words ? { [step.id]: words } : {}) }
    // One of the two that run side by side: the record moves on once both have ended, past the later of them; with the
    // other one red the end stopped there, and nothing is owed.
    const pair: Pair | null = rec?.pair?.[step.id] ? { ...rec.pair, [step.id]: 'passed' } : null
    if (rec && pair && Object.values(pair).includes('owed')) {
      row.phase = { ...rec, said, pair }
      return
    }
    if (pair && Object.values(pair).includes('red')) {
      delete row.phase
      return
    }
    const ended = pair ? Math.max(...Object.keys(pair).map((id) => specs.findIndex((s) => s.id === id))) : at
    if (specs[ended]!.id === this.lastEndStep(row)?.id) {
      row.phase = this.owedPhase(row, rec ? said : null)
      return
    }
    if (!rec) return
    const next = Math.max(ended + 1, rec.resumeTo ?? 0)
    const { resumeTo: _done, pair: _pair, ...kept } = rec
    row.phase = {
      ...kept,
      next,
      said,
      ...(rec.resumeTo !== undefined && rec.resumeTo > at + 1 ? { resumeTo: rec.resumeTo } : {}),
      // A gate's pass this run accepted: what a resume may rebind a release to (a skipped gate is no pass).
      ...(spec.kind === 'gate' && step.status === 'passed' ? { gated: true } : {})
    }
  }

  /** The publish and the deploy that run side by side, as [first, second] places in the list: next to each other among
   *  the end's steps (the land step and those that run on each landing are none). A step he wrote between them keeps
   *  his order, one after the other; so does the setting `SIDE_BY_SIDE_SETTING`. */
  private sideBySide(specs: BatchStepSpec[]): [number, number] | null {
    if (this.deps.store.getSetting(SIDE_BY_SIDE_SETTING) === 'off') return null
    const ends = specs.flatMap((s, i) => (s.kind === 'land' || s.when === 'each-landing' ? [] : [i]))
    const at = ends.findIndex((i) => specs[i]!.kind === 'publish' || specs[i]!.kind === 'deploy')
    const [a, b] = [ends[at], ends[at + 1]]
    if (a === undefined || b === undefined) return null
    return specs[b]!.kind === 'publish' || specs[b]!.kind === 'deploy' ? [a, b] : null
  }

  /** The step that starts with the one before it and not after it, for the expected times (eta/host.ts). */
  beside(masterId: string): string | null {
    const row = this.rows.get(masterId)
    const specs = row ? this.specs(row) : []
    const pair = this.sideBySide(specs)
    return pair ? specs[pair[1]]!.id : null
  }

  /** The list's last end step: neither the land step nor one that runs on each landing. */
  private lastEndStep(row: StoredBatch): BatchStepSpec | undefined {
    return [...this.specs(row)].reverse().find((s) => s.kind !== 'land' && s.when !== 'each-landing')
  }

  private detail(row: StoredBatch, id: string, detail: string): void {
    const step = this.step(row, id)
    step.detail = detail
    step.at = this.now()
  }

  /** How many times each step began or was reset, by `<master>\0<step>`: what something that watches one run of a
   *  step without the guard holds to (`publishLostAtBoot`). A rules call copies the step objects, so they tell nothing. */
  private readonly stepRuns = new Map<string, number>()
  private runOf(row: StoredBatch, id: string): number {
    return this.stepRuns.get(`${row.masterId}\0${id}`) ?? 0
  }
  private newRun(row: StoredBatch, id: string): void {
    this.stepRuns.set(`${row.masterId}\0${id}`, this.runOf(row, id) + 1)
  }

  private reset(row: StoredBatch, id: string): void {
    this.newRun(row, id)
    const list = id.startsWith(SHIP_STEP) ? (row.shipSteps ?? []) : row.steps
    const i = list.findIndex((s) => s.id === id)
    if (i >= 0) list[i] = emptyStep(list[i])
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
    // A build he archived by hand on its host with no hold and no recorded landing is shelved work, never counted by
    // its type alone (I R8-S1): as the only lander it would say "0 of 1 landed" and let the gate and release run on
    // the project's bare head. One with a hold or a recorded landing still counts (R7-S1).
    return members.filter(
      (m) => (!m.remote?.byHand && canLand(m.local ?? farFacts(m.remote)) && !(m.local && landsNoBranchHere(m.local))) || row.landed.includes(m.id) || row.held.includes(m.id)
    )
  }

  private leftOut(row: StoredBatch, members?: BatchMember[]): number {
    return this.landers(row, members).filter((m) => !row.landed.includes(m.id)).length
  }

  private landDetail(row: StoredBatch, leftOut = 0): string {
    // The master's own landing is one more than its threads'.
    const total = this.landers(row).length + (row.landed.includes(row.masterId) ? 1 : 0)
    const n = row.landed.length
    if (n === 0 && total === 0) return 'nothing landed'
    return `${n} of ${Math.max(total, n)} landed${leftOut ? `, ${leftOut} left out` : ''}`
  }

  // ── land ─────────────────────────────────────────────────────────────

  /** merge_branch landed a child's branch (mergeReview.ts onLanded): the
   *  landing is recorded, then the each-landing steps run. A master that landed a branch itself (for a thread that
   *  could not) landed it in its own batch: the end and batch_gate count it as any landing. A sub-master's is its
   *  batch above's, as any thread's. */
  landed(l: Landed): void {
    const masterId = l.session.masterId ?? (l.session.isMaster && !l.session.parentId ? l.session.id : null)
    if (!masterId || this.disposed) return
    const row = this.liveRow(masterId)
    if (!row) return
    // Which project it landed in, as its landing says: the project whose ship steps it owes (`otherProjects`).
    const at = this.projectOf(l.session, l.branch)
    this.landedAt(row, l.session.id, at)
    this.record(row, l.session.id, l.branch, l.subjects)
    this.bindLanded(row)
    // The landing and its own commands in one write.
    const debt = this.oweCommands(row, at)
    this.save(row)
    // Under boot's hold its commands wait, owed on the row: the review after the look runs them.
    if (debt && !this.gating.all) this.runLandingSteps(row, debt)
    this.schedule(masterId)
  }

  /** A job's master that runs in no repo has its project's steps from the landing that gives it the project: that
   *  landing owes the each-landing ones among them too. */
  private bindLanded(row: StoredBatch, inEnd = false): void {
    if (sessionScopeOf(this.deps.registry.get(row.masterId) ?? {}) === 'work') this.bindShip(row, inEnd)
  }

  /** A project row a thread landed in (`landedIn`), beside any it landed in before; '' for a landing in none here. */
  private landedAt(row: StoredBatch, id: string, projectId: string | null | undefined): void {
    row.landedIn = { ...row.landedIn, [id]: [...new Set([...(row.landedIn?.[id] ?? []), projectId ?? ''])] }
  }

  /** The project row a thread's branch lands in: that of the repo it opened to change where the branch is that one's,
   *  else its own. A job's thread that runs in no repo has the first it opened. */
  private projectOf(session: SessionMeta, branch: string, checkout?: string): string | null {
    const opened = openedReposOf(session).filter((r) => r.mode === 'write')
    const repo = opened.find((r) => r.branch === branch && (!checkout || r.base === checkout)) ?? opened.find((r) => r.branch === branch) ?? (sessionScopeOf(session) === 'work' ? opened[0] : undefined)
    return repo ? repo.projectId : (session.projectId ?? null)
  }

  /** The rows the scope rule reads (work/scope.ts), from this engine's registry. */
  private facts(): ReturnType<typeof scopeFactsOf> {
    const { registry } = this.deps
    return scopeFactsOf({ listWorkspaces: () => registry.listWorkspaces?.() ?? [], getProject: (id) => registry.getProject(id), get: (id) => registry.get(id) })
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
    this.deps.timeline?.landed(masterId, sessionId, members.find((m) => m.id === sessionId)?.title ?? (sessionId === masterId ? this.deps.registry.get(masterId)?.title : null) ?? '')
    row.held = row.held.filter((id) => id !== sessionId)
    delete row.holds[sessionId]
    row.branches[sessionId] = branch
    row.subjects[sessionId] = subjects
    if (arm) row.armed = true
    // Landed while the end holds the batch: what the end's next step runs on would lack it, or hold it unchecked.
    // Under boot's hold too, on purpose: where boot then follows a deploy, the end after it gives way to this
    // landing; on any other row the mark means nothing, and the next end drops it at its start.
    if (arm && this.gating.has(masterId)) row.landedLate = true
    if (this.step(row, land).status !== 'running') this.begin(row, land, '')
    this.logLine(row, land, `${branch} landed${isRemoteAgentId(sessionId) ? ` on ${this.hostName(sessionId)}` : ''}`)
    this.progress(row, land, { done: row.landed.length, total: Math.max(members.length, row.landed.length) })
    this.detail(row, land, this.landDetail(row))
    this.landedBelow(masterId, sessionId, subjects)
  }

  /** The end steps back to pending after a landing, unless they are running now. */
  private reopen(row: StoredBatch): void {
    // Under boot's hold nothing is reset: the row may hold a deploy to follow or an end to go on with, and only
    // boot's look knows. The look resets it then, unless a run it started holds the batch (`resumeAfterBoot`).
    if (this.gating.all) {
      this.reopenAtBoot.add(row.masterId)
      return
    }
    const endSteps = this.specs(row).filter((s) => s.kind !== 'land' && s.when !== 'each-landing')
    if ((row.finishedAt || endSteps.some((s) => this.step(row, s.id).status !== 'pending')) && !this.gating.has(row.masterId)) {
      for (const s of endSteps) this.reset(row, s.id)
      row.finishedAt = null
      delete row.phase
      row.version = null
      row.deployRef = null
      row.deployId = null
      row.deployCommit = null
      delete row.released
      // And what the cycle before left of its publish: a wait for a Mac, the time a Mac was asked.
      delete row.publishWait
      delete row.publishAsked
    }
  }

  /** A sub-master's batch landed a branch: the project head moved for the
   *  batch above too, so its row keeps the landing (its notes, its early
   *  gate) and its end steps run again once every thread is done. Only
   *  within one project: a batch gates and releases its own checkout. A job's
   *  master that runs in no repo has the one its landings are in, those from
   *  below too, so it keeps each with where it landed (`homeOf`). */
  private landedBelow(masterId: string, sessionId: string, subjects: string[], seen = new Set<string>()): void {
    const master = this.deps.registry.get(masterId)
    if (!master || !isSubMaster(master) || seen.has(masterId)) return
    seen.add(masterId)
    const top = this.deps.registry.get(master.masterId!)
    const leaf = this.deps.registry.get(sessionId)
    // A leaf that names another project landed in another checkout (one with none took its master's).
    if (!top || (sessionScopeOf(top) !== 'work' && (top.projectId !== master.projectId || (leaf?.projectId && leaf.projectId !== top.projectId)))) return
    const above = this.liveRow(top.id)
    if (!above) return
    this.reopen(above)
    above.below[sessionId] = subjects
    for (const projectId of this.rows.get(masterId)?.landedIn?.[sessionId] ?? ['']) this.landedAt(above, sessionId, projectId)
    above.armed = true
    if (this.gating.has(top.id)) above.landedLate = true
    this.save(above)
    this.schedule(top.id)
    this.landedBelow(top.id, sessionId, subjects, seen)
  }

  /**
   * A far landing whose receipt names where it actually landed (the repository its host reads for the thread's
   * checkout, the target branch) other than its code master's project: it is in another checkout, so it is not this
   * batch's. Either side unknown (an older host, a project with no repository read, a checkout on its current
   * branch, a Work master's linked work): it counts, as before.
   */
  private otherDestination(l: Pick<RemoteLanding, 'masterId' | 'target'> & { repo?: string }): boolean {
    const master = this.deps.registry.get(l.masterId)
    const project = master?.projectId ? this.deps.registry.getProject(master.projectId) : null
    if (!project) return false
    if (project.branch && l.target !== project.branch) return true
    const own = this.deps.registry.listWorkspaces?.().find((w) => w.id === project.workspaceId)?.githubRepo
    return !!own && !!l.repo && own.toLowerCase() !== l.repo.toLowerCase()
  }

  /** This host's own copy of the repo a far thread landed in, for a job's master that runs in none (`homeOf`): the one
   *  project on that repository and branch, in a workspace he linked to the job. One that names no branch may be it:
   *  the steps refuse a checkout that lacks the commit that landed (`syncOrigin`). */
  private copyOf(l: RemoteLanding): string | null {
    const master = this.deps.registry.get(l.masterId)
    if (!master || sessionScopeOf(master) !== 'work' || !l.repo) return null
    const repo = l.repo.toLowerCase()
    const facts = this.facts()
    const job = workspaceOfSession(facts, master)
    if (!job) return null
    const here = facts.workspaces().filter((w) => w.githubRepo?.toLowerCase() === repo && workspacesLinked(facts, sideOf(facts, job), sideOf(facts, w))).map((w) => w.id)
    const all = (this.deps.registry.listProjects?.() ?? []).filter((p) => !p.archived && here.includes(p.workspaceId))
    const named = all.filter((p) => p.branch === l.target)
    const found = named.length ? named : all.filter((p) => !p.branch)
    return found.length === 1 ? found[0].id : null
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
    const id = encodeAgentId(l.environmentId, l.sessionId)
    if ((l.phase === 'ask' || l.phase === 'hold') && l.withdraw) {
      // His Stop came while that host asked (or a withdrawal owed since it was lost, or since that host restarted
      // mid-handshake): the hold its landing recorded is let go of, unless the end has begun to merge it or it is
      // another landing's (by its id, else its commit). Nothing is recorded; the answer is what holds now. Whether
      // or not the batch is gone: a hold made before its master went away is still its own, and a pin again finds
      // it as its host left it.
      const row = this.row(l.masterId)
      const land = this.landId(row)
      const h = row.holds[id]
      if (!h) return { hold: false }
      const other = l.holdId || h.holdId ? h.holdId !== l.holdId : (h.head ?? null) !== (l.sha ?? null)
      if (other || this.merging.has(`${l.masterId}\0${id}`)) return { hold: true }
      delete row.holds[id]
      row.held = row.held.filter((x) => x !== id)
      this.logLine(row, land, `${l.branch} let go of: its thread on ${this.hostName(id)} was stopped while it landed`)
      this.detail(row, land, row.held.length ? `${row.held.length} held for the end${row.landed.length ? `, ${row.landed.length} landed` : ''}` : this.landDetail(row))
      this.save(row)
      this.schedule(l.masterId)
      return { hold: false }
    }
    // A gone batch holds, confirms and records nothing: its thread lands on its own.
    const row = this.liveRow(l.masterId)
    if (!row) return { hold: false }
    // A job's master that runs in no repo has no checkout to merge a far host's branch in: that thread lands there.
    const holds = row.rules.land === 'all-at-once' && !this.otherDestination(l) && sessionScopeOf(this.deps.registry.get(l.masterId) ?? {}) !== 'work'
    if (l.phase === 'check') return { hold: holds }
    const land = this.landId(row)
    if (l.phase === 'confirm') {
      // Its host took the hold: the one of that id stands. One gone (withdrawn, merged, its thread out of the batch,
      // replaced by a newer landing of the thread) is not made again, and the answer says so.
      const h = row.holds[id]
      if (!h || !l.holdId || h.holdId !== l.holdId) return { hold: false }
      if (h.provisional) {
        const { provisional: _was, ...rest } = h
        row.holds[id] = rest
        this.save(row)
        this.schedule(l.masterId)
      }
      return { hold: true }
    }
    if (l.phase === 'ask' || l.phase === 'hold') {
      if (!holds) return { hold: false }
      if (!row.held.includes(id)) row.held.push(id)
      // A `hold` asked again (its answer was lost) is the same hold, as it stood.
      const again = l.phase === 'hold' && l.holdId && row.holds[id]?.holdId === l.holdId ? row.holds[id] : null
      // A marked thread's host names the commit it checked (`sha`): the end merges that one from origin. A `hold`
      // is provisional until its host confirms it took it; an `ask` (an older host) stands at once.
      row.holds[id] = again ?? {
        sessionId: id,
        cwd: '',
        branch: l.branch,
        target: l.target,
        push: true,
        subjects: l.subjects,
        host: l.environmentId,
        ...(l.sha ? { head: l.sha } : {}),
        ...(l.phase === 'hold' && l.holdId ? { holdId: l.holdId, provisional: true as const } : {})
      }
      row.armed = true
      if (this.step(row, land).status !== 'running') this.begin(row, land, '')
      this.logLine(row, land, `${l.branch} held for the end (pushed to origin from ${this.hostName(id)})`)
      this.detail(row, land, `${row.held.length} held for the end${row.landed.length ? `, ${row.landed.length} landed` : ''}`)
      this.save(row)
      this.schedule(l.masterId)
      return { hold: true }
    }
    if (this.otherDestination(l)) {
      // It landed in its own project's copy, not this batch's: neither recorded here nor told to the batch above.
      this.logLine(row, land, `${l.branch} landed on ${this.hostName(id)} in another project; not this batch's`)
      this.save(row)
      return { hold: false }
    }
    // The commit its host landed, kept: the steps here run on origin's head, which must hold it (`syncOrigin`).
    if (l.sha) row.farCommits = [...(row.farCommits ?? []).filter((c) => c.sha !== l.sha), { id, branch: l.branch, sha: l.sha }].slice(-FAR_COMMITS_MAX)
    // An earlier landing of the thread whose receipt comes after the newer one's: its commit is kept, and the newer
    // landing stays what the batch shows (its branch, subjects and time), and nothing reopens for what is already in.
    if (l.at !== undefined && (row.farLandedAt?.[id] ?? -Infinity) > l.at) {
      this.logLine(row, this.landId(row), `${l.branch} at ${(l.sha ?? '').slice(0, 10)}: an earlier landing on ${this.hostName(id)}, reported late; the newer one stands`)
      this.landedAt(row, id, this.copyOf(l))
      this.save(row)
      return { hold: false }
    }
    if (l.at !== undefined) row.farLandedAt = { ...row.farLandedAt, [id]: l.at }
    const at = this.copyOf(l)
    this.landedAt(row, id, at)
    this.record(row, id, l.branch, l.subjects)
    this.bindLanded(row)
    const debt = this.oweCommands(row, at)
    this.save(row)
    // Under boot's hold its commands wait, owed on the row: the review after the look runs them.
    if (debt && !this.gating.all) this.runLandingSteps(row, debt)
    this.schedule(l.masterId)
    return { hold: false }
  }

  /** The `each-landing` steps, in order, after a landing: serialized per
   *  master, holding the gating so the end waits for them; a red one tells
   *  the master and never blocks the end. The hold is taken when the run
   *  joins the line, not when its turn comes: a review already queued, or
   *  one between two landings' runs, once started the end ahead of them. */
  /** A landing's own each-landing commands, in order, put on the row (saved by the caller with the landing). */
  private oweCommands(row: StoredBatch, projectId?: string | null): LandingDebt | null {
    const ship = projectId && sessionScopeOf(this.deps.registry.get(row.masterId) ?? {}) === 'work' ? this.shipFor(projectId) : null
    const commands = (ship?.steps ?? this.specs(row)).filter((s) => s.when === 'each-landing').map((s) => s.id)
    if (!commands.length) return null
    const debt: LandingDebt = { id: randomUUID(), commands, ...(ship ? { projectId: projectId! } : {}) }
    row.landingDebts = [...(row.landingDebts ?? []), debt]
    return debt
  }

  /** Landing debts a run of this process has taken (queued or running): a replay never takes one twice. */
  private readonly debtsTaken = new Set<string>()
  /** The claim's key: the master and the list, so two masters' lists never meet (two older rows both read as 'owed'). */
  private taken(row: StoredBatch, debt: LandingDebt): string {
    return `${row.masterId}\0${debt.id}`
  }

  /** One landing's each-landing commands, in order, in the master's one line of such runs: serialized per master,
   *  holding the gating while any run waits or runs, so the end waits for them all; a red one tells the master and
   *  never blocks the end. Each command leaves this landing's debt in the write that starts it; a red one, or a run
   *  with nowhere to run, clears this landing's rest; a gone master leaves the rest owed to the pin. */
  private runLandingSteps(row: StoredBatch, debt: LandingDebt): boolean {
    // Commands the rules no longer name are owed nothing.
    const ship = debt.projectId ? this.shipFor(debt.projectId) : null
    const list = debt.projectId ? (ship?.steps ?? []) : this.specs(row)
    const specs = debt.commands.map((id) => list.find((s) => s.id === id && s.when === 'each-landing')).filter((s): s is BatchStepSpec => !!s)
    if (specs.length !== debt.commands.length) {
      debt.commands = specs.map((s) => s.id)
      if (!specs.length) this.dropDebt(row, debt)
      this.save(row)
    }
    if (specs.length === 0) return false
    const masterId = row.masterId
    this.debtsTaken.add(this.taken(row, debt))
    this.gating.add(masterId)
    this.working.add(masterId)
    // This run's checks, each still to start: counted from the moment the run joins the line.
    const waits = specs.map((s) => s.id)
    this.landingWaits.set(masterId, [...(this.landingWaits.get(masterId) ?? []), waits])
    this.timesMoved(masterId)
    const prev = this.landingRuns.get(masterId) ?? Promise.resolve()
    const run = prev.then(async () => {
      try {
        if (this.disposed) return
        const master = this.deps.registry.get(masterId)
        const project = debt.projectId ? this.deps.registry.getProject(debt.projectId) : this.stepsIn(master)
        // Nowhere to run them (no master, no project): the run ends, and this landing owes nothing.
        if (!master || !project) return this.clearDebt(row, debt)
        for (const spec of specs) {
          // Off the list as it begins (`begin` tells, with the step running): never neither still to start nor running.
          waits.shift()
          // A command leaves this landing's debt in the write that starts it, and not before: a restart while it waits
          // in line keeps it owed (`resumeAfterBoot`).
          const his = ship && { ship, stepId: spec.id, projectId: debt.projectId! }
          const ok = await this.runShell(master, row, his ? this.shipRow(row, ship, spec) : spec, project.cwd, false, () => this.claim(row, debt, spec.id), his ?? undefined)
          // His master gone at its turn: this command and the ones after it never started, and stay owed to the pin.
          if (ok === 'deferred') break
          if (!ok) {
            // A red command ends the run: the rest of this landing's commands are owed nothing.
            this.clearDebt(row, debt)
            const step = this.step(row, spec.id)
            this.tell(master, 'failed', `The batch's step "${spec.name}" FAILED after a landing: ${step.detail}\n\n${logTail(step.log.join('\n'), GATE_TEXT_TAIL)}`)
            break
          }
        }
      } finally {
        this.debtsTaken.delete(this.taken(row, debt))
        // Done, cut short by a red check, or never begun: nothing of this run is still to start.
        const line = (this.landingWaits.get(masterId) ?? []).filter((w) => w !== waits)
        if (line.length) this.landingWaits.set(masterId, line)
        else this.landingWaits.delete(masterId)
        this.timesMoved(masterId)
        // Each run holds the end once (`gating` counts): the line holds it while any run waits or runs.
        this.working.delete(masterId)
        this.gating.delete(masterId)
        this.schedule(masterId)
      }
    })
    this.landingRuns.set(masterId, run.catch(() => undefined))
    return true
  }

  /** A project's step as this batch shows it: the row's own while the batch holds that project's list (`bindShip`), else
   *  one beside the batch's steps, named for its project, as `otherShips` shows it. */
  private shipRow(row: StoredBatch, ship: ProjectShip, spec: BatchStepSpec): BatchStepSpec {
    if (row.shipOf === ship.id) return spec
    const view = { ...spec, id: shipStepId(ship, spec.id), name: `${ship.name} · ${spec.name}` }
    if (!row.shipSteps?.some((s) => s.id === view.id)) row.shipSteps = [...(row.shipSteps ?? []), emptyStep(view)]
    return view
  }

  /** Run every landing's list no run of this process holds, and wait for the master's line of such runs to settle:
   *  true when nothing is owed after it. */
  private async drainLandings(row: StoredBatch): Promise<boolean> {
    for (const debt of [...(row.landingDebts ?? [])]) if (!this.debtsTaken.has(this.taken(row, debt))) this.runLandingSteps(row, debt)
    for (let run = this.landingRuns.get(row.masterId); run; ) {
      await run
      const next = this.landingRuns.get(row.masterId)
      if (next === run) break
      run = next
    }
    return !this.disposed && !row.landingDebts?.length
  }

  /** A landing's command started: off that landing's debt (saved with its start, `runShell`). */
  private claim(row: StoredBatch, debt: LandingDebt, id: string): void {
    debt.commands = debt.commands.filter((x) => x !== id)
    if (!debt.commands.length) this.dropDebt(row, debt)
  }

  /** A landing's run ended (red, or nowhere to run): its commands not started are owed nothing. */
  private clearDebt(row: StoredBatch, debt: LandingDebt): void {
    if (!(row.landingDebts ?? []).includes(debt)) return
    this.dropDebt(row, debt)
    this.save(row)
  }

  private dropDebt(row: StoredBatch, debt: LandingDebt): void {
    const left = (row.landingDebts ?? []).filter((d) => d !== debt)
    if (left.length) row.landingDebts = left
    else delete row.landingDebts
  }

  /** Whether `hold` would hold this child's landing now, asked with nothing recorded: a landing its batch may hold
   *  for its end shares no check with other waiting landings (mergeReview.ts `landStack`). A closed engine says yes,
   *  so nothing is stacked past a batch it cannot read. */
  wouldHold(session: SessionMeta): boolean {
    if (!session.masterId) return false
    if (this.disposed) return true
    return this.liveRow(session.masterId)?.rules.land === 'all-at-once'
  }

  /** merge_branch asks before a batch child's fast-forward: under
   *  all-at-once the landing is recorded and held, and the answer is the
   *  text the child reads; under as-they-finish, null (merge now). */
  hold(session: SessionMeta, landing: Omit<HeldLanding, 'sessionId'>): string | null {
    if (!session.masterId) return null
    // As for a far landing (remoteLanding): no answer from a closed engine, so the landing refuses and nothing merges.
    if (this.disposed) throw new Error(CLOSED)
    // A gone batch runs no end that would merge a hold: the thread lands now, as one of his own.
    const row = this.liveRow(session.masterId)
    if (!row || row.rules.land !== 'all-at-once') return null
    const land = this.landId(row)
    const previous = row.holds[session.id]
    if (previous && previous.cwd !== landing.cwd)
      throw new Error(`This batch still holds ${previous.branch} in another repo. It cannot replace that landing.`)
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
      if (this.protoAtWork(s)) return false
      // A resume this host owes it is a wait, as a far one's is: it is paused, not at rest.
      if (this.deps.registry.resumesItself?.(s.id)) return false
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
    // One he archived by hand on its host: shelved work holds no end, until a read says he restored it (I R7-S1).
    if (m.remote?.byHand) return true
    // Its landing still runs on its host (merge_branch let its call go and the turn ended): the branch is not in yet.
    // Nor one stopped on a usage limit that its host resumes by itself (`resumes`): it is not finished, only paused there.
    // Nor one whose hold here waits for its host to confirm it (`provisional`): its landing is still being decided there.
    const provisional = !!(m.remote?.masterId && this.rows.get(m.remote.masterId)?.holds[m.id]?.provisional)
    // Nor one whose brief is still on its way there (`kickoff` with no `briefIn`; a host before round 16 says only
    // `kickoff`, read the same), whatever its type: read before any type's own rule, since an idle prototype with no
    // brief yet shows nothing.
    if (m.remote?.kickoff && !m.remote.briefIn) return false
    // A far prototype is judged as its own host judges it (its pins and its preview are that host's to know).
    // Its status first: a working status is work whatever an earlier read said; only a watch asks its host's facts.
    // Judged as a prototype here is: at rest by its looks, a failed turn its own business (it never lands, never
    // blocks, and stays unarchived). Only a resume its host owes it is a wait: once its host owes none, it is done.
    if (isPrototype(m)) return !m.remote?.resumes && (m.status === 'watching' ? m.remote?.prototype?.atWork === false : !looksAtWork(m))
    // Nor one whose last turn failed there (`failed`): idle is no finish, as for a failed thread here.
    // Nor one that ran its first turn and completed none there (`kickoff`, `stopped`): it did no work, as such a thread
    // here (no-turn, was stopped).
    // Nor a planner in its handoff there (`handoff`): its plan complete and its build not yet taken in here, as a planner
    // here is not done until its build exists (`done`).
    return REMOTE_DONE.has(m.status) && !m.remote?.landing && !m.remote?.resumes && !m.remote?.failed && !m.remote?.stopped && !m.remote?.kickoff && !m.remote?.handoff && !provisional
  }

  /** Done, and nothing of his still waits in it: what Archive done and
   *  `archive-children` take. One whose branch the batch holds stays until
   *  the end has landed it. A prototype that is showing looks stays
   *  until he has picked one (looks.ts): archiving it would take the looks
   *  off his board. One on another host is judged by what its host says of
   *  its looks, and stays where its host says nothing. */
  private archivable(m: BatchMember): boolean {
    // One he archived by hand on its host is archived already: not Archive done's to take (I R6-S3, R7-S1).
    if (m.remote?.byHand) return false
    if (!this.memberDone(m)) return false
    // Its branch is held for the end: that still waits in it, and archiving it as done must not lose it.
    const masterId = m.local?.masterId ?? m.remote?.masterId
    if (masterId && this.rows.get(masterId)?.holds[m.id]) return false
    if (!isPrototype(m)) return true
    // One on another host by its host's own word that Archive done may take it (its rule: settled cleanly, nothing to
    // pick); one whose host cannot say stays. Its host checks again when the archive reaches it (`atRest`).
    // One his Stop ended before a turn completed is done for the batch and stays: the work he may pick up (R16-S3).
    if (!m.local) return m.remote?.prototype?.archivable === true && SETTLED_PROTOTYPE.has(m.status) && !m.remote.stopped
    // Stopped is not settled: one asking him a question, paused or failed holds what he must answer, and an archive would stop it and shelve that.
    if (!SETTLED_PROTOTYPE.has(m.local.status) || m.local.failure) return false
    if ((this.deps.registry.lastTurnStopped?.(m.local.id) ?? false) && !(this.deps.registry.hasCompletedTurn?.(m.local.id) ?? true)) return false
    const doc = this.deps.looks?.(m.local.id)
    return !doc || showingCount(m.local, doc) === 0
  }

  /** A local prototype still works (looks.ts `looksAtWork`): its pins and its preview's calls as this host holds them. */
  private protoAtWork(s: SessionMeta): boolean {
    const doc = this.deps.looks?.(s.id)
    return looksAtWork(s, doc?.looks.length ?? 0, doc?.previews)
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
    // nothing), and one its host owes a resume settles only once it ends (a settle lost on the way would leave it owed
    // here for ever): their hosts are read again too.
    // And a batch whose last word is owed while it has far threads (`phase`): the completion check reads their hosts.
    // And one whose far thread its last read said failed: a retry there that ends clean settles idle, and only a read
    // says the failure has gone.
    const landing = [...this.rows.keys()].filter(
      (id) => (this.deps.remote?.children(id) ?? []).some((r) => r.landing || r.resumes || r.failed || r.stopped || r.handoff || inPlacement(r) || (r.kickoff && r.briefIn)) || (this.rows.get(id)?.phase?.at === 'owed' && !this.gating.has(id) && (this.deps.remote?.children(id) ?? []).length)
    )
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

  /** A link to a host came up (index.ts `linkOpened`): a settle that host sent while the link was down is lost, and
   *  the host watch takes no batch on a last read that said its thread works. Every armed batch, and every one whose
   *  last word is owed, with a thread on that host is reviewed once, with its hosts read afresh. Answers them. */
  linkUp(environmentId: string): string[] {
    void this.deps.registry.masterArchive?.retryMembers(environmentId)
    // A batch with a start in placement there is read too: the read sends an unanswered one again, and hears a refusal
    // (crossHostAgents.ts).
    const ids = [...this.rows.values()]
      .filter((row) => row.armed || row.phase?.at === 'owed' || (this.deps.remote?.children(row.masterId) ?? []).some(inPlacement))
      .map((row) => row.masterId)
      .filter((id) => (this.deps.remote?.children(id) ?? []).some((r) => r.environmentId === environmentId))
    // Due whatever is out: a read under way may already have passed that host. The review it schedules shares one read
    // after the one out (readHosts), and one that cannot read now (the end holds the batch) leaves it due for later.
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
    // Boot has not looked at the rows yet (`holdForBoot`): nothing of this batch is read, written or told before it
    // has (its saved outage and its unfinished end are boot's to read first). The review runs after the look.
    if (this.gating.all) {
      this.dueUnderGuard.add(masterId)
      return
    }
    const master = this.deps.registry.get(masterId)
    if (!master || master.archived || !master.isMaster) return
    const row = this.row(masterId)
    this.freeStuck(row)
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
    } else if (!row.armed && members.some((m) => !(m.remote && inPlacement(m.remote)) && !row.ranChildren!.includes(m.id))) {
      // A far start in placement (its answer out, or answered `starting`) is no member yet: it waits (`joinedSince`)
      // and arms nothing; a child that joins does.
      row.armed = true
      this.save(row)
    }
    // A review that comes while the end holds its guard (a far start's admission or refusal) is kept for when it lets go.
    if (this.gating.has(masterId)) this.dueUnderGuard.add(masterId)
    // The end owes its last word: every door (a thread's settle, the host watch, a nudge) comes to the one completion
    // check (`thenPhase`), which reads the hosts, decides what holds the batch and says it. Not while the end holds its
    // guard: the pass under way decides.
    // A run the end stopped because his master was gone, its next step owed on its record (`stepsFrom`): pinned again,
    // it goes on from there, as a restart resumes one (`resumeSteps`).
    // Landings' commands no run of this process has taken (his gone master left them, or a restart cut their run): they
    // run first, each landing's once, in order, and the end waits on them. Each stays owed until its command starts.
    if (!this.gating.has(masterId)) {
      const owed = (row.landingDebts ?? []).filter((d) => !this.debtsTaken.has(this.taken(row, d)))
      if (owed.map((d) => this.runLandingSteps(row, d)).some(Boolean)) return
    }
    if (row.phase?.at === 'steps' && !row.armed && this.runRecord(row) && !this.gating.has(masterId) && !this.joinedSince(row)) {
      this.gating.add(masterId)
      this.logLine(row, this.landId(row), "== the master is back: the end's steps run on from where they stood")
      await this.resumeSteps(row)
      return
    }
    if (row.phase?.at === 'owed' && !row.armed) {
      // The pass under way decides; a host due meanwhile (a reconnect) stays due, and is read when it lets go.
      if (this.gating.has(masterId)) return
      this.hostChecks.delete(masterId)
      this.gating.add(masterId)
      this.working.add(masterId)
      try {
        await this.thenPhase(master, row)
      } finally {
        // In one stretch with the guard: between the two, a review would find it held by nothing (`freeStuck`).
        this.working.delete(masterId)
        this.letGo(row)
      }
      return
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
    this.forgetTold(masterId, members)
    const { blocked, who } = this.blockNow(masterId, members)
    this.sayBlocked(master, row, blocked, who)
    if (blocked) {
      // A pass ends when nothing is live, whatever holds the end: a thread failed or stopped at rest is in no later pass.
      if (this.atRest(masterId, members)) this.restAt(row, members)
      return
    }
    if (members.length === 0 || !row.armed || this.gating.has(masterId)) {
      if (!this.open(masterId)) {
        if (master.status === 'watching') this.deps.registry.masterIdle?.(masterId)
        this.restAt(row, members)
        this.deps.registry.batchClosed?.(masterId)
      }
      return
    }
    if (!this.allDone(members)) return
    await this.finish(master, row, members)
  }

  /** What blocks the batch now, and on whom: a thread errored, stopped, paused, failed or ended without completing,
   *  else a host out of reach (its thread not done named first). One answer for the review before the end and for
   *  the last word's completion check (`owe`). */
  private blockNow(masterId: string, members: BatchMember[]): { blocked: BatchState['blocked']; who: BatchMember | null } {
    // A host that does not answer holds the end whatever its thread last
    // said: one last seen done may have started again unseen (his message
    // there, a resume after a limit), and a release cut past it cannot be
    // taken back. The one still out is named first.
    const down = this.unreachable.get(masterId)
    const onDown = down ? members.filter((m) => m.remote && down.has(m.remote.environmentId)) : []
    const away = onDown.find((m) => !this.memberDone(m)) ?? onDown[0]
    const noTurn = (m: MemberLike): boolean => this.noTurn(m)
    const interrupted = (m: MemberLike): boolean => this.interrupted(m)
    // One he archived by hand on its host is shelved: whatever its last recorded state, it blocks nothing (I R7-S1).
    const blocker = members.find((m) => !m.remote?.byHand && blockOf(m, noTurn, interrupted))
    const blocked: BatchState['blocked'] = blocker
      ? { sessionId: blocker.id, why: blockOf(blocker, noTurn, interrupted)! }
      : away
        ? { sessionId: away.id, why: 'unreachable', environmentId: away.environmentId! }
        : null
    return { blocked, who: blocker ?? away ?? null }
  }

  /** A thread seen done and in reach: its reasons told the master are forgotten, so a later failure of it is told
   *  again. One retrying a failed turn goes through running, never done, so it is still told once. */
  private forgetTold(masterId: string, members: BatchMember[] = this.members(masterId)): void {
    const down = this.unreachable.get(masterId)
    for (const m of members) {
      if (!this.memberDone(m) || (m.remote && down?.has(m.remote.environmentId))) continue
      for (const key of this.toldBlocked) if (key.startsWith(`${m.id}:`)) this.toldBlocked.delete(key)
    }
  }

  /** An idle child with a user turn but no completed one ended without completing (interrupted, max turns): nobody
   *  would ever move it. */
  private noTurn(m: MemberLike): boolean {
    return !!m.local && (this.deps.registry.hasUserText?.(m.id) ?? false) && !(this.deps.registry.hasCompletedTurn?.(m.id) ?? true)
  }

  private interrupted(m: MemberLike): boolean {
    return this.deps.registry.lastTurnStopped?.(m.id) ?? false
  }

  /** Keeps what blocks the batch on its row, and tells the master once per thread and reason, before the end's steps
   *  run (with the last word owed, the completion check tells it: `owe`). */
  private sayBlocked(master: SessionMeta, row: StoredBatch, blocked: BatchState['blocked'], who: BatchMember | null): void {
    if (JSON.stringify(blocked) !== JSON.stringify(row.blocked)) {
      row.blocked = blocked
      row.blockedAt = who?.local?.failure?.at ?? this.now()
      this.save(row)
    }
    if (!blocked || !who) return
    const key = `${blocked.sessionId}:${blocked.why}`
    // A far thread's own host says whether it resumes it by itself (its read's `resumes`); this host's registry knows only its own.
    // A host out of reach is said whatever its last read claimed: that read may be stale, and he can archive the thread.
    const resumes = blocked.why !== 'unreachable' && (who.remote ? !!who.remote.resumes : !!this.deps.registry.resumesItself?.(blocked.sessionId))
    if (!this.toldBlocked.has(key) && !resumes) {
      this.toldBlocked.add(key)
      const where = who.environmentId ? ` on ${this.deps.remote?.hostName?.(who.environmentId) ?? who.environmentId}` : ''
      const down = blocked.why === 'unreachable'
      const wayOut = down
        ? `If that host is gone for good, take the thread out with ${ARCHIVE_THREADS_TOOL_NAME}: it leaves the batch here.`
        : `Fix it (a message, a new thread) or take it out of the batch (${ARCHIVE_THREADS_TOOL_NAME})`
      this.tell(
        master,
        'blocked',
        down
            ? `${
                this.memberDone(who)
                  ? `The batch's end waits: batch thread "${who.title}" (${who.id})${where} was last seen done, but its host is out of reach (the link is down) and it may have started again unseen. The batch's steps run once the host answers and every thread is done.`
                  : `The batch cannot finish yet: batch thread "${who.title}" (${who.id})${where} is out of reach (the link to its host is down). It stays in the batch; the batch's steps run once the host is back and every thread is done.`
              } ${wayOut} ${pointer('computers')}`
            : `The batch cannot finish: batch thread "${who.title}" (${who.id})${where} ${blockReason(blocked.why as BlockWhy, who)}. ${wayOut}; the batch's steps run once every thread is done.`,
        blocked.why === 'unreachable'
      )
    }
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
    delete row.phase
    this.save(row)
    return true
  }

  /** The land step (what was held, in landing order), then the steps the
   *  rules name in order; a red one stops the rest. */
  private async finish(master: SessionMeta, row: StoredBatch, members: BatchMember[]): Promise<void> {
    // A job's master that runs in no repo has the checkout its batch landed in, once it has (`homeOf`), read again
    // below when the held branches are in.
    const work = sessionScopeOf(master) === 'work'
    const begun = this.stepsIn(master)
    if (!begun) return
    let project = begun
    // An end step still running is no run of this end's (the guard was free): a publish the restart cut, watched on
    // the feed, or one an act left when it gave way. This end runs it again, so it is reset now, and what watched it
    // ends there (`publishLostAtBoot` holds to the step's run): it settles nothing on this end's steps or its record.
    // Before his project's steps are read: a step that reads as running would keep the list the row held (`bindShip`).
    for (const s of this.specs(row)) if (s.kind !== 'land' && s.when !== 'each-landing' && this.step(row, s.id).status === 'running') this.reset(row, s.id)
    // His project's ship steps, read now: the end runs them, never a list written into the row.
    this.bindShip(row, true)
    // A fresh end runs every other project's ship steps afresh.
    delete row.shipSteps
    row.armed = false
    row.ranChildren = members.map((m) => m.id)
    row.finishedAt = null
    // This end runs on every landing so far: only one after this moment makes it give way.
    delete row.landedLate
    // An end is no batch_gate run: a mark one left (its process ended before it was told) does not name this one's steps.
    delete row.gateCall
    // The end owns its phase from its first write (until then the row on disk is armed, and boot runs the end again):
    // a restart between two of its steps finds it, and resumes them.
    row.phase = { at: 'steps', run: randomUUID(), next: 0, said: {} }
    this.gating.add(master.id)
    this.working.add(master.id)
    let handedOff = false
    try {
      let target = project.cwd ? (project.branch ?? (await this.branchOf(project.cwd))) : null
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
      let stopped: HeldLanding | null = null
      const untried: string[] = []
      for (const [i, id] of toMerge.entries()) {
        let h = row.holds[id]
        if (!h) continue
        // Its host never confirmed it (the thread may have been stopped): nothing of it merges, and it stays for its word.
        if (h.provisional) continue
        // Read at the merge, not from the list above: a far thread whose record left the batch since it held is no
        // longer the batch's to land, nor a local one that names another master now. A local thread only
        // archived (or deleted since) was told its work is recorded, and lands.
        const here = h.host ? null : this.deps.registry.get(id)
        if (h.host ? !this.members(master.id).some((m) => m.id === id) : !!here && here.masterId !== master.id) {
          this.leave(row, [id])
          continue
        }
        if (stopped) {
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
          if (!h.host && h.branch.startsWith(`tc/link-${id}-`) && (!thread || !this.deps.landHeld))
            throw new Error('The host cannot verify this held checkout against its workspace.')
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
            // At its turn: still the batch's to land, and from here past withdrawal.
            // The one live check: where each act of a held landing starts (landHeld), and a merge at its first write
            // (mergeBranch.ts atFirstWrite); never later inside a merge, whose move, push and receipt go together.
            const live = (): void => {
              if (!this.actStarts(row, false) || this.joinedSince(row)) throw new MasterGone()
            }
            // At its turn: who holds the branch. Withdrawn while it waited, it is no longer the batch's to land.
            const atTurn = (): void => {
              if (row.holds[id] !== held) throw new HoldGone()
              this.merging.add(key)
            }
            // The line of the repo the merge moves: the project's for a far host's landing (taken from origin into the
            // project checkout), else the hold's own checkout's (an adopted child may land on another repo).
            const line = await lineOf(h.host ? project.cwd : held.cwd)
            const turn = <T>(fn: () => Promise<T>): Promise<T> =>
              this.queue.run(
                `land ${held.branch}`,
                () => {
                  atTurn()
                  return fn()
                },
                undefined,
                undefined,
                this.closing.signal,
                undefined,
                { what: 'land', line }
              )
            result = h.host
              ? await turn(() => this.mergeFromOrigin(begun.cwd, held.branch, held.target, held.push, held.head, this.closing.signal, live))
              : this.deps.landHeld && thread
                ? await this.deps.landHeld(thread, { ...h, head: h.head }, { checked, rebased, signal: this.closing.signal, atTurn, live })
                : await turn(() => this.merge(held.cwd, held.branch, held.target, held.push, held.head, atFirstWrite(live)))
          } finally {
            this.merging.delete(key)
          }
        } catch (err) {
          // The host closing (this engine, or the landing's own close before it): no merge failed. The land step stays
          // running, so the next boot runs the end again, and a merge is safe to make twice.
          if (this.disposed || err instanceof ShuttingDown || err instanceof LeftQueue) return
          // Withdrawn while it waited its turn: no longer the batch's to land.
          if (err instanceof HoldGone) continue
          // His master gone while it waited its turn: what did not merge stays held, and the end runs again from the
          // land step once he pins it again (armed, as for a hold that came late).
          if (err instanceof MasterGone) {
            row.armed = true
            delete row.phase
            this.save(row)
            return
          }
          const why = err instanceof Error ? err.message : String(err)
          this.logLine(row, land, `✗ ${h.branch}: ${why}`)
          out.push({ branch: h.branch, why })
          // A merge that may have moved the target (merged here with the push refused, or a target nobody could
          // read back) ends the pass: the next branch would land on a target nobody is sure of. Any other branch
          // that does not land is left held and the pass goes on: the ones after it may still apply.
          if (err instanceof MergeRefusal && (err.merged || err.unknown)) stopped = h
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
        const at = here ? this.projectOf(here, h.branch, h.cwd) : null
        this.landedAt(row, id, at)
        this.record(row, id, h.branch, h.subjects, false)
        this.bindLanded(row, true)
        // A merge the end made is a landing: its each-landing commands are owed in the same write, and run before the
        // end goes on (`drainLandings`).
        this.oweCommands(row, at)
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
        const fixes = out.filter((o) => o.branch !== stopped?.branch)
        const next = [
          fixes.length ? `${fixes.length === 1 ? 'Its thread puts it right' : 'Each thread puts its own right'} as the reason says (a rebase, or its access or link back) and calls merge_branch again; the batch finishes once every thread is done.` : '',
          stopped ? `The pass stopped at ${stopped.branch}: put that right in ${(work && stopped.cwd) || project.cwd} (the push, or the state of ${stopped.target}), then set the rules again with ${BATCH_RULES_TOOL_NAME} (the same steps will do) to run the batch's end again.${untried.length ? ` Not tried, still held: ${untried.join(', ')}.` : ''}` : ''
        ]
          .filter(Boolean)
          .join(' ')
        const what =
          out.length === 1
            ? `The batch's merge of ${out[0].branch} failed: ${out[0].why}.`
            : `The batch could not land ${out.length} held branches; they stay held.\n${out.map((o) => `- ${o.branch}: ${o.why}`).join('\n')}\n`
        return this.fail(master, row, land, `${what}${out.length === 1 ? ' ' : ''}${next}`)
      }
      if (work && toMerge.length) {
        project = this.stepsIn(master)!
        this.bindShip(row, true)
        target = project.cwd ? (project.branch ?? (await this.branchOf(project.cwd))) : null
        if (this.disposed) return
      }
      // A child on another host landed through its own host's merge_branch,
      // which pushed: the checkout here takes the project branch's origin
      // head before the gate and the release run on it.
      if (target && row.landed.some((id) => isRemoteAgentId(id))) {
        const why = await this.syncOrigin(master, row, project.cwd, target, true)
        if (this.disposed) return
        // His master gone before the sync started: the land step stays owed, and the end runs again from it at the pin.
        if (why instanceof MasterGone) {
          row.armed = true
          delete row.phase
          this.save(row)
          return
        }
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
      // No thread of the batch lands a branch (below): decided here, and kept in the run's record with the land's pass.
      const nothing = row.landed.length === 0 && row.held.length === 0 && this.landers(row, members).length === 0 && Object.keys(row.below).length === 0
      // A list that ends at the land step: its pass is the end's last outcome, and owes the last word in the same write.
      if (!this.lastEndStep(row)) row.phase = this.owedPhase(row)
      else {
        const rec = this.runRecord(row)
        // The cursor names the first step the live end still runs: its loop starts at the list's head and passes over
        // the land step, so a step written before the land step (Prepare, Land, Gate) is not skipped on a resume.
        row.phase = { at: 'steps', run: rec?.run ?? randomUUID(), next: 0, said: {}, gated: false, ...(nothing ? { nothing: true as const } : {}) }
      }
      this.save(row)
      // No thread of the batch lands a branch (a research thread, a plan
      // with no build, a chat) and nothing landed or is held here or below
      // (a landed thread archived since still counts: the row keeps it):
      // the built-in steps are skipped, whoever wrote them, so a chat that
      // pinned itself by starting a research thread, or a summary saved on
      // a research master, never gates or releases the project on its way
      // out. A shell step runs as written, and an implementation thread
      // always counts, landed or not (above).
      const outcome = await this.runSteps(master, row, project, target, 0, nothing)
      if (outcome === 'handed-off') {
        handedOff = true
        return
      }
      // 'deferred': a branch was held while the steps ran; the end's exit below looks again, and that pass lands it.
      if (outcome === 'failed' || outcome === 'deferred') return
      await this.thenPhase(master, row)
    } finally {
      this.working.delete(master.id)
      if (!handedOff) this.letGo(row)
    }
  }

  /** The proofs that ran after a live release: a line in the step's log, and a red row a report to the master. */
  private proofsDone(master: SessionMeta, row: StoredBatch, stepId: string, phases: PhaseTracker, version: string): void {
    // The Mac's own Windows pass is not a proof to report where this host makes up for it: `windowsTail` says how the
    // files ended, with what that pass said.
    const rows = this.deps.releaseState && this.deps.windowsHalf ? phases.proofs.filter((p) => p.row !== 'windows') : phases.proofs
    const notice = redProofsNotice(version, rows)
    if (notice) {
      this.logLine(row, stepId, `== ${notice}`)
      this.tell(master, 'done', notice)
    } else if (phases.failed.has('proofs')) {
      const text = `The proofs after v${version} are red; the step's log has the rows. The release stays live.`
      this.logLine(row, stepId, `== ${text}`)
      this.tell(master, 'done', text)
    } else if (phases.times.has('proofs')) this.logLine(row, stepId, `== the proofs after v${version} are green in ${formatDuration(phases.times.get('proofs')!)}`)
  }

  /** The checkout a master's steps run in (`homeOf`). A job's master with none (nothing landed, or landed in several
   *  repos) has a nameless one: a step that needs it says so (`noCheckout`), and a command he gave a folder runs there. */
  private stepsIn(master: SessionMeta | null | undefined): { cwd: string; branch: string | null } | null {
    if (!master) return null
    return this.homeOf(master) ?? (sessionScopeOf(master) === 'work' ? { cwd: '', branch: null } : null)
  }

  // ── the publish step ─────────────────────────────────────────────────
  // docs/agents/releases.md "A publish that checks before it says failed": the feed is the truth of a release, read
  // before a Mac is asked and before the step says failed; a Mac that cannot be reached is waited for; one publish
  // at a time on this host; each half of the release, the Mac's and the Windows files, reported apart.

  /** What the release has live, or null where the feed is not read (no `releaseState`, or it threw). `verifyWindows`
   *  reads the Windows installer whole and holds it to latest.yml: asked before the files are called live. */
  private async releaseFound(version: string, verifyWindows = false): Promise<ReleaseState | null> {
    if (!this.deps.releaseState) return null
    return this.deps.releaseState(version, verifyWindows).catch(() => null)
  }

  /** A timer that holds nothing open: a wait of the publish step's. */
  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms)
      timer.unref?.()
    })
  }

  private supersededWords(version: string, later: string): string {
    return `not published: v${later}, a later release, is live and holds everything v${version} has; publishing the older one now would take Latest from it`
  }

  /** The step passes on what the feed serves: the Mac half is out, said and announced at once. Its Windows files,
   *  when they are not seen there, are owed, and the step ends when their fate is known (`windowsBeforeDone`). */
  private async passLive(master: SessionMeta, row: StoredBatch, stepId: string, found: ReleaseState, sha: string, cwd: string, words: string, mine?: () => boolean): Promise<boolean> {
    const version = found.version
    this.dropRelay(row.masterId)
    this.logLine(row, stepId, `== ${words}`)
    this.progress(row, stepId, { done: PUBLISH_PHASES.length, total: PUBLISH_PHASES.length })
    delete row.publishWait
    // A debt kept across a restart keeps its count of builds cut short.
    if (row.winOwed?.version !== version) row.winOwed = { version, sha, since: this.now(), tries: 0, ...(row.winHere === version ? { here: true } : {}) }
    this.save(row)
    this.deps.announce?.(version)
    // The installer is held to the sha512 latest.yml gives before the files are called live.
    const whole = found.windows === 'live' && (await this.releaseFound(version, true))?.windows === 'live'
    if (whole && (!mine || mine()) && row.winOwed?.version === version) delete row.winOwed
    const windows = whole ? ', Mac and Windows' : ` for the Mac${await this.windowsBeforeDone(master, row, stepId, cwd)}`
    // A caller without the guard (`publishLostAtBoot`): the step began again while the Windows files were waited
    // for is a later cycle's, and nothing is written on it. False when the step was not ended here.
    if (this.disposed || (mine && !mine())) return false
    this.end(row, stepId, 'passed', `v${version} is live${windows}`)
    this.save(row)
    return true
  }

  /**
   * The step's last wait, once the Mac half is live: the Windows files (`windowsTail`: there already, built here from
   * the tag, or not on the release). What it resolves to is added to the step's line; empty where no Windows half
   * is owed. Until then the step runs, so nothing after it (a deploy that restarts this host under the build)
   * starts. Stop ends the wait, not the work: the step passes on the Mac half, and the files are still looked after.
   */
  private async windowsBeforeDone(master: SessionMeta, row: StoredBatch, stepId: string, cwd: string, phases?: PhaseTracker, macEnded = false): Promise<string> {
    const owed = row.winOwed
    if (!owed) return ''
    const step = this.step(row, stepId)
    step.detail = `v${owed.version} is live for the Mac; its Windows files next`
    step.at = this.now()
    this.save(row)
    const wait = this.waiter(master.id)
    try {
      const out = await Promise.race([this.windowsTail(master, row, stepId, cwd, phases, macEnded), wait.woken().then(() => 'stopped' as const)])
      if (out === 'stopped' && wait.stopped()) {
        this.logLine(row, stepId, `== v${owed.version}: stopped waiting for its Windows files; the Mac's release is live, and the files are still looked after`)
        return '; its Windows files were not waited for'
      }
      return out && out !== 'stopped' ? `; ${out}` : ''
    } finally {
      wait.off()
    }
  }

  /** The feed, read before a publish is called failed: now, and again a minute later when it does not serve the
   *  release; while the release's own files are public and only the feed lags, a few times more. */
  private async feedAfterFailure(row: StoredBatch, stepId: string, version: string): Promise<ReleaseState | null> {
    let found = await this.releaseFound(version)
    const wait = this.deps.feedRereadMs ?? FEED_REREAD_MS
    for (let n = 1; found && !shipped(found) && !superseded(found) && n <= (found.mac === 'live' ? FEED_REREADS_LIVE : 1); n++) {
      if (this.disposed) return found
      this.logLine(row, stepId, `== reported failed; the feed was read before saying so: ${foundWords(found)}. Read again in ${formatDuration(wait)}`)
      await this.pause(wait)
      found = await this.releaseFound(version)
    }
    return found
  }

  /** The publish itself, under the host's lock: a publish of the version another master's step is already publishing
   *  joins it and reports its result; one of another version waits its turn. */
  private async publishAct(master: SessionMeta, row: StoredBatch, stepId: string, cwd: string, target: string, sha: string): Promise<PublishEnd | 'deferred'> {
    const version = row.version!
    for (;;) {
      const entered = this.publishLock.enter(version, master.id)
      if (entered.joined) {
        const joined = await this.publishJoined(master, row, stepId, version, entered)
        // The publish it joined was held and made nothing: this step takes the lock itself.
        if (joined === 'retry') continue
        return joined
      }
      let ended: PublishEnd | 'deferred' = 'deferred'
      try {
        ended = await this.publishOwn(master, row, stepId, cwd, target, sha, entered)
        return ended
      } finally {
        // Held (deferred), it settles nothing: `leave` tells those that joined to take the lock again.
        if (ended !== 'deferred' && !this.disposed) {
          const detail = this.step(row, stepId).detail
          entered.settle({ status: ended, detail, text: detail })
        }
        // Still here, the release did not go live: its Windows files have nowhere to go.
        this.dropAhead(master.id)
        entered.leave()
      }
    }
  }

  /** A step that can be stopped while it waits (for a turn, for a Mac, for the publish it joined): `stopped` reads
   *  true after Stop, and `woken` resolves at Stop or at `wake()`. */
  private waiter(masterId: string): { stopped: () => boolean; wake: () => void; woken: () => Promise<void>; off: () => void } {
    let stopped = false
    let wake = (): void => {}
    const held = {
      stop: async (): Promise<void> => {
        stopped = true
        wake()
      }
    }
    this.publishing.set(masterId, held)
    return {
      stopped: () => stopped,
      wake: () => wake(),
      woken: () => new Promise<void>((resolve) => (wake = resolve)),
      off: () => void (this.publishing.get(masterId) === held && this.publishing.delete(masterId))
    }
  }

  private async publishJoined(master: SessionMeta, row: StoredBatch, stepId: string, version: string, entered: Extract<Entered, { joined: Promise<PublishResult> }>): Promise<PublishEnd | 'retry'> {
    const title = this.deps.registry.get(entered.by)?.title ?? 'another master'
    this.begin(row, stepId, `v${version}, with the publish "${title}" started`)
    this.logLine(row, stepId, `== v${version} is already being published for "${title}": this step starts nothing, and reports that publish's result`)
    this.save(row)
    const wait = this.waiter(master.id)
    let result: PublishResult | null
    try {
      result = await Promise.race([entered.joined, wait.woken().then(() => null)])
    } finally {
      wait.off()
    }
    if (this.disposed) return 'failed'
    if (!result) {
      this.fail(master, row, stepId, `The publish of v${version} was stopped here. The one "${title}" started goes on, and its master hears how it ends.`)
      return 'failed'
    }
    if (result.status === 'retry') {
      this.logLine(row, stepId, `== the publish "${title}" started was held before it ran: this step publishes v${version} itself`)
      return 'retry'
    }
    if (result.status === 'failed') {
      this.fail(master, row, stepId, `The publish of v${version} that "${title}" started, which this step joined, failed: ${result.text}`)
      return 'failed'
    }
    this.logLine(row, stepId, `== the publish "${title}" started ended: ${result.detail}`)
    if (result.status === 'passed') this.progress(row, stepId, { done: PUBLISH_PHASES.length, total: PUBLISH_PHASES.length })
    this.end(row, stepId, result.status, result.status === 'passed' ? `${result.detail}, by the publish "${title}" started` : result.detail)
    this.save(row)
    return result.status
  }

  /** The Windows files of this release, made here from now on beside the Mac's publish; once a publish, whichever Mac
   *  it ends up on. */
  private startAhead(master: SessionMeta, row: StoredBatch, stepId: string, job: { cwd: string; version: string; sha: string }): void {
    if (this.winAhead.has(master.id)) return
    this.logLine(row, stepId, `== v${job.version}: this host builds the Windows files beside the Mac's publish, and the Mac leaves them out`)
    const ahead = this.deps.windowsHalf!.ahead!(job, (line) => {
      if (/^(?:windows:|==) /.test(line)) this.logLine(row, stepId, line)
    })
    this.winAhead.set(master.id, ahead)
    this.winBuilds.add(ahead)
    const over = (): void => void this.winBuilds.delete(ahead)
    ahead.done.then(over, over)
  }

  /** The Mac's zip, built here as its publish asks: once an ask. */
  private startRelay(master: SessionMeta, row: StoredBatch, stepId: string, job: RelayJob): void {
    if (this.disposed || !this.deps.relay || this.relays.has(master.id)) return
    const relay = this.deps.relay.start(job, (line) => this.logLine(row, stepId, line))
    this.relays.set(master.id, relay)
    // Until it has ended, what it left on the draft removed too: a restart waits for it as for the step (`heldSteps`).
    this.winBuilds.add(relay)
    const over = (): void => void this.winBuilds.delete(relay)
    relay.done.then(over, over)
  }

  private dropRelay(masterId: string): void {
    this.relays.get(masterId)?.stop()
    this.relays.delete(masterId)
  }

  /** What this host makes for a release that will not go live from here: its Windows files, and the Mac's zip. */
  private dropAhead(masterId: string): void {
    this.dropRelay(masterId)
    this.winAhead.get(masterId)?.stop()
    this.winAhead.delete(masterId)
  }

  /** This master's own publish, once the lock is its: wait a turn behind another version's, then ask a Mac that can
   *  publish, waiting for one when none is reachable; the feed is read before any failure is said. */
  private async publishOwn(
    master: SessionMeta,
    row: StoredBatch,
    stepId: string,
    cwd: string,
    target: string,
    sha: string,
    entered: Extract<Entered, { joined?: undefined }>
  ): Promise<PublishEnd | 'deferred'> {
    const version = row.version!
    const publish = this.deps.publish!
    let begun = false
    /** The step runs, under this line. Its log starts once: a wait's lines stay when the publish begins. */
    const show = (detail: string): void => {
      if (!begun) {
        this.begin(row, stepId, detail)
        begun = true
      } else {
        const step = this.step(row, stepId)
        step.detail = detail
        step.at = this.now()
        delete step.progress
      }
      this.save(row)
    }
    /** What the feed serves ends the step: the release is out, or a later one is. Null when neither. */
    const byFeed = async (found: ReleaseState | null, words: string): Promise<PublishEnd | null> => {
      if (found && shipped(found)) {
        if (!begun) show(`v${version} is live`)
        // The Mac half is out: the next version's publish need not wait for this one's Windows files.
        entered.free()
        await this.passLive(master, row, stepId, found, sha, cwd, `${words}: ${foundWords(found)}`)
        return this.disposed ? 'failed' : 'passed'
      }
      const later = found && superseded(found)
      if (!later) return null
      delete row.publishWait
      this.end(row, stepId, 'skipped', this.supersededWords(version, later))
      this.save(row)
      return 'skipped'
    }

    if (entered.behind) {
      const title = this.deps.registry.get(entered.behind.by)?.title ?? 'another master'
      show(`after the publish of v${entered.behind.version}`)
      this.logLine(row, stepId, `== one publish at a time on this host: v${entered.behind.version} ("${title}") is being published; v${version} starts when it ends`)
      const wait = this.waiter(master.id)
      try {
        await Promise.race([entered.turn, wait.woken()])
      } finally {
        wait.off()
      }
      if (this.disposed) return 'failed'
      if (wait.stopped()) {
        this.fail(master, row, stepId, `The publish of v${version} was stopped while it waited for the publish of v${entered.behind.version} to end.`)
        return 'failed'
      }
      // The publish before this one may have been this release's own, or a later one's.
      const ended = await byFeed(await this.releaseFound(version), `v${version} after the publish of v${entered.behind.version}`)
      if (this.disposed) return 'failed'
      if (ended) return ended
      if (!this.actStarts(row, true)) return 'deferred'
    }

    /** the Mac that was busy with another version's publish: asked again, and no other */
    let pinned: string | null = null
    /** when that Mac was first asked: the publish's deadline counts from it */
    let firstAsk: number | null = null
    /** the Macs that answered this run "no signing identity" */
    const unsigned = new Set<string>()
    for (;;) {
      let mac: string
      try {
        mac = pinned ?? publish.resolveMac(master.id)
      } catch (err) {
        if (!(err instanceof PublishWaits)) {
          if (!begun) this.begin(row, stepId, '')
          this.fail(master, row, stepId, `The batch's publish cannot run: ${err instanceof Error ? err.message : String(err)}`)
          return 'failed'
        }
        // The Mac asked before is gone: files made for its release would hold this host's update for nothing. The next
        // ask begins them again.
        this.dropAhead(master.id)
        const waited = await this.waitForMac(master, row, stepId, version, err, show, byFeed)
        if (waited !== 'back') return waited
        continue
      }
      const askedAt = this.now()
      firstAsk ??= askedAt
      row.publishAsked = askedAt
      show(`v${version} on ${mac === 'this Mac' ? 'this Mac' : 'the Mac'}`)
      if (row.publishWait) {
        delete row.publishWait
        this.logLine(row, stepId, `== ${mac === 'this Mac' ? 'this Mac' : 'the Mac'} can publish again: starting v${version}`)
      }
      const phases = new PhaseTracker(PUBLISH_PHASES)
      this.progress(row, stepId, { done: 0, total: PUBLISH_PHASES.length, label: 'pulling' })
      // The Windows files are this host's from here on, or the Mac's, and never both: a Mac that cannot be told to
      // leave them (an older one) makes them itself.
      const here = !!this.deps.releaseState && !!this.deps.windowsHalf?.ahead && !!publish.leavesWindows?.(mac)
      if (here) {
        row.winHere = version
        this.startAhead(master, row, stepId, { cwd, version, sha })
      } else {
        delete row.winHere
        this.dropAhead(master.id)
      }
      this.dropRelay(master.id)
      this.save(row)
      // The step passes when the feed serves the release (the total line);
      // the proofs that follow it report on their own, and never fail it.
      let live!: () => void
      const isLive = new Promise<'live'>((resolve) => (live = () => resolve('live')))
      // The Mac's own Windows pass ended, or was left out or left to this host: its phase line says which.
      let winSaid!: () => void
      const winSettled = new Promise<void>((resolve) => (winSaid = resolve))
      const run = publish.start(master.id, { sha, branch: target, version, notes: this.notes(master, row), ...(here ? { leaveWindows: true as const } : {}), ...(this.deps.relay ? { relay: true as const } : {}) }, (line) => {
        this.logLine(row, stepId, line)
        const asked = readRelayAsk(line)
        if (asked?.version === version && this.step(row, stepId).status === 'running') this.startRelay(master, row, stepId, { cwd, sha, ...asked })
        if (!phases.feed(line)) return
        if (phases.times.has('windows') || phases.skipped.has('windows')) winSaid()
        if (this.step(row, stepId).status !== 'running') return
        // Once live, the step's line is the Windows wait's: the proofs' phases do not move it.
        if (!phases.live) this.progress(row, stepId, phases.progress())
        if (phases.live) live()
      }, mac)
      this.publishing.set(master.id, run)
      const settled = (): void => void (this.publishing.get(master.id) === run && this.publishing.delete(master.id))
      let outcome: PublishRun | 'live' | null = null
      /** why the Mac's run did not pass, as the master is told it; and whether asking again could change it */
      let failure: string | null = null
      let again = false
      try {
        outcome = await Promise.race([run.done, isLive])
        // The zip is up, or its publish is over. A Mac that only dropped off the link publishes on, and still wants it.
        this.dropRelay(master.id)
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err)
        // Asked of its Keychain at the publish, that Mac has no signing identity, and nothing was built there. It is
        // out of the choice now (peerPublish.ts): another Mac that can publish is asked, or the step waits for one.
        // The same Mac saying so twice is a failure, not a loop.
        if (err instanceof MacCannotSign && !unsigned.has(err.mac)) {
          unsigned.add(err.mac)
          // Asked again only as any Mac is: it is no longer the one this step holds to.
          if (pinned === err.mac) pinned = null
          settled()
          if (this.disposed) return 'failed'
          this.logLine(row, stepId, `== ${why} It is not asked again until its Keychain says otherwise`)
          if (!this.actStarts(row, true)) return 'deferred'
          continue
        }
        failure = `The Mac's publish (${mac}) failed: ${why}`
        // The Mac dropped off the link, or was busy with another publish: neither says the release did not go out.
        again = err instanceof MacWentOffline || /went offline during the publish/.test(why) || !!readAlreadyRunning(why)
      }
      if (this.disposed) return 'failed'
      if (outcome && outcome !== 'live' && !outcome.ok) {
        failure = `The Mac's publish of v${version} FAILED (exit ${outcome.exit ?? '?'}): ${outcome.text}`
        again = !!readAlreadyRunning(outcome.text)
      }
      // Busy with ANOTHER version's publish: a later one holds everything this one has, and this step stands down;
      // an earlier one ends first, and the same Mac is asked again then (to the publish's deadline).
      const busy = failure ? readAlreadyRunning(failure)?.version : null
      if (failure && busy && busy !== version) {
        settled()
        if ((releaseNumber(busy) ?? 0) > (releaseNumber(version) ?? 0)) {
          this.end(row, stepId, 'skipped', `not published: ${mac === 'this Mac' ? 'this Mac' : 'the Mac'} is publishing v${busy}, a later release that holds everything v${version} has`)
          this.save(row)
          return 'skipped'
        }
        if (this.now() - firstAsk >= PUBLISH_DEADLINE_MS) {
          this.fail(master, row, stepId, `${failure.split('\n')[0]}. The Mac stayed busy with v${busy} past the publish's deadline, and v${version} was not published.`)
          return 'failed'
        }
        pinned = mac
        show(`after the Mac's publish of v${busy}`)
        this.logLine(row, stepId, `== ${mac === 'this Mac' ? 'this Mac' : 'the Mac'} is publishing v${busy}: v${version} is asked of it again when that ends`)
        await this.pause(this.deps.publishPollMs ?? PUBLISH_POLL_MS)
        if (this.disposed) return 'failed'
        if (!this.actStarts(row, true)) return 'deferred'
        continue
      }
      if (failure) {
        settled()
        // A run somebody else started there was not told to leave the Windows files: they are its own.
        if (readAlreadyRunning(failure)) {
          delete row.winHere
          this.dropAhead(master.id)
        }
        // The link dropped, or the Mac is already running a publish: its own process may still be making this
        // release. It is asked nothing more; the feed says how it ends, read each minute until the publish's own
        // deadline (the one the Mac's run is held to).
        if (again && this.deps.releaseState) return this.followFeed(master, row, stepId, version, mac, askedAt + PUBLISH_DEADLINE_MS, failure.split('\n')[0], show, byFeed)
        // The feed before "failed": 4 of 13 failed publishes in two weeks of December 2026 had shipped.
        const found = await this.feedAfterFailure(row, stepId, version)
        if (this.disposed) return 'failed'
        const ended = await byFeed(found, `${failure.split('\n')[0]} But the release is out`)
        if (ended) return ended
        this.fail(master, row, stepId, found ? `${failure}\nThe feed was read before this was called failed: ${foundWords(found)}.` : failure)
        return 'failed'
      }
      const published = (outcome === 'live' ? phases.version : outcome!.version) ?? version
      // The Mac half is live: said, counted and announced now. The step ends once the Windows files' fate is known.
      const took = formatDuration(this.now() - (this.step(row, stepId).startedAt ?? this.now()))
      this.logLine(row, stepId, `== v${published} published in ${took}${phases.summary() ? ` (${phases.summary()})` : ''}`)
      this.progress(row, stepId, { done: PUBLISH_PHASES.length, total: PUBLISH_PHASES.length })
      if (this.deps.releaseState) {
        row.winOwed = { version: published, sha, since: this.now(), tries: 0, ...(row.winHere === published ? { here: true } : {}) }
        // The step's line says so from this moment: the Mac's own pass, then this host's look, come under it.
        const step = this.step(row, stepId)
        step.detail = `v${published} is live for the Mac; its Windows files next`
        step.at = this.now()
      }
      this.save(row)
      this.deps.announce?.(published)
      // The line is free for the next version's publish; this step's own wait is for the Windows files alone.
      entered.free()
      // Ended, the Mac's own Windows pass is over and what the release holds now says whether it worked; the link
      // dropped before its phase line, its pass may still run there, and it is given its time first (`windowsTail`).
      let macEnded = outcome !== 'live'
      if (outcome === 'live') {
        let ended = false
        const proofs = run.done
          .then(
            () => {
              ended = true
              this.proofsDone(master, row, stepId, phases, published)
            },
            (err) => this.logLine(row, stepId, `== the proofs after v${published} did not report: ${err instanceof Error ? err.message : String(err)}`)
          )
          .finally(() => {
            settled()
            this.save(row)
          })
        // With Windows files owed, the Mac's own pass is heard out first: its phase line comes before the proofs,
        // which the step does not wait for. A pass that says nothing in its time (`WIN_GRACE_MS`) is waited for no
        // longer, and what the release holds decides.
        if (row.winOwed && !row.winOwed.here) await Promise.race([winSettled, proofs, this.pause(this.deps.winGraceMs ?? WIN_GRACE_MS)])
        if (this.disposed) return 'failed'
        macEnded = ended || phases.times.has('windows') || phases.skipped.has('windows')
      } else settled()
      const windows = await this.windowsBeforeDone(master, row, stepId, cwd, phases, macEnded)
      if (this.disposed) return 'failed'
      this.end(row, stepId, 'passed', `v${published} published in ${took}${windows}`)
      this.save(row)
      return 'passed'
    }
  }

  /** The Mac's run went on out of this host's sight (the link dropped, or it answered that a publish is already
   *  running): nothing more is asked of it, or of another Mac. The feed is read each `feedRereadMs` (a minute) until
   *  the release is out, a later one is, or `deadline` passes; the step's line says so. Stop ends it. */
  private async followFeed(
    master: SessionMeta,
    row: StoredBatch,
    stepId: string,
    version: string,
    mac: string,
    deadline: number,
    why: string,
    show: (detail: string) => void,
    byFeed: (found: ReleaseState | null, words: string) => Promise<PublishEnd | null>
  ): Promise<PublishEnd> {
    const where = mac === 'this Mac' ? 'this Mac' : 'the Mac'
    this.logLine(row, stepId, `== ${why}: ${where} is asked nothing more; its own run may still make v${version}, so the feed is read each minute until the publish's deadline`)
    const wait = this.waiter(master.id)
    try {
      for (;;) {
        const found = await this.releaseFound(version)
        if (this.disposed) return 'failed'
        const ended = await byFeed(found, `${why}. ${where === 'this Mac' ? 'This Mac' : "The Mac"}'s own run went on, and the release is out`)
        if (ended) return ended
        const left = deadline - this.now()
        if (left <= 0) {
          this.fail(master, row, stepId, `${why}. Its run was followed on the feed until the publish's deadline, and v${version} is not out${found ? `: ${foundWords(found)}` : ''}.`)
          return 'failed'
        }
        show(`${where}'s run goes on; reading the feed each minute, ${Math.ceil(left / 60_000)} min left`)
        await Promise.race([this.pause(this.deps.feedRereadMs ?? FEED_REREAD_MS), wait.woken()])
        if (this.disposed) return 'failed'
        if (wait.stopped()) {
          this.fail(master, row, stepId, `The publish of v${version} was stopped while its Mac's run was followed on the feed. That run may still finish on the Mac${row.winHere === version ? `, without the Windows files, which this host was making: ${BATCH_RULES_TOOL_NAME} with the same steps then adds them` : ''}.`)
          return 'failed'
        }
      }
    } finally {
      wait.off()
    }
  }

  /** No Mac that can publish is reachable: the step waits, under one line that names the Mac and why, its time
   *  counted from the wait's start (across a restart too). It looks again when a computer links and every
   *  `publishPollMs`; the feed is read now and then, since another computer may have published meanwhile.
   *  'back' when a Mac can be asked. */
  private async waitForMac(
    master: SessionMeta,
    row: StoredBatch,
    stepId: string,
    version: string,
    first: PublishWaits,
    show: (detail: string) => void,
    byFeed: (found: ReleaseState | null, words: string) => Promise<PublishEnd | null>
  ): Promise<PublishEnd | 'deferred' | 'back'> {
    const line = (w: PublishWaits): string => `waiting for ${w.mac}: ${w.why}`
    const since = row.publishWait?.version === version ? row.publishWait.since : this.now()
    row.publishWait = { version, mac: first.mac, since }
    show(line(first))
    this.step(row, stepId).startedAt = since
    this.logLine(row, stepId, `== v${version} is not published yet: ${line(first)}. It starts by itself when that Mac is linked again; nothing needs to be run again`)
    this.save(row)
    const wait = this.waiter(master.id)
    const off = this.deps.publish!.onMacs?.(() => wait.wake())
    try {
      for (let polls = 1; ; polls++) {
        await Promise.race([wait.woken(), this.pause(this.deps.publishPollMs ?? PUBLISH_POLL_MS)])
        if (this.disposed) return 'failed'
        if (wait.stopped()) {
          const waitedFor = row.publishWait?.mac ?? first.mac
          delete row.publishWait
          this.fail(master, row, stepId, `The publish of v${version} was stopped while it waited for ${waitedFor}.`)
          return 'failed'
        }
        if (!this.actStarts(row, true)) return 'deferred'
        // A later version waits in line behind this one: it holds everything this one has, and goes first.
        const newer = this.publishLock.newerThan(version)
        if (newer) {
          delete row.publishWait
          this.end(row, stepId, 'skipped', `not published: v${newer}, a later release, is in line to publish and holds everything v${version} has`)
          this.save(row)
          return 'skipped'
        }
        try {
          this.deps.publish!.resolveMac(master.id)
          return 'back'
        } catch (err) {
          if (!(err instanceof PublishWaits)) return 'back'
          if (line(err) !== this.step(row, stepId).detail) {
            row.publishWait = { version, mac: err.mac, since }
            show(line(err))
            this.step(row, stepId).startedAt = since
            this.logLine(row, stepId, `== ${line(err)}`)
            this.save(row)
          }
        }
        if (polls % FEED_EVERY_POLLS === 0) {
          const ended = await byFeed(await this.releaseFound(version), `v${version} went out while this step waited for a Mac`)
          if (this.disposed) return 'failed'
          if (ended) return ended
        }
      }
    } finally {
      off?.()
      wait.off()
    }
  }

  /**
   * The Windows half of a release whose Mac half is live (`winOwed`), looked at once the Mac's own pass is over:
   * there and matching (the installer read whole against latest.yml), it is said in the step's log; missing, or two
   * builds' files mixed, this host builds the files from the release's tag and adds them, or waits for the pass that
   * owns them (publishWin.ts), and the master is told how that ended, each half apart. It never changes the step's outcome:
   * the Mac's release is live either way. It resolves to how it ended, in the words the step's line takes
   * (`windowsBeforeDone`); null where no Windows half was asked for, or another look is already at it. A restart
   * during it leaves the debt, and boot looks again.
   */
  private async windowsTail(master: SessionMeta, row: StoredBatch, stepId: string, cwd: string, phases?: PhaseTracker, macEnded = false): Promise<string | null> {
    const owed = row.winOwed
    if (!owed || this.disposed || this.winTails.has(row.masterId)) return null
    this.winTails.add(row.masterId)
    const ahead = this.winAhead.get(row.masterId)
    this.winAhead.delete(row.masterId)
    const clear = (): void => {
      if (row.winOwed === owed) delete row.winOwed
      if (row.winHere === owed.version) delete row.winHere
      this.save(row)
    }
    try {
      const { version } = owed
      /** why the files made beside the publish did not go on */
      let missed = ''
      if (ahead) {
        const out = await ahead.done.catch((err: unknown): WinOutcome => ({ ok: false, text: err instanceof Error ? err.message : String(err) }))
        // Closed under it: the debt stays, and boot builds them from the tag.
        if (this.disposed) return null
        if (out.ok) {
          this.logLine(row, stepId, `== v${version}: the Windows files built here went on ${formatDuration(this.now() - owed.since)} after the Mac half; both halves live`)
          clear()
          return 'Windows files live'
        }
        missed = out.text
        this.logLine(row, stepId, `== v${version}: the Windows files built here beside the Mac's did not go on: ${missed}`)
      }
      // Unless the Mac's run was seen to end, its own Windows pass may still be uploading: it gets its time first
      // (`WIN_GRACE_MS` from when the Mac half went live), and this host builds only what is still missing after.
      // Files there already that do not match are no pass at work: they are replaced at once.
      let found = await this.releaseFound(version, true)
      if (this.disposed || row.winOwed !== owed) return null
      if (!macEnded && !owed.here && found?.windows !== 'live' && found?.windows !== 'broken') {
        const left = owed.since + (this.deps.winGraceMs ?? WIN_GRACE_MS) - this.now()
        if (left > 0) {
          this.logLine(row, stepId, `== v${version}: the Mac's own Windows pass is given until ${formatDuration(left)} from now before this host looks for its files`)
          await this.pause(left)
          if (this.disposed || row.winOwed !== owed) return null
          found = await this.releaseFound(version, true)
        }
      }
      // A publish asked for without the Windows files has no Windows half to look for. One the Mac left to this
      // host (it has no cargo-xwin) is owed all the same.
      if (!owed.here && phases?.skipped.has('windows') && !phases.handed.has('windows')) {
        clear()
        return null
      }
      for (let n = 0; found?.windows === 'unknown' && n < 2 && !this.disposed; n++) {
        await this.pause(this.deps.feedRereadMs ?? FEED_REREAD_MS)
        found = await this.releaseFound(version, true)
      }
      if (this.disposed) return null
      // Unread, the debt stays for the next look (a restart's); nothing is built on a guess.
      if (!found || found.windows === 'unknown') {
        this.logLine(row, stepId, `== v${version}: the Windows files could not be looked for (the release site did not answer)`)
        return 'its Windows files could not be looked for'
      }
      if (found.windows === 'live') {
        this.logLine(row, stepId, `== v${version}: Mac half live, Windows half live`)
        clear()
        return 'Windows files live'
      }
      const left = owed.here ? undefined : phases?.handed.get('windows')
      const macSaid = left ? (/no cargo-xwin/.test(left) ? 'left to this host, it has no cargo-xwin' : left) : phases?.proofs.find((p) => p.row === 'windows' && p.outcome === 'failed')?.note
      const why = macSaid ? ` (the Mac's pass: ${macSaid})` : missed ? ` (made here beside the Mac's: ${missed})` : ''
      const byHand = `To add them by hand: scripts/release-publish-win.sh in a clean tree at the tag v${version}.`
      const step = this.step(row, stepId)
      /** The files are there and do not match: what is wrong, in the words of the read. */
      const wrong = found.windows === 'broken' ? (found.windowsWhy ?? 'the installer is not the one latest.yml names') : null
      const say = (detail: string, text: string): string => {
        this.logLine(row, stepId, `== ${text}`)
        // A step that passed before this look (a debt found at boot) takes the words itself.
        if (step.status === 'passed' && !/Windows/.test(step.detail)) step.detail = `${step.detail}; ${detail}`
        clear()
        this.tell(master, 'done', text)
        return detail
      }
      if (!this.deps.windowsHalf || owed.tries >= WIN_TRIES)
        return say(wrong ? 'Windows files on it do NOT match' : 'Windows files NOT on it', `v${version} is live for the Mac. Its Windows files ${wrong ? `do NOT match each other (${wrong}), so no Windows PC can update to it` : 'are NOT on the release'}${why}${this.deps.windowsHalf ? `, and this host's build of them was cut short ${owed.tries} times` : ', and this host cannot build them'}. The Mac's release stays live. ${byHand}`)
      owed.tries++
      this.logLine(row, stepId, `== v${version}: Mac half live, Windows half ${wrong ? `there but not matching (${wrong})${why}. Replacing all four files from the tag` : `not there${why}. Building it here from the tag`}`)
      if (wrong && step.status === 'running') {
        step.detail = `v${version} is live for the Mac; its Windows files do not match and are being replaced`
        step.at = this.now()
      }
      this.save(row)
      const started = this.now()
      const build = this.deps.windowsHalf.build({ cwd, version, sha: owed.sha }, (line) => {
        if (/^(?:phase|proof|windows:|==) /.test(line)) this.logLine(row, stepId, line)
      })
      this.winBuilds.add(build)
      const out = await build.done.catch((err: unknown): WinOutcome => ({ ok: false, text: err instanceof Error ? err.message : String(err) })).finally(() => this.winBuilds.delete(build))
      // Closed under it (a deploy's restart): the debt stays, and boot builds once more.
      if (this.disposed) return null
      const took = formatDuration(this.now() - started)
      // The pass that owned them got there while this host waited for it: nothing was built here.
      if (out.ok && out.others) {
        this.logLine(row, stepId, `== v${version}: Mac half live, Windows half live`)
        if (step.status === 'passed' && !/Windows/.test(step.detail)) step.detail = `${step.detail}; Windows files live`
        clear()
        return 'Windows files live'
      }
      if (out.ok) return say(`Windows files ${wrong ? 'replaced' : 'added'} from this host in ${took}`, `v${version}: the Windows files ${wrong ? `did not match each other (${wrong})` : 'were missing after the Mac\'s publish'}${why}. This host built them from the tag and ${wrong ? 'replaced all four' : 'added them'} in ${took}; both halves are live now.`)
      const after = await this.releaseFound(version, true)
      if (this.disposed) return null
      if (after?.windows === 'live') return say('Windows files live', `v${version}: both halves are live. This host's own build of the Windows files failed after ${took} (${out.text}), and another pass added them.`)
      const bad = after?.windows === 'broken' ? (after.windowsWhy ?? wrong) : null
      return say(bad ? 'Windows files on it do NOT match' : 'Windows files NOT on it', `v${version} is live for the Mac. Its Windows files ${bad ? `do NOT match each other (${bad}), so no Windows PC can update to it` : 'are NOT on the release'}: ${wrong ? 'they were there and did not match' : `${owed.here ? 'what this host made beside the publish did not go on' : "the Mac's pass left them out"}${why}`}, and this host's build from the tag failed after ${took} (${out.text}). The Mac's release stays live. ${byHand}`)
    } finally {
      this.winTails.delete(row.masterId)
    }
  }

  /** A publish step found running at boot with no run to resume it: the feed says how it ended. Live, it passed and
   *  the steps after it wait for a rules call; else it failed, as before, with what the feed serves. */
  private async publishLostAtBoot(master: SessionMeta, row: StoredBatch, stepId: string): Promise<void> {
    const version = row.version!
    const step = this.step(row, stepId)
    const run = this.runOf(row, stepId)
    /** Still the publish the restart cut: running, and not begun again or reset since (a landing reopened it, a later
     *  cycle runs it). This watch holds no guard, so each wait below ends on it. Read from the rows as they are: a
     *  step the rules no longer name is not made again by the asking. */
    const mine = (): boolean => this.runOf(row, stepId) === run && row.steps.find((s) => s.id === stepId)?.status === 'running'
    // The Mac's run may go on without this host: the feed is read each minute until the publish's own deadline,
    // counted from when the Mac was asked.
    const deadline = (row.publishAsked ?? step.startedAt ?? step.at ?? this.now()) + PUBLISH_DEADLINE_MS
    const wait = this.waiter(master.id)
    let found: ReleaseState | null = null
    try {
      for (;;) {
        found = await this.releaseFound(version)
        if (this.disposed || !mine()) return
        if ((found && shipped(found)) || (found && superseded(found)) || this.now() >= deadline) break
        const now = this.step(row, stepId)
        now.detail = `this host restarted during the publish; reading the feed each minute, ${Math.ceil((deadline - this.now()) / 60_000)} min left`
        now.at = this.now()
        this.save(row)
        await Promise.race([this.pause(this.deps.feedRereadMs ?? FEED_REREAD_MS), wait.woken()])
        if (this.disposed || !mine()) return
        if (wait.stopped()) break
      }
    } finally {
      wait.off()
    }
    delete row.publishAsked
    if (found && shipped(found)) {
      const project = this.homeOf(master)
      // The steps after it wait for a rules call: the end stops here.
      delete row.phase
      if (!(await this.passLive(master, row, stepId, found, row.released ?? '', project?.cwd ?? '', `this host restarted during the publish, and v${version} is live: ${foundWords(found)}`, mine))) return
      this.tell(master, 'done', `The batch's publish of v${version} went out: this host restarted while it ran, and the feed serves it (${foundWords(found)}). The steps after it did not run. Call ${BATCH_RULES_TOOL_NAME} to run the end of the batch again if the rules name a deploy.`)
      return
    }
    const later = found && superseded(found)
    if (later) {
      this.end(row, stepId, 'skipped', this.supersededWords(version, later))
      this.save(row)
      this.tell(master, 'done', `The batch's publish of v${version} was cut by a restart of this host, and v${later}, a later release, is live: nothing is owed.`)
      return
    }
    this.end(row, stepId, 'failed', 'the host restarted during the publish; its outcome is on the Mac')
    this.save(row)
    this.tell(master, 'failed', `The batch's publish was running on the Mac when this host restarted${found ? `, and v${version} is not out by the publish's deadline (${foundWords(found)})` : ''}; check the Mac's publish log, then call ${BATCH_RULES_TOOL_NAME} to run the end of the batch again.`)
  }

  private fail(master: SessionMeta, row: StoredBatch, stepId: string, text: string): void {
    // A step that already failed with its own detail (a gate's failing step
    // and its first error line) keeps it; the long sentence is the master's.
    const step = this.step(row, stepId)
    if (step.status === 'failed' && step.detail) step.at = this.now()
    else this.end(row, stepId, 'failed', text.split('\n')[0].slice(0, 160))
    this.save(row)
    this.tell(master, 'failed', `${text}${this.besideWords(row, stepId)}`)
  }

  private hasScript(cwd: string, path: string): boolean {
    if (this.deps.hasScript) return this.deps.hasScript(cwd, path)
    return !!this.deps.runGate || existsSync(join(cwd, path))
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
    from: number,
    nothingLanded = false,
    resumeTo?: number
  ): Promise<StepsOutcome> {
    // The gate keeps its turn at the queue for the release after it; however the steps end, the line is let go.
    const turn: { kept: Kept | null } = { kept: null }
    this.ending.add(master.id)
    try {
      return await this.stepsFrom(master, row, project, target, from, turn, nothingLanded, resumeTo)
    } finally {
      this.ending.delete(master.id)
      turn.kept?.release()
    }
  }

  private async stepsFrom(
    master: SessionMeta,
    row: StoredBatch,
    project: { cwd: string; branch: string | null },
    target: string | null,
    from: number,
    turn: { kept: Kept | null },
    nothingLanded = false,
    /** a resumed run's owed step: the gate runs alone to bind it, then the run goes on there */
    resumeTo?: number
  ): Promise<StepsOutcome> {
    // Every landing's each-landing commands, the end's own merges' included, run before the end goes on, after a
    // restart too; a list his gone master left owed defers the run to the pin.
    if (!(await this.drainLandings(row))) return 'deferred'
    const specs = this.specs(row)
    const skip = (id: string, why: string): void => {
      this.end(row, id, 'skipped', why)
      this.save(row)
    }
    /** the head this pass's gate ran on: the release tags it, or nothing */
    let judged: string | undefined
    /** the app's own checkout that gate ran in: the release takes its record and its out/ from there */
    let judgedIn: string | undefined
    /** where this pass's gate stands in the list, and the rounds it went again because the branch moved under its release */
    let gateAt = -1
    let rounds = 0
    /** Why the step at `at` (a publish or a deploy) cannot send the gate and the release round again on a moved
     *  branch, or null when it can: the release directly follows its gate and nothing is written between the release
     *  and this step, so a round runs no step a second time. */
    const noRound = (at: number): string | null => {
      if (gateAt < 0 || specs[gateAt + 1]?.kind !== 'release') return 'no gate directly before the release judged it'
      const between = specs.slice(gateAt + 2, at).filter((s) => s.kind !== 'land' && s.when !== 'each-landing')
      return between.length
        ? `a step is written between the release and the ${specs[at].kind} (${between.map((s) => `"${s.name}"`).join(', ')}), which a round of the gate and the release would run again`
        : null
    }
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
      // His master gone, or a branch held since the land step closed: each act reads it at its own start (`actStarts`),
      // and one that does not start returns 'deferred', owed on the run's record, so a fresh pin resumes the run there.
      if (nothingLanded && spec.kind !== 'shell') {
        skip(spec.id, 'nothing landed')
        continue
      }
      // Steps nobody wrote, in a project without this repo's scripts (a chat that pinned itself in another
      // checkout): the gate or release it lacks is skipped with the reason, never red.
      const script = spec.kind === 'gate' ? 'scripts/gate.ts' : spec.kind === 'release' ? 'scripts/release.ts' : null
      if (script && !row.stated && !this.hasScript(project.cwd, script)) {
        skip(spec.id, `no ${script} in this project`)
        continue
      }
      if (!project.cwd && !(spec.kind === 'shell' && spec.cwd?.trim())) {
        if (!row.landed.length && !Object.keys(row.below).length) {
          skip(spec.id, 'nothing landed')
          continue
        }
        this.begin(row, spec.id, '')
        this.fail(master, row, spec.id, `"${spec.name}" has no one repo to run in: ${NO_ONE_REPO}. He sets such steps on each project, which runs its own.`)
        return 'failed'
      }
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
          // The code that decides whether the gate goes round decides whether its pass is the end's outcome (`accept`).
          const gate = await this.runStep(master, row, spec, {
            cwd: project.cwd,
            branch: target,
            defer: true,
            head: true,
            ...(turn.kept ? { keep: turn.kept } : {}),
            ...(specs.slice(i + 1).some((s) => s.kind === 'release') ? { releases: true } : {}),
            accept: (advanced) => !(advanced && rounds < MOVED_ROUNDS)
          })
          if (gate.deferred) return 'deferred'
          judgedIn = gate.tree
          // The branch gained a commit while the gate ran, from outside the queue: the gate goes again on it.
          if (gate.advanced && rounds < MOVED_ROUNDS) {
            rounds++
            i--
            continue
          }
          if (gate.off) {
            this.fail(master, row, spec.id, `The batch's gate ${gate.ms ? 'is no pass' : 'did not run'}: ${gate.off}. ${gate.offFix ?? `Put it back on ${target}`}, then call batch_rules to run the batch's end again.`)
            return 'failed'
          }
          judged = gate.head
          if (!gate.ok) {
            this.fail(master, row, spec.id, `The batch's gate FAILED at ${failedAt(gate.log)} in ${fmtMs(gate.ms)}${gate.waited}; nothing was tagged.\n\n${logTail(gate.log, GATE_TEXT_TAIL)}\n\nFix it on a child branch and land it; the gate runs again once every thread is done.`)
            return 'failed'
          }
          // A resumed run's gate, run again only to bind the release it owes: the run goes on at that step, and the
          // steps between (already accepted) do not run twice.
          if (resumeTo !== undefined && i < resumeTo - 1) {
            i = resumeTo - 1
            resumeTo = undefined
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
            // A deploy later in the list updates the box itself: the release tells him nothing to press for it.
            ...(specs.slice(i + 1).some((s) => s.kind === 'deploy') ? { deployNext: true } : {}),
            ...(judged !== undefined ? { expect: judged } : {}),
            ...(judgedIn ? { greenFrom: judgedIn } : {}),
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
          // Its version and the commit it pushed went to disk with its outcome (runStep); nothing new since the last
          // tag skipped it, and a publish or deploy after it takes the existing v1.0.N.
          break
        }
        case 'publish':
        case 'deploy': {
          const rec = this.runRecord(row)
          // Two already out stay a pair, whatever the setting says since.
          const pair = rec?.pair ? Object.keys(rec.pair).map((id) => specs.findIndex((s) => s.id === id)).sort((a, b) => a - b) : rec ? this.sideBySide(specs) : null
          const both = pair && pair[0] === i ? ([specs[pair[0]]!, specs[pair[1]!]!] as const) : null
          const again: Rounds = { blocked: noRound(i), judged: gateAt >= 0, left: rounds < MOVED_ROUNDS }
          const out = both
            ? await this.bothSteps(master, row, both, project.cwd, target!, again)
            : spec.kind === 'publish'
              ? await this.publishStep(master, row, spec, project.cwd, target!, again)
              : await this.deployStep(master, row, spec, project.cwd, target!, again)
          if (out === 'round') {
            rounds++
            i = gateAt - 1
            continue
          }
          if (out !== 'next') return out
          if (both) i = pair![1]!
          break
        }
        case 'shell': {
          const ok = await this.runShell(master, row, spec, project.cwd, true)
          if (ok === 'deferred') return 'deferred'
          if (!ok) {
            const step = this.step(row, spec.id)
            this.save(row)
            this.tell(master, 'failed', `The batch's step "${spec.name}" FAILED: ${stepOutput(step.detail)}\n\n${stepOutput(logTail(step.log.join('\n'), GATE_TEXT_TAIL))}\n\nFix it (land the fix, or call batch_rules once it is fixed outside the batch) to run the end of the batch again.`)
            return 'failed'
          }
          break
        }
      }
    }
    return 'done'
  }

  private skip(row: StoredBatch, id: string, why: string): void {
    this.end(row, id, 'skipped', why)
    this.save(row)
  }

  /**
   * The publish and the deploy, side by side: neither needs the other, and both ship the commit the release pushed.
   * The deploy restarts the box's host, which may be this one: box-update asks first, and a publish that runs here
   * holds that restart (updateDrain.ts), up to its ceiling. Whatever the restart still cuts goes on after it: the
   * run's record (`pair`) says which of the two is owed, and this runs again on that alone. A red one stops the end,
   * and the other goes on to its own end first: a deploy cannot be called back, and a publish half made is worth
   * nothing. The end goes past the two once both have ended.
   */
  private async bothSteps(master: SessionMeta, row: StoredBatch, both: readonly [BatchStepSpec, BatchStepSpec], cwd: string, target: string, again: Rounds): Promise<ActOutcome> {
    if (!this.runRecord(row)!.pair) {
      // A branch that moved since the release sends the gate and the release round before either starts: with one of
      // them out, nothing goes round under it.
      if (row.released && !again.blocked && again.left) {
        const now = await this.revParse(cwd, target).catch(() => '')
        if (this.disposed) return 'failed'
        if (now && now !== row.released) return this.actStarts(row, true) ? 'round' : 'deferred'
      }
      const rec = this.runRecord(row)
      if (!rec || !this.actStarts(row, true)) return 'deferred'
      // A Mac asked by an earlier end is not this publish's.
      delete row.publishAsked
      this.setPhase(row, { ...rec, pair: { [both[0].id]: 'owed', [both[1].id]: 'owed' } })
    }
    const pair = this.runRecord(row)!.pair!
    const stopped = Object.values(pair).includes('red')
    const outs = await Promise.all(
      both.map(async (spec): Promise<ActOutcome> => {
        if (pair[spec.id] !== 'owed') return 'next'
        const running = this.step(row, spec.id).status === 'running'
        // Cut by a restart of this host while it was out: followed to its end, never asked for a second time.
        if (spec.kind === 'publish' && running && row.publishAsked !== undefined && !row.publishWait) return this.publishCut(master, row, spec.id, cwd)
        if (spec.kind === 'deploy' && running && row.deployRef) {
          this.logLine(row, spec.id, `== host restarted; following the deploy of ${row.deployRef}`)
          return this.deployFollowed(row, spec, true)
        }
        // The other one is red already: this one had not started, and does not.
        if (stopped) return 'next'
        const once: Rounds = { ...again, left: false }
        const out = spec.kind === 'publish' ? await this.publishStep(master, row, spec, cwd, target, once) : await this.deployStep(master, row, spec, cwd, target, once, true)
        // Held before a Mac made anything of it: nothing of it is out, so the next look asks again.
        if (spec.kind === 'publish' && out === 'deferred') delete row.publishAsked
        return out
      })
    )
    if (this.disposed) return 'failed'
    if (stopped || outs.includes('failed')) {
      if (row.phase?.at === 'steps') this.setPhase(row, null)
      const [red, passed] = [both.find((s) => this.step(row, s.id).status === 'failed'), both.find((s) => this.step(row, s.id).status === 'passed')]
      if (red && passed)
        this.tell(master, 'done', `The step "${passed.name}", which ran beside "${red.name}", passed: ${this.step(row, passed.id).detail}. "${red.name}" failed, so the batch's end stopped there. Once it is put right, set the rules again with ${BATCH_RULES_TOOL_NAME} (the same steps will do): what is already out is not made twice.`)
      return 'failed'
    }
    if (outs.includes('deferred')) {
      // A landing's way out: whatever the other one wrote as it ended, the cycle that landing armed runs it all again.
      this.deferForLanding(row)
      this.save(row)
      return 'deferred'
    }
    return 'next'
  }

  /** A deploy followed to its end by the step that runs beside the publish: `followDeploy`'s end is this one's. */
  private async deployFollowed(row: StoredBatch, spec: BatchStepSpec, resumed = false): Promise<ActOutcome> {
    const ok = await new Promise<boolean>((ended) => void this.followDeploy(row, spec, resumed, ended))
    return ok ? 'next' : 'failed'
  }

  /** The publish a restart of this host cut, run beside a deploy: its Mac's own run may go on, so the feed is read
   *  until it ends or the publish's deadline passes. The version this host now runs says nothing: the deploy beside
   *  it put that version here. */
  private async publishCut(master: SessionMeta, row: StoredBatch, stepId: string, cwd: string): Promise<ActOutcome> {
    const version = row.version!
    const why = 'This host restarted during the publish'
    if (!this.deps.releaseState) {
      this.fail(master, row, stepId, `${why}; its outcome is on the Mac. Check the Mac's publish log, then set the rules again with ${BATCH_RULES_TOOL_NAME} (the same steps will do) to run the batch's end again.`)
      return 'failed'
    }
    const show = (detail: string): void => {
      this.detail(row, stepId, detail)
      this.save(row)
    }
    const byFeed = async (found: ReleaseState | null, words: string): Promise<PublishEnd | null> => {
      if (found && shipped(found)) {
        await this.passLive(master, row, stepId, found, row.released ?? '', cwd, `${words}: ${foundWords(found)}`)
        return this.disposed ? 'failed' : 'passed'
      }
      const later = found && superseded(found)
      if (!later) return null
      this.skip(row, stepId, this.supersededWords(version, later))
      return 'skipped'
    }
    const ended = await this.followFeed(master, row, stepId, version, 'the Mac', row.publishAsked! + PUBLISH_DEADLINE_MS, why, show, byFeed)
    return ended === 'failed' ? 'failed' : 'next'
  }

  /** The end's publish step, from the feed's first read to its end. */
  private async publishStep(master: SessionMeta, row: StoredBatch, spec: BatchStepSpec, cwd: string, target: string, again: Rounds): Promise<ActOutcome> {
    if (!row.version) {
      this.skip(row, spec.id, 'needs a release')
      return 'next'
    }
    if (!this.deps.publish) {
      this.begin(row, spec.id, '')
      this.fail(master, row, spec.id, 'The batch asked for a publish, but this host has no peer link to a Mac.')
      return 'failed'
    }
    // The publish ships the commit the release named, or nothing: an older release script names none.
    if (!row.released) {
      this.begin(row, spec.id, '')
      this.fail(master, row, spec.id, `The publish was not asked for: ${NO_RELEASED_COMMIT}.`)
      return 'failed'
    }
    // The feed first, before any Mac is asked: a release that is already out passed (the run that made it died,
    // or its report never came), and one a later release has passed is not published over it.
    const found = await this.releaseFound(row.version)
    if (this.disposed) return 'failed'
    if (found && shipped(found)) {
      this.begin(row, spec.id, `v${row.version} is already live`)
      await this.passLive(master, row, spec.id, found, row.released, cwd, `v${row.version} was already live when the publish was asked for: ${foundWords(found)}`)
      return this.disposed ? 'failed' : 'next'
    }
    const later = found && superseded(found)
    if (later) {
      this.skip(row, spec.id, this.supersededWords(row.version, later))
      return 'next'
    }
    const now = await this.revParse(cwd, target)
    if (this.disposed) return 'failed'
    // The act's start, after the read: his master gone, the publish is not asked for and stays owed; held meanwhile,
    // the publish would ship a commit that lacks the branch.
    if (!this.actStarts(row, true)) return 'deferred'
    // A landing that waited behind the release has moved the branch since: the gate did not judge that head.
    // The gate and the release go again on it (the same rounds as a moved head), and the publish ships what
    // they pass; with no round left, the publish names the release's own commit, which the Mac checks.
    if (now !== row.released && !again.blocked && again.left) return 'round'
    // A step between the release and the publish would run again on a round: the publish stops and says so.
    const between = now && now !== row.released && again.judged ? again.blocked : null
    if (between) {
      this.begin(row, spec.id, '')
      this.fail(master, row, spec.id, `The publish was not asked for: ${target} moved since the release (it is at ${now.slice(0, 10)}, the release pushed ${row.released!.slice(0, 10)}), and ${between}. Set the rules again with ${BATCH_RULES_TOOL_NAME} to gate, release and publish what is there now.`)
      return 'failed'
    }
    const ended = await this.publishAct(master, row, spec.id, cwd, target, row.released)
    return ended === 'failed' || ended === 'deferred' ? ended : 'next'
  }

  /** The end's deploy step: asked for, then handed to its follower, or with `beside` followed to its end here. */
  private async deployStep(master: SessionMeta, row: StoredBatch, spec: BatchStepSpec, cwd: string, target: string, again: Rounds, beside = false): Promise<ActOutcome> {
    const specs = this.specs(row)
    if (!specs.slice(0, specs.findIndex((s) => s.id === spec.id)).some((s) => s.kind === 'release')) {
      this.skip(row, spec.id, 'needs a release')
      return 'next'
    }
    if (!this.deps.deploy) {
      this.begin(row, spec.id, '')
      this.fail(master, row, spec.id, 'The batch asked for a box deploy, but this host has no deploy trigger (docs/box.md "Deploy from the app").')
      return 'failed'
    }
    const publish = this.byKind(row, 'publish')
    const ref = publish && this.step(row, publish.id).status === 'passed' && row.version ? `v${row.version}` : target
    // A branch is deployed as the commit this cycle's release left (`released`, the publish's own): never what the
    // branch names later (another batch may have landed since, and its commit was not checked here). A branch that
    // moved since sends the gate and the release round again first, as for a publish (`MOVED_ROUNDS`); with no
    // round left it stops the deploy, and never supplies the commit. A tag names its commit already.
    const commit = ref === target ? (row.released ?? null) : null
    // A tag names its commit, with no read before it: the act starts here.
    if (ref !== target && !this.actStarts(row, true)) return 'deferred'
    if (ref === target) {
      const now = commit ? await this.revParse(cwd, target).catch(() => '') : ''
      if (this.disposed) return 'failed'
      // The act's start, after the read: his master gone, the deploy is not requested and stays owed; held meanwhile
      // (the head itself unchanged: a hold leaves the branch where it was), the box would build and restart into a
      // release that lacks it before the cycle that lands it. As for the publish.
      if (!this.actStarts(row, true)) return 'deferred'
      const between = commit && now && now !== commit && again.judged ? again.blocked : null
      if (commit && now && now !== commit && again.judged && !between && again.left) return 'round'
      const why = !commit
        ? NO_RELEASED_COMMIT
        : !now
          ? `${target}'s head in ${cwd} could not be read`
          : now !== commit
            ? `${target} moved since the release (it is at ${now.slice(0, 10)}, the release pushed ${commit.slice(0, 10)}), so the box would build a commit this batch did not release${between ? `, and ${between}` : ''}`
            : null
      if (why) {
        this.begin(row, spec.id, '')
        this.fail(master, row, spec.id, `The box deploy was not asked for: ${why}. Set the rules again with ${BATCH_RULES_TOOL_NAME} (the same steps will do) to gate, release and deploy what is there now.`)
        return 'failed'
      }
    }
    // The box runs this already (its own version for a tag, the released commit for a branch its last green deploy
    // built): passed, with no request and no restart. A publish retried after its deploy, or a second master
    // releasing the same commit, cut every turn on the box again for nothing.
    {
      const live = await this.liveDeployStatus()
      if (this.disposed) return 'failed'
      const runs = live && live.phase !== 'pending' && live.phase !== 'running' ? boxRuns(ref, commit, live) : null
      if (runs) {
        this.begin(row, spec.id, '')
        this.logLine(row, spec.id, `== the box already runs ${runs}; nothing to deploy, no restart`)
        this.end(row, spec.id, 'passed', `the box already runs ${runs}`)
        if (this.runRecord(row)) this.accepted(row, this.step(row, spec.id))
        this.save(row)
        return 'next'
      }
      // Another deploy runs (another master's, of another commit): this one waits for it, then asks. The same
      // deploy is joined by the trigger itself (hostJobs.ts `sameAsRunning`).
      if (live && (live.phase === 'pending' || live.phase === 'running') && !sameTarget(ref, live)) {
        this.begin(row, spec.id, `waiting for the deploy of ${live.target ?? 'the box'} to end`)
        this.logLine(row, spec.id, `== a deploy of ${live.target ?? 'the box'} runs; this one waits for it to end`)
        this.save(row)
        const ended = await this.deployEnds()
        if (this.disposed) return 'failed'
        if (!ended) {
          this.fail(master, row, spec.id, `The box deploy was not asked for: the deploy of ${live.target ?? 'the box'} before it did not end in ${Math.round(DEPLOY_WAIT_MS / 60_000)} minutes.`)
          return 'failed'
        }
        if (!this.actStarts(row, true)) return 'deferred'
      }
    }
    row.deployRef = ref
    row.deployCommit = commit
    // Its own id, kept with the ref before the trigger fires: the follower closes on this deploy's end and no other's.
    const id = randomUUID()
    row.deployId = id
    this.begin(row, spec.id, `${ref} requested`)
    this.logLine(row, spec.id, `== deploy ${ref} requested`)
    // Persisted before the trigger fires: the deploy restarts this process.
    this.save(row)
    this.flush()
    try {
      // The plain retry is an act of the automatic end: the end's check, a start in placement or a join included.
      const live = (): void => {
        if (!this.actStarts(row, true)) throw new MasterGone()
      }
      const asked = (await this.deps.deploy.deploy(ref, id, commit ?? undefined, live)) as { unbound?: string; id?: string | null; target?: string | null } | null
      // The same deploy was running (this step's own, asked again after the restart it made, or another master's
      // of the same commit): joined. The step follows that run, by its id, to its end and takes its outcome.
      if (asked && 'id' in asked && asked.id !== id) {
        row.deployId = asked.id ?? null
        this.logLine(row, spec.id, `== the deploy of ${ref} was already running; following it to its end`)
        this.save(row)
      }
      // The box could not bind it (its updater, or its app, is older than the commit check): it deploys the
      // branch as fetched, and the step reads what went live when it ends.
      if (commit && asked?.unbound) {
        row.deployUnbound = asked.unbound
        this.logLine(row, spec.id, `== not bound to ${commit.slice(0, 10)}: ${asked.unbound} is older than the commit check`)
        this.save(row)
      }
    } catch (err) {
      row.deployRef = null
      row.deployId = null
      row.deployCommit = null
      // His master gone before the plain request to an older box: nothing was deployed, and the deploy stays owed.
      if (err instanceof MasterGone) {
        this.reset(row, spec.id)
        this.save(row)
        return 'deferred'
      }
      this.fail(master, row, spec.id, `The box deploy was refused: ${err instanceof Error ? err.message : String(err)}`)
      return 'failed'
    }
    if (beside) return this.deployFollowed(row, spec)
    void this.followDeploy(row, spec)
    return 'handed-off'
  }

  /** Follow the deploy trigger's log and exit into the step, then the
   *  steps after it and `then`. Holds the gating until it closes. `ended`: the step runs beside the publish, whose
   *  run holds the guard and goes on by itself: it is told how this ended (false too when the engine closed). */
  private async followDeploy(row: StoredBatch, spec: BatchStepSpec, resumed = false, ended?: (passed: boolean) => void): Promise<void> {
    const deploy = this.deps.deploy
    // An outcome that names no deploy (an older box) is this one's only while this follower watched it with no gap: not
    // after a restart, and not once the link to the box came back.
    const seam = deploy?.seam?.() ?? 0
    const live = (): boolean => !resumed && (deploy?.seam?.() ?? 0) === seam
    const master = this.disposed ? null : this.deps.registry.get(row.masterId)
    /** The end stops here: the guard is let go, or the run beside it told. A landing (or a hold) that came while the
     *  deploy ran armed the batch: its cycle starts now, not at some later nudge. */
    const stop = (): void => {
      if (ended) return ended(false)
      this.gating.delete(row.masterId)
      this.schedule(row.masterId)
    }
    if (!deploy || !master) {
      if (ended) ended(false)
      else this.gating.delete(row.masterId)
      return
    }
    // One follower a master, with one hold of the guard. One already there (the same deploy asked for or followed a
    // second time) ends here: closed, so a status it still reads settles nothing, and its hold let go. This one keeps
    // the hold it was called with.
    const before = this.following.get(row.masterId)
    if (before) {
      before()
      this.following.delete(row.masterId)
      this.gating.delete(row.masterId)
    }
    let partial = ''
    const feed = (text: string): void => {
      partial += text
      const parts = partial.split('\n')
      partial = parts.pop() ?? ''
      for (const line of parts) {
        if (!line.trim()) continue
        this.logLine(row, spec.id, line)
        // The box's drain before its restart (box-update's `DRAIN:` lines, the host's own words): the step's line
        // says it on the board, "Updating after 3 threads reach a stopping point, within 2 minutes".
        const drain = /^DRAIN: (Updating .*)$/.exec(line.trim())
        if (drain) this.step(row, spec.id).detail = drain[1]!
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
      const same = sameDeploy(row.deployId, status, live())
      if (same === null) {
        // A host that names no deploy (older), heard after this host restarted: the end it shows may be another
        // deploy's. Shown in the log, never taken as ours.
        row.deployId = null
        row.deployCommit = null
        this.logLine(row, spec.id, `== the box shows a deploy of ${status.target ?? 'the box'} ${status.phase === 'done' ? `ended${status.exit === null ? '' : ` with exit ${status.exit}`}` : status.phase}, without saying which`)
        this.end(row, spec.id, 'failed', 'its outcome is not known here')
        this.save(row)
        this.tell(
          master,
          'failed',
          `The box deploy of ${ours} cannot be followed: this host restarted while it ran, and the box (an older Docket) does not say which deploy its status is, so whether ours ran and how it ended is not known here. Check the box (host.deployStatus), then call ${BATCH_RULES_TOOL_NAME} to run the batch's end again.`
        )
        stop()
        return
      }
      if (!same) {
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
        stop()
        return
      }
      row.deployId = null
      const want = row.deployCommit ?? null
      const unbound = row.deployUnbound ?? null
      row.deployCommit = null
      row.deployUnbound = null
      // Not bound (its updater older than the check), or a runner that dropped the commit: the box built the branch
      // as it stood when fetched, and its log says which commit. It passes only on the released one.
      // The run's own fact (`HostJobStatus.built`, read by the box from its whole log), else the step's log: a tail of it.
      const built = want ? (status.built ?? builtCommit(this.step(row, spec.id).log, ref)) : null
      const helpers = `The box's updater is older than the commit check; until \`${DEPLOY_HELPERS_HINT}\` is run on it as root, a deploy can pick up a commit pushed after the release.`
      const once = (): string => {
        if (row.helpersTold) return ''
        row.helpersTold = true
        return ` ${helpers} Put that on your needs_you for him.`
      }
      // Another commit went live: a fail. Which one is not known (an older box that keeps no such fact): said, and no fail by itself.
      if (status.exit === 0 && want && built && built !== want) {
        this.end(row, spec.id, 'failed', `built ${built.slice(0, 10)}, not the released ${want.slice(0, 10)}; ${DEPLOY_HELPERS_HINT} binds it`)
        this.save(row)
        this.tell(
          master,
          'failed',
          `The box deploy of ${ref} built ${built.slice(0, 10)}, not ${want.slice(0, 10)}, the commit this batch released: ${ref} moved before the box fetched it, and the box runs a commit this batch's gate did not judge.${once()} Set the rules again with ${BATCH_RULES_TOOL_NAME} to gate and release what is there now.`
        )
        stop()
        return
      }
      const unboundOk = status.exit === 0 && !!want && !!unbound
      if (status.exit === 0) {
        const step = this.step(row, spec.id)
        const took = formatDuration(this.now() - (step.startedAt ?? this.now()))
        this.logLine(row, spec.id, `== ${ref} deployed in ${took}`)
        this.progress(row, spec.id, { done: deployProgress(step.log).total, total: deployProgress(step.log).total })
        const what = built ? `the released ${want!.slice(0, 10)}` : `which commit went live is not known here`
        this.end(row, spec.id, 'passed', `${ref} deployed in ${took}${unboundOk ? `, ${what}, unbound; ${DEPLOY_HELPERS_HINT} binds it` : ''}`.trim())
        // Owed with the pass, in the same write: a restart before the steps after it are done runs them at boot.
        // The run's record: the deploy accepted, the next step owed after it (the last step owes the last word).
        if (this.runRecord(row)) this.accepted(row, this.step(row, spec.id))
        else if (!ended) row.phase = { at: 'after-deploy', deploy: spec.id }
        // The released commit went live, but nothing bound it: the master hears why once in the batch.
        const told = unboundOk ? once() : ''
        this.save(row)
        if (told)
          this.tell(
            master,
            'done',
            built
              ? `The box deploy of ${ref} put ${want!.slice(0, 10)}, the released commit, live, but not bound to it.${told}`
              : `The box deploy of ${ref} passed, not bound to ${want!.slice(0, 10)}, the released commit, and which commit went live could not be read here.${told}`,
            true
          )
        if (/^v\d+\.\d+\.\d+$/.test(ref)) this.deps.announce?.(ref.slice(1))
        if (ended) ended(true)
        else void this.stepsAfterDeploy(row, spec)
      } else {
        this.end(row, spec.id, 'failed', status.exit === null ? 'the deploy did not run' : `exit ${status.exit}`)
        this.save(row)
        this.tell(master, 'failed', `The box deploy of ${ref} FAILED${status.exit === null ? '' : ` (exit ${status.exit})`}: ${status.last ?? lastLine(this.step(row, spec.id).log.join('\n'))}${this.besideWords(row, spec.id)}`)
        stop()
      }
    }
    /** A status settles the step once it is that deploy's end, or names another deploy (a pending or running one
     *  that is not ours means ours is over). */
    const heard = (status: DeployStatus): void => {
      if (status.phase === 'done') close(status)
      else if (status.phase === 'idle') close({ ...status, exit: null })
      else if (sameDeploy(row.deployId, status, live()) === false) close(status)
    }
    const off = deploy.subscribe(DEPLOY_LOG_CONNECTION, (push) => {
      // Ended (closed, or another follower in its place): a push still on its way writes nothing.
      if (closed) return
      if (push.append) feed(push.append)
      heard(push.status as DeployStatus)
    })
    // Closed already, by a status the subscription gave at once: nothing is left to follow.
    if (closed) {
      off()
      return
    }
    // What ends this follower from outside (another takes its place, the engine closes): no later status closes it.
    this.following.set(row.masterId, () => {
      const cut = !closed
      closed = true
      off()
      if (cut) ended?.(false)
    })
    let now: DeployStatus
    try {
      now = await deploy.status()
    } catch (err) {
      // The box is out of reach right now (its deploy restarts it): the pushes close the step when it is back. A
      // follower ended meanwhile says nothing: the step is another's now.
      if (!closed) this.logLine(row, spec.id, `== waiting for the box: ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    heard(now)
  }

  /** The steps after a deploy that passed, then `then`; the gating the deploy held is let go at the end, and the
   *  batch looked at again: a landing while they ran (or the deploy did) armed a cycle that starts now. `resumed`:
   *  at boot, a step that ended after the deploy did is not run again. */
  private async stepsAfterDeploy(row: StoredBatch, spec: BatchStepSpec, resumed = false): Promise<void> {
    const deployed = this.step(row, spec.id).endedAt ?? 0
    // A run with its record goes on at the step it owes; a row from before the record (round 12's after-deploy phase) as then.
    if (this.runRecord(row) || row.phase?.at === 'owed') return this.resumeSteps(row)
    await this.continueEnd(row, (specs) => {
      let from = specs.findIndex((s) => s.id === spec.id) + 1
      // The first end step still unfinished: the land step and the steps that run on each landing are no end steps
      // (one may have run before the deploy), and a step that ended after the deploy did is not run again.
      const passedSince = (id: string): boolean => ['passed', 'skipped'].includes(this.step(row, id).status) && (this.step(row, id).endedAt ?? 0) >= deployed
      while (resumed && from < specs.length && (specs[from].kind === 'land' || specs[from].when === 'each-landing' || passedSince(specs[from].id))) from++
      return from
    })
  }

  /** The end's steps after a restart between two of them (`phase: steps`, none running): from the step the run's
   *  record owes (the gate again when the release has not been made: the release tags only what a gate in this
   *  process judged); then `then`. */
  private async resumeSteps(row: StoredBatch): Promise<void> {
    const rec = this.runRecord(row)
    return this.continueEnd(row, (specs) => {
      // The run's record alone says where it stands: the step it owes, and what it decided at its start.
      if (!rec) return { from: specs.length }
      const from = rec.next!
      const gate = specs.findIndex((s) => s.kind === 'gate')
      const release = specs.findIndex((s) => s.kind === 'release')
      // A release still owed after its gate was accepted: the head that gate judged went with the old process, and the
      // release tags only what a gate in this process judged. The gate alone runs again, then the run goes on at the
      // step it owes (`resumeTo`), with nothing between them run twice.
      // Only on a gate pass this run accepted, and never when the run skips the built-in steps (nothing lands).
      if (!rec.nothing && rec.gated && release >= from && gate >= 0 && gate < from) {
        this.setPhase(row, { ...rec, resumeTo: from })
        return { from: gate, nothing: !!rec.nothing, resumeTo: from }
      }
      return { from, nothing: !!rec.nothing }
    })
  }

  /** The automatic end's steps from where `fromOf` says, then `then`; the guard let go at the end (`letGo`). */
  private async continueEnd(row: StoredBatch, fromOf: (specs: BatchStepSpec[]) => number | { from: number; nothing?: boolean; resumeTo?: number }): Promise<void> {
    // A deploy among the steps hands the guard to its follower, which lets it go itself.
    let handedOff = false
    this.working.add(row.masterId)
    try {
      const master = this.disposed ? null : this.deps.registry.get(row.masterId)
      const project = this.stepsIn(master)
      if (!master || !project) {
        if (!this.disposed && row.phase) this.setPhase(row, null)
        return
      }
      // Gone since the end stood (a restart, the deploy it followed): nothing runs, and its phase stays.
      if (this.gone(row.masterId)) return
      this.bindShip(row)
      const target = project.cwd ? (project.branch ?? (await this.branchOf(project.cwd))) : null
      const at = fromOf(this.specs(row))
      const { from, nothing, resumeTo } = typeof at === 'number' ? { from: at, nothing: false, resumeTo: undefined } : at
      const outcome = await this.runSteps(master, row, project, target, from, !!nothing, resumeTo)
      if (outcome === 'handed-off') handedOff = true
      else if (outcome === 'done') await this.thenPhase(master, row)
    } finally {
      this.working.delete(row.masterId)
      if (!handedOff) this.letGo(row)
    }
  }

  /**
   * A guard held by nothing is let go: no run of the steps in flight (`working`), no deploy followed, no step running,
   * nothing of a landing's queued. No path should leave one (a hold handed to a follower that died once did: release
   * 547); one that does is freed at the next review or batch_gate instead of holding the batch until the host
   * restarts, and the land step's log says so. True when it let go. A hold left beside a step that still reads
   * running is not let go here: that step is taken for a run, and an end resets it when it starts (`finish`).
   */
  private freeStuck(row: StoredBatch): boolean {
    const id = row.masterId
    if (this.gating.all || !this.gating.own(id) || this.working.has(id) || this.following.has(id) || this.stepRunning(row)) return false
    this.gating.clear(id)
    // A review kept for when the guard lets go is this caller's to run: `review` goes on itself, a call schedules one.
    this.dueUnderGuard.delete(id)
    this.logLine(row, this.landId(row), "== the end's guard was held with no step running and nothing queued: let go, so the batch goes on")
    this.save(row)
    console.log(`[batch] ${id}: the guard was held by nothing, and was let go`)
    return true
  }

  /** Every exit of the end that lets go of its guard (`gating`): a landing recorded while it was held asked for a
   *  review that found the guard shut and was lost, and armed the row; so an armed row is looked at again now. */
  private letGo(row: StoredBatch): void {
    this.gating.delete(row.masterId)
    // A host due while the end held the batch (a reconnect during its read), or a review that came meanwhile, runs now.
    const due = this.dueUnderGuard.delete(row.masterId)
    if (row.armed || this.hostChecks.has(row.masterId) || due) this.schedule(row.masterId)
  }

  /** Masters a review came for while their end held its guard: looked at again when it lets go (`letGo`). */
  private readonly dueUnderGuard = new Set<string>()

  /** The end's steps that passed, as the master is told they ran: " (gate and release passed)", or nothing. */
  private ranWords(row: StoredBatch): string {
    // Kept with the owed word: a batch_gate run while it waits writes the step rows, not what the end did.
    if (row.phase?.at === 'owed' && row.phase.ran !== undefined) return row.phase.ran
    const ran = row.steps.filter((s) => s.kind !== 'land' && s.status === 'passed').map((s) => s.name.toLowerCase())
    if (!ran.length) return ''
    return ` (${ran.length === 1 ? ran[0] : `${ran.slice(0, -1).join(', ')} and ${ran.at(-1)}`} passed)`
  }

  /** The end's report line: the land step's detail, then each step that passed with its time, and a skipped release's words. */
  private endLine(row: StoredBatch, said: Record<string, string> | null = null): string {
    // With the run's record: each end step's words as the run accepted them, in the list's order; a step that runs on
    // each landing is no step of the run's, and is read from its row. Without one: the rows.
    const words = said
      ? this.specs(row)
          .filter((s) => s.kind !== 'land')
          .map((s) => (s.when === 'each-landing' ? this.stepSaid(this.step(row, s.id)) : (said[s.id] ?? null)))
      : row.steps.filter((s) => s.kind !== 'land').map((s) => this.stepSaid(s))
    return [...new Set([this.landDetail(row, row.leftOut), ...words].filter(Boolean))].join(', ')
  }

  /** One step's words in the end's report: a passed step with its time, a skipped release's own words. */
  private stepSaid(s: BatchStep): string | null {
    if (s.status === 'skipped' && s.kind === 'release') return s.detail
    if (s.status !== 'passed') return null
    // Each step with its time: the detail already says it for publish, deploy and a shell step.
    const took = s.startedAt !== undefined && s.endedAt !== undefined && !/ in \d/.test(s.detail) ? ` in ${formatDuration(s.endedAt - s.startedAt)}` : ''
    const text = `${s.detail}${took}`
    return s.kind === 'gate' ? `gate ${text}` : s.kind === 'shell' ? `${s.name} ${text}` : text
  }

  /** The owed last word, with what the end's steps did as they stand now. */
  private owedPhase(row: StoredBatch, said: Record<string, string> | null = null): Extract<EndPhase, { at: 'owed' }> {
    return { at: 'owed', line: this.endLine(row, said), ran: this.ranWords({ ...row, phase: undefined }) }
  }

  /** The end's one saved phase, written in one statement (the row saved with it). */
  private setPhase(row: StoredBatch, phase: EndPhase | null): void {
    if (phase) row.phase = phase
    else delete row.phase
    this.save(row)
  }

  /** The completion check found the last word held (`phase` stays owed), each thread with its one reason. The reasons
   *  go once each to the land step's log; the board's `blocked` is the first that needs him; and each such reason is
   *  told the master once, in the owed phase's words. The row is written only when one of them changed. A thread here
   *  brings the check back with its settle, a far one the host watch. */
  private owe(master: SessionMeta, row: StoredBatch, holds: Hold[], downBefore: ReadonlySet<string> = new Set()): void {
    const text = `== the batch is not done yet: ${holds.map((h) => `"${h.m.title}"${this.whereOf(h.m, ' here')} ${this.holdWords(h, false)}`).join('; ')}; looked at again as a thread here settles, and each minute for another host`
    const land = this.landId(row)
    let changed = false
    if (!this.step(row, land).log.includes(text)) {
      this.logLine(row, land, text)
      changed = true
    }
    const before = row.blocked
    const first = holds.find((h) => h.why !== 'working' && h.why !== 'landing' && h.why !== 'archive')
    const blocked: BatchState['blocked'] = first
      ? first.why === 'unreachable'
        ? { sessionId: first.m.id, why: 'unreachable', environmentId: first.m.environmentId! }
        : { sessionId: first.m.id, why: first.why as BlockWhy }
      : null
    if (JSON.stringify(blocked) !== JSON.stringify(before)) {
      row.blocked = blocked
      row.blockedAt = first?.m.local?.failure?.at ?? this.now()
      changed = true
    }
    if (changed) this.save(row)
    for (const h of holds) this.tellOwed(master, row, h, downBefore)
  }

  /** One reason the last word waits, told the master once: a thread that failed or stopped, a host out of reach (only
   *  once the read before found that same host out of reach too, kept per host in `downBefore`: a restart of this host,
   *  the batch's own deploy of it among them, fails the first read until the link is back), an archive its host did
   *  not take. A thread at work or landing is no news; one its host resumes by itself neither. */
  private tellOwed(master: SessionMeta, row: StoredBatch, h: Hold, downBefore: ReadonlySet<string>): void {
    if (h.why === 'working' || h.why === 'landing') return
    if (h.why === 'unreachable' && !downBefore.has(h.m.environmentId ?? '')) return
    if (h.why !== 'unreachable' && h.why !== 'archive' && (h.m.remote ? h.m.remote.resumes : this.deps.registry.resumesItself?.(h.m.id))) return
    if (h.why === 'archive') {
      const told = this.archiveTold.get(row.masterId) ?? new Set<string>()
      if (told.has(h.m.id)) return
      this.archiveTold.set(row.masterId, told.add(h.m.id))
    } else {
      const key = `${h.m.id}:${h.why}:owed`
      if (this.toldBlocked.has(key)) return
      this.toldBlocked.add(key)
    }
    const wayOut =
      h.why === 'unreachable'
        ? `If that host is gone for good, take the thread out with ${ARCHIVE_THREADS_TOOL_NAME}: it leaves the batch here.`
        : h.why === 'archive'
          ? `The archive is tried again at the next look; if that host is gone for good, take the thread out with ${ARCHIVE_THREADS_TOOL_NAME}.`
          : `Fix it (a message, a new thread) or take it out of the batch (${ARCHIVE_THREADS_TOOL_NAME}).`
    this.tell(
      master,
      'blocked',
      `The batch's steps have run${this.ranWords(row)}; its last word waits until the batch's remaining threads are done: batch thread "${h.m.title}" (${h.m.id})${this.whereOf(h.m, '')} ${this.holdWords(h, true)}. ${wayOut}`,
      h.why === 'unreachable' || h.why === 'archive'
    )
  }

  /** " on <host>" for a far thread; `here` otherwise. */
  private whereOf(m: BatchMember, here: string): string {
    return m.environmentId ? ` on ${this.deps.remote?.hostName?.(m.environmentId) ?? m.environmentId}` : here
  }

  /** One reason in words: `told` for the master's report, else the land step's log. */
  private holdWords(h: Hold, told: boolean): string {
    switch (h.why) {
      case 'unreachable':
        return told ? 'is out of reach (the link to its host is down), and work may have begun there unseen' : 'is out of reach'
      case 'landing':
        return 'is landing'
      case 'working':
        return h.error ? 'is at work again' : `is not done (${h.m.status})`
      case 'archive':
        return `could not be archived (${h.error ?? 'its host did not say why'})`
      default:
        return blockReason(h.why, h.m)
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
    // His master gone (unpinned or archived), at its start or after any wait below: nothing archived, nothing done.
    if (this.disposed || this.gone(row.masterId)) return
    // Every landing's commands run before the completion check, by the one path the steps drain them through: live,
    // and at boot from a saved owed row. A list his gone master left owed keeps the word owed.
    if (!(await this.drainLandings(row)) || this.gone(row.masterId)) return
    // The ship steps of every other project the end landed in, each in its own checkout, before the last word.
    if (!(await this.otherShips(master, row)) || this.gone(row.masterId)) return
    // Owed from here on disk: the waits below can last a landing's minutes, and a restart in them must not leave the
    // batch with its steps passed and no word.
    // The steps passed: the phase moves to the owed last word in one write, whatever it was (after a deploy, its
    // steps are done now).
    if (row.phase?.at !== 'owed') this.setPhase(row, this.owedPhase(row))
    const owed = row.phase as Extract<EndPhase, { at: 'owed' }>
    // A thread of the batch whose landing is still out (it waited its turn behind the gate and the release): the
    // batch is not done until that landing has ended; one that landed arms the next cycle (below).
    if (!(await this.landingsEnd(row)) || this.gone(row.masterId)) return
    // A branch held while the last step ran: the batch is not done, and its thread is not archived with its hold out.
    // Work this cycle did not begin with (`joinedNow`) is read after the far hosts are, before each archive and the
    // done: that read is what hears a far start's refusal, so it comes first.
    if (this.deferForLanding(row)) return
    // What the end's steps did, as kept when the word became owed (a batch_gate run since wrote the rows, not this).
    const shipped = (row.shipSteps ?? []).map((s) => this.stepSaid(s)).filter(Boolean)
    const line = [owed.line ?? this.endLine(row), ...shipped].filter(Boolean).join(', ')
    // The far hosts read now, in either end mode: a far thread the end began with idle may have taken a follow-up
    // and started a landing on its host while the steps ran. One on a current host that still lands, or whose host
    // cannot be read, keeps the last word owed: the host watch comes back to it (`checkHosts`), with the queue free.
    // An older host cannot say whether a landing runs there: its threads are left, and the report says so (`older`).
    const current = (m: BatchMember): boolean => (m.remote?.hostProtocol ?? 0) >= CROSS_HOST_PROTOCOL
    let unreachable: string[] = []
    // One completion check, the start of the end's own (`memberDone`), over every known member: one here at work again
    // (a follow-up reached it during the release), and one on a current host that is not done there by the read just
    // made (at work, landing, owed a resume, held provisionally, failed) or whose host cannot be read, holds the last
    // word, with its one reason (`Hold`), carried to the log and the report. Its settle (here) or the host watch
    // (there) brings the check back. An older host's thread its read answered idle is left, as decided; one whose read
    // says it works, or whose host cannot be read, holds the word. Run again after the archive's waits.
    const notDone = (): Hold[] =>
      this.members(row.masterId).flatMap((m): Hold[] => {
        const away = !!m.remote && unreachable.includes(m.remote.environmentId)
        // A host out of reach holds it whatever it runs: its last state is stale. An older host's allowance (it cannot
        // say whether a landing runs there) is for a read that answered idle or done, and no other.
        const holds = m.local ? !this.memberDone(m) : away || (current(m) ? !this.memberDone(m) : !REMOTE_DONE.has(m.status))
        if (!holds) return []
        if (away) return [{ m, why: 'unreachable' }]
        const block = blockOf(m, (x) => this.noTurn(x), (x) => this.interrupted(x))
        if (block) return [{ m, why: block }]
        return [{ m, why: m.remote?.landing || (m.local && this.deps.landing?.(m.id)) ? 'landing' : 'working' }]
      })
    this.forgetTold(row.masterId)
    // An archive warning for a thread that left the batch is over.
    const warned = this.archiveTold.get(row.masterId)
    for (const id of warned ?? []) if (!this.members(row.masterId).some((m) => m.id === id)) warned!.delete(id)
    // The threads here first: one that holds the word needs no read of the other hosts, and its settle brings this back.
    const here = notDone().filter((h) => h.m.local)
    if (here.length) return this.owe(master, row, here)
    // The far hosts read now, in either end mode: a far thread the end began with idle may have taken a follow-up
    // and started a landing on its host while the steps ran.
    // The hosts the read before found out of reach, each on its own (the board's one block is for show): a host is told
    // out of reach only when it was out of reach at that read too, and a host that answers leaves this set with the read.
    const downBefore: ReadonlySet<string> = new Set(this.unreachable.get(row.masterId) ?? [])
    // A link that comes up from here on (`linkUp`) makes this read stale for that host: its thread may have taken a
    // follow-up while the link was down. The last word stays owed, and the review the reconnect left due takes the
    // fresh answer when the end lets go (`letGo`). Checked after the read, before each archive, and before completion.
    this.hostChecks.delete(row.masterId)
    const stale = (): boolean => this.hostChecks.has(row.masterId)
    if (this.deps.remote && this.members(row.masterId).some((m) => m.remote)) {
      ;({ unreachable } = await this.readHosts(row.masterId))
      if (this.disposed || this.gone(row.masterId) || this.deferForLanding(row) || stale()) return
      // What the read found is said first, a start in placement or not: the board's outage, and a member whose host is
      // out of reach holds the word with that reason (told once, as any outage is).
      this.setUnreachable(row, unreachable)
      this.forgetTold(row.masterId)
      if (this.joinedSince(row)) {
        const away = notDone().filter((h) => h.why === 'unreachable')
        if (away.length) return this.owe(master, row, away, downBefore)
      }
    }
    if (this.joinedNow(row)) return
    const out = notDone()
    if (out.length) return this.owe(master, row, out, downBefore)
    // The archive comes before the batch is called done: each one is a wait in which a thread can hold a branch
    // again, and from the last of them to the report below nothing waits.
    /** far threads whose host runs an older Docket: it drops the at-rest condition (an archive would stop a turn he
     *  began there) and does not say whether a landing still runs there, so the end leaves them and says so */
    const older = this.members(row.masterId).filter((m) => m.remote && !current(m))
    if (row.rules.then === 'archive-children') {
      for (const id of batchChildren(this.deps.registry, row.masterId).map((s) => s.id)) {
        if (this.disposed || this.gone(row.masterId) || this.deferForLanding(row) || stale() || this.joinedNow(row)) return
        // Read again at its turn: one that started again while an earlier one was archived is no longer done.
        const s = this.deps.registry.get(id)
        if (!s || s.archived || s.masterId !== row.masterId || !this.archivable(this.asMember(s)) || !this.deps.registry.setArchived) continue
        await this.deps.registry.setArchived(s.id, true)
      }
      if (this.disposed || this.gone(row.masterId) || this.deferForLanding(row) || stale() || this.joinedNow(row)) return
      if (this.deps.remote && this.members(row.masterId).some((m) => m.remote)) {
        // Each far one the read above finds done is archived alone, and only if it is still at rest when its host takes
        // the call: one at work again there (a landing begun since the read) is refused, and keeps the last word owed.
        const busy: Hold[] = []
        for (const m of this.members(row.masterId)) {
          if (this.disposed || this.gone(row.masterId) || this.deferForLanding(row) || stale() || this.joinedNow(row)) return
          if (!m.remote || unreachable.includes(m.remote.environmentId) || !this.archivable(m)) continue
          // Read just now: a host that says it knows the at-rest archive gets it; an older one is left (`older`).
          if ((m.remote.hostProtocol ?? 0) < CROSS_HOST_PROTOCOL) {
            if (!older.some((o) => o.id === m.id)) older.push(m)
            continue
          }
          const r = await this.deps.remote.act(row.masterId, 'archive', [m.id], { atRest: true })
          // Its archive went through: a later one that does not is news again.
          if (r.succeeded.includes(m.id)) this.archiveTold.get(row.masterId)?.delete(m.id)
          // Its host's own words: failed there, at work again there, or another failure (a timeout, the link dropping
          // mid-call), each its own reason.
          for (const f of r.failed) {
            // A prototype whose last turn failed for good, or his Stop ended before a turn completed, is left in place,
            // as one here is: no hold, no wake.
            if (isPrototype(m) && /its last turn failed|stopped before a turn completed/.test(f.error)) continue
            // An ordinary thread whose first turn did not complete there: the local reason, as before the end.
            const why = /its last turn failed/.test(f.error)
              ? 'failed'
              : /stopped before a turn completed/.test(f.error)
                ? 'interrupted'
                : /its first turn did not complete/.test(f.error)
                  ? 'no-turn'
                  : AT_WORK_AGAIN.test(f.error)
                    ? 'working'
                    : 'archive'
            busy.push({ m, why, error: f.error })
          }
        }
        if (this.disposed || this.gone(row.masterId) || this.deferForLanding(row) || this.joinedNow(row)) return
        if (busy.length) return this.owe(master, row, busy, downBefore)
      }
    }
    const olderNow = older.filter((o) => this.members(row.masterId).some((m) => m.id === o.id))
    const olderWords = olderNow.length
      ? ` On a host that runs an older Docket, which cannot say whether a landing still runs there or archive only at rest: ${olderNow.map((m) => `"${m.title}" on ${this.hostName(m.id)}`).join(', ')}, left as ${olderNow.length === 1 ? 'it is' : 'they are'}; a landing made there later reopens the batch.`
      : ''
    // A landing that began while the done threads were archived: the batch is still not done. Nor once a link came up
    // during those waits: the read is stale for that host.
    if (!(await this.landingsEnd(row)) || this.gone(row.masterId) || this.deferForLanding(row) || stale() || this.joinedNow(row)) return
    // And a thread that began work during those waits (an archive skips it, as not at rest): the word stays owed.
    const late = notDone()
    if (late.length) return this.owe(master, row, late, downBefore)
    row.finishedAt = this.now()
    row.doneAt = row.finishedAt
    this.pruneNeeds(row, master)
    delete row.phase
    row.blocked = null
    this.save(row)
    this.deps.registry.batchClosed?.(row.masterId)
    this.timesMoved(row.masterId)
    this.deps.registry.append(master.id, { type: 'notice', kind: 'batch', message: `Batch done: ${line}` })
    this.tell(
      master,
      'done',
      `The batch is done: ${line}.${olderWords} Tell the person what landed and what is left, then end your turn. ${pointer('ending')}`
    )
  }

  /** A wake for the master: the batch's news as an agent report (sessions.ts delivers it idle or at the next settle).
   *  An outcome marks the master unread; a `quiet` one (a host out of reach, a stall) only wakes it. */
  /** `once`: an outcome a restart may give again (a deploy watch's end): delivered as the batch's settle, of which the
   *  registry keeps one parked, so a replay leaves one report. Its id stays the master's, so the transcript shows it
   *  as the batch's own, as every batch report. */
  private tell(master: SessionMeta, status: 'done' | 'failed' | 'blocked', text: string, quiet = false, once?: string): void {
    if (this.disposed) return
    if (!quiet) this.deps.registry.markUnread?.([master.id])
    this.deps.registry.deliverAgentReport?.(master.id, {
      agentId: master.id,
      title: 'Batch',
      status,
      text: `<batch-report>\n${withPointer(status, text)}\n</batch-report>`,
      // One parked per watch (its key), the master's id shown: a second watch in the same turn keeps the first's report.
      ...(once ? { settle: true, settleKey: once } : {})
    })
  }

  // ── the tools ────────────────────────────────────────────────────────

  /** Who may call: a master thread of a project. Null when the caller is. */
  private refusal(master: SessionMeta, tool: string): string | null {
    if (!master.isMaster || master.parentId) return `refused: ${tool} is for a master thread; this thread is not pinned as one`
    // A Work master's batch runs in no checkout of its own (`homeOf`): it needs no project.
    if (sessionScopeOf(master) === 'work') return null
    const project = master.projectId ? this.deps.registry.getProject(master.projectId) : null
    if (!project) return 'refused: this thread has no project'
    return null
  }

  private readonly checking = new Map<NeedsYou, AbortController>()

  private owner(id: string): SessionMeta | null {
    const reg = this.deps.registry
    return reg.rowOf ? reg.rowOf(id) : reg.get(id)
  }

  /** The command stays on this host. Even a copied batch cannot run it on
   * another machine or in a new checkout. Never revive a revoked grant. */
  private allowed(master: SessionMeta, check: NeedCheck): boolean {
    return canCheck(master, this.deps.environmentId) && check.host === this.deps.environmentId &&
      !!this.deps.hardware && check.hardware === this.deps.hardware &&
      check.cwd === master.cwd && typeof check.command === 'string' && check.command.length <= 1024 && !!check.command.trim()
  }

  private openNeeds(row: StoredBatch, now = this.now()): NeedsYou[] {
    return row.needs.filter(n => !needEnds.item(n, now, true, row.finishedAt)).map(({ check: _, ...item }) => item)
  }

  /** Only the local desktop's board socket calls this. Never mutate the
   * shared state or the delta which other sockets will send. */
  desktopBoard<T extends BatchState | BatchPushState>(state: T): T {
    if (!state.needs?.length) return state
    const row = this.rows.get(state.masterId)
    const master = row && this.owner(state.masterId)
    if (!row || !master) return state
    const needs = state.needs.map(need => {
      const check = row.needs.find(item => item.id === need.id)?.check
      if (!check || this.now() >= checkUntil(need) || !this.allowed(master, check)) return need
      const detail = [need.detail, `Check runs ${check.command}`].filter(Boolean).join(' — ')
      return { ...need, detail }
    })
    return { ...state, needs }
  }

  private dropNeed(row: StoredBatch, item: NeedsYou): void {
    this.checking.get(item)?.abort()
    row.needs = row.needs.filter(n => n !== item)
    if (row.needNews) row.needNews = row.needNews.filter(r => r.id !== item.id)
    this.deps.needCleared?.(row.masterId, item.id)
  }

  /** Called on a pin, archive, permission change, batch finish and the
   * minute tick. No process is started by a registry event. */
  private pruneNeeds(row: StoredBatch, master: SessionMeta | null): boolean {
    const owner = !!master?.isMaster && !master.archived && !master.parentId
    let changed = false
    for (const item of row.needs) {
      if (needEnds.item(item, this.now(), owner, row.finishedAt)) {
        this.dropNeed(row, item)
        changed = true
      } else if (item.check && (this.now() >= checkUntil(item) || !master || !this.allowed(master, item.check))) {
        this.checking.get(item)?.abort()
        delete item.check
        changed = true
      }
    }
    return changed
  }

  /** The stall watch supplies the clock. One pass at a time, one process at
   * a time. No model wake, including when the command succeeds. */
  private checkingNeeds = false
  async checkNeeds(): Promise<void> {
    if (this.disposed || this.checkingNeeds) return
    this.checkingNeeds = true
    try {
      for (const row of this.rows.values()) {
        if (!row.needs.length || this.disposed) continue
        if (this.pruneNeeds(row, this.owner(row.masterId))) this.save(row)
        for (const item of row.needs) {
          if (this.disposed) return
          const check = item.check
          if (!check || !row.needs.includes(item)) continue
          const master = this.owner(row.masterId)
          const remaining = checkUntil(item) - this.now()
          if (!master || remaining <= 0 || !this.allowed(master, check) || needEnds.item(item, this.now(), true, row.finishedAt)) continue
          const controller = new AbortController()
          this.checking.set(item, controller)
          const start = performance.now()
          let result: CheckResult = 'launch error'
          try {
            result = await runNeedCheck(master.id, check, controller.signal, Math.min(5_000, remaining))
          } catch {
            // A synchronous spawn failure counts like the child's error event.
          } finally {
            this.checking.delete(item)
            const command = JSON.stringify(Array.from(check.command).slice(0, 80).join('').replace(/[\u0085\u2028\u2029]/g, ' '))
            const outcome = typeof result === 'number' ? `exit ${result}` : result
            console.log(`[need-check] thread=${master.id} item=${item.id} command=${command} ${outcome} ${Math.round(performance.now() - start)}ms`)
          }
          if (this.disposed || controller.signal.aborted || !row.needs.includes(item)) continue
          if (this.pruneNeeds(row, this.owner(row.masterId))) this.save(row)
          if (!row.needs.includes(item) || item.check !== check) continue
          if (result === 'timeout' || result === 'launch error') {
            check.errors = (check.errors ?? 0) + 1
            if (check.errors >= 3) {
              delete item.check
              const why = result === 'timeout' ? 'timed out' : 'could not start'
              const line = `Needs you still open: "${item.title}". Its check ${why} and stopped after three errors. Check it yourself.`
              row.needNews = [...(row.needNews ?? []), { id: item.id, line }].slice(-NEEDS_YOU_OPEN_MAX)
            }
            this.save(row)
            continue
          }
          if (result !== 0) continue
          this.dropNeed(row, item)
          const line = `Needs you cleared after its check passed: ${item.title}`
          row.needNews = [...(row.needNews ?? []), { id: item.id, line }].slice(-NEEDS_YOU_OPEN_MAX)
          this.save(row)
          this.deps.registry.append(master.id, { type: 'notice', kind: 'batch', message: line })
        }
      }
    } finally {
      this.checkingNeeds = false
    }
  }

  /** Add the current list to every real wake. Only a successful send
   * acknowledges results. A check that finishes during that send stays. */
  needNews(id: string, news: { text: string; heard(): void } | null = null): typeof news {
    const row = this.rows.get(id)
    if (!row || (!row.needs.length && !row.needNews?.length)) return news
    const master = this.owner(id)
    if (!master?.isMaster || master.archived || master.parentId) return news
    const now = this.now()
    const items = this.openNeeds(row, now).map(n => `${n.id} "${n.title}" (${Math.max(0, Math.floor((now - n.at) / 60_000))}m)`)
    const results = row.needNews ?? []
    const reminder = items.length ? `Needs you: check each and clear with needs_you as soon as met or irrelevant: ${items.join(', ')}` : ''
    if (!results.length && !reminder) return news
    return {
      text: [news?.text, ...results.map(r => r.line), reminder].filter(Boolean).join('\n'),
      heard: () => {
        news?.heard()
        if (!results.length || this.disposed) return
        row.needNews = row.needNews?.filter(r => !results.includes(r))
        this.save(row)
      }
    }
  }

  /** `needs_you`: raise a thing only he can do (five open at most), clear one, or list them. Never throws. */
  needsYouTool(master: SessionMeta, args: { title?: string; detail?: string; expiresInMinutes?: number; check?: string; clear?: string } = {}): string {
    const live = this.owner(master.id)
    if (!live?.isMaster || live.parentId || live.archived) return `refused: ${NEEDS_YOU_TOOL_NAME} is for a master thread; this thread is not pinned as one`
    const row = this.row(master.id)
    const now = this.now()
    if (this.pruneNeeds(row, live)) this.save(row)
    const open = this.openNeeds(row, now)
    if (args.clear) {
      if (args.clear === PLAN_NEED_ID) return 'refused: that item is the host\'s, for your run plan: it ends when no thread of the plan is held (fix or drop the thread with plan_threads)'
      if (!open.some((n) => n.id === args.clear)) return `no open item ${args.clear}`
      this.dropNeed(row, row.needs.find(n => n.id === args.clear)!)
      this.save(row)
      return `cleared ${args.clear}`
    }
    const title = args.title?.replace(/\s+/g, ' ').trim()
    if (!title) return open.length ? open.map((n) => `${n.id}: ${n.title}`).join('\n') : 'nothing open'
    const detail = args.detail?.replace(/\s+/g, ' ').trim()
    if (title.length > NEEDS_TITLE_MAX) return `refused: the title is ${title.length} characters; at most ${NEEDS_TITLE_MAX}, starting with what he must do`
    if (detail && detail.length > NEEDS_DETAIL_MAX) return `refused: the detail is ${detail.length} characters; at most ${NEEDS_DETAIL_MAX}`
    if (open.filter((n) => n.id !== PLAN_NEED_ID).length >= NEEDS_YOU_OPEN_MAX) return `refused: ${NEEDS_YOU_OPEN_MAX} items are open; clear one first`
    const id = 'n' + randomUUID()
    const host = this.deps.environmentId
    const hardware = this.deps.hardware
    if (args.check !== undefined && (!host || !hardware || !canCheck(live, host) || !args.check.trim() || args.check.length > 1024 || args.check.includes('\0')))
      return "refused: a check needs a verified machine, a full-access master that no job's thread started and whose sends do not wait for his press, and a command of 1–1024 characters. Raise without a check and review it at each wake."
    const minutes = args.expiresInMinutes
    const item: NeedsYou = {
      id,
      title,
      ...(detail ? { detail } : {}),
      at: now,
      ...(minutes && minutes > 0 ? { expiresAt: now + Math.round(minutes * 60_000) } : {})
    }
    row.needs.push(args.check && host && hardware ? { ...item, check: { host, hardware, cwd: live.cwd, command: args.check } } : item)
    this.save(row)
    this.deps.needsYou?.(master.id, item)
    return `raised ${id}: it shows under Needs you on your board, with a notice to his phone unless he has this thread open. Clear it with ${NEEDS_YOU_TOOL_NAME} {"clear": "${id}"} as soon as met or irrelevant.`
  }

  /**
   * The host's own need for a master's run plan (runPlan/runner.ts): one item, id `PLAN_NEED_ID`, shown under Needs
   * you while a start of the plan is held, and ended when none is. Raised by the host, not by the master's tool: it
   * is not one of the master's five, and the master's tool cannot clear it. He may dismiss it as any item.
   */
  planNeed(masterId: string, need: { title: string; detail?: string } | null): void {
    const master = this.owner(masterId)
    if (!master?.isMaster) return
    const row = this.row(masterId)
    const had = row.needs.find((n) => n.id === PLAN_NEED_ID)
    if (!need) {
      if (!had) return
      this.dropNeed(row, had)
      this.save(row)
      return
    }
    const item: NeedsYou = { id: PLAN_NEED_ID, title: need.title.slice(0, NEEDS_TITLE_MAX), ...(need.detail ? { detail: need.detail.slice(0, NEEDS_DETAIL_MAX) } : {}), at: this.now() }
    if (had && had.title === item.title && had.detail === item.detail) return
    row.needs = [...row.needs.filter((n) => n.id !== PLAN_NEED_ID), item]
    this.save(row)
    // One notice when it first shows; a count that moves redraws the row and rings nothing.
    if (!had) this.deps.needsYou?.(masterId, item)
  }

  /** `batch.clearNeed`: he clears an item himself (the board's Dismiss). An id that is not open changes nothing. */
  clearNeed(masterId: string, id: string): BatchState {
    const row = this.row(masterId)
    const open = this.openNeeds(row)
    if (open.some((n) => n.id === id)) {
      this.dropNeed(row, row.needs.find(n => n.id === id)!)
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
  rulesTool(master: SessionMeta, args: Omit<Partial<BatchRules>, 'startAgainAfter'> & { standing?: StandingPatch; startAgainAfter?: number | null } = {}): string {
    const refused = this.refusal(master, BATCH_RULES_TOOL_NAME)
    if (refused) return refused
    const { standing = {}, ...patch } = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== null)) as Partial<BatchRules> & { standing?: StandingPatch }
    // null turns the start-again rule off: the one field whose null is a value.
    if (args.startAgainAfter === null) patch.startAgainAfter = undefined
    const registry = this.deps.registry
    const standingNow = (): string => {
      const rules = registry.masterRules?.effectiveOf(master.id)
      return rules ? `${standingLine(rules)}${rules.lines.length ? ` (${rules.lines.map((l) => `"${l}"`).join('; ')})` : ''}` : ''
    }
    if (Object.keys(patch).length === 0 && !hasStandingPatch(standing)) {
      const rules = this.rules(master.id)
      const kept = standingNow()
      return `Rules: ${rulesLine(rules)}${rules.summary ? ` — "${rules.summary}"` : ''}.${this.shipWords(master)}${kept ? ` Standing rules: ${kept}.` : ''}`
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
      // Threads: the master's own landing is in `landed`, and is no thread of the batch.
      const n = state.pending.length + state.landed.filter((id) => id !== master.id).length
      const onlyStartAgain = 'startAgainAfter' in patch && Object.keys(patch).every((k) => k === 'startAgainAfter')
      if (!onlyStartAgain) said.push(`Rules set: ${rulesLine(state.rules)}${state.rules.summary ? ` — "${state.rules.summary}"` : ''}. The app runs the steps when every thread of the batch is done${n ? ` (${n} now)` : ''}.`)
      if ('startAgainAfter' in patch)
        said.push(state.rules.startAgainAfter ? `A thread whose computer stays offline ${state.rules.startAgainAfter} min is started again elsewhere by the app, as ${RESTART_ELSEWHERE_TOOL_NAME} does; you are told each time.` : 'Threads are started again elsewhere only by you or him.')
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
  async gate(master: SessionMeta, args: { notes?: string; release?: boolean; project?: string } = {}): Promise<string> {
    if (this.disposed) return `refused: ${CLOSED}`
    // The engine's own check, beside the bridge's: a gate never runs early for a job's master that a thread started.
    const narrow = this.narrow(master, BATCH_GATE_TOOL_NAME)
    if (narrow) return narrow
    const named = args.project?.trim()
    const own = this.ownShip(master)
    const ownNamed = !!named && !!own && [own.id, own.name].some((n) => n.toLowerCase() === named.toLowerCase())
    if (named && !ownNamed) return this.projectGate(master, named, args.release)
    // A project's ship steps are his: batch_gate runs them early for any master, with the release's notes the app's own.
    const refused = ownNamed || own ? (!master.isMaster || master.parentId ? `refused: ${BATCH_GATE_TOOL_NAME} is for a master thread; this thread is not pinned as one` : null) : this.refusal(master, BATCH_GATE_TOOL_NAME)
    if (refused) return refused
    // Nor do a job's master's own words reach the release: it reads mail and files strangers wrote.
    if (own || fencedSession(master)) args = { release: args.release }
    const project = this.homeOf(master)
    if (!project) return sessionScopeOf(master) === 'work' ? `refused: ${NO_ONE_REPO}. Pass \`project\` to gate one of the projects it landed in` : 'refused: this thread has no project'
    const row = this.row(master.id)
    if (this.gating.all) return `refused: ${BOOTING}`
    // Let go here, the batch is looked at again whatever this call answers: an end that was due runs.
    if (this.freeStuck(row)) this.schedule(master.id)
    this.bindShip(row)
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
    this.working.add(master.id)
    // The guard and this call's count of itself go in one stretch (`freeStuck` reads them together).
    const out = (): void => {
      this.working.delete(master.id)
      this.gating.delete(master.id)
    }
    let target: string | null
    try {
      target = project.branch ?? (await this.branchOf(project.cwd))
      const onBranch = await this.branchOf(project.cwd)
      // Closed while the checkout was read: no run starts, and no report is promised.
      if (this.disposed) {
        out()
        return `refused: ${CLOSED}`
      }
      if (!target || onBranch !== target) {
        out()
        this.schedule(master.id)
        return `refused: the project checkout at ${project.cwd} is on ${onBranch ?? 'a detached HEAD'}, not ${target ?? 'the project branch'}`
      }
    } catch (err) {
      out()
      this.schedule(master.id)
      return `refused: ${err instanceof Error ? err.message : String(err)}`
    }
    this.gateCalls.add(master.id)
    row.gateCall = 'started'
    this.save(row)
    // Runs on to its first wait (the queue's place is set by then); its end is a report.
    const { project: _named, ...gateArgs } = args
    void this.gateRun(master, row, gateSpec, releaseSpec, { cwd: project.cwd, branch: target }, gateArgs)
    // The run counts itself from its first line: this call's own count ends here, the guard stays the run's.
    this.working.delete(master.id)
    const release = releaseSpec && args.release !== false ? ', then the release' : ''
    return `Started: ${this.runWords(row, ['gate'])}${release}. You are told how it ends by a <batch-report>; end your turn now, do not wait or poll.`
  }

  /**
   * batch_gate {project}: the gate and release of another project the batch landed in, from its own ship steps, in
   * its own checkout, now. The release's notes are the app's own, never the thread's words.
   */
  private async projectGate(master: SessionMeta, named: string, release: boolean | undefined): Promise<string> {
    if (!master.isMaster || master.parentId) return `refused: ${BATCH_GATE_TOOL_NAME} is for a master thread; this thread is not pinned as one`
    const row = this.row(master.id)
    const projects = this.otherProjects(master, row)
    const found = projects.find((p) => [p.ship.id, p.ship.name].some((n) => n.toLowerCase() === named.toLowerCase()))
    if (!found) {
      const names = projects.map((p) => p.ship.name)
      return `refused: no project "${named}" with ship steps among those this batch landed in${names.length ? ` (${names.join(', ')})` : ''}`
    }
    const { ship, cwd } = found
    const view = (s: BatchStepSpec): BatchStepSpec => ({ ...s, id: shipStepId(ship, s.id), name: `${ship.name} · ${s.name}` })
    const gate = ship.steps.find((s) => s.kind === 'gate')
    if (!gate) return `refused: ${ship.name}'s ship steps name no gate`
    const rel = ship.steps.find((s) => s.kind === 'release')
    if (this.gating.all) return `refused: ${BOOTING}`
    // Let go here, the batch is looked at again whatever this call answers: an end that was due runs.
    if (this.freeStuck(row)) this.schedule(master.id)
    if (this.gating.has(master.id)) return `The batch's own steps are running, nothing new started: ${this.runWords(row)}.`
    // The guard is taken before the checkout is read, as `gate` takes it: a review that comes in that wait (the one
    // just scheduled, a thread's settle) starts no end beside this run.
    this.gating.add(master.id)
    this.working.add(master.id)
    const out = (): void => {
      this.working.delete(master.id)
      this.gating.delete(master.id)
      this.schedule(master.id)
    }
    const branch = found.branch ?? (await this.branchOf(cwd).catch(() => null))
    const on = await this.branchOf(cwd).catch(() => null)
    if (this.disposed) {
      out()
      return `refused: ${CLOSED}`
    }
    if (!branch || on !== branch) {
      out()
      return `refused: ${ship.name}'s checkout at ${cwd} is on ${on ?? 'a detached HEAD'}, not ${branch ?? 'its project branch'}`
    }
    const views = [gate, ...(rel ? [rel] : [])].map(view)
    row.shipSteps = [...(row.shipSteps ?? []).filter((x) => !views.some((v) => v.id === x.id)), ...views.map((v) => emptyStep(v))]
    this.gateCalls.add(master.id)
    row.gateCall = 'started'
    this.save(row)
    void this.gateRun(master, row, views[0], views[1] ?? null, { cwd, branch }, { ...(release === undefined ? {} : { release }), project: true })
    // The run counts itself from its first line: this call's own count ends here, the guard stays the run's.
    this.working.delete(master.id)
    return `Started: ${views[0].name}${views[1] && release !== false ? `, then ${views[1].name}` : ''}, in ${cwd}. You are told how it ends by a <batch-report>; end your turn now, do not wait or poll.`
  }

  /** Where the batch's running steps stand (two while the publish and the deploy run side by side), in words: each
   *  one's name and detail, who it queues behind, and how long it has run or waited. */
  private runWords(row: StoredBatch, kinds?: BatchStepSpec['kind'][]): string {
    const steps = row.steps.filter((s) => s.status === 'running' && s.kind !== 'land' && (!kinds || kinds.includes(s.kind)))
    return steps.map((s) => this.stepWords(row, s)).join('; ') || 'starting'
  }

  private stepWords(row: StoredBatch, step: BatchStep): string {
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
  /** The origin sync, one act: null when done, MasterGone when it did not start (`actStarts`), else why it failed. */
  private async syncOrigin(master: SessionMeta, row: StoredBatch, cwd: string, target: string, auto = false): Promise<string | null | MasterGone> {
    const land = this.landId(row)
    // The project's repo's line: the sync moves the target there, as a landing would.
    const line = await lineOf(cwd)
    const why = await this.queue
      .run(
        `origin ${master.title}`,
        async (): Promise<string | null | MasterGone> => {
          if (this.disposed) return CLOSED
          // The act's start, after its wait for the repo: his master gone, nothing is fetched or moved. A fetch already
          // running ends, and its move stands.
          if (!this.actStarts(row, false) || (auto && this.joinedSince(row))) return new MasterGone()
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
    if (typeof why === 'string' && !this.disposed) {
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
    args: { notes?: string; release?: boolean; project?: true }
  ): Promise<void> {
    let out: { ok: boolean; text: string }
    this.working.add(master.id)
    try {
      out = await this.gateSteps(master, row, gateSpec, releaseSpec, at, args)
    } catch (err) {
      out = { ok: false, text: `the run broke: ${err instanceof Error ? err.message : String(err)}` }
    } finally {
      this.working.delete(master.id)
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
    args: { notes?: string; release?: boolean; project?: true }
  ): Promise<{ ok: boolean; text: string }> {
    // Children still unlanded are left out: the land step says so. Another project's run has no land step of the batch's.
    if (!args.project) {
      const left = this.leftOut(row)
      row.leftOut = left
      const land = this.landId(row)
      this.end(row, land, 'passed', this.landDetail(row, left))
    }
    // A thread on another host landed there and pushed: this checkout takes origin's head first, as the end does,
    // or the gate judges a head without it and the release's push is refused.
    if (!args.project && [...row.landed, ...Object.keys(row.below)].some((id) => isRemoteAgentId(id))) {
      const why = await this.syncOrigin(master, row, at.cwd, at.branch)
      if (this.disposed) return { ok: false, text: CLOSED }
      if (why instanceof MasterGone) return { ok: false, text: `nothing ran: ${NOT_STARTED} before ${at.cwd} took origin's ${at.branch}.` }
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
    args: { notes?: string; release?: boolean; project?: true },
    kept: Kept | null,
    round: number
  ): Promise<{ ok: boolean; text: string } | 'moved'> {
    // A thread on another host that lands while the gate runs pushed to origin, not here: the head the gate judged
    // lacks it, and the release's push would be refused. Seen by its landing's mark, read before and after.
    const farMark = (): string => JSON.stringify(Object.entries(row.landedAt ?? {}).filter(([id]) => isRemoteAgentId(id)))
    const farBefore = farMark()
    const gate = await this.runStep(master, row, gateSpec, { ...at, head: true, ...(kept ? { keep: kept, releases: true } : {}) })
    if (gate.deferred) return { ok: false, text: `nothing ran: ${NOT_STARTED} before the gate started.` }
    // The branch gained a commit while the gate ran, from outside the queue: the gate goes again on it.
    if (gate.advanced && round < MOVED_ROUNDS && !this.disposed) return 'moved'
    if (gate.off) return { ok: false, text: `${gate.ms ? 'no pass' : 'nothing ran'}: ${gate.off}. ${gate.offFix ?? `Put it back on ${at.branch}`}, then call ${BATCH_GATE_TOOL_NAME} again.` }
    const on = gate.head ? ` on ${gate.head.slice(0, 10)}` : ''
    if (!gate.ok) {
      return {
        ok: false,
        text: `FAILED${on} at ${stepOutput(failedAt(gate.log))} in ${fmtMs(gate.ms)}${gate.waited}; nothing was tagged.\n\n${stepOutput(logTail(gate.log, GATE_TEXT_TAIL))}\n\nFix it on a child branch, land it with merge_branch, and call ${BATCH_GATE_TOOL_NAME} again.`
      }
    }
    // A round after the first says why the run took as long as it did.
    const passed = `passed${on} in ${fmtMs(gate.ms)}${gate.waited}${round ? ` (the gate went again ${round === 1 ? 'once' : 'twice'}: ${at.branch} moved after it)` : ''}`
    if (args.release === false || !releaseSpec) {
      if (releaseSpec) this.reset(row, releaseSpec.id)
      this.save(row)
      return { ok: true, text: `${passed}. ${releaseSpec ? 'Release left for later (release: false).' : "The batch's steps name no release."}` }
    }
    if (farMark() !== farBefore) {
      this.reset(row, releaseSpec.id)
      this.save(row)
      return { ok: false, text: `${passed}, but a thread on another host landed while it ran, and this checkout does not have it: nothing was tagged. Call ${BATCH_GATE_TOOL_NAME} again.` }
    }
    const notes = args.notes?.trim() ? boundNotes(args.notes, []) : this.notes(master, row)
    // The release tags the head the gate judged, or nothing: a branch that landed between the two would ride the tag unchecked.
    const release = await this.runStep(master, row, releaseSpec, { ...at, notes, expect: gate.head ?? '', ...(gate.tree ? { greenFrom: gate.tree } : {}), ...(kept ? { follow: kept } : {}) })
    if (release.deferred) return { ok: false, text: `${passed}, but nothing was tagged: ${NOT_STARTED} before the release started, and the release stays owed to the batch's end.` }
    if (release.off) return { ok: false, text: `${passed}, but nothing was tagged: ${release.off}. Put it back on ${at.branch}, then call ${BATCH_GATE_TOOL_NAME} again.` }
    if (release.moved !== undefined) {
      if (round < MOVED_ROUNDS && !this.disposed) return 'moved'
      return {
        ok: false,
        text: `${passed}, but ${at.branch} moved after it ${round ? `${round + 1} times running ` : ''}(${release.moved ? `now ${release.moved.slice(0, 10)}` : 'its head could not be read'}): a commit came in from outside the queue (a push from another host, or one made by hand) that the gate did not judge, so nothing was tagged. Call ${BATCH_GATE_TOOL_NAME} again.`
      }
    }
    if (!release.ok) return { ok: false, text: `${passed}, but the release FAILED: ${stepOutput(lastLine(release.log))}\n\n${stepOutput(logTail(release.log, GATE_TEXT_TAIL))}` }
    const out = releaseOutcome(release.log)
    // Another project's release is its own: the version a publish of the master's project takes stays this one's.
    if (!args.project) {
      row.version = out ? versionOf(out.tag) : null
      if (row.version) this.deps.released?.(row.version, row.landed)
    }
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
      /** a release: the app's own checkout this cycle's gate ran in, at the same commit (its record, its out/) */
      greenFrom?: string
      /** a gate: hold the line when it ends for the release queued with the same `Kept` as `follow` */
      keep?: Kept
      /** a gate a release follows: it runs what that release needs too, the tiers the paths since the last release pull in */
      releases?: boolean
      /** a release with a deploy step after it in the end: no box version asked, and release.ts writes no box line */
      deployNext?: boolean
      follow?: Kept
      /** the automatic end's choice, asked before a pass is written: false sends the step round again (a gate whose
       *  branch gained a commit while it ran, `advanced`), so the pass goes back to pending and owes nothing */
      accept?: (advanced: boolean) => boolean
    }
  ): Promise<{ ok: boolean; log: string; ms: number; waited: string; deferred?: true; head?: string; moved?: string; off?: string; offFix?: string; tree?: string; advanced?: true }> {
    const id = spec.id
    const kind = spec.kind as 'gate' | 'release'
    const started = this.now()
    let wait: GateWait | null = null
    // A closed engine starts no run, and a run that ends after the close writes nothing: no row, no notice, no next
    // step. Its step is still running in the store, which is what the next boot reads.
    const closed: GateRunResult & { waited: string } = { ok: false, log: '', ms: 0, exitCode: null, waited: '' }
    if (this.disposed) return closed
    this.begin(row, id, 'queued')
    // A batch_gate run's mark says which of its steps has begun, in the same write: a restart after it can no longer
    // say that nothing ran (`resumeAfterBoot`).
    if (row.gateCall && this.gateCalls.has(master.id) && (kind === 'gate' || kind === 'release')) row.gateCall = kind
    this.save(row)
    let total = 0
    let done = 0
    let deferred = false
    let head: string | undefined
    let moved: string | undefined
    /** why the checkout was not the branch at the commit the step names, at its turn or (a gate) once it ran */
    let off: string | undefined
    /** what puts `off` right, where it is not the checkout's branch */
    let offFix: string | undefined
    /** the row's own words for a refusal that is not about where the checkout is */
    let offRow: string | undefined
    /** the app's own checkout a gate ran in: the release after it takes its record and its out/ from there */
    let ranIn: string | undefined
    /** a gate whose branch gained a commit while it ran */
    let advanced = false
    // A release names the box's version to release.ts, for its line on the host half; none (`--box-version none`) when
    // the end's own deploy updates the box next.
    const asked = kind === 'release' ? (opts.deployNext ? Promise.resolve(null) : this.boxVersion()) : Promise.resolve(undefined)
    // The project's repo's line: another repo's landings and steps go on beside it.
    const line = await lineOf(opts.cwd)
    if (this.disposed) return closed
    const result = await this.queue.run(
      `${spec.name} ${master.title}`,
      async () => {
        if (this.disposed) return closed
        this.waits.delete(master.id)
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
            offRow = `not run: ${opts.branch}'s head could not be read`
            return closed
          }
          if (now) head = now
        }
        // A gate judges the commit it names and no other files: it runs in the app's own clean checkout of that commit,
        // as a landing's does, never in the shared checkout (an edit nobody committed there, or a switch away and
        // back while it ran, would pass a commit it did not check).
        let tree: string | null = null
        if (kind === 'gate' && this.deps.gateTree) {
          try {
            if (!head) throw new Error(`${opts.branch}'s head could not be read`)
            tree = await this.deps.gateTree(opts.cwd, head)
            ranIn = tree
          } catch (err) {
            off = `no clean checkout of the commit to judge could be made (${err instanceof Error ? err.message : String(err)})`
            offFix = 'Put that right'
            offRow = 'not run: no clean checkout of its commit could be made'
            return closed
          }
          if (this.disposed) return closed
        }
        this.detail(row, id, kind === 'gate' ? 'running' : 'tagging')
        this.save(row)
        // Asked before the turn came (below), so the queue waits on it only if it is still out.
        const boxVersion = await asked
        const since = kind === 'gate' && opts.releases && head ? await this.releaseTagAt(opts.cwd, head).catch(() => null) : null
        if (this.disposed) return closed
        // The act's start, after its last wait (the line, the branch reads, the box's version): his master gone, it does
        // not run and stays owed, on every path (batch_gate's too); on the automatic end, a branch held or landed
        // meanwhile takes its place.
        if (!this.actStarts(row, !!opts.defer)) {
          deferred = true
          return closed
        }
        const ran = await this.runGate({
          cwd: tree ?? opts.cwd,
          step: kind,
          branch: opts.branch,
          notes: opts.notes,
          ...(since ? { since } : {}),
          // release.ts reads the checkout again before and after its own gate, and tags and pushes only that commit's release.
          ...(kind === 'release' && head ? { expect: head } : {}),
          ...(kind === 'release' && opts.greenFrom ? { greenFrom: opts.greenFrom } : {}),
          ...(boxVersion !== undefined ? { boxVersion } : {}),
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
        if (kind === 'gate' && ran.ok && head && tree) {
          const moved = await (this.deps.treeMoved ?? treeMoved)(tree, head).catch((err: unknown) => `it could not be read (${err instanceof Error ? err.message : String(err)})`)
          if (moved) off = `the checkout the gate ran in did not stay ${head.slice(0, 10)} while it ran (${moved})`
          // Its own checkout never moves: the branch itself gaining a commit while it ran (from outside the queue) is
          // what sends the gate round again on the new head (`MOVED_ROUNDS`). Its pass of `head` stands meanwhile.
          const tipNow = await this.revParse(opts.cwd, opts.branch).catch(() => '')
          if (tipNow && tipNow !== head) advanced = true
        } else if (kind === 'gate' && ran.ok && head) {
          const [now, at] = await Promise.all([this.branchOf(opts.cwd).catch(() => null), this.revParse(opts.cwd, 'HEAD').catch(() => '')])
          if (now !== opts.branch || at !== head) off = `the checkout at ${opts.cwd} left ${opts.branch} at ${head.slice(0, 10)} while the gate ran (it is on ${now ?? 'a detached HEAD'}${at ? ` at ${at.slice(0, 10)}` : ''})`
          // Still on the branch, at another commit: the branch moved under the gate, it was not switched away.
          if (now === opts.branch && at && at !== head) advanced = true
        }
        // The branch as the release left it, read before the line moves on: a landing behind it comes after this.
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
      // The branch moved under the gate (it is still on it): the end goes round on it, so this run is no outcome.
      if (advanced && opts.accept && !opts.accept(true)) this.again(row, id, opts.branch)
      else this.end(row, id, 'failed', offRow ?? (result.ms ? 'no pass: the checkout moved while it ran' : 'not run: the checkout is elsewhere'))
      this.save(row)
      return { ...closed, ms: result.ms, log: result.log, off, ...(offFix ? { offFix } : {}), ...(advanced ? { advanced: true as const } : {}) }
    }
    const waited = wait ? ` after ${fmtMs(this.now() - started - result.ms)} in the gate queue behind ${(wait as GateWait).ahead.length}` : ''
    // A release with nothing new since the last tag cut nothing: the step
    // is skipped with release.ts's own words, and no gate row says "passed".
    const unchanged = kind === 'release' && result.ok ? releaseOutcome(result.log) : null
    // The automatic end's release keeps what it made in the same write as its outcome: the version a publish or deploy
    // after it takes, and the commit it pushed, as release.ts names it (a skip too), and nothing else (an older script
    // names none, and neither step guesses one). A batch_gate's release keeps its version itself (gateAndRelease).
    if (kind === 'release' && result.ok && this.ending.has(master.id)) {
      row.version = unchanged ? versionOf(unchanged.tag) : null
      if (row.version) this.deps.released?.(row.version, row.landed)
      const released = releasedCommit(result.log)
      if (released) row.released = released
      else delete row.released
    }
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
    if (result.ok && opts.accept && !opts.accept(advanced)) {
      this.again(row, id, opts.branch)
      this.save(row)
    } else {
      this.end(row, id, result.ok ? 'passed' : 'failed', detail)
      this.save(row)
    }
    return { ...result, waited, ...(head ? { head } : {}), ...(ranIn ? { tree: ranIn } : {}), ...(advanced ? { advanced: true as const } : {}) }
  }

  /** The one door every act passes as it starts, after every wait before it (one act, one check, at its start): the
   *  origin sync, a held merge, gate, release, publish, deploy, one shell command, on every path (the automatic end,
   *  batch_gate, each-landing commands, a far hold). His master gone, it does not start; on the automatic end (`end`),
   *  a branch held meanwhile takes its place (`deferForLanding`). An act that started finishes, and its result stands. */
  private actStarts(row: StoredBatch, end: boolean): boolean {
    return !this.gone(row.masterId) && !(end && (this.deferForLanding(row) || this.joinedSince(row)))
  }

  /** The completion's read of `joinedSince` (`thenPhase`, before each archive and before done): the old cycle stops
   *  with its word owed. A start in placement brings it back by its answer or the host watch; a thread that joined is
   *  the next review's, which arms the new cycle (marked due, so `letGo` schedules it). */
  private joinedNow(row: StoredBatch): boolean {
    if (!this.joinedSince(row)) return false
    const ran = row.ranChildren
    if (ran && this.members(row.masterId).some((m) => !(m.remote && inPlacement(m.remote)) && !ran.includes(m.id))) this.dueUnderGuard.add(row.masterId)
    return true
  }

  /** Work the end's cycle did not begin with: a far start in placement (`inPlacement`), or a thread that joined since
   *  the cycle began (`ranChildren`). Read at every act of the automatic end
   *  with the one check above: the run pauses with its cursor kept; a refusal lets it go on, a real join opens a new
   *  cycle by the rule `review` keeps. */
  private joinedSince(row: StoredBatch): boolean {
    const ran = row.ranChildren
    return this.members(row.masterId).some((m) => (!!m.remote && inPlacement(m.remote)) || (!!ran && !ran.includes(m.id)))
  }

  /** A shell step on the queue: `run` through the login shell in its cwd
   *  (default the project checkout), every line into the log, exit 0
   *  passes; Stop (`stopStep`) kills its process group and fails it as
   *  "stopped". */
  private async runShell(
    master: SessionMeta,
    row: StoredBatch,
    spec: BatchStepSpec,
    projectCwd: string,
    defer = false,
    onStart?: () => void,
    /** another project's ship step (`otherShips`): its project row, its ship and its own id there */
    his?: { ship: ProjectShip; stepId: string; projectId: string; session?: SessionMeta | null }
  ): Promise<boolean | 'deferred'> {
    const id = spec.id
    let run = spec.run ?? ''
    let cwd = spec.cwd?.trim() || projectCwd
    const key = `${master.id}/${id}`
    const started = this.now()
    // As for a gate step (runStep): a closed engine starts no command and writes nothing of one that ends after.
    if (this.disposed) return false
    // A project with ship steps runs his command in his folder, read from the project: never the row's words, and
    // nothing a thread wrote or named (a branch, a title, a file it made) is put into either. Read and checked twice:
    // here, and again in the queue's callback just before the spawn, since a thread that can write the checkout may
    // swap a link in while the step waits its turn (minutes); only the second answer starts anything.
    const shipped = !!his || !!this.ownShip(master)
    const hisNow = (): { run: string; cwd: string } | { refused: string } => {
      const ship = his ? this.shipFor(his.projectId, his.session) : this.ownShip(master)
      const stepId = his ? his.stepId : id
      if (!ship || (his && ship.id !== his.ship.id)) return { refused: 'its project\'s ship steps changed while it waited' }
      const mine = ship.steps.find((s) => s.id === stepId && s.kind === 'shell')
      if (!mine?.run?.trim()) return { refused: `it is not one of ${ship.name}'s ship steps` }
      const folder = shipFolder(projectCwd, mine.cwd)
      return 'refused' in folder ? folder : { run: mine.run, cwd: folder.cwd }
    }
    const refuse = (why: string): false => {
      if (this.step(row, id).status !== 'running') this.begin(row, id, '')
      this.logLine(row, id, `✗ ${spec.name} did not start: ${why}`)
      this.end(row, id, 'failed', `did not start: ${why}`)
      this.save(row)
      return false
    }
    if (shipped) {
      const first = hisNow()
      if ('refused' in first) return refuse(first.refused)
      run = first.run
      cwd = first.cwd
    }
    if (!cwd) return refuse(NO_ONE_REPO)
    /** why the check at the spawn refused, when it did */
    let refusedAtStart: string | null = null
    this.begin(row, id, 'queued')
    this.save(row)
    let deferred = false
    // A shell step waits in the line of the repo it runs in (its own cwd's, else the project's): a command in a
    // sibling checkout of another repo waits behind that repo's landings and release, and none of the project's.
    const line = await lineOf(cwd)
    if (this.disposed) return false
    const result = await this.queue.run(
      `${spec.name} ${master.title}`,
      async () => {
        if (this.disposed) return { code: null, signal: null, stopped: false }
        // The live check at the dispatch, for every automatic command: his master gone while it waited, it does not
        // start. As for a gate step: a branch held while it waited its turn takes its place (the batch's end only).
        if (!this.actStarts(row, defer)) {
          deferred = true
          return { code: null, signal: null, stopped: false }
        }
        if (shipped) {
          const now = hisNow()
          if ('refused' in now) {
            refusedAtStart = now.refused
            return { code: null, signal: null, stopped: false }
          }
          run = now.run
          cwd = now.cwd
        }
        this.detail(row, id, 'running')
        // His command's words stay his: a project's step logs its name, never the line, since the log's tail reaches the master.
        this.logLine(row, id, shipped ? `$ ${spec.name} (his command, in ${cwd})` : `$ ${run}`)
        onStart?.()
        this.save(row)
        const child = this.shell(run, cwd, (line) => this.logLine(row, id, line))
        const handle = { stop: child.stop, stopped: false }
        this.shells.set(key, handle)
        try {
          return { ...(await child.done), stopped: handle.stopped }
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
    if (refusedAtStart) return refuse(refusedAtStart)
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

  /** The version the box runs, read live (`deploy.status({ live })`: never a status kept from before a link dropped),
   *  for the release's line on its host half; undefined with no deploy trigger here, null when the box gave no answer
   *  within five seconds (release.ts then says nothing of it). */
  private async boxVersion(): Promise<string | null | undefined> {
    const deploy = this.deps.deploy
    if (!deploy) return undefined
    let stop = (): void => {}
    const late = new Promise<undefined>((resolve) => {
      const timer = setTimeout(resolve, BOX_VERSION_WAIT_MS)
      stop = () => clearTimeout(timer)
    })
    try {
      return (await Promise.race([Promise.resolve().then(() => deploy.status({ live: true })).then((s) => s.version || undefined), late])) ?? null
    } catch {
      return null
    } finally {
      stop()
    }
  }

  /** The box's deploy status read now, or null when it does not answer (out of reach, an older box). */
  private async liveDeployStatus(): Promise<DeployStatus | null> {
    const deploy = this.deps.deploy
    if (!deploy) return null
    try {
      return await Promise.race([Promise.resolve().then(() => deploy.status({ live: true })), new Promise<null>((r) => setTimeout(() => r(null), 10_000).unref?.())])
    } catch {
      return null
    }
  }

  /** Wait for the deploy running on the box to end, up to DEPLOY_WAIT_MS: true once it has. */
  private async deployEnds(): Promise<boolean> {
    const until = this.now() + DEPLOY_WAIT_MS
    while (!this.disposed && this.now() < until) {
      await new Promise((r) => setTimeout(r, this.deployPollMs).unref?.())
      const live = await this.liveDeployStatus()
      if (live && live.phase !== 'pending' && live.phase !== 'running') return true
    }
    return false
  }
  /** How often a waiting deploy step reads the box (tests shorten it). */
  deployPollMs = 10_000

  /** The `deploy_watch` tool: where the box's deploy stands now and, while
   *  one is pending or running, a <batch-report> to this master when it
   *  ends, so a master never polls host.deployStatus. The watch is kept on
   *  the row: the deploy restarts the box's service, and `resumeAfterBoot`
   *  follows it on. A second call answers the same state. Never throws. */
  async deployWatchTool(master: SessionMeta): Promise<string> {
    if (this.disposed) return `refused: ${CLOSED}`
    if (!master.isMaster || master.parentId) return `refused: ${DEPLOY_WATCH_TOOL_NAME} is for a master thread; this thread is not pinned as one`
    const narrow = this.narrow(master, DEPLOY_WATCH_TOOL_NAME)
    if (narrow) return narrow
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
      this.watchedHere.set(master.id, this.deps.deploy?.seam?.() ?? 0)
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
  /** the masters whose deploy_watch began in this process: an older box's status (no id) can be theirs only here */
  private readonly watchedHere = new Map<string, number>()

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
        // A host that names no deploy: its status is the watched one only while this process has followed it since the
        // watch began, and only when the box named none then either.
        const same = sameDeploy(watch.id, status, !watch.id && this.watchedHere.get(row.masterId) === (this.deps.deploy?.seam?.() ?? 0))
        // Its deploy still runs (or may): this master waits on.
        if (same !== false && status.phase !== 'done' && status.phase !== 'idle') continue
        const master = this.deps.registry.get(row.masterId)
        if (master && !master.archived) {
          const ref = (same ? status.target : null) ?? watch.target ?? 'the box'
          // Given once: a hard stop after the report and before the watch is cleared gives it again at boot, and the
          // registry keeps one parked settle of the batch.
          const as = `deploy-watch:${watch.at}`
          if (same === null)
            this.tell(
              master,
              'failed',
              `The box deploy of ${watch.target ?? 'the box'} cannot be followed: the box (an older Docket) shows a deploy ${status.phase === 'done' ? 'ended' : status.phase} without saying which, and this host did not follow yours all the way, so how yours ended is not known here. host.deployStatus says where the box stands.`,
              false,
              as
            )
          else if (!same)
            this.tell(
              master,
              'failed',
              `The box deploy of ${watch.target ?? 'the box'} cannot be followed: the box reports another deploy since (${status.target ?? 'none'}, ${status.phase === 'done' ? 'ended' : status.phase}), so how yours ended is not known here. host.deployStatus says where the box stands.`,
              false,
              as
            )
          else if (status.exit === 0) this.tell(master, 'done', `The box deploy of ${ref} passed${took}.`, false, as)
          else this.tell(master, 'failed', `The box deploy of ${ref} FAILED${status.exit === null ? ': it did not run' : ` (exit ${status.exit})`}${took}${last ? `: ${last}` : ''}.`, false, as)
        }
        // Cleared once the report is parked (deliverAgentReport writes it before it returns), in the same synchronous
        // stretch: a restart lands before both, and the next boot follows the deploy again, or after both.
        row.deployWatch = null
        this.watchedHere.delete(row.masterId)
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
      void this.checkNeeds().catch(err => console.warn('[batch] need check failed', err))
      this.checkStalls()
      this.checkHosts()
      void this.deps.remote?.retry?.()
      void this.deps.registry.masterArchive?.retryMembers()
      this.checkStartAgain()
      // The mover's pass (loadMover.ts): threads at rest on a computer that is still tight go where there is room.
      void loadMoverNow()?.tick()
    }, everyMs)
    this.stallTimer.unref?.()
  }

  /** The start-again rule, each minute (startAgain.ts): a master whose rule is on has its threads on a computer offline
   *  past those minutes started again elsewhere. Off by default; one pass a master at a time. */
  checkStartAgain(): void {
    const engine = startAgainNow()
    if (!engine) return
    for (const row of this.rows.values()) {
      const minutes = row.rules.startAgainAfter
      const master = minutes ? this.deps.registry.get(row.masterId) : null
      if (!minutes || !master || master.archived || !master.isMaster || this.startingAgain.has(master.id)) continue
      this.startingAgain.add(master.id)
      void engine.tick(master, minutes).finally(() => this.startingAgain.delete(master.id))
    }
  }
  private readonly startingAgain = new Set<string>()

  /** Whether the batch counts a thread landed, or holds its landing: nothing of it is started again. */
  settledMember(masterId: string, id: string): boolean {
    const row = this.rows.get(masterId) ?? parseRow(this.deps.store.getSetting(`${ROW_PREFIX}${masterId}`))
    return !!row && (row.landed.includes(id) || !!row.holds[id])
  }

  /** The `restart_elsewhere` tool: a far thread of the batch started again on another computer (startAgain.ts). */
  async restartElsewhereTool(master: SessionMeta, args: { threadId: string; environmentId?: string }): Promise<string> {
    const refused = this.refusal(master, RESTART_ELSEWHERE_TOOL_NAME)
    if (refused) return refused
    if (isReviewSeat(args.threadId)) return REVIEW_SEAT_REFUSAL
    const engine = startAgainNow()
    if (!engine) return 'refused: starting threads again is not available here'
    const answer = await engine.restart(master, args.threadId.trim(), args.environmentId?.trim() || 'any')
    this.schedule(master.id)
    return answer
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
      // With the last word owed, the steps have run: said so, as every word of that phase does.
      const owed = row.phase?.at === 'owed' ? `The batch's steps have run${this.ranWords(row)}; its last word waits, and no` : 'No'
      this.tell(master, 'blocked', `${owed} batch thread has moved for ${minutes(newest)}: ${lines.join(', ')}.`, true)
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
        if (isPrototype(m)) return this.archivable(m) ? 'done' : m.local?.failure ? `failed: ${m.local.failure.summary}` : this.memberDone(m) ? 'showing looks (waiting on his pick)' : 'working'
        return this.memberDone(m) ? 'done' : 'idle (no turn completed)'
    }
  }

  private disposed = false
  /** aborted at dispose: a held branch's landing in flight stops before its next step (mergeReview.ts `landHeld`) */
  private readonly closing = new AbortController()

  dispose(): void {
    this.disposed = true
    if (this.bootTimer) clearTimeout(this.bootTimer)
    this.bootTimer = null
    this.closing.abort()
    for (const controller of this.checking.values()) controller.abort()
    this.detach?.()
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.pushTimer = null
    if (this.stallTimer) clearInterval(this.stallTimer)
    this.stallTimer = null
    for (const off of this.following.values()) off()
    this.following.clear()
    this.deployWatcher?.off()
    this.deployWatcher = null
    for (const build of this.winBuilds) build.stop()
    this.winBuilds.clear()
    this.winAhead.clear()
    this.relays.clear()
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
      blockedAt: v.blockedAt,
      finishedAt: v.finishedAt ?? null,
      ...(typeof v.doneAt === 'number' ? { doneAt: v.doneAt } : {}),
      armed: v.armed ?? true,
      ranChildren: Array.isArray(v.ranChildren) ? v.ranChildren : null,
      branches: v.branches ?? {},
      subjects: v.subjects ?? {},
      holds: v.holds ?? {},
      version: v.version ?? null,
      deployRef: v.deployRef ?? null,
      ...(typeof v.deployId === 'string' ? { deployId: v.deployId } : {}),
      ...(typeof v.deployCommit === 'string' ? { deployCommit: v.deployCommit } : {}),
      ...(typeof v.released === 'string' ? { released: v.released } : {}),
      // What a publish left when the host went down: the Mac it waited for, when a Mac was asked, its Windows files owed
      // and whose they are.
      ...(typeof v.publishWait?.version === 'string' ? { publishWait: v.publishWait } : {}),
      ...(typeof v.publishAsked === 'number' ? { publishAsked: v.publishAsked } : {}),
      ...(typeof v.winOwed?.version === 'string' ? { winOwed: v.winOwed } : {}),
      ...(typeof v.winHere === 'string' ? { winHere: v.winHere } : {}),
      ...(typeof v.deployUnbound === 'string' ? { deployUnbound: v.deployUnbound } : {}),
      ...(v.helpersTold === true ? { helpersTold: true as const } : {}),
      deployWatch: v.deployWatch ?? null,
      // A row from before a thread could land in several names one project a thread.
      ...(v.landedIn && typeof v.landedIn === 'object' ? { landedIn: Object.fromEntries(Object.entries(v.landedIn).map(([id, in_]) => [id, Array.isArray(in_) ? in_ : [String(in_)]])) } : {}),
      ...(Array.isArray(v.priorSteps) ? { priorSteps: v.priorSteps } : {}),
      ...(typeof v.shipOf === 'string' ? { shipOf: v.shipOf } : {}),
      ...(Array.isArray(v.shipSteps) ? { shipSteps: v.shipSteps.filter((x) => typeof x?.id === 'string' && x.id.startsWith(SHIP_STEP)) } : {}),
      leftOut: v.leftOut ?? 0,
      stallToldAt: typeof v.stallToldAt === 'number' ? v.stallToldAt : null,
      needNews: Array.isArray(v.needNews) ? v.needNews : undefined,
      needs: Array.isArray(v.needs) ? v.needs : [],
      stated: v.stated ?? true,
      below: v.below ?? {},
      ...(v.landedAt && typeof v.landedAt === 'object' ? { landedAt: v.landedAt } : {}),
      ...(v.jobRules === true ? { jobRules: true as const } : {}),
      ...(v.landedLate === true ? { landedLate: true as const } : {}),
      ...(v.gateCall === true || v.gateCall === 'started' || v.gateCall === 'gate' || v.gateCall === 'release' ? { gateCall: v.gateCall } : {}),
      ...(phaseOf(v) ? { phase: phaseOf(v)! } : {}),
      ...(Array.isArray(v.farCommits) ? { farCommits: v.farCommits } : {}),
      ...(v.farLandedAt && typeof v.farLandedAt === 'object' ? { farLandedAt: v.farLandedAt } : {}),
      ...(Array.isArray(v.landingDebts) && v.landingDebts.length
        ? { landingDebts: v.landingDebts }
        : (() => {
            // A row saved before each landing kept its own debt (round 29): its one list is one landing's.
            const old = (v as { landingOwed?: unknown }).landingOwed
            return Array.isArray(old) && old.length ? { landingDebts: [{ id: 'owed', commands: old.filter((x): x is string => typeof x === 'string') }] } : {}
          })())
    }
  } catch {
    return null
  }
}

/** The commit box-update says it built for a ref ("SOURCE: clone of master at <sha>"), else null. */
export function builtCommit(log: readonly string[], ref: string): string | null {
  for (const line of log) {
    const m = /SOURCE: clone of (\S+) at ([0-9a-f]{40})/.exec(line)
    if (m && m[1] === ref) return m[2]
  }
  return null
}

/** The longest boot holds every batch for the boot resume to end (`holdForBoot`): it takes seconds, a minute or two with many threads cut mid-turn. */
export const BOOT_HOLD_MS = 10 * 60_000
/** How long a deploy step waits for another master's deploy to end before asking for its own. */
export const DEPLOY_WAIT_MS = 30 * 60_000

/** What the box already runs of a deploy asked for, in words, or null: a tag of its own version, or (a branch bound to
 *  a commit) the commit its last deploy built and passed with. */
export function boxRuns(ref: string, commit: string | null, status: Pick<DeployStatus, 'version' | 'phase' | 'exit' | 'built'>): string | null {
  if (/^v\d+\.\d+\.\d+$/.test(ref)) return status.version && `v${status.version}` === ref ? ref : null
  if (commit && status.phase === 'done' && status.exit === 0 && status.built === commit) return `${ref} at ${commit.slice(0, 10)}`
  return null
}

/** Whether a running deploy is of the ref asked for (whose commit the trigger compares when it joins). */
const sameTarget = (ref: string, status: Pick<DeployStatus, 'target'>): boolean => status.target === ref

/** Whether a deploy status speaks of the deploy a follower waits on: by its id when both name one. Where either names
 *  none (a host older than ids, or a row or watch from before them), the status is taken at its word only while one
 *  follower has watched one run with no gap (`live`: no restart, the box's link never came back meanwhile); otherwise
 *  null, not known. */
function sameDeploy(want: string | null | undefined, status: Pick<HostJobStatus, 'id'>, live: boolean): boolean | null {
  // A follower with no id of its own (a row or a watch from before ids) cannot tell one named deploy from another.
  if (status.id !== undefined) return want ? status.id === want : live ? true : null
  // A host older than ids: its status is ours while this process has followed ours since it asked; after a restart
  // (or a watch restored from the store) it may be any deploy, so it is not known (null), never taken as ours.
  return live ? true : null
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
/** The commit release.ts says it pushed ("pushed master at <sha> and release-N to origin"), else null. */
/** Why a publish or a branch deploy did not run when the release named no commit it pushed. */
const NO_RELEASED_COMMIT = `the release did not name the commit it pushed (the release script on this checkout is older than the batch), so there is no commit to ship; bring scripts/release.ts up to date, then set the rules again with ${BATCH_RULES_TOOL_NAME}`

/** The end's saved phase from a stored row: `phase`, or master's mark from before it (`afterDeploy`, the deploy's id). */
function phaseOf(v: unknown): EndPhase | null {
  const r = v as { phase?: { at?: unknown; deploy?: unknown }; afterDeploy?: unknown }
  if (r.phase?.at === 'owed') {
    const p = r.phase as { line?: unknown; ran?: unknown }
    return { at: 'owed', ...(typeof p.line === 'string' ? { line: p.line } : {}), ...(typeof p.ran === 'string' ? { ran: p.ran } : {}) }
  }
  if (r.phase?.at === 'after-deploy' && typeof r.phase.deploy === 'string') return { at: 'after-deploy', deploy: r.phase.deploy }
  if (r.phase?.at === 'steps') {
    const p = r.phase as { run?: unknown; next?: unknown; nothing?: unknown; said?: unknown; resumeTo?: unknown; gated?: unknown; pair?: unknown }
    const said = p.said && typeof p.said === 'object' && !Array.isArray(p.said) ? Object.fromEntries(Object.entries(p.said).filter(([, v]) => typeof v === 'string')) as Record<string, string> : undefined
    return {
      at: 'steps',
      ...(typeof p.run === 'string' ? { run: p.run } : {}),
      ...(typeof p.next === 'number' ? { next: p.next } : {}),
      ...(p.nothing === true ? { nothing: true as const } : {}),
      ...(said ? { said } : {}),
      ...(typeof p.resumeTo === 'number' ? { resumeTo: p.resumeTo } : {}),
      ...(typeof p.gated === 'boolean' ? { gated: p.gated } : {}),
      ...(p.pair && typeof p.pair === 'object' && Object.values(p.pair).every((v) => v === 'owed' || v === 'passed' || v === 'red') ? { pair: p.pair as Pair } : {})
    }
  }
  if (typeof r.afterDeploy === 'string') return { at: 'after-deploy', deploy: r.afterDeploy }
  return null
}

export function releasedCommit(log: string): string | null {
  return /pushed \S+ at ([0-9a-f]{40}) and release-\d+ to origin/.exec(log)?.[1] ?? null
}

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
  batches: Pick<Batches, 'get' | 'setRules' | 'stopStep' | 'adoptAll' | 'archive' | 'doneNow'> & Partial<Pick<Batches, 'clearNeed'>>,
  registry: Pick<SessionRegistry, 'batchChildren'>,
  board?: { board(masterId: string, state: () => BatchState): Promise<BatchBoard> },
  timeline?: { page(masterId: string, before?: number, limit?: number): Promise<BatchTimeline> } & Partial<{ seenOf(masterId: string): FeedSeen; markSeen(masterId: string, at: number, also?: readonly number[]): FeedSeen; hasPast(masterId: string): boolean }>,
  masters?: () => Promise<MasterBriefs>,
  desktopBoard?: (state: BatchState) => BatchState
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
      const state = () => {
        const value = batches.get(masterId)
        return desktopBoard ? desktopBoard(value) : value
      }
      if (board) {
        const answer = await board.board(masterId, state)
        return { handled: true, result: { ...answer, ...seen() } satisfies BatchBoard }
      }
      return { handled: true, result: { children: batchChildren(registry, masterId), digests: {}, state: state(), ...seen() } satisfies BatchBoard }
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
      // An older client still sends `removeResources`; it is ignored — a batch archive never deletes anything (I R15).
      return { handled: true, result: await batches.archive(req.params.masterId, req.params.which) }
    case 'batch.done':
      // Archive done's eligibility as it stands now: the menu asks at its open, and a hand archive is read at the
      // press, never trusted from the cache (`doneNow`, I R10-S2).
      return { handled: true, result: { done: await batches.doneNow(req.params.masterId) } }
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
