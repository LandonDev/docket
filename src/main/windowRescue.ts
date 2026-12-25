import { app, BrowserWindow, dialog, ipcMain, powerMonitor, webContents, WebContentsView, type WebContents } from 'electron'
import { availableParallelism } from 'node:os'
import { APP_NAME } from '../shared/appName'
import { PAGE_PROBE, safeWords, WINDOW_PULSE, WINDOW_PULSE_ACK } from '../shared/windowWatch'
import { pageOf } from './serverWindow'
import { coverPct, mostCovered, PULSE_MS, RELOAD_TAKE_MS, SelfReload, stackField, WAKE_GRACE_MS, windowField, WindowPulse, type PulseAction, type PulseFacts, type WindowFacts } from './windowWatch'

/**
 * A window that stops answering, got back without a quit (docs/agents/renderer-over-time.md "A window that stops
 * answering"; the rules are windowWatch.ts). Main watches each app window's page:
 *
 *   - a pulse every PULSE_MS that the preload answers, and Electron's `unresponsive` and `responsive`;
 *   - a silent page gets a `window-hang` line in stalls.log (what it last said of itself, its process, the GPU's,
 *     its guests, the native views over it and its JavaScript call stack), then a dialog that offers to reload it;
 *   - Reload Window, from the dialog or the View menu, takes every native view off the window and reloads its page;
 *     a reload that does not take ends the page's process and loads it again. The host and every thread go on;
 *   - a page whose process dies by itself is loaded again once (`SelfReload`);
 *   - a reload or a quit by him writes what lay in and over the window (`window-reload`, `window-quit`), since a
 *     window can answer and still take no press.
 *
 * Nothing here reads a title, a name or an address, and the page does no work for it but its answer to a pulse.
 */

/**
 * Where a line goes (stalls.ts `recordWindowLine`, set once the server's half has loaded). `now` writes before it
 * returns, for a quit; `brief` is a line that follows another and carries neither the window's asks nor the host's context.
 */
export interface LineOpts {
  now?: boolean
  brief?: boolean
}
type Sink = (line: string, opts?: LineOpts) => void
let sink: Sink | null = null
const held: { line: string; opts?: LineOpts }[] = []
const HELD_MAX = 40
const BRIEF: LineOpts = { brief: true }

function log(line: string, opts?: LineOpts): void {
  if (sink) sink(line, opts)
  else if (held.length < HELD_MAX) held.push({ line: `${line} at=${new Date().toISOString()}`, opts })
}

export function setWindowLog(to: Sink): void {
  sink = to
  for (const { line, opts } of held.splice(0)) to(line, opts)
}

interface Watched {
  win: BrowserWindow
  slot: string
  pulse: WindowPulse
  self: SelfReload
  /** What the page last said of itself with a pulse, and when. */
  said: string
  saidAt: number
  /** The dialog on screen, to take it down when the page answers again. */
  asking: AbortController | null
  /** A reload under way: who asked, when, and whether a new page has started. */
  reloading: { by: string; at: number; took: boolean; forced: boolean; timer: NodeJS.Timeout } | null
  /** The page's process is being ended by us: its going is no crash. */
  ending: boolean
  /** A shown native view covers the window: said once. */
  covered: boolean
}

const watched = new Map<number, Watched>()
/** Each owner of native views takes its own off a window whose page goes (browserViews.ts). */
const leavers = new Set<(win: BrowserWindow) => void>()
let asleep = false
let timer: NodeJS.Timeout | null = null

/** A proof's answer to the dialog, on an isolated instance alone: `reload` or `wait` answer it unseen, `show` shows it though the window is not in front. */
const proofAnswer = (): string | null => (process.env.TEMP_CODE_USER_DATA ? (process.env.TEMP_CODE_RESCUE_ANSWER ?? null) : null)

export function onWindowLeaving(take: (win: BrowserWindow) => void): void {
  leavers.add(take)
}

/**
 * Every process's CPU and memory. Electron counts a process's CPU since the last read, so the pulse reads once at
 * every tick and a line written in that tick takes that read: a second read a moment later would say 0%. A line
 * written between ticks reads anew, and its figures are the time since the last tick.
 */
let metricsRead: { at: number; all: Electron.ProcessMetric[] } | null = null
function processMetrics(fresh = false): Electron.ProcessMetric[] {
  const now = Date.now()
  if (fresh || !metricsRead || now - metricsRead.at > 250) metricsRead = { at: now, all: app.getAppMetrics() }
  return metricsRead.all
}

/**
 * Electron says a process's CPU as a share of every core (a page in an endless loop read 6% on 18 cores). A line
 * says it as a share of one core, so a loop reads about 100%.
 */
