import { createHash } from 'node:crypto'
import { carriesBytes } from '../wire'
import { WebSocket } from 'ws'
import type { PeerState } from '@shared/accounts'
import { opensPeerLink } from '@shared/capabilities'
import type { ServerFrame, ServerPush } from '@shared/contract'
import type { SavedEnvironment } from '@shared/contract-remote'
import type { WorkspaceMeta } from '@shared/domain'
import type { BuildFacts } from '@shared/deployDrift'
import { wakePeer, type PeerWoke } from './peerWake'
import { PeerAnswerLost, PeerCallDropped, PeerRefusal, type LinkRequestOptions } from './peerCalls'
import { ENVIRONMENTS_PREFIX, HostError, environmentKey, listEnvironments, mintTicket, rememberName, rememberPlatform, type HostContext } from './environments'

/**
 * The main process's own sockets to the hosts it shares accounts with
 * (thread V). The renderer's links (lib/connection) carry the UI; these
 * carry credentials, which never cross a renderer. One link per saved
 * environment whose key holds admin, kept up with a capped backoff and
 * authenticated by a 30 s ticket minted from the saved key, the same way
 * the renderer connects. A request is one frame with an id and its answer
 * comes back by id; a push from the host (an `account` rotation) goes to
 * `onPush`. The hello frame is checked against the saved environment id.
 */
export type WorkspaceSnapshot = () => Promise<WorkspaceMeta[]>

export interface PeerEvents {
  onOpen?: (id: string, workspaces: WorkspaceSnapshot) => void
  /** `code` is the socket's close code (FAREWELL_CLOSE tells a given computer it was removed). */
  onClose?: (id: string, code: number) => void
  onPush?: (id: string, push: ServerPush) => void
  /** The host's hello, once the link is up: the box's says each host's kind (devices/managedFence.ts `ManagedHere`). */
  onHello?: (id: string, hello: Extract<ServerPush, { push: 'hello' }>) => void
  /** The host refused the saved key at /api/ticket (401 or 403): a given computer removed while it was away. */
  onRefused?: (id: string) => void
}

export const PEER_BACKOFF_MS = [2_000, 5_000, 15_000, 60_000, 300_000]
// After an established link drops, probe twice before returning to the usual backoff.
const PEER_RECOVERY_MS = [250, 1_000]
export const PEER_REQUEST_TIMEOUT_MS = 30_000
/**
 * A live link is pinged this often, so `heardAt` stays fresh on a quiet one: a link whose Wi-Fi or sleep took its
 * socket still says `connected` until TCP gives up, and a caller that must not wait on it (a window's ticket) asks
 * `heardWithinMs` instead.
 */
export const PEER_PING_MS = 15_000
/** Missed pings in a row before a silent half-open peer socket is terminated so it reconnects (45–60 s). */
export const PEER_MISSED_PONGS = 3
const HELLO_TIMEOUT_MS = 10_000
/** The listener's close code for a revoked key: no retry until the environment is saved again. */
const KEY_REVOKED = 4001

type Pending = { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }

/** A digest of the environment's saved key, never the key: a re-pair that kept the routes still reads as a change. */
function keyFingerprint(store: HostContext['store'], id: string): string | null {
  const key = environmentKey(store, id)
  return key ? createHash('sha256').update(key).digest('hex').slice(0, 16) : null
}

/**
 * The connect line names the WebSocket extensions the host agreed to: a route
 * that drops permessage-deflate (a proxy, a tunnel) sends a picture's base64
 * at its full size, a third over its bytes (docs/computer-protocol.md "What the bridge costs").
 */
export function connectedLine(name: string, kind: string, extensions: string): string {
  return `${name}: connected over ${kind}, extensions ${extensions.trim() || 'none'}`
}

export class PeerLink {
  private ws: WebSocket | null = null
  private readonly pending = new Map<string, Pending>()
  private seq = 0
  private workspaceRevision = 0
  private timer: NodeJS.Timeout | null = null
  private closed = false
  private recovering = false
  private connecting: Promise<void> | null = null
  attempts = 0
  connected = false
  /** When the link last left open (or first failed to open); null while it is open or before any try. */
  downSince: number | null = null
  /** The host refused this computer's key (its ticket, or a revoke on the open socket); cleared when a link opens. */
  refused = false
  lastError: string | null = null
  lastSyncAt: number | null = null
  /** What the host said it runs in its last hello (release number, version, commit, platform). */
  build: BuildFacts | null = null
  /** Features named by the last hello; null until this link has heard one. */
  features: readonly string[] | null = null
  /** When this link last heard its host (a frame, ping or pong); 0 while none is up. */
  heardAt = 0
  private missedPongs = 0
  private ping: NodeJS.Timeout | null = null
  /** Frames, pings and pongs heard, on any socket. */
  private frames = 0
  /** A socket still waiting for its hello. */
  private opening: WebSocket | null = null
  private wakes = 0
  /** The route the open socket was made on; null while there is none. Code-only updates cross only a secure one (shared/codeUpdate.ts routeIsSecure). */
  route: { url: string; kind: string } | null = null

