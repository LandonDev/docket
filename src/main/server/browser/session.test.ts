import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A page's session and its fence, with Electron stood in: which session a thread's pages use, and every refusal the
 * session and the page are given. The rules themselves are fence.ts's (fence.test.ts); the proxy's are socks.test.ts's;
 * the real thing is the Mac proof's (docs/agents/browser-b2-handoff.md).
 */

class FakeSession extends EventEmitter {
  proxy: { proxyRules?: string; proxyBypassRules?: string } | null = null
  agent = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Docket/1.0.538 Chrome/142.0.0.0 Electron/39.2.6 Safari/537.36'
  request: ((wc: { id: number } | null, permission: string, done: (ok: boolean) => void) => void) | null = null
  check: ((wc: { id: number } | null, permission: string) => boolean) | null = null
  device: (() => boolean) | null = null
  before: ((details: { url: string; webContentsId?: number; resourceType?: string; frame?: { origin: string } | null }, done: (r: { cancel: boolean }) => void) => void) | null = null
  cleared = 0
  spell: boolean | null = null
  webRequest = {
    onBeforeRequest: (fn: FakeSession['before']) => void (this.before = fn),
    onCompleted: () => {},
    onErrorOccurred: () => {}
  }
  getUserAgent = (): string => this.agent
  setUserAgent = (ua: string): void => void (this.agent = ua)
  setSpellCheckerEnabled = (on: boolean): void => void (this.spell = on)
  setPermissionRequestHandler = (fn: FakeSession['request']): void => void (this.request = fn)
  setPermissionCheckHandler = (fn: FakeSession['check']): void => void (this.check = fn)
  verify: ((asked: { hostname: string }, done: (code: number) => void) => void) | null = null
  setCertificateVerifyProc = (fn: FakeSession['verify']): void => void (this.verify = fn)
  setDevicePermissionHandler = (fn: FakeSession['device']): void => void (this.device = fn)
  setProxy = async (p: FakeSession['proxy']): Promise<void> => void (this.proxy = p)
  forceReloadProxyConfig = async (): Promise<void> => {}
  clearStorageData = async (): Promise<void> => void (this.cleared += 1)
}

const h = vi.hoisted(() => ({ sessions: new Map<string, unknown>(), options: new Map<string, unknown>(), proxies: [] as { port: number; closed: boolean; rule: { route(host: string, port: number, resolved: string[]): string[] | null } }[] }))
vi.mock('electron', () => ({
  session: {
    fromPartition: (partition: string, options?: unknown) => {
      h.options.set(partition, options)
      if (!h.sessions.has(partition)) h.sessions.set(partition, new FakeSession())
      return h.sessions.get(partition)
    }
  }
}))
vi.mock('./socks', () => ({
  startSocks: async (rule: { route(host: string, port: number, resolved: string[]): string[] | null }) => {
    const proxy = { port: 4400 + h.proxies.length, closed: false, rule, refresh: () => {}, close: () => void (proxy.closed = true) }
    h.proxies.push(proxy)
    return proxy
  }
}))

const { FRESH_PREFIX, JAR_PREFIX, Jars, jarPartition, pagePreferences, permissionAllowed } = await import('./session')

class FakeContents extends EventEmitter {
  static next = 1
  id = FakeContents.next++
  closed = false
  policy = ''
  muted = false
  opener: ((d: { url: string }) => { action: string }) | null = null
  sent: string[] = []
  debugger = Object.assign(new EventEmitter(), {
    attached: false,
    isAttached: (): boolean => this.debugger.attached,
    attach: (): void => void (this.debugger.attached = true),
    sendCommand: async (method: string): Promise<object> => {
      this.sent.push(method)
      return {}
    }
  })
  constructor(readonly session: unknown) {
    super()
  }
  setWebRTCIPHandlingPolicy = (p: string): void => void (this.policy = p)
  setAudioMuted = (m: boolean): void => void (this.muted = m)
  setWindowOpenHandler = (fn: FakeContents['opener']): void => void (this.opener = fn)
  url = ''
  getURL = (): string => this.url
  isDestroyed = (): boolean => this.closed
  close = (): void => {
    if (this.closed) return
    this.closed = true
    this.emit('destroyed')
  }
}

