import { createServer as createHttp, get } from 'node:http'
import { createServer, connect, type AddressInfo, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import type { ServerFrame } from '@shared/contract'
import type { HostKind } from '@shared/computerKind'
import type { ForwardedPort } from '@shared/contract-ports'
import { MacPortForwards } from './macPorts'
import { PortForwardHost } from './portForward'
import { PortSource } from './portSource'

/**
 * Lane N4: one of his own computers' dev servers, through the box, on his other windows (docs/box.md "Dev servers on
 * his other computers"). A box, the source and a window of each kind, joined by in-memory links.
 */

const BOX = 'env_box000000000000000000'
const MINI = 'env_mini00000000000000000'
const LAPTOP = 'env_laptop000000000000000'
const GIVER = 'env_giver0000000000000000'
const GIVEN = 'env_given0000000000000000'
const MANAGED = 'env_managed00000000000000'
const OLDKEY = 'env_oldkey000000000000000'

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
})

const listenOn = (server: Server, port = 0): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
  })
const tick = () => new Promise((r) => setImmediate(r))
const until = async (ok: () => boolean, ms = 3_000) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}
const fetchText = (port: number, path = '/'): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    }).on('error', reject)
  })

async function devServer(): Promise<number> {
  const http = createHttp((req, res) => res.end(`hello from the mini ${req.url}`))
  const wss = new WebSocketServer({ server: http })
  wss.on('connection', (ws) => ws.on('message', (m) => ws.send(`echo ${m}`)))
  const port = await new Promise<number>((resolve) => http.listen(0, '127.0.0.1', () => resolve((http.address() as AddressInfo).port)))
  cleanups.push(() => new Promise<void>((r) => (wss.close(), http.close(() => r()), http.closeAllConnections())))
  return port
}

const port = (id: string, n: number, title = 'Mini thread'): ForwardedPort => ({ id, port: n, label: `http://localhost:${n}`, title, sessionId: 's-mini', runId: null })

/**
 * The box, the mini (an `own` computer whose threads' dev servers are `miniPorts`) and a window of each kind. Every
 * computer but the box runs a MacPortForwards; the mini also runs its PortSource.
 */
function fleet(opts: { miniPorts: ForwardedPort[]; boxPorts?: ForwardedPort[]; kinds?: Record<string, HostKind | null>; miniOwn?: boolean }) {
  const kinds: Record<string, HostKind | null> = {
    [MINI]: 'own',
    [LAPTOP]: 'own',
    [GIVER]: 'giver',
    [GIVEN]: 'given',
    [MANAGED]: 'managed',
    [OLDKEY]: 'admin',
    ...opts.kinds
  }
  const names: Record<string, string> = { [MINI]: 'Mac mini', [LAPTOP]: 'MacBook Pro', [GIVER]: '14-inch', [GIVEN]: 'Lent PC', [MANAGED]: 'Purdue PC', [OLDKEY]: 'Old Mac' }
  const pushes: { to: string; frame: Record<string, unknown> }[] = []
  let miniOwn = opts.miniOwn ?? true
  const enabled = new Map<string, boolean>()
  const windows = new Map<string, MacPortForwards>()
  const host = new PortForwardHost({
    environmentId: BOX,
    offers: () => opts.boxPorts ?? [],
    macs: () => Object.keys(kinds),
    push: (to, frame: ServerFrame) => {
      const f = frame as unknown as Record<string, unknown> & { push: string }
      pushes.push({ to, frame: f })
      setImmediate(() => {
        const w = windows.get(to)!
        if (f.push === 'ports') void w.onPorts(BOX, f.ports as ForwardedPort[])
        if (f.push === 'ports.relay' && to === MINI) void source.onRelay(f.streamId as string, f.forwardId as string)
        if (f.push === 'ports.data') {
          if (!(to === MINI && source.onData(f.streamId as string, f.seq as number, f.data as string))) w.onData(BOX, f.streamId as string, f.seq as number, f.data as string)
        }
        if (f.push === 'ports.close') {
          if (!(to === MINI && source.onClose(f.streamId as string, f.seq as number, f.error as string | undefined))) w.onClose(BOX, f.streamId as string, f.seq as number, f.error as string | undefined)
        }
      })
      return true
    },
    buffered: () => 0,
    hostName: (id) => names[id] ?? null,
    kindOf: (id) => kinds[id] ?? null,
    log: () => {}
  })
  const linkOf = (env: string) => ({
    buffered: () => 0,
    request: async (method: string, params: unknown): Promise<unknown> => {
      await tick()
      const p = params as Record<string, never>
      switch (method) {
        case 'ports.offer':
          return host.offer(env, p.ports)
        case 'ports.bound':
          return host.bound(env, p.bound)
        case 'ports.open':
          return host.open(env, p.streamId, p.forwardId)
        case 'ports.data':
          return host.data(env, p.streamId, p.seq, p.data)
        case 'ports.close':
          return host.close(env, p.streamId, p.seq, p.error)
      }
      throw new Error(`unknown ${method}`)
    }
  })
  for (const env of Object.keys(kinds)) {
    windows.set(
      env,
      new MacPortForwards({
        environmentId: env,
        link: () => linkOf(env),
        hosts: () => [{ id: BOX, name: 'box', connected: true }],
        enabled: (id) => enabled.get(`${env}/${id}`) !== false,
        setEnabled: (id, on) => enabled.set(`${env}/${id}`, on),
        log: () => {}
      })
    )
  }
  const source = new PortSource({ environmentId: MINI, offers: () => opts.miniPorts, offering: () => miniOwn, link: () => linkOf(MINI), log: () => {} })
  cleanups.push(() => {
    for (const w of windows.values()) w.shutdown()
    source.shutdown()
    host.shutdown()
  })
  const win = (env: string) => windows.get(env)!
  /** What a window was offered, by id. */
  const offered = (env: string) => host.offersFor(env).map((p) => p.id)
  /** A window's row for a computer. */
  const row = (env: string, of: string) => win(env).hosts().find((h) => h.environmentId === of) ?? null
  const start = async () => {
    for (const env of Object.keys(kinds)) host.macRegistered(env)
    source.linkUp()
    await until(() => pushes.some((p) => p.to === LAPTOP && (p.frame.ports as ForwardedPort[]).some((x) => x.origin)) || !miniOwn || opts.miniPorts.length === 0)
    await tick()
    await tick()
  }
  return { host, source, win, row, offered, pushes, kinds, start, setMiniOwn: (on: boolean) => (miniOwn = on) }
}

