import type { SessionBatchResult } from '@shared/contract'
import type { SessionMeta } from '@shared/events'

/** What `session.batch` does to each thread, in the registry's own words.
 *  `continueLimit` and `continueAsFallback` are the limits strip's presses
 *  (src/shared/limitStrip.ts): the given threads stopped on a usage limit
 *  go on, as they are or as Opus 5.5. */
export type SessionBatchAction = 'pause' | 'resume' | 'stop' | 'unqueue' | 'archive' | 'continueLimit' | 'continueAsFallback'

export const SESSION_BATCH_ACTIONS: readonly SessionBatchAction[] = ['pause', 'resume', 'stop', 'unqueue', 'archive', 'continueLimit', 'continueAsFallback']

/** Why `unqueue` (a Stop confirmed as "remove from the queue") left a thread alone: it started first. */
export const QUEUE_LEFT_BEHIND = 'It started before it could leave the queue, so it was left running'

/** How many per-session calls run at once. */
export const SESSION_BATCH_WIDTH = 4

/** The unarchived root threads of a master's batch, oldest first: what a
 *  pause or resume of the master cascades to (CLAUDE.md "Master threads").
 *  Stop stays per thread. */
export function batchChildIds(
  sessions: readonly Pick<SessionMeta, 'id' | 'parentId' | 'masterId' | 'archived' | 'createdAt'>[],
  masterId: string
): string[] {
  return sessions
    .filter((s) => s.masterId === masterId && !s.parentId && !s.archived && s.id !== masterId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((s) => s.id)
}

export type SessionBatchDeps = {
  /** The visible root of a thread: a subagent follows its parent. */
  rootOf: (sessionId: string) => string
  /** The per-session call for each action; the registry's own methods.
   *  `given` are the ids asked for under this root, for an action that
   *  acts on those threads alone. */
  run: (action: SessionBatchAction, rootId: string, given: readonly string[]) => Promise<void>
  /** Optional: release a thread's worktree, simulator and the like after
   *  an archive. Called only when the caller asked (`cleanup`). */
  cleanup?: (rootId: string) => Promise<void>
  width?: number
}

/**
 * The ids as the batch attempts them: each mapped to its root, in the
 * order given, each root once, with the ids given under it. Fifteen
 * subagents of one thread are one pause, not fifteen.
 */
export function batchByRoot(ids: readonly string[], rootOf: (id: string) => string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const id of ids) {
    let root: string
    try {
      root = rootOf(id)
    } catch {
      root = id
    }
    const given = out.get(root)
    if (!given) out.set(root, [id])
    else if (!given.includes(id)) given.push(id)
  }
  return out
}

/**
 * Run one action over many threads: at most `width` calls in flight, each
 * started in the order given, every outcome kept per id. A failure never
 * stops the rest; the caller reads `failed` for the toast.
 */
export async function runSessionBatch(
  action: SessionBatchAction,
  ids: readonly string[],
  deps: SessionBatchDeps,
  options: { cleanup?: boolean } = {}
): Promise<SessionBatchResult> {
  const given = batchByRoot(ids, deps.rootOf)
  const attempted = [...given.keys()]
  const width = Math.max(1, deps.width ?? SESSION_BATCH_WIDTH)
  const succeeded: string[] = []
  const failed: SessionBatchResult['failed'] = []
  const outcomes = new Map<string, string | null>()
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < attempted.length) {
      const id = attempted[next++]
      try {
        await deps.run(action, id, given.get(id) ?? [id])
        if (action === 'archive' && options.cleanup && deps.cleanup) await deps.cleanup(id)
        outcomes.set(id, null)
      } catch (error) {
        outcomes.set(id, error instanceof Error ? error.message : String(error))
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, attempted.length) }, worker))
  for (const id of attempted) {
    const error = outcomes.get(id)
    if (error === null) succeeded.push(id)
    else failed.push({ sessionId: id, error: error ?? 'not attempted' })
  }
  return { attempted, succeeded, failed }
}
