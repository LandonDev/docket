import { expect, it } from 'vitest'
import { threadKey, type Route } from '../../navigation/routes'
import { adjacent, resultIndex, returnRow, type Result } from './sequence'

const first = { thread: { host: 'mac', sessionId: 'same' } }
const second = { thread: { host: 'box', sessionId: 'same' }, target: { host: 'box', workspaceId: 'work', projectId: 'app' }, anchor: 31 }
const last = { thread: { host: 'box', sessionId: 'child' } }
const order = [first, second, last]
const visit = { order, index: 1 }
const row = (result: Result) => [threadKey(result.thread), result] as const

it('retains the event on the chosen computer even when session IDs coincide', () => {
  const current: Route = { version: 2, kind: 'thread', ...second }
  expect(resultIndex({ order, index: 0 }, current)).toBe(1)
  expect(resultIndex(visit, { ...current, target: { ...second.target, workspaceId: 'other' } })).toBe(-1)
  expect(resultIndex(visit, { ...current, target: { ...second.target, projectId: 'other' } })).toBe(-1)
  expect(adjacent({ order, index: 2 }, -1)).toBe(second)
  expect(adjacent({ order, index: 0 }, 1)).toBe(second)
  expect(adjacent({ order, index: 2 }, 1)).toBeUndefined()
  expect(adjacent({ order, index: 0 }, -1)).toBeUndefined()
})

it('skips unavailable saved events without opening an unrelated point in the thread', () => {
  const saved = [first, { ...second, unavailable: true }, last]
  expect(adjacent({ order: saved, index: 0 }, 1)).toBe(last)
  expect(adjacent({ order: saved, index: 2 }, -1)).toBe(first)
})

it('prefers the current row, then the next survivor, then an earlier one and finally the live list', () => {
  const newRow = { thread: { host: 'mac', sessionId: 'new' } }
  const live = new Map([newRow, first, last, second].map(row))
  for (const result of [second, last, first, newRow]) {
    expect(returnRow(visit, live)).toBe(result)
    live.delete(threadKey(result.thread))
  }
  expect(returnRow(visit, live)).toBeUndefined()
})

it('keeps a shared repo result in its source workspace', () => {
  const result = { ...first, workspaceKey: 'job:lab' as const }
  const route = { version: 2 as const, kind: 'thread' as const, ...result }
  const sequence = { order: [result], index: 0 }
  expect(resultIndex(sequence, route)).toBe(0)
  expect(resultIndex(sequence, { ...route, workspaceKey: 'job:other' })).toBe(-1)
})
