import type { SessionMeta, SessionRepo } from './events'

/**
 * "Does this thread have code, and where?" in one place. A thread's checkouts are its own folder, when it is a code
 * thread, and every repo it opened with `repo_open` (docs/agents/workspace-links.md "A job opens a repo"). A helper
 * works in the checkouts of the thread it helps.
 */
type Opened = Pick<SessionMeta, 'id' | 'openedRepo' | 'openedRepos'>

/** The repos a thread opened itself, the first first. An older row, and any host but the thread's own, holds the first alone. */
export const openedReposOf = (s: Opened): SessionRepo[] =>
  s.openedRepos ?? (s.openedRepo ? [{ ...s.openedRepo, mode: 'write', branch: `tc/link-${s.id}` }] : [])

/** The repos open to a thread: its own, then those of the threads above it. A reviewer reads the commit it was given and nothing else. */
export function reposOpenTo(
  s: Opened & Pick<SessionMeta, 'parentId' | 'agentType'>,
  get: (id: string) => (Opened & Pick<SessionMeta, 'parentId' | 'agentType'>) | null | undefined
): SessionRepo[] {
  const repos: SessionRepo[] = []
  const seen = new Set<string>()
  for (let at: typeof s | null | undefined = s; at && !seen.has(at.id) && at.agentType !== 'reviewer'; at = at.parentId ? get(at.parentId) : null) {
    seen.add(at.id)
    for (const repo of openedReposOf(at)) if (!repos.some((r) => r.cwd === repo.cwd)) repos.push(repo)
  }
  return repos
}

/** What says whether a thread lands a branch. `opensRepo`: a thread of another host, by that host's word. */
export interface LandFacts extends Partial<Pick<Opened, 'openedRepo' | 'openedRepos'>> {
  threadType?: string | null
  scope?: string | null
  opensRepo?: boolean
  /** It works in a folder that is no repo, by the host that runs it (server/plainFolder.ts). */
  noBranch?: boolean
}

/** Whether a job's thread opened a repo to change it, not only to read it. */
export const opensRepo = (s: LandFacts): boolean => s.opensRepo ?? openedReposOf({ ...s, id: '' }).some((r) => r.mode === 'write')

/** A build that lands a branch: a code thread's own, or one in a repo a job's thread opened to change. */
export const landsBranch = (s: LandFacts): boolean =>
  (s.threadType === 'implementation' || s.threadType === 'orchestration') && ((s.scope !== 'work' && !s.noBranch) || opensRepo(s))
