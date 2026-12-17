import type { BatchEta, Eta, EtaAfter, EtaBasis, EtaCause, EtaMoveWhy, EtaPast, EtaStage, Usual } from './contract-eta'

/**
 * How an expected time is said (docs/agents/etas.md "The words"): a
 * 12-hour clock in the reader's timezone, "about 3:40 PM"; another day is
 * said day first, "about Tue 9:15 AM", then the date, "about Dec 15, 9 AM".
 * One function says a time something is due (`dueClock`), so the board's
 * head, its column, a thread's strip, the Masters page and the menu say one
 * instant in the same words. `zone` is an IANA name; absent, the device's
 * own. A window passes none; the host passes his (the zone his desktop last
 * reported), since its own clock runs elsewhere.
 */

/** The device's own zone, asked of the runtime at most once a second: it changes under a running app (a laptop
 *  carried to another zone, a setting changed), and a formatter made before then holds the old one for good. */
let local = { zone: '', at: -Infinity }
function localZone(): string {
  const now = Date.now()
  if (now - local.at >= 1_000 || now < local.at) local = { zone: new Intl.DateTimeFormat().resolvedOptions().timeZone, at: now }
  return local.zone
}

const formats = new Map<string, Intl.DateTimeFormat>()
/** A formatter kept by the zone it resolves to: with none named, the device's as it is now, never as it was when the first one was made. */
function format(zone: string | undefined, key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const resolved = zone ?? localZone()
  const id = `${resolved}|${key}`
  let f = formats.get(id)
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { ...options, ...(resolved ? { timeZone: resolved } : {}) })
    } catch {
      f = new Intl.DateTimeFormat('en-US', options)
    }
    formats.set(id, f)
  }
  return f
}

const MIN = 60_000
const HOUR = 60 * MIN
/** How long a time whose moment has passed still stands (`etaLive`). */
export const ETA_GRACE_MS = 2 * MIN

