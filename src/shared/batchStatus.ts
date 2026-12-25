import type { BatchStep, BatchStepKind, BatchStepSpec } from './contract-batch'

/** The staleness window for a master's written status after the batch moves (`contract-batch.ts`). */
export const STATUS_STALE_MS = 10 * 60_000

/** The stale rule: the batch moved after the status was written, and the status is older than STATUS_STALE_MS. */
export function statusStale(at: number, movedAt: number | null, now: number): boolean {
  return movedAt !== null && movedAt > at && now - at > STATUS_STALE_MS
}

export const BATCH_STEP_KINDS = ['land', 'gate', 'release', 'publish', 'deploy', 'shell'] as const

/** The step a line names as running: the first, or the publish and the deploy that run side by side as one,
 *  "Publish and Deploy", since the earlier of the two began. */
export function runningStep(steps: readonly Pick<BatchStep, 'name' | 'kind' | 'status' | 'startedAt' | 'at'>[]): Pick<BatchStep, 'name' | 'startedAt' | 'at'> | null {
  const running = steps.filter((s) => s.status === 'running')
  const ships = running.filter((s) => s.kind === 'publish' || s.kind === 'deploy')
  if (ships.length < 2 || !ships.includes(running[0]!)) return running[0] ?? null
  const first = ships.reduce((a, b) => ((b.startedAt ?? Infinity) < (a.startedAt ?? Infinity) ? b : a))
  return { ...first, name: ships.map((s) => s.name).join(' and ') }
}

export const isBatchStepKind = (id: string): id is BatchStepKind =>
  (BATCH_STEP_KINDS as readonly string[]).includes(id)

/** The steps every batch has unless the master writes others: land, the gate, the release. */
export const DEFAULT_BATCH_STEPS: readonly BatchStepSpec[] = [
  { id: 'land', name: 'Land', kind: 'land' },
  { id: 'gate', name: 'Gate', kind: 'gate' },
  { id: 'release', name: 'Release', kind: 'release' }
]
