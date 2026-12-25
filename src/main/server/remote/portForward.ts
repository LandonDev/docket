import { randomBytes } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import type { ServerFrame } from '@shared/contract'
import { actingKind, mayAct, type HostKind } from '@shared/computerKind'
import { PORT_HIGH_WATER, PORT_LOW_WATER, type ForwardedPort, type PortBinding, type PortForwardInfo } from '@shared/contract-ports'
import { ownComputer } from '@shared/hostOrderRules'
import { LinkStream } from './portStreams'

/**
 * The host side of the dev server forward (docs/box.md "Dev servers on the
 * box"): the ports this host offers (its threads' `port` rows and its dev
 * runs' listeners) go to every Mac registered with the `ports` offer as one
 * list, sent again on every change and whenever a Mac registers (a link that
 * came back re-forwards everything). The Mac answers what it bound
 * (`ports.bound`), which the rows show and the tool result's tail names.
 * Each `ports.open` dials this host's loopback, never another interface:
 * 127.0.0.1, then ::1 for a server bound to v6 alone.
 *
 * On the box it also carries his own computers' dev servers to his other
 * windows (lane N4, docs/box.md "Dev servers on his other computers"): an
 * `own` computer's list (`ports.offer`) joins the list of each computer
 * `mayAct`'s `ports` row lets see it (the giver and `own`; never the source
 * itself, a given, a managed computer or an old full key), each port marked
 * with its `origin`. Asked again at every open. A window's connection to one
 * goes to the source as `ports.relay`, and the two links' frames pass through
 * unchanged, each side's ack held while the other link is full. The box's own
 * ports go, as before, to the giver, `own` computers and old full keys (his
 * Macs until he marks them `own`), never a given or managed one.
 */

export interface PortForwardHostDeps {
  /** This host's environment id (the list says whose it is). */
  environmentId: string
  /** Every port this host offers now. */
  offers: () => ForwardedPort[]
  /** Registered Macs that take forwards. */
  macs: () => string[]
  push: (envId: string, frame: ServerFrame) => boolean
  /** The Mac socket's unsent bytes (ws.bufferedAmount). */
  buffered: (envId: string) => number
  hostName: (envId: string) => string | null
  /** The box's say on a computer's kind (computerKind.ts `hostKind`); absent, every Mac takes this host's own ports. */
  kindOf?: (envId: string) => HostKind | null
  /** Ports offered to one computer alone, each reached in a way of its own: a server's web apps (servers/web.ts). */
  only?: { offers(envId: string): ForwardedPort[]; dial(forwardId: string): Promise<Duplex> }
  /** Dial a port on this host's loopback (tests and the proof pass their own). */
  dial?: (port: number) => Promise<Socket>
  log?: (line: string) => void
}

/** 127.0.0.1, else ::1: loopback only. */
export function dialLoopback(port: number): Promise<Socket> {
  const attempt = (host: string) =>
    new Promise<Socket>((resolve, reject) => {
      const s = connect({ host, port, allowHalfOpen: true })
      s.once('connect', () => {
        s.removeListener('error', reject)
        resolve(s)
      })
      s.once('error', reject)
    })
  return attempt('127.0.0.1').catch(() => attempt('::1'))
}

/** A relayed port's id in a window's list: the source's env id, then its own id. */
const relayedId = (source: string, id: string): string => `${source}~${id}`

interface StreamEnd {
  envId: string
  streamId: string
}

/** How often a held ack looks at the full link again. */
const DRAIN_POLL_MS = 20

export class PortForwardHost {
  /** What each Mac bound: envId → forward id → binding. */
  private readonly bindings = new Map<string, Map<string, PortBinding>>()
  /** The JSON of the list each Mac was last sent. */
  private readonly sent = new Map<string, string>()
  private readonly streams = new Map<string, { envId: string; stream: LinkStream }>()
  /** Each `own` computer's list (lane N4): source env id → its ports. */
  private readonly relayed = new Map<string, ForwardedPort[]>()
  /** A relayed stream's two ends: `envId/streamId` → the other end, both ways, and the plain closes seen (a half-close each). */
  private readonly relays = new Map<string, { far: StreamEnd; closes: { n: number } }>()
  private readonly boundListeners = new Set<(ids: string[]) => void>()
  private readonly log: (line: string) => void

  constructor(private readonly deps: PortForwardHostDeps) {
    this.log = deps.log ?? ((line) => console.log(`[ports] ${line}`))
  }

  /** Whether a window's computer sees a port of `source` (`mayAct`'s `ports` row, asked of the kinds the box holds). */
  private mayOffer(source: string, mac: string): boolean {
    if (source === mac || !this.deps.kindOf) return false
    const sourceKind = this.deps.kindOf(source)
    const macKind = this.deps.kindOf(mac)
    return sourceKind === 'own' && macKind !== null && mayAct(macKind, actingKind(sourceKind), 'ports')
  }

