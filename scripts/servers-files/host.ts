/**
 * The process behind scripts/e2e-servers-files.ts, bundled for Node: the Servers service over real SSH, Docket's own
 * end of it (so a copy asks this computer for its files as it does in the app), this computer's file calls, and the page.
 */
import { createReadStream, existsSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { extname, join } from 'node:path'
import type { ClientRequest } from '../../src/shared/contract'
import type { ServersMethod } from '../../src/shared/contract-servers'
import { openDoor } from '../../src/main/servers/door'
import { handleFsGit } from '../../src/main/server/fsgit'
import { ServersHost, type ServersCaller } from '../../src/main/server/servers/host'
import { Tickets } from '../../src/main/server/servers/streams.testkit'
import { ServerStreams } from '../../src/main/server/servers/streams'
import { engineRig } from '../lib/serversEngineRig'

const [socket, page, servers, dir] = process.argv.slice(2)
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }

/**
 * The test servers sign in as the user who runs this, so what is his is in their reach: every path that is asked for lies
 * in this proof's own folder, or the call is refused before it reaches anything. `~` and `.` are refused with the rest.
 */
const inside = (path: string): boolean => (path === dir || path.startsWith(`${dir}/`)) && !path.split('/').includes('..')
const NO_PATH = new Set(['data', 'content', 'method', 'name', 'serverId', 'id', 'env', 'base', 'at', 'op', 'act', 'clash', 'version', 'owner', 'group', 'next'])
function guard(value: unknown, key = ''): void {
  if (typeof value === 'string') {
    // `at` is a folder in a change, and which kind of machine in a copy
    if (key === 'at' ? value === 'server' || value === 'computer' : NO_PATH.has(key)) return
    if (!inside(value)) throw new Error(`refused: ${key} ${value} is outside the proof's own folder`)
  } else if (Array.isArray(value)) for (const v of value) guard(v, key)
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) guard(v, k)
}

async function main(): Promise<void> {
  const rig = engineRig()
  const door = await openDoor(rig.engine, socket)
  const host = new ServersHost({
    env: 'env_mac', build: 'proof', runtime: { place: { by: 'unit', socket, dir: rig.dir }, carried: () => null }, home: () => null,
    far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
    threads: { root: (id) => id, barred: () => false, wake: () => {}, raise: () => {}, mark: () => {} },
    streams: new ServerStreams(new Tickets() as never),
    judgeFile: (real) => guard(real, 'file')
  })
  const me: ServersCaller = { press: () => ({ via: 'window' }), wide: () => true, connection: {}, holder: { local: '1' }, push: () => {}, alive: () => true } as never
  const call = (method: ServersMethod, params: unknown): Promise<unknown> => host.call(method, params as never, me)
  await call('servers.state', {})
  const ids: Record<string, string> = {}
  for (const s of JSON.parse(servers) as { name: string; port: number; user: string; userKey: string; startIn: string }[]) ids[s.name] = (await rig.add(s.name, s, { startIn: s.startIn })).id

  const watching = new Set<ServerResponse>()
  let due: NodeJS.Timeout | null = null
  const say = (): void => {
    due ??= setTimeout(() => {
      due = null
      const line = `data: ${JSON.stringify(host.state())}\n\n`
      for (const w of watching) w.write(line)
    }, 30)
  }
  rig.engine.onPush(say)

  const http = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname
    if (path === '/state') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      watching.add(res)
      req.on('close', () => watching.delete(res))
      return say()
    }
    if (path === '/call') {
      const body: Buffer[] = []
      req.on('data', (d: Buffer) => body.push(d))
      req.on('end', () => {
        const { method, params } = JSON.parse(Buffer.concat(body).toString()) as { method: string; params: never }
        try {
          guard(params)
        } catch (err) {
          console.error(String(err))
          return void res.end(JSON.stringify({ error: String(err) }))
        }
        const done = method.startsWith('servers.') ? call(method as ServersMethod, params) : handleFsGit({ id: 'x', method, params } as ClientRequest).then((r) => (r.handled ? r.result : Promise.reject(new Error(`no ${method} here`))))
        done.then(
          (result) => res.end(JSON.stringify({ result: result ?? null })),
          (err: Error) => res.end(JSON.stringify({ error: err.message }))
        )
      })
      return
    }
    const file = join(page, path === '/' ? 'index.html' : path)
    if (!existsSync(file)) return void res.writeHead(404).end()
    res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream')
    createReadStream(file).pipe(res)
  })
  process.on('disconnect', () => {
    host.close()
    void door.close().then(() => rig.stop()).finally(() => process.exit())
  })
  http.listen(0, '127.0.0.1', () => process.send!({ ready: true, port: (http.address() as { port: number }).port, ids }))
}
void main()
