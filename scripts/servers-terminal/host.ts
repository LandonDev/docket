/**
 * The two processes behind scripts/e2e-servers-terminal.ts, one bundle run twice by Node: `service`, the Servers
 * service over real SSH behind its own socket; and `host`, Docket's end of that socket with the window's streams and the page.
 */
import { createReadStream, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { openDoor } from '../../src/main/servers/door'
import { connectService } from '../../src/main/server/servers/client'
import { ServerStreams } from '../../src/main/server/servers/streams'
import type { ServerActor, ServersMethod, StreamOpenAnswer } from '../../src/shared/contract-servers'
import { engineRig } from '../lib/serversEngineRig'

const [role, socket, ...rest] = process.argv.slice(2)
/** What it holds, and what the system has given it: the second falls back late, if ever. */
const memory = async (): Promise<{ held: number; given: number }> => {
  // a buffer is given back in the turn after its owner went
  for (let i = 0; i < 3; i++) {
    ;(globalThis as { gc?: () => void }).gc?.()
    await new Promise((r) => setTimeout(r, 50))
  }
  const m = process.memoryUsage()
  return { held: m.heapUsed + m.external, given: m.rss }
}
let stop: () => Promise<void> | void = () => {}
process.on('disconnect', () => void Promise.resolve(stop()).finally(() => process.exit()))
process.on('message', (m) => {
  if (m === 'memory') void memory().then((memory) => process.send!({ memory }))
})

async function main(): Promise<void> {
  if (role === 'service') {
    const rig = engineRig()
    const ids: Record<string, string> = {}
    const groups: Record<string, string> = {}
    for (const s of JSON.parse(rest[0]) as { name: string; port: number; user: string; userKey: string; group?: string; patch?: object }[]) {
      if (s.group) groups[s.group] ??= (await rig.call('servers.group.save', { name: s.group })).id
      const { id } = await rig.add(s.name, s, { ...s.patch, ...(s.group ? { groupId: groups[s.group] } : {}) })
      ids[s.name] = id
      await rig.call('servers.access.set', { of: { at: 'server', id }, access: 'free' })
    }
    await openDoor(rig.engine, socket)
    process.send!({ ready: true, ids })
    stop = () => rig.stop()
  } else {
    const client = await connectService(socket, { build: 'proof', env: 'home' })
    const tickets = new Map<string, unknown>()
    const streams = new ServerStreams({
      mintStreamTicket: (claim) => {
        const ticket = randomBytes(16).toString('hex')
        tickets.set(ticket, claim)
        return { ticket, expiresIn: 30 }
      },
      consumeStreamTicket: (ticket, stream) => {
        const claim = tickets.get(ticket) as { stream: string } | undefined
        tickets.delete(ticket)
        return claim?.stream === stream ? (claim as never) : null
      },
      onRevoke: () => () => {},
      onFarewell: () => () => {}
    })
    const page = rest[0]
    const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }
    const http = createServer((req, res) => {
      const path = new URL(req.url!, 'http://x').pathname
      if (path === '/call') {
        let body = ''
        req.on('data', (d) => (body += d))
        req.on('end', () => {
          const { method, params, by } = JSON.parse(body) as { method: ServersMethod; params: never; by?: ServerActor }
          client.call({ method, params, by: by ?? { who: 'owner', via: 'window' } }).then(
            (a) => {
              let result = 'done' in a ? a.done : null
              if (method === 'servers.terminal.attach') {
                const answer = result as unknown as StreamOpenAnswer
                result = streams.offer(answer, { local: '1' }, () => client.joinStream(answer)) as never
              }
              res.end(JSON.stringify({ result }))
            },
            (err: Error) => res.end(JSON.stringify({ error: err.message }))
          )
        })
        return
      }
      if (path === '/push') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const off = client.onPush((push) => void res.write(`data: ${JSON.stringify(push)}\n\n`))
        return void req.on('close', off)
      }
      const file = join(page, path === '/' ? 'index.html' : path)
      if (!existsSync(file)) return void res.writeHead(404).end()
      res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream')
      createReadStream(file).pipe(res)
    })
    http.on('upgrade', (req, sock, head) => {
      if (streams.upgrade(req, sock, head, 'local') !== null) sock.destroy()
    })
    http.listen(0, '127.0.0.1', () => process.send!({ ready: true, port: (http.address() as { port: number }).port }))
  }
}
void main()
