import type { IncomingMessage } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import type { StreamOpenAnswer } from '@shared/contract-servers'
import type { UpStream } from '@shared/servers/peer'
import type { ServerStream } from '@shared/servers/service'
import { decodeFrame, encodeFrame, SERVER_STREAM_PATH, SERVER_STREAM_PROTOCOL, STREAM_FRAME_MAX, STREAM_TICKET_MS, STREAM_WINDOW_BYTES, VIEWER_SENDS, type StreamFrame, type StreamKind } from '@shared/servers/wire'
import { ServersError } from '@shared/servers/words'
import type { RemoteAuth, StreamHolder } from '../remote/auth'
import { offeredProtocols } from '../video/sockets'

/**
 * The sockets of server streams, `/server-stream/<stream>?ticket=…`, on the local server and on the fixed-port listener
 * (docs/agents/servers.md "4. Terminal stream"). A terminal's bytes have a socket of their own, so a key never waits
 * behind a busy thread's pushes, and this host passes each frame on the moment it comes.
 *
 * The ticket is the only credential: one use, 30 seconds, bound to the stream and to who asked. The service's own
 * ticket stays here.
 *
 * The far leg carries a stream of any kind between home and another of his computers, which dials home on the same path
 * with a ticket of its own (`expect` at home, `dial` there): each end then has a `ServerStream` and joins it to
 * whatever it likes, a service's (`joinStreams`), a window's (`offer`) or a file's.
 */
export type ServerStreamRefusal = 400 | 401 | 403 | 404

/** Pinged this often, so a proxy's idle timer cuts no quiet terminal and a window that vanished is noticed. */
export const STREAM_PING_MS = 30_000
const MISSED_PONGS = 2
/** What a window sends at once: a paste goes in pieces far below this (lib/serverStream.ts). */
const VIEWER_MAX_PAYLOAD = 1024 * 1024
/** A window's words while the service's end is still being joined. */
const EARLY_MAX = 256
/** Close codes a window reads: the stream is gone for this window, or its other end went and it may ask again. */
export const STREAM_CLOSE = { ended: 1000, away: 1012, refused: 1008 } as const

type StreamAuth = Pick<RemoteAuth, 'mintStreamTicket' | 'consumeStreamTicket' | 'onRevoke' | 'onFarewell'>
type Join = () => Promise<ServerStream>
interface Offer {
  join: Join
  holder: StreamHolder
  timer: NodeJS.Timeout
  /** nobody came for it */
  abandon(): void
}

