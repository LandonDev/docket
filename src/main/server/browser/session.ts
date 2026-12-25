import { createHash } from 'node:crypto'
import { session, type DownloadItem, type Session, type WebContents, type WebPreferences } from 'electron'
import { classOfAddress, FENCE_WORDS, navigationRefusal, requestRefusal, routeOf, isLocalName, type FenceFacts, type LoopbackHost } from './fence'
import { startSocks, type SocksProxy } from './socks'

/**
 * A browser page's session and its fence (docs/agents/browser.md "The open web"). Every page runs in a session of its
 * own kind, never the app's default one (which holds Docket's own origin and its schemes):
 *
 * - **A jar per workspace** (`persist:browser-<workspace>`): that workspace's sign-ins, shared by its threads, kept on
 *   this computer, and never another workspace's. A thread outside every workspace uses `persist:browser-home`. A
 *   `fresh` page gets a session in memory for its thread alone, cleared when its last page closes.
 * - **The fence** (fence.ts) is asked twice: by the session's request hook, and by the proxy every connection of the
 *   session goes through (socks.ts), which resolves each name once and connects only where the rule said. Loopback's
 *   own bypass is taken away (`<-loopback>`), so a request for this computer goes to the proxy too.
 * - **No permission** is granted: camera, microphone, location, notifications, the clipboard, screen capture, MIDI,
 *   USB, serial, HID, Bluetooth, fullscreen, pointer lock. The clipboard may be written while he drives the page.
 * - **A page reaches nothing of the app**: sandboxed, isolated, no Node, no preload, no `<webview>`, no DevTools, no
 *   IPC (it has no bridge to call), no native dialog. Its popups are refused and offered to the engine as pages of the
 *   same thread; its frame goes only to web addresses the fence allows; its downloads go where the engine says or
 *   nowhere; its file choosers are taken at the browser's own gate and answered only by an upload step.
 * - **Its debugger is held** for the page's life by the engine alone; another debugger on it closes the page.
 */

export const JAR_PREFIX = 'persist:browser-'
/** Where a jar with no page sends its traffic: an address reserved for documents (RFC 5737), which no resolver can answer. */
export const DEAD_PROXY = 'socks5://192.0.2.1:9'
export const FRESH_PREFIX = 'browser-fresh-'
/** Blink features a page runs without: its own file pickers, and passkeys (Electron draws no passkey sheet). */
export const PAGE_OFF_FEATURES = 'FileSystemAccessLocal,WebAuth'

const slug = (key: string): string => key.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

/** The session a thread's pages use: its workspace's jar, or a fresh one of its own. Two keys never share a name. */
export function jarPartition(workspaceKey: string | undefined, fresh?: string, threadId?: string): string {
  if (fresh) return `${FRESH_PREFIX}${createHash('sha256').update(fresh).digest('hex').slice(0, 16)}`
  // a thread outside every workspace shares sign-ins with no other thread: a jar of its own, kept on disk
  if (!workspaceKey) return `${JAR_PREFIX}thread-${createHash('sha256').update(threadId ?? 'none').digest('hex').slice(0, 16)}`
  return `${JAR_PREFIX}${slug(workspaceKey)}-${createHash('sha256').update(workspaceKey).digest('hex').slice(0, 12)}`
}

/** A user agent with the app's own words out: sites refuse a browser that says it is embedded. */
export const plainAgent = (ua: string): string => ua.replace(/\s(?!Mozilla\/|AppleWebKit\/|Chrome\/|Safari\/)[A-Za-z][\w.-]*\/\S+/g, '')

/** A request to this computer's loopback, by its port; null for any other. */
function loopbackOf(url: string): { port: number } | null {
  try {
    const u = new URL(url)
    if (!/^(?:https?|wss?):$/.test(u.protocol)) return null
    const host = u.hostname.replace(/^\[|\]$/g, '')
    if (!isLocalName(host) && classOfAddress(host) !== 'loopback') return null
    return { port: Number(u.port || (u.protocol === 'https:' || u.protocol === 'wss:' ? 443 : 80)) }
  } catch {
    return null
  }
}

