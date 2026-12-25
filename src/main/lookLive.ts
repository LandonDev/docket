import { ipcMain, session, type BrowserWindow, type Session, type WebContents } from 'electron'
import { join } from 'node:path'
import { appRoot } from './server/appRoot'
import { lookPorts, refreshLookPorts, setLookWithdraw, type LookHost, type LookPort } from './server/lookPorts'

/**
 * The fence round a prototype look that runs live (docs/agents/prototype-threads.md "Live looks"). The view draws
 * the look's own page in a `<webview>` guest: code a thread wrote minutes ago, which must never reach Docket's
 * page, its keys, the preload's bridge, the local server or anything else on this machine or its network.
 *
 * - A guest attaches only on a ticket the window's own top frame asked for: good once, for 10 s, for one exact
 *   address and session. An iframe (an agent's page) can hold none.
 * - The address is the look's own thread's dev server and nothing else: http(s) on this computer's loopback, at an
 *   endpoint `lookPorts` holds (server/lookPorts.ts). That is a live `port` row filed under that thread whose own
 *   process is the one listening on the port now, or a port this Mac forwards for that thread from another host;
 *   never one of the app's own listeners. The dev renderer's port is refused by name too, since the local server
 *   trusts that origin.
 * - The frame goes to the listener's literal loopback address (`127.0.0.1` or `[::1]`), whatever name the look's
 *   address used: a name could resolve to another listener on the same number, and needs the resolver.
 * - The grant is the listener's, not the number's. A session belongs to one row or forward, one process and one
 *   address (`look-live-<port>-<row>-<pid>-<v4|v6>`), in memory alone: a server that later takes the number gets a
 *   session of its own, with none of the first one's cookies or workers. While a guest lives the endpoints are read
 *   again every two seconds, the host's listeners with them; once its listener is gone, or another process answers
 *   on its number, the guest is closed and its session's storage cleared.
 * - A forward's number is never let go under a look. Before the Mac closes a forward's listener it has every look
 *   at it withdrawn (`withdrawLook`, called by remote/macPorts.ts through lookPorts.ts): its requests are refused,
 *   its guests closed, its session's proxy left with no way through, its open connections closed and its storage
 *   cleared. Only once all of that is confirmed is the number free for anything else on this computer to take;
 *   until then the Mac keeps the number bound, answering nothing, and asks again.
 * - Two layers hold the guest to its own origin. The session's proxy sends everything to a proxy that does not
 *   exist, but for that one address and port (`<-loopback>` takes Chromium's own loopback bypass away): that covers
 *   what no request hook sees, a worker's WebSocket, WebTransport and WebRTC's TCP among them. Over it, every
 *   request the hook does see is cancelled unless it is that origin's (`data:`, `blob:` and `about:` pass).
 * - The resolver hears nothing from a look. Its own address is a literal; a request for any name goes to the dead
 *   proxy, which is asked for the name and never the resolver; and the one way a page has to ask the resolver
 *   itself, `<link rel="dns-prefetch">`, is off for every page of the app (`LOOK_BLINK_SETTINGS`, set on the
 *   command line by src/main/index.ts: a hint for speed, and nothing of the app's own needs it).
 * - No permission, no download, no new window, no navigation off its origin, no guest of its own.
 * - No file of his reaches a look. The guest's debugger takes every file chooser before it opens
 *   (`Page.setInterceptFileChooserDialog`: the browser's own gate, whatever frame or shadow tree the input is in)
 *   and answers none; the page's picker calls (`showOpenFilePicker` and its kin) do not exist in a look
 *   (`LOOK_OFF_FEATURES`); and the preload, in every frame, refuses a dropped file. A guest whose debugger cannot
 *   be held, or is taken from it, is closed.
 * - At attach every preload the page named goes and the guest is sandboxed, isolated, with no Node. The session's
 *   one preload (src/preload/lookLive.ts) tells the view how far the page has scrolled and what stands at a point;
 *   it exposes nothing to the page.
 * - The theme is the page's `prefers-color-scheme`, set on the guest by the debugger's own emulation, so no code
 *   runs in the page to switch it. The view names the guest when it sets it (`look-live:scheme`).
 */

