import { nanoid } from 'nanoid'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { landingWords } from '@shared/runWords'
import { modelInfo, resolveModel, stepReasoning } from '@shared/catalog'
import type { SessionMeta } from '@shared/events'
import { GATE_TEXT_TAIL, failedTestsOf, gateLine, logTail, type GateNotice, type GateStep, gateFailureDetail } from '@shared/gate'
import {
  MERGE_BRANCH_TOOL_NAME,
  PROTOTYPE_NO_MERGE,
  REPORT_FINDINGS_TOOL_NAME,
  ReportFindingsSchema,
  reviewLine,
  splitFindings,
  type LandingNotice,
  type ReportFindings,
  type ReviewFinding,
  type ReviewNotice,
  type ReviewSettings
} from '@shared/review'
import {
  MergeRefusal,
  branchOf,
  buildMergeBundle,
  changedPaths,
  defaultBranchOf,
  dropTree,
  atFirstWrite,
  bringAlong,
  fastForwardMerge,
  hasOrigin,
  originHolds,
  rebaseOnto,
  revParse,
  targetMoved,
  treeAt,
  treeMoved,
  treesDirOf,
  tryRebase,
  unpushedOn,
  worktreeOf,
  ShuttingDown,
  type MergeBundle,
  type MergeResult
} from './mergeBranch'
import { callHold, HELD_LONG } from './callHold'
import { LeftQueue, STACK_MAX, gateQueue, lineOf, type GateQueue, type GateWait, type Rider } from './gateQueue'
import { declaresGuards, declaresGuardsAt, runGateStep, type GateRunResult, type RunStep } from './gateRun'
import { landsNothing } from './landsNothing'
import { noBranchWords } from './plainFolder'
import { suppressSettleReports, waitForSettled } from './orchestration'
import { harnessConfigFiles, landsNoHarnessFiles, linkBranch, linkedSectors, MARKED_LANDS_AT_FULL_ACCESS, markedLandsOwnBranch, markedUnpushedWords } from './work/links/rule'
import { linksOf, marked as markedCode, scopeFactsOf, sideOf, workspaceOfSession } from './work/scope'
import { projectThread as repoThread } from '@shared/work/ids'
import { PROJECT_MATERIAL_RULE } from './work/preamble'
import type { SessionRegistry } from './sessions'

/**
 * Review before merge (shared/review.ts). An implementation thread lands
 * its branch through the `merge_branch` app tool; when the project's set
 * says so, this module runs a second model over the branch first.
 *
 * Why a tool and not an intercepted `git merge`: the harnesses run the
 * model's shell themselves (Claude's Bash, Codex's sandbox), so catching a
 * merge there would mean a git shim on every PATH, which still misses
 * `git -C`, aliases, scripts and a push typed by hand, and could hand the
 * model nothing back — a merge held by a review has to be READ by the
 * model as the next thing in its turn. The tool is that read: its result
 * is the verdict, every provider reaches it (claude in-process, codex over
 * the bridge), and the preamble tells a reviewed project's threads to use
 * it and never merge by hand.
 *
 * One call = one run. The reviewer is an ordinary child session (parentId
 * = the implementation thread, agentType reviewer), so it sits in the
 * thread's subagent list and archives with it; it reports once through
 * `report_findings`. The run's state is persisted (`review:run:<id>`) so
 * "Merge anyway" on the card works after a restart.
 *
 * The gate out of the children (shared/gate.ts): after the review and
 * before the fast-forward, the branch is gated on the host's one queue
 * (gateQueue.ts). A batch child (a session with `masterId`) runs typecheck,
 * so a break is named to its thread, and beside it, in the same turn of the
 * queue, the repo's guards where the commit declares them (a `guards`
 * script in its package.json, gateRun.ts `declaresGuards`: here the tests
 * that hold a repo rule, GUARD_TESTS in scripts/gate.ts), so a rule two
 * branches each keep alone and break together is caught on the tree as the
 * landing would leave it, not at the batch's end; that end still runs the
 * whole commit tier once. A thread outside any batch runs the commit tier
 * itself, as its preamble used to tell it to, serialized the same way. A
 * red run holds the merge and lands a `gate` row.
 *
 * What is judged is the commit that lands. The gate step and the rebase
 * run in a checkout the app keeps for itself (one per repo, pointed at the
 * commit under the landing lock), and the reviewer reads a checkout made
 * for its review; none is the thread's own worktree, where a thread a
 * steer freed may be editing (only its installed node_modules are linked
 * from there). The merge names the commit, and LANDED is said only once
 * the target is read to hold it.
 *
 * A landing never holds a turn against a message. One call begins one
 * landing per thread (a `Flight`) and waits on it; a steer into the turn
 * makes the call let go at once with "NOT LANDED YET" and where the landing
 * stands, the landing runs on, and its outcome comes to the thread as a
 * `<merge-report>` (the path agent reports take). A second call joins the
 * landing in flight; it never starts another. The turn that waits ending
 * (Stop, Pause, a lost harness) cancels the landing while it has not begun
 * to merge; from the merge on it finishes. Either way the thread is told.
 */

export interface MergeReviewGit {
  branchOf: typeof branchOf
  defaultBranchOf: typeof defaultBranchOf
  buildMergeBundle: typeof buildMergeBundle
  fastForwardMerge: typeof fastForwardMerge
  worktreeOf: typeof worktreeOf
  hasOrigin(cwd: string): Promise<boolean>
  /** Has the target moved since the branch forked (then the landing rebases first, under the lock)? */
  targetMoved: typeof targetMoved
  /** The rebase a landing runs in the branch's worktree when the target moved. */
  rebaseOnto: typeof rebaseOnto
  /** The rebase a landing would make, tried in a checkout of the app's own with no branch moved: a conflict is found at the call. */
  tryRebase: typeof tryRebase
  /** A branch and its worktree brought to the commit a rebase of it made, once that commit is in the target (a stack's landings). */
  bringAlong: typeof bringAlong
  /** The branch's head now: a landing merges only the head it reviewed and gated. */
  headOf(cwd: string, branch: string): Promise<string>
  /** Does origin's target hold a commit now (one fetch)? A held commit the target here already holds is pushed only when origin lacks it. */
  originHolds: typeof originHolds
  /** The paths a commit changes against the target, as git holds them: what a marked thread's landing is read by. */
  changedPaths: typeof changedPaths
  /** The project branch's commits origin does not have: a marked thread's landing pushes none of his. */
  unpushedOn: typeof unpushedOn
  /** Where the app's own checkouts of this repo live under a root. */
  treesDirOf: typeof treesDirOf
  /** Does the package.json at `ref` declare guards? What a branch whose commit has none is compared with (gateRun.ts). */
  guardsAt: typeof declaresGuardsAt
  /** The app's own checkout of exactly one commit: what the gate runs in and what a reviewer reads. */
  treeAt: typeof treeAt
  /** Why a step that ran in such a checkout did not judge the commit (it moved, a tracked file changed); null when it did. */
  treeMoved: typeof treeMoved
  dropTree: typeof dropTree
}

// A Work row stays a Work row. Only its landing takes the marked repo rules.
const markedLanding = (s: SessionMeta) => !!s.openedRepo || markedCode(s)
const projectLanding = (s: SessionMeta) => !!s.openedRepo || repoThread(s)

// The first checkout on the session is for older readers. Select a copy
// for this call only. Never change which checkout another call sees.
function forLanding(session: SessionMeta, repo?: string): SessionMeta {
  const first = session.openedRepo
  if (repo === undefined && session.scope !== 'work')
    return first ? { ...session, openedRepo: undefined } : session
  const id = repo ?? first?.workspaceId
  if (!id) return session
  const opened = session.openedRepos?.find(r => r.workspaceId === id)
  if (!opened) {
    if (!session.openedRepos && first?.workspaceId === id) return session
    throw new MergeRefusal('Open this workspace repo with repo_open before landing it.')
  }
  if (opened.mode !== 'write' || !opened.branch) throw new MergeRefusal('A read checkout cannot land. Open the repo in write mode first.')
  return { ...session, openedRepo: opened }
}

function assignedBranch(session: SessionMeta) {
  return session.openedRepos?.find(r => r.linkId === session.openedRepo?.linkId)?.branch ?? linkBranch(session.id)
}

// An override or a held landing outlives the call. Recover the exact grant
// from its branch, and never use another repo's permission for this run.
function forRecordedLanding(session: SessionMeta, run: { branch: string; cwd: string; target: string }): SessionMeta {
  const repo = session.openedRepos?.find(r => r.branch === run.branch)
  const selected = forLanding(session, repo?.workspaceId)
  const opened = selected.openedRepo
  if ((opened && (assignedBranch(selected) !== run.branch || opened.base !== run.cwd || opened.target !== run.target)) ||
      (!opened && run.branch.startsWith(linkBranch(session.id) + '-')))
    throw new MergeRefusal('The checkout for this landing changed.')
  return selected
}

// A shared repo can supply instructions to a stricter job than the caller's.
// Read the current link rows again at each check, including a saved landing.
function protectsInstructions(s: SessionMeta, registry: MergeReviewDeps['registry']): boolean {
  if (!markedLanding(s)) return false
  const sector = s.openedRepo?.sector ?? s.linkFrom?.projectSector
  if (!sector || sector === 'purdue') return true
  const facts = scopeFactsOf({
    listWorkspaces: () => registry.listWorkspaces?.() ?? [],
    getProject: id => registry.getProject(id),
    get: id => registry.get(id)
  })
  const code = s.openedRepo ? facts.workspaces().find(w => w.id === s.openedRepo!.workspaceId) : workspaceOfSession(facts, s)
  return !!code && linkedSectors(linksOf(facts), sideOf(facts, code)).includes('purdue')
}

export interface MergeReviewDeps {
  registry: Pick<
    SessionRegistry,
    'create' | 'send' | 'get' | 'eventsRange' | 'subscribe' | 'append' | 'interrupt' | 'getProject' | 'effectiveReview'
    // What a landing that lets go of its call needs: the next steer into
    // the turn, the turn's end, the report's way in, the line for a
    // stopped thread's next turn, and whether a reviewer was stopped.
    | 'nextSteer'
    | 'onMeta'
    | 'deliverAgentReport'
    | 'whisper'
    | 'lastTurnStopped'
  > &
    // The thread's line says where its landing stands (absent in tests that give a bare registry).
    Partial<Pick<SessionRegistry, 'setLanding' | 'checkOpenedRepo' | 'listWorkspaces' | 'repoFolderAt'>>
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
    settingsWithPrefix?(prefix: string): Map<string, string>
  }
  git?: Partial<MergeReviewGit>
  now?: () => number
  /** a stub brief for the proof (TEMP_CODE_REVIEW_STUB_FILE): the reviewer reports this file's findings */
  stubFile?: string | null
  /** the gate step runner (gateRun.ts) and the host's queue; tests pass their own */
  runGate?: typeof runGateStep
  /** Does the checkout of the commit declare guards (a `guards` script)? Default: its package.json (gateRun.ts `declaresGuards`). */
  declaresGuards?: (tree: string) => boolean
  queue?: GateQueue
  /** a merge landed: the batch records it (batch.ts) */
  onLanded?: (landed: Landed) => void
  /** before a batch child's fast-forward: the batch may hold it (all-at-once) and answer the text instead (batch.ts;
   *  for a thread of another host's batch, remote/crossHostThreads.ts asks that host, so it may take a moment or refuse).
   *  `signal` is the landing's cancel: with it aborted, null means nothing is held (that host was not asked, or let
   *  go of the hold), and the landing stops. */
  hold?: (session: SessionMeta, landing: { cwd: string; branch: string; target: string; push: boolean; subjects: string[]; head?: string }, signal?: AbortSignal) => string | null | Promise<string | null>
  /** A marked thread's link, read when it is asked: null while its code workspace is still linked to the job that
   *  started it, else the refusal (remote/crossHostThreads.ts `landingLink`). Absent: no link is read (tests). */
  linked?: (session: SessionMeta) => Promise<string | null>
  /** Whether `hold` would hold this thread's landing now, asked with nothing recorded: a landing its batch may hold
   *  for its end shares no check with others (`landStack`) and lands by itself, as before. Absent: any batch
   *  thread's may be held wherever `hold` is given. */
  mayHold?: (session: SessionMeta) => boolean
  /** Whether `hold` pushes this thread's branch before it asks, whatever `push` says: a thread of another host's batch (remote/crossHostThreads.ts `landingHold`). */
  pushesFirst?: (session: SessionMeta) => boolean
  /** a thread's landing is over, however it ended: `landing(id)` now answers null (the batch looks at the child again).
   *  `refused`: it ended refused, its last word (a red gate, a held review, a refusal), never a call let go by a steer,
   *  a cancel, a Stop or a branch held for the batch's end. The expected times read a refusal from here alone. */
  onFlightEnd?: (session: SessionMeta, end?: { refused: boolean; /** it was refused by a red gate (the tests failed), not a review or anything else */ gate?: boolean; /** when its first call began */ askedAt?: number }) => void
  /** how long after boot the landings a restart cut off are reported (LOST_REPORT_DELAY_MS) */
  lostReportDelayMs?: number
  /** where the app's own checkouts go (the gate's tree per repo, a tree per review): this app's alone, so another
   *  instance on the machine never points or sweeps them. Default ~/.temp-code/gates. */
  treesRoot?: string
}

/** The gate step's verdict, as the landing's text reads it. */
interface GateVerdict {
  ok: boolean
  line: string
  ms: number
  /** a red run's lines for the HELD answer: the end of its log, and of each log where two steps failed */
  quote: string
  /** what ran, or of several what failed, in the landing's words: "typecheck", "gate", "guards", "typecheck and guards" */
  what: string
  /** red on the target as well, run there with the same dependencies: the target's name; the fault is not the branch's */
  notOurs?: string
  /** a sentence the answer adds after the verdict's line (the guards a branch took out) */
  note?: string
  /** the step passed, but its checkout did not stay the commit while it ran (`treeMoved`): no pass, and no row */
  off?: string
  /** a shared check's (`landStack`) green typecheck row's log, the guards line with it: each landing rows its own */
  row?: string
  /** a shared check whose only red is the guards, red on the target too: the runs, so each landing is held in its own words */
  redGuards?: { result: GateRunResult; there: GateRunResult | null }
}

/** What one run under the landing lock came to. */
type Landing =
  | { kind: 'cancelled' }
  | { kind: 'refused'; why: string; gate: GateVerdict | null; rebased: boolean; /** `unpushed`: the commit is in the target here and only the push failed; `unknown`: git failed and the target could not be read */ merge?: 'unpushed' | 'unknown' }
  | { kind: 'gate'; gate: GateVerdict; rebased: boolean }
  | { kind: 'held'; text: string; gate: GateVerdict; rebased: boolean }
  | {
      kind: 'landed'
      result: MergeResult
      gate: GateVerdict
      rebased: boolean
      /** it landed in a stack of waiting landings that shared one check: how many, the commit the target moved to, and
       *  why its own branch could not be brought along to its landed commit, when it could not */
      stack?: { size: number; top: string; left?: string }
    }

/** Where a landing stands, for the call that lets go of it and the call that joins it. */
type Stage =
  | { at: 'start' }
  | { at: 'review'; by: string; since: number; maxMinutes: number }
  | { at: 'queue'; since: number; ahead: string[] }
  | { at: 'gate'; step: GateStep; since: number; /** the repo's guards run beside the typecheck */ guards?: boolean }
  | { at: 'batch' }
  | { at: 'merge' }

/** How a landing ended. `head` is the word its report opens with; null
 *  where the text alone says it (nothing to merge). */
interface Outcome {
  head: 'LANDED' | 'NOT LANDED' | null
  text: string
  /** a person's Stop or Pause ended it: the thread hears at its next turn, never by a wake */
  stopped?: true
  /** it ended with nothing merged and no gate or review row to say so: what its `landing` notice says when no call answered it */
  ended?: Pick<LandingNotice, 'outcome' | 'detail'>
  /** a batch that lands all at once holds the branch for its end: nothing was refused */
  batchHeld?: true
  /** its gate ran red: the one refusal an Update may say the tests failed for */
  redGate?: true
}
/** Whether a landing's outcome is a refusal, its last word: nothing merged, and not because it was stopped, cancelled or held for the batch. */
const refusal = (outcome: Outcome, aborted: boolean): boolean => outcome.head === 'NOT LANDED' && !outcome.stopped && !aborted && outcome.ended?.outcome !== 'cancelled' && !outcome.batchHeld
const landedAs = (text: string): Outcome => ({ head: 'LANDED', text })
const notLanded = (text: string): Outcome => ({ head: 'NOT LANDED', text })
/** One sentence of a longer answer, for a row. */
const firstSentence = (text: string): string => (/^.*?[.;:](?=\s|$)/.exec(text.trim())?.[0] ?? text.trim()).replace(/[;:]$/, '').slice(0, 200)

/** One landing of one thread, from the call that began it to its outcome. */
interface Flight {
  repo?: string
  /** its own, for the record kept in settings (`Owed.id`) */
  id: string
  sessionId: string
  startedAt: number
  branch: string | null
  target: string | null
  /** settles once `branch` is the landing's own (read from the thread's directory), or the landing is over */
  named: Promise<void>
  stage: Stage
  /** calls waiting on it now; at none, its outcome goes out as a report */
  waiters: number
  /** a call let go and said a report would come (kept in settings until it does) */
  promised: boolean
  /** stop before the merge (land() reads it at each step) */
  cancel: AbortController
  /** who stopped it: the turn that waited ending, the thread's own `cancel` call, or the app closing */
  cancelledBy: 'turn' | 'call' | 'close' | null
  /** the thread heard the outcome at its turn's end (once, however many calls waited) */
  told: boolean
  /** the turn a Stop ended is over (or the grace ran out): set at the Stop, so a later turn is never mistaken for it */
  turnEnded: Promise<void> | null
  outcome: Outcome | null
  done: Promise<Outcome>
  /** the checkout made for this landing's reviewer (a checkout of its repo, the repo's folder of such trees, its own folder): dropped when the landing ends */
  reviewTree: { cwd: string; trees: string; dir: string } | null
  /** the calls that wait on it, told the moment it must wait its turn behind another run: each lets go (`inLine`) */
  onLine: Set<() => void>
  /** a check it shared with other waiting landings failed, or it was checked with them and one fell out: it lands
   *  by itself from here, neither leading a stack nor riding one */
  alone?: true
  /** how many landings shared the check that failed before it was checked alone: its answer says so */
  fellBack?: number
  /** what the call asked: a landing rebuilt after a restart asks it again (`rearm`) */
  push?: boolean
  /** what the landing that waited before the restart owed its thread, when the thread landed again before the boot
   *  ran that one again: settled at this landing's end (`settleSuperseded`) */
  supersedes?: string
}

