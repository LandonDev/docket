import type { Eta, EtaBasis, EtaMoveWhy, Usual } from './contract-eta'

/**
 * How an expected time is said (docs/agents/etas.md "The words"): a
 * 12-hour clock in the reader's timezone, "about 3:40 PM"; another day
 * "about 9:15 AM tomorrow", then the weekday, then the date. `zone` is an
 * IANA name; absent, the device's own. A window passes none; the host
 * passes his (the zone his desktop last reported), since its own clock
 * runs elsewhere.
 */

const formats = new Map<string, Intl.DateTimeFormat>()
function format(zone: string | undefined, key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const id = `${zone ?? ''}|${key}`
  let f = formats.get(id)
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { ...options, ...(zone ? { timeZone: zone } : {}) })
    } catch {
      f = new Intl.DateTimeFormat('en-US', options)
    }
    formats.set(id, f)
  }
  return f
}

const MIN = 60_000
const HOUR = 60 * MIN

/** The calendar day of `at` in the zone, as days since the epoch. */
function dayOf(at: number, zone?: string): number {
  const p = Object.fromEntries(
    format(zone, 'day', { year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(at)
      .map((x) => [x.type, Number(x.value)])
  ) as Record<string, number>
  return Math.round(Date.UTC(p.year, p.month - 1, p.day) / 86_400_000)
}

/** A time more than half an hour off is said to the nearest five minutes; a nearer one to the minute. */
export function roundEta(at: number, now: number): number {
  const step = at - now > 30 * MIN ? 5 * MIN : MIN
  return Math.round(at / step) * step
}

/** "3:40 PM"; another day "9:15 AM tomorrow", "9:15 AM Wed", "9:15 AM Dec 14". */
export function clockWords(at: number, now: number, zone?: string): string {
  const time = format(zone, 'time', { hour: 'numeric', minute: '2-digit', hour12: true }).format(at)
  const days = dayOf(at, zone) - dayOf(now, zone)
  if (days <= 0) return time
  if (days === 1) return `${time} tomorrow`
  if (days < 7) return `${time} ${format(zone, 'weekday', { weekday: 'short' }).format(at)}`
  return `${time} ${format(zone, 'date', { month: 'short', day: 'numeric' }).format(at)}`
}

/**
 * A time for a column of times, with no "about" (the column's heading says
 * what they are): "8:20 AM" today, and for another day the day with the
 * hour alone, "Wed 8 AM", then "Dec 16", since a time a day off is known no
 * nearer and a column is narrow. Never earlier than now.
 */
export function clockShort(at: number, now: number, zone?: string): string {
  const raw = Math.max(at, now)
  const t = roundEta(raw, now)
  if (dayOf(t, zone) <= dayOf(now, zone)) return format(zone, 'time', { hour: 'numeric', minute: '2-digit', hour12: true }).format(t)
  // The instant itself, rounded once, to the nearest whole hour of the zone's own clock (an offset of half an
  // hour is no whole hour of the epoch's), and said by the day that hour falls on: half past eleven at night is
  // midnight of the next day. Where the nearer hour is none on that clock (the clocks change), the other is taken.
  const minuteOf = (x: number): number => Number(format(zone, 'minute', { minute: 'numeric' }).format(x))
  const floor = raw - (raw % MIN)
  const minutes = minuteOf(floor)
  const down = floor - minutes * MIN
  const up = floor + (60 - minutes) * MIN
  const hour = (minutes >= 30 ? [up, down] : [down, up]).find((x) => minuteOf(x) === 0)
  const date = (x: number): string => format(zone, 'date', { month: 'short', day: 'numeric' }).format(x)
  if (hour === undefined) return date(raw)
  if (dayOf(hour, zone) - dayOf(now, zone) >= 7) return date(hour)
  // Rounded down into today (a clock change): the day still says which.
  return `${format(zone, 'weekday', { weekday: 'short' }).format(hour)} ${format(zone, 'hour', { hour: 'numeric', hour12: true }).format(hour)}`
}

/** "about 3:40 PM". The time is never said earlier than now. */
export function etaWords(at: number, now: number, zone?: string): string {
  return `about ${clockWords(roundEta(Math.max(at, now), now), now, zone)}`
}

/** "8 min", "1 hr 20 min", "3 hr"; under a minute, "1 min". */
export function durationWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MIN))
  if (minutes < 60) return `${minutes} min`
  const rounded = minutes >= 180 ? Math.round(minutes / 15) * 15 : Math.round(minutes / 5) * 5
  const h = Math.floor(rounded / 60)
  const m = rounded % 60
  return m ? `${h} hr ${m} min` : `${h} hr`
}

