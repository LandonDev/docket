import type { BatchEta, Coming, Eta, EtaWait, PlannedThread } from '@shared/contract-eta'
import { mergeQueue } from './jobSchedule'
import { pass } from './bound'
import { spreadOf } from './estimate'
import { leftOf, phi, phiInv } from './model'

/**
 * A batch's outlook (docs/agents/etas.md "The batch"): when it is done,
 * and what has not started, each with a time. Its finish is its slowest
 * path: the threads working now, the threads queued behind them (a
 * sibling, a free slot), the threads the master said it will start, then
 * the batch's own steps. Pure: host.ts brings each thread's time and the
 * lengths the model knows.
 *
 * Many threads finish later than any one of them is expected to: with 30
 * out, one of them runs long. So the moment "all are done" is not the
 * latest of their middles: it is the moment by which all of them have
 * probably finished, worked out from each one's spread (`allDone`).
 */

const MIN = 60_000
const Z90 = phiInv(0.9)
/** The ends of the range of "every thread is done" (`outlook`): the points of the product rule's moment that held the truth 8 times in 10 on past batches (docs/agents/etas.md "The batch's finish, measured"). */
export const FINISH_LOW = 0.05
export const FINISH_HIGH = 0.97
const minute = (at: number): number => Math.round(at / MIN) * MIN

/** A length as the model knows it: its middle and the spread of its logs. */
export interface Length {
  median: number
  sd: number
  /** how many samples stand behind it */
  n: number
}

export interface OutlookChild {
  id: string
  title: string
  createdAt: number
  /** it has its result: nothing is left of it */
  done: boolean
  /** its time as shown, when it is working or stopped on a limit with a known reset */
  eta?: (Pick<Eta, 'at' | 'low' | 'high'> & { basis?: Pick<Eta['basis'], 'noLimit'>; job?: unknown }) | null
  /** it has not started: the sibling it waits for (null: a free slot), and the length a thread like it runs */
  queued?: { after: string | null; whole: Length | null } | null
  /** it runs on another host: it holds and frees no slot here */
  far?: boolean
  /** a landing found for one name alone (an archived thread): it answers to that name a planned entry waits for, and to no other */
  only?: string
  /** a thread of no part in this batch: one a queued thread here waits for (`queued.after`), timed so the waiter
   *  can be, or one that itself waits for a slot on this host (`queued`), which it takes in its turn. Never a row
   *  here nor counted in the batch's own finish; with no time it holds only what waits for it */
  outside?: boolean
  /** whether it holds a running slot on this host now, as the scheduler counts them. A thread stopped on a limit
   *  holds none, and frees none when it is due; one still queued that holds one has its start reserved, and takes
   *  no other. Absent: a thread at work does unless it is on another host, and a queued one does not */
  holds?: boolean
  /** its result is a landing (a branch the batch merges as it finishes): the checks the rules run after each
   *  landing run once more behind it, and the batch is not done before they are. `unsure`: it has landed
   *  before and whether it is in a later turn now is not known (its host does not say, or the landing is from
   *  before turns were noted): the checks may be owed again, so they are listed with no time and the batch has
   *  no finish */
  lands?: boolean | 'unsure'
}

export interface OutlookStep {
  id: string
  name: string
  kind: string
  /** running since, when it runs */
  startedAt?: number
  /** it is begun but waits its turn (the gate queue): how long until it runs, from now */
  wait?: number
  /** how long such a step has been taking; null with nothing known */
  usual: Length | null
  /** it runs after each landing, not at the batch's end: timed by its own run alone, and no part of the end's chain */
  each?: boolean
  /** it starts with the end step before it, not after it (the publish and the deploy) */
  beside?: boolean
}

export interface OutlookInput {
  now: number
  /** One local merge check. Each job already includes its own. */
  mergeMs?: number
  children: readonly OutlookChild[]
  planned: readonly (PlannedThread & { from?: 'history' | 'master'; whole: Length | null; /** its result will be a landing (`OutlookChild.lands`) */ lands?: boolean })[]
  /** the batch's steps still to run or running, in order */
  steps: readonly OutlookStep[]
  /** a step of the batch failed, which stops the rest until it is run again: no finish */
  stuck?: boolean
  /**
   * The host's slots: its cap less what is held now (`free`; below zero on a host over its cap, which then pays that
   * down before a slot opens), and when each thread that holds one outside this batch is due. Absent: none free,
   * and only this batch's threads free one.
   */
  slots?: { free: number; others: readonly number[]; /** the scheduler admits no thread now (memory is short, or the boot's resume holds every start): when it will again is not known */ closed?: boolean }
  /** The ids of every thread that waits to start on this host, in the order the scheduler admits them (its own
   *  sort: age, then the order they joined, then id). Absent: by age. */
  line?: readonly string[]
  /** The checks the batch's rules run after each landing, in order, each with how long it takes: one run of them
   *  is owed after every landing still to come (`lands`), and the batch is done after the last. */
  landingChecks?: readonly { id: string; name: string; kind: string; usual: Length | null }[]
  /** names a planned thread waits for that more than one thing the outlook was not given could be meant by (two archived landings): not known, and not missing */
  unsure?: readonly string[]
  /**
   * The instant a thing that could start now, and has not, is counted from: `now` unless the host holds the plan
   * steady (host.ts `look`: a plan nothing holds would else move a minute with every look). Everything bound by
   * something real (a thread's own time, a slot, a queue, a check) is counted from that, whatever this says.
   */
  from?: number
  /**
   * The checks still to start after a landing, as the batch engine has them (batch.ts `landingLeft`): the rest of
   * the run in hand and every run waiting its turn, each with how long such a check takes. The end waits for all
   * of them. Absent (no engine to ask): the checks listed behind one that runs are taken to follow it.
   */
  checksLeft?: readonly { usual: Length | null; /** the step, so the check has a row while it waits */ id?: string; name?: string; kind?: string }[]
}

