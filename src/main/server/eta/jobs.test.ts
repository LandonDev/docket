import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { EtaHistory } from './history'
import { Jobs, jobsFor, jobsOf, type JobRun, type JobScope } from './jobs'

const run = (scope: JobScope, start = 10, end = start + 10, turned = true): JobRun => ({
  session_id: 's',
  master_id: 'm',
  parent_id: null,
  scope,
  started_at: start,
  ended_at: end,
  worked: end - start,
  family: 'opus',
  tier: null,
  type: 'implementation',
  harness: 'claude',
  turned
})
const batch = { session_id: 'm', why: 'batch' as const, at: 100 }
describe('jobsOf', () => {
  it('counts a resumed run once, closes in a later turn and starts again only on the next message', () => {
    const jobs = jobsOf(
      [run('lands', 10, 14, false), run('lands'), run('lands', 40), run('lands', 60)],
      [
        { session_id: 's', at: 45 },
        { session_id: 's', at: 78, held: true }
      ],
      []
    )
    expect(jobs).toMatchObject([
      { nth: 1, started_at: 10, ended_at: 45, end: 'landed', runs: 2, worked: 15 },
      { nth: 2, started_at: 60, ended_at: 78, end: 'held', runs: 1 }
    ])
  })
  it('leaves a stop open and never scores abandoned work', () => {
    expect(jobsOf([run('lands', 10, 30, false)], [], [])[0]).toMatchObject({ closed: 0, ended_at: null })
    expect(jobsOf([run('lands'), run('lands', 30, 40, false)], [], [batch])[0]).toMatchObject({ end: 'given-up', ended_at: 20 })
  })
  it('keeps non-landing work provisional until acceptance or a day of rest', () => {
    const runs = [run('batch'), run('batch', 30)]
    expect(jobsOf(runs, [], [], 80)[0]).toMatchObject({ closed: 0, end: 'accepted', ended_at: 40 })
    for (const why of ['archive', 'build'] as const) {
      expect(jobsOf(runs, [], [{ session_id: 's', at: 25, why }], 80)).toMatchObject([
        { closed: 1, ended_at: 20 },
        { nth: 2, closed: 0 }
      ])
    }
    expect(jobsOf(runs, [], [batch])[0]).toMatchObject({ closed: 1, ended_at: 40 })
    expect(jobsOf([...runs, run('batch', 90_000_000)], [], [])).toHaveLength(2)
  })
  it('uses the landing within a solo turn, the agent report and the master close', () => {
    expect(jobsOf([run('solo'), run('solo', 30)], [{ session_id: 's', at: 15 }], [])).toMatchObject([{ end: 'landed' }, { end: 'turn' }])
    expect(jobsOf([run('agent'), run('agent', 30)], [], [])).toMatchObject([{ end: 'report' }, { end: 'report' }])
    expect(jobsOf([run('master'), run('master', 45)], [], [{ ...batch, session_id: 's' }])).toMatchObject([{ end: 'batch', ended_at: 100, runs: 2 }])
  })
})

it('stores a continuation once, keeps a held result through restart and calls listeners once', () => {
  const db = new DatabaseSync(':memory:')
  const store = jobsFor(db)
  expect(jobsFor(db)).toBe(store)
  const meta = { id: 's', masterId: 'm', threadType: 'implementation' }
  const ended: string[] = []
  const off = store.onEnd((j) => ended.push(j.end!))
  store.runEnded(meta, { startedAt: 10, at: 20, took: 10, turned: false })
  store.runEnded(meta, { startedAt: 10, at: 30, took: 14, turned: true })
  store.held('s', 35)
  store.landed('s', 42)
  expect(ended).toEqual(['held'])
  off()
  const restart = new Jobs(db)
  expect(restart.jobAt('s', 34)).toMatchObject({ end: 'held', worked: 14, runs: 1 })
  expect(restart.jobAt('s', 36)).toBeNull()
  restart.runEnded(meta, { startedAt: 60, at: 70, took: 8, turned: true })
  expect(restart.open('s')).toMatchObject({ nth: 2, started_at: 60 })
  db.close()
})

it('compiles the job query once for a hundred looks, and each look sees the newest row', () => {
  const db = new DatabaseSync(':memory:')
  const prepare = vi.spyOn(db, 'prepare')
  const store = new Jobs(db)
  const meta = { id: 's', masterId: 'm', threadType: 'implementation' }
  expect(store.open('s')).toBeNull()
  store.runEnded(meta, { startedAt: 10, at: 20, took: 10, turned: false })
  for (let look = 0; look < 99; look++) expect(store.open('s')).toMatchObject({ started_at: 10, runs: 1 })
  const compiled = prepare.mock.calls.filter(([sql]) => sql.startsWith('SELECT * FROM eta_jobs WHERE session_id=? ORDER BY')).length
  console.log(`compiled ${compiled} times`)
  expect(compiled).toBe(1)
  store.landed('s', 25)
  store.runEnded(meta, { startedAt: 60, at: 70, took: 8, turned: true })
  expect(store.open('s')).toMatchObject({ nth: 2, started_at: 60 })
  db.close()
})