/** "late by 20 min". */
export const lateWords = (late: number): string => `late by ${durationWords(late)}`

/** "3:20 to 4:15 PM", "11:40 AM to 1:10 PM", across days "9:15 PM to 12:30 AM tomorrow". */
export function rangeWords(low: number, high: number, now: number, zone?: string): string {
  const a = clockWords(roundEta(Math.max(low, now), now), now, zone)
  const b = clockWords(roundEta(Math.max(high, now), now), now, zone)
  if (a === b) return a
  const sameHalf = a.slice(-3) === b.slice(-3) && !/[a-z]$/.test(b) && dayOf(low, zone) === dayOf(high, zone)
  return `${sameHalf ? a.slice(0, -3) : a} to ${b}`
}

/** A time for a row's end: "about 3:40 PM", or once it is late "late by 20 min, now about 4:10 PM". */
export function etaLine(eta: Pick<Eta, 'at' | 'late'>, now: number, zone?: string): string {
  const about = etaWords(eta.at, now, zone)
  return eta.late && eta.late >= MIN ? `${lateWords(eta.late)}, now ${about}` : about
}

const WAIT_WORDS: Record<string, (w: NonNullable<EtaBasis['waits']>[number], now: number, zone?: string) => string> = {
  'gate-queue': (w) => `${durationWords(w.ms)} in the test queue${w.ahead ? ` behind ${w.ahead}` : ''}`,
  limit: (w, now, zone) => (w.until ? `a usage limit until ${clockWords(w.until, now, zone)}` : 'a usage limit'),
  sibling: (w) => `${durationWords(w.ms)} for the thread it waits on`,
  slot: (w) => `${durationWords(w.ms)} for a free slot`,
  steps: (w) => `${durationWords(w.ms)} for the steps before it`
}

/** What a time rests on, in one or two plain sentences for the hover. */
export function basisWords(basis: EtaBasis, now: number, zone?: string): string {
  const n = basis.samples
  let first: string
  if (basis.from === 'estimates') {
    const r = basis.ratio ?? 1
    const off = Math.round(Math.abs(r - 1) * 100)
    const ran = off < 8 ? 'which have run close' : r > 1 ? `which have run ${off}% over` : `which have run ${off}% under`
    first = n > 0 ? `From its own estimates, ${ran} (${n} judged).` : 'From its own estimates, not yet judged against a finished step.'
  } else if (basis.from === 'measured') {
    first = n > 0 ? `From its last ${n === 1 ? 'run' : `${Math.min(n, 99)} runs`}.` : 'From what such a step usually takes.'
  } else {
    first = n > 0 ? `From ${n >= 100 ? 'hundreds of' : n} finished ${n === 1 ? 'step' : 'steps and threads'} like it, and its pace so far.` : 'From its pace so far.'
  }
  const waits = (basis.waits ?? []).filter((w) => w.ms >= MIN || w.until).map((w) => WAIT_WORDS[w.kind]?.(w, now, zone) ?? '')
  const counted = waits.filter(Boolean).length ? `${first} Counts ${waits.filter(Boolean).join(', ')}.` : first
  return basis.noLimit ? `${counted} Its review has no round limit, so it may run well past this.` : counted
}

/** The hover's whole text: the range, then what it rests on. */
export function etaTitle(eta: Eta, now: number, zone?: string): string {
  return `Likely ${rangeWords(eta.low, eta.high, now, zone)}. ${basisWords(eta.basis, now, zone)}`
}

/** The hover of a time that may be late: "Late by 20 min. Likely 3:20 to 4:15 PM. From …". */
export function etaHover(eta: Eta, now: number, zone?: string): string {
  const late = eta.late && eta.late >= MIN ? `L${lateWords(eta.late).slice(1)}. ` : ''
  return `${late}${etaTitle(eta, now, zone)}`
}

