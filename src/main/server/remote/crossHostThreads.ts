import { softEffortFields } from '@shared/softEfforts'
import { randomUUID } from 'node:crypto'
import type { ManagedBy } from '@shared/computerKind'
import { nanoid } from 'nanoid'
import { MERGE_BRANCH_TOOL_NAME } from '@shared/review'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { deliverAsPerson } from '../deliver'
import { LIVE_STATUSES } from '@shared/session-lifecycle'
import { assertMayAnswer } from '@shared/addons'
import { isAbsolute, join } from 'node:path'
import type { ServerPush } from '@shared/contract'
import {
  CROSS_HOST_ATTACHMENTS_MAX,
  CROSS_HOST_CALL_MS,
  CROSS_HOST_DEFAULT_MAX_THREADS,
  CROSS_HOST_MAX_THREADS_CAP,
  CROSS_HOST_MAX_THREADS_PREFIX,
  CROSS_HOST_OFFER,
  START_ONCE,
  CROSS_HOST_REACH,
  CROSS_HOST_PRESS,
  START_AGAIN,
  CROSS_HOST_REPLY_MAX,
  CROSS_HOST_ROW_TEXT_MAX,
  CrossHostCallerSchema,
  ThreadAdoptArgsSchema,
  ThreadAnswerArgsSchema,
  ThreadArchiveArgsSchema,
  ThreadCheckArgsSchema,
  ThreadEventsArgsSchema,
  ThreadReadArgsSchema,
  ThreadRulesArgsSchema,
  ThreadJoinArgsSchema,
  type ThreadJoinResult,
  ThreadAskRuleArgsSchema,
  FleetArgsSchema,
  ClaimArgsSchema,
  TrialArgsSchema,
  TRIAL_OFFER,
  type TrialArgs,
  type ThreadAskRuleResult,
  encodeAgentId,
  ThreadInterruptArgsSchema,
  ThreadListArgsSchema,
  ThreadPauseArgsSchema,
  ThreadSendArgsSchema,
  ThreadSpawnArgsSchema,
  ThreadStartArgsSchema,
  ThreadWaitArgsSchema,
  CROSS_HOST_OWNER_PROTOCOL,
  CROSS_HOST_READS_PROTOCOL,
  isCrossHostPeerMethod,
  landingSubjects,
  type CrossHostCallParams,
  type CrossHostCaller,
  type CrossHostLanded,
  type CrossHostLanding,
  type CrossHostStatus,
  type CrossHostSettled,
  type CrossHostLandingResult,
  type CrossHostPeerMethod,
  type CrossHostThreadState,
  type FarPrototype,
  type ThreadCheckResult,
  type ThreadEventsResult,
  type ThreadReadResult,
  type ThreadPending,
  type ThreadSpawnArgs,
  type ThreadSpawnWork,
  type ThreadStartArgs,
  type ThreadStartResult,
  type ThreadWaitResult,
  type ThreadLink,
  type ThreadWork,
  type WorkCallResult,
  type WorkHome,
  type WorkProbeResult
} from '@shared/contract-crosshost'
import type { FleetThreads } from '../fleet/threads'
import type { FleetClaims } from '../fleet/claims'
import type { WorkspaceMeta } from '@shared/domain'
import { fencedSession, protectedBatchThread, sessionScopeOf, workspaceKindOf } from '@shared/work/ids'
import { ONE_KIND_WITHHELD } from '@shared/work/scope'
import type { EventRow, PermissionPolicy, SessionMeta, SessionStatus, UserTextBy } from '@shared/events'
import { opensRepo } from '@shared/openedRepos'
import { ForwardAskerSchema, type ForwardAsker } from '@shared/forwarding'
import { looksAtWork, showingCount, type LooksDoc } from '@shared/looks'
import { threadFact } from '../batchTimeline'
import type { EnsureLinkedArgs, ProjectLinkFacts } from '@shared/projectLinks'
import { folderName, namedRows, noCopyWords } from '../projectLinks'
import { inPlainFolder } from '../plainFolder'
import type { EnsureLinkedResult } from '@shared/wireSchemas'
import {
  OWN_HOST_ONLY,
  farMasterWords,
  latestTurnRows,
  pendingOf,
  pendingRows,
  todoProgress,
  toolLinesOf,
  turnTail,
  turnWords,
  waitForSettled,
  worktreeFor
} from '../orchestration'
import { attachmentDirsOf } from '../attachmentDir'
import { historyReads } from '../historyReadGate'
import { batches } from '../batch'
import { NO_MERGE_PREFIX } from '../landsNothing'
import { pushBranch as pushBranchToOrigin } from '../mergeBranch'
import { remapper, stripSlash, type HistoryMapping } from '../pathMap'
import { macHomeOf, rebaseMacHome, type PeerHomes } from './peerHomes'
import type { SessionRegistry } from '../sessions'
import type { CallerCap } from '../scheduler'
import type { HostTransport } from './hostLinks'
import { servePeerCall, type LinkRequest } from './peerCalls'
import { materialLineOf } from '@shared/forward'
import { builtInSector } from '@shared/work/sectors'
import { LINE_PREFIX, type KeptLine } from '../fleet/keptJobs'
import { homeOnly, writerNeedsPress, workspaceOfSession, workHomeOf, LINK_PULL_WAIT_MS, checkLinked, opensNow, readAnswer, readRefusal, linksOf, linkedWorkspaceName, reachConfirmed, scopeFactsOf, sideOf, WORK_OFF, workEnabled, wireJobOf, markedWireJob, type Reach, type Reader } from '../work/scope'
import { isWorker } from '../../worker'
import { briefAllowed, codeSideIs, jobLaterWords, LOST_JOB, noJobWords, taskChip, notItsProjectWords, notLinkedWords, ON_WORKER, unaskedWords, whyOf, type LinkSide } from '../work/links/rule'
import { completedTurn } from '../masterNews'
import { placedNotice } from '../placement'
import { CHECK_WORDS_MAX, cutWords, REPORT_WORDS_MAX } from '../replyCut'

/**
 * The serving side of threads started from another host (docs/box.md
 * "Threads across hosts"). Another host's thread.* call arrives either as
 * a `peer.call` push on the link this host's main process holds to it (the
 * Mac serving the box, the reverse RPC the Mac bridge uses,
 * remote/peerCalls.ts) or as an ordinary admin request on this host's
 * listener from the socket that host registered (the box serving the Mac);
 * `handle` serves both against this registry exactly as the local app
 * tools would: the thread is an ordinary thread here, listed under this
 * host the moment it is created, with the calling thread's permission.
 *
 *  - Only a saved host may call, and every later call must name a thread
 *    that host started or spawned here (`crossHost.owner.<sessionId>`): a
 *    host never reaches a thread of this host's own or another host's.
 *  - The caller names where it works (its project cwd); this host maps
 *    that onto its own checkout through its path map (the one the harness
 *    sync and the history import share: Mac paths → box paths, read in
 *    both directions, since a Mac path never matches the box side and the
 *    other way round) and the two work roots. When nothing is there, the
 *    thread starts in this host's work root and the result says so.
 *  - A spawned agent carries the calling thread's id as its parentId, so
 *    this host's fleet view shows it under the thread it lists over the
 *    link, and a settle is reported back (`crossHost.settled`, which wakes
 *    the calling thread the way a local child's settle would). A batch
 *    thread's merge_branch here asks its owner before the fast-forward
 *    (`crossHost.landing`): under all-at-once the branch is pushed to
 *    origin and held for the owner's end; otherwise the landing is
 *    reported after the merge so the owner's land step fetches it.
 *  - Admission: the Mac bridge's thread cap when this host has one
 *    (`admit`), else this host's own `crossHost.maxThreads.<envId>`.
 *  - Work (docs/agents/work.md "Scope"): a `thread.start` that carries
 *    `work` is a Work thread's ask. `start` makes a Work thread of this
 *    host's own Work workspace for that job (or a Work Chat for a Work
 *    Chat), or is refused: never a code thread. `probe` says whether such a
 *    thread would be kept a Work thread here; `call` goes to Work's own
 *    handler (work/peer.ts). A `thread.spawn` names no scope, so the caller
 *    refuses it for a Work thread before it is sent; and a Work thread here
 *    joins no batch on another host.
 */

/** Why this computer cannot take a thread of a job another one named: it has no such job, or the job has no sector to match it by. */
const noHomeWords = (job: WorkHome): string => (!job.sector && job.workspaceName ? homeOnly(job.workspaceName) : `this computer has no workspace for ${job.sector ?? 'that job'}`)
/** What a settle's reply carries at most (CrossHostSettledSchema): the reply's words, then a prototype's looks. */
const SETTLE_REPLY_MAX = 2_000
export const OWNER_PREFIX = 'crossHost.owner.'
export const STARTED_PREFIX = 'crossHost.started.'
/** A batch's start this host took and has not made yet, by its id: its caller and its brief, kept from the moment it
 *  arrives until the thread exists, so a restart in between makes it all the same. One refused in placement is kept
 *  with its reason (`refused`) until its owner has heard it once (`thread.list`, or the start sent again). */
export const STARTING_KEY = 'crossHost.starting'
/** An id its owner took out before this host made it: a start under it is refused (`thread.archive`). */
export const TOMB_PREFIX = 'crossHost.tomb.'
/** What a start under a tombstoned id is told. */
export const TOMB_WORDS = 'this start was taken out before it arrived (its batch archived it); nothing was started.'
/** How often a wait on a kept start looks whether its placement has ended. */
const PLACED_POLL_MS = 200
/** What a kept start taken out while it was placed is told, at its first send: no brief goes. */
export const TAKEN_OUT_WORDS = 'this start was taken out while it was placed (its batch archived it); no brief was sent.'
/** `from`: the computer that handed the call over, when it was not the caller's own (the box carried it): a job's home is asked by that link. */
type StartingEntry = { caller: CrossHostCaller; args: ThreadStartArgs; at: number; from?: string; refused?: string; heard?: true; doing?: string }
/** Between a settle and the report, so a thread that goes straight into its next queued turn is not announced twice. */
const SETTLE_DEBOUNCE_MS = 300
/** How many lines a host holds for an owner it cannot reach. */
const UNSAID_MAX = 200
/** Where the lines not yet told are kept, so a restart loses none (the settings table, `{ [owner]: CrossHostStatus[] }`). */
export const UNSAID_KEY = 'crossHost.unsaid'
/** How long after a line could not be told it is tried again. */
const UNSAID_RETRY_MS = 30_000
/** How long a thread's lines wait for its owner to finish taking it into the batch (a join whose answer was lost waits
 *  for the next one) before they are dropped as of a thread it will never take. */
const UNSAID_JOIN_WAIT_MS = 24 * 60 * 60_000
/** The builds this host started from a thread another host owns, owed word to that owner (crossHost.child). */
const CHILDREN_OWED = 'crossHost.childrenOwed'
interface OwedChild {
  owner: string
  starterId: string
  sessionId: string
  masterId: string
}
/** Where a landing's word owed to its owner waits (a confirm or a withdraw whose send failed): sent once the link is back. */
const OWED_LANDINGS = 'crossHost.owedLandings'
/** What each owner host last said it knows (`CrossHostCaller.protocol`), kept across a restart: a landing asks it in
 *  the words it knows (a provisional `hold`, else the older `ask`). */
const OWNER_PROTOCOLS = 'crossHost.ownerProtocols'

export interface CrossHostThreadsDeps {
  /** thread.trial: a model-test attempt run here for the computer that keeps the tests (modelTests/runner.ts `guest*`). */
  trials?: { serve(from: string, args: TrialArgs): Promise<unknown> }
  /** thread.fleet: his computers' threads, read inside the reader's fence (lane N2). */
  fleet?: Pick<FleetThreads, 'serve'>
  /** thread.claim: the branch claims, on the box alone. */
  claims?: () => FleetClaims | null
  /** This Mac's own environment id. */
  environmentId: string
  /** A prototype's looks as this host holds them (looks.ts `held`): what a far master's batch judges it by. */
  looks?: (sessionId: string) => LooksDoc | null
  /** What a report's or a prototype's settle carries to its owner, as a local one's does (orchestration.ts `farSettleLines`). */
  settleLines?: (meta: SessionMeta) => string
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
    settingsWithPrefix?(prefix: string): Map<string, string>
  }
  registry: Pick<
    SessionRegistry,
    | 'create'
    | 'startWith'
    | 'send'
    | 'get'
    | 'eventsRange'
    | 'lastEvents'
    | 'interrupt'
    | 'answer'
    | 'approve'
    | 'lastActivityAt'
    | 'subscribe'
    | 'onMeta'
    | 'onEvent'
    | 'listProjects'
    | 'list'
    | 'hasCompletedTurn'
    | 'hasUserText'
    | 'lastTurnStopped'
    | 'turnStartedBy'
  > &
    Partial<Pick<SessionRegistry, 'listRaw' | 'pauseRun' | 'resumePausedRun' | 'masterArchive' | 'setArchived' | 'setBatchMembership' | 'leaveBatch' | 'titleFromTask' | 'stopSubtree' | 'listWorkspaces' | 'delete' | 'resumesItself' | 'onResumeEnded' | 'limitStopId' | 'masterRules' | 'batchChildren' | 'queueAdd' | 'queueSteer' | 'queueList' | 'steerOutcome' | 'setLinkPull' | 'withJobLinks' | 'admitThreadWrite' | 'projectSites' | 'projectMovePeer' | 'plainBlockOf' | 'lateJobOf' | 'append'>>
  /** The saved hosts (remote.environments), by id and name. */
  environments: () => { id: string; name: string }[]
  /** This computer's own name, for words read on another one. */
  selfName?: () => string
  /** Whether this host is a worker (worker.ts); a test's own word. */
  worker?: () => boolean
  /** How to send on the link to a host, while it is up: the reply path of a `peer.call` served here. */
  link: (envId: string) => LinkRequest | null
  /** How a report reaches the owner of a thread here, whichever way its socket runs (remote/hostLinks.ts); absent: the link alone. */
  links?: HostTransport
  /** The live registration or the pinned link to the box, checked before saving a Work start for replay. */
  trustWorkStarter?: (from: string) => boolean
  /** This Mac's path map: its own paths → the box's (remote/harnessSync.ts pathMap). */
  pathMap: () => HistoryMapping
  /** Where this Mac's checkouts live (workRoot.ts). */
  workRoot: () => string
  /** Each computer's home as it named it (peerHomes.ts), and this host's own: a caller's paths map from its home. */
  homes?: Pick<PeerHomes, 'of'>
  home?: () => string
  exists?: (path: string) => boolean
  worktree?: typeof worktreeFor
  log?: (line: string) => void
  /**
   * The Mac bridge's thread cap (macBridge.ts maxThreadsOf, `macBridge.maxThreads.<envId>`), in place of this host's
   * own: a start past it waits in line here (`callerCap`); a cap of 0 refuses it.
   */
  maxThreads?: (envId: string) => number
  /** Whether this computer and the caller are both his own (server/index.ts `hisOwn`): then no cap but this computer's own running cap. */
  ownCaller?: (envId: string) => boolean
  /** Who manages this computer, when the box marks it managed (devices/managedFence.ts): a cap of 0 for every caller. */
  managed?: () => ManagedBy | null
  /** The directories a thread's attachments may sit in (attachmentDir.ts); tests pass their own. */
  attachmentDirs?: (meta: SessionMeta) => string[]
  /** Push a branch to origin before it is held for the owner's end (mergeBranch.ts). */
  pushBranch?: (cwd: string, branch: string, head?: string) => Promise<void>
  /**
   * Find or create this host's copy of the caller's project (projectLinks.ts
   * `ensureLinked`): a start that carries the caller's project facts lands in
   * that copy. Absent, or no copy: the path logic decides as before.
   */
  ensureLinked?: (args: EnsureLinkedArgs, from?: { cloning?: (words: string) => void }) => Promise<EnsureLinkedResult>
  /** A start again (startAgain.ts `startFromWip`): the project checkout made into a worktree of another thread's work
   *  the box keeps; the cwd and that thread's notes. Absent: a start with `wip` is refused. */
  startFromWip?: (wip: NonNullable<ThreadStartArgs['wip']>, repo: string) => Promise<{ cwd: string; notes: string | null }>
  /** A started thread's notes, written as its first (threadNotes.ts `write`). */
  seedNotes?: (sessionId: string, text: string) => void
  /** A thread's digest and project name for thread.read (mirror.ts cappedThreadDigest); absent: thread.read is refused. */
  digest?: (meta: SessionMeta) => { digest: string; projectName: string | null }
  /** Where a thread's landing stands while merge_branch still runs for it, else null (mergeReview.ts `landing`): read only. */
  landing?: (sessionId: string) => string | null
  /**
   * Calls the box carries from another of his computers (shared/forwarding.ts): whether a host is the box that carries
   * them to this one, and this host's terms for the asker (its kind, the giver's switch, the Mac bridge policy this host
   * gives the asker, never the box's). Absent: none is taken. The thread counts against the asker's cap here.
   */
  forwarded?: {
    carrier: (from: string) => boolean
    terms: (asker: ForwardAsker, permission: PermissionPolicy) => { ok: true; permission: PermissionPolicy } | { ok: false; reason: string }
  }
}

/** The last landing of a thread here that another host's batch counts (`keepLanded`), per thread. */
const LANDED_PREFIX = 'crossHost.landed.'
/** A report the owner can never take: a build without the method, or a host this one is no longer linked to. */
const NEVER_TAKEN = /unknown method|method not found|invalid discriminator|no such method|is not linked|unknown host|not paired/i
/** A give-up this host owes another host's thread (its settle, held while it was resumed here), by session: the owner. */
const GAVE_UP_PREFIX = 'crossHost.gaveUp.'
/** A thread its owner's call archived (`thread.archive`), until he restores it: the read says so (`archivedByBatch`). */
const BATCH_ARCHIVED_PREFIX = 'crossHost.batchArchived.'
/** The stop whose give-up the owner took, by session: its plain settle is not sent after it. */
const GAVE_UP_TOLD_PREFIX = 'crossHost.gaveUpSent.'
/** A plain settle its owner was not reached for, by thread: the owner's id, kept until the owner takes the settle (N1). */
const SETTLE_OWED_PREFIX = 'crossHost.settleOwed.'

const isDir = (path: string): boolean => {
  try {
    return existsSync(path) && statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * A box path on this Mac: the inverse of the map (box destinations back to
 * their Mac sources, longest first), else `<boxWorkRoot>/<rest>` under the
 * Mac's work root, else nothing.
 */
export function macPathFor(
  boxPath: string,
  mapping: HistoryMapping,
  macWorkRoot: string,
  boxWorkRoot?: string
): string | null {
  if (!isAbsolute(boxPath)) return null
  const clean = stripSlash(boxPath)
  const under = (path: string, root: string): boolean =>
    path === root || path.startsWith(root === '/' ? '/' : root + '/')
  const inverted: [string, string][] = [
    ...Object.entries(mapping.roots),
    ...Object.entries(mapping.prefixes)
  ]
    .map(([from, to]): [string, string] => [stripSlash(to), stripSlash(from)])
    .filter(([to]) => to !== '/')
    .sort((a, b) => b[0].length - a[0].length)
  for (const [to, from] of inverted) if (under(clean, to)) return join(from, clean.slice(to.length))
  if (boxWorkRoot) {
    const root = stripSlash(boxWorkRoot)
    if (root !== '/' && under(clean, root)) return join(stripSlash(macWorkRoot), clean.slice(root.length))
  }
  return null
}

/**
 * A Mac path on the box: the map's own direction (Mac sources → box
 * destinations, longest first), else `<boxWorkRoot>/<rest>` under this
 * host's work root, else nothing. The mirror of macPathFor.
 */
export function boxPathFor(
  macPath: string,
  mapping: HistoryMapping,
  boxWorkRoot: string,
  macWorkRoot?: string
): string | null {
  if (!isAbsolute(macPath)) return null
  const clean = stripSlash(macPath)
  const mapped = remapper(mapping).path(clean)
  if (mapped !== clean) return mapped
  if (macWorkRoot) {
    const root = stripSlash(macWorkRoot)
    const under = clean === root || clean.startsWith(root === '/' ? '/' : root + '/')
    if (root !== '/' && under) return join(stripSlash(boxWorkRoot), clean.slice(root.length))
  }
  return null
}

/**
 * Where a caller's path lands on this host: the inverse map (a box path
 * on the Mac), else the forward map (a Mac path on the box), else the
 * work-root fallback, the first that exists; null when none does. A path
 * matches only its own side of the map, so both directions are safe to try.
 */
export function hostPathFor(
  callerPath: string,
  mapping: HistoryMapping,
  myWorkRoot: string,
  callerWorkRoot: string | undefined,
  exists: (path: string) => boolean,
  homes?: { caller?: string | null; mine?: string | null }
): { path: string; exists: boolean } | null {
  // A Mac whose user is not the one the map was written for: its Mac side moved onto that home (peerHomes.ts).
  if (homes) mapping = rebaseMacHome(mapping, macHomeOf(homes.mine, homes.caller))
  const candidates = [
    macPathFor(callerPath, mapping, myWorkRoot, callerWorkRoot),
    boxPathFor(callerPath, mapping, myWorkRoot, callerWorkRoot)
  ].filter((p): p is string => !!p)
  if (!candidates.length) return null
  const found = candidates.find((p) => exists(p))
  return found ? { path: stripSlash(found), exists: true } : { path: candidates[0], exists: false }
}

/** The files under a thread's attachment directories, relative to none (absolute), newest last, capped. */
export function listAttachments(dirs: readonly string[], max = CROSS_HOST_ATTACHMENTS_MAX): string[] {
  const out: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (out.length >= max || depth > 4) return
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const name of names.sort()) {
      if (out.length >= max) return
      const path = join(dir, name)
      try {
        const st = statSync(path)
        if (st.isDirectory()) walk(path, depth + 1)
        else if (st.isFile() && !name.startsWith('.')) out.push(path)
      } catch {
        /* gone */
      }
    }
  }
  for (const dir of dirs) walk(dir, 0)
  return out
}

