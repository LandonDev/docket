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
}

export interface OutlookInput {
  now: number
  children: readonly OutlookChild[]
  planned: readonly (PlannedThread & { whole: Length | null })[]
  /** the batch's steps still to run or running, in order */
  steps: readonly OutlookStep[]
  /** a step of the batch failed, which stops the rest until it is run again: no finish */
  stuck?: boolean
  /** the host's slots: how many are free now, and when each thread working here outside this batch is due. Absent: none free, and only this batch's threads free one */
  slots?: { free: number; others: readonly number[] }
}

export interface Outlook extends BatchEta {
  /** the time of each thread that has not started: its row's (the digest's) */
  queued: Record<string, { startAt: number; eta: Eta; wait: EtaWait }>
  /** the threads still out that have no time: they hold the finish open */
  held: string[]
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
  const outs = new Map<string, Out>()
  const held: string[] = []
  const queued: Outlook['queued'] = {}

  // The threads with a time: working, or stopped on a limit that lifts.
  for (const c of input.children) {
    if (c.done || c.queued) continue
    if (!c.eta) {
      held.push(c.id)
      continue
    }
    const s = spreadOf(c.eta, now)
    outs.set(c.id, { start: 0, median: s.median, sd: s.sd })
  }
  const finishOf = (id: string): number | null => {
    const o = outs.get(id)
    return o ? o.start + o.median : null
  }

  // The threads that have not started, oldest first. Each needs what it waits for to be done and a slot here: one
  // free now, else one a thread working on this host frees. A slot is taken by one thread, and a thread that
  // starts holds its slot until it is due.
  const local = new Set(input.children.filter((c) => !c.far).map((c) => c.id))
  const frees = [...[...outs].filter(([id]) => local.has(id)).map(([, o]) => o.start + o.median), ...(input.slots?.others ?? []).map((at) => Math.max(at - now, 0))].sort((a, b) => a - b)
  let free = input.slots?.free ?? 0
  /** The slot a thread ready at `ready` takes: one free now; else the latest one freed by then (its sibling's own), else the first freed after. Null with none in sight. */
  const take = (ready: number): number | null => {
    if (free > 0) {
      free--
      return ready
    }
    if (!frees.length) return null
    let i = 0
    for (let j = 0; j < frees.length; j++) if (frees[j] <= ready) i = j
    return Math.max(ready, frees.splice(i, 1)[0])
  }
  const holds = (at: number): void => {
    const i = frees.findIndex((f) => f > at)
    frees.splice(i < 0 ? frees.length : i, 0, at)
  }
  const waiting = input.children.filter((c) => !c.done && c.queued).sort((a, b) => a.createdAt - b.createdAt)
  // A waiter may wait on a waiter: go round until no more resolve.
  let left = waiting
  for (let pass = 0; pass < waiting.length + 1 && left.length; pass++) {
    const next: OutlookChild[] = []
    for (const c of left) {
      const q = c.queued!
      const sibling = q.after ? input.children.find((x) => x.id === q.after) : null
      const behind = !!sibling && !sibling.done
      const ready = behind ? finishOf(sibling.id) : 0
      if (ready === null && behind && left.includes(sibling)) {
        next.push(c)
        continue
      }
      const start = ready === null ? null : take(ready)
      if (start === null || !q.whole) {
        held.push(c.id)
        continue
      }
      outs.set(c.id, { start, median: q.whole.median, sd: q.whole.sd })
      holds(start + q.whole.median)
      const wait: EtaWait = { kind: behind && start === ready ? 'sibling' : 'slot', ms: Math.round(start) }
      queued[c.id] = { startAt: minute(now + start), eta: etaOf(now, start, q.whole, 'history', [wait]), wait }
    }
    if (next.length === left.length) {
      for (const c of next) held.push(c.id)
      break
    }
    left = next
  }

