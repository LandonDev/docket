/**
 * Meeting pickers as Docket reads them (docs/agents/work-meet.md): the shapes of LifeOS's `meet:*` functions from
 * the wire (.temp-code/plans/meet/CONTRACT.md, sections 1 and 4) as plain types, and the small pure rules the
 * screens and their tests share: a public id, the words for a time in his zone, a row's line, the report's table.
 * No zod and no node import: a window, a host and a test read it alike.
 */

export type MeetSector = 'cosmic' | 'hypixel' | 'purdue' | 'ref' | 'unify' | 'life'

// ── the shared shapes (CONTRACT.md §1) ─────────────────────────────────

export type GateQuestionKind = 'short' | 'long' | 'choice' | 'dropdown' | 'phone'
export interface GateQuestion {
  /** 1-40 url-safe characters */
  id: string
  label: string
  type: GateQuestionKind
  required: boolean
  /** choice, dropdown: 1-50 options */
  options?: string[]
  maps?: 'phone' | 'organisation' | 'role'
}
export type GateEmail = 'required' | 'optional' | 'off'
export interface Gate {
  email: GateEmail
  domains: string[]
  questions: GateQuestion[]
}
/** A gate holds at most this many questions of his. */
export const GATE_QUESTIONS_AT_MOST = 12

export type Place =
  | { kind: 'video'; video: 'meet' | 'teams' }
  | { kind: 'place'; text: string; drive?: boolean }
  | { kind: 'phone'; calls: 'me' | 'them' }
  | { kind: 'later' }

/** One cell of a poll, made by LifeOS's `cellsOf`; `i` is its index in an answer string. */
export interface Cell {
  i: number
  start?: number
  end?: number
  date?: string
  weekday?: number
  minute?: number
  next?: number
  label?: string
  off?: true
}

export interface Refusal {
  ok: false
  code: string
  message: string
  field?: string
}

// ── his own functions (CONTRACT.md §4) ─────────────────────────────────

export interface Invitee {
  personId?: string
  name: string
  email: string
  must: boolean
}
export interface Target {
  account: string
  calendarId?: string
  route: 'google' | 'local'
}

