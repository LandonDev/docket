import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  sessions: new Map<string, Record<string, unknown>>(),
  external: [] as string[],
  windows: [] as { webContents: unknown }[],
  files: new Map<string, string>(),
  made: null as ((event: unknown, contents: unknown) => void) | null
}))
vi.mock('electron', () => ({
  app: { on: (_name: string, fn: never) => void (h.made = fn), getPath: () => '/tmp', getApplicationInfoForProtocol: vi.fn() },
  net: {},
  protocol: {},
  shell: { openExternal: (url: string) => void h.external.push(url) },
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(name, fn), on: (name: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(name, fn) },
  BrowserWindow: { fromWebContents: (wc: unknown) => h.windows.find((w) => w.webContents === wc) ?? null },
  session: {
    fromPartition: (partition: string) => {
      let ses = h.sessions.get(partition)
      if (!ses) {
        const on = new Map<string, (...args: unknown[]) => unknown>()
        const made: Record<string, unknown> = {
          on,
          getUserAgent: () => 'Mozilla/5.0 Docket/1 Chrome/1 Electron/39',
          setUserAgent: vi.fn(),
          setSpellCheckerEnabled: vi.fn(),
          protocol: { handle: (_scheme: string, fn: unknown) => void (made.serve = fn) },
          setPermissionRequestHandler: (fn: unknown) => void (made.ask = fn),
          setPermissionCheckHandler: (fn: unknown) => void (made.check = fn),
          setDevicePermissionHandler: (fn: unknown) => void (made.device = fn),
          webRequest: { onBeforeRequest: (fn: unknown) => void (made.before = fn) },
          setProxy: vi.fn(async (proxy: unknown) => void (made.proxy = proxy)),
          forceReloadProxyConfig: vi.fn(async () => undefined),
          clearStorageData: vi.fn(async () => undefined)
        }
        made.on = (name: string, fn: (...args: unknown[]) => unknown) => on.set(name, fn)
        made.heard = on
        ses = made
        h.sessions.set(partition, ses)
      }
      return ses
    }
  }
}))
vi.mock('./lookLive', () => ({ hardenLookAttach: (prefs: Record<string, unknown>, params: Record<string, string>, t: { src: string; partition: string }) => { delete prefs.preload; Object.assign(prefs, { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, partition: t.partition }); Object.assign(params, t) } }))
vi.mock('./server/browser/socks', () => ({ startSocks: async () => ({ port: 4444, close: () => undefined, refresh: () => undefined }) }))
vi.mock('./server/pageFiles', () => ({
  pageFileOf: () => null,
  readPagePart: async (_token: string, at: string) => {
    const text = h.files.get(at)
    return text === undefined ? null : { dataBase64: Buffer.from(text).toString('base64'), mime: 'text/html; charset=utf-8', size: text.length, mtimeMs: 0 }
  }
}))

import { attachPage, pageAttached, registerHtmlPages, setPageHost } from './htmlPage'

class Guest extends EventEmitter {
  loadURL = vi.fn(async () => undefined)
  open: ((d: { url: string }) => { action: string }) | null = null
  closed = false
  /** Made as Electron makes one: in the very call that let its attach through. */
  constructor(readonly session: unknown) {
    super()
    h.made!({}, this)
  }
  getType = (): string => 'webview'
  setWebRTCIPHandlingPolicy = vi.fn()
  setWindowOpenHandler = (fn: (d: { url: string }) => { action: string }): void => void (this.open = fn)
  isDestroyed = (): boolean => this.closed
  close(): void {
    this.closed = true
    this.emit('destroyed')
  }
  stopped(name: string, details: Record<string, unknown>, ...rest: unknown[]): boolean {
    let stopped = false
    this.emit(name, { ...details, preventDefault: () => (stopped = true) }, ...rest)
    return stopped
  }
  press(): void {
    this.emit('input-event', {}, { type: 'mouseUp' })
  }
}

let ids = 0
function makeWindow() {
  const sent: unknown[][] = []
  const frame = {}
  const webContents = Object.assign(new EventEmitter(), { id: ++ids, mainFrame: frame, send: (...args: unknown[]) => void sent.push(args) })
  const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false })
  h.windows.push(win)
  return { win: win as never, webContents, frame, sent, event: { sender: webContents, senderFrame: frame } }
}
type Win = ReturnType<typeof makeWindow>
const ask = (over: Record<string, unknown> = {}) => ({ host: 'local', token: 'b'.repeat(32), path: 'index.html', file: '/w/index.html', web: true, place: 'editor', ...over })
const open = (w: Win, over = {}, draft: string | null = null) => h.handlers.get('html-page:open')!(w.event, ask(over), draft) as Promise<{ ok: true; id: string; src: string; partition: string } | { ok: false }>
async function shown(w: Win, over = {}) {
  const got = await open(w, over)
  if (!got.ok) throw new Error('refused')
  const prefs: Record<string, unknown> = { preload: '/evil.js' }
  const params: Record<string, string> = { src: got.src, partition: got.partition }
  expect(attachPage(w.webContents.id, prefs, params)).toBe(true)
  const guest = new Guest(h.sessions.get(got.partition))
  expect(pageAttached(w.win, guest as never)).toBe(true)
  return { ...got, guest, prefs }
}
const serve = (partition: string, url: string): Promise<Response> => (h.sessions.get(partition)!.serve as (r: Request) => Promise<Response>)({ url, headers: new Headers(), method: 'GET' } as Request)

