import { createServer as createHttp, type Server } from 'node:http'
import { connect, type Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routeOf, type FenceFacts } from './fence'
import { startSocks, type SocksProxy } from './socks'

/** The session's proxy over real sockets: what a page's connection reaches, and what it never does. */

const closers: (() => void)[] = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

async function httpOn(body: string): Promise<{ port: number; hits: () => number }> {
  let hits = 0
  const server: Server = createHttp((_req, res) => {
    hits += 1
    res.end(body)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closers.push(() => server.close())
  return { port: (server.address() as { port: number }).port, hits: () => hits }
}

/** One SOCKS5 CONNECT by name or address, then a GET: the reply code and whatever came back. */
function through(proxy: SocksProxy, host: string, port: number, type: 'name' | 'v4' = 'name'): Promise<{ code: number; body: string }> {
  return new Promise((done, fail) => {
    const s: Socket = connect(proxy.port, '127.0.0.1')
    closers.push(() => s.destroy())
    let stage = 0
    let body = ''
    let code = -1
    s.on('error', fail)
    s.on('close', () => done({ code, body }))
    s.on('connect', () => s.write(Buffer.from([5, 1, 0])))
    s.on('data', (chunk) => {
      if (stage === 0) {
        stage = 1
        const addr = type === 'name' ? Buffer.concat([Buffer.from([3, host.length]), Buffer.from(host, 'ascii')]) : Buffer.concat([Buffer.from([1]), Buffer.from(host.split('.').map(Number))])
        const p = Buffer.alloc(2)
        p.writeUInt16BE(port)
        return void s.write(Buffer.concat([Buffer.from([5, 1, 0]), addr, p]))
      }
      if (stage === 1) {
        stage = 2
        code = chunk[1]!
        if (code !== 0) return
        return void s.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)
      }
      body += chunk.toString()
    })
  })
}

const proxyFor = async (facts: FenceFacts, resolve: (host: string) => Promise<string[]>, refused: string[] = []): Promise<SocksProxy> => {
  const proxy = await startSocks({ route: (host, port, resolved) => routeOf(host, port, resolved, facts), known: (host) => (host === 'localhost' ? [] : undefined), refused: (host, port) => refused.push(`${host}:${port}`), resolve })
  closers.push(() => proxy.close())
  return proxy
}

describe("the session's proxy", () => {
  it("connects a page to its thread's own dev server, by address and by `localhost`, and to no other port of this computer", async () => {
    const mine = await httpOn('my dev server')
    const docket = await httpOn("Docket's own listener")
    const refused: string[] = []
    const proxy = await proxyFor({ server: (port) => (port === mine.port ? '127.0.0.1' : null), own: () => false }, async () => ['127.0.0.1'], refused)
    expect((await through(proxy, '127.0.0.1', mine.port, 'v4')).body).toContain('my dev server')
    expect((await through(proxy, 'localhost', mine.port)).body).toContain('my dev server')
    expect((await through(proxy, '127.0.0.1', docket.port, 'v4')).code).toBe(2)
    expect((await through(proxy, 'localhost', docket.port)).code).toBe(2)
    expect(docket.hits()).toBe(0)
    expect(refused).toEqual([`127.0.0.1:${docket.port}`, `localhost:${docket.port}`])
  })

  it('never follows a public name to this computer or his network: the name is resolved once, here, and judged', async () => {
    const docket = await httpOn("Docket's own listener")
    const mine = await httpOn('my dev server')
    const facts: FenceFacts = { server: (port) => (port === mine.port ? '127.0.0.1' : null), own: () => false }
    // a rebinding name: whatever it answers, an address of this computer is refused, the thread's own port included
    const proxy = await proxyFor(facts, async (host) => (host === 'rebind.example' ? ['127.0.0.1'] : host === 'mixed.example' ? ['93.184.216.34', '127.0.0.1'] : ['10.0.0.9']))
    expect((await through(proxy, 'rebind.example', docket.port)).code).toBe(2)
    expect((await through(proxy, 'rebind.example', mine.port)).code).toBe(2)
    expect((await through(proxy, 'mixed.example', docket.port)).code).toBe(2)
    expect((await through(proxy, 'lan.example', 80)).code).toBe(2)
    expect(docket.hits() + mine.hits()).toBe(0)
  })

  it('connects to the very addresses the rule saw, asking no resolver a second time', async () => {
    const mine = await httpOn('pinned')
    let asked = 0
    // the first answer is the one the rule allows (the test's "public" address is the fixture); a second would be refused
    const proxy = await startSocks({
      route: (_host, _port, resolved) => (resolved[0] === '127.0.0.1' ? ['127.0.0.1'] : null),
      resolve: async () => (++asked === 1 ? ['127.0.0.1'] : ['10.0.0.9'])
    })
    closers.push(() => proxy.close())
    expect((await through(proxy, 'site.example', mine.port)).body).toContain('pinned')
    expect(asked).toBe(1)
  })

  it("refuses a name whose answer is this computer's own IPv4 address in IPv6's spelling", async () => {
    vi.resetModules()
    vi.doMock('node:os', async (original) => ({
      ...(await original<typeof import('node:os')>()),
      networkInterfaces: () => ({ en0: [{ address: '93.184.216.34', cidr: '93.184.216.34/24', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '00:00:00:00:00:00' }] })
    }))
    try {
      const fresh = await import('./fence')
      const proxy = await startSocks({ route: (host, port, resolved) => fresh.routeOf(host, port, resolved, { server: () => null, own: () => false }), resolve: async () => ['::ffff:93.184.216.34'] })
      closers.push(() => proxy.close())
      expect((await through(proxy, 'mine.example', 8080)).code).toBe(2)
    } finally {
      vi.doUnmock('node:os')
      vi.resetModules()
    }
  })

  it('tells the jar a name that has no address, and refuses it', async () => {
    const missing: string[] = []
    const proxy = await startSocks({ route: () => ['93.184.216.34'], missing: (host) => missing.push(host), resolve: async () => Promise.reject(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })) })
    closers.push(() => proxy.close())
    expect((await through(proxy, 'no-such-site.example', 443)).code).not.toBe(0)
    expect(missing).toEqual(['no-such-site.example'])
  })

  it('closes a connection whose route no longer stands, and offers CONNECT alone', async () => {
    const mine = await httpOn('x')
    let granted = true
    const proxy = await proxyFor({ server: (port) => (granted && port === mine.port ? '127.0.0.1' : null), own: () => false }, async () => ['127.0.0.1'])
    const s = connect(proxy.port, '127.0.0.1')
    closers.push(() => s.destroy())
    const closed = new Promise<void>((done) => s.on('close', () => done()))
    const replies: Buffer[] = []
    s.on('data', (c) => replies.push(c))
    await new Promise<void>((done) => s.on('connect', () => done()))
    s.write(Buffer.from([5, 1, 0]))
    const p = Buffer.alloc(2)
    p.writeUInt16BE(mine.port)
    s.write(Buffer.concat([Buffer.from([5, 1, 0, 1, 127, 0, 0, 1]), p]))
    await expect.poll(() => Buffer.concat(replies).length).toBeGreaterThanOrEqual(12)
    // its thread's server went: the open connection is cut at the next look
    granted = false
    proxy.refresh()
    await closed
    // BIND and UDP are no part of it
    const udp = connect(proxy.port, '127.0.0.1')
    closers.push(() => udp.destroy())
    const answer = await new Promise<Buffer>((done) => {
      const got: Buffer[] = []
      udp.on('data', (c) => got.push(c))
      udp.on('close', () => done(Buffer.concat(got)))
      udp.on('connect', () => udp.write(Buffer.concat([Buffer.from([5, 1, 0]), Buffer.from([5, 3, 0, 1, 8, 8, 8, 8, 0, 53])])))
    })
    expect(answer[3]).toBe(7)
  })
})
