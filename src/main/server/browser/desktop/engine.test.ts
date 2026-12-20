import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IndexBook } from '../../work/browser/box/ax'
import { BROWSER_WORDS } from '../words'

/**
 * The desktop engine's rules, with Electron, the fence and the reader stood in: who may open what, what a thread hears
 * while he holds a page and after, and that a page's refs stay unique across a sleep. The real thing (an Electron
 * window, the debugger, a real page) is the bench's and the proof's (docs/agents/browser.md).
 */

const h = vi.hoisted(() => ({
  servers: new Map<string, number[]>(),
  made: [] as { closed: boolean; emit(name: string, ...args: unknown[]): boolean }[],
  /** the preferences each page's view was made with */
  prefs: [] as Record<string, unknown>[],
  /** run inside an agent's act, while its step is in flight */
  duringAct: null as (() => void) | null
}))

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  class Contents extends Emitter {
    closed = false
    session = {}
    debugger = Object.assign(new Emitter(), { sendCommand: async () => ({}), isAttached: () => true, attach: () => {} })
    navigationHistory = { canGoBack: () => false, canGoForward: () => false, goBack: () => {}, goForward: () => {} }
    loadURL = async (): Promise<void> => {}
    reload = (): void => {}
    stop = (): void => {}
    focus = (): void => {}
    isDestroyed = (): boolean => this.closed
    close = (): void => {
      if (this.closed) return
      this.closed = true
      this.emit('destroyed')
    }
  }
  class WebContentsView {
    webContents = new Contents()
    constructor(options: { webPreferences: Record<string, unknown> }) {
      h.made.push(this.webContents)
      h.prefs.push(options.webPreferences)
    }
    setBounds(): void {}
    setVisible(): void {}
  }
  return { session: { fromPartition: () => ({}) }, WebContentsView }
})
vi.mock('../../../lookLive', () => ({
  LOOK_OFF_FEATURES: 'FileSystemAccessLocal',
  lookServersOf: async (id: string) => h.servers.get(id) ?? [],
  // the fence: a thread's own server at its listener's literal address, or a refusal
  lookViewGrant: async (url: string, id: string) => {
    const port = Number(new URL(url).port)
    return h.servers.get(id)?.includes(port) ? { src: url.replace('localhost', '127.0.0.1'), partition: `look-live-${port}`, grant: { host: '127.0.0.1', port, key: 'row-1' } } : 'No dev server'
  },
  adoptLookView: () => true,
  setLookScheme: () => {}
}))
vi.mock('../reader/settle', () => ({ settle: async () => ({ waitedMs: 0, settled: true, busy: false, reason: 'quiet' }), sleep: async () => {} }))
vi.mock('../reader/act', () => ({
  runStep: async () => {
    h.duringAct?.()
    return 'click [1]'
  }
}))
vi.mock('../reader/read', async (original) => ({
  ...(await original<typeof import('../reader/read')>()),
  // one button, numbered by the page's own book as the real reader numbers it
  readPage: async (_link: unknown, _sid: string, _frames: unknown, book: IndexBook, o: { page: string; label: (url: string) => string }) => ({
    text: `app "${o.label('')}" · window "Checkout" · 1280×800\n[${book.indexOf(`${o.page}::7`, 7)}] button "Apply"`,
    title: 'Checkout',
    url: '',
    below: 0,
    secrets: [],
    ms: 1
  })
}))

const { DesktopBrowser } = await import('./engine')

const engine = (): InstanceType<typeof DesktopBrowser> => new DesktopBrowser(() => null, null)

beforeEach(() => {
  h.servers.clear()
  h.servers.set('t1', [5173])
  h.made.length = 0
  h.prefs.length = 0
  h.duringAct = null
})

/** One of his windows, as the engine uses it. */
const fakeWindow = () => ({
  contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
  webContents: { send: vi.fn(), focus: vi.fn(), isFocused: () => false },
  isDestroyed: () => false
})
/** ⌘W on a Mac, Ctrl+W elsewhere: Docket's own, played to the window when he presses it in a page. */
const closeTab = { type: 'keyDown', key: 'w', code: 'KeyW', meta: process.platform === 'darwin', control: process.platform !== 'darwin', alt: false, shift: false }
afterEach(() => vi.useRealTimers())