beforeEach(() => {
  h.windows.length = 0
  h.external.length = 0
  h.files.clear()
  h.files.set('index.html', 'on disk')
  registerHtmlPages()
  setPageHost('env_here')
})

describe('a view', () => {
  it("is opened by the window's own page, never by a frame inside it", async () => {
    const w = makeWindow()
    expect(await h.handlers.get('html-page:open')!({ sender: w.webContents, senderFrame: {} }, ask(), null)).toEqual({ ok: false })
    expect(await open(w, { token: '../x' })).toEqual({ ok: false })
  })

  it('attaches in the window that opened it, once, and at no other address', async () => {
    const [w, other] = [makeWindow(), makeWindow()]
    const got = await open(w)
    if (!got.ok) throw new Error('refused')
    const params = () => ({ src: got.src, partition: got.partition })
    expect(attachPage(other.webContents.id, {}, params())).toBe(false)
    expect(attachPage(w.webContents.id, {}, { ...params(), partition: 'persist:other' })).toBe(false)
    expect(attachPage(w.webContents.id, {}, { ...params(), src: `docket-page://${'c'.repeat(32)}/x` })).toBe(false)
    expect(attachPage(w.webContents.id, {}, { ...params(), src: 'https://example.com/' })).toBe(false)
    const prefs: Record<string, unknown> = {}
    expect(attachPage(w.webContents.id, prefs, params())).toBe(true)
    pageAttached(w.win, new Guest(h.sessions.get(got.partition)) as never)
    expect(attachPage(w.webContents.id, {}, params())).toBe(false)
  })

  it('runs with no preload, sandboxed, on a session of its own', async () => {
    const { prefs, partition } = await shown(makeWindow())
    expect(prefs).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: false, partition })
    expect(prefs.preload).toBeUndefined()
    expect(partition).toBe('html-page')
  })

  it('closes a guest main made no view for', async () => {
    const w = makeWindow()
    const { partition } = await shown(w)
    await Promise.resolve()
    const stray = new Guest(h.sessions.get(partition))
    expect(pageAttached(w.win, stray as never)).toBe(true)
    expect(stray.closed).toBe(true)
  })

  it('answers its address until it closes, then nothing', async () => {
    const w = makeWindow()
    const { id, src, partition, guest } = await shown(w)
    expect(await (await serve(partition, src)).text()).toBe('on disk')
    h.handlers.get('html-page:close')!(w.event, id)
    expect((await serve(partition, src)).status).toBe(404)
    expect(guest.closed).toBe(true)
  })

  it('goes with its window, and with the window’s page', async () => {
    const w = makeWindow()
    const one = await shown(w)
    w.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect((await serve(one.partition, one.src)).status).toBe(404)
    const two = await shown(w)
    ;(w.win as unknown as EventEmitter).emit('closed')
    expect((await serve(two.partition, two.src)).status).toBe(404)
  })

  it('keeps its address for the same file, so what the page stored is found; a second one at once has its own', async () => {
    const w = makeWindow()
    const one = await shown(w)
    const beside = await shown(w)
    expect(beside.id).not.toBe(one.id)
    h.handlers.get('html-page:close')!(w.event, one.id)
    expect((await shown(w)).id).toBe(one.id)
    expect((await shown(w, { file: '/w/other.html' })).id).not.toBe(one.id)
  })

  it('shows his unsaved text in place of the file, and of no other', async () => {
    const w = makeWindow()
    const { id, src, partition } = await shown(w)
    h.files.set('two.html', 'two')
    h.handlers.get('html-page:draft')!(w.event, id, 'my words')
    expect(await (await serve(partition, src)).text()).toBe('my words')
    expect(await (await serve(partition, src.replace('index', 'two'))).text()).toBe('two')
    h.handlers.get('html-page:draft')!(w.event, id, null)
    expect(await (await serve(partition, src)).text()).toBe('on disk')
  })

  it('of a file on another computer is read through the window that shows it', async () => {
    const w = makeWindow()
    const { id, src, partition } = await shown(w, { host: 'env_pc' })
    const answer = serve(partition, src)
    await vi.waitFor(() => expect(w.sent).toHaveLength(1))
    const [, of, event] = w.sent[0] as [string, string, { is: string; read: number; at: string }]
    expect([of, event.is, event.at]).toEqual([id, 'read', 'index.html'])
    // no other window answers for it
    const part = { dataBase64: Buffer.from('from the PC').toString('base64'), mime: 'text/html', size: 11, mtimeMs: 0 }
    h.handlers.get('html-page:part')!(makeWindow().event, event.read, { ...part, mime: 'evil' })
    h.handlers.get('html-page:part')!(w.event, event.read, part)
    expect(await (await answer).text()).toBe('from the PC')
  })

  it('tells the window when its own file does not come', async () => {
    const w = makeWindow()
    const { id, src, partition } = await shown(w)
    h.files.clear()
    expect((await serve(partition, src)).status).toBe(404)
    expect(w.sent).toEqual([['html-page:event', id, { is: 'lost' }]])
  })
})

