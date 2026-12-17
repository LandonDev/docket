import { randomUUID } from 'node:crypto'
import type {
  CatalogChange,
  CatalogProjectKey,
  CatalogWorkspaceKey,
  WorkspaceCatalog
} from '@shared/contract-oneDocket'
import { keyOf, type CatalogKey } from '@shared/oneDocket/identity'
import type { WorkspaceMeta, ProjectMeta } from '@shared/domain'

export interface Sources {
  here: string
  hosts: Set<string>
  workspaces: Pick<WorkspaceMeta, 'id' | 'kind' | 'linkId'>[]
  projects: Pick<ProjectMeta, 'id' | 'workspaceId' | 'lifeosProjectId'>[]
}

type Alias = WorkspaceCatalog['aliases'][number]
type Source = Alias['source']
type Created = CatalogWorkspaceKey | CatalogProjectKey

function reorder<T extends { key: CatalogKey }>(rows: T[], keys: CatalogKey[]): boolean {
  const remaining = new Map(rows.map((row) => [keyOf(row.key), row]))
  if (keys.length !== remaining.size) return false
  for (const [i, key] of keys.entries()) {
    const id = keyOf(key)
    const row = remaining.get(id)
    if (!row) return false
    rows[i] = row
    remaining.delete(id)
  }
  return true
}

// Mutate only the private snapshot just read inside the transaction. A rejected
// edit discards that object, including any IDs allocated during a partial import.
export function edit(
  layout: WorkspaceCatalog,
  change: CatalogChange,
  sources: Sources
): false | true | Created {
  // Even a reorder of an empty list would consume the one setup revision.
  if (layout.revision === 0 && change.type !== 'import') return false
  const { workspaces, projects, aliases } = layout
  const { here, hosts } = sources
  const native = new Map(sources.workspaces.map((w) => [w.id, w]))
  const local = new Map(sources.projects.map((p) => [p.id, p]))
  const bySource = new Map(aliases.map((a) => [keyOf(a.source), a.key]))
  const byKey = new Map(aliases.map((a) => [keyOf(a.key), a.source]))
  function available(source: Source): boolean {
    if (bySource.has(keyOf(source))) return false
    if (source[0] === 'repo' || source[0] === 'project') return true
    if (source[1] !== here) return hosts.has(source[1])
    if (source[0] === 'projectLocal') return local.has(source[2])
    const w = native.get(source[2])
    return !!w && (w.kind === 'work') === (source[0] === 'job')
  }
  function workspace(
    input:
      | Extract<CatalogChange, { type: 'workspace.create' }>
      | Extract<CatalogChange, { type: 'import' }>['workspaces'][number]
  ) {
    const { source, label } = input
    if (source && !available(source)) return false
    const key: CatalogWorkspaceKey = ['workspace', randomUUID()]
    const repoKeys =
      'repoKeys' in input ? input.repoKeys : source && source[0] !== 'job' ? [source] : []
    workspaces.push({ key, label, repoKeys })
    if (source) {
      aliases.push({ source, key })
      bySource.set(keyOf(source), key)
      byKey.set(keyOf(key), source)
    }
    return key
  }
  function project(input: Omit<Extract<CatalogChange, { type: 'project.create' }>, 'type'>) {
    const { source, label, workspaceKey, repoKeys } = input
    if (source) {
      const parent = byKey.get(keyOf(workspaceKey))
      if (!parent || !available(source)) return false
      if (source[0] === 'projectLocal') {
        const [, host, id] = source
        if (parent[0] !== 'repo' && parent[1] !== host) return false
        if (host === here) {
          const p = local.get(id)!
          const w = native.get(p.workspaceId)
          if (
            !w ||
            p.lifeosProjectId ||
            (parent[0] === 'repo'
              ? w.kind === 'work' || parent[1] !== w.linkId
              : parent[2] !== w.id)
          )
            return false
        }
      }
    }
    const key: CatalogProjectKey = ['catalogProject', randomUUID()]
    projects.push({ key, label, workspaceKey, repoKeys: repoKeys ?? [] })
    if (source) {
      aliases.push({ source, key })
      bySource.set(keyOf(source), key)
    }
    return key
  }
  switch (change.type) {
    case 'import':
      if (layout.revision !== 0) return false
      for (const w of change.workspaces) if (!workspace(w)) return false
      for (const p of change.projects) {
        const parent = bySource.get(keyOf(p.parent))
        if (parent?.[0] !== 'workspace' || !project({ ...p, workspaceKey: parent })) return false
      }
      return true
    case 'workspace.create':
      return workspace(change)
    case 'project.create':
      return project(change)
    case 'workspace.order':
      return reorder(workspaces, change.keys)
    case 'project.order':
      return reorder(projects, change.keys)
    case 'workspace.update':
    case 'project.update': {
      const rows = change.type === 'workspace.update' ? workspaces : projects
      const row = rows.find((r) => keyOf(r.key) === keyOf(change.key))
      if (!row) return false
      const host = change.patch.defaultHost
      if (host && host !== here && !hosts.has(host)) return false
      if (
        'workspaceKey' in change.patch &&
        change.patch.workspaceKey &&
        'workspaceKey' in row &&
        byKey.has(keyOf(row.key)) &&
        keyOf(change.patch.workspaceKey) !== keyOf(row.workspaceKey)
      )
        return false
      Object.assign(row, change.patch)
      return true
    }
  }
}
