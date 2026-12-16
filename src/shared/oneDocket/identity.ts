/** Native IDs are local to a host. Only the linker can stamp a cross-host ID. */
export type WorkspaceRef = { host: string; workspaceId: string }
export type ProjectRef = WorkspaceRef & { projectId: string }

export type RepoKey = readonly ['repo', string] | readonly ['repoLocal', string, string]
export type JobKey = readonly ['job', string, string]
export type NativeWorkspaceKey = JobKey | RepoKey
export type NativeProjectKey =
  | readonly ['project', RepoKey, string]
  | readonly ['projectLocal', string, string]
  | readonly ['lifeos', string, string, string]
export type WorkspaceKey = NativeWorkspaceKey | readonly ['workspace', string]
export type ProjectKey = NativeProjectKey | readonly ['catalogProject', string]
export type CatalogKey = WorkspaceKey | ProjectKey

export const keyOf = (key: CatalogKey): string => JSON.stringify(key)
export const workspaceAddress = ({ host, workspaceId }: WorkspaceRef): string =>
  JSON.stringify([host, workspaceId])
export const projectAddress = ({ host, workspaceId, projectId }: ProjectRef): string =>
  JSON.stringify([host, workspaceId, projectId])

export const isWorkspaceLink = (id: unknown): id is string =>
  typeof id === 'string' && /^wl_[\w-]{1,61}$/.test(id)
export const isProjectLink = (id: unknown): id is string =>
  typeof id === 'string' && /^pl_[\w-]{1,61}$/.test(id)

/** Same tie break as the linker, independent of which computer answers first. */
export function oldestFirst(
  a: { createdAt: number; id: string },
  b: { createdAt: number; id: string }
): number {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}
