import { createServer as createHttp, get, type Server as HttpServer } from 'node:http'
import { createServer, connect, type AddressInfo, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import type { ServerFrame } from '@shared/contract'
import { PORT_HIGH_WATER, PORT_WINDOW_FRAMES, forwardedLine, type ForwardedPort } from '@shared/contract-ports'
import { MacPortForwards, allocate, portIsFree } from './macPorts'
import { PortForwardHost } from './portForward'
import { LinkStream } from './portStreams'

const BOX = 'env_box000000000000000000'
const MAC = 'env_mac000000000000000000'

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
})

const listenOn = (server: Server | HttpServer, port = 0, host = '127.0.0.1'): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolve((server.address() as AddressInfo).port))
  })
const tick = () => new Promise((r) => setImmediate(r))
const until = async (ok: () => boolean, ms = 3_000) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}
/** A number the kernel just handed out and this test let go: free a moment ago, never a fixed number the box may hold. */
const freedPort = async (): Promise<number> => {
  const probe = createServer()
  const port = await listenOn(probe)
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}
const fetchText = (port: number, path = '/'): Promise<{ status: number; body: string }> =>
  new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = ''
      res.on('data', (c) => (body += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    }).on('error', reject)
  })

/** A box and a Mac joined by an in-memory link: requests go to the host's methods, pushes to the Mac's. */
function rig(offers: ForwardedPort[]) {
  let linkUp = true
  let buffered = 0
  const host = new PortForwardHost({
    environmentId: BOX,
    offers: () => offers,
    macs: () => (linkUp ? [MAC] : []),
    push: (_env, frame: ServerFrame) => {
      if (!linkUp) return false
      const f = frame as { push: string } & Record<string, unknown>
      setImmediate(() => {
        if (f.push === 'ports') void mac.onPorts(BOX, f.ports as ForwardedPort[])
        if (f.push === 'ports.data') mac.onData(BOX, f.streamId as string, f.seq as number, f.data as string)
        if (f.push === 'ports.close') mac.onClose(BOX, f.streamId as string, f.seq as number, f.error as string | undefined)
      })
      return true
    },
    buffered: () => buffered,
    hostName: () => 'Landon Mac',
    log: () => {}
  })
  let enabled = true
  const mac = new MacPortForwards({
    environmentId: MAC,
    link: () =>
      linkUp
        ? {
            buffered: () => buffered,
            request: async (method, params) => {
              await tick()
              const p = params as Record<string, never>
              switch (method) {
                case 'ports.bound':
                  return host.bound(MAC, p.bound)
                case 'ports.open':
                  return host.open(MAC, p.streamId, p.forwardId)
                case 'ports.data':
                  return host.data(MAC, p.streamId, p.seq, p.data)
                case 'ports.close':
                  return host.close(MAC, p.streamId, p.seq, p.error)
              }
              throw new Error(`unknown ${method}`)
            }
          }
        : null,
    hosts: () => [{ id: BOX, name: 'box', connected: linkUp }],
    enabled: () => enabled,
    setEnabled: (_id, on) => (enabled = on),
    log: () => {}
  })
  cleanups.push(() => {
    mac.shutdown()
    host.shutdown()
  })
  return {
    host,
    mac,
    setBuffered: (n: number) => (buffered = n),
    drop: () => {
      linkUp = false
      host.macDropped(MAC)
      mac.linkDown(BOX)
    },
    up: () => {
      linkUp = true
      host.macRegistered(MAC)
    }
  }
}

/** An http server that also echoes over websocket: the dev server stand-in. */
async function devServer(): Promise<number> {
  const http = createHttp((req, res) => res.end(`hello from ${req.url}`))
  const wss = new WebSocketServer({ server: http })
  wss.on('connection', (ws) => ws.on('message', (m) => ws.send(`echo ${m}`)))
  const port = await listenOn(http)
  cleanups.push(() => new Promise<void>((r) => (wss.close(), http.close(() => r()), http.closeAllConnections())))
  return port
}

const macPortOf = (mac: MacPortForwards, id: string) => mac.hosts()[0]?.forwards.find((f) => f.id === id)?.macPort ?? null

