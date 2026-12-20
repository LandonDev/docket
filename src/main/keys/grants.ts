import { randomUUID } from 'node:crypto'
import type { KeyScope } from '@shared/keys'

/**
 * What his presses on the sign-in card allow (plan r7-browser §5 step 4): one thread, one item, one exact site, for one
 * fill (`once`) or for an hour (`hour`). A grant lives in this process's memory on the computer that holds 1Password:
 * a restart forgets it, and no other computer can mint one (the box's door, `keys.ask`, asks this computer's card).
 * `always` is a scope the book knows and refuses, so the card can offer it later with no change here.
 *
 * Asks that train a yes are held down: after a Not now, the same thread asking for the same item on the same site
 * within the hour is refused without a card; and an ask already on his card is joined, never raised twice.
 */

export const HOUR_MS = 60 * 60_000

export interface Grant {
  id: string
  threadId: string
  itemId: string
  site: string
  scope: KeyScope
  given: number
  /** when it ends: a `once` grant ends at its one fill, or after a minute unused */
  until: number
}

const ONCE_MS = 60_000
const key = (threadId: string, itemId: string, site: string): string => JSON.stringify([threadId, itemId, site])

export class GrantBook {
  private readonly grants = new Map<string, Grant>()
  private readonly declined = new Map<string, number>()

  constructor(private readonly now: () => number = Date.now) {}

  /** His press. `always` is refused until the card offers it. */
  give(g: { threadId: string; itemId: string; site: string; scope: KeyScope }): Grant {
    if (g.scope === 'always') throw new Error('refused: Always is not offered yet')
    const t = this.now()
    const grant: Grant = { id: randomUUID(), ...g, given: t, until: t + (g.scope === 'hour' ? HOUR_MS : ONCE_MS) }
    this.grants.set(key(g.threadId, g.itemId, g.site), grant)
    return grant
  }

  /** The grant for one fill now, or null. A `once` grant is used up by taking it. */
  take(threadId: string, itemId: string, site: string): Grant | null {
    const k = key(threadId, itemId, site)
    const g = this.grants.get(k)
    if (!g) return null
    if (g.until <= this.now()) {
      this.grants.delete(k)
      return null
    }
    if (g.scope === 'once') this.grants.delete(k)
    return g
  }

  /** Whether a grant would serve, without using it. */
  has(threadId: string, itemId: string, site: string): boolean {
    const g = this.grants.get(key(threadId, itemId, site))
    return !!g && g.until > this.now()
  }

  /** His Not now: the same ask is refused without a card for the hour. */
  decline(threadId: string, itemId: string, site: string): void {
    this.declined.set(key(threadId, itemId, site), this.now() + HOUR_MS)
  }

  declinedRecently(threadId: string, itemId: string, site: string): boolean {
    const k = key(threadId, itemId, site)
    const until = this.declined.get(k)
    if (until === undefined) return false
    if (until > this.now()) return true
    this.declined.delete(k)
    return false
  }

  /** The grants alive now, for a list with Revoke. */
  list(): Grant[] {
    const t = this.now()
    return [...this.grants.values()].filter((g) => g.until > t)
  }

  revoke(id: string): boolean {
    for (const [k, g] of this.grants) if (g.id === id) return this.grants.delete(k)
    return false
  }

  /** A thread archived or closed: its grants end with it. */
  endThread(threadId: string): void {
    for (const [k, g] of this.grants) if (g.threadId === threadId) this.grants.delete(k)
  }
}
