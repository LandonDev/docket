import { JOB_ADOPT_FEATURE } from '@shared/moveFeature'
import type { LinkedTaskReceipt } from '@shared/contract-work-links'
import { isTrial, TRIAL_STAYS_HERE } from './modelTests/fence'
import type { TaskBinding } from './work/links/task'
import { taskAccess } from './work/links/rows'
import { taskReport } from './work/links/rule'
import type { ServerPush } from '@shared/contract'
import { queuedNote } from './deliver'
import { gaveUpReport } from '@shared/limitResume'
import type { MacBridgePush } from '@shared/contract-macbridge'
import {
  BOX_HOST_ALIAS,
  CROSS_HOST_CALL_MS,
  CROSS_HOST_PLACING_PROTOCOL,
  START_ONCE,
  CROSS_HOST_REACH,
  CROSS_HOST_PRESS,
  CROSS_HOST_CALL_SLACK_MS,
  CROSS_HOST_READ_MS,
  CROSS_HOST_WAIT_WINDOW_MS,
  CrossHostLandingSchema,
  CrossHostSettledSchema,
  CrossHostStatusSchema,
  CrossHostChildSchema,
  MAC_HOST_ALIAS,
  ANY_HOST_ALIAS,
  decodeAgentId,
  encodeAgentId,
  CROSS_HOST_OWNER_PROTOCOL,
  CROSS_HOST_PROTOCOL,
  CROSS_HOST_MASTER_WORD_PROTOCOL,
  isCrossHostReportMethod,
  isRemoteAgentId,
  THREAD_LIST_MAX,
  type CrossHostCaller,
  type CrossHostLanding,
  type CrossHostStatus,
  type CrossHostChild,
  type CrossHostLandingResult,
  type CrossHostPeerMethod,
  type CrossHostSettled,
  type CrossHostThreadState,
  type FarPrototype,
  type ThreadAdoptResult,
  type ThreadJoinResult,
  type ThreadAskRuleResult,
  type ThreadCheckResult,
  type ThreadEventsResult,
  type ThreadReadResult,
  type ThreadSpawnArgs,
  type WorkHome,
  type ThreadStartArgs,
  type ThreadStartResult,
  type ThreadWaitResult
} from '@shared/contract-crosshost'
import type { SessionMeta, SessionStatus } from '@shared/events'
import type { ProjectLinkFacts } from '@shared/projectLinks'
import type { EffectiveRules } from '@shared/standingRules'
import { FENCED_TITLE, fencedSession, sessionScopeOf, statusOnlyReport, wordsReach } from '@shared/work/ids'
import { batchGone, batchMembershipFrom, CODE_REPLY_IS_MATERIAL, farMasterWords, OWN_HOST_ONLY, INTERRUPT_WORDS, taskTitle, WAIT_RAN_OUT, type ResolvedSpawn } from './orchestration'
import { landsNothing } from './landsNothing'
import type { HostTransport } from './remote/hostLinks'
import { nanoid } from 'nanoid'
import { ARCHIVE_THREADS_TOOL_NAME } from '@shared/gate'
import { BRIEF_MAX, BRIEF_PREFIX } from './startAgain'
import { PeerOfflineError, PeerRefusal, servePeerCall, type LinkRequest } from './remote/peerCalls'
import { ANY_MAC, type MacChoice } from './remote/macChoice'
import { hasWork, listHosts, meets, needsAnyComputer, normalizedNeeds, pickHost, placeable, plainWords, PLATFORM_NEEDS, type ListedHost } from './placement'
import type { HostEntry, HostsAnswer } from '@shared/hostFacts'
import { numbersOf, pressureWords } from '@shared/hostPressure'
import { isOpen } from '@shared/hostRoom'
import { projectPressUp, repoTextUp, routineMayRun, routineRunUp, writerNeedsPress, WorkRefused } from './work/scope'

/**
 * The asking side of threads on another host (docs/box.md "Threads across
 * hosts"). A thread here names a host when it starts a thread or spawns an
 * agent (`environmentId`: an id, `mac` for its Mac, `box` for the one host
 * linked from here), and every id that comes back is
 * `<environmentId>:<sessionId>`, so the supervision tools route to that
 * host without the model knowing. Nothing here runs a thread: each call
 * goes over whichever socket reaches the host (remote/hostLinks.ts: a
 * `peer.call` down a socket the host registered here, or a request on the
 * host's listener over this host's own link) and the host serves it against
 * its own registry (remote/crossHostThreads.ts). Both objects are built on
 * every host, so the Mac asks the box the way the box asks the Mac.
 *
 *  - Which host: an id is itself; `mac` is the thread's Mac bridge peer
 *    (`macBridge.thread.<id>`, an ancestor's counts), else the only host
 *    registered here with the offer; `box` is the only saved host this
 *    process holds a link to; nothing is the bridge peer, else the only
 *    host reachable either way. A refusal names what to set.
 *  - A wait is a loop of calls no longer than CROSS_HOST_WAIT_WINDOW_MS each,
 *    so a link that drops mid-wait is noticed within a window: the call then
 *    answers the last state this host saw with `linkDown: true` instead of
 *    hanging or throwing.
 *  - What a thread started or spawned is kept here (`crossHost.children.
 *    <sessionId>`), so list_agents still names it, with its last known
 *    state, while the host is away, and a spawned agent is recorded in the
 *    parent's log (`agent-spawned` with the host's environment id) so the
 *    fleet view shows it beside the local children.
 *  - A thread a master or a batch root starts on another host is a batch
 *    member there (thread.start carries the masterId) and is indexed here
 *    under the master (`crossHost.batch.<masterId>`), so the batch engine
 *    (batch.ts) counts it, pauses and archives it over the link, and takes
 *    its landing reports (`crossHost.landing`) from its host.
 */

export const CHILDREN_PREFIX = 'crossHost.children.'
/** The stop of a far thread whose give-up a parent here was last told, by `host:session`: each is told once. */
const GAVE_UP_TOLD_PREFIX = 'crossHost.gaveUpTold.'
/** The newest settle of a far thread a parent here was told, by `host:session`: its host sends one again until it hears
 *  the answer, so one whose answer was lost comes twice and is taken once (N1). */
const SETTLE_TOLD_PREFIX = 'crossHost.settleTold.'
/** The threads of a master's batch on other hosts: pointers into the parents' child records. */
export const BATCH_PREFIX = 'crossHost.batch.'
/** The thread here that holds a far thread its host started from one held here (`<envId>.<sessionId>`): its reports name the starter there. */
export const HOLDER_PREFIX = 'crossHost.holder.'
/** A far prototype archived out of a batch (`<envId>.<sessionId>`): its master and holder, for the builds its later picks start. */
export const ARCHIVED_STARTER_PREFIX = 'crossHost.archivedStarter.'
/** The far threads that left a master's batch here (`<masterId>`: encoded ids, newest last, capped): a line from one is
 *  dropped, where one from a thread not yet taken in is asked again (crossHost.status). */
export const LEFT_PREFIX = 'crossHost.left.'
const LEFT_MAX = 500
/** Threads one thread may hold on other hosts at a time (started and spawned together): `holds`, never how many it
 *  ever started. */
export const CROSS_HOST_MAX_PER_THREAD = 64
/** The records of far threads a thread no longer holds (`<sessionId>`: newest last, capped): they left its batch, were
 *  archived or deleted there. Read by id alone (a check, a transcript, a run plan's wait for what landed). */
export const PAST_PREFIX = 'crossHost.past.'
const PAST_MAX = 256
/** How long each host has to say what it still holds before a start at the cap is refused. */
const ROOM_ASK_MS = 5_000

/** The last state this host saw of a thread on another, kept with the id. */
export interface RemoteChildRecord {
  environmentId: string
  sessionId: string
  title: string
  /** 'started' for app.startThread, 'spawned' for app.spawnAgent. */
  kind: 'started' | 'spawned'
  status: SessionStatus
  cwd: string
  provider: string
  model: string
  /** the effort it was started with, when this host asked for it */
  reasoning?: string
  agentType: string
  threadType?: string | null
  /** The master (here) whose batch the thread belongs to. */
  masterId?: string
  /** Where placement by load put it and why ("Mac mini: The box is at 97% memory"), for a start the app placed. */
  placed?: string
  /** A code thread a Work thread here started across a workspace link: its reply reaches that thread as material. */
  linkCode?: boolean
  linkedTask?: TaskBinding
  /** Its scope as known here: true a Work thread (a Work start, a code thread's start into a linked job, a Work
   *  planner's build): it lands no branch; false a code thread; absent not known (a child an older host registered),
   *  and its words reach no master that loads his own servers until its host's read says (`touch`). Never coerced. */
  work?: boolean
  /** A job's thread that opened a repo to change (shared/openedRepos.ts): it lands a branch after all. Set and cleared by every full read. */
  opensRepo?: boolean
  /** It works in a folder with no branch to land (plainFolder.ts), by its host's full read. */
  noBranch?: boolean
  /** Its job did not come with it (`ThreadStartResult.job`), and its starter has been told. */
  noJob?: true
  /** Whether it runs inside the Work fence (Work scope, or marked): its words reach a master outside the fence as its
   *  state alone (`wordsReach`). Known from the start, the spawn, its registration or a full read (`fenced`); absent
   *  not known, and then state alone too. A record that knows only its scope does not know its fence. */
  fenced?: boolean
  /** Whether his other threads may read it, as its host last said (`CrossHostThreadState.open`): its title may be said. */
  open?: boolean
  /** Only a full read can confirm false. A protected settle can close restart before the next read. */
  projectPress?: boolean
  /** A prototype's looks as its host last told them: its pins, whether it still works, how many it shows him. */
  prototype?: Omit<FarPrototype, 'builds'>
  /** Archived on its host by his own hand (`CrossHostThreadState.archivedByHand`): still the batch's member, its
   *  pointer kept for his restore there, but off the active board, out of Archive done's pick and off the end's
   *  wait (batch.ts `members`). Set and cleared by every full read. */
  byHand?: true
  seenAt: number
  /** When this host first recorded it: the start of a thread started from here. Absent on a record from before it was kept. */
  recordedAt?: number
  /** A batch's start whose host has not answered it yet (its answer lost, or still out). Sent again, the same start
   *  under the same id, at every read of that host until it answers (`resendStarts`); the batch keeps it meanwhile. */
  pending?: true
  /** The start as it was sent, kept with a pending record so it can be sent again unchanged. */
  resend?: ThreadStartArgs
  /** A start its host keeps and is still placing (a `starting` answer, or a read that says `placing`): no member yet,
   *  read by the end as placement (batch.ts `inPlacement`). A read without it ends it on a host that says it
   *  (`CROSS_HOST_PLACING_PROTOCOL`); an older host's `starting` keeps it until its status moves on. */
  placing?: true
  /** Whether the host that took the start's first send said it takes starts idempotently (`START_ONCE`), read as
   *  that send went: kept with the start, across reconnects and an upgrade there. False: an older host, which may
   *  have started it under an id of its own, so it is never sent again and taking it out is done here alone.
   *  Absent with `unsent`: no send has reached its host yet, and the first that does decides. Absent without it (a
   *  record saved before round 37): what its first send reached is unknown, so it is taken as an older host's. */
  startOnce?: boolean
  /** The start's first send went nowhere (its host out of reach): nothing of it reached a host yet. */
  unsent?: true
  /** When its host read the state kept here, by that host's clock: an older one arriving later is dropped (`touch`). */
  hostAt?: number
  /** merge_branch still runs for it on its host: the batch does not count it done. */
  landing?: boolean
  /** stopped on a usage limit or a cut turn that its host resumes by itself: not done either. Set by a host's read once it says so (`CrossHostThreadState.resumes`). */
  resumes?: boolean
  /** its last turn failed on its host (`CrossHostThreadState.failed`): not done, and a blocker, as a failed thread here.
   *  Set by every full read; an older host never says it. */
  failed?: boolean
  /** its last turn ended on his Stop there with none completed (`CrossHostThreadState.stopped`): not done, and a blocker
   *  ("was stopped"), as such a thread here. Set by every full read; an older host never says it. */
  stopped?: boolean
  /** it has completed no turn on its host (`CrossHostThreadState.kickoff`): not done. From the adopt reply and every
   *  read; a settle ends it until the read its review makes. An older host never says it. */
  kickoff?: boolean
  /** a planner in its handoff there (`CrossHostThreadState.handoff`): its plan complete and its build not yet taken in
   *  here; not done. Set by every full read; an older host never says it. */
  handoff?: boolean
  /** with `kickoff`, its brief arrived there (`CrossHostThreadState.briefIn`): its first turn ran and ended without
   *  completing, judged as such a thread here. Without it, the brief is on its way (or a host before round 16 says
   *  nothing of it): a wait. */
  briefIn?: boolean
  /** The stop its host's newest read named (`CrossHostThreadState.stop`; null: none): a give-up about another is over. */
  stop?: string | null
  /** The commit of its last landing the engine here has counted: a read naming another is a landing whose report was
   *  lost, counted once. null: none yet; absent on a record from before this field, whose first read sets it */
  landedSha?: string | null
  /** What its host's last read said it knows (`CrossHostThreadState.protocol`); 0 from an older host; absent until a
   *  read. The end's automatic archive is made only where it is at least CROSS_HOST_PROTOCOL. */
  hostProtocol?: number
  /** Every landing commit the engine here has counted for it, newest last (capped): a receipt is counted by its
   *  commit, so an older one arriving after a newer is counted once and never takes the newer's place (`counted`). */
  landedShas?: string[]
  /** On a past record: the thread it was started again as (startAgain.ts), by its id in the batch (`nowAs`). */
  again?: string
}

/** Whether the thread of a record still counts against the cap: every one its starter may message, wait for or hear
 *  from, a finished one too. One he archived there by hand does not; its record stays for his restore. */
const holds = (r: Pick<RemoteChildRecord, 'byHand'>): boolean => !r.byHand

/** How many counted landing commits a record keeps. */
const COUNTED_MAX = 32
/** The landing commits counted for a record: the list, and the last one a record from before it kept. */
const countedOf = (r: Pick<RemoteChildRecord, 'landedSha' | 'landedShas'>): string[] => [...(r.landedShas ?? []), ...(r.landedSha && !r.landedShas?.includes(r.landedSha) ? [r.landedSha] : [])]
/** The record's counted commits with one more. */
const withCounted = (r: Pick<RemoteChildRecord, 'landedSha' | 'landedShas'>, sha: string): Pick<RemoteChildRecord, 'landedSha' | 'landedShas'> => ({
  landedSha: sha,
  landedShas: [...countedOf(r).filter((x) => x !== sha), sha].slice(-COUNTED_MAX)
})

/** An archive of a batch thread whose host was out of reach: owed to that host, made once it answers (`retryArchives`). */
interface OwedArchive {
  environmentId: string
  sessionId: string
  parentId: string
}
const OWED_ARCHIVES = 'crossHost.archiveOwed'

/** A master as its own row says: pinned, and a root. */
const isMasterMeta = (s: Pick<SessionMeta, 'isMaster' | 'parentId'>): boolean => !!s.isMaster && !s.parentId

/** One line of the batch index: where the record lives. */
interface BatchPointer {
  parentId: string
  environmentId: string
  sessionId: string
}

/** What a remote batch child's landing tells the engine (batch.ts remoteLanding). */
export interface RemoteLanding {
  masterId: string
  environmentId: string
  sessionId: string
  phase: CrossHostLanding['phase']
  branch: string
  target: string
  subjects: string[]
  sha?: string
  /** with `ask`: the thread's Stop came while its host asked; the hold that ask recorded is let go of (batch.ts remoteLanding) */
  withdraw?: boolean
  /** with `hold`, `confirm` and their withdraw: the landing's own id (batch.ts remoteLanding) */
  holdId?: string
  /** with `landed`: when it landed, by its host's clock */
  at?: number
  /** the repository its host's checkout reads: where it actually lands (batch.ts otherDestination) */
  repo?: string
}

/**
 * Work's rule on the calls here that make or take a thread on another host,
 * whichever tool or method reaches them (a Claude tool, the bridge's app.*,
 * the desktop's batch.adopt), read from the row as it is now: a Work thread
 * starts a thread there only as a Work start, spawns a subagent there only as
 * a Work spawn, and adopts nothing from there. It holds on a host where
 * Work's mount failed too.
 */
const isWork = (session: SessionMeta): boolean => sessionScopeOf(session) === 'work'
const isMarked = (session: SessionMeta): boolean => !isWork(session) && session.linkFrom?.by === 'thread'

/** How long one answer of the box's `hosts.facts` stands for placement by load: under the quick facts' 15 s read. */
export const FLEET_ASK_MS = 10_000
/** The mark of a thread the app may place and so may move for load, by its id in the batch (`<env>:<id>` when far). */
export const MOVABLE_PREFIX = 'balance.movable.'
/** How a start's refusal begins when he (or the master) took the thread out while its answer was on the way: the
 *  thread is gone by his word, so nothing starts it again anywhere (apptools.ts, a start the app placed). */
export const TAKEN_OUT_WORDS = 'it was taken out of the batch before'
/** A computer not heard from in this long is not placed on: each says it is alive once a minute, and one that fell off
 *  the network keeps its link "up" until its socket ends. Its load and threads are then that old too. */
export const HEARD_WITHIN_MS = 90_000

/** The answer with each computer that went quiet read as down, by the clock of the host that wrote it (its own row is
 *  stamped as it answers). */
const heard = (answer: HostsAnswer): HostsAnswer => {
  const asOf = answer.hosts.find((h) => h.own)?.lastSeenAt
  if (asOf == null) return answer
  return { ...answer, hosts: answer.hosts.map((h) => (h.link === 'up' && h.lastSeenAt !== null && asOf - h.lastSeenAt > HEARD_WITHIN_MS ? { ...h, link: 'down' } : h)) }
}

/** How long a pick counts against a computer's slots and cores when its `threads` fact has not moved: four quick reads. */
export const PICKED_KEPT_MS = 60_000

