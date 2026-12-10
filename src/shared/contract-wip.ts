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
//
// Starting the work again on another computer (plan two's N8, startAgain.ts):
//
//   master's host → box  wip.put { ask: 'replace', from, project, thread, by }  → { ok, commit, branch }
//   new host → box       wip.put { ask: 'get', from, project, thread, have,
//                                  getId, part }                                → WipGot
//   old host → box       wip.put { ask: 'state', from, threads }               → { replaced: WipReplaced[] }
//
// `replace` is the point of no return: from it the box answers the old
// thread's next put, and its host's `state` at link-up, with who replaced it,
// and that host stops it. A put of a replaced thread stores nothing.

/** A pack's bytes a call carries, before base64. */
export const WIP_CHUNK_BYTES = 4 * 1024 * 1024
/** The most one snapshot sends; a bigger one is skipped and said in the log. */
export const WIP_PACK_CAP = 64 * 1024 * 1024
/** The commits a sender names for the box to say which it holds. */
export const WIP_CANDIDATES_MAX = 40

/** The notes a put carries, at most (threadNotes caps a thread's notes lower). */
export const WIP_NOTES_MAX = 64_000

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
    data: z.string().max(Math.ceil(WIP_CHUNK_BYTES / 3) * 4 + 4),
    /** HEAD under the snapshot (`commit` itself when nothing was uncommitted), the branch the thread works on, and its notes as they stand: what a start again takes with the work. Absent from an older host. */
    head: sha.optional(),
    branch: z.string().min(1).max(255).optional(),
    notes: z.string().max(WIP_NOTES_MAX).optional()
  }),
  z.object({ ask: z.literal('drop'), from: id, project: id, thread }),
  /** The master's host claims the thread's work for its replacement: `by` is the new thread, where it is to run. */
  z.object({ ask: z.literal('replace'), from: id, project: id, thread, by: z.object({ host: id, thread }) }),
  /** The new thread's host takes the work: `have` names commits it holds (the pack leaves them out), `part` the part
   *  of the pack wanted, `getId` the same across one fetch's parts. */
  z.object({ ask: z.literal('get'), from: id, project: id, thread, have: z.array(sha).max(WIP_CANDIDATES_MAX), getId: id, part: z.number().int().min(0) }),
  /** A host back on its link asks which of the threads it sent were replaced meanwhile. */
  z.object({ ask: z.literal('state'), from: id, threads: z.array(z.object({ project: id, thread })).max(500) })
])
export type WipPutParams = z.infer<typeof WipPutParamsSchema>

/** Who replaced a thread, as the box keeps it. */
export interface WipReplaced {
  thread: string
  by: { host: string; thread: string }
  at: number
}

/** One part of a `get`: the snapshot's commit, HEAD as it was (the commit's parent, or the commit itself when nothing
 *  was uncommitted), the branch and notes it was sent with, and this part of the pack. */
export interface WipGot {
  commit: string
  head: string
  branch: string | null
  notes: string | null
  parts: number
  part: number
  /** base64; empty when `parts` is 0 (the asker holds everything). */
  data: string
}

export const WipRequestSchemas = [z.object({ id: z.string(), method: z.literal('wip.put'), params: WipPutParamsSchema })] as const
