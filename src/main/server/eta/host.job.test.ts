import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import type { EventRow, SessionMeta } from '@shared/events'
import { ThreadEtaSchema, EtaSummariesResultSchema } from '@shared/contract-eta'
import { percentOf } from '@shared/etaPercent'
import { Etas } from './host'
import { jobsFor } from './jobs'
import { foldTrack, newTrack } from './track'

const min = 60000
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn()
})
function rig() {
  const db = new DatabaseSync(':memory:')
  const sessions = [
    { id: 's', title: 'Build this', masterId: 'm' },
    { id: 'm', isMaster: true },
    { id: 'r', parentId: 's', agentType: 'reviewer' }
  ].map(
    (m) =>
      ({
        threadType: 'implementation',
        status: 'running',
        provider: 'claude',
        model: 'claude-opus-5-5',
        createdAt: Date.now(),
        ...m
      }) as unknown as SessionMeta
  )
  const [s] = sessions
  let emit!: (row: EventRow) => void
  let now = Date.now(),
    seq = 0
  const host = new Etas({
    db,
    meta: (id) => sessions.find((x) => x.id === id) ?? null,
    children: (id) => sessions.filter((x) => x.masterId === id),
    readRows: async () => [],
    landable: (m) => m.threadType === 'implementation',
    reviewRule: () => ({ opus: 9, sol: 8, rounds: 2 }),
    now: () => now,
    onEvent: (fn) => {
      emit = fn
      return () => {}
    }
  })
  host.attach()
  cleanups.push(() => {
    host.dispose()
    db.close()
  })
  function row(event: object, id = 's') {
    if ('status' in event)
      sessions.find((x) => x.id === id)!.status = event.status as SessionMeta['status']
    emit({ sessionId: id, event, seq: ++seq, ts: (now += min) } as EventRow)
    return now
  }
  const start = row({ type: 'user-text', text: '/council' })
  row({ type: 'status', status: 'running' })
  const rest = () => {
    row({ type: 'turn-complete' })
    row({ type: 'status', status: 'idle' })
  }
  return { db, host, s, row, rest, start, now: () => now }
}

it('keeps one working clock, a live master wait and one finish through a return', () => {
  const { host, s, row, rest, db, start, now } = rig()
  const first = ThreadEtaSchema.parse(host.thread(s))
  expect(first.job?.now).toBe('build')
  expect(first.job?.ends?.landing).toBe(first.at)
  host.board('m')
  rest()
  const waiting = host.thread(s)!
  expect(waiting.job).toMatchObject({ now: 'review', by: 'master', between: true })
  expect(waiting.progress?.rate).toBe(0)
  expect(waiting.at).toBeGreaterThan(now())
  expect(host.metaEta('s')?.stage).toBe('review')
  expect(host.states('m').s.open).toBe(true)
  expect(EtaSummariesResultSchema.parse(host.summaries(['s'])).rows[0]).toMatchObject({
    phase: 'review',
    job: { between: true },
    time: { at: waiting.at }
  })
  const pct = percentOf(waiting.progress!, waiting.asOf, now())
  expect(percentOf(waiting.progress!, waiting.asOf, now() + min * 50)).toBe(pct)
  expect(host.past(s)?.finish).toBeUndefined()
  expect(
    db.prepare('SELECT 1 FROM eta_observations WHERE ended_at IS NOT NULL').get()
  ).toBeUndefined()
  const prior = jobsFor(db).open('s')!.worked
  row({ type: 'user-text', text: 'Review findings, 7/10', by: { kind: 'thread', sessionId: 'm' } })
  row({ type: 'status', status: 'running' })
  row({ type: 'status-update', line: 'Fixing findings' })
  const fixing = host.thread(s)!
  expect(fixing.progress!.worked + now() - fixing.asOf).toBeGreaterThan(prior)
  expect(percentOf(fixing.progress!, fixing.asOf, now() + min * 500)).toBeLessThan(100)
  host.landed('s')
  const end = now()
  expect(host.thread(s)).toBeNull()
  rest()
  expect(host.thread(s)).toBeNull()
  expect(host.past(s)).toMatchObject({
    finish: end,
    job: { startedAt: start, endedAt: end, runs: 2, end: 'landed' }
  })
  expect(db.prepare("SELECT at FROM eta_history WHERE kind='finish'").all()).toEqual([{ at: end }])
  expect(db.prepare('SELECT DISTINCT ended_at FROM eta_observations').all()).toEqual([
    { ended_at: end }
  ])
  expect(db.prepare("SELECT 1 FROM eta_samples WHERE key LIKE 'calib/job/%'").get()).toBeTruthy()
})

it('keeps questions and failures untimed and closes a held job at the hold', () => {
  const { host, s, row, rest, db, now } = rig()
  rest()
  expect(host.thread({ ...s, status: 'waiting' })).toBeNull()
  expect(
    host.thread({
      ...s,
      failure: { kind: 'network', account: null, summary: 'Disconnected', cause: 'Offline' }
    })
  ).toBeNull()
  const at = now()
  jobsFor(db).held(s.id, at)
  row({ type: 'status', status: 'idle' })
  expect(host.past(s)).toMatchObject({ finish: at, job: { end: 'held' } })
  expect(host.thread(s)).toBeNull()
})

it('learns a read once and reports a failed round with its score', () => {
  const { host, s, row, start, db } = rig()
  row({ type: 'agent-spawned', childSessionId: 'r' })
  row({ type: 'user-text', text: 'Read the change' }, 'r')
  row({ type: 'assistant-text', text: '7/10', delta: false }, 'r')
  row({ type: 'turn-complete' }, 'r')
  expect(host.jobMoveCause(s.id, start)).toMatchObject({ kind: 'round-failed', score: 7, round: 1 })
  row({ type: 'tool-call', name: 'merge_branch', callId: 'land', input: {} })
  host.landed(s.id)
  expect(
    db.prepare("SELECT count(*) AS n FROM eta_samples WHERE key LIKE 'job-review/%'").get()
  ).toEqual({ n: 1 })
  expect(db.prepare("SELECT 1 FROM eta_samples WHERE key LIKE 'job-rounds/%'").get()).toBeTruthy()
})

it('distinguishes a standing review rule from a direct request and its cap', () => {
  const t = newTrack()
  foldTrack(
    t,
    { type: 'user-text', text: 'Build it', preamble: { text: 'If asked, run /council' } },
    1
  )
  expect(t.run?.asks).toBe(true)
  expect(t.run?.directReview).toBeUndefined()
  foldTrack(t, { type: 'status', status: 'running' }, 2)
  foldTrack(t, { type: 'user-text', text: 'Run /sol-loop and stop after 3 rounds' }, 3)
  expect(t.run).toMatchObject({ jobCap: 3, directReview: true })
})
