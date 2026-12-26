import { afterEach, expect, it, vi } from 'vitest'
import { WORKSPACE_SNAPSHOT_MAX_BYTES } from '@shared/contract-m3a'
import { openDb, Store } from './db'

const db = openDb(':memory:')
const store = new Store(db)
afterEach(() => {
  store.setSetting('renderer.workspaceSnapshot.v1', null)
  store.dropWorkspaceSnapshot('w-second')
})
it('round-trips and replaces the singleton JSON object', () => {
  expect(store.getWorkspaceSnapshot()).toBeNull()
  store.setWorkspaceSnapshot({ tabs: [{ id: 'one', nested: [null, true, 4] }] })
  expect(store.getWorkspaceSnapshot()).toEqual({ tabs: [{ id: 'one', nested: [null, true, 4] }] })
  store.setWorkspaceSnapshot({ tabs: [] })
  expect(store.getWorkspaceSnapshot()).toEqual({ tabs: [] })
})
it('validates objects and the exact serialized UTF-8 byte cap without overwriting on failure', () => {
  const exact = { x: 'é'.repeat(WORKSPACE_SNAPSHOT_MAX_BYTES / 2 - 4) }
  expect(Buffer.byteLength(JSON.stringify(exact))).toBe(WORKSPACE_SNAPSHOT_MAX_BYTES)
  store.setWorkspaceSnapshot(exact)
  expect(() => store.setWorkspaceSnapshot({ x: exact.x + 'a' })).toThrow('too large')
  for (const invalid of [null, [], 'text', 1, { x: undefined }, { x: NaN }]) {
    expect(() => store.setWorkspaceSnapshot(invalid)).toThrow()
  }
  expect(store.getWorkspaceSnapshot()).toEqual(exact)
})

it('keeps one snapshot per window slot and drops one without touching the rest', () => {
  store.setWorkspaceSnapshot({ tabs: ['a'] })
  store.setWorkspaceSnapshot({ tabs: ['b'] }, 'w-second')
  expect(store.getWorkspaceSnapshot('main')).toEqual({ tabs: ['a'] })
  expect(store.getWorkspaceSnapshot()).toEqual({ tabs: ['a'] })
  expect(store.getWorkspaceSnapshot('w-second')).toEqual({ tabs: ['b'] })
  store.dropWorkspaceSnapshot('w-second')
  expect(store.getWorkspaceSnapshot('w-second')).toBeNull()
  expect(store.getWorkspaceSnapshot()).toEqual({ tabs: ['a'] })
})

it('answers a layout as the text that was saved, checks a text once, and throws on a broken one', () => {
  store.setWorkspaceSnapshot({ tabs: ['a'] })
  store.setWorkspaceSnapshot({ tabs: ['b'] }, 'w-second')
  const parse = vi.spyOn(JSON, 'parse')
  expect(store.workspaceLayout()).toEqual({ text: '{"tabs":["a"]}', value: { tabs: ['a'] } })
  expect(parse).not.toHaveBeenCalled()
  // Another run of the app: the text was saved by the last one, so it is checked at its first read, once.
  const next = new Store(db)
  expect(next.workspaceLayout()).toEqual({ text: '{"tabs":["a"]}', value: { tabs: ['a'] } })
  next.workspaceLayout()
  expect(parse).toHaveBeenCalledTimes(1)
  parse.mockRestore()
  // Damaged behind the store's back: this slot alone answers nothing.
  for (const broken of ['{"tabs":["a"', '["a"]', '7']) {
    next.setSetting('renderer.workspaceSnapshot.v1', broken)
    expect(() => next.workspaceLayout()).toThrow()
    expect(next.workspaceLayout('w-second')?.value).toEqual({ tabs: ['b'] })
  }
  next.setSetting('renderer.workspaceSnapshot.v1', null)
  expect(next.workspaceLayout()).toBeNull()
})
