import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LinkStart, REGISTER_RETRY_MS } from './linkStart'

const BOX = 'env_box'

function rig(answers: Array<boolean | Error | Promise<boolean>>) {
  const state = { registers: 0, started: [] as Array<[string, string]>, unregistered: 0, linked: true, lines: [] as string[] }
  const start = new LinkStart<string>({
    register: async () => {
      const answer = answers[Math.min(state.registers++, answers.length - 1)]
      if (answer instanceof Error) throw answer
      return answer
    },
    start: (id, workspaces) => void state.started.push([id, workspaces]),
    unregistered: () => void state.unregistered++,
    linked: () => state.linked,
    log: (line) => state.lines.push(line)
  })
  return { start, state }
}

describe('LinkStart: what a link coming up starts', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('starts the sync legs once the host took the registration, and says nothing', async () => {
    const { start, state } = rig([true])
    await start.opened(BOX, 'ws')
    expect(state.started).toEqual([[BOX, 'ws']])
    expect(state).toMatchObject({ registers: 1, unregistered: 0, lines: [] })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts nothing after a refusal: only what needs no registration runs, once, and it asks again after 30 s, 2 min, then every 10 min', async () => {
    const { start, state } = rig([false])
    await start.opened(BOX, 'ws')
    expect(state.started).toEqual([])
    expect(state.unregistered).toBe(1)
    expect(state.lines).toEqual(['env_box: not registered there, so nothing syncs with it; asking again in 30 s'])
    expect(REGISTER_RETRY_MS).toEqual([30_000, 120_000, 600_000])
    await vi.advanceTimersByTimeAsync(29_999)
    expect(state.registers).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(state.registers).toBe(2)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(state.registers).toBe(3)
    await vi.advanceTimersByTimeAsync(600_000)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(state.registers).toBe(5)
    expect(state.started).toEqual([])
    expect(state.unregistered).toBe(1)
    expect(state.lines.at(-1)).toBe('env_box: not registered there, so nothing syncs with it; asking again in 600 s')
  })

  it('a computer let back in syncs without a restart: the next try registers and the legs start', async () => {
    const { start, state } = rig([false, new Error('identity-held: …'), true])
    await start.opened(BOX, 'ws')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(state.started).toEqual([])
    await vi.advanceTimersByTimeAsync(120_000)
    expect(state.started).toEqual([[BOX, 'ws']])
    expect(state.lines.at(-1)).toBe('env_box: registered on try 3; syncing')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a link that closed is asked nothing more, and one that went down between tries stops the asking', async () => {
    const closed = rig([false])
    await closed.start.opened(BOX, 'ws')
    closed.start.closed(BOX)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(600_000)
    expect(closed.state.registers).toBe(1)

    const down = rig([false])
    await down.start.opened(BOX, 'ws')
    down.state.linked = false
    await vi.advanceTimersByTimeAsync(30_000)
    expect(down.state.registers).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an answer for a link that closed, or opened again, meanwhile starts nothing for the old one', async () => {
    let answer: (registered: boolean) => void = () => {}
    const { start, state } = rig([new Promise<boolean>((done) => (answer = done)), true])
    const first = start.opened(BOX, 'old')
    await start.opened(BOX, 'new')
    expect(state.started).toEqual([[BOX, 'new']])
    answer(true)
    await first
    expect(state.started).toEqual([[BOX, 'new']])

    let late: (registered: boolean) => void = () => {}
    const other = rig([new Promise<boolean>((done) => (late = done))])
    const pending = other.start.opened(BOX, 'ws')
    other.start.closed(BOX)
    late(true)
    await pending
    expect(other.state.started).toEqual([])
  })
})
