import { EventEmitter } from 'node:events'
import { connect, createServer, type AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'

// A forward closing under a live look, end to end on this side of Electron: the real MacPortForwards with its real
// listener on 127.0.0.1, the real endpoint source (lookPorts.ts) and the real fence (lookLive.ts). Only Electron's
// session and guest are stand-ins, and the session's cut-off can be made to stall or to fail. What is asked: the
// number is never free for another program while the look is not confirmed cut off.

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const lookSessions = new Map<string, FakeSession>()

class FakeSession extends EventEmitter {
  /** What the next `setProxy` does: settle, never settle, or fail. */
  cut: 'ok' | 'stall' | 'reject' = 'ok'
  proxy: unknown = null
  shut = 0
  cleared = 0
  before: ((url: string) => boolean) | null = null
  setProxy = (config: unknown): Promise<void> => {
    if (this.cut === 'stall') return new Promise<void>(() => {})
    if (this.cut === 'reject') return Promise.reject(new Error('the network service is gone'))
    this.proxy = config
    return Promise.resolve()
  }
  forceReloadProxyConfig = async (): Promise<void> => undefined
  closeAllConnections = async (): Promise<void> => void this.shut++
  clearStorageData = async (): Promise<void> => void this.cleared++
  setPermissionRequestHandler = vi.fn()
  setPermissionCheckHandler = vi.fn()
  setDevicePermissionHandler = vi.fn()
  registerPreloadScript = vi.fn()
  webRequest = {
    onBeforeRequest: (fn: (d: { url: string }, done: (r: { cancel: boolean }) => void) => void): void =>
      void (this.before = (url) => {
        let cancel = false
        fn({ url }, (r) => (cancel = r.cancel))
        return cancel
      })
  }
}

class FakeGuest extends EventEmitter {
  static next = 500
  id = FakeGuest.next++
  closed = 0
  destroyed = false
  constructor(readonly session: FakeSession) {
    super()
  }
  isDestroyed = (): boolean => this.destroyed
  close = (): void => {
    this.closed++
    this.destroyed = true
    this.emit('destroyed')
  }
  setWebRTCIPHandlingPolicy = vi.fn()
  setWindowOpenHandler = vi.fn()
  debugger = Object.assign(new EventEmitter(), { isAttached: () => true, attach: vi.fn(), sendCommand: async () => undefined })
}

vi.mock('electron', () => ({
  app: { getPath: () => '/nowhere', getAppPath: () => '/nowhere' },
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn) },
  session: {
    fromPartition: (p: string) => {
      if (!lookSessions.has(p)) lookSessions.set(p, new FakeSession())
      return lookSessions.get(p)
    }
  }
}))

import type { ForwardedPort } from '@shared/contract-ports'
import { LOOK_DEAD_PROXY, LOOK_WITHDRAW_MS, attachLook, lookAttached, registerLookLive, resetLookLive } from './lookLive'
import { forwardKey, lookPortsSource, setLookPorts, setLookWithdraw, withdrawLookEndpoint } from './server/lookPorts'
import { MacPortForwards } from './server/remote/macPorts'

const BOX = 'env_box000000000000000000'
const MAC = 'env_mac000000000000000000'
const top = { id: 7, mainFrame: 'main' }
const fromTop = { sender: top, senderFrame: 'main' }
const win = { webContents: { id: 7 } } as never

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
  setLookPorts(null)
  setLookWithdraw(null)
  resetLookLive()
  lookSessions.clear()
  handlers.clear()
})

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** A number the kernel just handed out and this test let go. */
const freedPort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })
/** Whether another program could take the number now. */
const takes = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const s = createServer()
    s.once('error', () => resolve(false))
    s.listen({ host: '127.0.0.1', port, exclusive: true }, () => s.close(() => resolve(true)))
  })
/** What a connection to the number gets. */
const answer = (port: number): Promise<'refused' | 'closed' | 'data'> =>
  new Promise((resolve) => {
    const s = connect({ host: '127.0.0.1', port })
    s.once('error', () => resolve('refused'))
    s.once('close', () => resolve('closed'))
    s.once('data', () => resolve('data'))
  })
const freeWithin = async (port: number, ms: number): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20)) if (await takes(port)) return true
  return false
}

