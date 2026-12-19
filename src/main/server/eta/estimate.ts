import { ETA_STEPS_MAX, type Eta, type EtaAfter, type EtaMoveWhy, type EtaWait, type ThreadEta } from '@shared/contract-eta'
import type { JobWork } from './job'
import { isWorking, type TrackStep } from './track'
import { JOB_RANGE_Z, RANGE_UP_Z, type WorkLeft } from './work'

/**
 * A thread's work left as clock times (docs/agents/etas.md "The clock"):
 * the waits the host knows are added, never guessed; a time once shown
 * holds until the new one differs enough to matter; a time that passes
 * with no result is said to be late and a new one is given, never one in
 * the past. Pure: the host (host.ts) brings the facts and keeps the state.
 */

const MIN = 60_000

/** The waits the host knows for one thread, now. */
export interface KnownWaits {
  /** its landing's check on the gate queue: `ahead` runs before it (0 once its own has begun), its own taking about `each` ms and running for `running` ms when it has begun; `aheadMs`: what the runs ahead take, each by its own kind and the running one by what is left of it (absent: `each` apiece) */
  gate?: { ahead: number; each: number; running?: number; aheadMs?: number } | null
  /** The earliest return (`until`) includes a slot after the account reset. Null for an unknown reset. */
  limit?: { until: number | null; reset?: number | null; room?: boolean; blocked?: boolean; resume?: { until: number; ahead: number } } | null
  restart?: { due: number; ms: number }
  /** it has not started: when it should (outlook.ts), and why it waits */
  start?: { at: number; wait: EtaWait } | null
  /** the merge queue as it stands, for a thread that has yet to call to land: how much longer its landing will
   *  wait there than landings like it usually take (host.ts `lineWait`), and how many runs are on the queue now;
   *  `step`: the place in its list of the task that names the landing, which ends that much later, as do those after it */
  line?: { ms: number; ahead: number; step?: number } | null
  /** the subagents it has out that have a time (host.ts `agentsDue`): how many, when the last of them is due and
   *  that one's own range. Its own result comes no sooner: at work, the time is the later of the two;
   *  at rest behind them (its turn over, their report still to come), what is left of its run begins then */
  agents?: { count: number; until: number; low: number; high: number } | null
}

export interface ThreadNow {
  now: number
  /** the thread's status (SessionMeta.status) */
  status: string
  /** the work left of its run; null with no basis */
  work: WorkLeft | null
  job?: JobWork
  steps: readonly TrackStep[]
  waits?: KnownWaits
}

const minute = (at: number): number => Math.round(at / MIN) * MIN