export const LOOK_PARTITION_PREFIX = 'look-live-'
export const LOOK_TICKET_MS = 10_000
/** A ticket's address, at most. */
export const LOOK_URL_MAX = 2_000
/** How often a living guest's grant is looked at again. */
export const LOOK_REVOKE_MS = 2_000
/** How long a read of the endpoints may take before it counts as failed. */
export const LOOK_READ_MS = 10_000
/** How long one try at cutting a session off may take before it counts as not confirmed: the forward's number is kept and the try made again. */
export const LOOK_WITHDRAW_MS = 3_000
/** A cut in flight longer than this has stalled (an Electron call that never answers): counted as failed, so the next
 *  sweep or release begins a fresh cut and the old one, settling at last, is ignored. */
export const LOOK_CUT_STALL_MS = LOOK_WITHDRAW_MS * 3
/** Where a look session's traffic goes unless it is the look's own origin: a proxy no resolver finds (RFC 2606). */
export const LOOK_DEAD_PROXY = 'socks5://look-live.invalid:1'
/**
 * Blink's settings for every page of the app (the `blink-settings` switch): no DNS lookup for a page's
 * `<link rel="dns-prefetch">`, the one request a page can make of the resolver past a session's proxy.
 */
export const LOOK_BLINK_SETTINGS = 'dnsPrefetchingEnabled=false'
/** Blink features a look's guest runs without: the page's own file pickers (`showOpenFilePicker` and its kin). */
export const LOOK_OFF_FEATURES = 'FileSystemAccessLocal'

const LOOPBACK: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

export type LookScheme = 'light' | 'dark'
export const isLookScheme = (v: unknown): v is LookScheme => v === 'light' || v === 'dark'

const portOf = (u: URL): number => Number(u.port || (u.protocol === 'https:' || u.protocol === 'wss:' ? 443 : 80))

/** A look's address as the fence takes it: http(s) on this computer's loopback, no sign-in in it; null otherwise. */
export function lookAddress(url: unknown): { src: string; host: string; port: number } | null {
  if (typeof url !== 'string' || !url || url.length > LOOK_URL_MAX) return null
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (!LOOPBACK.has(u.hostname) || u.username || u.password) return null
  const port = portOf(u)
  return Number.isInteger(port) && port > 0 && port < 65_536 ? { src: u.href, host: u.hostname, port } : null
}

/** What a look's session is held to: one loopback address and port of this computer, vouched for by one row or forward and its listener. */
export interface LookGrant {
  host: LookHost
  port: number
  key: string
}

/** The session of one grant: another listener on the same number, or another address, is another session. */
export const lookPartition = (grant: LookGrant): string => `${LOOK_PARTITION_PREFIX}${grant.port}-${grant.key.replace(/[^A-Za-z0-9]/g, '_')}-${grant.host === '127.0.0.1' ? 'v4' : 'v6'}`

/** The session's proxy: everything to the dead proxy but the look's own host and port, loopback's own bypass taken away. */
export const lookProxy = (grant: LookGrant): { proxyRules: string; proxyBypassRules: string } => ({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: `<-loopback>;${grant.host}:${grant.port}` })

/** Whether a look may ask for this address: its own host name and port, or a page's own data. */
export function lookRequestAllowed(url: string, grant: Pick<LookGrant, 'host' | 'port'>): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return true
  if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ws:' && u.protocol !== 'wss:') return false
  return u.hostname === grant.host && portOf(u) === grant.port
}

/** Where the guest's own frame may go: a page of its origin, never a data: or blob: document in the address's place. */
export function lookNavigationAllowed(url: string, grant: Pick<LookGrant, 'host' | 'port'>): boolean {
  return /^https?:/i.test(url) && lookRequestAllowed(url, grant)
}

export interface LookTicket extends LookGrant {
  /** The window's page that asked (its webContents id). */
  owner: number
  src: string
  partition: string
  scheme: LookScheme | null
  at: number
}
export type LookTicketAnswer = { ok: true; src: string; partition: string } | { ok: false; error: string }

const NO_ADDRESS = 'Only a look running on this computer opens here.'
const NO_SERVER = "No dev server of this look's thread is running on that port."

/** What the fence knows of this machine when a ticket is asked. */
export interface LookFacts {
  /** The loopback endpoints that are a thread's dev server here, each with the listener that vouches for it (`lookPorts`). */
  ports: () => readonly LookPort[]
  /** The dev renderer's address, while this is a dev build: the one origin the local server trusts. */
  devRenderer?: string
  /** The session a new ticket for this grant gets. Default `lookPartition`; the app passes `freshPartition`, which
   *  never names a partition a cut has begun on (I R7-S5). */
  partition?: (grant: LookGrant) => string
}

