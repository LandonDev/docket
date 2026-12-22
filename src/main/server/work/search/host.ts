import type { SessionSearchHit } from '@shared/contract-m3a'
import type { SessionMeta } from '@shared/events'
import { sessionScopeOf } from '@shared/work/ids'
import { factsOnce, projectJob, scopeFactsOf } from '../scope'
import { rowOf } from '../sessionRow'
import type { WorkPartDeps } from '../ctx'

/**
 * What Work search needs of the host that `WorkCtx` does not carry
 * (docs/agents/work-search.md "Threads"): the Work threads' rows, and the
 * thread index every host already keeps. `searchHostPart` is called once
 * from `buildWorkCtx` with the host's handles; a test hands the sources its
 * own `SearchHost`.
 */

/** A Work thread as search reads it. */
export interface WorkThread {
  id: string
  title: string
  /** its job: the workspace its row or its project names; null: Work Chats */
  workspaceId: string | null
  updatedAt: number
  archived: boolean
  /** a subagent's row: found by its words, never listed by its title */
  child: boolean
}

export interface SearchHost {
  /** The live Work threads, newest first; `archived` the archived ones alone. Never a code thread. */
  threads(archived?: boolean): WorkThread[]
  /** For the hits of one search: a thread as it is now, by id; null for one that carries no job or an unknown id. */
  look(): (id: string) => WorkThread | null
  /**
   * The transcript index and the threads' notes, held to Work threads and to `within` (the threads in reach), one row
   * a thread: best first, the live threads' first; the archived ones fill what room is left, their logs in the cold
   * file read too (an archived thread's rows move there in the background).
   */
  words(query: string, limit: number, within: readonly string[]): Promise<SessionSearchHit[]>
}

/** What the host part is made from: a test passes its own store and rows. */
export interface SearchHostDeps {
  /** The host's rows that carry a job, live or archived: the registry's own filter, so any other row is never read or sorted. */
  sessions(archived: boolean): SessionMeta[]
  session(id: string): SessionMeta | null
  workspaceOfProject(projectId: string): string | null
  /** For one pass over the threads: which job a thread in a repo carries, by its workspace's id (work/scope.ts `projectJob`); null once its link is gone. */
  repoJobs(): (s: SessionMeta) => string | null
  searchEvents(o: { query: string; limit: number; scope: 'work'; perThread: true; sessionIds: readonly string[]; archived?: true }): Promise<{ hits: SessionSearchHit[] }>
}

export function makeSearchHost(deps: SearchHostDeps): SearchHost {
  /** The thread under the job it carries; null for one that carries none, a reviewer among them (as `jobOf` says). */
  const threadOf = (s: SessionMeta, repoJob: (s: SessionMeta) => string | null): WorkThread | null => {
    if (s.agentType === 'reviewer') return null
    if (sessionScopeOf(s) === 'work') return rowFor(s, (s.projectId ? deps.workspaceOfProject(s.projectId) : null) ?? s.workspaceId ?? null)
    const job = repoJob(s)
    return job ? rowFor(s, job) : null
  }
  const rowFor = (s: SessionMeta, workspaceId: string | null): WorkThread => ({
    id: s.id,
    title: s.title,
    workspaceId,
    updatedAt: (s as { updatedAt?: number }).updatedAt ?? (s as { createdAt?: number }).createdAt ?? 0,
    archived: s.archived,
    child: !!s.parentId
  })
  return {
    threads(archived = false) {
      const repoJob = deps.repoJobs()
      return deps
        .sessions(archived)
        .flatMap((s) => threadOf(s, repoJob) ?? [])
        .sort((a, b) => b.updatedAt - a.updatedAt)
    },
    look() {
      const repoJob = deps.repoJobs()
      return (id) => {
        const s = deps.session(id)
        return s ? threadOf(s, repoJob) : null
      }
    },
    // One row a Work thread, its best, among the threads in reach: the index ranks rows and knows no job, and neither
    // one long thread nor another job's many threads may fill the read. The live threads are read first, from the hot
    // file alone; the archived ones fill the room left, with the cold file read too.
    async words(query, limit, within) {
      const gone = (id: string): boolean => !!deps.session(id)?.archived
      const live = within.filter((id) => !gone(id))
      const archived = within.filter(gone)
      const read = async (sessionIds: string[], cap: number, cold: boolean): Promise<SessionSearchHit[]> =>
        sessionIds.length && cap > 0 ? (await deps.searchEvents({ query, limit: cap, scope: 'work', perThread: true, sessionIds, ...(cold ? { archived: true as const } : {}) })).hits : []
      const hits = await read(live, limit, false)
      return [...hits, ...(await read(archived, limit - new Set(hits.map((h) => h.sessionId)).size, true))]
    }
  }
}

let current: SearchHost | null = null

/** The host's handles as the thread sources read them; null before boot. */
export const searchHost = (): SearchHost | null => current
/** A test's own host; null puts back none. */
export const setSearchHost = (host: SearchHost | null): void => void (current = host)

export function searchHostPart(deps: WorkPartDeps): void {
  const { registry, store } = deps
  current = makeSearchHost({
    // Archived threads are their own read: Work Search finds them, marked, only where it needs them (sources/threads.ts).
    sessions: (archived) => registry.listRaw({ archived, job: true, sort: false }),
    session: (id) => rowOf(registry, id),
    workspaceOfProject: (id) => registry.getProject(id)?.workspaceId ?? null,
    repoJobs: () => {
      const facts = factsOnce(scopeFactsOf(registry))
      return (s) => projectJob(facts, s)?.id ?? null
    },
    searchEvents: (o) => store.searchEvents(o)
  })
}