  // The threads the master will start: each after everything it waits for. A name that matches no thread and no
  // other entry, one whose thread has no time, and a ring of entries waiting on each other have no start: the entry
  // shows with no time, and so does everything behind it.
  const coming: Coming[] = []
  const plannedOut = new Map<string, Out>()
  const unknown = new Set<string>()
  let pending = [...input.planned]
  while (pending.length) {
    const next: typeof pending = []
    for (const p of pending) {
      let start: number | null = 0
      let wait = false
      for (const name of p.after ?? []) {
        const child = input.children[matchTitle(input.children.map((c) => c.title), name)]
        const other = child ? undefined : input.planned.filter((x) => x.id !== p.id)[matchTitle(input.planned.filter((x) => x.id !== p.id).map((x) => x.title), name)]
        if (child) {
          if (child.done) continue
          const o = outs.get(child.id)
          start = o && start !== null ? Math.max(start, o.start + o.median) : null
        } else if (other) {
          const o = plannedOut.get(other.id)
          if (o) start = start !== null ? Math.max(start, o.start + o.median) : null
          else if (unknown.has(other.id)) start = null
          else wait = true
        } else start = null
      }
      if (wait) {
        next.push(p)
        continue
      }
      const entry: Coming = { kind: 'planned', id: p.id, title: p.title, ...(p.threadType ? { threadType: p.threadType } : {}), ...(p.after?.length ? { after: p.after } : {}) }
      if (p.whole && start !== null) {
        plannedOut.set(p.id, { start, median: p.whole.median, sd: p.whole.sd })
        entry.startAt = minute(now + start)
        entry.eta = etaOf(now, start, p.whole, p.minutes ? 'estimates' : 'history', start > 0 ? [{ kind: 'sibling', ms: Math.round(start) }] : [])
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
  const all = [...outs.values(), ...plannedOut.values()]
  let mid = allDone(all, 0.5)
  let low = allDone(all, 0.1)
  let high = allDone(all, 0.9)
  let samples = all.length
  let measuredOnly = all.length === 0

  // Then the batch's steps, one after another. One that already runs is under way beside whatever is still out.
  let stepsKnown = true
  for (const s of input.steps) {
    const entry: Coming = { kind: 'step', id: s.id, title: s.name, stepKind: s.kind }
    if (!s.usual || !stepsKnown) {
      stepsKnown = false
      coming.push(entry)
      continue
    }
    // One begun that still waits its turn in the gate queue has not run a second of its length.
    const running = s.startedAt !== undefined && s.wait === undefined
    const len = running ? leftOf(s.usual.median, s.usual.sd, Math.max(now - s.startedAt!, 0)) : s.usual.median
    const short = len * Math.exp(-Z90 * s.usual.sd * 0.6)
    const long = len * Math.exp(Z90 * s.usual.sd * 0.6)
    const start = running ? 0 : Math.max(mid, s.wait ?? 0)
    entry.startAt = minute(running ? s.startedAt! : now + start)
    entry.eta = etaOf(now, start, { median: len, sd: s.usual.sd, n: s.usual.n }, 'measured', !running && start > 0 ? [s.wait !== undefined && s.wait >= mid ? { kind: 'gate-queue', ms: Math.round(s.wait) } : { kind: 'steps', ms: Math.round(start) }] : [])
    coming.push(entry)
    if (running) {
      mid = Math.max(mid, len)
      low = Math.max(low, short)
      high = Math.max(high, long)
    } else {
      mid = start + len
      low = Math.max(low, s.wait ?? 0) + short
      high = Math.max(high, s.wait ?? 0) + long
    }
    samples += Math.round(s.usual.n)
  }
  if (!input.steps.length) measuredOnly = false

  const nothingOut = all.length === 0 && input.steps.length === 0
  const blind = held.length > 0 || unknown.size > 0 || !stepsKnown || nothingOut || !!input.stuck
  const finish: Eta | undefined = blind
    ? undefined
    : {
        at: Math.max(minute(now + mid), minute(now) + MIN),
        low: minute(now + Math.min(low, mid)),
        high: minute(now + Math.max(high, mid)),
        asOf: now,
        basis: { from: measuredOnly ? 'measured' : 'history', samples }
      }
  return { ...(finish ? { finish } : {}), coming, queued, held }
}
