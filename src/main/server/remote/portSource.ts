import type { Socket } from 'node:net'
import type { ForwardedPort } from '@shared/contract-ports'
import { dialLoopback } from './portForward'
import type { MacPortLink } from './macPorts'
import { LinkStream } from './portStreams'

/**
 * One of his own computers' side of lane N4 (docs/box.md "Dev servers on his
 * other computers"): its threads' dev servers go to the box as one list
 * (`ports.offer`), sent again on every change and whenever the box link comes
 * up, and nothing while this computer is not `own` (a given or managed one
 * offers none: `mayAct`'s `ports` row asked here as the target). The box says
 * which of his windows a port goes to. A window's connection comes as
 * `ports.relay`: this computer dials the port on its own loopback, never another
 * interface, and the stream's frames go over the box link as a Mac's do.
 */

export interface PortSourceDeps {
  environmentId: string
  /** The ports its threads' dev servers opened: the ledger's `port` rows and the Dev Server button's runs. */
  offers: () => ForwardedPort[]
  /** Whether this computer is one of his own now (devices/hostRules.ts `givenHost.own`). */
  offering: () => boolean
  /** The box's link, null while it is down. */
  link: () => MacPortLink | null
  dial?: (port: number) => Promise<Socket>
  log?: (line: string) => void
}

/** Frames of a stream that arrive before its dial answered; past this many the stream is given up. */
const MAX_EARLY_FRAMES = 1024

interface Pending {
  frames: { seq: number; data: string }[]
  close: { seq: number; error?: string } | null
}

export class PortSource {
  private sent: string | null = null
  private readonly streams = new Map<string, LinkStream>()
  private readonly pending = new Map<string, Pending>()
  private readonly log: (line: string) => void

  constructor(private readonly deps: PortSourceDeps) {
    this.log = deps.log ?? ((line) => console.log(`[ports] ${line}`))
  }

  /** What this computer offers now: nothing unless it is one of his own. */
  private list(): ForwardedPort[] {
    return this.deps.offering() ? this.deps.offers() : []
  }

  /** The list changed (or might have): the box hears it when its copy differs. */
  refresh(): void {
    const link = this.deps.link()
    if (!link) return
    const ports = this.list()
    const json = JSON.stringify(ports)
    // Nothing to say to a box that never heard a list and is told none.
    if (json === (this.sent ?? '[]')) return
    this.sent = json
    link.request('ports.offer', { from: this.deps.environmentId, ports }).then(
      () => this.log(`box: ${ports.length} port${ports.length === 1 ? '' : 's'} offered`),
      (err: unknown) => {
        if (this.sent === json) this.sent = null
        this.log(`box: ports.offer: ${err instanceof Error ? err.message : String(err)}`)
      }
    )
  }

  /** The box link came up (again): it gets the whole list. */
  linkUp(): void {
    this.sent = null
    this.refresh()
  }

  /** The box link went down: every stream through it ends. */
  linkDown(): void {
    this.sent = null
    this.pending.clear()
    for (const s of [...this.streams.values()]) s.finish('link closed')
  }

  /** A window opened one of this computer's ports through the box. */
  async onRelay(streamId: string, forwardId: string): Promise<void> {
    const link = this.deps.link()
    if (!link || this.streams.has(streamId) || this.pending.has(streamId)) return
    const from = this.deps.environmentId
    const refuse = (error: string) => void link.request('ports.close', { from, streamId, seq: 0, error }).catch(() => {})
    const port = this.list().find((p) => p.id === forwardId)
    if (!port) return refuse(`no such forward: ${forwardId}`)
    const early: Pending = { frames: [], close: null }
    this.pending.set(streamId, early)
    let socket: Socket
    try {
      socket = await (this.deps.dial ?? dialLoopback)(port.port)
    } catch (err) {
      this.pending.delete(streamId)
      return refuse(err instanceof Error ? err.message : String(err))
    }
    // Given up while it dialed (the link dropped, too many early frames).
    if (this.pending.get(streamId) !== early) return void socket.destroy()
    this.pending.delete(streamId)
    const stream = new LinkStream(
      streamId,
      socket,
      {
        data: (seq, data) => link.request('ports.data', { from, streamId, seq, data }),
        close: (seq, error) => void link.request('ports.close', { from, streamId, seq, ...(error ? { error } : {}) }).catch(() => {}),
        buffered: link.buffered
      },
      (id) => this.streams.delete(id)
    )
    this.streams.set(streamId, stream)
    for (const f of early.frames) stream.deliver(f.seq, f.data)
    if (early.close) stream.remoteClose(early.close.seq, early.close.error)
    stream.pump()
  }

  /** A frame for one of this computer's relayed streams; false when the stream is none of its own. */
  onData(streamId: string, seq: number, data: string): boolean {
    const stream = this.streams.get(streamId)
    if (stream) return stream.deliver(seq, data), true
    const early = this.pending.get(streamId)
    if (!early) return false
    early.frames.push({ seq, data })
    if (early.frames.length > MAX_EARLY_FRAMES) this.pending.delete(streamId)
    return true
  }

  onClose(streamId: string, seq: number, error?: string): boolean {
    const stream = this.streams.get(streamId)
    if (stream) return stream.remoteClose(seq, error), true
    const early = this.pending.get(streamId)
    if (!early) return false
    early.close = { seq, ...(error ? { error } : {}) }
    return true
  }

  streamCount(): number {
    return this.streams.size
  }

  shutdown(): void {
    this.pending.clear()
    for (const s of [...this.streams.values()]) s.finish('host closing')
  }
}