export type PollMode = 'times' | 'days' | 'weekly'
export type PollSlot = 15 | 30 | 60
export interface PollInput {
  title: string
  note?: string
  mode: PollMode
  dates?: string[]
  weekdays?: number[]
  /** minutes of his day; absent for 'days' */
  window?: { from: number; to: number }
  slot: PollSlot
  length: number
  zone: string
  place: Place
  gate: Gate
  confirmEmail: boolean
  onlyFree: boolean
  showNames: boolean
  anyone: boolean
  invitees: Invitee[]
  target: Target | null
  /** the job's account the confirm code goes from; LifeOS picks one when absent */
  mailAccount?: string
  closesAt?: number
  keepDays: number
}
export type PollState = 'draft' | 'open' | 'closed' | 'picked'
export interface PollDoc extends PollInput {
  _id: string
  sector: MeetSector
  state: PollState
  publicId?: string
  /** `goneAt`: the meeting left his calendar then; LifeOS closed the poll again, and the next pick makes a new one */
  picked?: { start: number; end: number; allDay?: boolean; opId?: string; eventId?: string; attendees?: string[]; goneAt?: number }
  rev: number
  createdAt: number
  updatedAt: number
  test?: true
}
export interface PollRow {
  _id: string
  title: string
  state: PollState
  mode: PollMode
  closesAt?: number
  asked: number
  answered: number
  answers: number
  picked?: { start: number; end: number }
  publicId?: string
  updatedAt: number
  needsHim: boolean
}
export type PageState = 'draft' | 'live' | 'paused' | 'ended'
export interface PageRow {
  _id: string
  title: string
  slug: string
  state: PageState
  requests: number
  upcoming: number
  bookedThisWeek: number
  pending: number
  updatedAt: number
  needsHim: boolean
}
/** His open hours for one weekday: wall-clock ranges in minutes of his day. Seven of them, Sunday first. */
export type DayHours = { from: number; to: number }[]
export interface Rules {
  before: number
  after: number
  startEvery: number
  notice: number
  horizonDays: number
  perDay?: number
  tentativeBusy: boolean
  allDayBusy: boolean
  travel: boolean
  /** the jobs whose busy time counts; empty: every job */
  busySectors: MeetSector[]
}
export interface PageType {
  /** 1-40 of [a-z0-9-] */
  id: string
  minutes: number
  place: Place
  questions: GateQuestion[]
}
export type PageMode = 'instant' | 'ask'
export interface PageInput {
  slug: string
  title: string
  note?: string
  types: PageType[]
  hours: 'saved' | DayHours[]
  windows?: { start: number; end: number }[]
  rules: Rules
  mode: PageMode
  change: { allowed: boolean; untilMinutes: number }
  remind?: number
  gate: Gate
  confirmEmail: boolean
  limits: { endsAt?: number; maxBookings?: number }
  target: Target | null
  mailAccount?: string
  zone: string
}
export interface PageDoc extends PageInput {
  _id: string
  sector: MeetSector
  state: PageState
  rev: number
  createdAt: number
  updatedAt: number
  test?: true
}
export const BOOKING_STATES = ['asked', 'booking', 'booked', 'taken', 'declined', 'lapsed', 'cancelled'] as const
export type BookingState = (typeof BOOKING_STATES)[number]
export type CalendarState = 'none' | 'queued' | 'written' | 'pending' | 'failed' | 'clash'
export interface BookingRow {
  _id: string
  pageId: string
  typeId: string
  minutes: number
  start: number
  end: number
  state: BookingState
  calendar: CalendarState
  calendarError?: string
  checked?: 'live' | 'copy'
  who: { name: string; email?: string; confirmed: boolean; personId?: string; otherJob?: true; invited: boolean }
  answers: Record<string, string>
  differs?: { field: string; theirs: string; held: string }[]
  place: Place
  join?: string
  eventId?: string
  opId?: string
  attendee?: 'needsAction' | 'accepted' | 'declined' | 'tentative'
  history: { at: number; what: string }[]
  publicId: string
  createdAt: number
  cancelledBy?: 'visitor' | 'owner' | 'calendar'
  test?: true
}
/** What wants him now (`meet:attention`): a row a tell and Today read, his own words and a time only. */
export interface AttentionRow {
  key: string
  kind: 'booking.made' | 'booking.asked' | 'booking.changed' | 'calendar.pending' | 'calendar.clash' | 'poll.complete' | 'poll.closing' | 'codes.capped' | 'contact.unconfirmed'
  sector: MeetSector
  title: string
  at: number
  by?: number
  ref: { table: string; id: string }
}

export interface MeetList {
  polls: PollRow[]
  pages: PageRow[]
}

export interface AnswerRow {
  _id: string
  name: string
  email?: string
  confirmed: boolean
  personId?: string
  otherJob?: true
  /** index into the poll's invitees */
  invitee?: number
  must: boolean
  /** one character a cell: '0' not free, '1' free, '2' if needed */
  cells: string
  answers: Record<string, string>
  at: number
  updatedAt: number
}
export type InviteeAnswer = 'free' | 'if-needed' | 'cant' | 'no-answer'
export interface InviteeState extends Invitee {
  state: InviteeAnswer
  answerId?: string
}
/** A run of cells the meeting fits in; the ids are AnswerRow ids. */
export interface Ranked {
  /** the index of the run's first cell */
  start: number
  cells: number[]
  from?: number
  to?: number
  date?: string
  free: string[]
  ifNeeded: string[]
  cant: string[]
  lostMust: string[]
  mine: boolean
  span?: number
}
export interface PollReport {
  poll: PollDoc
  cells: Cell[]
  /** one character a cell, '1' where he is busy */
  busy: string
  answers: AnswerRow[]
  invitees: InviteeState[]
  ranked: Ranked[]
}

// ── public ids and addresses ───────────────────────────────────────────

/** A poll's public id: 16 URL-safe characters (96 bits). */
export const PUBLIC_ID = /^[A-Za-z0-9_-]{16}$/

/**
 * A fresh public id: 12 random bytes as base64url, 16 characters. Made by the caller, since LifeOS mints nothing
 * random (CONTRACT.md §0); `random` is the platform's own source unless a test hands one.
 */
