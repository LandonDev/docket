import { isStaged, stagedOf } from './staged'
import { workedAt, type Track } from './track'

/**
 * Keeping a thread's own minutes true as it goes (docs/agents/etas.md
 * "Minutes kept true"). A thread is told once, in its first message, to
 * rename a task the moment what is left of it changes. This is the host
 * noticing when it has gone quiet on that: at the few moments a thread
 * knows more than when it gave its minutes, it is asked, by a line that
 * starts no turn, to say them again or leave them. Pure: the track and
 * what was asked before; the host sends the line and keeps the record.
 */

const MIN = 60_000

/** Never two asks closer than this, whatever the cause. */
export const ASK_GAP_MS = 20 * MIN
/** A thread that gave or changed minutes this lately is not asked: it just said. */
export const RESTATE_QUIET_MS = 10 * MIN
/** Minutes are old from this much work past them, and a thread is asked about old minutes this often at most. */
export const STALE_EST_MS = 45 * MIN
/** A thread with a list and no minutes at all is asked for them once it has worked this long. */
export const NONE_AFTER_MS = 5 * MIN
/** A step has run well past its minutes at half again as long, and five minutes over at least. */
const OVER_SHARE = 1.5
const OVER_LEAST_MS = 5 * MIN
/** How many estimates asked about for running over are remembered in a run. */
const OVERS_KEPT = 24

/**
 * Why a thread is asked: its first step is done (it has read the ground
 * and is about to build), its review has begun, the step in hand has run
 * well past the minutes it gave, a call of its to land was refused, its
 * minutes are old and the work has moved, or its list carries none. And
 * the events that change what is left (docs/agents/etas-briefs.md "Event
 * restatements"): review findings came back, new instructions reached it
 * mid-run, it is back after a long stop; and a list with minutes that
 * names nothing after the build (`stages`).
 */
export type AskWhy = 'first' | 'review' | 'over' | 'held' | 'stale' | 'none' | 'findings' | 'scope' | 'resumed' | 'stages'

/** The causes an event brings: each asked once for its event. */
export type EventWhy = 'findings' | 'scope' | 'resumed'

/** A message that reaches a thread mid-run is new instructions from this many characters. */
export const SCOPE_CHARS = 200
/** A thread is back after a stop from this long off the clock. */
export const RESUMED_MS = 30 * MIN

const EVENT_ORDER: readonly EventWhy[] = ['findings', 'scope', 'resumed']

/** Something that happened to a thread in its run (the host notes it as the row is folded). */
export interface AskEvent {
  why: EventWhy
  /** when it happened */
  at: number
  /** resumed: how long it was stopped */
  off?: number
}

/** What the host knows beside the track. */
export interface AskMore {
  /** a persistent turn's: asks this far apart */
  gap?: number
  /** the run's events, oldest first */
  events?: readonly AskEvent[]
  /** what its brief asked it to list after the build: review rounds and the landing, or the landing alone */
  stages?: 'rounds' | 'landing'
}

/** What a thread has been asked in its run so far. */
export interface Asked {
  /** the run it was asked in (its start): a new run starts clean */
  run: number
  /** when it was last asked */
  at: number
  /** the causes asked once a run, already used */
  whys: AskWhy[]
  /** each step and estimate already asked about for running over (`<its name>:<when it was said>`: a list written whole may move a task) */
  overs?: string[]
  /** the refused landing last asked about (the worked clock when it was refused) */
  held?: number
}

export interface Ask {
  why: AskWhy
  /** over: the step, the minutes it gave and how long it has run since; stale: how old the minutes are (ms of work) */
  step?: string
  minutes?: number
  ran?: number
  old?: number
  /** over: which step and estimate this is, for `Asked.overs`; held: which refusal */
  key?: string
  heldAt?: number
  /** resumed: how long it was stopped; stages: what its list is to name */
  off?: number
  stages?: 'rounds' | 'landing'
}

/**
 * Whether to ask now, and why: null for a thread with no list, one whose
 * call to land is out (it is nearly done), one asked inside the last
 * twenty minutes, and one that gave or changed its minutes inside the
 * last ten. One cause at a time, the most pressing first. A persistent
 * turn (`gap`: twelve hours, the refresh of its day) is asked that far
 * apart at most, and about old minutes or a long step never inside its
 * first twelve hours: each ask is input to a model that may be asleep.
 */
