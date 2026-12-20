/**
 * `reviews.history`: a workspace's reviews for One Docket's Reviews page (docs/agents/reviews.md "The Reviews page"),
 * newest first. The reviews the host keeps (`viewOf`), and those read back from the recorded rounds of threads that
 * have none kept in the window (list.ts), archived threads too, each with its build: the thread's title, the model
 * that built it, and a kept review's kind of work. Reads and never writes.
 */
import type { Review } from '@shared/contract-reviews'
import { REVIEW_HISTORY_DAYS, REVIEW_HISTORY_LIMIT, type ReviewBuild, type ReviewHistory, type ReviewHistoryItem, type ReviewHistoryParams } from '@shared/contract-reviewHistory'
import type { ReviewView } from '@shared/contract-reviewView'
import type { SessionMeta } from '@shared/events'
import { listReviews, viewOf, type ReviewsDeps } from './list'

const DAY = 86_400_000

/** What the page reads of a thread's build. */
const buildOf = (meta: SessionMeta | null): ReviewBuild => (meta ? { title: meta.title, builder: { provider: meta.provider, model: meta.model } } : {})

export function reviewHistory(deps: ReviewsDeps, kept: readonly Review[], params: ReviewHistoryParams): ReviewHistory {
  const now = deps.now()
  const days = params.days ?? REVIEW_HISTORY_DAYS
  const from = now - days * DAY
  const mine: ReviewHistoryItem[] = kept
    .filter((review) => (review.endedAt ?? now) >= from)
    .map((review) => ({
      ...viewOf(review),
      ...buildOf(deps.meta(review.sessionId)),
      builder: { provider: review.builder.provider, model: review.builder.model },
      workKind: review.workKind
    }))
  const has = new Set(mine.map((review) => review.sessionId))
  const recorded = listReviews(deps, { scope: 'workspace', id: params.workspaceId, detail: true, days, archived: true, limit: params.limit ?? REVIEW_HISTORY_LIMIT })
    .reviews.filter((review): review is ReviewView => 'rounds' in review && !has.has(review.sessionId))
    .map((review) => ({ ...review, ...buildOf(deps.meta(review.sessionId)) }))
  const reviews = [...mine, ...recorded].sort((a, b) => b.since - a.since)
  return { asOf: now, reviews: reviews.slice(0, params.limit ?? REVIEW_HISTORY_LIMIT) }
}
