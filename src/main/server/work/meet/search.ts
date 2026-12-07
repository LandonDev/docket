import { mentionMatches } from '@shared/work/mentions'
import type { SearchHit } from '@shared/work/search'
import type { WorkCtx } from '../modules'
import type { SearchSource } from '../search/source'

/**
 * Polls and booking pages in Work search (docs/agents/work-meet.md "Search"): by his own title, from
 * `meet:list {sector}` for each job in reach, which LifeOS answers for that sector alone. A thread is narrowed to its
 * own job first. A hit opens Scheduling in its job; `at` names the row (`poll:<id>`, `page:<id>`) for Scheduling to
 * open on. Titles and states only: nothing a visitor typed is in `meet:list`.
 */

type PollRow = { _id: string; title: string; state: string; updatedAt?: number; publicId?: string }
type PageRow = { _id: string; title: string; state: string; slug: string; updatedAt?: number }

const POLL_STATE: Record<string, string> = { draft: 'draft', open: 'open', closed: 'closed', picked: 'time picked' }
const PAGE_STATE: Record<string, string> = { draft: 'draft', live: 'live', paused: 'paused', ended: 'ended' }

/** The hit for one row of a job's list. */
export function meetHit(kind: 'poll' | 'page', row: PollRow | PageRow, workspaceId: string): SearchHit {
  const state = (kind === 'poll' ? POLL_STATE : PAGE_STATE)[row.state] ?? row.state
  return {
    key: `meet:${kind}:${row._id}`,
    kind: 'meet',
    title: row.title,
    detail: `${kind === 'poll' ? 'Poll' : 'Booking page'}, ${state}`,
    ...(row.updatedAt !== undefined ? { at: row.updatedAt } : {}),
    workspaceId,
    open: { to: 'view', view: 'scheduling', with: { at: `${kind}:${row._id}` } }
  }
}

export const meetSearch: SearchSource = {
  kind: 'meet',
  label: 'Polls and booking pages',
  tier: 'network',
  lifeos: true,
  async search(ask, ctx: WorkCtx) {
    // A thread reaches its own job alone; his window and a Work Chat every job in reach.
    const scope = ask.by.kind === 'model' && ask.by.sessionId ? ctx.scopeOf(ask.by.sessionId) : null
    const jobs = ask.reach.workspaces.filter((w) => w.sector && (!scope?.workspaceId || w.id === scope.workspaceId))
    const sectors = new Map<string, string>()
    for (const job of jobs) if (job.sector && !sectors.has(job.sector)) sectors.set(job.sector, job.id)
    const hits: SearchHit[] = []
    for (const [sector, workspaceId] of sectors) {
      if (ask.signal.aborted) break
      const list = await ctx.lifeos.owner().query<{ polls?: PollRow[]; pages?: PageRow[] } | null>('meet:list', { sector })
      for (const poll of list?.polls ?? []) if (mentionMatches(ask.text, poll.title)) hits.push(meetHit('poll', poll, workspaceId))
      for (const page of list?.pages ?? []) if (mentionMatches(ask.text, page.title, page.slug)) hits.push(meetHit('page', page, workspaceId))
    }
    return hits.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, ask.limit + 1)
  }
}
