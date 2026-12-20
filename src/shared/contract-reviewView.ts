/**
 * A thread's review as its panel draws it (docs/agents/reviews.md): the row's summary (contract-reviews.ts
 * `ReviewSummary`) with every round of it, each round's seats in the summary's shape. Both sources answer it: a review
 * the host keeps (reviews/engine.ts, its rounds mapped by reviews/list.ts `viewOf`) and slice 1's read of the rounds
 * the host records (reviews/fromRounds.ts), where a round may have no verdict and a seat no score.
 */
import { z } from 'zod'
import { REVIEW_ASKERS, ROUND_VERDICTS, ReviewSummarySchema, type ReviewSummary } from './contract-reviews'

const at = z.number().int().nonnegative()

/** One reviewer in one round, as a row and the panel say it. */
export const ReviewSeatViewSchema = ReviewSummarySchema.shape.seats.element
export type ReviewSeatView = z.infer<typeof ReviewSeatViewSchema>

/** Who asked for a read. */
export type ReviewAsker = (typeof REVIEW_ASKERS)[number]
/** What a round said. */
export type ReviewVerdict = (typeof ROUND_VERDICTS)[number]

export const ReviewRoundViewSchema = z.object({
  n: z.number().int().positive(),
  by: z.enum(REVIEW_ASKERS),
  /** The kind of read: `council`, `sol-loop`, `reviewer`, `merge` from the record; a recipe's name from a kept review. */
  recipe: z.string(),
  beganAt: at,
  /** When the last reviewer answered; null while it is read. */
  readEndedAt: at.nullable(),
  /** When the fixes after it ended; null while they go on, and where there were none. */
  fixedAt: at.nullable(),
  /** How long the read and its fixes took, in ms, where known. */
  readMs: at.nullable(),
  fixMs: at.nullable(),
  verdict: z.enum(ROUND_VERDICTS).nullable(),
  seats: z.array(ReviewSeatViewSchema),
  /** How many findings it raised, where a count is known. */
  findings: z.number().int().nonnegative().nullable()
})
export type ReviewRoundView = z.infer<typeof ReviewRoundViewSchema>

/** A review whole for its panel: its summary and every round, oldest first. */
export const ReviewViewSchema = ReviewSummarySchema.extend({ rounds: z.array(ReviewRoundViewSchema) })
export type ReviewView = ReviewSummary & { rounds: ReviewRoundView[] }

/** `reviews.view`: a thread's newest review with its rounds, from the host that runs it; null with none. */
export const ReviewViewRequestSchemas = [
  z.object({ id: z.string(), method: z.literal('reviews.view'), params: z.object({ sessionId: z.string().min(1).max(256) }) })
] as const
