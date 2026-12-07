import type { BatchEta, Coming, Eta, EtaWait, PlannedThread } from '@shared/contract-eta'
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
  eta?: (Pick<Eta, 'at' | 'low' | 'high'> & { basis?: Pick<Eta['basis'], 'noLimit'> }) | null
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
}

export interface OutlookInput {
  now: number
  children: readonly OutlookChild[]
  planned: readonly (PlannedThread & { whole: Length | null })[]
  /** the batch's steps still to run or running, in order */
  steps: readonly OutlookStep[]
  /** a step of the batch failed, which stops the rest until it is run again: no finish */
  stuck?: boolean
  /**
   * The host's slots: its cap less what is held now (`free`; below zero on a host over its cap, which then pays that
   * down before a slot opens), and when each thread that holds one outside this batch is due. Absent: none free,
   * and only this batch's threads free one.
   */
  slots?: { free: number; others: readonly number[] }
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
  checksLeft?: readonly { usual: Length | null }[]
}

export interface Outlook extends BatchEta {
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

const etaOf = (now: number, start: number, len: Length, from: Eta['basis']['from'], waits: EtaWait[]): Eta => ({
  at: Math.max(minute(now + start + len.median), minute(now) + MIN),
  low: minute(now + start + len.median * Math.exp(-Z90 * len.sd)),
  high: minute(now + start + len.median * Math.exp(Z90 * len.sd)),
  asOf: now,
  basis: { from, samples: Math.round(len.n), ...(waits.length ? { waits } : {}) }
})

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
  const held: string[] = []
  const queued: Outlook['queued'] = {}

  // When each thing still out ends, with the doubt of the whole path before it (a thread that waits for another
  // carries the other's doubt and its own), and the things something else waits for: those end before what waits
  // for them starts, so only the ends of chains are counted when every thread's end is put together.
  const ends = new Map<string, { end: number; variance: number }>()
  const covered = new Set<string>()
  /** what each thing's start waited on, directly */
  const waitsOf = new Map<string, string[]>()
  /** whether `a` ends before `b` can start, through any chain of waits */
  const behindOf = (a: string, b: string, seen = new Set<string>()): boolean =>
    (waitsOf.get(b) ?? []).some((id) => id === a || (!seen.has(id) && (seen.add(id), behindOf(a, id, seen))))
  const asOut = (e: { end: number; variance: number }): Out => ({ start: 0, median: Math.max(e.end, MIN), sd: Math.min(Math.max(Math.sqrt(e.variance) / Math.max(e.end, MIN), 0.15), 1.5) })

