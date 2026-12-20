import { lookup } from 'node:dns/promises'
import { createConnection, createServer, isIP, type Socket } from 'node:net'

/**
 * The proxy every page of a browser session connects through (session.ts): a SOCKS5 listener on this computer's
 * loopback that Chromium hands each connection to by NAME (HTTP, HTTPS, WebSocket, a worker's fetch, a service
 * worker's, WebRTC's TCP). The name is resolved here, once; the route's rule sees every address it resolved to and
 * names the ones the connection may use; and the socket connects to exactly those, never asking a resolver again. So no
 * name can answer one address to the rule and another to the socket (DNS rebinding), and nothing a request hook cannot
 * see goes round the rule.
 *
 * It grants no process of this computer anything new: whatever connects gets less than its own socket would (the
 * public internet, and the one dev server the rule names). The framing is the box browser's own proxy's
 * (browser/box/originProxy.ts), which keeps its own deny-list; both read addresses through `remote/tempcodeOrigins.ts`.
 */

export interface SocksRoute {
  /** The addresses a connection to `host:port` may use, given what the name resolved to; null refuses it. */
  route(host: string, port: number, resolved: readonly string[]): string[] | null
  /** A name needing no resolver (it names this computer): its addresses, or undefined to resolve it. */
  known?(host: string): readonly string[] | undefined
  /** Said once for each connection refused. */
  refused?(host: string, port: number): void
  /** Said for a name the resolver did not find. */
  missing?(host: string): void
  /** The resolver; the test's stand-in. */
  resolve?(host: string): Promise<string[]>
}

export interface SocksProxy {
  port: number
  /** Every open connection looked at again: one whose route no longer stands is closed. */
  refresh(): void
  close(): void
}

const reply = (status: number): Buffer => Buffer.from([5, status, 0, 1, 0, 0, 0, 0, 0, 0])
const ANSWER_MS = 10_000

export async function startSocks(rule: SocksRoute): Promise<SocksProxy> {
  const sockets = new Set<Socket>()
  const open = new Map<Socket, { host: string; port: number; addresses: string[] }>()
  const track = (socket: Socket): void => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  }
  const resolve = rule.resolve ?? (async (host: string) => (await lookup(host, { all: true })).map((row) => row.address))

  async function forward(host: string, port: number, client: Socket, pending: Buffer): Promise<void> {
    const refuse = (): void => {
      rule.refused?.(host, port)
      client.end(reply(2))
    }
    try {
      if (!port || (!isIP(host) && !/^[a-z\d_.-]+$/i.test(host))) return void client.end(reply(8))
      let resolved: readonly string[]
      try {
        resolved = isIP(host) ? [host] : (rule.known?.(host) ?? (await resolve(host)))
      } catch (err) {
        // no such name: said, so the page's words can be the name's, not a dead site's
        rule.missing?.(host)
        throw err
      }
      const addresses = rule.route(host, port, resolved)
      if (!addresses?.length) return refuse()
      if (client.destroyed) return
      // The rule saw these addresses; the socket uses these and asks no resolver.
      const upstream =
        addresses.length === 1
          ? createConnection({ host: addresses[0]!, port })
          : createConnection({
              host,
              port,
              lookup: (_host, _options, callback) => callback(null, addresses.map((address) => ({ address, family: isIP(address) }))),
              autoSelectFamily: true
            })
      track(upstream)
      open.set(client, { host, port, addresses })
      let connected = false
      upstream.once('error', () => {
        if (!connected) client.end(reply(5))
        else if (!client.destroyed) client.destroy()
      })
      client.once('close', () => upstream.destroy())
      upstream.once('connect', () => {
        connected = true
        client.setTimeout(0)
        upstream.setNoDelay(true)
        client.write(reply(0))
        if (pending.length) upstream.write(pending)
        upstream.pipe(client).pipe(upstream)
      })
    } catch {
      client.end(reply(4))
    }
  }

  const server = createServer((client) => {
    track(client)
    client.setNoDelay(true)
    client.on('error', () => client.destroy())
    client.once('close', () => open.delete(client))
    client.setTimeout(ANSWER_MS, () => client.destroy())
    let data = Buffer.alloc(0)
    let greeting = true
    const read = (chunk: Buffer): void => {
      data = Buffer.concat([data, chunk])
      if (greeting) {
        if (data.length < 2 || data.length < 2 + data[1]!) return
        // no sign-in is offered or taken
        if (data[0] !== 5 || !data.subarray(2, 2 + data[1]!).includes(0)) return void client.end(Buffer.from([5, 255]))
        client.write(Buffer.from([5, 0]))
        data = data.subarray(2 + data[1]!)
        greeting = false
      }
      if (data.length < 5) return
      const type = data[3]
      const offset = type === 3 ? 5 : 4
      const size = type === 3 ? data[4]! : type === 1 ? 4 : type === 4 ? 16 : 0
      // CONNECT alone: no BIND, no UDP
      if (data[0] !== 5 || data[1] !== 1 || data[2] !== 0 || !size) return void client.end(reply(7))
      if (data.length < offset + size + 2) return
      const bytes = data.subarray(offset, offset + size)
      const host = type === 3 ? bytes.toString('ascii') : type === 1 ? Array.from(bytes).join('.') : Array.from({ length: 8 }, (_, i) => bytes.readUInt16BE(i * 2).toString(16)).join(':')
      const port = data.readUInt16BE(offset + size)
      client.pause()
      client.off('data', read)
      // paused until the route is up: the pipe takes the stream from there
      void forward(host, port, client, data.subarray(offset + size + 2))
    }
    client.on('data', read)
  })

  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', fail)
      done()
    })
  })
  server.unref()
  const bound = server.address()
  if (!bound || typeof bound === 'string') throw new Error('the browser proxy did not bind')
  return {
    port: bound.port,
    refresh() {
      for (const [client, at] of open) {
        let stands = false
        try {
          const now = rule.route(at.host, at.port, at.addresses)
          stands = !!now && at.addresses.every((a) => now.includes(a))
        } catch {
          stands = false
        }
        if (!stands) client.destroy()
      }
    },
    close() {
      server.close()
      for (const socket of sockets) socket.destroy()
    }
  }
}
