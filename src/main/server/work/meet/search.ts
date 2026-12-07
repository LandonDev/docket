import type { ContextChip } from '@shared/work'
import { MENTION_PER_KIND, mentionMatches, type MentionHit } from '@shared/work/mentions'
import type { SearchHit } from '@shared/work/search'
import type { MentionSource, WorkCtx } from '../modules'
import type { SearchSource } from '../search/source'
import { publicOrigin } from './reach'

/**
 * Polls and booking pages in Work search and the composer's `@` (docs/agents/work-meet.md "Search and @"): by his own title, from
 * `meet:list {sector}` for each job in reach, which LifeOS answers for that sector alone. A thread is narrowed to its
 * own job first. A hit opens Scheduling in its job; `at` names the row (`poll:<id>`, `page:<id>`) for Scheduling to
 * open on. Titles and states only: nothing a visitor typed is in `meet:list`.
 */

type PollRow = { _id: string; title: string; state: string; updatedAt?: number; publicId?: string }
type PageRow = { _id: string; title: string; state: string; slug: string; updatedAt?: number }

const POLL_STATE: Record<string, string> = { draft: 'draft', open: 'open', closed: 'closed', picked: 'time picked' }
const PAGE_STATE: Record<string, string> = { draft: 'draft', live: 'live', paused: 'paused', ended: 'ended' }

/** One job's polls and pages, as LifeOS lists them for that sector alone (search and `@` read the same). */
export async function listOf(ctx: Pick<WorkCtx, 'lifeos'>, sector: string): Promise<{ polls: PollRow[]; pages: PageRow[] }> {
  const list = await ctx.lifeos.owner().query<{ polls?: PollRow[]; pages?: PageRow[] } | null>('meet:list', { sector })
  return { polls: list?.polls ?? [], pages: list?.pages ?? [] }
}

/** The rows of a list whose title (a page's address too) holds every word asked, polls first. */
const matching = (list: { polls: PollRow[]; pages: PageRow[] }, text: string): (['poll', PollRow] | ['page', PageRow])[] => [
  ...list.polls.filter((p) => mentionMatches(text, p.title)).map((p) => ['poll', p] as ['poll', PollRow]),
  ...list.pages.filter((p) => mentionMatches(text, p.title, p.slug)).map((p) => ['page', p] as ['page', PageRow])
]

const factOf = (kind: 'poll' | 'page', row: PollRow | PageRow): string =>
  `${kind === 'poll' ? 'Poll' : 'Booking page'}, ${(kind === 'poll' ? POLL_STATE : PAGE_STATE)[row.state] ?? row.state}`

/**
 * What a poll's or a page's chip says to a thread under its line: the kind and his title in quotes, its public address
 * once it is published (a draft has none), and the tool that reads it, by id. His own words and the plain address
 * alone: no visitor's word, no personal link, no key. A thread may put the address in a mail it drafts.
 */
export function meetChipWords(origin: string, kind: 'poll' | 'page', row: PollRow | PageRow): string {
  const state = (kind === 'poll' ? POLL_STATE : PAGE_STATE)[row.state] ?? row.state
  const noun = kind === 'poll' ? 'poll' : 'booking page'
  const address =
    row.state === 'draft' ? null : kind === 'poll' ? ((row as PollRow).publicId ? `${origin}/p/${(row as PollRow).publicId}` : null) : `${origin}/b/${(row as PageRow).slug}`
  const read = kind === 'poll' ? `Read it with meet_report, poll ${row._id}.` : `Read it with meet_bookings, page ${row._id}.`
  // A line each: the address ends its own line, so no mark after it is taken for part of it.
  return [`The ${noun} “${row.title}”, ${state}.`, address ? `Its public address: ${address}` : 'It is not published, so it has no public address yet.', read].join('\n')
}

/** A poll's or a page's chip: `Work meet poll:<id>` or `page:<id>`, his title its label. */
export function meetChip(origin: string, kind: 'poll' | 'page', row: PollRow | PageRow): ContextChip {
  return { kind: 'meet', label: row.title, ref: { at: 'work', pillar: 'meet', id: `${kind}:${row._id}` }, excerpt: meetChipWords(origin, kind, row) }
}

/** The hit for one row of a job's list. */
export function meetHit(kind: 'poll' | 'page', row: PollRow | PageRow, workspaceId: string): SearchHit {
  return {
    key: `meet:${kind}:${row._id}`,
    kind: 'meet',
    title: row.title,
    detail: factOf(kind, row),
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
      for (const [kind, row] of matching(await listOf(ctx, sector), ask.text)) hits.push(meetHit(kind, row, workspaceId))
    }
    return hits.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, ask.limit + 1)
  }
}

/**
 * Polls and booking pages in the composer's `@`, as Microsoft forms' are: a Work thread of a job reaches its own job's
 * alone (`mentionReachOf`), drafts too, so a thread can be asked to work on one; a Work Chat and a code thread none.
 * Newest first, `MENTION_PER_KIND` rows.
 */
export const meetMentions: MentionSource = {
  kind: 'meet',
  lifeos: true,
  async search(text, reach, ctx) {
    if (!reach.work || !reach.workspaceId || reach.sectors === 'all') return []
    const sector = reach.sectors[0]
    if (!sector) return []
    const origin = publicOrigin(ctx)
    return matching(await listOf(ctx, sector), text)
      .sort(([, a], [, b]) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .slice(0, MENTION_PER_KIND)
      .map(([kind, row]): MentionHit => ({ chip: meetChip(origin, kind, row), detail: factOf(kind, row), ...(row.updatedAt !== undefined ? { at: row.updatedAt } : {}) }))
  }
}