export class LookTicketStore {
  private readonly tickets: LookTicket[] = []
  constructor(
    private readonly facts: LookFacts,
    private readonly now: () => number = Date.now
  ) {}

  /**
   * The grant a look of `sessionId` would get for an address now, or why it gets none: the endpoint on that port
   * that is its own thread's, at the literal address its listener answers on.
   */
  grantFor(url: unknown, sessionId: unknown): (LookGrant & { src: string }) | string {
    const address = lookAddress(url)
    if (!address) return NO_ADDRESS
    const dev = lookAddress(this.facts.devRenderer)
    if (dev && dev.port === address.port) return NO_ADDRESS
    if (typeof sessionId !== 'string' || !sessionId) return NO_SERVER
    const vouched = this.facts.ports().find((each) => each.port === address.port && each.sessionId === sessionId)
    if (!vouched) return NO_SERVER
    const at = new URL(address.src)
    at.hostname = vouched.host
    return { host: vouched.host, port: address.port, key: vouched.key, src: at.href }
  }

  /** Whether the listener that vouched for a grant still does, as of the endpoints' last read. */
  alive(grant: LookGrant): boolean {
    return this.facts.ports().some((each) => each.port === grant.port && each.key === grant.key && each.host === grant.host)
  }

  issue(owner: number, url: unknown, scheme: unknown, sessionId: unknown): LookTicket | string {
    const grant = this.grantFor(url, sessionId)
    if (typeof grant === 'string') return grant
    this.sweep()
    const ticket: LookTicket = { owner, src: grant.src, host: grant.host, port: grant.port, key: grant.key, partition: (this.facts.partition ?? lookPartition)(grant), scheme: isLookScheme(scheme) ? scheme : null, at: this.now() }
    this.tickets.push(ticket)
    return ticket
  }

  /** The ticket for this attach, used up; null when none matches exactly or its listener has gone since. */
  take(owner: number, src: string | undefined, partition: string | undefined): LookTicket | null {
    this.sweep()
    const i = this.tickets.findIndex((t) => t.owner === owner && t.src === src && t.partition === partition)
    if (i < 0) return null
    const [ticket] = this.tickets.splice(i, 1)
    return this.alive(ticket) ? ticket : null
  }

  private sweep(): void {
    const now = this.now()
    for (let i = this.tickets.length - 1; i >= 0; i--) if (now - this.tickets[i].at > LOOK_TICKET_MS) this.tickets.splice(i, 1)
  }
}

/** Who asked for a ticket: only a window's own page, never a frame inside it. */
export interface LookTicketSender {
  sender: { id: number; mainFrame: unknown }
  senderFrame: unknown
}

/** The ticket a window's own page may have, or the refusal; a frame inside the window gets none. */
export function issueLookTicket(store: LookTicketStore, event: LookTicketSender, url: unknown, scheme: unknown, sessionId: unknown): LookTicket | string {
  if (event.senderFrame !== event.sender.mainFrame) return 'Only the window itself can open a look.'
  return store.issue(event.sender.id, url, scheme, sessionId)
}

/**
 * The guest's preferences at attach, whatever the page asked for: no preload of the page's, sandboxed, isolated, no
 * Node anywhere, web security on, no popups, no file picker of the page's own, and the ticket's session and address.
 * The session's own preload runs in every frame of the page (`nodeIntegrationInSubFrames` is the switch for that; a
 * sandboxed, isolated preload with no Node is all it brings), so a file dropped on a frame inside a look is refused
 * as one dropped on the look is.
 */
export function hardenLookAttach(prefs: Record<string, unknown>, params: Record<string, string>, ticket: Pick<LookTicket, 'src' | 'partition'>): void {
  delete prefs.preload
  delete prefs.preloadURL
  prefs.sandbox = true
  prefs.contextIsolation = true
  prefs.nodeIntegration = false
  prefs.nodeIntegrationInSubFrames = true
  prefs.nodeIntegrationInWorker = false
  prefs.webSecurity = true
  prefs.allowRunningInsecureContent = false
  prefs.webviewTag = false
  prefs.disablePopups = true
  delete prefs.enableBlinkFeatures
  prefs.disableBlinkFeatures = LOOK_OFF_FEATURES
  prefs.partition = ticket.partition
  delete params.allowpopups
  delete params.preload
  delete params.nodeintegration
  delete params.nodeintegrationinsubframes
  delete params.disablewebsecurity
  delete params.webpreferences
  delete params.blinkfeatures
  delete params.disableblinkfeatures
  delete params.useragent
  params.src = ticket.src
  params.partition = ticket.partition
}

