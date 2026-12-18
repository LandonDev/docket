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
}

export const seen = new Map<string, LinkSeen>()

export const noteOpened = (id: string, now = Date.now()): void => void seen.set(id, { ...seen.get(id), at: now, open: seen.get(id)?.open ?? 0 })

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

/** The link's guest changed the item just now. */
export function noteWrote(id: string, now = Date.now()): void {
  const s = seen.get(id) ?? { at: now, open: 0 }
  seen.set(id, { ...s, wrote: now })
}