it('ends a job build at its landing once it opened a repo to change, not at rest', () => {
  const db = new DatabaseSync(':memory:')
  const store = jobsFor(db)
  const meta = { id: 's', masterId: 'm', threadType: 'implementation', scope: 'work' }
  const at = Date.now()
  store.runEnded(meta, { startedAt: at + 10, at: at + 20, took: 10, turned: true })
  expect(store.open('s')).toMatchObject({ scope: 'batch', end: 'accepted' })
  store.runEnded({ ...meta, opensRepo: true }, { startedAt: at + 30, at: at + 40, took: 10, turned: true })
  expect(store.open('s')).toMatchObject({ scope: 'lands', end: null, ended_at: null, runs: 2 })
  store.landed('s', at + 50)
  expect(store.jobAt('s', at + 45)).toMatchObject({ end: 'landed', ended_at: at + 50 })
  db.close()
})

it('keeps first, half, last and silence, and settles a planner on read or when its build starts', () => {
  const db = new DatabaseSync(':memory:')
  let now = 30
  const store = new Jobs(db, () => now)
  const history = new EtaHistory(db)
  const fact = { startedAt: 10, at: 30, took: 20, turned: true }
  for (const id of ['p', 'q']) {
    history.first(id, 11, 24, false)
    history.move(id, 22, 24, 31, 'other', false)
    store.runEnded({ id, masterId: 'm', threadType: 'planning' }, fact)
    expect(store.open(id)?.closed).toBe(0)
  }
  store.runEnded({ id: 'b', planThreadId: 'p' }, { ...fact, startedAt: 31, at: 60 })
  expect(store.open('p')).toBeNull()
  now += 86_400_000
  expect(store.jobAt('q', 12)).toMatchObject({ first_eta: 24, half_eta: 24, last_eta: 31, silent: 1, closed: 1 })
  db.close()
})

it('keeps an early hold until its run arrives and never applies it to a later job', () => {
  const db = new DatabaseSync(':memory:')
  const store = new Jobs(db)
  store.held('early', 45)
  const meta = { id: 'early', masterId: 'm', threadType: 'implementation' }
  store.runEnded(meta, { startedAt: 10, at: 50, took: 40, turned: true })
  expect(store.jobAt('early', 30)).toMatchObject({ end: 'held', ended_at: 45, worked: 35 })
  store.runEnded(meta, { startedAt: 55, at: 90, took: 35, turned: true })
  expect(store.open('early')).toMatchObject({ nth: 2, runs: 1 })
  db.close()
})

it('uses the active turn for the closing reading before the turn record arrives', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE eta_runs(session_id, started_at, ended_at, worked, clean);
    INSERT INTO eta_runs VALUES ('s', 10, 25, 15, 1)`)
  const store = new Jobs(db)
  const meta = { id: 's', masterId: 'm', threadType: 'implementation' }
  const history = new EtaHistory(db)
  history.first('s', 11, 23, false)
  history.finish('s', 25)
  store.runEnded(meta, { startedAt: 10, at: 25, took: 15, turned: true })
  history.first('s', 41, 59, false)
  store.runEnded(meta, { startedAt: 40, at: 60, took: 20, turned: false })
  store.landed('s', 60)
  expect(store.jobAt('s', 46)).toMatchObject({ last_eta: 59, silent: 17, runs: 2 })
  db.close()
})

it('closes expired work once on a host report read and keeps the stored checkpoint scores', () => {
  const db = new DatabaseSync(':memory:')
  const store = jobsFor(db)
  const start = Date.now() - 2 * 86_400_000
  const history = new EtaHistory(db)
  history.first('q', start, start + 80, false, undefined, 15)
  store.runEnded({ id: 'q', masterId: 'm', threadType: 'research' }, { startedAt: start, at: start + 100, took: 100, turned: true })
  const heard: string[] = []
  store.onEnd((j) => heard.push(j.session_id))
  store.settleDue(start + 86_400_000)
  expect(heard).toEqual([])
  store.settleDue(start + 86_400_100)
  store.settleDue(start + 86_400_200)
  expect(heard).toEqual(['q'])
  expect(store.jobAt('q', start + 70)).toMatchObject({ quarter_eta: start + 80, miss_25: 10, miss_50: 35, miss_75: 60 })
  db.close()
})