/**
 * Why a page's frame may not ask its thread's dev server for this, or null: only the page's own top-level load, or a
 * frame already on one of the thread's own servers, reaches it. A public page in the thread's tab cannot send requests
 * to it.
 */
export function loopbackRefusal(
  details: { url: string; resourceType?: string; frame?: { origin?: string } | null },
  server: (port: number) => LoopbackHost | null
): string | null {
  const loop = loopbackOf(details.url)
  if (!loop || details.resourceType === 'mainFrame') return null
  const origin = details.frame?.origin ?? ''
  const from = loopbackOf(origin)
  // a frame on one of the thread's own servers may reach another of them (a front end calling its back end)
  return from && server(from.port) && server(loop.port) ? null : FENCE_WORDS.local
}

/**
 * Why nothing on this computer may be asked for this address, or null (docs/agents/servers.md "12. Web apps through a
 * server"). A web app of a server is a stranger's page: it answers to its own name alone (`web-1-….localhost`), so its
 * cookies are no other server's and no dev server's, and what is on it asks for nothing here but what bears that name.
 * `from`: the page or frame that asks; null for an address he or the thread typed.
 */
export function siteRefusal(url: string, from: string | null, site: (port: number) => string | null): string | null {
  const to = loopbackOf(url)
  if (!to) return null
  const name = named(url)
  if (site(to.port) !== (isSite(name) ? name : null)) return FENCE_WORDS.local
  const at = from && loopbackOf(from) ? named(from) : null
  return at && isSite(at) && at !== name ? FENCE_WORDS.local : null
}
const named = (url: string): string => new URL(url).hostname.replace(/\.$/, '').toLowerCase()
/** A name under `.localhost`, which only a server's web app has here. */
const isSite = (host: string): boolean => host.endsWith('.localhost')

/** The one permission a page may have, and when: to write the clipboard while he drives it. */
export const permissionAllowed = (permission: string, ownerDrives: boolean): boolean => ownerDrives && permission === 'clipboard-sanitized-write'

/** The preferences every page's view is made with, whatever it loads. */
export function pagePreferences(ses: Session): WebPreferences {
  return {
    session: ses,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    disableBlinkFeatures: PAGE_OFF_FEATURES,
    // alert, confirm and prompt draw no native box (one would take the screen from him): the engine reports them
    disableDialogs: true,
    autoplayPolicy: 'document-user-activation-required',
    backgroundThrottling: true,
    devTools: false,
    spellcheck: false,
    plugins: false,
    navigateOnDragDrop: false
  }
}

/** Whose page a `webContents` is, for the fence's answers. */
export interface PageOwner {
  threadId: string
  pageId: string
  /** he holds the page now */
  ownerDrives(): boolean
}

export interface JarDeps {
  /** The loopback literal a dev server of this thread answers on at this port, or null (lookLive.ts `lookEndpointOf`). */
  server(threadId: string, port: number): LoopbackHost | null
  /** The name of the server's web app at a port of this computer, or null (lookLive.ts `lookWebAt`). */
  site(port: number): string | null
  /** Whether an address is one of Docket's own pages; false while the server has not said. */
  own(url: string): boolean
  /** A page's download: the engine names where it is saved, in this very call, or cancels it (no save box ever opens). */
  download(owner: PageOwner, item: DownloadItem, cancel: () => void): void
  /** One finished or failed request of a page, for `browser_logs`. */
  request(owner: PageOwner, line: { method: string; url: string; status: number; error?: string }): void
  /** A request the fence refused, for the thread's notes. */
  refused(owner: PageOwner | null, url: string, why: string): void
}

