/**
 * What the service saw of each guest link, kept in this process alone and asked for by main
 * (`/internal/guests/seen`): when it was last opened, how many sockets it holds now, and when its guest last
 * changed the item (a document update passed on, or a sheet batch acknowledged). Main lists the first two beside
 * each link and tells the owner of a first open and of a day's edits (guests/tells.ts). A restart forgets it: the
 * next open says it again.
 */
export interface LinkSeen {
  at: number
  open: number
  /** when the link's guest last changed the item; absent: not since this service started */
  wrote?: number
  /** under a link that asks who its guest is: the sockets each person holds now, by person id */
  people?: Record<string, number>
  /** under such a link: the sockets among `open` whose token is not read yet, nobody's so far */
  waiting?: number
  /**
   * under such a link: when each person last opened it, first opened it since this start, and last changed the item,
   * by person id; `wroteFirst`: their first change since main last asked (`takeSeen`), so one who changes it again
   * before main asks keeps their place among the day's first changes
   */
  by?: Record<string, { at: number; first?: number; wrote?: number; wroteFirst?: number }>
}

export const seen = new Map<string, LinkSeen>()

/** The link was opened; under a gate, by this person. */
export function noteOpened(id: string, person?: string, now = Date.now()): void {
  const s = seen.get(id)
  const was = person ? s?.by?.[person] : undefined
  const by = person ? { ...s?.by, [person]: { ...was, at: now, first: was?.first ?? was?.at ?? now } } : s?.by
  seen.set(id, { ...s, at: now, open: s?.open ?? 0, ...(by ? { by } : {}) })
}

export function noteSockets(id: string, by: number, now = Date.now()): void {
  const s = seen.get(id) ?? { at: now, open: 0 }
  seen.set(id, { ...s, at: now, open: Math.max(0, s.open + by) })
}

/** One socket more or fewer of one person under a gated link. */
export function notePerson(id: string, person: string, by: number, now = Date.now()): void {
  const s = seen.get(id) ?? { at: now, open: 0 }
  const people = { ...s.people }
  const n = Math.max(0, (people[person] ?? 0) + by)
  if (n) people[person] = n
  else delete people[person]
  seen.set(id, { ...s, people })
}

/** One socket more or fewer that waits to show its token under a gated link. */
export function noteWaiting(id: string, by: number, now = Date.now()): void {
  const s = seen.get(id) ?? { at: now, open: 0 }
  const waiting = Math.max(0, (s.waiting ?? 0) + by)
  const { waiting: _, ...rest } = s
  seen.set(id, waiting ? { ...rest, waiting } : rest)
}

/** The link's guest changed the item just now; under a gate, this person. */
export function noteWrote(id: string, person?: string, now = Date.now()): void {
  const s = seen.get(id) ?? { at: now, open: 0 }
  const was = person ? s.by?.[person] : undefined
  const by = person ? { ...s.by, [person]: { ...was, at: was?.at ?? now, wrote: now, wroteFirst: was?.wroteFirst ?? now } } : s.by
  seen.set(id, { ...s, wrote: now, ...(by ? { by } : {}) })
}

/** What main asks for: the map as it stands, each person's first change since the last ask then forgotten. */
export function takeSeen(): Record<string, LinkSeen> {
  const out = Object.fromEntries(seen)
  for (const [id, s] of seen) {
    if (!s.by) continue
    const by = Object.fromEntries(Object.entries(s.by).map(([p, { wroteFirst: _, ...rest }]) => [p, rest]))
    seen.set(id, { ...s, by })
  }
  return out
}
