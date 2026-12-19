import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LookPort } from './server/lookPorts'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const lookSessions = new Map<string, FakeSession>()
let ports: LookPort[] = []

class FakeSession extends EventEmitter {
  request: ((p: string) => boolean) | null = null
  check: (() => boolean) | null = null
  before: ((url: string) => boolean) | null = null
  proxy: unknown = null
  reloaded = 0
  cleared = 0
  /** Resolves `setProxy`: a test holds it to see that no ticket is answered before the proxy is in force. */
  proxied: Promise<void> = Promise.resolve()
  setProxy = async (config: unknown): Promise<void> => {
    await this.proxied
    this.proxy = config
  }
  forceReloadProxyConfig = async (): Promise<void> => void this.reloaded++
  /** Makes `clearStorageData` fail, for a withdrawal that cannot be confirmed. */
  clearFails = false
  clearStorageData = async (): Promise<void> => {
    this.cleared++
    if (this.clearFails) throw new Error('no storage')
  }
  shut = 0
  closeAllConnections = async (): Promise<void> => void this.shut++
  setPermissionRequestHandler = (fn: (wc: unknown, p: string, done: (ok: boolean) => void) => void): void =>
    void (this.request = (p) => {
      let answer = true
      fn(null, p, (ok) => (answer = ok))
      return answer
    })
  setPermissionCheckHandler = (fn: () => boolean): void => void (this.check = fn)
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
/** The endpoints read anew: a test may change what the next read finds (`nextPorts`). */
let nextPorts: LookPort[] | null = null
const refresh = vi.fn(async (_opts?: { listeners?: boolean }) => {
  if (nextPorts) ports = nextPorts
})
let withdrawer: ((key: string) => Promise<boolean>) | null = null
vi.mock('./server/lookPorts', () => ({
  lookPorts: () => ports,
  refreshLookPorts: (opts?: { listeners?: boolean }) => refresh(opts),
  setLookWithdraw: (fn: ((key: string) => Promise<boolean>) | null) => void (withdrawer = fn)
}))

import {
  LOOK_BLINK_SETTINGS,
  LOOK_CUT_STALL_MS,
  LOOK_DEAD_PROXY,
  LOOK_OFF_FEATURES,
  LOOK_READ_MS,
  LOOK_WITHDRAW_MS,
  LOOK_REVOKE_MS,
  LOOK_TICKET_MS,
  LookTicketStore,
  adoptLookView,
  attachLook,
  hardenLookAttach,
  issueLookTicket,
  lookAddress,
  lookAttached,
  lookNavigationAllowed,
  lookServersOf,
  lookViewGrant,
  lookPartition,
  lookProxy,
  lookRequestAllowed,
  registerLookLive,
  resetLookLive
} from './lookLive'

class FakeGuest extends EventEmitter {
  static next = 100
  id = FakeGuest.next++
  policy = ''
  opens: unknown = null
  commands: { method: string; params: unknown }[] = []
  attached = false
  destroyed = false
  closed = 0
  constructor(readonly session: FakeSession) {
    super()
  }
  isDestroyed = (): boolean => this.destroyed
  close = (): void => {
    this.closed++
    this.destroyed = true
    this.emit('destroyed')
  }
  setWebRTCIPHandlingPolicy = (policy: string): void => void (this.policy = policy)
  setWindowOpenHandler = (fn: (d: { url: string }) => unknown): void => void (this.opens = fn({ url: 'https://example.com' }))
  /** What the debugger does: `attach` may throw, a command may fail. */
  refuseAttach = false
  failing = new Set<string>()
  debugger = Object.assign(new EventEmitter(), {
    isAttached: (): boolean => this.attached,
    attach: (): void => {
      if (this.refuseAttach) throw new Error('Another debugger is already attached')
      this.attached = true
    },
    sendCommand: async (method: string, params?: unknown): Promise<void> => {
      this.commands.push({ method, params })
      if (this.failing.has(method)) throw new Error(`${method} failed`)
    }
  })
  /** The commands of one method, in order. */
  sent = (method: string): unknown[] => this.commands.filter((c) => c.method === method).map((c) => c.params)
  /** Whether a navigation of this kind to `url` is stopped. */
  stopped(kind: 'will-navigate' | 'will-redirect', url: string): boolean {
    let prevented = false
    this.emit(kind, { preventDefault: () => (prevented = true) }, url)
    return prevented
  }
}

const top = { id: 7, mainFrame: 'main' }
const fromTop = { sender: top, senderFrame: 'main' }
const win = { webContents: { id: 7 } } as never
const ROW: LookPort = { port: 5173, host: '127.0.0.1', key: 'row-r1-100', sessionId: 's1' }
const GRANT = { host: '127.0.0.1' as const, port: 5173, key: 'row-r1-100' }
const PART = 'look-live-5173-row_r1_100-v4'
const SRC = 'http://127.0.0.1:5173/a'
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

beforeEach(() => {
  ports = [ROW]
  nextPorts = null
  refresh.mockClear()
  lookSessions.clear()
  resetLookLive()
  vi.useRealTimers()
})
afterEach(() => vi.useRealTimers())

describe("a look's address", () => {
  it("is http(s) on this computer's loopback, with its host and port", () => {
    expect(lookAddress('http://localhost:5173/looks/a?theme=dark')).toEqual({ src: 'http://localhost:5173/looks/a?theme=dark', host: 'localhost', port: 5173 })
    expect(lookAddress('http://127.0.0.1:8080')).toEqual({ src: 'http://127.0.0.1:8080/', host: '127.0.0.1', port: 8080 })
    expect(lookAddress('https://[::1]:3000/x')).toMatchObject({ host: '[::1]', port: 3000 })
    expect(lookAddress('http://localhost')?.port).toBe(80)
  })

  it('is nothing else', () => {
    for (const url of ['https://example.com', 'http://192.168.1.4:5173', 'http://0.0.0.0:5173', 'file:///etc/passwd', 'tempcode-app://renderer', 'javascript:alert(1)', 'http://user:pw@localhost:5173', 'http://localhost.evil.com:5173', '', 5173, null])
      expect(lookAddress(url)).toBeNull()
    expect(lookAddress(`http://localhost:5173/${'a'.repeat(2_100)}`)).toBeNull()
  })
})

describe("a look's session", () => {
  it('is one row, one listener, one port and one family: another row, pid or family on the number is another session', () => {
    expect(lookPartition(GRANT)).toBe(PART)
    expect(lookPartition({ ...GRANT, key: 'row-r2-100' })).not.toBe(PART)
    expect(lookPartition({ ...GRANT, key: 'row-r1-200' })).toBe('look-live-5173-row_r1_200-v4')
    expect(lookPartition({ ...GRANT, host: '[::1]' })).toBe('look-live-5173-row_r1_100-v6')
    expect(lookPartition({ ...GRANT, key: 'fwd-env_a/b:1-5174' })).toBe('look-live-5173-fwd_env_a_b_1_5174-v4')
  })

  it('ends in v4 or v6 alone', () => {
    for (const host of ['127.0.0.1', '[::1]'] as const) expect(lookPartition({ ...GRANT, host })).toMatch(/-v[46]$/)
  })

  it("sends everything but the look's own address and port to a proxy that does not exist, loopback's own bypass taken away", () => {
    expect(lookProxy(GRANT)).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>;127.0.0.1:5173' })
    expect(lookProxy({ ...GRANT, host: '[::1]' }).proxyBypassRules).toBe('<-loopback>;[::1]:5173')
    expect(LOOK_DEAD_PROXY).toMatch(/\.invalid:/)
  })
})

describe('what a look may reach', () => {
  it("is its own address and port, and its page's own data", () => {
    for (const url of ['http://127.0.0.1:5173/', 'http://127.0.0.1:5173/src/main.tsx', 'ws://127.0.0.1:5173/', 'wss://127.0.0.1:5173/hmr', 'data:image/png;base64,AA==', 'blob:http://127.0.0.1:5173/1b2c', 'about:blank'])
      expect(lookRequestAllowed(url, GRANT)).toBe(true)
  })

  it("is nothing else: another port, a name for this computer, the other family, another machine, the web, the app's own schemes", () => {
    for (const url of [
      'http://127.0.0.1:5174/',
      'http://localhost:5173/',
      'http://[::1]:5173/',
      'ws://127.0.0.1:8787/',
      'https://fonts.googleapis.com/css2',
      'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data',
      'http://localhost.evil.com:5173/',
      'tempcode-app://renderer/index.html',
      'file:///etc/passwd',
      'devtools://devtools/bundled/inspector.html',
      'chrome-extension://abc/x.js',
      'not a url'
    ])
      expect(lookRequestAllowed(url, GRANT)).toBe(false)
  })

  it('never navigates its own frame to a data: or blob: page', () => {
    expect(lookNavigationAllowed('http://127.0.0.1:5173/next', GRANT)).toBe(true)
    expect(lookNavigationAllowed('data:text/html,<h1>x</h1>', GRANT)).toBe(false)
    expect(lookNavigationAllowed('blob:http://127.0.0.1:5173/1b2c', GRANT)).toBe(false)
    expect(lookNavigationAllowed('http://127.0.0.1:5174/', GRANT)).toBe(false)
  })
})

describe('a ticket', () => {
  it("is given for the look's own thread's dev server alone, at the listener's literal address, naming what vouches for it", () => {
    const store = new LookTicketStore({ ports: () => [ROW, { port: 6006, host: '[::1]', key: 'fwd-box-1-6006', sessionId: 's1' }] })
    expect(store.issue(7, 'http://localhost:5173/a?x=1', 'dark', 's1')).toMatchObject({ src: 'http://127.0.0.1:5173/a?x=1', partition: PART, host: '127.0.0.1', port: 5173, key: 'row-r1-100', scheme: 'dark' })
    expect(store.issue(7, 'http://localhost:6006/b', 'light', 's1')).toMatchObject({ src: 'http://[::1]:6006/b', host: '[::1]', partition: 'look-live-6006-fwd_box_1_6006-v6' })
    // A name the address used, or another literal, is the listener's own literal in the grant.
    expect(store.grantFor('http://[::1]:5173/a', 's1')).toMatchObject({ host: '127.0.0.1', src: 'http://127.0.0.1:5173/a' })
    expect(store.issue(7, 'http://localhost:9999/a', 'dark', 's1')).toBe("No dev server of this look's thread is running on that port.")
    expect(store.issue(7, 'https://example.com/', 'dark', 's1')).toBe('Only a look running on this computer opens here.')
  })

  it("is not given for another thread's server on the same port, nor with no thread named", () => {
    const store = new LookTicketStore({ ports: () => [ROW] })
    const refused = "No dev server of this look's thread is running on that port."
    expect(store.issue(7, SRC, 'dark', 's2')).toBe(refused)
    expect(store.issue(7, SRC, 'dark', undefined)).toBe(refused)
    expect(store.issue(7, SRC, 'dark', '')).toBe(refused)
    expect(store.issue(7, SRC, 'dark', 42)).toBe(refused)
  })

  it('is never given for the dev renderer, the one origin the local server trusts', () => {
    const store = new LookTicketStore({ ports: () => [ROW], devRenderer: 'http://localhost:5173' })
    expect(typeof store.issue(7, 'http://localhost:5173/', 'light', 's1')).toBe('string')
    expect(typeof store.issue(7, 'http://127.0.0.1:5173/', 'light', 's1')).toBe('string')
  })

  it('is good once, for its window, its exact address and session, for ten seconds', () => {
    let now = 1_000
    const store = new LookTicketStore({ ports: () => [ROW] }, () => now)
    store.issue(7, 'http://localhost:5173/a', 'dark', 's1')
    expect(store.take(8, SRC, PART)).toBeNull()
    expect(store.take(7, 'http://127.0.0.1:5173/b', PART)).toBeNull()
    // The name the view asked with is not the ticket's address.
    expect(store.take(7, 'http://localhost:5173/a', PART)).toBeNull()
    expect(store.take(7, SRC, 'look-live-5173-row_r2_100-v4')).toBeNull()
    expect(store.take(7, SRC, PART)?.scheme).toBe('dark')
    expect(store.take(7, SRC, PART)).toBeNull()
    store.issue(7, SRC, 'sepia', 's1')
    now += LOOK_TICKET_MS + 1
    expect(store.take(7, SRC, PART)).toBeNull()
  })

  it('dies with its listener: the same row with a new pid, or a server on the other family, is another grant', () => {
    let live: LookPort[] = [ROW]
    const store = new LookTicketStore({ ports: () => live })
    store.issue(7, SRC, 'dark', 's1')
    live = [{ ...ROW, key: 'row-r1-200' }]
    expect(store.take(7, SRC, PART)).toBeNull()
    expect(store.issue(7, SRC, 'dark', 's1')).toMatchObject({ partition: 'look-live-5173-row_r1_200-v4' })
    expect(store.alive({ ...GRANT, key: 'row-r1-200' })).toBe(true)
    expect(store.alive({ ...GRANT, key: 'row-r1-200', host: '[::1]' })).toBe(false)
    expect(store.alive({ ...GRANT, key: 'row-r1-200', port: 5174 })).toBe(false)
  })

  it('is refused to a frame inside the window', () => {
    const store = new LookTicketStore({ ports: () => [ROW] })
    expect(issueLookTicket(store, { sender: top, senderFrame: 'an iframe' }, SRC, 'light', 's1')).toBe('Only the window itself can open a look.')
    expect(typeof issueLookTicket(store, fromTop, SRC, 'light', 's1')).toBe('object')
  })
})

describe('the attach', () => {
  it("drops what the page asked for and takes the ticket's session and address; the session preload runs in every frame, no picker", () => {
    const prefs: Record<string, unknown> = { preload: '/evil.js', nodeIntegration: true, sandbox: false, contextIsolation: false, webSecurity: false, enableBlinkFeatures: 'X', disableBlinkFeatures: '' }
    const params: Record<string, string> = { src: SRC, partition: PART, preload: 'file:///evil.js', nodeintegration: 'true', allowpopups: 'true', disablewebsecurity: 'true', webpreferences: 'sandbox=no', useragent: 'x', blinkfeatures: 'A', disableblinkfeatures: 'B' }
    hardenLookAttach(prefs, params, { src: SRC, partition: PART })
    expect(prefs).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, nodeIntegrationInWorker: false, webSecurity: true, webviewTag: false, disablePopups: true, partition: PART, disableBlinkFeatures: LOOK_OFF_FEATURES })
    expect(prefs.preload).toBeUndefined()
    expect(prefs.enableBlinkFeatures).toBeUndefined()
    expect(params).toEqual({ src: SRC, partition: PART })
    expect(LOOK_OFF_FEATURES).toContain('FileSystemAccess')
    expect(LOOK_BLINK_SETTINGS).toBe('dnsPrefetchingEnabled=false')
  })

