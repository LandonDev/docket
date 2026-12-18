import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { betweenTurns, reviewHistory, reviewWindow } from './between'
import { Jobs } from './jobs'
import { Rounds } from './rounds'

const minute = 60_000
const recent = { branch: 'ahead', master: true, active: true, reviewing: false, prior: true, window: 2 * minute, elapsed: minute } as const

it('waits only on evidence, until the ninth decile, bounded to two through fifteen minutes', () => {
  expect(reviewWindow([])).toBe(2 * minute)
  expect(reviewWindow(Array.from({ length: 10 }, (_, i) => (10 - i) * minute))).toBe(9 * minute)
  expect(reviewWindow([30 * minute])).toBe(15 * minute)
  expect(betweenTurns(recent)).toBe('between')
  expect(betweenTurns({ ...recent, prior: false })).toBe('done')
  expect(betweenTurns({ ...recent, active: false })).toBe('done')
  expect(betweenTurns({ ...recent, elapsed: recent.window })).toBe('given-up')
})

it('keeps a live review past the window unless the job cannot land or already landed', () => {
  const live = { ...recent, reviewing: true, prior: false, elapsed: 30 * minute }
  expect(betweenTurns(live)).toBe('between')
  expect(betweenTurns({ ...live, active: false })).toBe('given-up')
  expect(betweenTurns({ ...live, master: false })).toBe('given-up')
  expect(betweenTurns({ ...live, branch: 'missing' })).toBe('given-up')
  expect(betweenTurns({ ...live, branch: 'landed' })).toBe('landed')
})

it('uses returns within this batch or job, excluding own reviews, past batches and future returns', () => {
  const db = new DatabaseSync(':memory:')
  new Rounds(db)
  new Jobs(db)
  db.exec(`INSERT INTO eta_rounds(session_id,run_started,"by",how,began_at,ended_at,scores,master_id,type,family,backfilled)
    VALUES ('a',1,'master','order',2,4,'[]','m','implementation','opus',0),
           ('b',5,'own','reviewer',6,7,'[]','m','implementation','opus',0),
           ('c',8,'master','reviewer',9,11,'[]','m','implementation','opus',0)`)
  expect(reviewHistory(db, 'm', 'b', 5, 10).prior).toBe(true)
  db.exec(`INSERT INTO eta_jobs(session_id,started_at,ended_at,closed,end,scope,nth,type,family,runs,worked,silent,backfilled,recent,contribution)
    VALUES ('m',0,5,1,'batch','master',1,'chat','opus',1,5,0,0,0,5)`)
  expect(reviewHistory(db, 'm', 'b', 5, 10).prior).toBe(false)
  expect(reviewHistory(db, 'm', 'a', 1, 10).prior).toBe(true)
  expect(reviewHistory(db, 'm', 'b', 5, 11).prior).toBe(true)
  db.close()
})
