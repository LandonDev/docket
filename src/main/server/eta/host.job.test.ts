import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import type { EventRow, SessionMeta } from '@shared/events'
import { ThreadEtaSchema, EtaSummariesResultSchema } from '@shared/contract-eta'
import { percentOf } from '@shared/etaPercent'
import { Etas, type EtasDeps } from './host'
import { jobsFor } from './jobs'
import { foldTrack, newTrack } from './track'

const min = 60000
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn()
})
function rig(branchState?: EtasDeps['branchState']) {
  const db = new DatabaseSync(':memory:')
  const sessions = [
    { id: 's', title: 'Build this', masterId: 'm' },
    { id: 'm', isMaster: true },
    { id: 'reader', parentId: 'm', agentType: 'reviewer' },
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
    db, branchState,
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
  return { db, host, s, master: sessions[1], row, rest, start, now: () => now, advance: (ms: number) => { now += ms } }
}

it('keeps one working clock, a live master wait and one finish through a return', () => {
  const { host, s, row, rest, db, start, now } = rig()
  const first = ThreadEtaSchema.parse(host.thread(s))
  expect(first.job?.now).toBe('build')
  expect(first.job?.ends?.landing).toBe(first.at)
  host.board('m')
  rest()
  expect(host.thread(s)).toBeNull()
  row({ type: 'agent-spawned', childSessionId: 'reader' }, 'm')
  row({ type: 'user-text', text: 'Review branch build-this' }, 'reader')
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

it('drops a finished build from all reads, expires its job and starts fresh on a later return', () => {
  const { db, host, s, rest, advance, row, now } = rig()
  rest()
  expect(host.thread(s)).toBeNull()
  expect(host.board('m').batch.finish).toBeUndefined()
  expect(host.states('m').s.open).toBeUndefined()
  expect(host.summaries(['s']).rows[0].time).toBeNull()
  const at = now()
  advance(16 * min)
  host.tick()
  const jobs = jobsFor(db)
  expect(jobs.open('s')).toBeNull()
  expect(jobs.jobAt('s', at)?.end).toBe('given-up')
  row({ type: 'user-text', text: 'More work', by: { kind: 'thread', sessionId: 'm' } })
  row({ type: 'status', status: 'running' })
  rest()
  expect(jobs.open('s')).toMatchObject({ nth: 2, runs: 1 })
})

it('keeps a live master round, even on a first review, but drops it when the master goes away', () => {
  const { db, host, master, s, rest, now, advance } = rig()
  rest()
  db.prepare(`INSERT INTO eta_rounds(session_id,run_started,"by",how,began_at,scores,master_id,type,family,backfilled)
    VALUES ('s',1,'master','reviewer',?,'[]','m','implementation','opus',0)`).run(now())
  advance(16 * min)
  expect(host.thread(s)?.job?.between).toBe(true)
  master.isMaster = false
  expect(host.thread(s)).toBeNull()
  expect(jobsFor(db).open('s')).toBeNull()
})

it('treats watching an otherwise quiet batch as rest and ignores an archived master', () => {
  const { db, host, master, s, rest } = rig()
  db.exec(`INSERT INTO eta_rounds(session_id,run_started,"by",how,began_at,ended_at,scores,master_id,type,family,backfilled)
    VALUES ('other',1,'master','order',2,4,'[]','m','implementation','opus',0)`)
  rest()
  expect(host.thread(s)?.job?.between).toBe(true)
  master.status = 'watching'
  expect(host.thread(s)).toBeNull()
  master.status = 'running'
  master.archived = true
  expect(host.thread(s)).toBeNull()
})

it.each(['landed', 'missing'] as const)('settles a %s branch after the asynchronous Git read', async branch => {
  const { db, host, s, rest, now } = rig(async () => branch)
  rest()
  host.thread(s)
  await new Promise(resolve => setImmediate(resolve))
  expect(jobsFor(db).jobAt(s.id, now())?.end).toBe(branch === 'landed' ? 'landed' : 'given-up')
  expect(host.thread(s)).toBeNull()
})

it('leaves a child watching its own reviewers until they settle', async () => {
  const { host, row, rest, s, advance, db } = rig()
  row({ type: 'agent-spawned', childSessionId: 'r' })
  row({ type: 'user-text', text: 'Review this' }, 'r')
  row({ type: 'status', status: 'running' }, 'r')
  row({ type: 'tool-call', callId: 'review', name: 'update_plan', input: { plan: [{ step: 'Review (30m)', status: 'in_progress' }] } }, 'r')
  await host.ensure('r')
  s.background = { agents: ['r'], tasks: [], batch: null, watchingSince: null }
  rest()
  advance(16 * min)
  host.tick()
  expect(jobsFor(db).open('s')).toBeTruthy()
  expect(host.thread(s)?.basis.agents?.count).toBe(1)
  expect(host.states('m').s.status).toBe('watching')
})

it('settles stale jobs on boot without a board read and keeps them closed across restart', async () => {
  const { db, host, s, rest, advance, now, master } = rig()
  rest()
  host.dispose()
  advance(20 * min)
  const again = new Etas({
    db, now, meta: id => id === s.id ? s : master, children: () => [s], readRows: async () => []
  })
  again.attach()
  try {
    await new Promise(resolve => setImmediate(resolve))
    expect(jobsFor(db).open(s.id)).toBeNull()
    expect(db.prepare('SELECT end FROM eta_jobs WHERE session_id=?').get(s.id)?.end).toBe('given-up')
  } finally {
    again.dispose()
  }
})

it('drops a stopped reader that sent no reply', () => {
  const { host, row, rest, s, advance } = rig()
  rest()
  row({ type: 'agent-spawned', childSessionId: 'reader' }, 'm')
  row({ type: 'user-text', text: 'Review build-this' }, 'reader')
  advance(20 * min)
  expect(host.thread(s)?.job?.between).toBe(true)
  row({ type: 'status', status: 'idle', stopped: true }, 'reader')
  expect(host.thread(s)).toBeNull()
})

it('lets a refreshed Git result beat expiry and ignores a stale result after restart of work', async () => {
  let answer!: (state: 'landed' | 'ahead') => void
  const { db, host, s, rest, advance, now, row } = rig(() => new Promise(resolve => { answer = resolve }))
  rest()
  host.thread(s)
  row({ type: 'user-text', text: 'More work' })
  row({ type: 'status', status: 'running' })
  answer('landed')
  await new Promise(resolve => setImmediate(resolve))
  expect(jobsFor(db).open(s.id)).toBeTruthy()
  rest()
  host.thread(s)
  answer('ahead')
  await new Promise(resolve => setImmediate(resolve))
  advance(16 * min)
  host.tick()
  expect(jobsFor(db).open(s.id)).toBeTruthy()
  answer('landed')
  await new Promise(resolve => setImmediate(resolve))
  expect(jobsFor(db).jobAt(s.id, now())?.end).toBe('landed')
})

it('expires a completed turn even when an unfinished checklist keeps its run resumable', () => {
  const { db, host, row, rest, advance, s } = rig()
  row({ type: 'tool-call', callId: 'plan', name: 'update_plan', input: { plan: [{ step: 'Land (1m)', status: 'pending' }] } })
  rest()
  advance(16 * min)
  expect(host.thread(s)).toBeNull()
  expect(jobsFor(db).open(s.id)).toBeNull()
})