  /** What one Mac is offered: this host's own ports, and the ports of his other computers it may see. */
  offersFor(mac: string): ForwardedPort[] {
    const own = !this.deps.kindOf || ownComputer(this.deps.kindOf(mac)) ? [...this.deps.offers(), ...(this.deps.only?.offers(mac) ?? [])] : []
    const out = [...own]
    for (const [source, ports] of this.relayed) {
      if (!ports.length || !this.mayOffer(source, mac)) continue
      const origin = { environmentId: source, name: this.deps.hostName(source) ?? source }
      for (const p of ports) out.push({ ...p, id: relayedId(source, p.id), origin })
    }
    return out
  }

  /** The offered list changed (or might have): every Mac whose copy differs hears it. */
  refresh(): void {
    for (const envId of this.deps.macs()) {
      const ports = this.offersFor(envId)
      const json = JSON.stringify(ports)
      // Bindings of ports that left are dropped (the Mac closes their listeners and streams).
      const ids = new Set(ports.map((p) => p.id))
      const map = this.bindings.get(envId)
      for (const id of [...(map?.keys() ?? [])]) if (!ids.has(id)) map!.delete(id)
      if (this.sent.get(envId) === json) continue
      if (this.deps.push(envId, { push: 'ports', from: this.deps.environmentId, ports } as ServerFrame)) {
        this.sent.set(envId, json)
        this.log(`${this.deps.hostName(envId) ?? envId}: ${ports.length} port${ports.length === 1 ? '' : 's'} offered`)
      }
    }
  }

  /**
   * One of his own computers' dev servers (lane N4), the whole list. Refused from any other kind: a given or managed
   * computer, an old full key or the giver offers none here.
   */
  offer(from: string, ports: ForwardedPort[]): { ok: true } {
    if (this.deps.kindOf?.(from) !== 'own') throw new Error(`forbidden: ports.offer is for one of his own computers`)
    // An id with the separator would not read back as this source's.
    this.relayed.set(
      from,
      ports.filter((p) => !p.id.includes('~')).map(({ origin: _origin, ...p }) => p)
    )
    this.refresh()
    return { ok: true }
  }

  /** A Mac registered (or registered again): it gets the whole list now. */
  macRegistered(envId: string): void {
    this.sent.delete(envId)
    this.refresh()
  }

  /** A Mac's socket closed: its streams end and what it bound is forgotten. */
  macDropped(envId: string): void {
    this.sent.delete(envId)
    // Its relayed streams end at the other end too; a source's ports leave every list.
    for (const [key, { far }] of [...this.relays]) {
      if (!key.startsWith(`${envId}/`)) continue
      this.endRelay(key, far)
      this.deps.push(far.envId, { push: 'ports.close', streamId: far.streamId, seq: 0, error: 'link closed' } as ServerFrame)
    }
    if (this.relayed.delete(envId)) this.refresh()
    const had = [...(this.bindings.get(envId)?.keys() ?? [])]
    this.bindings.delete(envId)
    for (const s of [...this.streams.values()]) if (s.envId === envId) s.stream.finish('link closed')
    if (had.length) this.emitBound(had)
  }

  bound(envId: string, bound: PortBinding[]): { ok: true } {
    const map = new Map(bound.map((b) => [b.id, b]))
    const prior = this.bindings.get(envId)
    this.bindings.set(envId, map)
    const changed = new Set<string>()
    for (const b of bound) if (JSON.stringify(prior?.get(b.id)) !== JSON.stringify(b)) changed.add(b.id)
    for (const id of prior?.keys() ?? []) if (!map.has(id)) changed.add(id)
    if (changed.size) this.emitBound([...changed])
    return { ok: true }
  }

  private emitBound(ids: string[]): void {
    for (const l of this.boundListeners) l(ids)
  }

  /** What the Macs bound for some forward ids changed. */
  onBound(listener: (ids: string[]) => void): () => void {
    this.boundListeners.add(listener)
    return () => this.boundListeners.delete(listener)
  }

  /** Where one forward landed, per Mac. */
  forwardsOf(id: string): PortForwardInfo[] {
    const out: PortForwardInfo[] = []
    for (const [envId, map] of this.bindings) {
      const b = map.get(id)
      if (b) out.push({ environmentId: envId, hostName: this.deps.hostName(envId), macPort: b.macPort, error: b.error })
    }
    return out
  }

  /** Resolves once every registered Mac answered for each id (or after `ms`). */
  whenBound(ids: readonly string[], ms: number): Promise<void> {
    // A Mac not offered an id (its kind) is not waited for.
    const done = () =>
      this.deps.macs().every((m) => {
        const offered = new Set(this.offersFor(m).map((p) => p.id))
        return ids.every((id) => !offered.has(id) || this.bindings.get(m)?.has(id))
      })
    if (!ids.length || done()) return Promise.resolve()
    return new Promise((resolve) => {
      const off = this.onBound(() => {
        if (!done()) return
        clear()
      })
      const timer = setTimeout(() => clear(), ms)
      const clear = () => {
        off()
        clearTimeout(timer)
        resolve()
      }
    })
  }