/** The zone's offset from UTC at an instant, in ms. */
function offsetOf(at: number, zone?: string): number {
  const p = Object.fromEntries(
    format(zone, 'wall', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(at)
      .map((x) => [x.type, Number(x.value)])
  ) as Record<string, number>
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - (at - (at % MIN))
}

/** The calendar day of `at` in the zone, as days since the epoch. */
function dayOf(at: number, zone?: string): number {
  const p = Object.fromEntries(
    format(zone, 'day', { year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(at)
      .map((x) => [x.type, Number(x.value)])
  ) as Record<string, number>
  return Math.round(Date.UTC(p.year, p.month - 1, p.day) / 86_400_000)
}

const minuteOf = (at: number, zone?: string): number => Number(format(zone, 'minute', { minute: 'numeric' }).format(at))

/**
 * A time something is due, rounded by how far off it is and never by the
 * calendar: to the minute within half an hour, to five minutes beyond, to
 * the hour only from twelve hours off (`hour`: said with no minutes).
 * A later time never reads earlier than a nearer one: where the coarser
 * rounding would fall behind the last time the finer one says (9:41:01
 * against 9:41 half an hour off; 9:20 PM against 9:19 PM twelve hours
 * off), or run ahead of the first time said past twelve hours (11:38 PM
 * as 11:40 against 11:39 PM kept to the minute), the finer one is kept. The rounding never leaves the time's own
 * local day, and an hour that would (11:37 PM a day off, whose nearest
 * hour is the next day's midnight) keeps its minutes as they are; so does
 * one the zone's clock skips. A time that has just passed is said as it
 * was for the two minutes it still stands (`etaLive`: 9:10 at 9:11 reads
 * 9:10, never 9:11, a time nobody gave); past them, never earlier than now.
 */
function rounded(at: number, now: number, zone?: string): { at: number; hour: boolean } {
  const raw = at > now - ETA_GRACE_MS ? at : Math.max(at, now)
  const ahead = raw - now
  const day = dayOf(raw, zone)
  const floor = raw - (raw % MIN)
  const toMinute = (): number => {
    const one = Math.round(raw / MIN) * MIN
    return dayOf(one, zone) === day ? one : floor
  }
  if (ahead <= 30 * MIN) return { at: toMinute(), hour: false }
  const toFive = (): number => {
    const five = Math.round(raw / (5 * MIN)) * 5 * MIN
    return five >= Math.round((now + 30 * MIN) / MIN) * MIN && dayOf(five, zone) === day ? five : toMinute()
  }
  // Short of twelve hours a time is never said as one past them: what is said there may be to the minute.
  if (ahead < 12 * HOUR) {
    // Never said as a time past the first one said twelve hours off (which may be to the minute, short of midnight).
    const five = toFive()
    return { at: five <= now + 12 * HOUR || five <= rounded(now + 12 * HOUR, now, zone).at ? five : toMinute(), hour: false }
  }
  // The whole hour of the zone's own clock (an offset of half an hour is no whole hour of the epoch's).
  const minutes = minuteOf(floor, zone)
  const hour = minutes >= 30 ? floor + (60 - minutes) * MIN : floor - minutes * MIN
  if (minuteOf(hour, zone) !== 0 || dayOf(hour, zone) !== day) return { at: toMinute(), hour: false }
  return hour >= Math.round((now + 12 * HOUR) / (5 * MIN)) * 5 * MIN ? { at: hour, hour: true } : { at: toFive(), hour: false }
}

/** The instant `dueClock` says for a time: the same rounding, for whoever sets one said time against another. */
export const dueAt = (at: number, now: number, zone?: string): number => rounded(at, now, zone).at

/** The day word and the time of an instant: no day today, the short weekday for the six days after, then the date; a day gone by is its date. */
function parts(at: number, now: number, zone: string | undefined, hour = false): { day: string; time: string } {
  const clock = hour ? format(zone, 'hour', { hour: 'numeric', hour12: true }) : format(zone, 'time', { hour: 'numeric', minute: '2-digit', hour12: true })
  const said = clock.format(at)
  // The night the clocks go back, a stretch of the clock comes twice: a time in it says which ("1:10 AM CST"), or
  // 1:55 before the change would read later than 1:10 after it. By the zone's own change, which is not an hour
  // everywhere (Lord Howe's is half of one): the instant that far off, across the change, reads the same.
  const here = offsetOf(at, zone)
  const twice = [at - 3 * HOUR, at + 3 * HOUR].some((near) => {
    const shift = here - offsetOf(near, zone)
    return shift !== 0 && said === clock.format(at + shift)
  })
  const time = twice ? `${said} ${format(zone, 'zone', { hour: 'numeric', timeZoneName: 'short' }).formatToParts(at).find((x) => x.type === 'timeZoneName')?.value ?? ''}`.trim() : said
  const days = dayOf(at, zone) - dayOf(now, zone)
  // A day gone by is said too, by its date: just past midnight, last night's 11:59 PM still stands for its two
  // minutes, and bare it would read as tonight's (and by its weekday, as next week's).
  const day = days === 0 ? '' : days > 0 && days < 7 ? format(zone, 'weekday', { weekday: 'short' }).format(at) : format(zone, 'date', { month: 'short', day: 'numeric' }).format(at)
  return { day, time }
}
/** "Tue 9:15 AM"; a date takes a comma, "Dec 15, 10 AM". */
const lead = (day: string): string => (day ? `${day}${/\d$/.test(day) ? ',' : ''} ` : '')
const joined = (p: { day: string; time: string }): string => `${lead(p.day)}${p.time}`

/** An instant as it is, to the minute: "3:40 PM"; another day "Tue 9:15 AM", past six days "Dec 14, 9:15 AM". */
export function clockWords(at: number, now: number, zone?: string): string {
  return joined(parts(at, now, zone))
}

/**
 * The time something is due, bare: "8:20 AM" today, "Tue 12:20 AM" on
 * another day, "Wed 11 AM" from twelve hours off, "Dec 15, 9 AM" past six
 * days. The one way a finish is said: a column says it as it is (its
 * heading says what the times are), a line says "Done about " before it.
 */
export function dueClock(at: number, now: number, zone?: string): string {
  const r = rounded(at, now, zone)
  return joined(parts(r.at, now, zone, r.hour))
}

/** "about 3:40 PM". */
export function etaWords(at: number, now: number, zone?: string): string {
  return `about ${dueClock(at, now, zone)}`
}

/**
 * Whether a time still stands. One whose moment passed two minutes ago has
 * outlived what it was worked out from (a sleep, a link that fell silent):
 * a host at work says a new one within half a minute, so nothing is drawn
 * for it until the host answers. Short of that a time just passed is said
 * as it was (`dueClock`), which a clock a little ahead of its host's also
 * needs.
 */
export const etaLive = (eta: Pick<Eta, 'at'> | null | undefined, now: number): boolean => !!eta && eta.at > now - ETA_GRACE_MS

/** "8 min", "1 hr 20 min", "3 hr"; under a minute, "1 min". */
export function durationWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MIN))
  if (minutes < 60) return `${minutes} min`
  const rounded = minutes >= 180 ? Math.round(minutes / 15) * 15 : Math.round(minutes / 5) * 5
  const h = Math.floor(rounded / 60)
  const m = rounded % 60
  return m ? `${h} hr ${m} min` : `${h} hr`
}

