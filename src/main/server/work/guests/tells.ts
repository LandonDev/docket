import type { Tell, TellKind } from '@shared/work/tell'
import { within } from '../files/policy'
import type { WorkCtx } from '../modules'
import { canonicalPath } from '../service/ctx'
import type { LinkSeen } from '../service/routes/seen'
import type { NoCodeWhy } from './codes'
import type { StoredLink, StoredPerson } from './store'

/**
 * What the owner is told of a guest link (docs/agents/work-guests.md "Tells"), through the digest and never a
 * thread: the first time it is opened, and once a day for each link whose guest changed the item. Neither has a
 * deadline, so both wait for the day's digest. A title holds the name he gave the link and the item's title as it
 * was when he made it: never a word a guest typed. And once a day for a job whose gated links could mail no code when
 * a guest asked for one: the gate stays shut for everyone until he mends it, so he hears of it.
 *
 * A link that asks who its guest is tells a person at a time, by the address they proved (an address his rule
 * let in, never a name they typed): the first three people a link a day each get their own line, and the rest of
 * that day one line that counts them.
 */

export const OPENED_TELL: TellKind = { kind: 'guests.opened', group: 'people', name: 'A guest opened a link' }
export const EDITED_TELL: TellKind = { kind: 'guests.edited', group: 'people', name: 'A guest edited a document or sheet' }

export const CODES_TELL: TellKind = { kind: 'guests.codes', group: 'people', name: 'Guests cannot get codes' }

export const codesKey = (job: string, day: string): string => `guest-codes:${job}:${day}`
const NO_CODE_WORDS: Record<NoCodeWhy, string> = {
  account: 'no mail account of the job can send one',
  outlook: 'its Outlook cannot send right now',
  lifeos: 'LifeOS could not be reached',
  job: 'the shared file is in no job that has mail',
  capped: 'too many were asked for'
}
export const codesTitle = (job: string, why: NoCodeWhy): string => `Guests cannot get codes for ${job}: ${NO_CODE_WORDS[why]}`

export const openedKey = (linkId: string, person?: string): string => (person ? `guest-open:${linkId}:${person}` : `guest-open:${linkId}`)
export const editedKey = (linkId: string, day: string, person?: string): string => (person ? `guest-edit:${linkId}:${person}:${day}` : `guest-edit:${linkId}:${day}`)
/** The one line a link's day holds for the people past the first three. */
export const moreKey = (what: 'opened' | 'edited', linkId: string, day: string): string => `guest-${what === 'opened' ? 'open' : 'edit'}-more:${linkId}:${day}`
/** People a link a day who are told of one by one; the rest share one line. */
export const OWN_LINES = 3