  /** Of the key the link was made with (keyFingerprint); a new key means a new link. */
  readonly credential: string | null

  constructor(
    readonly env: SavedEnvironment,
    private readonly ctx: HostContext,
    private readonly events: PeerEvents,
    private readonly log: (line: string) => void = () => {}
  ) {
    this.credential = keyFingerprint(ctx.store, env.id)
  }

  get id(): string {
    return this.env.id
  }

  /** Try every route once, best first; schedule a retry when none opened. */
  connect(): Promise<void> {
    if (this.closed || this.ws) return Promise.resolve()
    if (this.connecting) return this.connecting
    const run = this.connectRoutes().finally(() => { this.connecting = null })
    this.connecting = run
    return run
  }

  private async connectRoutes(): Promise<void> {
    for (const route of this.env.routes) {
      try {
        const { ticket } = await mintTicket(this.ctx, this.env.id, route.url)
        if (this.closed || this.ws) return
        const extensions = await this.open(`${route.url}?ticket=${encodeURIComponent(ticket)}`)
        this.attempts = 0
        this.recovering = false
        this.lastError = null
        this.downSince = null
        this.refused = false
        this.route = { url: route.url, kind: route.kind }
        this.log(connectedLine(this.env.name, route.kind, extensions))
        this.events.onOpen?.(this.env.id, this.workspaceSnapshot())
        return
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err)
        if (err instanceof HostError && err.reason === 'unauthorized') {
          this.refused = true
          this.events.onRefused?.(this.env.id)
        }
      }
    }
    this.downSince ??= Date.now()
    this.scheduleRetry()
  }

  /** Opens the socket and waits for the host's hello; answers the extensions the host agreed to. */
  private open(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      this.opening = ws
      let settled = false
      const hello = setTimeout(() => {
        if (settled) return
        settled = true
        ws.terminate()
        reject(new Error('no hello frame'))
      }, HELLO_TIMEOUT_MS)
      ws.on('message', (data) => {
        if (this.ws === ws) {
          this.heardAt = Date.now()
          this.missedPongs = 0
          this.frames++
        }
        let frame: ServerFrame
        try {
          frame = JSON.parse(String(data)) as ServerFrame
        } catch {
          return
        }
        if ('push' in frame) {
          if (frame.push === 'hello') {
            if (settled) return
            if (this.closed) {
              settled = true
              clearTimeout(hello)
              ws.close()
              reject(new Error('link closed'))
              return
            }
            settled = true
            clearTimeout(hello)
            if (frame.environmentId !== this.env.id) {
              ws.close(4000, 'wrong host')
              reject(new Error(`${this.env.name} answered as ${frame.environmentId}`))
              return
            }
            this.ws = ws
            this.opening = null
            this.connected = true
            this.heard(ws)
            this.features = frame.features ?? []
            if (frame.build) {
              this.build = frame.build
              rememberPlatform(this.ctx.store, this.env.id, frame.build.platform)
            }
            rememberName(this.ctx.store, this.env.id, frame.name)
            this.events.onHello?.(this.env.id, frame)
            resolve(ws.extensions)
            return
          }
          if (settled && this.ws === ws) {
            if (frame.push === 'workspaces') this.workspaceRevision++
            if (frame.push === 'host-name') rememberName(this.ctx.store, this.env.id, frame.name)
            this.events.onPush?.(this.env.id, frame)
          }
          return
        }
        const p = this.pending.get(frame.id)
        if (!p) return
        this.pending.delete(frame.id)
        clearTimeout(p.timer)
        if (frame.ok) p.resolve(frame.result)
        else p.reject(new PeerRefusal(frame.error))
      })
      ws.on('error', (err) => {
        if (settled) {
          this.lastError = err.message
          return
        }
        settled = true
        clearTimeout(hello)
        reject(err)
      })
      ws.on('close', (code, reason) => {
        if (!settled) {
          settled = true
          clearTimeout(hello)
          reject(new Error(`closed before hello (${code} ${reason.toString()})`))
          return
        }
        if (this.ws !== ws) return
        this.ws = null
        this.connected = false
        this.downSince = Date.now()
        this.route = null
        this.stopPing()
        // Each request still out was sent: an answer lost, not a refusal (Sol R17-S1).
        this.failPending(new PeerCallDropped(this.env.id, `${this.env.name} went offline: it closed the socket with the call out`))
        this.log(`${this.env.name}: closed (${code})`)
        this.events.onClose?.(this.env.id, code)
        if (code === KEY_REVOKED) {
          this.lastError = 'key revoked'
          this.refused = true
        } else {
          this.recovering = true
          this.scheduleRetry()
        }
      })
    })
  }

  /** One lazy workspace read for the jobs from this hello, invalidated by a catalog push. */
  private workspaceSnapshot(): WorkspaceSnapshot {
    const ws = this.ws
    let revision = -1
    let snapshot: Promise<WorkspaceMeta[]>
    const read = (): Promise<WorkspaceMeta[]> => {
      if (!ws || this.ws !== ws) return Promise.reject(new Error(`${this.env.name} closed the socket`))
      if (revision !== this.workspaceRevision) {
        const requested = revision = this.workspaceRevision
        snapshot = this.request<WorkspaceMeta[]>('workspace.list').then((rows) =>
          this.ws === ws && requested === this.workspaceRevision ? rows : read()
        )
      }
      return snapshot
    }
    return read
  }

  /** The link opened on `ws`: it counts as heard now, and on every ping/pong; past PEER_MISSED_PONGS silent ticks it terminates so a half-open socket reconnects. */
  private heard(ws: WebSocket): void {
    this.stopPing()
    this.heardAt = Date.now()
    this.missedPongs = 0
    const mark = (): void => {
      if (this.ws === ws) {
        this.heardAt = Date.now()
        this.missedPongs = 0
        this.frames++
      }
    }
    ws.on('pong', mark)
    ws.on('ping', mark)
    this.ping = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
      if (this.missedPongs >= PEER_MISSED_PONGS) {
        this.log(`${this.env.name}: no pong after ${this.missedPongs} pings, terminating silent peer link`)
        ws.terminate()
        return
      }
      this.missedPongs++
      try {
        ws.ping()
      } catch {
        ws.terminate()
      }
    }, PEER_PING_MS)
    this.ping.unref()
  }

  private stopPing(): void {
    if (this.ping) clearInterval(this.ping)
    this.ping = null
    this.heardAt = 0
    this.missedPongs = 0
  }

  private failPending(err: Error): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(err)
      this.pending.delete(id)
    }
  }

  /** The socket's unsent bytes (a forwarded port pauses its reads while they pile up). */
  buffered(): number {
    return this.ws?.bufferedAmount ?? 0
  }

  /** One request; `timeoutMs` raises the 30 s default for a call that carries a lot (a harness.file chunk). */
  request<T = unknown>(method: string, params?: unknown, opts: LinkRequestOptions & { heardWithinMs?: number } = {}): Promise<T> {
    const ws = this.ws
    if (!ws || !this.connected) return Promise.reject(new Error(`${this.env.name} is not connected`))
    // A caller with another way to its answer is not made to wait on a link that may be dead (PEER_PING_MS).
    if (opts.heardWithinMs !== undefined && Date.now() - this.heardAt > opts.heardWithinMs)
      return Promise.reject(new Error(`unavailable: ${this.env.name} has been quiet ${Math.round((Date.now() - this.heardAt) / 1000)} s`))
    const id = `p${++this.seq}`
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        // Sent, and no answer in time: the outcome there is unknown (Sol R17-S1).
        reject(new PeerAnswerLost(`${method} on ${this.env.name} timed out`))
      }, opts.timeoutMs ?? PEER_REQUEST_TIMEOUT_MS)
      timer.unref()
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
      // A reply carrying a file's bytes (a piece of a far read) goes with no deflate (wire.ts carriesBytes).
      // The peer reply's chunk check already encoded its result.
      const encoded = opts.encodedResult
      const text = encoded === undefined
        ? JSON.stringify({ id, method, params })
        : JSON.stringify({ id, method, params: { ...(params as Record<string, unknown>), result: undefined } }).slice(0, -2) +
          `,"result":${encoded}}}`
      if (carriesBytes(params, text)) ws.send(text, { compress: false })
      else ws.send(text)
    })
  }

  private scheduleRetry(): void {
    if (this.closed || this.timer) return
    const recovery = this.recovering ? PEER_RECOVERY_MS[this.attempts] : undefined
    const failures = this.recovering ? this.attempts - PEER_RECOVERY_MS.length : this.attempts
    const delay = recovery ?? PEER_BACKOFF_MS[Math.min(failures, PEER_BACKOFF_MS.length - 1)]
    const jitter = this.recovering && failures <= 0 ? 250 : 1_000
    this.attempts++
    this.timer = setTimeout(
      () => {
        this.timer = null
        void this.connect()
      },
      delay + Math.random() * jitter
    )
    this.timer.unref()
  }

  /** Connect now (an explicit retry, or the host is back); nothing changes while a socket is up. */
  retry(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.attempts = 0
    this.recovering = false
    void this.connect()
  }

  /** This machine woke: the link is pinged now, and one whose socket went in the sleep dials again (peerWake.ts). */
  wake(step = 0): Promise<PeerWoke> {
    const wake = ++this.wakes
    return wakePeer({
      current: () => !this.closed && this.wakes === wake,
      socket: () => this.ws,
      heard: () => this.frames,
      ping: () => {
        try {
          this.ws?.ping()
        } catch {
          // a socket on its way out: its close dials
        }
      },
      reach: async () => void (await mintTicket(this.ctx, this.env.id, this.route?.url ?? this.env.routes[0]!.url)),
      refused: (err) => err instanceof HostError && err.reason === 'unauthorized',
      drop: () => {
        this.log(`${this.env.name}: silent after a wake while the host answers, dialling again`)
        this.ws?.terminate()
      },
      dial: () => {
        // A dial from before the sleep hangs on a path that may be gone; its end dials again at the short waits.
        this.attempts = 0
        this.recovering = true
        if (this.connecting) this.opening?.terminate()
        else if (this.timer) this.retry()
      }
    }, step)
  }

  state(): PeerState {
    return { name: this.env.name, connected: this.connected, lastSyncAt: this.lastSyncAt, error: this.lastError, build: this.build }
  }

  close(): void {
    this.closed = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const ws = this.ws
    this.ws = null
    this.connected = false
    this.route = null
    this.stopPing()
    ws?.close(1000, 'bye')
    // Each request still out was sent: closing the link here (a route or key change replaces it) loses its answer, as
    // the peer's own close does; a caller keeps its receipt (R1-S7).
    this.failPending(new PeerCallDropped(this.env.id, `${this.env.name} went offline: the link was closed with the call out`))
  }
}

