import { threadWorkspaceKey, type KeyLink, type KeyRow, type KeyThread } from '@shared/workspaceKey'

/** What a host reads to name a thread's workspace: its own rows and the link rows it holds, each read at the ask. */
export interface WorkspaceKeySource {
  environmentId: string
  workspaces(): readonly KeyRow[]
  /** Every link row this host holds (work/links/rows.ts `allLinks`): its own and its copies. */
  links(): readonly KeyLink[]
  /** A project's workspace; null when the project is gone. */
  projectWorkspace(projectId: string): string | null
}

/**
 * The key of a thread's workspace as this host reads it now (@shared/workspaceKey, the window's rule). The
 * thread's workspace is its project's, else its own row's: a project that is gone names no workspace, and so
 * no key. Nothing is kept between asks: a link made or removed moves the answer at the next one.
 */
export function workspaceKeysOf(source: WorkspaceKeySource): (thread: KeyThread) => string | undefined {
  return (thread) => {
    const workspaceId = thread.projectId ? source.projectWorkspace(thread.projectId) : (thread.workspaceId ?? null)
    if (thread.projectId && !workspaceId) return undefined
    return threadWorkspaceKey({ ...thread, workspaceId }, source.environmentId, source.workspaces(), source.links())
  }
}