  it('reads the endpoints anew before it answers, and answers no ticket before the session is held to its origin', async () => {
    registerLookLive()
    const ticket = handlers.get('look-live:ticket')!
    let release!: () => void
    const held = new FakeSession()
    held.proxied = new Promise<void>((ok) => (release = ok))
    lookSessions.set(PART, held)
    // The row's server came up just now: only the fresh read knows it.
    ports = []
    nextPorts = [ROW]
    let answered: unknown = null
    const asking = (ticket(fromTop, 'http://localhost:5173/a', 'dark', 's1') as Promise<unknown>).then((answer) => (answered = answer))
    await flush()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(answered).toBeNull()
    expect(held.proxy).toBeNull()
    release()
    await asking
    expect(answered).toEqual({ ok: true, src: SRC, partition: PART })
    expect(held.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>;127.0.0.1:5173' })
    expect(held.reloaded).toBe(1)
  })

  it("answers no ticket for another thread's server, or with no thread named", async () => {
    registerLookLive()
    const ticket = handlers.get('look-live:ticket')!
    expect(await ticket(fromTop, SRC, 'dark', 's2')).toEqual({ ok: false, error: "No dev server of this look's thread is running on that port." })
    expect(await ticket(fromTop, SRC, 'dark')).toMatchObject({ ok: false })
    expect(lookSessions.size).toBe(0)
  })

  it('lets a guest through only on a ticket, on a session held to its origin, and takes every file chooser at attach', async () => {
    registerLookLive()
    const ticket = handlers.get('look-live:ticket')!
    expect(attachLook(7, {}, { src: SRC, partition: PART })).toBe(false)
    expect(await ticket(fromTop, SRC, 'dark', 's1')).toEqual({ ok: true, src: SRC, partition: PART })
    const prefs: Record<string, unknown> = {}
    expect(attachLook(7, prefs, { src: SRC, partition: PART })).toBe(true)
    expect(prefs.sandbox).toBe(true)

    const ses = lookSessions.get(PART)!
    expect(ses.before!('http://127.0.0.1:5173/x.js')).toBe(false)
    expect(ses.before!('https://example.com/x.js')).toBe(true)
    expect(ses.before!('http://127.0.0.1:8787/')).toBe(true)
    expect(ses.before!('http://localhost:5173/')).toBe(true)
    expect(ses.request!('media')).toBe(false)
    expect(ses.request!('clipboard-sanitized-write')).toBe(false)
    expect(ses.check!()).toBe(false)
    let stopped = false
    ses.emit('will-download', { preventDefault: () => (stopped = true) })
    expect(stopped).toBe(true)

    const guest = new FakeGuest(ses)
    expect(lookAttached(win, guest as never)).toBe(true)
    await flush()
    expect(guest.attached).toBe(true)
    expect(guest.closed).toBe(0)
    // The file chooser is the debugger's before the page can open one.
    const order = guest.commands.map((c) => c.method).filter((m) => m.startsWith('Page.'))
    expect(order).toEqual(['Page.enable', 'Page.setInterceptFileChooserDialog'])
    expect(guest.sent('Page.setInterceptFileChooserDialog')).toEqual([{ enabled: true }])
    expect(guest.policy).toBe('disable_non_proxied_udp')
    expect(guest.opens).toEqual({ action: 'deny' })
    expect(guest.stopped('will-navigate', 'https://example.com/')).toBe(true)
    expect(guest.stopped('will-redirect', 'http://127.0.0.1:9000/')).toBe(true)
    expect(guest.stopped('will-navigate', 'http://localhost:5173/b')).toBe(true)
    expect(guest.stopped('will-navigate', 'http://127.0.0.1:5173/b')).toBe(false)
    let nested = false
    guest.emit('will-attach-webview', { preventDefault: () => (nested = true) })
    expect(nested).toBe(true)
    // The ticket's theme is the page's from the start.
    const media = (value: string) => ({ features: [{ name: 'prefers-color-scheme', value }] })
    expect(guest.sent('Emulation.setEmulatedMedia')).toEqual([media('dark')])

    // The theme switch reaches the window's own guest alone.
    const scheme = handlers.get('look-live:scheme')!
    await scheme({ sender: { id: 8 } }, guest.id, 'light')
    expect(guest.sent('Emulation.setEmulatedMedia')).toHaveLength(1)
    await scheme({ sender: { id: 7 } }, guest.id, 'sepia')
    expect(guest.sent('Emulation.setEmulatedMedia')).toHaveLength(1)
    await scheme({ sender: { id: 7 } }, guest.id, 'light')
    expect(guest.sent('Emulation.setEmulatedMedia').at(-1)).toEqual(media('light'))
    // With no debugger held the switch sends nothing.
    guest.attached = false
    await scheme({ sender: { id: 7 } }, guest.id, 'dark')
    expect(guest.sent('Emulation.setEmulatedMedia')).toHaveLength(2)
    guest.attached = true
    guest.emit('destroyed')
    await scheme({ sender: { id: 7 } }, guest.id, 'dark')
    expect(guest.sent('Emulation.setEmulatedMedia')).toHaveLength(2)
  })

  const attached = async (): Promise<FakeGuest> => {
    registerLookLive()
    // The ticket's own partition: one asked after a cut is a fresh session, never the base name (I R7-S5).
    const t = (await handlers.get('look-live:ticket')!(fromTop, SRC, 'dark', 's1')) as { src: string; partition: string }
    attachLook(7, {}, { src: t.src, partition: t.partition })
    return new FakeGuest(lookSessions.get(t.partition)!)
  }

  it('closes a guest whose debugger cannot be held', async () => {
    const guest = await attached()
    guest.refuseAttach = true
    expect(lookAttached(win, guest as never)).toBe(true)
    expect(guest.closed).toBe(1)
    expect(guest.commands).toEqual([])
  })

  it('closes a guest whose debugger is taken from it', async () => {
    const guest = await attached()
    lookAttached(win, guest as never)
    await flush()
    expect(guest.closed).toBe(0)
    guest.debugger.emit('detach', {}, 'target closed')
    expect(guest.closed).toBe(1)
  })

  it.each(['Page.enable', 'Page.setInterceptFileChooserDialog'])('closes a guest when %s fails', async (method) => {
    const guest = await attached()
    guest.failing.add(method)
    lookAttached(win, guest as never)
    await flush()
    expect(guest.closed).toBe(1)
  })

  it("gives each guest its own ticket's theme, whatever order two sessions attach in", async () => {
    ports = [ROW, { port: 6006, host: '127.0.0.1', key: 'row-r9-300', sessionId: 's1' }]
    registerLookLive()
    const ticket = handlers.get('look-live:ticket')!
    await ticket(fromTop, SRC, 'dark', 's1')
    await ticket(fromTop, 'http://localhost:6006/b', 'light', 's1')
    const other = 'look-live-6006-row_r9_300-v4'
    expect(attachLook(7, {}, { src: SRC, partition: PART })).toBe(true)
    expect(attachLook(7, {}, { src: 'http://127.0.0.1:6006/b', partition: other })).toBe(true)
    const second = new FakeGuest(lookSessions.get(other)!)
    const first = new FakeGuest(lookSessions.get(PART)!)
    lookAttached(win, second as never)
    lookAttached(win, first as never)
    expect(first.sent('Emulation.setEmulatedMedia')).toEqual([{ features: [{ name: 'prefers-color-scheme', value: 'dark' }] }])
    expect(second.sent('Emulation.setEmulatedMedia')).toEqual([{ features: [{ name: 'prefers-color-scheme', value: 'light' }] }])
  })

  it("reads the endpoints anew, listeners and all, then closes a guest whose listener is not the one that vouched (same row, new pid), and clears its session", async () => {
    vi.useFakeTimers()
    const guest = await attached()
    const ses = lookSessions.get(PART)!
    lookAttached(win, guest as never)
    refresh.mockClear()
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(guest.closed).toBe(0)
    expect(refresh).toHaveBeenCalledWith({ listeners: true })
    // The server restarted under the same row: only the fresh read sees the new pid.
    nextPorts = [{ ...ROW, key: 'row-r1-200' }]
    expect(guest.closed).toBe(0)
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    expect(guest.closed).toBe(1)
    expect(ses.cleared).toBe(1)
    // Its session's way to the port goes with the frame: a worker that outlives the guest reaches nothing.
    expect(ses.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
    expect(ses.shut).toBe(1)
    expect(ses.before!('http://127.0.0.1:5173/sw.js')).toBe(true)
    // The old session takes no new guest; the new listener's ticket is another session.
    expect(attachLook(7, {}, { src: SRC, partition: PART })).toBe(false)
    expect(await handlers.get('look-live:ticket')!(fromTop, SRC, 'dark', 's1')).toMatchObject({ partition: 'look-live-5173-row_r1_200-v4' })
  })

  it("follows a session after its last guest closed: it is cut off once no guest has used it for a sweep, and a cut-off that fails is tried again", async () => {
    vi.useFakeTimers()
    const guest = await attached()
    const ses = lookSessions.get(PART)!
    lookAttached(win, guest as never)
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    // He leaves the stage: the last guest goes, its service worker may live on. The first cut fails.
    guest.close()
    const proxied = ses.setProxy
    let refusals = 1
    ses.setProxy = async (config: unknown) => {
      if (refusals-- > 0) throw new Error('the network service is busy')
      return proxied(config)
    }
    // One sweep finds it with no guest; the next cuts it off, and that cut fails.
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(ses.shut).toBe(0)
    expect(refusals).toBe(0)
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    // Tried again: no way through, its connections closed, every request refused.
    expect(ses.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
    expect(ses.shut).toBe(1)
    expect(ses.before!('http://127.0.0.1:5173/sw.js')).toBe(true)
    // Its server goes later: nothing is left to reach it. A ticket asked again makes a fresh session: a partition a
    // cut has touched is never granted again (I R7-S5).
    nextPorts = []
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 3)
    expect(ses.shut).toBe(1)
    nextPorts = [ROW]
    const again = (await handlers.get('look-live:ticket')!(fromTop, SRC, 'dark', 's1')) as { ok: boolean; partition: string }
    expect(again).toMatchObject({ ok: true })
    expect(again.partition).not.toBe(PART)
    expect(lookSessions.get(again.partition)!.before!('http://127.0.0.1:5173/')).toBe(false)
    expect(ses.before!('http://127.0.0.1:5173/')).toBe(true)
  })

  it('closes a guest at a row when the endpoints cannot be read: a read that fails, and one that never comes back', async () => {
    vi.useFakeTimers()
    const failed = await attached()
    lookAttached(win, failed as never)
    refresh.mockRejectedValueOnce(new Error('no scan'))
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    expect(failed.closed).toBe(1)

    const hung = await attached()
    lookAttached(win, hung as never)
    refresh.mockImplementationOnce(() => new Promise<void>(() => {}))
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    expect(hung.closed).toBe(0)
    await vi.advanceTimersByTimeAsync(LOOK_READ_MS)
    expect(hung.closed).toBe(1)
  })

  it("answers whether an address is live at its own thread's endpoint here: a forward's number on this computer, not the number on its host", async () => {
    const FWD: LookPort = { port: 5181, host: '127.0.0.1', key: 'fwd-box-1-5181', sessionId: 's1' }
    ports = [FWD]
    registerLookLive()
    const reachable = handlers.get('look-live:reachable')!
    expect(await reachable(fromTop, 'http://localhost:5181/a', 's1')).toBe(true)
    // The look was pinned at 5173 on its host; this Mac forwards it at 5181. 5173 here is no endpoint of its thread.
    expect(await reachable(fromTop, 'http://localhost:5173/a', 's1')).toBe(false)
    expect(await reachable(fromTop, 'http://localhost:5181/a', 'someone-else')).toBe(false)
  })

  it("a forward's release while the sweep's cut-off of its session is unconfirmed answers only once that cut-off is", async () => {
    vi.useFakeTimers()
    const FWD: LookPort = { port: 5174, host: '127.0.0.1', key: 'fwd-box-1-5174', sessionId: 's1' }
    ports = [FWD]
    registerLookLive()
    const answer = (await handlers.get('look-live:ticket')!(fromTop, 'http://localhost:5174/', 'dark', 's1')) as { partition: string }
    attachLook(7, {}, { src: 'http://127.0.0.1:5174/', partition: answer.partition })
    const ses = lookSessions.get(answer.partition)!
    const guest = new FakeGuest(ses)
    lookAttached(win, guest as never)
    // He leaves the stage; the sweep's cut-off of the idle session fails.
    guest.close()
    const proxied = ses.setProxy
    let refusals = 1
    ses.setProxy = async (config: unknown) => {
      if (refusals-- > 0) throw new Error('the network service is busy')
      return proxied(config)
    }
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(refusals).toBe(0)
    expect(ses.shut).toBe(0)
    // The link drops: the forward's release takes that cut-off as its own and answers yes only once it is done.
    vi.useRealTimers()
    expect(await withdrawer!('fwd-box-1-5174')).toBe(true)
    expect(ses.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
    expect(ses.shut).toBe(1)
  })

  it("a forward's release after the sweep's cut-off cleared its proxy and connections waits for its storage clear too, and does it again where it failed (I R5-S6)", async () => {
    vi.useFakeTimers()
    const FWD: LookPort = { port: 5174, host: '127.0.0.1', key: 'fwd-box-1-5174', sessionId: 's1' }
    ports = [FWD]
    registerLookLive()
    const answer = (await handlers.get('look-live:ticket')!(fromTop, 'http://localhost:5174/', 'dark', 's1')) as { partition: string }
    attachLook(7, {}, { src: 'http://127.0.0.1:5174/', partition: answer.partition })
    const ses = lookSessions.get(answer.partition)!
    const guest = new FakeGuest(ses)
    lookAttached(win, guest as never)
    // He leaves the stage; the sweep's cut-off goes through the proxy and the connections, and its storage clear
    // has not answered.
    guest.close()
    let clear!: (ok: boolean) => void
    const clearing = new Promise<boolean>((done) => (clear = done))
    const clearAgain = ses.clearStorageData
    ses.clearStorageData = async () => {
      ses.cleared++
      if (!(await clearing)) throw new Error('the clear was refused')
    }
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(ses.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
    expect(ses.shut).toBe(1)
    expect(ses.cleared).toBe(1)
    // The link drops: the release waits on that clear, and answers no sooner.
    vi.useRealTimers()
    let released: boolean | null = null
    const release = withdrawer!('fwd-box-1-5174').then((ok) => (released = ok))
    await new Promise((r) => setTimeout(r, 10))
    expect(released).toBeNull()
    // Electron refuses the clear: the release does the cut again, its own clear confirmed, before the number goes.
    ses.clearStorageData = clearAgain
    clear(false)
    await release
    expect(released).toBe(true)
    expect(ses.cleared).toBe(2)
  })

  it('a second sweep joins a cut whose storage clear is still pending: one cut in flight per session (I R6-S4)', async () => {
    vi.useFakeTimers()
    const guest = await attached()
    const ses = lookSessions.get(PART)!
    lookAttached(win, guest as never)
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    // He leaves the stage; Electron is slow to clear the storage.
    guest.close()
    let clear!: () => void
    const clearing = new Promise<void>((done) => (clear = done))
    ses.clearStorageData = async () => {
      ses.cleared++
      await clearing
    }
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(ses.shut).toBe(1)
    expect(ses.cleared).toBe(1)
    // Two more sweeps pass while the clear is pending: they join the one cut, starting nothing new.
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(ses.shut).toBe(1)
    expect(ses.cleared).toBe(1)
    // The clear confirms: the cut is over, and the next sweep starts nothing either.
    clear()
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    expect(ses.cleared).toBe(1)
    expect(ses.shut).toBe(1)
  })

  it("a release that timed out keeps the one cut: the next release joins it instead of starting another (I R6-S4)", async () => {
    vi.useFakeTimers()
    const FWD: LookPort = { port: 5174, host: '127.0.0.1', key: 'fwd-box-1-5174', sessionId: 's1' }
    ports = [FWD]
    registerLookLive()
    const answer = (await handlers.get('look-live:ticket')!(fromTop, 'http://localhost:5174/', 'dark', 's1')) as { partition: string }
    attachLook(7, {}, { src: 'http://127.0.0.1:5174/', partition: answer.partition })
    const ses = lookSessions.get(answer.partition)!
    const guest = new FakeGuest(ses)
    lookAttached(win, guest as never)
    // He leaves the stage; the sweep's cut reaches the storage clear, which does not answer.
    guest.close()
    let clear!: () => void
    const clearing = new Promise<void>((done) => (clear = done))
    ses.clearStorageData = async () => {
      ses.cleared++
      await clearing
    }
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(ses.cleared).toBe(1)
    // The release waits on that cut and times out: not confirmed, the number stays bound.
    let first: boolean | null = null
    void withdrawer!('fwd-box-1-5174').then((ok) => (first = ok))
    await vi.advanceTimersByTimeAsync(LOOK_WITHDRAW_MS + 1)
    expect(first).toBe(false)
    expect(ses.cleared).toBe(1)
    // Asked again while the old clear is still in flight: it joins that very cut, starting no second clear.
    let second: boolean | null = null
    void withdrawer!('fwd-box-1-5174').then((ok) => (second = ok))
    await vi.advanceTimersByTimeAsync(1)
    expect(second).toBeNull()
    expect(ses.cleared).toBe(1)
    // The clear confirms: the release answers yes, with the one cut's work and no other.
    clear()
    await vi.advanceTimersByTimeAsync(1)
    expect(second).toBe(true)
    expect(ses.cleared).toBe(1)
    expect(ses.shut).toBe(1)
  })

  it('a reopen while the old clear is still in flight takes a fresh session at once: the ticket attaches across sweeps, and the old cut touches only the old session (I R7-S4)', async () => {
    vi.useFakeTimers()
    const guest = await attached()
    const ses = lookSessions.get(PART)!
    lookAttached(win, guest as never)
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    guest.close()
    let clear!: () => void
    const clearing = new Promise<void>((done) => (clear = done))
    ses.clearStorageData = async () => {
      ses.cleared++
      await clearing
    }
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(ses.cleared).toBe(1)
    // He returns to the stage: the ticket answers at once, on a fresh session, never the one being cut.
    let answered: { ok: boolean; partition: string } | null = null
    void (handlers.get('look-live:ticket')!(fromTop, SRC, 'dark', 's1') as Promise<{ ok: boolean; partition: string }>).then((a) => (answered = a))
    await vi.advanceTimersByTimeAsync(1)
    expect(answered).toMatchObject({ ok: true })
    expect(answered!.partition).not.toBe(PART)
    const fresh = lookSessions.get(answered!.partition)!
    expect(fresh.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>;127.0.0.1:5173' })
    // The ticket attaches; sweeps pass while the old clear is still pending; the new guest stands.
    expect(attachLook(7, {}, { src: SRC, partition: answered!.partition })).toBe(true)
    const guest2 = new FakeGuest(fresh)
    expect(lookAttached(win, guest2 as never)).toBe(true)
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(guest2.closed).toBe(0)
    expect(fresh.before!('http://127.0.0.1:5173/a.js')).toBe(false)
    // The old cut finishes on the old session alone.
    clear()
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    expect(fresh.cleared).toBe(0)
    expect(ses.cleared).toBe(1)
    expect(guest2.closed).toBe(0)
  })

  it('a stalled cut that answers late only ever touches its own old session: the reopened look keeps its state (I R7-S5)', async () => {
    vi.useFakeTimers()
    const guest = await attached()
    const ses = lookSessions.get(PART)!
    lookAttached(win, guest as never)
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    guest.close()
    // Electron's first connection-close call stalls past the bound; the retry after the bound succeeds.
    let finishShut!: () => void
    const stalled = new Promise<void>((done) => (finishShut = done))
    const shutAgain = ses.closeAllConnections
    ses.closeAllConnections = async () => {
      ses.shut++
      await stalled
    }
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(ses.shut).toBe(1)
    ses.closeAllConnections = shutAgain
    await vi.advanceTimersByTimeAsync(LOOK_CUT_STALL_MS + LOOK_REVOKE_MS * 2)
    expect(ses.cleared).toBe(1)
    // He returns: a fresh session, never the one a cut has touched.
    const again = (await handlers.get('look-live:ticket')!(fromTop, SRC, 'dark', 's1')) as { partition: string }
    expect(again.partition).not.toBe(PART)
    const fresh = lookSessions.get(again.partition)!
    expect(attachLook(7, {}, { src: SRC, partition: again.partition })).toBe(true)
    const guest2 = new FakeGuest(fresh)
    expect(lookAttached(win, guest2 as never)).toBe(true)
    // The stalled first call answers at last: its continuation clears the old session alone; the new guest is whole.
    finishShut()
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    expect(fresh.cleared).toBe(0)
    expect(guest2.closed).toBe(0)
    expect(fresh.before!('http://127.0.0.1:5173/x.js')).toBe(false)
  })

  it("withdraws a forward's looks before its number is let go: requests refused, guests closed, no way through the proxy, connections closed", async () => {
    const FWD: LookPort = { port: 5174, host: '127.0.0.1', key: 'fwd-box-1-5174', sessionId: 's1' }
    ports = [FWD, ROW]
    registerLookLive()
    const answer = (await handlers.get('look-live:ticket')!(fromTop, 'http://localhost:5174/', 'dark', 's1')) as { partition: string }
    attachLook(7, {}, { src: 'http://127.0.0.1:5174/', partition: answer.partition })
    const ses = lookSessions.get(answer.partition)!
    const guest = new FakeGuest(ses)
    lookAttached(win, guest as never)
    // A look at a row of this host is not this forward's, and stays.
    const other = await attached()
    lookAttached(win, other as never)
    expect(ses.before!('http://127.0.0.1:5174/app.js')).toBe(false)

    expect(await withdrawer!('fwd-box-1-5174')).toBe(true)
    expect(guest.closed).toBe(1)
    expect(other.closed).toBe(0)
    expect(ses.before!('http://127.0.0.1:5174/app.js')).toBe(true)
    expect(ses.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
    expect(ses.shut).toBe(1)
    // Cleared once, awaited, as the last step of the cut.
    expect(ses.cleared).toBe(1)
    // Nothing ran at another forward: confirmed at once.
    expect(await withdrawer!('fwd-box-9-9999')).toBe(true)
    // Its old ticket's session takes no guest.
    expect(attachLook(7, {}, { src: 'http://127.0.0.1:5174/', partition: answer.partition })).toBe(false)

    // The same forward bound anew is a fresh session: a partition a cut has touched is never granted again (I R7-S5),
    // and the old one stays shut.
    const again = (await handlers.get('look-live:ticket')!(fromTop, 'http://localhost:5174/', 'dark', 's1')) as { partition: string }
    expect(again.partition).not.toBe(answer.partition)
    const fresh = lookSessions.get(again.partition)!
    expect(fresh.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>;127.0.0.1:5174' })
    expect(fresh.before!('http://127.0.0.1:5174/app.js')).toBe(false)
    expect(ses.before!('http://127.0.0.1:5174/app.js')).toBe(true)
  })

  it('a withdrawal is not confirmed while a step of the cut fails, and is tried again on the session it left', async () => {
    const FWD: LookPort = { port: 5174, host: '127.0.0.1', key: 'fwd-box-1-5174', sessionId: 's1' }
    ports = [FWD]
    registerLookLive()
    const answer = (await handlers.get('look-live:ticket')!(fromTop, 'http://localhost:5174/', 'dark', 's1')) as { partition: string }
    const ses = lookSessions.get(answer.partition)!
    ses.clearFails = true
    expect(await withdrawer!('fwd-box-1-5174')).toBe(false)
    // Its requests are refused all the same, and it is asked again though no session is live any more.
    expect(ses.before!('http://127.0.0.1:5174/app.js')).toBe(true)
    expect(await withdrawer!('fwd-box-1-5174')).toBe(false)
    ses.clearFails = false
    const shutBefore = ses.shut
    expect(await withdrawer!('fwd-box-1-5174')).toBe(true)
    expect(ses.shut).toBe(shutBefore + 1)
    expect(await withdrawer!('fwd-box-1-5174')).toBe(true)
    expect(ses.shut).toBe(shutBefore + 1)
  })

  it("a withdrawal does not wait for ever on a session's proxy, and says it is not confirmed", async () => {
    vi.useFakeTimers()
    const FWD: LookPort = { port: 5174, host: '127.0.0.1', key: 'fwd-box-1-5174', sessionId: 's1' }
    ports = [FWD]
    registerLookLive()
    const answer = (await handlers.get('look-live:ticket')!(fromTop, 'http://localhost:5174/', 'dark', 's1')) as { partition: string }
    const ses = lookSessions.get(answer.partition)!
    ses.proxied = new Promise<void>(() => {})
    let done: boolean | null = null
    void withdrawer!('fwd-box-1-5174').then((confirmed) => (done = confirmed))
    await vi.advanceTimersByTimeAsync(LOOK_WITHDRAW_MS - 1)
    expect(done).toBeNull()
    await vi.advanceTimersByTimeAsync(2)
    expect(done).toBe(false)
    expect(ses.before!('http://127.0.0.1:5174/app.js')).toBe(true)
  })

  it("does not ask for the host's listeners when every guest runs at a forward", async () => {
    vi.useFakeTimers()
    const FWD: LookPort = { port: 5174, host: '127.0.0.1', key: 'fwd-box-1-5174', sessionId: 's1' }
    ports = [FWD]
    registerLookLive()
    const answer = (await handlers.get('look-live:ticket')!(fromTop, 'http://localhost:5174/', 'dark', 's1')) as { partition: string }
    attachLook(7, {}, { src: 'http://127.0.0.1:5174/', partition: answer.partition })
    lookAttached(win, new FakeGuest(lookSessions.get(answer.partition)!) as never)
    refresh.mockClear()
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    expect(refresh).toHaveBeenCalledWith({ listeners: false })
  })

  it('holds no guest on a session whose row went between the attach and the guest', async () => {
    const guest = await attached()
    ports = []
    expect(lookAttached(win, guest as never)).toBe(true)
    expect(guest.closed).toBe(1)
    expect(guest.policy).toBe('')
  })

  it("is no look's guest on any other session", () => {
    expect(lookAttached(win, new FakeGuest(new FakeSession()) as never)).toBe(false)
  })
})

/** The in-app browser's pages (src/main/server/browser/): views, not guests, in the very same fence. */
describe("a browser page in the look's fence", () => {
  it("is granted only its own thread's dev server, at the listener's literal address, on a session already held to that origin", async () => {
    const grant = await lookViewGrant('http://localhost:5173/a', 's1')
    expect(grant).toEqual({ src: SRC, partition: PART, grant: GRANT })
    expect(refresh).toHaveBeenCalled()
    const ses = lookSessions.get(PART)!
    expect(ses.proxy).toEqual(lookProxy(GRANT))
    expect(ses.before!('http://127.0.0.1:5173/x.js')).toBe(false)
    for (const url of ['https://example.com/', 'http://127.0.0.1:8787/', 'http://localhost:5173/', 'tempcode-app://renderer/', 'file:///etc/passwd']) expect(ses.before!(url), url).toBe(true)
    expect(ses.request!('media')).toBe(false)
    expect(ses.check!()).toBe(false)
    let stopped = false
    ses.emit('will-download', { preventDefault: () => (stopped = true) })
    expect(stopped).toBe(true)
  })

  it("is refused another thread's server, a port no thread's server holds, the open web and a page of the app", async () => {
    for (const [url, thread] of [['http://localhost:5173/', 's2'], ['http://localhost:9999/', 's1'], ['https://example.com/', 's1'], ['tempcode-app://renderer/', 's1'], ['http://localhost:5173/', '']] as const)
      expect(typeof (await lookViewGrant(url, thread)), `${url} for ${thread}`).toBe('string')
    expect(lookSessions.size).toBe(0)
  })

  it("lists a thread's own servers, never another thread's", async () => {
    ports = [ROW, { ...ROW, port: 6006, key: 'row-r2-101' }, { ...ROW, port: 3000, key: 'row-r3-102', sessionId: 's2' }]
    expect(await lookServersOf('s1')).toEqual([5173, 6006])
    expect(await lookServersOf('s2')).toEqual([3000])
    expect(await lookServersOf('nobody')).toEqual([])
  })

  it('is fenced as a guest is: no popup, no way off its origin, every file chooser taken, its debugger held', async () => {
    const grant = (await lookViewGrant('http://localhost:5173/a', 's1')) as { partition: string }
    const page = new FakeGuest(lookSessions.get(grant.partition)!)
    expect(adoptLookView(page as never, GRANT, PART, 'dark')).toBe(true)
    await flush()
    expect(page.attached).toBe(true)
    expect(page.policy).toBe('disable_non_proxied_udp')
    expect(page.opens).toEqual({ action: 'deny' })
    expect(page.stopped('will-navigate', 'https://example.com/')).toBe(true)
    expect(page.stopped('will-redirect', 'http://127.0.0.1:8787/')).toBe(true)
    expect(page.stopped('will-navigate', 'http://127.0.0.1:5173/next')).toBe(false)
    expect(page.sent('Page.setInterceptFileChooserDialog')).toEqual([{ enabled: true }])
    expect(page.sent('Emulation.setEmulatedMedia')).toEqual([{ features: [{ name: 'prefers-color-scheme', value: 'dark' }] }])
    // another debugger on the page takes ours: the page is closed
    page.debugger.emit('detach')
    expect(page.closed).toBe(1)
  })

  it("is not adopted on a session that is no look's, on another grant's, or when its debugger cannot be held", async () => {
    await lookViewGrant('http://localhost:5173/a', 's1')
    expect(adoptLookView(new FakeGuest(new FakeSession()) as never, GRANT, PART, null)).toBe(false)
    expect(adoptLookView(new FakeGuest(lookSessions.get(PART)!) as never, GRANT, 'look-live-9999-row_x-v4', null)).toBe(false)
    const held = new FakeGuest(lookSessions.get(PART)!)
    held.refuseAttach = true
    expect(adoptLookView(held as never, GRANT, PART, null)).toBe(false)
    expect(held.commands).toEqual([])
  })

  it('is closed by the sweep once its listener is not the one that vouched for it', async () => {
    vi.useFakeTimers()
    await lookViewGrant('http://localhost:5173/a', 's1')
    const page = new FakeGuest(lookSessions.get(PART)!)
    expect(adoptLookView(page as never, GRANT, PART, null)).toBe(true)
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS * 2)
    expect(page.closed).toBe(0)
    nextPorts = [{ ...ROW, key: 'row-r1-200' }]
    await vi.advanceTimersByTimeAsync(LOOK_REVOKE_MS)
    expect(page.closed).toBe(1)
    expect(lookSessions.get(PART)!.proxy).toEqual({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
  })
})