/** The settings a probe reads: the saved row with `key` in its place, and nothing it writes to that row kept. */
export function probeStore(store: HostContext['store'], envId: string, key: string): HostContext['store'] {
  const rowName = `${ENVIRONMENTS_PREFIX}${envId}`
  const raw = store.getSetting(rowName)
  if (!raw) throw new Error(`${envId} is not saved here`)
  const { sealed: _sealed, ...row } = JSON.parse(raw) as Record<string, unknown>
  const swapped = JSON.stringify({ ...row, key })
  return {
    getSetting: (k) => (k === rowName ? swapped : store.getSetting(k)),
    // A hello's name or platform is the saved row's to keep, never this errand's: the real row would take its key.
    setSetting: (k, v) => {
      if (k !== rowName) store.setSetting(k, v)
    },
    settingsWithPrefix: (prefix) => store.settingsWithPrefix(prefix)
  }
}

/**
 * A socket to a saved host under another key than its row holds, for one errand (a swap's proof, devices/rekeyHere.ts):
 * a link of its own that Peers never keeps, with the row's key replaced in what it reads and nothing it writes kept.
 * The caller closes it. A key the host refuses throws HostError('unauthorized').
 */
export async function openKeyProbe(ctx: HostContext, envId: string, key: string): Promise<{ request: <T>(method: string, params?: unknown) => Promise<T>; close: () => void }> {
  const env = listEnvironments(ctx.store).find((e) => e.id === envId)
  if (!env) throw new Error(`${envId} is not saved here`)
  const link = new PeerLink(env, { ...ctx, store: probeStore(ctx.store, envId, key) }, {})
  await link.connect()
  if (!link.connected) {
    const refused = link.refused
    const why = link.lastError ?? 'no socket opened'
    link.close()
    throw refused ? new HostError('unauthorized', why) : new Error(why)
  }
  return { request: (method, params) => link.request(method, params), close: () => link.close() }
}

