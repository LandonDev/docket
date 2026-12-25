import { createServer, type Server } from 'node:http'
import { WebSocket } from 'ws'
import type { StreamOpenAnswer } from '@shared/contract-servers'
import { decodeFrame, encodeFrame, newOutput, SERVER_STREAM_PATH, SERVER_STREAM_PROTOCOL, type StreamFrame } from '@shared/servers/wire'
import type { StreamHolder } from '../remote/auth'
import { refuseVideoUpgrade } from '../video/sockets'
import { ServerStreams } from './streams'

/** A host's stream sockets on a port of their own, and a window that takes one, for the tests of streams.ts and host.ts. */

/** The two calls of RemoteAuth a stream uses, with keys that are only names (auth.test.ts holds the real ones). */
export class Tickets {
  held = new Map<string, { stream: string; scope: 'watch' | 'drive' | 'publish'; holder: StreamHolder }>()
  listeners: ((keyId: string) => void)[] = []
  mintStreamTicket = (claim: { stream: string; scope: 'watch' | 'drive' | 'publish'; holder: StreamHolder }) => {
    const ticket = `ticket-${this.held.size + 1}-${Math.random()}`
    this.held.set(ticket, claim)
    return { ticket, expiresIn: 30 }
  }
  consumeStreamTicket = (ticket: string, stream: string) => {
    const claim = this.held.get(ticket)
    this.held.delete(ticket)
    return claim?.stream === stream ? claim : null
  }
  onRevoke = (fn: (keyId: string) => void) => (this.listeners.push(fn), () => {})
  onFarewell = () => () => {}
}

export async function streamHost(where: 'local' | 'remote' = 'local', pingMs?: number): Promise<{ streams: ServerStreams; auth: Tickets; port: number; url: string; stop(): Promise<void> }> {
  const auth = new Tickets()
  const streams = new ServerStreams(auth, pingMs)
  const http: Server = createServer()
  http.on('upgrade', (req, socket, head) => {
    const refused = streams.upgrade(req, socket, head, where)
    if (refused !== null) refuseVideoUpgrade(socket, refused)
  })
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const { port } = http.address() as { port: number }
  return {
    streams, auth, port, url: `ws://127.0.0.1:${port}/`,
    stop: async () => {
      streams.close()
      await new Promise((resolve) => http.close(resolve))
    }
  }
}

export class Window {
  frames: StreamFrame[] = []
  /** as a window counts: bytes it has, and holes it met */
  have = 0
  gaps = 0
  closed: number | null = null
  refused: number | null = null
  readonly ws: WebSocket
  constructor(port: number, a: Pick<StreamOpenAnswer, 'stream' | 'ticket'>, protocol = SERVER_STREAM_PROTOCOL) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}${SERVER_STREAM_PATH}${a.stream}?ticket=${encodeURIComponent(a.ticket)}`, [protocol])
    this.ws.on('message', (d) => {
      const f = decodeFrame(new Uint8Array(d as Buffer))!
      this.frames.push(f)
      if (f.type === 'screen') this.have = f.seq
      if (f.type !== 'output') return
      const n = newOutput(this.have, f)
      if (n === 'gap') this.gaps++
      else if (n) this.have = n.have
    })
    this.ws.on('unexpected-response', (_q, r) => (this.refused = r.statusCode ?? 0))
    this.ws.on('error', () => {})
    this.ws.on('close', (code) => (this.closed = code))
  }
  get text(): string {
    return this.frames.map((f) => (f.type === 'screen' ? f.codes : f.type === 'output' ? new TextDecoder().decode(f.bytes) : '')).join('')
  }
  say(f: StreamFrame): void {
    this.ws.send(encodeFrame(f))
  }
  type(text: string): void {
    this.say({ type: 'input', bytes: new TextEncoder().encode(text) })
  }
}
