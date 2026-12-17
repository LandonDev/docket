import type { SessionMeta } from '@shared/events'
import { bareBrief, subBrief as subWords } from './brief'

/**
 * The lines the host fills for a first message: a build's brief on keeping its expected time true (host.ts
 * `Etas.jobBrief`) and the line a subagent's task ends with (`Etas.subBrief`). The estimator sets both once it
 * is up (`setEtas`); the words that carry them (threads.ts, orchestration.ts) read them from here, so they pull
 * in nothing of the estimator. Before it is up and on any fault a build gets the brief with no number in it and
 * a subagent the line its parent's minutes alone make: the first message never waits on the estimator.
 */
let job: ((meta: SessionMeta) => string) | null = null
let sub: ((child: SubChild, minutes?: number | null) => string) | null = null

/** What is known of a subagent as it is spawned. */
export interface SubChild {
  model?: string | null
  reasoning?: string | null
  provider?: string | null
  agentType?: string | null
}

export function setJobBrief(next: ((meta: SessionMeta) => string) | null): void {
  job = next
}

export function setSubBrief(next: ((child: SubChild, minutes?: number | null) => string) | null): void {
  sub = next
}

export function jobBrief(meta: SessionMeta): string {
  try {
    if (job) return job(meta)
  } catch {
    // the brief with no number
  }
  return bareBrief(!!meta.masterId)
}

export function subBrief(child: SubChild, minutes?: number | null): string {
  try {
    if (sub) return sub(child, minutes)
  } catch {
    // the parent's minutes alone
  }
  return subWords({ parent: minutes && minutes > 0 ? Math.round(minutes) : null })
}