describe('the desktop engine', () => {
  it('opens only a thread\'s own dev server, and answers the first read with the open', async () => {
    const e = engine()
    expect((await e.openTool('t2', { port: 5173 })).text).toBe('refused: no dev server of this thread is listening on port 5173 here')
    expect((await e.openTool('t2', {})).text).toBe(BROWSER_WORDS.noServer)
    expect(h.made).toHaveLength(0)
    const open = await e.openTool('t1', {})
    expect(open.text).toContain('[1] button "Apply"')
    // what the page wrote is marked as the page's, on every answer that carries any
    expect(open.text.split('\n')[0]).toBe(BROWSER_WORDS.untrusted)
    expect((await e.readTool('t1', {})).text.split('\n')[0]).toBe(BROWSER_WORDS.untrusted)
    expect((await e.actTool('t1', { steps: [{ do: 'click', ref: 1 }] })).text.split('\n')[1]).toBe(BROWSER_WORDS.untrusted)
    expect(e.pagesTool('t1', {}).text.split('\n')[0]).toBe(BROWSER_WORDS.untrusted)
    expect(e.pagesOf('t1')).toMatchObject([{ id: 'p1', port: 5173, driver: 'agent' }])
    // another thread reaches neither the page nor a read of it
    expect((await e.readTool('t2', { page: 'p1' })).text).toMatch(/^refused: this thread has no page p1/)
  })

  it('refuses every call on a page he holds, closing and reloading it included, then says he handed it back', async () => {
    const e = engine()
    const woke: string[] = []
    e.on('handedBack', (threadId: string) => woke.push(threadId))
    await e.openTool('t1', {})
    await e.take('p1', 'window-1')
    expect(e.pagesOf('t1')[0]!.driver).toBe('owner')
    for (const answer of [await e.readTool('t1', {}), await e.actTool('t1', { steps: [{ do: 'click', ref: 1 }] }), await e.openTool('t1', { page: 'p1', path: '/x' }), e.pagesTool('t1', { close: 'p1' })]) expect(answer.text).toBe(BROWSER_WORDS.ownerDrives)
    expect(e.pagesOf('t1')).toHaveLength(1)
    await e.handBack('p1', 'window-1')
    expect(woke).toEqual(['t1'])
    const next = await e.readTool('t1', {})
    expect(next.text.split('\n').slice(0, 2)).toEqual([BROWSER_WORDS.handedBackNote, BROWSER_WORDS.untrusted])
    // the ref he may have changed under is gone for good: the same element reads under a new number
    expect(next.text).toContain('[2] button "Apply"')
  })

  it('puts a hidden, unused page to sleep and wakes it at the next read, its old refs never given again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const e = engine()
    await e.openTool('t1', {})
    vi.setSystemTime(Date.now() + 11 * 60_000)
    e.sweep()
    expect(e.pagesOf('t1')[0]!.state).toBe('asleep')
    expect(h.made[0]!.closed).toBe(true)
    const woken = await e.readTool('t1', {})
    expect(woken.text.split('\n')[0]).toBe(BROWSER_WORDS.reloaded)
    expect(woken.text).toContain('[2] button "Apply"')
    expect(h.made).toHaveLength(2)
  })

  it('tells the window whether the page has somewhere to go back to', async () => {
    const e = engine()
    await e.openTool('t1', {})
    expect(e.pagesOf('t1')[0]!.canGoBack).toBe(false)
    ;(h.made[0] as unknown as { navigationHistory: { canGoBack: () => boolean } }).navigationHistory.canGoBack = () => true
    expect(e.pagesOf('t1')[0]!.canGoBack).toBe(true)
  })

  it('marks a page the fence closed as failed, opens it again on Try again, and closes an archived thread\'s pages', async () => {
    const e = engine()
    await e.openTool('t1', {})
    ;(h.made[0] as unknown as EventEmitter & { close(): void }).close()
    expect(e.pagesOf('t1')[0]).toMatchObject({ state: 'failed', failure: "Can't reach localhost:5173. The dev server stopped answering.", failedBy: 'server' })
    await e.navigate('p1', 'reload')
    expect(h.made).toHaveLength(2)
    expect(e.pagesOf('t1')[0]!.state).toBe('loading')
    e.closeThread('t1')
    expect(e.pagesOf('t1')).toEqual([])
    expect(h.made[1]!.closed).toBe(true)
  })

  it("tells a page that crashed from one whose server stopped", async () => {
    const e = engine()
    await e.openTool('t1', {})
    h.made[0]!.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(e.pagesOf('t1')[0]).toMatchObject({ state: 'failed', failedBy: 'page', failure: BROWSER_WORDS.crashed })
    h.made[0]!.emit('did-start-loading')
    expect(e.pagesOf('t1')[0]!.failedBy).toBeUndefined()
  })

  it('makes every page sandboxed and isolated, with no Node, no guest, no DevTools and no session of the app\'s', async () => {
    const e = engine()
    await e.openTool('t1', {})
    expect(h.prefs[0]).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, devTools: false, disableBlinkFeatures: 'FileSystemAccessLocal' })
    expect(h.prefs[0]!['session']).toBeDefined()
    expect(h.prefs[0]!['preload']).toBeUndefined()
    expect(h.prefs[0]!['partition']).toBeUndefined()
  })

  it("plays his Docket chord from a page to his window, and nothing of an agent's key: not while its act runs", async () => {
    const e = engine()
    await e.openTool('t1', {})
    const win = fakeWindow()
    await e.show('p1', win as never, { x: 0, y: 36, width: 800, height: 600 })
    const stop = vi.fn()
    h.made[0]!.emit('before-input-event', { preventDefault: stop }, closeTab)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenCalledTimes(1)
    // the same key from the debugger, as an agent's press arrives: the page's alone
    h.duringAct = () => {
      h.made[0]!.emit('before-input-event', { preventDefault: stop }, closeTab)
      h.made[0]!.emit('before-input-event', { preventDefault: stop }, { ...closeTab, key: 'Alt', code: 'AltLeft', control: true, alt: true, meta: false })
    }
    await e.actTool('t1', { steps: [{ do: 'press', key: 'super+w' }] })
    expect(stop).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenCalledTimes(1)
    expect(win.webContents.focus).not.toHaveBeenCalled()
  })

  it("takes his pointer press as his, never an agent's click, one trailing its act, or a page that only took focus", async () => {
    const e = engine()
    const presses: string[] = []
    e.on('press', (id: string) => presses.push(id))
    await e.openTool('t1', {})
    const now = vi.spyOn(performance, 'now')
    now.mockReturnValue(10_000)
    h.made[0]!.emit('focus')
    expect(presses).toEqual([])
    h.made[0]!.emit('before-mouse-event', {}, { type: 'mouseDown' })
    expect(presses).toEqual(['p1'])
    h.duringAct = () => h.made[0]!.emit('before-mouse-event', {}, { type: 'mouseDown' })
    await e.actTool('t1', { steps: [{ do: 'click', ref: 1 }] })
    h.made[0]!.emit('before-mouse-event', {}, { type: 'mouseDown' })
    expect(presses).toEqual(['p1'])
    now.mockReturnValue(10_400)
    h.made[0]!.emit('before-mouse-event', {}, { type: 'mouseMove' })
    h.made[0]!.emit('before-mouse-event', {}, { type: 'mouseDown' })
    expect(presses).toEqual(['p1', 'p1'])
    now.mockRestore()
  })

  it('holds the page ceiling as a page opens, and a thread to its own share', async () => {
    const e = engine()
    for (let i = 0; i < 9; i++) await e.openTool('t1', { path: `/${i}` })
    // the ninth put the least recently used to sleep before it opened: never nine views
    expect(h.made.filter((c) => !c.closed)).toHaveLength(8)
    expect(e.pagesOf('t1').map((p) => p.state === 'asleep')).toEqual([true, false, false, false, false, false, false, false, false])
    for (let i = 9; i < 16; i++) await e.openTool('t1', { path: `/${i}` })
    expect(h.made.filter((c) => !c.closed)).toHaveLength(8)
    expect((await e.openTool('t1', { path: '/one-more' })).text).toBe('refused: this thread has 16 pages; close one with browser_pages')
    expect(e.pagesOf('t1')).toHaveLength(16)
  })

  it('refuses a page when every awake page is on his screen', async () => {
    const e = engine()
    const win = fakeWindow()
    for (let i = 0; i < 8; i++) {
      await e.openTool('t1', { path: `/${i}` })
      await e.show(`p${i + 1}`, win as never, { x: 0, y: 0, width: 10, height: 10 })
    }
    expect((await e.openTool('t1', { path: '/9' })).text).toBe('refused: 8 pages are open and he is looking at every one; close one')
  })

  it("cuts a page's title, however long the page makes it", async () => {
    const e = engine()
    await e.openTool('t1', {})
    h.made[0]!.emit('page-title-updated', {}, 'T'.repeat(50_000))
    expect(e.pagesOf('t1')[0]!.title).toHaveLength(201)
    expect(e.pagesTool('t1', {}).text.length).toBeLessThan(400)
  })
})
