import { percentOf } from '@shared/etaPercent'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BatchStep } from '@shared/contract-batch'
import type { BatchEta, Eta, ThreadEta } from '@shared/contract-eta'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { dueAt } from '@shared/etaWords'
import { Etas } from './host'

/**
 * The estimator under random use (docs/agents/etas.md "The generator").
 * Each seed builds a batch and plays some hundred events on it: threads in
 * every state, other batches' threads, other hosts up and down, the merge
 * queue, the cap, the batch's steps and the checks after a landing, plans
 * started and not, the clock moving by seconds and by hours. After each
 * event every time the host gives is set against the plain rules a reader
 * holds a board to:
 *
 *   - nothing is in the past;
 *   - no finish stands before the work it rests on (a row before the thread
 *     it waits for, a step before the threads and the steps ahead of it);
 *   - the head is the latest thing under it;
 *   - no more threads start now than the host has slots free for, none
 *     holds a slot the cap does not have at any later moment, and the first
 *     ready thread in line does not wait with a slot free;
 *   - a list read in order is in order (a thread's tasks, the steps);
 *   - a slip's number is the time shown less a time shown before, while
 *     that time was still to come;
 *   - a thread with no work under way has no time;
 *   - the same question asked twice in one instant has one answer, and what
 *     the board was last told is what a read gives.
 *
 * A wrong time the council finds by hand is a seed this finds first: when a
 * rule fails the message names the seed and the event, and that seed is a
 * test to keep.
 */

const MIN = 60_000
/** Monday 2026-12-07, 9:00 PM Central: the runs cross midnight. */
const T0 = Date.UTC(2026, 11, 8, 3, 0)

function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TITLES = ['Conflict screen', 'Offline banner', 'Search index', 'Sync status bar', 'iPad layout', 'Two-device edits', 'Retry sends', 'Attachments']
const PLANS = ['Release notes', 'Phone half', 'Write it up']
const TASKS = ['Read the brief', 'Build it', 'Prove it', 'Land it']
type Step = BatchStep & { each?: boolean }

interface Thread {
  id: string
  tasks: number
  at: number
}

