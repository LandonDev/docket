import { threadOut } from './mastersRules'

/**
 * A master's pass, the one rule every reader counts by (the side column's card and Overview in One Docket, the
 * host's percent for the batch, "Waiting on N of M threads"). A pass begins when a master with nothing live gets a
 * live thread, at its first start or after its batch was all done, and ends when nothing is live. The count of a
 * pass is the threads live now and the threads that came to rest since it began: never the batch's whole history.
 *
 * Where the pass began is the batch's own word when the host gives it (`floor`: when the batch was last all done,
 * batch.ts `doneAt`). With no such word (an older host, a batch that has not rested since) the threads' own times
 * answer: the pass reaches back from the earliest live thread through every thread that rested after it began.
 */
export interface PassThread {
  id: string
  /** not at rest: at work, queued, paused, or asking him */
  live: boolean
  /** at rest with its result: not failed, not stopped */
  done: boolean
  /** when it was made; null where the reader holds no row of it */
  startedAt: number | null
  /** when it last worked, for one at rest */
  restedAt: number | null
}

export interface Pass {
  /** where the count starts; null with no pass on, or none of its threads timed */
  since: number | null
  /** the pass's threads at rest with their result */
  done: number
  /** the pass's threads: 0 with nothing live */
  total: number
  /** every thread of the batch the reader holds */
  all: number
  ids: ReadonlySet<string>
}

export function passOf(threads: readonly PassThread[], floor?: number | null): Pass {
  const ids = new Set<string>()
  for (const t of threads) if (t.live) ids.add(t.id)
  if (!ids.size) return { since: null, done: 0, total: 0, all: threads.length, ids }
  const rested = threads.filter((t) => !t.live && t.restedAt !== null).sort((a, b) => b.restedAt! - a.restedAt!)
  const told = floor ?? null
  let since = told ?? Infinity
  if (told === null) for (const t of threads) if (t.live && t.startedAt !== null) since = Math.min(since, t.startedAt)
  let done = 0
  for (const t of rested) {
    // The batch's own word is the edge: a thread at rest by then belongs to an earlier pass.
    if (told !== null ? t.restedAt! <= told : t.restedAt! < since) break
    ids.add(t.id)
    if (t.done) done++
    if (told === null && t.startedAt !== null) since = Math.min(since, t.startedAt)
  }
  return { since: Number.isFinite(since) ? since : null, done, total: ids.size, all: threads.length, ids }
}

type Timed = { id: string; status: string; createdAt: number; updatedAt: number }

/** A session row as a pass counts it. `live`: the caller's own word where it knows more than the status (a landing
 *  in flight, a subagent at work). */
export function passThread(meta: Timed, live: boolean = threadOut(meta.status)): PassThread {
  return { id: meta.id, live, done: !live && (meta.status === 'done' || meta.status === 'idle'), startedAt: meta.createdAt, restedAt: meta.updatedAt }
}
