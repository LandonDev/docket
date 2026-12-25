import type { Duplex } from 'node:stream'
import { connect as tls } from 'node:tls'
import type { ServerWeb } from '@shared/contract-servers'
import { DATABASE_PORTS } from '@shared/servers/web'
import type { ServerConnection } from '../parts'

/**
 * What answers at a port, asked once as it is opened: a page over http, one over https, or neither. A server that is
 * slow to say (a dev server that builds first) is taken for a page. Throws when nothing listens there.
 */
const ANSWER_MS = 1_500

export async function probe(conn: ServerConnection, host: string, port: number, signal: AbortSignal): Promise<ServerWeb['scheme']> {
  const first = await conn.dial(host, port, signal)
  if (DATABASE_PORTS.has(port)) {
    first.destroy()
    return null
  }
  const said = await answer(first, `HEAD / HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: close\r\nUser-Agent: Docket\r\n\r\n`)
  if (said === null) return 'http'
  const http = said.toString('latin1').startsWith('HTTP/')
  // one that speaks TLS answers a plain ask with an alert, a hang-up, or a page that says so (400)
  if (http && !/^HTTP\/1\.\d 400/.test(said.toString('latin1'))) return 'http'
  if ((await conn.dial(host, port, signal).then(shakes, () => false))) return 'https'
  return http ? 'http' : null
}

/** The first bytes said; empty when it hung up, null when it said nothing in time. */
function answer(socket: Duplex, ask: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const done = (said: Buffer | null): void => {
      clearTimeout(late)
      resolve(said)
      socket.destroy()
    }
    const late = setTimeout(() => done(null), ANSWER_MS)
    socket.once('data', (d: Buffer) => done(d))
    socket.once('end', () => done(Buffer.alloc(0)))
    socket.once('close', () => done(Buffer.alloc(0)))
    socket.on('error', () => done(Buffer.alloc(0)))
    socket.write(ask)
  })
}
function shakes(socket: Duplex): Promise<boolean> {
  return new Promise((resolve) => {
    // whose certificate it is is the browser's to judge: here it is only whether it speaks TLS
    const s = tls({ socket, rejectUnauthorized: false })
    const done = (yes: boolean): void => {
      clearTimeout(late)
      resolve(yes)
      s.destroy()
      socket.destroy()
    }
    const late = setTimeout(() => done(false), ANSWER_MS * 2)
    s.once('secureConnect', () => done(true))
    s.on('error', () => done(false))
    s.once('close', () => done(false))
  })
}