/** What a landed merge tells the batch. */
export interface Landed {
  session: SessionMeta
  branch: string
  target: string
  sha: string
  /** the branch's commit subjects, newest first (`subjectsOf`) */
  subjects: string[]
  /** when the call that began the landing was made (its flight's start; his merge past a held review: the held run's call): it is that turn's landing, whenever it answers (eta/host.ts `landed`) */
  askedAt?: number
}

export type RunState = 'reviewing' | 'held' | 'passed' | 'done'

/** What survives a restart: enough to merge anyway, and to skip a second
 *  review of a head that already passed. */
export interface ReviewRun {
  runId: string
  sessionId: string
  reviewerId: string | null
  provider: string
  model: string
  branch: string
  target: string
  head: string
  cwd: string
  push: boolean
  blockOn: ReviewSettings['blockOn']
  maxMinutes: number
  startedAt: number
  state: RunState
  blocking: ReviewFinding[]
  minor: ReviewFinding[]
  /** the merge-base the gate's `--since` names; absent on rows from before the gate */
  base?: string
  /** the branch's commit subjects, for the batch's release notes */
  subjects?: string[]
  /** when the call that began this landing was made (its flight's start): the turn the landing belongs to (`Landed.askedAt`) */
  askedAt?: number
}

/** A landing in its repo's line, or holding it: what the landing whose turn comes needs to take it along (`landStack`). */
interface Seat {
  session: SessionMeta
  flight: Flight
  run: ReviewRun
  step: GateStep
  /** where its branch is checked out (`branchTree`) */
  cwd: string
  line: string
  /** the landings it took into its turn (`landStack`): put back in line if the stack throws */
  riders?: Rider[]
}
/** One landing of a stack: the commit the call read, and the commit its rebase onto the one below it made. */
interface Member {
  seat: Seat
  /** null for the landing whose turn it is */
  rider: Rider | null
  from: string
  head: string
  /** the commit it was rebased onto: the target's head for the first, the member below for the rest */
  base: string
}
export { STACK_MAX }

/** The subjects of a bundle's `%h %s%n%b` log. */
export function subjectsOf(commits: string): string[] {
  return commits
    .split('\n')
    .map((l) => /^[0-9a-f]{6,40} (.+)$/.exec(l)?.[1]?.trim() ?? '')
    .filter(Boolean)
}

const RUN_PREFIX = 'review:run:'
/** A report a call promised when it let go of its landing, by thread: what a restart must still answer. */
const PROMISE_PREFIX = 'landing:promised:'
/** What that key holds while a landing whose call let go still runs, and while its outcome is on its way. */
interface Owed {
  /** the landing it is owed for: two landings of one branch never read as one record */
  id: string
  branch: string | null
  target: string | null
  /** the landing has ended and this is its report, written before it is handed over: a restart from there delivers
   *  it, by the landing's id (`landingReport`), so the registry keeps one copy whichever way it got there.
   *  `held`: a Stop's line, for the next turn and never a wake. */
  report?: { text: string; status: 'done' | 'failed'; held?: true }
}
const LOST_REPORT_DELAY_MS = 5000
/** A landing that waits in its repo's line or runs its gate, by thread: nothing is merged yet, so a restart runs it
 *  again (`rearm`), in the place it had (gateQueue.ts `keepIn`). Gone once the merge begins or the landing ends. */
const REARM_PREFIX = 'landing:rearm:'
interface Rearm {
  repo?: string
  id: string
  branch: string
  push?: boolean
  at: 'queue' | 'gate'
}
/** How long the line for a stopped thread waits for its turn to end before it is held anyway. */
const TURN_END_GRACE_MS = 10_000
/** How many reviewers a head gets before a review that gives no report holds the merge. */
const REVIEW_TRIES = 2
/** Claude Code's own findings tool, offered to every Claude thread beside the app's `report_findings`. */
const HARNESS_FINDINGS_TOOL = 'ReportFindings'
const STOPPED = Symbol('stopped')
const NAMED = Symbol('named')
const LINED = Symbol('lined')
/** In its repo's line behind another run: the one wait no call sits through. */
const waitsInLine = (flight: Pick<Flight, 'stage'>): boolean => flight.stage.at === 'queue' && flight.stage.ahead.length > 0
const liveTurn = (status: string | undefined): boolean => status === 'running' || status === 'starting' || status === 'waiting'
const BRIEF_CAP = 6000
/** The rows a reviewer's brief reads from the head of the implementation thread's log. */
const BRIEF_HEAD_ROWS = 500

const defaultGit: MergeReviewGit = {
  branchOf,
  defaultBranchOf,
  buildMergeBundle,
  fastForwardMerge,
  worktreeOf,
  hasOrigin,
  targetMoved,
  rebaseOnto,
  tryRebase,
  bringAlong,
  headOf: revParse,
  originHolds,
  changedPaths,
  unpushedOn,
  treesDirOf,
  guardsAt: declaresGuardsAt,
  treeAt,
  treeMoved,
  dropTree
}

const label = (provider: string, model: string): string => {
  try {
    return modelInfo(provider as never, model)?.label ?? model
  } catch {
    return model
  }
}

export class MergeReviews {
  private readonly git: MergeReviewGit
  private readonly now: () => number
  /** live runs by id, and the reviewer → run index the tool gate reads */
  private readonly runs = new Map<string, ReviewRun>()
  private readonly byReviewer = new Map<string, string>()
  private readonly reports = new Map<string, (r: ReportFindings) => void>()
  /** the landing each thread has in flight: one at a time, a second call joins it */
  private readonly flights = new Map<string, Flight>()
  /** the landings in a repo's line or holding it, by thread: the one whose turn comes takes those behind it along */
  private readonly seats = new Map<string, Seat>()
  /** his Merge anyway presses from their press to their end, by thread: the branch each lands. They have no flight,
   *  and a batch's end waits for them as for one (`landing`). */
  private readonly pressed = new Map<string, string>()
  /** Every reviewer this host started, for the life of the process: its
   *  settle must never wake the implementation thread with a subagent
   *  report (the verdict already came back through merge_branch), even
   *  after its run is forgotten. */
  private readonly reviewerIds = new Set<string>()

