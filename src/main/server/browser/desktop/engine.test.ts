import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IndexBook } from '../../work/browser/box/ax'
import { BROWSER_WORDS } from '../words'

/**
 * The desktop engine's rules, with Electron, the fence and the reader stood in: who may open what, what a thread hears
 * while he holds a page and after, and that a page's refs stay unique across a sleep. The real thing (an Electron
 * window, the debugger, a real page) is the bench's and the proof's (docs/agents/browser.md).
 */

const h = vi.hoisted(() => ({ servers: new Map<string, number[]>(), made: [] as { closed: boolean }[] }))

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
    constructor() {
      h.made.push(this.webContents)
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
vi.mock('../../../officeLive', () => ({ forwardedKey: () => false }))
vi.mock('../reader/settle', () => ({ settle: async () => ({ waitedMs: 0, settled: true, busy: false, reason: 'quiet' }), sleep: async () => {} }))
vi.mock('../reader/act', () => ({ runStep: async () => 'click [1]' }))
vi.mock('../reader/read', () => ({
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
})
afterEach(() => vi.useRealTimers())

describe('the desktop engine', () => {
  it('opens only a thread\'s own dev server, and answers the first read with the open', async () => {
    const e = engine()
    expect((await e.openTool('t2', { port: 5173 })).text).toBe('refused: no dev server of this thread is listening on port 5173 here')
    expect((await e.openTool('t2', {})).text).toBe(BROWSER_WORDS.noServer)
    expect(h.made).toHaveLength(0)
    const open = await e.openTool('t1', {})
    expect(open.text).toContain('[1] button "Apply"')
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
    expect(next.text.startsWith(BROWSER_WORDS.handedBackNote)).toBe(true)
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
    expect(woken.text.startsWith(BROWSER_WORDS.reloaded)).toBe(true)
    expect(woken.text).toContain('[2] button "Apply"')
    expect(h.made).toHaveLength(2)
  })

  it('marks a page the fence closed as failed, opens it again on Try again, and closes an archived thread\'s pages', async () => {
    const e = engine()
    await e.openTool('t1', {})
    ;(h.made[0] as unknown as EventEmitter & { close(): void }).close()
    expect(e.pagesOf('t1')[0]).toMatchObject({ state: 'failed', failure: "Can't reach localhost:5173. The dev server stopped answering." })
    await e.navigate('p1', 'reload')
    expect(h.made).toHaveLength(2)
    expect(e.pagesOf('t1')[0]!.state).toBe('loading')
    e.closeThread('t1')
    expect(e.pagesOf('t1')).toEqual([])
    expect(h.made[1]!.closed).toBe(true)
  })
})
