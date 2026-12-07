/**
 * The visitor's side of time (the plan's "Time zones are first-class"): every
 * time on a public page is in the visitor's zone, on their 12 or 24 hour
 * habit, with his zone named beside it. A day heading is the visitor's local
 * day, so a time near midnight sits under the day they live it, and a wall
 * time a fall-back night repeats carries its zone's short name. Pure: the
 * zone, the instant and the locale come in; nothing reads the clock.
 */

export type Clock = 'h12' | 'h23'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const formats = new Map<string, Intl.DateTimeFormat>()
function format(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let f = formats.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, options)
    formats.set(key, f)
  }
  return f
}

/** The zone this browser lives in, else UTC. */
export function detectZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** Whether a zone name is one this browser can draw. */
export function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** The page's words are English; dates follow the visitor's English (en-GB writes "Mon 14 Dec"), any other language US English. */
export function pageLocale(language: string): string {
  return /^en(-|$)/i.test(language) ? language : 'en-US'
}

/** The visitor's habit: a 12-hour clock with AM and PM, or the 24-hour one. */
export function clockOf(language: string): Clock {
  const cycle = new Intl.DateTimeFormat(language, { hour: 'numeric' }).resolvedOptions().hourCycle
  return cycle === 'h11' || cycle === 'h12' ? 'h12' : 'h23'
}

export type Wall = { date: string; minute: number; weekday: number }

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** What a wall clock in `zone` reads at `at`: its date, the minute of its day and the weekday (0 is Sunday). */
export function wallOf(zone: string, at: number): Wall {
  const parts = format('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const hour = Number(get('hour')) % 24
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minute: hour * 60 + Number(get('minute')), weekday: WEEKDAYS.indexOf(get('weekday')) }
}

/** Minutes `zone` is east of UTC at `at`. */
export function offsetAt(zone: string, at: number): number {
  const floor = Math.floor(at / MINUTE) * MINUTE
  const wall = wallOf(zone, floor)
  const [y, m, d] = wall.date.split('-').map(Number)
  return Math.round((Date.UTC(y!, m! - 1, d!) + wall.minute * MINUTE - floor) / MINUTE)
}

const wallKey = (w: Wall) => `${w.date} ${w.minute}`

/**
 * Which of a repeated wall time `at` is: 0 the first, 1 the second, null when
 * the clock reads it once. A fall-back night reads its last hour twice.
 */
export function foldOf(zone: string, at: number): 0 | 1 | null {
  const back = offsetAt(zone, at - 6 * HOUR) - offsetAt(zone, at + 6 * HOUR)
  if (back <= 0) return null
  const here = wallKey(wallOf(zone, at))
  if (wallKey(wallOf(zone, at - back * MINUTE)) === here) return 1
  if (wallKey(wallOf(zone, at + back * MINUTE)) === here) return 0
  return null
}

