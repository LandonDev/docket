import type { SessionMeta } from '@shared/events'

/**
 * The clause a build's first message ends its ask for minutes with: how
 * long threads like it have taken here (host.ts `Etas.likeLine`). The
 * estimator fills it once it is up (`setEtas`); the words that carry it
 * (threads.ts) read it from here, so they pull in nothing of the
 * estimator. Empty before it is up, for a class with too few finished
 * threads, and on any fault: the first message never waits on it.
 */
let source: ((meta: SessionMeta) => string) | null = null

export function setLikeLine(next: ((meta: SessionMeta) => string) | null): void {
  source = next
}

export function likeLine(meta: SessionMeta): string {
  try {
    return source?.(meta) ?? ''
  } catch {
    return ''
  }
}