/** The long strings of an event cut to the wire bound; nothing else changes. */
export function trimEvent(event: Record<string, unknown>, max = CROSS_HOST_ROW_TEXT_MAX): Record<string, unknown> {
  const cut = (value: unknown): unknown => {
    if (typeof value === 'string') return value.length > max ? `${value.slice(0, max)}…[${value.length - max} more]` : value
    if (Array.isArray(value)) return value.map(cut)
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = cut(v)
      return out
    }
    return value
  }
  return cut(event) as Record<string, unknown>
}

const unsettled = (status: SessionStatus): boolean =>
  status === 'starting' || status === 'running' || status === 'watching'

/** A linked Work thread's words under the line naming its job (`reach`): the line alone when it said nothing. */
const withMaterial = (material: string, text: string): string => (text ? `${material}\n\n${text}` : material)

const pendingShape = (rows: EventRow[]): ThreadPending | null => {
  const p = pendingOf(rows)
  if (!p) return null
  return p.kind === 'question'
    ? { kind: 'question', requestId: p.requestId, questions: p.questions }
    : { kind: 'approval', requestId: p.requestId, toolName: p.toolName, ...(p.title ? { title: p.title } : {}) }
}

/** A Work tool's call from another host, as Work's own handler takes it (work/peer.ts). */
export type WorkCallHandler = (from: string, call: Extract<ThreadWork, { kind: 'call' }>) => Promise<unknown>
/** A workspace links ask from another host (`from`, the authenticated peer). `coming`: this host's own ask alone, the
 *  link id of a repo it is about to clone (links/index.ts `pullLinks`). */
export type LinkAskHandler = (from: string, ask: Extract<ThreadWork, { kind: 'link' }>, coming?: string) => Promise<unknown>

/** A row another host's thread wrote here: that thread, on that host (events.ts UserTextBySchema). */
/** A caller as the reach rules read it (work/scope.ts `Reader`). */
const readerOf = (caller: CrossHostCaller): Reader => ({ host: caller.environmentId, ...(caller.fenced !== undefined ? { fenced: caller.fenced } : {}), ...(caller.routine !== undefined ? { routine: caller.routine } : {}), ...(caller.workspace ? { workspace: caller.workspace } : {}) })
const farBy = (caller: CrossHostCaller): UserTextBy => ({ kind: 'thread', sessionId: caller.sessionId, environmentId: caller.environmentId, ...(caller.master !== undefined ? { master: caller.master } : {}) })

class GrantUnavailable extends Error {}

export class CrossHostThreads {
  // A task can resume before Work mounts, or while its job host is offline. The kept start
  // owns its brief. Retry the check on mount or the owner's next read, without a timer.
  private readonly awaitingGrant = new Set<string>()
  private ensureStandIn?: (job: { sector: string; sectorOwner?: string }, from: string) => Promise<WorkspaceMeta>
  private standInLink?: (job: { sector: string; sectorOwner?: string }, from: string, code: ReturnType<typeof sideOf>, grant?: string) => Promise<ReturnType<typeof sideOf> | null>
  serveStandIns(ensure: NonNullable<CrossHostThreads['ensureStandIn']>, link: NonNullable<CrossHostThreads['standInLink']>): void {
    this.standInLink = link
    this.ensureStandIn = ensure
  }

  private workCalls: WorkCallHandler | null = null
  /** Workspace links' asks from another host (work/links/index.ts `serveLinkAsk`): answered by the link, not the bridge policy. */
  private linkAsks: LinkAskHandler | null = null
  serveLinks(handler: LinkAskHandler | null): void {
    this.linkAsks = handler
    if (handler) for (const id of this.awaitingGrant) this.retryGrant(id)
    // A marked thread's own start here confirms its link through the same pull (sessions.ts `create`).
    this.deps.registry.setLinkPull?.(this.linkPull(), (host) => this.hostName(host))
  }
  /** Work's handler for a `call` from another host; unset, every such call is refused. */
  serveWork(handler: WorkCallHandler | null): void {
    this.workCalls = handler
  }

  private readonly log: (line: string) => void
  private readonly lastStatus = new Map<string, SessionStatus>()
  private readonly settleTimers = new Map<string, NodeJS.Timeout>()
  private readonly offMeta: () => void
  private readonly offEvent: () => void
  private readonly offResumeEnded: (() => void) | undefined
  /** what a batch thread here said while its owner was out of reach, oldest first per owner: sent ahead of the next report that goes through */
  private readonly unsaid = new Map<string, CrossHostStatus[]>()

  constructor(private readonly deps: CrossHostThreadsDeps) {
    this.log = deps.log ?? ((line) => console.log(`[cross-host] ${line}`))
    this.offMeta = deps.registry.onMeta((meta) => this.onMeta(meta))
    this.offEvent = deps.registry.onEvent((row) => this.onRow(row))
    // A word a landing owed its owner when this host stopped (a withdraw after his Stop, a confirm) goes now.
    void this.sendOwedLandings()
    // So does word of a build his pick started here that its owner had not heard of.
    if (this.childrenOwed().length) void this.tellChildren()
    // A thread this host stopped resuming by itself: its owner hears the settle that was held back, a watching one's too
    // (its background work keeps it alive, not its turn), and the word is kept until the owner has it.
    this.offResumeEnded = deps.registry.onResumeEnded?.((sessionId) => {
      const owner = this.ownerOf(sessionId)
      if (!owner) return
      // Kept with the stop it is about: a newer stop of the thread supersedes it, and its retry is dropped.
      this.deps.store.setSetting(`${GAVE_UP_PREFIX}${sessionId}`, JSON.stringify({ owner, stop: this.deps.registry.limitStopId?.(sessionId) ?? null }))
      void this.tellGaveUp(sessionId)
    })
    // What a restart found still owed goes out once the links are up.
    for (const key of this.deps.store.settingsWithPrefix?.(GAVE_UP_PREFIX).keys() ?? []) this.gaveUpAgain(key.slice(GAVE_UP_PREFIX.length))
    // And the plain settles its owners were away for.
    for (const key of this.deps.store.settingsWithPrefix?.(SETTLE_OWED_PREFIX).keys() ?? []) this.settleAgain(key.slice(SETTLE_OWED_PREFIX.length))
    // So do the lines its batch threads said that their owners had not yet taken.
    for (const owner of this.loadSaid()) void this.flushSaid(owner)
  }

  /** Tell a thread's owner the host gave it up; on failure (the link is down) try again until it goes through. */
  private async tellGaveUp(sessionId: string): Promise<void> {
    const key = `${GAVE_UP_PREFIX}${sessionId}`
    const raw = this.deps.store.getSetting(key)
    let kept: { owner: string; stop: string | null } | null = null
    try {
      const v = raw ? (JSON.parse(raw) as unknown) : null
      // A record from before the stop was kept with it is the owner's name alone.
      kept = v && typeof v === 'object' && typeof (v as { owner?: unknown }).owner === 'string' ? (v as { owner: string; stop: string | null }) : raw ? { owner: raw, stop: null } : null
    } catch {
      kept = raw ? { owner: raw, stop: null } : null
    }
    const latest = this.deps.registry.get(sessionId)
    const stop = this.deps.registry.limitStopId?.(sessionId) ?? null
    // Moved on meanwhile (a turn of its own runs, it was resumed by hand), owed a resume again, or stopped anew: this
    // word is about a stop that is over, and the thread's own settle says what is true now.
    if (!kept || !latest || latest.status === 'starting' || latest.status === 'running' || this.deps.registry.resumesItself?.(sessionId) || (kept.stop !== null && stop !== kept.stop))
      return this.deps.store.setSetting(key, null)
    const failure = latest.failure
    const told = await this.reportSettle(kept.owner, latest, {
      stop: kept.stop ?? `${sessionId}:stop`,
      failure: (failure?.summary ?? 'its last turn failed').slice(0, 300),
      made: Math.min(100, failure?.resume?.made ?? 0),
      ...(failure?.resume?.why ? { why: failure.resume.why } : {}),
      ...(failure?.resume?.sent !== undefined ? { sent: Math.min(100, failure.resume.sent) } : {})
    })
    // Taken, or never takeable (an owner too old for the report, or one no longer linked): no more tries. Taken, the
    // stop it was about is kept: that stop's plain settle is not sent after it (`onMeta`).
    if (told === 'told' && kept.stop) this.deps.store.setSetting(`${GAVE_UP_TOLD_PREFIX}${sessionId}`, kept.stop)
    if (told !== 'later') this.deps.store.setSetting(key, null)
    else this.gaveUpAgain(sessionId)
  }

  private gaveUpAgain(sessionId: string): void {
    if (this.gaveUpTimers.has(sessionId)) return
    const timer = setTimeout(() => {
      this.gaveUpTimers.delete(sessionId)
      void this.tellGaveUp(sessionId)
    }, UNSAID_RETRY_MS)
    timer.unref()
    this.gaveUpTimers.set(sessionId, timer)
  }
  private readonly gaveUpTimers = new Map<string, NodeJS.Timeout>()

  /**
   * Tell a thread's owner its plain settle, kept on disk until the owner takes it (N1): a starter away (a deploy, a
   * sleeping Mac, a restart of either side) hears it once when its link is back. The settle sent is the thread's state
   * then: one that works again, resumes itself or was given up says so in its own report, and this one is dropped.
   */
  private async tellSettle(sessionId: string): Promise<void> {
    const key = `${SETTLE_OWED_PREFIX}${sessionId}`
    const owner = this.deps.store.getSetting(key)
    const latest = this.deps.registry.get(sessionId)
    if (!owner || !latest || unsettled(latest.status) || this.deps.registry.resumesItself?.(sessionId) || this.givenUp(sessionId)) return this.deps.store.setSetting(key, null)
    // One send at a time a thread; a settle made while one goes is sent after it, with the state then.
    if (this.settleSending.has(sessionId)) return void this.settleSending.set(sessionId, true)
    this.settleSending.set(sessionId, false)
    const told = await this.reportSettle(owner, latest)
    const again = this.settleSending.get(sessionId)
    this.settleSending.delete(sessionId)
    if (again) return this.tellSettle(sessionId)
    if (this.deps.store.getSetting(key) !== owner) return
    if (told !== 'later') this.deps.store.setSetting(key, null)
    else this.settleAgain(sessionId)
  }

  /** Whether a give-up stands for the thread's stop now: owed, or taken for this stop. Its plain settle would take the give-up's place at the parent. */
  private givenUp(sessionId: string): boolean {
    if (this.deps.store.getSetting(`${GAVE_UP_PREFIX}${sessionId}`)) return true
    const told = this.deps.store.getSetting(`${GAVE_UP_TOLD_PREFIX}${sessionId}`)
    return !!told && told === this.deps.registry.limitStopId?.(sessionId)
  }

  private settleAgain(sessionId: string): void {
    if (this.owedTimers.has(sessionId)) return
    const timer = setTimeout(() => {
      this.owedTimers.delete(sessionId)
      void this.tellSettle(sessionId)
    }, UNSAID_RETRY_MS)
    timer.unref()
    this.owedTimers.set(sessionId, timer)
  }
  private readonly owedTimers = new Map<string, NodeJS.Timeout>()
  /** threads whose settle is on its way, and whether another came meanwhile */
  private readonly settleSending = new Map<string, boolean>()

  /** A host's link is up again: what is owed to it goes now, not at the next retry. */
  linkUp(envId: string): void {
    for (const [timers, prefix, tell] of [
      [this.gaveUpTimers, GAVE_UP_PREFIX, (id: string) => this.tellGaveUp(id)],
      [this.owedTimers, SETTLE_OWED_PREFIX, (id: string) => this.tellSettle(id)]
    ] as const) {
      for (const [sessionId, timer] of timers) {
        const raw = this.deps.store.getSetting(`${prefix}${sessionId}`)
        if (raw !== envId && !raw?.includes(`"owner":${JSON.stringify(envId)}`)) continue
        clearTimeout(timer)
        timers.delete(sessionId)
        void tell(sessionId)
      }
    }
  }

  close(): void {
    this.offMeta()
    this.offEvent()
    this.offResumeEnded?.()
    for (const t of this.settleTimers.values()) clearTimeout(t)
    this.settleTimers.clear()
    if (this.owedTimer) clearTimeout(this.owedTimer)
    this.owedTimer = null
    this.closed = true
    if (this.childAgain) clearTimeout(this.childAgain)
    this.childAgain = null
    for (const t of this.sayAgain.values()) clearTimeout(t)
    this.sayAgain.clear()
    for (const t of this.gaveUpTimers.values()) clearTimeout(t)
    this.gaveUpTimers.clear()
    for (const t of this.owedTimers.values()) clearTimeout(t)
    this.owedTimers.clear()
  }

  /** The host that started a thread here, while it exists. */
  ownerOf(sessionId: string): string | null {
    return this.deps.store.getSetting(`${OWNER_PREFIX}${sessionId}`)
  }

  /** Threads a host started here that are live now: what its thread cap counts. */
  liveThreadsOf(envId: string): number {
    return this.liveIdsOf(envId).size
  }

  /** Read on each scheduler pass and each facts snapshot: the rows as the index holds them (`listRaw`), since a
   *  status needs no decoration and `list` decorates every thread; the owner mark only for a live one. */
  private liveIdsOf(envId: string): Set<string> {
    const rows = this.deps.registry.listRaw?.() ?? this.deps.registry.list()
    return new Set(rows.filter((m) => LIVE_STATUSES.has(m.status) && this.ownerOf(m.id) === envId).map((m) => m.id))
  }

  /** Threads a host may have live here at once when this host has no Mac bridge cap: no limit for one of his own but a 0;
   *  else `crossHost.maxThreads.<envId>`, default 4. */
  maxThreadsOf(envId: string): number {
    const raw = this.deps.store.getSetting(`${CROSS_HOST_MAX_THREADS_PREFIX}${envId}`)
    const n = raw === null ? NaN : Number(raw)
    if (this.deps.ownCaller?.(envId)) return n === 0 ? 0 : Infinity
    if (!Number.isInteger(n) || n < 0) return CROSS_HOST_DEFAULT_MAX_THREADS
    return Math.min(n, CROSS_HOST_MAX_THREADS_CAP)
  }

  /** A host's thread cap here: the Mac bridge's when given, else this host's own. */
  capOf(envId: string): number {
    if (this.deps.managed?.()) return 0
    return this.deps.maxThreads?.(envId) ?? this.maxThreadsOf(envId)
  }

  /** Before a start or spawn: only a cap of 0 refuses. A start past a cap above 0 is made, queued, and waits in line
   *  for one of that host's threads here to end (`callerCap`, the scheduler's hold). */
  admitThread(envId: string): { ok: boolean; reason?: string } {
    if (this.capOf(envId) > 0) return { ok: true }
    const name = this.deps.environments().find((e) => e.id === envId)?.name ?? envId
    const managed = this.deps.managed?.()
    if (managed) return { ok: false, reason: `this computer is managed${managed.by ? ` by ${managed.by}` : ''}, and no thread starts here at another computer's word` }
    return {
      ok: false,
      reason: this.deps.maxThreads
        ? `this computer takes no threads from ${name} ("Its threads here" is off for it there, in Settings → Sharing)`
        : `this host takes no threads from ${name} (crossHost.maxThreads.${envId} is 0)`
    }
  }

  /**
   * The cap a thread counts against here (the scheduler's `callerCap`): its starting host's, read from the owner mark.
   * A thread this host started itself has none.
   */
  callerCap(sessionId: string): CallerCap | null {
    const owner = this.ownerOf(sessionId)
    return owner ? { key: owner, max: this.capOf(owner), live: () => this.liveIdsOf(owner) } : null
  }

  /**
   * Admission, then the start under an id whose owner mark is written first: the scheduler reads the mark as the row
   * is made, so a start at its host's cap here is made `queued` and waits in line, never refused. A start that made no
   * row takes back a mark it wrote (a kept start's was written on arrival and stays with its record).
   */
  private async startOwned(caller: CrossHostCaller, id: string | undefined, start: (id: string) => Promise<SessionMeta>): Promise<SessionMeta> {
    const verdict = this.admitThread(caller.environmentId)
    if (!verdict.ok) throw new Error(verdict.reason)
    const claimed = id ?? nanoid(12)
    const had = this.ownerOf(claimed)
    this.deps.store.setSetting(`${OWNER_PREFIX}${claimed}`, caller.environmentId)
    try {
      return await start(claimed)
    } catch (err) {
      if (!had && !this.deps.registry.get(claimed)) this.deps.store.setSetting(`${OWNER_PREFIX}${claimed}`, null)
      throw err
    }
  }

  private startedKey(caller: CrossHostCaller): string {
    return `${STARTED_PREFIX}${caller.environmentId}.${caller.sessionId}`
  }