  // ── streams ──────────────────────────────────────────────────────────

  async open(envId: string, streamId: string, forwardId: string): Promise<{ ok: true }> {
    // Asked again now: a kind that changed since the list went out sees nothing new.
    const port = this.offersFor(envId).find((p) => p.id === forwardId)
    if (!port) throw new Error(`no such forward: ${forwardId}`)
    const key = `${envId}/${streamId}`
    if (this.streams.has(key) || this.relays.has(key)) throw new Error(`stream ${streamId} is open`)
    if (port.origin) return this.relay(key, { envId, streamId }, port.origin.environmentId, forwardId.slice(port.origin.environmentId.length + 1))
    const socket = await (port.web && this.deps.only ? this.deps.only.dial(forwardId) : (this.deps.dial ?? dialLoopback)(port.port))
    const stream = new LinkStream(
      key,
      socket,
      {
        data: (seq, data) => {
          this.deps.push(envId, { push: 'ports.data', streamId, seq, data } as ServerFrame)
        },
        close: (seq, error) => {
          this.deps.push(envId, { push: 'ports.close', streamId, seq, ...(error ? { error } : {}) } as ServerFrame)
        },
        buffered: () => this.deps.buffered(envId)
      },
      (k) => this.streams.delete(k)
    )
    this.streams.set(key, { envId, stream })
    stream.pump()
    return { ok: true }
  }

  /** A window's connection to another computer's port: the source dials it, the box passes the frames. */
  private relay(key: string, near: StreamEnd, source: string, forwardId: string): { ok: true } {
    const far: StreamEnd = { envId: source, streamId: `r${randomBytes(9).toString('base64url')}` }
    if (!this.deps.push(source, { push: 'ports.relay', streamId: far.streamId, forwardId } as ServerFrame))
      throw new Error(`${this.deps.hostName(source) ?? source} is not linked`)
    const closes = { n: 0 }
    this.relays.set(key, { far, closes })
    this.relays.set(`${far.envId}/${far.streamId}`, { far: near, closes })
    return { ok: true }
  }

  private endRelay(key: string, far: StreamEnd): void {
    this.relays.delete(key)
    this.relays.delete(`${far.envId}/${far.streamId}`)
  }

  /** The ack of a relayed frame waits while the far link holds more than PORT_HIGH_WATER, until below PORT_LOW_WATER. */
  private drained(far: StreamEnd): Promise<{ ok: true }> | { ok: true } {
    if (this.deps.buffered(far.envId) <= PORT_HIGH_WATER) return { ok: true }
    return new Promise((resolve) => {
      const look = () => {
        const gone = !this.relays.has(`${far.envId}/${far.streamId}`)
        if (gone || this.deps.buffered(far.envId) < PORT_LOW_WATER) return resolve({ ok: true })
        setTimeout(look, DRAIN_POLL_MS).unref?.()
      }
      look()
    })
  }

  data(envId: string, streamId: string, seq: number, data: string): Promise<{ ok: true }> | { ok: true } {
    const key = `${envId}/${streamId}`
    const relay = this.relays.get(key)
    if (relay) {
      this.deps.push(relay.far.envId, { push: 'ports.data', streamId: relay.far.streamId, seq, data } as ServerFrame)
      return this.drained(relay.far)
    }
    this.streams.get(key)?.stream.deliver(seq, data)
    return { ok: true }
  }

  close(envId: string, streamId: string, seq: number, error?: string): { ok: true } {
    const key = `${envId}/${streamId}`
    const relay = this.relays.get(key)
    if (relay) {
      // A plain close is one side's half-close: the other may still talk, so the pair is forgotten once both closed.
      relay.closes.n++
      if (error || relay.closes.n >= 2) this.endRelay(key, relay.far)
      this.deps.push(relay.far.envId, { push: 'ports.close', streamId: relay.far.streamId, seq, ...(error ? { error } : {}) } as ServerFrame)
      return { ok: true }
    }
    this.streams.get(key)?.stream.remoteClose(seq, error)
    return { ok: true }
  }

  /** Open streams, for the proof and the log. */
  streamCount(envId?: string): number {
    return [...this.streams.values()].filter((s) => !envId || s.envId === envId).length
  }

  /** Relayed streams open now (each counted once, at the window's end and the source's). */
  relayCount(): number {
    return this.relays.size / 2
  }

  shutdown(): void {
    for (const s of [...this.streams.values()]) s.stream.finish('host closing')
  }
}
