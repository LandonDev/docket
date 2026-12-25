import type { SessionStatus } from '@shared/events'
import { needCleared, needEnds, staleFailureBlock } from '@shared/needEnds'
import type { BoardDigest } from '@shared/contract-batch'
import type { ActivityTime, EtaSummary } from '@shared/contract-eta'
import { percentOf } from '@shared/etaPercent'
import { etaLive } from '@shared/etaWords'
import { finishOf, masterRunning, needsOf, openNeeds, ownWork, subsOf, threadOut, threadWorking, type ClearedOfMaster, type HeldMaster } from '@shared/mastersRules'
import { isStaleWatch } from '@shared/watch'
import { sessionScopeOf } from '@shared/work/sessionScope'
import type { ProjectMeta, SessionMeta } from '../../../lib/tcserver/types'
import { displayStatus } from '../displayStatus'
import { askWords, SERVER_WAITS } from '../../../lib/threads/askNeed'
import { SIGN_IN_WAITS } from '../../../lib/threads/signInNeed'
import { isTurnActive, turnElapsed } from '../../../lib/turnClock'
import { housedIds } from '../../../lib/workspaceSessions'
import type { OwnNeed, RaisedItem } from '../../../lib/threads/needLinePort'
import { raisedKey } from '../raised'
import { boardGroupOf, waitOf, type RowFacts } from '../../../surfaces/threads/master/boardModel'

