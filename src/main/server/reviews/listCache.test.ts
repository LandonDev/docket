import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { ReviewSummary, ReviewsListParams } from '@shared/contract-reviews'
import type { SessionMeta } from '@shared/events'
import { roundsFor } from '../eta/rounds'
import { watchReviews } from './list'
import { REVIEW_WRITES, REVIEWS_WIDE_MS, ReviewsLists, tellingWrites } from './listCache'
import { createReviewStore, type ReviewStore } from './store'

const review = (id: string, state: ReviewSummary['state'] = 'reading') => ({ id, sessionId: `t-${id}`, state, since: 1 }) as ReviewSummary
const ALL: ReviewsListParams = { scope: 'all', watch: true }

/** The cache over a read the test moves, with the two hooks `listen` hands out. */
function setup(holdMs?: number) {
  let answer: ReviewSummary[] = [review('a')]
  let at = 0
  const hooks = { moved: (_wide = false): void => {}, tell: () => {} }
  const read = vi.fn((_: ReviewsListParams): ReviewSummary[] => answer)
  const off = vi.fn()
  const lists = new ReviewsLists({
    read,
    listen: (moved, tell) => {
      hooks.moved = (wide = false) => moved(wide)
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

  it('tells every watcher of a burst with a wide change in it, whatever its list says', () => {
    // A round or a master's read of an archived thread, a thread archived, deleted or moved away: the list of
    // unarchived threads may not move, and the Reviews page's read does.
    const { lists, read, hooks } = setup()
    const told = [vi.fn(), vi.fn()]
    for (const send of told) lists.list(ALL, lists.watch(send))
    hooks.moved(false)
    hooks.moved(true)
    hooks.moved(false)
    hooks.tell()
    for (const send of told) expect(send).toHaveBeenCalledExactlyOnceWith({ ids: [] })
    // No read was needed to decide, and the held answer was dropped all the same.
    expect(read).toHaveBeenCalledTimes(1)
    lists.list(ALL)
    expect(read).toHaveBeenCalledTimes(2)
    // The next burst is its own: status noise alone, the same list, nobody told.
    hooks.moved(false)
    hooks.tell()
    for (const send of told) expect(send).toHaveBeenCalledTimes(1)
  })

  it('tells a socket that read the history of the next burst, then for five minutes, and not a socket that did not', () => {
    const { lists, hooks, tick } = setup()
    const page = vi.fn()
    const other = vi.fn()
    const watcher = lists.watch(page)
    lists.list(ALL, watcher)
    lists.list(ALL, lists.watch(other))
    // Status noise that moves no list: neither is told.
    hooks.moved(false)
    hooks.tell()
    expect(page).not.toHaveBeenCalled()
    // The Reviews page read `reviews.history`: an hour on, the first burst still tells it.
    lists.readWide(watcher)
    lists.readWide(undefined)
    tick(3_600_000)
    hooks.moved(false)
    hooks.tell()
    expect(page).toHaveBeenCalledTimes(1)
    // Its read failed or the page closed: told again within five minutes of that push, not after.
    tick(REVIEWS_WIDE_MS - 1)
    hooks.tell()
    expect(page).toHaveBeenCalledTimes(2)
    tick(1)
    hooks.tell()
    expect(page).toHaveBeenCalledTimes(2)
    // The page read again after a push: held anew, however long the quiet.
    lists.readWide(watcher)
    tick(REVIEWS_WIDE_MS * 10)
    hooks.tell()
    expect(page).toHaveBeenCalledTimes(3)
    expect(other).not.toHaveBeenCalled()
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

describe('ReviewsLists over the real watch', () => {
  // The window's list of unarchived threads never moves here; the Reviews page's read (archived threads, 90 days)
  // would. Each case below pushed before the cache, and must still.
  function live() {
    const db = new DatabaseSync(':memory:')
    const rounds = roundsFor(db)
    const hooks = { meta: (_: SessionMeta): void => {}, notes: (_?: boolean): void => {}, removed: (_: string[]): void => {} }
    const read = vi.fn((): ReviewSummary[] => [review('a')])
    const lists = new ReviewsLists({
      read,
      listen: (moved, tell) =>
        watchReviews(db, { onMeta: (cb) => ((hooks.meta = cb), () => {}), onNotes: (cb) => ((hooks.notes = cb), () => {}), onRemoved: (cb) => ((hooks.removed = cb), () => {}) }, tell, 5, moved)
    })
    const send = vi.fn()
    lists.list(ALL, lists.watch(send))
    const thread = (extra: Partial<SessionMeta> = {}) => ({ id: 'child', status: 'running', archived: false, treeHasLiveWork: false, masterId: 'm', createdAt: 1, ...extra }) as SessionMeta
    /** Whether the burst `change` makes is pushed to the window. */
    const told = async (change: () => void): Promise<boolean> => {
      send.mockClear()
      change()
      await new Promise((resolve) => setTimeout(resolve, 25))
      return send.mock.calls.length > 0
    }
    return { rounds, hooks, lists, read, told, thread }
  }

  it('does not push the status noise of an unarchived thread that moves no list', async () => {
    const { hooks, lists, told, thread } = live()
    expect(await told(() => hooks.meta(thread()))).toBe(false)
    expect(await told(() => hooks.meta(thread({ status: 'idle' })))).toBe(false)
    expect(await told(() => hooks.notes(false))).toBe(false)
    lists.close()
  })

  it('pushes a master’s read of a child, and the child’s archive after it', async () => {
    const { rounds, hooks, lists, told, thread } = live()
    await told(() => hooks.meta(thread()))
    const readers = (rounds as unknown as { readingListeners: Set<(ids: string[]) => void> }).readingListeners
    expect(await told(() => readers.forEach((listener) => listener(['child'])))).toBe(true)
    expect(await told(() => hooks.meta(thread({ archived: true })))).toBe(true)
    lists.close()
  })

  it('pushes a round written for an archived thread', async () => {
    const { rounds, lists, told, thread } = live()
    const round = { review_id: 'r1', by: 'master', how: 'reviewer', began_at: 10, ended_at: 20, fixed_at: null, scores: [], low: null, passed: null }
    expect(await told(() => rounds.kept(thread({ archived: true }), round as never))).toBe(true)
    lists.close()
  })

  it('pushes an archived thread’s status as it settles, and its notes', async () => {
    const { hooks, lists, told, thread } = live()
    await told(() => hooks.meta(thread({ archived: true })))
    expect(await told(() => hooks.meta(thread({ archived: true, status: 'idle' })))).toBe(true)
    expect(await told(() => hooks.notes(true))).toBe(true)
    lists.close()
  })

  it('pushes a thread deleted or moved away, and reads the list again after it', async () => {
    const { hooks, lists, read, told } = live()
    lists.list(ALL)
    expect(read).toHaveBeenCalledTimes(1)
    expect(await told(() => hooks.removed(['child']))).toBe(true)
    // What was held went with the thread: the move drops its review rows with plain SQL, past the store's own hook.
    lists.list(ALL)
    expect(read).toHaveBeenCalledTimes(2)
    lists.close()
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
