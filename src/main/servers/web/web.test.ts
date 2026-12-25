import { createServer, type AddressInfo, type Server as NetServer } from 'node:net'
import { get } from 'node:http'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import type { Server, ServerWeb } from '@shared/contract-servers'
import { engineRig, thread, until, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { delayProxy, hasSshd, startTestSshd, type TestSshd, type TestSshdOptions } from '../../../../scripts/lib/testSshd'
import { startWebApp } from '../../../../scripts/lib/webAppRig'
import { duplexOver } from './duplex'
import { websOf } from './part'
import { portsOfPosix, portsOfWindows } from './ports'

const ends: (() => unknown)[] = []
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end()
})
const app = async (title?: string): ReturnType<typeof startWebApp> => {
  const a = await startWebApp({ title })
  ends.push(() => a.stop())
  return a
}
async function up(o: TestSshdOptions = {}, through?: (port: number) => Promise<number>, now?: () => number): Promise<{ rig: EngineRig; sshd: TestSshd; server: Server }> {
  const sshd = await startTestSshd(o)
  ends.push(() => sshd.stop())
  const rig = engineRig(now ? { now } : {})
  ends.push(() => rig.stop())
  return { rig, sshd, server: await rig.add('web-1', { ...sshd, port: (await through?.(sshd.port)) ?? sshd.port }) }
}
const wire = async (rig: EngineRig, webId: string): Promise<Duplex> => {
  const { stream, ticket } = await rig.engine.stream({ kind: 'tcp', webId })
  return duplexOver(rig.engine.join(stream, ticket)!)
}
const read = async (rig: EngineRig, webId: string, path = '/'): Promise<string> =>
  new Promise((resolve, reject) => {
    void wire(rig, webId).then((socket) => {
      get({ path, host: 'x', createConnection: () => socket as never }, (res) => {
        let said = ''
        res.on('data', (d) => (said += d)).on('end', () => resolve(said)).on('error', reject)
      }).on('error', reject)
    }, reject)
  })
/** A port that is no web page: it answers when the other side has said all it has to say. */
async function plain(host = '127.0.0.1'): Promise<{ port: number; server: NetServer }> {
  const server = createServer({ allowHalfOpen: true }, (s) => {
    let n = 0
    s.on('data', (d) => (n += d.length)).on('end', () => s.end(`got ${n}`)).on('error', () => s.destroy())
  })
  await new Promise<void>((r) => server.listen(0, host, r))
  ends.push(() => new Promise((r) => server.close(r)))
  return { port: (server.address() as AddressInfo).port, server }
}

