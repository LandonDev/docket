import { app, BrowserWindow, ipcMain, session, WebContentsView, type IpcMainInvokeEvent, type Rectangle, type WebContents } from 'electron'
import { join } from 'node:path'
import { BROWSER_VIEW, type BrowserBounds, type BrowserPointer, type BrowserViewState } from '@shared/browserPane'
import type { DesktopBrowser } from './server/browser/desktop/engine'
import { browserHooks } from './server/browser/hooks'
import { BROWSER_WORDS } from './server/browser/words'
import { browserRefusal, type BrowserViewsOptions } from './server/browser/refusal'
import { ownPage } from './server/browser/sender'
import { isLookScheme } from './lookLive'

/**
 * Main's half of the browser pane (docs/agents/browser.md): the window's IPC for a thread's pages, the pushes back,
 * and the agent's pointer. A page is a view main owns (server/browser/desktop/engine.ts); the pane tells main where to
 * draw it. Every channel answers only a window's own top frame, as the live look's ticket does, so a frame inside the
 * window (an agent's page, a look) can ask nothing. The engine loads on first use.
 */

const POINTER_SIZE = { width: 180, height: 56 }
const POINTER_MS = 1_400
/** The label's fade, in and out (the pointer page's transition). */
const POINTER_FADE_MS = 120

let engineP: Promise<DesktopBrowser> | null = null

/** The window that asks, when the asker is that window's own page's top frame (server/browser/sender.ts). */
const fromWindow = (event: IpcMainInvokeEvent): BrowserWindow | null => ownPage(event, (sender) => BrowserWindow.fromWebContents(sender as WebContents))
const viewer = (win: BrowserWindow): string => `window-${win.webContents.id}`
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 200
const rect = (b: unknown): Rectangle | null => {
  const r = b as BrowserBounds | null
  if (!r || ![r.x, r.y, r.width, r.height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(r.height)) }
}

/** The agent's pointer: a small transparent view laid over the page where it acted, with a few words, then gone. */
class Pointer {
  private readonly views = new Map<number, { view: WebContentsView; timer: NodeJS.Timeout | null }>()

  private viewFor(win: BrowserWindow): WebContentsView {
    const had = this.views.get(win.id)
    if (had) return had.view
    // its own in-memory session that loads nothing but its own data: page
    const ses = session.fromPartition('browser-pointer', { cache: false })
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !d.url.startsWith('data:') }))
    const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, devTools: false } })
    view.setBackgroundColor('#00000000')
    void view.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(POINTER_HTML)}`)
    this.views.set(win.id, { view, timer: null })
    win.once('closed', () => this.views.delete(win.id))
    return view
  }

  show(win: BrowserWindow, page: Rectangle, p: BrowserPointer): void {
    if (win.isDestroyed()) return
    const view = this.viewFor(win)
    const entry = this.views.get(win.id)!
    // the pointer's tip sits at the act's point; it never leaves the page's rectangle
    const x = Math.min(page.x + page.width - POINTER_SIZE.width, Math.max(page.x, page.x + Math.round(p.x) - 2))
    const y = Math.min(page.y + page.height - POINTER_SIZE.height, Math.max(page.y, page.y + Math.round(p.y) - 2))
    win.contentView.addChildView(view)
    view.setBounds({ x, y, ...POINTER_SIZE })
    void view.webContents.executeJavaScript(`show(${JSON.stringify(p.label.slice(0, 40))})`).catch(() => undefined)
    if (entry.timer) clearTimeout(entry.timer)
    // the label fades out as it came in, then the view goes
    entry.timer = setTimeout(() => {
      void view.webContents.executeJavaScript('hide()').catch(() => undefined)
      entry.timer = setTimeout(() => {
        if (!win.isDestroyed()) win.contentView.removeChildView(view)
      }, POINTER_FADE_MS)
    }, POINTER_MS - POINTER_FADE_MS)
  }
}

/** The pointer's page: a pointer and a label, no network, nothing of the window's. */
const POINTER_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden;font:500 11px/16px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
#p{position:absolute;left:0;top:0;width:18px;height:18px}
#l{position:absolute;left:14px;top:18px;padding:2px 6px;border-radius:4px;background:#1a1a1a;color:#f5f5f5;white-space:nowrap;opacity:0;transition:opacity 120ms ease-out}
#l.on{opacity:1}
</style><svg id="p" viewBox="0 0 24 24"><path d="M4 2l15 8.5-6.6 1.6L9.8 19z" fill="#f5f5f5" stroke="#1a1a1a" stroke-width="1.6" stroke-linejoin="round"/></svg><div id="l"></div>
<script>function show(t){const l=document.getElementById('l');l.textContent=t;l.className='';void l.offsetWidth;l.className='on'}function hide(){document.getElementById('l').className=''}</script>`