const CORES = Math.max(1, availableParallelism())
const ofOneCore = (m: Electron.ProcessMetric): number => m.cpu.percentCPUUsage * CORES

const usable = (w: Watched): boolean => !w.win.isDestroyed() && !w.win.webContents.isDestroyed()

function pulseFacts(w: Watched): PulseFacts {
  if (!usable(w)) return { watchable: false, focused: false }
  const wc = w.win.webContents
  const watchable = !asleep && !w.reloading && w.win.isVisible() && !w.win.isMinimized() && !wc.isLoadingMainFrame() && !wc.isCrashed() && !wc.isDevToolsOpened() && !wc.debugger.isAttached()
  // In front: the window itself, or a window its page draws (a server's terminal, serverWindow.ts), which hangs with it.
  const front = w.win.isFocused() || pageOf(BrowserWindow.getFocusedWindow()) === w.win
  return { watchable, focused: front || proofAnswer() !== null }
}

/** The window as main sees it: its state, the native views over it, its guests and every process. */
export function windowFacts(w: Pick<Watched, 'win' | 'slot'>): WindowFacts {
  const { win } = w
  const wc = win.webContents
  const content = win.getContentBounds()
  const metrics = processMetrics()
  const pid = wc.isCrashed() ? 0 : wc.getOSProcessId()
  const own = metrics.find((m) => m.pid === pid)
  return {
    slot: w.slot,
    content: { x: 0, y: 0, width: content.width, height: content.height },
    focused: win.isFocused(),
    visible: win.isVisible(),
    minimized: win.isMinimized(),
    fullScreen: win.isFullScreen(),
    views: win.contentView.children.map((view) => {
      const page = view instanceof WebContentsView
      return { bounds: view.getBounds(), visible: view.getVisible(), kind: page ? ('page' as const) : ('view' as const), ...(page && (view.webContents.isDestroyed() || view.webContents.isCrashed()) ? { crashed: true } : {}) }
    }),
    guests: webContents
      .getAllWebContents()
      .filter((guest) => !guest.isDestroyed() && guest.hostWebContents === wc)
      .map((guest) => ({ type: guest.getType(), crashed: guest.isCrashed() })),
    page: own ? { cpu: ofOneCore(own), memoryMb: Math.round(own.memory.workingSetSize / 1024) } : null,
    processes: metrics.filter((m) => m.pid !== pid).map((m) => ({ type: m.type, cpu: ofOneCore(m), memoryMb: Math.round(m.memory.workingSetSize / 1024), ...(m.name ? { name: m.name } : {}) }))
  }
}

/** The longest a page is waited for to say what lies in it. */
const PROBE_MS = 400

const within = <T>(work: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms)
    work.then(
      (value) => {
        clearTimeout(t)
        resolve(value)
      },
      () => {
        clearTimeout(t)
        resolve(null)
      }
    )
  })

/** The page's running JavaScript, when it runs any: a loop has a stack, a page held in native code has none. */
async function stackOf(wc: WebContents): Promise<string> {
  const frame = wc.mainFrame as { collectJavaScriptCallStack?: () => Promise<string | void> }
  if (typeof frame.collectJavaScriptCallStack !== 'function') return stackField(null, 'unsupported')
  let refused = false
  const stack = await within(
    frame.collectJavaScriptCallStack().then((s) => {
      if (typeof s !== 'string') refused = true
      return s
    }),
    2_000
  )
  return stackField(typeof stack === 'string' ? stack : null, refused ? 'unavailable' : 'none-in-2s')
}

/** What the page says lies in and over it (shared/windowWatch.ts `PAGE_PROBE`), when it answers in time. */
async function pageSays(w: Watched): Promise<string> {
  if (!usable(w) || w.pulse.hung || w.win.webContents.isCrashed() || w.win.webContents.isLoadingMainFrame()) return 'page: silent'
  const said = await within(w.win.webContents.executeJavaScript(PAGE_PROBE, false) as Promise<unknown>, PROBE_MS)
  return typeof said === 'string' ? `page: ${safeWords(said, 1_200)}` : 'page: silent'
}

const saidField = (w: Watched, now: number): string => (w.saidAt ? `said=[${w.said}]@${Math.round((now - w.saidAt) / 1000)}s` : 'said=-')

async function record(w: Watched): Promise<void> {
  if (!usable(w)) return
  const now = Date.now()
  // The facts first, as they stand at the record; the stack may take two seconds to come or not come.
  const head = `window-hang ${windowField(windowFacts(w))} silent=${Math.round(w.pulse.hungFor(now))}ms ${saidField(w, now)}`
  log(`${head} ${await stackOf(w.win.webContents)}`)
}

function takeDown(w: Watched): void {
  w.asking?.abort()
  w.asking = null
}