describe('allocation of the Mac number', () => {
  it('takes the wanted number when free, else the next free one, skipping its own forwards', async () => {
    const holder = createServer()
    const busy = await listenOn(holder)
    cleanups.push(() => holder.close())
    // "The next free one" is busy + 1 unless another process on the box holds that too: read what was taken.
    const a = createServer()
    cleanups.push(() => a.close())
    const first = await allocate(a, busy, { taken: new Set(), isFree: portIsFree })
    expect(first).toBeGreaterThan(busy)
    expect((a.address() as AddressInfo).port).toBe(first)
    const b = createServer()
    cleanups.push(() => b.close())
    const second = await allocate(b, busy, { taken: new Set([first!]), isFree: portIsFree })
    expect(second).toBeGreaterThan(busy)
    expect(second).not.toBe(first)
    expect((b.address() as AddressInfo).port).toBe(second)
  })

  it('prefers the number it had before a reconnect', async () => {
    // A number just freed, never a fixed one another process on the box may hold; a few tries, in case one is taken in between.
    let prefer = 0
    let free: number | null = null
    for (let attempt = 0; attempt < 5 && free !== prefer; attempt++) {
      prefer = await freedPort()
      const s = createServer()
      cleanups.push(() => s.close())
      free = await allocate(s, prefer - 10, { prefer, taken: new Set(), isFree: async (p) => p !== prefer - 10 })
    }
    expect(free).toBe(prefer)
  })

  it('reads a port something answers on over v6 as taken', async () => {
    // The three numbers under a freed one answer over v6; the freed one is the first it may take.
    let target = 0
    let got: number | null = null
    for (let attempt = 0; attempt < 5 && got !== target; attempt++) {
      target = await freedPort()
      const s = createServer()
      cleanups.push(() => s.close())
      got = await allocate(s, target - 3, { taken: new Set(), isFree: async (p) => p >= target })
    }
    expect(got).toBe(target)
  })
})

describe('the forward', () => {
  it('serves a GET and a websocket echo through the Mac number, which says it moved', async () => {
    const port = await devServer()
    const offer: ForwardedPort = { id: 'r1', port, label: `http://localhost:${port}`, title: 'Box thread', sessionId: 's1', runId: null }
    const { host, mac } = rig([offer])
    host.macRegistered(MAC)
    await until(() => host.forwardsOf('r1').length === 1)
    const [fwd] = host.forwardsOf('r1')
    // The box and the Mac share this machine in the test: the dev server holds the number, so the forward moves up, to
    // the next free number (port + 1 unless another process on the box holds that): read the one it took.
    expect(fwd).toMatchObject({ environmentId: MAC, hostName: 'Landon Mac', error: null })
    const macPort = fwd!.macPort!
    expect(macPort).toBeGreaterThan(port)
    expect(forwardedLine(port, [fwd])).toBe(`Forwarded to http://localhost:${macPort} on the Mac (${port} is taken there)`)

    expect(await fetchText(macPort, '/a?b=1')).toEqual({ status: 200, body: 'hello from /a?b=1' })

    const ws = new WebSocket(`ws://127.0.0.1:${macPort}/hmr`)
    const reply = await new Promise<string>((resolve, reject) => {
      ws.on('open', () => ws.send('ping'))
      ws.on('message', (m) => resolve(String(m)))
      ws.on('error', reject)
    })
    expect(reply).toBe('echo ping')
    expect(mac.hosts()[0].forwards[0].connections).toBeGreaterThan(0)
    ws.close()
    await until(() => host.streamCount() === 0)
  })

  it('carries a large body whole', async () => {
    const big = 'x'.repeat(3 * 1024 * 1024 + 7)
    const http = createHttp((_req, res) => res.end(big))
    const port = await listenOn(http)
    cleanups.push(() => new Promise<void>((r) => (http.close(() => r()), http.closeAllConnections())))
    const { host, mac } = rig([{ id: 'big', port, label: '', title: '', sessionId: null, runId: null }])
    host.macRegistered(MAC)
    await until(() => macPortOf(mac, 'big') !== null)
    const got = await fetchText(macPortOf(mac, 'big') as number)
    expect(got.body.length).toBe(big.length)
  })

  it('closes every forward when the switch goes off and binds again when it is back on', async () => {
    const port = await devServer()
    const { host, mac } = rig([{ id: 'r1', port, label: '', title: '', sessionId: null, runId: null }])
    host.macRegistered(MAC)
    await until(() => macPortOf(mac, 'r1') !== null)
    const macPort = macPortOf(mac, 'r1') as number
    const hosts = await mac.setEnabled(BOX, false)
    expect(hosts[0]).toMatchObject({ enabled: false, forwards: [] })
    await until(() => host.forwardsOf('r1').length === 0)
    await expect(fetchText(macPort)).rejects.toThrow()
    await mac.setEnabled(BOX, true)
    await until(() => macPortOf(mac, 'r1') === macPort)
    expect((await fetchText(macPort)).status).toBe(200)
  })

  it('tears the forward down when the link drops and brings it back on the same number', async () => {
    const port = await devServer()
    const r = rig([{ id: 'r1', port, label: '', title: '', sessionId: null, runId: null }])
    r.host.macRegistered(MAC)
    await until(() => macPortOf(r.mac, 'r1') !== null)
    const macPort = macPortOf(r.mac, 'r1') as number
    r.drop()
    await until(() => r.mac.hosts()[0].forwards.length === 0)
    await expect(fetchText(macPort)).rejects.toThrow()
    r.up()
    await until(() => macPortOf(r.mac, 'r1') === macPort)
    expect((await fetchText(macPort)).body).toBe('hello from /')
  })

  it('closes the listener of a port the host no longer offers', async () => {
    const port = await devServer()
    const offers: ForwardedPort[] = [{ id: 'r1', port, label: '', title: '', sessionId: null, runId: null }]
    const r = rig(offers)
    r.host.macRegistered(MAC)
    await until(() => macPortOf(r.mac, 'r1') !== null)
    const macPort = macPortOf(r.mac, 'r1') as number
    offers.length = 0
    r.host.refresh()
    await until(() => r.mac.hosts()[0].forwards.length === 0)
    await expect(fetchText(macPort)).rejects.toThrow()
  })
})

