import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterEach, expect, it, vi } from 'vitest'
import { PortControl } from './gatewayChild'
import { GatewayCore } from './gatewayCore'
import type { AccountsState, ChildEvent } from './gatewayWire'
import { GzipBodies } from './gzipBodies'
import { ModelCallLog, callLine, type ModelCall } from './modelCalls'
import { Upstream, newTrace, upstreamTrace, type UpstreamTrace } from './upstream'

const closers: (() => Promise<void> | void)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of closers.splice(0).reverse()) await close()
})

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tc-model-calls-'))
  closers.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** The real gateway over the real pool, before an API that answers `status` after `waitMs`. */
async function gateway(answer: (auth: string, encoding: string) => [number, string], waitMs = 0) {
  const server = createServer(async (req, res) => {
    for await (const _ of req);
    if (waitMs) await new Promise((ok) => setTimeout(ok, waitMs))
    const [status, text] = answer(String(req.headers.authorization), String(req.headers['content-encoding'] ?? 'plain'))
    const reset = String(Math.floor(Date.now() / 1000) + 3_600)
    const limit = status === 429 ? { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-representative-claim': 'five_hour', 'anthropic-ratelimit-unified-reset': reset } : {}
    res.writeHead(status, { 'content-type': 'application/json', ...limit }).end(text)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  closers.push(() => new Promise<void>((ok) => void (server.closeAllConnections(), server.close(() => ok()))))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const up = new Upstream({ chromiumFetch: () => Promise.reject(new Error('not this path')), pooled: () => true, gzip: new GzipBodies(() => {}), rewrite: (u) => u.replace('https://api.anthropic.com', url) })
  closers.push(() => up.destroy())
  configure({ dataDir: folder(), fetch: up.fetch, secrets: { mode: 'fileKey' } })
  const state: AccountsState = { profiles: { 'claude-code': ['a', 'b'] }, pinned: { 'claude-code': 'a' }, reports: {}, out: [] }
  const events: ChildEvent[] = []
  const control = new PortControl({ call: () => Promise.reject(new Error('no control RPC expected')) }, (e) => events.push(e), state)
  vi.spyOn(control, 'credentialFor').mockImplementation(async (_service, account) => ({ authorization: `Bearer ${account}` }))
  vi.spyOn(control, 'substitute').mockResolvedValue(null)
  vi.spyOn(control, 'pickNext').mockResolvedValue('b')
  const core = new GatewayCore({ control, tls: null })
  await core.listen()
  closers.push(() => core.close())
  const send = async (body: string, path = '/v1/messages'): Promise<number> => {
    const res = await fetch(`${core.url('claude')}/~t=private-thread;a=a${path}`, { method: 'POST', body })
    await res.text()
    return res.status
  }
  return { send, calls: () => events.flatMap((e) => (e.e === 'model-call' ? [e.call] : [])) }
}

const history = JSON.stringify({ model: 'claude-opus-5-6', messages: [{ role: 'user', content: 'a private word '.repeat(20_000) }] })

it('one call, one line: its sizes, its waits and whether the connection was new', async () => {
  const g = await gateway(() => [200, 'ok'], 60)
  await g.send(history)
  await g.send('{"model":"claude-haiku-5-5"}')
  await g.send('{}', '/v1/messages/count_tokens')
  await vi.waitFor(() => expect(g.calls()).toHaveLength(2))
  const [large, small] = g.calls() as [ModelCall, ModelCall]
  expect(large).toMatchObject({ model: 'claude-opus-5-6', status: 200, sends: 1, body: history.length, gzip: 'yes', conn: 'new', proto: 'http' })
  expect(large.sent).toBeLessThan(history.length / 2)
  expect(large.zipMs).toBeGreaterThan(0)
  expect(large.firstMs).toBeGreaterThanOrEqual(55)
  expect(large.leftMs).toBeLessThan(large.firstMs!)
  // What a call names in its body counts, not the model its thread was started on.
  expect(small).toMatchObject({ model: 'claude-haiku-5-5', body: 28, sent: 28, gzip: 'no', zipMs: null, conn: 'reused' })
})

it('a refused encoding and another account show as sends, with the last one in the numbers', async () => {
  const refuses = await gateway((_auth, encoding) => (encoding === 'gzip' ? [400, 'request_body_encoding_unsupported'] : [200, 'ok']))
  expect(await refuses.send(history)).toBe(200)
  await vi.waitFor(() => expect(refuses.calls()).toMatchObject([{ status: 200, sends: 2, gzip: 'refused', sent: history.length, zipMs: null }]))
  await refuses.send(history)
  await vi.waitFor(() => expect(refuses.calls()[1]).toMatchObject({ sends: 1, gzip: 'no' }))

  const limited = await gateway((auth) => (auth === 'Bearer a' ? [429, '{"error":{"type":"rate_limit_error"}}'] : [200, 'ok']))
  expect(await limited.send(history)).toBe(200)
  await vi.waitFor(() => expect(limited.calls()).toMatchObject([{ status: 200, sends: 2, gzip: 'yes' }]))
})

it('a late byte of an earlier send is not the first byte of the next', async () => {
  const streams: ReadableStreamDefaultController<Uint8Array>[] = []
  const up = new Upstream({ chromiumFetch: async () => new Response(new ReadableStream<Uint8Array>({ start: (c) => void streams.push(c) })), pooled: () => false })
  closers.push(() => up.destroy())
  const trace: UpstreamTrace = { ...newTrace(), dispatch: () => {} }
  const send = (): Promise<Response> => upstreamTrace.run(trace, () => up.fetch('https://api.anthropic.com/v1/messages', { method: 'POST', body: 'x' }))
  const first = (await send()).body!.getReader()
  const second = (await send()).body!.getReader()
  streams[0]!.enqueue(new Uint8Array([1]))
  await first.read()
  expect(trace).toMatchObject({ sends: 2, firstByteAt: undefined })
  streams[1]!.enqueue(new Uint8Array([2]))
  await second.read()
  expect(trace.firstByteAt).toBeGreaterThanOrEqual(trace.sentAt!)
})

it('the line holds numbers alone: no thread, no account, no words', async () => {
  const g = await gateway(() => [200, 'ok'])
  await g.send(history)
  await vi.waitFor(() => expect(g.calls()).toHaveLength(1))
  const line = callLine('mac', g.calls()[0]!)
  expect(line).toMatch(/^on=mac model=claude-opus-5-6 status=200 sends=1 body=\d+ sent=\d+ gzip=yes zip=\d+ left=\d+ first=\d+ conn=new proto=http$/)
  // A body can name any model it likes: one word of it is kept, at 80 letters.
  expect(callLine('mac', { ...g.calls()[0]!, model: 'x y\nz'.padEnd(200, 'w') })).toMatch(/ model=x_y_zw{75} status=/)
})

it('the log turns over once and a folder it cannot write costs nothing', async () => {
  const dir = folder()
  const call: ModelCall = { model: 'm', status: 200, sends: 1, body: 1, sent: 1, gzip: 'no', zipMs: null, leftMs: 0, firstMs: 9, conn: 'reused', proto: 'h2' }
  const log = new ModelCallLog(dir, 'box', 200)
  for (let i = 0; i < 4; i++) log.write({ ...call, body: i })
  await log.flush()
  const bodies = (name: string): string[] => [...readFileSync(join(dir, name), 'utf8').matchAll(/ body=(\d)/g)].map((m) => m[1]!)
  expect([bodies('model-calls.log.1'), bodies('model-calls.log')]).toEqual([['0', '1'], ['2', '3']])
  const broken = new ModelCallLog('/dev/null/none', 'box')
  broken.write(call)
  await expect(broken.flush()).resolves.toBeUndefined()
})
