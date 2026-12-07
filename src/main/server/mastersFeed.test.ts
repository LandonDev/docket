import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MastersState } from '@shared/mastersRules'
import { FEED_SETTLE_MS, MastersFeed, type FeedWatch } from './mastersFeed'

const state = (title: string, ready = true): MastersState => ({
  hosts: [{ id: 'box', name: 'The box', up: true }],
  masters: [{ hostId: 'box', brief: { id: 'm1', title, status: 'running', line: null, lineAt: null, needs: [], failedStep: null, threads: [], failure: null, updatedAt: 1 } }],
  ready
})

function world() {
  let now = state('One')
  const listeners = new Set<() => void>()
  const held: string[] = []
  const watch: FeedWatch = {
    hold: (who) => void held.push(`hold ${who}`),
    drop: (who) => void held.push(`drop ${who}`),
    state: () => now,
    onChange: (l) => (listeners.add(l), () => listeners.delete(l))
  }
  return {
    watch,
    held,
    listeners,
    feed: new MastersFeed(watch),
    move(next: MastersState) {
      now = next
      for (const l of [...listeners]) l()
    }
  }
}

describe('MastersFeed', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('holds the watch from the first window to the last, and answers a join with the state whole', () => {
    const w = world()
    expect(w.held).toEqual([])
    expect(w.feed.join(1, () => {})).toEqual(state('One'))
    w.feed.join(2, () => {})
    expect(w.held).toEqual(['hold windows'])
    expect(w.feed.has(1)).toBe(true)
    w.feed.leave(1)
    expect(w.held).toEqual(['hold windows'])
    w.feed.leave(2)
    expect(w.held).toEqual(['hold windows', 'drop windows'])
    expect(w.listeners.size).toBe(0)
    // a window that left twice, or never joined, drops nothing
    w.feed.leave(2)
    w.feed.leave(9)
    expect(w.held).toEqual(['hold windows', 'drop windows'])
  })

  it('a window that asks again (a reload) is still one window', () => {
    const w = world()
    const first = vi.fn()
    const second = vi.fn()
    w.feed.join(1, first)
    w.feed.join(1, second)
    expect(w.held).toEqual(['hold windows'])
    w.move(state('Two'))
    vi.advanceTimersByTime(FEED_SETTLE_MS)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    w.feed.leave(1)
    expect(w.held).toEqual(['hold windows', 'drop windows'])
  })

  it('tells every window once a burst, with the newest state', () => {
    const w = world()
    const got: string[] = []
    w.feed.join(1, (s) => got.push(`1 ${s.masters[0].brief.title}`))
    w.feed.join(2, (s) => got.push(`2 ${s.masters[0].brief.title}`))
    w.move(state('Two'))
    w.move(state('Three'))
    expect(got).toEqual([])
    vi.advanceTimersByTime(FEED_SETTLE_MS)
    expect(got).toEqual(['1 Three', '2 Three'])
  })

  it('sends nothing for a change that moves nothing a window reads', () => {
    const w = world()
    const send = vi.fn()
    w.feed.join(1, send)
    // a running step's log line: the watch says changed, the state is the same
    w.move(state('One'))
    vi.advanceTimersByTime(FEED_SETTLE_MS)
    expect(send).not.toHaveBeenCalled()
    w.move(state('One', false))
    vi.advanceTimersByTime(FEED_SETTLE_MS)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('a window that joins during a burst is not told what its join already said', () => {
    const w = world()
    const first = vi.fn()
    const second = vi.fn()
    w.feed.join(1, first)
    w.move(state('Two'))
    expect(w.feed.join(2, second)).toEqual(state('Two'))
    vi.advanceTimersByTime(FEED_SETTLE_MS)
    expect(first).toHaveBeenCalledWith(state('Two'))
    expect(second).not.toHaveBeenCalled()
  })

  it('a window that joined mid-burst is put right when the burst ends where the older windows already stood', () => {
    const w = world()
    const first = vi.fn()
    const second = vi.fn()
    w.feed.join(1, first)
    w.move(state('Two'))
    // joins holding the state mid-burst
    expect(w.feed.join(2, second)).toEqual(state('Two'))
    // the burst ends back at what the first window was last told
    w.move(state('One'))
    vi.advanceTimersByTime(FEED_SETTLE_MS)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith(state('One'))
  })

  it('a burst still settling when the last window leaves sends nothing', () => {
    const w = world()
    const send = vi.fn()
    w.feed.join(1, send)
    w.move(state('Two'))
    w.feed.leave(1)
    vi.advanceTimersByTime(FEED_SETTLE_MS * 2)
    expect(send).not.toHaveBeenCalled()
  })
})