export function newPublicId(random: (bytes: Uint8Array) => Uint8Array = (bytes) => globalThis.crypto.getRandomValues(bytes)): string {
  const bytes = random(new Uint8Array(12))
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_')
}

/** A personal link's secret: 32 random bytes as base64url, 43 characters, made here and shown once. */
export function newSecret(random: (bytes: Uint8Array) => Uint8Array = (bytes) => globalThis.crypto.getRandomValues(bytes)): string {
  const bytes = random(new Uint8Array(32))
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A booking page's address, or one of its lengths' (`/b/<slug>/<type>`). */
export const pageAddress = (origin: string, slug: string, typeId?: string): string => publicAddress(origin, `/b/${slug}${typeId ? `/${typeId}` : ''}`)

/** A slug from his title: lower case, a dash between words, 48 at most. */
export function slugOf(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '')
}
export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/

/** The address a path LifeOS answered (`/p/<id>`) has on the public origin. */
export const publicAddress = (origin: string, path: string): string => `${origin.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`

/** A poll's own address, or null while it has no public id (a draft). */
export const pollAddress = (origin: string, publicId: string | undefined): string | null => (publicId ? publicAddress(origin, `/p/${publicId}`) : null)

// ── times in his zone, 12-hour ─────────────────────────────────────────