async function ask(w: Watched, again = false): Promise<void> {
  if (!usable(w) || w.asking) return
  const proof = proofAnswer()
  const now = Date.now()
  log(`window-ask slot=${w.slot} silent=${Math.round(w.pulse.hungFor(now))}ms${again ? ' again' : ''}`, BRIEF)
  let reload: boolean
  if (proof === 'reload' || proof === 'wait') reload = proof === 'reload'
  else {
    const asking = (w.asking = new AbortController())
    const answer = await dialog
      .showMessageBox(w.win, {
        message: again ? `${APP_NAME}’s window stopped again.` : `${APP_NAME}’s window stopped answering.`,
        detail: 'Your threads are still running.',
        buttons: ['Reload Window', again ? 'Not Now' : 'Wait'],
        defaultId: 0,
        cancelId: 1,
        signal: asking.signal
      })
      .catch(() => null)
    if (w.asking !== asking) return
    w.asking = null
    // Taken down because the page answered again: nothing to do.
    if (!answer || asking.signal.aborted) return
    reload = answer.response === 0
  }
  if (reload) reloadWindow(w.win, { by: 'dialog' })
  else {
    w.pulse.waited(Date.now())
    log(`window-wait slot=${w.slot}`, BRIEF)
  }
}

function run(w: Watched, actions: PulseAction[]): void {
  for (const action of actions) {
    if (action === 'send') {
      if (usable(w)) w.win.webContents.send(WINDOW_PULSE, w.pulse.next)
    } else if (action === 'record') void record(w)
    else if (action === 'ask') void ask(w)
    else {
      takeDown(w)
      log(`window-back slot=${w.slot}`, BRIEF)
    }
  }
}

function tick(w: Watched): void {
  if (!usable(w)) return
  run(w, w.pulse.tick(Date.now(), pulseFacts(w)))
  // A window that answers and still takes no press: a shown native view over nearly all of it, said once.
  const facts = { views: w.win.contentView.children.map((view) => ({ bounds: view.getBounds(), visible: view.getVisible(), kind: 'view' as const })), content: w.win.getContentBounds() }
  const covered = mostCovered(facts) >= 90
  if (covered && !w.covered) log(`window-covered ${windowField(windowFacts(w))} ${saidField(w, Date.now())}`)
  w.covered = covered
}

/** Every native view over the window goes out of sight: its owner's first, then any left that covers part of it. */
function clearOver(win: BrowserWindow): void {
  for (const take of leavers) {
    try {
      take(win)
    } catch (err) {
      console.error('[window] a native view was not taken off', err)
    }
  }
  if (win.isDestroyed()) return
  const content = win.getContentBounds()
  // A page parked with one pixel inside the window (the browser engine's `atEdge`) lies over nothing and stays.
  for (const view of win.contentView.children) if (view.getVisible() && coverPct(view.getBounds(), content) >= 1) view.setVisible(false)
}

/**
 * Reload a window's page, hung or not: what lay over it is logged and taken off, then the page reloads; a reload that
 * has started no new page within RELOAD_TAKE_MS ends the page's process, and the page loads in a new one.
 */
export function reloadWindow(win: BrowserWindow, opts: { by: 'menu' | 'dialog' | 'self'; ignoreCache?: boolean }): void {
  if (win.isDestroyed()) return
  const wc = win.webContents
  const w = watched.get(wc.id)
  const load = (): void => (opts.ignoreCache ? wc.reloadIgnoringCache() : wc.reload())
  if (!w) return load()
  if (w.reloading) clearTimeout(w.reloading.timer)
  // A page whose process is gone loads in a new one: nothing to wait for and nothing to end.
  const gone = wc.isCrashed()
  const reloading: NonNullable<Watched['reloading']> = (w.reloading = {
    by: opts.by,
    at: Date.now(),
    took: false,
    forced: false,
    timer: setTimeout(() => {
      if (w.reloading !== reloading || reloading.took || gone || !usable(w) || wc.isCrashed()) return
      // The page never let go: its process ends, and `render-process-gone` loads the page in a new one.
      reloading.forced = true
      w.ending = true
      log(`window-reload-forced slot=${w.slot} by=${opts.by} after=${Date.now() - reloading.at}ms`, BRIEF)
      wc.forcefullyCrashRenderer()
    }, RELOAD_TAKE_MS + PROBE_MS)
  })
  const facts = windowField(windowFacts(w))
  const said = saidField(w, Date.now())
  const hung = w.pulse.hung
  takeDown(w)
  clearOver(win)
  // The old page is asked what lay in it before it goes: a page that answers does so at once, and one that is known
  // silent is not asked. The reload waits for the answer, PROBE_MS at most.
  void pageSays(w).then((page) => {
    log(`window-reload by=${opts.by}${hung ? ' hung' : ''} ${facts} ${said} ${page}`)
    if (w.reloading !== reloading || !usable(w)) return
    w.pulse.reset(Date.now())
    load()
  })
}

