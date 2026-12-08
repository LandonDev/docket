import { existsSync, readdirSync, statSync } from 'node:fs'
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
  ThreadInterruptArgsSchema,
  ThreadListArgsSchema,
  ThreadPauseArgsSchema,
  ThreadSendArgsSchema,
  ThreadSpawnArgsSchema,
  ThreadStartArgsSchema,
  ThreadWaitArgsSchema,
  isCrossHostPeerMethod,
  type CrossHostCallParams,
  type CrossHostCaller,
  type CrossHostLanded,
  type CrossHostLanding,
  type CrossHostStatus,
  type CrossHostLandingResult,
  type CrossHostPeerMethod,
  type CrossHostThreadState,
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
import type { WorkspaceMeta } from '@shared/domain'
import { sessionScopeOf, workspaceKindOf } from '@shared/work/ids'
import type { EventRow, SessionMeta, SessionStatus, UserTextBy } from '@shared/events'
import { threadFact } from '../batchTimeline'
import type { EnsureLinkedArgs, ProjectLinkFacts } from '@shared/projectLinks'
import type { EnsureLinkedResult } from '@shared/wireSchemas'
import {
  latestTurnRows,
  pendingOf,
  todoProgress,
  toolLinesOf,
  turnText,
  waitForSettled,
  worktreeFor
} from '../orchestration'
import { attachmentDirsOf } from '../attachmentDir'
import { NO_MERGE_PREFIX } from '../landsNothing'
import { pushBranch as pushBranchToOrigin } from '../mergeBranch'
import { remapper, stripSlash, type HistoryMapping } from '../pathMap'
import type { SessionRegistry } from '../sessions'
import type { HostTransport } from './hostLinks'
import { servePeerCall, type LinkRequest } from './peerCalls'
import { checkLinked, linkedWorkspaceName, scopeFactsOf, sideOf, WORK_OFF, workEnabled } from '../work/scope'
import { notItsProjectWords, notLinkedWords, unaskedWords } from '../work/links/rule'
import { completedTurn } from '../masterNews'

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

export const OWNER_PREFIX = 'crossHost.owner.'
export const STARTED_PREFIX = 'crossHost.started.'
/** Between a settle and the report, so a thread that goes straight into its next queued turn is not announced twice. */
const SETTLE_DEBOUNCE_MS = 300
/** How many lines a host holds for an owner it cannot reach. */
const UNSAID_MAX = 200
/** How long after a line could not be told it is tried again. */
const UNSAID_RETRY_MS = 30_000

export interface CrossHostThreadsDeps {
  /** This Mac's own environment id. */
  environmentId: string
  store: {
    getSetting(key: string): string | null
    setSetting(key: string, value: string | null): void
  }
  registry: Pick<
    SessionRegistry,
    | 'create'
    | 'startWith'
    | 'send'
    | 'get'
    | 'eventsAfter'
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
    | 'lastTurnStopped'
    | 'turnStartedBy'
  > &
    Partial<Pick<SessionRegistry, 'pauseRun' | 'resumePausedRun' | 'setArchived' | 'setBatchMembership' | 'titleFromTask' | 'stopSubtree' | 'listWorkspaces' | 'delete' | 'resumesItself' | 'onResumeEnded' | 'masterRules' | 'batchChildren' | 'setLinkPull'>>
  /** The saved hosts (remote.environments), by id and name. */
  environments: () => { id: string; name: string }[]
  /** How to send on the link to a host, while it is up: the reply path of a `peer.call` served here. */
  link: (envId: string) => LinkRequest | null
  /** How a report reaches the owner of a thread here, whichever way its socket runs (remote/hostLinks.ts); absent: the link alone. */
  links?: HostTransport
  /** This Mac's path map: its own paths → the box's (remote/harnessSync.ts pathMap). */
  pathMap: () => HistoryMapping
  /** Where this Mac's checkouts live (workRoot.ts). */
  workRoot: () => string
  exists?: (path: string) => boolean
  worktree?: typeof worktreeFor
  log?: (line: string) => void
  /**
   * The Mac bridge's thread cap (macBridge.ts admitThread, `macBridge.maxThreads.<envId>`):
   * asked before every start and spawn with the host's id; a refusal is the
   * tool's error, nothing is queued.
   */
  admit?: (envId: string) => { ok: boolean; reason?: string }
  /** The directories a thread's attachments may sit in (attachmentDir.ts); tests pass their own. */
  attachmentDirs?: (meta: SessionMeta) => string[]
  /** Push a branch to origin before it is held for the owner's end (mergeBranch.ts). */
  pushBranch?: (cwd: string, branch: string, head?: string) => Promise<void>
  /**
   * Find or create this host's copy of the caller's project (projectLinks.ts
   * `ensureLinked`): a start that carries the caller's project facts lands in
   * that copy. Absent, or no copy: the path logic decides as before.
   */
  ensureLinked?: (args: EnsureLinkedArgs) => Promise<EnsureLinkedResult>
  /** A thread's digest and project name for thread.read (mirror.ts cappedThreadDigest); absent: thread.read is refused. */
  digest?: (meta: SessionMeta) => { digest: string; projectName: string | null }
  /** Where a thread's landing stands while merge_branch still runs for it, else null (mergeReview.ts `landing`): read only. */
  landing?: (sessionId: string) => string | null
}

