/**
 * A workspace's reviews over time, for One Docket's Reviews page (docs/agents/reviews.md "The Reviews page"): every
 * review of its threads, archived builds too, each with its rounds and its build. Both sources answer it, as
 * `reviews.list` does: the reviews the host keeps, and the ones read back from its recorded rounds.
 */
import { z } from 'zod'
import { WORK_KINDS } from './contract-reviews'
import { ReviewViewSchema, type ReviewView } from './contract-reviewView'

/** What the page reads of a review's build beside its rounds. */
export const ReviewBuildSchema = z.object({
  /** The reviewed thread's title. */
  title: z.string().optional(),
  /** The model that built it: a kept review's own record, else the thread's model. */
  builder: z.object({ provider: z.string(), model: z.string() }).optional(),
  /** A kept review's kind of work; the recorded rounds have none. */
  workKind: z.enum(WORK_KINDS).optional()
})
export type ReviewBuild = z.infer<typeof ReviewBuildSchema>

/** One review as the page reads it: its summary, every round oldest first, and its build. */
export const ReviewHistoryItemSchema = ReviewViewSchema.extend(ReviewBuildSchema.shape)
export type ReviewHistoryItem = ReviewView & ReviewBuild

/** The most reviews one answer lists, and how far back it reads (the forecast's rounds keep 90 days). */
export const REVIEW_HISTORY_LIMIT = 500
export const REVIEW_HISTORY_DAYS = 90

export const ReviewHistoryParamsSchema = z.object({
  /** The workspace on the host asked. */
  workspaceId: z.string().min(1).max(256),
  days: z.number().int().min(1).max(180).optional(),
  limit: z.number().int().min(1).max(REVIEW_HISTORY_LIMIT).optional()
})
export type ReviewHistoryParams = z.infer<typeof ReviewHistoryParamsSchema>

export const ReviewHistorySchema = z.object({ asOf: z.number().int(), reviews: z.array(ReviewHistoryItemSchema) })
export type ReviewHistory = z.infer<typeof ReviewHistorySchema>

/** `reviews.history`: a workspace's reviews, newest first. */
export const ReviewHistoryRequestSchemas = [
  z.object({ id: z.string(), method: z.literal('reviews.history'), params: ReviewHistoryParamsSchema })
] as const
