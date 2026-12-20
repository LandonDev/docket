import { z } from 'zod'
import { AwayStretchSchema, FeedSeenSchema, FeedSummarySchema, TimelineEntrySchema, TimelineKindSchema } from './contract-batch'

/**
 * A master's work log (`batch.log`, src/main/server/batchLog.ts): the batch
 * timeline with five more kinds of line, the one account of the batch that
 * One Docket's master page draws and the master's sister reads. The Swift
 * generator does not read this file: `batch.timeline` answers as before, so
 * the phone and Classic's board see no new kind.
 *
 * - `said`: a turn of the master ended with words to him. `text` is their
 *   first LOG_SAID_CHARS characters (`more` when they were cut) and `seq`
 *   their row on the master's log, where the transcript opens on the rest.
 * - `asked`: a question or an approval opened on the master. `text` is its
 *   title, `seq` its row, `requestId` the card's; `closed` once answered.
 * - `page`: the master rendered a page (`html_render`). `title` is the
 *   page's, `pageId` its id, `seq` the row of the call's answer.
 * - `need`: the master raised a Needs you item, or one was cleared (`on`
 *   false). `text` is its title, `needId` its id.
 * - `plan`: a run plan was proposed or started (`planState`); `planId` is
 *   its record's, `title` its name.
 */
export const LOG_ONLY_KINDS = ['said', 'asked', 'page', 'need', 'plan'] as const
export const LogKindSchema = z.enum([...TimelineKindSchema.options, ...LOG_ONLY_KINDS])
export type LogKind = z.infer<typeof LogKindSchema>

export const LogEntrySchema = TimelineEntrySchema.extend({
  kind: LogKindSchema,
  /** `said`: the words were cut at LOG_SAID_CHARS; the rest is at `seq` in the master's transcript */
  more: z.literal(true).optional(),
  /** `asked`: the card's own id; `closed`, when it was answered */
  requestId: z.string().optional(),
  closed: z.number().int().optional(),
  pageId: z.string().optional(),
  needId: z.string().optional(),
  planId: z.string().optional(),
  planState: z.enum(['proposed', 'started']).optional()
})
export type LogEntry = z.infer<typeof LogEntrySchema>

/** Whether a line is the log's alone: `batch.timeline` never answers it. */
export const logOnly = (kind: string): boolean => (LOG_ONLY_KINDS as readonly string[]).includes(kind)

/**
 * What `batch.log` answers: a page newest first with the `before` that asks
 * for the next older one, and what `batch.timeline` says beside its page
 * (his stretch away, what he has seen, what Summarize archived). `filling`:
 * the host is still reading this master's older turns into `said`, `asked`
 * and `page` lines; a read a moment later holds more.
 */
export const BatchLogSchema = z.object({
  entries: z.array(LogEntrySchema),
  before: z.number().int().nullable(),
  away: AwayStretchSchema.nullable().optional(),
  seen: FeedSeenSchema.optional(),
  summary: FeedSummarySchema.optional(),
  filling: z.literal(true).optional()
})
export type BatchLog = z.infer<typeof BatchLogSchema>

/** How much of the master's closing words a `said` line keeps. */
export const LOG_SAID_CHARS = 400

const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })

export const LogRequestSchemas = [
  // → BatchLog: the master's work log, newest first; `before` (epoch ms, exclusive) is the last answer's, to page back.
  request('batch.log', z.object({ masterId: z.string(), before: z.number().int().optional(), limit: z.number().int().min(1).max(200).optional() }))
] as const
