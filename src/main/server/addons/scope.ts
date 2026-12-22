import { projectThread } from '@shared/work/ids'
import { exposedNames, visibleRows } from '@shared/addons'
import { TRIAL_SCOPE, trialAddons, trialScopeOf } from '../modelTests/fence'
import type { AddonRow, AddonStatus, AddonTool } from '@shared/contract-addons'
import type { ProjectMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'

/**
 * Which add-ons a thread sees (plan section 7): its root's workspace (the
 * project's, else the thread's own), every global row plus that
 * workspace's, a workspace row shadowing the global one of its name.
 *
 * A Work thread (docs/agents/work.md "Scope") sees less: the rows of its own
 * Work workspace, and of the global rows only those the person marked for
 * Work (`addons.for_work`). A Work Chat, which has no workspace, is the scope
 * `WORK_HOME`. So a child of a Work thread reaches no add-on its parent
 * could not, and no Work thread reaches another workspace's rows.
 */

export interface ScopeSessions {
  get(id: string): SessionMeta | null
  getProject(id: string): ProjectMeta | null
}

export interface ScopeStore {
  folded?(workspaceId: string): boolean
  list(): AddonRow[]
  status(): Record<string, AddonStatus>
  tools(id: string): { tools: AddonTool[] } | null
}

/** What Work tells this file (work/scope.ts): which threads and scopes are Work's, and which global rows are marked for it. */
export interface AddonWorkScope {
  /** A Work thread's scope key (its workspace, or `WORK_HOME`); null for a code thread. */
  scopeOf(session: SessionMeta): string | null
  /** Whether a scope key is a Work workspace or `WORK_HOME`. */
  isWork(workspaceId: string): boolean
  /** A job's name, by its id here. */
  nameOf?(jobId: string): string | undefined
  /** Whether a global row is marked for Work. */
  forWork(addonId: string): boolean
  granted?(workspaceId: string, row: AddonRow): boolean
  /** Whether he switched a row off for this workspace's threads, which stands over `forWork`, fenced or not. */
  off?(workspaceId: string, row: AddonRow): boolean
  safe?(row: AddonRow): boolean
  /** Whether a row is a workspace's managed LifeOS row (its role mark): what a marked code thread sees of its workspace. */
  lifeosRow?(addonId: string): boolean
  /** The jobs whose managed LifeOS rows a repo's plain threads use here where the repo's own has no key: each job of the
   *  repo this computer has (work/scope.ts `repoLifeosOf`). */
  lifeosOf?(workspaceId: string): readonly string[]
  /** The jobs whose things a plain thread in a repo has now, by id and name (work/scope.ts `plainJobsOf`). */
  jobsOf?(session: SessionMeta): readonly { id: string; name: string }[]
  /** The id of the job a code thread a job's thread started belongs to, where this computer can name it (work/scope.ts `markedJob`); null: none. */
  markedJob?(session: SessionMeta): string | null
}
let work: AddonWorkScope | null = null
/** Set once at boot by Work's scope part. Unset (Work's mount did not come up, a test), a code thread reads by the code rule and a Work thread reads nothing. */
export function configureAddonScope(next: AddonWorkScope | null): void {
  work = next
}

/**
 * The scope of a Work thread on a host where Work's own rule is not there to
 * say which workspace and which marked rows are its: no add-on at all. The
 * row still says it is a Work thread, and that is enough to keep the person's
 * own add-ons from it.
 */
export const WORK_UNSCOPED = '~work-unscoped'

/**
 * A marked code thread's scope (docs/agents/workspace-links.md): its code workspace's managed LifeOS row, the
 * global rows its job has, and its job's own rows. The key is this prefix and the workspace's id: the job's own for a project thread; for a
 * code thread a job's thread started, its repo's, then `LINKED_JOB` and the id of that thread's own job where this
 * computer can name it. A repo may be linked to several jobs: the thread reads its own job's rows and rules, never
 * another's. With no job named it reads the rows marked for Work alone.
 */
export const LINKED_SCOPE = '~linked:'
export const LINKED_JOB = '|'
/** A linked scope's two ids: the workspace whose managed LifeOS row it reads, and the job whose rows it has. */
export const linkedScopeOf = (scope: string): { workspace: string; job: string | null } => {
  const rest = scope.slice(LINKED_SCOPE.length)
  const at = rest.indexOf(LINKED_JOB)
  return at < 0 ? { workspace: rest, job: null } : { workspace: rest.slice(0, at), job: rest.slice(at + 1) || null }
}

/** A Work thread's scope key, by Work's rule when it is configured, else the closed scope; a marked code thread's linked scope; null for any other code thread. */
const workScopeKey = (session: SessionMeta, sessions?: ScopeSessions): string | null => {
  if (session.agentType === 'reviewer' && (session.scope === 'work' || session.linkFrom?.by === 'thread')) return WORK_UNSCOPED
  if (session.scope === 'work') return work ? (work.scopeOf(session) ?? WORK_UNSCOPED) : WORK_UNSCOPED
  if (projectThread(session)) {
    // Its job's scope: the job's managed LifeOS key, the global add-ons the job has, and the job's own rows (`LINKED_SCOPE`).
    const job = work?.scopeOf(session)
    return job ? `${LINKED_SCOPE}${job}` : WORK_UNSCOPED
  }
  if (session.linkFrom?.by !== 'thread') return null
  const own = (session.projectId ? sessions?.getProject(session.projectId)?.workspaceId : null) ?? session.workspaceId
  if (!own) return WORK_UNSCOPED
  const job = work?.markedJob?.(session)
  return `${LINKED_SCOPE}${own}${job ? `${LINKED_JOB}${job}` : ''}`
}

/** The workspace a thread's add-ons come from: its root's project's, else the root's own. A Work thread, and any thread under one, answers its Work scope instead; a marked code thread its linked scope. */
export function workspaceIdOf(sessions: ScopeSessions, session: SessionMeta): string | null {
  // A model-test attempt and its helpers read its task's named add-ons alone (modelTests/fence.ts).
  const trial = trialScopeOf(session.id)
  if (trial) return trial
  const own = workScopeKey(session, sessions)
  if (own) return own
  let root = session
  for (let i = 0; root.parentId && i < 32; i++) {
    const parent = sessions.get(root.parentId)
    if (!parent) break
    // A thread under a Work thread never reads past it, whatever its own row says.
    const above = workScopeKey(parent, sessions)
    if (above) return session.agentType === 'reviewer' ? WORK_UNSCOPED : above
    root = parent
  }
  return (root.projectId ? sessions.getProject(root.projectId)?.workspaceId : null) ?? root.workspaceId ?? null
}

/**
 * A plain repo thread's scope once it has its repo's jobs' things (docs/agents/workspace-links.md "A plain thread has
 * its job's things"): what its repo sees, and beside it each job's own rows, whose calls are held as in the job's own
 * threads (work/outbox/catch.ts `ownedByJob`). The key is this prefix, the repo's id, then each job's id and name.
 */
export const REPO_SCOPE = '~repo:'
const repoScopeOf = (scope: string): { repo: string; jobs: { id: string; name: string }[] } => JSON.parse(scope.slice(REPO_SCOPE.length))
/** The scope a thread lists and calls add-ons in: `workspaceIdOf`, with its jobs beside a plain repo thread's repo. What a thread adds or changes goes by `workspaceIdOf`: a plain thread's own repo. */
export function addonScopeOf(sessions: ScopeSessions, session: SessionMeta): string | null {
  const own = workspaceIdOf(sessions, session)
  if (own === null || own.startsWith('~') || session.scope === 'work' || session.linkFrom?.by === 'thread') return own
  const jobs = work?.jobsOf?.(session) ?? []
  return jobs.length ? `${REPO_SCOPE}${JSON.stringify({ repo: own, jobs })}` : own
}
/** The repo of a `REPO_SCOPE`; any other scope as it is. */
export const repoOfScope = (scope: string | null): string | null => (scope?.startsWith(REPO_SCOPE) ? repoScopeOf(scope).repo : scope)

/** A row beside others under a name none of them has: its own where that is free, else with its job's ("tracker-cosmic"). */
function named(row: AddonRow, job: string, taken: Set<string>, always = false): AddonRow {
  const tail = job.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 12) || 'job'
  let name = always || taken.has(row.name) ? `${row.name}-${tail}` : row.name
  for (let n = 2; taken.has(name); n++) name = `${row.name}-${tail}-${n}`
  taken.add(name)
  return name === row.name ? row : { ...row, name }
}
const byName = (a: AddonRow, b: AddonRow): number => (a.name < b.name ? -1 : 1)