/** A moment's day in his zone, as a digest's is named ('2026-11-24'). */
export const dayOf = (at: number, zone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

export interface SeenTells {
  /** links opened for the first time, with when; `tell`: a link with no rule (a gated one tells by person) */
  opened: { link: StoredLink; at: number; tell: boolean }[]
  /** links whose guest changed the item since he was last told; `tell`: on a day he has not been told of yet, under no rule */
  wrote: { link: StoredLink; at: number; day: string; tell: boolean }[]
  /** under a gated link: each person's first open and a day's first change, and the line it is told in */
  people: PersonSeen[]
}

export interface PersonSeen {
  link: StoredLink
  person: StoredPerson
  what: 'opened' | 'edited'
  at: number
  day: string
  /** the line he is told it in; null: a change on a day he was told of already */
  tell: { title: string; key: string } | null
}

/** The rule, with no clock and no store: what the service saw, against what he has been told. */
export function seenTells(links: readonly StoredLink[], seen: Readonly<Record<string, LinkSeen>>, zone: string, peopleOf: (linkId: string) => readonly StoredPerson[] = () => []): SeenTells {
  const out: SeenTells = { opened: [], wrote: [], people: [] }
  for (const link of links) {
    const s = seen[link.id]
    if (!s) continue
    const gated = link.access !== null
    if (link.firstOpenedAt === null && s.at > 0) out.opened.push({ link, at: s.at, tell: !gated })
    if (s.wrote !== undefined && s.wrote > (link.lastWroteAt ?? 0)) {
      const day = dayOf(s.wrote, zone)
      out.wrote.push({ link, at: s.wrote, day, tell: !gated && (link.lastWroteAt === null || dayOf(link.lastWroteAt, zone) !== day) })
    }
    if (gated && s.by) out.people.push(...peopleSeen(link, s.by, peopleOf(link.id), zone))
  }
  return out
}

/**
 * A person in a tell: by the domain of the address they proved under a domain rule, and as Someone under a rule of
 * named addresses, whose list a thread may read and whose domain could then name the one person it holds. A tell's
 * title reaches every caller that may read the digest, MCP keys among them, and a thread reads a link's rule and a
 * count of people, never a person.
 */
export function someoneAt(email: string, access: StoredLink['access']): string {
  const at = email.lastIndexOf('@')
  return at < 0 || access?.kind !== 'domain' ? 'Someone' : `Someone at ${email.slice(at + 1)}`
}

/** One link's people: who opened it first and who changed it first on a day, told one by one up to `OWN_LINES` a day. */
function peopleSeen(link: StoredLink, by: NonNullable<LinkSeen['by']>, people: readonly StoredPerson[], zone: string): PersonSeen[] {
  const out: PersonSeen[] = []
  // The people told of a day already, by kind: each of them counts toward the day's own lines.
  const told = new Map<string, number>()
  const count = (what: PersonSeen['what'], day: string): number => {
    const k = `${what}|${day}`
    const n = (told.get(k) ?? 0) + 1
    told.set(k, n)
    return n
  }
  for (const p of people) {
    if (p.firstOpenedAt !== null) count('opened', dayOf(p.firstOpenedAt, zone))
    if (p.lastWroteAt !== null) count('edited', dayOf(p.lastWroteAt, zone))
  }
  // `told`: a change on a day he was told of already, which moves the mark and tells nothing.
  // `order`: when it happened first, for the day's order; `at`: the mark kept, the latest change.
  const due: (Omit<PersonSeen, 'tell'> & { told?: true; order: number })[] = []
  for (const p of people) {
    const s = by[p.id]
    if (!s) continue
    // The first open the service saw, not the latest: a second open before main asks keeps the first's time and day.
    const first = s.first ?? s.at
    if (p.firstOpenedAt === null) due.push({ link, person: p, what: 'opened', at: first, order: first, day: dayOf(first, zone) })
    if (s.wrote !== undefined && s.wrote > (p.lastWroteAt ?? 0)) {
      const day = dayOf(s.wrote, zone)
      const told = p.lastWroteAt !== null && dayOf(p.lastWroteAt, zone) === day
      const order = s.wroteFirst !== undefined && s.wroteFirst > (p.lastWroteAt ?? 0) ? s.wroteFirst : s.wrote
      due.push({ link, person: p, what: 'edited', at: s.wrote, order, day, ...(told ? { told } : {}) })
    }
  }
  for (const { told: again, order: _order, ...d } of due.sort((a, b) => a.order - b.order)) {
    if (again) {
      out.push({ ...d, tell: null })
      continue
    }
    const n = count(d.what, d.day)
    const more = n - OWN_LINES
    const tell =
      more <= 0
        ? { title: `${someoneAt(d.person.email, link.access)} ${d.what} ${link.title}`, key: d.what === 'opened' ? openedKey(link.id, d.person.id) : editedKey(link.id, d.day, d.person.id) }
        : { title: `${more} more ${more === 1 ? 'person' : 'people'} ${d.what} ${link.title}`, key: moreKey(d.what, link.id, d.day) }
    out.push({ ...d, tell })
  }
  return out
}

/** The job a link's item is in, on this host: a file's by its folder, a LifeOS row's by its sector when LifeOS answers. */
export async function workspaceOfLink(ctx: Pick<WorkCtx, 'db'>, link: StoredLink, sectorOf: (link: StoredLink) => Promise<string | null>): Promise<string | null> {
  let rows: { id: string; path: string | null; sector: string | null }[]
  try {
    rows = ctx.db.prepare("SELECT id, path, sector FROM workspaces WHERE kind = 'work'").all() as typeof rows
  } catch {
    return null
  }
  if (link.source.at === 'file') {
    const real = canonicalPath(link.source.path)
    return rows.find((w) => w.path && within(real, canonicalPath(w.path)))?.id ?? null
  }
  const sector = await sectorOf(link).catch(() => null)
  return sector ? (rows.find((w) => w.sector === sector)?.id ?? null) : null
}

/** Where a press on a link's tell goes: the document or sheet in its job, else the list of guest links. */
export function openOf(link: StoredLink, workspaceId: string | null): NonNullable<Tell['open']> {
  if (!workspaceId) return { settings: 'work' }
  if (link.source.at === 'file') return { view: 'files', workspaceId }
  return link.source.table === 'projects' ? { view: 'projects', workspaceId, at: link.source.id } : { view: 'docs', workspaceId, at: `lifeos:${link.source.table}:${link.source.id}` }
}

export const openedTitle = (link: Pick<StoredLink, 'name' | 'title'>): string => `${link.name} opened ${link.title}`
export const editedTitle = (link: Pick<StoredLink, 'name' | 'title'>): string => `${link.name} edited ${link.title}`
