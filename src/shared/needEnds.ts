import type { BatchStep, NeedsYou } from './contract-batch'
import type { Failure } from './events'

/** The end of each kind of Needs you. Evaluate against current facts, never
 * the age of a notification or an unrelated edit to the thread's title.
 * The session fold drops a verdict on later conversation work. */
export const needEnds = {
  item: (item: NeedsYou, now: number, owner = true, finishedAt?: number | null) =>
    !owner || (item.expiresAt !== undefined && item.expiresAt <= now) || (finishedAt != null && item.at <= finishedAt),
  question: (status: string, agentAsks = false) => status !== 'waiting' && !agentAsks,
  thread: (status: string, archived: boolean, landedAt: number | undefined, at: number, finishedAt?: number | null) =>
    archived || landedAt === 0 || (landedAt != null && at <= landedAt) || (finishedAt != null && at <= finishedAt) || (status !== 'error' && status !== 'stopped'),
  turn: (status: string, failure?: Failure | null) => status !== 'error' && (!failure || !['idle', 'done', 'stopped'].includes(status)),
  limit: (status: string, limit: Failure['limit'], now: number) =>
    !['error', 'stopped', 'idle'].includes(status) || limit?.room === true || (limit?.resetsAt != null && limit.resetsAt <= now),
  step: (step: BatchStep, steps: readonly BatchStep[], finishedAt?: number | null) => {
    if (step.status !== 'failed' || step.resolved) return true
    const at = step.endedAt ?? step.at ?? 0
    return (
      (finishedAt != null && finishedAt >= at) ||
      steps.some((s) => s.status === 'passed' && (s.id === step.id || s.kind === 'release') && (s.endedAt ?? s.at ?? 0) > at)
    )
  }
}

/** Keep the console and verdict. A later run can replace the release row,
 * so remember the end on the failed step itself. */
export function resolveSteps(steps: BatchStep[], finishedAt?: number | null): void {
  for (const step of steps) if (step.status === 'failed' && needEnds.step(step, steps, finishedAt)) step.resolved = true
}

/** A fresh session push can beat the batch push. A pause or unfinished
 * first turn can still need attention while the thread looks busy. */
export function staleFailureBlock(reason: string, status: string): boolean {
  return ['errored', 'failed', 'stopped', 'interrupted'].includes(reason) && ['starting', 'running', 'queued', 'watching', 'done'].includes(status)
}