const deps = () => {
  const seen = { downloads: [] as string[], refused: [] as string[] }
  let drives = false
  return {
    seen,
    drive: (on: boolean) => void (drives = on),
    owner: (threadId: string, pageId: string) => ({ threadId, pageId, ownerDrives: () => drives }),
    jars: new Jars({
      // thread t1 runs a dev server on 127.0.0.1:5173; no other thread has one
      // thread t1 runs a dev server on 127.0.0.1:5173; t2 one on the same port at [::1]
      server: (threadId, port) => (port !== 5173 ? null : threadId === 't1' ? '127.0.0.1' : threadId === 't2' ? '[::1]' : null),
      site: () => null,
      own: (url) => new URL(url).hostname === 'docket.example',
      download: (owner) => void seen.downloads.push(owner.pageId),
      request: () => {},
      refused: (_owner, url) => void seen.refused.push(url)
    })
  }
}
const hooks = () => ({ popups: [] as string[], refused: [] as string[], choosers: [] as number[] })
const wire = (x: ReturnType<typeof hooks>) => ({ popup: (url: string) => void x.popups.push(url), refused: (url: string) => void x.refused.push(url), chooser: (id: number) => void x.choosers.push(id) })
const asked = (ses: FakeSession, url: string, webContentsId?: number, more: { resourceType?: string; frame?: { origin: string } | null } = { resourceType: 'mainFrame' }): boolean => {
  let cancel = false
  ses.before!({ url, ...(webContentsId !== undefined ? { webContentsId } : {}), ...more } as never, (r) => void (cancel = r.cancel))
  return !cancel
}
const stopped = (wc: FakeContents, name: string, ...args: unknown[]): boolean => {
  let prevented = false
  wc.emit(name, { preventDefault: () => void (prevented = true), url: args[0] }, ...args)
  return prevented
}

beforeEach(() => {
  h.sessions.clear()
  h.options.clear()
  h.proxies.length = 0
})

