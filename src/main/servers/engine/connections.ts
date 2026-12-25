import type { BaseAgent, Client } from 'ssh2'
import type { Server, ServerHostKey, ServerLive } from '@shared/contract-servers'
import { hopsOf, ringed } from '@shared/servers/rules'
import { asServersError, ServersError, type ServersErrorCode } from '@shared/servers/words'
import { loginSteps } from '../keys/signIn'
import { fingerprintOf } from '../keys/material'
import type { ServerConnection, ServiceCtx } from '../parts'
import { Connection, type FarFacts } from './connection'
import { readFacts } from './facts'
import { signIn, type OfferedKey } from './ssh'

/**
 * Every server's connection (docs/agents/servers.md "The engine"): opened by its first use, shared by all that use it,
 * closed when nothing has for `IDLE_MS`, at most `OPEN_MOST` at once. A server that keeps failing is asked less and less
 * often, so nothing here gets a login locked out. A connection through another server is a channel on that one's.
 */

export const IDLE_MS = 10 * 60_000
export const OPEN_MOST = 100
/** The first tries come as they are asked for; after them a failing server rests, longer each time. */
export const FREE_TRIES = 3
const REST_MS = 5_000
const REST_MOST = 60_000
const FACTS_KEEP_MS = 24 * 60 * 60_000
const HOPS_MOST = 8

/** A login refused again and again is what gets an address locked out, so that one rests in minutes. */
export const restAfter = (fails: number, code?: ServersErrorCode): number => (fails < FREE_TRIES ? 0 : Math.min(REST_MOST, REST_MS * 2 ** (fails - FREE_TRIES)) * (code === 'wrong-login' ? 10 : 1))
/** Waits between tries of something that wants its server back (`reconnect`): soon, then up to a minute, spread out. */
export const retryAfter = (tries: number, spread = Math.random()): number => Math.round(Math.min(60_000, 1000 * 2 ** tries) * (0.75 + spread / 2))

/** No try will mend these: they wait for him. */
const FOR_HIM: ReadonlySet<ServersErrorCode> = new Set(['wrong-login', 'no-login', 'key-locked', 'key-elsewhere', 'host-key-changed', 'needs-openssh', 'not-found', 'not-built'])

/** Known here before the server is asked anything: no reason to leave it alone. */
const UNASKED: ReadonlySet<ServersErrorCode> = new Set(['no-login', 'key-locked', 'key-elsewhere', 'needs-openssh', 'not-found'])

export interface ConnectionsNeeds {
  svc: ServiceCtx
  /** rows another computer's list sent: a server it reaches from here is this one's to connect */
  mirrored(): boolean
  idleMs?: number
  openMost?: number
  keepaliveMs?: number
}

interface Seat {
  conn: Connection | null
  making: Promise<Connection> | null
  stop: AbortController | null
  fails: number
  failedAt: number
  error: ServersError | null
}

export class Connections {
  private readonly seats = new Map<string, Seat>()
  private readonly identities = new Map<string, Map<string, Buffer>>()
  private readonly sweep: NodeJS.Timeout

  constructor(private readonly needs: ConnectionsNeeds) {
    this.sweep = setInterval(() => this.closeIdle(), Math.min(30_000, (needs.idleMs ?? IDLE_MS) / 2))
    this.sweep.unref()
  }

  /** How many are open now. */
  get open(): number {
    return [...this.seats.values()].filter((s) => s.conn).length
  }

  async connect(serverId: string, signal?: AbortSignal): Promise<ServerConnection> {
    return this.whole(serverId, signal)
  }

  /** The connection with what only the engine asks of it. */
  async whole(serverId: string, signal?: AbortSignal): Promise<Connection> {
    signal?.throwIfAborted()
    const seat = this.seat(serverId)
    if (seat.conn && !seat.conn.ended) return seat.conn
    if (!seat.making) {
      const left = seat.failedAt + restAfter(seat.fails, seat.error?.code) - Date.now()
      // the same answer as last time, and the server is left alone
      if (seat.error && left > 0) throw seat.error
      seat.stop = new AbortController()
      seat.making = this.make(serverId, seat, seat.stop.signal).finally(() => {
        seat.making = null
        seat.stop = null
      })
      seat.making.catch(() => {})
    }
    if (!signal) return seat.making
    // one caller that gave up leaves the others their connection
    return new Promise((resolve, reject) => {
      const stop = (): void => reject(signal.reason)
      signal.addEventListener('abort', stop, { once: true })
      seat.making!.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
    })
  }

