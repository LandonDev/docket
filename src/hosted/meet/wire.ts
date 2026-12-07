/**
 * What the public meeting pages read and send: sections 1 and 2 of the wire
 * (.temp-code/plans/meet/CONTRACT.md), the shapes a stranger's page sees.
 * The Work service answers them under /m/ on the meet origin.
 */

export type GateQuestion = {
  id: string
  label: string
  type: 'short' | 'long' | 'choice' | 'dropdown' | 'phone'
  required: boolean
  options?: string[]
  maps?: 'phone' | 'organisation' | 'role'
}

export type Gate = { email: 'required' | 'optional' | 'off'; domains: string[]; questions: GateQuestion[] }

export type Place =
  | { kind: 'video'; video: 'meet' | 'teams' }
  | { kind: 'place'; text: string }
  | { kind: 'phone'; calls: 'me' | 'them' }
  | { kind: 'later' }

export type Owner = { name: string; face: boolean }

/**
 * One cell of a poll as LifeOS's cellsOf makes it; `i` is its place in an answer string ('0' not free, '1' free,
 * '2' if needed). A times cell has its instants with its date and minute in his zone; a days cell its date; a weekly
 * cell its weekday and minute in his zone and, as `start`/`end`, its next real occurrence. `label` is his zone's
 * words for it ("9:30 AM", "Tue, Dec 8", "Tue 9:30 AM"); the page draws its own, in the visitor's zone.
 */
export type Cell = {
  i: number
  start?: number
  end?: number
  date?: string
  weekday?: number
  minute?: number
  /** the contract's first draft named a weekly cell's next occurrence so; read only where `start` is missing */
  next?: number
  label?: string
  off?: true
}

export type PollFront =
  | {
      kind: 'poll'
      state: 'open'
      title: string
      note?: string
      owner: Owner
      job: string
      zone: string
      gate: Gate
      confirm: boolean
      keepDays: number
      closesAt?: number
      /** the meeting's length in minutes and where it is, when the service gives them (both optional) */
      length?: number
      place?: Place
      /** whether those who answer see each other's names (his "People see each other's names") */
      names?: boolean
      nonce: string
    }
  | { kind: 'poll'; state: 'closed' | 'picked'; title: string; owner: Owner; job: string; nonce: string }

export type OpenFront = Extract<PollFront, { state: 'open' }>

export type PollGrid = {
  state: 'open' | 'closed' | 'picked'
  title: string
  note?: string
  owner: Owner
  job: string
  zone: string
  mode: 'times' | 'days' | 'weekly'
  slot: number
  length: number
  place?: Place
  cells: Cell[]
  closesAt?: number
  picked?: { start: number; end: number } | { date: string }
  keepDays: number
  me: { name: string; email?: string; confirmed: boolean; cells: string; sent: boolean }
  group: { count: number; people?: { name: string; cells: string }[] }
}

export type EnterBody = {
  name: string
  email?: string
  answers?: Record<string, string>
  nonce: string
  website?: string
  link?: string
  preview?: string
}

export type Confirm = 'none' | 'sent' | 'unavailable' | 'capped'

export type Entered = { ok: true; token: string; confirm: Confirm; email?: string; testCode?: string }

export type Saved = { ok: true; savedAt: number; key?: string }

export type PageType = { id: string; minutes: number; place: Place; questions: GateQuestion[] }

/** What a stranger with a booking page's address alone reads. */
export type PageFront =
  | {
      kind: 'page'
      state: 'live'
      title: string
      note?: string
      owner: Owner
      job: string
      zone: string
      types: PageType[]
      gate: Gate
      confirm: boolean
      mode: 'instant' | 'ask'
      change: { allowed: boolean; untilMinutes: number }
      keepDays: number
      nonce: string
    }
  | { kind: 'page'; state: 'paused' | 'ended'; title: string; owner: Owner; job: string; nonce: string }

export type LiveFront = Extract<PageFront, { state: 'live' }>

export type Slots = { minutes: number; slots: number[] }
export type Hold = { ok: true; hold: string; until: number }
export type Booked = { ok: true; id: string; key: string; state: 'booking' | 'asked' }

/** A booking as its own page reads it (`/d/<id>#k=<key>`). */
export type BookingFront = {
  state: 'asked' | 'booking' | 'booked' | 'taken' | 'declined' | 'lapsed' | 'cancelled'
  calendar: 'written' | 'pending' | 'none'
  start: number
  end: number
  minutes: number
  title: string
  owner: Owner
  job: string
  zone: string
  slug: string
  typeId: string
  place: Place
  join?: string
  who: { name: string; email?: string; confirmed: boolean }
  change: { allowed: boolean; until?: number }
  next?: number[]
  cancelledBy?: 'visitor' | 'owner' | 'calendar'
  test?: true
  /** the meeting already has a calendar event (its create finished), whatever a later change (a move) is doing: a
   * `pending` calendar then means the invitation is being updated, not that none went */
  onCalendar?: true
}
