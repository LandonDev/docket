import { holdsStamp, linkJobKey, linksOfRepo, ownWorkspaceKey, threadWorkspaceKey, type KeyLink, type KeyRow, type KeyThread } from '@shared/workspaceKey'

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

/** A workspace row with what Away says of it to a window. */
export interface PlaceRow extends KeyRow {
  name: string
}

/** A link row with the job's name as the link holds it. */
export type PlaceLink = KeyLink & { workName?: string | null }

export interface Place {
  workspaceId: string
  key: string
  name: string
}

/**
 * Every workspace of this host as Away names it now: what `away.get` answers a window that asks for `places`, so
 * the window sets the record the threads read and says the name of the workspace that record is. A repo linked to
 * a job is the job's (its oldest link's, as a thread with no starting job reads): its key is the job's and its
 * name the job's, never the repo's. `may` is the caller's path fence: a row it may not name is left out, and so
 * is a linked repo whose job's row here it may not name.
 */
export function placesOf<Row extends PlaceRow>(
  source: { environmentId: string; workspaces(): readonly Row[]; links(): readonly PlaceLink[] },
  may: (row: Row) => boolean = () => true
): Place[] {
  const rows = source.workspaces()
  const links = source.links()
  const host = source.environmentId
  const places: Place[] = []
  for (const row of rows) {
    if (!may(row)) continue
    const [owner] = linksOfRepo(row, host, rows, links)
    if (!owner) {
      places.push({ workspaceId: row.id, key: ownWorkspaceKey(row, host, rows), name: row.name })
      continue
    }
    const key = linkJobKey(owner)
    const job = rows.find((r) => r.kind === 'work' && ownWorkspaceKey(r, host, rows) === key)
    if (job && !may(job)) continue
    places.push({ workspaceId: row.id, key, name: job?.name ?? owner.workName ?? row.name })
  }
  return places
}

/**
 * The key a workspace's own record is kept under when this host is the one place it lives: a job this host is
 * home to, and a repo of this host alone. Undefined for a repo that holds a link stamp (its other copies keep the
 * key) and for a stand-in. What a removal clears (AwayService.forget): never the record of a job a repo was
 * linked to.
 */
export function soleKeyOf(source: { environmentId: string; workspaces(): readonly (KeyRow & { home?: string | null })[] }, workspaceId: string): string | undefined {
  const rows = source.workspaces()
  const row = rows.find((r) => r.id === workspaceId)
  if (!row || row.home) return undefined
  if (row.kind !== 'work' && holdsStamp(row, rows)) return undefined
  return ownWorkspaceKey(row, source.environmentId, rows)
}
