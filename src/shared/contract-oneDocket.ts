import { z } from 'zod'
import { isProjectLink, isWorkspaceLink, keyOf } from './oneDocket/identity'

const id = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^\s/\\\x00-\x1f]+$/)
export const CatalogHostSchema = z.string().regex(/^env_[A-Za-z0-9_-]{22}$/)
const host = CatalogHostSchema
const repo = z.union([
  z.tuple([z.literal('repo'), id.refine(isWorkspaceLink)]),
  z.tuple([z.literal('repoLocal'), host, id])
])
const workspace = z.tuple([z.literal('workspace'), id])
const project = z.tuple([z.literal('catalogProject'), id])
const nativeWorkspace = z.union([repo, z.tuple([z.literal('job'), host, id])])
// Keep account-scoped LifeOS cards in the live sector feed. Never persist their names.
const nativeProject = z.union([
  z.tuple([z.literal('projectLocal'), host, id]),
  z.tuple([z.literal('project'), repo, id.refine(isProjectLink)])
])
const label = z.string().trim().min(1).max(500)
const revision = z.number().int().nonnegative().safe()
const page = z.enum([
  'mail',
  'messages',
  'tasks',
  'projects',
  'agenda',
  'prep',
  'scheduling',
  'people',
  'money',
  'files',
  'forms',
  'templates',
  'plays',
  'routines',
  'changes',
  'place:today',
  'place:projects',
  'place:review'
])
const pages = z
  .array(page)
  .max(32)
  .refine((xs) => new Set(xs).size === xs.length)
const repoKeys = z
  .array(repo)
  .max(500)
  .refine((xs) => new Set(xs.map(keyOf)).size === xs.length)
const common = {
  label,
  archived: z.boolean().optional(),
  defaultHost: host.nullable().optional(),
  repoKeys: repoKeys.optional()
}
const workspaceFields = {
  ...common,
  pinnedPages: pages.optional(),
  favorites: pages.optional(),
  defaultPage: page.nullable().optional()
}
const projectFields = { ...common, workspaceKey: workspace }
const workspaceRow = z.strictObject({ key: workspace, ...workspaceFields })
const projectRow = z.strictObject({ key: project, ...projectFields })
const alias = z.union([
  z.strictObject({ source: nativeWorkspace, key: workspace }),
  z.strictObject({ source: nativeProject, key: project })
])
export const WorkspaceCatalogSchema = z.strictObject({
  version: z.literal(1),
  revision,
  workspaces: z.array(workspaceRow).max(5000),
  projects: z.array(projectRow).max(20000),
  aliases: z.array(alias).max(50000)
})
export type WorkspaceCatalog = z.infer<typeof WorkspaceCatalogSchema>
export type CatalogWorkspaceKey = WorkspaceCatalog['workspaces'][number]['key']
export type CatalogProjectKey = WorkspaceCatalog['projects'][number]['key']
export type CatalogPage = z.infer<typeof page>

const nonempty = (patch: object) => Object.values(patch).some((v) => v !== undefined)
export const CatalogChangeSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('import'),
    workspaces: z.array(z.strictObject({ source: nativeWorkspace, label, repoKeys })).max(5000),
    projects: z
      .array(z.strictObject({ source: nativeProject, label, parent: nativeWorkspace, repoKeys }))
      .max(20000)
  }),
  z.strictObject({
    type: z.literal('workspace.create'),
    label,
    source: nativeWorkspace.optional()
  }),
  z.strictObject({
    type: z.literal('project.create'),
    label,
    source: nativeProject.optional(),
    workspaceKey: workspace,
    repoKeys: repoKeys.optional()
  }),
  z.strictObject({
    type: z.literal('workspace.update'),
    key: workspace,
    patch: z.strictObject(workspaceFields).partial().refine(nonempty)
  }),
  z.strictObject({
    type: z.literal('project.update'),
    key: project,
    patch: z.strictObject(projectFields).partial().refine(nonempty)
  }),
  z.strictObject({ type: z.literal('workspace.order'), keys: z.array(workspace).max(5000) }),
  z.strictObject({ type: z.literal('project.order'), keys: z.array(project).max(20000) })
])
export type CatalogChange = z.infer<typeof CatalogChangeSchema>
export const CatalogOperationSchema = z.strictObject({
  baseRevision: revision,
  operationId: id,
  change: CatalogChangeSchema
})
export type CatalogOperation = z.infer<typeof CatalogOperationSchema>
export const CatalogReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    revision: revision.positive(),
    key: z.union([workspace, project]).optional()
  }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum(['conflict', 'reused', 'invalid', 'denied', 'unsupported'])
  })
])
export type CatalogReply = z.infer<typeof CatalogReplySchema>
export const WorkspaceCatalogRequests = [
  z.object({
    id: z.string(),
    method: z.literal('workspaceCatalog.get'),
    params: z.strictObject({ watch: z.boolean().optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('workspaceCatalog.apply'),
    params: CatalogOperationSchema
  })
] as const

// Cross-row constraints apply both before committing and after reading the wire.
export function validGraph(layout: WorkspaceCatalog): boolean {
  const { workspaces, projects, aliases } = layout
  if (!layout.revision && (workspaces.length || projects.length || aliases.length)) return false
  const parents = new Map(workspaces.map((w) => [keyOf(w.key), new Set(w.repoKeys?.map(keyOf))]))
  const children = new Map(projects.map((p) => [keyOf(p.key), p]))
  if (parents.size !== workspaces.length || children.size !== projects.length) return false
  const sources = new Map<string, string>()
  const targets = new Set<string>()
  for (const { source, key } of aliases) {
    const from = keyOf(source)
    const to = keyOf(key)
    if (sources.has(from) || targets.has(to)) return false
    sources.set(from, to)
    targets.add(to)
    if (key[0] === 'workspace' ? !parents.has(to) : !children.has(to)) return false
    if ((source[0] === 'repo' || source[0] === 'repoLocal') && !parents.get(to)?.has(from))
      return false
  }
  for (const members of parents.values()) {
    for (const member of members) if (!sources.has(member)) return false
  }
  for (const row of projects) {
    const members = parents.get(keyOf(row.workspaceKey))
    if (!members || row.repoKeys?.some((repo) => !members.has(keyOf(repo)))) return false
  }
  for (const { source, key } of aliases) {
    if (key[0] !== 'catalogProject') continue
    const parent = keyOf(children.get(keyOf(key))!.workspaceKey)
    if (!targets.has(parent)) return false
    if (source[0] === 'project' && sources.get(keyOf(source[1])) !== parent) return false
  }
  return true
}
