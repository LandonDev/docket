import type { EtaReport } from '@shared/contract-eta'
import { median } from './accuracy'
import type { JobRow } from './jobs'

const WEEK = 7 * 86_400_000
type Finish = Pick<JobRow, 'family' | 'tier' | 'ended_at' | 'first_eta'>

/** Scored jobs only. A job ending at the boundary belongs to the newer week. */
export function drift(finishes: Finish[], at: number): NonNullable<EtaReport['drift']> {
  const groups = new Map<string, { family: string; tier: string; prior: number[]; current: number[] }>()
  for (const { family, tier, ended_at: end, first_eta: first } of finishes) {
    if (end === null || first === null || end > at || end < at - 2 * WEEK) continue
    const key = JSON.stringify([family, tier])
    const group = groups.get(key) ?? { family, tier: tier ?? '', prior: [], current: [] }
    groups.set(key, group)
    const week = end >= at - WEEK ? group.current : group.prior
    week.push(Math.abs(first - end) / 60_000)
  }
  const flags: NonNullable<EtaReport['drift']> = []
  for (const { family, tier, prior, current } of groups.values()) {
    if (prior.length < 5 || current.length < 5) continue
    const was = median(prior)
    const now = median(current)
    if (now >= 2 * was && now - was >= 5) flags.push({ family, tier, was, now, jobs: current.length })
  }
  return flags
}
