import { sep } from 'node:path'
import type { SkillMeta } from '@shared/contract-skills'
import { SKILL_VIEWS, viewDigest, viewDirName, visibleSkills, type SkillViewer } from '@shared/skills'
import { realSpelling } from '../remote/fence'

/**
 * Which skills each CLI gets, as the folders the materializer writes
 * (materialize.ts): one view per provider for every workspace, and one for
 * a workspace only when what its threads get differs from the global view.
 * Pure but for `workspaceForPath`, which reads real paths.
 */

export type { SkillViewer }

export interface ViewPlan {
  provider: SkillViewer
  /** viewDirName(workspaceId): 'global' or 'ws-<workspaceId>' */
  view: string
  workspaceId: string | null
  /** enabled, run by the provider, a workspace row shadowing one joined to it and either the global one of its name; sorted by name */
  skills: SkillMeta[]
  viewDigest: string
}

/** The workspaces whose skills a workspace's threads have beside its own: a job's repos, a repo's jobs (work/shelf.ts). */
export type JoinedTo = (workspaceId: string) => readonly string[]
const NONE: JoinedTo = () => []

const viewOf = (rows: readonly SkillMeta[], provider: SkillViewer, workspaceId: string | null, joined: readonly string[] = []): ViewPlan => {
  const skills = visibleSkills(rows, workspaceId, provider, joined)
  return { provider, view: viewDirName(workspaceId), workspaceId, skills, viewDigest: viewDigest(skills) }
}

/** The view a `provider` thread in `workspaceId` reads: the workspace's own when its skills, with those joined to it, differ from the global view's, else the global view. */
export function planView(rows: readonly SkillMeta[], provider: SkillViewer, workspaceId: string | null, joinedTo: JoinedTo = NONE): ViewPlan {
  const global = viewOf(rows, provider, null)
  if (workspaceId === null) return global
  const own = viewOf(rows, provider, workspaceId, joinedTo(workspaceId))
  return own.viewDigest === global.viewDigest ? global : own
}

/** Every view to write: each provider's global view, empty or not, and each workspace's that differs from it. */
export function planViews(rows: readonly SkillMeta[], workspaceIds: readonly string[], joinedTo: JoinedTo = NONE): ViewPlan[] {
  const out: ViewPlan[] = []
  const joins = new Map(workspaceIds.map((id) => [id, joinedTo(id)]))
  for (const provider of SKILL_VIEWS) {
    out.push(viewOf(rows, provider, null))
    for (const id of [...new Set(workspaceIds)].sort()) {
      const view = planView(rows, provider, id, (ws) => joins.get(ws) ?? [])
      if (view.workspaceId !== null) out.push(view)
    }
  }
  return out
}

/** The deepest workspace whose folder holds `cwd`, both read through their real paths; null when none does. */
export function workspaceForPath(workspaces: readonly { id: string; path: string }[], cwd: string): string | null {
  const real = realSpelling(cwd)
  let best: { id: string; depth: number } | null = null
  for (const ws of workspaces) {
    const root = realSpelling(ws.path).replace(/\/+$/, '') || '/'
    if (real !== root && !real.startsWith(root === '/' ? '/' : root + sep)) continue
    if (!best || root.length > best.depth) best = { id: ws.id, depth: root.length }
  }
  return best?.id ?? null
}

/**
 * The workspace a folder belongs to: the deepest workspace or project
 * checkout holding it. A worktree project's checkout lives under
 * ~/.temp-code/worktrees, outside its workspace's folder, so the project's
 * cwd counts as its workspace's.
 */
export function workspaceForCwd(
  workspaces: readonly { id: string; path: string }[],
  projects: readonly { workspaceId: string; cwd: string }[],
  cwd: string
): string | null {
  return workspaceForPath([...workspaces, ...projects.map((p) => ({ id: p.workspaceId, path: p.cwd }))], cwd)
}

/** A thread's workspace: its own (a chat outside projects), else its project's, else the one holding its folder. */
export function workspaceOfThread(
  thread: { workspaceId: string | null; projectId: string | null; cwd: string },
  workspaces: readonly { id: string; path: string }[],
  projects: readonly { id: string; workspaceId: string; cwd: string }[]
): string | null {
  if (thread.workspaceId) return thread.workspaceId
  const project = thread.projectId ? projects.find((p) => p.id === thread.projectId) : undefined
  return project?.workspaceId ?? workspaceForCwd(workspaces, projects, thread.cwd)
}