const WHY_WORDS: Record<EtaMoveWhy, (step?: string) => string> = {
  'step-late': (t) => (t ? `"${t}" is taking longer than expected` : 'a step is taking longer than expected'),
  'step-early': (t) => (t ? `"${t}" finished sooner than expected` : 'a step finished sooner than expected'),
  'more-work': () => 'work was added',
  'less-work': () => 'there is less left than there was',
  'gate-failed': () => 'the tests failed once and are running again',
  'review-round': () => 'the review asked for another round',
  limit: () => 'it is stopped on a usage limit',
  queue: () => 'the test queue is longer',
  late: () => 'it has run past its time',
  estimate: () => 'it gave a new estimate',
  'thread-started': (t) => (t ? `"${t}" started` : 'a thread started'),
  other: () => 'the expected time moved'
}

/** Why a time moved, in plain words with no time in them: what the host writes as a timeline entry's `text`. `step` names the step where one is the cause. */
export const moveCause = (why: EtaMoveWhy, step?: string): string => WHY_WORDS[why]?.(step) ?? WHY_WORDS.other()

/**
 * A moved time as the timeline says it, in the reader's zone: "Now about
 * 4:10 PM: the tests failed once and are running again". `text` is the
 * cause the host wrote (`moveCause`); with no known cause the old time is
 * said in its place.
 */
export function etaMoveWords(move: { eta: number; was?: number; why?: EtaMoveWhy; text?: string }, now: number, zone?: string): string {
  const head = `Now ${etaWords(move.eta, Math.min(now, move.eta), zone)}`
  const why = move.why ?? 'other'
  if (why !== 'other') return `${head}: ${move.text || moveCause(why)}`
  return move.was !== undefined ? `${head} (was ${clockWords(roundEta(move.was, Math.min(now, move.was)), now, zone)})` : head
}

/** "usually 8 min". */
export const usualWords = (usual: Pick<Usual, 'median'>): string => `usually ${durationWords(usual.median)}`

/**
 * What is left of a thing that usually takes `usual` once `elapsed` of it
 * has passed: the usual length less what has passed, and past it a share
 * of what has passed, so a time said from it is never in the past.
 */
export function usualLeft(usual: Pick<Usual, 'median' | 'high'>, elapsed: number): number {
  if (elapsed < usual.median) return usual.median - elapsed
  if (elapsed < usual.high) return Math.max((usual.high - elapsed) / 2, MIN)
  return Math.max(elapsed * 0.2, MIN)
}

const CLOCK = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([ap])\.?m\b\.?/gi

/**
 * A clock time in a status sentence that disagrees with the host's: the
 * first time named ("done by 3 PM", "about 4:10 pm") read in the zone, on
 * the day that puts it nearest the host's finish, and set against the
 * host's range (widened by a quarter of an hour either side). Null when
 * the sentence names no time, the host has none, or they agree.
 */
export function statusTimeClash(line: string, finish: Pick<Eta, 'at' | 'low' | 'high'> | null | undefined, zone?: string): { said: number; host: number } | null {
  if (!finish) return null
  CLOCK.lastIndex = 0
  const m = CLOCK.exec(line)
  if (!m) return null
  const hour = (Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0)
  const minute = Number(m[2] ?? 0)
  // The wall clock of the zone at the host's finish, and the named time on that day and the days either side.
  const p = Object.fromEntries(
    format(zone, 'wall', { hourCycle: 'h23', hour: 'numeric', minute: 'numeric' })
      .formatToParts(finish.at)
      .map((x) => [x.type, Number(x.value)])
  ) as Record<string, number>
  const offset = (hour - (p.hour % 24)) * HOUR + (minute - p.minute) * MIN
  let said = finish.at + offset
  for (const day of [-1, 1]) if (Math.abs(finish.at + offset + day * 24 * HOUR - finish.at) < Math.abs(said - finish.at)) said = finish.at + offset + day * 24 * HOUR
  const slack = 15 * MIN
  return said >= finish.low - slack && said <= finish.high + slack ? null : { said, host: finish.at }
}