const streamOf = (path: string): string | null => {
  const id = path.startsWith(SERVER_STREAM_PATH) ? path.slice(SERVER_STREAM_PATH.length) : ''
  return /^[A-Za-z0-9_-]{8,64}$/.test(id) ? id : null
}
const bytesOf = (data: Buffer | ArrayBuffer | Buffer[]): Uint8Array =>
  Array.isArray(data) ? Buffer.concat(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : data

export class ServerStreams {
  /** a window's, by stream */
  private readonly offers = new Map<string, Offer>()
  /** another computer's, by the id it was told to dial */
  private readonly expected = new Map<string, (ws: WebSocket) => void>()
  private readonly holders = new Map<WebSocket, StreamHolder>()
  private readonly views = server(VIEWER_MAX_PAYLOAD)
  private readonly ups = server(STREAM_FRAME_MAX)
  private readonly dialed = new Set<WebSocket>()

  constructor(
    private readonly auth: StreamAuth,
    private readonly pingMs = STREAM_PING_MS
  ) {
    const revoked = (keyId: string): void => {
      for (const [ws, holder] of this.holders) if ('keyId' in holder && holder.keyId === keyId) ws.close(STREAM_CLOSE.refused, 'revoked')
    }
    auth.onRevoke(revoked)
    auth.onFarewell(revoked)
  }

  /** A stream of this host's own service, for the window that asked: the same answer, with a ticket of ours. */
  offer(answer: StreamOpenAnswer, holder: StreamHolder, join: Join, abandon: () => void = () => {}): StreamOpenAnswer {
    const { stream } = answer
    this.offers.get(stream)?.abandon()
    const timer = setTimeout(() => {
      this.offers.delete(stream)
      abandon()
    }, STREAM_TICKET_MS + 1_000)
    timer.unref()
    this.offers.set(stream, { join, holder, timer, abandon })
    return { ...answer, ticket: this.auth.mintStreamTicket({ stream, scope: 'drive', holder }).ticket }
  }

  /** Lets go of one nobody has taken; one that was taken goes on. */
  drop(stream: string): void {
    const o = this.offers.get(stream)
    if (!o) return
    clearTimeout(o.timer)
    this.offers.delete(stream)
    o.abandon()
  }
  /** Ends all that was given to a local holder, taken or not. */
  end(local: string): void {
    const his = (h: StreamHolder): boolean => 'local' in h && h.local === local
    for (const [stream, o] of [...this.offers]) if (his(o.holder)) this.drop(stream)
    for (const [ws, h] of [...this.holders]) if (his(h)) ws.close(STREAM_CLOSE.away)
  }

  /**
   * Home's end of a stream that `env` will dial in with: `up` goes to it inside the call that asks for the stream. What
   * it sends waits in its socket until someone listens. `drop` for one that is not wanted after all.
   */
  expect(env: string, kind: StreamKind): { up: UpStream; stream: Promise<ServerStream>; drop(): void } {
    const id = `up_${randomBytes(12).toString('base64url')}`
    const { ticket } = this.auth.mintStreamTicket({ stream: id, scope: 'publish', holder: { local: `servers:${env}` } })
    let come!: (s: ServerStream) => void
    let never!: (e: Error) => void
    const stream = new Promise<ServerStream>((resolve, reject) => ((come = resolve), (never = reject)))
    // nobody may be waiting for it when it fails
    stream.catch(() => {})
    const late = setTimeout(() => {
      this.expected.delete(id)
      never(new ServersError('timed-out', { on: 'that computer' }))
    }, STREAM_TICKET_MS + 1_000)
    late.unref()
    this.expected.set(id, (ws) => {
      clearTimeout(late)
      come(frames(ws, kind))
    })
    return {
      up: { stream: id, ticket },
      stream,
      drop: () => {
        clearTimeout(late)
        this.expected.delete(id)
        never(new ServersError('ended'))
        void stream.then((s) => s.close(), () => {})
      }
    }
  }

  /** The other end: this computer dials home, `rpcUrl` being the address of its link there, and has the same stream. */
  dial(rpcUrl: string, up: UpStream, kind: StreamKind): Promise<ServerStream> {
    const url = new URL(rpcUrl)
    url.pathname = `${SERVER_STREAM_PATH}${up.stream}`
    url.search = ''
    url.searchParams.set('ticket', up.ticket)
    const ws = new WebSocket(url.toString(), [SERVER_STREAM_PROTOCOL], { perMessageDeflate: false, maxPayload: STREAM_FRAME_MAX, handshakeTimeout: 10_000 })
    this.dialed.add(ws)
    ws.once('close', () => this.dialed.delete(ws))
    ws.once('upgrade', (res) => void res.socket.setNoDelay(true))
    return new Promise((resolve, reject) => {
      ws.once('error', () => reject(new ServersError('unreachable', { on: 'home', detail: 'its stream would not open' })))
      ws.once('open', () => resolve(frames(ws, kind)))
    })
  }

  /** The status is the refusal, null once the socket is taken. A ticket is spent whatever the answer. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, where: 'local' | 'remote'): ServerStreamRefusal | null {
    const url = new URL(req.url ?? '/', 'http://host')
    const stream = streamOf(url.pathname)
    if (!stream) return 404
    const ticket = url.searchParams.get('ticket')
    const claim = ticket ? this.auth.consumeStreamTicket(ticket, stream) : null
    const up = this.expected.get(stream)
    const offer = this.offers.get(stream)
    if (!up && !offer) return 404
    if (!offeredProtocols(req).includes(SERVER_STREAM_PROTOCOL)) return 400
    if (!claim || (claim.scope === 'publish') !== !!up) return 401
    ;(socket as Duplex & { setNoDelay?: (on: boolean) => unknown }).setNoDelay?.(true)
    if (up) {
      this.expected.delete(stream)
      this.ups.handleUpgrade(req, socket, head, (ws) => {
        this.keepAlive(ws)
        up(ws)
      })
      return null
    }
    if (('local' in claim.holder) !== (where === 'local')) return 403
    clearTimeout(offer!.timer)
    this.offers.delete(stream)
    this.views.handleUpgrade(req, socket, head, (ws) => {
      this.holders.set(ws, claim.holder)
      ws.once('close', () => this.holders.delete(ws))
      this.keepAlive(ws)
      this.pass(ws, offer!.join, offer!.abandon)
    })
    return null
  }

  close(): void {
    for (const o of this.offers.values()) {
      clearTimeout(o.timer)
      o.abandon()
    }
    this.offers.clear()
    for (const ws of [...this.views.clients, ...this.ups.clients, ...this.dialed]) ws.terminate()
  }

  /** Frames both ways as they come; the service judges again who may type. */
  private pass(ws: WebSocket, join: Join, gone: () => void = () => {}): void {
    let to: ServerStream | null = null
    const early: Uint8Array[] = []
    const take = (bytes: Uint8Array): void => {
      const f = decodeFrame(bytes)
      if (f && VIEWER_SENDS[to!.kind].has(f.type)) to!.send(f)
    }
    ws.on('error', () => ws.terminate())
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return
      if (to) take(bytesOf(data))
      else if (early.length < EARLY_MAX) early.push(bytesOf(data))
    })
    ws.once('close', () => (to ? to.close() : gone()))
    join().then(
      (s) => {
        if (ws.readyState !== WebSocket.OPEN) return s.close()
        to = s
        let ended = false
        s.onFrame((f) => {
          ended ||= f.type === 'end'
          ws.send(encodeFrame(f))
        })
        s.onClose(() => ws.close(ended ? STREAM_CLOSE.ended : STREAM_CLOSE.away))
        for (const bytes of early.splice(0)) take(bytes)
      },
      () => ws.close(STREAM_CLOSE.away)
    )
  }

  private keepAlive(ws: WebSocket): void {
    let missed = 0
    ws.on('pong', () => (missed = 0))
    const timer = setInterval(() => {
      if (missed++ >= MISSED_PONGS) return ws.terminate()
      ws.ping()
    }, this.pingMs)
    timer.unref()
    ws.once('close', () => clearInterval(timer))
  }
}