export interface CrossHostAgentsDeps {
  /** This host's own environment id. */
  environmentId: string
  /** Whether a host is the box that carries calls between his computers (lane E4): a report it sends may name the
   *  computer it carried it from. Absent: every report is its sender's own. */
  carrier?: (from: string) => boolean
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
  }
  sessions: {
    get(id: string): SessionMeta | null | undefined
    append(id: string, event: { type: 'agent-spawned'; childSessionId: string; environmentId?: string }): void
    admitThreadWrite?(target: string, writer: true): void
    whisper?(id: string, text: string): void
    repoProjectOf?(session: SessionMeta): string | null
    deliverAgentReport(id: string, report: { agentId: string; title: string; status: string; text: string; settle?: boolean; settledAt?: number; settleSeq?: number; gaveUp?: boolean; fenced?: boolean }): void
  }
  /** How the other hosts are reached (remote/hostLinks.ts). */
  links: HostTransport
  /** The link this host holds to a host, for answering its `peer.call` reports (the Mac answering the box). */
  link?: (envId: string) => LinkRequest | null
  /** The Mac a thread's bridge names (macTools.ts macPeerOf), if any. */
  macPeerOf: (sessionId: string) => string | null
  /** This host is the home box (src/main/worker.ts): read by `isBox`. */
  home?: () => boolean
  /** What `mac` means here (remote/macChoice.ts); unset, every registered host is a Mac. */
  macs?: MacChoice
  /** Hosts this host knows by name, for the error text. */
  hostName?: (envId: string) => string | null
  /** Every computer this host knows with its presence, facts and kind, and his order (`hosts.facts`, hostsTable.ts):
   *  what placement reads. Unset, `mac` is the default Mac alone (remote/macChoice.ts). */
  hosts?: () => HostsAnswer
  /** Where this host's checkouts live (workRoot.ts): sent with the cwd so the other host can map `<root>/<name>`. */
  workRoot: () => string
  /**
   * The caller's project as a far start carries it (sessions.ts
   * projectLinkFacts: mints and stamps the link ids a row lacks), so the far
   * host lands the thread in its linked copy (projectLinks.ts ensureLinked).
   */
  projectLink?: (projectId: string) => ProjectLinkFacts | null
  /** A batch child on another host is landing: the engine decides a hold and records a landing (batch.ts). */
  landing?: (l: RemoteLanding) => CrossHostLandingResult
  /** A batch child on another host changed state: the engine reviews the batch (batch.ts schedule). */
  batchChanged?: (masterId: string) => void
  /** A batch child on another host said where it stands, or noted a decision: one entry of its master's timeline (batchTimeline.ts `said`). */
  said?: (masterId: string, entry: { kind: 'thread-status' | 'decision'; at: number; sessionId: string; title: string; text: string; seq?: number; work?: boolean; fenceKnown?: true }) => void
  /**
   * A Work thread's workspace as another host can match it (work/scope.ts
   * workHomeOf), or 'orphan' when it has none here. Unset, a Work thread
   * spawns nothing on another host.
   */
  workHomeOf?: (session: SessionMeta) => WorkHome | 'orphan'
  /** The job a thread carries, as another host matches it (work/scope.ts `wireJobOf`); null with none. */
  jobOf?: (session: SessionMeta) => { sector: string; sectorOwner?: string } | null
  /** A thread's own workspace here (work/scope.ts workspaceOfSession), named on every call it makes: the thread's host
   *  grants a read against it. Unset or null: none named, so a fenced source gives its state alone. */
  workspaceOf?: (session: SessionMeta) => { id: string; linkId: string | null } | null
  /** A master's standing rules as its threads obey them (masterRules.ts effectiveOf): sent with a start and an adopt, and again when they change. */
  rulesOf?: (masterId: string) => EffectiveRules
  /** The standing rules a subagent of this thread obeys (masterRules.ts rulesFor), sent with a spawn: the far host cannot name the master of a parent it does not hold. */
  rulesUnder?: (parent: SessionMeta) => EffectiveRules | null
  log?: (line: string) => void
  now?: () => number
}

export interface StartOnHostArgs extends Omit<ThreadStartArgs, 'cwd' | 'workRoot' | 'project'> {
  /** Local operation binding. Only the task ref and grant ride the wire. */
  binding?: TaskBinding
  /** The path here the thread would work in (the caller's project cwd). */
  cwd: string
  /** The project here the thread belongs to: its link facts ride along. */
  projectId?: string | null
}

export interface RemoteWaitReport {
  agentId: string
  status: SessionStatus
  reply: string
  pending?: ThreadWaitResult['pending']
  title: string
  /** The link to the host dropped during the wait: the state is the last one seen. */
  linkDown?: true
  note?: string
  /** The host answered a settle: the reply is the one its settle report carries (a timeout, a lost link or a wait
   *  another agent ended has none), so the caller holds that settle. */
  settled?: true
  /** When the host read it, by its clock: the caller holds the settles read by then, not one after (absent from an older host). */
  at?: number
  /** Which settle it answered, fixed on its host (ThreadWaitResult.settleSeq): the caller holds that one (`collected`). */
  settleSeq?: number
}

export type RemoteBatchAction = 'pause' | 'resume' | 'archive'

/** An `@thread:<host>:<id>` reference read from its host: the digest, or why it could not be. */
export type ForeignThreadRead =
  | ({ ok: true; hostName: string } & ThreadReadResult)
  | { ok: false; hostName: string; why: string }

/** A pending start sent once to a host that may have started it under an id of its own: one an older host took
 *  (`startOnce` false), or one saved before round 37, whose first send is unknown (no `startOnce`, not `unsent`). It is
 *  never sent again, and taking it out is done here alone, its outcome there unknown. */
const legacyStart = (r: Pick<RemoteChildRecord, 'pending' | 'startOnce' | 'unsent'>): boolean => !!r.pending && (r.startOnce === false || (r.startOnce === undefined && !r.unsent))

/** Why a far read gives its state alone: the source's host does not say it asks the reach rule (A R7-S5). */
const REACH_UNSAID = "is on a host running an older Docket, which does not say whether its words may reach you; its state alone"

/** What a start kept on `hostName` and still placed reads as; `doing` is what placement says it is doing (a clone, D3). */
export function placingWords(hostName: string, doing?: string): string {
  return `kept; starting on ${hostName}: that host has the brief and is placing the thread${doing ? ` (${doing})` : ''}. check_agent reads it meanwhile; if its host refuses it, you are told why.`
}

/** One thread's far threads, read once for a pass (`recordsFor`). */
export interface FarRecords {
  /** the record of one, held or past, by the thread's own id */
  recordOf(sessionId: string): RemoteChildRecord | undefined
  /** the thread its work goes on in: itself, or the one it was started again as, elsewhere or on this host (`here`:
   *  with no row, that one is deleted) */
  nowAs(sessionId: string): { id: string; here?: true }
}

export class CrossHostAgents {
  private readonly log: (line: string) => void
  /** The newest settle of each far agent a read gave each reader (`collected`), by its fixed id: `parentId|agentId`. */
  private readonly collectedSeq = new Map<string, number>()
  constructor(private readonly deps: CrossHostAgentsDeps) {
    this.log = deps.log ?? ((line) => console.log(`[cross-host] ${line}`))
  }

  /** This computer's own environment id: a start that names it is a start here (orchestration.ts `pinsHere`). */
  get environmentId(): string {
    return this.deps.environmentId
  }

  /** This computer is the box for its own threads: the home box, and linked to no other host. `box` then names it. */
  get isBox(): boolean {
    return !!this.deps.home?.() && !this.deps.links.reachable().some((r) => r.via === 'link')
  }

  /** Why this computer cannot take a start pinned to it with these needs, or null: its own row read as `place` reads a named host's. */
  lacksHere(requested: readonly string[]): string | null {
    const needs = normalizedNeeds(requested)
    const row = this.deps.hosts?.().hosts.find((h) => h.environmentId === this.deps.environmentId)
    const missing = needs.filter((n) => (n === 'work' ? !hasWork(row) : row && meets(row, n) === false))
    if (!missing.length) return null
    const runs = missing.filter((n) => PLATFORM_NEEDS[n]).map((n) => `does not run ${PLATFORM_NEEDS[n].words}`)
    const has = missing.filter((n) => !PLATFORM_NEEDS[n]).map((n) => (n === 'work' ? 'Work on with LifeOS connected' : n))
    return `this computer ${[...runs, ...(has.length ? [`does not have ${has.join(', ')}`] : [])].join(' and ')}`
  }