/** Why a link ended: its socket's close code, or what was done here. */
export type LinkGone = number | 'replaced' | 'removed'

export class Peers {
  private readonly links = new Map<string, PeerLink>()
  /** Who hears a saved host's link come up, beside `events.onOpen` (`onLinkUp`). */
  private readonly upListeners = new Set<(id: string) => void>()
  /** Who hears a saved host's link end, whatever ended it (`onLinkGone`). */
  private readonly goneListeners = new Set<(id: string, why: LinkGone) => void>()
  /** Who hears a host leave the saved list (`onRemoved`): its link is closed with no `onClose`. */
  private readonly removedListeners = new Set<(id: string) => void>()
  private readonly events: PeerEvents

  constructor(
    private readonly ctx: HostContext,
    events: PeerEvents,
    private readonly log: (line: string) => void = (line) => console.log(`[peers] ${line}`)
  ) {
    this.events = {
      ...events,
      onOpen: (id, workspaces) => {
        events.onOpen?.(id, workspaces)
        for (const fn of [...this.upListeners]) {
          try {
            fn(id)
          } catch (err) {
            this.log(`a link-up listener failed: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
      },
      onClose: (id, code) => {
        events.onClose?.(id, code)
        this.gone(id, code)
      }
    }
  }

  /** Hears each saved host's link come up (this host dialed it): a deploy of the box, its restart, a network back. */
  onLinkUp(fn: (id: string) => void): () => void {
    this.upListeners.add(fn)
    return () => void this.upListeners.delete(fn)
  }

  /** Hears each link end: closed by the far end or lost, and also replaced for a new key, address or right, or removed here, which `events.onClose` never says. */
  onLinkGone(fn: (id: string, why: LinkGone) => void): () => void {
    this.goneListeners.add(fn)
    return () => void this.goneListeners.delete(fn)
  }
  private gone(id: string, why: LinkGone): void {
    for (const fn of [...this.goneListeners]) fn(id, why)
  }

  /** Hears a host leave the saved list: its link is gone for good, which `events.onClose` never says. */
  onRemoved(fn: (id: string) => void): () => void {
    this.removedListeners.add(fn)
    return () => void this.removedListeners.delete(fn)
  }

  /**
   * Match the saved environments: a link per admin host, closed when the host
   * is removed, and rebuilt when its routes or its key change. A re-pair
   * after a revoked key keeps the routes, so the key counts too: the old
   * link stopped retrying on the 4001 close and would stay down for good.
   */
  refresh(): void {
    const wanted = new Map(
      listEnvironments(this.ctx.store)
        .filter((e) => opensPeerLink(e.caps))
        .map((e) => [e.id, e] as const)
    )
    for (const [id, link] of this.links) {
      if (wanted.has(id)) continue
      link.close()
      this.links.delete(id)
      this.gone(id, 'removed')
      for (const fn of [...this.removedListeners]) fn(id)
    }
    for (const [id, env] of wanted) {
      const live = this.links.get(id)
      // The caps too: a row that took a swapped key's caps (devices/rekeyHere.ts) opens a link that reads them.
      const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
      if (live && same(live.env.routes, env.routes) && same(live.env.caps, env.caps) && live.credential === keyFingerprint(this.ctx.store, id)) continue
      if (live) this.log(`${env.name}: ${live.credential === keyFingerprint(this.ctx.store, id) ? (same(live.env.routes, env.routes) ? 'caps' : 'routes') : 'key'} changed, reconnecting`)
      live?.close()
      if (live) this.gone(id, 'replaced')
      const link = new PeerLink(env, this.ctx, this.events, this.log)
      this.links.set(id, link)
      void link.connect()
    }
  }

  get(id: string): PeerLink | undefined {
    return this.links.get(id)
  }

  all(): PeerLink[] {
    return [...this.links.values()]
  }

  /** This machine woke: every link is asked at once; one stall line says how each came through. */
  async wake(): Promise<PeerWoke[]> {
    return Promise.all(this.all().filter((link) => !link.refused).map((link, step) => link.wake(step)))
  }

  states(): Record<string, PeerState> {
    return Object.fromEntries(this.all().map((l) => [l.id, l.state()]))
  }

  close(): void {
    for (const link of this.links.values()) link.close()
    this.links.clear()
  }
}