/** The last landing of a thread here that another host's batch counts (`keepLanded`), per thread. */
const LANDED_PREFIX = 'crossHost.landed.'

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
  exists: (path: string) => boolean
): { path: string; exists: boolean } | null {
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

const pendingShape = (rows: EventRow[]): ThreadPending | null => {
  const p = pendingOf(rows)
  if (!p) return null
  return p.kind === 'question'
    ? { kind: 'question', requestId: p.requestId, questions: p.questions }
    : { kind: 'approval', requestId: p.requestId, toolName: p.toolName, ...(p.title ? { title: p.title } : {}) }
}

/** A Work tool's call from another host, as Work's own handler takes it (work/peer.ts). */
export type WorkCallHandler = (from: string, call: Extract<ThreadWork, { kind: 'call' }>) => Promise<unknown>
/** A workspace links ask from another host (`from`, the authenticated peer). */
export type LinkAskHandler = (from: string, ask: Extract<ThreadWork, { kind: 'link' }>) => Promise<unknown>

/** A row another host's thread wrote here: that thread, on that host (events.ts UserTextBySchema). */
const farBy = (caller: CrossHostCaller): UserTextBy => ({ kind: 'thread', sessionId: caller.sessionId, environmentId: caller.environmentId })

export class CrossHostThreads {
  private workCalls: WorkCallHandler | null = null
  /** Workspace links' asks from another host (work/links/index.ts `serveLinkAsk`): answered by the link, not the bridge policy. */
  private linkAsks: LinkAskHandler | null = null
  serveLinks(handler: LinkAskHandler | null): void {
    this.linkAsks = handler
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
    // A thread this host stopped resuming by itself: its owner hears the settle that was held back.
    this.offResumeEnded = deps.registry.onResumeEnded?.((sessionId) => {
      const owner = this.ownerOf(sessionId)
      const latest = this.deps.registry.get(sessionId)
      if (owner && latest && !unsettled(latest.status)) void this.reportSettle(owner, latest)
    })
  }

  close(): void {
    this.offMeta()
    this.offEvent()
    this.offResumeEnded?.()
    for (const t of this.settleTimers.values()) clearTimeout(t)
    this.settleTimers.clear()
    for (const t of this.sayAgain.values()) clearTimeout(t)
    this.sayAgain.clear()
  }

  /** The host that started a thread here, while it exists. */
  ownerOf(sessionId: string): string | null {
    return this.deps.store.getSetting(`${OWNER_PREFIX}${sessionId}`)
  }

  /** Threads a host started here that are live now: what the Mac bridge's thread cap counts. */
  liveThreadsOf(envId: string): number {
    return this.deps.registry
      .list()
      .filter((m) => LIVE_STATUSES.has(m.status) && this.ownerOf(m.id) === envId).length
  }

  /** Threads a host may have live here at once when this host has no Mac bridge cap: `crossHost.maxThreads.<envId>`, default 4. */
  maxThreadsOf(envId: string): number {
    const raw = this.deps.store.getSetting(`${CROSS_HOST_MAX_THREADS_PREFIX}${envId}`)
    const n = raw === null ? NaN : Number(raw)
    if (!Number.isInteger(n) || n < 0) return CROSS_HOST_DEFAULT_MAX_THREADS
    return Math.min(n, CROSS_HOST_MAX_THREADS_CAP)
  }

  /** The thread cap, before a start or spawn: the Mac bridge's when given, else this host's own. */
  admitThread(envId: string): { ok: boolean; reason?: string } {
    if (this.deps.admit) return this.deps.admit(envId)
    const max = this.maxThreadsOf(envId)
    const live = this.liveThreadsOf(envId)
    if (live < max) return { ok: true }
    const name = this.deps.environments().find((e) => e.id === envId)?.name ?? envId
    return { ok: false, reason: `this host runs ${live} of at most ${max} threads for ${name} already (crossHost.maxThreads.${envId}); wait for one to finish and retry, never start the work on your own host instead` }
  }

  private admitted(caller: CrossHostCaller): void {
    const verdict = this.admitThread(caller.environmentId)
    if (!verdict.ok) throw new Error(verdict.reason ?? 'this host takes no more threads from that host right now')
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

  /** A push from a host: a thread.* peer.call is served and answered on the same link. */
  onPeerPush(envId: string, push: ServerPush): boolean {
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

  async handle(
    method: CrossHostPeerMethod,
    params: CrossHostCallParams,
    ctx: { from: string; deadlineAt: number }
  ): Promise<unknown> {
    const env = this.deps.environments().find((e) => e.id === ctx.from)
    if (!env) throw new Error('this Mac does not know that host')
    const caller = CrossHostCallerSchema.parse(params?.caller)
    if (caller.environmentId !== ctx.from) throw new Error('the call names another host as its caller')
    const line = (what: string): void => this.log(`${env.name} (${env.id}) thread=${caller.sessionId} ${method} → ${what}`)
    const args = params.args as Record<string, unknown>
    switch (method) {
      case 'thread.start': {
        const start = ThreadStartArgsSchema.parse(args)
        // Work's asks that start nothing (contract-crosshost.ts).
        if (start.work?.kind === 'probe') {
          const answer = this.workProbe(start.work, start.workRoot)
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
          const answer: WorkCallResult = { work: { result: await this.workCalls(ctx.from, start.work) } }
          line(`work call ${start.work.module}.${start.work.verb}`)
          return answer
        }
        // The master's standing rules come with its thread (masterRules.ts): kept here, so the first message carries them and so does everything the thread starts.
        if (start.masterId && start.rules) this.deps.registry.masterRules?.setMirror(start.masterId, start.rules)
        const result =
          start.link?.kind === 'code' ? await this.startLinkedCode(caller, start, start.link) : start.work ? await this.startWork(caller, start, start.work) : await this.start(caller, start)
        line(`started ${result.sessionId} in ${result.cwd}${result.cwdNote ? ' (work root)' : ''}${result.scope === 'work' ? ' as a Work thread' : ''}`)
        return result
      }
      case 'thread.spawn': {
        const spawn = ThreadSpawnArgsSchema.parse(args)
        const result = spawn.work ? await this.spawnWork(caller, spawn, spawn.work) : await this.spawn(caller, spawn)
        line(`spawned ${result.sessionId} in ${result.cwd}${result.cwdNote ? ' (work root)' : ''}${result.scope === 'work' ? ' as a Work thread' : ''}`)
        return result
      }
      case 'thread.send': {
        const a = ThreadSendArgsSchema.parse(args)
        this.own(caller, a.sessionId)
        await this.deps.registry.send(a.sessionId, a.message, { by: farBy(caller) })
        line(`sent to ${a.sessionId}`)
        return { ok: true }
      }
      case 'thread.list': {
        const a = ThreadListArgsSchema.parse(args)
        const ids = a.sessionIds ?? this.startedBy(caller)
        return ids
          .filter((id) => this.ownerOf(id) === caller.environmentId)
          .map((id) => this.deps.registry.get(id))
          .filter((m): m is SessionMeta => !!m)
          .map((m) => this.stateOf(m))
      }
      case 'thread.events': {
        const a = ThreadEventsArgsSchema.parse(args)
        const meta = this.own(caller, a.sessionId)
        const rows = this.deps.registry.eventsRange(a.sessionId, a.afterSeq ?? 0, a.limit ?? 200)
        const dirs = (this.deps.attachmentDirs ?? ((m: SessionMeta) => attachmentDirsOf(m)))(meta)
        const result: ThreadEventsResult = {
          sessionId: a.sessionId,
          rows: rows.map((r) => ({ seq: r.seq, ts: r.ts, event: trimEvent(r.event as unknown as Record<string, unknown>) })),
          lastSeq: Math.max(a.afterSeq ?? 0, this.deps.registry.lastEvents(a.sessionId, 1)[0]?.seq ?? 0),
          status: meta.status,
          attachments: listAttachments(dirs)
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
        const result: ThreadReadResult = { sessionId: meta.id, title: meta.title, projectName, digest }
        return result
      }
      case 'thread.rules': {
        // A master on the caller's host changed its standing rules. Taken only from the host
        // that owns a thread of that batch here: no other host speaks for the master.
        const a = ThreadRulesArgsSchema.parse(args)
        const threads = (this.deps.registry.batchChildren?.(a.masterId) ?? []).filter((t) => this.ownerOf(t.id) === caller.environmentId)
        if (threads.length && this.deps.registry.masterRules) this.deps.registry.masterRules.setMirror(a.masterId, a.rules)
        line(`rules of ${a.masterId} for ${threads.length} thread${threads.length === 1 ? '' : 's'}`)
        return { ok: true, threads: threads.length }
      }
      case 'thread.check': {
        const a = ThreadCheckArgsSchema.parse(args)
        return this.check(this.own(caller, a.sessionId))
      }
      case 'thread.wait': {
        const a = ThreadWaitArgsSchema.parse(args)
        this.own(caller, a.sessionId)
        const budget = Math.max(0, Math.min(a.deadlineMs, ctx.deadlineAt - Date.now() - 2_000))
        return this.wait(a.sessionId, budget)
      }
      case 'thread.interrupt': {
        const a = ThreadInterruptArgsSchema.parse(args)
        const meta = this.own(caller, a.sessionId)
        // A queued thread leaves the queue unstarted; any other stops with
        // its own subagents, which would otherwise report back and wake it.
        const outcome = meta.status === 'queued' ? 'dequeued' : 'stopped'
        if (this.deps.registry.stopSubtree) await this.deps.registry.stopSubtree(a.sessionId)
        else await this.deps.registry.interrupt(a.sessionId)
        line(`${outcome} ${a.sessionId}`)
        return { ok: true, outcome }
      }
      case 'thread.answer': {
        const a = ThreadAnswerArgsSchema.parse(args)
        this.own(caller, a.sessionId)
        const pending = pendingOf(this.deps.registry.eventsAfter(a.sessionId, 0))
        if (!pending || pending.requestId !== a.requestId)
          throw new Error(`${a.requestId} is not this thread's pending request${pending ? ` (current: ${pending.requestId})` : ' (nothing pending)'}`)
        if (pending.kind === 'approval') {
          if (a.allow === undefined) throw new Error('this thread is waiting on a permission approval: pass allow')
          // A parent model's answer_agent: it may never allow its child's add-on.
          assertMayAnswer(pending.toolName, a.allow, { kind: 'model' })
          await this.deps.registry.approve(a.sessionId, a.requestId, a.allow)
          line(`${a.allow ? 'allowed' : 'denied'} ${a.requestId} on ${a.sessionId}`)
          return { ok: true, kind: 'approval' }
        }
        if (!a.answers) throw new Error('this thread is waiting on a question: pass answers')
        await this.deps.registry.answer(a.sessionId, a.requestId, a.answers)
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
        const meta = this.own(caller, a.sessionId)
        if (!this.deps.registry.setArchived) throw new Error('this host cannot archive threads over the link')
        // The end's archive: one that started again since its owner read it (his message here) is his, and stays live.
        if (a.atRest && ((meta.status !== 'idle' && meta.status !== 'done') || this.deps.landing?.(meta.id)))
          throw new Error(`it is at work again on its host (${this.deps.landing?.(meta.id) ? 'landing' : meta.status}), so it was not archived`)
        // setArchived stops a live thread's tree first, as the fleet's archive does.
        await this.deps.registry.setArchived(meta.id, true)
        line(`archived ${a.sessionId}`)
        return { ok: true }
      }
      case 'thread.adopt': {
        const a = ThreadAdoptArgsSchema.parse(args)
        const meta = this.deps.registry.get(a.sessionId)
        const owner = this.ownerOf(a.sessionId)
        const why = !meta
          ? 'unknown thread'
          : meta.parentId
            ? 'it is a subagent'
            : meta.isMaster
              ? 'it is a master thread'
              : meta.archived
                ? 'it is archived'
                : sessionScopeOf(meta) === 'work'
                  ? 'it is a Work thread, and a batch on another host takes none'
                : meta.masterId && meta.masterId !== a.masterId
                  ? `it is in the batch of ${meta.masterId}`
                  : owner && owner !== caller.environmentId
                    ? `it belongs to a thread on ${this.deps.environments().find((e) => e.id === owner)?.name ?? owner}`
                    : null
        if (why) throw new Error(why)
        if (!this.deps.registry.setBatchMembership) throw new Error('this host cannot adopt threads over the link')
        if (a.rules) this.deps.registry.masterRules?.setMirror(a.masterId, a.rules)
        if (meta!.masterId !== a.masterId) this.deps.registry.setBatchMembership(a.sessionId, a.masterId)
        this.remember(caller, a.sessionId)
        this.lastStatus.set(a.sessionId, meta!.status)
        line(`adopted ${a.sessionId} into the batch of ${a.masterId}`)
        return { ok: true, ...this.stateOf(this.deps.registry.get(a.sessionId) ?? meta!) }
      }
    }
  }

  /** The thread a call names, only when this caller's host started it here. */
  private own(caller: CrossHostCaller, sessionId: string): SessionMeta {
    if (this.ownerOf(sessionId) !== caller.environmentId)
      throw new Error(`${sessionId} is not a thread this host started on the Mac`)
    const meta = this.deps.registry.get(sessionId)
    if (!meta) throw new Error(`unknown session: ${sessionId}`)
    return meta
  }

  /** The caller's path on this host, when a mapping names one (whether or not it exists). */
  private mapPath(callerPath: string, callerWorkRoot?: string): string | null {
    const exists = this.deps.exists ?? isDir
    return hostPathFor(callerPath, this.deps.pathMap(), stripSlash(this.deps.workRoot()), callerWorkRoot, exists)?.path ?? null
  }

  /**
   * Where a thread for a caller works here, and the project that is: the
   * linked copy of the caller's project when the call carries its facts
   * (created here when this host has the workspace and no copy yet), else
   * the caller's path mapped onto a checkout here, else the work root.
   */
  private async place(
    callerCwd: string,
    callerWorkRoot: string | undefined,
    project: ProjectLinkFacts | undefined
  ): Promise<{ cwd: string; projectId: string | null; cwdNote?: string }> {
    if (project && this.deps.ensureLinked) {
      try {
        const copy = await this.deps.ensureLinked({
          projectLinkId: project.linkId,
          workspaceLinkId: project.workspaceLinkId,
          name: project.name,
          branch: project.branch,
          mode: project.mode,
          callerWorkspacePath: project.workspacePath,
          callerProjectCwd: project.cwd,
          ...(callerWorkRoot ? { callerWorkRoot } : {}),
          ...(project.workspaceGithubRepo ? { workspaceGithubRepo: project.workspaceGithubRepo } : {})
        })
        if (copy.cwd && copy.project) return { cwd: copy.cwd, projectId: copy.project.id, ...(copy.note ? { cwdNote: copy.note } : {}) }
      } catch (err) {
        this.deps.log?.(`[crossHost] no linked copy of ${project.name}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    return this.placeByPath(callerCwd, callerWorkRoot)
  }

  /** Where a thread for a caller's path works here, and the project that is, if any. */
  private placeByPath(callerCwd: string, callerWorkRoot?: string): { cwd: string; projectId: string | null; cwdNote?: string } {
    const exists = this.deps.exists ?? isDir
    const root = stripSlash(this.deps.workRoot())
    const mapped = hostPathFor(callerCwd, this.deps.pathMap(), root, callerWorkRoot, exists)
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

  private async start(caller: CrossHostCaller, args: ThreadStartArgs): Promise<ThreadStartResult> {
    // Admission first: a refused start creates no copy of the project here.
    this.admitted(caller)
    const placed = await this.place(args.cwd, args.workRoot, args.project)
    const planPath =
      args.planPath && (args.threadType === 'implementation' || args.threadType === 'orchestration')
        ? (this.mapPath(args.planPath, args.workRoot) ?? undefined)
        : undefined
    // The thread and its first message are one step: a refused message
    // leaves no thread here, and the caller's tool hears why.
    const thread = await this.deps.registry.startWith(
      {
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        permission: caller.permission,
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
        cwd: placed.cwd
      },
      args.firstMessage,
      { by: farBy(caller) }
    )
    this.remember(caller, thread.id)
    this.lastStatus.set(thread.id, thread.status)
    const created = this.deps.registry.get(thread.id) ?? thread
    return { sessionId: thread.id, title: created.title, cwd: placed.cwd, projectId: placed.projectId, ...(placed.cwdNote ? { cwdNote: placed.cwdNote } : {}) }
  }

  // ── Work ────────────────────────────────────────────────────────────

  /**
   * The Work workspace here a caller's workspace names: by link id, else the
   * one linked to its sector, else the one at its folder (the path map).
   * `chat`: the caller is a Work Chat, which has none. Null: this host has
   * no such workspace.
   */
  private workHome(home: WorkHome, callerWorkRoot?: string): { chat: true } | { chat: false; workspace: WorkspaceMeta } | null {
    if (!home.sector && !home.workspaceLinkId && !home.workspaceName && !home.workspacePath) return { chat: true }
    const all = (this.deps.registry.listWorkspaces?.() ?? []).filter((w) => workspaceKindOf(w) === 'work')
    const mapped = home.workspacePath ? this.mapPath(home.workspacePath, callerWorkRoot) : null
    const workspace =
      (home.workspaceLinkId ? all.find((w) => w.linkId === home.workspaceLinkId) : undefined) ??
      (home.sector ? all.find((w) => w.sector === home.sector) : undefined) ??
      (mapped ? all.find((w) => stripSlash(w.path) === stripSlash(mapped)) : undefined)
    // A workspace found another way still has to be the same job: never a thread of one sector in another's workspace.
    if (!workspace || (home.sector && workspace.sector && workspace.sector !== home.sector)) return null
    return { chat: false, workspace }
  }

  /**
   * Where a moved thread of the caller's workspace would land here, as the
   * move's import decides it: the workspace at the caller's folder mapped
   * onto this host, else the deepest one holding that folder
   * (sessionMove.ts). A move goes ahead only when that is the workspace the
   * job names here: the import does not know sectors, and a thread of one job
   * landed in another job's workspace would read that job's add-ons.
   */
  private workLanding(home: WorkHome, callerWorkRoot?: string): WorkspaceMeta | null {
    const mapped = home.workspacePath ? this.mapPath(home.workspacePath, callerWorkRoot) : null
    if (!mapped) return null
    const at = stripSlash(mapped)
    return (
      (this.deps.registry.listWorkspaces?.() ?? [])
        .filter((w) => at === stripSlash(w.path) || at.startsWith(`${stripSlash(w.path)}/`))
        .sort((a, b) => b.path.length - a.path.length)[0] ?? null
    )
  }

  /** Whether a Work thread of the caller's workspace would be kept one here. */
  private workProbe(home: WorkHome, callerWorkRoot?: string): WorkProbeResult {
    if (!workEnabled(this.deps.store)) return { work: { enabled: false, home: false, why: WORK_OFF } }
    const found = this.workHome(home, callerWorkRoot)
    const name = home.sector ?? home.workspaceName ?? 'that job'
    if (!found) return { work: { enabled: true, home: false, why: `this host has no Work workspace for ${name}` } }
    if (found.chat) return { work: { enabled: true, home: true } }
    // The folder the thread would land in must be that workspace's own, or the import would put it in another's.
    const landing = this.workLanding(home, callerWorkRoot)
    if (!landing) return { work: { enabled: true, home: false, why: `this host has no folder for ${found.workspace.name} where the thread's own would land` } }
    if (landing.id !== found.workspace.id) return { work: { enabled: true, home: false, why: `the thread's folder lands in ${landing.name} on this host, which is not the workspace for ${name} (${found.workspace.name})` } }
    return { work: { enabled: true, home: true } }
  }

  /**
   * A Work thread on another host starts a thread here: a Work thread of
   * this host's own workspace for that job, which uses this host's own key
   * for the sector, or a refusal. Its message came inside `work`, so a host
   * that does not reach this line never started anything.
   */
  private async startWork(caller: CrossHostCaller, args: ThreadStartArgs, work: Extract<ThreadWork, { kind: 'start' }>): Promise<ThreadStartResult> {
    if (!workEnabled(this.deps.store)) throw new Error(WORK_OFF)
    // A code thread of another host starts a Work thread here only in a job its workspace is linked to (docs/agents/workspace-links.md).
    const across = args.link?.kind === 'work' ? args.link : null
    const job = across ? (this.deps.registry.listWorkspaces?.() ?? []).find((w) => w.id === across.jobId && workspaceKindOf(w) === 'work') : null
    if (across && !job) throw new Error(`this host has no Work workspace ${across.jobId}`)
    const facts = { ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }
    // The job's own rows are this host's: the check reads them, with no host to pull from (checkLinked).
    if (across && job && (await checkLinked(facts, across.from, sideOf(facts, job), this.deps.environmentId, null)) !== 'linked')
      throw new Error(notLinkedWords('the calling workspace', job.name))
    const home = job ? { chat: false as const, workspace: job } : this.workHome(work, args.workRoot)
    if (!home) throw new Error(`this host has no Work workspace for ${work.sector ?? work.workspaceName ?? 'that job'}`)
    this.admitted(caller)
    const thread = await this.deps.registry.startWith(
      {
        scope: 'work',
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        permission: caller.permission,
        ...(args.context1m ? { context1m: true } : {}),
        threadType: args.threadType,
        title: args.title,
        parentId: null,
        workspaceId: home.chat ? null : home.workspace.id,
        startedBy: caller.sessionId,
        ...(args.masterId ? { masterId: args.masterId } : {})
      },
      work.message,
      { farWork: true, by: farBy(caller), ...(across ? { linkFrom: { host: across.from.host, workspaceId: across.from.workspaceId, by: 'thread' as const } } : {}) }
    )
    const created = this.deps.registry.get(thread.id) ?? thread
    // The row decides: a thread that is not a Work thread here is removed, never left running.
    if (sessionScopeOf(created) !== 'work') {
      await this.deps.registry.delete?.(thread.id)
      throw new Error('this host did not make the thread a Work thread; nothing was started')
    }
    this.remember(caller, thread.id)
    this.lastStatus.set(thread.id, thread.status)
    return { sessionId: thread.id, title: created.title, cwd: created.cwd, projectId: null, scope: 'work' }
  }

  /**
   * A thread of a job on another host starts a code thread here across a link (docs/agents/workspace-links.md):
   * in a code workspace of this host the job is linked to, by this host's copy of the links, at his New threads
   * access for that workspace, marked. Its message came inside `link`, so a host from before links refused it.
   */
  private async startLinkedCode(caller: CrossHostCaller, args: ThreadStartArgs, link: Extract<ThreadLink, { kind: 'code' }>): Promise<ThreadStartResult> {
    const facts = { ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }
    const code = (this.deps.registry.listWorkspaces?.() ?? []).find((w) => w.id === link.workspaceId)
    if (!code || workspaceKindOf(code) === 'work') throw new Error(`this host has no code workspace ${link.workspaceId}`)
    if (link.from.host !== caller.environmentId) throw new Error('the start names another host as its job')
    // This host's rows are a copy of the job host's, which can lag his unlink while this start was on its way: the job
    // host confirms the link before the start (work/scope.ts checkLinked `confirm`, Sol R3-S2).
    const found = await checkLinked(facts, link.from, sideOf(facts, code), link.from.host, this.linkPull(), {}, { confirm: true })
    if (found === 'unasked') throw new Error(unaskedWords(code.name, 'the calling job', this.hostName(link.from.host)))
    if (found === 'not-linked') throw new Error(notLinkedWords(code.name, 'the calling job'))
    const project = link.projectId ? this.deps.registry.listProjects().find((p) => p.id === link.projectId) : null
    // A project id of another host's copy (app_linked_workspaces lists each host's own): the answer names this host's, so one more call is right.
    if (link.projectId && (!project || project.workspaceId !== code.id))
      throw new Error(notItsProjectWords(link.projectId, code.name, this.deps.registry.listProjects().filter((p) => p.workspaceId === code.id)))
    this.admitted(caller)
    const thread = await this.deps.registry.startWith(
      {
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        ...(args.context1m ? { context1m: true } : {}),
        threadType: args.threadType,
        title: args.title,
        parentId: null,
        startedBy: caller.sessionId,
        ...(project ? { projectId: project.id } : { workspaceId: code.id }),
        // The batch follows the starter (docs/master-threads.md): a Work master's code thread sits in its batch, on whichever
        // host it runs. The id is the job host's own: one that names a thread of this host is dropped, so no other host
        // files a marked thread under a master of his here.
        ...(args.masterId && !this.deps.registry.get(args.masterId) ? { masterId: args.masterId } : {})
      },
      link.message,
      { by: farBy(caller), linkFrom: { host: link.from.host, workspaceId: link.from.workspaceId, by: 'thread' } }
    )
    this.remember(caller, thread.id)
    this.lastStatus.set(thread.id, thread.status)
    const created = this.deps.registry.get(thread.id) ?? thread
    return { sessionId: thread.id, title: created.title, cwd: created.cwd, projectId: project?.id ?? null }
  }

  /** One pull of a job host's link rows, through Work's links ask (`changed`); null while Work has not registered it. */
  private linkPull(): ((host: string) => Promise<readonly { host: string }[] | null>) | null {
    const asks = this.linkAsks
    return asks ? async (host) => ((await asks(host, { kind: 'link', op: 'changed' })) as readonly { host: string }[] | null) : null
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
  private async spawnWork(caller: CrossHostCaller, args: ThreadSpawnArgs, work: ThreadSpawnWork): Promise<ThreadStartResult> {
    if (!workEnabled(this.deps.store)) throw new Error(WORK_OFF)
    const home = this.workHome(work, args.workRoot)
    if (!home) throw new Error(`this host has no Work workspace for ${work.sector ?? work.workspaceName ?? 'that job'}`)
    this.admitted(caller)
    const child = await this.deps.registry.startWith(
      {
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
      { farWork: true, by: farBy(caller), ...(args.rules ? { standing: args.rules } : {}) }
    )
    const created = this.deps.registry.get(child.id) ?? child
    // The row decides: a child that is not a Work thread here is removed, never left running.
    if (sessionScopeOf(created) !== 'work') {
      await this.deps.registry.delete?.(child.id)
      throw new Error('this host did not make the subagent a Work thread; nothing was started')
    }
    if (args.autoTitle) this.deps.registry.titleFromTask?.(child.id, work.task)
    this.remember(caller, child.id)
    this.lastStatus.set(child.id, child.status)
    return { sessionId: child.id, title: created.title, cwd: created.cwd, projectId: null, scope: 'work' }
  }

  private async spawn(caller: CrossHostCaller, args: ThreadSpawnArgs): Promise<ThreadStartResult> {
    this.admitted(caller)
    const placed = await this.place(args.cwd, args.workRoot, args.project)
    const writer = args.agentType === 'implementer'
    const cwd =
      (writer && args.useWorktree
        ? await (this.deps.worktree ?? worktreeFor)(placed.cwd, `${caller.sessionId}-${Date.now() % 100000}`)
        : null) ?? placed.cwd
    const child = await this.deps.registry.startWith(
      {
        provider: args.provider,
        model: args.model,
        reasoning: args.reasoning,
        agentType: args.agentType,
        ...(args.context1m ? { context1m: true } : {}),
        permission: caller.permission,
        projectId: placed.projectId,
        cwd,
        title: args.title,
        // The box thread is the parent: this Mac lists that thread over its
        // link, so its fleet view shows the child under it (the parent's own
        // log lives on the box, which records the spawn there).
        parentId: caller.sessionId
      },
      args.task,
      {
        preamble: args.preamble !== false,
        by: farBy(caller),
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
    )
    // The spawner gave no title: write one from the task, here where the model call runs.
    if (args.autoTitle) this.deps.registry.titleFromTask?.(child.id, args.task)
    this.remember(caller, child.id)
    this.lastStatus.set(child.id, child.status)
    return { sessionId: child.id, title: child.title, cwd, projectId: placed.projectId, ...(placed.cwdNote ? { cwdNote: placed.cwdNote } : {}) }
  }

  private stateOf(m: SessionMeta): CrossHostThreadState {
    const landed = this.landedOf(m.id)
    return {
      sessionId: m.id,
      title: m.title,
      provider: m.provider,
      model: m.model,
      agentType: m.agentType,
      threadType: m.threadType,
      status: m.status,
      cwd: m.cwd,
      idleForSeconds: Math.max(0, Math.round((Date.now() - this.deps.registry.lastActivityAt(m.id)) / 1000)),
      parentSessionId: m.parentId,
      at: Date.now(),
      ...(this.deps.landing?.(m.id) ? { landing: true as const } : {}),
      ...(landed ? { landed } : {})
    }
  }

  /**
   * A thread of another host's batch landed here (mergeReview.ts onLanded): kept as its last landing, which every
   * read of it carries (`stateOf`), so an owner whose `landed` report was lost on the way counts it from a read.
   */
  keepLanded(session: SessionMeta, landed: CrossHostLanded): void {
    if (!this.remoteBatchOwner(session)) return
    this.deps.store.setSetting(`${LANDED_PREFIX}${session.id}`, JSON.stringify({ sha: landed.sha, branch: landed.branch, target: landed.target, subjects: landed.subjects }))
  }

  private landedOf(sessionId: string): CrossHostLanded | null {
    try {
      const v = JSON.parse(this.deps.store.getSetting(`${LANDED_PREFIX}${sessionId}`) ?? 'null') as CrossHostLanded | null
      return v && typeof v.sha === 'string' ? v : null
    } catch {
      return null
    }
  }

  private check(meta: SessionMeta): ThreadCheckResult {
    const rows = this.deps.registry.eventsAfter(meta.id, 0)
    const turn = latestTurnRows(rows)
    const finals = turnText(turn)
    const deltas = turn
      .filter((r) => r.event.type === 'assistant-text' && r.event.delta && !('parentCallId' in r.event && r.event.parentCallId))
      .map((r) => (r.event as { text: string }).text)
      .join('')
    return {
      ...this.stateOf(meta),
      currentTurn: { toolCalls: toolLinesOf(turn), lastText: (finals || deltas).slice(-2000) },
      pending: pendingShape(turn),
      tasks: todoProgress(rows)
    }
  }

  private report(meta: SessionMeta, settled: boolean): ThreadWaitResult {
    const turn = latestTurnRows(this.deps.registry.eventsAfter(meta.id, 0))
    return {
      sessionId: meta.id,
      status: meta.status,
      settled,
      reply: turnText(turn).slice(-CROSS_HOST_REPLY_MAX),
      pending: meta.status === 'waiting' ? pendingShape(turn) : null,
      title: meta.title
    }
  }

  private async wait(sessionId: string, budgetMs: number): Promise<ThreadWaitResult> {
    const now = this.deps.registry.get(sessionId)
    if (!now) throw new Error(`unknown session: ${sessionId}`)
    if (!unsettled(now.status)) return this.report(now, true)
    if (budgetMs <= 0) return this.report(now, false)
    const settledMeta = await waitForSettled(this.deps.registry as SessionRegistry, sessionId, budgetMs)
    const after = this.deps.registry.get(sessionId) ?? now
    return this.report(after, settledMeta !== null && !unsettled(after.status))
  }

  // ── a settle reported back to the box ──────────────────────────────

  private onMeta(meta: SessionMeta): void {
    const owner = this.ownerOf(meta.id)
    if (!owner) return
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
      void this.reportSettle(owner, latest)
    }, SETTLE_DEBOUNCE_MS)
    timer.unref()
    this.settleTimers.set(meta.id, timer)
  }

  // ── what a batch thread here said, told to its master's host ───────

  /** A row of a batch thread another host owns: its status or a decision goes to its master's timeline there. */
  private onRow(row: EventRow): void {
    const fact = threadFact(row)
    if (!fact?.text) return
    const meta = this.deps.registry.get(row.sessionId)
    if (!meta || meta.parentId) return
    const owner = this.remoteBatchOwner(meta)
    if (!owner || !meta.masterId) return
    const held = this.unsaid.get(owner) ?? []
    held.push({ from: this.deps.environmentId, sessionId: meta.id, masterId: meta.masterId, title: meta.title.slice(0, 300), kind: fact.kind as CrossHostStatus['kind'], text: fact.text.slice(0, 600), at: row.ts })
    // A link down all night keeps the newest lines: the oldest give way. The one list is kept, since a send in flight reads its head.
    if (held.length > UNSAID_MAX) held.splice(0, held.length - UNSAID_MAX)
    this.unsaid.set(owner, held)
    void this.flushSaid(owner)
  }

  /** Send what is held for an owner, oldest first; what does not go through stays for the next try (the next line,
   *  the next settle, the retry). One send an owner at a time: a second ask joins the one that is out. */
  private flushSaid(owner: string): Promise<void> {
    const out = this.saying.get(owner)
    if (out) return out
    if (!this.unsaid.get(owner)?.length) return Promise.resolve()
    const run = (async () => {
      try {
        for (let held = this.unsaid.get(owner); held?.length; held = this.unsaid.get(owner)) {
          const line = held[0]
          await this.reportTo(owner, 'crossHost.status', line)
          // Gone only once it went through; the cap may have dropped it meanwhile.
          if (held[0] === line) held.shift()
        }
        this.unsaid.delete(owner)
        // Nothing left to try again.
        clearTimeout(this.sayAgain.get(owner))
        this.sayAgain.delete(owner)
      } catch (err) {
        // An older host has no crossHost.status, or the link is down: the lines wait, and are tried again by
        // themselves, so a link that comes back with no new line or settle still carries them.
        this.log(`${owner}: a thread's status not told (${err instanceof Error ? err.message : String(err)})`)
        if (!this.sayAgain.has(owner)) {
          const timer = setTimeout(() => {
            this.sayAgain.delete(owner)
            void this.flushSaid(owner)
          }, UNSAID_RETRY_MS)
          timer.unref()
          this.sayAgain.set(owner, timer)
        }
      }
      // Forgotten only once it has settled, a step after it is kept: a send that ends at once is never left behind as the one in flight.
    })().finally(() => this.saying.delete(owner))
    this.saying.set(owner, run)
    return run
  }
  private readonly saying = new Map<string, Promise<void>>()
  private readonly sayAgain = new Map<string, NodeJS.Timeout>()

  /** One report to the owner of a thread here, whichever way its socket runs. */
  private reportTo<T>(owner: string, method: 'crossHost.settled' | 'crossHost.landing' | 'crossHost.status', params: unknown): Promise<T> {
    if (this.deps.links) return this.deps.links.call<T>(owner, method, params, CROSS_HOST_CALL_MS)
    const request = this.deps.link(owner)
    if (!request) return Promise.reject(new Error(`${owner} is not linked`))
    return request(method, params, { timeoutMs: CROSS_HOST_CALL_MS }) as Promise<T>
  }

  private async reportSettle(owner: string, meta: SessionMeta): Promise<void> {
    // When the state it reports was read: the owner drops it if it holds a newer read.
    const at = Date.now()
    const report = this.report(meta, true)
    // What its threads said goes first, so the settle never wakes a master ahead of the lines it should read with it.
    if (this.unsaid.get(owner)?.length) await this.flushSaid(owner)
    // A Work thread a code thread started across a link reports its status alone: its words never wake a thread of his (docs/agents/workspace-links.md).
    const statusOnly = sessionScopeOf(meta) === 'work' && meta.linkFrom?.by === 'thread'
    try {
      await this.reportTo(owner, 'crossHost.settled', {
        from: this.deps.environmentId,
        sessionId: meta.id,
        // The thread that spawned it, else the one that started it: the owner's record sits under that thread.
        parentSessionId: meta.parentId ?? meta.startedBy ?? null,
        title: meta.title,
        status: meta.status,
        reply: statusOnly ? '' : report.reply.slice(-600),
        pending: statusOnly && report.pending ? { kind: report.pending.kind, requestId: report.pending.requestId } : report.pending,
        completedTurn: completedTurn(this.deps.registry, meta),
        at
      })
    } catch (err) {
      // An older host has no crossHost.settled, or the link is down; a wait still sees the state.
      this.log(`${owner}: settle of ${meta.id} not reported (${err instanceof Error ? err.message : String(err)})`)
    }
  }

  // ── a batch thread here landing (merge_branch on this host) ────────

  /** True when a thread here belongs to another host's batch: its owner decides its landing. */
  private remoteBatchOwner(session: SessionMeta): string | null {
    const owner = this.ownerOf(session.id)
    return owner && session.masterId ? owner : null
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
  async landingHold(session: SessionMeta, landing: { cwd: string; branch: string; target: string; subjects: string[]; head?: string }, signal?: AbortSignal): Promise<string | null> {
    const owner = this.remoteBatchOwner(session)
    if (!owner) return null
    // A branch that IS the project branch has nothing to hold: pushing it to origin for the owner to merge later would
    // be the landing itself, done before the batch's word and whatever `push` says. It lands by its own push, and the owner hears it landed.
    if (landing.branch === landing.target) return null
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
    const ask = (): Promise<CrossHostLandingResult> => this.reportTo<CrossHostLandingResult>(owner, 'crossHost.landing', { ...params, ...(signal?.aborted ? { withdraw: true } : {}) })
    let verdict: CrossHostLandingResult
    try {
      verdict = await ask()
    } catch {
      try {
        verdict = await ask()
      } catch (err) {
        throw new Error(
          `the master's host (${ownerName}) could not be asked about this landing: ${err instanceof Error ? err.message : String(err)}. It may have recorded the hold before its answer was lost; if it did, the batch's end merges ${landing.head ? landing.head.slice(0, 10) : landing.branch} from origin.`
        )
      }
    }
    // His Stop came while the owner was asked, and it holds the branch: it is asked to let go of it.
    if (verdict.hold && signal?.aborted) verdict = await ask().catch(() => verdict)
    if (!verdict.hold) return null
    this.log(`${owner}: ${landing.branch} of ${session.id} held for the batch's end (pushed to origin)`)
    const held = `HELD: the batch lands all at once; the master (on ${ownerName}) will merge ${landing.branch} from origin when every thread is done.`
    return signal?.aborted
      ? `${held} The Stop came while the master's host was being asked, and it still holds the branch: the batch's end merges it unless the master leaves this thread out.`
      : `${held} Your work is recorded; you are done with it.`
  }

  /**
   * merge_branch's read of a marked thread's link (docs/agents/workspace-links.md "What a marked thread keeps"): null
   * while the code workspace it runs in here is still linked to the job that started it, else the refusal. So his
   * unlink stops a landing, and a thread in a workspace no link of its job names lands nothing. This host's rows
   * first; a copy that says not linked is checked with the job's host once more, as a start is (`checkLinked`).
   */
  async landingLink(session: SessionMeta): Promise<string | null> {
    const from = session.linkFrom
    if (!from) return 'refused: this thread names no job that started it, so no link lets it land; nothing was merged'
    const facts = { ...scopeFactsOf(this.linkFacts()), host: this.deps.environmentId }
    const job = linkedWorkspaceName(facts, from, 'work')
    const code = (this.deps.registry.listWorkspaces?.() ?? []).find((w) => w.id === session.workspaceId)
    if (!code) return `refused: this thread is in no code workspace of this host, so no link of ${job} names it; nothing was merged`
    const found = await checkLinked(facts, from, sideOf(facts, code), from.host, this.linkPull())
    if (found === 'linked') return null
    if (found === 'unasked') return `refused: ${this.hostName(from.host)} keeps the links of ${job} and could not be asked whether ${code.name} is still linked to it; nothing was merged. Call merge_branch again in a moment.`
    return `${notLinkedWords(code.name, job)} Nothing was merged.`
  }

  /** merge_branch's landed hook for a thread of another host's batch: the owner's land step counts it and fetches origin. */
  landingDone(session: SessionMeta, landed: { branch: string; target: string; sha: string; subjects: string[] }): boolean {
    const owner = this.remoteBatchOwner(session)
    if (!owner) return false
    const params: CrossHostLanding = {
      from: this.deps.environmentId,
      sessionId: session.id,
      masterId: session.masterId!,
      phase: 'landed',
      branch: landed.branch,
      target: landed.target,
      subjects: landed.subjects,
      sha: landed.sha
    }
    void this.reportTo(owner, 'crossHost.landing', params).catch((err: unknown) => {
      this.log(`${owner}: landing of ${session.id} not reported (${err instanceof Error ? err.message : String(err)})`)
    })
    return true
  }
}

/** The offer this Mac adds to its peer.register: it runs threads for the hosts it links to. */
export const crossHostOffers = (): string[] => [CROSS_HOST_OFFER]