describe.skipIf(!hasSshd)('a web app through a server', () => {
  it('carries its page, its websocket and a large answer over the one connection', async () => {
    const [{ rig, server }, orders] = [await up(), await app()]
    const web = await rig.call('servers.web.open', { serverId: server.id, port: orders.port })
    expect(web).toMatchObject({ host: '127.0.0.1', port: orders.port, scheme: 'http', open: true, kept: true, sessionId: null, at: [] })
    expect(await read(rig, web.id)).toContain('<title>Orders</title>')
    expect((await read(rig, web.id, '/big?9000000')).length).toBe(9_000_000)

    const ws = await wire(rig, web.id)
    let said = Buffer.alloc(0)
    ws.on('data', (d: Buffer) => (said = Buffer.concat([said, d])))
    ws.write('GET /live HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n')
    await until(() => said.includes('s3pPLMBiTxaQ9kYGzzhZRbK+xOo='))
    ws.write(Buffer.concat([Buffer.from([0x81, 0x85, 0, 0, 0, 0]), Buffer.from('hello')]))
    await until(() => said.includes('Orders heard hello'))
    ws.destroy()
    await until(() => orders.sockets() === 0)
    expect(rig.state().servers).toHaveLength(1)
  })

  it('sends the end of one way and still hears the other, so a program that waits for it answers', async () => {
    const [{ rig, server }, port] = [await up(), await plain()]
    const web = await rig.call('servers.web.open', { serverId: server.id, port: port.port, host: 'localhost', name: 'Queue' })
    expect(web).toMatchObject({ host: 'localhost', name: 'Queue' })
    const s = await wire(rig, web.id)
    let said = ''
    s.on('data', (d) => (said += d))
    s.end(Buffer.alloc(6_000_000))
    await until(() => said === 'got 6000000')
  })

  it('waits out a lost line: the page asked for meanwhile comes when the server is back', async () => {
    let line: Awaited<ReturnType<typeof delayProxy>> | null = null
    const { rig, server } = await up({}, async (port) => (line = await delayProxy(port, 0)).port)
    ends.push(() => line!.stop())
    const orders = await app()
    const web = await rig.call('servers.web.open', { serverId: server.id, port: orders.port })
    const before = await wire(rig, web.id)
    before.on('error', () => {})
    before.write('GET /')
    line!.cut()
    await until(() => before.destroyed)
    const page = read(rig, web.id)
    setTimeout(() => line!.heal(), 600)
    expect(await page).toContain('Orders')
    expect(rig.state().web).toMatchObject([{ open: true, error: null }])
  })

  it('says in plain words that nothing answers, before and after it was opened', async () => {
    const [{ rig, server }, orders] = [await up(), await startWebApp()]
    const web = await rig.call('servers.web.open', { serverId: server.id, port: orders.port })
    await orders.stop()
    await expect(rig.call('servers.web.open', { serverId: server.id, port: orders.port })).rejects.toThrow(`Nothing answers on port ${orders.port} of web-1.`)
    await expect(read(rig, web.id)).rejects.toThrow()
    expect(rig.state().web[0].error).toMatch(new RegExp(`127.0.0.1:${orders.port}`))
  })

  it("says so where the server lets no login open connections", async () => {
    const [{ rig, server }, orders] = [await up({ config: ['Match all', 'AllowTcpForwarding no'] }), await app()]
    await expect(rig.call('servers.web.open', { serverId: server.id, port: orders.port })).rejects.toThrow(/AllowTcpForwarding/)
  })

  it('stays in his list closed, is opened again under its name, and leaves when he removes it', async () => {
    const [{ rig, server }, orders] = [await up(), await app()]
    const web = await rig.call('servers.web.open', { serverId: server.id, port: orders.port, on: 'env_a' })
    await rig.call('servers.web.save', { id: web.id, name: 'Orders' })
    await rig.call('servers.web.open', { serverId: server.id, port: orders.port, on: 'env_b' })
    expect(rig.state().web).toMatchObject([{ id: web.id, name: 'Orders', on: ['env_a', 'env_b'] }])
    const held = await wire(rig, web.id)
    await rig.call('servers.web.close', { id: web.id })
    await until(() => held.destroyed)
    await expect(wire(rig, web.id)).rejects.toThrow(/not-found/)
    await rig.restart()
    expect(rig.state().web).toMatchObject([{ id: web.id, name: 'Orders', open: false, on: [] }])
    await rig.call('servers.web.remove', { id: web.id })
    expect(rig.state().web).toEqual([])
  })

  it('closes once nobody has used it for half an hour, and never while a connection is open', async () => {
    let clock = Date.now()
    const [{ rig, server }, orders] = [await up({}, undefined, () => clock), await app()]
    const web = await rig.call('servers.web.open', { serverId: server.id, port: orders.port })
    const webs = websOf((rig.engine as never as { svc: never }).svc)!
    clock += 29 * 60_000
    webs.closeIdle()
    expect(rig.state().web[0].open).toBe(true)
    // a connection is use, however long it says nothing
    const held = await wire(rig, web.id)
    await until(() => webs.count(web.id) === 1)
    clock += 5 * 3600_000
    webs.closeIdle()
    expect(rig.state().web[0].open).toBe(true)
    held.destroy()
    await until(() => webs.count(web.id) === 0)
    webs.closeIdle()
    expect(rig.state().web[0].open).toBe(true)
    clock += 31 * 60_000
    webs.closeIdle()
    expect(rig.state().web).toMatchObject([{ open: false, kept: true }])
  })

  it("holds a thread to the server's access: it waits on Ask, reaches its own alone, and ends when he turns it Off", async () => {
    const [{ rig, server }, orders] = [await up(), await app()]
    const ask = { serverId: server.id, port: orders.port }
    const waits = await rig.ask('servers.web.open', ask, thread('t1'))
    if (!('waits' in waits)) throw new Error('it opened')
    expect(waits.waits.exactly).toBe(`Open 127.0.0.1:${orders.port}, as web-1 reaches it`)
    expect(rig.state().web).toEqual([])
    await rig.call('servers.waits.decide', { waitId: waits.waits.id, allow: true, thread: true })
    const web = await until(() => rig.state().web[0])
    expect(web).toMatchObject({ sessionId: 't1', kept: false, openedBy: { who: 'agent', sessionId: 't1' } })
    await expect(rig.ask('servers.web.close', { id: web.id }, thread('t2'))).rejects.toThrow(/not-found/)
    const his = await rig.call('servers.web.open', ask)
    await expect(rig.ask('servers.web.remove', { id: his.id }, thread('t1'))).rejects.toThrow(/not-found/)
    await expect(rig.ask('servers.web.save', { id: web.id, name: 'x' }, thread('t1'))).rejects.toThrow(/his-press/)
    const held = await wire(rig, web.id)
    await rig.call('servers.access.set', { of: { at: 'server', id: server.id }, access: 'off' })
    await until(() => held.destroyed)
    expect(rig.state().web).toMatchObject([{ id: his.id, open: true }])
  })

  it('closes with its server: at a disconnect, and as the row points to another machine', async () => {
    const [{ rig, server }, orders] = [await up(), await app()]
    const open = (): Promise<ServerWeb> => rig.call('servers.web.open', { serverId: server.id, port: orders.port })
    await open()
    await rig.call('servers.disconnect', { id: server.id })
    expect(rig.state().web).toMatchObject([{ open: false }])
    await open()
    await rig.call('servers.save', { id: server.id, patch: { host: '127.0.0.2' } })
    expect(rig.state().web).toMatchObject([{ open: false }])
    await rig.call('servers.remove', { id: server.id })
    expect(rig.state().web).toEqual([])
  })

  it('lists what listens there with a name where one is known, and never its own ssh port', async () => {
    const [{ rig, server, sshd }, orders] = [await up(), await app()]
    const { ports } = await rig.call('servers.web.ports', { serverId: server.id })
    expect(ports.find((p) => p.port === orders.port)).toMatchObject({ host: '127.0.0.1', page: true })
    expect(ports.some((p) => p.port === sshd.port)).toBe(false)
  })
})

