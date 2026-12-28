import { projectsPart } from './projects/host'
import { shelfChanged } from './shelf'
import { toolNotice } from './toolNotice'
import { heardOff, mustPressOneKind, ONE_KIND_ASK_MS, ONE_KIND_HEARD_OFF_KEY, ONE_KIND_WITHHELD, ONE_KIND_WITHHELD_WORDS, oneKindOn, PLAIN_AFTER_LINK_MS } from './oneKind'
import { inWords } from '@shared/toolAnswer'
import { maskDeep, maskGuestAddresses } from '@shared/work/guestChip'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { allows, actingCaps, bareLocal, type Principal as SocketPrincipal } from '@shared/capabilities'
import type { FilesTabs } from '@shared/contract-work-files'
import type { ClientRequest, CreateSessionParams } from '@shared/contract'
import type { WorkPush } from '@shared/contract-work'
import type { WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import {
  filesPaneOf,
  handled,
  HIS_ZONE,
  HOST_ZONE,
  NOT_HANDLED,
  NotBuilt,
  PILLAR_MILESTONE,
  pillarOfMethod,
  WORK_TOOL_SERVER,
  workToolNameProblem,
  type CanvasItem,
  type Handled,
  type PillarId,
  type WorkScope,
  type WorkSettings,
  type WorkToolListing,
  type WorkToolResult
} from '@shared/work'
import type { AddonStore } from '../addonStore'
import type { AttachmentUploads } from '../attachmentUploads'
import type { AddonGrants } from '../addons/addonGrants'
import type { AddonHost } from '../addons/addonHost'
import type { AwayService } from '../away'
import type { CrossHostAgents } from '../crossHostAgents'
import type { Store } from '../db'
import type { CrossHostThreads } from '../remote/crossHostThreads'
import type { MacBridge } from '../remote/macBridge'
import type { Notifier } from '../remote/notifier'
import { admitsPath, expandPath, insideRoots, ownerPlainPath, realSpelling } from '../remote/fence'
import { ownerCaller } from '../remote/ownerReads'
import type { PeerCalls } from '../remote/peerCalls'
import type { Peers } from '../remote/peers'
import type { SessionMover } from '../remote/sessionMover'
import type { StoreSync } from '../remote/storeSync'
import type { SessionRegistry } from '../sessions'
import type { storeRpc } from '../storeRpc'
import { canvasPart } from './canvas/ctx'
import { hisZone, hostZone, timeIn, workClock, zoneName } from './clock'
import { inToolCall, longLine } from './waiting'
import { tellPart } from './digest/ctx'
import { convertPart } from './formats/jobs'
import { lifeosPart } from './lifeos/ctx'
import { callRefusalOf, ensureNarrowMarks, NARROWING_BROKEN } from './narrowing'
import { deviceOf, ensureScreenUse, recordScreenUse, screenUseCounts } from './screenUse'
import { WORK_LOAD_FAULTS, WORK_MODULES, workModulesAsked, type Caller, type PushTo, type ToolCtx, type WorkCtx, type WorkModule, type WorkSend, type WorkTool, PLAIN_KEPT_TOOLS, PLAIN_WITHHELD_MODULES } from './modules'
import type { HealthReport, WorkDesktop } from '@shared/work'
import { checkHost, connectionsTool, HEALTH_KEEP_MS, lapsesOf, rowsReadyBy, signInAsk, type HostHealth } from './health'
import { pagesHere } from '../browser/bridgeTools'
import { WORK_BROWSER_NAMES } from '../browser/tools'
import { heldPart, outboxHostOf } from './outbox/ctx'
import { reveal, type RevealWindow } from './reveal'
import { resultsPart } from './outbox/results'
import { peerPart } from './peer'
import { mirrorsPart, openMirror } from './projects/mirrors'
import { ensureWorkTables } from './schema'
import { actingJob, asJob, bareMark, carriesAnyJob, knownDesktops, plainJobNow, plainJobsOf, scopeFactsOf, scopePart, sharedBySource, nameDesktops, unlimitedDesktops, workspaceOfSession } from './scope'
import { LINK_READ_TOOLS, linkJobsOf, linkToolCtx, linkTools, type LinkJob } from './links/reach'
import { WORKER_JOB_READS } from './links/rule'
import { jobsNamed, pickChoice, withJob, type JobChoice } from './links/several'
import { allLinks, onLinksChange } from './links/store'
import { setLinkRunner } from './links/host'
import { serveLinkAsk } from './links/index'
import { hostReadOf } from './peer'
import { homeToo } from './files/farCopy'
import { carriesJob, projectThread } from '@shared/work/ids'
import { rowOf } from './sessionRow'
import { WORK_PROVIDERS } from '@shared/work/providers'
import { routinesHostPart } from './routines/host'
import { linksHostPart } from './links/host'
import { isWorker } from '../../worker'
import { searchHostPart } from './search/host'
import { servicePart } from './service/ctx'
import { WorkSettingsStore } from './settings'
import { inputShapeOf } from './toolInput'
import { inputProblemWords, unknownToolWords, WORK_OFF_WORDS } from './inputWords'
import { threadsPart } from './threads'
import { threadRecordsOf, threadRecordsPart } from './threads/record'
import { pathCheckedHere, refOf, thingTitle, watchHubOf, workingPart } from './working'
import { fencedItem } from './canvas/store'
import type { WatchAnswer, WatchSeatAnswer } from '@shared/contract-work-working'
import { mirrorFiles, projectsOverview } from './projects/overview'
import { shortHostName } from '@shared/hostNames'
import { WorkHomes, type HomeRoute } from './home'
import { hostLabel } from '../../hostLabel'

/**
 * Work's one mount on the server (docs/agents/work.md). `startWork(deps)`
 * makes every module's tables, builds the `WorkCtx` the modules share, and
 * answers the four things index.ts and apptools.ts ask of it: a request
 * (`handle`), the pushes (`pushes.onPush`), a thread's tools (`tools`) and
 * the two questions the router asks before a create (`createWorkspace`,
 * `admitSession`). While the switch is off no module's `start` or `onPush`
 * runs, no tool is listed and every pillar method is refused; `work.get`
 * and `work.set` answer, and a bridge that asks for its tools hears none.
 */

/**
 * What index.ts hands over: the host's own handles, for the parts of the
 * context (the files `buildWorkCtx` lists) to build on. A pillar's module
 * never sees this, only `WorkCtx`. The optional ones are absent only in a
 * test. A part that needs a handle this lacks hooks itself into a file its
 * milestone owns through one of these, or asks for a foundation follow-up.
 */
/** The pillars whose health holds a carrier's Microsoft sign-in (health.ts `signInAsk`). */
const SIGN_IN_PILLARS: ReadonlySet<string> = new Set(['browser', 'office', 'msforms'])

export interface WorkDeps {
  homeRoute?: HomeRoute
  fetchJobRepo?: (host: string, linkId: string, projectLink?: string | null) => Promise<string>
  db: DatabaseSync
  store: Store
  registry: SessionRegistry
  /** this host's environment id */
  environmentId: string
  /** <userData>: where a part keeps its files */
  dataDir: string
  /** The listener's path fence for a remote key (index.ts `managedRoots` and the folders it denies): `ctx.reaches` and `PushTo.path` ask it. Absent only in a test, where a remote key then reaches no file. */
  /** `secret`: what his own desktop may not name even so (remote/ownerReads.ts `ownerSecret`); absent, his desktop keeps the roots */
  remoteFence?: { roots(): string[]; denied(): string[]; secret?(real: string): boolean }
  /** The local desktop’s navigation port. Absent on the box and in test mounts. */
  revealWindow?: RevealWindow
  /** Whether a route may reach a host (devices/binding.ts `mayRoute`): a removed given computer is off every Work route. Absent: every host. */
  hostLive?: (envId: string) => boolean
  /** His computers this one reaches through the box (remote/bridgeForward.ts), which a job with no computer limit may use too. */
  carriedHosts?: () => readonly { id: string }[] /* up or not: one that sleeps is his too */
  /** the links to other hosts, and the calls a registered host answers */
  peers?: Peers
  peerCalls?: PeerCalls
  /** threads another host starts here, and the ones this host starts there */
  crossHostThreads?: CrossHostThreads
  crossHostAgents?: CrossHostAgents
  macBridge?: MacBridge
  sessionMover?: SessionMover
  /** the add-on registry: its rows, its sync, its RPC (a write as this host's own caller), its host and its grants */
  addons?: AddonStore
  addonRpc?: ReturnType<typeof storeRpc>
  storeSync?: StoreSync
  addonHost?: AddonHost
  addonGrants?: AddonGrants
  away?: AwayService
  /** the notices a phone gets; null until the host has built it, late in boot */
  notifier?: () => Notifier | null
  /**
   * Whether this host sends the phone the day's digest (docs/agents/work-digest.md): one host does, a headless
   * host always and a desktop only when it has no saved headless host. Absent (a test): it does.
   */
  sendsDigest?: () => boolean
  /** the host's chunked uploads: `ctx.uploads` */
  uploads?: AttachmentUploads
  log?(line: string): void
}

/** What a part gets: the host's handles, and a place to hang what must run only while Work is on. */
export interface WorkPartDeps extends WorkDeps {
  /**
   * `run` is called when Work turns on (at boot, when the switch was left
   * on) and its return when Work turns off or the host closes: a part's
   * connection, poller or child process lives between the two, as a
   * module's `start` does. Never called while Work is off.
   */
  whileOn(run: () => (() => void) | void): void
}

/** A member of `WorkCtx` as its owner builds it: called once at boot, Work on or off, with the context (whole by the time any member is called) and the host's handles. Making it starts nothing: what runs goes in `deps.whileOn`. */
export type CtxPart<K extends keyof WorkCtx> = (ctx: WorkCtx, deps: WorkPartDeps) => Pick<WorkCtx, K>

/** What the router asks before a create; work/scope.ts answers (milestone 6). */
export interface WorkAdmission {
  /** `workspace.create {kind: 'work'}`: makes the app's folder and the row, or refuses. */
  createWorkspace(params: { name?: string; sector?: string | null; sectorAccount?: import('@shared/work/sectors').SectorAccount; sectorOperation?: string }, by: Caller): Promise<WorkspaceMeta>
  /** A `session.create` that asks for Work (`scope: 'work'`) or carries `about`: throws to refuse. The router calls it for no other create; the scope itself is stamped where the row is made. */
  admitSession(params: CreateSessionParams, by: Caller): void
}
export type ScopePart = (ctx: WorkCtx, deps: WorkPartDeps, homes: WorkHomes, servers: () => import('./outbox/workspaceServers').WorkspaceServers | undefined) => Pick<WorkCtx, 'scopeOf' | 'mentionReach'> & WorkAdmission

/**
 * The context, with each member from the file of the milestone that owns
 * it. That file is a stub that throws `NotBuilt` until then; its owner
 * fills it and edits nothing here.
 *
 *   scopeOf, and the two admissions   work/scope.ts            milestone 6
 *   threads                           work/threads.ts          milestone 6
 *   peer                              work/peer.ts             milestone 6
 *   lifeos, links                     work/lifeos/ctx.ts       milestone 7
 *   canvas                            work/canvas/ctx.ts       milestone 9
 *   held                              work/outbox/ctx.ts       milestone 10
 *   results                           work/outbox/results.ts   milestone 14
 *   convert                           work/formats/jobs.ts     milestone 15
 *   service                           work/service/ctx.ts      milestone 18
 *   tell                              work/digest/ctx.ts       round 3, row 10
 */
export function buildWorkCtx(deps: WorkPartDeps, settings: WorkSettingsStore, push: WorkSend): { ctx: WorkCtx; admission: WorkAdmission; homes: WorkHomes } {
  const ctx = {
    db: deps.db,
    clock: workClock(),
    host: deps.environmentId,
    dataDir: deps.dataDir,
    reaches: reachesOf(deps.remoteFence),
    enabled: () => settings.enabled(),
    log: deps.log ?? ((line: string) => console.log(`[work] ${line}`)),
    push,
    settings: { workspace: (id: string) => settings.workspace(id), set: (id, patch) => settings.setWorkspace(id, patch), answered: (id) => settings.answered(id) },
    uploads: deps.uploads ?? null
  } as WorkCtx
  /** One part's members. A part that throws while it is made never stops the host: its members answer its fault from then on. */
  const part = <T extends object>(file: string, keys: readonly (keyof T)[], make: () => T): T => {
    try {
      return make()
    } catch (err) {
      const why = `work: ${file} did not start: ${err instanceof Error ? err.message : String(err)}`
      console.error(`[work] ${why}`)
      return Object.fromEntries(keys.map((key) => [key, failing(why)])) as T
    }
  }
  const homes = new WorkHomes(deps, hostLabel)
  const { scopeOf, mentionReach, ...admission } = part('scope.ts', ['scopeOf', 'mentionReach', 'createWorkspace', 'admitSession'], () => scopePart(ctx, deps, homes, () => outboxHostOf(ctx)?.servers))
  Object.assign(
    ctx,
    { scopeOf, mentionReach },
    part('threads.ts', ['threads'], () => threadsPart(ctx, deps)),
    part('peer.ts', ['peer'], () => peerPart(ctx, deps)),
    part('lifeos/ctx.ts', ['lifeos', 'links'], () => lifeosPart(ctx, deps)),
    part('canvas/ctx.ts', ['canvas'], () => canvasPart(ctx, deps)),
    part('working.ts', ['working'], () => workingPart(ctx, deps)),
    part('outbox/ctx.ts', ['held'], () => heldPart(ctx, deps)),
    part('outbox/results.ts', ['results'], () => resultsPart(ctx, deps)),
    part('formats/jobs.ts', ['convert'], () => convertPart(ctx, deps)),
    part('service/ctx.ts', ['service'], () => servicePart(ctx, deps)),
    part('digest/ctx.ts', ['tell'], () => tellPart(ctx, deps)),
    // Not a member: the host handles the routines engine needs and the context does not carry (milestone 32).
    part('routines/host.ts', [], () => (routinesHostPart(deps), {})),
    // Not a member: the workspaces and host names the links pillar reads (links/host.ts).
    part('links/host.ts', [], () => (linksHostPart(ctx, deps), {})),
    // Not a member: the Work threads' rows and the thread index, for Work search.
    part('search/host.ts', [], () => (searchHostPart(deps), {})),
    // Not a member: the mirrors of LifeOS's projects follow LifeOS while Work is on.
    part('projects/host.ts', [], () => (projectsPart(ctx, deps), {})),
    part('projects/mirrors.ts', [], () => (mirrorsPart(ctx, deps), {})),
    // Not a member: what each thread left him, folded into its session summary (threads/record.ts).
    part('threads/record.ts', [], () => (threadRecordsPart(ctx, deps), {}))
  )
  return { ctx, admission, homes }
}

/**
 * `ctx.reaches`: the listener's own answer (remote/fence.ts `admitsPath`,
 * over the roots and denied folders the host hands in), asked of a file a
 * module reaches through an id. Only a remote key is fenced, as at the
 * listener, and his own desktop's key (`ownerCaller`) only from a key, a
 * sign-in, the app's data and the denied folders, as the listener fences its
 * Work verbs; with no roots handed in (a test) it reaches nothing.
 */
export function reachesOf(fence: WorkDeps['remoteFence']): WorkCtx['reaches'] {
  return (by, path) => {
    if (by.kind !== 'remote') return true
    if (!fence) return false
    if (admitsPath(path, fence.roots(), fence.denied())) return true
    // his own desktop, as at the listener: anything but a key, a sign-in, the app's data and the denied folders
    if (!fence.secret || !ownerCaller(by) || !ownerPlainPath(path)) return false
    return !insideRoots(path, fence.denied()) && !fence.secret(realSpelling(expandPath(path)))
  }
}

/** A member that answers one fault however it is used: called itself (`ctx.convert(job)`), or through any of its methods (`ctx.lifeos.jwt()`). */
function failing(why: string): never {
  const fail = (): never => {
    throw new Error(why)
  }
  return new Proxy(fail, { get: () => fail }) as never
}

/** One thread's tools. `several`: its repo has several jobs, so each call names its own; `scope` is then no job's, and `ids` are the thread and the root whose pane it shares. */
export interface MountedTools { scope: WorkScope; tools: WorkTool[]; several?: { jobs: JobChoice[]; ids: string[] } }

/** A thread's Work tools as one mount serves them to Claude (apptools.ts `withWorkTools`) and to the bridge (`app.workTools`, `app.workCall`). */
export interface WorkToolMount {
  /** The thread's Work tools and scope, or null while Work is off or the thread has no grant. */
  of(session: Pick<SessionMeta, 'id' | 'scope'>): MountedTools | null
  /**
   * Runs one call as the job it is for, where the thread's repo has several (links/several.ts): `run` gets the
   * arguments without `job`, and while it runs the thread carries that one job. A call that does not say which is
   * answered with the jobs to choose from, and nothing runs. Any other thread's call runs as it is.
   */
  inJob(session: Pick<SessionMeta, 'id' | 'scope'>, name: string, args: unknown, run: (args: unknown) => Promise<WorkToolResult>): Promise<WorkToolResult>
  /** Check the live narrowing rule before lending a root's read access to a reviewer. */
  refusal?(sessionId: string, name: string): string | null
  /** The same tools as the bridge lists them. */
  listing(session: Pick<SessionMeta, 'id' | 'scope'>): WorkToolListing[]
  /** Runs one tool for the thread. Arguments that do not fit its input, and a Work thread's call of a tool it does not have, come back as the tool's error in words (inputWords.ts), never a throw. The tool's signal aborts on the caller's `signal` or when Work turns off. */
  call(session: Pick<SessionMeta, 'id' | 'scope'>, name: string, args: unknown, signal: AbortSignal): Promise<WorkToolResult>
  /** At a turn's start: one host line when the thread's tools changed since its last turn (toolNotice.ts), else null. */
  noticeFor(session: Pick<SessionMeta, 'id' | 'scope'>, ranBefore: boolean): string | null
  /** With a Work thread's first message: the Microsoft sign-ins that need him (health.ts `signInAsk`), else null. */
  firstNotice?(session: Pick<SessionMeta, 'id' | 'scope'>): Promise<string | null>
  /** The thread's own bridge token: one thread's bridge never lists or calls as another. */
  tokenFor(sessionId: string): string
  checkToken(sessionId: string, token: string): boolean
}

export interface Work extends WorkAdmission {
  holdsJob?(from: string, sector: string): boolean | undefined
  ctx: WorkCtx
  settings: WorkSettingsStore
  /** One Work request: a method that is not Work's comes back unhandled; an unbuilt one throws `NotBuilt`. `socket.signal` aborts when the caller's socket goes; a module's handler and a bridge's tool call both hear it. */
  /** `socket.send`: the asking socket's own pushes, for what one window's request makes for it alone (`Caller.reply`). */
  handle(req: ClientRequest, principal: SocketPrincipal, socket?: { peer?: string | null; signal?: AbortSignal; send?(p: WorkPush): void }): Promise<Handled>
  /** One socket's pushes: every Work push, less the ones that name a capability its principal lacks. */
  pushes: { onPush(send: (p: WorkPush) => void, principal?: SocketPrincipal): () => void }
  tools: WorkToolMount
  close(): void
}

const callerOf = (principal: SocketPrincipal): Caller =>
  // A bare local socket is held to what a reader and operator may ask (localCaller.ts), so no pillar's `mustBePerson` takes it for him.
  principal.kind === 'local' ? { kind: 'local', caps: actingCaps(principal), ...(bareLocal(principal) ? { bare: true } : {}), ...(principal.thread !== undefined ? { fromThread: true } : {}) } : { kind: 'remote', caps: principal.caps, ...(principal.via ? { via: principal.via } : {}), keyId: principal.keyId, audience: principal.audience, ...(principal.client ? { client: principal.client } : {}) }

export function startWork(deps: WorkDeps, modules: WorkModule[] = WORK_MODULES): Work {
  // The registry is filled by a load, never by importing it: without one the default list would be silently empty.
  if (modules === WORK_MODULES && !workModulesAsked()) throw new Error('work: the pillars are not loaded; await loadWorkModules() (work/modules.ts) before startWork, or pass the modules')
  // Tables first, Work on or off: they only add. A pillar whose tables could not be made is left out of everything below.
  // The frame's mark of a narrowed thread first: read without the pillar that narrows it (narrowing.ts).
  ensureNarrowMarks(deps.db)
  ensureScreenUse(deps.db)
  const broken = ensureWorkTables(deps.db, modules)
  // So is a pillar whose code could not be loaded at all (work/modules.ts): its methods answer why.
  if (modules === WORK_MODULES) for (const [id, why] of WORK_LOAD_FAULTS) broken.set(id, why)
  // A thread a broken pillar narrows runs nothing (narrowing.ts unloadedRefusal).
  NARROWING_BROKEN.clear()
  for (const id of broken.keys()) NARROWING_BROKEN.add(id)
  const sound = modules.filter((m) => !broken.has(m.id))
  const settings = new WorkSettingsStore(deps.store, deps.hostLive, () => unlimitedDesktops(deps), (ids) => nameDesktops(deps, ids))
  // One kind of thread for a job (oneKind.ts): on unless he turned it off, never in a withheld job. A home row reads
  // its own settings; a stand-in asks the job's home (home/calls.ts `withJobSettings`) and keeps its last word. A home
  // that is silent, or slower than `ONE_KIND_ASK_MS`, holds no start: it reads as its last word, else as the default, on.
  // His off, as heard, is kept across a restart of this computer (a host setting, never synced): a stand-in that boots
  // with its home out of reach still honours it.
  const kindHeard = new Map<string, boolean>(heardOff(deps.store.getSetting(ONE_KIND_HEARD_OFF_KEY)).map((id) => [id, false]))
  const heard = (jobId: string, on: boolean): boolean => {
    const before = kindHeard.get(jobId) ?? true
    kindHeard.set(jobId, on)
    if (before !== on) {
      deps.store.setSetting(ONE_KIND_HEARD_OFF_KEY, JSON.stringify([...kindHeard].filter(([, value]) => !value).map(([id]) => id)))
      // What a harness took at its spawn follows at its next turn (sessions.ts `kindChanged`).
      deps.registry.kindChanged?.(jobId)
    }
    return on
  }
  // Every answer a stand-in gets from its job's home is its last word, whatever asked (home/calls.ts): a spawn's own
  // settings read hears his off without waiting for the next start.
  deps.registry.oneKindHeard = (jobId, on) => {
    const job = deps.registry.listWorkspaces().find((w) => w.id === jobId)
    if (job?.home && !ONE_KIND_WITHHELD.includes(job.sector ?? '')) heard(jobId, on)
  }
  deps.registry.oneKindAt = async (job) => {
    if (ONE_KIND_WITHHELD.includes(job.sector ?? '')) return false
    if (!job.home || !deps.registry.withJobSettings) return oneKindOn(settings.workspace(job.id))
    const silent = (): boolean => kindHeard.get(job.id) ?? true
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(silent()), ONE_KIND_ASK_MS)))
    const asked = deps.registry
      .withJobSettings(job, (missing?: Error) => (missing ? silent() : heard(job.id, oneKindOn(settings.workspace(job.id)))))
      .catch(silent)
    try {
      return await Promise.race([asked, late])
    } finally {
      clearTimeout(timer)
    }
  }
  // The same without waiting (sessions.ts `kindLive`): what a thread of the kind may do beyond the older kind asks this each time.
  deps.registry.oneKindNow = (jobId) => {
    const job = deps.registry.listWorkspaces().find((w) => w.id === jobId)
    if (!job || ONE_KIND_WITHHELD.includes(job.sector ?? '')) return false
    return job.home ? (kindHeard.get(job.id) ?? true) : oneKindOn(settings.workspace(job.id))
  }
  const sinks = new Map<(p: WorkPush) => void, SocketPrincipal>()
  const reaches = reachesOf(deps.remoteFence)
  /** Whether a remote key could name every path a push names: one answer for every key, since no key has roots of its own. A fence that throws admits none. */
  const remoteReaches = (path: string | readonly string[]): boolean => {
    try {
      return (typeof path === 'string' ? [path] : path).every((one) => reaches({ kind: 'remote', caps: [] }, one))
    } catch (err) {
      console.error('[work] the path fence did not answer; the push goes only to this host:', err)
      return false
    }
  }
  const broadcast = (p: WorkPush, to?: PushTo): void => {
    const remoteOk = to?.path === undefined || remoteReaches(to.path)
    for (const [send, principal] of [...sinks]) {
      if (to?.need && !allows(actingCaps(principal), to.need)) continue
      if (to?.lacks && allows(actingCaps(principal), to.lacks)) continue
      if (!remoteOk && principal.kind !== 'local') continue
      if (to?.only && (to.only === 'local') !== (principal.kind === 'local')) continue
      send(p)
    }
  }
  /** What the parts asked to run only while Work is on. */
  const whileOn: (() => (() => void) | void)[] = []
  const { ctx, admission, homes } = buildWorkCtx({ ...deps, whileOn: (run) => void whileOn.push(run) }, settings, broadcast)
  const byId = new Map<PillarId, WorkModule>(sound.map((m) => [m.id, m]))

  // ── start and stop with the switch ──────────────────────────────────
  let stops: (() => void)[] = []
  /**
   * The stretch Work is on. Every tool call's signal is joined with this one
   * (`tools.call`), whichever harness made the call, so turning Work off
   * stops what is running and not only what would start next. Aborted while
   * Work is off; a fresh one each time it turns on.
   */
  let period = new AbortController()
  period.abort()
  /** The last health report and the run under way (`checkHere` below); neither outlives the stretch Work is on. */
  let healthKept: { at: number; report: HealthReport } | null = null
  let healthRun: Promise<HealthReport> | null = null
  const startModules = (): void => {
    period = new AbortController()
    // The parts first: a module's start may call what they bring up.
    for (const run of whileOn) {
      try {
        const stop = run()
        if (stop) stops.push(stop)
      } catch (err) {
        console.error('[work] a part of the context did not start:', err)
      }
    }
    for (const module of sound) {
      // One module's fault leaves the others running, and says so.
      try {
        if (module.onPush) stops.push(module.onPush(broadcast))
        if (module.start) stops.push(module.start(ctx))
      } catch (err) {
        console.error(`[work] ${module.id} did not start:`, err)
      }
    }
  }
  const stopModules = (): void => {
    // The calls in flight first: a tool stops before the module and the parts it calls into do.
    period.abort()
    healthKept = null
    const running = stops
    stops = []
    for (const stop of running.reverse()) {
      try {
        stop()
      } catch (err) {
        console.error('[work] a module did not stop:', err)
      }
    }
  }
  if (settings.enabled()) startModules()
  const offSwitch = settings.onChange((next) => {
    if (next.enabled) startModules()
    else stopModules()
    broadcast({ push: 'work', settings: next })
    // A plain repo thread has a job's things only while Work is on: a live harness whose answer moved starts afresh
    // at its next turn (sessions.ts `plainRearm`).
    deps.registry.plainRearm?.()
  })

  // ── what a deleted thread or workspace left behind ──────────────────
  // On or off: the rows may be from a time the switch was on.
  const tell = (what: string, each: (module: WorkModule) => void): void => {
    for (const module of sound) {
      try {
        each(module)
      } catch (err) {
        console.error(`[work] ${module.id} ${what}:`, err)
      }
    }
  }
  const offRemoved = deps.registry.onRemoved?.((ids) => tell('did not clear deleted threads', (m) => m.sessionsRemoved?.(ids, ctx)))
  const offWorkspace = deps.registry.onWorkspaceDeleted?.((id) => tell('did not clear a deleted workspace', (m) => m.workspaceRemoved?.(id, ctx)))

  // ── tools ───────────────────────────────────────────────────────────
  // An isolated instance (TEMP_CODE_USER_DATA) may take its key from TEMP_CODE_WORK_TOKEN_SEED, so a proof script can
  // call a thread's tools as its bridge does (as macTools.ts's seeds let it for the Mac's and the bridge's tokens).
  const seed = process.env.TEMP_CODE_USER_DATA ? process.env.TEMP_CODE_WORK_TOKEN_SEED : undefined
  const secret = seed && /^[0-9a-f]{64,}$/i.test(seed) ? Buffer.from(seed, 'hex') : randomBytes(32)
  const tokenFor = (sessionId: string): string => createHmac('sha256', secret).update(sessionId).digest('base64url')
  // The zones a listing names for HIS_ZONE and HOST_ZONE, as they are at `now`.
  const zoneWords = (now: number) => {
    const his = `${zoneName(hisZone(ctx), now)} today`
    const host = zoneName(hostZone(), now)
    return (text: string): string => (text.includes('{') ? text.replaceAll(HIS_ZONE, his).replaceAll(HOST_ZONE, host) : text)
  }
  /** Every module's tools for a scope, each named once and with an object input. */
  const moduleTools = (scope: WorkScope, plain = false): { tools: WorkTool[]; seen: Set<string> } => {
    const seen = new Set<string>()
    const list: WorkTool[] = []
    for (const module of sound) {
      // a plain repo thread takes nothing of a module that drives the job's screens, but a tool of it that is none
      const withheld = plain && PLAIN_WITHHELD_MODULES.includes(module.id)
      for (const tool of module.tools?.(scope) ?? []) {
        if (withheld && !PLAIN_KEPT_TOOLS.includes(tool.name)) continue
        const problem = workToolNameProblem(tool.name) ?? (seen.has(tool.name) ? `${tool.name}: registered twice` : null) ?? (inputShapeOf(tool.input) ? null : `${tool.name}: its input is not a z.object`)
        if (problem) {
          console.error(`[work] ${module.id} tool refused: ${problem}`)
          continue
        }
        seen.add(tool.name)
        list.push(tool)
      }
    }
    return { tools: list, seen }
  }
  /** A job's scope as a linked code thread's read runs under it: the job's workspace and sector, never a routine's. */
  // Its owner is the job's Files pane: a pillar's cross-host call goes as the job's own, never as the code thread (links/reach.ts linkToolCtx).
  const linkScopeFor = (sessionId: string, job: LinkJob): WorkScope => ({ sessionId: filesPaneOf(job.workspaceId), workspaceId: job.workspaceId, sector: job.sector, host: deps.environmentId, away: deps.registry.awayFor?.(sessionId) ?? false, routineRunId: null, shared: sharedBySource })
  /**
   * A code thread of a linked workspace reads its jobs (docs/agents/workspace-links.md "See all"): `LINK_READ_TOOLS`
   * alone, on a harness Work offers, each under its job's scope, here or on the job's host.
   */
  const linkMount = (row: SessionMeta): MountedTools | null => {
    const code = codeSideOf(row)
    // A repo's thread of a job with no sector reads that job alone, never another job its repo is also linked to.
    // On a worker its mark names the job at its home.
    const bare = isWorker() && row.linkFrom?.by === 'thread' ? row.linkFrom : bareMark(scopeFactsOf(deps.registry), row)
    const jobs = (code ? linkJobsOf(allLinks(deps.db), code) : []).filter((j) => !bare || (j.host === bare.host && j.workspaceId === bare.workspaceId))
    return code && jobs.length ? linkReads(row, code, jobs) : null
  }
  /** The repo of a thread outside every job, as a link names it. */
  const codeSideOf = (row: SessionMeta) => {
    const workspace = workspaceOfSession(scopeFactsOf(deps.registry), row)
    return !workspace || workspace.kind === 'work' ? null : { host: deps.environmentId, workspaceId: workspace.id, linkId: workspace.linkId ?? null }
  }
  const linkReads = (row: SessionMeta, code: { workspaceId: string; linkId: string | null }, jobs: LinkJob[]): MountedTools => {
    const sessionId = row.id
    const base = linkScopeFor(sessionId, jobs.find((j) => j.host === deps.environmentId) ?? jobs[0]!)
    const far = async (job: LinkJob, tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<WorkToolResult> => {
      const read = hostReadOf(ctx)
      if (!read?.link) return { content: [{ type: 'text', text: `refused: ${job.name} lives on another host, and this host has no link to it` }], isError: true }
      try {
        // The link is the grant: the job's host checks its own rows and this host as the asking peer, not its bridge policy.
        const answer = read.link<WorkToolResult>(job.host, { op: 'call', call: { tool, args, job: job.workspaceId, code: { workspaceId: code.workspaceId, linkId: code.linkId }, sessionId } })
        return await Promise.race([answer, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))])
      } catch (err) {
        return { content: [{ type: 'text', text: `refused: ${read.name?.(job.host) ?? job.host} did not answer for ${job.name} (${err instanceof Error ? err.message : String(err)}); nothing was read` }], isError: true }
      }
    }
    return { scope: base, tools: linkTools(moduleTools(base).tools, jobs, { here: deps.environmentId, scopeFor: (job) => linkScopeFor(sessionId, job), far }, isWorker() ? WORKER_JOB_READS : LINK_READ_TOOLS) }
  }
  /**
   * His own plain thread in a repo with several jobs (docs/agents/workspace-links.md "A repo with two jobs"): each
   * job's tools once, taking `job`, and beside them the reads of a linked job whose things it does not have (Purdue,
   * a job he keeps apart, one whose home has not answered). Null for any other thread, and inside one act of this one,
   * which has the tools of its one job alone.
   */
  const severalMount = (row: SessionMeta): MountedTools | null => {
    if (actingJob(row.id)) return null
    const given = plainJobsOf(scopeFactsOf(deps.registry), row).flatMap((job) => {
      const scope = ctx.scopeOf(row.id, { workspaceId: job.id })
      return scope?.sector ? [{ job, scope }] : []
    })
    const code = given.length ? codeSideOf(row) : null
    if (!code) return null
    const rows = linkJobsOf(allLinks(deps.db), code)
    const rowOfJob = (job: WorkspaceMeta): LinkJob | undefined => rows.find((r) => (job.home ? r.host === job.home && r.sector === job.sector : r.host === deps.environmentId && r.workspaceId === job.id))
    const own = new Set(given.map(({ job }) => rowOfJob(job)))
    const others = rows.filter((r) => !own.has(r))
    if (given.length + others.length < 2) return null
    const read = others.length ? linkReads(row, code, others).tools : []
    const lists = [
      ...given.map(({ job, scope }) => {
        const { tools: list, seen } = moduleTools(scope, true)
        const home = rowOfJob(job)?.workspaceId
        return { choice: { name: job.name, ids: [job.id, ...(home && home !== job.id ? [home] : [])], job: job.id } as JobChoice, tools: seen.has(healthTool.name) ? list : [...list, healthTool] }
      }),
      ...others.map((job) => ({ choice: { name: job.name, ids: [job.workspaceId] } as JobChoice, tools: read }))
    ]
    const names = [...new Set(lists.flatMap((l) => l.tools.map((t) => t.name)))]
    const list = names.map((name) => {
      const offering = lists.filter((l) => l.tools.some((t) => t.name === name))
      return withJob(offering[0]!.tools.find((t) => t.name === name)!, offering.map((l) => l.choice), read.find((t) => t.name === name)?.run)
    })
    return { scope: { ...given[0]!.scope, workspaceId: null, sector: null }, tools: list, several: { jobs: lists.map((l) => l.choice), ids: idsOf(row.id) } }
  }
  /** A thread and the root whose pane it shares: what one act of it is for one job (scope.ts `asJob`). */
  const idsOf = (sessionId: string): string[] => [...new Set([sessionId, ctx.canvas.paneOf(sessionId)])]
  // Another host's links asks: its pull, a job host's word of a change, a linked read (links/index.ts serveLinkAsk).
  deps.crossHostThreads?.serveLinks((from, ask, coming) => serveLinkAsk(ctx, from, ask, period.signal, coming))
  // A linked code thread's read of a job here, from its own host (work.links.call, links/index.ts).
  setLinkRunner(ctx, async (job, toolName, args, sessionId, signal) => {
    if (!LINK_READ_TOOLS.has(toolName)) throw new Error(`refused: ${toolName} is not a tool a repo's thread reads across a link`)
    const scope = linkScopeFor(sessionId, job)
    const tool = moduleTools(scope).tools.find((t) => t.name === toolName)
    if (!tool) throw new Error(`unknown tool: ${toolName}`)
    const parsed = tool.input.safeParse(args)
    if (!parsed.success) return { content: [{ type: 'text', text: inputProblemWords(toolName, tool.input, args, parsed.error.issues) }], isError: true }
    return tool.run(parsed.data, linkToolCtx({ ...ctx, scope, sessionId, signal: AbortSignal.any([signal, period.signal]) }, scope))
  })
  const refusalFor = (sessionId: string, tool: string) =>
    callRefusalOf(sound, ctx, { sessionId, via: 'work', server: WORK_TOOL_SERVER, tool })
  const tools: WorkToolMount = {
    refusal: refusalFor,
    of(session) {
      if (!settings.enabled()) return null
      // Always read the stored mark. After unlink, never fall back to reads of the repo's other jobs.
      const row = rowOf(deps.registry, session.id)
      if (row?.agentType === 'reviewer') return null
      // His own plain thread in a repo he linked to a job has that job's things (work/scope.ts `plainJobsOf`), and in a
      // repo with several each job's (`severalMount`), read at every ask: a link he removed, his limit or Purdue leave
      // it the reads it had (`linkMount`).
      let plain = false
      if (session.scope !== 'work') {
        if (!row || !WORK_PROVIDERS.includes(row.provider)) return null
        if (!projectThread(row)) {
          const several = severalMount(row)
          if (several) return several
          plain = plainJobNow(scopeFactsOf(deps.registry), row) !== null
          if (!plain) return linkMount(row)
        }
      }
      const scope = ctx.scopeOf(session.id)
      // (a sector he made whose owner LifeOS cannot name now gives no job's tools; a plain thread keeps its reads)
      if (!scope || (session.scope !== 'work' && !scope.sector)) return plain && row ? linkMount(row) : null
      const { tools: list, seen } = moduleTools(scope, plain)
      // The frame's own: every Work thread may read Connections.
      if (!seen.has(healthTool.name)) list.push(healthTool)
      return { scope, tools: list }
    },
    listing(session) {
      const named = zoneWords(Date.now())
      // Where the thread has the app's own browser pane, Work's two tools of the same names go by others (browser/tools.ts).
      const row = rowOf(deps.registry, session.id)
      const pane = !!row && pagesHere(row, (id) => rowOf(deps.registry, id))
      return (tools.of(session)?.tools ?? []).map((tool) => ({
        name: (pane && WORK_BROWSER_NAMES[tool.name]) || tool.name,
        description: named(tool.description),
        inputSchema: JSON.parse(named(JSON.stringify(z.toJSONSchema(tool.input, { io: 'input' })))) as Record<string, unknown>,
        readOnly: tool.readOnly
      }))
    },
    async inJob(session, name, args, run) {
      const mounted = tools.of(session)
      const several = mounted?.several
      const offered = several && mounted.tools.find((t) => t.name === name)?.jobs
      const { job: named, ...rest } = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>
      if (!several) {
        // A thread of one job may still name it: it had two when its harness read its tools, or its head said so. The
        // job it names has to be the one it has: a call for a job he unlinked never runs for the other.
        const row = named === undefined || session.scope === 'work' || actingJob(session.id) ? null : rowOf(deps.registry, session.id)
        const only = row ? plainJobNow(scopeFactsOf(deps.registry), row) : null
        const tool = only && mounted?.tools.find((t) => t.name === name)
        if (!only || !tool || 'job' in (inputShapeOf(tool.input) ?? {})) return run(args)
        const choice: JobChoice = { name: only.name, ids: [only.id], job: only.id }
        const picked = pickChoice(name, [choice], [choice], named, new Set())
        return typeof picked === 'string' ? { content: [{ type: 'text', text: picked }], isError: true } : run(rest)
      }
      if (!offered) return run(args)
      const folders = deps.registry.listWorkspaces().flatMap((w) => (w.path && several.jobs.some((j) => j.job === w.id) ? [w] : []))
      const told = jobsNamed(rest, {
        item: (id) => {
          try {
            const job = ctx.canvas.get(id)?.workspaceId
            return job && several.jobs.some((j) => j.job === job) ? job : null
          } catch {
            // no canvas on this host, so no item of one
            return null
          }
        },
        folder: (path) => folders.find((w) => insideRoots(path, [w.path]))?.id ?? null
      })
      const picked = pickChoice(name, offered, several.jobs, named, told)
      if (typeof picked === 'string') return { content: [{ type: 'text', text: picked }], isError: true }
      return picked.job ? asJob(several.ids, picked.job, () => run(rest)) : run({ ...rest, job: picked.ids[0] })
    },
    call: (session, name, args, signal) => tools.inJob(session, name, args, (own) => callOne(session, name, own, signal)),
    async firstNotice(session) {
      const mounted = tools.of(session)
      const row = rowOf(deps.registry, session.id)
      if (!mounted || !row || !(carriesJob(row) || carriesAnyJob(scopeFactsOf(deps.registry), row))) return null
      // Only the pillars that hold a carrier's sign-in are asked, so the line comes in well under the first message's wait.
      // What is ready by SIGN_IN_WAIT_MS goes: a slow pillar's check never drops a fast one's answer.
      const rows = healthKept && Date.now() - healthKept.at < HEALTH_KEEP_MS ? healthKept.report.rows : await rowsReadyBy(ctx, sound.filter((m) => SIGN_IN_PILLARS.has(m.id)), period.signal)
      if (mounted.several) {
        const sectors = plainJobsOf(scopeFactsOf(deps.registry), row).map((job) => job.sector ?? null)
        return [...new Set(sectors.flatMap((sector) => signInAsk(rows, sector) ?? []))].join('\n') || null
      }
      return signInAsk(rows, mounted.scope.workspaceId ? mounted.scope.sector : 'all')
    },
    noticeFor(session, ranBefore) {
      const mounted = tools.of(session)
      if (!mounted) return null
      try {
        return toolNotice(ctx.db, session.id, mounted.tools, ranBefore)
      } catch (err) {
        ctx.log(`work: the tool notice was not made: ${(err as Error).message}`)
        return null
      }
    },
    tokenFor,
    checkToken(sessionId, token) {
      const want = Buffer.from(tokenFor(sessionId))
      const got = Buffer.from(token)
      return want.length === got.length && timingSafeEqual(want, got)
    }
  }
  /** One call, for the one job the thread carries now (`inJob`). */
  const callOne = async (session: Pick<SessionMeta, 'id' | 'scope'>, asked: string, args: unknown, signal: AbortSignal): Promise<WorkToolResult> => {
    const name = Object.keys(WORK_BROWSER_NAMES).find((own) => WORK_BROWSER_NAMES[own] === asked) ?? asked
    const mounted = tools.of(session)
    const tool = mounted?.tools.find((t) => t.name === name)
    if (!mounted || !tool) {
      // A revoked link can leave a running bridge with a token but no tools.
      if (session.scope !== 'work' && !mounted) throw new Error(`unknown tool: ${name}`)
      const words = !settings.enabled() ? WORK_OFF_WORDS : unknownToolWords(name, mounted?.tools.map((t) => t.name) ?? [])
      return { content: [{ type: 'text', text: words }], isError: true }
    }
    // A pillar may narrow one thread (a mail chat): asked before the arguments are read, whichever harness called.
    const refusal = refusalFor(session.id, name)
    if (refusal) return { content: [{ type: 'text', text: refusal }], isError: true }
    const parsed = tool.input.safeParse(args ?? {})
    if (!parsed.success) return { content: [{ type: 'text', text: zoneWords(Date.now())(inputProblemWords(name, tool.input, args ?? {}, parsed.error.issues)) }], isError: true }
    // The caller's signal (the harness's cancel, the bridge's socket) or Work turning off, whichever comes first.
    // What the call did to its thing, as the tool says it once true (work/working.ts): kept for a Work subagent alone.
    // A report never fails the call it is about.
    // The files the call wrote: a job's working copy among them is sent home before the thread is answered.
    const wrote = new Set<string>()
    const touch: ToolCtx['touch'] = (thing, where) => {
      if (thing.effect === 'write' && thing.source.at === 'file') wrote.add(thing.source.path)
      try {
        ctx.working.touch(session.id, thing, where)
      } catch (err) {
        ctx.log(`working: ${name} did not report: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    const toolCtx: ToolCtx = { ...ctx, scope: mounted.scope, sessionId: session.id, signal: AbortSignal.any([signal, period.signal]), touch }
    // A guest link's address never reaches a thread, whatever a tool read (a sent mail, a pasted note): its chip does.
    // What the call waits for shows on the thread's row while it runs (waiting.ts); the registry holds the line.
    const row = { hold: (line: string | null) => deps.registry.setToolHold?.(session.id, line, 'work') }
    const since = Date.now()
    try {
      return maskDeep(await inToolCall({ key: session.id, row, long: () => longLine(name, timeIn(hisZone(ctx), since)) }, async () => homeToo(ctx, await tool.run(parsed.data, toolCtx), wrote)))
    } catch (err) {
      throw err instanceof Error ? Object.assign(err, { message: maskGuestAddresses(err.message) }) : new Error(maskGuestAddresses(String(err)))
    }
  }
  const knownWorkspace = (id: string): WorkspaceMeta => {
    const workspace = deps.registry.listWorkspaces().find((w) => w.id === id)
    if (!workspace) throw new Error(`unknown workspace: ${id}`)
    return workspace
  }
  /** A bridge call's thread: its token must be its own. */
  const bridgeSession = (params: { sessionId?: unknown; token?: unknown } | undefined): SessionMeta => {
    if (typeof params?.sessionId !== 'string' || typeof params.token !== 'string' || !tools.checkToken(params.sessionId, params.token))
      throw new Error("forbidden: not this thread's Work token")
    const session = deps.registry.get(params.sessionId)
    if (!session) throw new Error(`unknown thread: ${params.sessionId}`)
    return session
  }
  /** Seats in flight, by pane and ref: two windows asking at once wait on one. */
  const seating = new Map<string, Promise<CanvasItem>>()
  /**
   * A tab for a thing a subagent's record names (work.watch.seat): reach first, then the item it already has, else one
   * opened through the files pillar's checked door (a file: its kind, a copy of another computer's, no recent) or, for a
   * source that names no path (a LifeOS row, a Google file, a draft), the canvas's own open, which reuses a closed item.
   */
  const seatThing = async (sessionId: string, ref: string, by: Caller, fresh: boolean): Promise<WatchSeatAnswer> => {
    const thing = ctx.working.thing(sessionId, ref)
    if (!thing) throw new Error('This subagent keeps no such thing.')
    // A file of another computer, or in this host's Windows VM, opens as a copy here. Its path is checked by the host
    // that holds it, as Files reads it; a path on this host is checked here, before anything is copied or opened.
    const path = pathCheckedHere(thing.source, ctx.host)
    const elsewhere = thing.source.at === 'file' && path === null
    if (path && !ctx.reaches(by, path)) throw new Error("refused: names a file this key's roots do not reach")
    const copyHost = elsewhere && thing.source.at === 'file' ? thing.source.host : null
    const answer = (item: CanvasItem): WatchSeatAnswer => ({
      item: fencedItem(item, (p) => ctx.reaches(by, p)),
      ...(copyHost ? { copy: { host: copyHost, at: ctx.working.thing(sessionId, ref)?.seatAt ?? item.createdAt } } : {})
    })
    const pane = ctx.canvas.paneOf(sessionId)
    // `fresh`: his Retry on a copy, which reads the file again from its computer; anything else answers the tab it has.
    const have = fresh && copyHost ? undefined : ctx.working.working(sessionId)?.things.find((t) => t.ref === ref)?.item
    const seated = have ? ctx.canvas.get(have) : null
    if (seated) return answer(seated)
    // The copy already made, by this subagent or a sibling, its tab closed or never shown to this one: opened again as it
    // was, with its date, and never read again from its computer (which may be away) until his Retry.
    const saved = copyHost && !fresh ? ctx.working.savedSeat(pane, ref) : null
    const kept = saved ? ctx.canvas.get(saved.item) : null
    if (saved && kept) {
      const open = kept.state === 'open' ? kept : ctx.canvas.open(pane, kept.kind, kept.source, kept.title)
      if (ctx.working.thing(sessionId, ref)?.seat !== open.id) ctx.working.seated(sessionId, ref, open.id, saved.at ?? open.createdAt)
      return answer(open)
    }
    // One seat a source at a time, shared by whoever asks meanwhile: made under Work's own signal with the first asker's
    // reach (a path on this host was checked above for every asker; a far file's holder checks the first), then fenced
    // and dated for each caller.
    const key = `${pane}\0${refOf(thing.kind, thing.source, thing.item)}`
    let run = seating.get(key)
    if (!run) {
      run = (async () => {
        const workspaceId = ctx.scopeOf(pane)?.workspaceId ?? null
        if (thing.source.at === 'file' && workspaceId) {
          const files = byId.get('files')
          const asked = files?.handle ? await files.handle({ id: 'seat', method: 'work.files.toThread', params: { workspaceId, sessionId: pane, ref: thing.source, ...(thing.title ? { name: thing.title } : {}), recent: false } } as ClientRequest, ctx, by, period.signal) : NOT_HANDLED
          if (!asked.handled) throw new Error('Files is not running on this host.')
          return (asked.result as { item: CanvasItem }).item
        }
        return ctx.canvas.open(pane, thing.kind, thing.source, thingTitle(thing))
      })()
      seating.set(key, run)
      void run.finally(() => seating.delete(key)).catch(() => {})
    }
    const made = await run
    // His Retry wrote the copy's bytes again under the same item: a new rev, so an open reader reads them again.
    if (fresh && copyHost) ctx.canvas.bump?.(made.id)
    const item = ctx.canvas.get(made.id) ?? made
    // The copy's own source is its path here: the record keeps which item it is, for every subagent that names the source.
    if (copyHost) for (const by of ctx.working.namedBy(pane, ref)) ctx.working.seated(by.sessionId, by.ref, item.id, Date.now())
    return answer(item)
  }
  /** The bridge's running tool calls, by thread and the bridge's own request id, so a cancel reaches the tool's signal. */
  const running = new Map<string, AbortController>()
  const callKey = (sessionId: string, call: string | number): string => `${sessionId}\0${typeof call}:${call}`
  // ── connections (work/health.ts) ────────────────────────────────────
  /**
   * This host's checks, run once however many ask together and kept `HEALTH_KEEP_MS`: a Connections page of two
   * windows, a toast's look and a thread's tool asked within seconds ran every pillar's check each (9.7 s once, the
   * live log). `fresh` (his own Check again) runs them anew. The shared run ends with Work, not with one asker's
   * socket; each asker still stops waiting on its own signal.
   */
  const checkHere = (signal: AbortSignal, fresh = false): Promise<HealthReport> => {
    if (!fresh && healthKept && Date.now() - healthKept.at < HEALTH_KEEP_MS) return Promise.resolve(healthKept.report)
    const run = (healthRun ??= checkHost(ctx, sound, broken, period.signal)
      .then((report) => {
        healthKept = { at: Date.now(), report }
        return report
      })
      .finally(() => (healthRun = null)))
    if (signal.aborted) return Promise.reject(new Error('cancelled'))
    return new Promise<HealthReport>((resolve, reject) => {
      const stop = (): void => reject(new Error('cancelled'))
      signal.addEventListener('abort', stop, { once: true })
      run.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
    })
  }
  /** This host's rows, then every linked host's over the host link: one that is not connected is offline, never broken. */
  const checkEverywhere = async (signal: AbortSignal): Promise<HostHealth[]> => {
    const far = (deps.peers?.all() ?? []).map(async (link): Promise<HostHealth> => {
      if (!link.connected) return { name: link.env.name, offline: true }
      try {
        // The thread's cancel stops the wait; the far host's own checks end on their own deadline.
        const cancelled = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))
        return { name: link.env.name, report: await Promise.race([link.request<HealthReport>('work.health', {}, { timeoutMs: 20_000 }), cancelled]) }
      } catch (err) {
        if (signal.aborted) throw err
        return link.connected ? { name: link.env.name, error: err instanceof Error ? err.message : String(err) } : { name: link.env.name, offline: true }
      }
    })
    return [{ name: 'This host', report: await checkHere(signal) }, ...(await Promise.all(far))]
  }
  const healthTool = connectionsTool(checkEverywhere)

  // Every thread, not only new ones (docs/agents/workspace-links.md "One kind of thread"): the threads here from before
  // the kind take their job's stamp now, with the links and the rows wired. A fault here never stops Work.
  try {
    const stamped = deps.registry.backfillOneKind?.() ?? 0
    if (stamped) ctx.log(`work: one kind of thread: ${stamped} thread${stamped === 1 ? '' : 's'} from before took the stamp`)
  } catch (err) {
    ctx.log(`work: one kind of thread: the backfill failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  // And the plain threads of a repo he linked to a job are recorded with that job ("A plain thread carries its job"):
  // now, and again a moment after a link changes here, so a repo he links reaches the threads it already holds
  // without a restart. A fault never stops Work or a link.
  const recordPlain = (): void => {
    try {
      const started = Date.now()
      const plain = deps.registry.backfillPlainJobs?.() ?? 0
      if (plain) ctx.log(`work: a plain thread carries its job: ${plain} thread${plain === 1 ? '' : 's'} recorded in ${Date.now() - started} ms`)
    } catch (err) {
      ctx.log(`work: a plain thread carries its job: the backfill failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  recordPlain()
  let plainSoon: ReturnType<typeof setTimeout> | null = null
  settings.onChange(() => shelfChanged())
  const offPlain = onLinksChange(() => {
    shelfChanged()
    if (plainSoon) clearTimeout(plainSoon)
    plainSoon = setTimeout(() => {
      plainSoon = null
      recordPlain()
      // and a live harness of a plain repo thread takes its new tool list and rule at its next turn start
      deps.registry.plainRearm?.()
    }, PLAIN_AFTER_LINK_MS)
    plainSoon.unref?.()
  })

  return {
    ctx,
    settings,
    ...admission,
    holdsJob: (from, sector) => homes.holdsForBox(from, sector),
    async createWorkspace(params, by) {
      const made = await admission.createWorkspace(params, by)
      tell('did not set up a new workspace', (m) => m.workspaceCreated?.(made.id, ctx))
      return made
    },
    async handle(req, principal, socket) {
      switch (req.method) {
        case 'work.home.list':
          return handled(await homes.list(principal))
        case 'work.home.release':
          return handled(await homes.release(req.params, principal, socket?.peer))
        case 'work.home.claim':
          return handled(homes.receive(req.params, principal, socket?.peer))
        case 'work.get':
          return handled(settings.get())
        case 'work.set':
          return handled(settings.set({ enabled: req.params.enabled }) satisfies WorkSettings)
        case 'work.workspace.get':
          return handled(settings.workspace(knownWorkspace(req.params.workspaceId).id))
        case 'work.desktops':
          // This host by its label, a saved host by the name he saved it under, a lender by its hostname's first label.
          return handled(knownDesktops(deps).map((desktop) => ({ ...desktop, name: desktop.id === deps.environmentId ? hostLabel() : deps.peers?.get(desktop.id) ? desktop.name : shortHostName(desktop.name) })) satisfies WorkDesktop[])
        case 'work.workspace.set': {
          if (!settings.enabled()) throw new Error('Work is off on this host')
          const { workspaceId, patch } = req.params
          if (knownWorkspace(workspaceId).kind !== 'work') throw new Error('refused: only a job has Work settings')
          // One kind of thread, and who reads the job's threads, are his alone (oneKind.ts): no thread, script, peer or bare socket sets them.
          if (patch.oneKind !== undefined || patch.keepThreads !== undefined) {
            // A peer socket that has not registered yet is a peer all the same (`peer: null`).
            mustPressOneKind({ ...callerOf(principal), ...(socket?.peer !== undefined ? { peer: socket.peer ?? 'unregistered' } : {}) })
            // A withheld job is never turned on; whatever is stored there is never read.
            if (patch.oneKind && ONE_KIND_WITHHELD.includes(knownWorkspace(workspaceId).sector ?? '')) throw new Error(ONE_KIND_WITHHELD_WORDS)
          }
          // null clears a model back to the Work default; absent keeps what is set.
          const { model, reasoning, oneKind, keepThreads, ...rest } = patch
          settings.setWorkspace(workspaceId, {
            ...rest,
            ...(model !== undefined ? { model: model ?? undefined } : {}),
            ...(reasoning !== undefined ? { reasoning: reasoning ?? undefined } : {})
          })
          // Past his press above: the one road that sets either.
          if (oneKind !== undefined) {
            const before = oneKindOn(settings.workspace(workspaceId))
            settings.setOneKind(workspaceId, oneKind)
            if (before !== oneKind) {
              deps.registry.kindChanged?.(workspaceId)
              shelfChanged()
            }
          }
          if (keepThreads !== undefined) settings.setKeepThreads(workspaceId, keepThreads)
          return handled(settings.workspace(workspaceId))
        }
        case 'work.project.open': {
          if (!settings.enabled()) throw new Error('Work is off on this host')
          const { workspaceId, lifeosProjectId, forSettings } = req.params
          return handled(await openMirror(ctx, deps.registry, knownWorkspace(workspaceId), lifeosProjectId, forSettings ? { forSettings: true } : {}))
        }
        case 'work.reveal':
          return handled(await reveal({
            platform: process.platform,
            registry: deps.registry,
            ctx,
            window: deps.revealWindow,
            held: async (ref) => await outboxHostOf(ctx)?.outbox.get(ref) ?? null,
            files: async (by, workspaceId, signal) => {
              const answer = await byId.get('files')?.handle?.({ id: req.id, method: 'work.files.tabs', params: { workspaceId } }, ctx, by, signal)
              return answer?.handled ? answer.result as FilesTabs : null
            }
          }, req.params, principal, socket?.signal))
        case 'work.health': {
          if (!settings.enabled()) throw new Error('Work is off on this host')
          const signal = socket?.signal ? AbortSignal.any([socket.signal, period.signal]) : period.signal
          return handled(await checkHere(signal, req.params?.fresh === true))
        }
        case 'work.lapses':
          if (!settings.enabled()) throw new Error('Work is off on this host')
          return handled(lapsesOf(ctx, sound))
        case 'work.use.opened': {
          if (!settings.enabled()) throw new Error('Work is off on this host')
          const { workspaceId, kind, what } = req.params
          if (workspaceId) knownWorkspace(workspaceId)
          recordScreenUse(deps.db, { workspaceId: workspaceId ?? null, kind, what, device: deviceOf(principal), at: Date.now() })
          return handled(null)
        }
        case 'work.use.counts':
          return handled(screenUseCounts(deps.db, req.params?.since))
        case 'work.projects.overview':
          if (!settings.enabled()) throw new Error('Work is off on this host')
          return handled(await projectsOverview(ctx, deps.registry, req.params?.workspaceIds))
        case 'work.projects.files': {
          if (!settings.enabled()) throw new Error('Work is off on this host')
          const records = threadRecordsOf(ctx)
          if (!records) throw new Error("work: this host keeps no thread records")
          return handled({ files: mirrorFiles(deps.registry, (roots) => records.projectFiles(roots), req.params.mirrorId) })
        }
        case 'work.threads.record': {
          if (!settings.enabled()) throw new Error('Work is off on this host')
          const records = threadRecordsOf(ctx)
          if (!records) throw new Error("work: this host keeps no thread records")
          return handled(await records.record(req.params.sessionId, { fresh: req.params.fresh === true }))
        }
        case 'work.watch': {
          if (!settings.enabled()) throw new Error('Work is off on this host')
          const session = deps.registry.get(req.params.sessionId)
          if (!session || !carriesAnyJob(scopeFactsOf(deps.registry), session)) throw new Error(`this thread carries no job: ${req.params.sessionId}`)
          const hub = watchHubOf(ctx)
          if (!hub || !socket?.send) throw new Error('work.watch is asked over a socket')
          const pane = ctx.canvas.paneOf(session.id)
          // Keyed by the socket's own send, the same function for the life of its connection.
          const names = hub.set({ send: socket.send, ...(socket.signal ? { signal: socket.signal } : {}) }, callerOf(principal), pane, req.params.on)
          return handled({ pane, names } satisfies WatchAnswer)
        }
        case 'work.watch.seat': {
          if (!settings.enabled()) throw new Error('Work is off on this host')
          const session = deps.registry.get(req.params.sessionId)
          if (!session || !carriesAnyJob(scopeFactsOf(deps.registry), session)) throw new Error(`this thread carries no job: ${req.params.sessionId}`)
          return handled(await seatThing(session.id, req.params.ref, callerOf(principal), req.params.fresh === true))
        }
        case 'app.workTools':
          return handled({ tools: tools.listing(bridgeSession(req.params)) })
        case 'app.workCall': {
          const session = bridgeSession(req.params)
          // Aborted by the harness's cancel (app.workCancel) or when the bridge's socket goes.
          const abort = new AbortController()
          const onSocket = (): void => abort.abort()
          socket?.signal?.addEventListener('abort', onSocket, { once: true })
          if (socket?.signal?.aborted) abort.abort()
          const key = callKey(session.id, req.params.call)
          running.set(key, abort)
          try {
            // Its words say everything its data does: the bridge gives the harness the words alone (@shared/toolAnswer).
            return handled(inWords(await tools.call(session, req.params.tool, req.params.args, abort.signal)))
          } finally {
            if (running.get(key) === abort) running.delete(key)
            socket?.signal?.removeEventListener('abort', onSocket)
          }
        }
        case 'app.workCancel':
          running.get(callKey(bridgeSession(req.params).id, req.params.call))?.abort()
          return handled(null)
      }
      const pillar = pillarOfMethod(req.method)
      if (!pillar) return NOT_HANDLED
      if (!settings.enabled()) throw new Error('Work is off on this host')
      const fault = broken.get(pillar)
      if (fault) throw new Error(fault)
      // A pillar's bridge method is a thread's own call: the model's, and only with that thread's token.
      const by: Caller = req.method.startsWith('app.')
        ? { kind: 'model', caps: [], sessionId: bridgeSession((req as { params?: { sessionId?: unknown; token?: unknown } }).params).id }
        : { ...callerOf(principal), ...(socket?.send ? { reply: { send: socket.send, ...(socket.signal ? { signal: socket.signal } : {}) } } : {}) }
      const module = byId.get(pillar)
      // The handler's signal: the caller's socket going, or Work turning off, whichever comes first.
      const signal = socket?.signal ? AbortSignal.any([socket.signal, period.signal]) : period.signal
      const answer = module?.handle ? await module.handle(req, ctx, by, signal) : NOT_HANDLED
      // A method its contract declares and no module answers never hangs and never passes: it says which milestone builds it.
      if (!answer.handled) throw new NotBuilt(req.method, PILLAR_MILESTONE[pillar])
      return answer
    },
    pushes: {
      onPush(send, principal = { kind: 'local' }) {
        sinks.set(send, principal)
        return () => void sinks.delete(send)
      }
    },
    tools,
    close() {
      offPlain()
      if (plainSoon) clearTimeout(plainSoon)
      offSwitch()
      offRemoved?.()
      offWorkspace?.()
      for (const abort of running.values()) abort.abort()
      running.clear()
      stopModules()
      sinks.clear()
    }
  }
}