/**
 * How far a finish has slipped, beside the new time: "45 min later than planned". The number is the new time less
 * the first one promised (`Eta.late`), so the reader can take it from the time shown and have the plan. "" when
 * it has not slipped.
 */
export const laterWords = (eta: Pick<Eta, 'slip'>): string => (eta.slip && eta.slip >= MIN ? `${durationWords(eta.slip)} later than planned` : '')

/** The same slip as a row's one fact: "20 min late". "" when it has not slipped. */
export const lateFact = (eta: Pick<Eta, 'slip'> | null | undefined): string => (eta?.slip && eta.slip >= MIN ? `${durationWords(eta.slip)} late` : '')

/** Why a batch with work left has no finish, where the finish would stand: "No finish yet: iPad layout has no estimate". */
export function noFinishWords(by: NonNullable<BatchEta['heldBy']>): string {
  const { lead, title, tail } = noFinishParts(by)
  return `${lead}${title}${tail}`
}

/** The same phrase in its parts, for a line short of room: the name gives way, what happened to it stays. */
export function noFinishParts(by: NonNullable<BatchEta['heldBy']>): { lead: string; title: string; tail: string } {
  // A planned thread waits for a name that is no thread of the batch and no other planned one.
  if (by.why === 'missing') return { lead: 'No finish yet: no thread is called ', title: by.title, tail: by.more > 0 ? ` or ${by.more} more` : '' }
  if (by.why === 'failed') return { lead: 'No finish yet: ', title: by.title, tail: ' failed' }
  return { lead: 'No finish yet: ', title: by.title, tail: by.more > 0 ? ` and ${by.more} more have no estimate` : ' has no estimate' }
}

/** "3:20 to 4:15 PM", "11:40 AM to 1:10 PM", across days "9:15 PM to Tue 12:30 AM", on another day "Tue 9:15 to 11:30 AM", "Dec 15, 9:15 to 11:30 AM". */
export function rangeWords(low: number, high: number, now: number, zone?: string): string {
  const from = rounded(low, now, zone)
  const to = rounded(high, now, zone)
  const a = parts(from.at, now, zone, from.hour)
  const b = parts(to.at, now, zone, to.hour)
  // Two ends that round to one instant are that instant, said once (8:59 and 9:00 PM twelve hours off are
  // "9 PM", never "9:00 to 9 PM").
  if (from.at === to.at) return joined(b)
  if (joined(a) === joined(b)) return joined(a)
  // A time that says its zone (the hour that comes twice) is said whole.
  const plain = (time: string): boolean => /[AP]M$/.test(time)
  if (a.day !== b.day || !plain(a.time) || !plain(b.time)) return `${joined(a)} to ${joined(b)}`
  const sameHalf = a.time.slice(-2) === b.time.slice(-2)
  return `${lead(a.day)}${sameHalf ? a.time.slice(0, -3) : a.time} to ${b.time}`
}

