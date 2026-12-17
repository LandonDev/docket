import { z } from 'zod'

const id = z.string().min(1).max(256)
const revision = z.number().int().safe().nonnegative()
export const ResultRefSchema = z.object({
  host: id,
  sessionId: id,
  seq: z.number().int().safe().positive()
})
export type ResultRef = z.infer<typeof ResultRefSchema>

export const ReviewPinSchema = z.object({
  ref: ResultRefSchema,
  ts: revision,
  available: z.boolean()
})
export const ReviewPinsSchema = z.object({ revision, pins: z.array(ReviewPinSchema) })
export type ReviewPinsSnapshot = z.infer<typeof ReviewPinsSchema>
export const SetReviewPinSchema = z.object({
  ref: ResultRefSchema,
  saved: z.boolean(),
  expectedRevision: revision,
  operationId: id
})
export type SetReviewPin = z.infer<typeof SetReviewPinSchema>
export const ReviewPinAnswerSchema = z.object({
  state: z.enum(['applied', 'conflict', 'unavailable']),
  revision
})
export type ReviewPinAnswer = z.infer<typeof ReviewPinAnswerSchema>

export type ReviewPinsPush = { push: 'review-pins-changed' }

export const ReviewPinsRequestSchemas = [
  z.object({
    id: z.string(),
    method: z.literal('reviewPins.list'),
    params: z.object({ watch: z.boolean().optional() }).optional()
  }),
  z.object({ id: z.string(), method: z.literal('reviewPins.set'), params: SetReviewPinSchema })
] as const
