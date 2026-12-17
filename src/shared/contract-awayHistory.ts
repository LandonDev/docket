import { z } from 'zod'
import { AwayNoticeSchema } from './events'
import { ThreadTypeSchema } from './domain'

export const AWAY_HISTORY_FEATURE = 'away.history'
const cursor = z.object({
  sessionId: z.string().min(1),
  seq: z.number().int().positive(),
  ts: z.number().int().nonnegative().max(8640000000000000)
})
export type AwayCursor = z.infer<typeof cursor>
export const AwayHistoryPage = z.object({
  host: z.string().min(1),
  rows: z.array(
    cursor.extend({
      away: AwayNoticeSchema,
      title: z.string(),
      workspace: z.string().nullable(),
      project: z.string().nullable(),
      threadType: ThreadTypeSchema.nullable().catch(null),
      model: z.string(),
      provider: z.string()
    })
  ),
  next: cursor.nullable()
})
export type AwayHistoryRow = z.infer<typeof AwayHistoryPage>['rows'][number]
export const AwayHistoryRequest = z.object({
  id: z.string(),
  method: z.literal('away.history'),
  params: z.object({ before: cursor.optional() })
})