/**
 * A weak forecast's finish as the range it likely falls in, where one instant would stand: "2:10 to 2:50 PM"
 * (docs/agents/etas.md "A range while the forecast is weak"). "" for a forecast the host stands behind (`weak`
 * unset, and every time from a host that sends no stage) and for a range whose ends read as one time: the
 * caller then says the instant, as before.
 */
export function weakRange(eta: Pick<Eta, 'low' | 'high'>, weak: boolean | undefined, now: number, zone?: string): string {
  if (!weak) return ''
  const range = rangeWords(eta.low, eta.high, now, zone)
  return range.includes(' to ') ? range : ''
}

/** A finish for a column under "Done by": the range while the forecast is weak, else the one time (`dueClock`). */
export function finishClock(eta: Pick<Eta, 'at' | 'low' | 'high'>, weak: boolean | undefined, now: number, zone?: string): string {
  return weakRange(eta, weak, now, zone) || dueClock(eta.at, now, zone)
}

/** The same in a line: "Done about 3:40 PM", and while the forecast is weak "Done 2:10 to 2:50 PM" (a range is no "about"). */
export function doneWords(eta: Pick<Eta, 'at' | 'low' | 'high'>, weak: boolean | undefined, now: number, zone?: string): string {
  const range = weakRange(eta, weak, now, zone)
  return range ? `Done ${range}` : `Done ${etaWords(eta.at, now, zone)}`
}

/**
 * A job's stage as a row's one fact (`EtaStage.now`, `MetaEta.stage`): "In review", "Fixing", "Landing". "" while
 * it builds (a row at work says so already), with no stage (an older host), and for a stage this build does not
 * know.
 */
export function stageWords(stage: string | undefined): string {
  return stage === 'review' ? 'In review' : stage === 'fixes' ? 'Fixing' : stage === 'landing' ? 'Landing' : ''
}

/**
 * The stage whole, for the hover: who reviews and which round, "In review by its master, round 2 of about 3",
 * "Fixing after review round 2", "Landing". "" where `stageWords` says nothing.
 */
export function stageHover(job: EtaStage | undefined): string {
  const word = stageWords(job?.now)
  if (!job || !word) return ''
  const round = job.round && job.round > 0 ? job.round : 0
  if (job.now === 'fixes') return round ? `Fixing after review round ${round}` : word
  if (job.now !== 'review') return word
  const by = job.by === 'master' ? ' by its master' : job.by === 'own' ? ' by its own reviewers' : ''
  const of = round && job.rounds && Math.round(job.rounds) > round ? ` of about ${Math.round(job.rounds)}` : ''
  return `${word}${by}${round ? `, round ${round}${of}` : ''}`
}

/** A time for a row's end: "about 3:40 PM", or once it has slipped "about 4:10 PM, 30 min later than planned": the board's own words. */
export function etaLine(eta: Pick<Eta, 'at' | 'slip'>, now: number, zone?: string): string {
  const later = laterWords(eta)
  return `${etaWords(eta.at, now, zone)}${later ? `, ${later}` : ''}`
}

const WAIT_WORDS: Record<string, (w: NonNullable<EtaBasis['waits']>[number], now: number, zone?: string) => string> = {
  'gate-queue': (w) => `${durationWords(w.ms)} in the test queue${w.ahead ? ` behind ${w.ahead}` : ''}`,
  limit: (w, now, zone) => (w.until ? `a usage limit until ${clockWords(w.until, now, zone)}` : 'a usage limit'),
  sibling: (w) => `${durationWords(w.ms)} for the thread it waits on`,
  slot: (w) => `${durationWords(w.ms)} for a free slot`,
  steps: (w) => `${durationWords(w.ms)} for the steps before it`
}

