import { createHash } from 'node:crypto'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createSecureServer, type ClientHttp2Stream, type ServerHttp2Stream } from 'node:http2'
import type { AddressInfo, Server, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { Pool, type Dispatcher } from 'undici'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PortControl } from './gatewayChild'
import { GatewayCore } from './gatewayCore'
import type { AccountsState } from './gatewayWire'
import { makeCertificate, readTlsDir, type TlsMaterial } from './tls'
import { newTrace, Upstream, upstreamTrace } from './upstream'

const MB = 1024 * 1024
/** Several reads long; the server has sent all of it when it resets the stream. */
const ANSWER = 'refused '.repeat(7_000)
const closers: (() => Promise<void> | void)[] = []
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const close of closers.splice(0)) await close()
})

const upstream = (more: Partial<ConstructorParameters<typeof Upstream>[0]> = {}): Upstream => {
  const up = new Upstream({ chromiumFetch: () => Promise.reject(new Error('not this path')), pooled: () => true, ...more })
  closers.unshift(() => up.destroy())
  return up
}
const post = (up: Upstream, url: string, body: Uint8Array<ArrayBuffer> | string): Promise<Response> => up.fetch(url, { method: 'POST', headers: { authorization: 'Bearer one' }, body })

/** The clock alone: the pool is a hand that takes a piece of the body when the test says so. */
describe('the wait for headers while a body leaves', () => {
  const start = (bytes: number) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let pieces: AsyncIterator<Uint8Array> | undefined
    vi.spyOn(Pool.prototype, 'dispatch').mockImplementation((opts) => {
      pieces = (opts.body as unknown as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]()
      return true
    })
    const end: { stage?: string; at?: number } = {}
    const t0 = Date.now()
    void post(upstream(), 'http://127.0.0.1:50000/v1/messages', new Uint8Array(bytes)).catch((e: { stage?: string }) => Object.assign(end, { stage: e.stage ?? String(e), at: Date.now() - t0 }))
    return {
      end,
      take: async (afterMs: number) => {
        while (!pieces) await new Promise((ok) => setImmediate(ok))
        await vi.advanceTimersByTimeAsync(afterMs)
        return pieces.next()
      }
    }
  }

  it('starts again with each piece: 50 s a piece is no timeout, and 60 s after the last one is', async () => {
    const { end, take } = start(MB)
    let bytes = 0
    for (let i = 0; i < 7; i++) bytes += ((await take(i ? 50_000 : 0)).value as Uint8Array | undefined)?.byteLength ?? 0
    expect(bytes).toBe(MB)
    expect(end).toEqual({})
    await vi.advanceTimersByTimeAsync(59_999)
    expect(end).toEqual({})
    await vi.advanceTimersByTimeAsync(1)
    expect(end).toEqual({ stage: 'headers', at: 360_000 })
  })

  it('ends an upload that stands still 60 s after the last piece that left', async () => {
    const { end, take } = start(MB)
    for (const ms of [0, 30_000, 30_000]) await take(ms)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(end).toEqual({ stage: 'headers', at: 120_000 })
  })

  it('keeps the total of 10 minutes over an upload that never stops moving', async () => {
    const { end, take } = start(4 * MB)
    for (let i = 0; i <= 12; i++) await take(i ? 50_000 : 0)
    expect(end).toEqual({ stage: 'total', at: 600_000 })
  })
})

