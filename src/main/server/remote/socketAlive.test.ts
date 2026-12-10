import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { socketAnswers, type PingSocket } from './socketAlive'

function socket(readyState = 1, ping: (ws: EventEmitter) => void = () => {}) {
  const ws = new EventEmitter()
  return Object.assign(ws, { readyState, ping: () => ping(ws) }) as EventEmitter & PingSocket
}

describe('socketAnswers', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('is true when the far end answers the ping in time, and leaves no listener behind', async () => {
    const ws = socket(1, (self) => setTimeout(() => self.emit('pong'), 500))
    const answer = socketAnswers(ws, 2_000)
    await vi.advanceTimersByTimeAsync(500)
    await expect(answer).resolves.toBe(true)
    expect(ws.listenerCount('pong')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is false when nothing answers within the wait, and a pong after it changes nothing', async () => {
    const ws = socket()
    const answer = socketAnswers(ws, 2_000)
    await vi.advanceTimersByTimeAsync(2_000)
    await expect(answer).resolves.toBe(false)
    expect(ws.listenerCount('pong')).toBe(0)
    ws.emit('pong')
  })

  it('is false at once for a socket that is not open, or whose ping throws', async () => {
    await expect(socketAnswers(socket(3), 2_000)).resolves.toBe(false)
    const broken = socket(1, () => {
      throw new Error('not opened')
    })
    await expect(socketAnswers(broken, 2_000)).resolves.toBe(false)
    expect(broken.listenerCount('pong')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
