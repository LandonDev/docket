import { z } from 'zod'
import { COPY_ID, COPY_LIMIT, PIECE_BYTES } from './copyThere'

// Open on… and Copy to… another computer (shared/copyThere.ts, lane N6).

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

const copyId = z.string().regex(COPY_ID)

export const CopyThereRequestSchemas = [
  /** → null: this computer's Docket opens a thread (its id, its host's env id) or a file under ~/Docket/Received in a window of its own. */
  request(
    'ui.open',
    z.object({
      thread: z.object({ id: z.string().min(1).max(200), host: z.string().min(1).max(200) }).optional(),
      received: z.string().min(1).max(4096).optional()
    })
  ),
  /** → { data, size }: a piece of a file on this computer, base64, for a copy its own window sends elsewhere. Local alone. */
  request('copy.read', z.object({ path: z.string().min(1).max(4096), offset: z.number().int().min(0), length: z.number().int().min(1).max(PIECE_BYTES) })),
  /** → CopyPieceResult: one piece of a copy, in order from offset 0. */
  request(
    'copy.piece',
    z.object({
      copy: copyId,
      name: z.string().min(1).max(1024),
      size: z.number().int().min(0).max(COPY_LIMIT),
      offset: z.number().int().min(0),
      data: z.string().max(Math.ceil(PIECE_BYTES / 3) * 4)
    })
  ),
  /** → HeldCopy[]: copies waiting on this computer (the giver) for his press. */
  z.object({ id: z.string(), method: z.literal('copy.held'), params: z.object({}).optional() }),
  /** → { path }: his press on a held copy; `path` where it landed, null when discarded. */
  request('copy.decide', z.object({ copy: copyId, keep: z.boolean() }))
] as const
