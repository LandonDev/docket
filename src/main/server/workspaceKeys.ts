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

/** A thread's workspace key by this host's word; `sweep` reads the rows and links once, for one pass over many threads. */
export interface WorkspaceKeys {
  (thread: KeyThread): string | undefined
  /** One reading for a single synchronous pass: never kept past it, or a link change would go unseen. */
  sweep(): (thread: KeyThread) => string | undefined
}

const keyBy = (source: WorkspaceKeySource): ((thread: KeyThread) => string | undefined) => (thread) => {
  const workspaceId = thread.projectId ? source.projectWorkspace(thread.projectId) : (thread.workspaceId ?? null)
  if (thread.projectId && !workspaceId) return undefined
  return threadWorkspaceKey({ ...thread, workspaceId }, source.environmentId, source.workspaces(), source.links())
}

/**
 * The key of a thread's workspace as this host reads it now (@shared/workspaceKey, the window's rule). The
 * thread's workspace is its project's, else its own row's: a project that is gone names no workspace, and so
 * no key. Nothing is kept between asks: a link made or removed moves the answer at the next one.
 */
export function workspaceKeysOf(source: WorkspaceKeySource): WorkspaceKeys {
  const sweep = (): ((thread: KeyThread) => string | undefined) => {
    const rows = source.workspaces()
    const links = source.links()
    const projects = new Map<string, string | null>()
    return keyBy({
      environmentId: source.environmentId,
      workspaces: () => rows,
      links: () => links,
      projectWorkspace: (id) => {
        if (!projects.has(id)) projects.set(id, source.projectWorkspace(id))
        return projects.get(id) ?? null
      }
    })
  }
  return Object.assign(keyBy(source), { sweep })
}

/** The keys over a host's store and its link rows, as server/index.ts wires them. */
export const storeWorkspaceKeys = (
  store: { listWorkspaces(): readonly KeyRow[]; getProject(id: string): { workspaceId: string } | null | undefined },
  environmentId: string,
  links: () => readonly KeyLink[]
): WorkspaceKeys =>
  workspaceKeysOf({ environmentId, workspaces: () => store.listWorkspaces(), links, projectWorkspace: (id) => store.getProject(id)?.workspaceId ?? null })

/**
 * The key of one of this host's workspaces as its threads read it now: what `away.get` answers a window that
 * names a workspace, so the window sets the record the threads ask. A repo linked to a job answers the job's (its
 * oldest link's); null for a row this host does not hold, and before the keys are wired.
 */
export const placeKeyOf = (keys: ((thread: KeyThread) => string | undefined) | null, workspaceId: string): string | null => keys?.({ workspaceId }) ?? null
