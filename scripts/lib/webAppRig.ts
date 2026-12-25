/**
 * A small web app on loopback for the tests and proofs of web apps through a server (docs/agents/servers.md "12. Web
 * apps through a server"): a page, a cookie, a slow answer, and a websocket that says back what it hears. Nothing but
 * Node, so it stands for whatever runs on a server.
 */
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'

export interface WebAppRig {
  port: number
  /** the headers of every ask, newest last */
  asked: { path: string; host: string; cookie: string | null }[]
  /** websockets open now */
  sockets(): number
  stop(): Promise<void>
}

export async function startWebApp(o: { title?: string; port?: number; page?: string } = {}): Promise<WebAppRig> {
  const title = o.title ?? 'Orders'
  const asked: WebAppRig['asked'] = []
  const sockets = new Set<Duplex>()
  const server = createServer((req, res) => {
    asked.push({ path: req.url ?? '', host: req.headers.host ?? '', cookie: req.headers.cookie ?? null })
    if (req.url?.startsWith('/big')) return void res.end(Buffer.alloc(Number(req.url.split('?')[1]), 'x'))
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.setHeader('set-cookie', `who=${encodeURIComponent(title)}; Path=/`)
    res.end(o.page ?? PAGE(title))
  })
  server.on('upgrade', (req, socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    // the server that upgraded it leaves both ends to whoever took it
    socket.on('end', () => socket.end())
    socket.on('error', () => socket.destroy())
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptOf(req)}\r\n\r\n`)
    let held = Buffer.alloc(0)
    socket.on('data', (d: Buffer) => {
      held = Buffer.concat([held, d])
      for (let f = frame(held); f; f = frame(held)) {
        held = held.subarray(f.size)
        if (f.op === 8) return void socket.end()
        if (f.op === 1) socket.write(text(`${title} heard ${f.words}`))
      }
    })
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(o.port ?? 0, '127.0.0.1', resolve))
  return {
    port: (server.address() as AddressInfo).port,
    asked,
    sockets: () => sockets.size,
    stop: async () => {
      for (const s of sockets) s.destroy()
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
  }
}

const acceptOf = (req: IncomingMessage): string => createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
/** One short masked frame off the front, as a browser sends them. */
function frame(b: Buffer): { op: number; words: string; size: number } | null {
  const size = b.length < 2 ? Infinity : 6 + (b[1] & 0x7f)
  if (b.length < size) return null
  const words = Buffer.from(b.subarray(6, size).map((x, i) => x ^ b[2 + (i % 4)])).toString('utf8')
  return { op: b[0] & 0x0f, words, size }
}
function text(words: string): Buffer {
  const body = Buffer.from(words)
  return Buffer.concat([Buffer.from([0x81, body.length]), body])
}

const PAGE = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px/1.5 system-ui;margin:40px auto;max-width:560px;color:#1c1c1e;background:#fff}h1{font-size:24px;margin:0 0 4px}p{color:#666;margin:0 0 24px}table{width:100%;border-collapse:collapse}td{padding:10px 0;border-bottom:1px solid #eee}td+td{text-align:right}#live{margin-top:24px;color:#1c7c3c}</style>
<h1>${title}</h1><p>Runs on the server alone</p>
<table><tr><td>Waiting</td><td>12</td></tr><tr><td>Packed</td><td>48</td></tr><tr><td>Sent today</td><td>131</td></tr></table>
<div id="live">Joining…</div>
<script>const s=new WebSocket(location.origin.replace('http','ws')+'/live');s.onopen=()=>s.send('hello');s.onmessage=e=>live.textContent=e.data;s.onclose=()=>live.textContent='Gone'</script>`