// ── Electron ──────────────────────────────────────────────────────────

/**
 * A LIVE LOOK'S SESSION IS NEVER REUSED ONCE A CUT BEGINS (I R7-S4, R7-S5): a new ticket for an endpoint whose
 * partition a cut has touched (`cutEver`) takes a fresh one (`-g<n>`), granted at once — no reopen waits on an old
 * cut, so the sweep has nothing of his to evict, and a cut's late work (a stalled Electron call answering after the
 * stall bound) only ever reaches its own old session. The old partition stays tracked in `cutting` until its cut
 * finishes, for the forward's withdrawal.
 */
const generations = new Map<string, number>()
const cutEver = new Set<string>()
export function freshPartition(grant: LookGrant): string {
  const base = lookPartition(grant)
  let g = generations.get(base) ?? 0
  let p = g ? `${base}-g${g}` : base
  while (cutEver.has(p)) {
    g += 1
    generations.set(base, g)
    p = `${base}-g${g}`
  }
  return p
}

const store = new LookTicketStore({ ports: () => lookPorts().filter((p) => !p.web), devRenderer: process.env['ELECTRON_RENDERER_URL'], partition: freshPartition })
/** Each look session made ready, by its partition, with the grant it is held to. */
const sessions = new Map<string, { ses: Session; grant: LookGrant; ready: Promise<void> }>()
const grantOf = new WeakMap<Session, LookGrant>()
/** The partition each look session was made under: a `-g<n>` reopen is not its grant's base name (`lookAttached`). */
const partitionOfSession = new WeakMap<Session, string>()
/** Each look guest by its webContents id: the window that holds it and the grant it runs on. */
const guests = new Map<number, { contents: WebContents; owner: number; grant: LookGrant; partition: string }>()
/**
 * The scheme each attach of a window asked for, by session, in the order the attaches were let through: the theme a
 * page first paints in. The view sets it again by the guest's own id once it has attached (`look-live:scheme`), so
 * an attach that never completed leaves no guest in another's theme.
 */
const attaching = new Map<string, { scheme: LookScheme | null; at: number }[]>()
let revoker: NodeJS.Timeout | null = null
let sweeping = false

/** The sessions Electron has made ready once: it hands the same one back for a partition, with its hooks still on. */
const prepared = new WeakSet<Session>()
/** The sessions whose endpoint was withdrawn: every request of theirs is refused until a grant makes one ready again. */
const withdrawn = new Set<string>()

/** The session preload that reports a look's scroll and what stands at a point (src/preload/lookLive.ts). */
export const lookLivePreload = (): string => join(appRoot(), 'out', 'preload', 'lookLive.js')

/**
 * A grant's session, made ready once: in memory alone, its traffic held to the grant's origin by the proxy and the
 * request hook, no permission, no download. `ready` settles once the proxy is in force: no ticket is answered
 * before it, so no guest loads on a session that is not yet held.
 */
function lookSession(partition: string, grant: LookGrant): Promise<void> {
  const had = sessions.get(partition)
  if (had) return had.ready
  const ses = session.fromPartition(partition, { cache: false })
  grantOf.set(ses, grant)
  partitionOfSession.set(ses, partition)
  // A grant that comes again (a read that failed and came back) finds its session as it was left: the hooks are put
  // on once, and the proxy is set for the grant each time. A partition a cut has begun on is never granted again
  // (`freshPartition`): a reopen takes a fresh session at once, and the old cut runs out on the old one alone.
  if (!prepared.has(ses)) {
    prepared.add(ses)
    ses.registerPreloadScript({ type: 'frame', id: 'look-live', filePath: lookLivePreload() })
    ses.setPermissionRequestHandler((_wc, _permission, done) => done(false))
    ses.setPermissionCheckHandler(() => false)
    ses.setDevicePermissionHandler(() => false)
    ses.webRequest.onBeforeRequest((details, done) => done({ cancel: withdrawn.has(partition) || !lookRequestAllowed(details.url, grant) }))
    ses.on('will-download', (event) => event.preventDefault())
  }
  idle.delete(partition)
  const ready = ses.setProxy(lookProxy(grant)).then(() => ses.forceReloadProxyConfig())
  sessions.set(partition, { ses, grant, ready })
  // Followed from its grant on, guest or not, until it is cut off (sweepGrants).
  revoker ??= setInterval(() => void sweepGrants(), LOOK_REVOKE_MS)
  revoker.unref?.()
  return ready
}

