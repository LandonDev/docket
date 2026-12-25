import { app, BrowserWindow, ipcMain, session, shell, systemPreferences, WebContentsView, type IpcMainInvokeEvent, type Rectangle, type WebContents } from 'electron'
import { join } from 'node:path'
import { BROWSER_VIEW, type BrowserBounds, type BrowserPointer, type BrowserViewState } from '@shared/browserPane'
import type { DesktopBrowser } from './server/browser/desktop/engine'
import { browserHooks } from './server/browser/hooks'
import { BROWSER_WORDS } from './server/browser/words'
import { browserRefusal, type BrowserViewsOptions } from './server/browser/refusal'
import { ownPage } from './server/browser/sender'
import { isLookScheme } from './lookLive'
import { isKeyAnswer, KEYS_VIEW, type KeyAsk } from '@shared/keys'
import { keysHooks, makeKeys, wantsStandIn } from './keys/hooks'
import { SignInSetting } from './keys/setting'
import { onWindowLeaving } from './windowRescue'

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
  /** the windows that bound a pane: one of them holds a page no pane shows, when a picture of it is asked for */
  const panes = new Set<BrowserWindow>()
  const refusal = (): string | null => browserRefusal({ ...o, bound, hasSwitch: (name) => app.commandLine.hasSwitch(name) })
  const pointer = new Pointer()
  /** each shown page's rectangle in its window, for the pointer */
  const placed = new Map<string, { win: BrowserWindow; bounds: Rectangle }>()
  // His 1Password, through the keys broker on this computer: the stand-in's made-up items only in a proof or a test.
  // His switch, off by default; a stand-in proof build starts with it on, since its items are made up.
  const standIn = wantsStandIn(process.env, app.isPackaged)
  const setting = new SignInSetting(join(app.getPath('userData'), 'browser', 'sign-in.json'))
  if (standIn && !setting.enabled()) setting.set(true)
  const keys = (keysHooks.current = makeKeys(standIn, setting))
  keys.asks.on('changed', () => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(KEYS_VIEW.changed, keys.asks.shown())
  })
  const engine = (): Promise<DesktopBrowser> =>
    (engineP ??= import('./server/browser/desktop/engine').then(({ DesktopBrowser }) => {
      const e = new DesktopBrowser(refusal, join(app.getPath('userData'), 'browser', 'timings.jsonl'), {
        workspaceKey: (threadId) => browserHooks.facts?.workspaceKey(threadId),
        own: (url) => browserHooks.facts?.own(url) ?? false,
        roots: (threadId) => browserHooks.facts?.roots(threadId) ?? [],
        downloads: (threadId) => browserHooks.facts?.downloads(threadId) ?? '',
        pictures: (threadId) => browserHooks.facts?.pictures?.(threadId) ?? '',
        hostWindow: () => [...panes].find((w) => !w.isDestroyed()) ?? null,
        metrics: () => app.getAppMetrics().map((m) => ({ pid: m.pid, cpu: m.cpu.percentCPUUsage, memoryKb: m.memory.workingSetSize }))
      })
      const toAll = (channel: string, ...args: unknown[]): void => {
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, ...args)
      }
      e.on('pages', (threadId: string, pages) => toAll(BROWSER_VIEW.pages, threadId, pages))
      e.on('opened', (threadId: string, pageId: string) => toAll(BROWSER_VIEW.opened, threadId, pageId))
      // what a page he holds did, to the window that shows it
      e.on('notice', (pageId: string, notice: unknown) => {
        const at = placed.get(pageId)
        if (at && !at.win.isDestroyed()) at.win.webContents.send(BROWSER_VIEW.notice, pageId, notice)
      })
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
      // a page closed: its asks leave the card; a thread with no page left: its grants end
      e.on('closed', (threadId: string, pageId: string) => {
        keys.asks.drop((a) => a.pageId === pageId)
        if (!e.book.of(threadId).length) keys.grants.endThread(threadId)
      })
      browserHooks.closeThread = (threadId) => e.closeThread(threadId)
      return e
    }))
  browserHooks.current = { refusal, engine }
  // A window whose page goes (a reload, a new page, a process that died): the pages its pane showed go out of sight
  // with it, as on the pane's own hide, so none lies over the page that comes (windowRescue.ts `clearOver`).
  onWindowLeaving((win) => {
    for (const [pageId, at] of placed) {
      if (at.win !== win) continue
      placed.delete(pageId)
      if (engineP) void engineP.then((e) => e.hide(pageId)).catch(() => undefined)
    }
  })

  // A proof's door (scripts/e2e-browser-desktop.mjs): the thread's side of the tools, asked by the proof instance's own
  // window, with no model. Only an unpackaged build, on data of its own, started for the proof, has it; the installed
  // app never does. It reaches nothing a thread's own tools do not.
  if (!app.isPackaged && process.env['TEMP_CODE_USER_DATA'] && process.env['TEMP_CODE_BROWSER_PROOF'] === '1') {
    ipcMain.handle('browser-view:proof', async (event, threadId: unknown, name: unknown, args: unknown) => {
      if (!fromWindow(event) || !str(threadId) || !str(name)) return null
      const { callBrowser } = await import('./server/browser/tools')
      const started = performance.now()
      const answer = (await callBrowser({ refusal, engine }, threadId, name, (args ?? {}) as Record<string, unknown>, false)) as { text: string; image?: { data: string }; timing?: unknown }
      return { text: answer.text, imageBytes: answer.image ? Math.round((answer.image.data.length * 3) / 4) : 0, timing: answer.timing ?? null, ms: Math.round(performance.now() - started) }
    })
  }

  ipcMain.handle(BROWSER_VIEW.bind, (event) => {
    const win = fromWindow(event)
    if (!win) return
    if (!bound) queueMicrotask(() => browserHooks.opened?.())
    bound = true
    panes.add(win)
    win.once('closed', () => panes.delete(win))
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
    const page = await e.open(threadId, { kind: 'server', port, path: typeof path === 'string' && path.startsWith('/') && path.length < 2_000 ? path : '/' })
    return typeof page === 'string' ? { ok: false, error: page } : { ok: true, pageId: page.id }
  })
  // His address from the bar: read and fenced in main as a thread's own is; his plain words are a search.
  ipcMain.handle(BROWSER_VIEW.go, async (event, threadId: unknown, pageId: unknown, text: unknown) => {
    if (!fromWindow(event) || !str(threadId) || typeof text !== 'string' || !text.trim() || text.length > 2_000) return { ok: false, error: BROWSER_WORDS.notAddress }
    const page = await (await engine()).go(threadId, str(pageId) ? pageId : null, text)
    return typeof page === 'string' ? { ok: false, error: page } : { ok: true, pageId: page.id }
  })
  // A saved file shown in its folder, his press: only a path a page of that thread saved. The app opens no download.
  ipcMain.handle(BROWSER_VIEW.reveal, async (event, pageId: unknown, path: unknown) => {
    if (!fromWindow(event) || !str(pageId) || typeof path !== 'string' || !engineP) return
    const saved = (await engine()).book.get(pageId)?.downloads.find((d) => d.path === path && d.state === 'saved')
    if (saved) shell.showItemInFolder(saved.path)
  })
  // A page that does not open here, in his own browser: his press, only a web address, only the page's own.
  ipcMain.handle(BROWSER_VIEW.external, async (event, pageId: unknown) => {
    if (!fromWindow(event) || !str(pageId) || !engineP) return
    const url = (await engine()).book.get(pageId)?.url
    if (url && /^https?:\/\//i.test(url)) await shell.openExternal(url).catch(() => undefined)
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
  // His sign-in card. Answered only here: a Docket window's own top frame, in front, on the computer whose 1Password
  // holds the secret. No socket, key, thread, master or Away reaches this channel (keys/asks.ts, @shared/keys).
  // His switch for sign-in with 1Password, read and set only from his window.
  ipcMain.handle(KEYS_VIEW.setting, (event): { on: boolean; available: boolean } | null => (fromWindow(event) ? { on: keys.enabled(), available: setting.available() } : null))
  ipcMain.handle(KEYS_VIEW.setSetting, (event, on: unknown): { on: boolean; available: boolean } | null => {
    const win = fromWindow(event)
    if (!win || typeof on !== 'boolean' || !win.isFocused()) return null
    setting.set(on)
    // off: every ask waiting on his card goes with it
    if (!on) keys.asks.drop(() => true)
    return { on: keys.enabled(), available: setting.available() }
  })
  ipcMain.handle(KEYS_VIEW.asks, (event): KeyAsk[] => (fromWindow(event) ? keys.asks.shown() : []))
  // Allow waits for his Touch ID, asked here in main (keys/asks.ts `fromWindow`); no press alone frees a secret.
  const touchId = {
    available: () => process.platform === 'darwin' && systemPreferences.canPromptTouchID(),
    prompt: (reason: string) => systemPreferences.promptTouchID(reason).then(() => true, () => false)
  }
  ipcMain.handle(KEYS_VIEW.answer, async (event, id: unknown, answer: unknown): Promise<string | null> => {
    const win = fromWindow(event)
    if (!win || !str(id) || !isKeyAnswer(answer)) return 'refused'
    return keys.asks.fromWindow(id, answer, win.isFocused(), touchId)
  })
  ipcMain.handle(BROWSER_VIEW.scheme, async (event, scheme: unknown) => {
    if (!fromWindow(event) || !isLookScheme(scheme)) return
    ;(await engine()).setScheme(scheme)
  })
}
