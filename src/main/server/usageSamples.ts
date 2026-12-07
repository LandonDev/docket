import type { Limit, ServiceId, UsageWindow } from 'aliax-core'

/** Only real provider observations reach this hook; cached poll answers do not. */
export const usageSamples: { current: ((service: ServiceId, account: string, window: UsageWindow) => void) | null } = { current: null }

/**
 * A limit the provider named with no reset of its own (a 429 that says only
 * which window is full). aliax-core files that window as full with whatever
 * reset its cache holds and fires the sample hook inside the call, so the
 * sample looks like a fresh read of that reset and is none. Every call of
 * the core's `observeLimit` goes through here; `resetUnread()` then tells
 * the hook's reader to keep the reset it knows, with the date it was read
 * (headroom.ts `observeUsage`).
 */
let unread = 0
export function observingLimit<T>(limit: Pick<Limit, 'window' | 'resetsAt'>, run: () => T): T {
  if (limit.resetsAt !== undefined) return run()
  unread += 1
  try {
    return run()
  } finally {
    unread -= 1
  }
}
export const resetUnread = (): boolean => unread > 0

/** A whole fresh poll answer, after its samples: the labels it listed. */
export const usageAnswers: { current: ((service: ServiceId, account: string, labels: string[]) => void) | null } = { current: null }
