import { EventEmitter } from 'node:events'
import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { session, WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from 'electron'
import { diffObservation, MORE_BELOW } from '@shared/computer/diff'
import { BROWSER_VIEW, type BrowserPage, type BrowserPageDriver } from '@shared/browserPane'
import { adoptLookView, lookServersOf, lookViewGrant, LOOK_OFF_FEATURES, setLookScheme, type LookScheme } from '../../../lookLive'
import { IndexBook } from '../../work/browser/box/ax'
import { BrowserControlInterrupted, SessionControl } from '../control'
import { capSecrets, maskValues } from '../mask'
import { agentPressRefusal, leaveKey, windowKey } from '../ownKeys'
import { PageBook, type PageEntry } from '../pageBook'
import { runStep, type Step } from '../reader/act'
import { debuggerLink, ReaderRefusal, type CdpLink } from '../reader/link'
import { cutTitle, readPage, type PageRead } from '../reader/read'
import { settle } from '../reader/settle'
import { BROWSER_WORDS } from '../words'

/** A page's own size while no window shows it: reads and acts lay it out as a desktop window would. */
const HIDDEN_BOUNDS: Rectangle = { x: 0, y: 0, width: 1280, height: 800 }
/** After an act: the page still for this long, at most this long (§9: an act with its settle p50 ≤ 300 ms). */
const ACT_SETTLE = { minMs: 0, quietMs: 120, maxMs: 1_500 }
/** The first read after an open waits for the page to load, at most this long. */
const OPEN_SETTLE = { minMs: 0, quietMs: 150, maxMs: 8_000 }
const SWEEP_MS = 30_000
/** A pointer event this soon after an agent's act may be the act's own, arriving late: never his press. */
const ACT_TRAIL_MS = 300
const TIMINGS_MAX_BYTES = 2_000_000
/** A still that has not come in this long is not coming. */
const FREEZE_MAX_MS = 1_000

/** One live page behind a book entry. */
interface Live {
  view: WebContentsView
  link: CdpLink
  oopifs: Map<string, string>
  book: IndexBook
  control: SessionControl
  /** the last full text the thread was given, for the diff after an act */
  last: string | null
  /** notes the next answer starts with: it navigated, was handed back, woke from sleep */
  notes: string[]
  secrets: string[]
  /** the window showing it */
  window: BrowserWindow | null
  acting: boolean
  /** when the last agent act on it ended: an input event that trails it is not his */
  actedAt: number
  /** the page's fenced origin: the listener's literal loopback address and port (`http://127.0.0.1:5173`) */
  origin: string
}

export interface Timing {
  tool: string
  queueMs: number
  engineMs: number
  settleMs: number
  readMs: number
  bytes: number
}

export interface BrowserAnswer {
  text: string
  timing: Timing
}

/** The name the thread last read for a ref ("Apply"), for the pointer's words; '' when it had none. */
function nameOf(read: string | null, ref: number): string {
  const m = read ? new RegExp(`^\\s*\\[${ref}\\] [a-z ]+? ("(?:[^"\\\\]|\\\\.)*")`, 'm').exec(read) : null
  if (!m) return ''
  try {
    const name = JSON.parse(m[1]!) as string
    return name.length > 24 ? `${name.slice(0, 24)}…` : name
  } catch {
    return ''
  }
}

/** A path as a page's address takes it: always under the server's own origin, whatever was typed. */
const pathOf = (path: string | undefined): string => (!path ? '/' : path.startsWith('/') ? path : `/${path}`)

const hostOf = (url: string): string => {
  try {
    const u = new URL(url)
    // a page's own path, cut: it cannot make a header long
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}`.slice(0, 200)
  } catch {
    return url
  }
}

/**
 * The desktop engine (docs/agents/browser.md): pages are `WebContentsView`s owned by main, each in a live look's
 * session fence (lookLive.ts: only its own thread's dev server, in memory, no permission, no download, no popup, its
 * debugger held), read and driven through Electron's own debugger. The pane places a page's view in a window; a page
 * no window shows still reads and acts.
 */
export class DesktopBrowser extends EventEmitter {
  readonly book = new PageBook()
  private readonly live = new Map<string, Live>()
  /** Each page's refs, kept across a sleep or a failure: a number is never given twice on a page, so a ref the thread
   *  still holds from before can only be stale, never another element. */
  private readonly books = new Map<string, IndexBook>()
  private sweeper: NodeJS.Timeout | null = null
  scheme: LookScheme | null = null

  constructor(
    /** why pages cannot open here, or null */
    private readonly refusal: () => string | null,
    private readonly timingsFile: string | null
  ) {
    super()
  }

  available(): string | null {
    return this.refusal()
  }

  /** What a window shows of a thread's pages. */
  pagesOf(threadId: string): BrowserPage[] {
    return this.book.of(threadId).map((p) => this.face(p))
  }

  private face(p: PageEntry): BrowserPage {
    const live = this.live.get(p.id)
    const driver: BrowserPageDriver = live?.control.controller ? 'owner' : 'agent'
    const wc = live?.view.webContents
    const canGoBack = !!wc && !wc.isDestroyed() && wc.navigationHistory.canGoBack()
    return { id: p.id, threadId: p.threadId, url: p.url, title: p.title, port: p.port, state: p.state, ...(p.failure ? { failure: p.failure, failedBy: p.failedBy ?? 'server' } : {}), driver, canGoBack }
  }

  private changed(threadId: string): void {
    this.emit('pages', threadId, this.pagesOf(threadId))
  }

  /** The thread's dev servers here now. */
  servers(threadId: string): Promise<number[]> {
    return lookServersOf(threadId)
  }

  // ── pages ────────────────────────────────────────────────────────────

  /** A new page on the thread's own dev server; refused unless that server is the thread's and listening now. */
  async open(threadId: string, port: number, path = '/'): Promise<PageEntry | string> {
    const why = this.refusal()
    if (why) return why
    const { perThread } = this.book.max
    if (this.book.of(threadId).length >= perThread) return BROWSER_WORDS.tooManyOfYours(perThread)
    const entry = this.book.add(threadId, `http://localhost:${port}${pathOf(path)}`, port)
    const live = await this.attach(entry)
    if (typeof live === 'string') {
      this.book.retract(entry.id)
      this.books.delete(entry.id)
      return live
    }
    this.changed(threadId)
    return entry
  }

  /** The live view for a book entry, at its address: made in the look fence, its debugger held, loading. */
  private async attach(entry: PageEntry): Promise<Live | string> {
    const grant = await lookViewGrant(entry.url, entry.threadId)
    if (typeof grant === 'string') return BROWSER_WORDS.noSuchServer(entry.port)
    // The ceiling holds as a page opens, not at the next sweep: the least recently used page no window shows sleeps
    // first, and with every awake page on screen the open is refused.
    while (this.live.size >= this.book.max.pages) {
      const spare = this.book.spare(entry.id, (id) => this.live.has(id))
      if (!spare) return BROWSER_WORDS.tooMany(this.book.max.pages)
      this.drop(spare.id, 'asleep')
    }
    const view = new WebContentsView({
      webPreferences: {
        session: session.fromPartition(grant.partition, { cache: false }),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Only so the look session's own preload runs in every frame of the page (it refuses dropped files there, as
        // `hardenLookAttach` has it); sandboxed and isolated, with no Node, it brings nothing a page can reach.
        nodeIntegrationInSubFrames: true,
        nodeIntegrationInWorker: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        disableBlinkFeatures: LOOK_OFF_FEATURES,
        backgroundThrottling: true,
        devTools: false,
        spellcheck: false
      }
    })
    const wc = view.webContents
    if (!adoptLookView(wc, grant.grant, grant.partition, this.scheme)) {
      wc.close()
      return BROWSER_WORDS.cannotHold
    }
    view.setBounds(HIDDEN_BOUNDS)
    let book = this.books.get(entry.id)
    if (!book) this.books.set(entry.id, (book = new IndexBook()))
    book.forget(`${entry.id}:`)
    const live: Live = { view, link: debuggerLink(wc), oopifs: new Map(), book, control: new SessionControl(entry.threadId, () => this.changed(entry.threadId)), last: null, notes: [], secrets: [], window: null, acting: false, actedAt: 0, origin: new URL(grant.src).origin }
    this.live.set(entry.id, live)
    this.watch(entry, live, wc)
    entry.state = 'loading'
    delete entry.failure
    delete entry.failedBy
    // The load first: a new view has no renderer until it navigates, and the debugger's calls wait for one.
    void wc.loadURL(grant.src).catch(() => undefined)
    await this.enable(live)
    await this.hiddenSize(live, true)
    this.sweeper ??= setInterval(() => this.sweep(), SWEEP_MS)
    this.sweeper.unref?.()
    return live
  }

  private async enable(live: Live): Promise<void> {
    const { link } = live
    link.on('Target.attachedToTarget', (params) => {
      const info = params['targetInfo'] as { type: string; targetId: string }
      const sid = params['sessionId'] as string
      if (info.type !== 'iframe') return
      live.oopifs.set(info.targetId, sid)
      void Promise.all(['DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => link.send(m, {}, sid)))
        .then(() => link.send('Runtime.runIfWaitingForDebugger', {}, sid))
        .catch(() => undefined)
    })
    link.on('Target.detachedFromTarget', (params) => {
      for (const [frame, sid] of live.oopifs) if (sid === params['sessionId']) live.oopifs.delete(frame)
    })
    await Promise.all(['DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => link.send(m, {}))).catch(() => undefined)
    await link.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => undefined)
  }

  private watch(entry: PageEntry, live: Live, wc: WebContents): void {
    const renew = (note: string): void => {
      live.book.forget(`${entry.id}:`)
      live.last = null
      if (!live.notes.includes(note)) live.notes.push(note)
    }
    // The first navigation is the open itself: nothing the thread read is older than it.
    let opened = false
    wc.on('did-navigate', (_e, url) => {
      entry.url = url
      if (opened) renew(BROWSER_WORDS.navigated)
      opened = true
      this.changed(entry.threadId)
    })
    wc.on('did-navigate-in-page', (_e, url, isMain) => {
      if (!isMain) return
      entry.url = url
      this.changed(entry.threadId)
    })
    wc.on('page-title-updated', (_e, title) => {
      entry.title = cutTitle(title)
      this.changed(entry.threadId)
    })
    wc.on('did-start-loading', () => {
      if (entry.state !== 'asleep') entry.state = 'loading'
      delete entry.failure
      delete entry.failedBy
      this.changed(entry.threadId)
    })
    wc.on('did-stop-loading', () => {
      if (entry.state === 'loading') entry.state = 'live'
      this.changed(entry.threadId)
    })
    wc.on('did-fail-load', (_e, code, _desc, url, isMain) => {
      // -3 is a load the page itself stopped (a navigation replaced it)
      if (!isMain || code === -3) return
      entry.state = 'failed'
      entry.failure = BROWSER_WORDS.unreachable(hostOf(url).split('/')[0]!)
      entry.failedBy = 'server'
      this.changed(entry.threadId)
    })
    wc.on('render-process-gone', () => {
      entry.state = 'failed'
      entry.failure = BROWSER_WORDS.crashed
      entry.failedBy = 'page'
      this.changed(entry.threadId)
    })
    wc.on('focus', () => this.emit('focus', entry.id, true))
    wc.on('blur', () => this.emit('focus', entry.id, false))
    wc.on('before-input-event', (event, input) => {
      // An agent's key is the page's alone. Electron runs this for the debugger's keys too, so while an act runs nothing
      // is stopped, nothing is played to his window and the keyboard goes nowhere; a press of his own chords is refused
      // before it is ever sent (`agentPressRefusal`).
      if (live.acting) return
      const win = live.window
      if (!win || win.isDestroyed()) return
      // ⌃⌥ alone gives the keyboard back to Docket (DESIGN.md "Live browser")
      if (leaveKey(input)) {
        event.preventDefault()
        win.webContents.focus()
        this.emit('left', entry.id)
        return
      }
      if (windowKey(input, process.platform)) {
        event.preventDefault()
        win.webContents.send(BROWSER_VIEW.key, { key: input.key, code: input.code, metaKey: input.meta, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt })
      }
    })
    // His press on the page is how he takes it over: a real pointer press the browser itself dispatched. A page taking
    // focus is no press (a script can ask for focus), and neither is an agent's own click, or one trailing its act.
    wc.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type !== 'mouseDown' || live.acting || performance.now() - live.actedAt < ACT_TRAIL_MS) return
      this.emit('press', entry.id)
    })
    // the fence closes the contents when its listener goes or its grant is withdrawn
    wc.once('destroyed', () => {
      const had = this.live.get(entry.id)
      if (had?.view !== live.view) return
      this.live.delete(entry.id)
      void live.control.close()
      if (this.book.get(entry.id)?.state !== 'asleep') {
        entry.state = 'failed'
        if (!entry.failure) {
          entry.failure = BROWSER_WORDS.unreachable(`localhost:${entry.port}`)
          entry.failedBy = 'server'
        }
      }
      this.changed(entry.threadId)
    })
  }

  /** The page's live half, opened again when it slept or failed. */
  private async wake(entry: PageEntry): Promise<Live | string> {
    const had = this.live.get(entry.id)
    if (had) return had
    const why = this.refusal()
    if (why) return why
    const asleep = entry.state === 'asleep'
    const live = await this.attach(entry)
    if (typeof live === 'string') return live
    if (asleep) live.notes.push(BROWSER_WORDS.reloaded)
    this.changed(entry.threadId)
    return live
  }

  /** Every minute or so: pages hidden and unused sleep, pages unused and unseen for an hour close. */
  sweep(): void {
    const { sleep, close } = this.book.sweep()
    for (const id of sleep) this.drop(id, 'asleep')
    for (const id of close) this.close(id)
  }

  /** The page's view goes; its address stays in the book, and the next read or show opens it again. */
  private drop(id: string, state: 'asleep'): void {
    const entry = this.book.get(id)
    const live = this.live.get(id)
    if (!entry || !live) return
    entry.state = state
    this.live.delete(id)
    this.detach(live)
    if (!live.view.webContents.isDestroyed()) live.view.webContents.close()
    this.changed(entry.threadId)
  }

  close(id: string): void {
    const entry = this.book.get(id)
    if (!entry) return
    const live = this.live.get(id)
    this.book.remove(id)
    this.live.delete(id)
    this.books.delete(id)
    if (live) {
      this.detach(live)
      void live.control.close()
      if (!live.view.webContents.isDestroyed()) live.view.webContents.close()
    }
    this.changed(entry.threadId)
  }

  /** Every page of a thread closed: it was archived. */
  closeThread(threadId: string): void {
    for (const p of this.book.of(threadId)) this.close(p.id)
  }

  // ── his side: where a page is drawn ──────────────────────────────────

  async show(id: string, win: BrowserWindow, bounds: Rectangle): Promise<void> {
    const entry = this.book.get(id)
    if (!entry) return
    const live = await this.wake(entry)
    if (typeof live === 'string') return
    if (live.window && live.window !== win) this.detach(live)
    if (live.window !== win) {
      win.contentView.addChildView(live.view)
      live.window = win
      await this.hiddenSize(live, false)
    }
    live.view.setBounds(bounds)
    live.view.setVisible(true)
    this.book.setShown(id, true)
  }

  /**
   * Out of sight but still in its window (`setVisible(false)`): a hidden view keeps painting at its size and a still
   * of it still comes, while one taken out of the window never answers a capture (B0, Electron 39 on macOS). It leaves
   * the window only for another window, a sleep or a close.
   */
  hide(id: string): void {
    const live = this.live.get(id)
    if (live?.window && !live.window.isDestroyed()) live.view.setVisible(false)
    this.book.setShown(id, false)
  }

  private detach(live: Live): void {
    const shown = live.window !== null
    if (live.window && !live.window.isDestroyed()) live.window.contentView.removeChildView(live.view)
    live.window = null
    live.view.setBounds(HIDDEN_BOUNDS)
    if (shown) void this.hiddenSize(live, true)
  }

  /**
   * A view in no window lays out at 1×1 (measured on Electron 39 under Linux), so a hidden page is told it is a desktop
   * window's size by the debugger's emulation, and told no longer once a window shows it at its real size.
   */
  private async hiddenSize(live: Live, hidden: boolean): Promise<void> {
    const { width, height } = HIDDEN_BOUNDS
    await (hidden ? live.link.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false }) : live.link.send('Emulation.clearDeviceMetricsOverride')).catch(() => undefined)
  }

  /** A still of the page for a layer to draw over: the view stays up until the window says the still is drawn. */
  async freeze(id: string): Promise<string | null> {
    const live = this.live.get(id)
    // A view in no window never answers a capture (the call hangs: B0 on macOS, and here under Linux), so only a page in a
    // window gives a still, shown or hidden there; one never shown gives none.
    if (!live || !live.window || live.view.webContents.isDestroyed()) return null
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), FREEZE_MAX_MS)))
    const hidden = !this.book.get(id)?.shown
    const image = await Promise.race([live.view.webContents.capturePage(undefined, { stayHidden: hidden }), late]).finally(() => clearTimeout(timer))
    return !image || image.isEmpty() ? null : `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}`
  }

  /** His own navigation from the bar: back, forward, reload, or an address of the page's own server. */
  async navigate(id: string, how: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
    const entry = this.book.get(id)
    const live = this.live.get(id)
    // Try again on a page the fence closed (its server went and came back): the page opens anew at its address.
    if (!live && entry && how === 'reload') return void (await this.wake(entry))
    if (!live) return
    const h = live.view.webContents.navigationHistory
    if (how === 'back' && h.canGoBack()) h.goBack()
    else if (how === 'forward' && h.canGoForward()) h.goForward()
    else if (how === 'reload') live.view.webContents.reload()
    else if (how === 'stop') live.view.webContents.stop()
  }

  setScheme(scheme: LookScheme): void {
    this.scheme = scheme
    for (const live of this.live.values()) setLookScheme(live.view.webContents, scheme)
  }

  async take(id: string, viewer: string): Promise<void> {
    const live = this.live.get(id)
    if (!live) return
    await live.control.take(viewer)
    live.view.webContents.focus()
  }

  async handBack(id: string, viewer: string): Promise<void> {
    const entry = this.book.get(id)
    const live = this.live.get(id)
    if (!entry || !live) return
    await live.control.release(viewer)
    live.book.forget(`${id}:`)
    live.last = null
    live.notes.push(BROWSER_WORDS.handedBackNote)
    this.emit('handedBack', entry.threadId, id)
  }

  // ── the thread's side ────────────────────────────────────────────────

  private async withPage(threadId: string, pageId: string | undefined, tool: string, run: (entry: PageEntry, live: Live, t: Timing) => Promise<string>): Promise<BrowserAnswer> {
    const t: Timing = { tool, queueMs: 0, engineMs: 0, settleMs: 0, readMs: 0, bytes: 0 }
    const started = performance.now()
    const done = (text: string): BrowserAnswer => {
      t.bytes = Buffer.byteLength(text)
      t.engineMs = Math.max(0, Math.round(performance.now() - started - t.queueMs - t.settleMs - t.readMs))
      void this.journal(threadId, t)
      return { text, timing: t }
    }
    const entry = this.book.pick(threadId, pageId)
    if (!entry) return done(pageId ? BROWSER_WORDS.noSuchPage(pageId) : BROWSER_WORDS.noPage)
    const woken = await this.wake(entry)
    if (typeof woken === 'string') return done(`${BROWSER_WORDS.refused}: ${woken}`)
    const queued = performance.now()
    try {
      const text = await woken.control.agent(threadId, async () => {
        t.queueMs = Math.round(performance.now() - queued)
        this.book.touch(entry.id)
        return run(entry, woken, t)
      })
      return done(maskValues(text, woken.secrets))
    } catch (err) {
      if (err instanceof BrowserControlInterrupted) return done(err.reason === 'ownerDrives' ? BROWSER_WORDS.ownerDrives : `${BROWSER_WORDS.refused}: ${err.message}`)
      if (err instanceof ReaderRefusal) return done(`${BROWSER_WORDS.refused}: ${err.error.message}`)
      return done(`${BROWSER_WORDS.refused}: ${(err as Error).message}`)
    }
  }

  private header(entry: PageEntry, live: Live): (url: string) => string {
    return (url) => `${entry.id} · ${hostOf(url || entry.url)}${live.control.controller ? ' · he drives' : ''}`
  }

  private others(entry: PageEntry): string[] {
    return this.book.of(entry.threadId).filter((p) => p.id !== entry.id).map((p) => `${p.id} ${p.title || hostOf(p.url)}`)
  }

  private async read(entry: PageEntry, live: Live, t: Timing, o: { root?: number; full?: boolean }): Promise<PageRead> {
    const r0 = performance.now()
    const read = await readPage(live.link, '', live.oopifs, live.book, { page: entry.id, label: this.header(entry, live), others: this.others(entry), ...o })
    t.readMs += Math.round(performance.now() - r0)
    // kept across a navigation, so a value the next page echoes stays hidden; capped, so a page cannot make it large
    live.secrets = capSecrets([...live.secrets, ...read.secrets])
    entry.title = read.title || entry.title
    return read
  }

  private tail(read: PageRead): string {
    return read.below ? `\n${MORE_BELOW(read.below)}` : ''
  }

  private notes(live: Live): string {
    const n = live.notes.splice(0)
    return n.length ? `${n.join('\n')}\n` : ''
  }

  private async settled(entry: PageEntry, live: Live, t: Timing, w: typeof ACT_SETTLE): Promise<void> {
    const s0 = performance.now()
    await settle(live.link, '', w)
    t.settleMs += Math.round(performance.now() - s0)
    if (entry.state === 'failed') throw new ReaderRefusal({ kind: 'window_not_found', message: entry.failure ?? BROWSER_WORDS.crashed })
  }

  /** `browser_open`: a new page on the thread's server, its first read in the same answer. */
  async openTool(threadId: string, args: { port?: number; path?: string; page?: string }): Promise<BrowserAnswer> {
    const started = performance.now()
    let port = args.port
    if (port === undefined) {
      const servers = await this.servers(threadId)
      if (servers.length !== 1) return { text: servers.length ? BROWSER_WORDS.whichServer(servers) : BROWSER_WORDS.noServer, timing: { tool: 'browser_open', queueMs: 0, engineMs: Math.round(performance.now() - started), settleMs: 0, readMs: 0, bytes: 0 } }
      port = servers[0]!
    }
    const reuse = args.page && args.page !== 'new' ? this.book.pick(threadId, args.page) : undefined
    let entry: PageEntry | string
    if (reuse && this.live.get(reuse.id)?.control.controller) entry = BROWSER_WORDS.ownerDrives
    else if (reuse) {
      if (reuse.port !== port) {
        this.close(reuse.id)
        entry = await this.open(threadId, port, args.path)
      } else {
        entry = reuse
        // at the page's own fenced origin: the fence answers the listener's literal address and no name
        const live = this.live.get(reuse.id)
        if (live) void live.view.webContents.loadURL(`${live.origin}${pathOf(args.path)}`).catch(() => undefined)
        else reuse.url = `http://localhost:${port}${pathOf(args.path)}`
      }
    } else entry = await this.open(threadId, port, args.path)
    if (typeof entry === 'string') return { text: entry === BROWSER_WORDS.ownerDrives ? entry : `${BROWSER_WORDS.refused}: ${entry}`, timing: { tool: 'browser_open', queueMs: 0, engineMs: Math.round(performance.now() - started), settleMs: 0, readMs: 0, bytes: 0 } }
    this.emit('opened', threadId, entry.id)
    const opened = entry
    const answer = await this.withPage(threadId, opened.id, 'browser_open', async (e, live, t) => {
      await this.settled(e, live, t, OPEN_SETTLE)
      live.notes = live.notes.filter((n) => n !== BROWSER_WORDS.navigated)
      const read = await this.read(e, live, t, {})
      live.last = read.text
      return `${this.notes(live)}${BROWSER_WORDS.untrusted}\n${read.text}${this.tail(read)}`
    })
    answer.timing.engineMs += Math.round(performance.now() - started) - answer.timing.engineMs - answer.timing.queueMs - answer.timing.settleMs - answer.timing.readMs
    return answer
  }

  /** `browser_read`: the page, a subtree, or the whole page. */
  readTool(threadId: string, args: { page?: string; ref?: number; full?: boolean }): Promise<BrowserAnswer> {
    return this.withPage(threadId, args.page, 'browser_read', async (entry, live, t) => {
      if (entry.state === 'failed') return `${BROWSER_WORDS.refused}: ${entry.failure}`
      const read = await this.read(entry, live, t, { ...(args.ref !== undefined ? { root: args.ref } : {}), ...(args.full ? { full: true } : {}) })
      if (args.ref === undefined) live.last = read.text
      return `${this.notes(live)}${BROWSER_WORDS.untrusted}\n${read.text}${this.tail(read)}`
    })
  }

  /** `browser_act`: the steps in order, stopping at the first that fails, then the diff since the last read. */
  actTool(threadId: string, args: { page?: string; steps: Step[]; wait?: { text?: string; gone?: string; url?: string; ms?: number } }): Promise<BrowserAnswer> {
    return this.withPage(threadId, args.page, 'browser_act', async (entry, live, t) => {
      if (entry.state === 'failed') return `${BROWSER_WORDS.refused}: ${entry.failure}`
      const lines: string[] = []
      const history = live.view.webContents.navigationHistory
      // Where his keyboard is before the act: an act never moves it (below).
      const his = live.window && !live.window.isDestroyed() && live.window.webContents.isFocused() ? live.window : null
      live.acting = true
      try {
        const page = {
          link: live.link,
          sid: '',
          oopifs: live.oopifs,
          book: live.book,
          page: entry.id,
          pressRefusal: (combo: string) => agentPressRefusal(combo, process.platform),
          history: { back: () => (history.canGoBack() ? (history.goBack(), true) : false), forward: () => (history.canGoForward() ? (history.goForward(), true) : false), reload: () => live.view.webContents.reload() },
          pointer: (x: number, y: number, verb: string, ref?: number) => this.emit('pointer', entry.id, { x, y, label: [verb, ref === undefined ? '' : nameOf(live.last, ref)].filter(Boolean).join(' ') })
        }
        for (const [i, step] of [...args.steps, ...(args.wait ? [{ do: 'wait' as const, ...args.wait }] : [])].entries()) {
          try {
            lines.push(await runStep(page, step))
          } catch (err) {
            const why = err instanceof ReaderRefusal ? err.error.message : (err as Error).message
            lines.push(`✗ ${step.do}: ${why}`)
            if (i < args.steps.length - 1) lines.push(BROWSER_WORDS.stoppedAt(i + 1, args.steps.length))
            break
          }
        }
      } finally {
        live.acting = false
        live.actedAt = performance.now()
        // If the act's keys drew the keyboard into the page, it goes back to where he was typing: unless he took the
        // page meanwhile, nothing he types lands in a page the thread reads.
        if (his && !his.isDestroyed() && !live.control.controller && !live.view.webContents.isDestroyed() && live.view.webContents.isFocused()) his.webContents.focus()
      }
      await this.settled(entry, live, t, ACT_SETTLE)
      const navigated = live.notes.includes(BROWSER_WORDS.navigated)
      const read = await this.read(entry, live, t, {})
      const diff = diffObservation(live.last, read.text, { navigated })
      live.last = read.text
      return `${lines.join('\n')}\n${this.notes(live)}${BROWSER_WORDS.untrusted}\n${diff.text}${diff.kind === 'full' ? this.tail(read) : ''}`
    })
  }

  /** `browser_pages`: every page of the thread, or one closed. */
  pagesTool(threadId: string, args: { close?: string }): BrowserAnswer {
    if (args.close) {
      const p = this.book.pick(threadId, args.close)
      // a page he holds is his: the thread cannot close it under him
      if (p && this.live.get(p.id)?.control.controller) return { text: BROWSER_WORDS.ownerDrives, timing: { tool: 'browser_pages', queueMs: 0, engineMs: 0, settleMs: 0, readMs: 0, bytes: 0 } }
      if (p) this.close(p.id)
    }
    const pages = this.book.of(threadId)
    // each title is its page's own words, quoted and cut
    const text = pages.length
      ? `${BROWSER_WORDS.untrusted}\n` + pages.map((p) => `${p.id} ${JSON.stringify(p.title)} · ${hostOf(p.url)} · ${p.state === 'failed' ? (p.failure ?? 'failed') : p.state}${this.live.get(p.id)?.control.controller ? ' · he drives' : ''}`).join('\n')
      : BROWSER_WORDS.noPage
    return { text, timing: { tool: 'browser_pages', queueMs: 0, engineMs: 0, settleMs: 0, readMs: 0, bytes: Buffer.byteLength(text) } }
  }

  /** One line a call, for the bench and the speed pass; past 2 MB the file starts over, its last run kept beside it. */
  private async journal(threadId: string, t: Timing): Promise<void> {
    if (!this.timingsFile) return
    await mkdir(join(this.timingsFile, '..'), { recursive: true }).catch(() => undefined)
    const size = await stat(this.timingsFile).then((f) => f.size, () => 0)
    if (size > TIMINGS_MAX_BYTES) await rename(this.timingsFile, `${this.timingsFile}.1`).catch(() => undefined)
    await appendFile(this.timingsFile, `${JSON.stringify({ at: Date.now(), threadId, ...t })}\n`).catch(() => undefined)
  }
}