/** A grant whose row is gone: its guests are closed and it is held no more. What its session kept is cleared as a
 *  step of the cut that follows (`cutOff`, `withdrawLook`), awaited with the rest of it. */
function revoke(partition: string): void {
  for (const [id, guest] of guests) {
    if (guest.partition !== partition) continue
    guests.delete(id)
    if (!guest.contents.isDestroyed()) guest.contents.close()
  }
  sessions.delete(partition)
  attaching.delete(partition)
}

/**
 * A grant whose listener went under a live guest: its guests closed and its storage cleared (`revoke`), its requests
 * refused, and its proxy left with no way through, its open connections closed, as a withdrawal does. Nothing waits
 * on it (no number is held for it): a service worker that outlives its guest reaches nothing from here on.
 */
function cutOff(partition: string): void {
  const held = sessions.get(partition)
  const ses = held?.ses ?? cutting.get(partition)?.ses
  const key = held?.grant.key ?? cutting.get(partition)?.key
  withdrawn.add(partition)
  cutEver.add(partition)
  revoke(partition)
  if (!ses || !key) return
  void cutOf(partition, ses, key)
}

/** A cut no attempt waits on any more: it settled with a failure, or it has been in flight past the stall bound. */
const cutDead = (entry: { failed: boolean; since: number }): boolean => entry.failed || Date.now() - entry.since > LOOK_CUT_STALL_MS

/** The partition's one cut (I R6-S4): one still in flight is joined, one that settled with a failure (or stalled past
 *  `LOOK_CUT_STALL_MS`) is begun again, and none starts over a pending one. A sweep and a withdrawal share it this way. */
function cutOf(partition: string, ses: Session, key: string): Promise<boolean> {
  const had = cutting.get(partition)
  if (had && !cutDead(had)) return had.cut
  return startCut(partition, ses, key)
}

/** One try at the whole cut, its storage clear a step of it: kept in `cutting` until every step is confirmed. A try
 *  that fails marks itself, and the next sweep or withdrawal starts the retry (`cutOf`). A grant that comes back for
 *  the partition meanwhile (`lookSession`) waits for this very cut before it is made ready again. */
function startCut(partition: string, ses: Session, key: string): Promise<boolean> {
  const mine = {
    ses,
    key,
    failed: false,
    since: Date.now(),
    cut: ses
      .setProxy({ proxyRules: LOOK_DEAD_PROXY, proxyBypassRules: '<-loopback>' })
      .then(() => ses.forceReloadProxyConfig())
      .then(() => (withdrawn.has(partition) ? ses.closeAllConnections().then(() => ses.clearStorageData()) : undefined))
      .then(
        () => {
          if (cutting.get(partition) === mine) cutting.delete(partition)
          return true
        },
        () => {
          mine.failed = true
          return false
        }
      )
  }
  cutting.set(partition, mine)
  return mine.cut
}
/** Sessions cut off whose cut has not confirmed: one cut in flight per session, a failed one kept to be begun again. */
const cutting = new Map<string, { ses: Session; key: string; cut: Promise<boolean>; failed: boolean; since: number }>()
/** Sessions the last sweep found with no guest: cut off at the next one if they still have none. */
const idle = new Set<string>()

/**
 * An endpoint is about to go (the Mac is closing a forward's listener): every look session held to it is cut off,
 * and the answer is whether that is CONFIRMED. Its requests are refused from here on and its guests closed
 * (`revoke`); then its proxy is left with no way through, the config reloaded, its open connections closed and
 * its storage cleared (which ends a service worker), each awaited. True only when every one of those settled for
 * every session; a step that fails, or does not come back in `LOOK_WITHDRAW_MS`, answers false, and the caller
 * keeps the number and asks again: the sessions not yet confirmed are remembered and tried again then.
 */
