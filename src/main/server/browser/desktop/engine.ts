import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { appendFile, mkdir, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WebContentsView, type BrowserWindow, type DownloadItem, type Rectangle, type WebContents } from 'electron'
import { parseTarget, type BrowserTarget } from '@shared/browserAddress'
import { diffObservation, MORE_BELOW } from '@shared/computer/diff'
import { BROWSER_VIEW, type BrowserNotice, type BrowserPage, type BrowserPageDriver } from '@shared/browserPane'
import { lookEndpointOf, lookServersOf, lookWebAt, refreshLookEndpoints, setLookScheme, type LookScheme } from '../../../lookLive'
import { IndexBook } from '../box/ax'
import { BrowserControlInterrupted, SessionControl } from '../control'
import { classOfAddress, isLocalName, navigationRefusal } from '../fence'
import { digestOf, FILE_LIMITS, freeName, safeName, sizeWords, vetUpload } from '../files'
import { consoleText, LOG_KINDS, PageLog, type LogKind } from '../logs'
import { capSecrets, maskValues } from '../mask'
import { agentPressRefusal, leaveKey, windowKey } from '../ownKeys'
import { PageBook, type PageDownload, type PageEntry, type PageFailure } from '../pageBook'
import { jarPartition, Jars, pagePreferences, siteRefusal, type PageOwner } from '../session'
import { runStep, type ActPage, type Step } from '../reader/act'
import { jobPageRefusal } from '../closedHosts'
import { asAction, heldStep, movesAbout, PAGE_HOLD, pageScreen, pressedStep, readStep, type JobCaller } from './held'
import { debuggerLink, ReaderRefusal, type CdpLink } from '../reader/link'
import { cutTitle, readPage, type PageRead } from '../reader/read'
import { isSessionBusy, settle, trackLink, type SettleOptions } from '../reader/settle'
import { BROWSER_WORDS } from '../words'
import type { KeysState } from '../../../keys/hooks'
import { matchSite } from '../../../keys/site'
import { fillSignIn, SIGN_IN_WORDS } from '../signIn'
import { SIGN_IN_FAILED } from '@shared/keys'
import { asksOther, confirmOf, heldTargets, unbound, type HeldTarget, type OutwardRead, type Screen } from '@shared/computer/outward'
import type { ComputerAction } from '@shared/computer/protocol'
import { leftOpen, type ComputerToolOutcome } from '../../computer/result'
import type { HeldComputerCall } from '../../computer/run'
import { landShotBytes, nextShotNumber } from '../../computer/shots'

/** A page's own size while no window shows it: reads and acts lay it out as a desktop window would. */
const HIDDEN_BOUNDS: Rectangle = { x: 0, y: 0, width: 1280, height: 800 }
/** A page's own size, its top left pixel on the window's bottom right one: the most of it a person could see. */
const atEdge = (win: BrowserWindow): Rectangle => {
  const [width, height] = win.getContentSize()
  return { ...HIDDEN_BOUNDS, x: width - 1, y: height - 1 }
}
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
/** How often the dev servers that vouch for a page's way to this computer are read again while such a page lives. */
const GRANT_MS = 2_000
/** An act waits this long for a download it began, and a new page it opened, before it answers. */
const AFTER_ACT_MS = 3_000
/** a window or a file a page asks for while he holds it is his only this soon after a press of his */
const HIS_PRESS_MS = 1_000
/** How long a loaded page draws at the window's edge (`atEdge`) before it is hidden: a frame or two. */
const PARK_MS = 150
/** a page that never stops loading is parked anyway, by then */
const PARK_MAX_MS = 3_000
/** A picture a thread asks for: at most this wide (§9: ≤ 1,400 tokens), and it comes in this long or not at all. */
const LOOK_MAX_WIDTH = 1_280
const LOOK_MAX_MS = 5_000
/** `browser_find` answers at most this many lines, each cut. */
const FIND_MAX = 20
/** What `browser_find` reads of a page, at most: a long page whole, a huge one cut. */
const FIND_READ_BYTES = 2_000_000
const FIND_LINE_CHARS = 400
/** `browser_sign_in` waits this long for his card in the call; past it the thread is told when he answers. */
const ASK_WAIT_MS = 60_000
/** Notes a page can pile up for the next answer: a page that opens dialogs in a loop fills these and no more. */
const NOTES_MAX = 12
const DIALOG_KINDS: ReadonlySet<string> = new Set(['confirm', 'prompt'])
const DIALOG_ANSWERS: ReadonlySet<string> = new Set(['accepted', 'cancelled', 'answered'])
/** An answer, at most: past it the rest is cut, whatever the page made of it. */
const ANSWER_MAX_BYTES = 32_000
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s)

/** What the engine asks of the app round it; each has a plain default, so a test or a proof gives only what it needs. */
export interface BrowserFacts {
  /** The key of a thread's workspace (server/workspaceKeys.ts): which sign-in jar its pages use. */
  workspaceKey(threadId: string): string | undefined
  /** Whether an address is one of Docket's own pages, here or on a linked computer. */
  own(url: string): boolean
  /** The folders a thread may upload from: its workspace, its attachments, its downloads. */
  roots(threadId: string): string[]
  /** Where a thread's downloads land; '' when it has no place, and then nothing is saved. */
  downloads(threadId: string): string
  /** Where the picture of a step held for his press lands, beside the thread's other pictures; '' for none. */
  pictures(threadId: string): string
  /** A window to hold a page no pane shows, so a picture of it can be taken. */
  hostWindow(): BrowserWindow | null
  /** Each process's cost now (`app.getAppMetrics()`). */
  metrics(): { pid: number; cpu: number; memoryKb: number }[]
}
const NO_FACTS: BrowserFacts = { workspaceKey: () => undefined, own: () => false, roots: () => [], downloads: () => '', pictures: () => '', hostWindow: () => null, metrics: () => [] }

/** One live page behind a book entry. */
interface Live {
  view: WebContentsView
  link: CdpLink
  oopifs: Map<string, string>
  book: IndexBook
  control: SessionControl
  /** the last full text the thread was given, for the diff after an act */
  last: string | null
  /** the app's own notes the next answer starts with: it navigated, was handed back, woke from sleep */
  notes: string[]
  /** notes whose words come from the page (a dialog's message, a popup's address, a download's name): given after the
   *  untrusted mark, never before it */
  pageNotes: string[]
  /** popups the press in flight may still open: one an act, any while he holds the page */
  popups: number
  /** downloads the press in flight may still take: one an act, any while he holds the page */
  saves: number
  /** the book's id of the page */
  id: string
  secrets: string[]
  /** what the thread itself typed into a password field: kept first, whatever else the page shows (mask.ts) */
  typed: string[]
  /** the page's password fields as the last read found them, by frame and node */
  passwordKeys: ReadonlySet<string>
  /** the window showing it */
  window: BrowserWindow | null
  acting: boolean
  /** when the last agent act on it ended: an input event that trails it is not his */
  actedAt: number
  /** his last mouse-down or key-down in the page (`input-event`), spent by the one popup or file it allows */
  pressedAt: number
  /** the debugger's emulated size is on: the page is in no pane and is told it is a desktop window's size */
  emulated: boolean
  log: PageLog
  /** an upload step waiting for the chooser its press opens */
  chooser: ((at: { backend: number; sid: string } | null) => void) | null
  /** the page's confirm and prompt armed by a `dialog` step: the remote object that holds what was asked */
  armed: string | null
  /** pages this page opened, and downloads it began, since the act in flight started */
  opened: Promise<string | null>[]
  saving: Promise<void>[]
  /** every navigation its frames began: a sign-in types nothing once the page has moved since its check (signIn.ts) */
  navigations: number
  /** every document the top frame loaded */
  loads: number
  /** a sign-in is typing into it now */
  signing: boolean
  /** Docket typed a secret into it: no picture of it until it loads another page after the sign-in */
  tainted: boolean
  /** the fields a sign-in typed into, `<frame>:<backend>`: no step of a thread acts on one */
  filled: ReadonlySet<string>
  /** a filled field kept its value after the clear: the page answers the thread nothing until it loads another */
  held: boolean
  /** pending loadURL promise for event-driven open/navigation settle */
  loading: Promise<void> | null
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
  /** `browser_look`'s picture */
  image?: { data: string; mimeType: string }
}

/** A job's thread at a page: who acts, and what keeps a step that leaves the page for his press (computer/run.ts `holdForPress`); null when nothing can. */
export interface JobGuard extends JobCaller {
  hold(call: HeldComputerCall): string | null
}

/** A step kept for his press, as this run of the app holds it. */
interface HeldPageStep {
  step: Step
  /** the question the step raises, answered Yes with it */
  dialog: Extract<Step, { do: 'dialog' }> | null
  action: ComputerAction
  targets: HeldTarget[]
  mark: string
  label: string
  /** what each file it uploads held when he was shown it */
  files: string[]
  /** the thread's own keeper: a question the press opens that asks for something else waits there too */
  job: JobGuard
}
/** His press on one, and how it went. */
interface PagePress {
  held: HeldPageStep
  ran: boolean
  stale?: string
  failed?: boolean
  /** a question the step opened that is still his to press (computer/result.ts `leftOpen`) */
  left?: string
}
/** A page with a step that waits for him is not put to sleep for this long: asleep, its form is gone. */
const HELD_MAX_MS = 24 * 3_600_000

