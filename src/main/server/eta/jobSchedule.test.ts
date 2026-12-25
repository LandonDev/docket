import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import type { EventRow, SessionMeta } from '@shared/events'
import { EtaCauseSchema, EtaPastMoveSchema } from '@shared/contract-eta'
import { TimelineEntrySchema } from '@shared/contract-batch'
import { causeWords } from '@shared/etaWords'
import { Etas } from './host'
import { jobsFor } from './jobs'
import type { JobTrace } from './jobReplay'
import {
  jobLength,
  masterEstimate,
  ratioKey,
  recipeFor,
  stepKey,
  stepLength,
  stepWorkspace
} from './jobSchedule'
import { Model } from './model'
import { outlook } from './outlook'
import { jobBatchShots, notePlan, whyMoved, type ScheduleGlance } from './schedule'

const min = 60_000
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const close of cleanups.splice(0)) close()
})
function rig() {
  const db = new DatabaseSync(':memory:')
  let now = Date.now()
  const master = {
    id: 'm',
    isMaster: true,
    title: 'Master',
    status: 'running',
    createdAt: now,
    workspaceId: 'west'
  } as SessionMeta
  const child = {
    id: 's',
    masterId: 'm',
    title: 'Compile',
    threadType: 'implementation',
    status: 'running',
    createdAt: now,
    provider: 'claude',
    model: 'claude-opus-5-5'
  } as SessionMeta
  let emit!: (r: EventRow) => void
  let change!: (m: SessionMeta) => void
  let seq = 0
  let active = true
  const facts: unknown[] = []
  const host = new Etas({
    db,
    meta: (id) => (id === 'm' ? master : child),
    children: (id) => (id === 'm' && seq ? [child] : []),
    openMasters: () => (active ? ['m'] : []),
    batchOpen: (id) => active && id === 'm',
    done: (c) => c.status === 'idle',
    landable: () => true,
    reviewRule: () => ({ opus: 9, sol: 8, rounds: 2 }),
    readRows: async () => [],
    fact: (_, entry) => {
      facts.push(entry)
    },
    now: () => now,
    onEvent: (fn) => {
      emit = fn
      return () => {}
    },
    onMeta: (fn) => {
      change = fn
      return () => {}
    }
  })
  host.attach()
  cleanups.push(() => {
    host.dispose()
    db.close()
  })
  function row(event: object) {
    if ('status' in event) child.status = event.status as SessionMeta['status']
    emit({ sessionId: child.id, event, seq: ++seq, ts: (now += min) } as EventRow)
  }
  return {
    db,
    host,
    facts,
    master,
    row,
    start() {
      row({ type: 'user-text', text: '/council' })
      row({ type: 'status', status: 'running' })
      change(child)
    },
    rest() {
      row({ type: 'turn-complete' })
      row({ type: 'status', status: 'idle' })
    },
    close() {
      active = false
      now += min
    }
  }
}

it('counts the job between turns, freezes its percent and learns its full worked time once', () => {
  const { db, host, master, start, rest, row } = rig()
  db.exec(`INSERT INTO eta_rounds(session_id,run_started,"by",how,began_at,ended_at,scores,master_id,type,family,backfilled)
    VALUES ('prior',1,'master','order',2,4,'[]','m','implementation','opus',0)`)
  host.planThreads(master, { threads: [{ title: 'Compile', minutes: 10 }] })
  start()
  host.board('m')
  rest()
  const board = host.board('m')
  expect(board.threads.get('s')?.job?.between).toBe(true)
  expect(board.batch.finish?.at).toBe(board.threads.get('s')!.at)
  expect(board.batch.progress?.rate).toBe(0)
  expect(board.batch.progress!.worked).toBeLessThan(board.batch.progress!.total)
  const key = ratioKey('implementation')
  expect(host.model.get(key)).toBeUndefined()
  row({ type: 'user-text', text: 'Review findings, 7/10', by: { kind: 'thread', sessionId: 'm' } })
  row({ type: 'status', status: 'running' })
  rest()
  const worked = jobsFor(db).open('s')!.worked
  host.landed('s')
  expect(host.model.get(key)?.n).toBe(1)
  expect(Math.exp(host.model.get(key)!.mean)).toBeCloseTo(worked / (10 * min))
})

it('does not keep a closed batch open on an idle child', () => {
  const { db, host, start, rest, close } = rig()
  db.exec(`INSERT INTO eta_rounds(session_id,run_started,"by",how,began_at,ended_at,scores,master_id,type,family,backfilled)
    VALUES ('prior',1,'master','reviewer',2,4,'[]','m','implementation','opus',0)`)
  start()
  rest()
  expect(host.batch('m').finish).toBeDefined()
  close()
  expect(host.batch('m').finish).toBeUndefined()
})