describe("a forward's listener is let go only after what ran at it is cut off", () => {
  /** A Mac alone, its host's link answering nothing: enough to bind and close. */
  const lone = (release: (forward: { id: string; macPort: number }) => Promise<boolean | void>) => {
    const mac = new MacPortForwards({
      environmentId: MAC,
      link: () => ({ buffered: () => 0, request: async () => undefined as never }),
      hosts: () => [{ id: BOX, name: 'box', connected: true }],
      enabled: () => true,
      setEnabled: () => {},
      release,
      retryMs: 20,
      log: () => {}
    })
    cleanups.push(() => mac.shutdown())
    return mac
  }
  const dials = (port: number): Promise<boolean> =>
    new Promise((resolve) => {
      const s = connect({ host: '127.0.0.1', port })
      s.once('connect', () => (s.destroy(), resolve(true)))
      s.once('error', () => resolve(false))
    })
  const offer = async (): Promise<ForwardedPort> => ({ id: 'r1', port: await freedPort(), label: '', title: '', sessionId: 's1', runId: null })

  it('a port the host stops offering: the release is awaited while the number is still held and no longer offered to a look, then the number is free', async () => {
    const seen: { id: string; macPort: number; bound: boolean; held: number }[] = []
    let mac: MacPortForwards
    let letGo = (): void => {}
    mac = lone(async (forward) => {
      seen.push({ ...forward, bound: await dials(forward.macPort), held: mac.held().length })
      await new Promise<void>((resolve) => (letGo = resolve))
    })
    const port = await offer()
    await mac.onPorts(BOX, [port])
    expect(mac.held()).toEqual([{ id: `${BOX}-r1`, macPort: port.port, sessionId: 's1' }])
    const closing = mac.onPorts(BOX, [])
    await until(() => seen.length === 1)
    // Asked while the Mac still holds the number, with the forward already out of a look's reach.
    expect(seen[0]).toEqual({ id: `${BOX}-r1`, macPort: port.port, bound: true, held: 0 })
    expect(await dials(port.port)).toBe(true)
    letGo()
    await closing
    expect(await dials(port.port)).toBe(false)
  })

  /** Whether another program could take the number now. */
  const takes = (port: number): Promise<boolean> =>
    new Promise((resolve) => {
      const s = createServer()
      s.once('error', () => resolve(false))
      s.listen({ host: '127.0.0.1', port, exclusive: true }, () => s.close(() => resolve(true)))
    })
  /** What a connection to the number gets: 'closed' when it is ended with nothing sent. */
  const answer = (port: number): Promise<string> =>
    new Promise((resolve) => {
      const s = connect({ host: '127.0.0.1', port })
      s.once('error', () => resolve('refused'))
      s.once('close', () => resolve('closed'))
      s.once('data', () => resolve('data'))
    })

  it('a release that is not confirmed keeps the number: bound, answering nothing, asked again until it is confirmed', async () => {
    let confirmed: boolean | 'throws' = false
    let asked = 0
    const mac = lone(async () => {
      asked++
      if (confirmed === 'throws') throw new Error('no window')
      return confirmed
    })
    const port = await offer()
    await mac.onPorts(BOX, [port])
    mac.linkDown(BOX)
    await until(() => asked >= 1)
    await until(() => mac.held().length === 0)
    // Kept: nothing else can take it, and a connection to it is ended with nothing sent.
    expect(await takes(port.port)).toBe(false)
    expect(await answer(port.port)).toBe('closed')
    // A release that throws is no confirmation either.
    confirmed = 'throws'
    const before = asked
    await until(() => asked > before)
    expect(await takes(port.port)).toBe(false)
    // The same forward offered again while its old number is kept goes to another number.
    await mac.onPorts(BOX, [port])
    expect(mac.held()).toHaveLength(1)
    expect(mac.held()[0].macPort).not.toBe(port.port)
    // Confirmed at last: the number is let go.
    confirmed = true
    await until(() => asked > before + 1)
    let free = false
    for (let i = 0; i < 150 && !free; i++) {
      free = await takes(port.port)
      if (!free) await new Promise((r) => setTimeout(r, 20))
    }
    expect(free).toBe(true)
  })

  it('a list the host sends on its way back, while the teardown still waits on a release, is bound once the teardown is done', async () => {
    let letGo = (): void => {}
    let asked = 0
    const mac = lone(async () => {
      asked++
      await new Promise<void>((resolve) => (letGo = resolve))
    })
    const port = await offer()
    await mac.onPorts(BOX, [port])
    mac.linkDown(BOX)
    await until(() => asked === 1)
    // The link is back and the host offers its list again, the teardown still out.
    const again = mac.onPorts(BOX, [port])
    await new Promise((r) => setTimeout(r, 20))
    expect(mac.held()).toEqual([])
    letGo()
    await again
    expect(mac.held()).toEqual([{ id: `${BOX}-r1`, macPort: port.port, sessionId: 's1' }])
    expect(await dials(port.port)).toBe(true)
  })

  it('the link dropping waits for the release as a port leaving does', async () => {
    let asked = 0
    const mac = lone(async () => void asked++)
    const port = await offer()
    await mac.onPorts(BOX, [port])
    mac.linkDown(BOX)
    await until(() => asked === 1)
    await until(() => mac.held().length === 0)
    await new Promise((r) => setTimeout(r, 20))
    expect(await dials(port.port)).toBe(false)
  })
})

