import type { LimitWindow } from '@shared/events'

/**
 * The reset a refusal's own words name, and the window that reset implies.
 *
 * A provider's words often say when the usage is back and not which window ran out: Codex says "You've hit your
 * usage limit … try again at Dec 14th, 2026 11:04 PM" for the five-hour window and for the week alike. Read as
 * five-hour, a weekly stop waited four days on a clock that was never coming (77 stops, 189 thread-hours, in the
 * 30 days to 2026-12-19). The reset settles it: a five-hour window can never be more than five hours from its
 * reset, so a reset further off than that is the week's.
 *
 * The wordings are the recorded ones (limitReset.test.ts holds each):
 *   Codex        "try again at Dec 21st, 2026 6:47 PM."   in the computer's own time zone, as Codex prints it
 *                "try again at 6:47 PM."                  the same day
 *                "try again in 3 days 2 hours 5 minutes"
 *   Muse         "Your usage window resets at 2026-11-23T00:00:00Z"   and   "resets in 4 h 22 min"
 *   Antigravity  "Resets in 20h52m16s."   and the driver's own "(resets 2026-12-16T21:09:30.000Z)"
 */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** A five-hour window's reset is at most this far off; the slack is for two clocks that disagree. */
export const FIVE_HOURS_MS = 5 * 60 * 60_000
const CLOCK_SLACK_MS = 5 * 60_000

const ISO = /resets?(?: at)? (\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:?\d\d))/i
const DATED = /try again at ([A-Za-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?,? (\d{4}),? (\d{1,2}):(\d\d) ?([AP])\.?M/i
const TODAY = /try again at (\d{1,2}):(\d\d) ?([AP])\.?M/i
/** "in 3 days 2 hours", "in 4 h 22 min", "in 20h52m16s": at least one unit, in falling order. */
const SPAN = /(?:resets|try again) in ((?:\d+ ?(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])[ ,]*(?:and )?)+)/i
const UNIT = /(\d+) ?(days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])/gi

const hour24 = (hour: number, half: string): number => (hour % 12) + (half.toUpperCase() === 'P' ? 12 : 0)

function unitMs(unit: string): number {
  const u = unit[0].toLowerCase()
  return u === 'd' ? 86_400_000 : u === 'h' ? 3_600_000 : u === 'm' ? 60_000 : 1000
}

/** When the refusal says the usage is back, epoch ms; null when its words name no time. */
export function resetNamed(message: string, now: number): number | null {
  const iso = ISO.exec(message)
  if (iso) {
    const at = Date.parse(iso[1])
    if (Number.isFinite(at)) return at
  }
  const dated = DATED.exec(message)
  if (dated) {
    const month = MONTHS.indexOf(dated[1].toLowerCase())
    if (month >= 0) return new Date(Number(dated[3]), month, Number(dated[2]), hour24(Number(dated[4]), dated[6]), Number(dated[5])).getTime()
  }
  const today = TODAY.exec(message)
  if (today) {
    const at = new Date(now)
    at.setHours(hour24(Number(today[1]), today[3]), Number(today[2]), 0, 0)
    // A time already past is tomorrow's: Codex names no day only when the reset is within the day.
    return at.getTime() < now - CLOCK_SLACK_MS ? at.getTime() + 86_400_000 : at.getTime()
  }
  const span = SPAN.exec(message)
  if (span) {
    let ms = 0
    for (const m of span[1].matchAll(UNIT)) ms += Number(m[1]) * unitMs(m[2])
    if (ms > 0) return now + ms
  }
  return null
}

/**
 * The window a stop is filed under, once its reset is known. A window the words could only guess (`5h`), or did
 * not name at all, is the week's when the reset is more than five hours away. A window the provider named
 * outright (the week, a model's own cap, credits, a per-minute limiter) stands; so does a guess with no reset.
 */
export function windowByReset(window: LimitWindow | undefined, resetsAt: number | null | undefined, now: number): LimitWindow | undefined {
  if (resetsAt === null || resetsAt === undefined) return window
  if (window !== undefined && window !== '5h') return window
  return resetsAt - now > FIVE_HOURS_MS + CLOCK_SLACK_MS ? 'weekly' : window
}