  private readonly runGate: typeof runGateStep
  private readonly declaresGuards: (tree: string) => boolean
  private readonly queue: GateQueue
  private readonly treesRoot: string
  /** the last of each repo's tree jobs (`oneAtATime`), by the repo's folder of trees */
  private readonly treeJobs = new Map<string, Promise<unknown>>()
  /** aborted by `dispose`: the app is closing, and nothing of a landing starts or is written after it */
  private readonly closing = new AbortController()
  /** the threads whose landing was waiting in line or at its gate when the host stopped, read at boot (`rearm`) */
  private readonly rearmAtBoot = new Set<string>()
  private lostTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: MergeReviewDeps) {
    this.git = { ...defaultGit, ...(deps.git ?? {}) }
    this.now = deps.now ?? Date.now
    this.runGate = deps.runGate ?? runGateStep
    this.declaresGuards = deps.declaresGuards ?? declaresGuards
    this.queue = deps.queue ?? gateQueue()
    this.treesRoot = deps.treesRoot ?? join(homedir(), '.temp-code', 'gates')
    // No review outlives the process that ran it (restore, below): a root of this app's own holds no review's checkout worth keeping.
    if (deps.treesRoot) sweepReviewTrees(deps.treesRoot)
    this.restore()
    // The landings that had merged nothing when the host stopped run again (`rearm`), so they are never reported lost.
    for (const key of this.deps.store.settingsWithPrefix?.(REARM_PREFIX)?.keys() ?? []) this.rearmAtBoot.add(key.slice(REARM_PREFIX.length))
    this.reportLost()
    suppressSettleReports((child) => this.reviewerIds.has(child.id) || this.isReviewTitle(child))
  }

  /**
   * The app is closing (index.ts calls this first in its close, before the batch engine and the registry): every
   * landing that has not begun to merge stops before its next step, a new call is refused, and nothing is written
   * from here on, since the registry and the store close next. A landing already merging runs to its end in git,
   * and its thread is told at the next boot to read git (`reportLost`): its record of a report owed is written now,
   * while the store is open, and never cleared after.
   */
  dispose(): void {
    if (this.closing.signal.aborted) return
    for (const flight of this.flights.values()) {
      if (flight.stage.at === 'merge') this.promise(flight)
      else {
        flight.cancelledBy ??= 'close'
        flight.cancel.abort()
      }
    }
    this.closing.abort()
    if (this.lostTimer) clearTimeout(this.lostTimer)
  }

  /** Nothing is written once the app has begun to close: the registry and the store close behind `dispose`. */
  private get closed(): boolean {
    return this.closing.signal.aborted
  }

  /** A reviewer from before a restart: its run row is gone, its title stays. */
  private isReviewTitle(child: SessionMeta): boolean {
    return child.agentType === 'reviewer' && child.title.startsWith('Review: ') && child.title.includes(' → ')
  }

  // ── persistence ───────────────────────────────────────────────────────

  private rearmable(flight: Flight, at: Rearm['at']): void {
    if (this.closed || !flight.branch) return
    const record: Rearm = { id: flight.id, repo: flight.repo, branch: flight.branch, ...(flight.push !== undefined ? { push: flight.push } : {}), at }
    this.deps.store.setSetting(`${REARM_PREFIX}${flight.sessionId}`, JSON.stringify(record))
  }

  /** Not to be run again after a restart: it merged, or may have, or it ended. A host closing leaves the record. */
  private unrearm(flight: Flight): void {
    if (this.closed) return
    const key = `${REARM_PREFIX}${flight.sessionId}`
    const raw = this.deps.store.getSetting(key)
    if (!raw) return
    try {
      if ((JSON.parse(raw) as Rearm).id !== flight.id) return
    } catch {
      // not ours to keep
    }
    this.deps.store.setSetting(key, null)
  }

  /**
   * After a restart (index.ts, once the boot's resume is done): each landing that was waiting in its repo's line or
   * running its gate when the host stopped runs again, with no call on it, and reports to its thread as a landing
   * whose call let go does. It takes the place it had in its line (gateQueue.ts `keepIn`), and a head its review
   * passed is not reviewed again. A thread archived or gone since drops it; one that already lands again keeps its
   * own landing. Nothing that reached its merge is run again: `reportLost` tells that thread.
   */
  rearm(): number {
    if (this.closed) return 0
    let started = 0
    for (const [key, raw] of this.deps.store.settingsWithPrefix?.(REARM_PREFIX) ?? new Map<string, string>()) {
      const sessionId = key.slice(REARM_PREFIX.length)
      let record: Rearm | null = null
      try {
        record = JSON.parse(raw) as Rearm
      } catch {
        // dropped below
      }
      // A landing begun since boot wrote this record itself: it is live, and its own.
      if (record && this.flights.get(sessionId)?.id === record.id) continue
      const owedKey = `${PROMISE_PREFIX}${sessionId}`
      const session = this.deps.registry.get(sessionId)
      const runs = !!record && !!session && !session.archived && !this.flights.has(sessionId) && typeof record.branch === 'string' && (record.at === 'queue' || record.at === 'gate')
      this.rearmAtBoot.delete(sessionId)
      if (!runs || !record || !session) {
        this.deps.store.setSetting(key, null)
        // Dropped (its thread archived or gone, a record that cannot run): its place will never be claimed. One the
        // thread's new landing took over keeps it: that landing claims it.
        if (!this.flights.has(sessionId)) this.queue.forgetPlace(sessionId)
        // Not run again (the thread lands again, or is gone): what it owed its thread is answered now, as a lost one is.
        const owed = this.deps.store.getSetting(owedKey)
        if (owed) this.answerLost(owedKey, owed)
        continue
      }
      const flight = this.begin(session, { repo: record.repo, branch: record.branch, ...(record.push !== undefined ? { push: record.push } : {}) })
      // The record is the new landing's from now (its id), so a restart before it reaches the line runs it again too,
      // and its end clears it.
      this.deps.store.setSetting(key, JSON.stringify({ ...record, id: flight.id } satisfies Rearm))
      // No call waits on it: its outcome is owed to the thread, across another restart too.
      this.promise(flight)
      started++
    }
    return started
  }


  private restore(): void {
    // Runs that were reviewing when the host died cannot resume (the
    // reviewer's report is gone with its process); held and passed ones
    // carry on: the card's Merge anyway, and the skip of a reviewed head.
    for (const [key, raw] of this.allRuns()) {
      try {
        const run = JSON.parse(raw) as ReviewRun
        if (run.state === 'reviewing') {
          this.deps.store.setSetting(key, null)
          continue
        }
        this.runs.set(run.runId, run)
        if (run.reviewerId) this.byReviewer.set(run.reviewerId, run.runId)
      } catch {
        this.deps.store.setSetting(key, null)
      }
    }
  }

  /** What a restart still owes the threads whose calls let go of a landing
   *  that had not ended (the keys left under PROMISE_PREFIX), a little
   *  after boot: the host cannot know how far such a landing got, and its
   *  report says so. A landing that ended needs none of this: its report
   *  went to the registry, which keeps a parked report on disk until the
   *  send that carries it is out (sessions.ts `saveParked`). */
  private reportLost(): void {
    const lost = [...(this.deps.store.settingsWithPrefix?.(PROMISE_PREFIX) ?? new Map<string, string>())]
    if (!lost.length) return
    const timer = (this.lostTimer = setTimeout(() => {
      if (this.closed) return
      for (const [key, raw] of lost) {
        // A landing begun since boot has written the key anew (a call let go of it): it answers for itself.
        if (this.deps.store.getSetting(key) !== raw) continue
        // A landing that had merged nothing runs again (`rearm`), or one the thread began since took its place
        // (`supersedes`, settled at its end): either answers for it.
        const sessionId = key.slice(PROMISE_PREFIX.length)
        if (this.rearmAtBoot.has(sessionId) || this.flights.get(sessionId)?.supersedes === raw) continue
        this.answerLost(key, raw)
      }
    }, this.deps.lostReportDelayMs ?? LOST_REPORT_DELAY_MS))
    timer.unref?.()
  }

  /** The report owed under `key` (`landing:promised:<thread>`) for a landing a restart cut off: to a thread still
   *  here, unless it is landing that branch again; a thread gone drops it. */
  private answerLost(key: string, raw: string): void {
    const sessionId = key.slice(PROMISE_PREFIX.length)
    const session = this.deps.registry.get(sessionId)
    if (!session || session.archived) {
      this.deps.store.setSetting(key, null)
      return
    }
    let owed: Owed = { id: '', branch: null, target: null }
    try {
      owed = JSON.parse(raw) as Owed
    } catch {
      /* the names are a courtesy */
    }
    // The thread is landing that branch again: the new landing answers for it.
    const since = this.flights.get(sessionId)
    if (since && since.branch === owed.branch && since.target === owed.target) {
      this.deps.store.setSetting(key, null)
      return
    }
    // The key goes only once the registry has the report (it keeps a parked report on disk): one it could not
    // take (it is closing) is still owed at the next boot. A landing that ended left its report on record: that
    // report goes, by the landing's id, so a copy the registry already held before the restart stays one.
    const report = owed.report ?? {
      status: 'failed' as const,
      text: `<merge-report>\nThe app restarted while the landing ${MERGE_BRANCH_TOOL_NAME} began (${this.what(owed)}) was running. The app does not know how far it got: it may have merged, merged and pushed, or neither. Read the project branch and origin (git log, git status -sb in the project checkout) before you say anything landed. If the branch is not in, call ${MERGE_BRANCH_TOOL_NAME} for it again; if it is in but ${owed.target ?? 'the project branch'} is ahead of origin, call ${MERGE_BRANCH_TOOL_NAME} with branch ${owed.target ?? 'set to the project branch'} to push it.\n</merge-report>`
    }
    const kept = this.deps.registry.deliverAgentReport(sessionId, this.landingReport(owed, report), report.held ? { hold: true } : undefined)
    if (kept) this.deps.store.setSetting(key, null)
  }

  /** The app's own checkouts of one repo are made, pointed and dropped one at a time. Reviews start side by side,
   *  outside the landing lock, and two `git worktree add` on one repo race for its locks (orchestration.ts says the
   *  same of its worktrees): a lost race would read as a review that failed to run. */
  /**
   * The app's own clean checkout of `sha` for a batch's gate (batch.ts `gateTree`), made as a landing's is (`treeAt`:
   * that commit's files and nothing else, its modules linked from the project checkout) under the same per-repo
   * lock, in a folder of its own beside the landings'. Its path; throws when none can be made.
   */
  async gateTree(cwd: string, sha: string): Promise<string> {
    const trees = await this.git.treesDirOf(this.treesRoot, cwd)
    const dir = join(trees, 'batch-gate')
    await this.oneAtATime(trees, () => this.git.treeAt(cwd, dir, sha, cwd))
    return dir
  }

  private oneAtATime<T>(trees: string, job: () => Promise<T>): Promise<T> {
    const run = (this.treeJobs.get(trees) ?? Promise.resolve()).then(job)
    const settled = run.then(
      () => undefined,
      () => undefined
    )
    this.treeJobs.set(trees, settled)
    void settled.then(() => {
      if (this.treeJobs.get(trees) === settled) this.treeJobs.delete(trees)
    })
    return run
  }

  private allRuns(): [string, string][] {
    return [...(this.deps.store.settingsWithPrefix?.(RUN_PREFIX) ?? new Map<string, string>())]
  }

  private save(run: ReviewRun): void {
    this.runs.set(run.runId, run)
    if (run.reviewerId) {
      this.byReviewer.set(run.reviewerId, run.runId)
      this.reviewerIds.add(run.reviewerId)
    }
    if (!this.closed) this.deps.store.setSetting(`${RUN_PREFIX}${run.runId}`, JSON.stringify(run))
  }

  private forget(run: ReviewRun): void {
    this.runs.delete(run.runId)
    if (run.reviewerId) this.byReviewer.delete(run.reviewerId)
    if (!this.closed) this.deps.store.setSetting(`${RUN_PREFIX}${run.runId}`, null)
  }

  /** The run a reviewer session reports into, if it is one. */
  runOfReviewer(sessionId: string): ReviewRun | null {
    const id = this.byReviewer.get(sessionId)
    return id ? (this.runs.get(id) ?? null) : null
  }

  isReviewer(sessionId: string): boolean {
    return this.byReviewer.has(sessionId)
  }

  /** The held run a thread can merge past, if any. */
  heldRun(sessionId: string, runId: string): ReviewRun | null {
    const run = this.runs.get(runId) ?? this.loadRun(runId)
    return run && run.sessionId === sessionId && run.state === 'held' ? run : null
  }

  private loadRun(runId: string): ReviewRun | null {
    const raw = this.deps.store.getSetting(`${RUN_PREFIX}${runId}`)
    if (!raw) return null
    try {
      const run = JSON.parse(raw) as ReviewRun
      this.runs.set(run.runId, run)
      return run
    } catch {
      return null
    }
  }

  // ── merge_branch ─────────────────────────────────────────────────────

  /** The tool: resolves the branch and target, reviews when the project
   *  says so, merges, and answers the model. Never throws: every outcome
   *  is text the model reads.
   *
   *  The call waits on the thread's landing and answers its outcome, as it
   *  always did, unless the turn has something else to do: a steer makes
   *  it let go at once (`letGo`: NOT LANDED YET, and where the landing
   *  stands) while the landing runs on to a `<merge-report>`; `signal`
   *  aborting, or the turn ending any other way, cancels the landing
   *  before its merge. A call while a landing is in flight joins it. */
  mergeBranch(session: SessionMeta, args: { repo?: string; branch?: string; push?: boolean; cancel?: boolean }, signal?: AbortSignal): Promise<string> {
    if ((repoThread(session) || args.repo !== undefined) && session.agentType === 'reviewer')
      return Promise.resolve('refused: a project reviewer reports findings and cannot land a branch.')
    if (session.scope === 'work' && (!session.openedRepo || session.agentType === 'reviewer'))
      return Promise.resolve('refused: open a linked repo in this thread with repo_open first.')
    // A prototype shows looks and never lands, nor does a subagent under it, here or spawned here from another host (landsNothing.ts).
    if (landsNothing(session, { get: (id) => this.deps.registry.get(id), getSetting: (key) => this.deps.store.getSetting(key) })) return Promise.resolve(PROTOTYPE_NO_MERGE)
    const flying = this.flights.get(session.id)
    const requestedRepo = args.repo ?? (session.scope === 'work' ? session.openedRepo?.workspaceId : undefined)
    if (flying && (!args.cancel || args.repo !== undefined) && flying.repo !== requestedRepo)
      return Promise.resolve('refused: another repo is landing in this thread. Call merge_branch again after it finishes.')
    if (args.cancel && !flying && this.rearmAtBoot.has(session.id)) return Promise.resolve(this.cancelRearm(session.id))
    if (args.cancel) return this.cancelLanding(flying)
    if (this.closed) return Promise.resolve(`refused: the app is shutting down, so no landing starts now. Call ${MERGE_BRANCH_TOOL_NAME} again once it is back.`)
    if (!flying) return this.attend(session, this.begin(session, args), signal, false)
    const asked = args.branch?.trim() || undefined
    // Another branch than the one landing is refused before it counts as a call on that landing.
    if (asked && flying.branch && asked !== flying.branch) return Promise.resolve(this.otherBranch(flying, asked))
    return this.attend(session, flying, signal, true, asked)
  }

  /** What the landing from before the restart owed, now that the one that took its place has ended: nothing more if
   *  this one landed the same branch, else the lost report (`answerLost`). A key this landing has written since is its
   *  own, and left to it. */
  private settleSuperseded(flight: Flight): void {
    const raw = flight.supersedes
    if (!raw || this.closed) return
    const key = `${PROMISE_PREFIX}${flight.sessionId}`
    if (this.deps.store.getSetting(key) !== raw) return
    let owed: Partial<Owed> = {}
    try {
      owed = JSON.parse(raw) as Owed
    } catch {
      // answered as lost below
    }
    if (flight.branch && owed.branch === flight.branch && owed.target === flight.target) this.deps.store.setSetting(key, null)
    else this.answerLost(key, raw)
  }

  /** `cancel: true` before the boot has run again the landing that waited when the host stopped: it never runs. */
  private cancelRearm(sessionId: string): string {
    this.rearmAtBoot.delete(sessionId)
    const raw = this.deps.store.getSetting(`${REARM_PREFIX}${sessionId}`)
    this.deps.store.setSetting(`${REARM_PREFIX}${sessionId}`, null)
    this.deps.store.setSetting(`${PROMISE_PREFIX}${sessionId}`, null)
    // Its place in its repo's line will never be claimed: the runs behind it go now (gateQueue.ts `forgetPlace`).
    this.queue.forgetPlace(sessionId)
    let branch = "this thread's branch"
    try {
      branch = (JSON.parse(raw ?? '{}') as Partial<Rearm>).branch ?? branch
    } catch {
      // the name is a courtesy
    }
    return `Cancelled: the landing of ${branch} that waited in line when the app restarted will not run again. Nothing was merged.`
  }

  /** `cancel: true`: the thread stops its own landing before the merge. A steer frees the call and the landing goes on,
   *  so this is how a thread obeys "don't land that" (a commit on the branch refuses it too, but not a branch that is
   *  the target). The call waits for the landing to stop, which is quick at every stage, and answers its outcome;
   *  once the merge has begun it runs to its end and its report says how. */
  private async cancelLanding(flight: Flight | undefined): Promise<string> {
    if (!flight) return `nothing to cancel: this thread has no landing running. A branch HELD for the batch's end is the batch's to merge.`
    // `stage` turns to merge with no await after the last check of the cancel: before it, the abort below is read.
    if (flight.stage.at === 'merge') return `refused: the landing of ${this.what(flight)} is already merging and pushing, so it cannot be cancelled. The <merge-report> says how it ended.`
    flight.cancelledBy ??= 'call'
    flight.cancel.abort()
    // A call waits on it: its end owes no report, row or line, since this call answers it.
    flight.waiters++
    try {
      return (await flight.done).text
    } finally {
      flight.waiters--
    }
  }

  private otherBranch(flight: Flight, asked: string): string {
    return `refused: this thread's landing of ${this.what(flight)} is still running (${this.where(flight)}), and a thread lands one branch at a time. Nothing was started for ${asked}. Wait for the <merge-report>, then call ${MERGE_BRANCH_TOOL_NAME} for ${asked}.`
  }

  /** The threads with a landing in flight here now (its review, its gate, its merge), for an update's drain
   *  (updateDrain.ts): a restart would cut each. */
  inFlight(): string[] {
    return [...new Set([...this.flights.keys(), ...this.pressed.keys()])]
  }

  /** Where the thread's landing stands, in words; null with none in
   *  flight. A batch reads it: a child whose landing still runs is not done
   *  (batch.ts), however idle its row. So do its host's reads and its at-rest
   *  archive (remote/crossHostThreads.ts). A landing a restart kept counts
   *  from the boot's first read until a flight takes it over (`rearm`, or the
   *  thread landing again) or it is dropped. */
  landing(sessionId: string): string | null {
    const flight = this.flights.get(sessionId)
    if (flight) return this.where(flight)
    const branch = this.pressed.get(sessionId)
    if (branch) return `Merge anyway of ${branch}, waiting its turn or merging`
    const kept = this.rearmAtBoot.has(sessionId) ? this.keptLanding(sessionId) : null
    return kept ? `${kept.branch}, kept across the restart: it runs again once this host's boot brings it back` : null
  }

  /** The landing a restart kept for the thread, when its record is one `rearm` would run again. */
  private keptLanding(sessionId: string): Rearm | null {
    try {
      const record = JSON.parse(this.deps.store.getSetting(`${REARM_PREFIX}${sessionId}`) ?? 'null') as Rearm | null
      return record && typeof record.branch === 'string' && (record.at === 'queue' || record.at === 'gate') ? record : null
    } catch {
      return null
    }
  }

  /** Starts the thread's landing. It runs to its outcome whoever waits:
   *  with no call on it at the end, the outcome goes out as a report. */
  private begin(session: SessionMeta, args: { repo?: string; branch?: string; push?: boolean }): Flight {
    let named!: () => void
    const flight: Flight = {
      repo: args.repo ?? (session.scope === 'work' ? session.openedRepo?.workspaceId : undefined),
      id: nanoid(8),
      sessionId: session.id,
      startedAt: this.now(),
      branch: null,
      target: null,
      named: new Promise<void>((r) => (named = r)),
      stage: { at: 'start' },
      waiters: 0,
      promised: false,
      cancel: new AbortController(),
      cancelledBy: null,
      told: false,
      turnEnded: null,
      outcome: null,
      done: Promise.resolve(notLanded('')),
      reviewTree: null,
      onLine: new Set(),
      ...(args.push !== undefined ? { push: args.push } : {})
    }
    this.flights.set(session.id, flight)
    // The thread lands again before the boot ran its old landing again: this one takes its place, and the old one
    // will not run. What the old one owed is settled when this one ends, once its branch is known.
    if (this.rearmAtBoot.delete(session.id)) {
      if (!this.closed) this.deps.store.setSetting(`${REARM_PREFIX}${session.id}`, null)
      const owed = this.deps.store.getSetting(`${PROMISE_PREFIX}${session.id}`)
      if (owed) flight.supersedes = owed
    }
    flight.done = this.mergeBranchNow(session, args, flight, named)
      .catch((err): Outcome => notLanded(`refused: ${err instanceof Error ? err.message : String(err)}`))
      .then((outcome) => {
        // Runs before any waiting call reads the outcome: a call that reads
        // it answers it, and with none left the thread is told another way.
        flight.outcome = outcome
        this.flights.delete(session.id)
        this.unrearm(flight)
        this.settleSuperseded(flight)
        named()
        // Closed: nothing is written, nobody is told now. A report owed stays on record for the next boot.
        if (this.closed) return outcome
        // Ended before it rejoined its line (refused at its start, held, nothing to merge): a place a restart kept for
        // it will never be claimed, so the runs behind it go now. A place it claimed is gone already.
        this.queue.forgetPlace(session.id)
        this.sayLanding(session.id, null)
        const tree = flight.reviewTree
        if (tree) void this.oneAtATime(tree.trees, () => this.git.dropTree(tree.cwd, tree.dir)).catch(() => {})
        const refused = refusal(outcome, flight.cancel.signal.aborted)
        this.deps.onFlightEnd?.(this.deps.registry.get(session.id) ?? session, { refused, ...(refused && outcome.redGate ? { gate: true } : {}), askedAt: flight.startedAt })
        if (flight.waiters > 0) {
          // A call still waits and answers it; nothing more is owed.
          this.unpromise(flight)
          return outcome
        }
        this.landingRow(flight, outcome)
        // A person's Stop ended it (the waiting turn's, or the reviewer's): no wake.
        if (outcome.stopped || flight.cancel.signal.aborted) this.tellAfterTurn(flight, outcome)
        else this.report(flight, outcome)
        return outcome
      })
    return flight
  }

  /** One call's wait on a landing: its outcome, or the first thing that
   *  takes the turn elsewhere. */
  private async attend(session: SessionMeta, flight: Flight, signal: AbortSignal | undefined, joined: boolean, asked?: string): Promise<string> {
    flight.waiters++
    let here = true
    const leave = (): void => {
      if (!here) return
      here = false
      flight.waiters--
    }
    const steer = this.deps.registry.nextSteer(session.id)
    // agy ends a call at its own limit: this one answers before that (callHold.ts).
    const hold = callHold(session.provider)
    let stopped!: (v: typeof STOPPED) => void
    const stop = new Promise<typeof STOPPED>((r) => (stopped = r))
    // Stop, Pause or a lost harness ended the turn that waits here: no one
    // reads this call's answer. With no other call on it the landing is told
    // in the same breath, so one about to merge reads the cancel before it
    // does; it stops before its merge or finishes one already begun, and
    // the thread hears which at its next turn (the flight's end tells it).
    const onStop = (): void => {
      leave()
      if (flight.waiters === 0) {
        flight.turnEnded ??= this.turnEnd(session.id)
        if (flight.outcome) this.tellAfterTurn(flight, flight.outcome)
        else {
          flight.cancelledBy ??= 'turn'
          flight.cancel.abort()
        }
      }
      stopped(STOPPED)
    }
    const offTurn = this.onTurnOver(session.id, onStop)
    if (signal?.aborted) onStop()
    else signal?.addEventListener('abort', onStop, { once: true })
    // The landing must wait its turn behind another run: no call sits through that. It lets go at once, the landing
    // goes on by itself and reports, and the thread is free meanwhile (`inLine`).
    let offLine = (): void => {}
    const lined = new Promise<typeof LINED>((resolve) => {
      const tell = (): void => resolve(LINED)
      if (waitsInLine(flight)) return tell()
      flight.onLine.add(tell)
      offLine = () => void flight.onLine.delete(tell)
    })
    try {
      const ends = [flight.done.then(() => null), steer.promise.then((heard) => ({ message: heard.text, ask: heard.ask })), stop, lined, hold.promise]
      // A call that names a branch joins only a landing of that branch. One
      // begun with no branch named reads its own first; the call waits for
      // that under the same watch (a steer, the turn's end) as for the rest.
      let first = asked ? await Promise.race([...ends, flight.named.then((): typeof NAMED => NAMED)]) : await Promise.race(ends)
      if (first === NAMED) {
        if (asked && !flight.outcome && asked !== flight.branch) return this.otherBranch(flight, asked)
        first = await Promise.race(ends)
      }
      if (first === STOPPED) {
        // This call is dead. Another that still waits answers the landing; else its end tells the thread.
        return flight.waiters > 0 ? 'aborted' : (await flight.done).text
      }
      // Ended, even in the instant a steer came: the call answers it.
      if (flight.outcome) {
        // Never a landing of its own from here: the turn may be over by now.
        if (asked && asked !== flight.branch) {
          return `refused: the landing this call joined was not of ${asked} and has ended (${flight.outcome.text}) Nothing was started for ${asked}: call ${MERGE_BRANCH_TOOL_NAME} for it again.`
        }
        // A call that joined answers the outcome first, as one that waited from the start does: its opening words are the landing's.
        return joined ? `${flight.outcome.text} ${this.joinedLine(flight)}` : flight.outcome.text
      }
      if (first === LINED) {
        // In line, its branch is read: a call for another branch joins nothing.
        if (asked && asked !== flight.branch) return this.otherBranch(flight, asked)
        this.promise(flight)
        return this.inLine(flight, joined)
      }
      this.promise(flight)
      if (first === HELD_LONG) return this.heldLong(flight, joined)
      return this.letGo(flight, first?.message ?? '', first?.ask)
    } finally {
      leave()
      hold.cancel()
      offLine()
      steer.cancel()
      offTurn()
      signal?.removeEventListener('abort', onStop)
    }
  }

  /** Calls `fn` when the caller's turn ends while its call waits (Stop,
   *  Pause, the harness gone), on any harness: its row leaves the live
   *  statuses. A bridge call carries no abort signal, and this is the end
   *  the app itself sees. Never for a caller that was not in a turn; `fn`
   *  may be called more than once. Answers the way to stop listening. */
  private onTurnOver(sessionId: string, fn: () => void): () => void {
    const registry = this.deps.registry
    if (!liveTurn(registry.get(sessionId)?.status)) return () => {}
    const off = registry.onMeta((m) => {
      // The row as it stands now decides: a push may carry an older copy.
      if (m.id === sessionId && !liveTurn(m.status) && !liveTurn(registry.get(sessionId)?.status)) fn()
    })
    return () => void off()
  }

  /** A call let go: the report it promised is owed even across a restart. */
  private promise(flight: Flight): void {
    if (flight.promised) return
    this.owe(flight)
  }

  /** The record of what this landing still owes its thread (`Owed`), with its report once it has one. */
  private owe(flight: Flight, report?: Owed['report']): void {
    if (this.closed) return
    flight.promised = true
    this.deps.store.setSetting(`${PROMISE_PREFIX}${flight.sessionId}`, JSON.stringify({ id: flight.id, branch: flight.branch, target: flight.target, ...(report ? { report } : {}) } satisfies Owed))
  }

  /** A landing's report as the registry takes it: a settle of the landing's own id, of which the registry keeps the
   *  newest it holds parked, so the same report given again after a restart is not read twice. */
  private landingReport(owed: Pick<Owed, 'id' | 'branch' | 'target'>, report: NonNullable<Owed['report']>): Parameters<MergeReviewDeps['registry']['deliverAgentReport']>[1] {
    return { agentId: `landing:${owed.id}`, title: `Landing ${this.what(owed)}`, status: report.status, quiet: true, settle: true, text: report.text }
  }

  /** Nothing is owed for this landing any more (a call answered it, or a Stop's line took its place). */
  private unpromise(flight: Flight): void {
    if (flight.promised && !this.closed) this.deps.store.setSetting(`${PROMISE_PREFIX}${flight.sessionId}`, null)
  }

  /** The row of a landing that ended with nothing merged and no call left to answer it (`LandingNotice`). A
   *  landing that merged, or that a review or a red gate held, has its review or gate row. */
  private landingRow(flight: Flight, outcome: Outcome): void {
    const ended = outcome.ended ?? (outcome.head === 'NOT LANDED' && outcome.text.startsWith('refused: ') ? { outcome: 'refused' as const, detail: firstSentence(outcome.text.slice('refused: '.length)) } : null)
    if (!ended || !flight.branch || !flight.target) return
    const landing: LandingNotice = { branch: flight.branch, target: flight.target, ...ended }
    this.deps.registry.append(flight.sessionId, { type: 'notice', kind: 'landing', message: landingLine(landing), landing })
  }

  /** "feature into master", once the landing knows them. */
  private what(flight: Pick<Flight, 'branch' | 'target'>): string {
    return `${flight.branch ?? "this thread's branch"}${flight.target ? ` into ${flight.target}` : ''}`
  }

  /** The landing moved to a stage: the thread's line says it ("Landing, behind 2 in the queue", sessions.ts `setLanding`). */
  private stage(flight: Flight, stage: Stage): void {
    const was = flight.stage.at
    flight.stage = stage
    // In line or at its gate nothing is merged: a restart may run it again. Any later stage, and it may not. Written
    // as the stage changes, not as the line moves.
    if (stage.at !== was) {
      if ((stage.at === 'queue' || stage.at === 'gate') && flight.branch) this.rearmable(flight, stage.at)
      else this.unrearm(flight)
    }
    // It must wait its turn: the calls on it let go now (`attend`).
    if (waitsInLine(flight)) {
      const calls = [...flight.onLine]
      flight.onLine.clear()
      for (const tell of calls) tell()
    }
    const since = 'since' in stage ? stage.since : this.now()
    this.sayLanding(flight.sessionId, landingWords({ name: stage.at, ...(stage.at === 'queue' ? { ahead: stage.ahead.length } : {}) }), since)
  }

  /** Tell the thread's line; a fault there is logged and never the landing's (the queue and the end go on). */
  private sayLanding(sessionId: string, line: string | null, since?: number): void {
    if (this.closed) return
    try {
      this.deps.registry.setLanding?.(sessionId, line, since)
    } catch (err) {
      console.error(`[landing] ${sessionId}: could not say the landing's stage`, err)
    }
  }

  /** Where the landing stands, in words. `settled`: where it was when it ended, for a row that stays, so no
   *  running clock ("3m 12s so far" would never move again). */
  private where(flight: Flight, settled = false): string {
    const s = flight.stage
    const so = (since: number): string => (settled ? '' : `, ${fmtMs(this.now() - since)} so far`)
    switch (s.at) {
      case 'start':
        return 'starting'
      case 'review':
        return `in review by ${s.by}${settled ? '' : `${so(s.since)} of at most ${s.maxMinutes} min`}`
      case 'queue': {
        if (!s.ahead.length) return 'taking its turn in the gate queue'
        const named = s.ahead.slice(0, 3).join(', ')
        return `in the gate queue behind ${s.ahead.length} (${named}${s.ahead.length > 3 ? ', …' : ''})${so(s.since)}`
      }
      case 'gate':
        return `running ${s.step === 'typecheck' ? (s.guards ? 'typecheck and the guards' : 'typecheck') : 'the commit gate'}${so(s.since)}`
      case 'batch':
        return "waiting for the batch's word on when it merges"
      case 'merge':
        return 'merging and pushing'
    }
  }

  /** What a call answers when a steer takes it off its landing. Nothing
   *  here may read as "landed": it opens with the verdict so far. */
  private letGo(flight: Flight, message: string, ask = false): string {
    // A question (the composer's Ask) is answered, never acted on: the same words as its wrap (notesPrompts.ts).
    const now = ask ? 'Answer that question now; change nothing and start nothing because of it.' : 'Act on that message now (a plain question: answer it and change nothing).'
    return `NOT LANDED YET. The landing of ${this.what(flight)} is still running: ${this.where(flight)}. This call let go of it because a message came into your turn${message ? `:\n\n${message}\n\n` : '. '}${now} The landing goes on without you, and nothing is merged until a <merge-report> in this thread says LANDED; it may say HELD or refused instead, with what to fix. After the message, end your turn and the report wakes you, or call ${MERGE_BRANCH_TOOL_NAME} again to wait here for this same landing (that starts no second one), or with cancel: true to stop it before its merge. What is checked is the commit, in a checkout of the landing's own: an edit to a file in your worktree changes nothing about it. A commit you add to the branch meanwhile is not part of this landing: it refuses a branch that moved, and you land again after the report. Do not merge or push by hand, and do not report this branch as landed.`
  }

  /** What a call answers when its harness would soon end it (agy: callHold.ts). Nothing here may read as "landed". */
  private heldLong(flight: Flight, joined: boolean): string {
    return `NOT LANDED YET. The landing of ${this.what(flight)} is still running: ${this.where(flight)}.${joined ? ` ${this.joinedLine(flight)}` : ''} The landing goes on without this call, and nothing is merged until a <merge-report> in this thread says LANDED; it may say HELD or refused instead, with what to fix. End your turn now and the report wakes you, or go on with other work. ${MERGE_BRANCH_TOOL_NAME} again only waits on this same landing; with cancel: true it stops it before its merge. A commit you add to the branch meanwhile is not part of this landing: it refuses a branch that moved, and you land again after the report. Do not merge or push by hand, and do not report this branch as landed.`
  }

  /** What a call answers when its landing must wait its turn in its repo's line: where it stands, and that the
   *  thread is free. A second call while it still waits answers the same way, with where it stands then. Nothing here
   *  may read as "landed". */
  private inLine(flight: Flight, joined: boolean): string {
    const opens = joined ? `NOT LANDED YET. The landing of ${this.what(flight)} begun ${fmtMs(this.now() - flight.startedAt)} ago still waits its turn: ${this.where(flight)}. No second landing was started.` : `NOT LANDED YET. The landing of ${this.what(flight)} waits its turn: ${this.where(flight)}.`
    return `${opens} This call does not wait in line with it: the landing goes on by itself, and nothing is merged until a <merge-report> in this thread says LANDED; it may say HELD or refused instead, with what to fix. You are free meanwhile: go on with other work, or end your turn and the report wakes you. Calling ${MERGE_BRANCH_TOOL_NAME} again while it waits only says where it stands (it starts no second landing and waits for nothing); with cancel: true it stops the landing before its merge. What is checked is the commit, in a checkout of the landing's own: an edit to a file in your worktree changes nothing about it. A commit you add to the branch meanwhile is not part of this landing: it refuses a branch that moved, and you land again after the report. Do not merge or push by hand, and do not report this branch as landed.`
  }

  private joinedLine(flight: Flight): string {
    return `This is the landing already under way (begun ${fmtMs(this.now() - flight.startedAt)} ago); no second one was started.`
  }

  /** The outcome of a landing no call waits on, into the thread the way
   *  an agent's report goes: at once when it idles, at its turn's end
   *  otherwise. No row of its own: the landing's gate and review rows are
   *  the transcript's record. */
  private report(flight: Flight, outcome: Outcome): void {
    const session = this.deps.registry.get(flight.sessionId)
    if (!session || session.archived) {
      this.unpromise(flight)
      return
    }
    const report = { text: `${this.reportText(flight, outcome)}\nGo on from it; do not reply to this notification itself.\n</merge-report>`, status: outcome.head === 'NOT LANDED' ? ('failed' as const) : ('done' as const) }
    // On record first: a restart before the registry has it delivers it from there, and one after it gives the same
    // report by the same id, which the registry keeps once.
    this.owe(flight, report)
    const kept = this.deps.registry.deliverAgentReport(flight.sessionId, this.landingReport(flight, report))
    // Handed over: the registry keeps a parked report on disk until the send that carries it is out, so a restart
    // from here delivers the outcome itself. The record goes only then. A registry that took nothing (the app is
    // closing under a landing that just ended) leaves it for the next boot.
    if (kept) this.unpromise(flight)
  }

  /** The report's opening and outcome, the same by either way in. */
  private reportText(flight: Flight, outcome: Outcome): string {
    return `<merge-report>\nThe landing ${MERGE_BRANCH_TOOL_NAME} began (${this.what(flight)}) has ended, and no call was left waiting on it: this is its whole outcome. ${outcome.head ? `${outcome.head}. ` : ''}${outcome.text}`
  }

  /** The stopped turn's end: its row leaving the live statuses, or the
   *  grace running out. A line whispered into a turn that is ending can be
   *  lost, so the outcome waits for this. */
  private turnEnd(sessionId: string): Promise<void> {
    if (!liveTurn(this.deps.registry.get(sessionId)?.status)) return Promise.resolve()
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        off()
        resolve()
      }
      const timer = setTimeout(done, TURN_END_GRACE_MS)
      timer.unref?.()
      const off = this.onTurnOver(sessionId, done)
    })
  }

  /** The outcome for a thread a Stop reached under its landing: a line
   *  for its next turn and never a turn of its own (a wake would undo the
   *  Stop). It goes once the stopped turn is over; a turn he has begun
   *  since then reads it as it runs (`whisper`). With no turn running it
   *  waits for the next one on disk (a held report), and until it is placed
   *  it is on record: a restart on the way loses no line. */
  private tellAfterTurn(flight: Flight, outcome: Outcome): void {
    if (flight.told) return
    flight.told = true
    const report = { text: `${this.reportText(flight, outcome)}\n</merge-report>`, status: outcome.head === 'LANDED' ? ('done' as const) : ('failed' as const), held: true as const }
    this.owe(flight, report)
    // No Stop of a waiting call fixed the boundary (his Stop took the reviewer of a landing no call was on): the turn live now is the one ending.
    void (flight.turnEnded ?? this.turnEnd(flight.sessionId)).then(() => {
      if (this.closed) return
      const session = this.deps.registry.get(flight.sessionId)
      if (!session || session.archived) return this.unpromise(flight)
      if (session.status === 'running' || session.status === 'starting') {
        // Read as the turn runs: a line in a turn that is going is the turn's, and a copy at the next boot would be a second.
        this.unpromise(flight)
        this.deps.registry.whisper(flight.sessionId, report.text)
        return
      }
      if (this.deps.registry.deliverAgentReport(flight.sessionId, this.landingReport(flight, report), { hold: true })) this.unpromise(flight)
    })
  }

  /** The landing a stopped turn, the thread's own cancel or the app closing cancelled before its merge. */
  private cancelled(flight: Flight, run: Pick<ReviewRun, 'branch'>): Outcome {
    const where = this.where(flight)
    const why = {
      turn: { said: 'the turn that waited on this landing ended (Stop, Pause or a lost harness)', row: 'The turn that waited on it ended' },
      call: { said: `${MERGE_BRANCH_TOOL_NAME} was called with cancel`, row: 'Its thread cancelled it' },
      close: { said: 'the app is shutting down', row: 'The app shut down' }
    }[flight.cancelledBy ?? 'turn']
    return {
      ...notLanded(
        `CANCELLED before the merge: ${why.said} while it was ${where}. Nothing was merged${flight.target ? ` into ${flight.target}` : ''}. Call ${MERGE_BRANCH_TOOL_NAME} again to land ${run.branch} when you are asked to go on.`
      ),
      ended: { outcome: 'cancelled', detail: `${why.row} while it was ${this.where(flight, true)}` }
    }
  }

  private async mergeBranchNow(session: SessionMeta, args: { repo?: string; branch?: string; push?: boolean }, flight: Flight, named: () => void): Promise<Outcome> {
    session = forLanding(session, flight.repo)
    const opened = session.openedRepo
    const projectId = opened ? opened.projectId : session.projectId
    const project = projectId ? this.deps.registry.getProject(projectId) : null
    const cwd = opened?.cwd ?? session.cwd
    // A workspace chat has no project row. Its private tree is the source.
    // The linked checkout here holds the target, including after a move.
    const workspace = !projectId && !opened && repoThread(session)
      ? this.deps.registry.listWorkspaces?.().find(w => w.id === session.workspaceId && w.kind !== 'work') : null
    if (!opened && repoThread(session) && !project && !workspace) return notLanded('refused: this project has no linked checkout here.')
    const repoCwd = opened?.base ?? project?.cwd ?? workspace?.path ?? cwd
    const target = opened?.target ?? project?.branch ?? (await this.git.defaultBranchOf(repoCwd))
    // A folder that holds repos has no branch: say where they are (plainFolder.ts).
    const folder = target ? null : await this.deps.registry.repoFolderAt?.(repoCwd)
    if (folder) return notLanded(noBranchWords(folder, 'land'))
    if (!target) return notLanded(`refused: ${repoCwd} has no project branch and no master or main to merge into`)
    // A marked code thread (docs/agents/workspace-links.md "What a marked thread keeps") lands the branch its own
    // worktree was made on and no other, and only at full access: the landing runs that branch's scripts as the app.
    let pinnedBranch: string | undefined
    if (markedLanding(session)) {
      // Its own branch is the one its root's worktree was made on; a subagent of it works there too.
      let root = session
      for (let up = 0; !opened && root.parentId && up < 32; up++) root = this.deps.registry.get(root.parentId) ?? { ...root, parentId: null }
      const [assigned, own, asked] = [opened ? assignedBranch(session) : linkBranch(root.id), await this.git.branchOf(cwd), args.branch?.trim()]
      if (own !== assigned || (asked && asked !== assigned)) return notLanded(markedLandsOwnBranch(assigned, own, asked))
      pinnedBranch = assigned
      const barred = await this.markedBar(session)
      if (barred) return notLanded(barred)
    }
    const branch = pinnedBranch || args.branch?.trim() || (await this.git.branchOf(cwd))
    if (!opened && branch && session.openedRepos?.some(r => r.branch === branch))
      return notLanded('refused: use merge_branch with the repo ID from repo_open for this branch.')
    if (!branch) return notLanded(`refused: ${cwd} is not on a branch; pass \`branch\``)
    flight.branch = branch
    flight.target = target
    named()
    const push = args.push ?? (await this.git.hasOrigin(repoCwd))
    let bundle: MergeBundle
    try {
      bundle = await this.git.buildMergeBundle(repoCwd, branch, target)
    } catch (err) {
      return notLanded(`refused: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (bundle.empty) {
      return {
        head: null,
        text:
          branch === target
            ? `nothing to do: ${target} has nothing unpushed. If your work is on another branch (a worktree of your own), pass \`branch\`.`
            : `nothing to merge: ${branch} is already in ${target}`
      }
    }
    // Strict workspaces protect the files their threads load as instructions or settings.
    if (protectsInstructions(session, this.deps.registry)) {
      const kept = await this.harnessFiles(repoCwd, target, bundle.head)
      if (kept.length) return notLanded(landsNoHarnessFiles(branch, target, kept))
    }
    // A conflict is found now, before the review and the line, not after them.
    const early = await this.conflictsNow(session, { cwd: repoCwd, branch, target, head: bundle.head })
    if (early) return early
    const { settings } = this.deps.registry.effectiveReview(projectId)
    if (!settings.beforeMerge) {
      return this.mergeAndRow(session, flight, {
        runId: nanoid(10),
        sessionId: session.id,
        reviewerId: null,
        provider: settings.provider,
        model: settings.model,
        branch,
        target,
        head: bundle.head,
        cwd: repoCwd,
        push,
        blockOn: settings.blockOn,
        maxMinutes: settings.maxMinutes,
        startedAt: this.now(),
        askedAt: flight.startedAt,
        state: 'done',
        blocking: [],
        minor: [],
        base: bundle.base,
        subjects: subjectsOf(bundle.commits)
      }, 'skipped')
    }
    // A head this thread already got through review merges without a second one.
    const passed = [...this.runs.values()].find(
      (r) => r.sessionId === session.id && r.state === 'passed' && r.head === bundle.head && r.branch === branch && r.cwd === repoCwd && (!projectLanding(session) || (r.base === bundle.base && r.target === target))
    )
    if (passed) {
      passed.push = push
      // This call's landing, whichever call the review was for.
      passed.askedAt = flight.startedAt
      return this.mergeAndRow(session, flight, passed, 'pass', 'already reviewed')
    }
    return this.review(session, flight, bundle, settings, push)
  }

  /**
   * What the landing's own rebase would refuse, found at the call (docs/agents/review-before-merge.md "Conflicts are
   * found at the call"). A landing used to learn of a conflict only when its turn in its repo's line came, a median
   * 21 minutes in. The rebase is tried here in a checkout of the app's own (`try`, one per repo, beside the gate's,
   * which only the line's holder may point), from the commit the call read, onto the target as it stands: no branch
   * moves and the thread's worktree is not touched. A conflict, or a rebase that is not the merge that was to be
   * reviewed, answers at once. Anything else (the checkout cannot be made, git fails) is no verdict: the landing goes
   * on, and the rebase under the lock decides as before. A project thread's landing never rebases: a target that
   * moved refuses it, and it hears that now too. Null: nothing found.
   */
  private async conflictsNow(session: SessionMeta, landing: { cwd: string; branch: string; target: string; head: string }): Promise<Outcome | null> {
    const { cwd, branch, target, head } = landing
    if (branch === target) return null
    try {
      if (!(await this.git.targetMoved(cwd, branch, target))) return null
      if (projectLanding(session)) return notLanded('refused: The target moved. Rebase the branch and call merge_branch again for a fresh review.')
      const trees = await this.git.treesDirOf(this.treesRoot, cwd)
      await this.oneAtATime(trees, () => this.git.tryRebase(cwd, join(trees, 'try'), branch, target, head))
    } catch (err) {
      if (!(err instanceof MergeRefusal) || !(err.conflicts?.length || err.flattened)) return null
      return notLanded(`refused: ${err.message} This was found at the call, before any review or wait in line: nothing was checked and nothing merged.`)
    }
    return null
  }

  /** The review, tried twice. A review that gives no report (its reviewer could not be started or briefed, or ended
   *  without reporting) is no review, and a merge past it would be a merge nobody read: it is tried once more with a
   *  new reviewer, and a second failure holds the merge. Nothing is merged "without it". */
  private async review(session: SessionMeta, flight: Flight, bundle: MergeBundle, settings: ReviewSettings, push: boolean): Promise<Outcome> {
    let last: { failed: string; run: ReviewRun } | null = null
    for (let attempt = 1; attempt <= REVIEW_TRIES; attempt++) {
      const result = await this.reviewOnce(session, flight, bundle, settings, push, attempt > 1)
      if (!('failed' in result)) return result
      last = result
      if (flight.cancel.signal.aborted) return this.cancelled(flight, result.run)
    }
    const { failed, run } = last!
    const words = `Review by ${label(run.provider, run.model)} failed to run (${failed})`
    return {
      ...notLanded(
        `HELD: ${words}, in ${REVIEW_TRIES} tries; the merge did not run and nothing was merged into ${run.target}. Call ${MERGE_BRANCH_TOOL_NAME} again to land ${run.branch}: that call reviews it afresh. If the reviewer cannot run at all, the user can change${projectLanding(session) ? '' : ' or turn off'} the review for this project in Settings → Reviews.`
      ),
      ended: { outcome: 'refused', detail: `${words}, in ${REVIEW_TRIES} tries` }
    }
  }

  /** One reviewer over the head: the landing's outcome, or why this try gave no report. */
  private async reviewOnce(session: SessionMeta, flight: Flight, bundle: MergeBundle, settings: ReviewSettings, push: boolean, again: boolean): Promise<Outcome | { failed: string; run: ReviewRun }> {
    const runId = nanoid(10)
    const { provider, model } = resolveModel(settings.provider, settings.model)
    const run: ReviewRun = {
      runId,
      sessionId: session.id,
      reviewerId: null,
      provider,
      model,
      branch: bundle.branch,
      target: bundle.target,
      head: bundle.head,
      cwd: bundle.cwd,
      push,
      blockOn: settings.blockOn,
      maxMinutes: settings.maxMinutes,
      startedAt: this.now(),
      askedAt: flight.startedAt,
      state: 'reviewing',
      blocking: [],
      minor: [],
      base: bundle.base,
      subjects: subjectsOf(bundle.commits)
    }
    const live = this.deps.registry.get(session.id) ?? session
    const stop = flight.cancel.signal
    if (stop.aborted) return this.cancelled(flight, run)
    this.stage(flight, { at: 'review', by: label(provider, model), since: this.now(), maxMinutes: settings.maxMinutes })
    // The reviewer reads the commit, never the thread's own worktree: a
    // checkout of the head made for this review and dropped when the
    // landing ends. The thread is free while it is reviewed (a steer takes
    // the call away), and what it edits meanwhile must not be what is read.
    // Its node_modules are those of the tree the branch is checked out in.
    let reviewerCwd: string
    try {
      const trees = await this.git.treesDirOf(this.treesRoot, bundle.cwd)
      // A second try reads the first one's checkout, pointed at the head again.
      const dir = (reviewerCwd = flight.reviewTree?.dir ?? join(trees, `review-${runId}`))
      const modules = (await this.branchTree(session, run)) ?? bundle.cwd
      flight.reviewTree = { cwd: bundle.cwd, trees, dir }
      await this.oneAtATime(trees, () => this.git.treeAt(bundle.cwd, dir, bundle.head, modules))
    } catch (err) {
      run.state = 'done'
      return { failed: `no checkout of ${bundle.head.slice(0, 10)} could be made for the reviewer: ${err instanceof Error ? err.message : String(err)}`, run }
    }
    if (stop.aborted) return this.cancelled(flight, run)
    let reviewer: SessionMeta
    try {
      // The folder is the host's to name (`cwd` beside the spec): a project's thread otherwise runs in the project's
      // shared checkout, on the target, where the change is not.
      reviewer = await this.deps.registry.create(
        {
          projectId: session.projectId,
          provider,
          model,
          // A review runs inside its minutes: a mode that may work a day (`persistent`) is never its effort.
          reasoning: stepReasoning(provider, model, settings.reasoning),
          agentType: 'reviewer',
          permission: live.permission,
          title: `Review: ${bundle.branch} → ${bundle.target}`,
          parentId: session.id
        },
        // The effort is his Review setting's: his lowest effort raises what threads start, never his own settings.
        { cwd: reviewerCwd, hisPick: true }
      )
    } catch (err) {
      run.state = 'done'
      return { failed: `could not start the reviewer: ${err instanceof Error ? err.message : String(err)}`, run }
    }
    run.reviewerId = reviewer.id
    // Registered BEFORE the first send: the harness boots on it, and the
    // report_findings tool is offered only to a session this index knows.
    this.save(run)
    const report = new Promise<ReportFindings>((resolve) => this.reports.set(runId, resolve))
    // A reviewer on Claude Code also has that harness's own findings tool, of the same name bar its case and the same
    // shape (shared/review.ts took the shape from it), and a model picks it as often as not. Its call is the report
    // too: read off the reviewer's own rows, so nothing depends on which of the two the model chose.
    const offBuiltIn = this.deps.registry.subscribe(reviewer.id, (row) => {
      const e = row.event
      // Its own call alone: one a subagent of the reviewer made (its rows sit in the reviewer's log under the call
      // that started it, `parentCallId`) is that subagent's word, not the verdict of the reviewer that was asked.
      if (e.type !== 'tool-call' || e.partial || e.parentCallId || e.name !== HARNESS_FINDINGS_TOOL) return
      const parsed = ReportFindingsSchema.safeParse(e.input)
      const resolve = parsed.success ? this.reports.get(runId) : undefined
      if (!resolve) return
      this.reports.delete(runId)
      resolve(parsed.data!)
    })
    try {
      await this.deps.registry.send(reviewer.id, this.brief(session, bundle, again))
    } catch (err) {
      offBuiltIn()
      this.reports.delete(runId)
      this.forget(run)
      run.state = 'done'
      return { failed: `could not brief the reviewer: ${err instanceof Error ? err.message : String(err)}`, run }
    }
    const timeoutMs = settings.maxMinutes * 60_000
    let timer: ReturnType<typeof setTimeout> | null = null
    let onStop: (() => void) | null = null
    let offMeta = (): void => {}
    const outcome = await Promise.race<
      { kind: 'report'; report: ReportFindings } | { kind: 'settled'; status: string } | { kind: 'timeout' } | { kind: 'cancelled' }
    >([
      report.then((r) => ({ kind: 'report' as const, report: r })),
      waitForSettled(this.deps.registry as SessionRegistry, reviewer.id, 0).then((m) => ({
        kind: 'settled' as const,
        status: m?.status ?? 'gone'
      })),
      new Promise((resolve) => (timer = setTimeout(() => resolve({ kind: 'timeout' as const }), timeoutMs))),
      // A reviewer still queued when his Stop reaches it is archived with no settle to wait for.
      new Promise((resolve) => {
        offMeta = this.deps.registry.onMeta((m) => {
          if (m.id === reviewer.id && m.archived) resolve({ kind: 'settled' as const, status: m.status })
        })
      }),
      new Promise((resolve) => {
        onStop = () => resolve({ kind: 'cancelled' as const })
        if (stop.aborted) onStop()
        else stop.addEventListener('abort', onStop, { once: true })
      })
    ])
    if (timer) clearTimeout(timer)
    if (onStop) stop.removeEventListener('abort', onStop)
    offMeta()
    offBuiltIn()
    this.reports.delete(runId)
    if (outcome.kind === 'cancelled') {
      // The waiting turn ended under the review: the reviewer stops, and
      // the head is reviewed afresh by the next call. Closing, the registry stops it with the rest.
      if (!this.closed) void this.deps.registry.interrupt(reviewer.id).catch(() => {})
      this.forget(run)
      return this.cancelled(flight, run)
    }
    if (outcome.kind === 'report') {
      const { blocking, minor } = splitFindings(outcome.report.findings, settings.blockOn)
      run.blocking = blocking
      run.minor = minor
      if (blocking.length) {
        run.state = 'held'
        this.save(run)
        this.row(session.id, run, 'held', false)
        return notLanded(this.heldText(run))
      }
      run.state = 'passed'
      this.save(run)
      return this.mergeAndRow(session, flight, run, 'pass')
    }
    // No report because a person stopped or paused the reviewer, or took
    // it out of the queue before it began (the thread's Stop reaches every
    // child): that is no failed or timed-out review to merge past. The
    // landing is over, whoever waits on it.
    const now = this.deps.registry.get(reviewer.id)
    const status = outcome.kind === 'settled' ? outcome.status : now?.status
    if (status === 'paused' || now?.archived || this.deps.registry.lastTurnStopped(reviewer.id)) {
      this.forget(run)
      return {
        ...notLanded(`CANCELLED before the merge: the review of ${run.branch} was stopped (Stop or Pause on this thread) before it reported. Nothing was merged into ${run.target}. Call ${MERGE_BRANCH_TOOL_NAME} again to land ${run.branch} when you are asked to go on.`),
        stopped: true,
        ended: { outcome: 'cancelled', detail: 'Its review was stopped before it reported' }
      }
    }
    if (outcome.kind === 'timeout') {
      void this.deps.registry.interrupt(reviewer.id).catch(() => {})
      // The time limit is for a review at work. A reviewer that never left the queue, or left it only to boot a
      // harness that has yet to take its brief (`starting`), reviewed nothing: that is a review that failed to
      // start, tried again and then held, never a merge "without it".
      if (now?.status === 'queued' || now?.status === 'starting') {
        this.forget(run)
        run.state = 'done'
        return { failed: `the reviewer was still ${now.status === 'queued' ? 'queued' : 'starting'} after ${settings.maxMinutes} min and never began`, run }
      }
      run.state = 'done'
      if (projectLanding(session)) {
        this.forget(run)
        return { failed: 'the reviewer timed out without a report', run }
      }
      return this.mergeAndRow(session, flight, run, 'timeout')
    }
    // Settled without a report: the review failed to run (its own status
    // says why; an errored reviewer shows as failed in the list).
    this.forget(run)
    run.state = 'done'
    return { failed: `the reviewer ended ${outcome.status} without reporting`, run }
  }

  /** The reviewer's first message. `again`: a first reviewer gave no report, and this one is told so. */
  brief(session: SessionMeta, bundle: MergeBundle, again = false): string {
    // The brief is the thread's first message, among the first rows of its log.
    const rows = this.deps.registry.eventsRange(session.id, 0, BRIEF_HEAD_ROWS)
    const first = rows.find((r) => r.event.type === 'user-text')
    const task = first && first.event.type === 'user-text' ? first.event.text.trim() : ''
    const brief = task.length > BRIEF_CAP ? `${task.slice(0, BRIEF_CAP)}\n[brief truncated]` : task
    const stub = this.stubBrief()
    return `<merge-review>
You are the reviewer for a merge of branch ${bundle.branch} into ${bundle.target} in ${bundle.cwd}. Your working directory is a clean checkout of the commit under review (${bundle.head.slice(0, 10)}), made for this review: read the change there, not in any other folder, where files may have been edited since. Read-only: edit nothing, run nothing that changes the tree; read files and run git's read commands as you need.
Find correctness defects in this change — behaviour that goes wrong under concrete inputs or states — not style, not taste. Verify every candidate against the code before reporting it: a finding you confirmed is CONFIRMED, one you could not is PLAUSIBLE. Rank the most severe first.${projectLanding(session) ? `
Read the full diff and commit messages. Flag any job material that would leave the computer without the owner's explicit request. ${PROJECT_MATERIAL_RULE}` : ''}
When done, call ${REPORT_FINDINGS_TOOL_NAME} ONCE with every finding (file, 1-indexed line, one-sentence summary, the concrete failure scenario, verdict), an empty list when the change is sound, then stop. Only that call counts; prose in your reply is not read.${again ? ` A first reviewer of this change ended without making that call, so its review counted for nothing: make the call, even with an empty list.` : ''}${stub}

## The implementation thread's brief
${brief || '(none recorded)'}

## Commits on the branch
${bundle.commits.trim() || '(none)'}

## Files changed
${bundle.files.join('\n') || '(none)'}

## Diff (${bundle.base.slice(0, 10)}..${bundle.head.slice(0, 10)})${bundle.diffTruncated ? ' — truncated; read the rest with git diff' : ''}
\`\`\`diff
${bundle.diff}
\`\`\`
</merge-review>`
  }

  private stubBrief(): string {
    const file = this.deps.stubFile ?? process.env.TEMP_CODE_REVIEW_STUB_FILE ?? null
    if (!file || !existsSync(file)) return ''
    try {
      const json = readFileSync(file, 'utf8').trim()
      JSON.parse(json)
      return `\n\nPROOF RUN: do not read the diff or the code. Call ${REPORT_FINDINGS_TOOL_NAME} immediately with exactly these arguments and stop:\n${json}`
    } catch {
      return ''
    }
  }

  // ── report_findings ──────────────────────────────────────────────────

  /** The reviewer's one report; refused outside a run or after the first. */
  reportFindings(session: SessionMeta, raw: unknown): string {
    const run = this.runOfReviewer(session.id)
    if (!run) return 'refused: this thread is not the reviewer of a merge review'
    const parsed = ReportFindingsSchema.safeParse(raw)
    if (!parsed.success) return `refused: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
    const resolve = this.reports.get(run.runId)
    if (!resolve) return 'refused: this review already has its report'
    this.reports.delete(run.runId)
    resolve(parsed.data)
    const n = parsed.data.findings.length
    return `reported ${n} finding${n === 1 ? '' : 's'}; the merge decides from them. You are done.`
  }

  // ── A branch the batch held, landed at its end ────────────────────

  /**
   * The batch's end lands a branch it held (batch.ts `finish`), under the
   * landing lock. The commit the hold names was reviewed and gated on the
   * target as it stood at the hold, and a hold does not move the target:
   * every branch of a batch that lands all at once was checked on the same
   * one. While the target still leads to the commit, it merges as it is;
   * a target that already holds it (an earlier pass merged it and was cut
   * short before the batch recorded it) merges nothing, and pushes only
   * when origin lacks it. Once an earlier held branch has moved the target
   * the commit is no fast-forward, and it lands as a landing whose target
   * moved does: rebased from the held commit in the app's own checkout
   * (`rebaseOnto`: the result must be the tree a plain merge of that commit
   * into the target gives, so it is the change that was reviewed; the
   * branch and its worktree are brought along), then the landing's gate
   * step on the rebased commit in a clean checkout of it, then that commit
   * merged. `checked` is told the rebased commit once its step has passed
   * and before it merges: the hold names it from then on, so whatever cuts
   * the merge short, the next try lands that exact commit and no other.
   * `rebased` says which happened. The batch is told the rebased commit
   * (`opts.rebased`) the moment the branch moves to it, before its step:
   * a pass cut short there (a restart, a red step) finds the branch at a
   * commit the app made, not one its thread did, and with `hold.rebased`
   * naming it the next pass takes that commit as where the branch should
   * be (rebased again from it if the target moved since, else gated as it
   * is) instead of refusing the branch as moved.
   * A MergeRefusal says why it did not
   * land: conflicts, a branch that has left the held commit, a red step.
   * Nothing is merged then, and the hold stands. `signal` (the batch
   * engine closing) stops it before its next step: no notice is written
   * and no merge begun after it.
   */
  async landHeld(
    session: SessionMeta,
    hold: { cwd: string; branch: string; target: string; push: boolean; head: string; /** a commit an earlier pass rebased `head` to, moved the branch to, and never checked */ rebased?: string },
    opts: { checked?: (head: string) => void; rebased?: (head: string) => void; signal?: AbortSignal; atTurn?: () => void; live?: () => void } = {}
  ): Promise<MergeResult & { rebased: boolean }> {
    session = forRecordedLanding(session, hold)
    // The batch engine closing, or this: either stops it before its next step.
    const stop = opts.signal ? AbortSignal.any([opts.signal, this.closing.signal]) : this.closing.signal
    const open = (): void => {
      if (stop.aborted) throw new ShuttingDown(`this host is shutting down, so the landing of ${hold.branch} stopped where it stood`)
    }
    // The batch's check that its master is still there, once where each act starts: the rebase and the gate here, the
    // merge at its first write (`atFirstWrite`); never later inside an act, so a merge's move, push and receipt go together.
    const starts = (): void => {
      open()
      opts.live?.()
    }
    open()
    // Its repo's line: a landing waits on another only where both land on one repo.
    const line = await lineOf(hold.cwd)
    open()
    return this.queue.run(
      `land ${hold.branch}`,
      async () => {
        open()
        // The batch reads its hold again now that the turn has come: one withdrawn while it waited does not land.
        opts.atTurn?.()
        // Does `a` hold `b`? (`targetMoved(branch, target)` is "the target has a commit the branch lacks".)
        const has = async (a: string, b: string): Promise<boolean> => !(await this.git.targetMoved(hold.cwd, a, b))
        const asHeld = async (): Promise<MergeResult & { rebased: boolean }> => {
          open()
          // A marked thread's hold merges with no call of its own: its access and link are read now, as its call would.
          const barred = markedLanding(session) ? await this.markedBar(session) : null
          if (barred) throw new MergeRefusal(`${barred.replace(/^refused: /, '')} ${hold.branch} stays held. Its thread calls ${MERGE_BRANCH_TOOL_NAME} again once it may land.`)
          open()
          // The close read again at the move and before the push (mergeBranch.ts `beforeMove`): a move made stays, and the
          // next pass pushes it. The master is read once, at the merge's first write (`atFirstWrite`).
          const beforeMove = atFirstWrite(opts.live, async () => {
            open()
            if (session.openedRepo) {
              const reason = await this.markedBar(session)
              if (reason) throw new MergeRefusal(reason)
              open()
            }
          })
          return { ...(await this.git.fastForwardMerge(hold.cwd, hold.branch, hold.target, hold.push, hold.head, beforeMove)), rebased: false }
        }
        if (hold.branch === hold.target || (await has(hold.head, hold.target))) return asHeld()
        if (await has(hold.target, hold.head)) {
          // Merged by an earlier pass. Origin may have moved on past the commit since: a push of it would then be refused with nothing left to push.
          if (hold.push && (await this.git.originHolds(hold.cwd, hold.target, hold.head))) return { sha: hold.head, merged: false, pushed: false, rebased: false }
          return asHeld()
        }
        const again = `Its thread calls ${MERGE_BRANCH_TOOL_NAME} again to land it.`
        // A marked code thread's landing has rules of its own, read under the lock at its own call (its access, what
        // it may land, what it may push): the batch's end rebases none of its work past them.
        if (markedLanding(session)) throw new MergeRefusal(`${hold.target} has moved since ${hold.branch} was held, and a thread a job started lands only through its own call. ${again}`)
        const worktree = await this.branchTree(session, hold)
        if (!worktree) throw new MergeRefusal(`${hold.target} has moved since ${hold.branch} was held, and ${hold.branch} is not checked out in any worktree of ${hold.cwd}, so it cannot be rebased here. ${again}`)
        const trees = await this.git.treesDirOf(this.treesRoot, hold.cwd)
        const tree = join(trees, 'gate')
        // Where the branch should be: the held commit, or the commit an earlier pass of this end rebased it to and was
        // cut short before checking. Either is the app's own doing; anything else is the thread's.
        const unchecked = hold.rebased && hold.rebased !== hold.head ? hold.rebased : null
        const from = unchecked ?? hold.head
        // Read again when its turn at the checkout comes: closed while it waited there, it moves no branch.
        const moved = await this.oneAtATime(trees, () => {
          starts()
          return this.git.rebaseOnto(worktree, hold.branch, hold.target, { tree, from })
        })
        // Only a rebase that began from that commit made a commit this landing may take. One that found nothing to
        // rebase answers the branch as it stands now, which is that commit or work nobody checked.
        if (!moved.rebased) {
          if (moved.head !== from) throw new MergeRefusal(`${hold.branch} is no longer at ${from.slice(0, 10)}, the commit it was held at (${moved.head.slice(0, 10)} now), so the newer commits were not reviewed or checked. Nothing was merged. ${again}`)
          if (!unchecked) return asHeld()
        } else {
          if (moved.from !== from) throw new MergeRefusal(`the rebase of ${hold.branch} did not begin from ${from.slice(0, 10)}, the commit it was held at. Nothing was merged. ${again}`)
          // The branch is at this commit now: the hold learns it before anything else can cut the pass short.
          opts.rebased?.(moved.head)
        }
        const { head, base } = moved
        open()
        // The rebased commit is one nobody has run a step on: the landing's own gate step judges it, in a clean checkout.
        const step = MergeReviews.stepFor(session)
        const stepName = step === 'typecheck' ? 'typecheck' : 'gate'
        await this.oneAtATime(trees, () => {
          open()
          return this.git.treeAt(hold.cwd, tree, head, worktree)
        })
        starts()
        const gate = await this.gate(session, { branch: hold.branch, base, cwd: hold.cwd, target: hold.target }, step, tree, head, stop)
        open()
        const rebasedWords = `${hold.branch} is rebased onto ${hold.target} (${head.slice(0, 10)}), and nothing was merged.`
        if (gate?.off) throw new MergeRefusal(`the checkout the ${gate.what} ran in did not stay the commit while it ran (${gate.off}), so the run did not check what would land. ${rebasedWords} ${again}`)
        if (!gate?.ok) throw new MergeRefusal(`the ${gate?.what ?? stepName} failed on ${hold.branch} once it was rebased onto ${hold.target}: ${gate?.line ?? 'it did not run'}. ${rebasedWords} ${gate?.notOurs ? `${notOursWords(gate.notOurs)} ${again}` : `Fix it on the branch and commit. ${again}`}`)
        open()
        // Named before it merges: a merge cut short (a restart, a push refused) is tried again with this commit.
        opts.checked?.(head)
        return { ...(await this.git.fastForwardMerge(hold.cwd, hold.branch, hold.target, hold.push, head, atFirstWrite(opts.live, async () => open()))), rebased: true }
      },
      undefined,
      undefined,
      stop,
      undefined,
      { line }
    ).catch((err: unknown) => {
      // Closed while it waited its turn: the same refusal as a close at any later step.
      if (err instanceof LeftQueue) open()
      throw err
    })
  }

  // ── Merge anyway ─────────────────────────────────────────────────────

  /** The person merges past a held review: no gate, but the same landing
   *  lock and the rebase onto a target that moved. */
  async override(sessionId: string, runId: string): Promise<MergeResult> {
    if (this.closed) throw new Error('the app is shutting down; merge anyway once it is back')
    const run = this.heldRun(sessionId, runId)
    if (!run) throw new Error('no held review to merge past')
    const row = this.deps.registry.get(sessionId)
    if (!row) throw new Error(`unknown session: ${sessionId}`)
    const session = forRecordedLanding(row, run)
    // The app closing while it waits its turn, or as it goes: it leaves the line, and nothing moves after the close
    // (read again at each step and in the instant before the target moves).
    const closedNow = async (): Promise<void> => {
      if (this.closed) throw new ShuttingDown('the app is shutting down, so nothing was merged; merge anyway once it is back')
    }
    // His press passes the review, never the rule on what a marked thread may land: its access and its link are read
    // live as an ordinary landing reads them, when the turn begins, before the rebase, and at the move and the push.
    const open = async (): Promise<void> => {
      await closedNow()
      const barred = markedLanding(session) ? await this.markedBar(session) : null
      await closedNow()
      if (barred) throw new MergeRefusal(`${barred.replace(/^refused: /, '').replace(/\s*Nothing was merged\.?$/, '')} Merge anyway passes the review, not that; nothing was merged.`)
    }
    const line = await lineOf(run.cwd)
    this.pressed.set(sessionId, run.branch)
    // Over, merged or not: it stops counting as the thread's landing, and the batch looks again, as at a flight's end.
    const pressOver = (): void => {
      this.pressed.delete(sessionId)
      if (!this.closed) this.deps.onFlightEnd?.(this.deps.registry.get(sessionId) ?? session)
    }
    const result = await this.queue
      .run(
        `land ${run.branch}`,
        async () => {
          await open()
          const cwd = await this.branchTree(session, run)
          await open()
          if (cwd && !projectLanding(session)) await this.rebaseIfMoved(run, cwd)
          await open()
          if (!markedLanding(session)) return this.git.fastForwardMerge(run.cwd, run.branch, run.target, run.push, undefined, open)
          // His press passes the review, never the rule on what a marked thread lands: the branch as it stands now is
          // read, a commit made since the review with it, and that one commit is what merges.
          const head = await this.git.headOf(run.cwd, run.branch)
          if (projectLanding(session) && head !== run.head) throw new MergeRefusal('The branch changed since review. Call merge_branch again for a fresh review.')
          if (session.openedRepo && run.push) {
            const ahead = await this.git.unpushedOn(run.cwd, run.target)
            if (ahead) throw new MergeRefusal(markedUnpushedWords(run.target, ahead))
          }
          const kept = protectsInstructions(session, this.deps.registry) ? await this.harnessFiles(run.cwd, run.target, head) : []
          if (kept.length) throw new MergeRefusal(landsNoHarnessFiles(run.branch, run.target, kept).replace(/^refused: /, ''))
          return this.git.fastForwardMerge(run.cwd, run.branch, run.target, run.push, head, open)
        },
        undefined,
        undefined,
        this.closing.signal,
        undefined,
        { line }
      )
      .catch(async (err: unknown) => {
        if (err instanceof LeftQueue) await closedNow()
        // Refused at the push, after the target here moved (the move stays): the words say where the commit is.
        if (err instanceof MergeRefusal && err.merged) {
          const here = `${run.target} here holds ${run.branch}, not pushed to origin; the next landing on this host pushes it`
          err.message = err.message.replace(/so nothing was merged; merge anyway once it is back$/, `after the move: ${here}`).replace(/nothing was merged\.$/, `${here}.`)
          // The move stays, so the hold is over: the row says where the work is (merged here, not pushed), and the
          // transcript settles the hold on it. Kept in the thread's events, it outlives the card that was pressed.
          run.state = 'done'
          this.forget(run)
          this.row(sessionId, run, 'merged-anyway', true, false, undefined, true)
        }
        throw err
      })
      .catch((err: unknown) => {
        pressOver()
        throw err
      })
    // Told before it stops counting as the thread's landing: the batch hears it landed, never a gap in which it is neither.
    try {
      run.state = 'done'
      this.forget(run)
      this.row(sessionId, run, 'merged-anyway', true, result.pushed)
      if (!this.closed) this.deps.onLanded?.({ session, branch: run.branch, target: run.target, sha: result.sha, subjects: run.subjects ?? [], askedAt: run.askedAt ?? run.startedAt })
    } finally {
      pressOver()
    }
    return result
  }

  // ── rows and texts ───────────────────────────────────────────────────

  /**
   * The landing, after the review: ONE run on the host's gate queue holds
   * the whole of it, from the gate step to the push's return, so no other
   * landing on this host slips in between (the fast-forward used to lose
   * that race to every landing during its own typecheck). Under the lock,
   * a target that moved since the branch forked is rebased onto first, in
   * the branch's worktree, and the gate step runs on the rebased head, in
   * the app's own checkout of that commit (`land`).
   */
  private async mergeAndRow(
    session: SessionMeta,
    flight: Flight,
    run: ReviewRun,
    outcome: ReviewNotice['outcome'],
    reason?: string
  ): Promise<Outcome> {
    const step = MergeReviews.stepFor(session)
    const cwd = await this.branchTree(session, run)
    if (!cwd) {
      if (run.state === 'done') this.forget(run)
      return notLanded(`refused: ${run.branch} is not checked out in any worktree of ${run.cwd}; the landing needs its tree (it is brought along after a rebase onto ${run.target}, and the ${step === 'typecheck' ? 'typecheck' : 'gate'} uses its node_modules). Check it out (git worktree add) and call ${MERGE_BRANCH_TOOL_NAME} again.`)
    }
    const stop = flight.cancel.signal
    if (stop.aborted) {
      if (run.state === 'done') this.forget(run)
      return this.cancelled(flight, run)
    }
    const started = this.now()
    let wait: GateWait | null = null
    this.stage(flight, { at: 'queue', since: started, ahead: [] })
    // A landing cancelled while it still waits its turn leaves the line at
    // once (LeftQueue: those behind move up, and the board stops saying it
    // waits). One that holds the lock ends by its own steps.
    let landing: Landing
    // Its repo's line: a landing waits on another only where both land on one repo.
    const line = await lineOf(run.cwd)
    this.seats.set(session.id, { session, flight, run, step, cwd, line })
    try {
      landing = await this.queue.run(
        `land ${run.branch}`,
        () => this.land(session, flight, run, step, cwd),
        (w) => {
          wait = w
          if (flight.stage.at === 'queue') this.stage(flight, { at: 'queue', since: started, ahead: w.ahead })
        },
        session.id,
        stop,
        undefined,
        { what: 'land', line }
      )
    } catch (err) {
      if (!(err instanceof LeftQueue)) throw err
      landing = { kind: 'cancelled' }
    } finally {
      this.seats.delete(session.id)
    }
    if (landing.kind === 'cancelled') {
      // A passed review stands for the next call; nothing else is kept.
      if (run.state === 'done') this.forget(run)
      return this.cancelled(flight, run)
    }
    const waited = wait ? ` after ${fmtMs(this.now() - started - (landing.gate?.ms ?? 0))} in the gate queue behind ${(wait as GateWait).ahead.length}` : ''
    if (landing.kind === 'refused') {
      // The review stands (a passed head stays passed); the merge did not.
      if (run.state === 'done') this.forget(run)
      const verdict = outcome === 'pass' ? `Review passed${run.minor.length ? ` (${run.minor.length} minor)` : ''}, but ` : outcome === 'timeout' || outcome === 'failed' ? `${reviewLine(this.notice(run, outcome, false, false, reason), label(run.provider, run.model)).replace(/ — merged without it$/, '')}; ` : ''
      // Merged here with the push failed, and a merge nobody could read back, are neither word: the text says what is known.
      return { head: landing.merge ? null : 'NOT LANDED', text: `refused: ${verdict}${landing.why}`, ended: { outcome: landing.merge ?? 'refused', detail: firstSentence(landing.why) } }
    }
    const gate = landing.gate
    const note = gate.note ? ` ${gate.note}` : ''
    // A check it shared with other waiting landings failed first: this one is its own, and the time says why.
    const fell = flight.fellBack ? ` A check shared with ${flight.fellBack - 1} other waiting ${flight.fellBack === 2 ? 'landing' : 'landings'} failed first, so this branch was then checked by itself.` : ''
    const gateText = gate.ok
      ? `${gate.line} in ${fmtMs(gate.ms)}${waited}.${note}${fell}`
      : gate.notOurs
        ? `HELD: ${lowerFirst(gate.line)} in ${fmtMs(gate.ms)}${waited}; the merge did not run.${fell}\n\n${gate.quote}\n\n${notOursWords(gate.notOurs)} Call ${MERGE_BRANCH_TOOL_NAME} again once it is.`
        : `HELD: ${lowerFirst(gate.line)} in ${fmtMs(gate.ms)}${waited}; the merge did not run.${note}${fell}\n\n${gate.quote}\n\nIt ran on commit ${run.head.slice(0, 10)} in a clean checkout, not in your worktree: a file you have not committed is not in it. Fix it on ${run.branch}, commit, and call ${MERGE_BRANCH_TOOL_NAME} again.`
    if (landing.kind === 'gate') {
      if (run.state === 'done') this.forget(run)
      return { ...notLanded(gateText), redGate: true }
    }
    if (landing.kind === 'held') {
      // A batch that lands all at once: the branch is recorded, the merge waits for the end.
      this.forget(run)
      this.row(session.id, run, outcome, false, false, reason)
      return { ...notLanded(`${landing.text} ${gateText}`), batchHeld: true }
    }
    const result = landing.result
    this.forget(run)
    // Neither the target nor origin moved: the target already held the commit (another landing of it got there
    // first: Merge anyway while this one waited its turn) and origin did too, or the push is off. This landing landed
    // nothing: no row, and the batch is not told twice.
    if (!result.merged && !result.pushed) {
      const why = run.branch === run.target ? (run.push ? `origin already holds ${result.sha.slice(0, 10)}, the head of ${run.target} this landing checked` : `${run.target} is where it was, and this landing does not push`) : `${run.target} already holds ${result.sha.slice(0, 10)}, the head of ${run.branch} this landing checked`
      return { head: null, text: `nothing to merge: ${why}; this landing moved nothing. ${gateText}` }
    }
    const notice = this.row(session.id, run, outcome, true, result.pushed, reason)
    // Closed: the batch engine is gone too; the thread reads git at the next boot (its report owed is on record).
    if (!this.closed) this.deps.onLanded?.({ session, branch: run.branch, target: run.target, sha: result.sha, subjects: run.subjects ?? [], askedAt: flight.startedAt })
    const minor = run.minor.length ? this.findingsText('Minor findings (not blocking)', run.minor) : ''
    // A branch that IS the target lands the commit that was checked and no later one: what it holds past that is said.
    const now = run.branch === run.target ? await this.git.headOf(run.cwd, run.target).catch(() => result.sha) : result.sha
    const stack = landing.stack
    const others = stack ? `${stack.size - 1} other waiting ${stack.size === 2 ? 'landing' : 'landings'}` : ''
    const where = stack
      ? `${run.branch} is in ${run.target} as ${result.sha.slice(0, 10)}${result.pushed ? ', pushed to origin' : ''}: it landed with ${others} on one shared check, each rebased onto the one before (${run.target} is at ${stack.top.slice(0, 10)}).${stack.left ? ` ${run.branch} itself was not moved to that commit (${stack.left}). Its work is in ${run.target}: run git rebase ${run.target} in its worktree before you go on there.` : ''}`
      : now === result.sha
        ? `${run.target} is at ${result.sha.slice(0, 10)}${result.pushed ? ', pushed to origin' : ''}${landing.rebased ? ` (rebased onto ${run.target} first)` : ''}.`
        : `${result.sha.slice(0, 10)}, the commit that was checked, is ${result.pushed ? `pushed to origin/${run.target}` : `in ${run.target}`}. ${run.target} has moved past it since (${now.slice(0, 10)} now): what came after was not checked and not pushed. Call ${MERGE_BRANCH_TOOL_NAME} again to land it.`
    return landedAs(`${reviewLine(notice, label(run.provider, run.model))}. ${where} ${gateText}${minor}`)
  }

  /** What happened under the lock: the gate step's verdict, then the batch's hold or the merge, or a refusal on the way.
   *  A landing whose waiting turn ended stops at the next step, until the merge: from there it runs to its end. */
  private async land(session: SessionMeta, flight: Flight, run: ReviewRun, step: GateStep, cwd: string): Promise<Landing> {
    const stop = flight.cancel.signal
    if (stop.aborted) return { kind: 'cancelled' }
    this.stage(flight, { at: 'gate', step, since: this.now() })
    // The landings waiting right behind it share its check (`landStack`). Null: it lands by itself, as below.
    const lead = this.seats.get(session.id)
    const shared = lead
      ? await this.landStack(lead).catch((err: unknown) => {
          // Thrown mid-stack: the landings it took go back in line with their lines saying so, and this one goes on by itself.
          console.warn(`[landing] the stack under ${run.branch} stopped: ${err instanceof Error ? err.message : String(err)}`)
          for (const rider of lead.riders ?? []) {
            if (!rider.riding) continue
            const seat = this.seats.get(rider.owner)
            if (seat && !seat.flight.cancel.signal.aborted) this.stage(seat.flight, { at: 'queue', since: this.now(), ahead: [`land ${run.branch}`] })
            rider.back()
          }
          if (flight.stage.at !== 'gate') this.stage(flight, { at: 'gate', step, since: this.now() })
          return null
        })
      : null
    if (shared) return shared
    if (stop.aborted) return { kind: 'cancelled' }
    const isMarked = markedLanding(session)
    // A marked thread's access and link are read again under the lock, before any git of the landing runs, and before
    // each step after that runs something as the app or moves something: he may lower the access or unlink at any
    // moment, and a landing must not go on under what he took away.
    const bar = async (): Promise<string | null> => (isMarked ? ((await this.markedBar(session))?.replace(/^refused: /, '') ?? null) : null)
    let barred = await bar()
    if (barred) return { kind: 'refused', why: barred, gate: null, rebased: false }
    let moved = await this.movedSince(run)
    if (moved) return { kind: 'refused', why: moved, gate: null, rebased: false }
    if (stop.aborted) return { kind: 'cancelled' }
    let rebased = false
    try {
      // A rebase changes the diff. Never record a pass for a head the reviewer did not see.
      if (projectLanding(session) && await this.git.targetMoved(run.cwd, run.branch, run.target))
        throw new MergeRefusal('The target moved. Rebase the branch and call merge_branch again for a fresh review.')
      if (!projectLanding(session)) rebased = await this.rebaseIfMoved(run, cwd, true)
    } catch (err) {
      return { kind: 'refused', why: err instanceof Error ? err.message : String(err), gate: null, rebased: false }
    }
    if (stop.aborted) return { kind: 'cancelled' }
    // A marked thread's landing pushes none of his: a project branch ahead of origin is his to push, so a landing
    // that would push (the merge's own, or a far batch thread's branch) waits for him.
    if (isMarked && (run.push || (!session.openedRepo && this.deps.pushesFirst?.(session)))) {
      try {
        const ahead = await this.git.unpushedOn(run.cwd, run.target)
        if (ahead) return { kind: 'refused', why: markedUnpushedWords(run.target, ahead).replace(/^refused: /, ''), gate: null, rebased }
      } catch (err) {
        return { kind: 'refused', why: err instanceof Error ? err.message : String(err), gate: null, rebased }
      }
    }
    // The gate judges the commit and nothing else: it runs in the app's own checkout of `run.head`, kept per repo
    // and pointed at the commit here, under the lock. Never the thread's worktree: its thread is free while it lands
    // and may be editing there, and a run there could pass or fail on files that are not in the commit.
    const stepName = step === 'typecheck' ? 'typecheck' : 'gate'
    let tree: string
    try {
      const trees = await this.git.treesDirOf(this.treesRoot, run.cwd)
      const dir = (tree = join(trees, 'gate'))
      await this.oneAtATime(trees, () => this.git.treeAt(run.cwd, dir, run.head, cwd))
    } catch (err) {
      return { kind: 'refused', why: `${err instanceof Error ? err.message : String(err)}. The ${stepName} runs only on a clean checkout of the commit, so it did not run and nothing was merged. Call ${MERGE_BRANCH_TOOL_NAME} again.`, gate: null, rebased }
    }
    if (stop.aborted) return { kind: 'cancelled' }
    // The checkout took a while: the step runs the branch's own scripts as the app.
    barred = await bar()
    if (barred) return { kind: 'refused', why: barred, gate: null, rebased }
    // The line says what runs: the guards are known only now, from the checkout of the commit.
    if (flight.stage.at === 'gate' && this.guarded(step, tree)) this.stage(flight, { ...flight.stage, guards: true })
    const gate = await this.gate(session, run, step, tree, run.head, stop)
    if (!gate) return { kind: 'cancelled' }
    if (gate.off) {
      return { kind: 'refused', why: `the checkout the ${gate.what} ran in did not stay the commit while it ran (${gate.off}), so the run did not check what would land. Nothing was merged. Call ${MERGE_BRANCH_TOOL_NAME} again.`, gate, rebased }
    }
    if (!gate.ok) return { kind: 'gate', gate, rebased }
    moved = await this.movedSince(run)
    if (moved) return { kind: 'refused', why: moved, gate, rebased }
    // A marked thread's landing is the one commit the landing holds (`run.head`): its paths are read once more
    // here, under the lock.
    if (protectsInstructions(session, this.deps.registry)) {
      try {
        const kept = await this.harnessFiles(run.cwd, run.target, run.head)
        if (kept.length) return { kind: 'refused', why: landsNoHarnessFiles(run.branch, run.target, kept).replace(/^refused: /, ''), gate, rebased }
      } catch (err) {
        return { kind: 'refused', why: err instanceof Error ? err.message : String(err), gate, rebased }
      }
    }
    if (stop.aborted) return { kind: 'cancelled' }
    // Before the batch is asked: a hold it accepts is merged at the end with no call of the thread's.
    barred = await bar()
    if (barred) return { kind: 'refused', why: barred, gate, rebased }
    this.stage(flight, { at: 'batch' })
    let held: string | null
    try {
      // A hold records the commit that was checked: the batch's end merges that one, never whatever the branch has become.
      held = (await this.deps.hold?.(session, { cwd: run.cwd, branch: run.branch, target: run.target, push: run.push, subjects: run.subjects ?? [], head: run.head }, stop)) ?? null
    } catch (err) {
      // The batch could not be asked (the master's host out of reach, the push refused): the review stands, the merge does not.
      return { kind: 'refused', why: err instanceof Error ? err.message : String(err), gate, rebased }
    }
    // Stopped while the batch was asked, with nothing held (another host's batch was not asked, or let go of it).
    if (stop.aborted && !held) return { kind: 'cancelled' }
    // A hold that stands is the outcome, Stop or not: its text says what the batch's end does with it.
    if (held) return { kind: 'held', text: held, gate, rebased }
    // Asking the batch may have taken a while.
    barred = await bar()
    if (barred) return { kind: 'refused', why: barred, gate, rebased }
    // The last place a stopped turn cancels: nothing below is left half done.
    if (stop.aborted) return { kind: 'cancelled' }
    this.stage(flight, { at: 'merge' })
    try {
      // By the commit, not the name: a commit made since the last check stays out, on the branch and on a branch
      // that IS the target alike (there the push names the commit that was reviewed and gated).
      const result = await this.git.fastForwardMerge(run.cwd, run.branch, run.target, run.push, run.head,
        session.openedRepo ? async () => {
          const reason = await bar()
          if (reason) throw new MergeRefusal(reason)
        } : undefined)
      return { kind: 'landed', result, gate, rebased }
    } catch (err) {
      const merge = err instanceof MergeRefusal ? (err.unknown ? ('unknown' as const) : err.merged ? ('unpushed' as const) : null) : null
      return { kind: 'refused', why: err instanceof Error ? err.message : String(err), gate, rebased, ...(merge ? { merge } : {}) }
    }
  }

  // ── A stack: the landings that wait share one check ───────────────

  /** Whether the batch would hold this landing for its end, asked with nothing recorded (`MergeReviewDeps.mayHold`). */
  private mayHold(session: SessionMeta): boolean {
    if (this.deps.pushesFirst?.(session)) return true
    if (this.deps.mayHold) return this.deps.mayHold(session)
    return !!this.deps.hold && !!session.masterId
  }

  /**
   * Whether a landing may share a check with others. Not one that fell out of a shared check (`alone`), a cancelled
   * one, a branch that is the target, a project thread's (its review is of one head on one base, and a rebase would
   * change the diff its reviewer read), or one its batch may hold for its end or pushes for another host's batch (a
   * hold names one checked commit, standing on the target alone).
   */
  private stacks(seat: Seat): boolean {
    const { session, flight, run } = seat
    return !flight.alone && !flight.cancel.signal.aborted && run.branch !== run.target && !projectLanding(session) && !this.mayHold(session)
  }

  /** A landing's own reads when its turn comes, before any git of it runs, as `land` makes them: a marked thread's
   *  access and link, the branch still at the head that was checked, and none of his commits to push. Why not, or null. */
  private async firstReads(seat: Seat): Promise<string | null> {
    const { session, run } = seat
    if (markedLanding(session)) {
      const barred = await this.markedBar(session)
      if (barred) return barred.replace(/^refused: /, '')
    }
    const moved = await this.movedSince(run)
    if (moved) return moved
    if (markedLanding(session) && run.push) {
      const ahead = await this.git.unpushedOn(run.cwd, run.target)
      if (ahead) return markedUnpushedWords(run.target, ahead).replace(/^refused: /, '')
    }
    return null
  }

  /**
   * The landing whose turn it is takes the landings waiting right behind it in its repo's line, and they share one
   * check (docs/agents/review-before-merge.md "Landings that wait share one check"). A landing used to wait for
   * every check ahead of it, one at a time: 63 of 131 sampled landings queued a median 10.5 minutes behind one other.
   *
   * In order, under the lock:
   * - Each landing's own first reads, as its own turn would make them (`firstReads`).
   * - Each is rebased onto the one before it, the first onto the target, in the gate's checkout and nowhere else
   *   (`tryRebase`): no branch moves and no thread's worktree is touched until the stack has landed. Each rebased
   *   commit must be the tree a plain merge of the checked head gives, as a lone landing's must. One that conflicts
   *   with the target is refused now, with the files. One that conflicts only with a landing ahead of it in the
   *   stack goes back to its place in line: if those land, its own turn refuses it; if they do not, it never did.
   * - The step runs once, on the top commit, in the gate's checkout pointed at it.
   * - Green: each landing's last reads (its branch still at the head that was checked, a marked thread's paths and
   *   access), then one fast-forward of the target to the top commit, which holds each landing's own commit, and one
   *   push. The target never rests on a commit the step did not run on. Each landing answers its own commit. Only
   *   then is each branch brought along to its commit, which is in the target by then; one that cannot be (work not
   *   committed in the way, a commit made meanwhile) has landed all the same, and its answer says what to do.
   * - Red, or a landing fell out after the check (it moved, was cancelled, may no longer land): nothing merges and no
   *   branch has moved. Each goes back to its place in line and lands by itself, as before this was built
   *   (`Flight.alone`), so the bad branch alone is held, by its own check and its own row.
   *
   * Null: this landing goes on by itself, as `land` does below the call (no one to take, or the stack was given up).
   */
  private async landStack(lead: Seat): Promise<Landing | null> {
    const { session, flight, run, step } = lead
    if (!this.stacks(lead)) return null
    const all = this.queue.line(lead.line)
    const picks: Seat[] = []
    for (const waiting of all.slice(all.findIndex((r) => r.owner === session.id) + 1)) {
      const seat = waiting.owner ? this.seats.get(waiting.owner) : undefined
      // The first run that cannot share ends it: the line's order holds, and nothing passes a batch's gate or release.
      if (!seat || seat.flight.stage.at !== 'queue' || !this.stacks(seat) || seat.step !== step || seat.run.cwd !== run.cwd || seat.run.target !== run.target || seat.run.push !== run.push) break
      picks.push(seat)
      if (picks.length === STACK_MAX - 1) break
    }
    if (!picks.length) return null
    const stop = flight.cancel.signal
    const members: Member[] = []
    let tree: string
    let trees: string
    let onto: string
    try {
      // A landing that cannot go on takes no one with it: its own turn, below, says why.
      if (await this.firstReads(lead)) return null
      trees = await this.git.treesDirOf(this.treesRoot, run.cwd)
      const dir = (tree = join(trees, 'gate'))
      onto = await this.git.headOf(run.cwd, run.target)
      const at = onto
      const first = await this.oneAtATime(trees, () => this.git.tryRebase(run.cwd, dir, run.branch, run.target, run.head, at))
      members.push({ seat: lead, rider: null, from: run.head, head: first.head, base: onto })
    } catch {
      return null
    }
    if (stop.aborted || this.closed) return null
    const riders = new Map(this.queue.take(lead.line, session.id, picks.map((seat) => seat.session.id)).map((rider) => [rider.owner, rider]))
    lead.riders = [...riders.values()]
    const since = this.now()
    /** Out of the stack and back in its place in line, where its own turn decides. */
    const back = (seat: Seat, rider: Rider, alone: boolean): void => {
      if (!rider.riding) return
      if (alone) seat.flight.alone = true
      if (!seat.flight.cancel.signal.aborted) this.stage(seat.flight, { at: 'queue', since, ahead: [`land ${run.branch}`] })
      rider.back()
    }
    for (const seat of picks) {
      const rider = riders.get(seat.session.id)
      // It left the line in the instant before it was taken.
      if (!rider) continue
      this.stage(seat.flight, { at: 'gate', step, since })
      if (seat.flight.cancel.signal.aborted) {
        rider.done({ kind: 'cancelled' } satisfies Landing)
        continue
      }
      const below = members[members.length - 1].head
      try {
        const why = await this.firstReads(seat)
        if (why) {
          rider.done({ kind: 'refused', why, gate: null, rebased: false } satisfies Landing)
          continue
        }
        const rebased = await this.oneAtATime(trees, () => this.git.tryRebase(run.cwd, tree, seat.run.branch, seat.run.target, seat.run.head, below))
        members.push({ seat, rider, from: seat.run.head, head: rebased.head, base: below })
      } catch (err) {
        const refusal = err instanceof MergeRefusal && (err.conflicts?.length || err.flattened) ? err : null
        // Against the target itself it is refused now; against a landing ahead of it in the stack it waits for that one to land.
        const own = !refusal ? null : below === onto ? refusal : await this.oneAtATime(trees, () => this.git.tryRebase(run.cwd, tree, seat.run.branch, seat.run.target, seat.run.head, onto)).then(() => null, (alone: unknown) => (alone instanceof MergeRefusal && (alone.conflicts?.length || alone.flattened) ? alone : null))
        if (own) rider.done({ kind: 'refused', why: own.message, gate: null, rebased: false } satisfies Landing)
        else back(seat, rider, false)
      }
    }
    if (members.length < 2) return null
    const top = members[members.length - 1]
    // One member cancelled stops the check all of them share: the rest stack again without it.
    const shared = new AbortController()
    const offs = members.map((m) => {
      const signal = m.seat.flight.cancel.signal
      const abort = (): void => shared.abort()
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
      return () => signal.removeEventListener('abort', abort)
    })
    /** The stack is given up: each landing it still holds goes back to its place, a cancelled one ends cancelled,
     *  and the landing whose turn it is goes on by itself (null) unless it was cancelled. `alone`: the check ran and
     *  the stack failed it, so each lands by itself from here. */
    const giveUp = (alone: boolean): Landing | null => {
      for (const m of members) {
        if (alone) m.seat.flight.alone = true
        if (!m.rider) continue
        if (m.seat.flight.cancel.signal.aborted) m.rider.done({ kind: 'cancelled' } satisfies Landing)
        else back(m.seat, m.rider, alone)
      }
      return stop.aborted ? { kind: 'cancelled' } : null
    }
    /** One member ends here with its own answer, and the stack is given up around it. */
    const fall = (m: Member, landing: Landing): Landing | null => {
      m.rider?.done(landing)
      const rest = giveUp(false)
      return m.rider ? rest : landing
    }
    try {
      try {
        await this.oneAtATime(trees, () => this.git.treeAt(run.cwd, tree, top.head, lead.cwd))
      } catch {
        return giveUp(false)
      }
      // The checkout took a while, and the step runs each branch's own scripts as the app: a marked thread's access and link, again.
      for (const m of members) {
        if (shared.signal.aborted || this.closed) return giveUp(false)
        const barred = markedLanding(m.seat.session) ? await this.markedBar(m.seat.session) : null
        if (barred) return fall(m, { kind: 'refused', why: barred.replace(/^refused: /, ''), gate: null, rebased: false })
      }
      if (shared.signal.aborted || this.closed) return giveUp(false)
      // Each landing's line says what runs: the guards are known only now, from the checkout of the top commit.
      if (this.guarded(step, tree)) for (const m of members) if (m.seat.flight.stage.at === 'gate') this.stage(m.seat.flight, { ...m.seat.flight.stage, guards: true })
      const gate = await this.gate(session, { branch: run.branch, base: onto, cwd: run.cwd, target: run.target }, step, tree, top.head, shared.signal, true)
      // Cut short, or run on a checkout that did not stay the commit: no verdict on any of them.
      if (!gate || gate.off) return giveUp(false)
      // Red on the target too, and nothing else red: no member's fault. Each is held in its own words and row, as a
      // landing by itself would be, and none is checked again for a fault its branch cannot fix.
      if (!gate.ok && gate.notOurs && gate.redGuards) {
        const { result, there } = gate.redGuards
        let lead: Landing | null = null
        for (const m of members) {
          const red = guardsRed(m.seat.run.branch, run.target, result, there)
          const notice: GateNotice = { step: 'gate', branch: m.seat.run.branch, ok: false, log: result.log, at: this.now(), detail: `guards: ${red.detail}` }
          if (!this.closed) this.deps.registry.append(m.seat.session.id, { type: 'notice', kind: 'gate', message: gateLine(notice), gate: notice })
          const landing: Landing = { kind: 'gate', gate: { ok: false, line: red.line, ms: gate.ms, quote: gate.quote, what: 'guards', notOurs: run.target }, rebased: false }
          if (m.rider) m.rider.done(landing)
          else lead = landing
        }
        return lead
      }
      if (!gate.ok) {
        for (const m of members) m.seat.flight.fellBack = members.length
        return giveUp(true)
      }
      for (const m of members) {
        if (m.seat.flight.cancel.signal.aborted || this.closed) return giveUp(false)
        let why: string | null
        try {
          why = await this.lastReads(m)
        } catch (err) {
          why = err instanceof Error ? err.message : String(err)
        }
        if (why) return fall(m, { kind: 'refused', why, gate: { ...gate, line: gateLine({ step, branch: m.seat.run.branch, ok: true, log: gate.row ?? '', at: this.now() }) }, rebased: false })
      }
      // The last place a cancel, a close or a batch's new rule stops it, with no await between here and the merge's
      // start: nothing below is left half done. A batch that now lands all at once holds its own, by its own landing.
      if (shared.signal.aborted || this.closed || members.some((m) => this.mayHold(m.seat.session))) return giveUp(false)
      // Each landing's green row is written once its commit is in the target (`rowed`): a merge refused with nothing
      // merged sends them back in line, to be checked again.
      const verdicts = new Map(members.map((m) => [m, { ...gate, line: gateLine({ step, branch: m.seat.run.branch, ok: true, log: gate.row ?? '', at: this.now() }) } satisfies GateVerdict]))
      const rowed = (): void => {
        for (const m of members) this.gateRow(m.seat.session.id, step, m.seat.run.branch, gate.row ?? '')
      }
      for (const m of members) this.stage(m.seat.flight, { at: 'merge' })
      let landings: Map<Member, Landing>
      try {
        // One move of the target, to the commit the step ran on, which holds each landing's own commit; by the commit, never a name.
        const result = await this.git.fastForwardMerge(run.cwd, top.seat.run.branch, run.target, run.push, top.head)
        rowed()
        landings = new Map()
        for (const m of members) {
          let left: string | undefined
          // Its commit is in the target: its branch and worktree may follow now. One that cannot has landed all the same.
          if (m.head !== m.from) {
            try {
              await this.git.bringAlong(m.seat.cwd, m.seat.run.branch, run.target, m.from, m.head)
            } catch (err) {
              left = firstSentence(err instanceof Error ? err.message : String(err)).replace(/[.;:]$/, '')
            }
          }
          m.seat.run.head = m.head
          m.seat.run.base = m.base
          landings.set(m, { kind: 'landed', result: { sha: m.head, merged: result.merged, pushed: result.pushed }, gate: verdicts.get(m)!, rebased: m.head !== m.from, stack: { size: members.length, top: top.head, ...(left ? { left } : {}) } })
        }
      } catch (err) {
        const merge = err instanceof MergeRefusal ? (err.unknown ? ('unknown' as const) : err.merged ? ('unpushed' as const) : null) : null
        // Nothing merged because the target moved under the stack (a push of his, Merge anyway): one race refuses no one.
        // Each goes back in line and is rebased again at its turn, the one whose turn it was by itself now. Any other
        // refusal with the target where the stack left it (the project checkout dirty or on another branch) would refuse
        // each of them again after a check of its own: it is each one's answer now, and costs no check more.
        if (!merge && (await this.git.headOf(run.cwd, run.target).then((at) => at !== onto, () => false))) {
          console.warn(`[landing] the target moved under a stack of ${members.length} on ${run.target} (${err instanceof Error ? err.message : String(err)}): back in line`)
          this.stage(flight, { at: 'gate', step, since: this.now() })
          return giveUp(false)
        }
        // A check that passed rows only where its commit went in; refused with nothing merged, it lands no row.
        if (merge) rowed()
        const why = err instanceof Error ? err.message : String(err)
        landings = new Map(members.map((m) => [m, { kind: 'refused', why: m === top ? why : `${why} (${m.seat.run.branch} was stacked under ${top.seat.run.branch} and shares that merge: ${members.length} waiting landings went as one.)`, gate: verdicts.get(m)!, rebased: false, ...(merge ? { merge } : {}) } satisfies Landing]))
      }
      for (const m of members) if (m.rider) m.rider.done(landings.get(m)!)
      return landings.get(members[0])!
    } finally {
      for (const off of offs) off()
    }
  }

  /** A stack member's reads after the check passed, as `land` makes them: its branch still at the head that was
   *  checked, and for a marked thread the paths of its own change (against the member below it) and its access. */
  private async lastReads(m: Member): Promise<string | null> {
    const { session, run } = m.seat
    const moved = await this.movedSince(run)
    if (moved) return moved
    if (!markedLanding(session)) return null
    const kept = await this.harnessFiles(run.cwd, m.base, m.head)
    if (kept.length) return landsNoHarnessFiles(run.branch, run.target, kept).replace(/^refused: /, '')
    return (await this.markedBar(session))?.replace(/^refused: /, '') ?? null
  }

  /**
   * What a commit changes that a marked code thread lands none of (docs/agents/workspace-links.md "What a marked
   * thread keeps"), by git's own unquoted paths (`changedPaths`).
   */
  private async harnessFiles(cwd: string, target: string, head: string): Promise<string[]> {
    return harnessConfigFiles(await this.git.changedPaths(cwd, target, head))
  }

  /** Why a marked code thread may not land now, read live (docs/agents/workspace-links.md "What a marked thread
   *  keeps"): below full access the landing would run its branch's scripts and push past his approvals, and once its
   *  code workspace is no longer linked to the job that started it (or never was) nothing of it lands. Null when it
   *  may. The access is the registry's as it stands now, and the meta the call was made with must be full too. */
  private async markedBar(session: SessionMeta): Promise<string | null> {
    const below = (): boolean => session.permission !== 'auto' || (this.deps.registry.get(session.id) ?? session).permission !== 'auto'
    if (below()) return MARKED_LANDS_AT_FULL_ACCESS
    if (session.openedRepo) {
      if (!this.deps.registry.checkOpenedRepo) return 'refused: cannot confirm this job and repo.'
      try { await this.deps.registry.checkOpenedRepo(session) }
      catch (error) { return `refused: ${error instanceof Error ? error.message : String(error)}` }
      return below() ? MARKED_LANDS_AT_FULL_ACCESS : null
    }
    const unlinked = (await this.deps.linked?.(this.deps.registry.get(session.id) ?? session)) ?? null
    if (unlinked) return unlinked
    // The link read can wait on the job's host: the access is read again after it.
    return below() ? MARKED_LANDS_AT_FULL_ACCESS : null
  }

  /** A landing merges the head it reviewed and gated, and no other. The
   *  thread is free while its landing runs (a steer takes the call away),
   *  so it can commit to the branch meanwhile; those commits would land
   *  unseen. Null when the branch is where the landing left it, else why
   *  not. A branch that IS the target has no head of its own to hold. */
  private async movedSince(run: ReviewRun): Promise<string | null> {
    if (run.branch === run.target) return null
    let head: string
    try {
      head = await this.git.headOf(run.cwd, run.branch)
    } catch (err) {
      return `could not read ${run.branch}'s head before the merge (${err instanceof Error ? err.message : String(err)}); nothing was merged`
    }
    if (head === run.head) return null
    return `${run.branch} moved while it was landing (${run.head.slice(0, 10)} when the landing read it, ${head.slice(0, 10)} now), so the newer commits were not reviewed or gated. Nothing was merged. Call ${MERGE_BRANCH_TOOL_NAME} again to land the new head.`
  }

  /** The target moved since the branch forked: rebase the branch (under
   *  the lock, so the target cannot move again) and move the run's head and
   *  base with it. The rebase runs in the app's own checkout of the head,
   *  and the branch and its worktree are then brought to its result
   *  (`rebaseOnto`): the head the run takes is the commit that rebase made,
   *  never the branch read by name afterwards. A branch that IS the target
   *  has nothing to rebase. True when a rebase ran. `checked`: the
   *  landing's own call, which lands only the head it reviewed and gated;
   *  Merge anyway takes the branch as it stands. */
  private async rebaseIfMoved(run: ReviewRun, cwd: string, checked = false): Promise<boolean> {
    if (run.branch === run.target) return false
    if (!(await this.git.targetMoved(run.cwd, run.branch, run.target))) return false
    const trees = await this.git.treesDirOf(this.treesRoot, run.cwd)
    const { head, base, rebased, from } = await this.oneAtATime(trees, () =>
      this.git.rebaseOnto(cwd, run.branch, run.target, { tree: join(trees, 'gate'), ...(checked ? { from: run.head } : {}) })
    )
    // A rebase began from the head it was given; with nothing to rebase, the
    // head it read is the branch as the thread itself left it.
    const began = rebased ? from : head
    if (checked && began && began !== run.head) {
      throw new MergeRefusal(`${run.branch} moved while it was landing (${run.head.slice(0, 10)} when the landing read it, ${began.slice(0, 10)} when the rebase began), so the newer commits were not reviewed or gated. ${rebased ? `It is rebased onto ${run.target}; nothing` : 'Nothing'} was merged. Call ${MERGE_BRANCH_TOOL_NAME} again to land the new head.`)
    }
    run.head = head
    run.base = base
    if (run.state !== 'done') this.save(run)
    return rebased
  }

  // ── the gate ─────────────────────────────────────────────────────────

  /** The step a caller gets: typecheck for a batch child (the repo's guards run beside it, `guarded`), the commit tier otherwise. */
  static stepFor(session: Pick<SessionMeta, 'masterId'>): GateStep {
    return session.masterId ? 'typecheck' : 'gate'
  }

  /** Where the branch is checked out: the thread's directory when that is
   *  the branch, else its worktree; the project checkout when the branch IS
   *  the target. Null when nowhere. It is brought along after a rebase, and
   *  its node_modules serve the app's own checkouts; no step runs there. */
  private async branchTree(session: SessionMeta, run: Pick<ReviewRun, 'branch' | 'target' | 'cwd'>): Promise<string | null> {
    if (run.branch === run.target) return run.cwd
    const cwd = session.openedRepo?.cwd ?? session.cwd
    if ((await this.git.branchOf(cwd)) === run.branch) return cwd
    return this.git.worktreeOf(run.cwd, run.branch)
  }

  /** Does this landing run the repo's guards beside its step? A batch thread's (its step is the typecheck), in a
   *  repo whose commit declares them; a thread outside a batch runs the commit tier, which holds the guards row. */
  private guarded(step: GateStep, tree: string): boolean {
    return step === 'typecheck' && this.declaresGuards(tree)
  }

  /** Runs the branch's gate step in `cwd`, the app's own checkout of `sha`
   *  (the caller holds the landing lock), and lands its row once the checkout is read to still be that commit; the
   *  caller words the text from the verdict. Where the commit declares guards, a batch thread's typecheck has them
   *  beside it, both at once in this one turn of the queue (the gate runs the two rows side by side the same way):
   *  both run to their end, so one answer names every break. Red guards land a row of their own (a `gate` row
   *  that failed at guards: the gate's guards row is what ran); green, they are a line at the end of the typecheck
   *  row's log, since "Gate passed" would say the whole gate ran. `stop` aborting ends the run: a run cut short is
   *  no verdict and lands no row (null). `shared`: a check several waiting landings share (`landStack`) lands no row
   *  here; its green typecheck row's log is the verdict's `row`, which each landing rows as its own once it lands. */
  private async gate(session: SessionMeta, run: Pick<ReviewRun, 'branch' | 'base' | 'cwd' | 'target'>, step: GateStep, cwd: string, sha: string, stop?: AbortSignal, shared = false): Promise<GateVerdict | null> {
    const signal = stop ? AbortSignal.any([stop, this.closing.signal]) : this.closing.signal
    const guarded = this.guarded(step, cwd)
    const steps: RunStep[] = guarded ? [step, 'guards'] : [step]
    const began = this.now()
    const [results, dropped] = await Promise.all([
      // The landing's own steps: a green typecheck in this checkout of the commit about to land leaves its typecheck
      // seed for new worktrees (gateRun.ts `seed`); the guards run no typecheck.
      Promise.all(steps.map((s) => this.runGate({ cwd, step: s, branch: run.branch, since: s === 'gate' ? run.base : undefined, ...(s === 'guards' ? {} : { seed: true }), signal }))),
      // A branch whose commit has no guards where its target does took them out itself: said, never silent.
      step === 'typecheck' && !guarded && run.base ? this.git.guardsAt(run.cwd, run.base).catch(() => false) : Promise.resolve(false)
    ])
    if (stop?.aborted || this.closed) return null
    const guards = steps.indexOf('guards')
    // A red guard is run once more on the target, with the same dependencies: red there too, it is not the branch's.
    const there = guards >= 0 && !results[guards].ok ? await this.guardsOnTarget(run, cwd, signal) : null
    if (stop?.aborted || this.closed) return null
    // Side by side, the pair took as long as the clock says; alone, the step's own time is the row's.
    const ms = results.length > 1 ? Math.max(this.now() - began, ...results.map((r) => r.ms)) : results[0].ms
    const ran = steps.join(' and ')
    const ok = results.every((r) => r.ok)
    const note = dropped ? `The guards did not run: this branch takes out the \`guards\` script that ${run.target}'s package.json has.` : undefined
    // The checkout is the app's own and the lock is held, so nothing should have touched it while the step ran; it
    // is read once more all the same (its commit, its tracked files) before a pass is published. A pass on anything
    // else judged nothing: it lands no row, and the landing's refusal says why.
    const off = ok ? await this.git.treeMoved(cwd, sha) : null
    if (off) return { ok: false, off, line: '', ms, quote: '', what: ran }
    const red = guards >= 0 && !results[guards].ok ? guardsRed(run.branch, run.target, results[guards], there) : null
    // A check several landings share (`landStack`) lands no row here, after its runs and before any notice. Green: each
    // landing rows its own once the stack lands (`row`). Red: no landing's verdict, since any member may be at fault
    // (each is then checked by itself), unless the only red is the guards and they are red on the target too: then it
    // is no member's fault, and each is held with the target's words (`redGuards`), never checked again for it.
    if (shared) {
      const beside = guards >= 0 && results[guards].ok ? `\nguards passed in ${fmtMs(results[guards].ms)}` : note ? `\n${note}` : ''
      if (ok) return { ok, line: '', ms, quote: '', what: ran, row: `${results[0].log}${beside}` }
      const onlyGuards = guards >= 0 && results.every((r, i) => r.ok || i === guards)
      if (onlyGuards && red?.notOurs) return { ok, line: '', ms, quote: logTail(results[guards].log, GATE_TEXT_TAIL), what: 'guards', notOurs: run.target, redGuards: { result: results[guards], there } }
      return { ok, line: '', ms, quote: '', what: ran }
    }
    const notices = results.map((result, i): GateNotice => {
      if (i === guards) return { step: 'gate', branch: run.branch, ok: result.ok, log: result.log, at: this.now(), ...(red ? { detail: `guards: ${red.detail}` } : {}) }
      const as = steps[i] as GateStep
      const beside = result.ok && guards >= 0 && results[guards].ok ? `\nguards passed in ${fmtMs(results[guards].ms)}` : note ? `\n${note}` : ''
      return { step: as, branch: run.branch, ok: result.ok, log: `${result.log}${beside}`, at: this.now(), ...(result.ok ? {} : { detail: gateFailureDetail(as, result.log, result.firstError) }) }
    })
    if (!this.closed)
      for (const [i, notice] of notices.entries()) {
        if (i === guards && notice.ok) continue
        this.deps.registry.append(session.id, { type: 'notice', kind: 'gate', message: gateLine(notice), gate: notice })
      }
    if (results.length === 1) return { ok, line: gateLine(notices[0]), ms, quote: logTail(results[0].log, GATE_TEXT_TAIL), what: ran, ...(note ? { note } : {}) }
    if (ok) return { ok, line: `Typecheck and guards passed on ${run.branch}`, ms, quote: '', what: ran }
    // What failed, each by its name and its own lines: a red guard by the test that failed, never only "the gate".
    const failed = results.map((result, i) => ({ result, step: steps[i], notice: notices[i] })).filter((r) => !r.result.ok)
    const said = (r: (typeof failed)[number]): string => (r.step === 'guards' && red ? red.line : gateLine(r.notice))
    const quoteOf = (r: (typeof failed)[number]): string => logTail(r.result.log, GATE_TEXT_TAIL) + (r.step === 'guards' && red?.also ? `\n${red.also}` : '')
    // Red on the target too, and nothing else red: the whole hold is the target's.
    const notOurs = red?.notOurs && failed.length === 1 ? run.target : undefined
    return {
      ok,
      line: failed.map((r, i) => (i ? lowerFirst(said(r)) : said(r))).join('; '),
      ms,
      quote: failed.map((r) => (failed.length > 1 ? `${r.step}:\n` : '') + quoteOf(r)).join('\n\n'),
      what: failed.map((r) => r.step).join(' and '),
      ...(notOurs ? { notOurs } : {})
    }
  }

  /** The guards run on the target's own commit (the landing's base: under the lock it is the target's head), in an
   *  app checkout of its own beside the gate's, with the same dependencies. Its result when red there too; null when
   *  green, when the target declares none, or when it could not be checked out (then the branch's words stand). */
  private async guardsOnTarget(run: Pick<ReviewRun, 'base' | 'cwd' | 'target'>, tree: string, signal: AbortSignal): Promise<GateRunResult | null> {
    // A run that never read its base (a hold from before, the branch that is the target) has no target commit to run.
    const base = run.base
    if (!base) return null
    const trees = dirname(tree)
    const dir = join(trees, 'target')
    try {
      await this.oneAtATime(trees, () => this.git.treeAt(run.cwd, dir, base, tree))
    } catch {
      return null
    }
    if (signal.aborted || !this.declaresGuards(dir)) return null
    const result = await this.runGate({ cwd: dir, step: 'guards', branch: run.target, signal })
    return result.ok || signal.aborted ? null : result
  }

  /** The green gate row of a landing that passed in a shared check, and its line. */
  private gateRow(sessionId: string, step: GateStep, branch: string, log: string): string {
    const notice: GateNotice = { step, branch, ok: true, log, at: this.now() }
    if (!this.closed) this.deps.registry.append(sessionId, { type: 'notice', kind: 'gate', message: gateLine(notice), gate: notice })
    return gateLine(notice)
  }

  private heldText(run: ReviewRun): string {
    return `HELD: ${reviewLine(this.notice(run, 'held', false, false), label(run.provider, run.model))}. Address these before merging, then call ${MERGE_BRANCH_TOOL_NAME} again (the next call reviews the new head).${this.findingsText('Blocking findings', run.blocking)}${run.minor.length ? this.findingsText('Minor findings (not blocking)', run.minor) : ''}\nThe user can merge anyway from the review card in the thread.`
  }

  private findingsText(title: string, list: ReviewFinding[]): string {
    return `\n\n${title}:\n${list
      .map((f, i) => `${i + 1}. ${f.file}${f.line ? `:${f.line}` : ''}${f.verdict ? ` [${f.verdict}]` : ''} — ${f.summary}${f.failure_scenario ? `\n   Failure: ${f.failure_scenario}` : ''}`)
      .join('\n')}`
  }

  private notice(run: ReviewRun, outcome: ReviewNotice['outcome'], merged: boolean, pushed: boolean, reason?: string, unpushed = false): ReviewNotice {
    return {
      runId: run.runId,
      ...(run.reviewerId ? { reviewerId: run.reviewerId } : {}),
      provider: run.provider,
      model: run.model,
      outcome,
      branch: run.branch,
      target: run.target,
      blocking: run.blocking,
      minor: run.minor,
      merged,
      pushed,
      ...(unpushed ? { unpushed: true } : {}),
      ...(reason ? { reason } : {}),
      minutes: run.maxMinutes
    }
  }

  private row(sessionId: string, run: ReviewRun, outcome: ReviewNotice['outcome'], merged: boolean, pushed = false, reason?: string, unpushed = false): ReviewNotice {
    const notice = this.notice(run, outcome, merged, pushed, reason, unpushed)
    if (!this.closed) this.deps.registry.append(sessionId, {
      type: 'notice',
      kind: 'review',
      message: reviewLine(notice, label(run.provider, run.model)),
      review: notice
    })
    return notice
  }
}

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1)

