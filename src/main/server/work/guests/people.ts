import { fits, foldName, guestPrincipal, personKey, readEmail, PEOPLE_MAX } from '@shared/work/guestAccess'
import type { ProvenVisitor } from '@shared/work/guestProof'
import { isLive, type GuestStore, type StoredLink, type StoredPerson } from './store'

/**
 * The one door every way of proving an email ends at (docs/agents/work-guests.md "A person under a link"): a code,
 * a sign-in and later the hub's pass each hand `admit` a `ProvenVisitor` and never write a person themselves.
 */

/** A device's proof lasts this long from the proof, never past its link's end, and does not slide. */
export const GUEST_PASS_MS = 30 * 24 * 60 * 60_000
/** A Purdue job's link holds a device's proof a week: Purdue's data asks the mailbox again sooner. */
export const PURDUE_PASS_MS = 7 * 24 * 60 * 60_000

export type Admitted =
  | { ok: true; person: StoredPerson; pass: string }
  /**
   * `gone`: the link is not live or asks for no proof. `rule`: the address does not fit the rule as it stands.
   * `removed`: he removed this mailbox. `full`: the link's seats are taken. `name`: the name is his or another
   * person's here. `noname`: a first proof with no name.
   */
  | { ok: false; why: 'gone' | 'rule' | 'removed' | 'full' | 'name' | 'noname' }

/**
 * Lets a proven visitor in under a link, or says why not: the rule as it stands now, the block list, the seats,
 * the name; then the person (made, or found by mailbox) and a new proof for this device, lasting `passMs`
 * (`GUEST_PASS_MS`, or `PURDUE_PASS_MS` under a Purdue job's link).
 */
export function admit(store: GuestStore, link: StoredLink, visitor: ProvenVisitor, o: { typedName?: string; owner: string; now?: number; passMs?: number }): Admitted {
  const now = o.now ?? Date.now()
  if (!isLive(link, now) || !link.access) return { ok: false, why: 'gone' }
  const email = readEmail(visitor.email)
  if (!email || !fits(link.access, email)) return { ok: false, why: 'rule' }
  const proven = { ...visitor, email }
  const key = personKey(email)
  let person = store.personByKey(link.id, key)
  if (person?.removedAt != null && person.removedWhy === 'him') return { ok: false, why: 'removed' }
  if ((!person || person.removedAt != null) && store.seats(link.id) >= PEOPLE_MAX) return { ok: false, why: 'full' }
  if (person) {
    // The same mailbox again, by any way: the same person, under the name first given.
    store.reprove(link.id, person.id, proven, { allow: person.removedAt != null }, now)
    person = store.person(link.id, person.id)!
  } else {
    const name = (o.typedName ?? visitor.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80)
    if (!name) return { ok: false, why: 'noname' }
    const folded = foldName(name)
    if (folded === foldName(o.owner) || store.people(link.id).some((p) => foldName(p.name) === folded)) return { ok: false, why: 'name' }
    person = store.addPerson(link.id, proven, key, name, now)
  }
  const pass = store.addSession(link.id, person.id, Math.min(now + (o.passMs ?? GUEST_PASS_MS), link.expiresAt), now)
  return { ok: true, person, pass }
}

/**
 * Whom an ask of the service's speaks for, checked here, where the people are kept: under a link that asks who its
 * guest is, one of its people who still stands; under any other link its one guest, and never a person. Throws
 * `gone` for anything else, as for a link that opens nothing.
 */
export function askerOf(store: GuestStore, link: StoredLink, person: string | undefined): { principal: string; name: string } {
  if (!link.access) {
    if (person !== undefined) throw new Error('gone')
    return { principal: guestPrincipal(link.id), name: link.name }
  }
  const p = person ? store.person(link.id, person) : null
  if (!p || p.removedAt !== null) throw new Error('gone')
  return { principal: guestPrincipal(link.id, p.id), name: p.name }
}