/**
 * A repo's LifeOS key is minted on the computer that keeps the repo's add-ons, and a key never leaves it for another of
 * his computers but the one that gave them (remote/accountSync.ts `pullFor`): on any other the repo's row stands with
 * no value (`needs-grant`), and a plain thread read no mail. Where this computer has a job of the repo, itself or by a
 * stand-in, it holds a key of its own for that job, of the job's sector: that row takes the place of the one with no
 * value, or of none. Of several jobs each key is listed under its job's name, since each reads its own job alone. A row
 * that works here holds every sector of the repo's jobs, and stays, as one he pointed elsewhere does.
 */
function withJobKeys(store: ScopeStore, all: AddonRow[], rows: AddonRow[], workspaceId: string | null, nameOf: (jobId: string) => string): AddonRow[] {
  const jobs = workspaceId === null ? [] : (work?.lifeosOf?.(workspaceId) ?? [])
  const keys = jobs.flatMap((job) => all.find((row) => row.workspaceId === job && row.enabled && !!work?.lifeosRow?.(row.id)) ?? [])
  const key = keys[0]
  if (!key) return rows
  const own = rows.find((row) => row.name === key.name)
  const urlOf = (row: AddonRow): string | null => (row.spec.transport === 'http' ? row.spec.url : null)
  if (own && (own.workspaceId !== workspaceId || urlOf(own) !== urlOf(key) || store.status()[own.id]?.state !== 'needs-grant')) return rows
  const rest = rows.filter((row) => row !== own)
  const taken = new Set(rest.map((row) => row.name))
  return [...rest, ...(keys.length > 1 ? keys.map((row) => named(row, nameOf(row.workspaceId!), taken, true)) : keys)].sort(byName)
}