/** The zone's short name at `at` ("CDT", "GMT+1"). */
export function zoneShort(zone: string, at: number, locale: string): string {
  return format(locale, { timeZone: zone, timeZoneName: 'short' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? zone
}

const nameOf = (zone: string, at: number, locale: string, style: 'longGeneric' | 'long'): string | null => {
  try {
    return format(locale, { timeZone: zone, timeZoneName: style }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? null
  } catch {
    return null // an engine without the generic style
  }
}

/**
 * The zone's everyday name ("Central Time"). Where a zone has none the data names its country ("United Kingdom
 * Time", which no one says): then its city's, named as the others are ("London Time").
 */
export function zoneLong(zone: string, at: number, locale: string): string {
  const generic = nameOf(zone, at, locale, 'longGeneric')
  const long = nameOf(zone, at, locale, 'long')
  const stem = generic?.replace(/ Time$/, '')
  if (generic && long && stem && stem !== generic && !long.startsWith(stem)) return `${zone.split('/').pop()!.replace(/_/g, ' ')} Time`
  return generic ?? long ?? zone
}

/**
 * Whether the hours between two zones change within the year from `at`: they change clocks on different days, or one
 * does and the other does not. A weekly poll's times are its next week's, so then they move by an hour across the year.
 */
export function gapShifts(a: string, b: string, at: number): boolean {
  const gap = (t: number) => offsetAt(a, t) - offsetAt(b, t)
  const first = gap(at)
  for (let week = 1; week <= 53; week++) if (gap(at + week * 7 * 86_400_000) !== first) return true
  return false
}

/** A time of day as the visitor reads it: "10:00 AM" or "10:00"; a repeated hour adds its zone's short name. */
export function timeWords(at: number, zone: string, clock: Clock, locale: string): string {
  const words = format(locale, { timeZone: zone, hour: clock === 'h23' ? '2-digit' : 'numeric', minute: '2-digit', hourCycle: clock }).format(at)
  return foldOf(zone, at) === null ? words : `${words} ${zoneShort(zone, at, locale)}`
}

/** A row's label beside the grid: "10 AM" on a 12-hour clock, "10:00" on a 24-hour one, the minutes kept off the hour. */
export function hourWords(at: number, zone: string, clock: Clock, locale: string): string {
  const wall = wallOf(zone, at)
  const onHour = wall.minute % 60 === 0
  const words = format(locale, clock === 'h12' && onHour ? { timeZone: zone, hour: 'numeric', hourCycle: clock } : { timeZone: zone, hour: clock === 'h23' ? '2-digit' : 'numeric', minute: '2-digit', hourCycle: clock }).format(at)
  return foldOf(zone, at) === null ? words : `${words} ${zoneShort(zone, at, locale)}`
}

/** A span the visitor reads: "10:00 to 10:30 AM", "10:30 AM to 1:00 PM", "13:00 to 13:30". */
export function spanWords(start: number, end: number, zone: string, clock: Clock, locale: string): string {
  const a = timeWords(start, zone, clock, locale)
  const b = timeWords(end, zone, clock, locale)
  if (clock === 'h12') {
    const [, aTime, aHalf] = /^(.*) (AM|PM)$/i.exec(a) ?? []
    const [, , bHalf] = /^(.*) (AM|PM)$/i.exec(b) ?? []
    if (aTime && aHalf && aHalf === bHalf) return `${aTime} to ${b}`
  }
  return `${a} to ${b}`
}

const utcDay = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y!, m! - 1, d!)
}

/** A calendar day's words: its short weekday, the day's number, its short month, and the whole of it for a reader. */
export function dayWords(date: string, locale: string): { weekday: string; day: string; month: string; long: string; monthDay: string } {
  const at = utcDay(date)
  const short = format(locale, { timeZone: 'UTC', weekday: 'short' }).format(at)
  return {
    weekday: short,
    day: String(Number(date.slice(8))),
    month: format(locale, { timeZone: 'UTC', month: 'short' }).format(at),
    long: format(locale, { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(at),
    monthDay: format(locale, { timeZone: 'UTC', month: 'long', day: 'numeric' }).format(at)
  }
}

/** "Mon Dec 14" ("Mon 14 Dec" in en-GB): a day in a cell's name, no comma inside it. */
export function dayShort(date: string, locale: string): string {
  return format(locale, { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
    .formatToParts(utcDay(date))
    .filter((p) => p.type !== 'literal')
    .map((p) => p.value)
    .join(' ')
}

/** A day as words, written as a cell's day is ("Fri Dec 11"), with the year only when it is more than 11 months off. */
export function dateWords(at: number, zone: string, locale: string, now: number): string {
  const near = Math.abs(at - now) < 335 * 86_400_000
  return format(locale, { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', ...(near ? {} : { year: 'numeric' }) })
    .formatToParts(at)
    .filter((p) => p.type !== 'literal')
    .map((p) => p.value)
    .join(' ')
}

/** A moment in a sentence: "Thursday, December 10 at 12:30 AM". */
export function momentWords(at: number, zone: string, clock: Clock, locale: string): string {
  // a month keeps its day, and an hour its AM or PM, on one line
  // its year only when it is more than 11 months off, as a day in a press
  const far = Math.abs(at - Date.now()) >= 335 * 86_400_000
  const day = format(locale, { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', ...(far ? { year: 'numeric' } : {}) })
    .format(at)
    .replace(/ (?=\d)|(?<=\d) /g, '\u00a0')
  return `${day} at ${timeWords(at, zone, clock, locale).replace(/ /g, '\u00a0')}`
}

/** A stretch of time in words: "an hour", "2 hours", "30 minutes", "5 hours 30 minutes". */
export function lengthWords(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const hours = h === 0 ? '' : h === 1 && m === 0 ? 'an hour' : `${h} hour${h === 1 ? '' : 's'}`
  const mins = m === 0 ? '' : `${m} minute${m === 1 ? '' : 's'}`
  return [hours, mins].filter(Boolean).join(' ') || '0 minutes'
}

/** The first word of his name, as a stranger addresses him. */
export const firstName = (name: string) => {
  const whole = name.trim()
  // a phrase in a name's place ("Your host", when he gave none) is said whole: "Your host will say where."
  if (/^(your|the)\s/i.test(whole)) return whole
  return whole.split(/\s+/)[0] || name
}

/**
 * His zone beside the visitor's: "Landon is on Central Time, an hour behind.",
 * or "… too." when it is theirs. Measured at `at`, a time of the poll, never
 * by today's offset.
 */
export function hisZoneLine(name: string, his: string, mine: string, at: number, locale: string): string {
  const who = firstName(name)
  const hisName = zoneLong(his, at, locale)
  const ahead = offsetAt(his, at) - offsetAt(mine, at)
  if (ahead === 0) return hisName === zoneLong(mine, at, locale) ? `${who} is on ${hisName} too.` : `${who} is on ${hisName}, the same time as yours.`
  return `${who} is on ${hisName}, ${lengthWords(Math.abs(ahead))} ${ahead > 0 ? 'ahead' : 'behind'}.`
}

export type ZoneChoice = { value: string; city: string; name: string; group: string }

/** Every zone this browser knows, as a city, its everyday name and its region; the visitor's and his are always in it. */
export function zoneChoices(at: number, locale: string, keep: string[]): ZoneChoice[] {
  let all: string[] = []
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
  } catch {
    all = []
  }
  const names = [...new Set([...all, ...keep])].filter((z) => z.includes('/') || z === 'UTC')
  return names
    .map((value) => {
      const parts = value.split('/')
      return { value, city: parts[parts.length - 1]!.replace(/_/g, ' '), name: zoneLong(value, at, locale), group: parts.length > 1 ? parts[0]!.replace(/_/g, ' ') : 'Other' }
    })
    .sort((a, b) => a.group.localeCompare(b.group) || a.city.localeCompare(b.city))
}