export async function withdrawLook(key: string): Promise<boolean> {
  // Every live session at the endpoint is cut off; one already being cut keeps its one in-flight cut (`cutOf`).
  for (const [partition, each] of [...sessions]) {
    if (each.grant.key !== key) continue
    withdrawn.add(partition)
    cutEver.add(partition)
    revoke(partition)
    void cutOf(partition, each.ses, each.grant.key)
  }
  // The endpoint's cuts, the sweep's unconfirmed ones included: each joined, never doubled, its storage clear a step
  // of it. A cut that settles with a failure is begun again here; one that does not come back in LOOK_WITHDRAW_MS
  // answers false, stays tracked in `cutting`, and the next release attempt joins it instead of starting another.
  const owed = [...cutting].filter(([, each]) => each.key === key).map(([partition]) => partition)
  let confirmed = true
  await Promise.all(
    owed.map(async (partition) => {
      let waited: NodeJS.Timeout | undefined
      const late = new Promise<boolean>((done) => (waited = setTimeout(() => done(false), LOOK_WITHDRAW_MS)))
      const attempt = async (): Promise<boolean> => {
        let began = false
        for (;;) {
          const entry = cutting.get(partition)
          if (!entry) return true
          if (cutDead(entry)) {
            if (began) return false
            began = true
            if (await startCut(partition, entry.ses, entry.key)) return true
          } else if (await entry.cut) return true
        }
      }
      const ok = await Promise.race([attempt(), late])
      clearTimeout(waited)
      if (!ok) confirmed = false
    })
  )
  return confirmed
}

/**
 * Every LOOK_REVOKE_MS while a guest lives: the endpoints are read anew (the host's listeners with them, where a
 * guest runs at a row of this host; a forward is the app's own socket), and a guest whose listener is no longer the
 * one that vouched for it is closed. A guest outlives its listener by no more than that.
 */
async function sweepGrants(): Promise<void> {
  if (sweeping) return
  sweeping = true
  try {
    // A read that fails, or does not come back, vouches for no listener: a guest at a row of this host is closed.
    let waited: NodeJS.Timeout | undefined
    const late = new Promise<boolean>((done) => (waited = setTimeout(() => done(false), LOOK_READ_MS)))
    const fresh = await Promise.race([refreshLookPorts({ listeners: [...sessions.values()].some((held) => held.grant.key.startsWith('row-')) }).then(() => true, () => false), late])
    clearTimeout(waited)
    // Every session a grant made, guest or not: a service worker outlives its last guest, so a session is followed
    // until it is cut off. One whose endpoint went is cut off; one with no guest for a whole sweep is cut off too, as
    // nothing of his needs its way to the port (a ticket asked again makes it anew).
    const occupied = new Set([...guests.values()].map((guest) => guest.partition))
    // The cuts left unconfirmed are looked at again: one still in flight is joined, one that settled with a failure
    // is begun again (`cutOf`); this sweep's own are not.
    const unconfirmed = [...cutting.keys()].filter((partition) => !sessions.has(partition))
    for (const [partition, held] of [...sessions]) {
      const gone = (!fresh && held.grant.key.startsWith('row-')) || !store.alive(held.grant)
      const unused = !occupied.has(partition) && idle.has(partition)
      if (occupied.has(partition)) idle.delete(partition)
      else idle.add(partition)
      if (gone || unused) {
        idle.delete(partition)
        cutOff(partition)
      }
    }
    for (const partition of unconfirmed) if (!sessions.has(partition) && cutting.has(partition)) cutOff(partition)
  } finally {
    sweeping = false
  }
  if (sessions.size === 0 && cutting.size === 0 && revoker) {
    clearInterval(revoker)
    revoker = null
  }
}

/** The page's `prefers-color-scheme`, by the debugger's emulation: it holds across the guest's own navigations. */
function setScheme(guest: WebContents, scheme: LookScheme): void {
  if (!guest.debugger.isAttached()) return
  void guest.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }).catch(() => undefined)
}

/**
 * The guest's debugger, held for as long as the guest lives: every file chooser of the page is taken before it
 * opens, at the browser's own gate, and none is answered. False when it cannot be held: the caller closes the
 * guest. One taken from it later (another debugger on the guest) closes the guest too.
 */
function holdGuest(guest: WebContents): boolean {
  try {
    if (!guest.debugger.isAttached()) guest.debugger.attach('1.3')
  } catch {
    return false
  }
  const close = (): void => {
    if (!guest.isDestroyed()) guest.close()
  }
  guest.debugger.once('detach', close)
  // Said in the log each time one is taken: the page asked for a file and got none.
  guest.debugger.on('message', (_event, method) => {
    if (method === 'Page.fileChooserOpened') console.log('[look] a file chooser was refused')
  })
  void guest.debugger
    .sendCommand('Page.enable')
    .then(() => guest.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }))
    .catch(close)
  return true
}