export type ThreadRef = { host: string; sessionId: string }
export type WorkspaceRef = { host: string; workspaceId: string }
export type ProjectRef = WorkspaceRef & { projectId: string }
export type ActivityHost = {
  host: string
  environmentId: string
  name: string
  state: 'online' | 'offline' | 'stale' | 'unsupported'
  asOf: number
}
const NEEDS_JSON_ESCAPE = /["\\\u0000-\u001f]/
export const threadKey = ({ host, sessionId }: ThreadRef): string =>
  NEEDS_JSON_ESCAPE.test(host) || NEEDS_JSON_ESCAPE.test(sessionId)
    ? JSON.stringify(['thread', host, sessionId])
    : `["thread","${host}","${sessionId}"]`
/** What a press of Clear puts away on a thread's host: its own need at the status it holds, its held sends by id
 *  (one record, `session.clearNeed`), and on a master the items it raised (`batch.clearNeed`, one call each).
 *  `kept` is why the mark stands for something Clear does not put away: a failure told on its board (its seen mark is not Clear's), a sign-in card, or
 *  a thread of its batch this window has no row for. */
export type NeedTarget = { ref: ThreadRef; own?: SessionStatus; sends?: readonly string[]; items?: readonly RaisedItem[]; kept?: 'failed' | 'signIn' | 'server' | 'far' }

/**
 * Whether a thread itself needs him: the one rule a row and the line above an open thread's
 * composer both read. A row gives the facts its batch and digest hold; the line has the thread's
 * record alone, which says a question, a failed turn, a stop and a stop on a usage limit.
 */
export function ownNeedOf(m: SessionMeta, facts: Partial<RowFacts> = {}): boolean {
  const wait = facts.wait !== undefined ? facts.wait : facts.resolved ? null : (waitOf(m, undefined)?.kind ?? null)
  return boardGroupOf(m, { ...facts, wait, blocked: !!facts.blocked }) === 'needs'
}

/** Which of its own needs an open thread's line names, unless he cleared it: the line's part of the port. */
export function lineNeedOf(m: SessionMeta): OwnNeed | null {
  if (!ownNeedOf(m) || needCleared.own(m)) return null
  return m.status === 'waiting' ? 'asks' : m.status === 'error' ? 'failed' : m.status === 'stopped' ? 'stopped' : null
}

/** `status` is the state shown: a master at rest over a batch at work reads running (`masterRunning`, src/shared/mastersRules.ts). */
export type ActivityRow = Pick<
  SessionMeta,
  | 'parentId'
  | 'startedBy'
  | 'masterId'
  | 'projectId'
  | 'title'
  | 'environmentId'
  | 'provider'
  | 'model'
  | 'reasoning'
  | 'threadType'
  | 'agentType'
  | 'status'
  | 'createdAt'
  | 'updatedAt'
  | 'readAt'
  | 'busySince'
  | 'frozenActiveElapsed'
  | 'pausedAt'
  | 'treeHasLiveWork'
  | 'treeHasPaused'
  | 'treeFrozenActiveElapsed'
  | 'background'
  | 'busyWith'
  | 'serverAsks'
> & {
  ref: ThreadRef
  workspace: WorkspaceRef | null
  sector?: string | null
  projectName?: string
  /** The project is one he files Work under in LifeOS: the one project a row still names. */
  lifeosProject?: boolean
  project: ProjectRef | null
  scope: 'work' | 'code'
  parent: ThreadRef | null
  starter: ThreadRef | null
  master: ThreadRef | null
  linkFrom: NonNullable<SessionMeta['linkFrom']> | null
  isMaster: boolean
  housed: boolean
  /** `SessionMeta.unreported`: a batch thread its master never heard the last result of keeps its own unread mark. */
  unreported?: boolean
  pendingChildren: readonly { ref: ThreadRef; title: string; status: string }[]
  /** Threads at work that this row stands for (`ownWork`), plus, on a master, those of its batch the window holds
   *  no row for, at any depth. A sum over the rows counts each thread once. */
  atWork?: number
  phase: EtaSummary['phase'] | SessionMeta['status'] | NonNullable<SessionMeta['activityKind']>
  currentTask: string | null
  latestStep: string | null
  done: number | null
  total: number | null
  wait: ReturnType<typeof waitOf>
  heldBy: EtaSummary['heldBy'] | null
  forecast: ActivityTime | null
  /** Where its job stands (review, fixes, landing) and whether its forecast is weak. None from an older host. */
  job?: EtaSummary['job']
  needsYou: boolean
  actionPending?: boolean
  /** He cleared its own need by hand and its status has not moved since (`needCleared`, src/shared/needEnds.ts):
   *  it reads its true state without the mark, and waits where he can find it. */
  needCleared?: boolean
  /** What a press of Clear puts away for this row: its own need, its agents' questions, its held sends, the items
   *  a master raised; and why it stays marked after a press (`kept`). Absent on a row with no need. */
  clear?: readonly NeedTarget[]
  /** Its held sends he cleared, by id: `withHeldSends` leaves them out. */
  clearedSends?: readonly string[]
  /** What he cleared of a master, for `needsOf` (`clearedReader`): its own question and its agents', its batch
   *  threads' by id, its own failed turn, and the raised items he put away here, by id. */
  clearedOfMaster?: { ask: boolean; threads: readonly string[]; failure: boolean; items?: readonly string[] }
  /** What the agents under it wait on him for ("An agent has a question"), unless the thread itself waits. */
  askNeed?: string
  /** The first open item a master raised, in its own words: a press of Clear drops it for good, so the row names it. */
  raisedNeed?: string
  /** Its waiting Outbox sends, its agents' too, as the row says them ("2 mails to send"); set by `withHeldSends` alone. */
  heldNeed?: string
  stalled: boolean
  /** When its running stretch began, while its clock runs on a computer in reach: a leaf reads the
   *  second hand against it (`elapsedAt`), so the time moves without a new row. Null for a still span. */
  activeSince: number | null
  /** A span that stands still: a paused stretch, or what a computer out of reach last counted. */
  activeElapsed: number | null
  estimatedPercent: number | null
  /** A master's row: when its batch was last all done, the edge its pass counts from (src/shared/batchPass.ts).
   *  Null while the host has no word of it: the threads' own times answer then. */
  passFloor: number | null
}

/** A row's `clearedOfMaster` as `needsOf` reads it: every reader of a master's brief asks the same way. */
export const clearedReader = (cleared: ActivityRow['clearedOfMaster']): ClearedOfMaster | undefined =>
  cleared && {
    ask: cleared.ask,
    thread: (t) => cleared.threads.includes(t.id),
    failure: cleared.failure,
    item: (n) => !!cleared.items?.includes(n.id)
  }

type Clocked = Pick<ActivityRow, 'activeSince' | 'activeElapsed'>

/** A row's working time at `now`: the running clock, else its still span, else none. */
export const elapsedAt = (row: Clocked, now: number): number | null =>
  row.activeSince != null ? Math.max(0, now - row.activeSince) : row.activeElapsed

/** Whether the row shows a working time at all. */
export const clocked = (row: Clocked): boolean => row.activeSince != null || row.activeElapsed != null

export type ActivitySnapshot = {
  version: 1
  revision: number
  hosts: readonly ActivityHost[]
  rows: readonly ActivityRow[]
}

export type ActivityFilter = {
  host?: string
  workspace?: WorkspaceRef
  project?: ProjectRef
  rootsOnly?: boolean
  needsYou?: boolean
}

const sameWorkspace = (a: WorkspaceRef | null, b: WorkspaceRef): boolean =>
  a?.host === b.host && a.workspaceId === b.workspaceId

function timed(row: ActivityRow, host: ActivityHost | undefined, now: number): ActivityRow {
  const disconnected = !host || host.state === 'offline' || host.state === 'stale'
  const at = disconnected ? (host?.asOf ?? row.updatedAt) : now
  const forecast = !disconnected && etaLive(row.forecast, now) ? row.forecast : null
  const progress = forecast?.progress
  const estimatedPercent =
    forecast && progress && progress.total > 0 ? percentOf(progress, forecast.asOf, at) : null
  const { status, busySince, treeFrozenActiveElapsed, frozenActiveElapsed, pausedAt } = row
  const frozen =
    frozenActiveElapsed ?? (pausedAt != null && busySince != null ? pausedAt - busySince : null)
  const clock = { status, busySince, treeFrozenActiveElapsed, frozenActiveElapsed: frozen, blocks: [] }
  const timedNow = busySince != null || status === 'paused'
  // A running stretch on a computer in reach is a start, not a span: a span would make a new row
  // on every refresh, and the time would move only when one came.
  const activeSince = timedNow && !disconnected && isTurnActive(clock) ? busySince! : null
  const activeElapsed = timedNow && activeSince == null ? turnElapsed(clock, at) : null
  const stalled =
    !!row.busyWith?.notStarted || row.busyWith?.quietSince != null || isStaleWatch(row, at)
  if (
    forecast === row.forecast &&
    estimatedPercent === row.estimatedPercent &&
    activeSince === row.activeSince &&
    activeElapsed === row.activeElapsed &&
    stalled === row.stalled
  )
    return row
  return { ...row, forecast, estimatedPercent, activeSince, activeElapsed, stalled }
}

/** Select once per native thread, even when its workspace is also its link origin. */
export function selectActivity(
  snapshot: ActivitySnapshot,
  filter: ActivityFilter,
  now: number
): readonly ActivityRow[] {
  const hosts = new Map(snapshot.hosts.map((h) => [h.host, h]))
  return snapshot.rows
    .filter(
      (row) =>
        (!filter.host || row.ref.host === filter.host) &&
        (!filter.rootsOnly || (!row.parentId && !row.housed)) &&
        (filter.needsYou === undefined || row.needsYou === filter.needsYou) &&
        (!filter.workspace ||
          sameWorkspace(row.workspace, filter.workspace) ||
          sameWorkspace(row.linkFrom, filter.workspace)) &&
        (!filter.project ||
          (row.project?.projectId === filter.project.projectId &&
            sameWorkspace(row.project, filter.project)))
    )
    .map((row) => timed(row, hosts.get(row.ref.host), now))
}

export type ActivityInput = {
  metas: readonly SessionMeta[]
  projects: readonly ProjectMeta[]
  hosts: readonly ActivityHost[]
  briefs: ReadonlyMap<string, HeldMaster>
  summaries: ReadonlyMap<string, EtaSummary>
  digests: ReadonlyMap<string, BoardDigest>
  /** threads whose sign-in waits on his card on this computer (lib/threads/signInNeed.ts) */
  signIns?: ReadonlySet<string>
  /** the raised items he put away in this window (features/raised.ts), ahead of their host's word */
  gone?: ReadonlySet<string>
}

/** SessionStore resolves moves before publishing its index. A brief may still name the old host. */
export function projectActivity(
  input: ActivityInput,
  now: number,
  settled?: WeakMap<SessionMeta, ActivityRow>
): readonly ActivityRow[] {
  const { hosts, projects, briefs, summaries, digests } = input
  const byEnv = new Map<string, ActivityHost>()
  for (let i = 0; i < hosts.length; i++) {
    const h = hosts[i]!
    byEnv.set(h.environmentId, h)
  }
  const projectOf = new Map<string, ProjectMeta>()
  for (let i = 0; i < projects.length; i++) {
    const p = projects[i]!
    projectOf.set(`${p.environmentId}\0${p.id}`, p)
  }
  const metas: SessionMeta[] = []
  const byId = new Map<string, SessionMeta>()
  for (let i = 0; i < input.metas.length; i++) {
    const m = input.metas[i]!
    if (m.archived) continue
    metas.push(m)
    byId.set(m.id, m)
  }
  const housed = housedIds(metas)
  const hostOf = (m: SessionMeta): string =>
    byEnv.get(m.environmentId)?.host ??
    (m.environmentId === 'local' || m.environmentId === 'web'
      ? JSON.stringify(['pending', m.environmentId])
      : m.environmentId)
  const refOf = (m: SessionMeta): ThreadRef => ({
    host: hostOf(m),
    sessionId: m.id
  })
  const relation = (id: string | null | undefined): ThreadRef | null => {
    const target = id && byId.get(id)
    return target ? refOf(target) : null
  }
  // The threads below a thread that wait on him, by parent or master. One he cleared by hand asks
  // nothing of the threads above it, and `hushed` remembers that its owner had one.
  const under = new Map<string, SessionMeta[]>()
  const hushed = new Set<string>()
  // The agents under a thread that wait on him, by parent alone: a master's batch is its board's to say.
  const askers = new Map<string, SessionMeta[]>()
  for (const m of metas) {
    if (m.status !== 'waiting') continue
    const cleared = needCleared.own(m)
    const seen = new Set([m.id])
    if (!cleared)
      for (let up = m.parentId; up && !seen.has(up); up = byId.get(up)?.parentId ?? null) {
        seen.add(up)
        askers.set(up, [...(askers.get(up) ?? []), m])
      }
    const above = new Set([m.id])
    let at: SessionMeta | undefined = m
    for (let i = 0; at && i < 64; i++) {
      const owner: string | null | undefined = at.parentId ?? at.masterId
      if (!owner || above.has(owner)) break
      above.add(owner)
      if (cleared) hushed.add(owner)
      else under.set(owner, [...(under.get(owner) ?? []), m])
      at = byId.get(owner)
    }
  }
  /** His agents' questions are all cleared: some were, none still asks. */
  const agentsCleared = (id: string): boolean => hushed.has(id) && !under.has(id)
  const pending = new Map<string, ActivityRow['pendingChildren']>()
  for (const [key, brief] of briefs) {
    const children = new Map<string, ActivityRow['pendingChildren'][number]>()
    for (const t of brief.threads) {
      if (!threadOut(t.status) || byId.has(t.id)) continue
      const ref = { host: t.host, sessionId: t.id }
      children.set(threadKey(ref), { ref, title: t.title, status: t.status })
    }
    pending.set(key, [...children.values()])
  }
  const subs = subsOf(briefs.values())
  // A far batch has no rows here. Its master's brief says which of its threads are working, each once.
  const told = new Set<string>()
  const farWork = (brief: HeldMaster, depth = 0): number => {
    let sum = 0
    for (const t of brief.threads) {
      const key = threadKey({ host: t.host, sessionId: t.id })
      if (byId.has(t.id) || told.has(key)) continue
      told.add(key)
      const own = briefs.get(key)
      if (!own) sum += threadWorking(t.status) ? 1 : 0
      else sum += (t.status === 'starting' || t.status === 'running' ? 1 : 0) + (depth < 8 ? farWork(own, depth + 1) : 0)
    }
    return sum
  }

  return metas.map((m) => {
    const host = byEnv.get(m.environmentId)
    let root = m
    for (let i = 0; root.parentId && i < 64; i++) {
      const parent = byId.get(root.parentId)
      if (!parent) break
      root = parent
    }
    const projectId = m.projectId ?? root.projectId
    const project = projectId ? projectOf.get(`${m.environmentId}\0${projectId}`) : undefined
    const workspaceId = project?.workspaceId || m.workspaceId || root.workspaceId
    const mHost = hostOf(m)
    // SessionStore replaces a meta on change. Reuse settled history (roots, batch children, and subagents)
    // BEFORE allocating ref/key/master objects while other threads stream.
    const maybeCacheable =
      settled &&
      (m.status === 'done' || m.status === 'idle') &&
      !m.isMaster &&
      !m.startedBy &&
      !m.treeHasLiveWork &&
      !m.background &&
      (m.busySince == null || m.frozenActiveElapsed != null || m.pausedAt != null) &&
      !m.busyWith &&
      !m.serverAsks &&
      !under.has(m.id) &&
      !input.signIns?.has(m.id)
    if (maybeCacheable) {
      const previous = settled.get(m)
      if (
        previous &&
        !previous.needsYou &&
        !previous.pendingChildren.length &&
        previous.ref.host === mHost &&
        previous.projectId === projectId &&
        previous.projectName === project?.name &&
        !previous.lifeosProject === !project?.lifeosProjectId &&
        previous.workspace?.workspaceId === (workspaceId ?? undefined) &&
        previous.housed === housed.has(m.id) &&
        (previous.linkFrom ?? null) === (m.linkFrom ?? root.linkFrom ?? null)
      ) {
        const parentMeta = m.parentId ? byId.get(m.parentId) : undefined
        const parentOk = parentMeta
          ? previous.parent?.sessionId === parentMeta.id && previous.parent.host === hostOf(parentMeta)
          : previous.parent === null
        if (parentOk) {
          const masterMeta = m !== root && root.isMaster ? root : root.masterId ? byId.get(root.masterId) : undefined
          const masterOk = masterMeta
            ? previous.master?.sessionId === masterMeta.id && previous.master.host === hostOf(masterMeta)
            : previous.master === null
          if (masterOk) {
            const key = digests.size || summaries.size || pending.size ? threadKey(previous.ref) : ''
            const batch = previous.master && briefs.size ? briefs.get(threadKey(previous.master)) : undefined
            if (
              (!key || (!digests.has(key) && !summaries.has(key) && !pending.get(key)?.length)) &&
              (!batch?.blocked || batch.blocked.id !== m.id)
            ) {
              return previous
            }
          }
        }
      }
    }
    const ref: ThreadRef = { host: mHost, sessionId: m.id }
    const key = threadKey(ref)
    const master = m !== root && root.isMaster ? refOf(root) : relation(root.masterId)
    const batch = master ? briefs.get(threadKey(master)) : undefined
    const blocked = batch?.blocked
    const cacheable =
      maybeCacheable && !digests.has(key) && !summaries.has(key) && !pending.get(key)?.length && (!blocked || blocked.id !== m.id)
    const brief = m.isMaster ? briefs.get(key) : undefined
    const batchOn = !!m.isMaster && masterRunning(m.status, brief, subs)
    const digest = digests.get(key)
    const summary = summaries.get(key)
    const workspace = workspaceId ? { host: ref.host, workspaceId } : null
    const landedAt = batch?.landedAt?.[`${ref.host}:${m.id}`] ?? batch?.landedAt?.[m.id]
    const resolved =
      (m.status === 'error' || m.status === 'stopped') &&
      needEnds.thread(m.status, m.archived, landedAt, m.failure?.at ?? digest?.since ?? m.updatedAt, batch?.landed?.at)
    const wait = resolved ? null : waitOf(m, digest?.wait)
    const blocksBatch =
      !resolved && blocked?.id === m.id && (!blocked.host || blocked.host === ref.host) && !staleFailureBlock(blocked.why, m.status)
    // Its own need: a question, a failure, a stop, looks shown, a batch it blocks. Its agents' are `under`.
    const ownNeed = ownNeedOf(m, {
      wait: wait?.kind ?? null,
      resolved,
      blocked: blocksBatch,
      showing: digest?.looks?.showing,
      between: (summary?.job ?? digest?.eta?.job)?.between
    })
    const cleared = ownNeed && needCleared.own(m)
    const asking = under.get(m.id)
    // A brief can lag the thread's row: a question counts as cleared only where the row here says so.
    const raised = brief ? openNeeds(brief.needs, now) : []
    const isGone = (n: RaisedItem): boolean => !!input.gone?.has(raisedKey(m.id, n))
    const goneItems = raised.filter(isGone).map((n) => n.id)
    const open = raised.filter((n) => !isGone(n))
    const items = open.map(({ id, at }) => ({ id, at }))
    const clearedOfMaster = brief && {
      ask:
        !needEnds.question(brief.status, brief.asks) &&
        (brief.status !== 'waiting' || needCleared.own(m)) &&
        (!brief.asks || agentsCleared(m.id)),
      threads: brief.threads
        .filter((t) => {
          const meta = byId.get(t.id)
          return (
            !!meta &&
            !needEnds.question(t.status, t.asks) &&
            (t.status !== 'waiting' || needCleared.own(meta)) &&
            (!t.asks || agentsCleared(t.id))
          )
        })
        .map((t) => t.id),
      // Its own failed turn is its own need: the record that clears the row clears it in the brief too.
      failure: cleared,
      ...(goneItems.length ? { items: goneItems } : {})
    }
    // a sign-in waiting on his card is the thread's need until he answers it; Clear does not put it away
    const signIn = !!input.signIns?.has(m.id)
    // so is an agent's act on a server that waits for his press: only his answer ends it
    const serverAsks = !!m.serverAsks
    const raisedNeeds = brief ? needsOf(brief, now, clearedReader(clearedOfMaster)) : []
    const needsYou = signIn || serverAsks || (ownNeed && !cleared) || !!asking || raisedNeeds.length > 0
    const kept = signIn
      ? ('signIn' as const)
      : serverAsks
        ? ('server' as const)
        : raisedNeeds.some((n) => n.kind === 'step' || (n.kind === 'failure' && !ownNeed))
          ? ('failed' as const)
          : raisedNeeds.some((n) => n.kind === 'thread' && !byId.has(n.id))
            ? ('far' as const)
            : undefined
    const clear: NeedTarget[] = [
      ...(ownNeed && !cleared ? [{ ref, own: m.status }] : []),
      ...(asking ?? []).map((asker) => ({ ref: refOf(asker), own: asker.status })),
      ...(items.length ? [{ ref, items }] : []),
      ...(kept ? [{ ref, kept }] : [])
    ]
    const available: ActivityTime | null = summary ? summary.time : brief ? finishOf(brief) : null
    const forecast =
      summary?.heldBy || (m.isMaster && (m.failure || brief?.failure)) ? null : available
    const currentTask = m.tasks?.current ?? null
    const detail = displayStatus({
      status: m.status,
      statusDetail: m.statusDetail,
      activity: m.activity,
      busyWith: m.busyWith,
      background: m.background,
      failure: m.failure?.summary
    }).detail
    const latestStep =
      brief?.runningStep?.name ||
      brief?.line ||
      digest?.state ||
      summary?.latestStep ||
      m.busyWith?.line ||
      detail ||
      currentTask ||
      forecast?.step?.name ||
      digest?.last ||
      null
    const phase =
      summary && summary.phase !== 'thread'
        ? summary.phase
        : m.isMaster
          ? 'batch'
          : m.status === 'running'
            ? (m.activityKind ?? m.status)
            : m.status
    const row = timed(
      {
        ref,
        workspace,
        projectName: project?.name,
        lifeosProject: !!project?.lifeosProjectId || undefined,
        project: workspace && projectId ? { ...workspace, projectId } : null,
        parentId: m.parentId,
        masterId: m.masterId,
        startedBy: m.startedBy,
        projectId,
        scope: sessionScopeOf(m),
        parent: relation(m.parentId),
        starter: relation(m.startedBy),
        master,
        linkFrom: m.linkFrom ?? root.linkFrom ?? null,
        isMaster: !!m.isMaster,
        housed: housed.has(m.id),
        ...(m.unreported ? { unreported: true } : {}),
        pendingChildren: pending.get(key) ?? [],
        atWork: ownWork(m) + (brief ? farWork(brief) : 0),
        title: m.title,
        environmentId: m.environmentId,
        provider: m.provider,
        model: m.model,
        reasoning: m.reasoning,
        threadType: m.threadType,
        agentType: m.agentType,
        status: batchOn ? 'running' : m.status,
        phase,
        currentTask,
        latestStep,
        done: m.tasks?.done ?? null,
        total: m.tasks?.total ?? null,
        wait,
        heldBy: summary?.heldBy ?? null,
        forecast,
        job: summary?.job ?? digest?.eta?.job,
        needsYou,
        actionPending: signIn || serverAsks || !!asking || ((!!digest?.looks?.showing || blocksBatch) && !cleared),
        ...(cleared ? { needCleared: true } : {}),
        ...(clear.length ? { clear } : {}),
        ...(m.clearedNeed?.sends?.length ? { clearedSends: m.clearedNeed.sends } : {}),
        ...(clearedOfMaster && (clearedOfMaster.ask || clearedOfMaster.threads.length || clearedOfMaster.failure || goneItems.length) ? { clearedOfMaster } : {}),
        askNeed: signIn ? SIGN_IN_WAITS : serverAsks ? SERVER_WAITS : (m.status !== 'waiting' && askWords(askers.get(m.id) ?? [])) || undefined,
        ...(serverAsks ? { serverAsks } : {}),
        ...(open.length ? { raisedNeed: open[0]!.title } : {}),
        treeHasLiveWork: m.treeHasLiveWork,
        treeHasPaused: m.treeHasPaused,
        stalled: false,
        activeSince: null,
        activeElapsed: null,
        estimatedPercent: null,
        passFloor: brief?.doneAt ?? brief?.landed?.at ?? null,
        busySince: m.busySince,
        pausedAt: m.pausedAt,
        frozenActiveElapsed: m.frozenActiveElapsed,
        treeFrozenActiveElapsed: m.treeFrozenActiveElapsed,
        background: m.background,
        busyWith: m.busyWith,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
        readAt: m.readAt
      },
      host,
      now
    )
    if (cacheable) settled.set(m, row)
    return row
  })
}