export interface PageHooks {
  /** The page asked for a new window: the engine opens it as a page of the same thread, or does not. */
  popup(url: string): void
  /** The page's frame tried to leave for an address the fence refuses. */
  refused(url: string, why: string): void
  /** The page opened a file chooser: answered only by an upload step. */
  chooser(backendNodeId: number, sessionId: string): void
}

/** How long a loopback request the hook let through lets the proxy connect for it. */
export const TICKET_MS = 30_000
/** How long a name that did not resolve is remembered, for the page's words. */
const MISSING_MS = 60_000

interface Jar {
  partition: string
  ses: Session
  proxy: SocksProxy | null
  /** the proxy's start in flight: two opens at once share it */
  starting: Promise<void> | null
  ready: Promise<void>
  /** loopback requests the hook let through: the proxy reaches this computer only for one of these, at its address */
  tickets: { port: number; address: string; at: number }[]
  /** the pages on it, by `webContents` id */
  pages: Map<number, PageOwner>
  /** each page's last load of its own frame: a redirect is the same request again */
  loads: Map<number, { id: number; url: string }>
}

export class Jars {
  private readonly jars = new Map<string, Jar>()
  private readonly prepared = new WeakSet<Session>()

  constructor(private readonly deps: JarDeps) {}

  /** What one asker may reach: a page by its own thread's servers; a request no page of ours made, nothing of this computer. */
  private facts(owner: PageOwner | undefined): FenceFacts {
    return { server: (port) => (owner ? this.deps.server(owner.threadId, port) : null), own: this.deps.own }
  }

  /**
   * What the proxy may reach for a jar. A connection carries no page, so this computer is reached only on a ticket the
   * hook gave a page's own loopback request moments before, at that request's address: never a server of another
   * thread in the jar, and never by a connection the hook did not see (WebRTC's TCP). A port two live tickets name at
   * two addresses is no one's.
   */
  private proxyFacts(jar: Jar): FenceFacts {
    return {
      server: (port) => {
        const now = Date.now()
        jar.tickets = jar.tickets.filter((t) => now - t.at < TICKET_MS)
        const at = new Set(jar.tickets.filter((t) => t.port === port).map((t) => t.address))
        return at.size === 1 ? ([...at][0] as LoopbackHost) : null
      },
      own: this.deps.own
    }
  }

  /** Names a page asked for that did not resolve, a minute each: the failed page says "No site at …". */
  private readonly missing = new Map<string, number>()
  unresolved(host: string): boolean {
    const at = this.missing.get(host.toLowerCase().replace(/\.$/, ''))
    return at !== undefined && Date.now() - at < MISSING_MS
  }

  /** A jar made ready: its proxy up and in force before any page loads on it. */
  async jar(partition: string): Promise<Jar> {
    let jar = this.jars.get(partition)
    if (!jar) {
      const ses = session.fromPartition(partition, partition.startsWith('persist:') ? undefined : { cache: false })
      jar = { partition, ses, proxy: null, starting: null, ready: Promise.resolve(), tickets: [], pages: new Map(), loads: new Map() }
      this.jars.set(partition, jar)
      this.prepare(jar)
    }
    const held = jar
    if (!held.proxy && !held.starting) {
      held.ready = held.starting = startSocks({
        route: (host, port, resolved) => routeOf(host, port, resolved, this.proxyFacts(held)),
        known: (host) => (isLocalName(host) ? [] : undefined),
        refused: (host, port) => this.deps.refused(null, `${host}:${port}`, FENCE_WORDS.network),
        missing: (host) => void this.missing.set(host.toLowerCase().replace(/\.$/, ''), Date.now())
      }).then(async (proxy) => {
        held.proxy = proxy
        await held.ses.setProxy({ proxyRules: `socks5://127.0.0.1:${proxy.port}`, proxyBypassRules: '<-loopback>' })
        await held.ses.forceReloadProxyConfig()
      })
      // a proxy that did not come up leaves the jar with none: the next ask tries again
      held.ready.catch(() => undefined).finally(() => (held.starting = null))
    }
    await held.ready
    return held
  }