/** The guest once attached: where it may go, and that nothing opens from it. */
function fenceLookGuest(guest: WebContents, grant: LookGrant): void {
  // WebRTC takes no route the proxy does not see: no UDP but through a proxy, and its TCP goes the proxy's way.
  guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  guest.setWindowOpenHandler(() => ({ action: 'deny' }))
  const stay = (event: { preventDefault(): void }, to: string): void => {
    if (!lookNavigationAllowed(to, grant)) event.preventDefault()
  }
  guest.on('will-navigate', stay)
  guest.on('will-redirect', stay)
  guest.on('will-frame-navigate', (event) => {
    if (!lookRequestAllowed(event.url, grant)) event.preventDefault()
  })
  guest.on('will-attach-webview', (event) => event.preventDefault())
}

/**
 * A `<webview>` one of his windows would make that holds a look's ticket: its preferences hardened. False when no
 * ticket matches, its row has gone, or its session was never made ready, and the caller refuses the attach
 * (officeLive.ts `attachLiveFence`, the one gate on every window's guests).
 */
export function attachLook(owner: number, prefs: Record<string, unknown>, params: Record<string, string>): boolean {
  const ticket = store.take(owner, params.src, params.partition)
  if (!ticket || !sessions.has(ticket.partition)) return false
  hardenLookAttach(prefs, params, ticket)
  attaching.set(ticket.partition, [...(attaching.get(ticket.partition) ?? []).filter((each) => Date.now() - each.at <= LOOK_TICKET_MS), { scheme: ticket.scheme, at: Date.now() }])
  return true
}

/** A guest that attached on a look session: fenced, and in the scheme its ticket asked for. False for any other guest. */
export function lookAttached(win: BrowserWindow, guest: WebContents): boolean {
  const grant = grantOf.get(guest.session)
  if (!grant) return false
  const partition = partitionOfSession.get(guest.session) ?? lookPartition(grant)
  // A session whose grant was revoked between the attach and here holds no guest.
  if (!sessions.has(partition) || !store.alive(grant)) {
    guest.close()
    return true
  }
  const scheme = attaching.get(partition)?.shift()?.scheme ?? null
  fenceLookGuest(guest, grant)
  if (!holdGuest(guest)) {
    guest.close()
    return true
  }
  if (scheme) setScheme(guest, scheme)
  guests.set(guest.id, { contents: guest, owner: win.webContents.id, grant, partition })
  guest.once('destroyed', () => guests.delete(guest.id))
  revoker ??= setInterval(() => void sweepGrants(), LOOK_REVOKE_MS)
  revoker.unref?.()
  return true
}

/** The thread's dev servers here now, by port: what a browser page may open (browser/desktop/engine.ts). */
export async function lookServersOf(sessionId: string): Promise<number[]> {
  await refreshLookPorts().catch(() => undefined)
  const dev = lookAddress(process.env['ELECTRON_RENDERER_URL'])
  return [...new Set(lookPorts().filter((each) => each.sessionId === sessionId && each.port !== dev?.port).map((each) => each.port))].sort((a, b) => a - b)
}

/**
 * The loopback literal a thread's own dev server answers on at a port, as of the endpoints' last read, or null: what a
 * browser page's fence grants of this computer (src/main/server/browser/fence.ts). The rule is a ticket's own
 * (`grantFor`): a live `port` row or forward filed under that thread, its own process the listener, never one of the
 * app's own ports or the dev renderer's.
 */
export function lookEndpointOf(sessionId: string, port: number): LookHost | null {
  const web = lookPorts().find((p) => p.web && p.port === port)
  if (web) return web.sessionId === sessionId ? web.host : null
  const grant = store.grantFor(`http://localhost:${port}/`, sessionId)
  return typeof grant === 'string' ? null : grant.host
}

/** The server's web app at a port of this computer, whichever thread it is beside; null for a dev server and for nothing. */
export const lookWebAt = (port: number): NonNullable<LookPort['web']> | null => lookPorts().find((p) => p.web && p.port === port)?.web ?? null