/** A red guards run in a landing's words: "Guards failed on feature: scripts/x.test.ts > the rule it holds, and 1
 *  more". The tests are the ones the gate listed from vitest's report (`failedTestsOf`); a run that listed none (a
 *  guard file that did not run, a tool that would not start) says the gate's own line for it (`gateFailureDetail`,
 *  without the row's name said twice). With the target's run (`there`, red too): the tests red on the branch alone
 *  are the branch's; none such, and the fault is the target's or the host's ("and on master too"). */
function guardsRed(branch: string, target: string, result: GateRunResult, there: GateRunResult | null): { line: string; detail: string; notOurs: boolean; also?: string } {
  const tests = failedTestsOf(result.log)
  const theirs = there ? failedTestsOf(there.log) : []
  const own = there ? tests.filter((t) => !theirs.includes(t)) : tests
  const named = (list: string[]): string => `${list[0]}${list.length > 1 ? `, and ${list.length - 1} more` : ''}`
  // Guard files that ran no test on the branch and did on the target (a file it deleted) are its own fault, named or not.
  const unrun = (r: GateRunResult): string => /files ran no test: (.+?)\.(?: A rule file|$)/m.exec(r.log)?.[1] ?? ''
  if (there && !own.length && (!unrun(result) || unrun(result) === unrun(there))) {
    const detail = `red on ${target} too: ${tests.length ? named(tests) : plainDetail(there)}`
    return { line: `Guards failed on ${branch} and on ${target} too: ${tests.length ? named(tests) : plainDetail(result)}`, detail, notOurs: true }
  }
  const detail = own.length ? named(own) : plainDetail(result)
  const also = there ? `Also red on ${target}, so not this branch's: ${theirs.length ? theirs.join(', ') : plainDetail(there)}.` : undefined
  return { line: `Guards failed on ${branch}: ${detail}`, detail, notOurs: false, ...(also ? { also } : {}) }
}

