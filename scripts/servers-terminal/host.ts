/**
 * The processes behind scripts/e2e-servers-terminal.ts, e2e-servers-speed.ts and their fellows, one bundle run by Node:
 * `service`, the Servers service over real SSH behind its own socket; and `host`, Docket's end of that socket with the
 * window's streams, the files of this computer a copy asks for, and the page.
 */
import { createReadStream, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { openDoor } from '../../src/main/servers/door'
import { connectService } from '../../src/main/server/servers/client'
import { pipeFile, realFile } from '../../src/main/server/servers/files'
import { ServerStreams } from '../../src/main/server/servers/streams'
import { WebDoors } from '../../src/main/server/servers/web'
import type { ServerActor, ServersMethod, ServersState, ServerWeb, StreamOpenAnswer } from '../../src/shared/contract-servers'
import { engineRig } from '../lib/serversEngineRig'
import { startWebApp } from '../lib/webAppRig'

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
/** What it cost since the last time it was asked: processor time, rows written, pushes and their size. */
const spent = { cpu: process.cpuUsage(), at: performance.now(), writes: 0, pushes: 0, pushed: 0 }
let writes = (): number => 0
const cost = (): object => {
  const { user, system } = process.cpuUsage(spent.cpu)
  const now = performance.now()
  const said = { cpu: ((user + system) / 1000 / (now - spent.at)) * 100, seconds: (now - spent.at) / 1000, writes: writes() - spent.writes, pushes: spent.pushes, pushed: spent.pushed }
  Object.assign(spent, { cpu: process.cpuUsage(), at: now, writes: writes(), pushes: 0, pushed: 0 })
  return said
}
let stop: () => Promise<void> | void = () => {}
process.on('disconnect', () => void Promise.resolve(stop()).finally(() => process.exit()))
process.on('message', (m) => {
  if (m === 'memory') void memory().then((memory) => process.send!({ memory }))
  if (m === 'cost') process.send!({ cost: cost() })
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
    const all = (rig.engine as unknown as { store: { db: DatabaseSync } }).store.db.prepare('SELECT total_changes() AS n')
    writes = () => (all.get() as { n: number }).n
    process.send!({ ready: true, ids })
    stop = () => rig.stop()
  } else if (role === 'app') {
    // a small web app, as a program of its own on a server (scripts/e2e-servers-web.ts)
    const app = await startWebApp({ title: socket })
    stop = () => app.stop()
    process.on('message', (m) => m === 'asked' && process.send!({ asked: app.asked }))
    process.send!({ ready: true, port: app.port })
  } else {
    const client = await connectService(socket, { build: 'proof', env: 'home' })
    client.onPush((push) => {
      spent.pushes++
      spent.pushed += JSON.stringify(push).length
      // the host judges the path first; nothing is judged here
      if (push.push === 'file') void client.stream({ kind: 'file', ask: push.ask }).then((g) => client.joinStream(g)).then((s) => pipeFile(push, s, { root: () => realFile(push.file), entry: () => {} }))
    })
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
    // this computer has more listening on it than the proof's own: only those ports are shown
    const shown: number[] = rest[1] ? JSON.parse(rest[1]) : []
    let lists = { web: [], servers: [] } as Pick<ServersState, 'web' | 'servers'>
    const webs = new WebDoors({
      env: 'home', state: () => lists, nameOf: (env) => env, ports: null, changed: () => {}, log: () => {},
      open: async (webId) => client.joinStream(await client.stream({ kind: 'tcp', webId }))
    })
    const owner: ServerActor = { who: 'owner', via: 'window' }
    const met = async (): Promise<void> => {
      const said = await client.call({ method: 'servers.state', params: {}, by: owner })
      if ('done' in said) lists = said.done as ServersState
      webs.sync()
    }
    client.onPush(() => void met().catch(() => {}))
    /** What Docket's host adds to an answer: where a web app listens on this computer. */
    const seated = async (method: ServersMethod, result: unknown): Promise<unknown> => {
      if (method === 'servers.state') return { ...(result as ServersState), web: (result as ServersState).web.map((w) => ({ ...w, at: webs.seats(w) })) }
      if (method === 'servers.web.ports') return { ports: (result as { ports: { port: number }[] }).ports.filter((p) => shown.includes(p.port)) }
      if (method !== 'servers.web.open') return result
      await met()
      return webs.settled(result as ServerWeb, 'home', 5_000)
    }
    const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }
    const http = createServer((req, res) => {
      const path = new URL(req.url!, 'http://x').pathname
      if (path === '/call') {
        let body = ''
        req.on('data', (d) => (body += d))
        req.on('end', () => {
          const { method, params, by } = JSON.parse(body) as { method: ServersMethod; params: never; by?: ServerActor }
          client.call({ method, params, by: by ?? owner }).then(
            async (a) => {
              let result = 'done' in a ? a.done : null
              if (method === 'servers.terminal.attach') {
                const answer = result as unknown as StreamOpenAnswer
                result = streams.offer(answer, { local: '1' }, () => client.joinStream(answer)) as never
              }
              result = (await seated(method, result)) as never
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
