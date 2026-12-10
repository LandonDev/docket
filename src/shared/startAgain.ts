// Starting a batch thread again on another computer (plan two's N8; src/main/server/startAgain.ts, docs/agents/master-threads.md
// "Start again on another computer"). Pure: what the board, the master's tool and the batch rule share.

/** How long a far batch thread's computer must have been offline before the thread may be started again elsewhere. */
export const START_AGAIN_AFTER_MS = 10 * 60_000

/** The batch rule's bounds, in minutes (`BatchRules.startAgainAfter`): no less than the press waits, no more than a day. */
export const START_AGAIN_RULE_MIN = 10
export const START_AGAIN_RULE_MAX = 24 * 60

/** A host's link as the box last saw it (HostPresence): whether it is down, and since when. */
export type LinkFact = { link: 'up' | 'down'; since: number }

/** When a thread on a computer of this link may be started again, or null while its computer is up. */
export function startAgainAt(link: LinkFact | null | undefined, afterMs = START_AGAIN_AFTER_MS): number | null {
  return link?.link === 'down' ? link.since + afterMs : null
}

/** Whether a thread on that computer may be started again now. */
export function mayStartAgain(link: LinkFact | null | undefined, now: number, afterMs = START_AGAIN_AFTER_MS): boolean {
  const at = startAgainAt(link, afterMs)
  return at !== null && now >= at
}

/** "12 min", "2 h 5 min": how long a computer has been offline, for a refusal or an order. */
export function offlineFor(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
}
