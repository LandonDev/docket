// A workspace's key: one name for a workspace on every computer, computed the same way by a host (from its own
// rows and the link rows it holds) and by the window (from every computer's rows). No zod and no imports: both
// the window's first paint and the host read it. The window's tabs are built from these parts
// (renderer oneDocket/identity); a host asks `threadWorkspaceKey` (server/workspaceKeys.ts).
//
//   code:<linkId>          a repo linked across computers (the oldest copy holding the stamp on each computer)
//   code:<host>:<id>       a repo on one computer
//   job:<sector>           a job
//   job:<host>:<id>        a job with no sector
//   chats | workChats      threads outside every workspace

export const CHATS_KEY = 'chats'
export const WORK_CHATS_KEY = 'workChats'

/** A workspace row, as much of it as its key needs. `kind` absent is a repo. */
export interface KeyRow {
  id: string
  kind?: string | null
  linkId?: string | null
  sector?: string | null
  createdAt: number
}

/** A link row, as much of it as the key needs (WorkspaceLink, @shared/contract-work-links). */
export interface KeyLink {
  id: string
  workHost: string
  workWorkspaceId: string
  workSector?: string | null
  codeHost: string
  codeWorkspaceId: string
  codeLinkId?: string | null
  madeAt: number
}

/** A thread, as much of it as its workspace's key needs. */
export interface KeyThread {
  workspaceId?: string | null
  /** It has a project: a thread with one and no workspace is filed nowhere yet. */
  projectId?: string | null
  scope?: string | null
  /** The job it started from, across a link (`sessions.link_from`). */
  linkFrom?: { host: string; workspaceId: string } | null
}

export const chatKey = (scope: string | null | undefined): typeof CHATS_KEY | typeof WORK_CHATS_KEY => (scope === 'work' ? WORK_CHATS_KEY : CHATS_KEY)

export const soloCodeKey = (host: string, id: string): `code:${string}` => `code:${host}:${id}`

export const jobKeyOf = (row: Pick<KeyRow, 'id' | 'sector'>, host: string): `job:${string}` => (row.sector ? `job:${row.sector}` : `job:${host}:${row.id}`)

const isJob = (row: Pick<KeyRow, 'kind'>): boolean => row.kind === 'work'

/** Links in the one order every computer agrees on: oldest first, then by id. */
export const byLinkAge = <L extends Pick<KeyLink, 'id' | 'madeAt'>>(a: L, b: L): number => a.madeAt - b.madeAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Whether a repo holds its link stamp on its computer: the oldest of that computer's repos with the stamp. A
 *  younger copy on the same computer stands alone. `rows` are that computer's. */
export function holdsStamp(row: KeyRow, rows: readonly KeyRow[]): boolean {
  if (!row.linkId || isJob(row)) return false
  for (const other of rows) {
    if (other === row || isJob(other) || other.linkId !== row.linkId || other.id === row.id) continue
    if (other.createdAt < row.createdAt || (other.createdAt === row.createdAt && other.id < row.id)) return false
  }
  return true
}

/** A workspace's own key, before any link to a job. `rows` are its computer's. */
export function ownWorkspaceKey(row: KeyRow, host: string, rows: readonly KeyRow[]): string {
  if (isJob(row)) return jobKeyOf(row, host)
  return holdsStamp(row, rows) ? `code:${row.linkId}` : soloCodeKey(host, row.id)
}

/** The key of the job a link names: its sector's, else its home copy's. */
export const linkJobKey = (link: Pick<KeyLink, 'workHost' | 'workWorkspaceId' | 'workSector'>): `job:${string}` =>
  link.workSector ? `job:${link.workSector}` : `job:${link.workHost}:${link.workWorkspaceId}`

/** The links whose repo is this one, oldest first: the link names this very copy, or the stamp this copy holds. */
export function linksOfRepo<L extends KeyLink>(row: KeyRow, host: string, rows: readonly KeyRow[], links: readonly L[]): L[] {
  if (isJob(row)) return []
  const stamped = holdsStamp(row, rows)
  return links
    .filter((l) => (l.codeHost === host && l.codeWorkspaceId === row.id) || (stamped && !!l.codeLinkId && l.codeLinkId === row.linkId))
    .sort(byLinkAge)
}

/**
 * The key of the workspace a thread belongs to, asked now: links change, so nothing here is kept. A job's thread
 * is its job's. A thread in a repo linked to a job follows the job: the one it started from when that link still
 * stands, else the oldest link's. A repo with no link is its own. A thread outside every workspace is Chats', or
 * Work Chats' when it is a Work thread. `undefined`: a thread filed in a workspace this computer does not hold,
 * or with a project and no workspace. No key is never away.
 */
export function threadWorkspaceKey(thread: KeyThread, host: string, rows: readonly KeyRow[], links: readonly KeyLink[]): string | undefined {
  if (!thread.workspaceId) return thread.projectId ? undefined : chatKey(thread.scope)
  const row = rows.find((r) => r.id === thread.workspaceId)
  if (!row) return undefined
  const owning = linksOfRepo(row, host, rows, links)
  if (!owning.length) return ownWorkspaceKey(row, host, rows)
  const from = thread.linkFrom
  const started = from && owning.find((l) => l.workHost === from.host && l.workWorkspaceId === from.workspaceId)
  return linkJobKey(started || owning[0])
}

/** The kind of workspace a key names: a job and Work Chats are Work's, a repo and Chats are Code's. Anything else is no key. */
export function kindOfKey(key: string | null | undefined): 'code' | 'work' | undefined {
  if (!key) return undefined
  if (key === CHATS_KEY) return 'code'
  if (key === WORK_CHATS_KEY) return 'work'
  if (key.startsWith('code:') && key.length > 5) return 'code'
  if (key.startsWith('job:') && key.length > 4) return 'work'
  return undefined
}