/** The endpoints read anew, the host's listeners with them: a browser page's grants follow the listeners that vouch for them. */
export const refreshLookEndpoints = (): Promise<void> => refreshLookPorts({ listeners: true }).catch(() => undefined)

/**
 * A browser page's grant and session (src/main/server/browser/): the very fence a live look runs in, made ready
 * before the page loads. The page is a `WebContentsView` rather than a `<webview>`, so no ticket or attach is
 * involved; the address is held to the thread's own endpoint exactly as a ticket's is (`grantFor`), and the session
 * is the look's own (`lookSession`): in memory, its proxy and request hook held to that one origin, no permission,
 * no download.
 */
export async function lookViewGrant(url: string, sessionId: string): Promise<{ src: string; partition: string; grant: LookGrant } | string> {
  await refreshLookPorts().catch(() => undefined)
  const grant = store.grantFor(url, sessionId)
  if (typeof grant === 'string') return grant
  const partition = freshPartition(grant)
  try {
    await lookSession(partition, grant)
  } catch {
    sessions.delete(partition)
    return NO_ADDRESS
  }
  return { src: grant.src, partition, grant: { host: grant.host, port: grant.port, key: grant.key } }
}

/**
 * A browser page's contents, fenced as a look's guest is (`fenceLookGuest`, `holdGuest`) and followed by the same
 * sweep: once its listener goes, or its grant is withdrawn, the contents are closed. False when its session is not a
 * live look session or its debugger cannot be held: the caller closes it.
 */
export function adoptLookView(contents: WebContents, grant: LookGrant, partition: string, scheme: LookScheme | null): boolean {
  if (!sessions.has(partition) || grantOf.get(contents.session) !== sessions.get(partition)!.grant) return false
  fenceLookGuest(contents, grant)
  if (!holdGuest(contents)) return false
  if (scheme) setScheme(contents, scheme)
  guests.set(contents.id, { contents, owner: -1, grant, partition })
  contents.once('destroyed', () => guests.delete(contents.id))
  revoker ??= setInterval(() => void sweepGrants(), LOOK_REVOKE_MS)
  revoker.unref?.()
  return true
}

/** A browser page's theme, as a look's: by the debugger's emulation. */
export const setLookScheme = (contents: WebContents, scheme: LookScheme): void => setScheme(contents, scheme)

/** Test seam: forget every session, guest and timer. */
export function resetLookLive(): void {
  if (revoker) clearInterval(revoker)
  revoker = null
  sweeping = false
  withdrawn.clear()
  cutting.clear()
  idle.clear()
  sessions.clear()
  guests.clear()
  attaching.clear()
  generations.clear()
  cutEver.clear()
}

/** Main's side: the ticket and the theme switch (`attachLiveFence` puts the fence on each window). */
export function registerLookLive(): void {
  setLookWithdraw(withdrawLook)
  ipcMain.handle('look-live:ticket', async (event, url: unknown, scheme: unknown, sessionId: unknown): Promise<LookTicketAnswer> => {
    // The endpoints as they stand now: the rows, the forwards, and who listens where.
    await refreshLookPorts().catch(() => undefined)
    const ticket = issueLookTicket(store, event, url, scheme, sessionId)
    if (typeof ticket === 'string') return { ok: false, error: ticket }
    // The session is held to its origin before the window hears of the ticket.
    try {
      await lookSession(ticket.partition, ticket)
    } catch {
      sessions.delete(ticket.partition)
      return { ok: false, error: NO_ADDRESS }
    }
    return { ok: true, src: ticket.src, partition: ticket.partition }
  })
  // Whether a look's address is live at its own thread's endpoint now (Open live's press): the endpoints read as a
  // ticket reads them, and no ticket issued. Only the window's own page asks.
  ipcMain.handle('look-live:reachable', async (event, url: unknown, sessionId: unknown): Promise<boolean> => {
    if (event.senderFrame !== event.sender.mainFrame) return false
    await refreshLookPorts().catch(() => undefined)
    return typeof store.grantFor(url, sessionId) !== 'string'
  })
  ipcMain.handle('look-live:scheme', (event, guestId: unknown, scheme: unknown) => {
    const entry = typeof guestId === 'number' ? guests.get(guestId) : undefined
    if (!entry || entry.owner !== event.sender.id || entry.contents.isDestroyed() || !isLookScheme(scheme)) return
    setScheme(entry.contents, scheme)
  })
}