export function askNow(t: Track, now: number, asked: Asked | undefined, more: AskMore = {}): Ask | null {
  const { gap } = more
  const run = t.run
  if (!run || !t.steps.length || t.landing) return null
  const before = asked && asked.run === run.startedAt ? asked : undefined
  if (before && now - before.at < (gap ?? ASK_GAP_MS)) return null
  // On a persistent turn a step that runs long, or minutes grown old, is its way of working: neither is asked about
  // until the run, or the last ask, is `gap` behind it.
  const slow = gap === undefined || now - (before?.at ?? run.startedAt) >= gap
  if (t.estimatedAt && now - t.estimatedAt < RESTATE_QUIET_MS) return null
  const worked = workedAt(t, now)
  const used = (why: AskWhy): boolean => !!before?.whys.includes(why)
  const open = t.steps.filter((s) => s.status !== 'completed')
  if (!open.length) return null
  const given = t.steps.filter((s) => s.est)
  if (!given.length) return worked >= NONE_AFTER_MS && !used('none') ? { why: 'none' } : null
  // The worked clock when it last gave or changed any minutes.
  const said = Math.max(...given.map((s) => s.est!.worked))

  // Something happened that changes what is left, and it has neither said its minutes nor been asked since: once
  // for the event, findings before new instructions before a stop. Any ask after an event stands for it.
  const pending = (more.events ?? []).filter((e) => e.at <= now && (t.estimatedAt ?? 0) < e.at && (before?.at ?? 0) < e.at)
  const event = EVENT_ORDER.map((why) => pending.findLast((e) => e.why === why)).find((e) => e)
  if (event) return { why: event.why, ...(event.off !== undefined ? { off: event.off } : {}) }

  // The step in hand has run well past the minutes it gave: once for each estimate of each step.
  const place = t.steps.findIndex((s) => s.status === 'in_progress' && s.est)
  if (place >= 0) {
    const step = t.steps[place]
    const ran = worked - Math.max(step.est!.worked, step.began ?? 0)
    const allowed = step.est!.minutes * MIN
    const key = `${step.name}:${step.est!.at}`
    if (slow && ran > Math.max(allowed * OVER_SHARE, allowed + OVER_LEAST_MS) && !before?.overs?.includes(key)) return { why: 'over', step: step.name, minutes: step.est!.minutes, ran, key }
  }
  // A call of its to land was refused since it last said: there is work it did not count. Once for each refusal.
  if (run.heldAt !== undefined && run.heldAt > said && before?.held !== run.heldAt) return { why: 'held', heldAt: run.heldAt }
  // Past its first call to land the rest is the landing's: nothing else is asked.
  if (run.landAt !== undefined) return null
  // Its review has begun since it last said: a review changes what is left more than any step.
  if (run.reviewAt !== undefined && said < run.reviewAt && !used('review')) return { why: 'review' }
  // Its first step is done since it last said, and it is not yet in review: it knows the ground now.
  const first = t.steps[0]
  if (run.reviewAt === undefined && first.status === 'completed' && first.began !== undefined && first.took !== undefined && said <= first.began + first.took && !used('first')) return { why: 'first' }
  // Its minutes are old and the work has moved since: a step ended, a review began or a landing was refused.
  const moved = t.steps.some((s) => s.status === 'completed' && s.began !== undefined && s.took !== undefined && s.began + s.took > said) || (run.reviewAt !== undefined && run.reviewAt > said)
  if (slow && worked - said >= STALE_EST_MS && moved && (!before || now - before.at >= STALE_EST_MS)) return { why: 'stale', old: worked - said }
  // Its list gives minutes and names nothing after the build, which its brief asked for: once a run.
  if (more.stages && run.reviewAt === undefined && worked >= NONE_AFTER_MS && !used('stages') && !isStaged(stagedOf(t.steps.map((s) => ({ name: s.name, kind: s.kind, minutes: s.est?.minutes ?? null }))))) return { why: 'stages', stages: more.stages }
  return null
}

/** What was asked, after an ask went out. */
export function askedNow(t: Track, now: number, before: Asked | undefined, ask: Ask): Asked {
  const same = before && t.run && before.run === t.run.startedAt ? before : undefined
  const overs = [...(same?.overs ?? []), ...(ask.why === 'over' && ask.key ? [ask.key] : [])].slice(-OVERS_KEPT)
  const held = ask.heldAt ?? same?.held
  return { run: t.run?.startedAt ?? 0, at: now, whys: [...new Set([...(same?.whys ?? []), ask.why])], ...(overs.length ? { overs } : {}), ...(held !== undefined ? { held } : {}) }
}

const minutes = (ms: number): number => Math.max(1, Math.round(ms / MIN))

const WHY: Record<AskWhy, (ask: Ask) => string> = {
  first: () => 'Your first step is done, and you know the job better than when you gave your minutes.',
  review: () => 'Your review has begun.',
  held: () => 'Your landing was refused.',
  over: (a) => `"${a.step}" has run ${minutes(a.ran ?? 0)} min against the ${a.minutes} you gave it.`,
  stale: (a) => `Your minutes are ${minutes(a.old ?? 0)} min of work old and the work has moved on.`,
  none: () => 'Your tasks carry no minutes.',
  findings: () => 'Review findings came back.',
  scope: () => 'New instructions arrived.',
  resumed: (a) => `You were stopped for ${minutes(a.off ?? 0)} min and are back.`,
  stages: (a) => (a.stages === 'landing' ? 'Your tasks do not name the landing.' : 'Your tasks name no review round and no landing.')
}

/**
 * The line a thread reads at its next tool result (never a turn of its
 * own). It asks for fresh minutes, or for none: a thread whose minutes
 * still hold changes nothing, so nothing is rewritten to look fresh. It
 * asks for the reason in its status: the class of it is kept beside the
 * new plan (plans.ts `whyAt`). It
 * tells the thread nothing of how its minutes have run: the host corrects
 * the level itself (work.ts `ownLevel`), and telling a thread its bias
 * did not work.
 */
export function askLine(ask: Ask): string {
  const what =
    ask.why === 'none'
      ? 'End each task\'s name with your own working minutes for it, as in "Fix the parser (6m)", then carry on.'
      : ask.why === 'stages'
        ? ask.stages === 'landing'
          ? 'After your build tasks, add the landing as a task with its minutes, as in "Land (4m)", then carry on.'
          : 'After your build tasks, add each review round you expect, its fixes and the landing as tasks with minutes, as in "Review round 1 (10m)", then carry on.'
        : 'If what is left has changed, rename the tasks left with the minutes left now, as in "Fix the parser (4m left)", and say why in your status. If your minutes still hold, change nothing.'
  return `<estimate-check>\n${WHY[ask.why](ask)} ${what} Do not answer this line.\n</estimate-check>`
}