/** The thread's result and each step left as instants; null when nothing can be said. */
export function threadEta(t: ThreadNow): ThreadEta | null {
  const { now, work } = t
  if (!work) return null
  const holds: NonNullable<ThreadEta['basis']['holds']> = []
  const waits: EtaWait[] = []
  let base = now
  let floor = 0
  if (isWorking(t.status)) {
    const gate = t.waits?.gate
    if (gate && gate.each > 0 && (gate.ahead > 0 || gate.running !== undefined)) {
      // The runs ahead, then what is left of its own: the landing cannot answer sooner.
      const own = gate.running === undefined ? gate.each : Math.max(gate.each - gate.running, gate.each * 0.2)
      const ahead = gate.aheadMs ?? gate.ahead * gate.each
      floor = ahead + own
      if (gate.ahead > 0) waits.push({ kind: 'gate-queue', ms: Math.round(ahead), ahead: gate.ahead })
    }
  } else if (t.waits?.limit) {
    const until = t.waits.limit.reset ?? t.waits.limit.until
    // A limit whose reset the host does not know has no time.
    if (until === null) return null
    base = Math.max(now, until)
    if (t.waits.limit.blocked) return null
    if (!t.waits.limit.room && until > now) waits.push({ kind: 'limit', ms: base - now, until })
    const resume = t.waits.limit.resume
    if (resume && resume.until > base) {
      holds.push({ kind: 'resume', ms: resume.until - base, ...resume })
      base = resume.until
    }
  } else if (t.status === 'queued' && t.waits?.start) {
    base = Math.max(now, t.waits.start.at)
    waits.push({ ...t.waits.start.wait, ms: Math.max(base - now, 0) })
  } else if (t.status === 'idle' && t.waits?.agents && t.waits.agents.until > now) {
    // At rest behind a subagent: its run goes on when that one reports.
    base = t.waits.agents.until
  } else if (!t.job?.stage.between) return null
  // A subagent it has out: its own result comes no sooner than that one's.
  const agents = t.waits?.agents && t.waits.agents.until > now ? t.waits.agents : null

  // The line at the merge queue, for a landing still to come: on top of the work, which has a usual landing in it.
  const line = isWorking(t.status) && !floor && t.waits?.line && t.waits.line.ms >= MIN ? t.waits.line : null
  if (line) waits.push({ kind: 'gate-queue', ms: Math.round(line.ms), ahead: line.ahead })
  const queue = line?.ms ?? 0
  const open = t.steps.map((s, index) => ({ s, index })).filter(({ s }) => s.status !== 'completed')
  const untilOf = new Map(work.steps.map((s) => [s.index, s.until]))
  // On the queue, the floor is met at the first open task that names the landing: that task cannot end before its
  // own check has run, and whatever it adds there carries to the tasks after it and to the result. With no such task,
  // the floor holds the result and the last task alone, as before.
  const landing = floor ? open.findIndex(({ s }) => s.kind === 'land') : -1
  const untilLand = landing >= 0 ? untilOf.get(open[landing].index) : undefined
  const delay = untilLand !== undefined ? Math.max(floor - untilLand, 0) : 0
  // With tasks after it, they carry the delay to the result; with none, the result rides with the landing's answer.
  const followed = untilLand !== undefined && landing < open.length - 1
  const restart = isWorking(t.status) && !floor ? t.waits?.restart : undefined
  const pause = restart && restart.due < now + work.left ? restart.ms : 0
  const pausedBy = (elapsed: number) => restart && now + elapsed >= restart.due ? pause : 0
  if (pause && restart) holds.push({ kind: 'restart', ms: pause, until: restart.due + pause })
  const own = (followed ? work.left + delay : Math.max(work.left, floor)) + queue + pause
  // Behind a subagent due later than its own work would end, the result is due with that one.
  const behind = !!agents && base + own < agents.until
  const left = behind ? agents.until - base : own
  const at = minute(base + left)
  // A step's time never passes the result's, and the last step with a wait under it ends with the wait.
  const steps = open.slice(0, ETA_STEPS_MAX).map(({ s, index }, i) => {
    const until = untilOf.get(index)
    const last = i === open.length - 1
    // The line at the queue is met at the landing its list names: that task and those after it end later by it.
    const met = line?.step !== undefined && index >= line.step ? queue : 0
    const ends = (u: number): number => (untilLand !== undefined ? (i >= landing ? u + delay : u) : last ? Math.max(u, floor) : u)
    const end = until === undefined ? undefined : Math.min(minute(base + ends(until) + met + pausedBy(until)), at)
    return {
      name: s.name,
      status: s.status === 'in_progress' ? ('in_progress' as const) : ('pending' as const),
      ...(end !== undefined ? { at: Math.max(end, minute(now) + MIN) } : {}),
      ...(s.est ? { minutes: s.est.minutes } : {})
    }
  })
  const current = steps.find((s) => s.status === 'in_progress')
  const shown = Math.max(at, minute(now) + MIN)
  // Its review and its landing after the list: the review ends inside the time, the landing with it.
  const after: EtaAfter[] = []
  const tail = t.status === 'queued' || t.job?.stage.between || isWorking(t.status) ? work.tail : undefined
  // The review follows the list: never said to end before the last task listed does, nor past the result.
  const listed = Math.max(minute(now) + MIN, ...steps.map((s) => s.at ?? 0))
  if (tail?.review) after.push({ kind: 'review', status: tail.review.on ? 'in_progress' : 'pending', at: Math.min(Math.max(minute(base + tail.review.until + pausedBy(tail.review.until)), listed), shown), rounds: tail.review.rounds })
  if (tail?.land) after.push({ kind: 'landing', status: tail.land.on ? 'in_progress' : 'pending', at: shown })
  const stageEnd = (ms: number) => Math.min(shown, minute(base + ms + pausedBy(ms)))
  const job = t.job
  if (job && job.wait > 0 && job.stage.between) holds.push({ kind: 'review', ms: Math.round(job.wait) })
  return {
    ...(job ? { job: { ...job.stage, ends: {
      ...(job.build ? { build: stageEnd(job.build) } : {}),
      ...(job.review ? { review: stageEnd(job.build + job.review) } : {}),
      landing: shown
    } } } : {}),
    at: shown,
    // Behind a subagent, no sooner than the near end of that one's own range.
    low: Math.min(Math.max(minute(base + Math.max(work.low, floor * 0.8) + pausedBy(work.low)), behind ? minute(agents.low) : 0), shown),
    // The no-limit allowance goes on last: past any wait, and never taken up by the gate's floor. The line at the
    // merge queue moves the far end with the time; the near end stays, since a line may be gone by then.
    high: Math.max(minute(base + Math.max(work.high, floor * 1.3) + queue + pause + (work.allowance ?? 0)), behind ? minute(agents.high) : 0, at),
    asOf: now,
    basis: {
      from: work.from,
      samples: work.samples,
      ...(work.ratio !== undefined ? { ratio: Math.round(work.ratio * 100) / 100 } : {}),
      ...(holds.length ? { holds } : {}),
      ...(waits.length ? { waits } : {}),
      ...(work.allowance ? { noLimit: work.allowance } : {}),
      // Said only where the time is the subagent's: a subagent due sooner than its own work is no part of it.
      ...(agents && (behind || base > now) ? { agents: { count: agents.count, until: minute(agents.until) } } : {})
    },
    ...(current ? { step: { name: current.name, ...(current.at !== undefined ? { at: current.at } : {}) } } : {}),
    ...(steps.length ? { steps } : {}),
    ...(open.length > ETA_STEPS_MAX ? { more: open.length - ETA_STEPS_MAX } : {}),
    ...(after.length ? { after } : {}),
    ...(t.status === 'queued' ? { startAt: minute(base) } : {})
  }
}