  private get macs(): MacChoice {
    return this.deps.macs ?? ANY_MAC
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private lastRulesAt = 0
  /** When this host read a master's rules, for `rulesAt`: strictly later at each read, so two reads in one millisecond
   *  are still ordered and the host that keeps the mirror takes the later one (masterRules.ts `setMirror`). */
  private rulesStamp(): number {
    this.lastRulesAt = Math.max(this.now(), this.lastRulesAt + 1)
    return this.lastRulesAt
  }

  // ── which host ─────────────────────────────────────────────────────

  /**
   * The host a thread means by `environmentId`: an id is itself; `mac` is
   * the thread's Mac bridge peer when that is a Mac, else the Mac placement
   * picks (`place`), never a PC; `box` the only host linked from here;
   * nothing is the bridge peer, else the only host reachable either way.
   * Throws the refusal that tells the model what to set.
   */
  resolveHost(sessionId: string, environmentId?: string | null): string {
    const placed = this.place(sessionId, environmentId)
    if (placed.here) throw new Error(`\`any\` picked this host (${placed.why}): leave environmentId out to start it here`)
    return placed.host
  }

  /** Why a thread may not start one on a computer he holds back from new starts, or null. His own window's start asks nothing here. */
  private heldBack(id: string): string | null {
    const table = this.deps.hosts?.()
    if (!table?.held?.includes(id)) return null
    return `${plainWords(table.hosts.find((h) => h.environmentId === id)?.name ?? id)} takes no new threads: the person holds it back. Name another computer, or none and the app picks one`
  }

  /**
   * `resolveHost` with needs (placement.ts): `mac`, or needs with nothing
   * named, picks among his Macs by need, his order and what is open, and says
   * why (`why`); `any`, or needs naming Windows, Linux or Work with nothing named,
   * picks among all his computers, this one too (`here`). A named host or the
   * thread's own Mac is taken as named, unless it lacks a need.
   */
  place(sessionId: string, environmentId?: string | null, requested: readonly string[] = []): { host: string; why: string | null; here?: true } {
    const reachable = this.deps.links.reachable()
    const needs = normalizedNeeds(requested)
    const wanted = environmentId?.trim() || (needs.length ? (needsAnyComputer(needs) ? ANY_HOST_ALIAS : MAC_HOST_ALIAS) : undefined)
    const lacks = (id: string): string | null => {
      const row = this.deps.hosts?.().hosts.find((h) => h.environmentId === id)
      const missing = needs.filter((n) => n === 'work' ? !hasWork(row) : row && meets(row, n) === false)
      if (!missing.length) return null
      const runs = missing.filter((n) => PLATFORM_NEEDS[n]).map((n) => `does not run ${PLATFORM_NEEDS[n].words}`)
      const has = missing.filter((n) => !PLATFORM_NEEDS[n]).map((n) => n === 'work' ? 'Work on with LifeOS connected' : n)
      return `${row?.name ?? id} ${[...runs, ...(has.length ? [`does not have ${has.join(', ')}`] : [])].join(' and ')}`
    }
    if (wanted === ANY_HOST_ALIAS) return this.pickAny(needs)
    if (wanted && wanted !== MAC_HOST_ALIAS && wanted !== BOX_HOST_ALIAS) {
      const refusal = this.deps.links.refusal(wanted) ?? this.heldBack(wanted) ?? lacks(wanted)
      if (refusal) throw new Error(refusal)
      return { host: wanted, why: null }
    }
    if (wanted === BOX_HOST_ALIAS) {
      const linked = reachable.filter((r) => r.via === 'link')
      if (linked.length === 1) {
        const refusal = needs.includes('work') && lacks(linked[0].id)
        if (refusal) throw new Error(refusal)
        return { host: linked[0].id, why: null }
      }
      if (linked.length === 0)
        throw new Error('no host is linked from here right now: save the box under Settings → Hosts, or name a host registered here by its environment id')
      throw new Error(`several hosts are linked from here (${linked.map((r) => r.id).join(', ')}): pass environmentId`)
    }
    const bridged = this.deps.macPeerOf(sessionId)
    if (bridged && (wanted !== MAC_HOST_ALIAS || this.macs.isMac(bridged)) && !lacks(bridged)) {
      const refusal = this.deps.links.refusal(bridged)
      if (refusal) throw new Error(refusal.replace(/^host offline/, 'Mac offline'))
      return { host: bridged, why: null }
    }
    const noMac =
      'no Mac is linked to this host right now: open the Mac app, or name the host with macBridge.thread.set (the thread menu, "Mac bridge")'
    if (wanted === MAC_HOST_ALIAS) {
      const online = reachable.filter((r) => r.via === 'registered').map((r) => r.id)
      const placed = this.pickMac(online, needs)
      if (placed.host) return { host: placed.host, why: placed.why }
      throw new Error(online.some((id) => this.macs.isMac(id)) && placed.why ? placed.why : noMac)
    }
    // Through the box (lane E4) only by name or `any`: an unnamed start keeps to the hosts this one links to itself.
    const pool = reachable.filter((r) => r.via !== 'relay')
    if (pool.length === 1) return { host: pool[0].id, why: null }
    if (pool.length === 0) throw new Error(noMac)
    throw new Error(
      `several hosts are linked (${pool.map((r) => r.id).join(', ')}): pass environmentId, or pick one for this thread with macBridge.thread.set (the thread menu, "Mac bridge")`
    )
  }

  /** Job threads prefer their open home. A busy home competes on the normal queue. */
  async placeJob(home: string | null | undefined, needs: readonly string[] = []): Promise<string | undefined> {
    const local = this.deps.hosts?.()
    if (!local) return undefined
    const self = this.deps.environmentId
    const id = home ?? self
    const box = this.jobBox?.()
    // A desktop's own table lists the peers registered *to it*. Ask its
    // box for the box's row, the other registered computers and their order.
    const request = box && this.deps.link?.(box)
    const answer = request ? await request('hosts.facts', {}, { timeoutMs: 2500 }).catch(() => null) as HostsAnswer | null : null
    const table = answer && this.jobBox?.() === box && answer.hosts.some(h => h.own && h.environmentId === box)
      ? { order: answer.order, held: answer.held, hosts: [...local.hosts.filter(h => h.environmentId === self), ...answer.hosts.filter(h => h.environmentId !== self)] }
      : local
    const reach = new Set(this.deps.links.reachable().map(r => r.id))
    const pool = table.hosts.filter(h => h.environmentId === self ||
      (reach.has(h.environmentId) && (h.kind === 'giver' || h.kind === 'own' || (h.environmentId === box && h.own))))
      .map(h => h.environmentId === box && h.own ? { ...h, kind: 'own' as const } : h)
    const need = { needs: [...needs, 'work'], asker: true }
    const preferred = pool.filter(h => h.environmentId === id && isOpen(h.facts))
    const held = new Set(table.held)
    const place = pickHost({ ...need, held }, preferred, [], self).host ?? pickHost({ ...need, held }, pool, table.order, self).host
    if (!place) throw new Error('No computer has Work on with LifeOS signed in and meets these needs.')
    return place === self ? undefined : place
  }

  /** The box's answer to `hosts.facts`, kept as long as a computer's quick facts stand (their 15 s read). */
  private fleetAsked: { box: string; at: number; answer: Promise<HostsAnswer | null> } | null = null

  /** The fleet as placement by load reads it, the starts and moves of the last moments counted (`counted`), for the
   *  mover (loadMover.ts): placement's picks and the mover's moves count each other. */
  async fleet(): Promise<HostsAnswer | null> {
    const table = await this.fleetTable()
    return table && { ...table, hosts: this.counted(table.hosts) }
  }

  /** The app may place this thread: marked at its start by the rule placement by load reads (apptools.ts
   *  `balanceEligible`), and again where the mover lands it. The mover moves no thread without the mark. `project`:
   *  the link id of its project, which a thread on another computer cannot be asked for here. */
  markMovable(id: string, project?: string | null): void {
    this.deps.store.setSetting(`${MOVABLE_PREFIX}${id}`, project || '1')
  }

  movable(id: string): boolean {
    return !!this.deps.store.getSetting(`${MOVABLE_PREFIX}${id}`)
  }

  /** The project a mark names, by its link id; null on a mark from before it did. */
  movableProject(id: string): string | null {
    const mark = this.deps.store.getSetting(`${MOVABLE_PREFIX}${id}`)
    return mark && mark !== '1' ? mark : null
  }

  /**
   * Every computer of his this host can place on, with its facts and his order. The box's own table holds them all; a
   * desktop's lists only the peers registered to it, so it asks the one box it links to and keeps its own row. One
   * ask stands for `FLEET_ASK_MS`, so a batch that starts ten threads asks a busy box once.
   */
  private async fleetTable(): Promise<HostsAnswer | null> {
    const said = this.deps.hosts?.()
    if (!said) return null
    const local = heard(said)
    const self = this.deps.environmentId
    const linked = this.deps.links.reachable().filter((r) => r.via === 'link')
    const box = linked.length === 1 ? linked[0].id : null
    const request = box ? this.deps.link?.(box) : null
    if (!box || !request) return local
    if (!this.fleetAsked || this.fleetAsked.box !== box || this.now() - this.fleetAsked.at > FLEET_ASK_MS)
      this.fleetAsked = { box, at: this.now(), answer: (request('hosts.facts', {}, { timeoutMs: 2500 }) as Promise<HostsAnswer>).then((a) => (a && Array.isArray(a.hosts) ? heard(a) : null), () => null) }
    const answer = await this.fleetAsked.answer
    if (!answer || !answer.hosts.some((h) => h.own && h.environmentId === box)) return local
    return {
      order: answer.order,
      ...(answer.held ? { held: answer.held } : {}),
      // The box's own row is his computer too (its kind is its own to say nowhere): placeable, and no longer `own` here.
      hosts: [...local.hosts.filter((h) => h.environmentId === self), ...answer.hosts.filter((h) => h.environmentId !== self).map(({ own, ...h }) => (own ? { ...h, kind: 'own' as const } : h))]
    }
  }

  /**
   * Placement by load (docs/agents/several-computers.md "Placement by load"): where a batch start that names no
   * computer goes. Among this computer and those of his reachable from here that hold the project (its link id in
   * their `checkouts` fact) and serve the model, the open one with the most free room (`pickHost` with `balance`).
   * Null when it stays here with nothing to say: no table, or no other computer fits. `stays`: others fit and none is
   * open, so it stays here and `why` says what is short on each. The far computer still checks the start itself
   * (crossHostThreads.ts), as it does one sent by name.
   */
  async placeBalanced(start: { project: string | null; serves: (host: string) => boolean; allows?: (host: string) => Promise<boolean> }): Promise<{ host: string; why: string; here?: true; stays?: true } | null> {
    const table = await this.fleetTable()
    if (!table || !start.project) return null
    const self = this.deps.environmentId
    const reach = new Set(this.deps.links.reachable().map((r) => r.id))
    const holds = (h: HostEntry): boolean => !!h.facts.checkouts?.rows.some((r) => r.project === start.project && !r.notGit)
    // Only his own computers are ever rows here (`placeable`), before anything is asked of them: a given or managed
    // one is not counted, named or offered.
    const fit = table.hosts.filter((h) => h.environmentId === self || (placeable(h.kind) && reach.has(h.environmentId) && !this.deps.links.refusal(h.environmentId) && holds(h) && start.serves(h.environmentId)))
    // A job's own switch for each computer (`allows`), asked before one is picked, so one he turned off is sent nothing;
    // no answer is no yes. A Linux host has no screen and so no switch there.
    const allowed = await Promise.all(fit.map((h) => h.environmentId === self || h.platform === 'linux' || !start.allows || start.allows(h.environmentId).catch(() => false)))
    const rows = fit.filter((_, i) => allowed[i])
    if (rows.length < 2) {
      // No other computer of his can take it. Said only when this one is itself tight or full: the start stays, and
      // its answer says the load was seen and why it was not moved.
      const own = table.hosts.find((h) => h.environmentId === self)
      if (!own || isOpen(own.facts)) return null
      const numbers = numbersOf(own.facts)
      const short = (numbers && pressureWords(numbers)) || 'full'
      return { host: self, why: `this computer: it is ${short}, and no other computer of his can take this start`, here: true, stays: true }
    }
    const now = this.now()
    const recent = new Set([...this.picked].filter(([, picks]) => picks.some((p) => now - p.at < PICKED_KEPT_MS)).map(([id]) => id))
    const placed = pickHost({ asker: true, balance: true, recent, held: new Set(table.held) }, this.counted(rows), table.order, self)
    // None open: the start stays with its starter, and its answer says why it was not spread.
    if (!placed.host) return { host: self, why: `this computer: ${placed.why}`, here: true, stays: true }
    this.tookOne(placed.host, rows)
    return { host: placed.host, why: placed.why, ...(placed.host === self ? { here: true as const } : {}) }
  }

  /**
   * The rows with what was just sent to each: a pick or a move counts as a thread running there and a slot taken while
   * the computer's threads fact still carries the stamp it had then (it has not said its threads again), a minute at
   * most. The stamp is that computer's own clock and is only ever compared with itself; the minute is this computer's.
   */
  private counted(rows: readonly HostEntry[]): HostEntry[] {
    const now = this.now()
    return rows.map((h) => {
      const t = h.facts.threads
      const since = t ? (this.picked.get(h.environmentId) ?? []).filter((p) => p.stamp === t.at && now - p.at < PICKED_KEPT_MS).length : 0
      return since && t ? { ...h, facts: { ...h.facts, threads: { ...t, running: t.running + since, free: Math.max(0, t.free - since) } } } : h
    })
  }

  /** A computer was just sent a thread, by placement or by the mover. */
  tookOne(host: string, rows: readonly HostEntry[] = this.deps.hosts?.().hosts ?? []): void {
    const now = this.now()
    const stamp = rows.find((h) => h.environmentId === host)?.facts.threads?.at ?? 0
    this.picked.set(host, [...(this.picked.get(host) ?? []).filter((p) => now - p.at < PICKED_KEPT_MS), { at: now, stamp }])
  }

  /** Each pick of a computer by placement by load, and each move to one: when (this clock), and the stamp its `threads` fact had then. */
  private readonly picked = new Map<string, { at: number; stamp: number }[]>()

  /** `any`: placement among every computer of his reachable from here and this one (lane G6). */
  private pickAny(needs: readonly string[]): { host: string; why: string; here?: true } {
    const table = this.deps.hosts?.()
    if (!table) throw new Error('`any` reads each computer\'s facts, which this host does not keep: name a host')
    const self = this.deps.environmentId
    const reach = new Set(this.deps.links.reachable().map((r) => r.id))
    const rows = table.hosts.filter((h) => h.environmentId === self || reach.has(h.environmentId))
    const placed = pickHost({ needs, asker: true, held: new Set(table.held) }, this.counted(rows), table.order, self)
    if (!placed.host) throw new Error(placed.why)
    return { host: placed.host, why: placed.why, ...(placed.host === self ? { here: true as const } : {}) }
  }

  /** Placement among the Macs online here; with no facts table, the default Mac alone (`why` null). */
  private pickMac(online: readonly string[], needs: readonly string[] = []): { host: string | null; why: string | null } {
    const table = this.deps.hosts?.()
    if (!table) {
      if (needs.includes('work')) return { host: null, why: 'no Mac online reports Work on and LifeOS connected' }
      return { host: this.macs.pick(online), why: null }
    }
    const macs = new Set(online.filter((id) => this.macs.isMac(id)))
    // His order first, then the default Mac (the giver's while he has set none), then the rest by name.
    const fallback = this.macs.pick([...macs])
    return pickHost({ mac: true, needs, held: new Set(table.held) }, table.hosts.filter((h) => macs.has(h.environmentId)), fallback ? [...table.order, fallback] : table.order, this.deps.environmentId)
  }

  /** `list_hosts`: every computer this host knows, with what placement reads; null where it holds no facts. */
  listHosts(): ListedHost[] | null {
    const table = this.deps.hosts?.()
    return table ? listHosts(table.hosts, table.order) : null
  }

  /** The hosts a thread could start a thread on right now, for tool text: each with its name and the alias that names it. */
  hostsOnline(): { id: string; name: string; alias: typeof MAC_HOST_ALIAS | typeof BOX_HOST_ALIAS | null }[] {
    const reachable = this.deps.links.reachable()
    const mac = this.pickMac(reachable.filter((r) => r.via === 'registered').map((r) => r.id)).host
    const linked = reachable.filter((r) => r.via === 'link')
    return reachable.map((r) => ({
      id: r.id,
      name: this.deps.hostName?.(r.id) ?? r.id,
      alias: r.via === 'registered' ? (r.id === mac ? MAC_HOST_ALIAS : null) : r.via === 'link' && linked.length === 1 ? BOX_HOST_ALIAS : null
    }))
  }

  /** One line for a tool description: "mac = Landon Mac (env_…), box = The box (env_…)". */
  hostsLine(): string {
    const hosts = this.hostsOnline()
    if (!hosts.length) return 'no other host is reachable right now'
    return hosts.map((h) => `${h.alias ? `${h.alias} = ` : ''}${h.name} (${h.id})`).join(', ')
  }

  // ── the records ────────────────────────────────────────────────────

  children(sessionId: string): RemoteChildRecord[] {
    return this.records(CHILDREN_PREFIX, sessionId)
  }

  private records(prefix: string, sessionId: string): RemoteChildRecord[] {
    try {
      const raw = this.deps.store.getSetting(`${prefix}${sessionId}`)
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? (parsed as RemoteChildRecord[]).filter((r) => r && typeof r.sessionId === 'string') : []
    } catch {
      return []
    }
  }

  /** Every write of a thread's held or past records goes through here, so a reader of them (`recordsFor`) knows to read again. */
  private writeRecords(prefix: string, sessionId: string, json: string | null): void {
    this.deps.store.setSetting(`${prefix}${sessionId}`, json)
    this.recordsWritten++
  }
  private recordsWritten = 0

  /** A record that is held is never dropped here, however many there are (the cap refuses the next start instead). Of
   *  those he archived by hand the newest stay. */
  private saveChildren(sessionId: string, list: RemoteChildRecord[]): void {
    const over = list.filter((r) => !holds(r)).slice(0, -CROSS_HOST_MAX_PER_THREAD)
    if (over.length) this.keepPast(sessionId, over)
    const kept = over.length ? list.filter((r) => !over.includes(r)) : list
    this.writeRecords(CHILDREN_PREFIX, sessionId, kept.length ? JSON.stringify(kept) : null)
  }

  /** Kept as at rest, whatever was last heard: no report reaches a past record, so one kept as running would hold a run
   *  plan's next round for good (`RunFact`: an archived thread is at rest). */
  private keepPast(sessionId: string, gone: readonly RemoteChildRecord[]): void {
    const kept = this.records(PAST_PREFIX, sessionId).filter((p) => !gone.some((r) => r.environmentId === p.environmentId && r.sessionId === p.sessionId))
    const rest = gone.map(({ masterId: _m, pending: _p, resend: _r, placing: _pl, landing: _l, resumes: _s, ...r }) => ({ ...r, status: 'done' as const }))
    this.writeRecords(PAST_PREFIX, sessionId, JSON.stringify([...kept, ...rest].slice(-PAST_MAX)))
  }

  /** Far threads a thread no longer holds: out of its records, and kept among its past ones. */
  private retire(parentId: string, which: (r: RemoteChildRecord) => boolean): void {
    const list = this.children(parentId)
    const gone = list.filter(which)
    if (!gone.length) return
    this.keepPast(parentId, gone)
    this.saveChildren(parentId, list.filter((r) => !gone.includes(r)))
  }

  /**
   * The far threads `parentId` started, for one who asks about many of them at once (a run plan asks for each of its
   * runs): the lists are read at the first ask and again after any write of records, never per ask. Hold it for one
   * pass, and only read what it answers.
   */
  recordsFor(parentId: string): FarRecords {
    let at = -1
    let held: RemoteChildRecord[] = []
    let past: RemoteChildRecord[] | null = null
    const recordOf = (sessionId: string): RemoteChildRecord | undefined => {
      if (at !== this.recordsWritten) {
        at = this.recordsWritten
        held = this.children(parentId)
        past = null
      }
      const mine = (r: RemoteChildRecord): boolean => r.sessionId === sessionId
      return held.find(mine) ?? (past ??= this.records(PAST_PREFIX, parentId)).findLast(mine)
    }
    const nowAs = (sessionId: string): { id: string; here?: true } => {
      const again = recordOf(sessionId)?.again
      if (!again) return { id: sessionId }
      return isRemoteAgentId(again) ? nowAs(decodeAgentId(again)!.sessionId) : { id: again, here: true }
    }
    return { recordOf, nowAs }
  }

  /** The record of a far thread `parentId` started, held or past, by the thread's own id. */
  recordOf(parentId: string, sessionId: string): RemoteChildRecord | undefined {
    return this.recordsFor(parentId).recordOf(sessionId)
  }

  /** The far threads a master started that left its batch at rest (archived, gone from their computer), newest last.
   *  One started again elsewhere is the thread that goes on with its work, not this one. */
  pastOf(masterId: string): RemoteChildRecord[] {
    return this.records(PAST_PREFIX, masterId).filter((r) => r.kind === 'started' && !r.again)
  }

  /** Far threads that count toward his cap on a thread's subagents in total: those it holds, and every one it ever
   *  spawned there, archived or not, as a local one counts. */
  spawnedTotal(parentId: string): number {
    return this.children(parentId).length + this.records(PAST_PREFIX, parentId).filter((r) => r.kind === 'spawned').length
  }

  /** How many threads this one holds on other hosts now. The records of threads that left its batch go first: an older
   *  build kept them, and a master that ran for days was full of them. */
  held(sessionId: string): number {
    if (this.children(sessionId).some((r) => !r.masterId && r.kind === 'started')) {
      const session = this.deps.sessions.get(sessionId)
      const masterId = session && batchMembershipFrom(session, (id) => this.deps.sessions.get(id) ?? null)?.masterId
      const left = new Set([sessionId, ...(masterId ? [masterId] : [])].flatMap((id) => this.leftBatch(id)))
      this.retire(sessionId, (r) => !r.masterId && left.has(encodeAgentId(r.environmentId, r.sessionId)))
    }
    return this.children(sessionId).filter(holds).length
  }

  /** Whether a thread may start `n` more on other hosts. At the cap their hosts are asked first: one archived or
   *  deleted there since the last read holds no room. */
  async hasRoom(session: SessionMeta, n = 1): Promise<boolean> {
    const fits = (): boolean => this.held(session.id) + n <= CROSS_HOST_MAX_PER_THREAD
    if (fits()) return true
    await this.list(session, ROOM_ASK_MS)
    return fits()
  }

  /** Refuses `n` more at the cap, saying what makes room. Waits only when the count here says there is none; the caller
   *  reads its session after it. */
  private async needRoom(caller: SessionMeta, n: number): Promise<void> {
    const session = this.fresh(caller)
    if (await this.hasRoom(session, n)) return
    throw new Error(`this thread holds ${this.held(session.id)} threads on other computers, and ${CROSS_HOST_MAX_PER_THREAD} is the most it may. ${
      isMasterMeta(session)
        ? `Archive finished ones to make room: ${ARCHIVE_THREADS_TOOL_NAME} with their ids (list_agents shows them).`
        : 'Archiving finished ones makes room: the master of their batch can, or the person on the computer they run on.'
    }`)
  }

  /** `thread.list` for any number of threads of one host. */
  private async statesOf(host: string, caller: CrossHostCaller, ids: readonly string[], deadlineMs = CROSS_HOST_CALL_MS): Promise<CrossHostThreadState[]> {
    const out: CrossHostThreadState[] = []
    for (let i = 0; i < ids.length; i += THREAD_LIST_MAX)
      out.push(...(await this.deps.links.call<CrossHostThreadState[]>(host, 'thread.list', { caller, args: { sessionIds: ids.slice(i, i + THREAD_LIST_MAX) } }, deadlineMs)))
    return out
  }

  /** A start the app placed by load: why it is where it is, kept on its record for `check_agent`. */
  notePlaced(parentId: string, agentId: string, why: string): void {
    const at = decodeAgentId(agentId)
    const list = this.children(parentId)
    const rec = at && list.find((r) => r.environmentId === at.environmentId && r.sessionId === at.sessionId)
    if (!rec) return
    rec.placed = why.slice(0, 400)
    this.saveChildren(parentId, list)
  }

  private record(parentId: string, rec: RemoteChildRecord): void {
    const all = this.children(parentId)
    const had = all.find((r) => r.environmentId === rec.environmentId && r.sessionId === rec.sessionId)
    const recordedAt = rec.recordedAt ?? had?.recordedAt ?? (had ? undefined : this.now())
    this.saveChildren(parentId, [...all.filter((r) => r !== had), { ...rec, ...(recordedAt !== undefined ? { recordedAt } : {}) }])
    if (rec.masterId) {
      // An explicit start or adoption naming the batch is the one readoption: a recorded removal (`leftBatch`) ends
      // here, never on an implicit path (`recordBuild`, which refuses a left id before it reaches this). An archive
      // owed from that removal goes with it (I R7-S3): work he took back is not archived at the next minute watch.
      this.readopt(rec.masterId, rec.environmentId, rec.sessionId)
      this.saveOwed(this.owed().filter((x) => !(x.environmentId === rec.environmentId && x.sessionId === rec.sessionId)))
      this.index(rec.masterId, { parentId, environmentId: rec.environmentId, sessionId: rec.sessionId })
    }
  }

  /**
   * What a host said of a thread, into its record. A state its host read before the one kept (a settle and a read
   * crossing on the way) is dropped. A read (`at` with it) says whether a landing still runs, and names the last
   * landing: one the engine has not counted is a `landed` report lost on the way, and is counted here, once.
   * False when the state was dropped as older than the one kept: whoever heard it tells nobody of it either.
   */
  private touch(parentId: string, envId: string, state: Pick<CrossHostThreadState, 'sessionId' | 'status' | 'title' | 'at' | 'landing' | 'landed' | 'resumes' | 'kickoff' | 'briefIn' | 'handoff' | 'stop' | 'protocol' | 'prototype' | 'failed' | 'stopped' | 'placing' | 'archivedByHand' | 'scope' | 'opensRepo' | 'noBranch' | 'fenced' | 'open' | 'projectPress' | 'job'>): boolean {
    const list = this.children(parentId)
    const i = list.findIndex((r) => r.environmentId === envId && r.sessionId === state.sessionId)
    if (i < 0) return true
    const before = list[i]
    if (state.at !== undefined && before.hostAt !== undefined && state.at < before.hostAt) return false
    const read = state.at !== undefined && 'parentSessionId' in state
    const landed = read ? (state.landed ?? null) : undefined
    let counted: Pick<RemoteChildRecord, 'landedSha' | 'landedShas'> | undefined
    if (landed && before.landedSha === undefined) counted = withCounted({}, landed.sha)
    else if (landed && !countedOf(before).includes(landed.sha) && before.masterId && this.deps.landing) {
      // Counted first, marked after: an engine that refuses it (closing) leaves it for the next read.
      try {
        this.deps.landing({ masterId: before.masterId, environmentId: envId, sessionId: state.sessionId, phase: 'landed', branch: landed.branch, target: landed.target, subjects: landed.subjects, sha: landed.sha, ...(landed.at !== undefined ? { at: landed.at } : {}), ...(landed.repo ? { repo: landed.repo } : {}) })
        this.log(`${envId}: the landing of ${state.sessionId} at ${landed.sha.slice(0, 10)} was read, its report never came; counted now`)
        counted = withCounted(before, landed.sha)
      } catch (err) {
        this.log(`${envId}: the landing of ${state.sessionId} read but not counted (${err instanceof Error ? err.message : String(err)})`)
      }
    }
    if (read && counted === undefined && before.landedSha === undefined) counted = { landedSha: null }
    // A full read is its host's whole word: one that sends no looks (an older host, a thread no longer a prototype)
    // clears what an earlier read said, and only a partial message (a settle) keeps them.
    const full = 'parentSessionId' in state
    const proto = state.prototype
      ? { pinned: state.prototype.pinned, atWork: state.prototype.atWork, showing: state.prototype.showing, ...(state.prototype.archivable !== undefined ? { archivable: state.prototype.archivable } : {}) }
      : full
        ? undefined
        : before.prototype
    // A hand archive as its host says it now (I R6-S3): a full read, which carries archive state, sets or clears it.
    // A partial update never clears it (I R10-S4): a wait's or settle's answer says nothing of the archive, and a
    // shelved row must not come back to the board on one. Only a full read, or the press's own peek, says.
    const byHand = full ? !!state.archivedByHand : !!before.byHand
    const { prototype: _was, placing: _placing, byHand: _hand, ...kept } = before
    // Placement as its host says it: `placing` on a read; a read without it from a host that says it, or any status
    // but `starting`, ends it; an older host's `starting` keeps what was known.
    const placing = !!state.placing || (state.status === 'starting' && !!before.placing && !(read && (state.protocol ?? 0) >= CROSS_HOST_PLACING_PROTOCOL))
    list[i] = {
      ...kept,
      ...(placing ? { placing: true as const } : {}),
      ...(state.job ? { noJob: true as const } : {}),
      ...(byHand ? { byHand: true as const } : {}),
      status: state.status,
      title: state.title,
      ...(proto ? { prototype: proto } : {}),
      seenAt: this.now(),
      ...(state.at !== undefined ? { hostAt: state.at } : {}),
      // Its scope as its host says it on a full read: a record that held none (an older host's registration) is confirmed.
      ...(full && state.scope ? { work: state.scope === 'work' } : {}),
      ...(full ? { opensRepo: !!state.opensRepo, noBranch: !!state.noBranch } : {}),
      // Its fence as its host says it on a full read; an older host's scope alone confirms only a Work thread's.
      ...(full && state.fenced !== undefined ? { fenced: state.fenced } : full && state.scope === 'work' ? { fenced: true } : {}),
      ...(state.open !== undefined ? { open: state.open } : {}),
      // A partial report never clears protection. An older full read cannot vouch for a clean thread.
      ...(full || state.projectPress ? { projectPress: before.projectPress || state.projectPress } : {}),
      ...(read ? { landing: !!state.landing, resumes: !!state.resumes, kickoff: !!state.kickoff, briefIn: !!state.briefIn, handoff: !!state.handoff, failed: !!state.failed, stopped: !!state.stopped, ...(state.stop !== undefined ? { stop: state.stop } : {}) } : {}),
      // Any read says what its host knows: an older host's says nothing, which is 0.
      ...('parentSessionId' in state ? { hostProtocol: state.protocol ?? 0 } : {}),
      // A host settles a thread only once it owes it no resume (crossHostThreads.ts holds the settle back meanwhile):
      // a settle ends that state here, and the batch looks again.
      ...(!read && before.resumes ? { resumes: false } : {}),
      // A settle is a turn finished: the first one is no longer owed.
      ...(!read && before.kickoff ? { kickoff: false } : {}),
      ...(counted ?? {})
    }
    this.saveChildren(parentId, list)
    // A start answered `starting` was placed after its answer left: that its job did not come is said here, once.
    if (state.job && !before.noJob) this.deps.sessions.whisper?.(parentId, `"${plainWords(before.title || state.title)}" (${encodeAgentId(envId, state.sessionId)}): ${state.job.replace(/[<>]/g, '').replace(/\s+/g, ' ').slice(0, 500)}`)
    // A settle for a thread its last read said failed (or stopped) is a turn that ended there, maybe a clean retry: the
    // batch looks again, and its review reads the host, which alone says whether the flag stands (a settle carries none).
    // A build his pick started on its host joins the batch here, as a thread a far start made does.
    const joined = before.masterId ? this.joinBuilds(parentId, envId, before.masterId, state.prototype?.builds ?? []) : false
    if (before.masterId && (joined || !!before.placing !== placing || !!before.byHand !== byHand || JSON.stringify(before.prototype) !== JSON.stringify(proto) || before.status !== state.status || (read && (!!before.landing !== !!state.landing || !!before.resumes !== !!state.resumes || !!before.kickoff !== !!state.kickoff || !!before.briefIn !== !!state.briefIn || !!before.handoff !== !!state.handoff || !!before.failed !== !!state.failed || !!before.stopped !== !!state.stopped)) || (!read && (before.resumes || before.kickoff || before.failed || before.stopped))))
      this.deps.batchChanged?.(before.masterId)
    return true
  }

  /** A far prototype's builds that this host has no record of yet, recorded under the prototype's parent in its master's batch; whether one joined. */
  private joinBuilds(parentId: string, envId: string, masterId: string, builds: readonly CrossHostThreadState[]): boolean {
    return builds.map((b) => this.recordBuild(parentId, envId, masterId, b)).some(Boolean)
  }

  /**
   * One far thread started from a thread held here, recorded once under that thread's holder in its master's batch,
   * with the holder kept by its id for the reports that name its starter there; whether it is new.
   */
  private recordBuild(parentId: string, envId: string, masterId: string, b: Pick<CrossHostThreadState, 'sessionId' | 'title' | 'cwd' | 'provider' | 'model' | 'agentType' | 'threadType' | 'scope' | 'fenced' | 'open' | 'projectPress'> & { status: string }): boolean {
    // A RECORDED REMOVAL BINDS (I R6-S1): a thread the master took out of the batch (`leftBatch`) is not written a
    // member or a holder by any implicit path — a far read's recovery (`joinBuilds`) or a repeated registration.
    // Only an explicit readoption, a new pick's build or a start or adoption naming the batch, adds one again.
    if (this.leftBatch(masterId).includes(encodeAgentId(envId, b.sessionId))) return false
    this.deps.store.setSetting(`${HOLDER_PREFIX}${envId}.${b.sessionId}`, parentId)
    if (this.batchChildren(masterId).some((r) => r.environmentId === envId && r.sessionId === b.sessionId)) return false
    this.record(parentId, {
      environmentId: envId,
      sessionId: b.sessionId,
      title: b.title,
      kind: 'started',
      status: b.status as SessionStatus,
      cwd: b.cwd,
      provider: b.provider,
      model: b.model,
      agentType: b.agentType,
      threadType: b.threadType,
      masterId,
      // As its host registered it (scope carried, never guessed); a registration from an older host says none.
      ...(b.scope ? { work: b.scope === 'work' } : {}),
      // And its fence (a marked code build is inside it); a registration with scope alone confirms only Work.
      ...(b.fenced !== undefined ? { fenced: b.fenced } : b.scope === 'work' ? { fenced: true } : {}),
      ...(b.open !== undefined ? { open: b.open } : {}),
      projectPress: b.projectPress,
      seenAt: this.now()
    })
    return true
  }

  /** The record a parent may act on for an encoded id, with the id of the
   *  thread that holds it (`owner`): its own children, and for a master
   *  every far thread of its batch, whoever started it (a plan child's
   *  build started on the Mac lives under the plan child). */
  private childOf(parent: SessionMeta, agentId: string): (RemoteChildRecord & { owner: string }) | null {
    let decoded: ReturnType<typeof decodeAgentId>
    try {
      decoded = decodeAgentId(agentId)
    } catch {
      return null
    }
    if (!decoded) return null
    const own = this.children(parent.id).find((r) => r.environmentId === decoded.environmentId && r.sessionId === decoded.sessionId)
    if (own) return { ...own, owner: parent.id }
    if (!isMasterMeta(parent)) return null
    const p = this.pointers(parent.id).find((x) => x.environmentId === decoded.environmentId && x.sessionId === decoded.sessionId)
    const rec = p ? this.children(p.parentId).find((r) => r.environmentId === p.environmentId && r.sessionId === p.sessionId && r.masterId === parent.id) : undefined
    return rec ? { ...rec, owner: p!.parentId } : null
  }

  /** `childOf` for a read by id: a thread this one started that has left it is still read, never written to. */
  private readableOf(parent: SessionMeta, agentId: string): (RemoteChildRecord & { owner: string }) | null {
    const held = this.childOf(parent, agentId)
    if (held || !this.isRemote(agentId)) return held
    const past = this.records(PAST_PREFIX, parent.id).findLast((r) => encodeAgentId(r.environmentId, r.sessionId) === agentId)
    return past ? { ...past, owner: parent.id } : null
  }

  /** What a parent lists and supervises on other hosts: its own children,
   *  and for a master its batch's far threads too, each with its holder. */
  private supervised(parent: SessionMeta): (RemoteChildRecord & { owner: string })[] {
    const own = this.children(parent.id).map((r) => ({ ...r, owner: parent.id }))
    if (!isMasterMeta(parent)) return own
    const out = [...own]
    for (const p of this.pointers(parent.id)) {
      if (p.parentId === parent.id || out.some((r) => r.environmentId === p.environmentId && r.sessionId === p.sessionId)) continue
      const rec = this.children(p.parentId).find((r) => r.environmentId === p.environmentId && r.sessionId === p.sessionId && r.masterId === parent.id)
      if (rec) out.push({ ...rec, owner: p.parentId })
    }
    return out
  }

  /** The id `app_read_thread` takes for a thread on another host, when `parent` started it there or holds it in its batch; null otherwise (the test `events` puts to an `app_read_thread`; forward.ts: a message sent on carries a reference only to a thread its receiver reads). */
  refFor(parent: SessionMeta, environmentId: string, sessionId: string): string | null {
    const agentId = encodeAgentId(environmentId, sessionId)
    return this.readableOf(parent, agentId) ? agentId : null
  }

  /** Whether `parent` started or holds the far thread `agentId` (its rows then come by `events`). */
  supervises(parent: SessionMeta, agentId: string): boolean {
    return this.readableOf(this.fresh(parent), agentId) !== null
  }

  /** True when the id names a thread on another host (whether or not this parent owns it). */
  isRemote(agentId: string): boolean {
    try {
      return decodeAgentId(agentId) !== null
    } catch {
      return false
    }
  }

  // ── the batch index ────────────────────────────────────────────────

  private pointers(masterId: string): BatchPointer[] {
    try {
      const raw = this.deps.store.getSetting(`${BATCH_PREFIX}${masterId}`)
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? (parsed as BatchPointer[]).filter((p) => p && typeof p.sessionId === 'string' && typeof p.parentId === 'string') : []
    } catch {
      return []
    }
  }

  private index(masterId: string, p: BatchPointer): void {
    let list = this.pointers(masterId).filter((x) => !(x.environmentId === p.environmentId && x.sessionId === p.sessionId))
    // A long list loses the pointers whose record is gone, never one of a thread still in the batch.
    if (list.length >= CROSS_HOST_MAX_PER_THREAD * 4)
      list = list.filter((x) => this.children(x.parentId).some((r) => r.environmentId === x.environmentId && r.sessionId === x.sessionId && r.masterId === masterId))
    this.deps.store.setSetting(`${BATCH_PREFIX}${masterId}`, JSON.stringify([...list, p]))
  }

  /** A far thread of a master's batch moved off its host (move_thread, lane N5): its record and pointer go here. */
  movedAway(masterId: string, envId: string, sessionId: string): void {
    for (const p of this.pointers(masterId).filter((x) => x.environmentId === envId && x.sessionId === sessionId))
      this.saveChildren(p.parentId, this.children(p.parentId).filter((r) => !(r.environmentId === envId && r.sessionId === sessionId)))
    const rest = this.pointers(masterId).filter((x) => !(x.environmentId === envId && x.sessionId === sessionId))
    this.deps.store.setSetting(`${BATCH_PREFIX}${masterId}`, rest.length ? JSON.stringify(rest) : null)
  }

  /** The threads of a master's batch on other hosts, with the state this host last saw, oldest first. */
  batchChildren(masterId: string): RemoteChildRecord[] {
    const out: RemoteChildRecord[] = []
    // Each starter's list is read once: a batch's far threads mostly share one starter, and a list is a stored
    // setting parsed whole, read here on every listing of the batch (once per pointer, it was a read and a parse of
    // the same list for each far thread).
    const lists = new Map<string, RemoteChildRecord[]>()
    for (const p of this.pointers(masterId)) {
      let list = lists.get(p.parentId)
      if (!list) lists.set(p.parentId, (list = this.children(p.parentId)))
      const rec = list.find((r) => r.environmentId === p.environmentId && r.sessionId === p.sessionId)
      if (rec && rec.masterId === masterId) out.push(rec)
    }
    return out
  }

  /** The caller a batch call goes out as: the thread that started the child, or its id when it is gone. */
  private batchCaller(masterId: string, rec: RemoteChildRecord): { parentId: string; caller: CrossHostCaller } | null {
    const p = this.pointers(masterId).find((x) => x.environmentId === rec.environmentId && x.sessionId === rec.sessionId)
    if (!p) return null
    const parent = this.deps.sessions.get(p.parentId)
    const caller: CrossHostCaller = parent
      ? this.callerOf(parent)
      : { environmentId: this.deps.environmentId, sessionId: p.parentId, title: '', permission: 'safe', protocol: CROSS_HOST_OWNER_PROTOCOL }
    return { parentId: p.parentId, caller }
  }

  /**
   * The batch's children on other hosts as their hosts see them now (one
   * thread.list per host); a host out of reach keeps the last state and is
   * named in `unreachable`. The engine calls this when it reviews a batch.
   */
  async refreshBatch(masterId: string): Promise<{ children: RemoteChildRecord[]; unreachable: string[] }> {
    const recs = this.batchChildren(masterId)
    const byHost = new Map<string, RemoteChildRecord[]>()
    for (const r of recs) byHost.set(r.environmentId, [...(byHost.get(r.environmentId) ?? []), r])
    const unreachable: string[] = []
    const gone: string[] = []
    const archivedThere: string[] = []
    for (const [host, list] of byHost) {
      const first = this.batchCaller(masterId, list[0])
      if (!first) continue
      try {
        // A task start checks the host and the current batch pointer before any retry.
        await this.resendStarts(masterId, host, list.filter((r) => !r.linkedTask))
        const states = await this.statesOf(host, first.caller, list.map((r) => r.sessionId))
        for (const s of states) {
          const p = this.pointers(masterId).find((x) => x.environmentId === host && x.sessionId === s.sessionId)
          if (!p) continue
          // Refused in placement after its host answered `starting`: it leaves the batch, and its starter hears why.
          if (s.refused) {
            this.refusedThere(p.parentId, masterId, host, s.sessionId, s.refused)
            continue
          }
          // A prototype its host archived on this batch's call (Archive done, the reply lost on the way): off the
          // board, as a good reply takes it, its link to the batch kept for a later pick (`forgetFromBatch`). One he
          // archived there by hand stays a member, to come back when he restores it. A thread that lands is not
          // taken out by a read: its hold is the batch's until he takes it out by name.
          if (s.archivedByBatch && s.threadType === 'prototype') {
            this.touch(p.parentId, host, { sessionId: s.sessionId, status: 'done', title: s.title })
            archivedThere.push(encodeAgentId(host, s.sessionId))
          } else this.touch(p.parentId, host, s)
        }
        // The host answered without it: deleted there (or moved on), so it
        // leaves the batch instead of holding its end open for ever.
        const answered = new Set(states.map((s) => s.sessionId))
        // A pending start the host does not list yet stays pending (its answer was lost, or its start is still under way
        // there); one it lists has started, and is pending no more.
        gone.push(...list.filter((r) => !answered.has(r.sessionId) && !r.pending).map((r) => encodeAgentId(host, r.sessionId)))
        for (const r of list) if (r.pending && answered.has(r.sessionId)) this.settlePending(masterId, host, r.sessionId)
        await this.resendStarts(masterId, host, list.filter((r) => r.linkedTask && !answered.has(r.sessionId)))
        // The host is in reach: it hears an edit to the rules it missed while it was not.
        void this.syncRules(masterId, [host])
      } catch {
        unreachable.push(host)
      }
    }
    if (gone.length || archivedThere.length) this.forgetFromBatch(masterId, [...gone, ...archivedThere])
    return { children: this.batchChildren(masterId), unreachable }
  }

  /**
   * A SIDE-EFFECT-FREE look at named members of a master's batch, answered to the caller alone (I R9-S1, R10-S5):
   * one plain `thread.list` per host for just those rows. No record is updated, nothing is touched, no review or
   * recovery is scheduled, and no pending start is resent — cleanup must not start the thread he is clearing; the
   * archive call itself takes a pending start out with its tombstone. A row its host did not answer (out of reach)
   * is absent from the map: the caller keeps the cached state for it, as every read does.
   */
  async peekBatch(masterId: string, ids: readonly string[]): Promise<Map<string, CrossHostThreadState>> {
    const out = new Map<string, CrossHostThreadState>()
    const recs = this.batchChildren(masterId).filter((r) => ids.includes(encodeAgentId(r.environmentId, r.sessionId)))
    const byHost = new Map<string, RemoteChildRecord[]>()
    for (const r of recs) byHost.set(r.environmentId, [...(byHost.get(r.environmentId) ?? []), r])
    for (const [host, list] of byHost) {
      const first = this.batchCaller(masterId, list[0])
      if (!first) continue
      try {
        const states = await this.statesOf(host, first.caller, list.map((r) => r.sessionId))
        for (const s of states) if (!s.refused) out.set(encodeAgentId(host, s.sessionId), s)
      } catch {
        // Out of reach: the cached state stands with the caller.
      }
    }
    return out
  }

  /** What each host last took of a master's standing rules, as JSON (`<masterId>|<host>`); memory only, since a second send of the same rules changes nothing there. */
  private readonly rulesSent = new Map<string, string>()

  /**
   * A master's standing rules told to the hosts that hold threads of its
   * batch (thread.rules): once per change per host. A host that did not
   * take them (out of reach, a timeout, a refusal) hears at the batch's next
   * refresh.
   */
  async syncRules(masterId: string, only?: readonly string[]): Promise<void> {
    const rules = this.deps.rulesOf?.(masterId)
    if (!rules) return
    const json = JSON.stringify(rules)
    const hosts = new Map<string, RemoteChildRecord>()
    for (const rec of this.batchChildren(masterId)) if (!hosts.has(rec.environmentId) && (!only || only.includes(rec.environmentId))) hosts.set(rec.environmentId, rec)
    for (const [host, rec] of hosts) {
      // An edit made while this pass waited on a slow host has a pass of its own: this one's rules are stale, and must not land after it.
      if (JSON.stringify(this.deps.rulesOf?.(masterId)) !== json) return
      const key = `${masterId}|${host}`
      if (this.rulesSent.get(key) === json) continue
      const who = this.batchCaller(masterId, rec)
      if (!who) continue
      // Marked before the call: a second change while this one is in flight sends again, the same one does not.
      this.rulesSent.set(key, json)
      try {
        const r = await this.deps.links.call<{ ok: true; threads?: number } | null>(host, 'thread.rules', { caller: who.caller, args: { masterId, rules, rulesAt: this.rulesStamp() } }, CROSS_HOST_CALL_MS)
        // Kept by no thread there (none of the batch's is that host's yet): not an update, so the next refresh sends it again.
        if (r?.threads === 0 && this.rulesSent.get(key) === json) this.rulesSent.delete(key)
      } catch (err) {
        // Not taken, whatever the cause (out of reach, a timeout, a refusal): the next refresh sends them again.
        if (this.rulesSent.get(key) === json) this.rulesSent.delete(key)
        this.log(`rules of ${masterId} not taken by ${host}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  /**
   * Pause, resume or archive the batch's children on other hosts (the master's cascade, `batch.archive`): each on its
   * host, every outcome kept. `atRest`: an archive its host makes only while the thread is still at rest there. An
   * archive whose host is out of reach takes the thread out of the batch here all the same (`away`): a host gone for
   * good would hold the batch's end for ever. Docket tries to archive it when its host answers, if at rest (`retryArchives`).
   */
  // A master's reversible archive keeps its pointer and its held branch.
  // batchAction('archive') intentionally forgets the pointer.
  async archiveMember(id: string, request: import('./masterArchive').MemberRequest): Promise<import('./masterArchive').ArchiveCheck> {
    const rec = this.batchChildren(request.masterId).find(r => encodeAgentId(r.environmentId, r.sessionId) === id)
    const who = rec && this.batchCaller(request.masterId, rec)
    if (!rec || !who || rec.pending || rec.placing) throw new Error('Wait for the other computer to finish placing this thread.')
    return this.deps.links.call(rec.environmentId, 'thread.archive', { caller: who.caller, args: { sessionIds: [rec.sessionId], ...request } }, CROSS_HOST_CALL_MS)
  }

  async batchAction(
    masterId: string,
    action: RemoteBatchAction,
    ids?: readonly string[],
    opts: { atRest?: boolean } = {}
  ): Promise<{ succeeded: string[]; failed: { sessionId: string; error: string }[]; away: string[]; unknown?: string[] }> {
    const succeeded: string[] = []
    const failed: { sessionId: string; error: string }[] = []
    const away: string[] = []
    const unknown: string[] = []
    for (const rec of this.batchChildren(masterId)) {
      const encoded = encodeAgentId(rec.environmentId, rec.sessionId)
      if (ids && !ids.includes(encoded)) continue
      // A start an older host took without answering: that host cannot find it by this id, so it leaves the batch here
      // alone, and what happened there is unknown.
      if (action === 'archive' && legacyStart(rec)) {
        unknown.push(encoded)
        continue
      }
      const who = this.batchCaller(masterId, rec)
      if (!who) continue
      try {
        await this.deps.links.call(rec.environmentId, `thread.${action}`, { caller: who.caller, args: { sessionId: rec.sessionId, ...(opts.atRest ? { atRest: true } : {}) } }, CROSS_HOST_CALL_MS)
        if (action === 'archive') this.touch(who.parentId, rec.environmentId, { sessionId: rec.sessionId, status: 'done', title: rec.title })
        succeeded.push(encoded)
      } catch (err) {
        // A pending start its host refuses by id and no longer takes once (rolled back to a build from before
        // idempotent starts and tombstones): it cannot find it, so it leaves the batch here alone, its outcome unknown.
        if (action === 'archive' && rec.pending && err instanceof PeerRefusal && !this.deps.links.offers(rec.environmentId, START_ONCE)) {
          unknown.push(encoded)
          continue
        }
        // An archive at rest is its host's to judge when it arrives (a far prototype's Archive done): with its host
        // out of reach nothing is judged, so the thread stays in the batch and the archive waits for a press that can
        // reach it. A plain archive leaves the batch here and is owed to its host.
        if (action === 'archive' && err instanceof PeerOfflineError && !opts.atRest) {
          this.owe({ environmentId: rec.environmentId, sessionId: rec.sessionId, parentId: who.parentId })
          away.push(encoded)
        } else failed.push({ sessionId: encoded, error: this.offlineText(err, rec) })
      }
    }
    if (action === 'archive' && (succeeded.length || away.length || unknown.length)) this.forgetFromBatch(masterId, [...succeeded, ...away, ...unknown])
    return { succeeded, failed, away, ...(unknown.length ? { unknown } : {}) }
  }

  /**
   * Named far threads a master holds outside its batch (the subagents it spawned there), archived on their hosts and
   * let go of here. An id it does not hold so is in neither list.
   */
  async archiveHeld(masterId: string, ids: readonly string[]): Promise<{ succeeded: string[]; failed: { sessionId: string; error: string }[] }> {
    const succeeded: string[] = []
    const failed: { sessionId: string; error: string }[] = []
    const session = this.deps.sessions.get(masterId)
    if (!session) return { succeeded, failed }
    for (const rec of this.children(masterId)) {
      const id = encodeAgentId(rec.environmentId, rec.sessionId)
      if (rec.masterId || !ids.includes(id)) continue
      try {
        await this.call(rec.environmentId, session, 'thread.archive', { sessionId: rec.sessionId })
        this.retire(masterId, (r) => r.environmentId === rec.environmentId && r.sessionId === rec.sessionId)
        succeeded.push(id)
      } catch (err) {
        failed.push({ sessionId: id, error: this.offlineText(err, rec) })
      }
    }
    return { succeeded, failed }
  }

  private owed(): OwedArchive[] {
    try {
      const v = JSON.parse(this.deps.store.getSetting(OWED_ARCHIVES) ?? '[]') as unknown
      return Array.isArray(v) ? (v as OwedArchive[]).filter((o) => o && typeof o.sessionId === 'string' && typeof o.environmentId === 'string') : []
    } catch {
      return []
    }
  }

  private saveOwed(list: OwedArchive[]): void {
    this.deps.store.setSetting(OWED_ARCHIVES, list.length ? JSON.stringify(list.slice(-CROSS_HOST_MAX_PER_THREAD * 4)) : null)
  }

  private owe(o: OwedArchive): void {
    this.saveOwed([...this.owed().filter((x) => !(x.environmentId === o.environmentId && x.sessionId === o.sessionId)), o])
  }

  /**
   * The archives owed to hosts that were out of reach, made on each that is reachable now (the batch's minute watch
   * asks): only while the thread is still at rest there, so one he took up meanwhile stays his. One its host refuses
   * (at work, gone) is dropped; one still out of reach waits.
   */
  async retryArchives(): Promise<void> {
    if (this.retrying) return
    this.retrying = true
    try {
      for (const o of this.owed()) {
        if (this.deps.links.refusal(o.environmentId)) continue
        const parent = this.deps.sessions.get(o.parentId)
        const caller: CrossHostCaller = parent ? this.callerOf(parent) : { environmentId: this.deps.environmentId, sessionId: o.parentId, title: '', permission: 'safe', protocol: CROSS_HOST_OWNER_PROTOCOL }
        try {
          // What the host knows, read first: an older one drops `atRest` and would stop a turn he began there since.
          const [state] = await this.deps.links.call<CrossHostThreadState[]>(o.environmentId, 'thread.list', { caller, args: { sessionIds: [o.sessionId] } }, CROSS_HOST_CALL_MS)
          // The debt as it stands after the read (I R7-S3): an adoption that landed while the read was out took the
          // thread back, and the archive it owed with it. Nothing is archived for a debt that is gone.
          if (!this.owed().some((x) => x.environmentId === o.environmentId && x.sessionId === o.sessionId)) continue
          if (state && (state.protocol ?? 0) < CROSS_HOST_PROTOCOL) throw new Error('its host runs an older Docket, which cannot archive only while the thread is at rest')
          // One its host does not list (a start that has not arrived, or one it no longer has) is archived all the same:
          // its host keeps a tombstone, so a late start under the id is refused.
          await this.deps.links.call(o.environmentId, 'thread.archive', { caller, args: { sessionId: o.sessionId, atRest: true } }, CROSS_HOST_CALL_MS)
          this.log(`${o.environmentId}: ${o.sessionId} archived there, as owed since its host was out of reach`)
        } catch (err) {
          if (err instanceof PeerOfflineError) continue
          this.log(`${o.environmentId}: the owed archive of ${o.sessionId} was refused (${err instanceof Error ? err.message : String(err)}); it stays there`)
        }
        this.saveOwed(this.owed().filter((x) => !(x.environmentId === o.environmentId && x.sessionId === o.sessionId)))
      }
    } finally {
      this.retrying = false
    }
  }
  private retrying = false

  /**
   * `batch.adopt` with `<envId>:<sessionId>` ids: each root is adopted on
   * its host (thread.adopt: it takes the master's id there and this host
   * becomes its owner) and recorded here under the master. Refusals come
   * back per id with the host's reason; a host out of reach is one too.
   */
  async adopt(master: SessionMeta, encodedIds: readonly string[]): Promise<{ adopted: string[]; refused: { sessionId: string; why: string }[] }> {
    // A master that carries a job names it: the thread's own host checks the thread is of that job (thread.adopt), since
    // a thread outside it would be one the master may instruct past its fence (docs/agents/workspace-links.md).
    const fenced = isWork(this.fresh(master)) || isMarked(this.fresh(master))
    const job = fenced ? (this.deps.jobOf?.(this.fresh(master)) ?? null) : null
    if (fenced && !job)
      return { adopted: [], refused: [...new Set(encodedIds)].map((sessionId) => ({ sessionId, why: 'this master carries no job another computer could check a thread against' })) }
    const adopted: string[] = []
    const refused: { sessionId: string; why: string }[] = []
    const rules = this.deps.rulesOf?.(master.id)
    // When the rules were read: a newer word the host heard while this loop waited stands (masterRules.ts `setMirror`).
    const rulesAt = this.rulesStamp()
    for (const id of new Set(encodedIds)) {
      let decoded: ReturnType<typeof decodeAgentId>
      try {
        decoded = decodeAgentId(id)
      } catch {
        decoded = null
      }
      if (!decoded) {
        refused.push({ sessionId: id, why: 'not a thread on another host' })
        continue
      }
      if (job && !this.offers(decoded.environmentId, JOB_ADOPT_FEATURE)) {
        refused.push({ sessionId: id, why: `${this.deps.hostName?.(decoded.environmentId) ?? 'that computer'} is out of reach, or runs an older Docket that cannot check a thread's job; update it` })
        continue
      }
      try {
        const r = await this.deps.links.call<ThreadAdoptResult>(
          decoded.environmentId,
          'thread.adopt',
          { caller: this.callerOf(master), args: { sessionId: decoded.sessionId, masterId: master.id, ...(job ? { job } : {}), ...(rules ? { rules, rulesAt } : {}) } },
          CROSS_HOST_CALL_MS
        )
        if (rules) this.rulesSent.set(`${master.id}|${decoded.environmentId}`, JSON.stringify(rules))
        this.record(master.id, {
          environmentId: decoded.environmentId,
          sessionId: r.sessionId,
          title: r.title,
          kind: 'started',
          status: r.status,
          cwd: r.cwd,
          provider: r.provider,
          model: r.model,
          agentType: r.agentType,
          threadType: r.threadType,
          masterId: master.id,
          // Of the master's own job where it carries one (`job`), else code, as its answer says when it says.
          work: r.scope === 'work',
          ...(r.opensRepo ? { opensRepo: true } : {}),
          ...(r.noBranch ? { noBranch: true } : {}),
          ...(r.fenced !== undefined ? { fenced: r.fenced } : {}),
          ...(r.open !== undefined ? { open: r.open } : {}),
          projectPress: r.projectPress,
          seenAt: this.now(),
          ...(r.at !== undefined ? { hostAt: r.at } : {}),
          hostProtocol: r.protocol ?? 0,
          // A thread made there for this batch that has completed no turn: the end waits for it (`briefIn`: its brief
          // arrived, and that turn is judged as one here).
          ...(r.kickoff ? { kickoff: true, ...(r.briefIn ? { briefIn: true } : {}) } : {}),
          // A landing it made before it joined is not this batch's.
          landedSha: r.landed?.sha ?? null
        })
        // The master holds the adopted root (as a build's starter holds a build): its host's settles — his restore's
        // among them (I R9-S2) — find their way to the record here (`parentOf`), under no other thread's name.
        this.deps.store.setSetting(`${HOLDER_PREFIX}${decoded.environmentId}.${r.sessionId}`, master.id)
        adopted.push(id)
      } catch (err) {
        refused.push({
          sessionId: id,
          why: err instanceof PeerOfflineError ? `the link to ${this.deps.hostName?.(decoded.environmentId) ?? decoded.environmentId} is down` : err instanceof Error ? err.message : String(err)
        })
      }
    }
    if (adopted.length) this.deps.batchChanged?.(master.id)
    return { adopted, refused }
  }

  /**
   * A thread made here in the batch of a master this host does not hold (the board's add on this host): the host that
   * holds the master takes it in (thread.join, which adopts it back over thread.adopt), so its end waits for it, a
   * later edit reaches it, and its landing counts there. Every reachable host is asked; true when one took it.
   */
  async joinMaster(session: Pick<SessionMeta, 'id' | 'title'>, masterId: string): Promise<ThreadJoinResult> {
    const caller: CrossHostCaller = { environmentId: this.deps.environmentId, sessionId: session.id, title: session.title, permission: 'safe', protocol: CROSS_HOST_OWNER_PROTOCOL }
    const hosts = this.deps.links.reachable().map((h) => h.id).filter((id) => id !== this.deps.environmentId)
    // Answered as soon as one host took it in, or the one holding the master said why not: a stalled third host never
    // holds the create past its wait. Else, once every host has answered, nobody took it.
    return new Promise<ThreadJoinResult>((resolve) => {
      let left = hosts.length
      const heard = (answer: ThreadJoinResult | null): void => {
        if (answer?.joined === true) return resolve({ joined: true })
        if (answer?.why) return resolve({ joined: false, why: answer.why })
        if (--left <= 0) resolve({ joined: false })
      }
      if (!left) return resolve({ joined: false })
      for (const host of hosts)
        this.deps.links.call<ThreadJoinResult>(host, 'thread.join', { caller, args: { sessionId: session.id, masterId } }, CROSS_HOST_CALL_MS).then(heard, () => heard(null))
    })
  }

  /** A question here under a master another host rules (`owner`, the host that started or took in `via`): that host's
   *  ask setting now (thread.askRule), or null when it cannot be asked; then the question asks him. */
  async askRule(owner: string, via: string, args: { masterId?: string; parentId?: string }): Promise<ThreadAskRuleResult | null> {
    const caller: CrossHostCaller = { environmentId: this.deps.environmentId, sessionId: via, title: '', permission: 'safe' }
    try {
      const r = await this.deps.links.call<ThreadAskRuleResult>(owner, 'thread.askRule', { caller, args }, CROSS_HOST_CALL_MS)
      const ask = r?.ask === 'never' || r?.ask === 'interview' ? r.ask : null
      return { ask, ...(r?.further?.masterId ? { further: r.further } : {}) }
    } catch {
      return null
    }
  }

  /** Batch starts this process has sent and not yet heard back on, by id. */
  private readonly startsOut = new Set<string>()

  /** A host's pending starts, sent again unchanged (same id) until it answers one: the answer settles the record; a
   *  refusal the host makes (a tombstone, a rule) drops it; no answer leaves it pending for the next read. Only to a
   *  host that takes a start idempotently (`START_ONCE`, asked as the read reaches it): an older one would start a
   *  second thread under an id of its own, so its start went once and stays pending until he takes it out. */
  private async resendStarts(masterId: string, host: string, list: readonly RemoteChildRecord[]): Promise<void> {
    for (const r of list) {
      if (!r.pending || !r.resend || this.startsOut.has(r.sessionId)) continue
      // Sent to an older host once already, or a record whose first send is unknown: never again, whatever that host
      // says now (`legacyStart`).
      if (legacyStart(r)) continue
      if (r.linkedTask) {
        const current = this.batchChildren(masterId).find((x) => x.environmentId === host && x.sessionId === r.sessionId)
        if (!current?.pending || !this.takesLinkedTasks(host) || r.startOnce !== true) continue
        const access = taskAccess.get(this.deps.store)
        if (!access) continue
        const linked = await access.confirm(r.linkedTask).catch(() => null)
        if (linked === null || this.startsOut.has(r.sessionId)) continue
        if (!linked) {
          this.refusedThere(masterId, masterId, host, r.sessionId, 'The task link changed. Nothing was sent again.')
          continue
        }
      }
      const once = this.deps.links.offers(host, START_ONCE)
      // No send has reached its host yet: this one does, and what the host says now is kept with the start.
      if (r.startOnce === undefined) this.markStartOnce(masterId, host, r.sessionId, once)
      // A sent start goes again only to a host that still says it takes it once: one rolled back to an older build
      // would start a second thread under an id of its own. It stays pending until a read finds it.
      else if (!once) continue
      const who = this.batchCaller(masterId, r)
      if (!who) continue
      this.startsOut.add(r.sessionId)
      try {
        const caller = r.linkedTask ? { ...who.caller, title: '' } : who.caller
        const result = await this.deps.links.call<ThreadStartResult>(host, 'thread.start', { caller: this.writingTo(host, caller), args: r.resend }, CROSS_HOST_CALL_MS)
        // Answered under another id (a host that took it as an older build does): that thread is the record, as the
        // first send's legacy answer is, and the proposed id goes.
        if (result.sessionId !== r.sessionId) {
          const { pending: _p, resend: _r, startOnce: _s, unsent: _u, placing: _pl, ...rest } = r
          this.dropPending(who.parentId, masterId, host, r.sessionId, false)
          this.record(who.parentId, { ...rest, sessionId: result.sessionId, title: result.title || r.title, cwd: result.cwd, status: 'running', seenAt: this.now() })
        } else this.settlePending(masterId, host, r.sessionId, result)
        this.deps.batchChanged?.(masterId)
      } catch (err) {
        if (!(err instanceof PeerRefusal)) throw err
        this.log(`${host}: the start of ${r.sessionId} sent again was refused (${err.message}); it leaves the batch`)
        this.refusedThere(who.parentId, masterId, host, r.sessionId, err.message)
      } finally {
        this.startsOut.delete(r.sessionId)
      }
    }
  }

  /** What the host that took a start's first send says it does, kept with the start (`startOnce`). */
  private markStartOnce(masterId: string, host: string, sessionId: string, once: boolean): void {
    const p = this.pointers(masterId).find((x) => x.environmentId === host && x.sessionId === sessionId)
    if (!p) return
    this.saveChildren(
      p.parentId,
      this.children(p.parentId).map((r) => (r.environmentId === host && r.sessionId === sessionId ? (({ unsent: _u, ...rest }) => ({ ...rest, startOnce: once }))(r) : r))
    )
  }

  /** A pending start its host answered or lists: no longer pending, with what the answer said (`starting` while placed). */
  private settlePending(masterId: string, host: string, sessionId: string, answer?: ThreadStartResult): void {
    const p = this.pointers(masterId).find((x) => x.environmentId === host && x.sessionId === sessionId)
    if (!p) return
    this.saveChildren(
      p.parentId,
      this.children(p.parentId).map((r) =>
        r.environmentId === host && r.sessionId === sessionId
          ? (({ pending: _p, resend: _r, ...rest }) => ({ ...rest, ...(answer ? { title: answer.title || rest.title, cwd: answer.cwd, status: answer.starting ? ('starting' as const) : rest.status, ...(answer.starting ? { placing: true as const } : {}) } : {}) }))(r)
          : r
      )
    )
  }

  /** A start its host refused after the call that sent it (in placement, or sent again): it leaves the batch, and the
   *  thread that started it hears why, as a far thread's settle is told. The batch's wake resumes its saved run. */
  private refusedThere(parentId: string, masterId: string, host: string, sessionId: string, why: string): void {
    const rec = this.children(parentId).find((r) => r.environmentId === host && r.sessionId === sessionId)
    if (rec?.linkedTask) taskAccess.get(this.deps.store)?.refused(rec.linkedTask, why)
    this.dropPending(parentId, masterId, host, sessionId)
    if (!rec) return
    const agentId = encodeAgentId(host, sessionId)
    this.deps.sessions.deliverAgentReport(parentId, {
      agentId,
      title: rec.title,
      status: 'failed',
      settle: true,
      text: `<subagent-report>\nAutomatic notification: the thread "${rec.title}" (${agentId}) was refused by its host ${this.deps.hostName?.(host) ?? host} before it started: ${why}\nNothing started there, and it has left the batch. Continue your work accordingly — do not reply to this notification itself.\n</subagent-report>`
    })
  }

  /** A pending start its host refused, or answered under another id: its record and its place in the batch go. */
  private dropPending(parentId: string, masterId: string, host: string, sessionId: string, tell = true): void {
    this.saveChildren(parentId, this.children(parentId).filter((r) => !(r.environmentId === host && r.sessionId === sessionId)))
    const keep = this.pointers(masterId).filter((p) => !(p.environmentId === host && p.sessionId === sessionId))
    this.deps.store.setSetting(`${BATCH_PREFIX}${masterId}`, keep.length ? JSON.stringify(keep) : null)
    if (tell) this.deps.batchChanged?.(masterId)
  }

  /** A thread started again elsewhere (startAgain.ts): it leaves the batch here, owing its host no archive, so its
   *  notice and its patch stay on its host for him; the box tells that host it was replaced. */
  forgetReplaced(masterId: string, encodedId: string, again: string): void {
    const at = decodeAgentId(encodedId)
    const parentId = this.pointers(masterId).find((p) => p.environmentId === at?.environmentId && p.sessionId === at.sessionId)?.parentId
    this.forgetFromBatch(masterId, [encodedId])
    // What waits for its work (a run plan's next round) waits for the thread that goes on with it.
    if (at && parentId) {
      const past = this.records(PAST_PREFIX, parentId).map((r) => (r.environmentId === at.environmentId && r.sessionId === at.sessionId ? { ...r, again } : r))
      this.writeRecords(PAST_PREFIX, parentId, JSON.stringify(past))
    }
    this.deps.store.setSetting(`${BRIEF_PREFIX}${encodedId}`, null)
  }

  /** A computer's name as he knows it, for a sentence (startAgain.ts); null when nothing here names it. */
  hostName(host: string): string | null {
    return this.deps.hostName?.(host) ?? null
  }

  /** Whether a host says it takes `what` (its registration's offers, its hello's features). */
  offers(host: string, what: string): boolean {
    return this.deps.links.offers(host, what)
  }

  /** Far threads that left the batch (archived, gone from their host, started again elsewhere): out of its index and of
   *  their starter's records, which count against its cap. */
  private forgetFromBatch(masterId: string, encodedIds: readonly string[]): void {
    const all = this.pointers(masterId)
    const gone = all.filter((p) => encodedIds.includes(encodeAgentId(p.environmentId, p.sessionId)))
    const keep = all.filter((p) => !gone.includes(p))
    this.deps.store.setSetting(`${BATCH_PREFIX}${masterId}`, keep.length ? JSON.stringify(keep) : null)
    if (gone.length) {
      const left = [...this.leftBatch(masterId).filter((id) => !encodedIds.includes(id)), ...gone.map((p) => encodeAgentId(p.environmentId, p.sessionId))]
      this.deps.store.setSetting(`${LEFT_PREFIX}${masterId}`, JSON.stringify(left.slice(-LEFT_MAX)))
    }
    for (const p of gone) {
      // A far prototype archived out of the batch still owns the builds his later picks start there: its link to
      // this batch is kept, off the board, so such a build joins the batch as one from a live prototype does.
      if (this.children(p.parentId).find((r) => r.environmentId === p.environmentId && r.sessionId === p.sessionId)?.threadType === 'prototype')
        this.deps.store.setSetting(`${ARCHIVED_STARTER_PREFIX}${p.environmentId}.${p.sessionId}`, JSON.stringify({ masterId, parentId: p.parentId }))
      this.retire(p.parentId, (r) => r.environmentId === p.environmentId && r.sessionId === p.sessionId)
    }
    this.deps.batchChanged?.(masterId)
  }

  /** A recorded removal taken back by an explicit start or adoption naming the batch (`record`): the one way back in. */
  private readopt(masterId: string, envId: string, sessionId: string): void {
    const left = this.leftBatch(masterId)
    const id = encodeAgentId(envId, sessionId)
    if (left.includes(id)) this.deps.store.setSetting(`${LEFT_PREFIX}${masterId}`, JSON.stringify(left.filter((x) => x !== id)))
  }

  /** The far threads that left the master's batch here, by encoded id. */
  private leftBatch(masterId: string): string[] {
    try {
      const raw = this.deps.store.getSetting(`${LEFT_PREFIX}${masterId}`)
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  }

  /** The batch link kept for a far prototype archived out of it: where a build his later pick starts there joins. */
  private archivedStarter(envId: string, sessionId: string, masterId: string): BatchPointer | null {
    try {
      const raw = this.deps.store.getSetting(`${ARCHIVED_STARTER_PREFIX}${envId}.${sessionId}`)
      const kept = raw ? (JSON.parse(raw) as { masterId?: unknown; parentId?: unknown }) : null
      if (!kept || kept.masterId !== masterId || typeof kept.parentId !== 'string') return null
      return { parentId: kept.parentId, environmentId: envId, sessionId }
    } catch {
      return null
    }
  }

  // ── the calls ──────────────────────────────────────────────────────

  private callerOf(session: SessionMeta): CrossHostCaller {
    // Its fence and its own workspace as this host stamps them: the thread's host reads both by the one reach rule
    // (work/scope.ts `reach`), the workspace against the job's link rows (A R7-S2).
    const workspace = this.deps.workspaceOf?.(session) ?? null
    return { environmentId: this.deps.environmentId, sessionId: session.id, title: session.title, permission: session.permission, protocol: CROSS_HOST_OWNER_PROTOCOL, master: !!session.isMaster, fenced: fencedSession(session), routine: routineMayRun({ session: (id) => this.deps.sessions.get(id) ?? null }, session.id), ...(workspace ? { workspace } : {}) }
  }

  /** Read the author here on every write, including a kept start retried
   * after a restart. Never take an approval exemption from tool input. */
  private writingTo(host: string, caller: CrossHostCaller): CrossHostCaller {
    if (!writerNeedsPress(id => this.deps.sessions.get(id), caller.sessionId)) return caller
    if (this.deps.links.via(host) && !this.offers(host, CROSS_HOST_PRESS))
      throw new PeerRefusal(`Update Docket on ${this.deps.hostName?.(host) ?? host} before sending there. It cannot keep this thread’s approval requirement.`)
    return { ...caller, projectPress: true }
  }

  private call<T>(envId: string, session: SessionMeta, method: CrossHostPeerMethod, args: unknown, deadlineMs = CROSS_HOST_CALL_MS): Promise<T> {
    const caller = this.callerOf(session)
    if (isWork(session) && (method === 'thread.events' || method === 'thread.check' || method === 'thread.wait')) {
      const job = this.standInJob?.(session)
      if (job) caller.standIn = job
    }
    const writes = method === 'thread.send' || method === 'thread.answer' || method === 'thread.start' || method === 'thread.spawn'
    return this.deps.links.call<T>(envId, method, { caller: writes ? this.writingTo(envId, caller) : caller, args }, deadlineMs)
  }

  /** The link facts of a project here, the ids minted on first use; null with no project. */
  private projectFacts(projectId: string | null | undefined): ProjectLinkFacts | null {
    return projectId ? (this.deps.projectLink?.(projectId) ?? null) : null
  }

  private fresh(session: SessionMeta): SessionMeta {
    return this.deps.sessions.get(session.id) ?? session
  }

  takesLinkedTasks(host: string): boolean {
    return !!this.deps.links.via(host) && this.deps.links.offers(host, START_ONCE)
  }

  /** Check only this child. A missing reply is never evidence that the host did not take the start. */
  async reconcileLinkedTask(entry: TaskBinding): Promise<LinkedTaskReceipt> {
    const { receiptOf, taskStatus } = await import('./work/links/task')
    const { host } = entry.target
    const id = entry.childId
    const master = entry.master.sessionId
    const parent = this.deps.sessions.get(master)
    const current = () => this.batchChildren(master).find((r) => r.environmentId === host && r.sessionId === id &&
      r.linkedTask?.fingerprint === entry.fingerprint)
    const rec = current()
    if (!parent || !rec || !taskAccess.get(this.deps.store)?.stillLinked(entry)) return receiptOf(entry, 'refused', 'This task is no longer in the linked batch.')
    try {
      if (rec.pending || rec.placing) {
        const states = await this.call<CrossHostThreadState[]>(host, parent, 'thread.list', { sessionIds: [id] })
        const state = states.find((s) => s.sessionId === id)
        if (state?.refused) {
          this.refusedThere(master, master, host, id, state.refused)
          return receiptOf(entry, 'refused', state.refused)
        }
        if (state) this.settlePending(master, host, id)
        else await this.resendStarts(master, host, [rec])
        const now = current()
        if (!now) return receiptOf(entry, 'refused', 'This start has left the batch.')
        if (now.pending) return receiptOf(entry, 'pending', 'No answer yet. Keep this operation ID.')
      }
      const check = await this.call<ThreadCheckResult>(host, parent, 'thread.check', { sessionId: id })
      if (check.sessionId !== id || !current()) return receiptOf(entry, 'refused', 'The linked child changed.')
      if (check.refused) {
        this.refusedThere(master, master, host, id, check.refused)
        return receiptOf(entry, 'refused', check.refused)
      }
      if (!this.touch(master, host, check)) return taskStatus(entry, current()?.status ?? rec.status)
      if (!await this.readsWords(rec, parent) || !wordsReach(parent, rec.fenced)) return taskStatus(entry, check.status)
      return taskStatus(entry, check.status, check.settleSeq, check.currentTurn.lastText)
    } catch {
      return receiptOf(entry, 'pending', 'Could not confirm the child on its host. Keep this operation ID.')
    }
  }

  /** app.startThread on a host: an ordinary thread there, listed under that host at once. */
  private standInJob?: (session: SessionMeta) => { sector: string; sectorOwner?: string } | undefined
  private jobBox?: () => string | undefined
  setStandInJob(read: NonNullable<CrossHostAgents['standInJob']>, box: () => string | undefined): void {
    this.standInJob = read
    this.jobBox = box
  }

  async startThread(
    caller: SessionMeta,
    environmentId: string | null | undefined,
    args: StartOnHostArgs
  ): Promise<{ threadId: string; title: string; host: string; cwd: string; projectId: string | null; cwdNote?: string; pending?: string; job?: string }> {
    // A model-test attempt starts no thread on another computer (modelTests/fence.ts): its mark lives on this host.
    if (isTrial(caller.id)) throw new Error(TRIAL_STAYS_HERE)
    if (this.held(caller.id) >= CROSS_HOST_MAX_PER_THREAD) await this.needRoom(caller, 1)
    const session = this.fresh(caller)
    // A Work thread starts a thread there only as a Work start, which a host from before Work refuses (contract-crosshost.ts).
    // Or as a start across a workspace link, whose message rides `link` (docs/agents/workspace-links.md).
    const linkCode = args.link?.kind === 'code' || args.link?.kind === 'task'
    if (args.link?.kind === 'task' && !args.binding) throw new WorkRefused('refused: missing linked task binding')
    if (isWork(session) && !args.work && !linkCode) throw new WorkRefused("a job's thread starts a thread on another computer only in that job")
    // A thread a job started in a repo starts another there only as one of that job: across a link, whose home the far
    // host asks about both repos (docs/agents/workspace-links.md). A bare code start would land outside the fence.
    if (isMarked(session) && args.link?.kind !== 'work' && !(args.link?.kind === 'code' && args.link.starter)) throw new WorkRefused('a thread of a job starts a thread on another computer only inside its job')
    const host = this.resolveHost(session.id, environmentId)
    // The batch follows the starter here as on this host (orchestration.ts batchMembershipFrom), read from this host's rows.
    const from = batchMembershipFrom(session, (id) => this.deps.sessions.get(id) ?? null)
    // A far batch thread starts threads only on its own host: never on its master's host, nor on a third. Refused
    // before anything runs.
    if (from?.owner) throw new Error(host === from.owner ? OWN_HOST_ONLY : farMasterWords(this.deps.hostName?.(from.owner) ?? from.owner))
    const membership: { masterId: string; masterHost: string } | Record<string, never> = from ? { masterId: from.masterId, masterHost: from.owner ?? this.deps.environmentId } : {}
    const { projectId, binding, ...rest } = args
    if (binding && (!this.takesLinkedTasks(host) || !taskAccess.get(this.deps.store)?.stillLinked(binding) ||
        binding.master.sessionId !== session.id || membership.masterId !== session.id ||
        binding.target.host !== host || binding.childId !== args.childId || args.link?.kind !== 'task'))
      throw new WorkRefused('refused: the linked task target is unavailable')
    const project = this.projectFacts(projectId)
    // The repo's link id is minted with the project's on its first start elsewhere.
    if (project && rest.link?.kind === 'code' && !rest.link.codeLinkId) rest.link = { ...rest.link, codeLinkId: project.workspaceLinkId }
    const rules = 'masterId' in membership ? this.deps.rulesOf?.(membership.masterId) : undefined
    // A batch's start names its thread's id, and is the batch's before it is sent: an answer that never comes leaves a
    // thread the batch can find. Every start is a new id: none is reused by matching its words.
    const childId = 'masterId' in membership ? (args.childId ?? nanoid(12)) : undefined
    // A Work thread that carries a link mark hands it to the Work thread it starts there, as a Work child here keeps its
    // parent's (work/scope.ts stampScope): that host's reach rule then asks the link at every read (A R6-S2).
    if (rest.work?.kind === 'start') {
      const get = (id: string) => this.deps.sessions.get(id)
      // A starter in a repo, or with one up its line, carries the press as a project line does: what the thread it
      // starts there holds goes by his press alone (work/scope.ts `pressOnlyLine`).
      const projectPress = repoTextUp(get, session.id) ? true : projectPressUp(get, session.id)
      const from = sessionScopeOf(session) === 'work' && session.linkFrom?.by === 'thread' ? session.linkFrom : null
      // Replace any supplied answer with our own, including when we cannot trace the caller.
      rest.work = {
        ...rest.work,
        mark: from ? { host: from.host, workspaceId: from.workspaceId } : undefined,
        starter: projectPress === null ? undefined : {
          projectPress,
          ...(!projectPress && routineRunUp(get, session.id) === null ? { noRoutine: true as const } : {})
        }
      }
    }
    if ((rest.link?.kind === 'code' || rest.link?.kind === 'task') && (isWork(session) || isMarked(session))) {
      const job = this.standInJob?.(session)
      if (job) rest.link = { ...rest.link, standIn: job }
    }
    const wire: ThreadStartArgs = { ...rest, ...(binding ? {} : { workRoot: this.deps.workRoot() }), ...membership, ...(childId ? { childId } : {}), ...(rules ? { rules, rulesAt: this.rulesStamp() } : {}), ...(project ? { project } : {}) }
    // What the host that takes this send says it does, read as it goes; none while it is out of reach (nothing goes).
    const startOnce = childId && this.deps.links.via(host) ? this.deps.links.offers(host, START_ONCE) : undefined
    const started = (result: { sessionId: string; title: string; cwd: string; starting?: true; job?: string }, pending?: true): void =>
      this.record(session.id, {
        environmentId: host,
        sessionId: result.sessionId,
        title: result.title,
        kind: 'started',
        status: result.starting ? 'starting' : 'running',
        ...(result.starting ? { placing: true as const } : {}),
        ...(result.job ? { noJob: true as const } : {}),
        cwd: result.cwd,
        provider: args.provider,
        model: args.model ?? '',
        ...(args.reasoning ? { reasoning: args.reasoning } : {}),
        agentType: 'implementer',
        threadType: args.threadType,
        ...('masterId' in membership ? { masterId: membership.masterId } : {}),
        ...(linkCode ? { linkCode: true } : {}),
        ...(binding ? { linkedTask: binding } : {}),
        // Known at the start: a Work start is Work, any other is code.
        work: !!args.work,
        // Inside the fence: a Work start, or a code thread a Work thread starts across a link (marked there).
        fenced: !!args.work || linkCode,
        seenAt: this.now(),
        landedSha: null,
        ...(pending ? { pending, resend: wire, ...(startOnce !== undefined ? { startOnce } : { unsent: true as const }) } : {})
      })
    if (childId && 'masterId' in membership) {
      // Its brief, kept for a start again while its computer is offline (startAgain.ts).
      if (args.firstMessage) this.deps.store.setSetting(`${BRIEF_PREFIX}${encodeAgentId(host, childId)}`, args.firstMessage.slice(0, BRIEF_MAX))
      started({ sessionId: childId, title: args.title ?? '', cwd: args.cwd }, true)
      this.deps.batchChanged?.(membership.masterId)
    }
    let result: ThreadStartResult
    // Out until it answers or fails: a read meanwhile does not send it a second time (`resendStarts`).
    if (childId) this.startsOut.add(childId)
    try {
      result = await this.call<ThreadStartResult>(host, binding ? { ...session, title: '' } : session, 'thread.start', wire)
    } catch (err) {
      if (!childId || !('masterId' in membership)) throw err
      // The host's own refusal: nothing started there, and nothing of it is kept.
      if (err instanceof PeerRefusal) {
        this.dropPending(session.id, membership.masterId, host, childId)
        throw err
      }
      // No answer (the link dropped, a deadline): not a refusal. It stays the batch's under its id until its host says.
      const why = err instanceof Error ? err.message : String(err)
      this.log(`thread=${session.id} start of ${childId} on ${host}: no answer (${why}); kept pending`)
      return {
        threadId: encodeAgentId(host, childId),
        title: args.title ?? '',
        host,
        cwd: args.cwd,
        projectId: null,
        pending: `${this.deps.hostName?.(host) ?? host} did not answer the start (${why.slice(0, 200)}): it may have started: check it before starting again. ${startOnce !== false ? 'The batch keeps it under this id until its host says.' : `That host is older: it takes a start once, so this one is not sent again, and the batch keeps it under this id until you take it out (${ARCHIVE_THREADS_TOOL_NAME}).`}`
      }
    } finally {
      if (childId) this.startsOut.delete(childId)
    }
    // Taken out (archive_threads) while its answer was on the way: it stays out, and its host has the tombstone.
    if (childId && 'masterId' in membership && !this.pointers(membership.masterId).some((p) => p.environmentId === host && p.sessionId === childId))
      throw new Error(`${TAKEN_OUT_WORDS} ${this.deps.hostName?.(host) ?? host} answered its start; that host sends it no brief or archives it, and nothing of it is kept here`)
    if (rules && 'masterId' in membership) this.rulesSent.set(`${membership.masterId}|${host}`, JSON.stringify(rules))
    // A host from before `childId` picked its own id: the record is the thread it started, and the pending one goes.
    if (childId && 'masterId' in membership && result.sessionId !== childId) this.dropPending(session.id, membership.masterId, host, childId, false)
    started(result)
    if ('masterId' in membership) this.deps.batchChanged?.(membership.masterId)
    this.log(`thread=${session.id} started ${result.sessionId} on ${host} in ${result.cwd}`)
    return {
      threadId: encodeAgentId(host, result.sessionId),
      title: result.title,
      host,
      cwd: result.cwd,
      projectId: result.projectId,
      ...(result.cwdNote ? { cwdNote: result.cwdNote } : {}),
      ...(result.job ? { job: result.job } : {}),
      ...(result.starting ? { starting: this.keptWords(host) } : {})
    }
  }

  /** What a start its host answered `starting` is: kept there, its thread still being placed; `doing` is what placement
   *  says it is doing (a clone, D3). */
  private keptWords(host: string, doing?: string): string {
    return placingWords(this.deps.hostName?.(host) ?? host, doing)
  }

  /** app.spawnAgent on a host: one resolved entry becomes a child there, the parent's log records it here. */
  async spawn(
    caller: SessionMeta,
    environmentId: string | null | undefined,
    specs: ResolvedSpawn[]
  ): Promise<{ agentId: string; title: string; cwd: string; host: string; cwdNote?: string; job?: string }[]> {
    // Nor does a model-test attempt's helper run there (orchestration.ts sends none; this is the door itself).
    if (isTrial(caller.id)) throw new Error(TRIAL_STAYS_HERE)
    if (this.held(caller.id) + specs.length > CROSS_HOST_MAX_PER_THREAD) await this.needRoom(caller, specs.length)
    const session = this.fresh(caller)
    // A subagent of a thread a job started in a repo runs in that computer's copy of the repo, one of the same job
    // (docs/agents/workspace-links.md): its parent's own repo, never another named here.
    const mark = isMarked(session) ? session.linkFrom! : null
    const repo = mark ? this.deps.workspaceOf?.(session) : null
    if (mark && !repo) throw new WorkRefused('this thread has no repo of its job on this computer, so its subagents run here')
    const standIn = mark ? this.standInJob?.(session) : undefined
    // A Work thread's subagent there is a Work thread of that host's own workspace for the job, or the call is refused there.
    const home = isWork(session) ? this.deps.workHomeOf?.(session) : null
    if (home === undefined) throw new WorkRefused('this computer cannot name this thread\'s job to another computer, so its subagents run here')
    if (home === 'orphan') throw new WorkRefused('this thread has no workspace for its job on this computer, so it spawns nothing on another one')
    const host = this.resolveHost(session.id, environmentId)
    const started: { agentId: string; title: string; cwd: string; host: string; cwdNote?: string; job?: string }[] = []
    // A Work child lands in that host's workspace for the job, never in a code project.
    const project = home ? null : this.projectFacts(session.projectId ?? this.deps.sessions.repoProjectOf?.(session))
    // The standing rules its subagents obey go with each: the far host holds no row for this parent to find them by.
    const rules = this.deps.rulesUnder?.(session) ?? null
    const noMerge = landsNothing(session, { get: (id) => this.deps.sessions.get(id), getSetting: (key) => this.deps.store.getSetting(key) })
    for (const r of specs) {
      const wire: ThreadSpawnArgs = {
        provider: r.provider,
        model: r.model,
        reasoning: r.reasoning,
        context1m: r.context1m,
        agentType: r.agentType,
        // A Work spawn's task rides inside `work`, and a job's repo thread's inside `link`, so a host that knows
        // neither refuses it (contract-crosshost.ts).
        ...(home
          ? { task: '', work: { ...home, task: r.task } }
          : mark && repo
            ? {
                task: '',
                link: {
                  kind: 'code' as const, message: r.task, from: { host: mark.host, workspaceId: mark.workspaceId },
                  workspaceId: repo.id, codeLinkId: repo.linkId ?? project?.workspaceLinkId ?? null, starter: { host: this.deps.environmentId, workspaceId: repo.id, linkId: repo.linkId },
                  ...(mark.projectSector ? { sector: mark.projectSector } : {}),
                  ...(standIn ? { standIn } : {})
                }
              }
            : { task: r.task }),
        title: r.title ?? taskTitle(r),
        ...(r.title ? {} : { autoTitle: true }),
        useWorktree: home || mark ? false : r.useWorktree,
        cwd: session.cwd,
        workRoot: this.deps.workRoot(),
        ...(r.preamble ? {} : { preamble: false }),
        ...(project ? { project } : {}),
        ...(rules ? { rules } : {}),
        // A prototype's tree lands nothing, on any host (landsNothing.ts).
        ...(noMerge ? { noMerge: true } : {})
      }
      const result = await this.call<ThreadStartResult>(host, session, 'thread.spawn', wire)
      this.record(session.id, {
        environmentId: host,
        sessionId: result.sessionId,
        title: result.title,
        kind: 'spawned',
        status: 'running',
        cwd: result.cwd,
        provider: r.provider,
        model: r.model,
        reasoning: r.reasoning,
        agentType: r.agentType,
        // A Work thread's subagent there is a Work thread of that host's workspace for the job; any other is code.
        work: !!home,
        fenced: !!home || !!mark,
        seenAt: this.now()
      })
      // The parent's own log says it spawned, with the host, so its fleet
      // view lists the child beside the local ones (the host's renderer
      // resolves the plain id to the session it holds).
      this.deps.sessions.append(session.id, { type: 'agent-spawned', childSessionId: result.sessionId, environmentId: host })
      this.log(`thread=${session.id} spawned ${result.sessionId} on ${host} in ${result.cwd}`)
      started.push({ agentId: encodeAgentId(host, result.sessionId), title: result.title, cwd: result.cwd, host, ...(result.cwdNote ? { cwdNote: result.cwdNote } : {}), ...(result.job ? { job: result.job } : {}) })
    }
    return started
  }

  private notChild(agentId: string): string {
    return `refused: ${agentId} is not a subagent or batch thread of this session on that host. list_agents shows the ids you can act on.`
  }

  async send(caller: SessionMeta, agentId: string, message: string): Promise<string> {
    const session = this.fresh(caller)
    const rec = this.childOf(session, agentId)
    if (!rec) return this.notChild(agentId)
    try {
      // No longer a master, to a thread there that still names it so: a host too old to read the caller's role takes
      // the message as a master's order. Its role is read first when no read has said how old it is.
      if (!session.isMaster && rec.masterId === session.id) {
        let known = rec.hostProtocol
        if (known === undefined) {
          const [state] = await this.call<CrossHostThreadState[]>(rec.environmentId, session, 'thread.list', { sessionIds: [rec.sessionId] })
          known = state?.protocol ?? 0
        }
        if (known < CROSS_HOST_MASTER_WORD_PROTOCOL)
          return `refused: ${this.deps.hostName?.(rec.environmentId) ?? rec.environmentId} runs an older Docket, which would take this as a master's order though this thread is no master now; it goes once Docket there is updated.`
      }
      const r = await this.call<{ ok: true; kind?: 'sent' | 'steered' | 'queued'; paused?: boolean }>(rec.environmentId, session, 'thread.send', { sessionId: rec.sessionId, message })
      // An older host says ok alone: sent, as it always read.
      return r?.kind === 'queued' ? queuedNote(!!r.paused) : 'sent'
    } catch (err) {
      return `failed: ${this.offlineText(err, rec)}`
    }
  }

  /** `read`: told the status the host answered live (never a last-seen one) and when the host read it, so the caller
   *  can count the settles it read. */
  async check(caller: SessionMeta, agentId: string, read?: (status: SessionStatus, at: number | undefined, settleSeq?: number) => void): Promise<string> {
    const session = this.fresh(caller)
    const rec = this.readableOf(session, agentId)
    if (!rec) return this.notChild(agentId)
    try {
      const r = await this.call<ThreadCheckResult>(rec.environmentId, session, 'thread.check', { sessionId: rec.sessionId })
      this.touch(rec.owner, rec.environmentId, r)
      read?.(r.status, r.at, r.settleSeq)
      // A fenced source's words only from a host that asks the reach rule (A R7-S5).
      const words = await this.readsWords(rec, session)
      return JSON.stringify({
        agentId,
        host: rec.environmentId,
        title: this.titleFor(rec, session, r.title, words ? r.currentTurn?.lastText : ''),
        status: r.status,
        idleForSeconds: r.idleForSeconds,
        currentTurn: words ? r.currentTurn : { toolCalls: [], lastText: '' },
        pending: words ? r.pending : r.pending && { kind: r.pending.kind, requestId: r.pending.requestId },
        ...(words ? {} : { note: REACH_UNSAID }),
        tasks: r.tasks,
        cwd: r.cwd,
        ...(rec.placed ? { placed: rec.placed } : {}),
        ...(r.placing ? { note: this.keptWords(rec.environmentId, r.placingNote) } : {})
      })
    } catch (err) {
      // Its host answered (a refusal): the link is up, and the answer is what is said.
      if (err instanceof PeerRefusal)
        return JSON.stringify({
          agentId,
          host: rec.environmentId,
          title: this.titleFor(rec, session, rec.title),
          status: rec.status,
          // Said by what its host offers now: one that no longer takes a start once is never sent it again.
          note: legacyStart(rec) || (rec.pending && !this.deps.links.offers(rec.environmentId, START_ONCE))
            ? `its host is older and takes a start once (${err.message}): it may have started there under an id of its own, and it is not sent again. ${ARCHIVE_THREADS_TOOL_NAME} takes it out of the batch.`
            : rec.pending
            ? `its host has not taken this start yet (${err.message}): it is sent again, under the same id, at each read of that host until it answers. ${ARCHIVE_THREADS_TOOL_NAME} takes it out, and its host then refuses it if it arrives late.`
            : err.message
        })
      return JSON.stringify({ agentId, host: rec.environmentId, title: this.titleFor(rec, session, rec.title), status: rec.status, linkDown: true, note: this.offlineText(err, rec) })
    }
  }

  async events(caller: SessionMeta, agentId: string, afterSeq = 0, limit?: number): Promise<ThreadEventsResult | string> {
    const session = this.fresh(caller)
    const rec = this.readableOf(session, agentId)
    if (!rec) return this.notChild(agentId)
    try {
      const r = await this.call<ThreadEventsResult>(rec.environmentId, session, 'thread.events', { sessionId: rec.sessionId, afterSeq, ...(limit ? { limit } : {}) })
      // A fenced source's transcript only from a host that asks the reach rule (A R7-S5).
      return await this.readsWords(rec, session) ? r : `refused: ${agentId} ${REACH_UNSAID}; its status is ${r.status}.`
    } catch (err) {
      // Its host's refusal (the one reach rule there: no link joins the reader's workspace to its job now) is its word.
      if (err instanceof PeerRefusal && err.message.startsWith('refused: ')) return err.message
      return `failed: ${this.offlineText(err, rec)}`
    }
  }

  async interrupt(caller: SessionMeta, agentId: string): Promise<string> {
    const session = this.fresh(caller)
    const rec = this.childOf(session, agentId)
    if (!rec) return this.notChild(agentId)
    try {
      const r = await this.call<{ outcome?: 'dequeued' | 'stopped' } | null>(rec.environmentId, session, 'thread.interrupt', { sessionId: rec.sessionId })
      if (r?.outcome === 'dequeued') {
        if (rec.masterId) this.forgetFromBatch(rec.masterId, [agentId])
        return INTERRUPT_WORDS.dequeued
      }
      return rec.kind === 'started' ? INTERRUPT_WORDS.thread : INTERRUPT_WORDS.subagent
    } catch (err) {
      return `failed: ${this.offlineText(err, rec)}`
    }
  }

  /**
   * A tree stopped or archived here (sessions.ts stopTree, the registry's `stopFar`): each far thread one of its
   * threads started or spawned that still waits to start on its host (at that host's cap for this one, or in its own
   * queue) leaves the line there, as a local queued member of the tree does. A batch's threads follow the batch's own
   * Pause and Archive; one that started meanwhile is left running (`queuedOnly`). A host out of reach keeps it queued.
   * A held start is recorded here as running until a read says queued, so every child not yet settled is asked.
   */
  async cancelQueued(ids: readonly string[]): Promise<void> {
    const sends = ids.flatMap((id) => {
      const session = this.deps.sessions.get(id)
      if (!session) return []
      return this.children(id)
        .filter((rec) => !rec.masterId && (rec.status === 'queued' || rec.status === 'starting' || rec.status === 'running'))
        .map(async (rec) => {
          try {
            const r = await this.call<{ outcome?: string } | null>(rec.environmentId, session, 'thread.interrupt', { sessionId: rec.sessionId, queuedOnly: true })
            this.log(`${rec.environmentId}: ${rec.sessionId} ${r?.outcome === 'dequeued' ? 'left the queue with its caller' : 'had started; left running'}`)
          } catch (err) {
            this.log(`${rec.environmentId}: ${rec.sessionId} still queued, its caller stopped (${err instanceof Error ? err.message : String(err)})`)
          }
        })
    })
    await Promise.allSettled(sends)
  }

  async answer(caller: SessionMeta, agentId: string, requestId: string, answers?: string[][], allow?: boolean): Promise<string> {
    const session = this.fresh(caller)
    const rec = this.childOf(session, agentId)
    if (!rec) return this.notChild(agentId)
    try {
      const r = await this.call<{ kind: 'question' | 'approval' }>(rec.environmentId, session, 'thread.answer', { sessionId: rec.sessionId, requestId, ...(answers ? { answers } : {}), ...(allow !== undefined ? { allow } : {}) })
      return r.kind === 'approval'
        ? `${allow ? 'allowed' : 'denied'} — the agent resumes; wait_for_agent to collect its result`
        : 'answered — the agent resumes; wait_for_agent to collect its result'
    } catch (err) {
      return `refused: ${this.offlineText(err, rec)}`
    }
  }

  /**
   * Block until the thread on the host settles or the timeout passes, in
   * windows of CROSS_HOST_WAIT_WINDOW_MS; a dropped link answers the last
   * known state with linkDown. `stop` ends the loop early (a wait over
   * several agents that another one settled first).
   */
  /**
   * A group wait's far result, asked again as the group returns (A R7-S4): the words a source gave while the group
   * still waited on another thread are not held for later. Its host answers its settle now, by the reach rule as it
   * stands; the same settle (by its id) gives its words as that host gives them now, and anything else (it moved on, a
   * newer settle, no answer) gives the held state alone. The settle reported stays the one the group held.
   */
  async settledNow(caller: SessionMeta, agentId: string, held: RemoteWaitReport): Promise<RemoteWaitReport> {
    // Its state alone is no read of its settle: the push of it, parked or to come, stays the reader's (`collected`).
    const { settled: _held, ...kept } = held
    const session = this.fresh(caller)
    const rec = this.childOf(session, agentId)
    // Its state alone names it by its id, never the title a granted read gave (A R9-S4).
    const state: RemoteWaitReport = { ...kept, title: this.titleFor(rec ?? {}, session, held.title), reply: '', ...(held.pending ? { pending: { kind: held.pending.kind, requestId: held.pending.requestId } } : {}), note: 'its words could not be confirmed now; check_agent reads it again' }
    if (!rec) return state
    try {
      const r = await this.call<ThreadWaitResult>(rec.environmentId, session, 'thread.wait', { sessionId: rec.sessionId, deadlineMs: 0 }, CROSS_HOST_CALL_SLACK_MS)
      if (!r.settled || r.stateOnly || (held.settleSeq !== undefined && r.settleSeq !== held.settleSeq)) return state
      if (!await this.readsWords(rec, session)) return { ...state, note: REACH_UNSAID }
      const { note: _n, ...rest } = held
      return { ...rest, title: this.titleFor(rec, session, r.title, r.reply), reply: r.reply || '(no reply yet)', ...(r.pending ? { pending: r.pending } : {}) }
    } catch {
      return state
    }
  }

  async wait(caller: SessionMeta, agentId: string, timeoutMs: number, stop?: { stopped: boolean }): Promise<RemoteWaitReport | string> {
    const session = this.fresh(caller)
    const rec = this.childOf(session, agentId)
    if (!rec) return this.notChild(agentId)
    const end = timeoutMs > 0 ? this.now() + timeoutMs : Infinity
    for (;;) {
      if (stop?.stopped) return { agentId, status: rec.status, reply: '', title: this.titleFor(rec, session, rec.title), note: 'another agent settled first' }
      const window = Math.max(0, Math.min(CROSS_HOST_WAIT_WINDOW_MS, end - this.now()))
      let r: ThreadWaitResult
      try {
        r = await this.call<ThreadWaitResult>(rec.environmentId, session, 'thread.wait', { sessionId: rec.sessionId, deadlineMs: window }, window + CROSS_HOST_CALL_SLACK_MS)
      } catch (err) {
        const latest = this.childOf(session, agentId) ?? rec
        // Its host answered (a refusal): the link is up, and the answer is what is said.
        if (err instanceof PeerRefusal) return { agentId, status: latest.status, reply: '', title: this.titleFor(latest, session, latest.title), note: err.message }
        return { agentId, status: latest.status, reply: '', title: this.titleFor(latest, session, latest.title), linkDown: true, note: this.offlineText(err, rec) }
      }
      this.touch(rec.owner, rec.environmentId, r)
      if (r.settled) {
        // A fenced source's words only from a host that asks the reach rule (A R7-S5).
        const words = await this.readsWords(rec, session)
        const pending = r.pending ? { pending: words ? r.pending : { kind: r.pending.kind, requestId: r.pending.requestId } } : {}
        return { agentId, status: r.status, reply: words ? r.reply || '(no reply yet)' : '', ...pending, title: this.titleFor(rec, session, r.title, words ? r.reply : ''), settled: true, ...(r.at !== undefined ? { at: r.at } : {}), ...(r.settleSeq !== undefined ? { settleSeq: r.settleSeq } : {}), ...(words ? {} : { note: REACH_UNSAID }) }
      }
      if (this.now() >= end) return { agentId, status: r.status, reply: '', title: this.titleFor(rec, session, r.title), note: r.placing ? this.keptWords(rec.environmentId, r.placingNote) : WAIT_RAN_OUT }
    }
  }

  /**
   * An `@thread:<host>:<id>` reference in a message to `caller` (sessions.ts
   * send): the thread's digest from its host over thread.read. Null when
   * the id names this host (the reference is local); a host out of reach
   * or a thread it does not know answers `ok: false` with the reason.
   */
  async readThread(caller: SessionMeta, environmentId: string, sessionId: string): Promise<ForeignThreadRead | null> {
    if (environmentId === this.deps.environmentId) return null
    const hostName = this.deps.hostName?.(environmentId) ?? environmentId
    const refusal = this.deps.links.refusal(environmentId)
    if (refusal) return { ok: false, hostName, why: refusal }
    try {
      const r = await this.call<ThreadReadResult>(environmentId, this.fresh(caller), 'thread.read', { sessionId }, CROSS_HOST_READ_MS)
      return { ok: true, hostName, ...r }
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      this.log(`thread=${caller.id} read ${sessionId} on ${environmentId} failed: ${why}`)
      return { ok: false, hostName, why }
    }
  }

  /** What list_agents adds for a thread: live state when the host answers, the last seen state with linkDown when not. */
  async list(caller: SessionMeta, deadlineMs = CROSS_HOST_CALL_MS): Promise<Record<string, unknown>[]> {
    const session = this.fresh(caller)
    this.held(session.id)
    const recs = this.supervised(session)
    if (!recs.length) return []
    const byHost = new Map<string, (RemoteChildRecord & { owner: string })[]>()
    for (const r of recs) byHost.set(r.environmentId, [...(byHost.get(r.environmentId) ?? []), r])
    const out: Record<string, unknown>[] = []
    for (const [host, list] of byHost) {
      let live: Map<string, CrossHostThreadState> | null = null
      try {
        const states = await this.statesOf(host, this.callerOf(session), list.map((r) => r.sessionId), deadlineMs)
        live = new Map(states.map((s) => [s.sessionId, s]))
        for (const s of states) {
          const rec = list.find((r) => r.sessionId === s.sessionId)
          // Refused in placement: its host says so once, so this read takes it as the batch's read does.
          if (s.refused && rec?.masterId) this.refusedThere(rec.owner, rec.masterId, host, s.sessionId, s.refused)
          else this.touch(rec?.owner ?? session.id, host, s)
        }
      } catch {
        live = null
      }
      // Outside any batch nothing else looks: one its host no longer has, or that a batch archived there, is let go of.
      // A batch's own is the batch's to take out (`refreshBatch`).
      const gone = live && list.filter((r) => !r.masterId && (!live.has(r.sessionId) || live.get(r.sessionId)!.archivedByBatch))
      if (gone?.length) this.retire(session.id, (r) => !r.masterId && gone.some((g) => g.environmentId === r.environmentId && g.sessionId === r.sessionId))
      for (const r of list) {
        if (gone?.includes(r)) continue
        const s = live?.get(r.sessionId)
        out.push({
          agentId: encodeAgentId(host, r.sessionId),
          host,
          hostName: this.deps.hostName?.(host) ?? host,
          title: this.titleFor(r, session, s?.title ?? r.title),
          provider: r.provider,
          model: r.model,
          agentType: r.agentType,
          kind: r.kind,
          ...(r.masterId ? { batch: r.masterId } : {}),
          status: s?.refused ? 'refused' : (s?.status ?? r.status),
          ...(s?.refused ? { note: `its host refused it before it started: ${s.refused}` } : {}),
          ...(s ? { idleForSeconds: s.idleForSeconds } : { linkDown: true, lastSeenAt: r.seenAt }),
          cwd: s?.cwd ?? r.cwd
        })
      }
    }
    return out
  }

  // ── reports a host sends back ──────────────────────────────────────

  /** The parent that holds the record of a thread on a host: the thread that spawned it, else any thread of a batch that started it. */
  private parentOf(from: string, sessionId: string, hint?: string | null): string | null {
    if (hint && this.children(hint).some((r) => r.environmentId === from && r.sessionId === sessionId)) return hint
    // A thread its host started from one held here (a far prototype's build) names its starter there, not the
    // thread here that holds it: the holder kept when it was recorded.
    const holder = this.deps.store.getSetting(`${HOLDER_PREFIX}${from}.${sessionId}`)
    if (holder && this.children(holder).some((r) => r.environmentId === from && r.sessionId === sessionId)) return holder
    return null
  }

  /**
   * crossHost.child from a host: a thread it started from one of a batch here (a far prototype's build, on his pick)
   * joins that batch beside its starter, as a far start does. The same one again is one child; a starter not held
   * here is answered `known: false`.
   */
  child(from: string, params: CrossHostChild): { ok: true; known: boolean } {
    if (params.from !== from) throw new Error('the report names another host')
    // Its starter in the batch, or a prototype archived out of it, while the batch is still there (its master here,
    // a master still and not archived): a batch that is gone takes no build, and its host keeps the build its own.
    const master = this.deps.sessions.get(params.masterId)
    // The master is this host's to hold: none here (deleted) is a batch as gone as one archived.
    if (!master || batchGone(master)) return { ok: true, known: false }
    // A recorded removal binds (I R6-S1): a build the master took out is not known to its old batch, however often
    // its registration is replayed, so its host keeps it its own and the batch holds no new landing for it.
    if (this.leftBatch(params.masterId).includes(encodeAgentId(from, params.sessionId))) return { ok: true, known: false }
    const starter =
      this.pointers(params.masterId).find((p) => p.environmentId === from && p.sessionId === params.starterId) ??
      (master ? this.archivedStarter(from, params.starterId, params.masterId) : null)
    if (!starter) return { ok: true, known: false }
    if (this.recordBuild(starter.parentId, from, params.masterId, params)) this.deps.batchChanged?.(params.masterId)
    return { ok: true, known: true }
  }

  /** crossHost.settled from a host: the parent here learns of it as it would of a local child; a wait open for it spends it only by returning it. */
  settled(from: string, params: CrossHostSettled): { ok: true } {
    if (params.from !== from) throw new Error('the report names another host')
    const agentId = encodeAgentId(from, params.sessionId)
    const parentId = this.parentOf(from, params.sessionId, params.parentSessionId)
    if (!parentId) return { ok: true }
    const rec = this.children(parentId).find((r) => r.environmentId === from && r.sessionId === params.sessionId)
    // A settle its host made before the state kept here (a read crossed it on the way) is dropped, and the parent is
    // not told a state the record no longer holds.
    const touched = this.touch(parentId, from, { sessionId: params.sessionId, status: params.status as SessionStatus, title: params.title, projectPress: params.projectPress, ...(params.open !== undefined ? { open: params.open } : {}), ...(params.at !== undefined ? { at: params.at } : {}) })
    // A give-up is told once for its stop, even when a newer read of the same state won the race to the record: the
    // read carries no failure, and the parent would never hear what stopped it.
    if (params.gaveUp) {
      const key = `${GAVE_UP_TOLD_PREFIX}${from}:${params.sessionId}`
      if (this.deps.store.getSetting(key) === params.gaveUp.stop) return { ok: true }
      // A newer read already holds the state: the give-up stands only if that read is of the same stop. One about a stop
      // the thread has left (it went on, or stopped anew) is over, and says nothing true now.
      const now = this.children(parentId).find((r) => r.environmentId === from && r.sessionId === params.sessionId)
      if (!touched && now?.stop !== undefined && now.stop !== params.gaveUp.stop) return { ok: true }
      this.deps.store.setSetting(key, params.gaveUp.stop)
    } else if (!touched) {
      // A newer read holds the state. A newer turn (it works again) makes this settle old news: dropped, as ever. A
      // later look at the same finished state (a batch refresh) read no reply to anyone (A R5-S3): a settle that names
      // itself goes on, and only a read that returned it to this parent spends it (`collected`, below).
      const held = this.children(parentId).find((r) => r.environmentId === from && r.sessionId === params.sessionId)?.status
      if (params.settleSeq === undefined || !held || held === 'running' || held === 'queued' || held === 'starting') return { ok: true }
    }
    // ONE SETTLE, ONE REPORT (A R4-S1): a settle a read already gave this parent (the wait's answer, a check; by the
    // settle's fixed id, `collected`) is taken and wakes no one. Its host pushes it about 300 ms after the wait
    // answered, so this is the common order. One that comes first (a slow link) is parked, and the read that returns
    // it drops it there (orchestration.ts `collectedFar`). A read whose answer is lost gives nothing, so the push is
    // the parent's. A give-up always goes: no read carries its reason.
    if (!params.gaveUp && params.settleSeq !== undefined && (this.collectedSeq.get(`${parentId}|${agentId}`) ?? -1) >= params.settleSeq) return { ok: true }
    // One this parent was already given (its host tried again: the answer was lost, or either side restarted) is taken
    // and dropped; a give-up keeps its own rule above. Either way the settle it carries is the newest told.
    if (params.settleSeq !== undefined) {
      const toldKey = `${SETTLE_TOLD_PREFIX}${from}:${params.sessionId}`
      const told = Number(this.deps.store.getSetting(toldKey) ?? -1)
      if (!params.gaveUp && told >= params.settleSeq) return { ok: true }
      if (told < params.settleSeq) this.deps.store.setSetting(toldKey, String(params.settleSeq))
    }
    const parent = this.deps.sessions.get(parentId)
    if (!parent || parent.archived) return { ok: true }
    // Its host gave up resuming it after a usage limit or a cut turn: what stopped it and what was tried, so the parent
    // reads a stop that waits for someone, not a plain settle.
    const gaveUp = params.gaveUp
      ? `On its host: ${gaveUpReport(params.gaveUp)}${params.gaveUp.failure ? ` What stopped it: ${params.gaveUp.failure}.` : ''}\n`
      : ''
    // A Work thread's words never wake a thread that loads his own servers, whatever its host sent: its state alone, as
    // a settle here is (wordsReach; the record keeps whether its host started it as a Work thread).
    // When its host read this settle, and whether it carries a give-up: a read of the agent holds only what it read.
    // Its source's fence rides it while it is parked, so a code master never takes old words from it (A R9-S6).
    const which = { ...(params.at !== undefined ? { settledAt: params.at } : {}), ...(params.settleSeq !== undefined ? { settleSeq: params.settleSeq } : {}), ...(params.gaveUp ? { gaveUp: true } : {}), ...(rec?.fenced !== undefined ? { fenced: rec.fenced } : {}) }
    if (!wordsReach(parent, rec?.fenced) || (rec?.linkedTask && !taskAccess.get(this.deps.store)?.stillLinked(rec.linkedTask))) {
      const name = this.titleFor({ ...rec, ...(params.open !== undefined ? { open: params.open } : {}) }, parent, params.title)
      this.deps.sessions.deliverAgentReport(parentId, { agentId, title: name, status: params.status, settle: true, ...which, text: statusOnlyReport({ id: agentId, status: params.status, name }) })
      return { ok: true }
    }
    if (params.projectPress) {
      if (!this.deps.sessions.admitThreadWrite) throw new Error('Cannot keep this report’s approval requirement.')
      this.deps.sessions.admitThreadWrite(parentId, true)
    }
    const body =
      (rec?.linkedTask ? taskReport(rec.linkedTask) : '') +
      gaveUp +
      (params.status === 'waiting'
        ? params.pending?.kind === 'question'
          ? `It is WAITING on a question — answer it with answer_agent (requestId ${params.pending.requestId}).`
          : `It is WAITING on a permission approval — answer_agent with allow: true or false decides it (requestId ${params.pending?.requestId ?? '?'}).`
        : params.reply
          ? `${rec?.linkCode ? `${CODE_REPLY_IS_MATERIAL}\n` : ''}Latest reply:\n${params.reply}`
          : '(no reply text)')
    this.deps.sessions.deliverAgentReport(parentId, {
      agentId,
      title: params.title,
      status: params.status,
      settle: true,
      ...which,
      text: `<subagent-report>\nAutomatic notification: subagent "${params.title}" (${agentId}, on host ${this.deps.hostName?.(from) ?? from}) settled with status ${params.status}.\n${body}\nUse check_agent for detail, send_to_agent to follow up. Continue your work accordingly — do not reply to this notification itself.\n</subagent-report>`
    })
    return { ok: true }
  }

  /** crossHost.status from a host: what a batch child there said is an entry of its master's timeline here; the id it
   *  is kept under names its host. A line of a thread this host no longer keeps in that batch (archived from it, the
   *  batch over) is taken and dropped, logged once: a refusal would hold every later line of that host behind it. A
   *  line whose row was taken already (its answer was lost, and it came again) is taken and not kept twice. */
  status(from: string, params: CrossHostStatus): { ok: true; later?: true } {
    if (params.from !== from) throw new Error('the report names another host')
    const rec = this.batchChildren(params.masterId).find((r) => r.environmentId === from && r.sessionId === params.sessionId)
    if (!rec) {
      // Not taken in yet (its join's answer is still on the way back, or was lost): asked again, holding back only its
      // own lines. A thread that left the batch, or a batch whose master is no master here, is final.
      const master = this.deps.sessions.get(params.masterId)
      if (master?.isMaster && !this.leftBatch(params.masterId).includes(encodeAgentId(from, params.sessionId))) return { ok: true, later: true }
      const key = `${from}:${params.sessionId}:${params.masterId}`
      if (!this.droppedSaid.has(key)) {
        this.droppedSaid.add(key)
        this.log(`${params.sessionId} on ${from} is not a thread of the batch of ${params.masterId} here: its lines are dropped`)
      }
      return { ok: true }
    }
    // `seq` is the receipt: the timeline keeps one fact per row of the thread (Store.addBatchFact), in the write itself.
    // Never later than now here: the two hosts' clocks may differ, and an entry in the future would sit above every update.
    this.deps.said?.(params.masterId, { kind: params.kind, at: Math.min(params.at, Date.now()), sessionId: encodeAgentId(from, params.sessionId), title: params.title, text: params.text, ...(params.seq !== undefined ? { seq: params.seq } : {}), ...(rec.fenced !== undefined ? { work: rec.fenced, fenceKnown: true as const } : {}) })
    return { ok: true }
  }

  /** Whether a far source's words may be taken as its host gives them (A R7-S5): its host says it asks the reach rule
   *  (CROSS_HOST_REACH), the source is known to run outside the fence (a plain code thread), or the reader is inside it. */
  private async readsWords(rec: RemoteChildRecord, reader: SessionMeta): Promise<boolean> {
    if (rec.linkedTask && !await taskAccess.get(this.deps.store)?.confirm(rec.linkedTask)) return false
    // A reader inside the fence reads its own far children's words on every version's rule (A R8-O1).
    return rec.fenced === false || fencedSession(reader) || this.deps.links.offers(rec.environmentId, CROSS_HOST_REACH)
  }

  /** A far thread's title as `reader`'s model has it: a source inside the fence, or one whose fence is not known, read
   *  from outside it is named by its id alone unless its host granted the words, which then open with the job's
   *  material line (`materialLineOf`), or said his threads may read it (`open`). The record keeps the real title, which his screens show (A R9-S4). */
  private titleFor(rec: Pick<RemoteChildRecord, 'fenced' | 'open' | 'linkedTask'>, reader: SessionMeta, title: string, words = ''): string {
    if (rec.linkedTask && !taskAccess.get(this.deps.store)?.stillLinked(rec.linkedTask)) return FENCED_TITLE
    return rec.fenced === false || fencedSession(reader) || words.startsWith('Material from ') || (rec.open === true && !routineMayRun({ session: (id) => this.deps.sessions.get(id) ?? null }, reader.id)) ? title : FENCED_TITLE
  }

  /** A read (a wait's answer, a check) gave this reader the far agent's settle `settleSeq`: a push of it, or of an older
   *  one, wakes it no more (`settled`). Kept in memory: the push follows the read by a breath. */
  collected(parentId: string, agentId: string, settleSeq: number): void {
    const key = `${parentId}|${agentId}`
    if ((this.collectedSeq.get(key) ?? -1) < settleSeq) this.collectedSeq.set(key, settleSeq)
  }

  /** Whether a far batch thread's title may be said to its master (`titleFor`); null for an id that names no thread on another host. */
  namesTo(master: SessionMeta, agentId: string): boolean | null {
    const at = isRemoteAgentId(agentId) ? decodeAgentId(agentId) : null
    if (!at) return null
    const rec = this.batchChildren(master.id).find((r) => r.environmentId === at.environmentId && r.sessionId === at.sessionId)
    return !!rec && this.titleFor(rec, master, 'said') === 'said'
  }

  /**
   * A far batch thread's fence as its record holds it now (batchTimeline.ts `sourceWork`): true inside the Work fence
   * (Work scope, or marked), false outside it, undefined not known or no record of it here. Null for an id that names
   * no thread on another host. A fact a record that knew no fence once wrote never outweighs what the record says since.
   */
  fenceOf(masterId: string, agentId: string): boolean | undefined | null {
    let decoded: ReturnType<typeof decodeAgentId>
    try {
      decoded = decodeAgentId(agentId)
    } catch {
      return null
    }
    if (!decoded) return null
    return this.batchChildren(masterId).find((r) => r.environmentId === decoded.environmentId && r.sessionId === decoded.sessionId)?.fenced
  }
  /** Far threads whose lines this host dropped, each logged once since this boot. */
  private readonly droppedSaid = new Set<string>()

  private markLanded(masterId: string, envId: string, sessionId: string, sha: string): void {
    const p = this.pointers(masterId).find((x) => x.environmentId === envId && x.sessionId === sessionId)
    if (!p) return
    const list = this.children(p.parentId)
    const i = list.findIndex((r) => r.environmentId === envId && r.sessionId === sessionId)
    if (i < 0) return
    list[i] = { ...list[i], ...withCounted(list[i], sha) }
    this.saveChildren(p.parentId, list)
  }

  /** crossHost.landing from a host: a batch child there is landing; the engine here decides a hold and counts the landing. */
  landing(from: string, params: CrossHostLanding): CrossHostLandingResult {
    if (params.from !== from) throw new Error('the report names another host')
    const rec = this.batchChildren(params.masterId).find((r) => r.environmentId === from && r.sessionId === params.sessionId)
    if (!rec) throw new Error(`${params.sessionId} on ${from} is not a thread of the batch of ${params.masterId} here`)
    if (!this.deps.landing) return { hold: false }
    // Counted once: a read may have found it first (its report was late), and a report counts it for the reads after.
    if (params.phase === 'landed' && params.sha && countedOf(rec).includes(params.sha)) return { hold: false }
    const answer = this.deps.landing({
      masterId: params.masterId,
      environmentId: from,
      sessionId: params.sessionId,
      phase: params.phase,
      branch: params.branch,
      target: params.target,
      subjects: params.subjects,
      ...(params.sha ? { sha: params.sha } : {}),
      ...(params.withdraw ? { withdraw: true } : {}),
      ...(params.holdId ? { holdId: params.holdId } : {}),
      ...(params.at !== undefined ? { at: params.at } : {}),
      ...(params.repo ? { repo: params.repo } : {})
    })
    if (params.phase === 'landed' && params.sha) this.markLanded(params.masterId, from, params.sessionId, params.sha)
    return answer
  }

  /** A `peer.call` push from a host that runs threads for this one (the box, down this Mac's link): its reports are served here. */
  onPeerPush(from: string, push: ServerPush): boolean {
    if (push.push !== 'peer.call' || !isCrossHostReportMethod(push.method as string)) return false
    const request = this.deps.link?.(from)
    if (!request) return true
    void servePeerCall(
      push as Extract<MacBridgePush, { push: 'peer.call' }>,
      from,
      async (method, params) => {
        // A report the box carried back from the computer a thread of this one's runs on (lane E4) is that computer's.
        const named = (params as { from?: unknown } | null)?.from
        const host = typeof named === 'string' && named !== from && this.deps.carrier?.(from) ? named : from
        if ((method as string) === 'crossHost.settled') return this.settled(host, CrossHostSettledSchema.parse(params))
        if ((method as string) === 'crossHost.status') return this.status(host, CrossHostStatusSchema.parse(params))
        if ((method as string) === 'crossHost.child') return this.child(host, CrossHostChildSchema.parse(params))
        return this.landing(host, CrossHostLandingSchema.parse(params))
      },
      request,
      this.log
    )
    return true
  }

  private offlineText(err: unknown, rec: RemoteChildRecord): string {
    if (err instanceof PeerOfflineError) return `the link to ${this.deps.hostName?.(rec.environmentId) ?? rec.environmentId} is down; last seen ${rec.status}`
    return err instanceof Error ? err.message : String(err)
  }
}
