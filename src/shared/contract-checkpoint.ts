import { z } from 'zod'

const SessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]+$/, 'Invalid session id')
/** `repos`: count the repos the thread opened too, and of a job's thread those alone (checkpointRepos.ts). */
const session = z.object({ sessionId: SessionIdSchema, repos: z.boolean().optional() })
const oneOrAll = session.extend({ relative: z.string().nullish() })
const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

/** Per-session undo checkpoints (donor `session_checkpoint_*`). The host
 *  keeps them from its own turns (checkpointTurns.ts) in the thread's cwd;
 *  a caller names the thread only. */
export const CheckpointRequestSchemas = [
  request('checkpoint.status', session),
  request('checkpoint.undo', oneOrAll),
  request('checkpoint.keep', oneOrAll)
] as const

export type CheckpointRequest = z.infer<(typeof CheckpointRequestSchemas)[number]>

export const CheckpointFileSchema = z.object({
  path: z.string(),
  relative: z.string(),
  status: z.string(),
  additions: z.number().int(),
  deletions: z.number().int()
})
export type CheckpointFile = z.infer<typeof CheckpointFileSchema>

export const CheckpointStatusSchema = z.object({
  files: z.array(CheckpointFileSchema),
  /** How many more files the thread changed that Undo leaves as they are, since the person's own work may be in them; absent for none. An
   *  Undo of all counts those that changed while it made its copies. */
  left: z.number().int().optional(),
  /** An Undo's answer alone: the folder on the host with the files as they were just before it, kept 30 days; absent when it wrote over nothing. */
  kept: z.string().optional()
})
export type CheckpointStatus = z.infer<typeof CheckpointStatusSchema>