describe('a dev server on one of his own computers, on his other windows', () => {
  it('goes mini → box → laptop: a GET and a websocket echo, under the mini\'s own row', async () => {
    const n = await devServer()
    const f = fleet({ miniPorts: [port('p1', n)] })
    await f.start()
    await until(() => (f.row(LAPTOP, MINI)?.forwards.length ?? 0) === 1 && f.row(LAPTOP, MINI)!.forwards[0].macPort !== null)
    const fwd = f.row(LAPTOP, MINI)!
    expect(fwd).toMatchObject({ name: 'Mac mini', enabled: true, connected: true })
    // The box's own row holds only the box's own ports.
    expect(f.row(LAPTOP, BOX)?.forwards).toEqual([])
    const local = fwd.forwards[0].macPort!

    expect(await fetchText(local, '/a?b=1')).toEqual({ status: 200, body: 'hello from the mini /a?b=1' })

    const ws = new WebSocket(`ws://127.0.0.1:${local}/hmr`)
    const reply = await new Promise<string>((resolve, reject) => {
      ws.on('open', () => ws.send('ping'))
      ws.on('message', (m) => resolve(String(m)))
      ws.on('error', reject)
    })
    expect(reply).toBe('echo ping')
    expect(f.host.relayCount()).toBeGreaterThan(0)
    ws.close()
    await until(() => f.host.relayCount() === 0 && f.source.streamCount() === 0)
  })

  it('carries a half-close: the window ends its side, the dev server still answers', async () => {
    const server = createServer({ allowHalfOpen: true }, (s) => {
      let got = ''
      s.on('data', (d) => (got += d))
      s.on('end', () => s.end(`got ${got}`))
    })
    const n = await listenOn(server)
    cleanups.push(() => new Promise<void>((r) => server.close(() => r())))
    const f = fleet({ miniPorts: [port('p1', n)] })
    await f.start()
    await until(() => f.row(LAPTOP, MINI)?.forwards[0]?.macPort != null)
    const local = f.row(LAPTOP, MINI)!.forwards[0].macPort!
    const answer = await new Promise<string>((resolve, reject) => {
      const c = connect({ host: '127.0.0.1', port: local, allowHalfOpen: true })
      let out = ''
      c.on('data', (d) => (out += d))
      c.on('end', () => resolve(out))
      c.on('error', reject)
      c.end('hello')
    })
    expect(answer).toBe('got hello')
    await until(() => f.host.relayCount() === 0)
  })

  it('is offered to the giver and his own computers, never back to the mini, a given, a managed computer or an old full key', async () => {
    const f = fleet({ miniPorts: [port('p1', 4100)], boxPorts: [port('b1', 4200, 'Box thread')] })
    await f.start()
    const relayed = `${MINI}~p1`
    expect(f.offered(LAPTOP)).toEqual(['b1', relayed])
    expect(f.offered(GIVER)).toEqual(['b1', relayed])
    expect(f.offered(MINI)).toEqual(['b1'])
    expect(f.offered(GIVEN)).toEqual([])
    expect(f.offered(MANAGED)).toEqual([])
    // An old full key keeps the box's own dev servers, as before, and sees none of his other computers'.
    expect(f.offered(OLDKEY)).toEqual(['b1'])
    // What went down each link says the same: nothing of the mini's on a given or managed window.
    for (const env of [GIVEN, MANAGED, OLDKEY]) {
      const sent = f.pushes.filter((p) => p.to === env && p.frame.push === 'ports').flatMap((p) => p.frame.ports as ForwardedPort[])
      expect(sent.some((p) => p.origin)).toBe(false)
    }
  })

  it('refuses a given, managed or old-key window that asks for the mini\'s port by its id', async () => {
    const f = fleet({ miniPorts: [port('p1', 4100)] })
    await f.start()
    for (const env of [GIVEN, MANAGED, OLDKEY, MINI]) await expect(f.host.open(env, 's1', `${MINI}~p1`)).rejects.toThrow(/no such forward/)
    expect(f.pushes.some((p) => p.frame.push === 'ports.relay')).toBe(false)
  })

  it('takes a list only from one of his own computers', () => {
    const f = fleet({ miniPorts: [] })
    for (const env of [GIVEN, MANAGED, OLDKEY, GIVER]) expect(() => f.host.offer(env, [port('x', 4100)])).toThrow(/forbidden/)
    expect(f.host.offer(LAPTOP, [port('x', 4100)])).toEqual({ ok: true })
  })

  it('offers no port its threads\' dev servers did not open: only the list, and a relay for any other id is refused', async () => {
    const n = await devServer()
    const f = fleet({ miniPorts: [port('p1', n)] })
    await f.start()
    const offers = f.pushes.filter((p) => p.frame.push === 'ports' && p.to === LAPTOP).at(-1)!.frame.ports as ForwardedPort[]
    expect(offers.map((p) => p.id)).toEqual([`${MINI}~p1`])
    // A relay naming a port not on the mini's list (the app's own server, say) is closed with the reason, never dialed.
    const closes: unknown[] = []
    const s = new PortSource({
      environmentId: MINI,
      offers: () => [port('p1', n)],
      offering: () => true,
      link: () => ({ buffered: () => 0, request: async (method, params) => (method === 'ports.close' ? closes.push(params) : undefined) }),
      dial: () => Promise.reject(new Error('dialed')),
      log: () => {}
    })
    await s.onRelay('r1', 'not-a-dev-server')
    expect(closes).toEqual([{ from: MINI, streamId: 'r1', seq: 0, error: 'no such forward: not-a-dev-server' }])
    expect(s.streamCount()).toBe(0)
  })

  it('offers nothing while the source is not one of his own', async () => {
    const f = fleet({ miniPorts: [port('p1', 4100)], miniOwn: false })
    await f.start()
    expect(f.pushes.filter((p) => p.frame.push === 'ports').flatMap((p) => p.frame.ports as ForwardedPort[]).some((p) => p.origin)).toBe(false)
    expect(f.offered(LAPTOP)).toEqual([])
  })

  it('leaves every list when the mini stops being his own, or turns given at the box', async () => {
    const f = fleet({ miniPorts: [port('p1', 4100)] })
    await f.start()
    expect(f.offered(LAPTOP)).toEqual([`${MINI}~p1`])
    f.kinds[MINI] = 'given'
    f.host.refresh()
    expect(f.offered(LAPTOP)).toEqual([])
    await expect(f.host.open(LAPTOP, 's2', `${MINI}~p1`)).rejects.toThrow(/no such forward/)
  })

  it('stops reaching a window whose kind turned given', async () => {
    const f = fleet({ miniPorts: [port('p1', 4100)] })
    await f.start()
    f.kinds[LAPTOP] = 'given'
    f.host.refresh()
    expect(f.offered(LAPTOP)).toEqual([])
    await until(() => (f.row(LAPTOP, MINI)?.forwards.length ?? 0) === 0)
  })

  it("has the window's switch for the mini: off closes the mini's forwards and keeps the box's", async () => {
    const box = await devServer()
    const f = fleet({ miniPorts: [port('p1', 4100)], boxPorts: [port('b1', box, 'Box thread')] })
    await f.start()
    await until(() => f.row(LAPTOP, MINI)?.forwards.length === 1 && f.row(LAPTOP, BOX)?.forwards.length === 1)
    const hosts = await f.win(LAPTOP).setEnabled(MINI, false)
    expect(hosts.find((h) => h.environmentId === MINI)).toMatchObject({ enabled: false, forwards: [] })
    expect(hosts.find((h) => h.environmentId === BOX)?.forwards).toHaveLength(1)
    await f.win(LAPTOP).setEnabled(MINI, true)
    expect(f.row(LAPTOP, MINI)?.forwards).toHaveLength(1)
  })

  it("ends a relayed stream at the window when the mini's link drops, and the mini's ports leave", async () => {
    const n = await devServer()
    const f = fleet({ miniPorts: [port('p1', n)] })
    await f.start()
    await until(() => f.row(LAPTOP, MINI)?.forwards[0]?.macPort != null)
    const local = f.row(LAPTOP, MINI)!.forwards[0].macPort!
    const ws = new WebSocket(`ws://127.0.0.1:${local}/`)
    await new Promise((r) => ws.on('open', r))
    const closed = new Promise((r) => ws.on('close', r))
    f.host.macDropped(MINI)
    await closed
    expect(f.host.relayCount()).toBe(0)
    expect(f.offered(LAPTOP)).toEqual([])
  })
})
