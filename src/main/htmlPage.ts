import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { app, BrowserWindow, ipcMain, session, shell, type Session, type WebContents } from 'electron'
import type { FsPagePart, MediaRange } from '@shared/contract-fsgit'
import type { HtmlPageAnswer, HtmlPageAsk, HtmlPageEvent } from '@shared/htmlPage'
import { isOtherHost, rangedResponse } from './assets'
import { forwardedKey, keyInit } from './guestKeys'
import { hardenLookAttach } from './lookLive'
import { outsideAddress, pageAddress, pageAt, pageNavigationAllowed, pageOrigin, pagePermission, pageRequestAllowed, PAGE_SCHEME, Presses, protocolRelative, walledPolicy, type WebFacts } from './htmlPageRules'
import { routeOf, isLocalName } from './server/browser/fence'
import { browserHooks } from './server/browser/hooks'
import { DEAD_PROXY, plainAgent } from './server/browser/session'
import { startSocks } from './server/browser/socks'
import { pageFileOf, readPagePart } from './server/pageFiles'

/**
 * An HTML file drawn as the live page it is (docs/agents/work-files.md "An HTML file is its live page"): a `<webview>`
 * guest, as a live Office file and a live look are, so it lies in the window's own stacking order and a menu or a dialog
 * stands over it. The file may be hostile, so:
 *
 * - A guest attaches only on an address the window's own top frame asked for (`html-page:open`), in that window. The
 *   address is random, names one view, and answers nothing once the view closes.
 * - It runs in a session of its own, in memory: none of the app's origin, cookies, storage or schemes. No preload, no
 *   Node, no bridge, so there is nothing of the app to call.
 * - Its files come from the computer the file lies on (another one's over the window's own lane to it), by a token that
 *   computer gave (server/pageFiles.ts), which judges every path. Nothing is read by a path the page or the window names.
 * - The web is let through by the in-app browser's own fence: the request hook by address, then a proxy that resolves
 *   each name once, so no name leads to this computer or his networks. A page of a job that keeps its files to itself
 *   runs on a second session with no web at all.
 * - Its frame stays on its own pages. A link out opens in his browser, one for each press of his; with no press
 *   nothing opens and no `alert` shows. A page with no web asks him first, with the address in the question.
 * - No permission but writing the clipboard after a press; no download; no window; no guest of its own.
 */

/** The page's two sessions: with the web, and without it. */
const WEB = 'html-page'
const WALLED = 'html-page-walled'

interface View {
  id: string
  owner: BrowserWindow
  ask: HtmlPageAsk
  /** the unsaved text shown in place of the file */
  draft: string | null
  guest: WebContents | null
  presses: Presses
}
const views = new Map<string, View>()

/** The same file in the same place of a window keeps its address between openings, so what the page stored is still there. */
const addresses = new Map<string, string>()
const ADDRESSES_KEPT = 200

/** This computer's own id, once its server is up: a page of any other is read through its window. */
let here: string | undefined
export const setPageHost = (environmentId: string): void => void (here = environmentId)

const READ_MS = 60_000
let lastRead = 0
const reads = new Map<number, { view: string; done(part: FsPagePart | null): void; failed(): void }>()
/** A part of a page's file from another computer, over the window's own lane to it: main has no link to one behind the box. */
function readThroughWindow(view: View, at: string, offset: number, length: number): Promise<FsPagePart | null> {
  return new Promise((resolve, reject) => {
    const id = ++lastRead
    const end = (): void => {
      clearTimeout(timer)
      reads.delete(id)
    }
    const failed = (): void => (end(), reject(new Error('That computer did not answer')))
    const timer = setTimeout(failed, READ_MS)
    reads.set(id, { view: view.id, done: (part) => (end(), resolve(part)), failed })
    tell(view, { is: 'read', read: id, at, offset, length })
  })
}
function tell(view: View, event: HtmlPageEvent): void {
  if (!view.owner.isDestroyed()) view.owner.webContents.send('html-page:event', view.id, event)
}

