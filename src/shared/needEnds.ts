import type { BatchStep, BatchStepSpec, NeedsYou } from './contract-batch'
import type { Failure } from './events'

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