/**
 * The earliest instant the thread's result can come by the waits the host knows, whatever its work is: the runs
 * ahead on the merge queue and its own, a limit's reset, its start. 0 with none.
 */
export function earliest(t: Pick<ThreadNow, 'now' | 'status' | 'waits'>): number {
  // A subagent it has out: no sooner than that one is due.
  const agents = t.waits?.agents && t.waits.agents.until > t.now ? minute(t.waits.agents.until) : 0
  if (isWorking(t.status)) {
    const gate = t.waits?.gate
    if (!gate || !(gate.each > 0) || !(gate.ahead > 0 || gate.running !== undefined)) return agents
    const own = gate.running === undefined ? gate.each : Math.max(gate.each - gate.running, gate.each * 0.2)
    return Math.max(minute(t.now + (gate.aheadMs ?? gate.ahead * gate.each) + own), agents)
  }
  const until = t.waits?.limit?.until
  if (until !== undefined && until !== null) return minute(Math.max(t.now, until))
  return t.status === 'queued' && t.waits?.start ? minute(Math.max(t.now, t.waits.start.at)) : agents
}

/** The middle and spread (of logs) of what is left, read back off a time and the far end of its range (work.ts `RANGE_UP_Z`, a build job's `JOB_RANGE_Z`), less what a review with no round limit widened it by. */
export function spreadOf(eta: Pick<Eta, 'at' | 'high'> & { basis?: Pick<Eta['basis'], 'noLimit'>; job?: unknown }, now: number): { median: number; sd: number } {
  const median = Math.max(eta.at - now, MIN)
  const high = Math.max(eta.high - (eta.basis?.noLimit ?? 0) - now, median)
  return { median, sd: Math.max(Math.log(high / median) / (eta.job ? JOB_RANGE_Z : RANGE_UP_Z), 0.15) }
}

// ── what is shown: holding a time, and saying it is late ──────────────

/** A time is shown again only when it differs from the one shown by this much: two minutes, or a tenth of what is left. */
export const HOLD_MIN_MS = 2 * MIN
export const HOLD_SHARE = 0.1

/** The time to show: the one already shown while it is still ahead and the new one is close to it. */
export function hold(shown: number | undefined, next: number, now: number): number {
  if (shown === undefined || shown <= now) return next
  return Math.abs(next - shown) < Math.max(HOLD_MIN_MS, HOLD_SHARE * (shown - now)) ? shown : next
}