function world(seed: number) {
  const rand = rng(seed)
  const chance = (p: number): boolean => rand() < p
  const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1))
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]
  const clock = { now: T0 }
  const metas = new Map<string, SessionMeta>()
  const stored = new Map<string, EventRow[]>()
  const seqs = new Map<string, number>()
  const rowListeners: ((row: EventRow) => void)[] = []
  const metaListeners: ((meta: SessionMeta) => void)[] = []
  const threads = new Map<string, Thread>()
  const gate = new Map<string, number>()
  const live = new Set<string>()
  /** When each thread last landed, as the batch engine keeps it. */
  const landed = new Map<string, number>()
  const slots = { cap: int(1, 4), closed: false }
  let steps: Step[] = []
  const queue = new Map<string, { running: number } | { ahead: number }>()
  let left: string[] = []
  const far: { id: string; title: string; status: string; down?: boolean; landed?: number }[] = []
  const farSaid: Record<string, ThreadEta> = {}
  /** What this host last heard of them: a time another host changes reaches this one at its next read. */
  const farHeard: Record<string, ThreadEta> = {}
  const landsEach = chance(0.7)
  let calls = 0

  const etas = new Etas({
    db: new DatabaseSync(':memory:'),
    meta: (id) => metas.get(id) ?? null,
    children: (masterId) => [...metas.values()].filter((m) => m.masterId === masterId && !m.parentId),
    readRows: async (id) => stored.get(id) ?? [],
    onEvent: (l) => {
      rowListeners.push(l)
      return () => undefined
    },
    onMeta: (l) => {
      metaListeners.push(l)
      return () => undefined
    },
    gateAhead: (id) => gate.get(id) ?? null,
    afterMet: (meta) => !meta.after || !metas.get(meta.after) || !!metas.get(meta.after)!.archived || metas.get(meta.after)!.status === 'done',
    steps: (masterId) => (masterId === 'm' ? steps : []),
    eachLanding: (masterId) => (masterId === 'm' ? steps.filter((s) => s.each).map((s) => s.id) : []),
    landingLeft: (masterId) => (masterId === 'm' ? left : []),
    stepQueue: (masterId, stepId) => (masterId === 'm' ? (queue.get(stepId) ?? null) : null),
    lands: (masterId, t) => (masterId === 'm' && landsEach && (t.threadType ?? 'implementation') === 'implementation' ? (landed.get(t.id) ?? 0) : null),
    openMasters: () => ['m'],
    batchOpen: (id) => id === 'm',
    slots: () => ({ cap: slots.cap, running: live.size, live }),
    line: () => ({ queued: [...metas.values()].filter((m) => m.status === 'queued' && !m.archived).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)), closed: slots.closed }),
    farKnown: () => far,
    farTimes: async () => {
      for (const id of Object.keys(farHeard)) delete farHeard[id]
      for (const f of far) if (!f.down && farSaid[f.id]) farHeard[f.id] = farSaid[f.id]
      return { times: { ...farHeard }, answered: far.some((f) => !f.down) ? ['mac'] : [] }
    },
    fact: () => undefined,
    whisper: () => undefined,
    zone: () => 'America/Chicago',
    now: () => clock.now
  })
  etas.attach()

  const meta = (id: string, over: Partial<SessionMeta>): SessionMeta => {
    const m = { id, parentId: null, title: id, status: 'running', threadType: 'implementation', model: 'claude-opus-5-5', provider: 'claude', archived: false, createdAt: clock.now + calls++, ...over } as unknown as SessionMeta
    metas.set(id, m)
    return m
  }
  const set = (id: string, over: Partial<SessionMeta>): void => {
    const m = { ...metas.get(id)!, ...over } as SessionMeta
    metas.set(id, m)
    for (const l of metaListeners) l(m)
  }
  const row = (sessionId: string, event: Record<string, unknown>): void => {
    const seq = (seqs.get(sessionId) ?? 0) + 1
    seqs.set(sessionId, seq)
    const r = { sessionId, seq, ts: clock.now, event: event as AgentEvent }
    stored.set(sessionId, [...(stored.get(sessionId) ?? []), r])
    for (const l of rowListeners) l(r)
  }
  const status = (id: string, to: SessionMeta['status'], over: Partial<SessionMeta> = {}): void => {
    row(id, { type: 'status', status: to })
    if (to === 'running') live.add(id)
    else if (to !== 'waiting') live.delete(id)
    set(id, { status: to, ...over })
  }
  const work = (id: string): void => {
    row(id, { type: 'user-text', text: 'x'.repeat(int(200, 4_000)) })
    status(id, 'running', { failure: undefined } as unknown as Partial<SessionMeta>)
    const t = threads.get(id)!
    if (t.tasks === 0 && chance(0.8)) {
      t.tasks = int(1, 4)
      for (let i = 0; i < t.tasks; i++) {
        row(id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskCreate', input: { subject: chance(0.7) ? `${TASKS[i]} (${int(2, 240)}m)` : TASKS[i] } })
        row(id, { type: 'tool-result', callId: `c${calls - 1}`, output: `Task #${i + 1} created` })
      }
      row(id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } })
    }
  }
  const master = (): SessionMeta => metas.get('m')!
  meta('m', { isMaster: true, threadType: 'chat', status: 'watching', title: 'Batch' } as Partial<SessionMeta>)

  const mine = (): SessionMeta[] => [...metas.values()].filter((m) => m.masterId === 'm' && !m.archived)
  const others = (): SessionMeta[] => [...metas.values()].filter((m) => !m.masterId && !m.isMaster && !m.archived)
  const inState = (list: SessionMeta[], ...states: string[]): SessionMeta[] => list.filter((m) => states.includes(m.status))

  /** One event, at random; its name for a failure's message. */
  const events: [number, string, () => void][] = [
    [14, 'the clock moves', () => void (clock.now += pick([1_000, 20_000, 30_000, MIN, 3 * MIN, 7 * MIN, 20 * MIN, 130 * MIN]))],
    [8, 'tick', () => etas.tick()],
    [
      6,
      'a thread joins the batch',
      () => {
        const free = TITLES.filter((title) => ![...metas.values()].some((m) => m.title === title))
        if (!free.length) return
        const id = `t${threads.size}`
        threads.set(id, { id, tasks: 0, at: 0 })
        const waits = chance(0.4) ? pick([...mine(), ...others()].filter((m) => m.status !== 'done') ?? []) : undefined
        if (chance(0.5)) {
          meta(id, { masterId: 'm', title: pick(free), status: 'queued', ...(waits ? { after: waits.id } : {}), threadType: chance(0.85) ? 'implementation' : 'chat' } as Partial<SessionMeta>)
          set(id, {})
        } else {
          meta(id, { masterId: 'm', title: pick(free), threadType: chance(0.85) ? 'implementation' : 'chat' } as Partial<SessionMeta>)
          work(id)
        }
      }
    ],
    [
      3,
      'a thread of another batch appears',
      () => {
        const id = `o${threads.size}`
        threads.set(id, { id, tasks: 0, at: 0 })
        const waits = chance(0.4) ? pick(others().filter((m) => m.status !== 'done')) : undefined
        if (chance(0.5)) {
          meta(id, { title: `Outside ${id}`, status: 'queued', ...(waits ? { after: waits.id } : {}) } as Partial<SessionMeta>)
          set(id, {})
        } else {
          meta(id, { title: `Outside ${id}` })
          work(id)
        }
      }
    ],
    [
      6,
      'a waiting thread starts',
      () => {
        const q = inState([...mine(), ...others()], 'queued')
        if (q.length) work(pick(q).id)
      }
    ],
    [
      6,
      'a thread says or changes its minutes',
      () => {
        const t = pick(inState([...mine(), ...others()], 'running').filter((m) => (threads.get(m.id)?.tasks ?? 0) > 0))
        if (!t) return
        const th = threads.get(t.id)!
        for (let i = th.at; i < th.tasks; i++) row(t.id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskUpdate', input: { taskId: String(i + 1), subject: `${TASKS[i]} (${int(1, 400)}m)` } })
      }
    ],
    [
      6,
      'a thread finishes a task',
      () => {
        const t = pick(inState([...mine(), ...others()], 'running').filter((m) => (threads.get(m.id)?.tasks ?? 0) > 0))
        if (!t) return
        const th = threads.get(t.id)!
        if (th.at >= th.tasks) return
        row(t.id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskUpdate', input: { taskId: String(th.at + 1), status: 'completed' } })
        th.at++
        if (th.at < th.tasks) row(t.id, { type: 'tool-call', callId: `c${calls++}`, name: 'TaskUpdate', input: { taskId: String(th.at + 1), status: 'in_progress' } })
      }
    ],
    [
      4,
      'a thread asks him, or is answered',
      () => {
        const t = pick(inState([...mine(), ...others()], 'running', 'waiting'))
        if (t) status(t.id, t.status === 'running' ? 'waiting' : 'running')
      }
    ],
    [
      5,
      'a thread is done',
      () => {
        const t = pick(inState([...mine(), ...others()], 'running'))
        if (!t) return
        if (t.masterId === 'm' && landsEach && t.threadType === 'implementation' && chance(0.8)) {
          landed.set(t.id, clock.now)
          const checks = steps.filter((s) => s.each).map((s) => s.id)
          left = [...left, ...checks]
          etas.waitsChanged('m')
        }
        gate.delete(t.id)
        status(t.id, 'done')
      }
    ],
    [
      3,
      'a thread stops, fails or meets a limit',
      () => {
        const t = pick(inState([...mine(), ...others()], 'running'))
        if (!t) return
        gate.delete(t.id)
        const how = pick(['stopped', 'error', 'limit', 'paused'] as const)
        if (how === 'limit') status(t.id, 'idle', { failure: { kind: 'rate_limited', summary: 'out', limit: { resetsAt: clock.now + int(-5, 200) * MIN }, resume: { made: 0, state: 'owed' } } } as unknown as Partial<SessionMeta>)
        else if (how === 'error') status(t.id, 'error', { failure: { kind: 'crash', summary: 'died' } } as unknown as Partial<SessionMeta>)
        else status(t.id, how)
      }
    ],
    [
      2,
      'a limit will not be retried, or a stopped thread is taken up',
      () => {
        const t = pick(inState([...mine(), ...others()], 'idle', 'stopped', 'error', 'paused'))
        if (!t) return
        if (t.failure?.kind === 'rate_limited' && chance(0.5)) set(t.id, { failure: { ...t.failure, resume: { made: 3, state: 'spent' } } } as unknown as Partial<SessionMeta>)
        else work(t.id)
      }
    ],
    [2, 'a thread is archived', () => void ((t) => t && (live.delete(t.id), gate.delete(t.id), set(t.id, { archived: true })))(pick([...mine(), ...others()]))],
    [
      5,
      'the merge queue moves',
      () => {
        const t = pick(inState(mine(), 'running'))
        if (t) chance(0.3) ? gate.delete(t.id) : gate.set(t.id, int(0, 4))
        if (chance(0.5)) etas.gateRan(int(2, 16) * MIN)
        etas.waitsChanged()
      }
    ],
    [
      5,
      'the rules are set',
      () => {
        const make = (id: string, kind: string, each = false): Step => ({ id, name: id, kind: kind as BatchStep['kind'], status: 'pending', detail: '', at: null, log: [], ...(each ? { each: true } : {}) })
        steps = [...(chance(0.5) ? [make('smoke', 'shell', true)] : []), ...(chance(0.3) ? [make('proof', 'proof', true)] : []), ...(chance(0.6) ? [make('gate', 'gate')] : []), ...(chance(0.4) ? [make('release', 'release')] : [])]
        queue.clear()
        left = []
        etas.waitsChanged('m')
      }
    ],
    [
      6,
      'a step begins, waits its turn, or ends',
      () => {
        const s = pick(steps)
        if (!s) return
        if (s.status === 'running') {
          queue.delete(s.id)
          Object.assign(s, { status: chance(0.8) ? 'passed' : 'failed', endedAt: clock.now })
        } else {
          Object.assign(s, { status: 'running', startedAt: clock.now })
          if (chance(0.6)) queue.set(s.id, chance(0.5) ? { running: 0 } : { ahead: int(1, 3) })
          left = left.filter((id, i) => id !== s.id || left.indexOf(id) !== i)
        }
        etas.waitsChanged('m')
      }
    ],
    [
      5,
      'the master states its plan',
      () => {
        const names = [...mine().map((m) => m.title), ...PLANS, 'Nothing by this name']
        const count = int(0, 3)
        const list = PLANS.slice(0, count).map((title) => ({ title, ...(chance(0.7) ? { minutes: pick([1, 5, 30, 120, 1_440]) } : {}), ...(chance(0.5) ? { after: [pick(names.filter((n) => n !== title))] } : {}), ...(chance(0.2) ? { threadType: 'chat' } : {}) }))
        etas.planThreads(master(), { threads: list })
      }
    ],
    [
      3,
      'the cap or the scheduler changes',
      () => {
        if (chance(0.7)) slots.cap = int(1, 5)
        else slots.closed = !slots.closed
        etas.waitsChanged()
      }
    ],
    [
      5,
      'another host says something',
      () => {
        if (!far.length || chance(0.25)) {
          const free = TITLES.filter((title) => ![...metas.values()].some((m) => m.title === title) && !far.some((f) => f.title === title))
          if (free.length && far.length < 2) far.push({ id: `mac:f${far.length}`, title: pick(free), status: 'running', ...(landsEach && chance(0.5) ? { landed: 0 } : {}) })
          return
        }
        const f = pick(far)
        const what = int(0, 3)
        if (what === 0) f.status = pick(['running', 'running', 'idle', 'waiting', 'stopped', 'queued'])
        else if (what === 1) {
          f.down = !f.down || undefined
          // What was heard of a thread out of reach is from before the drop.
          delete farHeard[f.id]
        }
        else if (what === 2) delete farSaid[f.id]
        else {
          // As a host says a time: to the minute.
          const at = Math.round((clock.now + int(-10, 180) * MIN) / MIN) * MIN
          farSaid[f.id] = { at, low: at - 5 * MIN, high: at + 20 * MIN, asOf: clock.now, basis: { from: 'history', samples: 5 } }
        }
      }
    ]
  ]
  const total = events.reduce((sum, [weight]) => sum + weight, 0)
  const play = (): string => {
    let at = rand() * total
    for (const [weight, name, run] of events) {
      if ((at -= weight) < 0) {
        run()
        return name
      }
    }
    return ''
  }

  return { etas, clock, metas, far, farSaid, farHeard, play, steps: () => steps, mine, slots, live }
}

const sansAsOf = (key: string, value: unknown): unknown => (key === 'asOf' ? undefined : value)
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a, sansAsOf) === JSON.stringify(b, sansAsOf)