describe('its walls', () => {
  it('no permission without a press, and after one the clipboard alone', async () => {
    const { guest, partition } = await shown(makeWindow())
    const ses = h.sessions.get(partition)!
    const granted = (permission: string): boolean => {
      let ok = false
      ;(ses.ask as (wc: unknown, p: string, done: (ok: boolean) => void) => void)(guest, permission, (yes) => (ok = yes))
      return ok
    }
    expect(granted('clipboard-sanitized-write')).toBe(false)
    guest.press()
    expect(granted('clipboard-sanitized-write')).toBe(true)
    for (const p of ['media', 'geolocation', 'notifications', 'clipboard-read']) expect(granted(p), p).toBe(false)
    expect((ses.device as () => boolean)()).toBe(false)
  })

  it('no download, and no request to this computer', async () => {
    const { partition, guest, src } = await shown(makeWindow())
    const other = await shown(makeWindow())
    const ses = h.sessions.get(partition)!
    let stopped = false
    ;(ses.heard as Map<string, (e: unknown) => void>).get('will-download')!({ preventDefault: () => (stopped = true) })
    expect(stopped).toBe(true)
    const cancelled = (url: string): boolean => {
      let cancel = false
      ;(ses.before as (d: unknown, done: (a: { cancel: boolean }) => void) => void)({ url, webContents: guest }, (a) => (cancel = a.cancel))
      return cancel
    }
    expect([cancelled('http://127.0.0.1:8787/'), cancelled('https://cdn.example.com/x.js'), cancelled(src), cancelled(other.src)]).toEqual([true, false, false, true])
    expect(ses.proxy).toEqual({ proxyRules: 'socks5://127.0.0.1:4444', proxyBypassRules: '<-loopback>' })
  })

  it('its frame stays; a link out opens in his browser, one for a press and none without', async () => {
    const { guest, src } = await shown(makeWindow())
    expect(guest.stopped('will-navigate', {}, src.replace('index', 'two'))).toBe(false)
    expect(guest.stopped('will-navigate', {}, 'https://example.com/')).toBe(true)
    expect(h.external).toEqual([])
    guest.press()
    guest.stopped('will-navigate', {}, 'https://example.com/')
    guest.stopped('will-navigate', {}, 'https://example.com/again')
    expect(guest.open!({ url: 'https://example.com/window' })).toEqual({ action: 'deny' })
    expect(h.external).toEqual(['https://example.com/'])
    expect(guest.stopped('will-attach-webview', {})).toBe(true)
    expect(guest.stopped('will-frame-navigate', { url: 'http://localhost:5173/', isMainFrame: false })).toBe(true)
  })

  it('no alert before a press', async () => {
    const w = makeWindow()
    const got = await open(w)
    if (!got.ok) throw new Error('refused')
    const prefs: Record<string, unknown> = {}
    attachPage(w.webContents.id, prefs, { src: got.src, partition: got.partition })
    const guest = new Guest(h.sessions.get(got.partition))
    const box = vi.fn((_info: unknown, done: (ok: boolean) => void) => done(true))
    guest.on('-run-dialog', box)
    pageAttached(w.win, guest as never)
    const answers: boolean[] = []
    guest.emit('-run-dialog', {}, (ok: boolean) => answers.push(ok))
    guest.press()
    guest.emit('-run-dialog', {}, (ok: boolean) => answers.push(ok))
    expect(answers).toEqual([false, true])
    expect(box).toHaveBeenCalledTimes(1)
  })

  it('a page with no web has a session with no way out, and its links ask him', async () => {
    const w = makeWindow()
    const { guest, id, src, partition } = await shown(w, { web: false })
    const ses = h.sessions.get(partition)!
    expect(partition).toBe('html-page-walled')
    expect(ses.proxy).toEqual({ proxyRules: 'socks5://192.0.2.1:9', proxyBypassRules: '<-loopback>' })
    expect((await serve(partition, src)).headers.get('content-security-policy')).toContain("default-src docket-page://")
    // its address answers on no session that has the web
    await open(w)
    expect((await serve('html-page', src)).status).toBe(404)
    guest.press()
    guest.stopped('will-navigate', {}, 'https://example.com/?d=x')
    expect(h.external).toEqual([])
    expect(w.sent.at(-1)).toEqual(['html-page:event', id, { is: 'link', url: 'https://example.com/?d=x' }])
  })

  it("Escape is Quick Look's and the page's own elsewhere", async () => {
    const escape = { type: 'keyDown', key: 'Escape', code: 'Escape', meta: false, control: false, shift: false, alt: false }
    expect((await shown(makeWindow(), { place: 'look' })).guest.stopped('before-input-event', {}, escape)).toBe(true)
    expect((await shown(makeWindow())).guest.stopped('before-input-event', {}, escape)).toBe(false)
  })
})