it('uses the job class from the inherited recipe and gives each source on the board', () => {
  const { host, master } = rig()
  const meta = { id: 'child', masterId: master.id } as SessionMeta
  const pick = { model: 'claude-opus-5-5', reasoning: 'high' }
  master.threadRules = { standing: { recipe: { implementer: pick } } } as SessionMeta['threadRules']
  expect(recipeFor('implementation', meta, () => master)).toEqual(pick)
  host.planThreads(master, { threads: [{ title: 'Front' }, { title: 'Back', minutes: 100 }] })
  const [a, b] = host.batch('m').coming
  expect([a.from, b.from]).toEqual(['history', 'master'])
  const typical = jobLength(
    host.model,
    'implementation',
    master.threadRules?.standing?.recipe?.implementer
  )!.median
  expect(Math.abs(a.eta!.at - a.startAt! - typical)).toBeLessThan(min)
  expect(Math.abs(b.eta!.at - b.startAt! - Math.sqrt(100 * min * typical))).toBeLessThan(min)
  const ratio = { n: 2, mean: Math.log(0.5), m2: 0 }
  const history = { n: 10, sd: 0.3, median: 8 * min }
  expect(masterEstimate(100, history, ratio, 2).median).toBe(20 * min)
  expect(masterEstimate(100, history, ratio, 3).median).toBe(50 * min)
})

it('shrinks a named step toward its own kind and keeps workspaces and paths apart', () => {
  const model = new Model()
  model.add('bstep/gate', 12 * min)
  model.add(stepKey('gate', 'west', 'Tests'), 2 * min, 8)
  model.add(stepKey('gate', 'east', 'Tests'), 16 * min, 8)
  const usual = (w: string, name = 'Tests') => stepLength(model, 'gate', w, name)!.median
  expect(usual('west')).toBeLessThan(usual('west', 'Other'))
  expect(usual('east')).toBeGreaterThan(usual('west', 'Other'))
  expect(stepKey('gate', 'a/b', 'c')).not.toBe(stepKey('gate', 'a', 'b/c'))
  expect(stepLength(model, 'deploy')).toBeNull()
})

it('queues simultaneous merges, gives one slot per holder and runs checks after each landing', () => {
  const eta = { at: 10 * min, low: 8 * min, high: 12 * min }
  const children = ['a', 'b'].map((id) => ({
    id,
    title: id,
    createdAt: 0,
    done: false,
    lands: true,
    eta
  }))
  const look = outlook({
    now: 0,
    children,
    mergeMs: 2 * min,
    slots: { free: 0, others: [] },
    planned: [],
    steps: [],
    landingChecks: [
      { id: 'test', kind: 'gate', name: 'Test', usual: { median: 3 * min, sd: 0.1, n: 8 } }
    ]
  })
  expect(look.mergeWait?.get('b')).toBe(2 * min)
  expect(look.coming[0].startAt).toBe(13 * min)
  expect(look.finish?.at).toBe(16 * min)
  const whole = { median: 5 * min, sd: 0.2, n: 5 }
  const q = outlook({
    now: 0,
    children,
    mergeMs: 2 * min,
    slots: { free: 0, others: [] },
    planned: [{ id: 'p', title: 'Next', whole, after: ['b'] }],
    steps: []
  })
  expect(q.coming[0].startAt).toBe(12 * min)
  expect(eta.at).toBe(10 * min)
})

const glance = (): ScheduleGlance => ({
  limited: false,
  redGates: 0,
  redOpen: false,
  reviewRound: 0,
  steps: 0,
  estimatedAt: 0,
  gateAhead: 0,
  late: false
})
it('remembers additions across binding and silent looks and limits titles to three', () => {
  const before: ScheduleGlance = { ...glance(), planned: ['kept'] }
  const plans = ['kept', 'one', 'two', 'three', 'four'].map((id) => ({ id, title: id }))
  notePlan(before, plans)
  notePlan(before, plans.slice(2))
  const move = whyMoved(before, { ...glance(), planned: [] }, true, before.addition)
  expect(move).toEqual({
    why: 'more-work',
    cause: { kind: 'threads-added', count: 4, titles: ['one', 'two', 'three'] }
  })
  expect(causeWords(move.cause)).toBe('4 threads were added')
  expect(causeWords({ kind: 'threads-added', count: 1 })).toBe('1 thread was added')
  expect(causeWords({ kind: 'newer-host' })).toBe('')
  expect(
    EtaCauseSchema.safeParse({ kind: 'threads-added', titles: ['1', '2', '3', '4'] }).success
  ).toBe(false)
  for (const schema of [TimelineEntrySchema, EtaPastMoveSchema]) {
    expect(schema.parse({ kind: 'eta', at: 1, eta: 3, was: 2, ...move }).cause).toEqual(move.cause)
  }
})

