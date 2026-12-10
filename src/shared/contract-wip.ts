import { z } from 'zod'

// Work in progress kept on the box (docs/box.md "Work in progress on the box";
// src/main/server/remote/wipRefs.ts). At each settle of a batch thread with a
// branch of its own, its host commits the tree as it stands on a throwaway
// index and sends what the box lacks as a pack; the box keeps it as
// `refs/docket/wip/<thread>` in one bare mirror a linked project. One method,
// three asks, each only from the socket the sender registered on:
//
//   host → box  wip.put { ask: 'have', from, project, thread, candidates }      → { have: string[] }
//   host → box  wip.put { ask: 'put', from, project, thread, commit, base,
//                         sendId, part, parts, data }                            → { ok, stored }
//   host → box  wip.put { ask: 'drop', from, project, thread }                   → { ok }

/** A pack's bytes a call carries, before base64. */
export const WIP_CHUNK_BYTES = 4 * 1024 * 1024
/** The most one snapshot sends; a bigger one is skipped and said in the log. */
export const WIP_PACK_CAP = 64 * 1024 * 1024
/** The commits a sender names for the box to say which it holds. */
export const WIP_CANDIDATES_MAX = 40

const sha = z.string().regex(/^[0-9a-f]{40}$/)
const id = z.string().min(1).max(200)
/** A thread id as a ref's last part. */
export const WIP_THREAD = /^[A-Za-z0-9_-]{1,120}$/
const thread = z.string().regex(WIP_THREAD)

export const WipPutParamsSchema = z.discriminatedUnion('ask', [
  z.object({ ask: z.literal('have'), from: id, project: id, thread, candidates: z.array(sha).max(WIP_CANDIDATES_MAX) }),
  z.object({
    ask: z.literal('put'),
    from: id,
    project: id,
    thread,
    commit: sha,
    /** The commits the pack leaves out (what the box said it holds): the box checks the pack reaches `commit` from them. */
    base: z.array(sha).max(WIP_CANDIDATES_MAX),
    sendId: id,
    part: z.number().int().min(0),
    parts: z.number().int().min(0).max(Math.ceil(WIP_PACK_CAP / WIP_CHUNK_BYTES)),
    /** base64; empty when `parts` is 0 (the box already holds `commit`). */
    data: z.string().max(Math.ceil(WIP_CHUNK_BYTES / 3) * 4 + 4)
  }),
  z.object({ ask: z.literal('drop'), from: id, project: id, thread })
])
export type WipPutParams = z.infer<typeof WipPutParamsSchema>

export const WipRequestSchemas = [z.object({ id: z.string(), method: z.literal('wip.put'), params: WipPutParamsSchema })] as const