  /** The session's own hooks, put on once: Electron hands the same session back for a partition. */
  private prepare(jar: Jar): void {
    const { ses } = jar
    if (this.prepared.has(ses)) return
    this.prepared.add(ses)
    const ownerOf = (id: number | undefined): PageOwner | undefined => (id === undefined ? undefined : jar.pages.get(id))
    ses.setUserAgent(plainAgent(ses.getUserAgent()))
    ses.setSpellCheckerEnabled(false)
    ses.setPermissionRequestHandler((wc, permission, done) => done(permissionAllowed(permission, ownerOf(wc?.id)?.ownerDrives() ?? false)))
    ses.setPermissionCheckHandler((wc, permission) => permissionAllowed(permission, ownerOf(wc?.id)?.ownerDrives() ?? false))
    ses.setDevicePermissionHandler(() => false)
    // a server's web app came through that server's own SSH connection, and no authority signs a `.localhost` name
    ses.setCertificateVerifyProc((asked, done) => done(isSite(asked.hostname) ? 0 : -3))
    // screen capture has no handler, so every ask is refused; a device picker that somehow opens picks nothing
    for (const picker of ['select-hid-device', 'select-serial-port', 'select-usb-device'] as const) {
      ses.on(picker as 'select-hid-device', (event, _details, pick) => {
        event.preventDefault()
        pick()
      })
    }
    ses.webRequest.onBeforeRequest((details, done) => {
      const owner = ownerOf(details.webContentsId)
      const main = details.resourceType === 'mainFrame' && details.webContentsId !== undefined
      const before = main ? jar.loads.get(details.webContentsId!) : undefined
      // a page's own load is judged as it is asked for (`stay`); here, where a redirect of it leads
      const from = main ? (before && before.id === details.id ? before.url : null) : (details.frame?.origin ?? null)
      if (main) jar.loads.set(details.webContentsId!, { id: details.id, url: details.url })
      const why = requestRefusal(details.url, this.facts(owner)) ?? loopbackRefusal(details, owner ? (port) => this.deps.server(owner.threadId, port) : () => null) ?? siteRefusal(details.url, from, this.deps.site)
      if (why) this.deps.refused(owner ?? null, details.url, why)
      // a loopback request let through is the proxy's ticket to connect for it, at that thread's own address
      else if (owner) {
        const loop = loopbackOf(details.url)
        const address = loop ? this.deps.server(owner.threadId, loop.port) : null
        if (loop && address) jar.tickets.push({ port: loop.port, address, at: Date.now() })  // as the grant names it: `127.0.0.1` or `[::1]`
        if (jar.tickets.length > 256) jar.tickets.splice(0, jar.tickets.length - 256)
      }
      done({ cancel: why !== null })
    })
    ses.webRequest.onCompleted((details) => {
      const owner = ownerOf(details.webContentsId)
      if (owner) this.deps.request(owner, { method: details.method, url: details.url, status: details.statusCode })
    })
    ses.webRequest.onErrorOccurred((details) => {
      const owner = ownerOf(details.webContentsId)
      if (owner) this.deps.request(owner, { method: details.method, url: details.url, status: 0, error: details.error })
    })
    ses.on('will-download', (event, item, wc) => {
      const owner = ownerOf(wc?.id)
      if (!owner) return void event.preventDefault()
      this.deps.download(owner, item, () => event.preventDefault())
    })
  }