/** A Mac holding one forward of a thread's port, and a look of that thread running live at it. */
async function lookAtForward() {
  const mac = new MacPortForwards({
    environmentId: MAC,
    link: () => ({ buffered: () => 0, request: async () => undefined as never }),
    hosts: () => [{ id: BOX, name: 'box', connected: true }],
    enabled: () => true,
    setEnabled: () => {},
    // As server/index.ts wires it.
    release: (forward) => withdrawLookEndpoint(forwardKey(forward.id, forward.macPort)),
    retryMs: 30,
    log: () => {}
  })
  cleanups.push(() => mac.shutdown())
  setLookPorts(lookPortsSource({ rows: () => [], forwards: () => mac.held(), own: () => [], scan: async () => ({ listeners: [], parents: new Map() }) }))
  registerLookLive()
  const offered: ForwardedPort = { id: 'r1', port: await freedPort(), label: '', title: '', sessionId: 's1', runId: null }
  await mac.onPorts(BOX, [offered])
  const macPort = mac.held()[0].macPort
  const ticket = (await handlers.get('look-live:ticket')!(fromTop, `http://localhost:${macPort}/a`, 'dark', 's1')) as { ok: true; src: string; partition: string }
  expect(ticket).toMatchObject({ ok: true, src: `http://127.0.0.1:${macPort}/a` })
  expect(attachLook(7, {}, { src: ticket.src, partition: ticket.partition })).toBe(true)
  const ses = lookSessions.get(ticket.partition)!
  const guest = new FakeGuest(ses)
  expect(lookAttached(win, guest as never)).toBe(true)
  expect(ses.before!(`http://127.0.0.1:${macPort}/app.js`)).toBe(false)
  const ask = (): Promise<unknown> => handlers.get('look-live:ticket')!(fromTop, `http://localhost:${macPort}/a`, 'dark', 's1') as Promise<unknown>
  return { mac, macPort, ses, guest, ask }
}

describe('a forward closing under a live look', () => {
  it('with the cut-off confirmed: the look is closed and cut off first, then the number is free', async () => {
    const { mac, macPort, ses, guest } = await lookAtForward()
    await mac.onPorts(BOX, [])
    expect(guest.closed).toBe(1)
    expect(ses.before!(`http://127.0.0.1:${macPort}/app.js`)).toBe(true)
    expect(ses.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
    expect(ses.shut).toBe(1)
    expect(await takes(macPort)).toBe(true)
  })

  it(
    'with the cut-off STALLED: the look is closed at once, and the number stays the app\'s, answering nothing, for as long as it stalls',
    async () => {
      const { mac, macPort, ses, guest, ask } = await lookAtForward()
      ses.cut = 'stall'
      const closing = mac.onPorts(BOX, [])
      await pause(50)
      // While the first try is still out: the preview is closed, its requests refused, no new look is let in.
      expect(guest.closed).toBe(1)
      expect(ses.before!(`http://127.0.0.1:${macPort}/app.js`)).toBe(true)
      expect(mac.held()).toEqual([])
      expect(await ask()).toMatchObject({ ok: false })
      expect(await takes(macPort)).toBe(false)
      expect(await answer(macPort)).toBe('closed')
      // The try gives up unconfirmed: the forward is over, and the number is still kept.
      await closing
      expect(await takes(macPort)).toBe(false)
      expect(await answer(macPort)).toBe('closed')
      // It is asked again, and stalls again: still kept.
      await pause(LOOK_WITHDRAW_MS + 200)
      expect(await takes(macPort)).toBe(false)
      // Electron answers at last: the next try confirms, and only then is the number let go.
      ses.cut = 'ok'
      expect(await freeWithin(macPort, LOOK_WITHDRAW_MS + 2_000)).toBe(true)
      expect(ses.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
      expect(ses.shut).toBe(1)
    },
    20_000
  )

  it('with the cut-off REFUSED: the same, and the number is let go once a later try is confirmed', async () => {
    const { mac, macPort, ses, guest, ask } = await lookAtForward()
    ses.cut = 'reject'
    await mac.onPorts(BOX, [])
    expect(guest.closed).toBe(1)
    expect(ses.before!(`http://127.0.0.1:${macPort}/app.js`)).toBe(true)
    expect(mac.held()).toEqual([])
    expect(await ask()).toMatchObject({ ok: false })
    // Several tries on, each refused: kept, answering nothing.
    await pause(150)
    expect(await takes(macPort)).toBe(false)
    expect(await answer(macPort)).toBe('closed')
    expect(ses.shut).toBe(0)
    ses.cut = 'ok'
    expect(await freeWithin(macPort, 2_000)).toBe(true)
    expect(ses.shut).toBe(1)
  })

  it('the link dropping under a stalled cut-off keeps the number too, and the app closing lets every number go', async () => {
    const { mac, macPort, ses, guest } = await lookAtForward()
    ses.cut = 'stall'
    mac.linkDown(BOX)
    await pause(50)
    expect(guest.closed).toBe(1)
    expect(await takes(macPort)).toBe(false)
    mac.shutdown()
    expect(await freeWithin(macPort, 1_000)).toBe(true)
  })
})
