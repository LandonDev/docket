import type { ProjectList, WorkspaceProject } from './workspaceProjects'

/** A window can resolve a far copy by link or LifeOS id. Local row ids are scoped to the answering host. */
export function projectOfRow(list: ProjectList, host: string, row: {
  id: string; linkId?: string | null; lifeosProjectId?: string | null
}, kind: 'work' | 'code'): WorkspaceProject | undefined {
  return list.projects.find(p => p.members.some(m => {
    if (m.kind === 'lifeos') return kind === 'work' && row.lifeosProjectId === m.ref
    return kind === 'code' && (row.linkId === m.ref || (host === list.host && row.id === m.rowId))
  }))
}
