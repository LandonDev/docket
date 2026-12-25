import { limitModelName } from './codexBuckets'
import { clockWords } from './etaWords'
import type { Failure, LimitWindow, SessionMeta } from './events'

/**
 * Threads keep themselves alive (docs/agents/provider-traffic.md "Threads
 * resume by themselves"): the rules of the host's own resume after a usage
 * limit or a turn the provider cut, as pure functions. The host's side is
 * src/main/server/limitResume.ts; the registry's hooks are in sessions.ts.
 */

/** Host resumes a root's tree may get in one night. */
export const RESUME_CAP = 3
/** "A night": the stretch the cap counts over, a rolling twelve hours whatever the clock says. */
export const RESUME_NIGHT_HOURS = 12
export const RESUME_NIGHT_MS = RESUME_NIGHT_HOURS * 60 * 60_000
/** A stop older than this is never resumed by the host: nobody expects a thread to wake days later. The one
 *  exception is a limit stop that knows its reset (`staleAt`). */
export const RESUME_STALE_MS = 24 * 60 * 60_000
/** The furthest reset, counted from the stop, a limit stop waits for: a weekly window and a day. One further off is no better than unknown. */
export const RESUME_LONGEST_MS = 8 * 24 * 60 * 60_000
/** How long past a known reset the host keeps looking for room before it gives the stop up: a night. */
export const RESET_MARGIN_MS = RESUME_NIGHT_MS
/** How long after a stop the host first looks at it, by the tries its tree has had tonight. The last is the wait
 *  between tries past the third: a nudge that never goes in does not spend the night (`decideResume`), so a stop may
 *  be tried more than three times, an hour apart. */
export const RESUME_BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000] as const
/** The same for a turn the provider cut, spaced wider: a link that drops for a quarter of an hour (a Wi-Fi blip at
 *  night) must not spend the night's three tries in it. */
export const CUT_BACKOFF_MS = [60_000, 600_000, 3_600_000] as const
/** The model a Fable thread goes on as when Fable runs out. */
export const FABLE_FALLBACK_MODEL = 'claude-opus-5-6'
/** Whether a thread is on a model the fallback puts it on: today's, or the one before it (Opus 5.5), so a thread
 *  that fell before the move still goes back to Fable. */
export const isFallbackModel = (model: string | null | undefined): boolean => model === FABLE_FALLBACK_MODEL || model === 'claude-opus-5-5'

/** A model the fallback applies to. */
export const isFableModel = (provider: string, model: string | null | undefined): boolean => provider === 'claude' && /^claude-fable-/.test(model ?? '')

/** `limit`: a usage window is spent, and the thread goes on when the model has room again.
 *  `cut`: the provider cut the turn (overloaded, a per-minute limit, a dropped stream, a dead harness), and asking again is the fix.
 *  `setup`: Codex could not set its account up (`account_setup`); the account is out of routing, and the thread goes
 *  on at once on another account with room, or waits for one as a limit stop does. */
export type StopWhy = 'limit' | 'cut' | 'setup'

/** Which resume a failure is owed, or null: a failure asking again would not change. */
export function stopWhyOf(failure: Pick<Failure, 'kind' | 'limit'> | null | undefined): StopWhy | null {
  if (!failure) return null
  if (failure.kind === 'quota') return 'limit'
  if (failure.kind === 'account_setup') return 'setup'
  if (failure.kind === 'rate_limited') return !failure.limit?.window || failure.limit.window === 'transient' ? 'cut' : 'limit'
  if (failure.kind === 'network' || failure.kind === 'harness_crashed') return 'cut'
  return null
}

/** One stopped thread, as the rule reads it. */
export interface StopView {
  why: StopWhy
  stoppedAt: number
  /** The last counted try that failed with no new stop: the next try's clock starts here, never from the stop. */
  triedAt?: number
  /** Host resumes the thread's tree has had inside the night. */
  made: number
  /** Of `made`, the tries whose nudge the harness took; absent, every try is taken as gone in. */
  sent?: number
  /** The failure still shows: nothing has cleared it (a continue, a message, the turn going on). */
  failed: boolean
  /** Between turns, with no switch of account in flight: a continue would land. */
  atRest: boolean
  archived: boolean
  paused: boolean
  /** Whether the thread's model has room now, on its own account or another; null when the host cannot say. */
  room: boolean | null
  /** A Fable thread on a computer whose fallback switch is on, while Opus 5.6 has room. */
  fallback: boolean
  /** When the account's cooldown lifts, when the gateway knows one. */
  liftsAt: number | null
  /** A limit stop: when the thread's model has room again by the host's picture (the failure's `limit.resetsAt`); null or absent when no host can say. */
  resetsAt?: number | null
  /** The computer's switch (`limits.resume`). */
  enabled: boolean
  /** Nothing will ever tell the host when the model has room again (a Muse stop whose window names no reset, no
   *  session of its own running to report it): it waits for the person, and says so. */
  blind?: boolean
}