/** A window main made for the app: its page is watched until the window closes. */
export function watchWindow(win: BrowserWindow, slot: string): void {
  const wc = win.webContents
  const w: Watched = { win, slot, pulse: new WindowPulse(), self: new SelfReload(), said: '', saidAt: 0, asking: null, reloading: null, ending: false, covered: false }
  watched.set(wc.id, w)
  wc.on('unresponsive', () => run(w, w.pulse.unresponsive(Date.now(), pulseFacts(w))))
  wc.on('responsive', () => run(w, w.pulse.answered()))
  // A new page starts: nothing is known of it until it answers, and no view of the old page's lies over it.
  wc.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    w.pulse.reset(Date.now())
    w.said = ''
    w.saidAt = 0
    takeDown(w)
    if (!w.reloading) clearOver(win)
  })
  wc.on('did-navigate', () => {
    if (!w.reloading) return
    w.reloading.took = true
    clearTimeout(w.reloading.timer)
  })
  wc.on('did-finish-load', () => {
    const done = w.reloading
    if (!done) return
    w.reloading = null
    clearTimeout(done.timer)
    log(`window-reloaded slot=${w.slot} by=${done.by} how=${done.forced ? 'ended' : 'reload'} ms=${Date.now() - done.at}`, BRIEF)
  })
  wc.on('render-process-gone', (_event, details) => {
    const now = Date.now()
    w.pulse.reset(now)
    takeDown(w)
    if (w.ending) {
      // Ended by us for a reload that did not take: the page loads in a new process.
      w.ending = false
      setImmediate(() => usable(w) && wc.reload())
      return
    }
    log(`window-page-gone reason=${safeWords(details.reason, 40)} code=${details.exitCode} ${windowField(windowFacts(w))} ${saidField(w, now)}`)
    if (details.reason === 'clean-exit') return
    if (w.self.allow(now)) reloadWindow(win, { by: 'self' })
    else void ask(w, true)
  })
  // A hung window that comes to the front is asked about at once, not a pulse later.
  win.on('focus', () => tick(w))
  win.on('closed', () => {
    takeDown(w)
    if (w.reloading) clearTimeout(w.reloading.timer)
    watched.delete(wc.id)
  })
}

/** Once, before any window: the pulse, its answers, the computer's sleep and the processes that go. */
export function registerWindowRescue(): void {
  if (timer) return
  ipcMain.on(WINDOW_PULSE_ACK, (event, _seq: unknown, words: unknown) => {
    const w = watched.get(event.sender.id)
    // Only the window's own page answers for it: never a frame inside it.
    if (!w || event.senderFrame !== event.sender.mainFrame) return
    w.said = safeWords(words)
    w.saidAt = Date.now()
    run(w, w.pulse.answered())
  })
  const rest = (sleeping: boolean) => (): void => {
    asleep = sleeping
    const now = Date.now()
    for (const w of watched.values()) w.pulse.reset(now, WAKE_GRACE_MS)
  }
  powerMonitor.on('suspend', rest(true))
  powerMonitor.on('resume', rest(false))
  // A lock or an unlock changes what the system gives a window it does not show: a grace, as after a wake.
  const grace = (): void => {
    const now = Date.now()
    for (const w of watched.values()) w.pulse.reset(now, WAKE_GRACE_MS)
  }
  powerMonitor.on('lock-screen', grace)
  powerMonitor.on('unlock-screen', grace)
  // The GPU's process or a helper went: Chromium starts it again by itself, and the log says it went.
  app.on('child-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return
    log(`process-gone type=${safeWords(details.type, 24)} reason=${safeWords(details.reason, 40)} code=${details.exitCode}${details.name ? ` name=${safeWords(details.name, 40)}` : ''}`, BRIEF)
  })
  timer = setInterval(() => {
    if (!watched.size) return
    // One read a pulse: a record written in this tick says the CPU of the 4 s before it (`processMetrics`).
    processMetrics(true)
    for (const w of watched.values()) tick(w)
  }, PULSE_MS)
  timer.unref()
}

/** His quit: what lay in and over each window as he left it, written before the quit goes on. */
export function noteOwnerQuit(): void {
  const now = Date.now()
  for (const w of watched.values()) {
    if (!usable(w)) continue
    log(`window-quit${w.pulse.hung ? ' hung' : ''} ${windowField(windowFacts(w))} ${saidField(w, now)}`, { now: true })
    void pageSays(w).then((page) => log(`window-quit slot=${w.slot} ${page}`, { now: true, brief: true }))
  }
}