const facts: WebFacts = { own: (url) => browserHooks.facts?.own(url) ?? false }
const text = (status: number, words: string): Response => new Response(words, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

/** One of a page's files, or his draft of the page itself. */
async function serve(request: Request, web: boolean): Promise<Response> {
  const at = pageAt(request.url)
  if (!at) {
    // `//cdn.site/x.js` written in the page: the web's own address, which the hook then judges.
    const to = web ? protocolRelative(request.url) : null
    return to ? new Response(null, { status: 302, headers: { Location: to, 'Access-Control-Allow-Origin': '*' } }) : text(404, 'Not found')
  }
  const view = views.get(at.id)
  if (!view || view.ask.web !== web) return text(404, 'Not found')
  const headers: Record<string, string> = web ? {} : { 'Content-Security-Policy': walledPolicy(at.id) }
  if (view.draft !== null && at.path === view.ask.path) return new Response(view.draft, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
  const { host, token } = view.ask
  let redirect = false
  try {
    const got = await rangedResponse(request, async (offset, length): Promise<MediaRange | null> => {
      const part = await (isOtherHost(host, here) ? readThroughWindow(view, at.path, offset, length) : readPagePart(token, at.path, offset, length))
      if (part && 'redirect' in part) redirect = true
      return part && 'redirect' in part ? null : part
    })
    if (redirect) return new Response(null, { status: 302, headers: { Location: `${pageAddress(at.id, at.path)}/${new URL(request.url).search}` } })
    if (!got) {
      if (at.path === view.ask.path) tell(view, { is: 'lost' })
      return text(404, 'Not found')
    }
    for (const [name, value] of Object.entries(headers)) got.headers.set(name, value)
    // The page may change under the view: nothing of it is kept.
    got.headers.set('Cache-Control', 'no-store')
    return got
  } catch {
    if (at.path === view.ask.path) tell(view, { is: 'lost' })
    return text(503, 'That computer did not answer')
  }
}

const viewOf = (wc: WebContents | null | undefined): View | undefined => [...views.values()].find((view) => view.guest && view.guest === wc)

const prepared = new Map<string, Promise<Session>>()
/** One of the two sessions, made ready once: its walls are up before any page has its address. */
function pageSession(web: boolean): Promise<Session> {
  const partition = web ? WEB : WALLED
  let ready = prepared.get(partition)
  if (!ready) {
    ready = prepare(session.fromPartition(partition, { cache: false }), web)
    prepared.set(partition, ready)
    // One that did not come up is tried again at the next page.
    ready.catch(() => prepared.delete(partition))
  }
  return ready
}

const hooked = new WeakSet<Session>()
async function prepare(ses: Session, web: boolean): Promise<Session> {
  if (!hooked.has(ses)) {
    hooked.add(ses)
    ses.setUserAgent(plainAgent(ses.getUserAgent()))
    ses.setSpellCheckerEnabled(false)
    ses.protocol.handle(PAGE_SCHEME, (request) => serve(request, web))
    ses.setPermissionRequestHandler((wc, permission, done) => done(pagePermission(permission, viewOf(wc)?.presses.recent() ?? false)))
    ses.setPermissionCheckHandler((wc, permission) => pagePermission(permission, viewOf(wc)?.presses.recent() ?? false))
    ses.setDevicePermissionHandler(() => false)
    ses.webRequest.onBeforeRequest((details, done) => {
      // Another view's address answers it nothing, should it ever learn one.
      const from = viewOf(details.webContents)
      const to = pageAt(details.url)
      done({ cancel: !pageRequestAllowed(details.url, web, facts) || (!!from && !!to && to.id !== from.id) })
    })
    ses.on('will-download', (event) => event.preventDefault())
  }
  // What no hook sees (a worker's socket, WebRTC's TCP) meets the proxy: the web by names resolved once, or nothing.
  const proxy = web
    ? await startSocks({ route: (host, port, resolved) => routeOf(host, port, resolved, { ...facts, server: () => null }), known: (host) => (isLocalName(host) ? [] : undefined) })
    : null
  await ses.setProxy({ proxyRules: proxy ? `socks5://127.0.0.1:${proxy.port}` : DEAD_PROXY, proxyBypassRules: '<-loopback>' })
  await ses.forceReloadProxyConfig()
  return ses
}

function addressFor(owner: number, ask: HtmlPageAsk): string {
  const key = JSON.stringify([owner, ask.host, ask.web, ask.place, ask.file])
  const kept = addresses.get(key)
  // Shown twice at once, the second view has an address of its own: each has its own draft.
  if (kept && views.has(kept)) return randomBytes(16).toString('hex')
  const id = kept ?? randomBytes(16).toString('hex')
  addresses.delete(key)
  addresses.set(key, id)
  if (addresses.size > ADDRESSES_KEPT) {
    const [oldest, was] = addresses.entries().next().value!
    addresses.delete(oldest)
    for (const partition of [WEB, WALLED]) void session.fromPartition(partition).clearStorageData({ origin: pageOrigin(was) }).catch(() => undefined)
  }
  return id
}

function closeView(id: string): void {
  const view = views.get(id)
  if (!view) return
  views.delete(id)
  for (const read of [...reads.values()]) if (read.view === id) read.failed()
  if (view.guest && !view.guest.isDestroyed()) view.guest.close()
}

const followed = new WeakSet<BrowserWindow>()
/** A window that closes, or whose page loads again, takes its views with it. */
function followWindow(owner: BrowserWindow): void {
  if (followed.has(owner)) return
  followed.add(owner)
  const gone = (): void => {
    for (const view of [...views.values()]) if (view.owner === owner) closeView(view.id)
  }
  owner.once('closed', gone)
  owner.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) gone()
  })
}