  // The threads with a time: working, or stopped on a limit that lifts.
  // The latest time any row of the batch shows, from now: the head's, when no end step follows (below).
  let lastRow = 0
  for (const c of input.children) {
    if (c.done || c.queued) continue
    if (!c.eta) {
      // One outside the batch holds only the thread that waits for it.
      if (!c.outside) held.push(c.id)
      continue
    }
    const s = spreadOf(c.eta, now)
    outs.set(c.id, { start: 0, median: s.median, sd: s.sd })
    if (c.outside) continue
    ends.set(c.id, { end: s.median, variance: (s.median * s.sd) ** 2 })
    lastRow = Math.max(lastRow, c.eta.at - now)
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
  const waiting = input.children.filter((c) => !c.done && c.queued).sort((a, b) => a.createdAt - b.createdAt)
  // Each slot to open: when, and which thread of this batch frees it (none for another batch's thread).
  const opens: { at: number; id?: string }[] = [
    ...[...outs].filter(([id]) => local.has(id)).map(([id, o]) => ({ at: o.start + o.median, id })),
    ...(input.slots?.others ?? []).map((at) => ({ at: Math.max(at - now, base) }))
  ].sort((a, b) => a.at - b.at)
  const room = input.slots?.free ?? 0
  // What the host is over its cap by: paid by the first slots freed, those of threads placed here among them.
  let debt = Math.max(-room, 0)
  for (let i = 0; i < Math.min(room, waiting.length); i++) opens.unshift({ at: base })
  const childOf = new Map(input.children.map((c) => [c.id, c]))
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
  while (left.length) {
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
    const whole = q.whole
    const start = least(Math.max(slot.at, at), whole.median)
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
    ends.set(c.id, { end, variance: Math.max(0, ...after.map((id) => ends.get(id)?.variance ?? 0)) + (whole.median * whole.sd) ** 2 })
    for (const id of after) covered.add(id)
    if (after.length) waitsOf.set(c.id, after)
    const wait: EtaWait = { kind: behind && start === at && !owner ? 'sibling' : 'slot', ms: Math.round(ahead(start)) }
    queued[c.id] = { startAt: startAt(start), eta: etaOf(now, start, whole, 'history', [wait]), wait }
    lastRow = Math.max(lastRow, queued[c.id].eta.at - now)
  }

  // The threads the master will start: each after everything it waits for. A name that matches no thread and no
  // other entry, one whose thread has no time, and a ring of entries waiting on each other have no start: the entry
  // shows with no time, and so does everything behind it.
  const coming: Coming[] = []
  const plannedOut = new Map<string, Out>()
  const unknown = new Set<string>()
  const missing: string[] = []
  const lengthless: string[] = []
  let pending = [...input.planned]
  while (pending.length) {
    const next: typeof pending = []
    for (const p of pending) {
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
      if (wait) {
        next.push(p)
        continue
      }
      const entry: Coming = { kind: 'planned', id: p.id, title: p.title, ...(p.threadType ? { threadType: p.threadType } : {}), ...(p.after?.length ? { after: p.after } : {}) }
      if (!p.whole) lengthless.push(p.id)
      if (p.whole && start !== null) {
        // Each thing it waits for once, and none that another of them already waits for (a thread and the one after it).
        const direct = [...new Set(waits)].filter((id, _i, all) => !all.some((other) => other !== id && behindOf(id, other)))
        waitsOf.set(`planned:${p.id}`, direct)
        const before = direct.flatMap((id) => ends.get(id) ?? [])
        // It starts when all it waits for is done: with several, later than the latest of their own times, since one of them is likely to run long.
        if (before.length > 1) start = Math.max(start, allDone(before.map(asOut), 0.5))
        start = least(start, p.whole.median)
        plannedOut.set(p.id, { start, median: p.whole.median, sd: p.whole.sd })
        ends.set(`planned:${p.id}`, { end: start + p.whole.median, variance: Math.max(0, ...before.map((e) => e.variance)) + (p.whole.median * p.whole.sd) ** 2 })
        for (const id of waits) covered.add(id)
        entry.startAt = startAt(start)
        entry.eta = etaOf(now, start, p.whole, p.minutes ? 'estimates' : 'history', start > 0 ? [{ kind: 'sibling', ms: Math.round(start) }] : [])
        lastRow = Math.max(lastRow, entry.eta.at - now)
      } else unknown.add(p.id)
      coming.push(entry)
    }
    // No entry resolved this round: the rest wait on each other.
    if (next.length === pending.length) {
      for (const p of next) {
        unknown.add(p.id)
        coming.push({ kind: 'planned', id: p.id, title: p.title, ...(p.threadType ? { threadType: p.threadType } : {}), ...(p.after?.length ? { after: p.after } : {}) })
      }
      break
    }
    pending = next
  }
  coming.sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity))

  // Every thread done: the middle, and the range, of the moment the last one is.
  const all = [...ends].filter(([id]) => !covered.has(id)).map(([, e]) => asOut(e))
  // With no thread out, what follows could start now: counted from where the plan stands.
  let mid = all.length ? allDone(all, 0.5) : base
  const threadsAt = all.length ? minute(now + mid) : undefined
  const runningSteps: string[] = []
  let low = all.length ? allDone(all, 0.1) : base
  let high = all.length ? allDone(all, 0.9) : base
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
  // Whether a check is still to start: it has no row until it runs, so nothing on the board says when it ends.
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
  for (const c of input.checksLeft ?? []) {
    unseen = true
    if (!c.usual) stepsKnown = false
    else checks += c.usual.median
  }
  if (checks > 0) {
    mid = Math.max(mid, checks)
    low = Math.max(low, checks)
    high = Math.max(high, checks)
  }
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
      coming.push(entry)
      continue
    }
    const len = running ? leftOf(s.usual.median, s.usual.sd, Math.max(now - s.startedAt!, 0)) : s.usual.median
    const short = len * Math.exp(-Z90 * s.usual.sd * 0.6)
    const long = len * Math.exp(Z90 * s.usual.sd * 0.6)
    const start = running ? 0 : least(Math.max(mid, s.wait ?? base), len)
    if (running) runningSteps.push(s.id)
    entry.startAt = running ? minute(s.startedAt!) : startAt(start)
    entry.eta = etaOf(now, start, { median: len, sd: s.usual.sd, n: s.usual.n }, 'measured', !running && start > 0 ? [s.wait !== undefined && s.wait >= mid ? { kind: 'gate-queue', ms: Math.round(s.wait) } : { kind: 'steps', ms: Math.round(start) }] : [])
    coming.push(entry)
    if (running) {
      mid = Math.max(mid, len)
      low = Math.max(low, short)
      high = Math.max(high, long)
    } else {
      mid = start + len
      low = Math.max(low, s.wait ?? base) + short
      high = Math.max(high, s.wait ?? base) + long
    }
    samples += Math.round(s.usual.n)
  }
  const endSteps = input.steps.filter((s) => !s.each)
  if (!endSteps.length) measuredOnly = false

  // Nothing is left but a check that runs after the last landing: its row is the batch's last, and the head's.
  const nothingOut = all.length === 0 && endSteps.length === 0 && lastRow <= 0
  // With no end step to follow, the batch is done when its last row is, and the head says that row's own time: a
  // finish later than every time under it (one of several is likely to run long) would be a time no row shows.
  // The far end of the range keeps that doubt. A check that runs after a landing has a row, and counts as one;
  // one still to start has none, so while the end waits for it there is no finish: its end is a time no row
  // shows, and the last row's own would be a finish before the batch's work is done.
  const rowsEnd = endSteps.length === 0 && lastRow > 0
  const blind = held.length > 0 || unknown.size > 0 || !stepsKnown || nothingOut || !!input.stuck || (endSteps.length === 0 && unseen)
  const at = rowsEnd ? lastRow : mid
  const finish: Eta | undefined = blind
    ? undefined
    : {
        at: Math.max(minute(now + at), minute(now) + MIN),
        low: minute(now + Math.min(low, at)),
        high: minute(now + Math.max(high, at)),
        asOf: now,
        basis: { from: measuredOnly ? 'measured' : 'history', samples }
      }
  return { ...(finish ? { finish } : {}), coming, queued, held, missing, lengthless, ...(threadsAt !== undefined ? { threadsAt: rowsEnd ? minute(now + lastRow) : threadsAt } : {}), running: runningSteps }
}
