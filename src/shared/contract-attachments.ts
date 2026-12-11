import { z } from 'zod'
import { ATTACHMENT_CHUNK_BYTES } from './attachmentSizes'

export { ATTACHMENT_CHUNK_BYTES, DEFAULT_ATTACHMENT_MAX_BYTES } from './attachmentSizes'

// Attachments on a remote thread (docs/box.md "Attachments on a remote
// thread"). A file attached on one host (the Mac's disk, a pasted blob) is
// streamed to the host that runs the thread before the turn names it:
// `attachment.begin` → `attachment.chunk` × n (in order, the sender awaits
// each answer: that is the backpressure) → `attachment.commit`, which checks
// size and sha256 and answers the landed path under the thread's attachment
// directory (src/main/server/attachmentDir.ts). `attachment.digest` and
// `attachment.readRange` are how the uploader reads a file on the host it
// lives on without pulling all of it into one frame.

/** base64 of the largest chunk, with room. */
const MAX_CHUNK_B64 = Math.ceil(ATTACHMENT_CHUNK_BYTES / 3) * 4 + 16
/** An upload with no chunk for this long is dropped, its partial file removed. */
export const ATTACHMENT_UPLOAD_TTL_MS = 10 * 60_000

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)

export const AttachmentBeginParamsSchema = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  name: z.string().min(1).max(1024),
  size: z.number().int().min(0),
  mime: z.string().max(255).optional(),
  sha256,
  /** 'workspace': the workspace's folder, real name kept (docs/box.md). */
  into: z.enum(['thread', 'workspace']).optional()
})
export type AttachmentBeginParams = z.infer<typeof AttachmentBeginParamsSchema>

export const AttachmentChunkParamsSchema = z.object({
  uploadId: z.string().min(1).max(100),
  index: z.number().int().min(0),
  dataBase64: z.string().max(MAX_CHUNK_B64)
})
export type AttachmentChunkParams = z.infer<typeof AttachmentChunkParamsSchema>

// Answers, as zod so the Swift generator (scripts/gen-swift-contract.ts)
// emits them; the interfaces are the inferred shapes.

export const AttachmentBeginAnswerSchema = z.object({
  uploadId: z.string(),
  /** The chunk size the host expects (raw bytes, the last chunk may be shorter). */
  chunkBytes: z.number().int()
})
export type AttachmentBeginAnswer = z.infer<typeof AttachmentBeginAnswerSchema>

export const AttachmentChunkAnswerSchema = z.object({
  /** Bytes the host holds so far. */
  received: z.number().int()
})
export type AttachmentChunkAnswer = z.infer<typeof AttachmentChunkAnswerSchema>

/** What `attachment.commit` answers: an events `Attachment` plus its size. */
/** The kind a file of this mime is: a picture, a sound or any other file. */
export const attachmentKindOf = (mime: string | undefined): 'image' | 'audio' | 'file' =>
  mime?.startsWith('image/') ? 'image' : mime?.startsWith('audio/') ? 'audio' : 'file'

/**
 * A sound a window sent as kind `file` is kind `audio` by its mime: a window sends `file`, which every host takes,
 * and the host that knows the kind stamps it (the row and the driver read it).
 */
export function withAudioKind<A extends { kind: string; mime?: string }>(list: A[]): A[] {
  return list.map((a) => (a.kind === 'file' && attachmentKindOf(a.mime) === 'audio' ? { ...a, kind: 'audio' } : a))
}

export const CommittedAttachmentSchema = z.object({
  path: z.string(),
  name: z.string(),
  mime: z.string().optional(),
  kind: z.enum(['image', 'file', 'audio']),
  size: z.number().int()
})
export type CommittedAttachment = z.infer<typeof CommittedAttachmentSchema>

export const AttachmentSettingsSchema = z.object({
  maxBytes: z.number().int(),
  chunkBytes: z.number().int()
})
export type AttachmentSettings = z.infer<typeof AttachmentSettingsSchema>

export interface AttachmentDigest {
  size: number
  sha256: string
}

export interface AttachmentRange {
  dataBase64: string
  /** The file's whole size, so the reader knows when it is done. */
  size: number
}

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const AttachmentRequestSchemas = [
  /** → AttachmentBeginAnswer. Refused when `size` is over the host's `attachment.maxBytes`. */
  request('attachment.begin', AttachmentBeginParamsSchema),
  /** → AttachmentChunkAnswer. `index` must be the next one; anything else is refused. */
  request('attachment.chunk', AttachmentChunkParamsSchema),
  /** → CommittedAttachment. Size and sha256 must match what `begin` declared. */
  request('attachment.commit', z.object({ uploadId: z.string().min(1).max(100) })),
  /** → null. Drops the upload and its partial file. */
  request('attachment.abort', z.object({ uploadId: z.string().min(1).max(100) })),
  /** → AttachmentDigest of a file on this host (the uploader's sha256 for `begin`). */
  request('attachment.digest', z.object({ path: z.string().min(1).max(4096) })),
  /** → AttachmentRange: raw bytes [offset, offset + length) of a file on this host. */
  request(
    'attachment.readRange',
    z.object({
      path: z.string().min(1).max(4096),
      offset: z.number().int().min(0),
      length: z.number().int().min(1).max(ATTACHMENT_CHUNK_BYTES)
    })
  ),
  /** → AttachmentSettings. */
  request('attachment.settings', z.object({}).optional()),
  /** → AttachmentSettings. `maxBytes` null puts back the default. */
  request('attachment.settings.set', z.object({ maxBytes: z.number().int().min(1).nullable() }))
] as const