export interface Outlook extends BatchEta {
  /** Additional wait where local landings overlap. */
  mergeWait?: Map<string, number>
  /** the time of each thread that has not started: its row's (the digest's) */
  queued: Record<string, { startAt: number; eta: Eta; wait: EtaWait }>
  /** the threads still out that have no time: they hold the finish open */
  held: string[]
  /** the names planned threads wait for that nothing answers to: no thread of the batch and no other planned one holds the name, not even one of several it could mean */
  missing: string[]
  /** the planned threads with no length of their own (nothing like them has finished here, and no minutes from the master) */
  lengthless: string[]
  /** when every thread, planned ones too, is done, from this same look (the steps follow it); absent with none out */
  threadsAt?: number
  /** the steps that run now */
  running: string[]
}

/** Where a path through the batch ends, from now: by the sum of its middles (`end`: what its rows say) with the doubt carried along it (`variance`), and its mean and variance as the lengths along it truly add (`asLate`). */
interface End {
  end: number
  variance: number
  mean: number
  v: number
}

/** A log-normal length's mean and variance (the spread's square held to 2.5, where the mean would run away). */
function moments(len: { median: number; sd: number }): { mean: number; v: number } {
  const s2 = Math.min(len.sd * len.sd, 2.5)
  return { mean: len.median * Math.exp(s2 / 2), v: (Math.exp(s2) - 1) * Math.exp(s2) * len.median * len.median }
}

/** One thing still out: when it starts (ms from now) and how long it then runs. */
interface Out {
  start: number
  median: number
  sd: number
}

/**
 * The moment by which every one of `outs` has finished with probability
 * `p`, in ms from now: each finishes by t with the chance its log-normal
 * gives, and they are taken as independent.
 */
export function allDone(outs: readonly Out[], p: number): number {
  if (!outs.length) return 0
  const chance = (t: number): number => outs.reduce((all, o) => all * (t <= o.start ? 0 : phi((Math.log(t - o.start) - Math.log(o.median)) / o.sd)), 1)
  let lo = Math.max(...outs.map((o) => o.start))
  let hi = Math.max(...outs.map((o) => o.start + o.median * Math.exp(4 * o.sd)))
  for (let i = 0; i < 50 && hi - lo > 1_000; i++) {
    const mid = (lo + hi) / 2
    if (chance(mid) < p) lo = mid
    else hi = mid
  }
  return hi
}

const norm = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Whether two titles are the same words, whatever their case and marks. */
export const sameWords = (a: string, b: string): boolean => !!norm(a) && norm(a) === norm(b)

/** Whether two titles name the same thread: the same words, or one holding the other as whole words ("The phone board" in "DP P2 The phone board", never "Build API" in "Rebuild API"). */
export function sameTitle(a: string, b: string): boolean {
  const x = norm(a)
  const y = norm(b)
  if (!x || !y) return false
  if (x === y) return true
  return (x.length >= 6 && ` ${y} `.includes(` ${x} `)) || (y.length >= 6 && ` ${x} `.includes(` ${y} `))
}

/** Which of `titles` a title names: the one with the same words, else the only one that holds it or is held by it; -1 when none does, or more than one could. */
export function matchTitle(titles: readonly string[], title: string): number {
  const exact = titles.findIndex((t) => norm(t) === norm(title) && !!norm(t))
  if (exact >= 0) return exact
  const loose = titles.flatMap((t, i) => (sameTitle(t, title) ? [i] : []))
  return loose.length === 1 ? loose[0] : -1
}

const etaOf = (now: number, start: number, len: Length, from: Eta['basis']['from'], waits: EtaWait[]): Eta => {
  // Never said earlier than the next minute; and the range holds the time said, however short the thing is.
  const at = Math.max(minute(now + start + len.median), minute(now) + MIN)
  return {
    at,
    low: Math.min(minute(now + start + len.median * Math.exp(-Z90 * len.sd)), at),
    high: Math.max(minute(now + start + len.median * Math.exp(Z90 * len.sd)), at),
    asOf: now,
    basis: { from, samples: Math.round(len.n), ...(waits.length ? { waits } : {}) }
  }
}