  /** Tries until the server answers, for what must come back by itself. Rejects when only he can mend it. */
  async reconnect(serverId: string, signal: AbortSignal): Promise<ServerConnection> {
    for (let tries = 0; ; tries++) {
      try {
        return await this.whole(serverId, signal)
      } catch (err) {
        signal.throwIfAborted()
        if (FOR_HIM.has(asServersError(err).code)) throw err
      }
      await new Promise<void>((resolve, reject) => {
        const go = setTimeout(() => (signal.removeEventListener('abort', stop), resolve()), retryAfter(tries))
        const stop = (): void => (clearTimeout(go), reject(signal.reason))
        signal.addEventListener('abort', stop, { once: true })
      })
    }
  }

  /**
   * The host keys a server is known by, by fingerprint, as public bytes: the kept one, and the others it proved over a
   * connection that showed that one. Empty until this service has signed in to it.
   */
  hostKeys(serverId: string): ReadonlyMap<string, Buffer> {
    const kept = this.needs.svc.state().hostKeys.find((k) => k.serverId === serverId)
    const known = this.identities.get(serverId)
    return kept && !kept.changed && known?.has(kept.trusted.fingerprint) ? known : new Map()
  }

  /** What the server is, read at its first use and once a day after. */
  facts(conn: Connection): Promise<FarFacts> {
    const { svc } = this.needs
    return (conn.about ??= readFacts(conn, () => svc.now()).then((far) => {
      const servers = svc.state().servers
      if (servers.some((s) => s.id === conn.serverId)) svc.change({ servers: servers.map((s) => (s.id === conn.serverId ? { ...s, facts: far.facts } : s)) })
      return far
    })).catch((err) => {
      conn.about = null
      throw err
    })
  }

  /** Ends one, and forgets how often it failed: it was changed, accepted, or somebody asked. */
  close(serverId: string, state: 'idle' | 'gone' = 'idle'): void {
    const seat = this.seats.get(serverId)
    this.seats.delete(serverId)
    seat?.stop?.abort(new ServersError('ended'))
    seat?.conn?.end(null)
    if (state === 'gone') this.identities.delete(serverId)
    if (state === 'gone') this.needs.svc.change({ live: this.needs.svc.state().live.filter((l) => l.serverId !== serverId) })
    else this.live(serverId, { state: 'idle' })
  }
  /** The next use may try at once: of one server, or of all when a key or a password changed. */
  forgive(serverId?: string): void {
    for (const [id, seat] of this.seats) if (!serverId || id === serverId) Object.assign(seat, { fails: 0, error: null })
  }

  closeAll(): void {
    clearInterval(this.sweep)
    for (const id of [...this.seats.keys()]) {
      const seat = this.seats.get(id)!
      seat.stop?.abort(new ServersError('ended'))
      seat.conn?.end(null)
    }
    this.seats.clear()
  }

  // ── inside ──────────────────────────────────────────────────────────────

  private seat(serverId: string): Seat {
    let seat = this.seats.get(serverId)
    if (!seat) this.seats.set(serverId, (seat = { conn: null, making: null, stop: null, fails: 0, failedAt: 0, error: null }))
    return seat
  }

  private server(id: string): Server {
    const server = this.needs.svc.state().servers.find((s) => s.id === id)
    if (!server) throw new ServersError('not-found', { what: 'such server' })
    return server
  }

  private async make(serverId: string, seat: Seat, stop: AbortSignal): Promise<Connection> {
    const { svc } = this.needs
    let server: Server
    try {
      server = this.server(serverId)
    } catch (err) {
      this.seats.delete(serverId)
      throw err
    }
    this.room(serverId)
    this.live(serverId, { state: 'connecting' })
    try {
      const client = await this.signIn(server, stop)
      if (stop.aborted) {
        client.destroy()
        throw stop.reason
      }
      const conn = new Connection(client, {
        serverId,
        on: server.name,
        again: (lent) => this.signIn(this.server(serverId), undefined, lent),
        onLatency: (ms) => this.latency(serverId, ms),
        keepaliveMs: this.needs.keepaliveMs
      })
      Object.assign(seat, { conn, fails: 0, error: null })
      conn.onClose((why) => {
        if (seat.conn === conn) seat.conn = null
        if (!why) return
        this.live(serverId, { state: 'failed', error: why })
        svc.note({ by: { who: 'service' }, act: 'drop', serverId, what: server.name, outcome: 'failed' })
      })
      this.live(serverId, { state: 'ready' })
      svc.note({ by: { who: 'service' }, act: 'connect', serverId, what: `${server.user}@${server.host}:${server.port}`, outcome: 'ok' })
      if (!server.facts || svc.now() - server.facts.readAt > FACTS_KEEP_MS) void this.facts(conn).catch(() => {})
      return conn
    } catch (err) {
      const error = asServersError(err)
      if (stop.aborted) throw error
      if (!UNASKED.has(error.code)) Object.assign(seat, { fails: seat.fails + 1, failedAt: Date.now(), error })
      this.live(serverId, { state: 'failed', error })
      svc.note({ by: { who: 'service' }, act: error.code === 'host-key-changed' ? 'host-key-changed' : 'connect', serverId, what: error.words, outcome: 'failed' })
      throw error
    }
  }