/** The one-shot answer to a page's next confirm or prompt, put on by a `dialog` step; it says what was asked. */
const ARM = (accept: boolean, text: string | undefined): string => `(() => {
  const real = { confirm: window.confirm, prompt: window.prompt };
  const state = { fired: [], restore() { window.confirm = real.confirm; window.prompt = real.prompt } };
  const said = (kind, message, answer) => { state.fired.push([kind, String(message === undefined ? '' : message).slice(0, 200), answer]); state.restore() };
  window.confirm = (m) => { said('confirm', m, ${accept ? "'accepted'" : "'cancelled'"}); return ${String(accept)} };
  window.prompt = (m, d) => { said('prompt', m, ${accept ? "'answered'" : "'cancelled'"}); return ${accept ? `${text === undefined ? "(d === undefined ? '' : String(d))" : JSON.stringify(text)}` : 'null'} };
  return state
})()`

/** Why a load failed, in his words, by the network's own code. */
function failureOf(code: number, host: string, port: number | null, missing = false): { failure: string; kind: PageFailure } {
  if (port !== null) return { failure: BROWSER_WORDS.unreachable(`localhost:${port}`), kind: 'server' }
  // the proxy looked the name up itself and found nothing
  if (missing) return { failure: BROWSER_WORDS.siteName(host), kind: 'name' }
  // refused by the fence's hook, or by its proxy
  if (code === -20 || code === -10) return { failure: BROWSER_WORDS.siteRefused(host), kind: 'refused' }
  if (code <= -200 && code > -300) return { failure: BROWSER_WORDS.siteCertificate(host), kind: 'certificate' }
  if (code === -105 || code === -137) return { failure: BROWSER_WORDS.siteName(host), kind: 'name' }
  return { failure: BROWSER_WORDS.siteUnreachable(host), kind: 'unreachable' }
}

/** How many files a downloads folder holds, and their bytes: every one counts, whatever page saved it. */
/** Adds a typed secret to a list in place (pages share it), newest kept, sixteen at most. */
function keepTyped(list: string[], text: string): void {
  const at = list.indexOf(text)
  if (at >= 0) list.splice(at, 1)
  list.push(text)
  if (list.length > 16) list.splice(0, list.length - 16)
}

function folderUse(dir: string): { files: number; bytes: number } {
  let files = 0
  let bytes = 0
  try {
    for (const name of readdirSync(dir)) {
      const info = statSync(join(dir, name), { throwIfNoEntry: false })
      if (!info?.isFile()) continue
      files += 1
      bytes += info.size
    }
  } catch {
    // no folder yet: nothing saved
  }
  return { files, bytes }
}