/** The view whose guest Electron makes next: it makes one in the same call that lets its attach through. */
let making: View | null = null

/** A `<webview>` one of his windows would make on a page's address: hardened. False when that window opened no such view, or it has its guest. */
export function attachPage(owner: number, prefs: Record<string, unknown>, params: Record<string, string>): boolean {
  const view = views.get(pageAt(params.src ?? '')?.id ?? '')
  const partition = view?.ask.web ? WEB : WALLED
  if (!view || view.owner.webContents.id !== owner || view.guest || params.partition !== partition) return false
  hardenLookAttach(prefs, params, { src: pageAddress(view.id, view.ask.path), partition })
  // No preload rides this session, so nothing is wanted in its frames.
  prefs.nodeIntegrationInSubFrames = false
  // A new window reaches the handler below, which opens none and routes its address.
  prefs.disablePopups = false
  params.allowpopups = 'true'
  prefs.safeDialogs = true
  prefs.autoplayPolicy = 'document-user-activation-required'
  prefs.spellcheck = false
  prefs.devTools = false
  making = view
  queueMicrotask(() => {
    if (making === view) making = null
  })
  return true
}

/** A guest as it is made, before its address loads: its view's, and fenced. */
function pageMade(guest: WebContents): void {
  const view = making
  if (!view || guest.getType() !== 'webview') return
  making = null
  view.guest = guest
  guest.once('destroyed', () => {
    if (view.guest === guest) view.guest = null
  })
  fence(view, guest)
}

/** A guest that attached on a page's session: its dialogs held to his presses, or closed where no view made it. False for any other guest. */
export function pageAttached(win: BrowserWindow, guest: WebContents): boolean {
  if (!hooked.has(guest.session)) return false
  const view = viewOf(guest)
  if (view?.owner === win) holdDialogs(guest, view.presses)
  else guest.close()
  return true
}

function fence(view: View, guest: WebContents): void {
  const { presses } = view
  guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  guest.on('input-event', (_event, input) => {
    if (input.type === 'mouseUp' || input.type === 'gestureTap') presses.pressed()
  })
  guest.on('before-input-event', (event, input) => {
    if (forwardedKey(input, process.platform, view.ask.place === 'look')) {
      event.preventDefault()
      tell(view, { is: 'key', key: keyInit(input) })
    } else if (input.type === 'keyDown' && input.key !== 'Escape') presses.pressed()
  })
  const out = (url: string): void => {
    const to = outsideAddress(url, facts)
    if (!to || !presses.take()) return
    if (view.ask.web) void shell.openExternal(to)
    else tell(view, { is: 'link', url: to })
  }
  guest.setWindowOpenHandler(({ url }) => {
    if (!pageNavigationAllowed(url, view.id)) out(url)
    else if (presses.take()) void guest.loadURL(url).catch(() => undefined)
    return { action: 'deny' }
  })
  const stay = (event: { preventDefault(): void }, to: string): void => {
    if (pageNavigationAllowed(to, view.id)) return
    event.preventDefault()
    out(to)
  }
  guest.on('will-navigate', stay)
  guest.on('will-redirect', (event) => {
    if (event.isMainFrame) stay(event, event.url)
  })
  guest.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !pageRequestAllowed(event.url, view.ask.web, facts)) event.preventDefault()
  })
  guest.on('will-attach-webview', (event) => event.preventDefault())
  // A page cannot hold its frame with a leave-site question.
  guest.on('will-prevent-unload', (event) => event.preventDefault())
}