/** The widest range a row shows in place of its time. */
export const WEAK_RANGE_MAX = 90 * MIN

/**
 * A job's `weak` on the wire says "show the range": the forecast rests on
 * thin evidence and its range is narrow enough to read. A wider one says
 * no more than the time itself, so the time stands and the range stays in
 * the hover (docs/agents/etas.md "A range while the forecast is weak").
 */
export function rangeShown<E extends Eta>(eta: E): E {
  const job = (eta as unknown as ThreadEta).job
  if (!job?.weak || eta.high - eta.low <= WEAK_RANGE_MAX) return eta
  return { ...eta, job: { ...job, weak: false } }
}

/** What the host last showed for one thread or batch, and the time it stands by. */
export interface Shown<E extends Eta = Eta> {
  eta: E
  /** the run the time is for: a new run starts clean */
  run: number
  /** the time promised, and when it was: the first one shown, moved only by a move worth telling (`moved`), and kept once it has passed while the result is still out */
  promise: number
  promisedAt: number
}

export interface SettleOpts {
  /** the range is the fresh one's though the time may be held: what the answer rests on changed (the start table gave way to the running answer) */
  freshRange?: boolean
  /** the earliest instant the waits the host knows allow (a queue ahead, a limit's reset): a held time before it gives way to the fresh one */
  floor?: number
  /** the fresh time is shown as it is, never held: what holds it is decided elsewhere (a batch's schedule, held as one) */
  fixed?: boolean
  /** the work has gone quiet: its time may move later, never sooner */
  noSooner?: boolean
}

/**
 * The time to show now, from the one shown before and the fresh estimate.
 * The time shown may creep (a step that runs on is re-read every look);
 * the promise does not: it moves only when the estimate moves by enough
 * to be told. So a thread that slips a little at a time still runs past
 * its promise, and from then it is late: `at` is the fresh estimate, and
 * `late` how much later than the promise that is (the number a reader sets
 * beside the time: "10:00 AM, 1 hr 15 min later than planned" for a promise
 * of 8:45, never the 15 minutes the promise is overdue by at 9:00). A fresh
 * run, or no estimate, starts clean.
 */
export function settle<E extends Eta>(prev: Shown<E> | undefined, next: E | null, run: number, now: number, opts: SettleOpts = {}): Shown<E> | null {
  if (!next) return null
  if (!prev || prev.run !== run) return { eta: rangeShown(next), run, promise: next.at, promisedAt: now }
  const passed = now >= prev.promise
  // A time held from before stands only inside what the host knows: never before the earliest the waits allow
  // (`floor`: then the fresh one, which counts them), and for work gone quiet never sooner than it was (`noSooner`).
  const near = opts.fixed ? next.at : hold(prev.eta.at, next.at, now)
  const held = opts.floor !== undefined && near < opts.floor ? next.at : near
  const at = opts.noSooner && prev.eta.at > now ? Math.max(held, prev.eta.at) : held
  // The time may be held while its range is not: a message that lifts or sets a round limit moves the far end at once.
  const kept = at === prev.eta.at && (prev.eta.basis.noLimit ?? 0) === (next.basis.noLimit ?? 0) && !opts.freshRange
  const eta: E = {
    ...next,
    at,
    low: kept ? Math.min(prev.eta.low, at) : Math.min(next.low, at),
    high: kept ? Math.max(prev.eta.high, at) : Math.max(next.high, at),
    asOf: kept ? prev.eta.asOf : next.asOf
  }
  if (passed && at - prev.promise >= MIN / 2) eta.slip = minute(at - prev.promise)
  else delete eta.slip
  const job = (eta as ThreadEta).job
  if (job?.ends) {
    const { build, review } = job.ends
    ;(eta as ThreadEta).job = { ...job, ends: { ...(build ? { build: Math.min(build, at) } : {}), ...(review ? { review: Math.min(review, at) } : {}), landing: at } }
  }
  const steps = (next as unknown as ThreadEta).steps
  if (steps) {
    const before = (prev.eta as unknown as ThreadEta).steps ?? []
    // Each step's time holds the same way, by its name, and none ends after the result shown. The list is one
    // run in order: a time held from before that would stand ahead of the task it follows gives way to the fresh
    // one, and no task is said to end before the one before it (two due 9:15 and 9:16 that both move to 9:17
    // read 9:17 and 9:17, never 9:17 and then 9:16).
    let floor = 0
    const held = steps.map((s) => {
      const was = before.find((b) => b.name === s.name)
      if (s.at === undefined) return s
      // A held time stands no sooner than the waits allow (`floor`): one the queue now puts later gives way to it.
      const near = was?.at !== undefined ? hold(was.at, s.at, now) : s.at
      const kept = Math.min(opts.floor !== undefined && near < opts.floor && s.at >= opts.floor ? s.at : near, at)
      floor = kept >= floor ? kept : Math.min(Math.max(s.at, floor), at)
      return { ...s, at: floor }
    })
    ;(eta as unknown as ThreadEta).steps = held
    const current = held.find((s) => s.status === 'in_progress')
    if (current) (eta as unknown as ThreadEta).step = { name: current.name, ...(current.at !== undefined ? { at: current.at } : {}) }
  }
  const after = (next as unknown as ThreadEta).after
  if (after) {
    const before = (prev.eta as unknown as ThreadEta).after ?? []
    // The steps after the list hold as the list's do, by their kind: the review never past the result shown, the landing with it.
    // The review follows the list: never said to end before the last task shown does.
    const listed = Math.max(0, ...((eta as unknown as ThreadEta).steps ?? []).map((s) => s.at ?? 0))
    ;(eta as unknown as ThreadEta).after = after.map((s) => {
      const was = before.find((b) => b.kind === s.kind)
      if (s.kind === 'landing' || s.at === undefined) return { ...s, at }
      return { ...s, at: Math.min(Math.max(was?.at !== undefined ? hold(was.at, s.at, now) : s.at, listed), at) }
    })
  }
  // Before it passes, the promise follows only a move worth telling; after, it stands until the result.
  const repromise = !passed && moved({ at: prev.promise, asOf: prev.promisedAt }, { at })
  return { eta: rangeShown(eta), run, promise: repromise ? at : prev.promise, promisedAt: repromise ? now : prev.promisedAt }
}