const siteAt = (port: number): string | null => lookWebAt(port)?.site ?? null
/** The dev server port an address is on, when it names this computer; null on the web. */
function portOfUrl(url: string): number | null {
  try {
    const u = new URL(url)
    if (!isLocalName(u.hostname) && classOfAddress(u.hostname) !== 'loopback') return null
    return Number(u.port || (u.protocol === 'https:' ? 443 : 80))
  } catch {
    return null
  }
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
const NO_TIMING = (tool: string, started: number): Timing => ({ tool, queueMs: 0, engineMs: Math.round(performance.now() - started), settleMs: 0, readMs: 0, bytes: 0 })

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
 * The desktop engine (docs/agents/browser.md): pages are `WebContentsView`s owned by main, each in its workspace's
 * sign-in jar behind the web fence (session.ts, fence.ts: the public web and its own thread's dev servers, nothing else
 * of this computer or his networks, no permission, its debugger held), read and driven through Electron's own
 * debugger. The pane places a page's view in a window; a page no window shows still reads and acts.
 */
export class DesktopBrowser extends EventEmitter {
  readonly book = new PageBook()
  private readonly live = new Map<string, Live>()
  /** what each thread typed into password fields, by jar (`typedOf`) */
  private readonly typedBy = new Map<string, string[]>()
  /** Each page's refs, kept across a sleep or a failure: a number is never given twice on a page, so a ref the thread
   *  still holds from before can only be stale, never another element. */
  private readonly books = new Map<string, IndexBook>()
  /** Steps that wait for his press, by page: when each was held. */
  private readonly waiting = new Map<string, number[]>()
  private sweeper: NodeJS.Timeout | null = null
  private grants: NodeJS.Timeout | null = null
  private timingsDirReady = false
  scheme: LookScheme | null = null
  private readonly facts: BrowserFacts
  private readonly jars: Jars

  constructor(
    /** why pages cannot open here, or null */
    private readonly refusal: () => string | null,
    private readonly timingsFile: string | null,
    facts: Partial<BrowserFacts> = {}
  ) {
    super()
    this.facts = { ...NO_FACTS, ...facts }
    this.jars = new Jars({
      server: (threadId, port) => lookEndpointOf(threadId, port),
      site: siteAt,
      own: (url) => this.facts.own(url),
      download: (owner, item, cancel) => this.download(owner, item, cancel),
      request: (owner, line) => this.live.get(owner.pageId)?.log.request(line),
      // what the fence refused a page is an error of the page's, for `browser_logs`
      refused: (owner, url, why) => (owner ? this.live.get(owner.pageId)?.log.push('network', `refused ${url}: ${why}`, true) : undefined)
    })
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
    return {
      id: p.id,
      threadId: p.threadId,
      url: p.url,
      title: p.title,
      port: p.port,
      state: p.state,
      ...(p.failure ? { failure: p.failure } : {}),
      ...(p.failureKind ? { failureKind: p.failureKind } : {}),
      ...(p.needs ? { needs: p.needs } : {}),
      ...(p.downloads.length ? { downloads: p.downloads.slice(-5).map((d) => ({ name: d.name, path: d.path, state: d.state })) } : {}),
      driver,
      canGoBack
    }
  }

  private changed(threadId: string): void {
    this.emit('pages', threadId, this.pagesOf(threadId))
  }

  /** The thread's dev servers here now. */
  servers(threadId: string): Promise<number[]> {
    return lookServersOf(threadId)
  }

  // ── pages ────────────────────────────────────────────────────────────

  /** What a fence asks of one thread: its own dev servers, and Docket's own pages. */
  private fenceOf(threadId: string): { server(port: number): ReturnType<typeof lookEndpointOf>; own(url: string): boolean } {
    return { server: (port) => lookEndpointOf(threadId, port), own: (url) => this.facts.own(url) }
  }

  /**
   * Where a target loads, or why it does not: one of the thread's own dev servers, at the literal address its listener
   * answers on (a name could resolve to another listener on the same number), or a web address the fence allows.
   */
  private async source(threadId: string, target: BrowserTarget): Promise<{ url: string; src: string; port: number | null } | string> {
    if (target.kind === 'web') {
      const port = portOfUrl(target.url)
      if (port !== null) await refreshLookEndpoints()
      const why = navigationRefusal(target.url, this.fenceOf(threadId)) ?? siteRefusal(target.url, null, siteAt)
      return why ? BROWSER_WORDS.refusedAddress(why) : { url: target.url, src: target.url, port }
    }
    await refreshLookEndpoints()
    const host = lookEndpointOf(threadId, target.port)
    if (!host) return BROWSER_WORDS.noSuchServer(target.port)
    const path = pathOf(target.path)
    // a server's web app loads by the name that is its own here (session.ts `siteRefusal`)
    const web = lookWebAt(target.port)
    if (web) {
      const url = `${web.scheme ?? 'http'}://${web.site}:${target.port}${path}`
      return { url, src: url, port: target.port }
    }
    return { url: `http://localhost:${target.port}${path}`, src: `http://${host}:${target.port}${path}`, port: target.port }
  }

  /**
   * A new page for a thread: on its own dev server, or on the web. `fresh` gives it a session of the thread's own, in
   * memory; `partition` is a popup's (its opener's session).
   */
  async open(threadId: string, target: BrowserTarget, o: { fresh?: boolean; partition?: string } = {}): Promise<PageEntry | string> {
    const why = this.refusal()
    if (why) return why
    const { perThread } = this.book.max
    if (this.book.of(threadId).length >= perThread) return BROWSER_WORDS.tooManyOfYours(perThread)
    const at = await this.source(threadId, target)
    if (typeof at === 'string') return at
    const partition = o.partition ?? jarPartition(this.facts.workspaceKey(threadId), o.fresh ? threadId : undefined, threadId)
    const entry = this.book.add(threadId, at.url, at.port, partition)
    const live = await this.attach(entry)
    if (typeof live === 'string') {
      this.book.retract(entry.id)
      this.books.delete(entry.id)
      return live
    }
    this.changed(threadId)
    return entry
  }

  /** The live view for a book entry, at its address: made in its jar behind the fence, its debugger held, loading. */
  private async attach(entry: PageEntry): Promise<Live | string> {
    const target = parseTarget(entry.url, [])
    if (!target) return BROWSER_WORDS.notAddress
    const at = await this.source(entry.threadId, target)
    if (typeof at === 'string') return at
    // The ceiling holds as a page opens, not at the next sweep: the least recently used page no window shows sleeps
    // first, and with every awake page on screen the open is refused.
    while (this.live.size >= this.book.max.pages) {
      const spare = this.book.spare(entry.id, (id) => this.live.has(id) && !this.waits(id))
      if (!spare) return BROWSER_WORDS.tooMany(this.book.max.pages)
      this.drop(spare.id, 'asleep')
    }
    let jar: Awaited<ReturnType<Jars['jar']>>
    try {
      jar = await this.jars.jar(entry.partition)
    } catch {
      return BROWSER_WORDS.cannotHold
    }
    const view = new WebContentsView({ webPreferences: pagePreferences(jar.ses) })
    const wc = view.webContents
    let book = this.books.get(entry.id)
    if (!book) this.books.set(entry.id, (book = new IndexBook()))
    book.forget(`${entry.id}:`)
    const live: Live = {
      view,
      link: debuggerLink(wc),
      oopifs: new Map(),
      book,
      control: new SessionControl(entry.threadId, () => this.changed(entry.threadId)),
      last: null,
      notes: [],
      pageNotes: [],
      popups: 0,
      saves: 0,
      id: entry.id,
      secrets: [],
      typed: this.typedOf(entry.threadId, entry.partition),
      passwordKeys: new Set(),
      window: null,
      acting: false,
      // never acted: no event can trail an act, however soon after the app started
      actedAt: Number.NEGATIVE_INFINITY,
      pressedAt: Number.NEGATIVE_INFINITY,
      emulated: false,
      log: new PageLog(),
      chooser: null,
      armed: null,
      opened: [],
      saving: [],
      navigations: 0,
      loads: 0,
      signing: false,
      tainted: false,
      filled: new Set(),
      held: false,
      loading: null
    }
    const owner: PageOwner = { threadId: entry.threadId, pageId: entry.id, ownerDrives: () => !!live.control.controller }
    const fenced = this.jars.adopt(entry.partition, wc, owner, {
      popup: (url) => live.opened.push(this.popup(entry, live, url)),
      refused: (url, reason) => this.note(live, BROWSER_WORDS.popupFailed(cut(url, 200), reason)),
      chooser: (backend, sid) => {
        const waiting = live.chooser
        live.chooser = null
        if (waiting) waiting({ backend, sid })
        else this.note(live, BROWSER_WORDS.chooserUnasked)
      }
    })
    if (!fenced) {
      wc.close()
      return BROWSER_WORDS.cannotHold
    }
    if (this.scheme) setLookScheme(wc, this.scheme)
    view.setBounds(HIDDEN_BOUNDS)
    this.live.set(entry.id, live)
    this.watch(entry, live, wc)
    entry.state = 'loading'
    entry.port = at.port
    delete entry.failure
    delete entry.failureKind
    // The load first: a new view has no renderer until it navigates, and the debugger's calls wait for one.
    live.loading = wc.loadURL(at.src).catch(() => undefined)
    await this.enable(live)
    // Out of sight in one of his windows once its renderer is up, never in none (`hosted`).
    this.hosted(live, entry.id)
    await this.hiddenSize(live, true)
    this.sweeper ??= setInterval(() => this.sweep(), SWEEP_MS)
    this.sweeper.unref?.()
    // While a page on a dev server lives, the listeners that vouch for it are read again, and a connection whose
    // server is no longer its thread's is closed.
    this.grants ??= setInterval(() => {
      if (![...this.live.keys()].some((id) => this.book.get(id)?.port != null)) return
      void refreshLookEndpoints().then(() => this.jars.refresh())
    }, GRANT_MS)
    this.grants.unref?.()
    return live
  }

  /** A note the page's next answer starts with; a page cannot pile up more than a few. */
  private note(live: Live, note: string): void {
    if (live.pageNotes.length < NOTES_MAX && !live.pageNotes.includes(note)) live.pageNotes.push(note)
  }

  /**
   * A page asked for a new window. It becomes a page of the same thread in the same session, but only when someone
   * pressed for it: an agent's act in flight or just done, or his own hand on the page. A page that opens windows by
   * itself opens none. Answers the new page's id, or null.
   */
  private async popup(opener: PageEntry, live: Live, url: string): Promise<string | null> {
    // one window a press: a page that opens windows in a loop while an act runs gets one page, not sixteen
    const byAct = !live.control.controller && (live.acting || performance.now() - live.actedAt < ACT_TRAIL_MS) && live.popups > 0
    const his = this.hisPress(live)
    const pressed = his !== null || byAct
    if (byAct) live.popups -= 1
    const shown = cut(url, 200)
    if (!pressed) return this.note(live, BROWSER_WORDS.popupRefused(shown)), null
    const target = parseTarget(url, [])
    if (!target) return this.note(live, BROWSER_WORDS.popupFailed(shown, BROWSER_WORDS.notAddress)), null
    const page = await this.open(opener.threadId, target, { partition: opener.partition })
    if (typeof page === 'string') return this.note(live, BROWSER_WORDS.popupFailed(shown, page)), null
    // a window his own press opened is his too, until he hands it back
    if (his) await this.take(page.id, his).catch(() => undefined)
    this.emit('opened', opener.threadId, page.id)
    return page.id
  }

  /**
   * A page's download, decided in the very call that offers it (so no save box ever opens): saved under the thread's
   * downloads folder with a safe name and a size cap, or cancelled. Never opened.
   */
  /** He holds the page and pressed in it just now: his window id, the press spent; else null. */
  private hisPress(live: Live): string | null {
    const his = live.control.controller
    if (!his || performance.now() - live.pressedAt > HIS_PRESS_MS) return null
    live.pressedAt = Number.NEGATIVE_INFINITY
    return his
  }

  private download(owner: PageOwner, item: DownloadItem, cancel: () => void): void {
    const entry = this.book.get(owner.pageId)
    const live = this.live.get(owner.pageId)
    const dir = entry ? this.facts.downloads(entry.threadId) : ''
    const name = safeName(item.getFilename())
    const his = !!live?.control.controller
    const refuse = (why: string): void => {
      cancel()
      if (live) this.note(live, BROWSER_WORDS.downloadRefused(name, why))
      if (live && his) this.emit('notice', live.id, { kind: 'download', name, state: 'refused', why } satisfies BrowserNotice)
    }
    if (!entry || !live || !dir) return refuse('this thread has no folder for it')
    // a file comes only when someone pressed for it, one a press: an act in flight or just done, or his own press just now
    const pressed = his ? this.hisPress(live) !== null : (live.acting || performance.now() - live.actedAt <= AFTER_ACT_MS) && live.saves > 0
    if (!pressed) return refuse('the page began it by itself')
    if (!his) live.saves -= 1
    if (item.getTotalBytes() > FILE_LIMITS.downloadBytes) return refuse(`larger than ${sizeWords(FILE_LIMITS.downloadBytes)}`)
    // the folder itself is counted, whatever pages have closed since
    const kept = folderUse(dir)
    if (kept.files >= FILE_LIMITS.downloadsPerThread) return refuse('this thread has saved too many files')
    if (kept.bytes >= FILE_LIMITS.downloadBytesPerThread) return refuse(`this thread has saved ${sizeWords(kept.bytes)}`)
    try {
      mkdirSync(dir, { recursive: true })
    } catch {
      return refuse('its folder could not be made')
    }
    const taken = new Set(this.book.all().flatMap((p) => p.downloads.map((d) => d.path)))
    const saved = freeName(name, (n) => taken.has(join(dir, n)) || existsSync(join(dir, n)))
    const d: PageDownload = { name: saved, path: join(dir, saved), bytes: 0, state: 'saving' }
    item.setSavePath(d.path)
    entry.downloads.push(d)
    item.on('updated', () => {
      d.bytes = item.getReceivedBytes()
      if (d.bytes > FILE_LIMITS.downloadBytes || kept.bytes + d.bytes > FILE_LIMITS.downloadBytesPerThread) item.cancel()
    })
    live.saving.push(
      new Promise<void>((done) =>
        item.once('done', (_event, state) => {
          d.bytes = item.getReceivedBytes()
          d.state = state === 'completed' ? 'saved' : 'failed'
          this.note(live, d.state === 'saved' ? BROWSER_WORDS.downloadSaved(d.name, sizeWords(d.bytes), d.path) : BROWSER_WORDS.downloadFailed(d.name))
          if (his) this.emit('notice', live.id, { kind: 'download', name: d.name, state: d.state === 'saved' ? 'saved' : 'refused', ...(d.state === 'saved' ? { path: d.path } : { why: 'it did not finish' }) } satisfies BrowserNotice)
          this.changed(entry.threadId)
          done()
        })
      )
    )
    this.changed(entry.threadId)
  }

  private async enable(live: Live): Promise<void> {
    const { link } = live
    trackLink(link)
    link.on('Target.attachedToTarget', (params) => {
      const info = params['targetInfo'] as { type: string; targetId: string }
      const sid = params['sessionId'] as string
      if (info.type !== 'iframe') return
      live.oopifs.set(info.targetId, sid)
      // A frame of another site is its own target: its file choosers are taken at its own gate too, or one would put
      // the system's open panel on his screen.
      void link.send('Page.enable', {}, sid).then(() => link.send('Page.setInterceptFileChooserDialog', { enabled: true }, sid)).catch(() => undefined)
      void Promise.all(['DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => link.send(m, {}, sid)))
        .then(() => link.send('Runtime.runIfWaitingForDebugger', {}, sid))
        .catch(() => undefined)
    })
    link.on('Target.detachedFromTarget', (params) => {
      for (const [frame, sid] of live.oopifs) if (sid === params['sessionId']) live.oopifs.delete(frame)
    })
    // The page's console and its uncaught errors, for `browser_logs`: a ring of the newest, each cut (logs.ts).
    link.on('Runtime.consoleAPICalled', (params) => {
      const text = consoleText(params['args'] as Parameters<typeof consoleText>[0])
      // Electron's own warning in an unpacked build, not the page's
      if (text.startsWith('%cElectron Security Warning')) return
      live.log.push(params['type'] === 'error' || params['type'] === 'assert' ? 'errors' : 'console', text)
    })
    link.on('Runtime.exceptionThrown', (params) => {
      const d = (params['exceptionDetails'] ?? {}) as { text?: string; url?: string; lineNumber?: number; exception?: { description?: string } }
      live.log.push('errors', `${(d.exception?.description ?? d.text ?? 'error').split('\n')[0]}${d.url ? ` (${d.url}:${(d.lineNumber ?? 0) + 1})` : ''}`)
    })
    // A dialog draws no box and holds nothing (`disableDialogs`): it is answered No at once, and said in the next answer.
    link.on('Page.javascriptDialogOpening', (params) => {
      const kind = String(params['type'] ?? 'alert')
      if (kind === 'beforeunload') return
      const message = cut(String(params['message'] ?? ''), 200)
      const answer = kind === 'alert' ? 'closed' : 'cancelled'
      this.note(live, BROWSER_WORDS.dialog(kind, message, answer))
      // while he holds the page he is told too, in the window, as a browser would show him
      // (by the button he would have pressed)
      if (live.control.controller) this.emit('notice', live.id, { kind: 'dialog', message, answer: kind === 'alert' ? 'OK' : 'Cancel' } satisfies BrowserNotice)
    })
    await Promise.all([
      ...['Page.enable', 'Network.enable', 'DOM.enable', 'Accessibility.enable', 'Runtime.enable'].map((m) => link.send(m, {})),
      link.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
    ]).catch(() => undefined)
  }

  private watch(entry: PageEntry, live: Live, wc: WebContents): void {
    const renew = (note: string): void => {
      live.book.forget(`${entry.id}:`)
      live.last = null
      if (!live.notes.includes(note)) live.notes.push(note)
    }
    // The first navigation is the open itself: nothing the thread read is older than it.
    let opened = false
    wc.on('did-start-navigation', () => void live.navigations++)
    wc.on('did-navigate', (_e, url) => {
      live.loads++
      entry.url = url
      entry.port = portOfUrl(url)
      live.armed = null
      // the page a sign-in typed into is gone once another loads after it
      if (!live.signing) {
        live.tainted = false
        live.held = false
        live.filled = new Set()
      }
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
      delete entry.failureKind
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
      const failed = failureOf(code, hostOf(url).split('/')[0]!, portOfUrl(url), this.jars.unresolved(new URL(url).hostname))
      entry.failure = failed.failure
      entry.failureKind = failed.kind
      this.changed(entry.threadId)
    })
    wc.on('render-process-gone', () => {
      entry.state = 'failed'
      entry.failure = BROWSER_WORDS.crashed
      entry.failureKind = 'crashed'
      this.changed(entry.threadId)
    })
    wc.on('focus', () => this.emit('focus', entry.id, true))
    wc.on('blur', () => this.emit('focus', entry.id, false))
    // his own press while he holds the page: the one thing that lets the page open a window or save a file for him
    wc.on('input-event', (_event, input) => {
      if (!live.acting && live.control.controller && (input.type === 'mouseDown' || input.type === 'keyDown' || input.type === 'rawKeyDown')) live.pressedAt = performance.now()
    })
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
      live.chooser?.(null)
      if (this.book.get(entry.id)?.state !== 'asleep') {
        entry.state = 'failed'
        entry.failure ??= BROWSER_WORDS.crashed
        entry.failureKind ??= 'crashed'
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
    for (const id of sleep) if (!this.waits(id)) this.drop(id, 'asleep')
    for (const id of close) if (!this.waits(id)) this.close(id)
    // Memory, measured: over the ceiling, the least recently used page no window shows sleeps, until it holds.
    for (let over = this.memoryMb() - this.book.max.memoryMb; over > 0; over = this.memoryMb() - this.book.max.memoryMb) {
      const spare = this.book.spare('', (id) => this.live.has(id) && !this.waits(id))
      if (!spare) break
      this.drop(spare.id, 'asleep')
    }
  }

  /** Whether a step on this page waits for his press: the page stays as he was shown it. */
  private waits(id: string): boolean {
    const now = Date.now()
    return (this.waiting.get(id) ?? []).some((at) => now - at < HELD_MAX_MS)
  }

  /** Each awake page's renderer process and what it costs now, by page id. */
  costs(): Map<string, { pid: number; cpu: number; memoryMb: number }> {
    const by = new Map(this.facts.metrics().map((m) => [m.pid, m]))
    const out = new Map<string, { pid: number; cpu: number; memoryMb: number }>()
    for (const [id, live] of this.live) {
      const wc = live.view.webContents
      const pid = wc.isDestroyed() ? 0 : wc.getOSProcessId()
      const m = by.get(pid)
      if (m) out.set(id, { pid, cpu: m.cpu, memoryMb: Math.round(m.memoryKb / 1024) })
    }
    return out
  }

  private memoryMb(): number {
    // two pages of one site may share a process: each process once
    const seen = new Map<number, number>()
    for (const c of this.costs().values()) seen.set(c.pid, c.memoryMb)
    return [...seen.values()].reduce((n, mb) => n + mb, 0)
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
    this.emit('closed', entry.threadId, id)
    this.changed(entry.threadId)
  }

  /** Every page of a thread closed: it was archived. */
  closeThread(threadId: string): void {
    for (const p of this.book.of(threadId)) this.close(p.id)
    for (const key of this.typedBy.keys()) if (key.startsWith(`${threadId}\0`)) this.typedBy.delete(key)
  }

  /**
   * What a thread typed into password fields in one jar: one list for every page it opens there, so a page it opens
   * later, where the jar fills the same password, masks it too. Kept while the app runs, never stored.
   */
  private typedOf(threadId: string, partition: string): string[] {
    const key = `${threadId}\0${partition}`
    let typed = this.typedBy.get(key)
    if (!typed) this.typedBy.set(key, (typed = []))
    return typed
  }

  // ── his side: where a page is drawn ──────────────────────────────────

  async show(id: string, win: BrowserWindow, bounds: Rectangle): Promise<void> {
    const entry = this.book.get(id)
    if (!entry) return
    const live = await this.wake(entry)
    if (typeof live === 'string') return
    if (live.window && live.window !== win) this.detach(live)
    // added, or raised above the window's other pages
    if (live.window !== win || !entry.shown) win.contentView.addChildView(live.view)
    live.window = win
    if (live.emulated) await this.hiddenSize(live, false)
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
    live.emulated = hidden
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
    const entry = this.book.get(id)
    const live = this.live.get(id)
    if (!live) return
    await live.control.take(viewer)
    if (entry) delete entry.needs
    // his page now: it may be heard
    live.view.webContents.setAudioMuted(false)
    live.view.webContents.focus()
  }

  /**
   * His own address from the bar: the page he is on goes there, or a new page opens. Read as the thread's own would be
   * (its own servers, or the web past the fence); his plain words become a search.
   */
  async go(threadId: string, pageId: string | null, text: string): Promise<PageEntry | string> {
    const target = parseTarget(text, await this.servers(threadId), { search: true })
    if (!target) return BROWSER_WORDS.notAddress
    const entry = pageId ? this.book.pick(threadId, pageId) : undefined
    const live = entry ? this.live.get(entry.id) : undefined
    if (!entry || !live) return this.open(threadId, target)
    const at = await this.source(threadId, target)
    if (typeof at === 'string') return at
    void live.view.webContents.loadURL(at.src).catch(() => undefined)
    return entry
  }

  async handBack(id: string, viewer: string): Promise<void> {
    const entry = this.book.get(id)
    const live = this.live.get(id)
    if (!entry || !live) return
    await live.control.release(viewer)
    delete entry.needs
    live.view.webContents.setAudioMuted(true)
    live.book.forget(`${id}:`)
    live.last = null
    live.notes.push(BROWSER_WORDS.handedBackNote)
    this.emit('handedBack', entry.threadId, id)
  }

  // ── the thread's side ────────────────────────────────────────────────

  private async withPage(threadId: string, pageId: string | undefined, tool: string, run: (entry: PageEntry, live: Live, t: Timing, signal: AbortSignal) => Promise<string>, job?: JobCaller): Promise<BrowserAnswer> {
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
      const text = await woken.control.agent(threadId, async (signal) => {
        t.queueMs = Math.round(performance.now() - queued)
        this.book.touch(entry.id)
        // a field Docket filled kept its value: nothing of the page reaches the thread until it loads another
        // (browser_open loads it again, which ends the hold; it reads only once the new document is in)
        if (woken.held && tool !== 'browser_sign_in' && tool !== 'browser_open') return BROWSER_WORDS.heldAfterSignIn
        // His Take over aborts `signal`: it ends this act's waits and holds back its next input. It never stops the
        // page's own load: a submit the act already made goes through, and he sees where it lands.
        // A job's thread reads and drives no page of a site only another tool reaches, wherever a link or a redirect took it.
        const closed = (): string | null => (job ? jobPageRefusal(entry.url) : null)
        return closed() ?? (await run(entry, woken, t, signal).then((said) => closed() ?? said))
      })
      const masked = maskValues(text, [...woken.typed, ...woken.secrets])
      return done(Buffer.byteLength(masked) > ANSWER_MAX_BYTES ? `${Buffer.from(masked).subarray(0, ANSWER_MAX_BYTES).toString().replace(/\uFFFD$/, '')}\n… cut at 32 KB` : masked)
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

  private async read(entry: PageEntry, live: Live, t: Timing, o: { root?: number; full?: boolean; whole?: boolean; budget?: number }): Promise<PageRead> {
    const r0 = performance.now()
    const read = await readPage(live.link, '', live.oopifs, live.book, { page: entry.id, label: this.header(entry, live), others: this.others(entry), ...o })
    t.readMs += Math.round(performance.now() - r0)
    // kept across a navigation, so a value the next page echoes stays hidden; capped by size, and a value once kept is
    // never let go for a newer one, so a page cannot push a real value out with decoy fields (mask.ts)
    live.secrets = capSecrets([...live.typed, ...live.secrets, ...read.secrets])
    live.passwordKeys = (read as Partial<PageRead>).frames?.passwords ?? live.passwordKeys
    entry.title = read.title || entry.title
    return read
  }

  private tail(read: PageRead): string {
    return read.below ? `\n${MORE_BELOW(read.below)}` : ''
  }

  /** What the page caused since the last answer, in its words: always after the untrusted mark. */
  private pageNotes(live: Live): string {
    const n = live.pageNotes.splice(0)
    return n.length ? `${n.join('\n')}\n` : ''
  }

  private notes(live: Live): string {
    const n = live.notes.splice(0)
    return n.length ? `${n.join('\n')}\n` : ''
  }

  private async settled(entry: PageEntry, live: Live, t: Timing, w: SettleOptions, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return
    const s0 = performance.now()
    const checkFailed = (): void => {
      if (entry.state === 'failed') {
        t.settleMs += Math.round(performance.now() - s0)
        throw new ReaderRefusal({ kind: 'window_not_found', message: entry.failure ?? BROWSER_WORDS.crashed })
      }
    }
    let justLoaded = !!w.justLoaded
    if (live.loading) {
      const pending = live.loading
      live.loading = null
      let timer: NodeJS.Timeout | undefined
      let onAbort: (() => void) | undefined
      try {
        await Promise.race([
          pending,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, w.maxMs)
            if (signal) {
              if (signal.aborted) return resolve()
              onAbort = () => resolve()
              signal.addEventListener('abort', onAbort, { once: true })
            }
          })
        ])
      } finally {
        clearTimeout(timer)
        if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      }
      if (signal?.aborted) return
      justLoaded = true
    }
    checkFailed()
    const left = Math.max(0, w.maxMs - (performance.now() - s0))
    await settle(live.link, '', { ...w, maxMs: left, justLoaded }, signal)
    if (signal?.aborted) return
    checkFailed()
    t.settleMs += Math.round(performance.now() - s0)
  }

  /** What a `browser_open` means: a web address, one of the thread's servers, or its only server. */
  private async targetOf(threadId: string, args: { url?: string; port?: number; path?: string }): Promise<BrowserTarget | string> {
    if (args.url !== undefined) {
      const target = parseTarget(args.url, args.url.trim().startsWith('/') ? await this.servers(threadId) : [])
      if (!target) return BROWSER_WORDS.notAddress
      return target.kind === 'server' && args.path ? { ...target, path: pathOf(args.path) } : target
    }
    if (args.port !== undefined) return { kind: 'server', port: args.port, path: pathOf(args.path) }
    const servers = await this.servers(threadId)
    if (servers.length !== 1) return servers.length ? BROWSER_WORDS.whichServer(servers) : BROWSER_WORDS.noServer
    return { kind: 'server', port: servers[0]!, path: pathOf(args.path) }
  }

  /** `browser_open`: a page on the web or on the thread's own server, its first read in the same answer. */
  async openTool(threadId: string, args: { url?: string; port?: number; path?: string; page?: string; fresh?: boolean }, job?: JobCaller): Promise<BrowserAnswer> {
    const started = performance.now()
    const said = (text: string): BrowserAnswer => ({ text: /^refused|^He is driving/.test(text) ? text : `${BROWSER_WORDS.refused}: ${text}`, timing: NO_TIMING('browser_open', started) })
    const target = await this.targetOf(threadId, args)
    if (typeof target === 'string') return said(target)
    const closed = job && target.kind === 'web' ? jobPageRefusal(target.url) : null
    if (closed) return said(closed)
    const reuse = args.page && args.page !== 'new' ? this.book.pick(threadId, args.page) : undefined
    let entry: PageEntry | string
    if (reuse && this.live.get(reuse.id)?.control.controller) entry = BROWSER_WORDS.ownerDrives
    else if (reuse) {
      // the same page goes to the new address: checked as a new page's is, loaded at its fenced address
      const at = await this.source(threadId, target)
      if (typeof at === 'string') entry = at
      else {
        entry = reuse
        const live = this.live.get(reuse.id)
        if (live) live.loading = live.view.webContents.loadURL(at.src).catch(() => undefined)
        else reuse.url = at.url
      }
    } else entry = await this.open(threadId, target, { fresh: !!args.fresh })
    if (typeof entry === 'string') return said(entry)
    this.emit('opened', threadId, entry.id)
    const opened = entry
    const answer = await this.withPage(threadId, opened.id, 'browser_open', async (e, live, t, signal) => {
      await this.settled(e, live, t, OPEN_SETTLE, signal)
      if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
      // a held page that has not loaded its new document yet still tells nothing
      if (live.held) return BROWSER_WORDS.heldAfterSignIn
      live.notes = live.notes.filter((n) => n !== BROWSER_WORDS.navigated)
      const read = await this.read(e, live, t, {})
      live.last = read.text
      return `${this.notes(live)}${BROWSER_WORDS.untrusted}\n${this.pageNotes(live)}${read.text}${this.tail(read)}`
    }, job)
    answer.timing.engineMs += Math.round(performance.now() - started) - answer.timing.engineMs - answer.timing.queueMs - answer.timing.settleMs - answer.timing.readMs
    return answer
  }

  /** `browser_read`: the page, a subtree, or the whole page. */
  readTool(threadId: string, args: { page?: string; ref?: number; full?: boolean }, job?: JobCaller): Promise<BrowserAnswer> {
    return this.withPage(threadId, args.page, 'browser_read', async (entry, live, t) => {
      if (entry.state === 'failed') return `${BROWSER_WORDS.refused}: ${entry.failure}`
      const read = await this.read(entry, live, t, { ...(args.ref !== undefined ? { root: args.ref } : {}), ...(args.full ? { full: true } : {}) })
      if (args.ref === undefined) live.last = read.text
      return `${this.notes(live)}${BROWSER_WORDS.untrusted}\n${this.pageNotes(live)}${read.text}${this.tail(read)}`
    }, job)
  }

  /** `browser_find`: the lines of the whole page that hold the words, with their refs. */
  findTool(threadId: string, args: { page?: string; query: string }, job?: JobCaller): Promise<BrowserAnswer> {
    return this.withPage(threadId, args.page, 'browser_find', async (entry, live, t) => {
      if (entry.state === 'failed') return `${BROWSER_WORDS.refused}: ${entry.failure}`
      // the whole page, past a read's usual cut: only the lines that hold the words are given
      const read = await this.read(entry, live, t, { full: true, budget: FIND_READ_BYTES })
      const query = args.query.trim().toLowerCase()
      // masked before it is matched and cut: a hidden value is no answer to a query, and no cut leaves part of one
      const masked = maskValues(read.text, [...live.typed, ...live.secrets])
      // the header is the first line; every other is an element
      const hits = masked.split('\n').slice(1).filter((line) => line.toLowerCase().includes(query))
      if (!hits.length) return `${this.notes(live)}${BROWSER_WORDS.untrusted}\n${this.pageNotes(live)}${BROWSER_WORDS.noMatch(cut(args.query.trim(), 80))}`
      const more = hits.length > FIND_MAX ? `\n… ${hits.length - FIND_MAX} more: narrow the words` : ''
      return `${this.notes(live)}${hits.length} ${hits.length === 1 ? 'line' : 'lines'}\n${BROWSER_WORDS.untrusted}\n${this.pageNotes(live)}${hits.slice(0, FIND_MAX).map((line) => cut(line.trim(), FIND_LINE_CHARS)).join('\n')}${more}`
    }, job)
  }

  /**
   * Out of sight in one of his windows, never in none. On macOS a page in no window, or one hidden before it first drew,
   * drops a click that comes without a drawn frame and gives no picture, while one hidden after it drew takes both. So a
   * page first draws at its whole size with one pixel of it inside the window (`atEdge`), and once it has loaded and
   * drawn it is hidden in place, unless the pane shows it by then. It never lies over the window: a child view draws
   * above the window's own page at any index, so a page laid at its top left covered the app and took every click.
   */
  private hosted(live: Live, id: string): boolean {
    if (live.window && !live.window.isDestroyed()) return true
    const win = this.facts.hostWindow()
    // A page that closed while it opened goes in no window: nothing would take its empty view out again.
    if (!win || win.isDestroyed() || this.live.get(id) !== live || live.view.webContents.isDestroyed()) return false
    live.view.setBounds(atEdge(win))
    // index 0: under a page his pane shows
    win.contentView.addChildView(live.view, 0)
    live.window = win
    const park = (): void => {
      if (live.window !== win || this.book.get(id)?.shown) return
      if (live.view.webContents.isDestroyed()) this.detach(live)
      else live.view.setVisible(false)
    }
    const later = (): void => void setTimeout(park, PARK_MS).unref?.()
    if (live.view.webContents.isLoading()) {
      live.view.webContents.once('did-stop-loading', later)
      setTimeout(park, PARK_MAX_MS).unref?.()
    } else later()
    return true
  }

  /** `browser_look`: a picture of the page or of one element, only when asked for. */
  async lookTool(threadId: string, args: { page?: string; ref?: number; save?: boolean }, job?: JobCaller): Promise<BrowserAnswer> {
    let image: BrowserAnswer['image']
    const answer = await this.withPage(threadId, args.page, 'browser_look', async (entry, live) => {
      if (entry.state === 'failed') return `${BROWSER_WORDS.refused}: ${entry.failure}`
      if (live.tainted || live.signing) return BROWSER_WORDS.noPictureSignedIn
      if (!this.hosted(live, entry.id)) return BROWSER_WORDS.noPicture
      const { cssVisualViewport: v } = await live.link.send<{ cssVisualViewport: { clientWidth: number; clientHeight: number; pageX: number; pageY: number } }>('Page.getLayoutMetrics')
      let clip = { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight }
      if (args.ref !== undefined) {
        const node = live.book.nodes.get(args.ref)
        if (!node || node.backend === null || !node.key.startsWith(`${entry.id}:`) || node.frame !== '') return `${BROWSER_WORDS.refused}: stale: [${args.ref}] is not an element of this page's own frame; read again`
        await live.link.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: node.backend })
        const [{ model }, at] = await Promise.all([
          live.link.send<{ model: { border: number[] } }>('DOM.getBoxModel', { backendNodeId: node.backend }),
          live.link.send<{ cssVisualViewport: { pageX: number; pageY: number } }>('Page.getLayoutMetrics')
        ])
        const xs = model.border.filter((_, i) => i % 2 === 0)
        const ys = model.border.filter((_, i) => i % 2 === 1)
        clip = { x: Math.min(...xs) + at.cssVisualViewport.pageX, y: Math.min(...ys) + at.cssVisualViewport.pageY, width: Math.max(1, Math.max(...xs) - Math.min(...xs)), height: Math.max(1, Math.max(...ys) - Math.min(...ys)) }
      }
      // The window's own capture, not the debugger's: a page hidden in its window draws no new frame for the
      // debugger's screenshot (it waited out its five seconds on macOS), while this answers from the last one.
      const rect = { x: Math.round(clip.x - v.pageX), y: Math.round(clip.y - v.pageY), width: Math.max(1, Math.round(clip.width)), height: Math.max(1, Math.round(clip.height)) }
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), LOOK_MAX_MS)))
      const shot = await Promise.race([live.view.webContents.capturePage(rect, { stayHidden: !this.book.get(entry.id)?.shown }), late]).finally(() => clearTimeout(timer))
      if (!shot || shot.isEmpty()) return `${BROWSER_WORDS.refused}: the page gave no picture; try again once it has drawn`
      const size = shot.getSize()
      const scaled = size.width > LOOK_MAX_WIDTH ? shot.resize({ width: LOOK_MAX_WIDTH, quality: 'good' }) : shot
      image = { data: scaled.toJPEG(72).toString('base64'), mimeType: 'image/jpeg' }
      const scale = scaled.getSize().width / clip.width
      let saved = ''
      if (args.save) {
        const dir = this.facts.downloads(threadId)
        if (dir) {
          const path = join(dir, `look-${entry.id}-${Date.now()}.png`)
          await mkdir(dir, { recursive: true })
          await writeFile(path, shot.toPNG())
          saved = ` · saved to ${path}`
        }
      }
      return `picture of ${entry.id}${args.ref !== undefined ? ` [${args.ref}]` : ''} · ${Math.round(clip.width * scale)}×${Math.round(clip.height * scale)}${saved}`
    }, job)
    return image ? { ...answer, image } : answer
  }

  /** `browser_logs`: the page's console, its errors and its requests since the last call. */
  logsTool(threadId: string, args: { page?: string; kinds?: LogKind[]; since?: 'last' | 'open' }, job?: JobCaller): Promise<BrowserAnswer> {
    return this.withPage(threadId, args.page, 'browser_logs', async (_entry, live) => {
      const kinds = args.kinds?.length ? args.kinds.filter((k) => LOG_KINDS.includes(k)) : (['console', 'errors'] as LogKind[])
      const { text, left } = live.log.take(kinds, args.since ?? 'last', undefined, (line) => maskValues(line, [...live.typed, ...live.secrets]))
      if (!text) return BROWSER_WORDS.noLogs
      return `${left ? `… ${left} older lines left out\n` : ''}${BROWSER_WORDS.untrusted}\n${text}`
    }, job)
  }

  /** `browser_needs_you`: the page needs him (a sign-in, a code, a captcha); the pane asks him to take it over. */
  needsTool(threadId: string, args: { page?: string; needs: string }): BrowserAnswer {
    const started = performance.now()
    const entry = this.book.pick(threadId, args.page)
    if (!entry) return { text: args.page ? BROWSER_WORDS.noSuchPage(args.page) : BROWSER_WORDS.noPage, timing: NO_TIMING('browser_needs_you', started) }
    entry.needs = cut(args.needs.replace(/\s+/g, ' ').trim(), 120)
    this.changed(threadId)
    this.emit('needs', threadId, entry.id, entry.needs)
    return { text: BROWSER_WORDS.needsYou, timing: NO_TIMING('browser_needs_you', started) }
  }

  /** The page's confirm and prompt answered once, as a `dialog` step said; what the page asked is told when the act ends. */
  private async arm(live: Live, accept: boolean, text?: string): Promise<void> {
    await this.disarm(live)
    const r = await live.link.send<{ result: { objectId?: string } }>('Runtime.evaluate', { expression: ARM(accept, text), returnByValue: false })
    live.armed = r.result.objectId ?? null
  }

  private async disarm(live: Live): Promise<string[]> {
    const id = live.armed
    live.armed = null
    if (!id) return []
    const r = await live.link.send<{ result: { value?: unknown } }>('Runtime.callFunctionOn', { objectId: id, functionDeclaration: 'function () { this.restore(); return this.fired }', returnByValue: true }).catch(() => null)
    const fired = Array.isArray(r?.result.value) ? (r.result.value as unknown[]) : []
    // The array lives in the page's own realm, so the page may have written it: only the known words are taken, and the
    // message, quoted and cut, goes after the untrusted mark with the rest of what the page caused.
    return fired.slice(0, 4).flatMap((f) => {
      if (!Array.isArray(f) || f.length !== 3 || !DIALOG_KINDS.has(f[0] as string) || !DIALOG_ANSWERS.has(f[2] as string)) return []
      return [BROWSER_WORDS.dialog(f[0] as string, cut(typeof f[1] === 'string' ? f[1] : '', 200), f[2] as string)]
    })
  }

  /** The page as the hold reads it: whole, every field uncut, its address in the bar. */
  private async screenOf(entry: PageEntry, live: Live, t: Timing): Promise<Screen> {
    const read = await this.read(entry, live, t, { full: true, whole: true })
    return pageScreen(read.tree, live.book, entry.id, read.title, read.url)
  }

  /**
   * A job's thread's step, judged from the page as it is now: null to run it, else what the thread reads instead. One
   * that sends, posts, pays, deletes or submits runs nothing and waits for his press (held.ts).
   */
  private async judge(entry: PageEntry, live: Live, t: Timing, step: Step, dialog: HeldPageStep['dialog'], job: JobGuard): Promise<string | null> {
    const action = asAction(step)
    if (action === null || typeof action === 'string') return action
    // his own chords are refused by the step itself, before anything is sent
    if (step.do === 'press' && agentPressRefusal(step.key, process.platform)) return null
    const screen = await this.screenOf(entry, live, t)
    const ref = 'ref' in step ? step.ref : undefined
    if (ref !== undefined && !screen.elements.has(ref)) return PAGE_HOLD.gone(ref)
    // His password is his to type, on every site; on the thread's own dev server it is a word of the thread's own.
    const into = ref ?? screen.focused
    const types = step.do === 'type' || step.do === 'fill' || (step.do === 'press' && [...step.key].length === 1)
    if (types && entry.port === null && into !== null && screen.elements.get(into)?.role === 'password') return PAGE_HOLD.password
    const read = readStep(step, action, screen, !!dialog)
    if (!read) return null
    let files: string[] = []
    if (step.do === 'upload') {
      const vetted = await vetUpload(step.paths, this.facts.roots(entry.threadId))
      if (typeof vetted === 'string') return `${BROWSER_WORDS.refused}: ${vetted}`
      files = await Promise.all(vetted.files.map(digestOf))
    }
    return await this.keepStep(entry, live, job, { screen, read, action, step, dialog, files })
  }

  /** One step kept for his press, with the page as it is now; answers the line its thread reads. */
  private async keepStep(entry: PageEntry, live: Live, job: JobGuard, o: { screen: Screen; read: OutwardRead; action: ComputerAction; step: Step; dialog: HeldPageStep['dialog']; files: string[] }): Promise<string> {
    const kept = heldStep({ by: job, page: entry.id, screen: o.screen, read: o.read, action: o.action, step: o.step })
    if (typeof kept === 'string') return kept
    const held: HeldPageStep = { step: o.step, dialog: o.dialog, action: o.action, targets: kept.targets, mark: kept.mark, label: o.read.label, files: o.files, job }
    const at = Date.now()
    let line: string | null = null
    try {
      line = job.hold({
        ...kept,
        picture: await this.picture(entry, live),
        carryOut: () => this.press(entry.threadId, entry.id, held),
        ended: () => {
          const left = (this.waiting.get(entry.id) ?? []).filter((x) => x !== at)
          if (left.length) this.waiting.set(entry.id, left)
          else this.waiting.delete(entry.id)
        }
      })
    } catch {
      // the row was not written: nothing keeps the step, so nothing runs
    }
    if (line === null) return PAGE_HOLD.unkept
    this.waiting.set(entry.id, [...(this.waiting.get(entry.id) ?? []), at])
    return line
  }

  /** The page as he is shown it on the card, beside the thread's other pictures; null where none can be taken. */
  private async picture(entry: PageEntry, live: Live): Promise<HeldComputerCall['picture']> {
    const dir = this.facts.pictures(entry.threadId)
    if (!dir || live.tainted || live.signing || !this.hosted(live, entry.id)) return null
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), LOOK_MAX_MS)))
      const shot = await Promise.race([live.view.webContents.capturePage(undefined, { stayHidden: !this.book.get(entry.id)?.shown }), late])
      if (!shot || shot.isEmpty()) return null
      const image = shot.getSize().width > LOOK_MAX_WIDTH ? shot.resize({ width: LOOK_MAX_WIDTH, quality: 'good' }) : shot
      const { width, height } = image.getSize()
      const landed = await landShotBytes({ label: 'held', data: image.toJPEG(80).toString('base64'), mimeType: 'image/jpeg', width, height }, dir, await nextShotNumber(dir))
      return { path: landed.path, mimeType: landed.mimeType, width, height }
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * His press on a held step (computer/run.ts `HeldComputerCall.carryOut`): that one step runs on that page, once, and
   * only while the page holds what he was shown. A page closed, asleep or loaded anew with other words is out of date.
   */
  private async press(threadId: string, pageId: string, held: HeldPageStep): Promise<ComputerToolOutcome> {
    const no = (body: string, why: 'stale' | 'notSent'): ComputerToolOutcome => ({ steps: [], shots: [], body, isError: true, [why]: true })
    const live = this.live.get(pageId)
    if (!live || this.book.get(pageId)?.threadId !== threadId) return no(PAGE_HOLD.closed, 'stale')
    if (live.control.controller) return no(PAGE_HOLD.hisHands, 'notSent')
    const his: PagePress = { held, ran: false }
    const { text } = await this.act(threadId, { page: pageId, steps: [] }, null, his)
    if (his.stale !== undefined) return no(his.stale, 'stale')
    if (!his.ran && !his.failed) return no(text, 'notSent')
    return { steps: [], shots: [], body: text, isError: !!his.failed, ...(his.left ? { left: his.left } : {}) }
  }

  /** `browser_act`: the steps in order, stopping at the first that fails, then the diff since the last read. A job's thread (`job`) stops at a step that waits for his press. */
  actTool(threadId: string, args: { page?: string; steps: Step[]; wait?: { text?: string; gone?: string; url?: string; ms?: number } }, job?: JobGuard): Promise<BrowserAnswer> {
    return this.act(threadId, args, job ?? null, null)
  }

  private act(threadId: string, args: { page?: string; steps: Step[]; wait?: { text?: string; gone?: string; url?: string; ms?: number } }, job: JobGuard | null, press: PagePress | null): Promise<BrowserAnswer> {
    return this.withPage(threadId, args.page, 'browser_act', async (entry, live, t, signal) => {
      if (entry.state === 'failed') return `${BROWSER_WORDS.refused}: ${entry.failure}`
      const lines: string[] = []
      let steps: Step[] = [...args.steps, ...(args.wait ? [{ do: 'wait' as const, ...args.wait }] : [])]
      /** the page as his press found it, before the step ran: what a confirm it opens is judged against */
      let before: Screen | null = null
      if (press) {
        before = await this.screenOf(entry, live, t)
        const now = pressedStep(press.held.step, press.held, before)
        const files = now?.do === 'upload' ? await Promise.all(now.paths.map((p) => digestOf(p).catch(() => ''))) : []
        if (!now) return (press.stale = PAGE_HOLD.stale)
        if (files.join() !== press.held.files.join()) return (press.stale = PAGE_HOLD.files)
        steps = [...(press.held.dialog ? [press.held.dialog] : []), now]
      }
      /** a job's thread's answer to a question, kept for the step that raises it */
      let dialog: HeldPageStep['dialog'] = null
      const history = live.view.webContents.navigationHistory
      // Where his keyboard is before the act: an act never moves it (below).
      const his = live.window && !live.window.isDestroyed() && live.window.webContents.isFocused() ? live.window : null
      live.acting = true
      live.popups = 1
      live.saves = 0
      live.opened.length = 0
      live.saving.length = 0
      let failedStep = false
      const actPage: ActPage = {
        link: live.link,
        sid: '',
        oopifs: live.oopifs,
        book: live.book,
        page: entry.id,
        pressRefusal: (combo: string) => agentPressRefusal(combo, process.platform),
        history: { back: () => (history.canGoBack() ? (history.goBack(), true) : false), forward: () => (history.canGoForward() ? (history.goForward(), true) : false), reload: () => live.view.webContents.reload() },
        pointer: (x: number, y: number, verb: string, ref?: number) => this.emit('pointer', entry.id, { x, y, label: [verb, ref === undefined ? '' : nameOf(live.last, ref)].filter(Boolean).join(' ') }),
        vetUpload: async (paths: string[]) => {
          const vetted = await vetUpload(paths, this.facts.roots(threadId))
          if (typeof vetted === 'string') throw new ReaderRefusal({ kind: 'action_unsupported', message: vetted })
          return vetted.files
        },
        nextChooser: (ms: number) =>
          new Promise<{ backend: number; sid: string } | null>((done) => {
            if (signal.aborted) return done(null)
            const finish = (v: { backend: number; sid: string } | null): void => {
              clearTimeout(timer)
              signal.removeEventListener('abort', onAbort)
              if (live.chooser === finish) live.chooser = null
              done(v)
            }
            const onAbort = (): void => finish(null)
            const timer = setTimeout(() => finish(null), ms)
            live.chooser = finish
            signal.addEventListener('abort', onAbort, { once: true })
          }),
        armDialog: (accept: boolean, text?: string) => this.arm(live, accept, text)
      }
      try {
        for (const [i, step] of steps.entries()) {
          if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
          if (job && !movesAbout(step)) {
            const next = steps[i + 1]
            if (step.do === 'dialog' && !dialog && next && next.do !== 'dialog' && !movesAbout(next)) {
              dialog = step
              continue
            }
            // what the step before it changed is on the page by the time this one is judged
            if (i > 0) await this.settled(entry, live, t, ACT_SETTLE, signal)
            const said = await this.judge(entry, live, t, step, dialog, job)
            if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
            if (said !== null) {
              lines.push(said)
              if (i < args.steps.length - 1) lines.push(BROWSER_WORDS.stoppedAt(i + 1, args.steps.length))
              break
            }
          }
          // A field a sign-in typed into is Docket's: no step of a thread acts on it.
          const ref = 'ref' in step ? step.ref : undefined
          const target = ref !== undefined ? live.book.nodes.get(ref) : undefined
          if (ref !== undefined && target && live.filled.has(`${target.frame}:${target.backend}`)) {
            lines.push(`✗ ${step.do}: ${BROWSER_WORDS.filledField(ref)}`)
            if (i < args.steps.length - 1) lines.push(BROWSER_WORDS.stoppedAt(i + 1, args.steps.length))
            break
          }
          // What the thread types into a password field is a secret from here on, whatever the page does with it.
          if ((step.do === 'type' || step.do === 'fill') && step.ref !== undefined && step.text) {
            const node = live.book.nodes.get(step.ref)
            if (node && live.passwordKeys.has(`${node.frame}:${node.backend}`)) keepTyped(live.typed, step.text.slice(0, 256))
          }
          // a file comes only from a press: one for each click or key press, none from typing or reading
          if (step.do === 'click' || step.do === 'double_click' || step.do === 'press') live.saves = 1
          try {
            lines.push(await runStep(actPage, step, signal))
            if (press && step.do !== 'dialog') press.ran = true
          } catch (err) {
            // refused before it reached the page, a press may be made again; anything else may have gone
            if (press) press.failed = signal.aborted || !(err instanceof ReaderRefusal) || step.do === 'upload'
            if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
            failedStep = true
            const why = err instanceof ReaderRefusal ? err.error.message : (err as Error).message
            lines.push(`✗ ${step.do}: ${why}`)
            if (i < args.steps.length - 1) lines.push(BROWSER_WORDS.stoppedAt(i + 1, args.steps.length))
            break
          }
          if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
        }
      } finally {
        live.acting = false
        live.actedAt = performance.now()
        // If the act's keys drew the keyboard into the page, it goes back to where he was typing: unless he took the
        // page meanwhile, nothing he types lands in a page the thread reads.
        if (his && !his.isDestroyed() && !live.control.controller && !live.view.webContents.isDestroyed() && live.view.webContents.isFocused()) his.webContents.focus()
      }
      if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
      // If an explicit wait step just succeeded and the page is not navigating or fetching, skip the redundant post-act quiet wait.
      const settleOpts = args.wait && !failedStep && entry.state !== 'loading' && !isSessionBusy(live.link, '') ? { ...ACT_SETTLE, quietMs: 0 } : ACT_SETTLE
      await this.settled(entry, live, t, settleOpts, signal)
      if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
      // A question the step opened as a dialog of the page's own, asking the same act, is part of what he pressed (outward.ts `confirmOf`).
      if (press?.ran && before) {
        const after = await this.screenOf(entry, live, t)
        const yes = confirmOf(before, after, press.held.label)
        const other = yes === null ? null : asksOther(before, after, yes, press.held.label, press.held.targets)
        if (yes !== null && other !== null) {
          // It names something his card did not say: left unpressed, it waits as an item of its own, or for his hand where it cannot be bound.
          const e = after.elements.get(yes)!
          const said = `${e.role} ${JSON.stringify(e.name ?? '')}`
          const action = { action: 'left_click', element: yes } as const
          const why = unbound(after, yes, heldTargets([action], after, null, press.held.label), press.held.label)
          const open = why === null ? null : leftOpen(said, why)
          press.left = open?.left
          const on = `${said} in the question ${JSON.stringify(other.slice(0, 200))}`
          const line = open ? null : await this.keepStep(entry, live, press.held.job, { screen: after, read: { step: 0, why: 'control', label: press.held.label, on, grantable: false }, action, step: { do: 'click', ref: yes }, dialog: null, files: [] })
          if (line === null) lines.push(...open!.steps)
          else lines.push(`The question it opened was left unpressed. It asks for something the card did not say: ${JSON.stringify(other.slice(0, 300))}`, line)
        } else if (yes !== null) {
          const e = after.elements.get(yes)!
          live.acting = true
          try {
            await runStep(actPage, { do: 'click', ref: yes }, signal)
            lines.push(`Confirmed in the dialog it opened: ${e.role} ${JSON.stringify(e.name ?? '')}.`)
          } catch {
            lines.push(`The dialog it opened was left open: its ${e.role} ${JSON.stringify(e.name ?? '')} could not be pressed.`)
          } finally {
            live.acting = false
            live.actedAt = performance.now()
          }
          await this.settled(entry, live, t, ACT_SETTLE, signal)
        }
      }
      for (const line of await this.disarm(live)) this.note(live, line)
      // What the act set going is waited for, a little: a page it opened, a file it saved.
      let timer: NodeJS.Timeout | undefined
      let onLateAbort: (() => void) | undefined
      const late = new Promise<null>((done) => {
        if (signal.aborted) return done(null)
        timer = setTimeout(() => done(null), AFTER_ACT_MS)
        onLateAbort = () => done(null)
        signal.addEventListener('abort', onLateAbort, { once: true })
      })
      const [openedIds] =
        (await Promise.race([Promise.all([Promise.all(live.opened.splice(0)), Promise.all(live.saving)]), late]).finally(() => {
          clearTimeout(timer)
          if (onLateAbort) signal.removeEventListener('abort', onLateAbort)
        })) ?? [[]]
      if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
      live.saving.length = 0
      for (const d of entry.downloads) if (d.state === 'saving') this.note(live, BROWSER_WORDS.downloadComing(d.name))
      const navigated = live.notes.includes(BROWSER_WORDS.navigated)
      const read = await this.read(entry, live, t, {})
      const diff = diffObservation(live.last, read.text, { navigated })
      live.last = read.text
      const head = `${lines.join('\n')}\n${this.notes(live)}`
      const fromPage = this.pageNotes(live)
      // A page the act opened is the thread's page from here on: its first read comes in this answer, as an open's does.
      const newId = openedIds.filter((id): id is string => !!id).at(-1)
      const fresh = newId ? this.book.get(newId) : undefined
      const freshLive = newId ? this.live.get(newId) : undefined
      if (fresh && freshLive) {
        await this.settled(fresh, freshLive, t, OPEN_SETTLE).catch(() => undefined)
        const shut = job ? jobPageRefusal(fresh.url) : null
        if (shut) return `${head}${shut}`
        const first = await this.read(fresh, freshLive, t, {})
        freshLive.last = first.text
        this.book.touch(fresh.id)
        return `${head}${BROWSER_WORDS.openedPage(fresh.id)}\n${BROWSER_WORDS.untrusted}\n${fromPage}${this.pageNotes(freshLive)}${maskValues(first.text, [...freshLive.typed, ...freshLive.secrets])}${this.tail(first)}`
      }
      return `${head}${BROWSER_WORDS.untrusted}\n${fromPage}${diff.text}${diff.kind === 'full' ? this.tail(read) : ''}`
    }, job ?? undefined)
  }

  /**
   * `browser_sign_in`: the item named, the page's site checked against it before anything else, his card when no grant
   * of his serves, then the fill (signIn.ts) inside the page's own queue. The thread hears signed in, refused or needs
   * you, and never a value: the answer is scrubbed of every value typed for it. `wake` tells the thread how a sign-in
   * he answered after the call gave up waiting ended.
   */
  async signInTool(threadId: string, args: { page?: string; item: string }, keys: KeysState, o: { threadTitle: string; wake: (text: string) => void; askWait?: number }): Promise<BrowserAnswer> {
    const started = performance.now()
    const said = (text: string): BrowserAnswer => ({ text: keys.secrets.scrub(threadId, text), timing: NO_TIMING('browser_sign_in', started) })
    const entry = this.book.pick(threadId, args.page)
    if (!entry) return said(args.page ? BROWSER_WORDS.noSuchPage(args.page) : BROWSER_WORDS.noPage)
    const live = await this.wake(entry)
    if (typeof live === 'string') return said(`${BROWSER_WORDS.refused}: ${live}`)
    if (live.control.controller) return said(BROWSER_WORDS.ownerDrives)
    const item = await keys.broker().item(args.item)
    if (typeof item === 'string') return said(item)
    // The site as the browser names the top frame, before any ask: a thread asking for one site's item while another
    // site is open is refused here, and he is never asked about it.
    const at = matchSite(live.view.webContents.mainFrame.origin, item.sites, item.title)
    if ('refusal' in at) return said(`${BROWSER_WORDS.refused}: ${at.refusal}`)
    const site = at.site
    /** The fill; `askId` is the card he answered, which shows Signing in… until it ends and then how it went. */
    const fill = async (askId?: string): Promise<string> => {
      let ok = false
      const answer = await this.withPage(threadId, entry.id, 'browser_sign_in', async (e, l, t, signal) => {
        if (!keys.grants.take(threadId, item.id, site)) return BROWSER_WORDS.grantEnded
        if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
        l.signing = true
        l.tainted = true
        try {
          const outcome = await fillSignIn(
            {
              link: l.link,
              oopifs: l.oopifs,
              topOrigin: () => (l.view.webContents.isDestroyed() ? '' : l.view.webContents.mainFrame.origin),
              navigations: () => l.navigations,
              loads: () => l.loads,
              settle: () => this.settled(e, l, t, OPEN_SETTLE, signal),
              keep: (values) => {
                keys.secrets.keep(threadId, values)
                l.typed = capSecrets([...values, ...l.typed])
              },
              signal
            },
            item,
            site,
            () => keys.broker().reveal(item)
          )
          l.filled = new Set(outcome.filled ?? [])
          l.held = !!outcome.held
          ok = outcome.kind === 'signedIn'
          // whatever the page shows now is read anew
          l.book.forget(`${e.id}:`)
          l.last = null
          if (signal.aborted) throw new BrowserControlInterrupted('He is driving this page.', 'ownerDrives')
          return outcome.words
        } finally {
          l.signing = false
        }
      })
      if (askId) keys.asks.settle(askId, ok ? null : answer.text === SIGN_IN_WORDS.notTaken ? SIGN_IN_FAILED.notTaken : SIGN_IN_FAILED.other)
      return keys.secrets.scrub(threadId, answer.text)
    }
    if (!keys.grants.has(threadId, item.id, site)) {
      if (keys.grants.declinedRecently(threadId, item.id, site)) return said(BROWSER_WORDS.saidNotNow)
      const raised = keys.asks.raise({ threadId, threadTitle: o.threadTitle, pageId: entry.id, itemId: item.id, itemTitle: item.title, username: item.username, site })
      if (typeof raised === 'string') return said(raised)
      // his pane opens on the page the card is for
      this.emit('opened', threadId, entry.id)
      const decided = async (answer: Awaited<typeof raised.done>): Promise<string> => {
        if (answer === 'gone') return BROWSER_WORDS.askGone
        if (answer === 'notNow') {
          keys.grants.decline(threadId, item.id, site)
          return BROWSER_WORDS.notNow
        }
        keys.grants.give({ threadId, itemId: item.id, site, scope: answer })
        return fill(raised.ask.id)
      }
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<'late'>((done) => (timer = setTimeout(() => done('late'), o.askWait ?? ASK_WAIT_MS)))
      const answer = await Promise.race([raised.done, late]).finally(() => clearTimeout(timer))
      if (answer === 'late') {
        void raised.done.then(decided).then((words) => o.wake(BROWSER_WORDS.answered(keys.secrets.scrub(threadId, words))), () => undefined)
        return said(BROWSER_WORDS.askWaits)
      }
      return said(await decided(answer))
    }
    return said(await fill())
  }

  /** `browser_pages`: every page of the thread, or one closed. */
  pagesTool(threadId: string, args: { close?: string }): BrowserAnswer {
    const started = performance.now()
    if (args.close) {
      const p = this.book.pick(threadId, args.close)
      // a page he holds is his: the thread cannot close it under him
      if (p && this.live.get(p.id)?.control.controller) return { text: BROWSER_WORDS.ownerDrives, timing: NO_TIMING('browser_pages', started) }
      if (p) this.close(p.id)
    }
    const pages = this.book.of(threadId)
    const costs = this.costs()
    // each title is its page's own words, quoted and cut
    const line = (p: PageEntry): string =>
      [
        `${p.id} ${JSON.stringify(p.title)}`,
        hostOf(p.url),
        p.state === 'failed' ? (p.failure ?? 'failed') : p.state,
        ...(costs.has(p.id) ? [`${costs.get(p.id)!.memoryMb} MB`] : []),
        ...(this.live.get(p.id)?.control.controller ? ['he drives'] : []),
        ...(p.needs ? [`asked of him: ${p.needs}`] : [])
      ].join(' · ') + p.downloads.map((d) => `\n  ${d.state} ${d.name} (${sizeWords(d.bytes)}) ${d.path}`).join('')
    const text = pages.length ? `${BROWSER_WORDS.untrusted}\n${pages.map((p) => { const l = this.live.get(p.id); return l ? maskValues(line(p), [...l.typed, ...l.secrets]) : line(p) }).join('\n')}` : BROWSER_WORDS.noPage
    return { text, timing: { ...NO_TIMING('browser_pages', started), bytes: Buffer.byteLength(text) } }
  }

  /** One line a call, for the bench and the speed pass; past 2 MB the file starts over, its last run kept beside it. */
  private async journal(threadId: string, t: Timing): Promise<void> {
    if (!this.timingsFile) return
    if (!this.timingsDirReady) {
      await mkdir(join(this.timingsFile, '..'), { recursive: true }).catch(() => undefined)
      this.timingsDirReady = true
    }
    const size = await stat(this.timingsFile).then((f) => f.size, () => 0)
    if (size > TIMINGS_MAX_BYTES) await rename(this.timingsFile, `${this.timingsFile}.1`).catch(() => undefined)
    await appendFile(this.timingsFile, `${JSON.stringify({ at: Date.now(), threadId, ...t })}\n`).catch(() => undefined)
  }
}
