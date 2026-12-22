import { projectThread } from '@shared/work/ids'
import { visibleRows } from '@shared/addons'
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
  /** Whether a global row is marked for Work. */
  forWork(addonId: string): boolean
  granted?(workspaceId: string, row: AddonRow): boolean
  /** Whether he switched a row off for this workspace's threads, which stands over `forWork`, fenced or not. */
  off?(workspaceId: string, row: AddonRow): boolean
  safe?(row: AddonRow): boolean
  /** Whether a row is a workspace's managed LifeOS row (its role mark): what a marked code thread sees of its workspace. */
  lifeosRow?(addonId: string): boolean
  /** The workspace whose managed LifeOS row a repo's own plain threads use here in place of the repo's: this computer's
   *  stand-in of the repo's one job (work/scope.ts `repoLifeosOf`); null: the repo's own. */
  lifeosOf?(workspaceId: string): string | null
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
 * A repo's LifeOS key is minted on the computer that keeps the repo's add-ons, and a key never leaves it for another of
 * his computers but the one that gave them (remote/accountSync.ts `pullFor`): on any other the repo's row stands with
 * no value (`needs-grant`), and a plain thread read no mail. Where this computer stands in for the repo's one job it
 * holds a key of its own for that job, of the same sector: that row takes the place of the one with no value, or of
 * none. A row that works here, or one he pointed elsewhere, stays.
 */
function withStandInKey(store: ScopeStore, all: AddonRow[], rows: AddonRow[], workspaceId: string | null): AddonRow[] {
  const job = workspaceId === null ? null : (work?.lifeosOf?.(workspaceId) ?? null)
  const key = job ? all.find((row) => row.workspaceId === job && row.enabled && !!work?.lifeosRow?.(row.id)) : undefined
  if (!key) return rows
  const named = rows.find((row) => row.name === key.name)
  const urlOf = (row: AddonRow): string | null => (row.spec.transport === 'http' ? row.spec.url : null)
  if (named && (named.workspaceId !== workspaceId || urlOf(named) !== urlOf(key) || store.status()[named.id]?.state !== 'needs-grant')) return rows
  return [...rows.filter((row) => row !== named), key].sort((a, b) => (a.name < b.name ? -1 : 1))
}

/** The visible rows, disabled ones included (a disabled workspace row still shadows its global namesake). In a Work scope a global row shows only when it is marked for Work; in the closed scope nothing shows. */
export const visibleAddons = (store: ScopeStore, workspaceId: string | null): AddonRow[] => {
  if (workspaceId === WORK_UNSCOPED) return []
  if (workspaceId?.startsWith(TRIAL_SCOPE)) {
    const named = trialAddons(workspaceId)
    return store.list().filter((row) => named.includes(row.id))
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
  const rows = withStandInKey(store, all, visibleRows(all, workspaceId), workspaceId)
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
    for (const tool of store.tools(row.id)?.tools ?? []) out.push({ row, tool })
  }
  return out
}