export type ResumeDecision =
  /** The thread moved on, or is gone: forget the stop. */
  | { do: 'drop' }
  /** The computer's switch is off: the stop stays on the books and the host owes it nothing. */
  | { do: 'off' }
  /** Not yet: `until` when a clock decides it, null when something else must change first (room, a pause). */
  | { do: 'wait'; until: number | null }
  /** `fallback`: as Opus 5.6, since Fable has no room. */
  | { do: 'resume'; fallback: boolean }
  /** The host resumes it no more; it waits for the person. */
  | { do: 'give-up'; why: GiveUpWhy }

/** Why the host resumes a stop no more: the night's tries spent, a stop a day old, or room nothing can ever read. */
export type GiveUpWhy = 'cap' | 'stale' | 'blind'

/** When the host gives a stop up. A day after it, as ever; but a limit stop that knows its reset waits to that reset
 *  and a night past it, however many days that is: a weekly window stops a long run on a Friday, and the thread
 *  that goes on by itself on Monday night is what he wants of it. A reset further from the stop than the longest
 *  wait (a later window's, read after this one passed) is none: no old thread wakes by surprise. The stop's stamp
 *  carries this time (`Failure.resume.until`), so the strip promises "resume then" only of a reset inside it. */
export function staleAt(v: Pick<StopView, 'why' | 'stoppedAt' | 'resetsAt'>): number {
  const day = v.stoppedAt + RESUME_STALE_MS
  const reset = v.why === 'limit' ? (v.resetsAt ?? null) : null
  return reset !== null && reset <= v.stoppedAt + RESUME_LONGEST_MS ? Math.max(day, reset + RESET_MARGIN_MS) : day
}

/** What the host does about one stop now. A limit's first resume waits for
 *  room alone (room appearing is the change); a cut turn, and every later
 *  resume of the night, also waits out a clock that grows with each try. A
 *  Fable thread with no room goes on as Opus 5.6 where that switch is on,
 *  whatever the resume switch says. */
export function decideResume(v: StopView, now: number, given?: readonly number[]): ResumeDecision {
  const waits = given ?? (v.why === 'cut' ? CUT_BACKOFF_MS : RESUME_BACKOFF_MS)
  if (v.archived || !v.failed) return { do: 'drop' }
  // A stop that waits for room: on its own account or another, never on a clock alone.
  const forRoom = v.why !== 'cut'
  const fallback = v.why === 'limit' && v.room !== true && v.fallback
  if (!v.enabled && !fallback) return { do: 'off' }
  if (v.paused || !v.atRest) return { do: 'wait', until: null }
  if (now > staleAt(v)) return { do: 'give-up', why: 'stale' }
  if (!underCap(triesCounted(v.why, v.made, v.sent))) return { do: 'give-up', why: 'cap' }
  if (v.why === 'limit' && v.blind && v.room !== true && !fallback) return { do: 'give-up', why: 'blind' }
  const backoff = forRoom && v.made === 0 ? 0 : waits[Math.min(v.made, waits.length - 1)]
  // The clock runs from the last try that failed, so a host that wakes late spaces the rest as it would have.
  const due = Math.max(Math.max(v.stoppedAt, v.triedAt ?? 0) + backoff, v.why === 'cut' ? (v.liftsAt ?? 0) : 0)
  if (now < due) return { do: 'wait', until: due }
  if (forRoom && v.room !== true && !fallback) return { do: 'wait', until: null }
  return { do: 'resume', fallback }
}

/** Whether the cap leaves room for one more host resume of a tree. */
export const underCap = (made: number): boolean => made < RESUME_CAP