// ── a move worth a line in the timeline ───────────────────────────────

/** A time has moved, for the timeline, when it is off the last one told by a quarter of what was then left, and by ten minutes at least. */
export const MOVE_SHARE = 0.25
export const MOVE_MIN_MS = 10 * MIN

export interface Told {
  at: number
  asOf: number
  late?: boolean
}

export function moved(told: Told | undefined, eta: Pick<Eta, 'at' | 'slip'>): boolean {
  if (!told) return false
  if (eta.slip && eta.slip >= MOVE_MIN_MS && !told.late) return true
  return Math.abs(eta.at - told.at) >= Math.max(MOVE_MIN_MS, MOVE_SHARE * (told.at - told.asOf))
}

/** What the host can tell changed between two looks at a thread, for the line's cause. */
export interface Glance {
  limited: boolean
  /** landings its gate refused, as the merge service marked them (a red gate; a review hold is none) */
  redGates: number
  /** the newest red gate has had no landing go through since: a landing in the run clears it as a cause */
  redOpen: boolean
  reviewRound: number
  steps: number
  estimatedAt: number
  gateAhead: number
  /** the step in progress */
  step?: string
  late: boolean
}

/** Why the time moved, from what changed since it was last told; `text` names the step where one is the cause. */
export function whyMoved(before: Glance | undefined, after: Glance, later: boolean): { why: EtaMoveWhy; text?: string } {
  if (!before) return { why: 'other' }
  if (after.limited && !before.limited) return { why: 'limit' }
  if (after.redGates > before.redGates && after.redOpen) return { why: 'gate-failed' }
  if (after.reviewRound > before.reviewRound && later) return { why: 'review-round' }
  if (after.estimatedAt > before.estimatedAt) return { why: 'estimate' }
  if (after.steps > before.steps && later) return { why: 'more-work' }
  if (after.steps < before.steps && !later) return { why: 'less-work' }
  if (after.gateAhead > before.gateAhead && later) return { why: 'queue' }
  if (after.late && !before.late) return { why: 'late' }
  if (later) return { why: 'step-late', ...(after.step ? { text: after.step } : {}) }
  return { why: 'step-early', ...(before.step ? { text: before.step } : {}) }
}
