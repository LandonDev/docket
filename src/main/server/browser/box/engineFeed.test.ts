import { afterEach, describe, expect, it, vi } from 'vitest'
import { EngineFeed } from './engineFeed'
import type { EngineLease } from './engine'

class FakeSocket {
  readyState = 1
  binaryType = 'arraybuffer'
  private listeners = new Map<string, Set<() => void>>()
  closeCalls = 0
  autoClose = false

  addEventListener(event: string, fn: () => void, opts?: { once?: boolean }): void {
    const wrapped = opts?.once
      ? () => {
          this.listeners.get(event)?.delete(wrapped)
          fn()
        }
      : fn
    const set = this.listeners.get(event) ?? new Set<() => void>()
    set.add(wrapped)
    this.listeners.set(event, set)
  }

  emit(event: string): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) fn()
  }

  close(): void {
    this.closeCalls++
    if (this.autoClose) {
      this.readyState = 3
      this.emit('close')
    }
  }

  send(): void {}
}

function makeLease() {
  const release = vi.fn()
  const lease: EngineLease = {
    port: 12345,
    token: 'tok',
    pid: 1,
    onExit: () => {},
    release
  }
  return { lease, release }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('EngineFeed.close', () => {
  it('releases immediately and calls on.close once when the socket is already closed', () => {
    const { lease, release } = makeLease()
    const onClose = vi.fn()
    const ws = new FakeSocket()
    ws.readyState = 3
    const feed = new EngineFeed(lease, true, () => ws as unknown as WebSocket, { close: onClose })
    feed.start({ frame: () => {}, end: () => {} })

    feed.close()
    feed.close()

    expect(release).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('waits for the close event before releasing the engine lease, and does not double-fire at 150 ms', () => {
    vi.useFakeTimers()
    const { lease, release } = makeLease()
    const onClose = vi.fn()
    const ws = new FakeSocket()
    const feed = new EngineFeed(lease, true, () => ws as unknown as WebSocket, { close: onClose })
    feed.start({ frame: () => {}, end: () => {} })

    feed.close()
    expect(ws.closeCalls).toBe(1)
    expect(release).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    vi.advanceTimersByTime(40)
    ws.readyState = 3
    ws.emit('close')
    expect(release).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(300)
    expect(release).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('falls back at 150 ms when the engine socket never emits close, and ignores a late close event', () => {
    vi.useFakeTimers()
    const { lease, release } = makeLease()
    const onClose = vi.fn()
    const ws = new FakeSocket()
    const feed = new EngineFeed(lease, true, () => ws as unknown as WebSocket, { close: onClose })
    feed.start({ frame: () => {}, end: () => {} })

    feed.close()
    vi.advanceTimersByTime(149)
    expect(release).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(release).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)

    // A late close event after the 150 ms fallback must not double-release.
    ws.readyState = 3
    ws.emit('close')
    expect(release).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