  private async signIn(server: Server, signal?: AbortSignal, agent?: BaseAgent): Promise<Client> {
    const { svc } = this.needs
    if (server.reachFrom !== null && !this.needs.mirrored()) throw new ServersError('unreachable', { on: server.name, detail: 'it is reached from another computer' })
    if (server.auth.by === 'openssh') throw new ServersError('needs-openssh', { on: server.name })
    // a list another computer sent was checked there; one with a ring in it would wait for itself for ever
    if (ringed(server, svc.state().servers)) throw new ServersError('failed', { what: `Reaching ${server.name}`, detail: 'the servers it goes through lead back to one another' })
    if (hopsOf(server, svc.state().servers).length > HOPS_MOST) throw new ServersError('failed', { what: `Reaching ${server.name}`, detail: 'too many servers on the way' })
    const through = server.via ? await (await this.whole(server.via, signal)).dial(server.host, server.port, signal) : undefined
    const kept = svc.state().hostKeys.find((k) => k.serverId === server.id)
    // a further connection adds to what the first one learned; a first one starts anew, so a host key it gave up is forgotten
    const known = (this.seats.get(server.id)?.conn && this.identities.get(server.id)) || new Map<string, Buffer>()
    return signIn({
      on: server.name,
      host: server.host,
      port: server.port,
      user: server.user,
      login: loginSteps(svc, server),
      through,
      keyType: kept?.trusted.type,
      check: (key) => this.checkHostKey(server.id, key),
      known: (blob) => {
        known.set(fingerprintOf(blob), blob)
        this.identities.set(server.id, known)
      },
      agent,
      signal
    })
  }

  /** The first key is trusted and shown. Another stops the sign-in and is kept beside it, for him alone to accept. */
  private checkHostKey(serverId: string, key: OfferedKey): boolean {
    const { svc } = this.needs
    const all = svc.state().hostKeys
    const had = all.find((k) => k.serverId === serverId)
    const put = (row: ServerHostKey): void => svc.change({ hostKeys: [...all.filter((k) => k.serverId !== serverId), row] })
    if (!had) {
      put({ serverId, trusted: { ...key, at: svc.now(), by: 'first' }, changed: null })
      return true
    }
    if (had.trusted.fingerprint === key.fingerprint) {
      // it shows its own key again: what stood in its place is no longer there to accept
      if (had.changed) put({ ...had, changed: null })
      return true
    }
    if (had.changed?.fingerprint !== key.fingerprint) put({ ...had, changed: { ...key, at: svc.now() } })
    return false
  }

  /** Makes room under the cap: the one unused longest goes, never one that carries something. */
  private room(serverId: string): void {
    const most = this.needs.openMost ?? OPEN_MOST
    const taken = [...this.seats].filter(([id, s]) => id !== serverId && (s.conn || s.making))
    if (taken.length < most) return
    const idle = taken.filter(([, s]) => s.conn && !s.conn.busy).sort(([, a], [, b]) => a.conn!.lastUse - b.conn!.lastUse)[0]
    if (!idle) throw new ServersError('failed', { what: 'Connecting', detail: `${most} servers are in use at once, which is the most. Close one first` })
    this.close(idle[0])
  }

  private closeIdle(): void {
    const before = Date.now() - (this.needs.idleMs ?? IDLE_MS)
    for (const [id, seat] of this.seats) {
      if (seat.conn?.busy) seat.conn.lastUse = Date.now()
      else if (seat.conn && seat.conn.lastUse < before) this.close(id)
    }
  }

  private latency(serverId: string, ms: number): void {
    const live = this.needs.svc.state().live.find((l) => l.serverId === serverId)
    if (live?.state !== 'ready') return
    // pushed to every window: a few ms either way are no news
    if (live.latencyMs !== null && Math.abs(live.latencyMs - ms) < Math.max(3, live.latencyMs / 5)) return
    this.put({ ...live, latencyMs: ms })
  }
  private live(serverId: string, o: { state: ServerLive['state']; error?: ServersError }): void {
    if (!this.needs.svc.state().servers.some((s) => s.id === serverId)) return
    this.put({ serverId, state: o.state, error: o.error ? { code: o.error.code, words: o.error.words.slice(0, 500) } : null, latencyMs: null, since: this.needs.svc.now() })
  }
  private put(row: ServerLive): void {
    this.needs.svc.change({ live: [...this.needs.svc.state().live.filter((l) => l.serverId !== row.serverId), row] })
  }
}