function plainDetail(result: GateRunResult): string {
  const line = gateFailureDetail('gate', result.log, result.firstError).replace(/^guards: /, '')
  // A run that printed nothing to name: said as that, never as a bare "failed".
  return /^(?:guards )?failed$/.test(line) ? `the run printed no error (exit ${result.exitCode ?? 'by signal'})` : line
}

/** What a hold whose fault is the target's (or the host's dependencies') tells the thread: not to change its branch. */
function notOursWords(target: string): string {
  return `The same guards are red on ${target} itself, run with the same node_modules, so this is not this branch's fault: ${target} is red, or the project checkout's node_modules is stale (a pin moved: \`bun install\` there). Do not change your branch for it; tell your master.`
}

/** A landing row's one line: "Landing cancelled: feature into master". */
export function landingLine(n: LandingNotice): string {
  if (n.outcome === 'unpushed') return `Merged but not pushed: ${n.branch} into ${n.target}`
  if (n.outcome === 'unknown') return `Not known whether it merged: ${n.branch} into ${n.target}`
  return `Landing ${n.outcome}: ${n.branch} into ${n.target}`
}

/** The review checkouts a dead process left under this app's root (`<root>/<repo>/review-<run>`). Git forgets them at the repo's next `treeAt` (worktree prune). */
function sweepReviewTrees(root: string): void {
  try {
    for (const repo of readdirSync(root, { withFileTypes: true })) {
      if (!repo.isDirectory()) continue
      for (const tree of readdirSync(join(root, repo.name), { withFileTypes: true })) {
        if (tree.isDirectory() && tree.name.startsWith('review-')) void rm(join(root, repo.name, tree.name), { recursive: true, force: true }).catch(() => {})
      }
    }
  } catch {
    /* no root yet */
  }
}

function fmtMs(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`
}

/** Set by server/index.ts at boot; the app tools and the WS methods read it. */
let current: MergeReviews | null = null
export function setMergeReviews(m: MergeReviews | null): void {
  current = m
}
export function mergeReviews(): MergeReviews | null {
  return current
}

export { MergeRefusal }
