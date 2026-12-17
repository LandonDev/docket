import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import type { EventRow, SessionMeta } from '@shared/events'
import { Etas } from './host'
import { jobsFor } from './jobs'

it('takes the landing instant even during a later turn, archive and batch end from the host', () => {
  const db = new DatabaseSync(':memory:')
  let row!: (row: EventRow) => void
  let change!: (meta: SessionMeta) => void
  let now = Date.now()
  const meta = (id: string) =>
    ({
      id,
      parentId: null,
      masterId: id === 'm' ? null : 'm',
      isMaster: id === 'm',
      status: 'running',
      threadType: 'implementation',
      provider: 'claude',
      model: 'claude-opus-5-5'
    }) as SessionMeta
  const host = new Etas({
    db,
    meta,
    now: () => now,
    children: () => [],
    readRows: async () => [],
    landable: (m) => m.threadType === 'implementation',
    onEvent: (l) => {
      row = l
      return () => {}
    },
    onMeta: (l) => {
      change = l
      return () => {}
    }
  })
  host.attach()
  const jobs = jobsFor(db)
  const starts = new Map<string, number>()
  function send(sessionId: string, type: string, status?: string) {
    const seq = (starts.get(sessionId) ?? 0) + 1
    starts.set(sessionId, seq)
    now += 30_000
    row({ sessionId, seq, ts: now, event: { type, status, text: 'work' } } as EventRow)
  }
  function turn(id: string) {
    send(id, 'user-text')
    send(id, 'status', 'running')
    send(id, 'turn-complete')
    send(id, 'status', 'idle')
  }
  try {
    turn('s')
    const first = jobs.open('s')!
    const asked = now - 40_000
    send('s', 'user-text')
    send('s', 'status', 'running')
    host.landed('s', asked)
    const at = now
    send('s', 'turn-complete')
    send('s', 'status', 'idle')
    expect(jobs.jobAt('s', at)).toMatchObject({ started_at: first.started_at, runs: 2, ended_at: at, end: 'landed' })
    expect(jobs.open('s')).toBeNull()
    turn('b')
    change({ ...meta('b'), archived: true })
    expect(jobs.jobAt('b', now)?.end).toBe('given-up')
    turn('m')
    host.batchFinished('m', now)
    expect(jobs.jobAt('m', now)?.end).toBe('batch')
  } finally {
    host.dispose()
    db.close()
  }
})