/** `alert` and `confirm` are Electron's own boxes over the window: one shows only for a press, never by itself. */
function holdDialogs(guest: WebContents, presses: Presses): void {
  const dialogs = guest as unknown as NodeJS.EventEmitter
  const own = dialogs.listeners('-run-dialog') as ((info: unknown, done: (ok: boolean, words: string) => void) => void)[]
  if (!own.length) return
  dialogs.removeAllListeners('-run-dialog')
  dialogs.on('-run-dialog', (info: unknown, done: (ok: boolean, words: string) => void) => {
    if (!presses.recent()) return done(false, '')
    for (const show of own) show.call(guest, info, done)
  })
}

const str = (value: unknown, most: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= most
function askOf(value: unknown): HtmlPageAsk | null {
  const a = value as Partial<HtmlPageAsk> | null
  if (!a || typeof a !== 'object') return null
  if (!str(a.host, 200) || !str(a.token, 32) || !/^[a-f0-9]{32}$/.test(a.token) || !str(a.path, 4096) || !str(a.file, 8192) || typeof a.web !== 'boolean') return null
  return { host: a.host, token: a.token, path: a.path, file: a.file, web: a.web, place: a.place === 'look' ? 'look' : a.place === 'files' ? 'files' : 'editor' }
}

/** The page's own file in his browser: the app that opens web addresses, never whatever he opens `.html` in. */
async function openInBrowser(file: string): Promise<void> {
  if (process.platform === 'darwin') {
    const { path } = await app.getApplicationInfoForProtocol('https://')
    execFile('/usr/bin/open', ['-a', path, file], () => undefined)
  } else await shell.openPath(file)
}

/** Main's side: the window's own page opens a view, hands it his draft, and closes it (`attachLiveFence` puts the fence on each window). */
export function registerHtmlPages(): void {
  app.on('web-contents-created', (_event, contents) => pageMade(contents))
  const owned = (event: Electron.IpcMainInvokeEvent, id: unknown): View | null => {
    const view = event.senderFrame === event.sender.mainFrame && typeof id === 'string' ? views.get(id) : undefined
    return view && view.owner.webContents === event.sender ? view : null
  }
  ipcMain.handle('html-page:open', async (event, value: unknown, draft: unknown): Promise<HtmlPageAnswer> => {
    const ask = askOf(value)
    const owner = event.senderFrame === event.sender.mainFrame ? BrowserWindow.fromWebContents(event.sender) : null
    if (!ask || !owner) return { ok: false }
    try {
      await pageSession(ask.web)
    } catch {
      return { ok: false }
    }
    if (owner.isDestroyed()) return { ok: false }
    const id = addressFor(event.sender.id, ask)
    views.set(id, { id, owner, ask, draft: typeof draft === 'string' ? draft : null, guest: null, presses: new Presses() })
    followWindow(owner)
    return { ok: true, id, src: pageAddress(id, ask.path), partition: ask.web ? WEB : WALLED }
  })
  ipcMain.handle('html-page:draft', (event, id: unknown, draft: unknown) => {
    const view = owned(event, id)
    if (view) view.draft = typeof draft === 'string' ? draft : null
  })
  ipcMain.handle('html-page:part', (event, read: unknown, part: unknown) => {
    const waiting = typeof read === 'number' ? reads.get(read) : undefined
    if (!waiting || !views.has(waiting.view) || views.get(waiting.view)!.owner.webContents !== event.sender || event.senderFrame !== event.sender.mainFrame) return
    if (part === false) waiting.failed()
    else waiting.done((part ?? null) as FsPagePart | null)
  })
  ipcMain.handle('html-page:close', (event, id: unknown) => {
    const view = owned(event, id)
    if (view) closeView(view.id)
  })
  ipcMain.handle('html-page:browser', async (event, id: unknown) => {
    const view = owned(event, id)
    const file = view && !isOtherHost(view.ask.host, here) ? pageFileOf(view.ask.token) : null
    if (file) await openInBrowser(file)
  })
}
