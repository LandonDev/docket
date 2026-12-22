import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { ReviewSummary, ReviewsListParams } from '@shared/contract-reviews'
import { REVIEW_WRITES, ReviewsLists, tellingWrites } from './listCache'
import { createReviewStore, type ReviewStore } from './store'

const review = (id: string, state: ReviewSummary['state'] = 'reading') => ({ id, sessionId: `t-${id}`, state, since: 1 }) as ReviewSummary
const ALL: ReviewsListParams = { scope: 'all', watch: true }

/** The cache over a read the test moves, with the two hooks `listen` hands out. */
function setup(holdMs?: number) {
  let answer: ReviewSummary[] = [review('a')]
  let at = 0
  const hooks = { moved: () => {}, tell: () => {} }
  const read = vi.fn((_: ReviewsListParams): ReviewSummary[] => answer)
  const off = vi.fn()
  const lists = new ReviewsLists({
    read,
    listen: (moved, tell) => {
      hooks.moved = moved
      hooks.tell = tell
      return off
    },
    now: () => at,
    ...(holdMs ? { holdMs } : {})
  })
  return { lists, read, hooks, off, set: (next: ReviewSummary[]) => (answer = next), tick: (ms: number) => (at += ms) }
}

describe('ReviewsLists', () => {
  it('answers a second ask, and a second window, with no read', () => {
    const { lists, read } = setup()
    const first = lists.list(ALL)
    expect(lists.list(ALL)).toBe(first)
    // Another window's socket asks the same thing: its watcher changes nothing of the key.
    expect(lists.list(ALL, lists.watch(() => {}))).toBe(first)
    expect(read).toHaveBeenCalledTimes(1)
    // Other params are another answer.
    lists.list({ scope: 'thread', id: 't' })
    lists.list({ scope: 'thread', id: 't' })
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reads again after a change, a kept review written, and the hold', () => {
    const { lists, read, hooks, tick } = setup(1_000)
    lists.list(ALL)
    hooks.moved()
    lists.list(ALL)
    expect(read).toHaveBeenCalledTimes(2)
    lists.wrote()
    lists.list(ALL)
    expect(read).toHaveBeenCalledTimes(3)
    tick(999)
    lists.list(ALL)
    expect(read).toHaveBeenCalledTimes(3)
    tick(1)
    lists.list(ALL)
    expect(read).toHaveBeenCalledTimes(4)
  })

  it('holds nothing of a read that failed', () => {
    const { lists, read } = setup()
    read.mockImplementationOnce(() => {
      throw new Error('database is locked')
    })
    expect(() => lists.list(ALL)).toThrow('database is locked')
    expect(lists.list(ALL)).toEqual([review('a')])
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('tells a watcher only when its own answer moved, with one read for every window', () => {
    const { lists, read, hooks, set } = setup()
    const told = [vi.fn(), vi.fn(), vi.fn()]
    for (const send of told) lists.list(ALL, lists.watch(send))
    expect(read).toHaveBeenCalledTimes(1)
    // A thread's status changed and no review moved: one read, nobody told.
    hooks.moved()
    hooks.tell()
    expect(read).toHaveBeenCalledTimes(2)
    for (const send of told) expect(send).not.toHaveBeenCalled()
    // A review moved: one read, every window told, and their reads share it.
    set([review('a', 'passed')])
    hooks.moved()
    hooks.tell()
    for (const send of told) expect(send).toHaveBeenCalledExactlyOnceWith({ ids: [] })
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('tells a window again at the next burst until it has read the new answer', () => {
    const { lists, hooks, set } = setup()
    const send = vi.fn()
    const watcher = lists.watch(send)
    lists.list(ALL, watcher)
    set([review('a', 'passed')])
    hooks.moved()
    hooks.tell()
    // Its read failed on the way: the next burst tells it again.
    hooks.tell()
    expect(send).toHaveBeenCalledTimes(2)
    lists.list(ALL, watcher)
    hooks.tell()
    expect(send).toHaveBeenCalledTimes(2)
    // A read that names no watch is not what the window holds.
    set([review('a', 'ended')])
    hooks.moved()
    lists.list({ scope: 'all' }, watcher)
    hooks.tell()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('passes the engine’s change to every watcher at once and drops what it held', () => {
    const { lists, read } = setup()
    const send = vi.fn()
    const watcher = lists.watch(send)
    lists.list(ALL, watcher)
    lists.changed({ ids: ['a'], sessionId: 't-a' })
    expect(send).toHaveBeenCalledExactlyOnceWith({ ids: ['a'], sessionId: 't-a' })
    lists.list(ALL, watcher)
    expect(read).toHaveBeenCalledTimes(2)
    lists.unwatch(watcher)
    lists.changed({ ids: ['a'] })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('listens from the first ask and stops at close', () => {
    const { lists, off, hooks } = setup()
    const before = hooks.moved
    lists.watch(() => {})
    expect(hooks.moved).toBe(before)
    lists.list(ALL)
    expect(hooks.moved).not.toBe(before)
    lists.close()
    expect(off).toHaveBeenCalledTimes(1)
  })
})

describe('tellingWrites', () => {
  it('says each write of the store, and no read', () => {
    const wrote = vi.fn()
    const calls: string[] = []
    const names = ['create', 'setReview', 'addRound', 'setRound', 'putSeat', 'addFindings', 'replaceFinding', 'get', 'list', 'listSummaries', 'openFor', 'newestFor', 'openAll', 'seatOf', 'trim', 'dispose'] as const satisfies readonly (keyof ReviewStore)[]
    const fake = Object.fromEntries(names.map((name) => [name, () => void calls.push(name)])) as unknown as ReviewStore
    const store = tellingWrites(fake, wrote) as unknown as Record<string, () => void>
    for (const name of names) {
      wrote.mockClear()
      store[name]!()
      expect(wrote, name).toHaveBeenCalledTimes((REVIEW_WRITES as readonly string[]).includes(name) ? 1 : 0)
    }
    expect(calls).toEqual([...names])
  })

  it('names every method of the real store that is not a read', () => {
    const store = createReviewStore(new DatabaseSync(':memory:'))
    const reads = ['get', 'list', 'listSummaries', 'openFor', 'newestFor', 'openAll', 'seatOf', 'dispose']
    expect(Object.keys(store).filter((name) => !reads.includes(name)).sort()).toEqual([...REVIEW_WRITES].sort())
  })

  it('says a write that throws', () => {
    const wrote = vi.fn()
    const store = tellingWrites({ trim: () => { throw new Error('full') } } as unknown as ReviewStore, wrote)
    expect(() => store.trim(0)).toThrow('full')
    expect(wrote).toHaveBeenCalledTimes(1)
  })
})