export const PERSISTENT_ALLOWANCE = 'Persistent has a 24-hour allowance that renews every 12 hours.'
/** Legacy hosts still send the budget as a time. */
export const PERSISTENT_BASIS = 'A persistent turn may run a day: this is when that day ends.'

/** What a time rests on, in one or two plain sentences for the hover. */
export function basisWords(basis: EtaBasis, now: number, zone?: string): string {
  const n = basis.samples
  let first: string
  if (basis.budget) first = PERSISTENT_BASIS
  else if (basis.from === 'estimates') {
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
  if (basis.persistent) first += ` ${PERSISTENT_ALLOWANCE}`
  const counted = waits.filter(Boolean).length ? `${first} Counts ${waits.filter(Boolean).join(', ')}.` : first
  return basis.noLimit ? `${counted} Its review has no round limit, so it may run well past this.` : counted
}

/** The hover's whole text: the range, then what it rests on. */
export function etaTitle(eta: Eta, now: number, zone?: string): string {
  return `Likely ${rangeWords(eta.low, eta.high, now, zone)}. ${basisWords(eta.basis, now, zone)}`
}

/** The hover of a time that may have slipped: "20 min later than planned. Likely 3:20 to 4:15 PM. From …". */
/**
 * The name of a step the host counts after a thread's own list (`ThreadEta.after`): "Review", with how many rounds
 * one like it runs where that is more than one ("Review, about 2 rounds"), "In review" once the thread is in it,
 * and "Landing". One function, so the strip, a board and the phone say the same.
 */
export function afterWords(step: Pick<EtaAfter, 'kind' | 'status' | 'rounds'>): string {
  if (step.kind === 'landing') return 'Landing'
  const rounds = step.rounds && step.rounds > 1 ? `, about ${step.rounds} rounds` : ''
  return `${step.status === 'in_progress' ? 'In review' : 'Review'}${rounds}`
}

export function etaHover(eta: Eta & { job?: EtaStage }, now: number, zone?: string): string {
  const later = laterWords(eta)
  const stage = stageHover(eta.job)
  // A weak forecast's range is what the line itself says: the hover says what it rests on, never the range again.
  const rest = weakRange(eta, eta.job?.weak, now, zone) ? basisWords(eta.basis, now, zone) : etaTitle(eta, now, zone)
  return `${stage ? `${stage}. ` : ''}${later ? `${later}. ` : ''}${rest}`
}

const WHY_WORDS: Record<EtaMoveWhy, (step?: string) => string> = {
  'step-late': (t) => (t ? `"${t}" is taking longer than expected` : 'a step is taking longer than expected'),
  'step-early': (t) => (t ? `"${t}" finished sooner than expected` : 'a step finished sooner than expected'),
  'more-work': () => 'work was added',
  'less-work': () => 'there is less left than there was',
  'gate-failed': () => 'a check failed before merge',
  'review-round': () => 'the review asked for another round',
  limit: () => 'it is stopped on a usage limit',
  queue: () => 'the test queue is longer',
  late: () => 'it has run past its time',
  estimate: () => 'it gave a new estimate',
  'thread-started': (t) => (t ? `"${t}" started` : 'a thread started'),
  other: () => 'the expected time moved'
}

/** An empty answer leaves the older reason in place. Titles travel separately. */
export function causeWords(cause?: EtaCause): string {
  if (!cause) return ''
  const round = cause.round ? `review round ${cause.round}` : 'the review'
  const score = cause.score == null ? '' : ` (${cause.score}/10)`
  switch (cause.kind) {
    case 'threads-added':
      return cause.count === 1 ? '1 thread was added' : cause.count ? `${cause.count} threads were added` : 'threads were added'
    case 'round-failed':
      return `${round} needs fixes${score}`
    case 'round-passed':
      return `${round} passed${score}`
    case 'restated':
      switch (cause.why) {
        case 'scope': return 'the scope grew'
        case 'harder': return 'a step took more work than expected'
        case 'findings': return 'the review called for fixes'
        case 'blocked': return 'the thread was blocked'
        default: return 'it gave a new estimate'
      }
    case 'wait':
      switch (cause.why) {
        case 'restart': return 'the host is restarting'
        case 'review': return 'the thread is waiting for review'
        case 'resume':
        case 'slot': return 'the thread is waiting for a slot'
        case 'gate-queue': return 'the merge queue grew'
        case 'limit': return 'the thread reached a usage limit'
      }
  }
  return ''
}

/** Why a time moved, in plain words with no time in them: what the host writes as a timeline entry's `text`. `step` names the step where one is the cause. */
export const moveCause = (why: EtaMoveWhy, step?: string): string => WHY_WORDS[why]?.(step) ?? WHY_WORDS.other()

/**
 * A moved time as the timeline says it, in the reader's zone: "Now about
 * 4:10 PM: a check failed before merge". `text` is the
 * cause the host wrote (`moveCause`); with no known cause the old time is
 * said in its place. A `cause` this reader knows (`causeWords`) is said before either:
 * "Now about 3:00 PM: 3 threads were added", with the threads' titles where the host sent them (`causeSaid`).
 */
export function etaMoveWords(move: { eta: number; was?: number; why?: EtaMoveWhy; text?: string; cause?: EtaCause }, now: number, zone?: string): string {
  const head = `Now ${etaWords(move.eta, Math.min(now, move.eta), zone)}`
  const said = causeSaid(move.cause)
  if (said) return `${head}: ${said}`
  const why = move.why ?? 'other'
  if (why !== 'other') return `${head}: ${move.text || moveCause(why)}`
  if (move.was === undefined) return head
  const was = rounded(move.was, Math.min(now, move.was), zone)
  return `${head} (was ${joined(parts(was.at, now, zone, was.hour))})`
}

// ── how a finished thread's times went ───────────────────────────────

/** Why a time moved, said afterwards: the causes of `WHY_WORDS` in the past. "" with no known cause. */
const WHY_PAST: Record<EtaMoveWhy, (step?: string) => string> = {
  'step-late': (t) => (t ? `"${t}" took longer than expected` : 'a step took longer than expected'),
  'step-early': (t) => (t ? `"${t}" finished sooner than expected` : 'a step finished sooner than expected'),
  'more-work': () => 'work was added',
  'less-work': () => 'there was less left than there had been',
  'gate-failed': () => 'a check failed before merge',
  'review-round': () => 'the review asked for another round',
  limit: () => 'it stopped on a usage limit',
  queue: () => 'the test queue grew',
  late: () => 'it ran past its time',
  estimate: () => 'it gave a new estimate',
  'thread-started': (t) => (t ? `"${t}" started` : 'a thread started'),
  other: () => ''
}

/** A finish within this of a time that was said was on time: the host holds a shown time steady within as much. */
const ON_TIME_MS = 2 * MIN

/** How far a finish fell from a time that was said: "1 hr 24 min later", "12 min sooner"; "" on time. */
export function offWords(finish: number, said: number): string {
  const off = finish - said
  if (Math.abs(off) < ON_TIME_MS) return ''
  return `${durationWords(Math.abs(off))} ${off > 0 ? 'later' : 'sooner'}`
}

/** A time that was said, as it was said then: rounded by how far off it was at `saidAt` (one a day off was said to the hour). */
const saidAs = (at: number, saidAt: number, zone?: string): { at: number; hour: boolean } => rounded(at, Math.min(saidAt, at), zone)

/** The same in words, its day set against `ref`. */
function saidClock(at: number, saidAt: number, ref: number, zone?: string): string {
  const r = saidAs(at, saidAt, zone)
  return joined(parts(r.at, ref, zone, r.hour))
}

/** How far the finish fell from a time said, counted from the time as it was said (the one the list shows), so the two never disagree. */
const offSaid = (finish: number, said: { at: number; eta: number }, zone?: string): string => offWords(finish, saidAs(said.eta, said.at, zone).at)

/** One line of a finished thread's times: when, and what was said or happened then. `end`: its finish. */
export interface PastLine {
  when: string
  text: string
  end?: boolean
}

/**
 * A finished thread's expected times beside the truth, as a short list in time order (a Landed row's hover, the
 * thread's own strip): "7:10 AM · First said about 7:40 AM", each told move with its cause ("7:35 AM · Moved to
 * about 8:05 AM: a check failed before merge"), then its end with how far off the first time said and the
 * last were ("8:12 AM · Finished 32 min later than first said, 7 min later than last said"). Moves left out are
 * counted in a line after the first. A time before the finish says its day only where that is another day than
 * the finish's; the finish says its own against today. Empty with no time said or no end.
 */
export function pastLines(past: EtaPast, now: number, zone?: string): PastLine[] {
  const { first, finish } = past
  if (!first || finish === undefined) return []
  // The percent done a time was said with, where the host kept one: what the thread looked like when it said so.
  const through = (said: { percent?: number }): string => (said.percent !== undefined ? `, ${said.percent}% done` : '')
  const lines: PastLine[] = [{ when: clockWords(first.at, finish, zone), text: `First said ${`about ${saidClock(first.eta, first.at, finish, zone)}`}${through(first)}` }]
  if (past.more) lines.push({ when: '', text: `${past.more} more ${past.more === 1 ? 'move' : 'moves'}` })
  for (const move of past.moves) {
    const cause = causePast(move.cause) || (WHY_PAST[move.why]?.(move.step) ?? '')
    lines.push({ when: clockWords(move.at, finish, zone), text: `Moved to about ${saidClock(move.eta, move.at, finish, zone)}${through(move)}${cause ? `: ${cause}` : ''}` })
  }
  lines.push({ when: clockWords(finish, now, zone), text: finishedWords(past, zone), end: true })
  return lines
}

/**
 * A known cause with the threads it names, where the host sent their titles: `"Search offline" was added`,
 * `3 threads were added ("Search offline", "Outbox" and 1 more)`. "" for a cause this reader does not know.
 */
function causeSaid(cause?: EtaCause): string {
  const said = causeWords(cause)
  const titles = (cause?.kind === 'threads-added' && cause.titles?.map((t) => t.trim()).filter(Boolean)) || []
  if (!said || !titles.length) return said
  const count = Math.max(cause?.count ?? 0, titles.length)
  if (count === 1) return `"${titles[0]}" was added`
  const more = count - titles.length
  return `${said} (${titles.map((t) => `"${t}"`).join(', ')}${more > 0 ? ` and ${more} more` : ''})`
}

/** A known cause as the past list says it: what was still going on then is said as over. */
function causePast(cause?: EtaCause): string {
  const said = causeSaid(cause)
  if (cause?.kind === 'wait') return said.replace(' is restarting', ' was restarting').replace(' is waiting', ' was waiting')
  return cause?.kind === 'round-failed' ? said.replace(' needs fixes', ' needed fixes') : said
}

/** "Finished 32 min later than first said, 7 min later than last said"; "Finished on time". */
function finishedWords(past: EtaPast, zone?: string): string {
  const { first, finish } = past
  if (!first || finish === undefined) return 'Finished'
  const last = past.moves[past.moves.length - 1]
  const offs = [{ off: offSaid(finish, first, zone), ref: 'first' }, ...(last ? [{ off: offSaid(finish, last, zone), ref: 'last' }] : [])]
  if (offs.every((o) => !o.off)) return 'Finished on time'
  return `Finished ${offs.map((o) => (o.off ? `${o.off} than ${o.ref} said` : `when ${o.ref} said`)).join(', ')}`
}

/** A finished thread's end as one line, where its expected finish stood: "Finished 8:12 AM, 32 min later than first said"; with no time kept or said, "Finished 8:12 AM". "" with no end. */
export function pastFinish(past: EtaPast, now: number, zone?: string): string {
  if (past.finish === undefined) return ''
  const head = `Finished ${clockWords(past.finish, now, zone)}`
  if (!past.first) return head
  const off = offSaid(past.finish, past.first, zone)
  return `${head}, ${off ? `${off} than first said` : 'on time'}`
}

/** The same in one sentence, for a reader that has no hover: "Expected 7:40 AM at first; finished 8:12 AM, 32 min later". "" with no time said or no end. */
export function pastSentence(past: EtaPast, now: number, zone?: string): string {
  const { first, finish } = past
  if (!first || finish === undefined) return ''
  return `Expected ${saidClock(first.eta, first.at, now, zone)} at first; finished ${clockWords(finish, now, zone)}, ${offSaid(finish, first, zone) || 'on time'}`
}

/** What stands in a history's place for a thread whose host kept no times for it. */
export const PAST_NOT_KEPT = 'No expected times were kept'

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
const DAY_BEFORE = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s*$/i

/**
 * A clock time in a status sentence that disagrees with the host's: the
 * first time named ("done by 3 PM", "about 4:10 pm") read in the zone, on
 * the day the sentence names before it ("Wed 11 AM"), else on the day that
 * puts it nearest the host's finish, and set against the host's range
 * (widened by a quarter of an hour either side). Null when the sentence
 * names no time, the host has none, or they agree.
 */
export function statusTimeClash(line: string, finish: Pick<Eta, 'at' | 'low' | 'high'> | null | undefined, zone?: string, now?: number): { said: number; host: number } | null {
  if (!finish) return null
  CLOCK.lastIndex = 0
  const m = CLOCK.exec(line)
  if (!m) return null
  const hour = (Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0)
  const minute = Number(m[2] ?? 0)
  const named = DAY_BEFORE.exec(line.slice(0, m.index))?.[1].toLowerCase()
  const wall = (at: number): { hour: number; minute: number; day: string } => {
    const p = Object.fromEntries(format(zone, 'wallday', { hourCycle: 'h23', hour: 'numeric', minute: 'numeric', weekday: 'short' }).formatToParts(at).map((x) => [x.type, x.value])) as Record<string, string>
    return { hour: Number(p.hour) % 24, minute: Number(p.minute), day: (p.weekday ?? '').toLowerCase() }
  }
  // The instant the zone's own clock reads the named time, nearest a first guess: the guess is set right by what
  // that clock says there, so a night the clocks change is read as the clock ran (3:05 AM is ten minutes after
  // 1:55 AM the night an hour is skipped).
  const read = (guess: number): number => {
    let at = guess
    for (let i = 0; i < 3; i++) {
      const w = wall(at)
      let off = (hour - w.hour) * 60 + (minute - w.minute)
      if (off > 720) off -= 1440
      if (off < -720) off += 1440
      if (off === 0) break
      at += off * MIN
    }
    return at
  }
  // The named time on the finish's day and the days around it: the one on the named day, else the nearest.
  const days = named ? [-3, -2, -1, 0, 1, 2, 3] : [-1, 0, 1]
  const tries = days.map((d) => read(finish.at + d * 24 * HOUR)).filter((at) => !named || wall(at).day === named)
  if (!tries.length) return null
  const said = tries.reduce((best, at) => (Math.abs(at - finish.at) < Math.abs(best - finish.at) ? at : best))
  // The board's own words for the finish are never a clash: a time a day off is said to the hour ("Wed 11 AM" for
  // 11:29), and a thread that repeats it agrees with the board. Clock against clock, and day against day where
  // the sentence names one.
  if (now !== undefined) {
    const shown = wall(rounded(finish.at, now, zone).at)
    if (shown.hour === hour && shown.minute === minute && (!named || named === shown.day)) return null
  }
  const slack = 15 * MIN
  return said >= finish.low - slack && said <= finish.high + slack ? null : { said, host: finish.at }
}