export function registerBrowserViews(o: Pick<BrowserViewsOptions, 'headless' | 'debugPort'>): void {
  // Kept for the launch: One Docket is a restart switch, so a launch that bound a pane has one until it quits.
  let bound = false
  const refusal = (): string | null => browserRefusal({ ...o, bound, hasSwitch: (name) => app.commandLine.hasSwitch(name) })
  const pointer = new Pointer()
  /** each shown page's rectangle in its window, for the pointer */
  const placed = new Map<string, { win: BrowserWindow; bounds: Rectangle }>()
  const engine = (): Promise<DesktopBrowser> =>
    (engineP ??= import('./server/browser/desktop/engine').then(({ DesktopBrowser }) => {
      const e = new DesktopBrowser(refusal, join(app.getPath('userData'), 'browser', 'timings.jsonl'))
      const toAll = (channel: string, ...args: unknown[]): void => {
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, ...args)
      }
      e.on('pages', (threadId: string, pages) => toAll(BROWSER_VIEW.pages, threadId, pages))
      e.on('opened', (threadId: string, pageId: string) => toAll(BROWSER_VIEW.opened, threadId, pageId))
      e.on('pointer', (pageId: string, p: { x: number; y: number; label: string }) => {
        const at = placed.get(pageId)
        if (at) pointer.show(at.win, at.bounds, { pageId, ...p })
      })
      e.on('focus', (pageId: string, focused: boolean) => {
        const at = placed.get(pageId)
        if (!at || at.win.isDestroyed()) return
        at.win.webContents.send(BROWSER_VIEW.focus, pageId, focused)
      })
      // ⌃⌥ in a page he drives: the window has the keyboard again, and is told he left by the chord.
      e.on('left', (pageId: string) => {
        const at = placed.get(pageId)
        if (at && !at.win.isDestroyed()) at.win.webContents.send(BROWSER_VIEW.focus, pageId, false, true)
      })
      // His pointer press on a live page he does not hold is Take over (the engine tells a real press from an agent's
      // click and from a page that only took focus): only in the window that shows the page, while that window is his.
      e.on('press', (pageId: string) => {
        const at = placed.get(pageId)
        const page = e.book.get(pageId)
        if (!at || !page || at.win.isDestroyed() || !at.win.isFocused()) return
        if (e.pagesOf(page.threadId).find((p) => p.id === pageId)?.driver === 'agent') void e.take(pageId, viewer(at.win)).catch(() => undefined)
      })
      e.on('handedBack', (threadId: string) => browserHooks.wake?.(threadId, BROWSER_WORDS.handedBack))
      browserHooks.closeThread = (threadId) => e.closeThread(threadId)
      return e
    }))
  browserHooks.current = { refusal, engine }

  ipcMain.handle(BROWSER_VIEW.bind, (event) => {
    if (fromWindow(event)) bound = true
  })
  ipcMain.handle(BROWSER_VIEW.state, async (event, threadId: unknown): Promise<BrowserViewState | null> => {
    if (!fromWindow(event) || !str(threadId)) return null
    const why = refusal()
    if (why) return { refusal: why, pages: [], servers: [] }
    const e = await engine()
    return { refusal: null, pages: e.pagesOf(threadId), servers: await e.servers(threadId) }
  })
  ipcMain.handle(BROWSER_VIEW.open, async (event, threadId: unknown, port: unknown, path: unknown) => {
    if (!fromWindow(event) || !str(threadId) || typeof port !== 'number' || !Number.isInteger(port)) return { ok: false, error: BROWSER_WORDS.cannotHold }
    const e = await engine()
    const page = await e.open(threadId, port, typeof path === 'string' && path.startsWith('/') && path.length < 2_000 ? path : '/')
    return typeof page === 'string' ? { ok: false, error: page } : { ok: true, pageId: page.id }
  })
  ipcMain.handle(BROWSER_VIEW.show, async (event, pageId: unknown, bounds: unknown) => {
    const win = fromWindow(event)
    const r = rect(bounds)
    if (!win || !str(pageId) || !r) return
    const e = await engine()
    placed.set(pageId, { win, bounds: r })
    await e.show(pageId, win, r)
  })
  ipcMain.handle(BROWSER_VIEW.hide, async (event, pageId: unknown) => {
    if (!fromWindow(event) || !str(pageId) || !engineP) return
    placed.delete(pageId)
    ;(await engine()).hide(pageId)
  })
  ipcMain.handle(BROWSER_VIEW.freeze, async (event, pageId: unknown) => {
    if (!fromWindow(event) || !str(pageId) || !engineP) return null
    return (await engine()).freeze(pageId)
  })
  ipcMain.handle(BROWSER_VIEW.navigate, async (event, pageId: unknown, how: unknown) => {
    if (!fromWindow(event) || !str(pageId) || !engineP || !['back', 'forward', 'reload', 'stop'].includes(how as string)) return
    await (await engine()).navigate(pageId, how as 'back')
  })
  ipcMain.handle(BROWSER_VIEW.close, async (event, pageId: unknown) => {
    if (!fromWindow(event) || !str(pageId) || !engineP) return
    placed.delete(pageId)
    ;(await engine()).close(pageId)
  })
  // Take over and Hand back are his press alone: only a window's own top frame reaches these.
  ipcMain.handle(BROWSER_VIEW.take, async (event, pageId: unknown) => {
    const win = fromWindow(event)
    if (!win || !str(pageId) || !engineP) return
    await (await engine()).take(pageId, viewer(win))
  })
  ipcMain.handle(BROWSER_VIEW.handBack, async (event, pageId: unknown) => {
    const win = fromWindow(event)
    if (!win || !str(pageId) || !engineP) return
    await (await engine()).handBack(pageId, viewer(win))
    win.webContents.focus()
  })
  ipcMain.handle(BROWSER_VIEW.scheme, async (event, scheme: unknown) => {
    if (!fromWindow(event) || !isLookScheme(scheme)) return
    ;(await engine()).setScheme(scheme)
  })
}
