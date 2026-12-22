import type { BatchStep, BatchStepSpec, NeedsYou } from './contract-batch'
import type { ClearedNeed, Failure, SessionStatus } from './events'

/** A release only supersedes earlier steps of the same end sequence.
 * Log order need not match the order in the rules. */
export function releaseCovers(specs: readonly BatchStepSpec[], failedId: string, releaseId: string): boolean {
  const failed = specs.findIndex((s) => s.id === failedId)
  const release = specs.findIndex((s) => s.id === releaseId && s.kind === 'release')
  return failed >= 0 && failed < release && specs[failed].when !== 'each-landing'
}

/** The end of each kind of Needs you. Evaluate against current facts, never
 * the age of a notification or an unrelated edit to the thread's title.
 * The session fold drops a verdict on later conversation work. */
export const needEnds = {
  item: (item: NeedsYou, now: number, owner = true, finishedAt?: number | null) =>
    !owner || (item.expiresAt !== undefined && item.expiresAt <= now) || (finishedAt != null && item.at <= finishedAt),
  question: (status: string, agentAsks = false) => status !== 'waiting' && !agentAsks,
  thread: (status: string, archived: boolean, landedAt: number | undefined, at: number, finishedAt?: number | null) =>
    archived || (landedAt != null && landedAt > 0 && at <= landedAt) || (finishedAt != null && at <= finishedAt) || (status !== 'error' && status !== 'stopped'),
  turn: (status: string, failure?: Failure | null) => status !== 'error' && (!failure || !['idle', 'done', 'stopped'].includes(status)),
  limit: (status: string, limit: Failure['limit'], now: number) =>
    !['error', 'stopped', 'idle'].includes(status) || limit?.room === true || (limit?.resetsAt != null && limit.resetsAt <= now),
  step: (step: BatchStep, steps: readonly BatchStep[], finishedAt?: number | null, specs: readonly BatchStepSpec[] = []) => {
    if (step.status !== 'failed' || step.resolved) return true
    const at = step.endedAt ?? step.at ?? 0
    return (
      (finishedAt != null && finishedAt >= at) ||
      steps.some((s) =>
        s.status === 'passed' && (s.endedAt ?? s.at ?? 0) > at &&
        (s.id === step.id || (s.kind === 'release' && releaseCovers(specs, step.id, s.id)))
      )
    )
  }
}

/** Keep the console and verdict. A later run can replace the release row,
 * so remember the end on the failed step itself. */
export function resolveSteps(steps: BatchStep[], finishedAt: number | null, specs: readonly BatchStepSpec[]): void {
  for (const step of steps) if (step.status === 'failed' && needEnds.step(step, steps, finishedAt, specs)) step.resolved = true
}

/** A fresh session push can beat the batch push. A pause or unfinished
 * first turn can still need attention while the thread looks busy. */
export function staleFailureBlock(reason: string, status: string): boolean {
  return ['errored', 'failed', 'stopped', 'interrupted'].includes(reason) && ['starting', 'running', 'queued', 'watching', 'done'].includes(status)
}

/** What one press clears on one thread: its own need at the status he saw, and the held sends he saw, by id. */
export interface NeedClear {
  own?: SessionStatus
  sends?: readonly string[]
}

/** The held sends one thread's record keeps: the newest, so a long-lived thread's record stays small. */
export const CLEARED_SENDS_MAX = 200

/**
 * A Needs you he cleared by hand. Clearing hides a need and never performs it: the question stays
 * answerable in the thread, the send stays in the Outbox. It is a decision about that one need:
 * - `own` is the thread's own need (a question, an approval, a failure, a stop, looks shown, a batch
 *   it blocks), cleared while the thread keeps the status he cleared it at. The host drops the mark
 *   when the status moves (`clearedAfterMove`), so the next question shows though the status reads the same;
 * - `send` is one held send, by its id, so another held send shows again.
 * A master's raised item needs no record: clearing it drops it from the batch (`batch.clearNeed`).
 * Only he may write the record (`session.clearNeed`, server/needClear.ts).
 */
export const needCleared = {
  own: (meta: { status: SessionStatus; clearedNeed?: ClearedNeed }): boolean =>
    meta.clearedNeed?.own !== undefined && meta.clearedNeed.own === meta.status,
  send: (cleared: ClearedNeed | undefined, itemId: string): boolean => cleared?.sends?.includes(itemId) ?? false
}

/**
 * A thread's record after one press, or after its undo, which takes the same marks back. `own` is
 * kept only when it is the status the thread has now: a need he saw that has since moved on is not
 * the one on screen. Null when nothing is left; undefined when the press changed nothing.
 */
export function clearNeedRecord(
  cur: ClearedNeed | undefined,
  status: SessionStatus,
  press: NeedClear,
  at: number,
  undo = false
): ClearedNeed | null | undefined {
  const sends = new Set(cur?.sends)
  let own = cur?.own
  if (undo) {
    if (press.own !== undefined && press.own === own) own = undefined
    for (const id of press.sends ?? []) sends.delete(id)
  } else {
    if (press.own !== undefined && press.own === status) own = status
    for (const id of press.sends ?? []) sends.add(id)
  }
  const kept = [...sends].slice(-CLEARED_SENDS_MAX)
  if (own === cur?.own && kept.length === (cur?.sends?.length ?? 0) && kept.every((id, i) => id === cur?.sends?.[i])) return undefined
  if (own === undefined && !kept.length) return null
  return { at, ...(own !== undefined ? { own } : {}), ...(kept.length ? { sends: kept } : {}) }
}

/** The record once the thread's status moves: its own mark lapses, the sends he cleared stay. */
export function clearedAfterMove(cur: ClearedNeed | undefined): ClearedNeed | null {
  return cur?.sends?.length ? { at: cur.at, sends: cur.sends } : null
}