describe("a page's session", () => {
  it('is its workspace\'s own jar, kept on disk; never the default session, never another workspace\'s', () => {
    const a = jarPartition('code:link-1')
    const b = jarPartition('job:acct')
    expect(a.startsWith(JAR_PREFIX)).toBe(true)
    expect(a).not.toBe(b)
    expect(jarPartition('code:link-1')).toBe(a)
    // two keys that read alike once cleaned still get two jars
    expect(jarPartition('code:a:b')).not.toBe(jarPartition('code:a_b'))
    // a thread outside every workspace shares sign-ins with no one: a jar of its own
    expect(jarPartition(undefined, undefined, 't1')).not.toBe(jarPartition(undefined, undefined, 't2'))
    expect(jarPartition(undefined, undefined, 't1').startsWith(JAR_PREFIX)).toBe(true)
    expect(jarPartition('chats')).not.toBe(jarPartition('workChats'))
    for (const p of [a, b, jarPartition(undefined), jarPartition('code:link-1', 't1')]) expect(p.length).toBeGreaterThan('persist:'.length)
  })

  it('is in memory alone when the thread asks for a fresh one, and its own', () => {
    const fresh = jarPartition('code:link-1', 't1')
    expect(fresh.startsWith(FRESH_PREFIX)).toBe(true)
    expect(fresh.startsWith('persist:')).toBe(false)
    expect(jarPartition('code:link-1', 't2')).not.toBe(fresh)
  })

  it('gives a page no Node, no preload, no webview, no DevTools and no native dialog', () => {
    const prefs = pagePreferences({} as never)
    expect(prefs).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, devTools: false, disableDialogs: true, plugins: false })
    expect(prefs.preload).toBeUndefined()
    expect(prefs.disableBlinkFeatures).toContain('FileSystemAccessLocal')
    expect(prefs.disableBlinkFeatures).toContain('WebAuth')
  })

  it('sends every connection through the proxy, loopback\'s own bypass taken away, before a page loads', async () => {
    const { jars } = deps()
    const jar = await jars.jar(jarPartition('code:link-1'))
    const ses = jar.ses as unknown as FakeSession
    expect(ses.proxy).toEqual({ proxyRules: 'socks5://127.0.0.1:4400', proxyBypassRules: '<-loopback>' })
    expect(ses.agent).toBe('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36')
    expect(ses.spell).toBe(false)
    // a fresh session keeps nothing on disk
    await jars.jar(jarPartition(undefined, 't1'))
    expect(h.options.get(jarPartition(undefined, 't1'))).toEqual({ cache: false })
  })

  it('refuses every permission; the clipboard may be written only while he drives the page', async () => {
    const d = deps()
    const partition = jarPartition('code:link-1')
    const jar = await d.jars.jar(partition)
    const ses = jar.ses as unknown as FakeSession
    const wc = new FakeContents(ses)
    expect(d.jars.adopt(partition, wc as never, d.owner('t1', 'p1'), wire(hooks()))).toBe(true)
    const all = ['media', 'geolocation', 'notifications', 'midi', 'midiSysex', 'pointerLock', 'fullscreen', 'openExternal', 'clipboard-read', 'clipboard-sanitized-write', 'display-capture', 'hid', 'serial', 'usb', 'idle-detection', 'window-management', 'local-fonts', 'storage-access', 'top-level-storage-access', 'speaker-selection', 'keyboardLock', 'fileSystem', 'mediaKeySystem', 'unknown']
    const answer = (permission: string): boolean => {
      let ok = true
      ses.request!({ id: wc.id }, permission, (r) => void (ok = r))
      return ok
    }
    for (const p of all) expect(answer(p), p).toBe(false)
    for (const p of all) expect(ses.check!({ id: wc.id }, p), p).toBe(false)
    expect(ses.device!()).toBe(false)
    d.drive(true)
    expect(all.filter(answer)).toEqual(['clipboard-sanitized-write'])
    // a request no page of ours made has no owner, so it has no driver
    expect(ses.check!(null, 'clipboard-sanitized-write')).toBe(false)
    expect(permissionAllowed('clipboard-read', true)).toBe(false)
  })

  it("cancels what the fence refuses: the app's schemes, this computer but the page's own thread's server, his networks", async () => {
    const d = deps()
    const partition = jarPartition('code:link-1')
    const ses = (await d.jars.jar(partition)).ses as unknown as FakeSession
    const mine = new FakeContents(ses)
    const theirs = new FakeContents(ses)
    d.jars.adopt(partition, mine as never, d.owner('t1', 'p1'), wire(hooks()))
    d.jars.adopt(partition, theirs as never, d.owner('t2', 'p2'), wire(hooks()))
    expect(asked(ses, 'https://example.com/', mine.id)).toBe(true)
    expect(asked(ses, 'http://127.0.0.1:5173/src/main.ts', mine.id, { resourceType: 'script', frame: { origin: 'http://127.0.0.1:5173' } })).toBe(true)
    // a public page in the thread's own tab cannot send requests to its dev server; the page's own load may go there
    expect(asked(ses, 'http://127.0.0.1:5173/api/delete', mine.id, { resourceType: 'xhr', frame: { origin: 'https://evil.example' } })).toBe(false)
    expect(asked(ses, 'http://127.0.0.1:5173/api', mine.id, { resourceType: 'xhr', frame: null })).toBe(false)
    expect(asked(ses, 'http://127.0.0.1:5173/', mine.id)).toBe(true)
    for (const url of ['file:///etc/passwd', 'tempcode-app://app/index.html', 'tempcode-asset://file/t/x', 'http://127.0.0.1:8787/api', 'http://localhost:9224/json', 'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data/', 'https://docket.example/ui'])
      expect(asked(ses, url, mine.id), url).toBe(false)
    // another thread's page in the same jar does not reach this thread's server; neither does a request no page made
    expect(asked(ses, 'http://localhost:5174/', theirs.id)).toBe(false)
    expect(asked(ses, 'http://127.0.0.1:5173/')).toBe(false)
    expect(d.seen.refused).toContain('http://127.0.0.1:8787/api')
  })

  it('lets the proxy reach this computer only on a ticket the hook gave a page\'s own request, at that thread\'s address', async () => {
    const d = deps()
    const partition = jarPartition('code:link-1')
    const ses = (await d.jars.jar(partition)).ses as unknown as FakeSession
    const route = h.proxies[0]!.rule.route
    const a = new FakeContents(ses)
    const b = new FakeContents(ses)
    d.jars.adopt(partition, a as never, d.owner('t1', 'p1'), wire(hooks()))
    d.jars.adopt(partition, b as never, d.owner('t2', 'p2'), wire(hooks()))
    // a CONNECT the hook never saw (WebRTC's TCP, say): refused, whoever has a server on the port
    expect(route('127.0.0.1', 5173, ['127.0.0.1'])).toBeNull()
    expect(route('localhost', 5173, [])).toBeNull()
    // A's own request: the proxy connects to A's address and no other
    expect(asked(ses, 'http://localhost:5173/', a.id)).toBe(true)
    expect(route('localhost', 5173, [])).toEqual(['127.0.0.1'])
    expect(route('::1', 5173, ['::1'])).toBeNull()
    expect(route('127.0.0.1', 8787, ['127.0.0.1'])).toBeNull()
    // B asks the same port at its own address: the port is no one's while both tickets live
    expect(asked(ses, 'http://localhost:5173/', b.id)).toBe(true)
    expect(route('localhost', 5173, [])).toBeNull()
    expect(route('rebind.example', 5173, ['127.0.0.1'])).toBeNull()
    expect(route('example.com', 443, ['93.184.216.34'])).toEqual(['93.184.216.34'])
  })

  it("opens a thread's own dev server on IPv6 loopback through its ticket", async () => {
    const d = deps()
    const partition = jarPartition('code:link-2')
    const ses = (await d.jars.jar(partition)).ses as unknown as FakeSession
    const route = h.proxies.at(-1)!.rule.route
    const b = new FakeContents(ses)
    d.jars.adopt(partition, b as never, d.owner('t2', 'p2'), wire(hooks()))
    expect(asked(ses, 'http://localhost:5173/', b.id)).toBe(true)
    expect(route('localhost', 5173, [])).toEqual(['::1'])
    expect(route('::1', 5173, ['::1'])).toEqual(['::1'])
    expect(route('127.0.0.1', 5173, ['127.0.0.1'])).toBeNull()
  })

  it('gives a site that asks for a client certificate none', async () => {
    const d = deps()
    const partition = jarPartition('code:link-1')
    const ses = (await d.jars.jar(partition)).ses as unknown as FakeSession
    const wc = new FakeContents(ses)
    d.jars.adopt(partition, wc as never, d.owner('t1', 'p1'), wire(hooks()))
    expect(wc.listenerCount('select-client-certificate')).toBe(1)
    const order: string[] = []
    wc.emit('select-client-certificate', { preventDefault: () => order.push('prevented') }, 'https://bank.example/', [{ subjectName: 'his' }], (...picked: unknown[]) => order.push(`picked ${picked.length}`))
    expect(order).toEqual(['prevented', 'picked 0'])
  })

  it('fences the page itself: no window of its own, no leaving for a refused address, no webview, no hold on its frame', async () => {
    const d = deps()
    const partition = jarPartition('code:link-1')
    const ses = (await d.jars.jar(partition)).ses as unknown as FakeSession
    const wc = new FakeContents(ses)
    const x = hooks()
    d.jars.adopt(partition, wc as never, d.owner('t1', 'p1'), wire(x))
    expect(wc.policy).toBe('disable_non_proxied_udp')
    expect(wc.muted).toBe(true)
    expect(wc.opener!({ url: 'https://example.com/pop' })).toEqual({ action: 'deny' })
    expect(x.popups).toEqual(['https://example.com/pop'])
    expect(stopped(wc, 'will-navigate', 'https://example.com/next')).toBe(false)
    for (const url of ['file:///etc/passwd', 'tempcode-app://app/index.html', 'http://127.0.0.1:8787/', 'data:text/html,x']) {
      expect(stopped(wc, 'will-navigate', url), url).toBe(true)
      expect(stopped(wc, 'will-redirect', url), url).toBe(true)
    }
    expect(x.refused).toHaveLength(8)
    expect(stopped(wc, 'will-frame-navigate', 'http://192.168.1.1/')).toBe(true)
    expect(stopped(wc, 'will-frame-navigate', 'https://example.com/frame')).toBe(false)
    expect(stopped(wc, 'will-attach-webview')).toBe(true)
    expect(stopped(wc, 'will-prevent-unload')).toBe(true)
  })

  it('holds the page\'s debugger: its file choosers are taken, and another debugger on it closes the page', async () => {
    const d = deps()
    const partition = jarPartition('code:link-1')
    const ses = (await d.jars.jar(partition)).ses as unknown as FakeSession
    const wc = new FakeContents(ses)
    const x = hooks()
    expect(d.jars.adopt(partition, wc as never, d.owner('t1', 'p1'), wire(x))).toBe(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(wc.debugger.attached).toBe(true)
    expect(wc.sent).toEqual(['Page.enable', 'Page.setInterceptFileChooserDialog'])
    wc.debugger.emit('message', {}, 'Page.fileChooserOpened', { backendNodeId: 41, mode: 'selectSingle' })
    expect(x.choosers).toEqual([41])
    wc.debugger.emit('detach')
    expect(wc.closed).toBe(true)
    // a page whose debugger cannot be held is no page
    const stuck = new FakeContents(ses)
    stuck.debugger.attach = () => {
      throw new Error('taken')
    }
    expect(d.jars.adopt(partition, stuck as never, d.owner('t1', 'p9'), wire(hooks()))).toBe(false)
    // nor is one made on another session (the app's default one, say)
    expect(d.jars.adopt(partition, new FakeContents({}) as never, d.owner('t1', 'p8'), wire(hooks()))).toBe(false)
  })

  it('saves a download only for a page of ours, and closes the proxy and a fresh session\'s storage with the last page', async () => {
    const d = deps()
    const partition = jarPartition(undefined, 't1')
    const ses = (await d.jars.jar(partition)).ses as unknown as FakeSession
    const wc = new FakeContents(ses)
    d.jars.adopt(partition, wc as never, d.owner('t1', 'p1'), wire(hooks()))
    let prevented = 0
    ses.emit('will-download', { preventDefault: () => void (prevented += 1) }, {}, null)
    ses.emit('will-download', { preventDefault: () => void (prevented += 1) }, {}, { id: 999 })
    expect(prevented).toBe(2)
    ses.emit('will-download', { preventDefault: () => void (prevented += 1) }, {}, { id: wc.id })
    expect(d.seen.downloads).toEqual(['p1'])
    wc.close()
    expect(h.proxies[0]!.closed).toBe(true)
    expect(ses.cleared).toBe(1)
    expect(d.jars.sizes()[partition]).toBe(0)
    // the next page of the jar gets a proxy again
    await d.jars.jar(partition)
    expect(ses.proxy!.proxyRules).toBe('socks5://127.0.0.1:4401')
  })

  describe("a server's web app", () => {
    // thread t1 has two servers' web apps and a dev server; Docket's own local server is on 8787
    const A = 'web-1-aaa.localhost'
    const B = 'db-1-bbb.localhost'
    const site = (port: number): string | null => ({ 3000: A, 3001: A, 9000: B })[port] ?? null
    const open = async () => {
      const jars = new Jars({ server: (t, port) => (t === 't1' && [3000, 3001, 9000, 5173].includes(port) ? '127.0.0.1' : null), site, own: () => false, download: () => {}, request: () => {}, refused: () => {} })
      const partition = jarPartition('code:link-1')
      const ses = (await jars.jar(partition)).ses as unknown as FakeSession
      const wc = new FakeContents(ses)
      const x = hooks()
      jars.adopt(partition, wc as never, { threadId: 't1', pageId: 'p1', ownerDrives: () => false }, wire(x))
      wc.url = `http://${A}:3000/`
      const from = (url: string, origin = `http://${A}:3000`, resourceType = 'xhr'): boolean => asked(ses, url, wc.id, { resourceType, frame: { origin } })
      return { ses, wc, x, from }
    }

    it('loads by the name that is its own, so no cookie of one server reaches another', async () => {
      const { ses, wc } = await open()
      const route = h.proxies.at(-1)!.rule.route
      expect(asked(ses, `http://${A}:3000/`, wc.id)).toBe(true)
      expect(route(A, 3000, [])).toEqual(['127.0.0.1'])
      // cookies go by name: under a name two servers share, or another's own, it does not load at all
      for (const url of ['http://localhost:3000/', 'http://127.0.0.1:3000/', `http://${B}:3000/`, `http://${A}:9000/`, `http://${A}:5173/`]) expect(asked(ses, url, wc.id), url).toBe(false)
    })

    it('asks for what is on its own server and for the web, never for another server, a dev server or Docket', async () => {
      const { from, wc } = await open()
      expect(from(`http://${A}:3000/api`)).toBe(true)
      expect(from(`ws://${A}:3000/live`, undefined, 'webSocket')).toBe(true)
      expect(from(`http://${A}:3001/api`)).toBe(true)
      expect(from('https://fonts.example/a.css')).toBe(true)
      for (const url of [`http://${B}:9000/`, 'http://127.0.0.1:9000/', 'http://localhost:5173/', 'http://127.0.0.1:5173/', 'http://127.0.0.1:8787/', 'tempcode-app://app/index.html', 'http://192.168.1.4/']) {
        expect(from(url), url).toBe(false)
        expect(from(url, undefined, 'subFrame'), url).toBe(false)
        expect(from(url.replace('http', 'ws'), undefined, 'webSocket'), url).toBe(false)
        expect(stopped(wc, 'will-navigate', url), url).toBe(true)
      }
      expect(stopped(wc, 'will-navigate', `http://${A}:3000/next`)).toBe(false)
    })

    it('cannot get there by a redirect or a window of its own either', async () => {
      const { ses, wc, x } = await open()
      const load = (url: string, id: number): boolean => {
        let cancel = false
        ses.before!({ url, id, webContentsId: wc.id, resourceType: 'mainFrame' } as never, (r) => void (cancel = r.cancel))
        return !cancel
      }
      expect(load(`http://${A}:3000/`, 7)).toBe(true)
      // the same request again is where it was sent on to
      expect(load(`http://${B}:9000/delete`, 7)).toBe(false)
      expect(load(`http://${A}:3000/`, 8)).toBe(true)
      expect(load(`http://${B}:9000/`, 9)).toBe(true) // the address he typed
      wc.opener!({ url: `http://${B}:9000/` })
      expect(x).toMatchObject({ popups: [], refused: [`http://${B}:9000/`] })
      wc.opener!({ url: `http://${A}:3000/more` })
      expect(x.popups).toEqual([`http://${A}:3000/more`])
    })

    it('takes a certificate no authority signed for such a name alone', async () => {
      const { ses } = await open()
      const said = (hostname: string): number => {
        let code = 1
        ses.verify!({ hostname }, (c) => void (code = c))
        return code
      }
      expect([said(A), said('bank.example'), said('localhost')]).toEqual([0, -3, -3])
    })
  })
})