describe('on a real connection', () => {
  let dir: string
  let tls: TlsMaterial
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tc-upload-'))
    await makeCertificate(join(dir, 'tls'), 'Upload Test CA')
    tls = readTlsDir(join(dir, 'tls'), 'app')!
  }, 30_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  /** A server that takes nothing of a body posted to `/held` until `open()`; any other path is answered at once. */
  async function host(protocol: 'http/1.1' | 'h2') {
    let open!: () => void
    const opened = new Promise<void>((ok) => (open = ok))
    const got = { hash: '', length: '', chunked: false, connections: 0, open: 0, read: 0 }
    const h = { url: '', open, got, refuse: null as { auth: string; status: number } | null, refused: 0, mute: false }
    const on = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      req.on('error', () => {})
      res.on('error', () => {})
      if (req.url === '/' && h.mute) return
      if (req.url === '/refused') {
        // In full, and the stream reset at once: nothing of the body is read.
        res.writeHead(429)
        return void res.end(ANSWER, () => (res as unknown as { stream: ServerHttp2Stream }).stream.close(0))
      }
      if (req.url === '/slow') {
        // An answer that began before the rest of the test and ends when it says so.
        req.resume()
        res.write('begun ')
        await opened
        return void res.end('ended')
      }
      if (h.refuse && req.headers.authorization === h.refuse.auth) {
        h.refused++
        const reset = String(Math.floor(Date.now() / 1000) + 3_600)
        res.writeHead(h.refuse.status, { 'content-type': 'application/json', ...(h.refuse.status === 429 ? { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-representative-claim': 'five_hour', 'anthropic-ratelimit-unified-reset': reset } : {}) })
        return void res.end('{"error":{"type":"refused"}}')
      }
      if (!req.url?.endsWith('/held')) {
        for await (const chunk of req) got.read += (chunk as Buffer).length
        return void res.end('small')
      }
      got.length = String(req.headers['content-length'])
      got.chunked = 'transfer-encoding' in req.headers
      await opened
      const hash = createHash('sha256')
      for await (const chunk of req) hash.update(chunk as Buffer)
      got.hash = hash.digest('hex')
      res.end('whole')
    }
    if (protocol === 'h2') vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0')
    const listener = (req: unknown, res: unknown): void => void on(req as IncomingMessage, res as ServerResponse).catch(() => {})
    // Room for every body on the server's side: the limit under test is the client's.
    const server = (protocol === 'h2' ? createSecureServer({ key: tls.key, cert: tls.cert, maxSessionMemory: 1_000 }, listener) : createServer(listener)) as unknown as Server
    const sockets = new Set<Socket>()
    server.on(protocol === 'h2' ? 'secureConnection' : 'connection', (s: Socket) => {
      got.connections++
      got.open++
      s.on('close', () => got.open--)
      sockets.add(s)
      s.on('error', () => {})
    })
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
    closers.push(async () => {
      for (const s of sockets) s.destroy()
      await new Promise<void>((ok) => server.close(() => ok()))
    })
    h.url = `${protocol === 'h2' ? 'https' : 'http'}://127.0.0.1:${(server.address() as AddressInfo).port}`
    return h
  }
  /** How many bytes of each body the connection has asked for so far. */
  const countAsked = (): { bytes: number } => {
    const asked = { bytes: 0 }
    const dispatch = Pool.prototype.dispatch
    vi.spyOn(Pool.prototype, 'dispatch').mockImplementation(function (this: Pool, opts, handler) {
      const body = opts.body as unknown as AsyncIterable<Uint8Array> | null
      const counted = async function* (): AsyncGenerator<Uint8Array> {
        for await (const piece of body!) {
          asked.bytes += piece.byteLength
          yield piece
        }
      }
      return dispatch.call(this, body ? { ...opts, body: counted() as unknown as Dispatcher.DispatchOptions['body'] } : opts, handler)
    })
    return asked
  }
  /** Once nothing more is asked for: over a body far larger than any socket's buffer, that is the wait for a drain. */
  const settled = async (asked: { bytes: number }): Promise<number> => {
    for (let last = -1; last !== asked.bytes; ) {
      last = asked.bytes
      await new Promise((ok) => setTimeout(ok, 250))
    }
    return asked.bytes
  }

  it.each(['http/1.1', 'h2'] as const)('%s asks for the next piece only when the last has drained, and the body arrives whole', async (protocol) => {
    const h = await host(protocol)
    const asked = countAsked()
    const body = new Uint8Array(64 * MB).fill(7).map((v, i) => (i % 4_093) & 255 ^ v)
    const trace = newTrace()
    const answer = upstreamTrace.run(trace, () => post(upstream(), `${h.url}/held`, body))
    while (!asked.bytes) await new Promise((ok) => setTimeout(ok, 5))
    expect(await settled(asked)).toBeLessThan(body.length)
    h.open()
    expect(await (await answer).text()).toBe('whole')
    expect(h.got).toMatchObject({ hash: createHash('sha256').update(body).digest('hex'), length: String(body.length), chunked: false, connections: 1 })
    expect(trace.protocol).toBe(protocol === 'h2' ? 'h2' : 'http')
  }, 20_000)

  it('h2: a small call is answered while a history of 30 MB waits on the same connection', async () => {
    // Whole, the body sat in Node's session, over whose 10 MB (maxSessionMemory) each answer that came was thrown away:
    // "fetch failed", NGHTTP2_ENHANCE_YOUR_CALM, and the CLI sent its own history again.
    const h = await host('h2')
    const up = upstream()
    expect(await (await post(up, `${h.url}/small`, '{}')).text()).toBe('small')
    await new Promise((ok) => setImmediate(ok))
    const asked = countAsked()
    const large = post(up, `${h.url}/held`, new Uint8Array(30 * MB))
    while (!asked.bytes) await new Promise((ok) => setTimeout(ok, 5))
    for (let i = 0; i < 5; i++) expect(await (await post(up, `${h.url}/small`, '{}')).text()).toBe('small')
    // Nor does the one that stands still hold up another history.
    const asBefore = h.got.read
    expect(await (await post(up, `${h.url}/taken`, new Uint8Array(12 * MB))).text()).toBe('small')
    expect(h.got.read - asBefore).toBe(12 * MB)
    h.open()
    expect(await (await large).text()).toBe('whole')
    expect(h.got.connections).toBe(1)
  }, 20_000)

  it.each(['http/1.1', 'h2'] as const)('%s: a cancelled call asks for no more of its body, and the pool goes on', async (protocol) => {
    const h = await host(protocol)
    const asked = countAsked()
    const up = upstream()
    const stop = new AbortController()
    const cut = up.fetch(`${h.url}/held`, { method: 'POST', headers: { authorization: 'Bearer one' }, body: new Uint8Array(64 * MB), signal: stop.signal })
    while (!asked.bytes) await new Promise((ok) => setTimeout(ok, 5))
    await settled(asked)
    stop.abort(new Error('he pressed Stop'))
    await expect(cut).rejects.toThrow('he pressed Stop')
    const before = asked.bytes
    h.open()
    expect(await settled(asked)).toBeLessThanOrEqual(before + 128 * 1024)
    expect(await (await post(up, `${h.url}/small`, '{}')).text()).toBe('small')
  }, 20_000)

  it.each([401, 429] as const)('a %s sends the whole body again under the next account, through the real gateway', async (status) => {
    const h = await host('h2')
    const up = upstream({ rewrite: (url) => url.replace('https://api.anthropic.com', h.url) })
    configure({ dataDir: join(dir, 'aliax'), fetch: up.fetch, secrets: { mode: 'fileKey' } })
    const state: AccountsState = { profiles: { 'claude-code': ['a', 'b'] }, pinned: { 'claude-code': 'a' }, reports: {}, out: [] }
    const control = new PortControl({ call: () => Promise.reject(new Error('no control RPC expected')) }, () => {}, state)
    vi.spyOn(control, 'credentialFor').mockImplementation(async (_service, account) => ({ authorization: `Bearer ${account}` }))
    vi.spyOn(control, 'substitute').mockResolvedValue(null)
    vi.spyOn(control, 'onUnauthorized').mockResolvedValue('b')
    vi.spyOn(control, 'pickNext').mockResolvedValue('b')
    const core = new GatewayCore({ control, tls: null })
    await core.listen()
    closers.push(() => core.close())
    h.refuse = { auth: 'Bearer a', status }
    h.open()
    const body = JSON.stringify({ model: 'claude-opus-5-6', messages: [{ role: 'user', content: 'history '.repeat(MB) }] })
    const res = await fetch(`http://127.0.0.1:${core.status().port}/claude/~t=T${status};a=a/v1/messages/held`, { method: 'POST', body })
    expect([res.status, await res.text()]).toEqual([200, 'whole'])
    expect(h.refused).toBe(1)
    expect(h.got.hash).toBe(createHash('sha256').update(body).digest('hex'))
  }, 20_000)

  it('h2: a refusal is read whole by a slow reader, and refused histories leave no stream behind', async () => {
    const h = await host('h2')
    const up = upstream()
    const streams: ClientHttp2Stream[] = []
    const seen = (message: unknown): void => void streams.push((message as { stream: ClientHttp2Stream }).stream)
    subscribe('http2.client.stream.created', seen)
    closers.push(() => void unsubscribe('http2.client.stream.created', seen))
    const refused = (): Promise<Response> => post(up, `${h.url}/refused`, new Uint8Array(MB))
    let slow = ''
    const words = new TextDecoder()
    for await (const chunk of (await refused()).body as unknown as AsyncIterable<Uint8Array>) {
      slow += words.decode(chunk, { stream: true })
      await new Promise((ok) => setTimeout(ok, 30))
    }
    expect(slow).toBe(ANSWER)
    // One that Node closes and never destroys keeps its body for as long as the connection lives.
    for (let i = 0; i < 5; i++) expect(await (await refused()).text()).toBe(ANSWER)
    expect([streams.length, h.got.connections]).toEqual([6, 1])
    await vi.waitFor(() => expect(streams.filter((s) => !s.destroyed)).toEqual([]))
    for (let i = 0; i < 100; i++) expect(await (await refused()).text()).toBe(ANSWER)
    expect(await (await post(up, `${h.url}/small`, '{}')).text()).toBe('small')
  }, 20_000)

  it('h2: 200 calls cut short cost no later answer: another connection takes over before the lost bytes fill one', async () => {
    const h = await host('h2')
    const up = upstream()
    const slow = await post(up, `${h.url}/slow`, '{}')
    const asked = countAsked()
    const cut = async (): Promise<void> => {
      const stop = new AbortController()
      const before = asked.bytes
      const call = up.fetch(`${h.url}/held`, { method: 'POST', headers: { authorization: 'Bearer one' }, body: new Uint8Array(4 * MB), signal: stop.signal })
      while (asked.bytes === before) await new Promise((ok) => setImmediate(ok))
      stop.abort(new Error('cut'))
      await expect(call).rejects.toThrow('cut')
    }
    // 192 kB each, 2 MB in all: the eleventh is the one too many.
    for (let i = 0; i < 10; i++) await cut()
    expect(await (await post(up, `${h.url}/small`, '{}')).text()).toBe('small')
    expect(h.got.connections).toBe(1)
    await cut()
    await vi.waitFor(() => expect(h.got.connections).toBe(2))
    await vi.waitFor(() => expect(up.status()[0].free).toBe(1))
    const ten = await Promise.all(Array.from({ length: 10 }, async () => (await post(up, `${h.url}/small`, '{}')).text()))
    expect(ten).toEqual(Array(10).fill('small'))
    expect(h.got.connections).toBe(2)
    for (let i = 11; i < 200; i++) await cut()
    for (let i = 0; i < 5; i++) expect(await (await post(up, `${h.url}/small`, '{}')).text()).toBe('small')
    // The answer that ran on the first connection all the while is whole, and then that connection closes.
    expect(h.got.open).toBeGreaterThan(1)
    h.open()
    expect(await slow.text()).toBe('begun ended')
    await vi.waitFor(() => expect(h.got.open).toBe(1), 5_000)
  }, 20_000)

  it('h2: counts what the clock cut as it counts a Stop', async () => {
    const h = await host('h2')
    const up = upstream({ headersTimeoutMs: 400 })
    await post(up, `${h.url}/small`, '{}').then((r) => r.text())
    await new Promise((ok) => setImmediate(ok))
    // Eleven pieces of 192 kB are over the 2 MB at which another connection takes over.
    const cut = await Promise.allSettled(Array.from({ length: 11 }, () => post(up, `${h.url}/held`, new Uint8Array(MB))))
    expect(cut.map((c) => c.status === 'rejected' && String(c.reason))).toEqual(Array(11).fill(expect.stringContaining('headers')))
    await vi.waitFor(() => expect(h.got.connections).toBe(2))
  }, 20_000)

  it('h2: takes over all the same when the new connection gives no answer', async () => {
    const h = await host('h2')
    const up = upstream()
    expect(await (await post(up, `${h.url}/small`, '{}')).text()).toBe('small')
    h.mute = true
    for (let i = 0; i < 100; i++) {
      const stop = new AbortController()
      const call = up.fetch(`${h.url}/held`, { method: 'POST', headers: { authorization: 'Bearer one' }, body: new Uint8Array(4 * MB), signal: stop.signal })
      await new Promise((ok) => setTimeout(ok, 5))
      stop.abort(new Error('cut'))
      await expect(call).rejects.toThrow('cut')
    }
    for (let i = 0; i < 5; i++) expect(await (await post(up, `${h.url}/small`, '{}')).text()).toBe('small')
  }, 20_000)

  it('a failed fetch names its code', async () => {
    const h = await host('http/1.1')
    await closers.pop()!()
    await expect(post(upstream(), h.url, 'x')).rejects.toThrow(/^fetch failed \(ECONNREFUSED\)$/)
  })
})