it('sends added titles and count on an actual batch move and does not repeat the cause', () => {
  const { host, master, facts } = rig()
  host.planThreads(master, { threads: [{ title: 'First', minutes: 5 }] })
  host.tick()
  host.planThreads(master, {
    threads: [
      { title: 'First', minutes: 5 },
      { title: 'Second', minutes: 1200 }
    ]
  })
  host.tick()
  expect(facts.at(-1)).toMatchObject({
    why: 'more-work',
    text: '1 thread was added',
    cause: { kind: 'threads-added', count: 1, titles: ['Second'] }
  })
  host.planThreads(master, { threads: [{ title: 'First', minutes: 5 }] })
  host.tick()
  expect(facts.at(-1)).not.toHaveProperty('cause')
})

it('words review results, restatements and new waits without changing old reasons', () => {
  for (const [kind, why] of [
    ['round-failed', 'review-round'],
    ['round-passed', 'less-work'],
    ['restated', 'estimate']
  ]) {
    const move = whyMoved(glance(), glance(), true, { kind, round: 2, score: 8, why: 'scope' })
    expect(move.why).toBe(why)
    expect(causeWords(move.cause)).toBeTruthy()
  }
  expect(causeWords(whyMoved(glance(), { ...glance(), wait: 'resume' }, true).cause)).toContain(
    'slot'
  )
})

it('scores the latest job end even after a first turn finished', () => {
  const jobs = ['a', 'b'].map(
    (session_id, i) =>
      ({
        job: {
          session_id,
          master_id: 'm',
          scope: 'lands',
          closed: 1,
          started_at: 0,
          ended_at: (30 + i) * min
        },
        rows: [{ kind: 'first', at: min, eta: 8 * min, worked: 0, pct: null, started: 0 }],
        runs: [{ started_at: 0, ended_at: 10 * min, worked: 10 * min, turned: true }]
      }) as JobTrace
  )
  const shots = jobBatchShots(jobs, new Map([['m', [5 * min, 12 * min]]]), (s) => ({
    left: s.between ? 20 * min : 12 * min,
    percent: null
  }))
  expect(shots.map((s) => s.truth)).toEqual([26 * min, 19 * min])
  expect(shots[1].said).toBe(18 * min)
})

it('uses the project workspace when the master has no direct workspace', () => {
  const { db } = rig()
  db.exec(
    "CREATE TABLE projects (id TEXT, workspace_id TEXT); INSERT INTO projects VALUES ('app','west')"
  )
  expect(stepWorkspace(db, { projectId: 'app', workspaceId: null })).toBe('west')
  expect(stepWorkspace(db, { projectId: null, workspaceId: 'east' })).toBe('east')
})

it('leaves a slot for an older waiter if a planned merge would overrun the gap', () => {
  const eta = { at: 10 * min, low: 8 * min, high: 12 * min }
  const whole = { median: 5 * min, sd: 0.2, n: 5 }
  const look = outlook({
    now: 0,
    mergeMs: 2 * min,
    slots: { free: 1, others: [] },
    children: [
      { id: 'a', title: 'A', createdAt: 0, done: false, holds: false, lands: true, eta },
      { id: 'q', title: 'Q', createdAt: 1, done: false, queued: { after: 'a', whole } }
    ],
    planned: [{ id: 'p', title: 'P', lands: true, whole: { ...whole, median: 10 * min } }],
    steps: []
  })
  expect(look.queued.q.startAt).toBe(10 * min)
  expect(look.coming[0].startAt).toBe(15 * min)
})

it('waits for a remote host’s open job while its thread is idle', async () => {
  const db = new DatabaseSync(':memory:')
  const now = Date.now()
  const at = Math.round(now / min) * min + 25 * min
  const host = new Etas({
    db,
    meta: () => null,
    now: () => now,
    children: () => [],
    openMasters: () => ['m'],
    batchOpen: (id) => id === 'm',
    readRows: async () => [],
    farKnown: () => [{ id: 'mac:x', title: 'Mac build', status: 'idle' }],
    farTimes: async () => ({
      times: {
        'mac:x': {
          at,
          low: at - min,
          high: at + min,
          asOf: now,
          basis: { from: 'history', samples: 6 }
        }
      },
      states: { 'mac:x': { status: 'idle', open: true } },
      answered: ['mac']
    })
  })
  cleanups.push(() => {
    host.dispose()
    db.close()
  })
  host.tick()
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(host.batch('m').finish?.at).toBe(at)
})