/** The visible rows, disabled ones included (a disabled workspace row still shadows its global namesake). In a Work scope a global row shows only when it is marked for Work; in the closed scope nothing shows. */
export const visibleAddons = (store: ScopeStore, workspaceId: string | null): AddonRow[] => {
  if (workspaceId === WORK_UNSCOPED) return []
  if (workspaceId?.startsWith(TRIAL_SCOPE)) {
    const named = trialAddons(workspaceId)
    return store.list().filter((row) => named.includes(row.id))
  }
  if (workspaceId?.startsWith(REPO_SCOPE)) {
    const { repo, jobs } = repoScopeOf(workspaceId)
    const rows = visibleAddons(store, repo)
    const taken = new Set(rows.map((row) => row.name))
    // Each job's own rows as its threads see them, less its LifeOS row: the repo's, or `withJobKeys`, reads that job.
    const theirs = jobs.flatMap((job) => visibleAddons(store, job.id).filter((row) => row.workspaceId === job.id && !work?.lifeosRow?.(row.id)).map((row) => ({ row, job: job.name })))
    // Two jobs with an add-on of one name: each says its job, so neither reads as the one meant.
    const own = theirs.map(({ row, job }) => named(row, job, taken, theirs.some((other) => other.row !== row && other.row.name === row.name)))
    return own.length ? [...rows, ...own].sort(byName) : rows
  }
  const marks = work
  // Ignore a folded copy's old rows before they can shadow a global Work add-on.
  const linked = workspaceId?.startsWith(LINKED_SCOPE)
  if (workspaceId && (linked || store.folded?.(workspaceId))) {
    if (!marks) return []
    // A project thread's key names its job; a started thread's names its repo and, where it can be named, its own job.
    const named = linked ? linkedScopeOf(workspaceId) : { workspace: workspaceId, job: null }
    const code = named.workspace
    const job = named.job ?? (linked && !marks.isWork(code) ? null : code)
    const all = store.list()
    // A project thread, and a code thread a job's thread started, have their job's own add-ons too (a row a thread of
    // the job added with `addon_add` is the job's): one of the job's rows shadows the global one of its name, as in
    // the job's own threads. A job folded on this computer keeps its retired rows in the table under the same id: they
    // stay out and shadow nothing, in these threads as in the job's own.
    const mine = linked && job && !store.folded?.(job) ? new Set(visibleRows(all, job).map((row) => row.id)) : null
    return all.filter((row) => (row.workspaceId === code && !!marks.lifeosRow?.(row.id)) ||
      (marks.safe?.(row) !== false && (!mine || mine.has(row.id)) && (
        (row.workspaceId === null && ((marks.forWork(row.id) && !(job && marks.off?.(job, row))) || (!!job && !!marks.granted?.(job, row)))) ||
        (!!mine && row.workspaceId === job && !marks.lifeosRow?.(row.id)))))
  }
  const all = store.list()
  const rows = withJobKeys(store, all, visibleRows(all, workspaceId), workspaceId, (id) => marks?.nameOf?.(id) ?? 'job')
  return workspaceId !== null && marks?.isWork(workspaceId) ? rows.filter(row =>
    marks.safe?.(row) !== false && (row.workspaceId !== null || (marks.forWork(row.id) && !marks.off?.(workspaceId, row)) || marks.granted?.(workspaceId, row))) : rows
}

/** Whether the scope holds an enabled add-on: the bridge lists addon_find and addon_call only then. */
export const hasAddons = (store: ScopeStore, workspaceId: string | null): boolean => visibleAddons(store, workspaceId).some((r) => r.enabled)

export interface VisibleTool {
  row: AddonRow
  tool: AddonTool
}

/** Each visible, enabled, ready add-on's tools as this host last listed them. */
export function visibleTools(store: ScopeStore, workspaceId: string | null): VisibleTool[] {
  const status = store.status()
  const out: VisibleTool[] = []
  for (const row of visibleAddons(store, workspaceId)) {
    if (!row.enabled || status[row.id]?.state !== 'ready') continue
    const tools = store.tools(row.id)?.tools ?? []
    // A row listed under another name than its own (`named`) has its tools under that name.
    const renamed = store.list().find((r) => r.id === row.id)?.name !== row.name ? exposedNames(row.name, tools) : null
    for (const tool of tools) out.push({ row, tool: renamed ? { ...tool, exposed: renamed.get(tool.name)! } : tool })
  }
  return out
}
