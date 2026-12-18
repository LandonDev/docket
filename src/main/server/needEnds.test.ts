import { expect, it } from 'vitest'
import type { BatchStep } from '@shared/contract-batch'
import type { Failure } from '@shared/events'
import { briefOfBatch, masterFailure } from '@shared/mastersMenu'
import { needEnds, resolveSteps } from '@shared/needEnds'

const failed: BatchStep = { id: 'test', kind: 'shell', name: 'Test', status: 'failed', at: 20, detail: '', log: [] }
it('ends a failed step on a later pass, release or finish only, even across another release attempt', () => {
  const pass: BatchStep = { ...failed, status: 'passed', at: 21 }
  const fail = { ...failed }
  const release: BatchStep = { ...pass, id: 'ship', kind: 'release' }
  const active = (steps: BatchStep[], finishedAt: number | null = null) => briefOfBatch({ steps, finishedAt }, 50).failedStep
  expect(active([fail, { ...pass, id: 'other' }, { ...release, at: 15 }])).toEqual({ name: 'Test', at: 20 })
  expect(active([fail, pass])).toBeNull()
  expect(active([fail], 21)).toBeNull()
  resolveSteps([fail, release], null, [fail, release])
  expect(active([fail])).toBeNull()
  expect(fail.status).toBe('failed')
})
it('uses the written step order and leaves each-landing and later failures open after a release', () => {
  const ship: BatchStep = { ...failed, id: 'ship', kind: 'release', status: 'passed', at: 30 }
  const before = { ...failed, id: 'before' }
  const each = { ...failed, id: 'each' }
  const after = { ...failed, id: 'after' }
  const steps = [after, ship, each, before]
  resolveSteps(steps, null, [before, { ...each, when: 'each-landing' }, ship, after])
  expect(steps.filter(s => s.resolved).map(s => s.id)).toEqual(['before'])
  expect(needEnds.step(each, steps, 32)).toBe(true)
  expect(needEnds.step(after, [...steps, { ...after, status: 'passed', at: 31 }])).toBe(true)
})
it('ends an item at expiry, batch finish or loss of its master', () => {
  const item = { id: 'a', title: 'Sign in', at: 1, expiresAt: 3 }
  expect(needEnds.item(item, 2)).toBe(false)
  expect(needEnds.item(item, 3)).toBe(true)
  expect(needEnds.item(item, 2, false)).toBe(true)
  expect(needEnds.item(item, 2, true, 2)).toBe(true)
})
it.each(['error', 'stopped'])('ends a %s on resume, archive, landing or later batch finish', (status) => {
  expect(needEnds.thread(status, false, undefined, 2, 1)).toBe(false)
  expect(needEnds.thread('running', false, undefined, 2)).toBe(true)
  expect(needEnds.thread(status, true, undefined, 2)).toBe(true)
  expect(needEnds.thread(status, false, 3, 2)).toBe(true)
  expect(needEnds.thread(status, false, 1, 2)).toBe(false)
  expect(needEnds.thread(status, false, 0, 2)).toBe(false)
  expect(needEnds.thread(status, false, 0, 2, 3)).toBe(true)
  expect(needEnds.thread(status, false, undefined, 2, 3)).toBe(true)
})
it('ends the failed turn on a new turn even before the stored verdict goes', () => {
  const failure = { kind: 'harness_crashed', summary: 'Lost', at: 12 } as Failure
  expect(masterFailure({ status: 'error', failure })).toMatchObject({ at: 12 })
  expect(masterFailure({ status: 'running', failure })).toBeNull()
  expect(masterFailure({ status: 'idle', failure: null })).toBeNull()
})
it('ends a question or approval when the last waiting card leaves', () => {
  expect(needEnds.question('waiting')).toBe(false)
  expect(needEnds.question('running', true)).toBe(false)
  expect(needEnds.question('running')).toBe(true)
})
it('ends a limit on reset, room or progress', () => {
  expect(needEnds.limit('error', { resetsAt: 2 }, 1)).toBe(false)
  expect(needEnds.limit('error', { resetsAt: 2 }, 2)).toBe(true)
  expect(needEnds.limit('error', { resetsAt: null, room: true }, 1)).toBe(true)
  expect(needEnds.limit('running', { resetsAt: 2 }, 1)).toBe(true)
})