describe('what a server says of its ports', () => {
  const said = (ports: string, programs = '', containers = ''): string => `Welcome!\ndocket-ports\n${ports}\ndocket-programs\n${programs}\ndocket-containers\n${containers}\n`
  it('reads ss, and names a port by its container, its framework, its program or its number', () => {
    const out = said(
      [
        'State  Recv-Q Send-Q Local Address:Port  Peer Address:PortProcess',
        'LISTEN 0      511    127.0.0.1:3000      0.0.0.0:*    users:(("node",pid=812,fd=21))',
        'LISTEN 0      4096   0.0.0.0:8080        0.0.0.0:*    users:(("docker-proxy",pid=90,fd=4))',
        'LISTEN 0      4096      [::]:8080           [::]:*    users:(("docker-proxy",pid=95,fd=4))',
        'LISTEN 0      244    127.0.0.1:5432      0.0.0.0:*    users:(("postgres",pid=70,fd=6))',
        'LISTEN 0      4096   127.0.0.53%lo:53    0.0.0.0:*',
        'LISTEN 0      128        [::1]:4000         [::]:*    users:(("myapp",pid=77,fd=6))',
        'LISTEN 0      128    10.0.0.4:9000       0.0.0.0:*'
      ].join('\n'),
      '  812 node /srv/site/node_modules/.bin/next start --token hunter2\n   70 /usr/lib/postgresql/16/bin/postgres -D /var',
      'shop-web-1 0.0.0.0:8080->80/tcp, :::8080->80/tcp'
    )
    const ports = portsOfPosix(out)
    expect(ports.map((p) => [p.port, p.host, p.name, p.page])).toEqual([
      [53, '127.0.0.53', 'DNS', false],
      [3000, '127.0.0.1', expect.stringMatching(/next/i), true],
      [4000, '::1', 'myapp', true],
      [5432, '127.0.0.1', 'PostgreSQL', false],
      [8080, '127.0.0.1', 'shop-web-1', true],
      [9000, '10.0.0.4', 'Web app', true]
    ])
    expect(JSON.stringify(ports)).not.toContain('hunter2')
  })
  it('reads netstat and lsof as well, and nothing where neither spoke', () => {
    expect(portsOfPosix(said('tcp        0      0 0.0.0.0:80              0.0.0.0:*               LISTEN      611/nginx: master\ntcp6       0      0 :::3306                 :::*                    LISTEN      44/mysqld'))).toEqual([
      { port: 80, host: '127.0.0.1', name: 'nginx', page: true },
      { port: 3306, host: '127.0.0.1', name: 'MySQL', page: false }
    ])
    expect(portsOfPosix(said('COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nnode    501 me   23u  IPv4 0x1 0t0 TCP 127.0.0.1:5173 (LISTEN)\nRedis   502 me   23u  IPv6 0x1 0t0 TCP *:6379 (LISTEN)', '501 node /srv/node_modules/.bin/vite'))).toMatchObject([{ port: 5173, name: expect.stringMatching(/vite/i) }, { port: 6379, host: '127.0.0.1', page: false }])
    expect(portsOfPosix('bash: not here')).toEqual([])
  })
  it("reads Windows' list without its own services", () => {
    expect(portsOfWindows('135|0.0.0.0|svchost\r\n3000|127.0.0.1|node\r\n3389|::|TermService\r\n1433|0.0.0.0|sqlservr\r\n')).toMatchObject([{ port: 1433, name: 'sqlservr' }, { port: 3000, name: 'Node server' }, { port: 3389 }])
    // what IIS and .NET serve is held by the system itself, as shared files and remote management are
    expect(portsOfWindows('80|0.0.0.0|System\r\n443|::|System\r\n445|0.0.0.0|System\r\n5985|::|System\r\n47001|0.0.0.0|System\r\n')).toMatchObject([{ port: 80, host: '127.0.0.1', page: true }, { port: 443, page: true }])
  })
})