const server = (maxPayload: number): WebSocketServer => new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload, handleProtocols: () => SERVER_STREAM_PROTOCOL })

/** A socket as the stream it carries. What comes before anyone listens waits in the socket. */
function frames(ws: WebSocket, kind: StreamKind): ServerStream {
  ws.pause()
  ws.on('error', () => ws.terminate())
  const closing: (() => void)[] = []
  const drained: (() => void)[] = []
  let behind = false
  let closed = false
  ws.once('close', () => {
    closed = true
    for (const fn of closing) fn()
  })
  return {
    kind,
    send: (f) => {
      if (ws.readyState !== WebSocket.OPEN) return true
      ws.send(encodeFrame(f), () => {
        if (!behind || ws.bufferedAmount > STREAM_WINDOW_BYTES / 4) return
        behind = false
        for (const fn of drained) fn()
      })
      behind ||= ws.bufferedAmount >= STREAM_WINDOW_BYTES
      return !behind
    },
    onFrame: (fn) => {
      ws.on('message', (data, isBinary) => {
        const f = isBinary ? decodeFrame(bytesOf(data)) : null
        if (f) fn(f)
      })
      ws.resume()
    },
    onDrain: (fn) => void drained.push(fn),
    onClose: (fn) => (closed ? fn() : void closing.push(fn)),
    close: () => {
      // a paused socket would not read the other end's goodbye
      ws.resume()
      ws.close(STREAM_CLOSE.ended)
    }
  }
}

/** Two ends made one: every frame goes on as it comes, and one that closes closes the other. Each kind's own acks bound what is on its way. */
export function joinStreams(a: ServerStream, b: ServerStream): void {
  a.onClose(() => b.close())
  b.onClose(() => a.close())
  a.onFrame((f: StreamFrame) => void b.send(f))
  b.onFrame((f: StreamFrame) => void a.send(f))
}