/**
 * The tries the night's cap counts. For a stop that waits for room, only those whose nudge went in: a nudge that
 * never reached the thread was no resume of it, and the next try takes the next account with room. Counted whole,
 * three nudges that stood down in twelve minutes left a thread "waiting for you" with room on another account
 * (28 times in the 30 days to 2026-12-19). A cut turn is counted whole, as ever: its tries are spaced by a clock.
 */
export const triesCounted = (why: StopWhy, made: number, sent: number | undefined): number => (why === 'cut' ? made : Math.min(made, sent ?? made))

/** The words a limit window goes by in a line he reads: "Fable", "5-hour", "weekly"; a Codex model's own bucket
 *  by the model's name ("GPT-6.3 Astra"). */
export function limitName(window: LimitWindow | undefined): string {
  if (!window) return 'usage'
  if (typeof window === 'object') return limitModelName(window.model)
  return window === '5h' ? '5-hour' : window === 'weekly' ? 'weekly' : window === 'credits' ? 'credits' : 'per-minute'
}

/** The nudge's reason, as the `<continue-run>` line reads it. */
export function resumeReason(why: StopWhy | 'fallback', summary: string | null | undefined): string {
  if (why === 'fallback') return 'the Fable usage limit; the app moved this thread to Opus 5.6, so carry on as you were'
  if (why === 'setup') return 'an account Codex could not set up, not by anything you did; the app moved this thread to another account and resumed it by itself'
  return why === 'limit'
    ? 'a usage limit that has room again; the app resumed this thread by itself'
    : `the provider cutting the turn${summary ? ` (${summary})` : ''}, not by anything you did; the app resumed this thread by itself`
}

/** What a thread whose turn was cut reads when it goes on. The Claude CLI answers a call it aborts as if the person had
 *  refused it, also when it dies itself, and a thread kept that stop: so for Claude it says who wrote that line. */
export function continueWords(reason: string, opts: { children: boolean; provider: SessionMeta['provider'] }): string {
  const children = opts.children ? 'Your failed subagents were restarted first and are picking their work back up. ' : ''
  const aborted = opts.provider === 'claude'
    ? 'If the last call was answered "The user doesn\'t want to take this action right now", the cut wrote that, not the person: make the call again. What they wrote themselves still holds. '
    : ''
  return `<continue-run>\nThe previous turn was cut off by ${reason}. ${children}Continue exactly where you left off: check your task list and your last few actions, finish anything half-done, and keep going. ${aborted}If the work was already complete, say so in one short line.\n</continue-run>`
}

/** The settings row's one line under its name. */
export const RESUME_CAP_WORDS = `Up to ${RESUME_CAP} times in ${RESUME_NIGHT_HOURS} hours`

/** The notice row for one host resume: "Resumed after a usage limit, 2 of 3 in 12 hours". A Fable thread that went
 *  on as Opus 5.6 says so in the same line. One line, no period, as every notice reads. */
export function resumedWords(why: StopWhy | 'fallback', made: number): string {
  const after = why === 'fallback' ? 'on Opus 5.6 after Fable ran out' : why === 'cut' ? 'after a dropped turn' : why === 'setup' ? 'on another account' : 'after a usage limit'
  return `Resumed ${after}, ${made} of ${RESUME_CAP} in ${RESUME_NIGHT_HOURS} hours`
}

/** The notice row when the host stops resuming a thread: "resumed" only for nudges the harness took (`sent`; absent,
 *  every try is taken as gone in, as an older host counted). */
export function gaveUpWords(why: GiveUpWhy, made: number, sent = made): string {
  if (why === 'blind') return 'Nothing can tell this computer when the usage is back, so it waits for you: Continue goes on'
  if (why === 'stale') return 'Stopped more than a day ago, waiting for you'
  if (sent >= made) return `Stopped again after ${made} ${made === 1 ? 'resume' : 'resumes'} in ${RESUME_NIGHT_HOURS} hours, waiting for you`
  return `Tried ${times(made)} in ${RESUME_NIGHT_HOURS} hours, ${sent === 0 ? 'and none went in' : `${sent} went in`}; waiting for you`
}

const times = (n: number): string => (n === 1 ? 'once' : `${n} times`)

/** When room returns, after a give-up's words: "; room returns Mon 6:47 PM". Nothing when no host can say, or the time has passed. */
export function roomReturnsWords(resetsAt: number | null | undefined, now: number, zone?: string): string {
  return resetsAt !== null && resetsAt !== undefined && resetsAt > now ? `; room returns ${clockWords(resetsAt, now, zone)}` : ''
}

