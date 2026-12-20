import { z } from 'zod'
import { BatchStepSpecSchema, stepsProblem, type BatchStepSpec } from '../contract-batch'

const id = z.string().trim().min(1).max(500)
const name = z.string().trim().min(1).max(200)
const member = z.object({ kind: z.enum(['code', 'lifeos']), ref: id })
const target = z.object({ projectId: id })

/** The same edits work on a preview and on the saved list. */
export const projectEdit = z.discriminatedUnion('op', [
  target.extend({ op: z.literal('rename'), name }),
  target.extend({ op: z.literal('merge'), into: id }),
  target.extend({ op: z.literal('moveOut'), member, with: z.array(member).optional(), name: name.optional() }),
  target.extend({ op: z.literal('setHome'), homeLinkId: id.nullable(), branch: id.nullable() }),
  target.extend({ op: z.literal('archive'), archived: z.boolean() }),
  target.extend({ op: z.literal('rules'), rules: z.string().max(8192) })
])
export const projectList = z.object({ workspaceId: id })
export const projectReview = projectList.extend({
  edits: z.array(projectEdit).optional(),
  /** Omit for 60 days. A longer look back can be previewed before Apply. */
  days: z.number().int().positive().optional()
})
export const projectApply = projectReview.extend({ revision: id })
export const projectChange = projectList.extend({ revision: id, edit: projectEdit })
export const projectCreate = projectList.extend({
  requestId: z.string().uuid(), name, rules: z.string().max(8192).optional(),
  repo: z.discriminatedUnion('mode', [
    z.object({ homeLinkId: id, mode: z.literal('local') }),
    z.object({ homeLinkId: id, mode: z.literal('worktree'), branch: id, baseRef: id.optional() })
  ]).optional()
})
/** His press alone (docs/agents/master-threads.md): the whole list, in order, against the list revision he read. */
export const projectSetSteps = projectList.extend({ revision: id, projectId: id, steps: z.array(BatchStepSpecSchema).max(32) })
export type ProjectSetSteps = z.infer<typeof projectSetSteps>

/**
 * Why a project's ship steps are refused, or null: the batch's own rules (`stepsProblem`), and a shell step's folder
 * is his checkout (none given), a path of his from the root, or a path inside the checkout that never climbs out.
 * The engine checks the folder again where it runs (shipFolder.ts): a link a thread made cannot move it.
 */
export function shipListProblem(steps: readonly BatchStepSpec[]): string | null {
  const problem = stepsProblem(steps)
  if (problem) return problem
  for (const s of steps) {
    if (s.kind !== 'shell') {
      if (s.cwd) return `step "${s.id}" is ${s.kind}, which takes no folder`
      continue
    }
    const cwd = s.cwd?.trim()
    if (!cwd) continue
    if (cwd.startsWith('~')) return `shell step "${s.id}": write the folder in full, not from ~`
    if (/\0/.test(cwd)) return `shell step "${s.id}": the folder has a null character`
    if (!cwd.startsWith('/') && cwd.split(/[\\/]/).includes('..')) return `shell step "${s.id}": a folder inside the checkout cannot climb out of it with ..`
  }
  return null
}
export type ProjectEdit = z.infer<typeof projectEdit>
export type ProjectCreate = z.infer<typeof projectCreate>
export type ProjectReview = z.infer<typeof projectReview>
export type ProjectApply = z.infer<typeof projectApply>
export type ProjectChange = z.infer<typeof projectChange>
export type MemberKey = z.infer<typeof member>
export type ProjectMember = MemberKey & {
  /** This member can restore its source project with moveOut. */
  undo?: { id: string; name: string }
  name: string
  rowId: string | null
  homeLinkId: string | null
  branch: string | null
  mode: 'local' | 'worktree' | null
  threads: number
  lastUsed: number | null
  archived: boolean
}
export type ProjectRepo = { homeLinkId: string; name: string; workspaceId: string | null }
export type WorkspaceProject = {
  id: string
  name: string
  lifeosProjectId: string | null
  homeLinkId: string | null
  branch: string | null
  state: 'active' | 'done' | 'archived' | 'earlier'
  steps: BatchStepSpec[]
  rules: string
  updatedAt: number
  members: ProjectMember[]
  threads: number
  pending: ('lifeos' | 'repo')[]
}
export type ProjectList = {
  sector: string
  host: string
  revision: string
  projects: WorkspaceProject[]
  repos: ProjectRepo[]
  looseThreads: number
}
export type ProjectProposal = ProjectList & {
  /** Use this revision for an immediate edit of a saved group, including cancelling setup. */
  savedRevision: string
  /** A partial preview never authorizes Apply. */
  lifeosUnavailable: boolean
  earlier: (ProjectMember & { reason: 'archived' | 'idle' | 'finished' })[]
  toCreate: { projectId: string; name: string }[]
}
export type ProjectCreated = ProjectList & { projectId: string }

/** A window can resolve a far copy by link or LifeOS id. Local row ids are scoped to the answering host. */
export function projectOfRow(list: ProjectList, host: string, row: {
  id: string; linkId?: string | null; lifeosProjectId?: string | null
}, kind: 'work' | 'code'): WorkspaceProject | undefined {
  return list.projects.find(p => p.members.some(m => {
    if (m.kind === 'lifeos') return kind === 'work' && row.lifeosProjectId === m.ref
    return kind === 'code' && (row.linkId === m.ref || (host === list.host && row.id === m.rowId))
  }))
}