export function outlook(input: OutlookInput): Outlook {
  const { now } = input
  // Where a thing free to start is counted from, in ms from now: zero, or behind it by how long the plan has stood.
  const base = Math.min((input.from ?? now) - now, 0)
  const ahead = (start: number): number => Math.max(start, 0)
  // No thing still to start ends before the next minute: its time is never said earlier (`etaOf`), and what waits
  // for it starts when that time says, never before it. So its start is put no earlier than that end allows.
  const soonest = minute(now) + MIN - now
  const least = (start: number, median: number): number => Math.max(start, soonest - median)
  // A start said to a reader: the minute it falls in, and for a thing that could start now, now.
  const startAt = (start: number): number => (start <= 0 ? now : Math.max(minute(now + start), now))
  const outs = new Map<string, Out>()
  const reserve = mergeQueue(input.mergeMs ?? 0)
  const mergeWait = new Map<string, number>()
  const land = <T extends { median: number }>(id: string, start: number, length: T): T => {
    const wait = Math.round(reserve(start + length.median))
    if (!wait) return length
    mergeWait.set(id, wait)
    return { ...length, median: length.median + wait }
  }
  const extraWait = (id: string): EtaWait[] => {
    const ms = mergeWait.get(id)
    return ms ? [{ kind: 'gate-queue', ms: Math.round(ms) }] : []
  }
  const held: string[] = []
  const queued: Outlook['queued'] = {}

  // When each thing still out ends, with the doubt of the whole path before it (a thread that waits for another
  // carries the other's doubt and its own), and the things something else waits for: those end before what waits
  // for them starts, so only the ends of chains are counted when every thread's end is put together.
  const ends = new Map<string, End>()
  const covered = new Set<string>()
  /** what each thing's start waited on, directly */
  const waitsOf = new Map<string, string[]>()
  /** whether `a` ends before `b` can start, through any chain of waits */
  const behindOf = (a: string, b: string, seen = new Set<string>()): boolean =>
    (waitsOf.get(b) ?? []).some((id) => id === a || (!seen.has(id) && (seen.add(id), behindOf(a, id, seen))))
  const asOut = (e: End): Out => ({ start: 0, median: Math.max(e.end, MIN), sd: Math.min(Math.max(Math.sqrt(e.variance) / Math.max(e.end, MIN), 0.15), 1.5) })
  /**
   * A path's end for the far end of the range: the log-normal with the path's own mean and variance. Lengths that
   * follow one another add in their means, not their middles: two runs of 40 minutes in the middle (a spread of
   * 1) end at 97 in the middle, not 80, and five at 284, not 200 (public-knowledge.md §5; this match gives 97 and
   * 284, as its simulation of 20,000 draws did). The rows and the finish keep the sum of the middles: each row
   * says its own length, and the head never says a time no row shows; what a chain adds past that is doubt, and
   * the far end carries it. A thing that waits for nothing comes back as it went in.
   */
  const asLate = (e: End): Out => {
    const spread = Math.log(1 + e.v / (e.mean * e.mean))
    return { start: 0, median: Math.max(e.mean / Math.exp(spread / 2), MIN), sd: Math.min(Math.max(Math.sqrt(spread), 0.15), 1.5) }
  }
  /** What a thing adds to the path it ends: after `start` ms that are known, a run of this length; `behind`, the paths it waited for (the latest carries). */
  const endOf = (start: number, len: { median: number; sd: number }, behind: readonly End[] = []): End => {
    const own = moments(len)
    // Only what its start truly waited on carries: a thing that ends well before the start (a slot that opens later
    // set it) moves it by nothing. Of those that set it, the latest in the mean moves the start out past its
    // middle by that much, and its doubt is the path's.
    const set = behind.filter((b) => b.end >= start - MIN)
    const shift = Math.max(0, ...set.map((b) => b.mean - b.end))
    return { end: start + len.median, variance: Math.max(0, ...behind.map((b) => b.variance)) + (len.median * len.sd) ** 2, mean: start + shift + own.mean, v: Math.max(0, ...set.map((b) => b.v)) + own.v }
  }

  // The threads with a time: working, or stopped on a limit that lifts.
  // The latest time any row of the batch shows, from now: the head's, when no end step follows (below).
  let lastRow = 0
  const due = input.mergeMs ? [...input.children].sort((a, b) => (a.eta?.at ?? Infinity) - (b.eta?.at ?? Infinity)) : input.children
  for (const c of due) {
    if (c.done || c.queued) continue
    if (!c.eta) {
      // One outside the batch holds only the thread that waits for it.
      if (!c.outside) held.push(c.id)
      continue
    }
    const own = spreadOf(c.eta, now)
    const s = c.lands === true && !c.far && !c.outside ? land(c.id, 0, own) : own
    outs.set(c.id, { start: 0, median: s.median, sd: s.sd })
    if (c.outside) continue
    ends.set(c.id, endOf(0, s))
    lastRow = Math.max(lastRow, c.eta.at - now + (mergeWait.get(c.id) ?? 0))
  }
  const finishOf = (id: string): number | null => {
    const o = outs.get(id)
    return o ? o.start + o.median : null
  }

  // The threads that have not started. Each needs what it waits for to be done and a slot here, and they are
  // started as the host's scheduler starts them (scheduler.ts): at each slot that opens, the oldest thread that
  // is ready by then, never one whose wait is unmet. A slot is open now (`slots.free`), or opens when a thread
  // that holds one is due: one of this batch on this host with a harness up (`holds`), or another batch's that
  // has a time. A host over its cap pays that down first: so many of the first slots freed open nothing. A slot
  // is taken by one thread, and a thread that starts holds its slot until it is due.
  const local = new Set(input.children.filter((c) => !c.far && !c.outside && c.holds !== false).map((c) => c.id))
  const place = new Map((input.line ?? []).map((id, i) => [id, i]))
  const waiting = input.children.filter((c) => !c.done && c.queued).sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity) || a.createdAt - b.createdAt)
  // While the scheduler admits no one (`closed`) no slot is in sight, however many are free or about to be: when
  // it opens again is not known, and a time counted from a slot it will not give would be no time to trust.
  const closed = !!input.slots?.closed
  // Each slot to open: when, and which thread of this batch frees it (none for another batch's thread).
  const opens: { at: number; id?: string }[] = closed
    ? []
    : [...[...outs].filter(([id]) => local.has(id)).map(([id, o]) => ({ at: o.start + o.median, id })), ...(input.slots?.others ?? []).map((at) => ({ at: Math.max(at - now, base) }))].sort((a, b) => a.at - b.at)
  const room = closed ? 0 : (input.slots?.free ?? 0)
  // What the host is over its cap by: paid by the first slots freed, those of threads placed here among them.
  let debt = Math.max(-room, 0)
  for (let i = 0; i < Math.min(room, waiting.length); i++) opens.unshift({ at: base })
  const childOf = new Map(input.children.map((c) => [c.id, c]))
  /** The stretches a slot stands free before the thread that has it starts. */
  const gaps: { at: number; until: number }[] = []
  let left = waiting
  // A thread of another batch that waits for a slot here stands in the same line: it takes its slot in its
  // turn, and is no row and no part of the finish here. With no start known it is left out; one of this batch is
  // held, and holds the finish open.
  const out = new Set<string>()
  const noStart = (c: OutlookChild): void => {
    out.add(c.id)
    if (!c.outside) held.push(c.id)
  }
  /** When a waiter may start: `base` with nothing to wait for, else when its sibling is due; null when that is not known (a thread the outlook was not given, or one with no time); undefined while its sibling is itself a waiter not yet placed. */
  const readyOf = (c: OutlookChild): number | null | undefined => {
    const after = c.queued!.after
    if (!after) return base
    const sibling = childOf.get(after)
    if (!sibling) return null
    if (sibling.done) return base
    return finishOf(sibling.id) ?? (left.includes(sibling) ? undefined : null)
  }
  // Each pass places one waiter or gives the rest no start: never more passes than there are waiters.
  for (let n = 0; left.length; n++) {
    pass('outlook: threads waiting to start', n, waiting.length)
    const ready: [OutlookChild, number][] = []
    for (const c of left) {
      const at = readyOf(c)
      if (at === null) noStart(c)
      else if (at !== undefined) ready.push([c, at])
    }
    // One whose start the scheduler has reserved holds its slot already: it starts when it is ready, on that slot.
    const reserved = ready.find(([c]) => c.holds === true)
    if (!reserved && debt > 0) {
      opens.splice(0, debt)
      debt = 0
    }
    // No slot in sight, or the rest wait on each other: no start is known for any of them.
    if (!ready.length || (!reserved && !opens.length)) {
      for (const c of left) if (!out.has(c.id)) noStart(c)
      break
    }
    // The first slot to open goes to the oldest thread ready by then; with none ready, to the first that is.
    const first = reserved ? reserved[1] : opens[0].at
    const [c, at] = reserved ?? ready.find(([, r]) => r <= first) ?? ready.reduce((best, x) => (x[1] < best[1] ? x : best))
    // A thread that waits for the slot takes the first one; one ready later takes the latest already open then
    // (most often its sibling's own), and leaves the earlier ones to the others.
    let i = 0
    if (!reserved && at > first) for (let j = 0; j < opens.length; j++) if (opens[j].at <= at) i = j
    const slot: { at: number; id?: string } = reserved ? { at } : opens.splice(i, 1)[0]
    const q = c.queued!
    // The scheduler asks no length of a thread before it starts it: one with none yet (its rows unread) takes
    // its slot all the same, and when it frees it is not known.
    if (!q.whole) {
      noStart(c)
      left = left.filter((x) => !out.has(x.id))
      continue
    }
    const start = least(Math.max(slot.at, at), q.whole.median)
    const whole = c.lands === true && !c.outside ? land(c.id, start, q.whole) : q.whole
    // A slot open before it is ready stands free until it starts: a thread the master will start may run in it.
    if (!reserved && slot.at < start) gaps.push({ at: slot.at, until: start })
    const owner = slot.at > at ? slot.id : undefined
    const sibling = q.after ? childOf.get(q.after) : undefined
    const behind = !!sibling && !sibling.done
    outs.set(c.id, { start, median: whole.median, sd: whole.sd })
    // It holds its slot until it is due.
    const end = start + whole.median
    const j = opens.findIndex((f) => f.at > end)
    opens.splice(j < 0 ? opens.length : j, 0, { at: end, ...(c.outside ? {} : { id: c.id }) })
    out.add(c.id)
    left = left.filter((x) => !out.has(x.id))
    if (c.outside) continue
    // What its start waited on: the thread that freed its slot, and its sibling. Their doubt is carried (the greater), and each is counted once, through this one.
    const after = [...new Set([...(owner ? [owner] : []), ...(behind ? [sibling.id] : [])])]
    ends.set(c.id, endOf(start, whole, after.flatMap((id) => ends.get(id) ?? [])))
    for (const id of after) covered.add(id)
    if (after.length) waitsOf.set(c.id, after)
    const wait: EtaWait = { kind: behind && start === at && !owner ? 'sibling' : 'slot', ms: Math.round(ahead(start)) }
    queued[c.id] = { startAt: startAt(start), eta: etaOf(now, start, whole, 'history', [wait, ...extraWait(c.id)]), wait }
    lastRow = Math.max(lastRow, queued[c.id].eta.at - now)
  }

  // The threads the master will start: each after everything it waits for. A name that matches no thread and no
  // other entry, one whose thread has no time, and a ring of entries waiting on each other have no start: the entry
  // shows with no time, and so does everything behind it.
  // A thread the master will start needs a slot here too, once it is started: after the threads already waiting
  // for one (it is younger than all of them), it takes the latest slot open by the time it is ready, else the
  // next to open, and holds it until it is due. With a slot to wait for it starts when that opens, never at the
  // moment what it waits for is done (a ten-minute plan on a host whose one slot is held until 9:30 ends 9:40,
  // not 9:10). A host that says nothing of its slots puts no such wait on it.
  const slotted = !!input.slots
  for (let i = waiting.length; i < room && i < waiting.length + input.planned.length; i++) opens.unshift({ at: base })
  const takeSlot = (at: number, length?: number, lands = false): { at: number; id?: string; gap?: true } | undefined => {
    if (debt > 0) {
      opens.splice(0, debt)
      debt = 0
    }
    // The earliest it can start, in a slot of its own or in a stretch a slot stands free in: a slot free now
    // beats a stretch that opens at 9:20, and a stretch it fits in beats a slot that opens after it (two older
    // threads of another batch that wait for a thread due 3:30 leave the free slot free until then: ten minutes
    // of work ready at 3:01 runs in it, and does not wait behind them).
    let i = opens.length ? 0 : -1
    for (let j = 0; j < opens.length; j++) if (opens[j].at <= at) i = j
    const own = i >= 0 ? Math.max(at, opens[i].at) : Infinity
    let g = -1
    // The slot must cover the merge wait too. Check without reserving a
    // place until we know which slot the job will actually take.
    const until = (start: number) => {
      const due = start + length!
      return due + (lands ? reserve(due, false) : 0)
    }
    if (length !== undefined) for (let j = 0; j < gaps.length; j++) {
      const start = Math.max(at, gaps[j].at)
      if (until(start) <= gaps[j].until && (g < 0 || start < Math.max(at, gaps[g].at))) g = j
    }
    const inGap = g >= 0 ? Math.max(at, gaps[g].at) : Infinity
    // At the same moment the stretch is taken: it costs no one a slot.
    if (g >= 0 && inGap <= own) {
      const rest = { at: until(inGap), until: gaps[g].until }
      // What is left of the stretch before it is free too.
      const lead = { at: gaps[g].at, until: inGap }
      gaps.splice(g, 1, ...(lead.at < lead.until ? [lead] : []), ...(rest.at < rest.until ? [rest] : []))
      return { at: inGap, gap: true }
    }
    if (i < 0) return undefined
    const slot = opens.splice(i, 1)[0]
    if (slot.at < at) gaps.push({ at: slot.at, until: at })
    return slot
  }
  const coming: Coming[] = []
  const plannedOut = new Map<string, Out>()
  const unknown = new Set<string>()
  const missing: string[] = []
  const lengthless: string[] = []
  /** When a planned thread is ready to start, and what still out it waits for (a planned entry's as `planned:<id>`); a start of null is one not known; null while an entry it waits for is not yet placed. */
  const plannedReady = (p: (typeof input.planned)[number]): { start: number | null; waits: string[]; direct: string[]; before: End[] } | null => {
    let start: number | null = base
    let wait = false
    // What it waits for that is still out, by id (a planned entry's as `planned:<id>`).
    const waits: string[] = []
    for (const name of p.after ?? []) {
      // A name is answered by the threads still listed; a landing looked up for one name answers that name alone.
      // A thread outside the batch is no thread of its plan: it answers to no name here, whatever its title.
      const pool = input.children.filter((c) => !c.outside && (c.only === undefined || c.only === name))
      const child = pool[matchTitle(pool.map((c) => c.title), name)]
      const other = child ? undefined : input.planned.filter((x) => x.id !== p.id)[matchTitle(input.planned.filter((x) => x.id !== p.id).map((x) => x.title), name)]
      if (child) {
        if (child.done) continue
        const o = outs.get(child.id)
        start = o && start !== null ? Math.max(start, o.start + o.median) : null
        if (o) waits.push(child.id)
      } else if (other) {
        const o = plannedOut.get(other.id)
        if (o) start = start !== null ? Math.max(start, o.start + o.median) : null
        if (o) waits.push(`planned:${other.id}`)
        else if (unknown.has(other.id)) start = null
        else wait = true
      } else {
        start = null
        // No thread and no entry could be meant by it, as against a name two could: then which is not known.
        const answers = [...pool.map((c) => c.title), ...input.planned.filter((x) => x.id !== p.id).map((x) => x.title)]
        const unsure = input.unsure?.some((u) => sameWords(u, name)) ?? false
        if (!unsure && !answers.some((title) => sameTitle(title, name)) && !missing.some((m) => sameWords(m, name))) missing.push(name)
      }
    }
    if (wait) return null
    // Each thing it waits for once, and none that another of them already waits for (a thread and the one after it).
    const direct = [...new Set(waits)].filter((id, _i, all) => !all.some((other) => other !== id && behindOf(id, other)))
    const before = direct.flatMap((id) => ends.get(id) ?? [])
    // It is ready when all it waits for is done: with several, later than the latest of their own times, since one of them is likely to run long.
    if (start !== null && before.length > 1) start = Math.max(start, allDone(before.map(asOut), 0.5))
    return { start, waits, direct, before }
  }
  let pending = [...input.planned]
  // Each pass places one planned thread or gives the rest no start.
  for (let n = 0; pending.length; n++) {
    pass('outlook: planned threads', n, input.planned.length)
    // The one ready first is placed first, in the master's order where two are ready together: a slot goes to
    // threads in the order they are ready for it, never the order they were named in (one that waits for a
    // thread due 9:30 does not hold a slot free from 9:00 while one ready now waits behind it). One whose start
    // is not known is settled at once.
    let pick: ({ p: (typeof input.planned)[number] } & NonNullable<ReturnType<typeof plannedReady>>) | undefined
    for (const candidate of pending) {
      const r = plannedReady(candidate)
      if (r && (!pick || (r.start ?? -Infinity) < (pick.start ?? -Infinity))) pick = { p: candidate, ...r }
    }
    // None can be placed: the rest wait on each other.
    if (!pick) {
      for (const p of pending) {
        unknown.add(p.id)
        coming.push({ kind: 'planned', ...(p.from ? { from: p.from } : {}), id: p.id, title: p.title, ...(p.threadType ? { threadType: p.threadType } : {}), ...(p.round ? { round: p.round } : {}), ...(p.after?.length ? { after: p.after } : {}) })
      }
      break
    }
    const { p, waits, direct, before } = pick
    let start = pick.start
    pending = pending.filter((x) => x !== p)
    const entry: Coming = { kind: 'planned', ...(p.from ? { from: p.from } : {}), id: p.id, title: p.title, ...(p.threadType ? { threadType: p.threadType } : {}), ...(p.round ? { round: p.round } : {}), ...(p.after?.length ? { after: p.after } : {}) }
    if (!p.whole) lengthless.push(p.id)
    if (p.whole && start !== null) {
      waitsOf.set(`planned:${p.id}`, direct)
      // Then its slot. With none in sight (every one held by a thread with no time, or the scheduler admitting
      // nothing) it has no start.
      let owner: string | undefined
      let slotWait = false
      // Whether it runs in a stretch another thread's slot stands free: that slot is then no slot it frees.
      let inGap = false
      if (slotted) {
        const slot = takeSlot(start, p.whole.median, p.lands)
        if (!slot) {
          unknown.add(p.id)
          coming.push(entry)
          continue
        }
        inGap = !!slot.gap
        if (slot.at > start) {
          start = slot.at
          owner = slot.id
          slotWait = true
        }
      }
      start = least(start, p.whole.median)
      const whole = p.lands ? land(`planned:${p.id}`, start, p.whole) : p.whole
      const end = start + whole.median
      if (slotted && !inGap) {
        const j = opens.findIndex((f) => f.at > end)
        opens.splice(j < 0 ? opens.length : j, 0, { at: end, id: `planned:${p.id}` })
      }
      if (owner && ends.has(owner)) {
        direct.push(owner)
        covered.add(owner)
      }
      const carried = [...before, ...(owner && ends.has(owner) ? [ends.get(owner)!] : [])]
      plannedOut.set(p.id, { start, median: whole.median, sd: whole.sd })
      ends.set(`planned:${p.id}`, endOf(start, whole, carried))
      for (const id of waits) covered.add(id)
      entry.startAt = startAt(start)
      entry.eta = etaOf(now, start, whole, p.minutes ? 'estimates' : 'history', start > 0 ? [{ kind: slotWait ? 'slot' : 'sibling', ms: Math.round(start) }] : [])
      const extra = extraWait(`planned:${p.id}`)
      if (extra.length) entry.eta.basis.waits = [...(entry.eta.basis.waits ?? []), ...extra]
      lastRow = Math.max(lastRow, entry.eta.at - now)
    } else {
      // One with no length known still takes its slot when it is ready, and when it frees it is not known.
      if (!p.whole && start !== null && slotted) takeSlot(start)
      unknown.add(p.id)
    }
    coming.push(entry)
  }
  coming.sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity))

  // Every thread done: the middle, and the range, of the moment the last one is.
  const last = [...ends].filter(([id]) => !covered.has(id)).map(([, e]) => e)
  const all = last.map(asOut)
  // With no thread out, what follows could start now: counted from where the plan stands.
  let mid = all.length ? allDone(all, 0.5) : base
  const threadsAt = all.length ? minute(now + mid) : undefined
  const runningSteps: string[] = []
  // The range: its ends are the 5th and the 97th point of that moment as the product rule has it. Threads of one
  // batch run long together (one slow day, one tree), so the rule's own 8 in 10 held the truth 69% of the time over
  // the box's past batches, the far side the worse; these two hold it 81% (`FINISH_LOW`, `FINISH_HIGH`).
  let low = all.length ? allDone(all, FINISH_LOW) : base
  let high = all.length ? Math.max(allDone(last.map(asLate), FINISH_HIGH), allDone(all, FINISH_HIGH)) : base
  let samples = all.length
  let measuredOnly = all.length === 0

  // Then the batch's steps, one after another. One that already runs is under way beside whatever is still out.
  // With a thread out that has no time, or a planned one with no start, when the threads are done is not known:
  // a step still to start has no time either, never one drawn from the threads that happen to have one.
  // A failed step stops the ones after it until it is run again: they have no time either.
  const threadsKnown = held.length === 0 && unknown.size === 0
  let stepsKnown = threadsKnown && !input.stuck
  // The end waits for every check that still runs after a landing (batch.ts holds the end steps for them): how
  // long the slowest of them has left, and no time for the end while one of them has no usual length.
  // The checks of one landing run in order: behind the one that runs, each still to start is counted whole. The
  // engine says which those are (`checksLeft`: a check keeps the last landing's outcome until it runs again, so
  // its status cannot); with no engine to ask, the ones listed behind the running one are taken to follow it.
  let checks = 0
  let landing = false
  // Whether a check is still to start with no row to say when it ends (no engine named it): then nothing on the
  // board says when the batch is done, and with no end step behind it there is no finish.
  let unseen = false
  for (const s of input.steps) {
    if (!s.each) continue
    const runs = s.startedAt !== undefined
    if (!runs && (!landing || input.checksLeft)) continue
    landing = true
    if (!runs) unseen = true
    if (!s.usual) stepsKnown = false
    else checks += runs ? Math.max(s.wait ?? 0, 0) + (s.wait === undefined ? leftOf(s.usual.median, s.usual.sd, Math.max(now - s.startedAt!, 0)) : s.usual.median) : s.usual.median
  }
  // The checks of the runs in hand still to start, each a row of its own once the engine names it: the last time
  // each will run, after the ones before it.
  const leftRows = new Map<string, Coming>()
  for (const c of input.checksLeft ?? []) {
    const named = c.id !== undefined && c.name !== undefined
    if (!named) unseen = true
    if (!c.usual) stepsKnown = false
    const start = checks
    if (c.usual) checks += c.usual.median
    if (!named) continue
    const entry: Coming = { kind: 'step', id: `landing:${c.id}`, title: c.name!, ...(c.kind ? { stepKind: c.kind } : {}), landing: {} }
    if (c.usual && stepsKnown) {
      entry.startAt = startAt(start)
      entry.eta = etaOf(now, start, c.usual, 'measured', start > 0 ? [{ kind: 'steps', ms: Math.round(start) }] : [])
    }
    leftRows.delete(entry.id)
    leftRows.set(entry.id, entry)
  }
  // Then one run of the checks after every landing still to come (`lands`), in the order the threads are due: the
  // runs go one at a time, so each starts when its landing is made and the run before it is over. The batch is
  // not done before the last of them. That last run is what the board lists: each check, after the thread whose
  // landing it follows. With a check of no known length there is no time for it, nor for the end.
  const owed = input.landingChecks ?? []
  // Every landing still to come, and when: one whose thread has no time has none either.
  const owing = owed.length
    ? [
        ...input.children.filter((c) => c.lands && !c.done && !c.outside).map((c) => ({ end: ends.get(c.id)?.end, title: c.title, unsure: c.lands === 'unsure' })),
        ...input.planned.filter((p) => p.lands).map((p) => ({ end: ends.get(`planned:${p.id}`)?.end, title: p.title, unsure: false }))
      ]
    : []
  const landings = owing.flatMap((l) => (l.end !== undefined ? [{ end: l.end, title: l.title }] : [])).sort((a, b) => a.end - b.end)
  const runLength = owed.every((c) => c.usual) ? owed.reduce((sum, c) => sum + c.usual!.median, 0) : null
  let chain = checks
  if (owing.length) {
    // With a landing that has no time, when the last run starts is not known: the checks are still listed, with
    // no time (the threads' own lack of one already leaves the batch with no finish), after the one thread that
    // owes them where there is one.
    // Nor is it known with a thread that may or may not owe a run: the batch then has no finish, never one that
    // leaves the run out.
    const unsure = owing.some((l) => l.unsure)
    const sure = landings.length === owing.length && !unsure
    const last = sure ? landings[landings.length - 1].title : owing.length === 1 ? owing[0].title : undefined
    if (runLength === null || unsure) stepsKnown = false
    else for (const l of landings) chain = Math.max(chain, l.end) + runLength
    // The runs in hand are over before this one: their checks to start are no row here (the last run's are).
    leftRows.clear()
    let start = chain - (runLength ?? 0)
    for (const c of owed) {
      const entry: Coming = { kind: 'step', id: `landing:${c.id}`, title: c.name, stepKind: c.kind, landing: last ? { after: last } : {} }
      if (sure && runLength !== null && threadsKnown && c.usual) {
        entry.startAt = startAt(start)
        entry.eta = etaOf(now, start, c.usual, 'measured', [{ kind: 'steps', ms: Math.round(start) }])
        start += c.usual.median
      }
      leftRows.set(entry.id, entry)
    }
  }
  // The rows the batch's threads show, before any check's: when its threads are done.
  const threadRows = lastRow
  for (const entry of leftRows.values()) if (entry.eta) lastRow = Math.max(lastRow, entry.eta.at - now)
  // Listed in the order they run: a check that runs now, the checks still owed, then the end steps.
  const ending: Coming[] = []
  if (chain > 0) {
    const span = chain - checks
    mid = Math.max(mid, chain)
    low = Math.max(low, chain - span * 0.15)
    high = Math.max(high, chain + span * 0.4)
  }
  /** Where the end stood before its last step: what the step that runs beside that one starts from. */
  let from = { mid, low, high }
  for (const s of input.steps) {
    const entry: Coming = { kind: 'step', id: s.id, title: s.name, stepKind: s.kind }
    // One begun that still waits its turn in the gate queue has not run a second of its length.
    const running = s.startedAt !== undefined && s.wait === undefined
    // A check that runs after each landing is no part of the end: one that has begun is timed by its own run
    // alone, whatever else is known (after the runs ahead of it, while it waits its turn on the gate queue), and
    // one that has not has no time of its own and is not listed.
    if (s.each) {
      if (s.startedAt === undefined || !s.usual) continue
      const waits = s.wait !== undefined
      const start = waits ? ahead(s.wait!) : 0
      const left = waits ? s.usual.median : leftOf(s.usual.median, s.usual.sd, Math.max(now - s.startedAt, 0))
      entry.startAt = waits ? startAt(start) : minute(s.startedAt)
      entry.eta = etaOf(now, start, { median: left, sd: s.usual.sd, n: s.usual.n }, 'measured', start > 0 ? [{ kind: 'gate-queue', ms: Math.round(start) }] : [])
      // Its row says this time: one of the rows the head may be read from.
      lastRow = Math.max(lastRow, entry.eta.at - now)
      if (!waits) runningSteps.push(s.id)
      coming.push(entry)
      continue
    }
    // A step that runs is timed by its own run; one still to start needs every thread's end and each step before it.
    if (!s.usual || (!running && !stepsKnown)) {
      stepsKnown = false
      ending.push(entry)
      continue
    }
    const len = running ? leftOf(s.usual.median, s.usual.sd, Math.max(now - s.startedAt!, 0)) : s.usual.median
    const short = len * Math.exp(-Z90 * s.usual.sd * 0.6)
    const long = len * Math.exp(Z90 * s.usual.sd * 0.6)
    if (!s.beside) from = { mid, low, high }
    const start = running ? 0 : least(Math.max(from.mid, s.wait ?? base), len)
    if (running) runningSteps.push(s.id)
    entry.startAt = running ? minute(s.startedAt!) : startAt(start)
    entry.eta = etaOf(now, start, { median: len, sd: s.usual.sd, n: s.usual.n }, 'measured', !running && start > 0 ? [s.wait !== undefined && s.wait >= mid ? { kind: 'gate-queue', ms: Math.round(s.wait) } : { kind: 'steps', ms: Math.round(start) }] : [])
    ending.push(entry)
    lastRow = Math.max(lastRow, entry.eta.at - now)
    if (running) {
      mid = Math.max(mid, len)
      low = Math.max(low, short)
      high = Math.max(high, long)
    } else {
      // Beside the step before it, the end is the later of the two.
      mid = Math.max(s.beside ? mid : 0, start + len)
      low = Math.max(s.beside ? low : 0, Math.max(from.low, s.wait ?? base) + short)
      high = Math.max(s.beside ? high : 0, Math.max(from.high, s.wait ?? base) + long)
    }
    samples += Math.round(s.usual.n)
  }
  coming.push(...leftRows.values(), ...ending)
  const endSteps = input.steps.filter((s) => !s.each)
  if (!endSteps.length) measuredOnly = false

  // Nothing is left but a check that runs after the last landing: its row is the batch's last, and the head's.
  const nothingOut = all.length === 0 && endSteps.length === 0 && lastRow <= 0
  // With no end step to follow, the batch is done when its last row is, and the head says that row's own time: a
  // finish later than every time under it (one of several is likely to run long) would be a time no row shows.
  // The far end of the range keeps that doubt. The checks owed after a landing are rows (above), the last of
  // them the batch's last; one no engine named has no row, and while the end waits for it there is no finish.
  const rowsEnd = endSteps.length === 0 && lastRow > 0
  const blind = held.length > 0 || unknown.size > 0 || !stepsKnown || nothingOut || !!input.stuck || (endSteps.length === 0 && unseen)
  // With an end step it is the same: the head is the latest time under it, the last end step's own row when one
  // is still to start (it starts after every thread, allowing that one of several runs long), and with only an end
  // step that already runs, whichever row is latest.
  const at = lastRow > 0 ? lastRow : mid
  const finish: Eta | undefined = blind
    ? undefined
    : {
        // A row's own time as its row says it; with no row, never sooner than the minute after this one.
        at: lastRow > 0 && minute(now + lastRow) > now ? minute(now + lastRow) : Math.max(minute(now + at), minute(now) + MIN),
        low: minute(now + Math.min(low, at)),
        high: minute(now + Math.max(high, at)),
        asOf: now,
        basis: { from: measuredOnly ? 'measured' : 'history', samples }
      }
  return { ...(mergeWait.size ? { mergeWait } : {}), ...(finish ? { finish } : {}), coming, queued, held, missing, lengthless, ...(threadsAt !== undefined ? { threadsAt: rowsEnd ? minute(now + threadRows) : threadsAt } : {}), running: runningSteps }
}