/**
 * The one line a stopped thread and its parent are told at the stop, when no account of the provider has room for
 * the model: what is out, when it is back, and what can be done. The thread or its parent decides; the app picks no
 * model for it. `tool` names the call that lists what has room now.
 */
export function noRoomLine(o: { model: string; accounts: string; resetsAt: number | null; now: number; zone?: string; resumes: boolean; tool?: string }): string {
  const back = o.resetsAt !== null && o.resetsAt > o.now ? ` until ${clockWords(o.resetsAt, o.now, o.zone)}` : ''
  const then = o.resumes ? (back ? ' The app resumes it then by itself.' : ' The app resumes it by itself when room returns.') : ''
  const pick = o.tool ? ` (${o.tool} lists what has room now)` : ''
  return `${o.model} has no room on any ${o.accounts} account${back}.${then} To go on sooner, use another model${pick}.`
}

/** What a parent or master is told when the host gives a child up: why, what it tried, and how many of those tries went
 *  in. "Resumed" only for a nudge the harness took; a day's wait only when it waited one. */
export function gaveUpReport(resume: { made: number; why?: GiveUpWhy; sent?: number }): string {
  const { made } = resume
  const sent = resume.sent ?? made
  const why = resume.why ?? (made >= RESUME_CAP ? 'cap' : 'stale')
  const tonight = why === 'cap' ? ' tonight' : ''
  if (why === 'blind') return 'Nothing can tell the app when the usage is back, so it does not resume it; it waits for you.'
  if (made === 0) return 'The app waited a day and never had room to resume it; it resumes it no more.'
  if (sent === 0) return `The app tried ${times(made)} to resume it and its nudge never went in; it resumes it no more${tonight}.`
  const unsent = made > sent ? `, and tried ${times(made - sent)} more that never went in` : ''
  return `The app resumed it by itself ${times(sent)} and it stopped again${unsent}; it resumes it no more${tonight}.`
}

/** Threads stopped on one limit, for a line like "Fable is out until 3:10 PM, 3 threads stopped on it". */
export interface LimitStopGroup {
  provider: SessionMeta['provider']
  /** What is out: "Fable", "5-hour", "weekly", "credits". */
  name: string
  /** When the first of them has room again; null when no host can say. */
  resetsAt: number | null
  accounts: string[]
  sessionIds: string[]
}

export type StoppedMeta = Pick<SessionMeta, 'id' | 'provider'> & { archived?: boolean; failure?: Failure | null }

/** Every thread stopped on a usage limit, grouped by what is out, most threads first.
 *  The limits strip and the board read stops through this (limitStrip.ts `limitLinesOf`). */
export function limitStopsOf(sessions: readonly StoppedMeta[]): LimitStopGroup[] {
  const groups = new Map<string, LimitStopGroup>()
  for (const s of sessions) {
    const failure = s.failure
    if (s.archived || !failure?.limit || stopWhyOf(failure) !== 'limit') continue
    const name = limitName(failure.limit.window)
    const key = `${s.provider}\n${name}`
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { provider: s.provider, name, resetsAt: null, accounts: [], sessionIds: [] }))
    group.sessionIds.push(s.id)
    if (failure.account && !group.accounts.includes(failure.account)) group.accounts.push(failure.account)
    const at = failure.limit.resetsAt
    if (at !== null && (group.resetsAt === null || at < group.resetsAt)) group.resetsAt = at
  }
  return [...groups.values()].sort((a, b) => b.sessionIds.length - a.sessionIds.length || a.name.localeCompare(b.name))
}

/** What is out, as a sentence's subject: a model's cap goes by the model's name ("Fable"), a window by its usage
 *  ("5-hour usage", "Weekly usage"): it is the usage that runs out, and "Fable is out" means out of Fable. */
export function limitSubject(name: string): string {
  if (name === 'usage') return 'Usage'
  if (name === 'credits') return 'Credits'
  return /^(5-hour|weekly|per-minute)$/.test(name) ? `${name.charAt(0).toUpperCase()}${name.slice(1)} usage` : name
}

/** "Fable is out", "Credits are out". */
export const limitOutWords = (name: string): string => `${limitSubject(name)} ${name === 'credits' ? 'are' : 'is'} out`