  /**
   * A page's contents put behind the fence and its debugger held. False when the debugger cannot be held: the caller
   * closes the page. The page is the jar's until its contents are destroyed.
   */
  adopt(partition: string, wc: WebContents, owner: PageOwner, hooks: PageHooks): boolean {
    const jar = this.jars.get(partition)
    if (!jar || !jar.proxy || wc.session !== jar.ses) return false
    jar.pages.set(wc.id, owner)
    wc.once('destroyed', () => this.release(jar, wc.id))
    const facts = this.facts(owner)
    // WebRTC takes no route the proxy does not see: no UDP but through a proxy, and its TCP goes the proxy's way.
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler(({ url }) => {
      const why = siteRefusal(url, wc.getURL(), this.deps.site)
      if (why) hooks.refused(url, why)
      else hooks.popup(url)
      return { action: 'deny' }
    })
    const stay = (event: { preventDefault(): void }, to: string): void => {
      const why = navigationRefusal(to, facts) ?? siteRefusal(to, wc.getURL(), this.deps.site)
      if (!why) return
      event.preventDefault()
      hooks.refused(to, why)
    }
    wc.on('will-navigate', stay)
    wc.on('will-redirect', stay)
    wc.on('will-frame-navigate', (event) => {
      if (requestRefusal(event.url, facts)) event.preventDefault()
    })
    wc.on('will-attach-webview', (event) => event.preventDefault())
    // a page cannot hold its frame with a leave-site question: it leaves
    wc.on('will-prevent-unload', (event) => event.preventDefault())
    wc.on('select-bluetooth-device', (event, _devices, pick) => {
      event.preventDefault()
      pick('')
    })
    // a site that asks for a client certificate gets none (Electron's own answer is the first in his store)
    wc.on('select-client-certificate', (event, _url, _list, pick) => {
      event.preventDefault()
      // called with no certificate: the request goes on without one (Electron's typing asks for one)
      ;(pick as (certificate?: Electron.Certificate) => void)()
    })
    if (!holdPage(wc, hooks)) {
      this.release(jar, wc.id)
      return false
    }
    return true
  }

  private release(jar: Jar, id: number): void {
    jar.loads.delete(id)
    if (!jar.pages.delete(id) || jar.pages.size) return
    // The last page went: the proxy closes, so a worker that outlives its page reaches nothing; a fresh session's
    // storage goes with it.
    jar.proxy?.close()
    jar.proxy = null
    // and the session points at a proxy no resolver finds, so a worker that outlives its pages reaches nothing, not
    // whatever takes the old port next
    void jar.ses.setProxy({ proxyRules: DEAD_PROXY, proxyBypassRules: '<-loopback>' }).then(() => jar.ses.forceReloadProxyConfig()).catch(() => undefined)
    if (!jar.partition.startsWith('persist:')) void jar.ses.clearStorageData().catch(() => undefined)
  }

  /** Open connections looked at again: one to a dev server that is no longer its thread's is closed. */
  refresh(): void {
    for (const jar of this.jars.values()) jar.proxy?.refresh()
  }

  /** The jar a page is on, for a popup of it. */
  partitionOf(wc: WebContents): string | null {
    for (const jar of this.jars.values()) if (jar.pages.has(wc.id)) return jar.partition
    return null
  }

  /** How many pages each jar holds (the test's reading). */
  sizes(): Record<string, number> {
    return Object.fromEntries([...this.jars].map(([p, jar]) => [p, jar.pages.size]))
  }
}

/**
 * The page's debugger, held for as long as it lives: every file chooser of the page is taken before it opens, at the
 * browser's own gate, and offered to the engine (an upload step answers it; nothing else does). False when it cannot
 * be held. One taken from it later (another debugger on the page) closes the page.
 */
function holdPage(wc: WebContents, hooks: PageHooks): boolean {
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3')
  } catch {
    return false
  }
  const close = (): void => {
    if (!wc.isDestroyed()) wc.close()
  }
  wc.debugger.once('detach', close)
  wc.debugger.on('message', (_event, method, params: { backendNodeId?: number }, sessionId?: string) => {
    if (method === 'Page.fileChooserOpened' && typeof params.backendNodeId === 'number') hooks.chooser(params.backendNodeId, sessionId ?? '')
  })
  void wc.debugger
    .sendCommand('Page.enable')
    .then(() => wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }))
    .catch(close)
  return true
}
