import type { WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import { ONE_KIND_WITHHELD } from '@shared/work'
import { isWorker } from '../../../worker'
import type { WorkDeps } from '../ctx'
import type { WorkCtx } from '../modules'
import type { JobRepos } from '../repoOpen'
import { marked, scopeFactsOf, workspaceOfSession } from '../scope'
import { rowOf } from '../sessionRow'
import { PLAIN_RETRY_MS } from './plainHere'

/** Why a code thread a job's thread started here has its repo's tools and not its job's yet, and the job's sector. */
export interface LateJob {
  sector: string
  why: string
}

/** The longest pause between two asks for a job that stays away. Each turn of such a thread asks too. */
export const LATE_RETRY_MAX_MS = 10 * 60_000

/**
 * A job that comes late (docs/agents/workspace-links.md "What the kind adds", 1). A job's thread started a thread in a
 * repo while this computer could not confirm the job: the new thread has the repo's tools alone, and its record
 * (sessions.ts `lateJobOf`) outlives a restart. The job is asked for again, here and at each of its turns
 * (`lateJobHere`), by what a start asks now: the home's own word on the link, then his "Keep work and code apart".
 * Confirmed, the thread is a project thread of the job, as one started now would be (`giveLateJob`).
 */
export function mountLateJobs(ctx: WorkCtx, deps: Pick<WorkDeps, 'registry'>, repos: Pick<JobRepos, 'birth'>, hearKind: (job: WorkspaceMeta) => Promise<void>): () => void {
  const { registry } = deps
  const facts = scopeFactsOf(registry)
  const asking = new Map<string, Promise<void>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let pause = PLAIN_RETRY_MS
  let closed = false

  /** The thread while it still waits for its job; else its record goes. */
  const waits = (id: string): SessionMeta | null => {
    const row = rowOf(registry, id)
    if (row && marked(row) && !row.linkFrom!.projectSector) return row
    registry.dropLateJob(id)
    return null
  }

  const confirm = async (id: string): Promise<void> => {
    const late = registry.lateJobOf(id)
    const row = late && waits(id)
    const code = row && workspaceOfSession(facts, row)
    // A worker never takes the job (links/rule.ts ON_WORKER).
    if (!code || row.archived || !ctx.enabled() || isWorker()) return
    try {
      const { from } = await repos.birth(row.linkFrom!, code.id)
      const job = registry.listWorkspaces().find((w) => w.id === from.workspaceId)
      if (job?.sector !== late!.sector) return
      if (job.home) await hearKind(job)
      // He keeps the two apart: a start made now would have the repo's tools alone too.
      if (!ONE_KIND_WITHHELD.includes(late!.sector) && registry.oneKindNow?.(job.id) === false) return
      if (!closed && waits(id)) registry.giveLateJob(id, from)
    } catch {
      // Still away: its record stands, and it is asked for again.
    }
  }

  const ask = (id: string): Promise<void> => {
    const run = asking.get(id) ?? confirm(id).finally(() => asking.delete(id))
    asking.set(id, run)
    return run
  }

  const later = (): void => {
    if (closed || timer || !registry.lateJobIds().length) return
    timer = setTimeout(() => {
      timer = undefined
      pause = Math.min(pause * 2, LATE_RETRY_MAX_MS)
      void Promise.all(registry.lateJobIds().map(ask)).then(later)
    }, pause)
    timer.unref?.()
  }

  registry.lateJobHere = ask
  registry.lateJobKept = () => {
    pause = PLAIN_RETRY_MS
    clearTimeout(timer)
    timer = undefined
    later()
  }
  later()
  return () => {
    closed = true
    clearTimeout(timer)
    registry.lateJobHere = registry.lateJobKept = undefined
  }
}