describe('LinkStream', () => {
  const pair = async (): Promise<[Socket, Socket]> => {
    const server = createServer({ allowHalfOpen: true })
    const port = await listenOn(server)
    const inner = new Promise<Socket>((r) => server.once('connection', r))
    const outer = connect({ port, host: '127.0.0.1', allowHalfOpen: true })
    const a = await inner
    cleanups.push(() => (a.destroy(), outer.destroy(), server.close()))
    return [a, outer]
  }

  it('writes frames in seq order whatever order they arrive in, then ends after the counted ones', async () => {
    const [local, far] = await pair()
    const stream = new LinkStream('s', local, { data: () => {}, close: () => {}, buffered: () => 0 })
    stream.pump()
    let got = ''
    far.on('data', (b) => (got += b))
    const ended = new Promise((r) => far.once('end', r))
    const b64 = (s: string) => Buffer.from(s).toString('base64')
    stream.remoteClose(3)
    stream.deliver(2, b64('c'))
    stream.deliver(0, b64('a'))
    stream.deliver(0, b64('dup'))
    stream.deliver(1, b64('b'))
    await ended
    expect(got).toBe('abc')
  })

  it('pauses the socket while the link is full and resumes when it drains', async () => {
    const [local, far] = await pair()
    let buffered = 0
    const frames: number[] = []
    const stream = new LinkStream('s', local, { data: (seq) => void frames.push(seq), close: () => {}, buffered: () => buffered })
    stream.pump()
    buffered = PORT_HIGH_WATER + 1
    far.write('one')
    await until(() => frames.length === 1)
    expect(stream.isPaused).toBe(true)
    far.write('two')
    await new Promise((r) => setTimeout(r, 60))
    expect(frames).toEqual([0])
    buffered = 0
    await until(() => frames.length === 2)
    expect(stream.isPaused).toBe(false)
  })

  it('pauses while too many acked sends are out', async () => {
    const [local, far] = await pair()
    const acks: (() => void)[] = []
    const stream = new LinkStream('s', local, {
      data: () => new Promise<void>((r) => acks.push(r)),
      close: () => {},
      buffered: () => 0
    })
    stream.pump()
    for (let i = 0; i < PORT_WINDOW_FRAMES; i++) {
      far.write(`f${i}`)
      await until(() => acks.length === i + 1)
    }
    expect(stream.isPaused).toBe(true)
    for (const a of acks.splice(0)) a()
    await until(() => !stream.isPaused)
  })

  it('tells the other side the count when the local socket ends, and the reason when it breaks', async () => {
    const [local, far] = await pair()
    const closes: [number, string | undefined][] = []
    const stream = new LinkStream('s', local, { data: () => {}, close: (seq, err) => void closes.push([seq, err]), buffered: () => 0 })
    stream.pump()
    far.write('x')
    far.end()
    await until(() => closes.length === 1)
    expect(closes[0]).toEqual([1, undefined])
    far.destroy()
    stream.finish('boom', true)
    expect(closes[1]).toEqual([1, 'boom'])
  })
})