/** Every rule, on what the host says now. Returns the first one broken, in words. */
function broken(w: ReturnType<typeof world>, before: Map<string, Map<number, number>>): string | null {
  const now = w.clock.now
  // A look made now, then two reads of it. (A read inside the second an answer is kept for may be of a look made
  // before a row moved a thread's time; the host looks again within half a second of such a row.)
  const batch = w.etas.batch('m')
  const first = w.etas.board('m')
  const again = w.etas.batch('m')
  const second = w.etas.board('m')
  // The same question asked twice in one instant has one answer.
  if (!same(batch, again) || !same(first.batch, second.batch) || !same(batch, second.batch)) return `two looks at one instant differ: ${JSON.stringify(batch, sansAsOf)} / ${JSON.stringify(first.batch, sansAsOf)} / ${JSON.stringify(again, sansAsOf)} / ${JSON.stringify(second.batch, sansAsOf)}${process.env.ETA_DEBUG ? ` ${JSON.stringify({ rows: [...second.threads].map(([id, e]) => [id, w.metas.get(id)?.status, w.metas.get(id)?.after, e && (e.at - now) / MIN]), all: [...w.metas.values()].map((m) => [m.id, m.status, m.masterId, m.after, m.archived]), far: w.far, said: Object.fromEntries(Object.entries(w.farSaid).map(([id, e]) => [id, (e.at - now) / MIN])) })}` : ''}`
  if (!same([...first.threads], [...second.threads])) return 'two looks at one instant give a thread two times'

  const slip = (name: string, eta: Pick<Eta, 'at' | 'slip'>): string | null => {
    const seen = before.get(name) ?? new Map<number, number>()
    before.set(name, seen)
    let fault: string | null = null
    if (eta.slip !== undefined) {
      const planned = eta.at - eta.slip
      if (eta.slip <= 0) fault = `${name} is late by ${eta.slip}`
      else if (planned > now) fault = `${name} says it is ${eta.slip / MIN} min later than a plan (${(planned - now) / MIN} min from now) that has not passed`
      else if (!seen.has(planned)) fault = `${name} says ${eta.slip / MIN} min later than planned, but the time shown less that was never shown`
      // A plan is a time shown while it was still to come: one first shown after its own moment was never a promise.
      else if (seen.get(planned)! >= planned) fault = `${name} says ${eta.slip / MIN} min later than a plan first shown after its moment had passed`
    }
    if (!seen.has(eta.at)) seen.set(eta.at, now)
    return fault
  }
  const timed = (name: string, eta: Pick<Eta, 'at' | 'low' | 'high' | 'slip'>): string | null => {
    if (!(eta.at > now)) return `${name} is in the past by ${(now - eta.at) / 1000}s`
    if (eta.low > eta.at || eta.high < eta.at) return `${name}'s range does not hold its time`
    return slip(name, eta)
  }

  const rows = new Map<string, number>()
  /** each timed thread's percent as it is said (one held counts at what it holds), and how many timed threads say none */
  const percents: number[] = []
  let unsaid = 0
  const titles = new Map<string, SessionMeta>()
  for (const c of w.mine()) {
    titles.set(c.title, c)
    const eta = second.threads.get(c.id) ?? null
    const limited = c.failure?.kind === 'rate_limited' && (c.failure as { resume?: { state?: string } }).resume?.state === 'owed'
    const atWork = ['running', 'starting', 'watching', 'queued'].includes(c.status) || (limited && c.status === 'idle')
    if (!atWork && eta) return `${c.title} is ${c.status} and still has a time`
    if (!eta) continue
    const fault = timed(c.title, eta)
    if (fault) return fault
    rows.set(c.id, eta.at)
    // Its review and its landing after the list: one of each at most, in that order, the review never past the
    // result and the landing with it.
    if (eta.after) {
      if (eta.after.map((s) => s.kind).join() !== [...new Set(eta.after.map((s) => s.kind))].sort((a, b) => (a === 'review' ? -1 : 1) - (b === 'review' ? -1 : 1)).join() || !eta.after.length) return `${c.title}'s steps after its list are ${JSON.stringify(eta.after)}`
      for (const s of eta.after) {
        if (s.at === undefined || s.at > eta.at) return `${c.title}'s ${s.kind} ends past its result`
        if (s.kind === 'landing' && s.at !== eta.at) return `${c.title}'s landing does not end with its result`
      }
    }
    // Its percent: a whole number, never 100 before it is done, 0 before it has started; and what it is made of is sound.
    if (eta.progress) {
      const p = eta.progress
      const pct = percentOf(p, eta.asOf, now)
      if (!Number.isInteger(pct) || pct < 0 || pct > 99) return `${c.title} is ${pct}% through`
      if (!(p.total > 0) || p.rate < 0 || p.rate > 1) return `${c.title}'s percent is made of ${JSON.stringify(p)}`
      if (c.status === 'queued' && p.rate !== 0) return `${c.title} has not started and its clock runs`
      if (percentOf(p, eta.asOf, eta.at + 60 * MIN) > 99) return `${c.title} passes 99% after its time`
      percents.push(pct)
    } else unsaid++
    if (c.status === 'queued') {
      if (eta.startAt === undefined || eta.startAt < now) return `${c.title} has not started and its start is ${eta.startAt === undefined ? 'unsaid' : 'in the past'}`
      if (eta.at <= eta.startAt) return `${c.title} ends before it starts`
    }
    let last = 0
    let said = 0
    for (const step of eta.steps ?? []) {
      if (step.at === undefined) continue
      if (step.at < last) return `${c.title}'s tasks are out of order`
      if (step.at > eta.at) return `${c.title} has a task due after its own finish`
      if (dueAt(step.at, now, 'America/Chicago') < said) return `${c.title}'s tasks read out of order`
      last = step.at
      said = dueAt(step.at, now, 'America/Chicago')
    }
  }
  // A thread that waits for another of the batch starts when that one is done, and has no time while it has none.
  for (const c of w.mine()) {
    if (c.status !== 'queued' || !c.after) continue
    const sibling = w.metas.get(c.after)
    if (!sibling || sibling.archived || sibling.status === 'done' || sibling.masterId !== 'm') continue
    const mineAt = second.threads.get(c.id)
    const theirs = rows.get(sibling.id)
    if (mineAt && theirs === undefined) return `${c.title} is timed behind ${sibling.title}, which has no time`
    if (mineAt && mineAt.startAt! < theirs!) return `${c.title} starts ${(theirs! - mineAt.startAt!) / MIN} min before ${sibling.title} is done`
  }

  const farRows = w.far.filter((f) => !f.down && ['running', 'starting', 'watching', 'queued'].includes(f.status) && (w.farHeard[f.id]?.at ?? 0) > now).map((f) => w.farHeard[f.id].at)
  const under = [...rows.values(), ...farRows]
  const stepIds = new Map(w.steps().map((s) => [s.id, s]))
  let chain = 0
  for (const c of batch.coming) {
    if (!c.eta) continue
    const name = `${c.kind} ${c.title}`
    const fault = timed(`coming ${c.id}`, c.eta)
    if (fault) return fault
    const step = c.kind === 'step' ? stepIds.get(c.id) : undefined
    const runs = step?.status === 'running'
    if (c.startAt === undefined) return `${name} has a finish and no start`
    if (!runs && c.startAt < now) return `${name} has not started and its start is in the past`
    if (c.eta.at < c.startAt) return `${name} ends before it starts`
    if (c.kind === 'planned') {
      for (const after of c.after ?? []) {
        const thread = titles.get(after)
        if (!thread || thread.status === 'done') continue
        const theirs = rows.get(thread.id)
        if (theirs === undefined) return `${name} is timed behind ${after}, which has no time`
        if (c.startAt < theirs) return `${name} starts ${(theirs - c.startAt) / MIN} min before ${after} is done`
      }
    } else if (c.landing) {
      const thread = c.landing.after ? titles.get(c.landing.after) : undefined
      const theirs = thread ? rows.get(thread.id) : undefined
      if (theirs !== undefined && c.startAt < theirs) return `${name} runs before ${c.landing.after} merges`
    } else if (step && !step.each && !runs) {
      // An end step waits for every thread, every planned one, every check owed, and the end step before it.
      const ahead = Math.max(chain, ...under, ...batch.coming.filter((o) => o.eta && (o.kind === 'planned' || o.landing)).map((o) => o.eta!.at))
      if (c.startAt < ahead - MIN) return `${name} starts ${(ahead - c.startAt) / MIN} min before the work it waits for is done`
    }
    if (step && !step.each) chain = c.eta.at
    under.push(c.eta.at)
  }
  // No more of the batch's threads are said to start now than the host has slots free for (a thread whose start the
  // scheduler has reserved holds its slot already), and none while it admits nothing.
  const free = w.slots.closed ? 0 : Math.max(w.slots.cap - w.live.size, 0)
  const startNow = [...w.mine().filter((m) => m.status === 'queued' && !w.live.has(m.id) && (second.threads.get(m.id)?.startAt ?? Infinity) <= now), ...batch.coming.filter((c) => c.kind === 'planned' && c.eta && (c.startAt ?? Infinity) <= now)]
  if (startNow.length > free) return `${startNow.length} of the batch's threads are said to start now with ${free} slot${free === 1 ? '' : 's'} free`
  // Nor at any later moment: the threads that hold a slot now (until their own time, or with none, for good) and
  // the batch's threads still to start, each from its start to its end, never number more than the cap at once.
  // (A minute of slack either side: a start is said to the minute.) Threads of other batches still to start are
  // not in this count, so it can only run under.
  if (!w.slots.closed && w.live.size <= w.slots.cap) {
    const spans: [number, number][] = []
    for (const id of w.live) {
      const meta = w.metas.get(id)
      if (!meta || meta.archived || meta.status === 'queued') continue
      const at = meta.masterId === 'm' ? second.threads.get(id)?.at : w.etas.eta(meta)?.at
      spans.push([now, at ?? Infinity])
    }
    for (const m of w.mine()) {
      const eta = m.status === 'queued' ? second.threads.get(m.id) : null
      if (eta?.startAt !== undefined) spans.push([eta.startAt, eta.at])
    }
    for (const c of batch.coming) if (c.kind === 'planned' && c.eta && c.startAt !== undefined) spans.push([c.startAt, c.eta.at])
    for (const [start] of spans) {
      const at = start + MIN
      const busy = spans.filter(([from, to]) => from + MIN <= at && at + MIN <= to).length
      if (busy > w.slots.cap) return `${busy} threads hold a slot ${(at - now) / MIN} min from now on a host with ${w.slots.cap}`
    }
  }
  // And no thread waits that need not: with a slot free and the scheduler admitting, the first thread in its line
  // that is ready starts now.
  if (free > 0) {
    const line = [...w.metas.values()].filter((m) => m.status === 'queued' && !m.archived && !w.live.has(m.id)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    const ready = line.find((m) => !m.after || !w.metas.get(m.after) || !!w.metas.get(m.after)!.archived || w.metas.get(m.after)!.status === 'done')
    const eta = ready?.masterId === 'm' ? second.threads.get(ready.id) : null
    if (eta?.startAt !== undefined && eta.startAt > now + MIN) return `${ready!.title} is ready and first in line with ${free} slot${free === 1 ? '' : 's'} free, yet starts ${(eta.startAt - now) / MIN} min from now`
  }

  // The planned threads are listed in the order they start.
  const starts = batch.coming.filter((c) => c.kind === 'planned' && c.startAt !== undefined).map((c) => c.startAt!)
  if (starts.some((at, i) => i > 0 && at < starts[i - 1])) return 'the planned threads are listed out of order'

  // A batch says how far through it is only with a finish, and never 100.
  if (batch.progress && !batch.finish) return 'a percent for a batch with no finish'
  if (batch.finish && batch.progress) {
    const pct = percentOf(batch.progress, batch.finish.asOf, now)
    if (!Number.isInteger(pct) || pct < 0 || pct > 99) return `the batch is ${pct}% through`
    if (!(batch.progress.total > 0) || batch.progress.rate < 0) return `the batch's percent is made of ${JSON.stringify(batch.progress)}`
    // Before any hold of its own it lies between its parts' least and most: a thread with its result is whole, a thing still
    // to come nothing. Judged where every timed thread here says its own (one on another host says it to its host).
    const local = w.mine().filter((c) => second.threads.get(c.id)).length
    if (!unsaid && percents.length && percents.length === local && !w.far.length) {
      const raw = percentOf({ ...batch.progress, floor: undefined }, batch.finish.asOf, now)
      const anyDone = w.mine().some((c) => !second.threads.get(c.id))
      const least = batch.coming.some((c) => c.eta) ? 0 : Math.min(...percents)
      const most = anyDone ? 99 : Math.max(...percents)
      // (A point's room either way: each part is rounded down to its own whole percent.)
      if (raw < least - 1 || raw > most + 1) return `the batch is ${raw}% through and its threads ${Math.min(...percents)}% to ${Math.max(...percents)}%`
    }
  }

  if (batch.finish) {
    const fault = timed('the finish', batch.finish)
    if (fault) return fault
    const latest = Math.max(...under)
    if (!under.length) return 'a finish with nothing under it'
    if (batch.finish.at !== latest) return `the head says ${(batch.finish.at - now) / MIN} min and the latest thing under it ${(latest - now) / MIN} min${process.env.ETA_DEBUG ? ` ${JSON.stringify({ batch, rows: [...second.threads].map(([id, e]) => [id, w.metas.get(id)?.status, e && (e.at - now) / MIN]), far: w.far, said: Object.fromEntries(Object.entries(w.farSaid).map(([id, e]) => [id, (e.at - now) / MIN])), steps: w.steps() }, sansAsOf)}` : ''}`
    if (batch.heldBy) return 'a finish, and a reason for none'
    const untimed = w.mine().find((c) => ['running', 'starting', 'watching', 'queued', 'waiting', 'stopped', 'error', 'paused'].includes(c.status) && !second.threads.get(c.id))
    if (untimed) return `a finish while ${untimed.title} (${untimed.status}) has no time`
    const blank = batch.coming.find((c) => !c.eta)
    if (blank) return `a finish while ${blank.title} has no time`
  } else {
    before.get('the finish')?.clear()
  }
  return null
}

/** What the host tells no board of until its next half-minute look: time passing, and a time another host changed (heard at the next read of it). */
const UNTOLD = new Set(['the clock moves', 'another host says something'])

/** A second on the timers' clock (a row read late in one half second is told in the next): a thread's rows are read, a row that moved a time is told (`touch`), and every look that was marked is made. */
const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(1_100)
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

describe('the estimator under random use', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps every rule a reader holds a board to, whatever happens to the batch', async () => {
    const faults: string[] = []
    // The host's own timers (the half second after a row) run on a clock the test moves; its `now` is the world's.
    vi.useFakeTimers()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    // ETA_SEED runs one world again; ETA_FROM and ETA_TO a hunt over more of them than the suite has time for.
    for (let seed = Number(process.env.ETA_SEED ?? process.env.ETA_FROM ?? 1); seed <= Number(process.env.ETA_SEED ?? process.env.ETA_TO ?? 150) && faults.length < 5; seed++) {
      const w = world(seed)
      const before = new Map<string, Map<number, number>>()
      const pushed: BatchEta[] = []
      w.etas.onBatch((masterId, eta) => void (masterId === 'm' && pushed.push(eta)))
      // The rows as a board was last told them: each row that leaves with a forecast is read then, as its digest is.
      const rowsTold = new Map<string, string>()
      const rowMark = (eta: ThreadEta | null | undefined): string => (eta ? `${eta.at}:${eta.startAt ?? ''}:${eta.slip ?? 0}` : '')
      const readRow = (id: string): string => {
        const meta = w.metas.get(id)
        return rowMark(meta ? w.etas.eta(meta) : null)
      }
      w.etas.onThreads((ids, together) => {
        if (together) for (const id of ids) rowsTold.set(id, readRow(id))
      })
      const rowsDiffer = (): string | null => {
        const now = w.etas.board('m').threads
        for (const [id, told] of rowsTold) {
          const meta = w.metas.get(id)
          if (!meta || meta.masterId !== 'm' || meta.archived) continue
          if (rowMark(now.get(id)) !== told) return meta.title
        }
        return null
      }
      // Whether something has moved that the host tells no board of until its next half-minute look.
      let drifted = false
      for (let step = 0; step < 120; step++) {
        const was = w.clock.now
        const event = w.play()
        // Half a minute or more of time has one of the host's own looks in it.
        const looked = event === 'tick' || w.clock.now - was >= 30_000
        if (looked && event !== 'tick') w.etas.tick()
        await flush()
        if (looked) drifted = false
        else if (UNTOLD.has(event)) drifted = true
        let fault = broken(w, before)
        // What the board was last told is what a read gives.
        if (!fault && !drifted && pushed.length && !same(pushed.at(-1), w.etas.board('m').batch)) fault = `the board was told one thing and a read gives another${process.env.ETA_DEBUG ? `: ${JSON.stringify(pushed.at(-1), sansAsOf)} / ${JSON.stringify(w.etas.board('m').batch, sansAsOf)}` : ''}`
        // The same for its rows: a row that left with a forecast shows what a read of that forecast gives.
        if (drifted) for (const id of rowsTold.keys()) rowsTold.set(id, readRow(id))
        else if (!fault) {
          const row = rowsDiffer()
          if (row) fault = `the row of ${row} was told one time and a read gives another`
        }
        const internal = warned.mock.calls.find((call) => String(call[0]).startsWith('[eta]'))
        if (!fault && internal) fault = `the host threw: ${String(internal[0])}`
        if (fault) {
          if (process.env.ETA_DEBUG) {
            const l = (w.etas as unknown as { outlookOf(id: string): { given: unknown; out: unknown } }).outlookOf('m')
            console.log('ETA_STATE', JSON.stringify({ now: w.clock.now, given: l.given, out: l.out, board: w.etas.board('m').batch, rows: [...w.etas.board('m').threads], steps: w.steps(), far: w.far, said: w.farSaid }))
          }
          faults.push(`seed ${seed}, event ${step} (${event}): ${fault}`)
          break
        }
      }
      w.etas.dispose()
      warned.mockClear()
    }
    expect(faults).toEqual([])
  }, 600_000)
})
