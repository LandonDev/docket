import { createServer } from 'node:http'
import { Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'
import { EngineFeed, type EngineSocket } from './engineFeed'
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
    const feed = new EngineFeed(lease, true, () => ws as unknown as EngineSocket, { close: onClose })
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
    const feed = new EngineFeed(lease, true, () => ws as unknown as EngineSocket, { close: onClose })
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
    const feed = new EngineFeed(lease, true, () => ws as unknown as EngineSocket, { close: onClose })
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

  it('default socket disables permessage-deflate and enables TCP_NODELAY on the client socket over loopback', async () => {
    const clientNoDelay: (boolean | undefined)[] = []
    const serverSockets = new Set<unknown>()
    const origSetNoDelay = Socket.prototype.setNoDelay
    const noDelaySpy = vi.spyOn(Socket.prototype, 'setNoDelay').mockImplementation(function (this: Socket, on?: boolean) {
      if (!serverSockets.has(this)) clientNoDelay.push(on)
      return origSetNoDelay.call(this, on)
    })
    const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false })
    const srv = createServer({ noDelay: false }, (_req, res) => res.writeHead(404).end())
    let seenExt: string | undefined = 'unset'
    let connected = false
    srv.on('connection', (sock) => {
      serverSockets.add(sock)
    })
    srv.on('upgrade', (req, sock, head) => {
      serverSockets.add(sock)
      seenExt = req.headers['sec-websocket-extensions']
      wss.handleUpgrade(req, sock, head, () => {
        connected = true
      })
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
    const port = (srv.address() as { port: number }).port
    const lease: EngineLease = { port, token: 'tok', pid: 1, onExit: () => {}, release: vi.fn() }
    const feed = new EngineFeed(lease, false)
    try {
      feed.start({ frame: () => {}, end: () => {} })
      const deadline = Date.now() + 3000
      while ((!connected || !clientNoDelay.includes(true)) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10))
      }
      expect(connected).toBe(true)
      expect(seenExt).toBeUndefined()
      expect(clientNoDelay).toContain(true)
    } finally {
      noDelaySpy.mockRestore()
      feed.close()
      for (const c of wss.clients) c.terminate()
      await new Promise<void>((r) => (srv.closeAllConnections(), srv.close(() => r())))
    }
  })
})