  private startedBy(caller: CrossHostCaller): string[] {
    try {
      const raw = this.deps.store.getSetting(this.startedKey(caller))
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  }

  private remember(caller: CrossHostCaller, sessionId: string): void {
    this.deps.store.setSetting(`${OWNER_PREFIX}${sessionId}`, caller.environmentId)
    const list = this.startedBy(caller)
    if (!list.includes(sessionId)) this.deps.store.setSetting(this.startedKey(caller), JSON.stringify([...list, sessionId].slice(-200)))
    this.keepLine(caller, this.deps.registry.get(sessionId))
  }

  /** Whether a routine stands above a thread's starter, in that starter's own word: its line cannot be followed from
   *  here (work/scope.ts `routineMayRun`). Kept at the start, and at any later call it makes on the thread (one started
   *  before this was kept, or moved here). */
  private keepLine(caller: CrossHostCaller, meta: SessionMeta | null | undefined): void {
    if (caller.routine === undefined || !meta || (meta.startedBy !== caller.sessionId && meta.parentId !== caller.sessionId)) return
    const key = `${LINE_PREFIX}${meta.id}`
    const line: KeptLine = caller.routine ? 'routine' : 'clean'
    if (this.deps.store.getSetting(key) !== line) this.deps.store.setSetting(key, line)
  }

  /**
   * A thread.* request on this host's listener (the Mac asking the box over
   * its own link): served by the same handler, the caller being the
   * environment the socket registered as.
   */
  handleRequest(method: string, params: unknown, from: string | null): Promise<unknown> | null {
    if (!isCrossHostPeerMethod(method)) return null
    if (!from) return Promise.reject(new Error(`${method} needs a registered peer: send peer.register on this socket first`))
    return this.handle(method, params as CrossHostCallParams, { from, deadlineAt: Date.now() + CROSS_HOST_CALL_MS })
  }

  /**
   * Remove of a computer (devices/farewell.ts): each thread it started here that still waits in line leaves it
   * unstarted, as its own Stop would take it out (`thread.interrupt` with `queuedOnly`); one already running goes on
   * to its own end. Its owner marks stay with the threads. The box runs it for itself and tells every other computer
   * with `asker-removed`. Returns how many left the line.
   */
  async dropAsker(envId: string): Promise<number> {
    const queued = this.deps.registry.list().filter((m) => m.status === 'queued' && this.ownerOf(m.id) === envId)
    for (const m of queued) {
      if (this.deps.registry.stopSubtree) await this.deps.registry.stopSubtree(m.id)
      else await this.deps.registry.interrupt(m.id)
    }
    if (queued.length) this.log(`${envId} was removed: ${queued.length} of its threads left the line here`)
    return queued.length
  }

  /** A push from a host: a thread.* peer.call is served and answered on the same link; the box's `asker-removed`. */
  onPeerPush(envId: string, push: ServerPush): boolean {
    if (push.push === 'asker-removed') {
      void this.dropAsker(push.envId).catch((err: unknown) => this.log(`asker-removed ${push.envId}: ${err instanceof Error ? err.message : String(err)}`))
      return true
    }
    if (push.push !== 'peer.call' || !isCrossHostPeerMethod(push.method)) return false
    const request = this.deps.link(envId)
    if (!request) return true
    void servePeerCall(
      push,
      envId,
      (method, params, ctx) => this.handle(method as CrossHostPeerMethod, params as CrossHostCallParams, ctx),
      request,
      this.log
    )
    return true
  }

  /** The asker of a call the box carried (lane E4): its caller, with the permission this host's terms give it. */
  private forwardedCaller(from: string, raw: unknown, named: CrossHostCaller): CrossHostCaller {
    const forward = this.deps.forwarded
    if (!forward?.carrier(from)) throw new Error('this host takes a forwarded call only from the box it links to')
    const asker = ForwardAskerSchema.parse(raw)
    if (asker.environmentId !== named.environmentId) throw new Error('the forwarded call names another computer as its caller')
    const terms = forward.terms(asker, named.permission)
    if (!terms.ok) throw new Error(`forbidden: ${terms.reason}`)
    return { ...named, permission: terms.permission, carried: true }
  }

  async handle(
    method: CrossHostPeerMethod,
    params: CrossHostCallParams,
    ctx: { from: string; deadlineAt: number }
  ): Promise<unknown> {
    const env = this.deps.environments().find((e) => e.id === ctx.from)
    if (!env) throw new Error('this Mac does not know that host')
    const named = CrossHostCallerSchema.parse(params?.caller)
    // A call the box carried from another of his computers runs as that computer's, on this host's terms for it.
    const caller = params?.forwarded !== undefined ? this.forwardedCaller(ctx.from, params.forwarded, named) : named
    if (caller.environmentId !== ctx.from && params?.forwarded === undefined) throw new Error('the call names another host as its caller')
    // What a host says it knows, kept: a call that says nothing of it (a Work read or call, an older path) leaves what
    // was heard as it is. Only a host that has never said reads as an older owner.
    if (caller.protocol !== undefined) this.heardOwner(ctx.from, caller.protocol)
    const line = (what: string): void => this.log(`${env.name} (${env.id}) thread=${caller.sessionId} ${method} → ${what}`)
    const args = params.args as Record<string, unknown>
    const admit = (target: string) => {
      if (!caller.projectPress) return
      if (!this.deps.registry.admitThreadWrite) throw new Error('Cannot keep this message’s approval requirement. Update Docket on ' + this.deps.environmentId + '.')
      this.deps.registry.admitThreadWrite(target, true)
    }
    switch (method) {
      case 'thread.start': {
        // An effort a newer host names and this one does not know: the model's own default (softEfforts.ts).
        const start = ThreadStartArgsSchema.parse(softEffortFields(args))
        // Only a direct, verified peer can clear the press requirement. Keep that decision across a retry.
        if (start.work?.kind === 'start' && start.work.starter?.projectPress === false &&
            (params.forwarded !== undefined || !this.deps.trustWorkStarter?.(ctx.from))) delete start.work.starter
        // Work's asks that start nothing (contract-crosshost.ts).
        if (start.work?.kind === 'probe') {
          const answer = await this.workProbe(start.work, ctx.from)
          line(`work probe → ${answer.work.enabled && answer.work.home ? 'kept' : (answer.work.why ?? 'refused')}`)
          return answer
        }
        if (start.work?.kind === 'link') {
          if (!this.linkAsks) throw new Error('this host does not answer for workspace links')
          const answer: WorkCallResult = { work: { result: await this.linkAsks(ctx.from, start.work) } }
          line(`link ${start.work.op}${start.work.call ? ` ${start.work.call.tool}` : ''}`)
          return answer
        }
        if (start.work?.kind === 'call') {
          if (!this.workCalls) throw new Error('this host does not answer Work calls')
          let answer: WorkCallResult
          try {
            answer = { work: { result: await this.workCalls(ctx.from, start.work) } }
          } catch (err) {
            // A writer's unknown outcome crosses as the reply's own member (Sol R14-S1), never a sentence to match:
            // the caller keeps its forward record under the op id it sent. Only a caller that asked for the member
            // gets it (Sol R16-O2): an older one gets the error it always got, and reads the fixed sentences.
            if (!(err as { unknownOutcome?: boolean }).unknownOutcome || !start.work.takesLost) throw err
            answer = { work: { result: null, lost: err instanceof Error ? err.message : String(err) } }
          }
          line(`work call ${start.work.module}.${start.work.verb}`)
          return answer
        }
        // A batch's start comes from its master's own host or not at all: a far batch thread starts threads only on its own
        // host. One aimed back at its master's host (this one), or naming a third, is refused before anything is made.
        if (start.masterId && start.masterHost && start.masterHost !== caller.environmentId)
          throw new Error(start.masterHost === this.deps.environmentId ? OWN_HOST_ONLY : farMasterWords(this.hostName(start.masterHost)))
        if (start.link?.kind === 'task') {
          if (!caller.master || !caller.fenced || start.masterId !== caller.sessionId || start.link.from.host !== caller.environmentId ||
              start.link.task.host !== this.deps.environmentId || this.deps.registry.get(caller.sessionId) ||
              (caller.workspace && caller.workspace.id !== start.link.from.workspaceId) || !briefAllowed(start.link.message, start.title))
            throw new Error('refused: invalid linked task start')
          const { bindReceivedTask } = await import('../work/links/task')
          bindReceivedTask(this.deps.store, start)
        }
        // The master's standing rules come with its thread (masterRules.ts): kept here, so the first message carries them and so does everything the thread starts.
        // A newer word heard since (an edit between a lost answer and this start sent again) stands (`rulesAt`).
        if (start.masterId && start.rules) this.deps.registry.masterRules?.setMirror(start.masterId, start.rules, start.rulesAt)
        const result = await this.underChildId(caller, start, (id) => this.dispatchStart(caller, start, id, ctx.from), ctx.from)
        line(`started ${result.sessionId} in ${result.cwd}${result.cwdNote ? ` (${result.cwdNote})` : ''}${result.scope === 'work' ? ' in its job' : ''}`)
        return result
      }
      case 'thread.spawn': {
        const spawn = ThreadSpawnArgsSchema.parse(args)
        const result = spawn.link ? await this.spawnLinked(caller, spawn, spawn.link, ctx.from) : spawn.work ? await this.spawnWork(caller, spawn, spawn.work, ctx.from) : await this.spawn(caller, spawn)
        line(`spawned ${result.sessionId} in ${result.cwd}${result.cwdNote ? ` (${result.cwdNote})` : ''}${result.scope === 'work' ? ' in its job' : ''}`)
        return result
      }
      case 'thread.send': {
        const a = ThreadSendArgsSchema.parse(args)
        const target = this.own(caller, a.sessionId)
        admit(a.sessionId)
        // A live turn takes it by the tracked steer path, as a local master's word goes (deliver.ts).
        const { queueAdd, queueSteer, send, steerOutcome } = this.deps.registry
        let kind: 'sent' | 'steered' | 'queued' = 'sent'
        if (queueAdd && queueSteer) {
          const reg = this.deps.registry
          kind = await deliverAsPerson(
            {
              queueAdd: queueAdd.bind(reg),
              queueSteer: queueSteer.bind(reg),
              send: send.bind(reg),
              ...(steerOutcome ? { steerOutcome: steerOutcome.bind(reg) } : {})
            },
            target,
            a.message,
            farBy(caller)
          )
        } else await send.call(this.deps.registry, a.sessionId, a.message, { by: farBy(caller) })
        line(`${kind === 'queued' ? 'queued for' : 'sent to'} ${a.sessionId}`)
        // Where it went, and the thread's state then (paused or busy), for the caller to say; an older caller reads ok.
        return { ok: true, kind, ...(kind === 'queued' ? { paused: target.status === 'paused' } : {}) }
      }
      case 'thread.list': {
        const a = ThreadListArgsSchema.parse(args)
        const ids = a.sessionIds ?? this.startedBy(caller)
        // A kept start still being placed reads as `starting`; one refused in placement is listed once, with its reason,
        // and then no more (it stays refused under its id: `heardRefusal`).
        return ids
          .filter((id) => this.ownerOf(id) === caller.environmentId)
          .flatMap((id): CrossHostThreadState[] => {
            // Placement is the kept record's to say, until the brief is stored (its row may be made already).
            const kept = this.startingOf(id)
            if (kept) this.retryGrant(id)
            // A refusal is said to every read that names its id, until its owner stops asking (it drops the child as it
            // hears it), so a lost reply cannot hide it; a read that names none lists it once.
            if (kept && (!kept.heard || (!!kept.refused && !!a.sessionIds))) {
              const state = this.startingState(id, kept)
              if (kept.refused) this.heardRefusal(id)
              return [state]
            }
            const m = this.deps.registry.get(id)
            return m ? [this.stateOf(m)] : []
          })
      }
      case 'thread.events': {
        const a = ThreadEventsArgsSchema.parse(args)
        const meta = this.own(caller, a.sessionId)
        // app_read_thread's far route asks the one rule too (A R6-S1): no link now, no words; linked, under the line.
        // It is an explicit read, so past the links it asks the read rule (work/scope.ts `readAnswer`), as thread.fleet's does.
        let reach = await this.reachOf(caller, meta, ctx.from)
        if (reach === 'state') {
          const read = await readAnswer({ ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }, readerOf(caller), meta, this.linkPull())
          if (read.reach === 'state') throw new Error(`refused: thread "${a.sessionId}" ${readRefusal(read)}; its status is ${meta.status}.`)
          reach = read.reach
        }
        const rows = this.deps.registry.eventsRange(a.sessionId, a.afterSeq ?? 0, a.limit ?? 200)
        const dirs = (this.deps.attachmentDirs ?? ((m: SessionMeta) => attachmentDirsOf(m)))(meta)
        const result: ThreadEventsResult = {
          sessionId: a.sessionId,
          rows: rows.map((r) => ({ seq: r.seq, ts: r.ts, event: trimEvent(r.event as unknown as Record<string, unknown>) })),
          lastSeq: Math.max(a.afterSeq ?? 0, this.deps.registry.lastEvents(a.sessionId, 1)[0]?.seq ?? 0),
          status: meta.status,
          attachments: listAttachments(dirs),
          ...(reach === 'words' ? {} : { material: materialLineOf(reach.job) })
        }
        return result
      }
      case 'thread.read': {
        // A reference the person picked: any thread here, owned or not.
        const a = ThreadReadArgsSchema.parse(args)
        const meta = this.deps.registry.get(a.sessionId)
        if (!meta) throw new Error(`unknown thread: ${a.sessionId}`)
        if (!this.deps.digest) throw new Error('this host cannot read threads over the link')
        const { digest, projectName } = this.deps.digest(meta)
        line(`read ${a.sessionId}`)
        const result: ThreadReadResult = { sessionId: meta.id, title: meta.title, projectName, digest, fenced: fencedSession(meta) }
        return result
      }
      case 'thread.rules': {
        // A master on the caller's host changed its standing rules. Taken only from the host
        // that owns a thread of that batch here: no other host speaks for the master.
        const a = ThreadRulesArgsSchema.parse(args)
        const threads = (this.deps.registry.batchChildren?.(a.masterId) ?? []).filter((t) => this.ownerOf(t.id) === caller.environmentId)
        // A start of that batch this host keeps and is still placing counts as its thread: its first brief reads them.
        const kept = Object.entries(this.startings()).filter(([id, e]) => !e.refused && e.args.masterId === a.masterId && !threads.some((t) => t.id === id) && this.ownerOf(id) === caller.environmentId)
        const count = threads.length + kept.length
        if (count && this.deps.registry.masterRules) this.deps.registry.masterRules.setMirror(a.masterId, a.rules, a.rulesAt)
        line(`rules of ${a.masterId} for ${count} thread${count === 1 ? '' : 's'}`)
        return { ok: true, threads: count }
      }
      case 'thread.fleet': {
        // His computers' threads, each judged here by the reader's fence (fleet/threads.ts); the box asks the others.
        if (!this.deps.fleet) throw new Error('this host does not answer for the fleet')
        const a = FleetArgsSchema.parse(args)
        const answer = await this.deps.fleet.serve(caller, a, ctx.from)
        line(`fleet ${a.op}`)
        return answer
      }
      case 'thread.trial': {
        // A model-test attempt for the computer that keeps the tests: asked directly by that computer, never carried
        // for a third, and admitted as its thread starts are (its cap here; a managed computer takes none).
        if (params?.forwarded !== undefined) throw new Error('forbidden: a model-test attempt is asked by its own computer, not carried')
        if (!this.deps.trials) throw new Error('this computer runs no model test for another')
        const a = TrialArgsSchema.parse(args)
        if (a.op === 'start') {
          const verdict = this.admitThread(ctx.from)
          if (!verdict.ok) throw new Error(verdict.reason)
        }
        const answer = await this.deps.trials.serve(ctx.from, a)
        line(`trial ${a.op} ${a.attemptId}`)
        return answer
      }
      case 'thread.claim': {
        const claims = this.deps.claims?.()
        if (!claims) throw new Error('this host keeps no branch claims: the box does')
        const a = ClaimArgsSchema.parse(args)
        const answer = claims.serve(a, ctx.from, this.deps.environmentId)
        line(`claim ${a.op}${a.op === 'claim' ? ` ${a.branch} → ${answer.ok ? 'held' : `held by ${answer.holder.threadId}`}` : ''}`)
        return answer
      }
      case 'thread.askRule': {
        // Who answers a question there for him is read here, from the rows as they stand now: a pin gone, a rule he
        // changed, a master this host does not hold (null) all mean the question asks him.
        const a = ThreadAskRuleArgsSchema.parse(args)
        const rules = this.deps.registry.masterRules
        const ruling = rules ? rules.askRuling({ id: caller.sessionId, parentId: a.parentId ?? null, masterId: a.masterId ?? null, isMaster: false }) : { ask: null }
        // The master is on yet another host (or on the caller's, as when a far root sent a subagent back there): say
        // which master, and which host owns the thread here it was reached through, for the asker to read or ask.
        const further = 'far' in ruling && ruling.far.masterId && ruling.far.masterId !== a.masterId ? { masterId: ruling.far.masterId, ...(this.ownerOf(ruling.far.via) ? { host: this.ownerOf(ruling.far.via)! } : {}) } : null
        const ask = 'ask' in ruling ? ruling.ask : null
        line(`ask rule ${a.masterId ? `of ${a.masterId}` : `under ${a.parentId}`} → ${ask ?? (further ? `master ${further.masterId} elsewhere` : 'ask him')}`)
        return { ask, ...(further ? { further } : {}) } satisfies ThreadAskRuleResult
      }
      case 'thread.join': {
        // The caller's own thread, made there in the batch of a master this host holds (the board's add on that
        // host): taken in as `batch.adopt` takes it (thread.adopt back on the caller), so the end waits for it, an edit
        // reaches it and its landing counts here.
        const a = ThreadJoinArgsSchema.parse(args)
        if (a.sessionId !== caller.sessionId) throw new Error('a host asks to join only its own thread')
        const master = this.deps.registry.get(a.masterId)
        const engine = batches()
        if (!engine || !master?.isMaster || master.parentId || master.archived) return { joined: false } satisfies ThreadJoinResult
        const r = await engine.adoptAll(a.masterId, [encodeAgentId(ctx.from, a.sessionId)])
        const joined = r.adopted.length > 0
        line(joined ? `joined the batch of ${a.masterId}` : `not joined: ${r.refused[0]?.why ?? 'refused'}`)
        return { joined, ...(joined ? {} : { why: r.refused[0]?.why ?? 'refused' }) } satisfies ThreadJoinResult
      }
      case 'thread.check': {
        const a = ThreadCheckArgsSchema.parse(args)
        // A kept start still being placed answers as placement (its row may be made already); one refused, its reason.
        const kept = this.startingOf(a.sessionId)
        if (kept && this.ownerOf(a.sessionId) === caller.environmentId) {
          if (kept.refused) throw new Error(kept.refused)
          this.retryGrant(a.sessionId)
          return { ...this.startingState(a.sessionId, kept), currentTurn: { toolCalls: [], lastText: '' }, pending: null, tasks: null }
        }
        const meta = this.own(caller, a.sessionId)
        const rows = await this.tail(meta, !unsettled(meta.status))
        return this.check(meta, await this.reachOf(caller, meta, ctx.from), rows)
      }
      case 'thread.wait': {
        const a = ThreadWaitArgsSchema.parse(args)
        const budget = Math.max(0, Math.min(a.deadlineMs, ctx.deadlineAt - Date.now() - 2_000))
        // A kept start still being placed: the wait waits for its placement, then for the thread as any wait does.
        if (this.startingOf(a.sessionId) && this.ownerOf(a.sessionId) === caller.environmentId) return this.waitPlaced(a.sessionId, budget, caller, ctx.from)
        this.own(caller, a.sessionId)
        return this.wait(a.sessionId, budget, caller, ctx.from)
      }
      case 'thread.interrupt': {
        const a = ThreadInterruptArgsSchema.parse(args)
        const meta = this.own(caller, a.sessionId)
        // A queued thread leaves the queue unstarted; any other stops with
        // its own subagents, which would otherwise report back and wake it.
        const outcome = meta.status === 'queued' ? 'dequeued' : 'stopped'
        if (a.queuedOnly && outcome !== 'dequeued') return { ok: true, outcome: 'started' }
        if (this.deps.registry.stopSubtree) await this.deps.registry.stopSubtree(a.sessionId)
        else await this.deps.registry.interrupt(a.sessionId)
        line(`${outcome} ${a.sessionId}`)
        return { ok: true, outcome }
      }
      case 'thread.answer': {
        const a = ThreadAnswerArgsSchema.parse(args)
        this.own(caller, a.sessionId)
        const pending = pendingOf(await historyReads.run(() => pendingRows(this.deps.registry, a.sessionId)))
        if (!pending || pending.requestId !== a.requestId)
          throw new Error(`${a.requestId} is not this thread's pending request${pending ? ` (current: ${pending.requestId})` : ' (nothing pending)'}`)
        if (pending.kind === 'approval') {
          if (a.allow === undefined) throw new Error('this thread is waiting on a permission approval: pass allow')
          // A parent model's answer_agent: it may never allow its child's add-on.
          assertMayAnswer(pending.toolName, a.allow, { kind: 'model' })
          admit(a.sessionId)
          await this.deps.registry.approve(a.sessionId, a.requestId, a.allow)
          line(`${a.allow ? 'allowed' : 'denied'} ${a.requestId} on ${a.sessionId}`)
          return { ok: true, kind: 'approval' }
        }
        if (!a.answers) throw new Error('this thread is waiting on a question: pass answers')
        admit(a.sessionId)
        if (!(await this.deps.registry.answer(a.sessionId, a.requestId, a.answers)))
          throw new Error(`${a.requestId} is no longer open (its turn ended, or it was answered meanwhile); nothing was answered`)
        line(`answered ${a.requestId} on ${a.sessionId}`)
        return { ok: true, kind: 'question' }
      }
      case 'thread.pause': {
        const a = ThreadPauseArgsSchema.parse(args)
        this.own(caller, a.sessionId)
        if (!this.deps.registry.pauseRun) throw new Error('this host cannot pause threads over the link')
        await this.deps.registry.pauseRun(a.sessionId)
        line(`paused ${a.sessionId}`)
        return { ok: true }
      }
      case 'thread.resume': {
        const a = ThreadPauseArgsSchema.parse(args)
        this.own(caller, a.sessionId)
        if (!this.deps.registry.resumePausedRun) throw new Error('this host cannot resume threads over the link')
        await this.deps.registry.resumePausedRun(a.sessionId)
        line(`resumed ${a.sessionId}`)
        return { ok: true }
      }
      case 'thread.archive': {
        const a = ThreadArchiveArgsSchema.parse(args)
        if ('sessionIds' in a) {
          const meta = this.own(caller, a.sessionIds[0])
          if (meta.masterId !== a.masterId || !this.deps.registry.masterArchive) throw new Error('This thread is no longer in the batch.')
          return this.deps.registry.masterArchive.member(meta.id, a)
        }
        // An id this host has not made (a start that never arrived, or one still being placed): its owner took it out,
        // and a tombstone keeps a start under it from making it (`underChildId`, `makeStarting`).
        // One kept here whose brief is not stored yet is taken out the same way: its first send reads the tombstone.
        if ((!this.deps.registry.get(a.sessionId) || this.startingOf(a.sessionId)) && (!this.ownerOf(a.sessionId) || this.ownerOf(a.sessionId) === caller.environmentId)) {
          this.deps.store.setSetting(`${TOMB_PREFIX}${a.sessionId}`, caller.environmentId)
          if (this.startingOf(a.sessionId)?.refused) this.saveStarting(a.sessionId, null)
          line(`tombstone for ${a.sessionId}: taken out before it was made`)
          return { ok: true }
        }
        const meta = this.own(caller, a.sessionId)
        if (!this.deps.registry.setArchived) throw new Error('this host cannot archive threads over the link')
        // Already archived here (I R6-S3): the batch's own archive again (a reply lost on the way) is the same
        // answer; one he archived by hand is his alone — the refusal keeps the caller's pointer, so his restore
        // there brings it back to the board.
        if (meta.archived) {
          if (this.archiveMark(meta.id)) {
            line(`archived ${a.sessionId} (already the batch's archive)`)
            return { ok: true }
          }
          throw new Error('he archived it by hand on its host; it stays his, and his restore there brings it back')
        }
        // The end's archive: one that started again since its owner read it (his message here) is his, and stays live;
        // one this host owes a resume (a usage limit) has work left, and an archive would drop it from the resumer.
        // A root prototype at rest by its own done rule: settled cleanly, nothing left to pick (prototypeRest).
        const proto = a.atRest && meta.threadType === 'prototype' && !meta.parentId
        // A thread this host resumes by itself (a usage limit) is a wait, said first on every path, a prototype's too:
        // its owner reads it as at work, and wakes nobody to fix a limit this host puts right.
        if (a.atRest && this.deps.registry.resumesItself?.(meta.id))
          throw new Error('it is at work again on its host (owed a resume after a usage limit), so it was not archived')
        if (proto) {
          const why = this.prototypeRest(meta)
          if (why) throw new Error(`${why} on its host, so it was not archived`)
        } else if (a.atRest && meta.failure && !this.deps.registry.resumesItself?.(meta.id))
          // Failed after its owner's read (a follow-up that ended in an error): his to see, and to put right. One this
          // host resumes by itself (a usage limit) is a wait, said as the owed resume below, so its owner wakes nobody.
          throw new Error(`its last turn failed on its host (${meta.failure.summary}), so it was not archived`)
        else if (a.atRest && ((meta.status !== 'idle' && meta.status !== 'done') || this.deps.landing?.(meta.id) || this.deps.registry.resumesItself?.(meta.id)))
          throw new Error(
            `it is at work again on its host (${this.deps.landing?.(meta.id) ? 'landing' : this.deps.registry.resumesItself?.(meta.id) ? 'owed a resume after a usage limit' : meta.status}), so it was not archived`
          )
        else if (a.atRest && this.firstTurnOwed(meta.id) && this.deps.registry.hasUserText(meta.id))
          // At rest, its first turn ran and ended without completing (his Stop, or a restart under an approval wait):
          // not done, as its owner judges a thread of its own, and an archive would shelve the work it never did.
          throw new Error(
            this.deps.registry.lastTurnStopped(meta.id) ? 'it was stopped before a turn completed on its host, so it was not archived' : 'its first turn did not complete on its host, so it was not archived'
          )
        // setArchived stops a live thread's tree first, as the fleet's archive does. The batch's archive is marked
        // before it lands, so no archive of the batch's reads as one of his by hand; a failed one takes its mark back.
        // The teardown publishes the thread's settle while its archived bit is still false: `archiving` holds the mark
        // through it (I R6-S2), and once the archive commits only his restore clears the mark (`onMeta`).
        const mark = `${BATCH_ARCHIVED_PREFIX}${meta.id}`
        this.archiving.add(meta.id)
        this.deps.store.setSetting(mark, JSON.stringify({ by: caller.environmentId }))
        try {
          await this.deps.registry.setArchived(meta.id, true)
          this.deps.store.setSetting(mark, JSON.stringify({ by: caller.environmentId, committed: true }))
        } catch (err) {
          if (!this.deps.registry.get(meta.id)?.archived) this.deps.store.setSetting(mark, null)
          throw err
        } finally {
          this.archiving.delete(meta.id)
        }
        line(`archived ${a.sessionId}`)
        return { ok: true }
      }
      case 'thread.adopt': {
        const a = ThreadAdoptArgsSchema.parse(args)
        const meta = this.deps.registry.get(a.sessionId)
        const owner = this.ownerOf(a.sessionId)
        // A job's master adopts a thread of its own job here: one of his own computers asks, for a caller inside the
        // fence, and this host's own row says the thread's job. Never a withheld job's (ONE_KIND_WITHHELD).
        const its = a.job && meta ? (wireJobOf(scopeFactsOf(this.linkFacts()), meta) ?? markedWireJob(scopeFactsOf(this.linkFacts()), meta)) : null
        const sameJob = !!a.job && !!its && !!caller.fenced && its.sector === a.job.sector && (its.sectorOwner ?? null) === (a.job.sectorOwner ?? null) &&
          !ONE_KIND_WITHHELD.includes(its.sector) && !!this.deps.registry.projectMovePeer?.(caller.environmentId)?.allowed
        const why = !meta
          ? 'unknown thread'
          : meta.parentId
            ? 'it is a subagent'
            : meta.isMaster
              ? 'it is a master thread'
              : this.archiving.has(a.sessionId)
                // An archive of it is mid-teardown here: taken now, it could be archived out from under its new batch
                // a breath later (I R8-O1). The archive finishes first; his restore or a later adoption brings it back.
                ? 'an archive of it is still finishing on its host; ask again once it has'
              : meta.archived
                ? 'it is archived'
                : a.job && !sameJob
                  ? "it is not a thread of that master's job, as this computer knows it"
                : !sameJob && sessionScopeOf(meta) === 'work'
                  ? "it is a job's thread, and a master outside that job takes none"
                : !sameJob && protectedBatchThread(meta)
                  ? "a job's thread started it, or its sends wait for his press, so a master on another computer cannot take it"
                : meta.masterId && meta.masterId !== a.masterId
                  ? `it is in the batch of ${meta.masterId}`
                  : owner && owner !== caller.environmentId
                    ? `it belongs to a thread on ${this.deps.environments().find((e) => e.id === owner)?.name ?? owner}`
                    : null
        if (why) throw new Error(why)
        if (!this.deps.registry.setBatchMembership) throw new Error('this host cannot adopt threads over the link')
        if (a.rules) this.deps.registry.masterRules?.setMirror(a.masterId, a.rules, a.rulesAt)
        if (meta!.masterId !== a.masterId) this.deps.registry.setBatchMembership(a.sessionId, a.masterId, sameJob ? { sameJob } : undefined)
        this.remember(caller, a.sessionId)
        this.lastStatus.set(a.sessionId, meta!.status)
        line(`adopted ${a.sessionId} into the batch of ${a.masterId}`)
        return { ok: true, ...this.stateOf(this.deps.registry.get(a.sessionId) ?? meta!) }
      }
    }
  }

  /** Archives of `thread.archive` still in the call: the registry's teardown publishes settles while the archived
   *  bit is still false, and the mark lives through them (I R6-S2). */
  private readonly archiving = new Set<string>()

  /** The batch's archive mark for a thread, parsed: whether the archive committed. A mark from before round 6 (a
   *  bare host id) is one whose archive landed. Null: no mark, so an archived row is his own hand's. */
  private archiveMark(id: string): { committed: boolean } | null {
    const raw = this.deps.store.getSetting(`${BATCH_ARCHIVED_PREFIX}${id}`)
    if (!raw) return null
    try {
      const v = JSON.parse(raw) as { committed?: boolean } | null
      return { committed: typeof v === 'object' && !!v?.committed }
    } catch {
      return { committed: true }
    }
  }

  /** The thread a call names, only when this caller's host started it here. */
  private own(caller: CrossHostCaller, sessionId: string): SessionMeta {
    if (this.ownerOf(sessionId) !== caller.environmentId)
      throw new Error(`${sessionId} is not a thread this host started on the Mac`)
    const meta = this.deps.registry.get(sessionId)
    if (!meta) throw new Error(`unknown session: ${sessionId}`)
    this.keepLine(caller, meta)
    return meta
  }

  /** The caller's path on this host, when a mapping names one (whether or not it exists). */
  private mapPath(callerPath: string, callerWorkRoot?: string, callerEnv?: string): string | null {
    const exists = this.deps.exists ?? isDir
    return hostPathFor(callerPath, this.deps.pathMap(), stripSlash(this.deps.workRoot()), callerWorkRoot, exists, this.homesOf(callerEnv))?.path ?? null
  }

  /** This host's home and the caller's, for the map (peerHomes.ts). */
  private homesOf(callerEnv?: string): { caller?: string | null; mine?: string | null } | undefined {
    if (!this.deps.homes && !this.deps.home) return undefined
    return { caller: callerEnv ? (this.deps.homes?.of(callerEnv)?.home ?? null) : null, mine: this.deps.home?.() ?? null }
  }

  /**
   * Where a thread for a caller works here, and the project that is: the
   * linked copy of the caller's project when the call carries its facts
   * (created here when this host has the workspace and no copy yet, its
   * repo cloned first when it has neither, D3), else the caller's path
   * mapped onto a checkout here, else the work root (`lost`: the repo the
   * caller works in is not here, and why; a start is refused with it, a
   * subagent runs there and says so). A kept start (`id`) says what a clone
   * is doing while it runs (`placingNote`).
   */
  private async place(
    callerCwd: string,
    callerWorkRoot: string | undefined,
    project: ProjectLinkFacts | undefined,
    id?: string,
    callerEnv?: string
  ): Promise<{ cwd: string; projectId: string | null; worktree?: { name: string; branch: string }; cwdNote?: string; lost?: { repo: string; why?: string } }> {
    let why: string | null = null
    if (project && this.deps.ensureLinked) {
      const cloning = (words: string): void => {
        const kept = id ? this.startingOf(id) : null
        if (kept && id) this.saveStarting(id, { ...kept, doing: words })
      }
      try {
        const copy = await this.deps.ensureLinked({
          clone: true,
          asRepo: true,
          projectLinkId: project.linkId,
          workspaceLinkId: project.workspaceLinkId,
          name: project.name,
          branch: project.branch,
          mode: project.mode,
          callerWorkspacePath: project.workspacePath,
          callerProjectCwd: project.cwd,
          ...(callerWorkRoot ? { callerWorkRoot } : {}),
          ...(this.homesOf(callerEnv)?.caller ? { callerHome: this.homesOf(callerEnv)!.caller! } : {}),
          ...(project.workspaceGithubRepo ? { workspaceGithubRepo: project.workspaceGithubRepo } : {})
        }, { cloning })
        // The repo's own row stands for the caller's worktree: the thread takes a checkout of that branch, and no row is made.
        const worktree = project.mode === 'worktree' && project.branch && copy.project?.mode === 'local' ? { name: project.name, branch: project.branch } : undefined
        if (copy.cwd && copy.project) return { cwd: copy.cwd, projectId: copy.project.id, ...(worktree ? { worktree } : {}), ...(copy.note ? { cwdNote: copy.note } : {}) }
        why = copy.note
      } catch (err) {
        why = whyOf(err)
        this.deps.log?.(`[crossHost] no linked copy of ${project.name}: ${why}`)
      }
    }
    const byPath = this.placeByPath(callerCwd, callerWorkRoot, callerEnv)
    if (!byPath.cwdNote || !project) return byPath
    return { ...byPath, ...(why ? { cwdNote: `${why}; ${byPath.cwdNote}` } : {}), lost: { repo: folderName(project.workspacePath), ...(why ? { why } : {}) } }
  }

  /** Where a thread for a caller's path works here, and the project that is, if any. */
  private placeByPath(callerCwd: string, callerWorkRoot?: string, callerEnv?: string): { cwd: string; projectId: string | null; cwdNote?: string } {
    const exists = this.deps.exists ?? isDir
    const root = stripSlash(this.deps.workRoot())
    const mapped = hostPathFor(callerCwd, this.deps.pathMap(), root, callerWorkRoot, exists, this.homesOf(callerEnv))
    const cwd = mapped?.exists ? mapped.path : null
    const projectOf = (path: string): string | null =>
      this.deps.registry.listProjects().find((p) => stripSlash(p.cwd) === path)?.id ?? null
    if (cwd) return { cwd, projectId: projectOf(cwd) }
    return {
      cwd: root,
      projectId: projectOf(root),
      cwdNote: `this host has no checkout for ${callerCwd}${mapped ? ` (looked for ${mapped.path})` : ''}; the thread starts in its work root ${root}`
    }
  }

  /** The start path a start takes: a code start, a code start across a link, or a Work start. */
  private async dispatchStart(caller: CrossHostCaller, start: ThreadStartArgs, id?: string, from = caller.environmentId): Promise<ThreadStartResult> {
    const { link, work } = start
    const started =
      link && link.kind !== 'work'
        ? await this.startLinkedCode(caller, start, link, id, from)
        : work?.kind === 'start'
          ? await this.startWork(caller, start, work, id, from)
          : await this.start(caller, start, id)
    if (start.placed) this.deps.registry.append?.(started.sessionId, placedNotice(start.placed))
    return started
  }

  /**
   * A batch's start under the id its caller chose (`childId`), on every start path: idempotent and answered at once.
   * The child is kept durably (its id, its owner, its brief) the moment it arrives, before any slow placement, and the
   * answer goes back: the thread itself, when it is made at once, else `starting`, the state the host lists it in while
   * it is placed. The same id again answers the same child. An id its owner took out first (a tombstone) is refused.
   * A refusal its first checks make at once is still the answer; one found later leaves no child, and its host's next
   * read answers without it.
   */
  private async underChildId(caller: CrossHostCaller, start: ThreadStartArgs, run: (id?: string) => Promise<ThreadStartResult>, from = caller.environmentId): Promise<ThreadStartResult> {
    const childId = start.childId
    if (!childId) return run()
    if (this.deps.store.getSetting(`${TOMB_PREFIX}${childId}`)) throw new Error(TOMB_WORDS)
    const mine = (): void => {
      if (this.ownerOf(childId) !== caller.environmentId) throw new Error(`thread id ${childId} is taken on this host`)
    }
    // The kept record answers first, while it stands (placement, until the brief is stored), even once its row is made.
    const kept = this.startingOf(childId)
    if (kept) {
      mine()
      // Refused in placement: the same start again hears why, as often as it comes, and is never placed again.
      if (kept.refused) {
        this.heardRefusal(childId)
        throw new Error(kept.refused)
      }
      return { sessionId: childId, title: kept.args.title ?? '', cwd: kept.args.cwd, projectId: null, starting: true }
    }
    const had = this.deps.registry.get(childId)
    if (had) {
      mine()
      return { sessionId: had.id, title: had.title, cwd: had.cwd, projectId: had.projectId ?? null, ...(sessionScopeOf(had) === 'work' ? { scope: 'work' as const } : {}) }
    }
    // Durable first: the child's id, its owner and its brief, before anything slow.
    this.remember(caller, childId)
    this.saveStarting(childId, { caller, args: start, at: Date.now(), ...(from !== caller.environmentId ? { from } : {}) })
    const made = this.makeStarting(childId, run)
    // A refusal its first checks make at once is still the caller's answer; a placement that waits answers `starting`.
    const now = await Promise.race([made.then((r) => ({ r }), (e: unknown) => ({ e })), new Promise<null>((resolve) => setTimeout(() => resolve(null), 0))])
    if (now && 'e' in now) throw now.e
    if (now && 'r' in now) return now.r
    // The answer reads as the same start sent again would: placement while the kept record stands, else the thread
    // (its brief stored already, its harness still booting).
    const placed = this.startingOf(childId) ? null : this.deps.registry.get(childId)
    const job = placed && this.noJobOf(placed.id)
    if (placed) return { sessionId: placed.id, title: placed.title, cwd: placed.cwd, projectId: placed.projectId ?? null, ...(sessionScopeOf(placed) === 'work' ? { scope: 'work' as const } : {}), ...(job ? { job } : {}) }
    return { sessionId: childId, title: start.title ?? '', cwd: start.cwd, projectId: null, starting: true }
  }

  /** The kept start's placement and create, under its id: made, the kept entry goes; refused with no thread made, the
   *  entry is kept with the reason, for good (`heardRefusal`); made under an id its owner took out
   *  meanwhile, it is archived at once. */
  private makeStarting(childId: string, run: (id?: string) => Promise<ThreadStartResult>): Promise<ThreadStartResult> {
    const made = run(childId).then(
      (r) => {
        this.saveStarting(childId, null)
        if (this.deps.store.getSetting(`${TOMB_PREFIX}${childId}`)) void this.deps.registry.setArchived?.(childId, true)
        return r
      },
      (err: unknown) => {
        const why = err instanceof Error ? err.message : String(err)
        const kept = this.startingOf(childId)
        if (err instanceof GrantUnavailable && kept && !this.deps.store.getSetting(`${TOMB_PREFIX}${childId}`)) {
          this.awaitingGrant.add(childId)
          return { sessionId: childId, title: kept.args.title ?? '', cwd: kept.args.cwd, projectId: null, starting: true as const }
        }
        if (this.deps.registry.get(childId) || !kept || this.deps.store.getSetting(`${TOMB_PREFIX}${childId}`)) this.saveStarting(childId, null)
        else this.saveStarting(childId, { ...kept, refused: why })
        this.log(`start ${childId} refused while it was placed: ${why}`)
        throw err
      }
    )
    made.catch(() => {})
    return made
  }

  /** A refused start its owner has heard: listed no more, and still refused under its id, so a start sent again after
   *  a lost reply never places it (its owner mark stays, so that start is told why). */
  private heardRefusal(childId: string): void {
    const kept = this.startingOf(childId)
    if (kept && !kept.heard) this.saveStarting(childId, { ...kept, heard: true })
  }

  private startings(): Record<string, StartingEntry> {
    try {
      const v = JSON.parse(this.deps.store.getSetting(STARTING_KEY) ?? '{}') as unknown
      return v && typeof v === 'object' ? (v as Record<string, StartingEntry>) : {}
    } catch {
      return {}
    }
  }

  private startingOf(childId: string): StartingEntry | null {
    return this.startings()[childId] ?? null
  }

  private saveStarting(childId: string, entry: StartingEntry | null): void {
    const all = this.startings()
    if (entry) all[childId] = entry
    else delete all[childId]
    this.deps.store.setSetting(STARTING_KEY, Object.keys(all).length ? JSON.stringify(all) : null)
  }

  /** The starts kept when this host last stopped, made now (index.ts calls it once the host is up). A kept start owns
   *  its brief until the brief is stored (`keptBy`): one whose row was made and whose brief was not gets that brief,
   *  once, under its id; one whose brief is stored is done; one never made is placed and made. */
  resumeStarts(): void {
    for (const [childId, entry] of Object.entries(this.startings())) this.resumeStart(childId, entry)
  }

  private retryGrant(id: string): void {
    if (!this.linkAsks || !this.awaitingGrant.delete(id)) return
    const entry = this.startingOf(id)
    if (entry) this.resumeStart(id, entry)
  }

  private resumeStart(childId: string, entry: StartingEntry): void {
    const row = this.deps.registry.get(childId)
    if (row && this.deps.registry.hasUserText(childId)) {
      this.saveStarting(childId, null)
      return
    }
    // Taken out while it was kept: no brief goes, and a row made for it goes too. The kept entry stays until the row
    // is gone, so a boot cut while the delete runs finds it again (as `dropUnbriefed` keeps its own).
    if (this.deps.store.getSetting(`${TOMB_PREFIX}${childId}`)) {
      if (!row) this.saveStarting(childId, null)
      else
        void this.deps.registry.delete?.(childId).then(
          () => {
            if (!this.deps.registry.get(childId)) this.saveStarting(childId, null)
          },
          () => {}
        )
      return
    }
    if (entry.refused) return
    if (entry.args.link?.kind === 'task' && !this.linkAsks) {
      this.awaitingGrant.add(childId)
      return
    }
    if (this.deps.registry.get(childId)) void this.makeStarting(childId, () => this.briefKept(childId, entry))
    else void this.makeStarting(childId, (id) => this.dispatchStart(entry.caller, entry.args, id, entry.from))
  }

  /** What a kept start's row is told: the receiver owns its brief until it is stored, and its entry goes in that step. */
  private keptBy(id: string | undefined): { kept?: { stored: () => void; gate: () => void } } {
    return id && this.startingOf(id) ? { kept: { stored: () => this.saveStarting(id, null), gate: () => this.unlessTakenOut(id) } } : {}
  }

  /** Read just before a kept start's brief is stored: an id its owner took out meanwhile gets no brief. */
  private unlessTakenOut(id: string): void {
    if (this.deps.store.getSetting(`${TOMB_PREFIX}${id}`)) throw new Error(TAKEN_OUT_WORDS)
  }

  /** A kept start whose row was made and whose brief never reached disk (this host stopped between them): the brief it
   *  kept goes to that row once, as the start would have sent it. Not stored, the row goes, as `startWith` takes one. */
  private async briefKept(childId: string, entry: StartingEntry): Promise<ThreadStartResult> {
    const { link, work, firstMessage } = entry.args
    const text = link && link.kind !== 'work' ? link.message : work?.kind === 'start' ? work.message : firstMessage
    try {
      if (link?.kind === 'task') await this.linkedDestination(entry.caller, link, entry.from)
      await this.deps.registry.send(childId, text, { by: farBy(entry.caller), gate: () => this.unlessTakenOut(childId), owed: true, onStored: () => this.saveStarting(childId, null) })
    } catch (err) {
      if (err instanceof GrantUnavailable) throw err
      if (this.deps.registry.get(childId) && !this.deps.registry.hasUserText(childId)) await this.deps.registry.delete?.(childId)
      throw err
    }
    const m = this.deps.registry.get(childId)
    if (!m) throw new Error(`the thread ${childId} is gone`)
    this.lastStatus.set(childId, m.status)
    return { sessionId: childId, title: m.title, cwd: m.cwd, projectId: m.projectId ?? null, ...(sessionScopeOf(m) === 'work' ? { scope: 'work' as const } : {}) }
  }

  /** How a kept start reads while it is placed: `starting`, its first turn still to come. */
  private startingState(childId: string, entry: StartingEntry): CrossHostThreadState {
    return {
      sessionId: childId,
      title: entry.args.title ?? '',
      provider: entry.args.provider,
      model: entry.args.model ?? '',
      agentType: 'implementer',
      threadType: entry.args.threadType ?? null,
      status: 'starting',
      cwd: entry.args.cwd,
      idleForSeconds: 0,
      parentSessionId: entry.caller.sessionId,
      at: Date.now(),
      kickoff: true,
      placing: true,
      ...(entry.doing ? { placingNote: entry.doing } : {}),
      protocol: CROSS_HOST_READS_PROTOCOL,
      ...(entry.refused ? { refused: entry.refused } : {})
    }
  }

  private async start(caller: CrossHostCaller, args: ThreadStartArgs, id?: string): Promise<ThreadStartResult> {
    // Admission first: a refused start creates no copy of the project here.
    const refused = this.admitThread(caller.environmentId)
    if (!refused.ok) throw new Error(refused.reason)
    const placed = await this.place(args.cwd, args.workRoot, args.project, id, caller.environmentId)
    // Start again: the thread works in a worktree of the work the box kept for the thread it replaces.
    let notes: string | null = null
    if (args.wip) {
      if (!this.deps.startFromWip) throw new Error('refused: this host does not start a thread from work kept on the box')
      if (!placed.projectId) throw new Error(`refused: this host has no copy of the project to start the work in${placed.cwdNote ? ` (${placed.cwdNote})` : ''}`)
      const from = await this.deps.startFromWip(args.wip, placed.cwd)
      placed.cwd = from.cwd
      notes = from.notes
    }
    // Never outside every repo and with no job: the caller hears it in the words a thread of a job hears.
    // A repo with no project of its own sends none: its workspace alone says the caller works in one.
    const lost = placed.lost ?? (!args.project && placed.cwdNote && caller.workspace ? { repo: folderName(args.cwd) } : null)
    if (lost) throw new Error(noCopyWords(this.hereName(), lost.repo, lost.why))
    const planPath =
      args.planPath && (args.threadType === 'implementation' || args.threadType === 'orchestration')
        ? (this.mapPath(args.planPath, args.workRoot, caller.environmentId) ?? undefined)
        : undefined
    // The thread and its first message are one step: a refused message
    // leaves no thread here, and the caller's tool hears why.
    const thread = await this.startOwned(caller, id, (id) => this.deps.registry.startWith(
      {
        id,
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        ...(args.placeAccess ? {} : { permission: caller.permission }),
        ...(args.context1m ? { context1m: true } : {}),
        projectId: placed.projectId,
        threadType: args.threadType,
        ...(planPath && existsSync(planPath) ? { planPath } : {}),
        title: args.title,
        parentId: null,
        // The box thread started it, and its batch comes along (the ids are
        // the box's; this host reports to neither, the box supervises).
        startedBy: caller.sessionId,
        ...(args.masterId ? { masterId: args.masterId } : {}),
        cwd: placed.cwd,
        ...(placed.worktree && !args.wip ? { worktree: placed.worktree } : {})
      },
      args.firstMessage,
      {
        by: farBy(caller), projectPress: caller.projectPress, plainFar: { jobHome: args.project?.jobHome ?? null },
        ...(caller.carried ? { ceiling: caller.permission } : {}),
        // The project names the shared checkout; this thread works in the worktree made for it.
        ...(args.wip ? { cwd: placed.cwd } : {}),
        ...this.keptBy(id)
      }
    ))
    this.remember(caller, thread.id)
    this.lastStatus.set(thread.id, thread.status)
    if (notes?.trim()) this.deps.seedNotes?.(thread.id, notes)
    const created = this.deps.registry.get(thread.id) ?? thread
    const job = this.noJobOf(thread.id)
    return { sessionId: thread.id, title: created.title, cwd: placed.worktree ? created.cwd : placed.cwd, projectId: placed.projectId, ...(placed.cwdNote ? { cwdNote: placed.cwdNote } : {}), ...(job ? { job } : {}) }
  }

  // ── Work ────────────────────────────────────────────────────────────

  /** A job crosses by sector only. Never turn an unmatchable job into a Work Chat. */
  private async workHome(home: WorkHome, from: string): Promise<{ chat: true } | { chat: false; workspace: WorkspaceMeta } | null> {
    if (this.isWorker()) throw new Error(`${this.hereName()} is a worker, which runs no thread of the job itself; start it in a repo of the job (workspaceId)`)
    if (!home.sector) return home.workspaceLinkId || home.workspaceName || home.workspacePath || home.sectorOwner ? null : { chat: true }
    const job = { sector: home.sector, ...(home.sectorOwner ? { sectorOwner: home.sectorOwner } : {}) }
    const workspace = this.ensureStandIn ? await this.ensureStandIn(job, from)
      : this.deps.registry.listWorkspaces?.().find(w => w.kind === 'work' && w.sector === home.sector && !w.home)
    if (!workspace || workspace.kind !== 'work' || workspace.sector !== home.sector) return null
    if (!builtInSector(home.sector) && (!home.sectorOwner || workHomeOf(workspace).sectorOwner !== home.sectorOwner)) return null
    return { chat: false, workspace }
  }

  /** Probe before the sender freezes its tree. Import checks every row again. */
  private async workProbe(home: WorkHome, from: string): Promise<WorkProbeResult> {
    const supports = this.deps.registry.projectMovePeer?.(from)?.allowed
    const bare = supports && this.isWorker() ? { codeOnly: 1 as const } : {}
    if (!workEnabled(this.deps.store)) return { work: { enabled: false, home: false, why: WORK_OFF, ...bare } }
    try {
      const found = await this.workHome(home, from)
      if (!found) throw new Error(noHomeWords(home))
      return { work: { enabled: true, home: true, ...(supports ? { projectMove: 1 as const } : {}), ...bare } }
    } catch (err) {
      return { work: { enabled: true, home: false, why: err instanceof Error ? err.message : String(err), ...bare } }
    }
  }

  /**
   * A Work thread on another host starts a thread here: a Work thread of
   * this host's own workspace for that job, which uses this host's own key
   * for the sector, or a refusal. Its message came inside `work`, so a host
   * that does not reach this line never started anything.
   */
  private async startWork(caller: CrossHostCaller, args: ThreadStartArgs, work: Extract<ThreadWork, { kind: 'start' }>, id: string | undefined, from: string): Promise<ThreadStartResult> {
    if (this.isWorker()) return this.startInStarterRepo(caller, args, work, id, from)
    if (!workEnabled(this.deps.store)) throw new Error(WORK_OFF)
    // A code thread of another host starts a Work thread here only in a job its workspace is linked to (docs/agents/workspace-links.md).
    const named = args.link?.kind === 'work' ? args.link : null
    const across = named && caller.workspace && named.from.host === caller.environmentId && named.from.workspaceId === caller.workspace.id
      ? { ...named, from: { host: caller.environmentId, workspaceId: caller.workspace.id, linkId: caller.workspace.linkId ?? null } } : null
    if (named && !across) throw new Error('refused: the call names another workspace')
    if (!across && !caller.fenced) throw new Error("refused: only a job's thread can start a thread in that job on another computer.")
    let job = across ? (this.deps.registry.listWorkspaces?.() ?? []).find((w) => w.id === across.jobId && workspaceKindOf(w) === 'work') : null
    // The job lives on another computer: this one finds or makes its stand-in by the sector, and the job's home still
    // confirms the calling repo's link below, so a sector named here grants nothing by itself.
    if (across && !job && work.sector) {
      // The home's own rows first, so a caller with no link to the job leaves no stand-in behind.
      if (this.standInLink && !(await this.standInLink({ sector: work.sector, ...(work.sectorOwner ? { sectorOwner: work.sectorOwner } : {}) }, from, across.from)))
        throw new Error(notLinkedWords('the calling workspace', work.sector))
      const found = await this.workHome(work, from)
      if (found && !found.chat) job = found.workspace
    }
    if (across && !job) throw new Error(`this computer has no job ${across.jobId}`)
    const facts = { ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }
    // The job's own rows are this host's: the check reads them, with no host to pull from (checkLinked).
    const linked = () => checkLinked(facts, across!.from, sideOf(facts, job!), this.deps.environmentId, null, {}, { confirm: true })
    if (across && job && (await (job.home && this.deps.registry.withJobLinks ? this.deps.registry.withJobLinks(job, linked) : linked())) !== 'linked')
      throw new Error(notLinkedWords('the calling workspace', job.name))
    const home = job ? { chat: false as const, workspace: job } : await this.workHome(work, from)
    const origin = across?.from ?? work.mark
    const starter = caller.projectPress ? { projectPress: true as const, noRoutine: undefined } : work.starter
    if (!home) throw new Error(noHomeWords(work))
    const thread = await this.startOwned(caller, id, (id) => this.deps.registry.startWith(
      {
        id,
        scope: 'work',
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        // Across the link: his New threads access for the job here, as the same start at home. A job's own thread hands on its own.
        ...(across ? {} : { permission: caller.permission }),
        ...(args.context1m ? { context1m: true } : {}),
        threadType: args.threadType,
        title: args.title,
        parentId: null,
        workspaceId: home.chat ? null : home.workspace.id,
        startedBy: caller.sessionId,
        ...(args.masterId ? { masterId: args.masterId } : {})
      },
      work.message,
      {
        farWork: true,
        ...(caller.carried ? { ceiling: caller.permission } : {}),
        by: farBy(caller), projectPress: caller.projectPress,
        farStarter: !starter ? 'unknown' : starter.projectPress ? 'project' : starter.noRoutine ? 'clean' : 'no-project',
        // Keep the link on a Work child without granting a link to an ordinary far start.
        ...(origin ? { linkFrom: {
          host: origin.host, workspaceId: origin.workspaceId, by: 'thread' as const,
          ...(starter?.projectPress ? { projectPress: true as const } : {})
        } } : {}),
        ...this.keptBy(id)
      }
    ))
    const created = this.deps.registry.get(thread.id) ?? thread
    // The row decides: a thread that is not a Work thread here is removed, never left running.
    if (sessionScopeOf(created) !== 'work') {
      await this.deps.registry.delete?.(thread.id)
      throw new Error('this computer did not start the thread in its job; nothing was started')
    }
    this.remember(caller, thread.id)
    this.lastStatus.set(thread.id, thread.status)
    return { sessionId: thread.id, title: created.title, cwd: created.cwd, projectId: null, scope: 'work' }
  }

  /**
   * A worker has no job to run a thread in. One started in the job by a thread that works in a repo of it runs here in
   * this host's copy of that repo, without the job, and its starter is told so (docs/agents/workspace-links.md "On a worker").
   */
  private async startInStarterRepo(caller: CrossHostCaller, args: ThreadStartArgs, work: Extract<ThreadWork, { kind: 'start' }>, id: string | undefined, from: string): Promise<ThreadStartResult> {
    const named = args.link?.kind === 'work' ? args.link : null
    const repo = caller.workspace
    if (!named || !repo || named.from.host !== caller.environmentId || named.from.workspaceId !== repo.id || named.jobId === repo.id)
      throw new Error(`refused: ${this.hereName()} is a worker, which runs no thread of the job itself; start it in a repo of the job (workspaceId)`)
    const link: Extract<ThreadLink, { kind: 'code' }> = {
      kind: 'code',
      message: work.message,
      from: { host: caller.environmentId, workspaceId: named.jobId },
      workspaceId: repo.id,
      codeLinkId: repo.linkId ?? null,
      projectId: null,
      ...(caller.fenced ? { starter: { host: caller.environmentId, workspaceId: repo.id, linkId: repo.linkId ?? null } } : {}),
      ...(caller.fenced && work.sector ? { standIn: { sector: work.sector, ...(work.sectorOwner ? { sectorOwner: work.sectorOwner } : {}) } } : {}),
      ...(work.sector ? { sector: work.sector } : {})
    }
    const project = args.project ?? (await this.starterRepo(repo.linkId ?? null, args.workRoot, from))
    return this.startLinkedCode(caller, { ...args, ...(project ? { project, cwd: project.cwd } : {}) }, link, id, from)
  }

  /** The starter's repo for a start that did not name its project: by the folder's name in the job's own link row. */
  private async starterRepo(linkId: string | null, workRoot: string | undefined, from: string): Promise<ProjectLinkFacts | null> {
    if (!linkId) return null
    await this.linkPull(linkId)?.(from).catch(() => null)
    const name = linksOf(scopeFactsOf(this.linkFacts())).find((l) => l.codeLinkId === linkId)?.codeName
    if (!name) return null
    const path = `${stripSlash(workRoot ?? this.deps.workRoot())}/${name}`
    // No id for its project: the repo's own row stands for it here (`ensureLinked`).
    return { linkId: '', workspaceLinkId: linkId, name, branch: null, mode: 'worktree', workspacePath: path, cwd: path }
  }

  /**
   * A thread of a job on another host starts a code thread here across a link (docs/agents/workspace-links.md):
   * in a code workspace of this host the job is linked to, by this host's copy of the links, at his New threads
   * access for that workspace, marked. Its message came inside `link`, so a host from before links refused it.
   */
  private async linkedDestination(
    caller: CrossHostCaller,
    link: Exclude<ThreadLink, { kind: 'work' }>,
    from = caller.environmentId,
    /** The project the caller names by its own copy, and where its thread works there. */
    { project: named, cwd = '/', workRoot, id }: { project?: ProjectLinkFacts; cwd?: string; workRoot?: string; id?: string } = {}
  ) {
    const task = link.kind === 'task' ? link.task : null
    if (task && !workEnabled(this.deps.store)) throw new Error(WORK_OFF)
    const facts = { ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }
    const codes = (this.deps.registry.listWorkspaces?.() ?? []).filter((w) => workspaceKindOf(w) !== 'work')
    // This computer's own copy of the repo: by its id here, else by the link id every copy of it shares.
    const held = codes.find((w) => w.id === link.workspaceId) ?? (link.codeLinkId ? codes.find((w) => w.linkId === link.codeLinkId) : undefined)
    // A thread of the job in one of its repos: this host takes the caller's word for neither repo (both are confirmed
    // below by the job's home), and its caller must be the thread in that repo.
    const said = task ? undefined : link.starter
    if (said && (!caller.fenced || said.host !== caller.environmentId || caller.workspace?.id !== said.workspaceId))
      throw new Error('refused: the start names another repo as its own')
    // By the link id its host stamped the caller with, never one the start names beside it.
    const starter = said ? { host: caller.environmentId, workspaceId: caller.workspace!.id, linkId: caller.workspace!.linkId ?? null } : undefined
    // No copy here: the repo the caller's project facts name is cloned, once the job's home says it is linked. By its
    // folder's name there, where the caller sent its project: an id of the caller's names nothing to him.
    const coming = !held && !task && named && link.codeLinkId === named.workspaceLinkId ? named : undefined
    if (!held && !coming) throw new Error(noCopyWords(this.hereName(), named ? folderName(named.workspacePath) : link.workspaceId))
    if (!starter && link.from.host !== caller.environmentId) throw new Error('the start names another host as its job')
    const target = held ? sideOf(facts, held) : { host: this.deps.environmentId, workspaceId: '', linkId: coming!.workspaceLinkId }
    const codeName = held?.name ?? folderName(coming!.workspacePath)
    // This host's rows are a copy of the job host's, which can lag his unlink while this start was on its way: the job
    // host confirms the link before the start (work/scope.ts checkLinked `confirm`, Sol R3-S2).
    const standIn = link.standIn
    let source = link.from
    if (standIn) {
      if (!starter && (!caller.fenced || caller.workspace?.id !== link.from.workspaceId)) throw new Error('refused: invalid Work caller')
      const ask = workEnabled(this.deps.store) && !this.isWorker() ? this.standInLink : (...[job, by, side]: Parameters<NonNullable<typeof this.standInLink>>) => this.jobByRows(job, by, side, coming?.workspaceLinkId)
      const checked = await ask?.(standIn, from, target, task?.grant)
      if (!checked) throw new Error(notLinkedWords(codeName, 'the calling job'))
      const own = starter ? await ask?.(standIn, from, starter) : checked
      if (!own || own.host !== checked.host || own.workspaceId !== checked.workspaceId) throw new Error(LOST_JOB)
      source = checked
    }
    const confirmed = (side: LinkSide) => checkLinked(facts, link.from, side, link.from.host, this.linkPull(coming?.workspaceLinkId), {}, { confirm: true })
    const found = standIn ? 'linked' : await confirmed(target)
    if (starter && !standIn && found === 'linked') {
      const own = await confirmed(starter)
      if (own === 'unasked') throw new Error(unaskedWords("the starting thread's repo", 'the calling job', this.hostName(link.from.host)))
      if (own === 'not-linked') throw new Error(starter.linkId ? LOST_JOB : "the starting thread's repo is in no project and has no copy on another computer, so its link cannot be confirmed here; start it from the job instead")
    }
    if (task && found === 'unasked') throw new GrantUnavailable()
    if (task && found === 'not-linked') throw new Error('refused: the task target is not linked')
    if (found === 'unasked') throw new Error(unaskedWords(codeName, 'the calling job', this.hostName(link.from.host)))
    if (found === 'not-linked') throw new Error(notLinkedWords(codeName, 'the calling job'))
    const cloned = coming ? await this.place(cwd, workRoot, coming, id, caller.environmentId) : null
    const code = held ?? (this.deps.registry.listWorkspaces?.() ?? []).find((w) => w.linkId === coming!.workspaceLinkId && workspaceKindOf(w) !== 'work')
    if (!code || (cloned && !cloned.projectId)) throw new Error(noCopyWords(this.hereName(), codeName, cloned?.lost?.why ?? cloned?.cwdNote))
    // The project the caller named by its own copy: this host's linked copy, found or made as any start from there
    // makes one (`place`), only now that the job's home has confirmed the repo.
    const known = !link.projectId && named ? this.deps.registry.listProjects().find((p) => p.linkId === named.linkId && p.workspaceId === code.id && !p.archived) : undefined
    const placed = cloned ?? (!task && !link.projectId && !known && named && named.workspaceLinkId === code.linkId
      ? await this.place(cwd, workRoot, named, id, caller.environmentId) : null)
    const wantedId = link.projectId ?? known?.id ?? placed?.projectId
    const project = wantedId ? this.deps.registry.listProjects().find((p) => p.id === wantedId) : null
    if (named && !link.projectId && project?.workspaceId !== code.id)
      throw new Error(`${this.hereName()} has no copy of ${code.name}${placed?.cwdNote ? ` (${placed.cwdNote})` : ''}; nothing was started`)
    // A project id of another host's copy (app_linked_workspaces lists each host's own): the answer names this host's, so one more call is right.
    if (task && link.projectId != null && (!project || project.workspaceId !== code.id)) throw new Error('refused: the selected project is unavailable')
    if (link.projectId && (!project || project.workspaceId !== code.id))
      throw new Error(notItsProjectWords(link.projectId, code.name, namedRows(this.deps.registry.listProjects().filter((p) => p.workspaceId === code.id), code)))
    if (task && (project?.archived || !standIn && !linksOf(facts).some((row) => row.id === task.grant &&
        row.workHost === caller.environmentId && row.workWorkspaceId === link.from.workspaceId &&
        row.codeHost === this.deps.environmentId && row.codeWorkspaceId === code.id)))
      throw new Error('refused: the linked target changed')
    // The thread carries its job here as it does at home when this host can run the job: the job's row or its stand-in,
    // confirmed by its home. A withheld job's only from a thread his own press put there.
    const { sector } = link
    const wanted = !task && sector && (!ONE_KIND_WITHHELD.includes(sector) || (starter && caller.projectPress))
    const block = wanted ? await this.jobBlock(source, code.id, sector) : null
    const mark = { host: source.host, workspaceId: source.workspaceId, by: 'thread' as const, ...(wanted && block === null ? { projectSector: sector } : {}) }
    return { code, project, mark, ...(placed?.worktree ? { worktree: placed.worktree } : {}), ...(block === null ? {} : { late: { sector: sector!, why: block } }) }
  }

  /** Why this computer cannot run a thread of the job in that repo now, or null: its starter is told (`noJobWords`). */
  private async jobBlock(source: { host: string; workspaceId: string }, repo: string, sector: string): Promise<string | null> {
    if (this.isWorker()) return ON_WORKER
    if (!workEnabled(this.deps.store)) return WORK_OFF
    const sites = this.deps.registry.projectSites
    if (!sites) return 'its job tools are not ready'
    try {
      const site = await sites.birth(source, repo)
      return (this.deps.registry.listWorkspaces?.() ?? []).some((w) => w.id === site.from.workspaceId && w.sector === sector) ? null : 'it has no workspace for the job'
    } catch (err) {
      return whyOf(err)
    }
  }

  private isWorker(): boolean {
    return (this.deps.worker ?? isWorker)()
  }

  /**
   * The job a stand-in's thread names, by the rows of the computer that sent or carried the start: for a worker, or a
   * computer with Work off, which has no stand-in to ask through. Those rows are the home's own word, or none are there.
   */
  private async jobByRows(job: { sector: string; sectorOwner?: string }, from: string, code: LinkSide, coming?: string): Promise<LinkSide | null> {
    const unreached = await this.linkPull(coming)?.(from).catch(() => null)
    if (!unreached || unreached.some((u) => u.host === from)) throw new Error(unaskedWords('that repo', 'the calling job', this.hostName(from)))
    const row = linksOf(scopeFactsOf(this.linkFacts())).find((l) => l.workHost === from && l.workSector === job.sector &&
      (l.sectorOwner ?? null) === (job.sectorOwner ?? null) && codeSideIs(l, code))
    return row ? { host: row.workHost, workspaceId: row.workWorkspaceId } : null
  }

  /** The home of the job a landing thread's mark names says the repo is linked to it (sessionMove.ts `confirmCode`);
   *  the repo may not be here yet. Throws in words. */
  async confirmCode(job: { host: string; workspaceId: string }, workspaceLinkId: string): Promise<void> {
    const facts = { ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }
    const here = (this.deps.registry.listWorkspaces?.() ?? []).find((w) => w.linkId === workspaceLinkId && workspaceKindOf(w) !== 'work')
    const side = here ? sideOf(facts, here) : { host: this.deps.environmentId, workspaceId: '', linkId: workspaceLinkId }
    const name = here?.name ?? "the thread's repo"
    const found = await checkLinked(facts, { ...job, linkId: null }, side, job.host, this.linkPull(workspaceLinkId), {}, { confirm: true })
    if (found === 'unasked') throw new Error(unaskedWords(name, 'its job', this.hostName(job.host)))
    if (found === 'not-linked') throw new Error(notLinkedWords(name, 'its job'))
  }

  private hereName(): string {
    return this.deps.selfName?.() ?? 'that computer'
  }

  private async startLinkedCode(caller: CrossHostCaller, args: ThreadStartArgs, link: Exclude<ThreadLink, { kind: 'work' }>, id: string | undefined, from: string): Promise<ThreadStartResult> {
    const { code, project, mark, late, worktree } = await this.linkedDestination(caller, link, from, { ...args, id })
    const thread = await this.startOwned(caller, id, (id) => this.deps.registry.startWith(
      {
        id,
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        ...(args.context1m ? { context1m: true } : {}),
        threadType: args.threadType,
        title: args.title,
        parentId: null,
        startedBy: caller.sessionId,
        ...(project ? { projectId: project.id } : { workspaceId: code.id }),
        ...(worktree ? { worktree } : {}),
        ...(link.kind === 'task' ? { about: taskChip(link.task.taskId) } : {}),
        // The batch follows the starter (docs/master-threads.md): a Work master's code thread sits in its batch, on whichever
        // host it runs. The id is the job host's own: one that names a thread of this host otherwise is dropped, so no
        // other host files a marked thread under a master of his here.
        ...(args.masterId && !this.deps.registry.get(args.masterId) ? { masterId: args.masterId } : {})
      },
      link.message,
      { by: farBy(caller), projectPress: caller.projectPress, linkFrom: mark,
        ...(caller.carried ? { ceiling: caller.permission } : {}),
        ...(late ? { lateJob: late } : {}),
        ...this.keptBy(id) }
    ))
    this.remember(caller, thread.id)
    this.lastStatus.set(thread.id, thread.status)
    const created = this.deps.registry.get(thread.id) ?? thread
    return { sessionId: thread.id, title: created.title, cwd: created.cwd, projectId: project?.id ?? null, ...(late ? { job: noJobWords(this.hereName(), late.why) } : {}) }
  }

  /**
   * A subagent of a thread a job started in a repo, on this computer: in this host's copy of that repo, marked with the
   * job as its parent is, in a worktree of its own (sessions.ts create). Its place's New threads access, never above
   * its parent's.
   */
  private async spawnLinked(caller: CrossHostCaller, args: ThreadSpawnArgs, link: NonNullable<ThreadSpawnArgs['link']>, from: string): Promise<ThreadStartResult> {
    if (!link.starter) throw new Error('refused: the subagent names no repo as its parent’s')
    const refused = this.admitThread(caller.environmentId)
    if (!refused.ok) throw new Error(refused.reason)
    const { code, project, mark, late, worktree } = await this.linkedDestination(caller, link, from, args)
    const child = await this.startOwned(caller, undefined, (id) => this.deps.registry.startWith(
      {
        id,
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        agentType: args.agentType,
        ...(args.context1m ? { context1m: true } : {}),
        ...(project ? { projectId: project.id } : { workspaceId: code.id }),
        ...(worktree ? { worktree } : {}),
        title: args.title,
        parentId: caller.sessionId
      },
      link.message,
      {
        preamble: args.preamble !== false,
        by: farBy(caller), projectPress: caller.projectPress,
        ceiling: caller.permission,
        linkFrom: mark,
        ...(late ? { lateJob: late } : {}),
        ...(args.rules ? { standing: args.rules } : {}),
        ...(args.noMerge ? { before: async (created: SessionMeta) => this.deps.store.setSetting(`${NO_MERGE_PREFIX}${created.id}`, '1') } : {})
      }
    ))
    const created = this.deps.registry.get(child.id) ?? child
    // The row decides, as for a Work subagent: one that is not marked here is removed, never left running.
    if (!fencedSession(created)) {
      await this.deps.registry.delete?.(child.id)
      throw new Error('this host did not keep the subagent with its job; nothing was started')
    }
    if (args.autoTitle) this.deps.registry.titleFromTask?.(child.id, link.message)
    this.remember(caller, child.id)
    this.lastStatus.set(child.id, child.status)
    return { sessionId: child.id, title: created.title, cwd: created.cwd, projectId: project?.id ?? null, ...(late ? { job: noJobWords(this.hereName(), late.why) } : {}) }
  }

  /** One pull of a job host's link rows, through Work's links ask (`changed`); null while Work has not registered it. */
  /** The job host's link rows pulled here now, within LINK_PULL_WAIT_MS: true once that host answered. */
  private async askedLinks(host: string): Promise<boolean> {
    const pull = this.linkPull()
    if (!pull) return false
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), LINK_PULL_WAIT_MS)
    })
    try {
      return await Promise.race([pull(host).then((unreached) => !(unreached ?? []).some((u) => u.host === host), () => false), late])
    } finally {
      clearTimeout(timer)
    }
  }

  /** The fleet's reads (fleet/threads.ts) ask the same job hosts this host's reach asks. */
  fleetPull(): ((host: string) => Promise<readonly { host: string }[] | null>) | null {
    return this.linkPull()
  }

  private linkPull(coming?: string): ((host: string) => Promise<readonly { host: string }[] | null>) | null {
    const asks = this.linkAsks
    return asks ? async (host) => ((await asks(host, { kind: 'link', op: 'changed' }, coming)) as readonly { host: string }[] | null) : null
  }

  private hostName(id: string): string {
    return this.deps.environments().find((e) => e.id === id)?.name ?? id
  }

  /** What the link rule reads here: this host's workspaces, projects and threads. */
  private linkFacts(): Parameters<typeof scopeFactsOf>[0] {
    return {
      listWorkspaces: () => this.deps.registry.listWorkspaces?.() ?? [],
      getProject: (id) => this.deps.registry.listProjects().find((p) => p.id === id) ?? null,
      get: (id) => this.deps.registry.get(id)
    }
  }

  /**
   * A Work thread on another host spawns a subagent here: a Work thread of
   * this host's own workspace for that job, its parent the caller, in that
   * workspace's folder and never a worktree or a code project; or a
   * refusal. Its task came inside `work`, so a host that does not reach this
   * line never started anything.
   */
  private async spawnWork(caller: CrossHostCaller, args: ThreadSpawnArgs, work: ThreadSpawnWork, from: string): Promise<ThreadStartResult> {
    if (!caller.fenced) throw new Error("refused: only a job's thread can start a thread in that job on another computer.")
    if (!workEnabled(this.deps.store)) throw new Error(WORK_OFF)
    const home = await this.workHome(work, from)
    if (!home) throw new Error(noHomeWords(work))
    const child = await this.startOwned(caller, undefined, (id) => this.deps.registry.startWith(
      {
        id,
        scope: 'work',
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        agentType: args.agentType,
        ...(args.context1m ? { context1m: true } : {}),
        permission: caller.permission,
        title: args.title,
        workspaceId: home.chat ? null : home.workspace.id,
        parentId: caller.sessionId
      },
      work.task,
      { farWork: true, by: farBy(caller), projectPress: caller.projectPress, ...(args.rules ? { standing: args.rules } : {}) }
    ))
    const created = this.deps.registry.get(child.id) ?? child
    // The row decides: a child that is not a Work thread here is removed, never left running.
    if (sessionScopeOf(created) !== 'work') {
      await this.deps.registry.delete?.(child.id)
      throw new Error('this computer did not start the subagent in its job; nothing was started')
    }
    if (args.autoTitle) this.deps.registry.titleFromTask?.(child.id, work.task)
    this.remember(caller, child.id)
    this.lastStatus.set(child.id, child.status)
    return { sessionId: child.id, title: created.title, cwd: created.cwd, projectId: null, scope: 'work' }
  }

  private async spawn(caller: CrossHostCaller, args: ThreadSpawnArgs): Promise<ThreadStartResult> {
    const refused = this.admitThread(caller.environmentId)
    if (!refused.ok) throw new Error(refused.reason)
    const placed = await this.place(args.cwd, args.workRoot, args.project, undefined, caller.environmentId)
    const writer = args.agentType === 'implementer'
    const cwd =
      (writer && args.useWorktree
        ? await (this.deps.worktree ?? worktreeFor)(placed.cwd, `${caller.sessionId}-${Date.now() % 100000}`)
        : null) ?? placed.cwd
    const child = await this.startOwned(caller, undefined, (id) => this.deps.registry.startWith(
      {
        id,
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        agentType: args.agentType,
        ...(args.context1m ? { context1m: true } : {}),
        permission: caller.permission,
        projectId: placed.projectId,
        cwd,
        ...(placed.worktree ? { worktree: placed.worktree } : {}),
        title: args.title,
        // The box thread is the parent: this Mac lists that thread over its
        // link, so its fleet view shows the child under it (the parent's own
        // log lives on the box, which records the spawn there).
        parentId: caller.sessionId
      },
      args.task,
      {
        preamble: args.preamble !== false,
        by: farBy(caller), projectPress: caller.projectPress, plainFar: { jobHome: args.project?.jobHome ?? null },
        ...(args.rules ? { standing: args.rules } : {}),
        // Spawned from under a prototype: merge_branch refuses this child and its own subagents here (landsNothing.ts).
        // Marked between the create and the first message, so no call of its first turn can come before the mark.
        ...(args.noMerge
          ? {
              before: async (created: SessionMeta) => {
                this.deps.store.setSetting(`${NO_MERGE_PREFIX}${created.id}`, '1')
              }
            }
          : {})
      }
    ))
    // The spawner gave no title: write one from the task, here where the model call runs.
    if (args.autoTitle) this.deps.registry.titleFromTask?.(child.id, args.task)
    this.remember(caller, child.id)
    this.lastStatus.set(child.id, child.status)
    const job = this.noJobOf(child.id)
    return { sessionId: child.id, title: child.title, cwd, projectId: placed.projectId, ...(placed.cwdNote ? { cwdNote: placed.cwdNote } : {}), ...(job ? { job } : {}) }
  }

  /** Whether his other threads may read a thread here (work/scope.ts `opensNow`), for its owner's lines. */
  private opens(m: SessionMeta): boolean {
    return opensNow({ ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }, m)
  }

  /** Why a thread here has not its job's tools yet, for its starter. */
  private noJobOf(id: string): string | null {
    const block = this.deps.registry.plainBlockOf?.(id)
    const late = this.deps.registry.lateJobOf?.(id)
    return block ? jobLaterWords(block.job, this.hereName(), block.why) : late ? noJobWords(this.hereName(), late.why) : null
  }

  private stateOf(m: SessionMeta): CrossHostThreadState {
    const landed = this.landedOf(m.id)
    const noJob = this.noJobOf(m.id)
    const prototype = m.threadType === 'prototype' && !m.parentId ? this.prototypeOf(m) : null
    return {
      ...(prototype ? { prototype } : {}),
      sessionId: m.id,
      title: m.title,
      provider: m.provider,
      model: m.model,
      agentType: m.agentType,
      threadType: m.threadType,
      status: m.status,
      cwd: m.cwd,
      // As stamped here: its owner confirms a record that holds none (one registered by an older host).
      scope: sessionScopeOf(m),
      ...(opensRepo(m) ? { opensRepo: true as const } : {}),
      ...(inPlainFolder(m.id) ? { noBranch: true as const } : {}),
      fenced: fencedSession(m),
      open: this.opens(m),
      projectPress: protectedBatchThread(m),
      idleForSeconds: Math.max(0, Math.round((Date.now() - this.deps.registry.lastActivityAt(m.id)) / 1000)),
      parentSessionId: m.parentId,
      at: Date.now(),
      ...(this.deps.landing?.(m.id) ? { landing: true as const } : {}),
      // Stopped on a limit or a cut turn this host resumes by itself: its owner's batch counts it as not done, and
      // does not ask the master to fix what this host will bring back.
      ...(this.deps.registry.resumesItself?.(m.id) ? { resumes: true as const } : {}),
      ...(m.failure ? { failed: true as const } : {}),
      // Archived here by its owner's call: an owner whose archive reply was lost takes the prototype off its board
      // from this read. One he archived by hand says so instead (I R6-S3): its owner keeps the pointer while taking
      // it off the active board, so his restore here brings it back.
      ...(m.archived ? (this.deps.store.getSetting(`${BATCH_ARCHIVED_PREFIX}${m.id}`) ? { archivedByBatch: true as const } : { archivedByHand: true as const }) : {}),
      // Its last turn ended on his Stop and none has completed: its owner judges it as one of its own stopped so
      // (batch.ts blockOf, `interrupted`). Stopped after a completed turn, it is done there, and so here.
      ...(this.deps.registry.lastTurnStopped(m.id) && !this.deps.registry.hasCompletedTurn(m.id) ? { stopped: true as const } : {}),
      // Two facts, never one bit for both. No turn completed (`kickoff`): what every owner since that field holds the
      // end on. And, with it, whether the brief arrived (`briefIn`, the evidence the owner's own rule reads): a first
      // turn that ran and ended without completing is judged as one of the owner's own, a brief on its way is a wait.
      ...(this.firstTurnOwed(m.id) ? { kickoff: true as const, ...(this.deps.registry.hasUserText(m.id) ? { briefIn: true as const } : {}) } : {}),
      // A planner in its handoff: its plan complete and its build not yet its owner's (none made yet, or one this host
      // still owes its owner word of): not done there, as a planner of the owner's own with a complete plan and no build.
      ...(this.inHandoff(m) ? { handoff: true as const } : {}),
      // The stop it is on now: a give-up about another stop is over by the time its owner reads this.
      ...(this.deps.registry.limitStopId ? { stop: this.deps.registry.limitStopId(m.id) } : {}),
      ...(landed ? { landed } : {}),
      ...(noJob ? { job: noJob } : {}),
      protocol: CROSS_HOST_READS_PROTOCOL
    }
  }

  /**
   * A thread of another host's batch landed here (mergeReview.ts onLanded): kept as its last landing, which every
   * read of it carries (`stateOf`), so an owner whose `landed` report was lost on the way counts it from a read.
   */
  keepLanded(session: SessionMeta, landed: CrossHostLanded): void {
    if (!this.batchOwnerOf(session)) return
    // Where it landed is kept with the receipt, read now: the report and a read of it after a lost report agree.
    const repo = this.withRepo({ sessionId: session.id, branch: landed.branch }).repo
    this.deps.store.setSetting(`${LANDED_PREFIX}${session.id}`, JSON.stringify({ sha: landed.sha, branch: landed.branch, target: landed.target, subjects: landed.subjects, at: Date.now(), ...(repo ? { repo } : {}) }))
  }

  private landedOf(sessionId: string): CrossHostLanded | null {
    try {
      const v = JSON.parse(this.deps.store.getSetting(`${LANDED_PREFIX}${sessionId}`) ?? 'null') as CrossHostLanded | null
      return v && typeof v.sha === 'string' ? v : null
    } catch {
      return null
    }
  }

  /** A root prototype's looks, for its owner's batch: its state by this host's rule, and the builds his picks started here. */
  private prototypeOf(m: SessionMeta): FarPrototype | null {
    const doc = this.deps.looks?.(m.id)
    if (!doc) return null
    const owner = this.ownerOf(m.id)
    const builds = doc.picks
      .map((pick) => this.deps.registry.get(pick.threadId))
      .filter((b): b is SessionMeta => !!b && !b.archived && !!owner && this.ownerOf(b.id) === owner)
      .map((b) => this.stateOf(b))
    return { pinned: doc.looks.length, atWork: looksAtWork(m, doc.looks.length, doc.previews), showing: showingCount(m, doc), archivable: this.prototypeRest(m) === null, builds }
  }

  /**
   * Why a root prototype here is not one Archive done may take, by this host's rule (batch.ts `archivable` for a
   * local one), or null: settled cleanly (idle, done, or watching only its preview), no failure, nothing of his left
   * to pick, no landing or resume owed. Where this host holds no looks it cannot say, and the prototype stays.
   */
  private prototypeRest(m: SessionMeta): string | null {
    const doc = this.deps.looks?.(m.id)
    if (!doc) return 'its looks cannot be read'
    if (m.status !== 'idle' && m.status !== 'done' && m.status !== 'watching') return `it is ${m.status}`
    if (m.failure) return 'its last turn failed'
    if (looksAtWork(m, doc.looks.length, doc.previews)) return 'it is at work'
    if (showingCount(m, doc) > 0) return 'it is showing him looks to pick from'
    if (this.deps.landing?.(m.id)) return 'it is landing'
    if (this.deps.registry.resumesItself?.(m.id)) return 'it is owed a resume after a usage limit'
    // His Stop ended it before a turn completed: done for its batch, and left where it is, work he may pick up.
    if (this.deps.registry.lastTurnStopped(m.id) && this.firstTurnOwed(m.id)) return 'it was stopped before a turn completed'
    return null
  }

  /** A planner in its handoff (`CrossHostThreadState.handoff`): its plan complete and its build not yet its owner's.
   *  It ends only when the build is that owner's and the owner has answered for it (no word still owed), or when the
   *  build is gone or archived (the handoff ended with none, as for a planner there with no build). An implementation
   *  id alone ends nothing: it says nothing of which host holds the build. */
  private inHandoff(m: SessionMeta): boolean {
    if (m.threadType !== 'planning' || !m.planCompletedAt) return false
    if (!m.implementationId) return true
    const build = this.deps.registry.get(m.implementationId)
    if (!build || build.archived) return false
    return this.ownerOf(build.id) !== this.ownerOf(m.id) || this.childrenOwed().some((c) => c.sessionId === build.id)
  }

  /** It has completed no turn yet (`CrossHostThreadState.kickoff`). */
  private firstTurnOwed(sessionId: string): boolean {
    return !this.deps.registry.hasCompletedTurn(sessionId)
  }

  /**
   * A thread one of this host's threads started for a far owner's thread (a prototype's build, on his pick) is the
   * owner's as its starter is: its list, settles and landing go there, and its master's host counts it in the batch.
   */
  /**
   * A root thread made here for a master on another host (sessions.ts `create`, whatever started it): handed the owner
   * of the first of its starters that this host holds for that same master, before its first send (`carryOwner`, then
   * `crossHost.child`). One with an owner already (a start the master's host asked for) is that owner's.
   */
  joinFarMaster(thread: SessionMeta, starters: readonly string[]): void {
    if (this.ownerOf(thread.id)) return
    const from = starters.find((id) => !!this.ownerOf(id) && this.deps.registry.get(id)?.masterId === thread.masterId)
    if (from) this.carryOwner(from, thread.id)
  }

  carryOwner(fromId: string, toId: string): void {
    const owner = this.ownerOf(fromId)
    if (!owner || this.ownerOf(toId)) return
    const meta = this.deps.registry.get(toId)
    if (meta) this.lastStatus.set(toId, meta.status)
    // Its owner hears of it now, not at a read that a finished batch may never make: kept until the owner answers.
    // The debt is written before the owner mark: a host that stops between the two leaves a build with no owner,
    // which the next boot's recovery of its first message hands its owner again (looks.ts adoptBuild), debt and all;
    // never an owner with no word owed.
    const masterId = meta?.masterId ?? this.deps.registry.get(fromId)?.masterId
    if (masterId) this.saveChildren([...this.childrenOwed().filter((c) => c.sessionId !== toId), { owner, starterId: fromId, sessionId: toId, masterId }])
    this.deps.store.setSetting(`${OWNER_PREFIX}${toId}`, owner)
    if (masterId) void this.tellChildren()
  }

  /** The children this host owes their owner word of (crossHost.child), kept across a restart. */
  private childrenOwed(): OwedChild[] {
    try {
      const v = JSON.parse(this.deps.store.getSetting(CHILDREN_OWED) ?? '[]') as unknown
      return Array.isArray(v) ? (v as OwedChild[]).filter((c) => c && typeof c.sessionId === 'string' && typeof c.owner === 'string') : []
    } catch {
      return []
    }
  }

  private saveChildren(list: OwedChild[]): void {
    this.deps.store.setSetting(CHILDREN_OWED, list.length ? JSON.stringify(list.slice(-200)) : null)
  }

  /**
   * Tell each owner of the children it is owed (crossHost.child): one answer (known or not) settles one; a link down
   * or an older owner leaves it for the next try, by itself after UNSAID_RETRY_MS and at the next boot. One run at a
   * time; a second ask joins it. Exposed for tests.
   */
  tellChildren(): Promise<void> {
    this.telling ??= (async (): Promise<boolean> => {
      let left = false
      for (const c of this.childrenOwed()) {
        const meta = this.deps.registry.get(c.sessionId)
        const done = (): void => this.saveChildren(this.childrenOwed().filter((x) => x.sessionId !== c.sessionId))
        if (!meta) {
          done()
          continue
        }
        try {
          const answer = await this.reportTo<{ known?: boolean }>(c.owner, 'crossHost.child', {
            from: this.deps.environmentId,
            starterId: c.starterId,
            masterId: c.masterId,
            sessionId: meta.id,
            title: meta.title.slice(0, 300),
            status: meta.status,
            cwd: meta.cwd,
            provider: meta.provider,
            model: meta.model,
            agentType: meta.agentType,
            threadType: meta.threadType ?? null,
            // Its scope and its fence travel with it: the owner never guesses them (a Work planner's build is Work; a
            // code build a job's thread started is marked, inside the fence).
            scope: sessionScopeOf(meta),
            fenced: fencedSession(meta),
            open: this.opens(meta)
          })
          // Its owner holds no batch it could join (the batch is gone): the build is this host's own, as any thread
          // started here is, and its reports and landing stay here. Its membership goes with the owner mark: a
          // master that runs no batch would hold its landing for an end that never comes.
          // Membership first, then the owner mark, then the debt: a host that stops between any two keeps the debt,
          // and the retry's same answer finishes what is left (a build that already left its batch leaves again as nothing).
          if (answer?.known === false) {
            if (meta.masterId === c.masterId) this.deps.registry.leaveBatch?.(meta.id, c.masterId)
            if (this.ownerOf(meta.id) === c.owner) this.deps.store.setSetting(`${OWNER_PREFIX}${meta.id}`, null)
          }
          done()
        } catch (err) {
          left = true
          this.log(`${c.owner}: the build ${c.sessionId} not told yet (${err instanceof Error ? err.message : String(err)})`)
        }
      }
      if (left && !this.childAgain && !this.closed) {
        this.childAgain = setTimeout(() => {
          this.childAgain = null
          void this.tellChildren()
        }, UNSAID_RETRY_MS)
        this.childAgain.unref?.()
      }
      // A debt written while this pass was out (a second pick in the same visit) joined it and was not on its list:
      // with nothing failed there is no retry coming, so it gets a pass of its own.
      return !left && !this.closed && this.childrenOwed().length > 0
    })()
      .catch(() => false)
      .then((more): Promise<void> | void => {
        this.telling = null
        return more ? this.tellChildren() : undefined
      })
    return this.telling
  }
  private telling: Promise<void> | null = null
  private closed = false
  private childAgain: NodeJS.Timeout | null = null

  /** What a far reader's model may have of a thread here, asked at every read and as an open wait's answer leaves:
   *  the one rule (work/scope.ts `reach`), the reader being the peer the call came from and its fence as stamped there. */
  private async reachOf(caller: CrossHostCaller, meta: SessionMeta, from: string): Promise<Reach> {
    const facts = { ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }
    if (caller.standIn && sessionScopeOf(meta) !== 'work') {
      const code = workspaceOfSession(facts, meta)
      if (!caller.fenced || !caller.workspace || !code || workspaceKindOf(code) === 'work') return 'state'
      const source = await this.standInLink?.(caller.standIn, from, sideOf(facts, code))
      if (!source || (meta.linkFrom && (meta.linkFrom.host !== source.host || meta.linkFrom.workspaceId !== source.workspaceId))) return 'state'
    }
    // A grant for a job on another host is confirmed with that host first (A R9-S2).
    return reachConfirmed(facts, readerOf(caller), meta, this.linkPull())
  }


  /** The rows a check or a report reads: the latest turn, and a settled thread's settle. */
  private tailNow(meta: SessionMeta, settled: boolean): EventRow[] {
    return turnTail(this.deps.registry, meta.id, settled ? hasSettle : undefined)
  }

  /** The same for a far reader's ask, in its turn with the host's other history reads (historyReadGate.ts). */
  private tail(meta: SessionMeta, settled: boolean): Promise<EventRow[]> {
    return historyReads.run(() => this.tailNow(meta, settled))
  }

  /** A check's answer to `reader`: its words by `reach`; settled, a prototype's looks after them, as its push carries. */
  private check(meta: SessionMeta, reach: Reach, rows: EventRow[]): ThreadCheckResult {
    const settleSeq = unsettled(meta.status) ? undefined : settleSeqOf(rows)
    const turn = latestTurnRows(rows)
    const pending = pendingShape(turn)
    // The registry's own fold of the whole log, null when this pass has no list; only a meta with no answer is folded from the rows read.
    const tasks = meta.tasks !== undefined ? meta.tasks : todoProgress(rows)
    const known = { ...this.stateOf(meta), tasks, ...(settleSeq !== undefined ? { settleSeq } : {}) }
    if (reach === 'state') return { ...known, currentTurn: { toolCalls: [], lastText: '' }, pending: pending && { kind: pending.kind, requestId: pending.requestId } }
    const finals = turnWords(turn)
    const deltas = turn
      .filter((r) => r.event.type === 'assistant-text' && r.event.delta && !('parentCallId' in r.event && r.event.parentCallId))
      .map((r) => (r.event as { text: string }).text)
      .join('')
    const looks = unsettled(meta.status) ? '' : (this.deps.settleLines?.(meta) ?? '')
    const text = `${cutWords(finals.length ? finals : [deltas], Math.max(500, CHECK_WORDS_MAX - looks.length))}${looks}`
    return { ...known, currentTurn: { toolCalls: toolLinesOf(turn), lastText: reach === 'words' ? text : withMaterial(materialLineOf(reach.job), text) }, pending }
  }

  /**
   * A wait's answer, and the push's report (`reportSettle`, no `reader`: it keeps its own rule and adds the looks
   * itself). To a reader: its words by `reach`, asked as the answer leaves, so an unlink during an open wait holds;
   * settled, a prototype's looks after them, as its push carries (A R5-S4).
   */
  private report(meta: SessionMeta, settled: boolean, reached?: Reach, rows = this.tailNow(meta, settled)): ThreadWaitResult {
    const turn = latestTurnRows(rows)
    // The settle's fixed id: the push of this same settle, 300 ms on (SETTLE_DEBOUNCE_MS), says the same one.
    const settleSeq = settled ? settleSeqOf(rows) : undefined
    const reach = reached ?? 'words'
    const pending = meta.status === 'waiting' ? pendingShape(turn) : null
    const looks = reached !== undefined && settled ? (this.deps.settleLines?.(meta) ?? '') : ''
    const reply = `${cutWords(turnWords(turn), Math.max(500, CROSS_HOST_REPLY_MAX - looks.length))}${looks}`
    return {
      sessionId: meta.id,
      status: meta.status,
      settled,
      reply: reach === 'state' ? '' : reach === 'words' ? reply : withMaterial(materialLineOf(reach.job), reply),
      // Its state alone, said so: the reader holds no read of its settle (A R9-O3).
      ...(reach === 'state' ? { stateOnly: true as const } : {}),
      pending: reach === 'state' ? pending && { kind: pending.kind, requestId: pending.requestId } : pending,
      title: meta.title,
      at: Date.now(),
      ...(settleSeq !== undefined ? { settleSeq } : {})
    }
  }

  /** A wait on a kept start: until its brief is stored (the thread's own wait takes the rest), or the budget ends, when
   *  it answers placement. A refusal in placement is its answer. */
  private async waitPlaced(sessionId: string, budgetMs: number, reader: CrossHostCaller, from: string): Promise<ThreadWaitResult> {
    const until = Date.now() + budgetMs
    let kept = this.startingOf(sessionId)
    while (kept && !kept.refused && Date.now() < until) {
      await new Promise((r) => setTimeout(r, Math.min(PLACED_POLL_MS, Math.max(0, until - Date.now()))))
      kept = this.startingOf(sessionId)
    }
    if (kept?.refused) throw new Error(kept.refused)
    if (kept) return { sessionId, status: 'starting', settled: false, reply: '', pending: null, title: kept.args.title ?? '', at: Date.now(), placing: true, ...(kept.doing ? { placingNote: kept.doing } : {}) }
    return this.wait(sessionId, Math.max(0, until - Date.now()), reader, from)
  }

  private async wait(sessionId: string, budgetMs: number, reader: CrossHostCaller, from: string): Promise<ThreadWaitResult> {
    const now = this.deps.registry.get(sessionId)
    if (!now) throw new Error(`unknown session: ${sessionId}`)
    // The rows first, in the gate's turn; the reach last, as the answer leaves.
    const answer = async (meta: SessionMeta, settled: boolean): Promise<ThreadWaitResult> => {
      const rows = await this.tail(meta, settled)
      return this.report(meta, settled, await this.reachOf(reader, meta, from), rows)
    }
    if (!unsettled(now.status)) return answer(now, true)
    if (budgetMs <= 0) return answer(now, false)
    const settledMeta = await waitForSettled(this.deps.registry as SessionRegistry, sessionId, budgetMs)
    const after = this.deps.registry.get(sessionId) ?? now
    return answer(after, settledMeta !== null && !unsettled(after.status))
  }

  // ── a settle reported back to the box ──────────────────────────────

  private onMeta(meta: SessionMeta): void {
    // The batch's archive mark lives through the archive's own teardown (idle published while the archived bit is
    // still false, I R6-S2). A committed restore ends it: the batch's archive is over, and a later one by hand is
    // his alone. An uncommitted mark outside the call is a failed or interrupted archive's leavings, cleared the
    // same way so a later hand archive reads as his own.
    const mark = this.archiveMark(meta.id)
    if (mark && !meta.archived && (mark.committed || !this.archiving.has(meta.id))) this.deps.store.setSetting(`${BATCH_ARCHIVED_PREFIX}${meta.id}`, null)
    const owner = this.ownerOf(meta.id)
    if (!owner) return
    // A restore sends NOTHING to the owner (round 9's restore-settle is withdrawn, I R10-S1: a settle is a model
    // report, and it woke the master). The owner's cached hand archive is read at the press instead (`peekBatch`,
    // batch.ts `doneNow` and `archiveAll`): its board may lag a restore until the next full read; no act depends on it.
    const before = this.lastStatus.get(meta.id)
    this.lastStatus.set(meta.id, meta.status)
    if (before === undefined || !unsettled(before) || unsettled(meta.status)) return
    const prior = this.settleTimers.get(meta.id)
    if (prior) clearTimeout(prior)
    const timer = setTimeout(() => {
      this.settleTimers.delete(meta.id)
      const latest = this.deps.registry.get(meta.id)
      if (!latest || unsettled(latest.status)) return
      // Stopped on a usage limit or a cut turn this host resumes by itself: nothing for the owner to do, so no wake (limitResume.ts).
      if (this.deps.registry.resumesItself?.(meta.id)) return
      // Given up as it stopped: its give-up report is this settle, with what stopped it (tellGaveUp), owed or already
      // taken; a plain settle for the same stop would take its place at the parent.
      if (this.givenUp(meta.id)) return
      // Kept until the owner takes it, so an owner away now hears it when it is back (tellSettle).
      this.deps.store.setSetting(`${SETTLE_OWED_PREFIX}${meta.id}`, owner)
      void this.tellSettle(meta.id)
    }, SETTLE_DEBOUNCE_MS)
    timer.unref()
    this.settleTimers.set(meta.id, timer)
  }

  // ── what a batch thread here said, told to its master's host ───────

  /** Whether a host, reached now, says it does not apply a source's fence to what it is told (an older Docket: no
   *  CROSS_HOST_REACH). A host out of reach says nothing either way: what is for it waits, and is judged when it goes
   *  (A R8-S2). With no transport to ask (a test's service), it is taken to apply it. */
  private refusesReach(host: string): boolean {
    return !!this.deps.links && this.deps.links.via(host) !== null && !this.deps.links.offers(host, CROSS_HOST_REACH)
  }

  /** Whether a held line's source runs inside the Work fence now; one no longer here is taken to. */
  private fencedLine(line: CrossHostStatus): boolean {
    const meta = this.deps.registry.get(line.sessionId)
    return !meta || fencedSession(meta)
  }

  /** A row of a batch thread another host owns: its status or a decision goes to its master's timeline there. */
  private onRow(row: EventRow): void {
    const fact = threadFact(row)
    if (!fact?.text) return
    const meta = this.deps.registry.get(row.sessionId)
    if (!meta || meta.parentId) return
    const owner = this.batchOwnerOf(meta)
    if (!owner || !meta.masterId) return
    // Held on disk whatever its fence, as every line is (R1-S4): whether a fenced line may go is judged as it is sent,
    // by the owner reached then (A R8-S2, `flushSaid`).
    const held = this.unsaid.get(owner) ?? []
    held.push({ from: this.deps.environmentId, sessionId: meta.id, masterId: meta.masterId, title: meta.title.slice(0, 300), kind: fact.kind as CrossHostStatus['kind'], text: fact.text.slice(0, 600), at: row.ts, seq: row.seq })
    // A link down all night keeps the newest lines: the oldest give way. The one list is kept, since a send in flight reads its head.
    if (held.length > UNSAID_MAX) held.splice(0, held.length - UNSAID_MAX)
    this.unsaid.set(owner, held)
    this.saveSaid()
    void this.flushSaid(owner)
  }

  /** The lines a restart found not yet told, back on their lists; answers the owners they are for. */
  private loadSaid(): string[] {
    let kept: Record<string, CrossHostStatus[]> = {}
    try {
      const raw = this.deps.store.getSetting(UNSAID_KEY)
      const parsed = raw ? (JSON.parse(raw) as unknown) : null
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) kept = parsed as Record<string, CrossHostStatus[]>
    } catch {
      // A row that does not parse holds nothing.
    }
    for (const [owner, lines] of Object.entries(kept)) if (Array.isArray(lines) && lines.length) this.unsaid.set(owner, lines.slice(-UNSAID_MAX))
    return [...this.unsaid.keys()]
  }

  /** What is not yet told, on disk as it stands. */
  private saveSaid(): void {
    const kept = Object.fromEntries([...this.unsaid].filter(([, lines]) => lines.length))
    this.deps.store.setSetting(UNSAID_KEY, Object.keys(kept).length ? JSON.stringify(kept) : null)
  }

  /** Send what is held for an owner, oldest first; what does not go through stays for the next try (the next line,
   *  the next settle, the retry). One send an owner at a time: a second ask joins the one that is out. */
  private flushSaid(owner: string): Promise<void> {
    const out = this.saying.get(owner)
    if (out) return out
    if (!this.unsaid.get(owner)?.length) return Promise.resolve()
    const run = (async () => {
      // Threads the owner has not finished taking into its batch: their lines wait, in order, and the others go on.
      const joining = new Set<string>()
      try {
        for (;;) {
          const held = this.unsaid.get(owner) ?? []
          const line = held.find((l) => !joining.has(l.sessionId))
          if (!line) break
          // An owner reached now that does not apply a source's fence (an older Docket) would put a fenced source's
          // words into its master's news: the line is not sent (A R7-S5). Its state still reaches it by reads and settles.
          if (this.fencedLine(line) && this.refusesReach(owner)) {
            const at = held.indexOf(line)
            if (at >= 0) held.splice(at, 1)
            this.saveSaid()
            continue
          }
          const answer = await this.reportTo<{ later?: boolean } | null>(owner, 'crossHost.status', line)
          if (answer?.later && Date.now() - line.at < UNSAID_JOIN_WAIT_MS) {
            joining.add(line.sessionId)
            continue
          }
          // Gone only once it went through (or was waited for a day); the cap may have dropped it meanwhile.
          const i = held.indexOf(line)
          if (i >= 0) held.splice(i, 1)
          this.saveSaid()
        }
        if (!this.unsaid.get(owner)?.length) {
          this.unsaid.delete(owner)
          this.saveSaid()
          // Nothing left to try again.
          clearTimeout(this.sayAgain.get(owner))
          this.sayAgain.delete(owner)
        } else this.sayLater(owner)
      } catch (err) {
        // An older host has no crossHost.status, or the link is down: the lines wait, and are tried again by
        // themselves, so a link that comes back with no new line or settle still carries them.
        this.log(`${owner}: a thread's status not told (${err instanceof Error ? err.message : String(err)})`)
        this.sayLater(owner)
      }
      // Forgotten only once it has settled, a step after it is kept: a send that ends at once is never left behind as the one in flight.
    })().finally(() => this.saying.delete(owner))
    this.saying.set(owner, run)
    return run
  }
  private readonly saying = new Map<string, Promise<void>>()
  private readonly sayAgain = new Map<string, NodeJS.Timeout>()
  /** What is held for an owner is tried again by itself in UNSAID_RETRY_MS. */
  private sayLater(owner: string): void {
    if (this.sayAgain.has(owner)) return
    const timer = setTimeout(() => {
      this.sayAgain.delete(owner)
      void this.flushSaid(owner)
    }, UNSAID_RETRY_MS)
    timer.unref()
    this.sayAgain.set(owner, timer)
  }

  /** One report to the owner of a thread here, whichever way its socket runs. */
  private reportTo<T>(owner: string, method: 'crossHost.settled' | 'crossHost.landing' | 'crossHost.status' | 'crossHost.child', params: unknown): Promise<T> {
    // A landing says where it actually lands: the repository its thread's checkout reads here (batch.ts otherDestination).
    // Its subjects are cut here, on every word of it: the owner refuses the whole call for one past its limit.
    if (method === 'crossHost.landing') {
      const landing = params as CrossHostLanding
      params = this.withRepo({ ...landing, subjects: landingSubjects(landing.subjects) })
    }
    if (this.deps.links) return this.deps.links.call<T>(owner, method, params, CROSS_HOST_CALL_MS)
    const request = this.deps.link(owner)
    if (!request) return Promise.reject(new Error(`${owner} is not linked`))
    return request(method, params, { timeoutMs: CROSS_HOST_CALL_MS }) as Promise<T>
  }

  private withRepo<P extends { sessionId?: string; branch?: string }>(params: P): P & { repo?: string } {
    const meta = params.sessionId ? this.deps.registry.get(params.sessionId) : null
    const project = meta?.projectId ? this.deps.registry.listProjects().find((p) => p.id === meta.projectId) : null
    // A thread at a workspace's own folder has no project: its workspace still names the repository it lands in.
    const selected = params.branch && meta?.openedRepos?.find(r => r.branch === params.branch)
    const workspaceId = selected ? selected.workspaceId : project?.workspaceId ?? meta?.workspaceId
    const repo = workspaceId ? this.deps.registry.listWorkspaces?.().find((w) => w.id === workspaceId)?.githubRepo : null
    return repo ? { ...params, repo } : params
  }

  /** Answers whether the owner took it: `told`, `never` when it never can (an older host without the method, a host
   *  no longer linked), else `later`. */
  private async reportSettle(owner: string, meta: SessionMeta, gaveUp?: CrossHostSettled['gaveUp']): Promise<'told' | 'never' | 'later'> {
    // When the state it reports was read: the owner drops it if it holds a newer read.
    const at = Date.now()
    const rows = this.tailNow(meta, true)
    const report = this.report(meta, true, undefined, rows)
    // What its threads said goes first, so the settle never wakes a master ahead of the lines it should read with it.
    if (this.unsaid.get(owner)?.length) await this.flushSaid(owner)
    // What the push carries is chosen by its recipient's fence, on the owner (its record's `fenced`, `wordsReach`): a
    // Work starter takes its child's reply, a code master its state (A R7-S8). Only an owner that does not say it applies
    // a source's fence (an older Docket, no CROSS_HOST_REACH) is sent a fenced source's settle as its state alone (A R7-S5).
    const protectedReply = writerNeedsPress(id => this.deps.registry.get(id), meta.id)
    const statusOnly = (fencedSession(meta) && this.refusesReach(owner)) ||
      (protectedReply && !this.deps.links?.offers(owner, CROSS_HOST_PRESS))
    try {
      await this.reportTo(owner, 'crossHost.settled', {
        ...(protectedReply && !statusOnly ? { projectPress: true } : {}),
        from: this.deps.environmentId,
        sessionId: meta.id,
        // The thread that spawned it, else the one that started it: the owner's record sits under that thread.
        parentSessionId: meta.parentId ?? meta.startedBy ?? null,
        title: protectedReply && statusOnly ? 'Thread' : meta.title,
        status: meta.status,
        open: this.opens(meta),
        // A prototype names the looks it shows, as a local one's settle does: the master has them without opening it.
        reply: statusOnly ? '' : `${cutWords(turnWords(latestTurnRows(rows)), REPORT_WORDS_MAX)}${this.deps.settleLines?.(meta) ?? ''}`.slice(0, SETTLE_REPLY_MAX),
        pending: statusOnly && report.pending ? { kind: report.pending.kind, requestId: report.pending.requestId } : report.pending,
        completedTurn: completedTurn(this.deps.registry, meta),
        at,
        ...(report.settleSeq !== undefined ? { settleSeq: report.settleSeq } : {}),
        // The status rule covers the give-up too: what stopped a linked Work thread (its login, its limit) is its words.
        ...(gaveUp ? { gaveUp: statusOnly ? { ...gaveUp, failure: '' } : gaveUp } : {})
      })
      return 'told'
    } catch (err) {
      // An older host has no crossHost.settled, or the link is down; a wait still sees the state.
      const words = err instanceof Error ? err.message : String(err)
      this.log(`${owner}: settle of ${meta.id} not reported (${words})`)
      return NEVER_TAKEN.test(words) ? 'never' : 'later'
    }
  }

  // ── a batch thread here landing (merge_branch on this host) ────────

  /** The host whose batch a thread here is, when not this host's: its owner decides its hold, hears its receipt and
   *  its timeline. One fact: a thread whose master lives here is this host's own batch child, whoever started it; its
   *  starter keeps only its replies and its reach (the owner mark). */
  batchOwnerOf(session: SessionMeta): string | null {
    if (!session.masterId || this.deps.registry.get(session.masterId)) return null
    return this.ownerOf(session.id)
  }

  /**
   * merge_branch's hold hook for a thread of another host's batch: the
   * branch goes to origin first, then the owner is asked; under
   * all-at-once the answer is the HELD text the thread reads, else null
   * (merge now). A local thread answers null (the local engine decides).
   * An owner out of reach refuses the merge rather than landing blind.
   *
   * `signal` is the landing's cancel (his Stop). Stopped during the push,
   * the owner is not asked. Stopped while it was asked, a hold it answered
   * is let go of (`withdraw`), and null then means nothing is held: the
   * landing reads its cancel and stops. A reply that is lost may be one
   * the owner wrote a hold for, so the owner is asked once more: an ask is
   * the same hold of the same commit there, and its answer says what the
   * owner holds now, where a guess would refuse a commit its end merges.
   */
  /** What an owner host said it knows, as of its last call (0: an older owner, or none heard). */
  private ownerProtocol(owner: string): number {
    try {
      const v = JSON.parse(this.deps.store.getSetting(OWNER_PROTOCOLS) ?? '{}') as Record<string, unknown>
      return typeof v[owner] === 'number' ? (v[owner] as number) : 0
    } catch {
      return 0
    }
  }

  private heardOwner(owner: string, protocol: number): void {
    if (this.ownerProtocol(owner) === protocol) return
    let all: Record<string, number> = {}
    try {
      all = JSON.parse(this.deps.store.getSetting(OWNER_PROTOCOLS) ?? '{}') as Record<string, number>
    } catch {
      all = {}
    }
    this.deps.store.setSetting(OWNER_PROTOCOLS, JSON.stringify({ ...all, [owner]: protocol }))
  }

  async landingHold(session: SessionMeta, landing: { cwd: string; branch: string; target: string; subjects: string[]; head?: string }, signal?: AbortSignal): Promise<string | null> {
    const owner = this.batchOwnerOf(session)
    if (!owner) return null
    // A branch that IS the project branch has nothing to hold: pushing it to origin for the owner to merge later would
    // be the landing itself, done before the batch's word and whatever `push` says. It lands by its own push, and the owner hears it landed.
    if (landing.branch === landing.target) return null
    if (session.openedRepo) {
      // The owner cannot recheck a private checkout at its batch end.
      // Older hosts reject this phase without recording anything.
      const check: CrossHostLanding = {
        from: this.deps.environmentId, sessionId: session.id, masterId: session.masterId!,
        phase: 'check', branch: landing.branch, target: landing.target, subjects: []
      }
      const answer = await this.reportTo<CrossHostLandingResult>(owner, 'crossHost.landing', check)
      if (answer?.hold !== false) throw new Error('This batch holds landings on another computer that cannot verify the private checkout.')
      return null
    }
    // A marked thread's landing is one checked commit (`head`): origin's branch takes that commit, and the owner is told which.
    await (this.deps.pushBranch ?? pushBranchToOrigin)(landing.cwd, landing.branch, landing.head)
    if (signal?.aborted) return null
    const params: CrossHostLanding = {
      from: this.deps.environmentId,
      sessionId: session.id,
      masterId: session.masterId!,
      phase: 'ask',
      branch: landing.branch,
      target: landing.target,
      subjects: landing.subjects,
      ...(landing.head ? { sha: landing.head } : {})
    }
    const ownerName = this.deps.environments().find((e) => e.id === owner)?.name ?? owner
    const held = `HELD: the batch lands all at once; the master (on ${ownerName}) will merge ${landing.branch} from origin when every thread is done.`
    // An owner older than the provisional hold gets the hold it knows, `ask`, taken at once, and never a `hold` or a
    // `confirm` (it would refuse both, and a retried confirm must never read as a fresh ask there). Its real answer
    // to a Stop is what the thread is told.
    if (this.ownerProtocol(owner) < CROSS_HOST_OWNER_PROTOCOL) return this.legacyHold(owner, ownerName, params, held, landing, signal)
    // This landing's own id, on every word of it: the owner's hold of it is provisional (nothing its end merges) until
    // the confirm below, so a hold whose answer was lost, and then his Stop, leaves the owner nothing to merge.
    const holdId = randomUUID()
    const hold: CrossHostLanding = { ...params, phase: 'hold', holdId }
    const withdrawWord: CrossHostLanding = { ...hold, withdraw: true }
    // On disk before the owner hears of it, and kept until the owner answers the handshake's last word: a host that
    // exits mid-handshake (before the ask's answer, or with the confirm in flight) sends at its next start what it
    // owes, a withdrawal until the hold is taken here, the confirm after. This process sends it itself meanwhile.
    this.handshaking.add(holdId)
    this.oweLanding(owner, withdrawWord)
    try {
      const ask = (): Promise<CrossHostLandingResult> => this.reportTo<CrossHostLandingResult>(owner, 'crossHost.landing', signal?.aborted ? withdrawWord : hold)
      /** Nothing is held here: the owner is told to let go of any hold of this id, now or once the link is back. */
      const withdraw = async (): Promise<void> => {
        await this.reportTo(owner, 'crossHost.landing', withdrawWord).then(
          () => this.paidLanding(holdId),
          () => undefined
        )
      }
      let verdict: CrossHostLandingResult
      try {
        verdict = await ask()
      } catch {
        try {
          verdict = await ask()
        } catch (err) {
          await withdraw()
          throw new Error(
            `the master's host (${ownerName}) could not be asked about this landing: ${err instanceof Error ? err.message : String(err)}. Nothing is held: a hold it may have recorded before its answer was lost is let go of once it answers. Call ${MERGE_BRANCH_TOOL_NAME} again once it is back.`
          )
        }
      }
      if (!verdict.hold) {
        // The owner answered and holds nothing of it: nothing is owed.
        this.paidLanding(holdId)
        return null
      }
      // His Stop came while the owner was asked, and it holds the branch: it lets go of it (now, or once it answers).
      if (signal?.aborted) {
        await withdraw()
        return null
      }
      // The hold is taken here: what is owed is now the confirm, on disk before it goes. One that does not go through
      // is sent once the link is back; until then the owner's end waits for it.
      const confirm: CrossHostLanding = { ...params, phase: 'confirm', holdId }
      this.oweLanding(owner, confirm)
      let confirmed: CrossHostLandingResult | null = null
      try {
        confirmed = await this.reportTo<CrossHostLandingResult>(owner, 'crossHost.landing', confirm)
      } catch {
        confirmed = null
      }
      if (confirmed) this.paidLanding(holdId)
      // The owner answered and no longer holds it (its thread left the batch, a newer landing took its place): it is
      // not HELD, and nothing was merged here either.
      if (confirmed && !confirmed.hold)
        throw new Error(`the master's host (${ownerName}) no longer holds ${landing.branch} for this landing, so it was not held and nothing was merged. Call ${MERGE_BRANCH_TOOL_NAME} again to land it.`)
      this.log(`${owner}: ${landing.branch} of ${session.id} held for the batch's end (pushed to origin)`)
      return `${held} Your work is recorded; you are done with it.`
    } finally {
      this.handshaking.delete(holdId)
      // A word the handshake could not get answered is the retry's now.
      if (this.owedLandingList().some((o) => o.word.holdId === holdId)) {
        this.log(`${owner}: this landing's ${this.owedLandingList().find((o) => o.word.holdId === holdId)!.word.withdraw ? 'withdrawal' : 'confirm'} is owed (${holdId}); sent once it answers`)
        this.owedAgain()
      }
    }
  }

  /** The hold as an owner older than `hold` knows it: one `ask`, asked again once if its answer is lost, and a Stop
   *  told with that owner's own answer to the withdrawal (it may keep the hold). No confirm is ever sent it. */
  private async legacyHold(owner: string, ownerName: string, params: CrossHostLanding, held: string, landing: { branch: string; head?: string }, signal?: AbortSignal): Promise<string | null> {
    const ask = (): Promise<CrossHostLandingResult> => this.reportTo<CrossHostLandingResult>(owner, 'crossHost.landing', { ...params, ...(signal?.aborted ? { withdraw: true } : {}) })
    let verdict: CrossHostLandingResult
    try {
      verdict = await ask()
    } catch {
      try {
        verdict = await ask()
      } catch (err) {
        throw new Error(
          `the master's host (${ownerName}) could not be asked about this landing: ${err instanceof Error ? err.message : String(err)}. It runs an older Docket and may have recorded the hold before its answer was lost; if it did, the batch's end merges ${landing.head ? landing.head.slice(0, 10) : landing.branch} from origin unless the master takes this thread out of the batch.`
        )
      }
    }
    if (verdict.hold && signal?.aborted) verdict = await ask().catch(() => verdict)
    if (!verdict.hold) return null
    return signal?.aborted
      ? `${held} The Stop came while the master's host was being asked, and it still holds the branch: the batch's end merges it unless the master takes this thread out of the batch.`
      : `${held} Your work is recorded; you are done with it.`
  }

  private owedLandingList(): { owner: string; word: CrossHostLanding }[] {
    try {
      const v = JSON.parse(this.deps.store.getSetting(OWED_LANDINGS) ?? '[]') as unknown
      return Array.isArray(v) ? (v as { owner: string; word: CrossHostLanding }[]).filter((o) => o && typeof o.owner === 'string' && o.word?.holdId) : []
    } catch {
      return []
    }
  }

  /** A landing's word its owner has not answered: kept on disk (one per landing id, the newest) until it answers. */
  private oweLanding(owner: string, word: CrossHostLanding): void {
    const list = [...this.owedLandingList().filter((o) => o.word.holdId !== word.holdId), { owner, word }].slice(-200)
    this.deps.store.setSetting(OWED_LANDINGS, JSON.stringify(list))
    if (!this.handshaking.has(word.holdId!)) this.owedAgain()
  }

  private owedAgain(): void {
    if (this.owedTimer) return
    this.owedTimer = setTimeout(() => {
      this.owedTimer = null
      void this.sendOwedLandings()
    }, UNSAID_RETRY_MS)
    this.owedTimer.unref?.()
  }
  private owedTimer: NodeJS.Timeout | null = null

  /** The owner answered a landing's last word: nothing of it is owed any more. */
  private paidLanding(holdId: string): void {
    this.deps.store.setSetting(OWED_LANDINGS, JSON.stringify(this.owedLandingList().filter((x) => x.word.holdId !== holdId)))
  }
  /** the landings whose handshake runs in this process now: their owed word is theirs to send, not the retry's */
  private readonly handshaking = new Set<string>()

  /** Sends what landings owe their owners; what does not go through stays, and is tried again. */
  async sendOwedLandings(): Promise<void> {
    const owed = this.owedLandingList().filter((o) => !this.handshaking.has(o.word.holdId!))
    for (const o of owed) {
      try {
        const answer = await this.reportTo<CrossHostLandingResult>(o.owner, 'crossHost.landing', o.word)
        // Sent by the handshake itself meanwhile, or replaced by a newer word of it: only this word is paid.
        const now = this.owedLandingList().find((x) => x.word.holdId === o.word.holdId)
        if (now && now.word.phase === o.word.phase && !!now.word.withdraw === !!o.word.withdraw) this.paidLanding(o.word.holdId!)
        this.log(`${o.owner}: the owed ${o.word.withdraw ? 'withdrawal' : 'confirm'} of ${o.word.holdId} sent${o.word.phase === 'confirm' && !answer?.hold ? '; it no longer holds it' : ''}`)
      } catch {
        // Still out of reach: tried again.
      }
    }
    if (this.owedLandingList().some((o) => !this.handshaking.has(o.word.holdId!))) this.owedAgain()
  }

  /**
   * merge_branch's read of a marked thread's link (docs/agents/workspace-links.md "What a marked thread keeps"): null
   * while the code workspace it runs in here is still linked to the job that started it, else the refusal. So his
   * unlink stops a landing, and a thread in a workspace no link of its job names lands nothing. This host's rows
   * first; a copy that says not linked is checked with the job's host once more, as a start is (`checkLinked`).
   */
  async landingLink(session: SessionMeta): Promise<string | null> {
    if (session.linkFrom?.projectSector) {
      const sites = this.deps.registry.projectSites
      if (!sites) return 'refused: this computer cannot confirm the job’s repo link.'
      try { await sites.confirm(session) }
      catch (err) { return `refused: ${err instanceof Error ? err.message : String(err)}` }
      return null
    }
    const from = session.linkFrom
    if (!from) return 'refused: this thread names no job that started it, so no link lets it land; nothing was merged'
    const facts = { ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }
    const job = linkedWorkspaceName(facts, from, 'work')
    const code = (this.deps.registry.listWorkspaces?.() ?? []).find((w) => w.id === session.workspaceId)
    if (!code) return `refused: this thread is in no repo of this computer, so no link of ${job} names it; nothing was merged`
    // A job on another host keeps its links, and the rows here are a copy that can lag his unlink (the link to that
    // host down, its tell delayed): the job's host is asked first, and the rows read after its answer; a host that
    // cannot be asked lets nothing land. Only a marked thread pays for this, and only a pull of the link rows.
    if (from.host !== facts.host && !(await this.askedLinks(from.host)))
      return `refused: ${this.hostName(from.host)} keeps the links of ${job} and could not be asked whether ${code.name} is still linked to it; nothing was merged. Call merge_branch again in a moment.`
    const found = await checkLinked(facts, from, sideOf(facts, code), from.host, this.linkPull())
    if (found === 'linked') return null
    if (found === 'unasked') return `refused: ${this.hostName(from.host)} keeps the links of ${job} and could not be asked whether ${code.name} is still linked to it; nothing was merged. Call merge_branch again in a moment.`
    return `${notLinkedWords(code.name, job)} Nothing was merged.`
  }

  /** merge_branch's landed hook for a thread of another host's batch: the owner's land step counts it and fetches origin. */
  landingDone(session: SessionMeta, landed: { branch: string; target: string; sha: string; subjects: string[] }): boolean {
    const owner = this.batchOwnerOf(session)
    if (!owner) return false
    const params: CrossHostLanding = {
      from: this.deps.environmentId,
      sessionId: session.id,
      masterId: session.masterId!,
      phase: 'landed',
      branch: landed.branch,
      target: landed.target,
      subjects: landed.subjects,
      sha: landed.sha,
      // The time kept with it (`keepLanded`), so the receipt and a read of it agree on when it landed.
      at: (() => {
        const kept = this.landedOf(session.id)
        return kept?.sha === landed.sha && typeof kept.at === 'number' ? kept.at : Date.now()
      })()
    }
    void this.reportTo(owner, 'crossHost.landing', params).catch((err: unknown) => {
      this.log(`${owner}: landing of ${session.id} not reported (${err instanceof Error ? err.message : String(err)})`)
    })
    return true
  }
}

/** The offer this Mac adds to its peer.register: it runs threads for the hosts it links to. */
export const crossHostOffers = (): string[] => [CROSS_HOST_OFFER, START_ONCE, CROSS_HOST_REACH, CROSS_HOST_PRESS, START_AGAIN, TRIAL_OFFER]

/** A settle's fixed id on this host: the seq of the thread's newest own status row (a subagent's is its own business).
 *  Undefined with none. */
export function settleSeqOf(rows: readonly EventRow[]): number | undefined {
  for (let i = rows.length - 1; i >= 0; i--) {
    const e = rows[i].event
    if (e.type === 'status' && !('parentCallId' in e && e.parentCallId)) return rows[i].seq
  }
  return undefined
}

/** Whether these rows hold the status row settleSeqOf takes. */
const hasSettle = (rows: readonly EventRow[]): boolean => settleSeqOf(rows) !== undefined