const formats = new Map<string, Intl.DateTimeFormat>()
function format(zone: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${zone}|${JSON.stringify(options)}`
  let made = formats.get(key)
  if (!made) formats.set(key, (made = new Intl.DateTimeFormat('en-US', { ...options, timeZone: zone })))
  return made
}

/** "2:00 PM": an instant's clock time in `zone`. */
export const clockIn = (ms: number, zone: string): string => format(zone, { hour: 'numeric', minute: '2-digit', hour12: true }).format(ms)

/** "Mon, Dec 14": an instant's day in `zone`. */
export const dayIn = (ms: number, zone: string): string => format(zone, { weekday: 'short', month: 'short', day: 'numeric' }).format(ms)

/** "2026-12-14": an instant's date in `zone`, as a date field holds it. */
export function dateIn(ms: number, zone: string): string {
  const parts = format(zone, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ms)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** The minutes of his day an instant falls on in `zone` (9:30 AM is 570). */
export function minuteIn(ms: number, zone: string): number {
  const parts = format(zone, { hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(ms)
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24
  return hour * 60 + Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
}

/**
 * The instant a wall-clock time has in `zone`: `minute` minutes into `date` there (9:00 AM on Dec 14 in Chicago).
 * Read from the zone itself, never from today's offset, so a date across a change of clocks lands right. A time a
 * spring-forward skips moves on by the hour skipped (2:30 AM is 3:30 AM), as a clock does.
 */
export function instantIn(date: string, minute: number, zone: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const wall = Date.UTC(y!, m! - 1, d!, 0, minute)
  // The zone's offset at a guess, then again at the answer, which settles it on either side of a change.
  const offsetAt = (at: number): number => {
    const parts = format(zone, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(at)
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
    return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour') % 24, part('minute'), part('second')) - Math.floor(at / 1000) * 1000
  }
  const first = wall - offsetAt(wall)
  const second = wall - offsetAt(first)
  // A wall time that never happened reads back another: take it at the offset before the jump, an hour on.
  return minuteIn(second, zone) === ((minute % 1440) + 1440) % 1440 ? second : wall - offsetAt(second)
}

/**
 * A length of time as the makers' choices say it, and so everywhere it is said (Share's names, the report, the held
 * card): "45 min", "1 hour", "2 hours", "1 h 30 min", "1 day", "7 days". Zero is "None", a choice's word; a sentence
 * leaves out a clause whose value is none rather than say it.
 */
export function minutesWords(m: number): string {
  if (m === 0) return 'None'
  if (m < 60) return `${m} min`
  if (m % 1440 === 0) return `${m / 1440} day${m === 1440 ? '' : 's'}`
  if (m % 60 === 0) return `${m / 60} hour${m === 60 ? '' : 's'}`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}

/** "1 booking", "3 bookings", "10,000 bookings": a count with its noun, one or many, its thousands grouped. */
export const countWords = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "9:00 AM": minutes of a day as his clock says them. */
export function minuteWords(minute: number): string {
  const m = ((minute % 1440) + 1440) % 1440
  const hour = Math.floor(m / 60)
  return `${hour % 12 || 12}:${String(m % 60).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`
}

/** "9:00 to 9:30 AM", or "11:30 AM to 12:30 PM" across noon: two clock words, the first's AM or PM kept only when they differ. */
export function spanOf(from: string, to: string): string {
  const half = (words: string) => words.slice(-2)
  return `${half(from) === half(to) ? from.slice(0, -3) : from} to ${to}`
}

/** An instant span in `zone`, as `spanOf` says it. */
export const spanIn = (from: number, to: number, zone: string): string => spanOf(clockIn(from, zone), clockIn(to, zone))

const DATE_WORDS = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
/** "Mon, Dec 14": a zone-less date ('2026-12-14') as words. */
export const dateWords = (date: string): string => DATE_WORDS.format(Date.parse(`${date}T12:00:00Z`))

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

const MONTH_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const monthDay = (date: string): string => MONTH_DAY.format(Date.parse(`${date}T12:00:00Z`))
const dayNumber = (date: string): number => Date.parse(`${date}T12:00:00Z`) / 86_400_000

/** "Dec 14 to 18, Dec 21": dates as runs of days in a row, the maker's words and the held card's. */
export function datesSummary(dates: readonly string[]): string {
  const runs: [string, string][] = []
  for (const date of [...dates].sort()) {
    const last = runs.at(-1)
    if (last && Math.round(dayNumber(date) - dayNumber(last[1])) === 1) last[1] = date
    else runs.push([date, date])
  }
  return runs.map(([a, b]) => (a === b ? monthDay(a) : `${monthDay(a)} to ${a.slice(0, 7) === b.slice(0, 7) ? Number(b.slice(8)) : monthDay(b)}`)).join(', ')
}

/** "Mondays and Wednesdays", "Weekdays", "Every day". */
export function weekdaysSummary(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  if (sorted.length === 7) return 'Every day'
  if (sorted.join() === '1,2,3,4,5') return 'Weekdays'
  const names = sorted.map((d) => `${WEEKDAY_NAMES[d]}s`)
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** A question's kind as the gate builder names it. */
export const KIND_WORDS: Record<GateQuestionKind, string> = {
  short: 'Short answer',
  long: 'Long answer',
  choice: 'Choice',
  dropdown: 'Dropdown',
  phone: 'Phone number'
}

/** "Central Time": a zone by its name, as the report says it; an engine with no such name keeps the zone's own. */
export function zoneWords(zone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(0).find((p) => p.type === 'timeZoneName')?.value ?? zone
  } catch {
    return zone
  }
}

/** The weekday (0 = Sunday) of a zone-less date. */
export const weekdayOf = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay()

/** A zone-less date `days` on. */
export function addDate(date: string, days: number): string {
  const at = new Date(`${date}T12:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

/** Days between two zone-less dates (b after a is positive). */
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)

/**
 * When something closes, said as near as it is: "today", "tomorrow", the weekday within the week ("Fri"), else
 * the date ("Dec 20"). Days are his in `zone`.
 */
export function closesWords(at: number, now: number, zone: string): string {
  const days = daysBetween(dateIn(now, zone), dateIn(at, zone))
  if (days <= 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days < 7) return format(zone, { weekday: 'short' }).format(at)
  return format(zone, { month: 'short', day: 'numeric' }).format(at)
}

// ── a row's line in Scheduling ─────────────────────────────────────────

/** The state a row's mark draws: the status vocabulary's glyph, named in the row's words. */
export type MeetMark = { state: 'waiting' | 'watching' | 'queued' | 'stopped' | 'done' | 'paused'; word: string }

export function pollMark(row: Pick<PollRow, 'state' | 'needsHim'>): MeetMark {
  if (row.needsHim) return { state: 'waiting', word: 'Needs you' }
  switch (row.state) {
    case 'draft':
      return { state: 'queued', word: 'Draft' }
    case 'open':
      return { state: 'watching', word: 'Open' }
    case 'closed':
      return { state: 'stopped', word: 'Closed' }
    case 'picked':
      return { state: 'done', word: 'Time picked' }
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * Whether a set meeting is a whole day: a days poll's pick marked all day, or one a day long (a list's row carries no
 * mark). One rule for every line that says it: the list's row, the report's header and its row for the meeting.
 */
/** The pick that stands: the meeting a poll made, unless it has left his calendar, when there is none to move. */
export const setPick = (poll: Pick<PollDoc, 'picked'>): PollDoc['picked'] => (poll.picked && poll.picked.goneAt === undefined ? poll.picked : undefined)

export const allDayPick = (mode: PollDoc['mode'], picked: { start: number; end: number; allDay?: boolean }): boolean => mode === 'days' && (picked.allDay === true || picked.end - picked.start >= 23 * 3_600_000)

/** A poll's one line of state: what he would ask of it first. */
export function pollLine(row: PollRow, now: number, zone: string): string {
  if (row.state === 'draft') return 'Draft, not shared yet'
  // A days poll picked all day says so, never a midnight clock.
  if (row.state === 'picked' && row.picked) return `Set for ${dayIn(row.picked.start, zone)}, ${allDayPick(row.mode, row.picked) ? 'all day' : clockIn(row.picked.start, zone)}`
  const answers = row.asked > 0 ? `${row.answered} of ${row.asked} answered` : row.answers ? plural(row.answers, 'answer') : 'No answers yet'
  if (row.state === 'closed') return row.needsHim ? `Closed, ${answers}, pick a time` : `Closed, ${answers}`
  if (row.asked > 0 && row.answered >= row.asked) return 'Everyone has answered, pick a time'
  return row.closesAt ? `${answers}, closes ${closesWords(row.closesAt, now, zone)}` : answers
}

export function pageMark(row: Pick<PageRow, 'state' | 'needsHim'>): MeetMark {
  if (row.needsHim) return { state: 'waiting', word: 'Needs you' }
  switch (row.state) {
    case 'draft':
      return { state: 'queued', word: 'Draft' }
    case 'live':
      return { state: 'watching', word: 'Live' }
    case 'paused':
      return { state: 'paused', word: 'Paused' }
    case 'ended':
      return { state: 'stopped', word: 'Ended' }
  }
}

/** A booking page's one line of state. */
export function pageLine(row: PageRow): string {
  if (row.requests > 0) return `${plural(row.requests, 'request')} ${row.requests === 1 ? 'waits' : 'wait'} for you`
  if (row.pending > 0) return `${plural(row.pending, 'booking')} not in the calendar yet`
  if (row.state === 'draft') return 'Draft, not shared yet'
  if (row.state === 'paused') return 'Paused'
  if (row.state === 'ended') return 'Ended'
  if (row.bookedThisWeek > 0) return `${row.bookedThisWeek} booked this week`
  return row.upcoming > 0 ? `${row.upcoming} coming up` : 'No bookings yet'
}

/** Whether anything in the list waits on him: Agenda's Scheduling press wears the wait mark while it does. */
export const listNeedsHim = (list: MeetList | null | undefined): boolean => !!list && (listOf(list).polls.some((p) => p.needsHim) || listOf(list).pages.some((p) => p.needsHim))

/** A list whatever LifeOS answered: a stray shape (an older LifeOS, a fault's answer) is an empty one, never a throw. */
export function listOf(value: unknown): MeetList {
  const list = value as Partial<MeetList> | null | undefined
  return { polls: Array.isArray(list?.polls) ? list.polls : [], pages: Array.isArray(list?.pages) ? list.pages : [] }
}

// ── a booking in words ─────────────────────────────────────────────────

/** Where a booking stands, in words: every state has some, none is a bare badge. */
export function bookingWords(b: Pick<BookingRow, 'state' | 'cancelledBy'>): string {
  switch (b.state) {
    case 'asked':
      return 'Asks for this time'
    case 'booking':
      return 'Being booked'
    case 'booked':
      return 'Booked'
    case 'taken':
      return 'That time was taken first'
    case 'declined':
      return 'You declined it'
    case 'lapsed':
      return 'Lapsed with no answer'
    case 'cancelled':
      return b.cancelledBy === 'visitor' ? 'They cancelled' : b.cancelledBy === 'calendar' ? 'Gone from the calendar' : 'You cancelled it'
  }
}

/** LifeOS's reason as the end of one of our lines: no capital after the colon (an acronym keeps its), no stop. */
export function reasonOf(reason: string): string {
  const trimmed = reason.trim().replace(/[.\s]+$/, '')
  return /^[A-Z][a-z]/.test(trimmed) ? trimmed[0]!.toLowerCase() + trimmed.slice(1) : trimmed
}

/**
 * A booking's state on its sheet: a booked time the calendar does not hold yet says so, never plain "Booked" (a write
 * that waits, was refused, or now clashes).
 */
export function sheetWords(b: Pick<BookingRow, 'state' | 'cancelledBy' | 'calendar'>): string {
  if (b.state === 'booked' && (b.calendar === 'queued' || b.calendar === 'pending' || b.calendar === 'failed')) return 'Held, not on the calendar yet'
  if (b.state === 'booked' && b.calendar === 'clash') return 'Booked, clashes now'
  return bookingWords(b)
}

/** Where its meeting stands in his calendar, in words. */
export function calendarWords(b: Pick<BookingRow, 'calendar' | 'calendarError' | 'state'>): string {
  switch (b.calendar) {
    case 'none':
      return b.state === 'asked' ? 'Not on the calendar until you approve it' : 'Not on the calendar'
    case 'queued':
      return 'On its way to the calendar'
    case 'written':
      return 'On the calendar'
    case 'pending':
      // No carrier took the write within a minute, or the one it needs cannot carry it now: LifeOS says which.
      return b.calendarError ? `Waiting to reach the calendar: ${reasonOf(b.calendarError)}` : 'Waiting to reach the calendar'
    case 'failed':
      return b.calendarError ? `The calendar refused it: ${reasonOf(b.calendarError)}` : 'The calendar refused it'
    case 'clash':
      return 'Something else is in the calendar at this time now'
  }
}

/** Whether a booking still stands to happen (asked, being booked or booked). */
export const bookingStands = (b: Pick<BookingRow, 'state'>): boolean => b.state === 'asked' || b.state === 'booking' || b.state === 'booked'

/** "Mon to Thu 9:00 AM to 5:00 PM, Fri 9:00 AM to 12:00 PM": a week of hours, days of one span run together. */
export function hoursWords(hours: readonly DayHours[]): string {
  const order = [1, 2, 3, 4, 5, 6, 0]
  const said = (day: DayHours) => day.map((r) => spanOf(minuteWords(r.from), minuteWords(r.to))).join(' and ')
  const runs: { from: number; to: number; words: string }[] = []
  for (const d of order) {
    const day = hours[d] ?? []
    if (!day.length) continue
    const words = said(day)
    const last = runs.at(-1)
    const prev = last ? order[order.indexOf(last.to) + 1] : undefined
    if (last && last.words === words && prev === d) last.to = d
    else runs.push({ from: d, to: d, words })
  }
  if (!runs.length) return 'No open hours'
  return runs.map((r) => `${r.from === r.to ? WEEKDAY_SHORT[r.from] : `${WEEKDAY_SHORT[r.from]} to ${WEEKDAY_SHORT[r.to]}`} ${r.words}`).join(', ')
}

/** What LifeOS puts on an event meet made (`events.meet`): the poll it picked or the booking it is. */
export interface EventMeet {
  kind: 'poll' | 'booking'
  id: string
}

/** An event's `meet`, where it has a whole one; anything else (an older LifeOS, a stray shape) is none. */
export function eventMeetOf(event: unknown): EventMeet | null {
  const meet = (event as { meet?: unknown } | null)?.meet as Partial<EventMeet> | undefined
  if (!meet || (meet.kind !== 'poll' && meet.kind !== 'booking') || typeof meet.id !== 'string' || !meet.id) return null
  return { kind: meet.kind, id: meet.id }
}

/** Where meet made a contact (`people.source`): this job's poll or page, its title then, and when. */
export interface PersonSource {
  kind: 'meet'
  what: 'poll' | 'page'
  id: string
  title: string
  sector: MeetSector
  at: number
}

/** A person's `source`, where meet made them; anything else is none. */
export function personSourceOf(person: unknown): PersonSource | null {
  const source = (person as { source?: unknown } | null)?.source as Partial<PersonSource> | undefined
  if (!source || source.kind !== 'meet' || (source.what !== 'poll' && source.what !== 'page')) return null
  if (typeof source.id !== 'string' || typeof source.title !== 'string' || typeof source.at !== 'number') return null
  return source as PersonSource
}

/** A held `meet.publish` (an agent's poll or page waiting for his Publish), as the host writes it. */
export interface MeetPublishPayload {
  kind: 'poll' | 'page'
  id: string
  sector: MeetSector
  rev: number
  title: string
  /** The poll or page in words, a line each. */
  content: string[]
  publicId?: string
}

/**
 * What his Publish does, the sentence the Outbox draws above a held publish's words: its link opens, and no more. Who
 * may answer, what mail goes and whether a booking waits for him are the words' own lines (the host's `pollWords`,
 * `pageWords`), so the sentence can never say otherwise.
 */
export function publishEffect(kind: 'poll' | 'page'): string {
  return kind === 'poll' ? "Opens the poll's link to visitors." : "Opens the booking page's link to visitors."
}

/** The lines of a held publish's words; a payload with none (an older host, a stray shape) has none. */
export function publishLines(payload: unknown): string[] {
  const content = (payload as { content?: unknown } | null)?.content
  const lines = Array.isArray(content) ? content : typeof content === 'string' ? content.split('\n') : []
  return lines.filter((l): l is string => typeof l === 'string' && l.trim() !== '')
}

/**
 * What a meeting's prep page carries of the poll or booking that made it (`PrepPage.meet`, gathered by the host):
 * its title and the gate's answers, each a label over plain text.
 */
export interface PrepMeet {
  kind: 'poll' | 'booking'
  id: string
  title: string
  answers: { label: string; text: string }[]
}

/** A prep page's `meet`, where it has a whole one; answers with no words are left out. */
export function prepMeetOf(page: unknown): PrepMeet | null {
  const meet = (page as { meet?: unknown } | null)?.meet as Partial<PrepMeet> | undefined
  if (!meet || (meet.kind !== 'poll' && meet.kind !== 'booking') || typeof meet.id !== 'string' || typeof meet.title !== 'string') return null
  const answers = Array.isArray(meet.answers) ? meet.answers.filter((a) => typeof a?.label === 'string' && typeof a?.text === 'string' && a.text.trim() !== '') : []
  return { kind: meet.kind, id: meet.id, title: meet.title, answers }
}

/** One row of a person's meetings set up (the People page): a booking of theirs or a poll they answered. */
export interface MeetingRow {
  key: string
  kind: 'booking' | 'poll'
  id: string
  /** a booking's page */
  pageId?: string
  title: string
  /** where it stands, in words */
  line: string
  /** a booking's start, or when they answered a poll */
  at: number
}

const POLL_ANSWERED: Record<string, string> = { open: 'Answered', closed: 'Answered, the poll closed', picked: 'Answered, a time was picked' }

/** `work.meet.byPerson`'s answer as rows, newest first. A booking cancelled by someone it does not name is "Cancelled". */
export function meetingRows(got: { bookings: { id: string; pageId: string; title: string; start: number; state: string }[]; polls: { id: string; title: string; at: number; state: string }[] }): MeetingRow[] {
  const bookings = got.bookings.map((b): MeetingRow => ({
    key: `booking:${b.id}`,
    kind: 'booking',
    id: b.id,
    pageId: b.pageId,
    title: b.title,
    line: b.state === 'cancelled' ? 'Cancelled' : (BOOKING_STATES as readonly string[]).includes(b.state) ? bookingWords({ state: b.state as BookingState }) : '',
    at: b.start
  }))
  const polls = got.polls.map((p): MeetingRow => ({ key: `poll:${p.id}`, kind: 'poll', id: p.id, title: p.title, line: POLL_ANSWERED[p.state] ?? 'Answered', at: p.at }))
  return [...bookings, ...polls].sort((a, b) => b.at - a.at)
}
