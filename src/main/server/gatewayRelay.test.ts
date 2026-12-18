import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterEach, expect, it, vi } from 'vitest'
import type { AccountsState, ChildEvent } from './gatewayWire'
import { PortControl } from './gatewayChild'
import { GatewayCore } from './gatewayCore'
import { Upstream } from './upstream'

/**
 * The relay between a CLI and the provider, through the real GatewayCore
 * over an Upstream whose provider is a stream this file writes: how a
 * request ends when its client hangs up, and that each chunk reaches the
 * client when it arrives.
 */
const state: AccountsState = { profiles: { 'claude-code': ['a'] }, pinned: { 'claude-code': 'a' }, reports: {}, out: [] }
const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
  vi.restoreAllMocks()
})
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** A gateway whose upstream answers every request with `body`, and the child events it raised. */
async function gatewayOver(
  body: (signal: AbortSignal | undefined) => ReadableStream<Uint8Array>,
  status = 200,
  accounts = state
): Promise<{ core: GatewayCore; events: ChildEvent[]; control: PortControl; sent: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-gateway-relay-'))
  const sent: string[] = []
  const upstream = new Upstream({
    chromiumFetch: async (_url, init) => {
      sent.push(String((init?.headers as Record<string, string> | undefined)?.authorization))
      return new Response(body(init?.signal ?? undefined), { status, headers: { 'content-type': 'text/event-stream' } })
    },
    pooled: () => false
  })
  configure({ dataDir: dir, fetch: upstream.fetch, secrets: { mode: 'fileKey' } })
  const events: ChildEvent[] = []
  const control = new PortControl({ call: () => Promise.reject(new Error('no control RPC expected')) }, (e) => events.push(e), accounts)
  vi.spyOn(control, 'credentialFor').mockResolvedValue({ authorization: 'Bearer test' })
  const core = new GatewayCore({ control, tls: null })
  await core.listen()
  cleanups.push(async () => {
    await core.close()
    await upstream.destroy()
    rmSync(dir, { recursive: true, force: true })
  })
  return { core, events, control, sent }
}

/** A provider stream: one SSE event every `everyMs`, `count` of them (forever when null); `cancelled` once its reader goes. */
function ticking(everyMs: number, count: number | null): { stream: (signal?: AbortSignal) => ReadableStream<Uint8Array>; cancelled: () => boolean } {
  let cancelled = false
  return {
    cancelled: () => cancelled,
    stream: (signal) => {
      let timer: ReturnType<typeof setInterval> | undefined
      let n = 0
      signal?.addEventListener('abort', () => {
        cancelled = true
        clearInterval(timer)
      })
      return new ReadableStream({
        start(controller) {
          timer = setInterval(() => {
            controller.enqueue(new TextEncoder().encode(`event: content_block_delta\ndata: {"n":${n}}\n\n`))
            if (count !== null && ++n >= count) {
              clearInterval(timer)
              controller.close()
            }
          }, everyMs)
        },
        cancel() {
          cancelled = true
          clearInterval(timer)
        }
      })
    }
  }
}

const requestEvents = (events: ChildEvent[], phase: 'start' | 'end'): ChildEvent[] =>
  events.filter((e) => e.e === 'request' && e.phase === phase)

it('20 deltas 50 ms apart reach the client as they arrive, spread over a second, never held and sent together', async () => {
  const provider = ticking(50, 20)
  const { core, events } = await gatewayOver(provider.stream)
  const response = await fetch(`${core.url('claude')}/~t=cadence-test;a=a/v1/messages`, { method: 'POST', body: '{}' })
  const reader = response.body!.getReader()
  const arrivals: { at: number; deltas: number }[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    arrivals.push({ at: Date.now(), deltas: new TextDecoder().decode(value).split('content_block_delta').length - 1 })
  }
  expect(arrivals.reduce((n, a) => n + a.deltas, 0)).toBe(20)
  // One read per delta, give or take a timer that fired late and joined two.
  expect(arrivals.length).toBeGreaterThanOrEqual(16)
  expect(Math.max(...arrivals.map((a) => a.deltas))).toBeLessThanOrEqual(2)
  expect(arrivals.at(-1)!.at - arrivals[0].at).toBeGreaterThanOrEqual(800)
  expect(requestEvents(events, 'end')).toHaveLength(1)
})

it('counts one dispatch and first byte per request, including unscoped requests', async () => {
  const { core, events } = await gatewayOver(() => new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([65]))
      controller.enqueue(new Uint8Array([66]))
      controller.close()
    }
  }))
  for (const path of ['/~t=one;a=a/v1/messages', '/v1/messages', '/~t=one;a=a/v1/messages/count_tokens']) {
    const response = await fetch(`${core.url('claude')}${path}`, { method: 'POST', body: '{}' })
    expect(await response.text()).toBe('AB')
  }
  expect(core.takeTimings()).toMatchObject({ n: 3, out: { n: 3 }, byte: { n: 3 } })
  expect(core.takeTimings()).toBeNull()
  expect(events.flatMap((e) => e.e === 'send-timing' ? [e.info.phase] : [])).toEqual(['gateway-dispatch', 'first-byte'])
})

it('a client that hangs up mid-answer ends its request at once and cancels the upstream, with no network record', async () => {
  const provider = ticking(20, null)
  const { core, events } = await gatewayOver(provider.stream)
  const url = new URL(`${core.url('claude')}/~t=hangup-test;a=a/v1/messages`)
  await new Promise<void>((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, path: url.pathname, method: 'POST' }, (res) => {
      res.once('data', () => {
        // The CLI's Stop: the socket goes with the answer still streaming.
        req.destroy()
        resolve()
      })
    })
    req.on('error', () => {})
    req.once('error', reject)
    req.end('{}')
  })
  expect(requestEvents(events, 'start')).toHaveLength(1)
  // The provider keeps streaming; before, core's relay waited for a 'drain' that never came and the request never ended.
  for (let i = 0; i < 50 && requestEvents(events, 'end').length === 0; i++) await sleep(10)
  expect(requestEvents(events, 'end')).toEqual([{ e: 'request', phase: 'end', info: expect.objectContaining({ thread: 'hangup-test' }) }])
  for (let i = 0; i < 50 && !provider.cancelled(); i++) await sleep(10)
  expect(provider.cancelled()).toBe(true)
  // A hang-up is the client's word, not a provider failure.
  expect(events.filter((e) => e.e === 'network' || e.e === 'error')).toEqual([])
})

it("core's no-sign-in 503 tells the CLI not to retry; a provider's own 503 passes as it came", async () => {
  const { core, control } = await gatewayOver(() => new ReadableStream({ start: (c) => c.close() }))
  // the vault has no account to spend an unscoped request from, nor the thread's, and the host has none to name
  vi.spyOn(control, 'credentialFor').mockResolvedValue(null)
  vi.spyOn(control, 'onNoCredential').mockResolvedValue(null)
  for (const path of ['/v1/messages', '/~t=nosign;a=a/v1/messages']) {
    const response = await fetch(`${core.url('claude')}${path}`, { method: 'POST', body: '{}' })
    expect(response.status).toBe(503)
    expect(response.headers.get('x-should-retry')).toBe('false')
    expect(((await response.json()) as { error: { message: string } }).error.message).toMatch(/no usable sign-in/)
  }

  const provider = await gatewayOver(
    () => new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('{"type":"error","error":{"type":"api_error"}}')), c.close()) }),
    503
  )
  const upstream = await fetch(`${provider.core.url('claude')}/~t=up503;a=a/v1/messages`, { method: 'POST', body: '{}' })
  expect(upstream.status).toBe(503)
  expect(upstream.headers.get('x-should-retry')).toBeNull()
  expect(await upstream.text()).toContain('api_error')
})

/** Two accounts of a service where `a` has no credential in the vault (no 401, no expired report says so) and `b` has one. */
async function deadA(serviceId: 'claude-code' | 'codex' = 'claude-code'): Promise<{ core: GatewayCore; control: PortControl; sent: string[]; lacked: string[]; kill: (account: string) => void }> {
  const two: AccountsState = { profiles: { [serviceId]: ['a', 'b'] }, pinned: { [serviceId]: 'a' }, reports: {}, out: [] }
  const g = await gatewayOver(() => new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('ok')), c.close()) }), 200, two)
  const dead = new Set(['a'])
  vi.spyOn(g.control, 'credentialFor').mockImplementation(async (_service, account) => (dead.has(account ?? 'a') ? null : { authorization: `Bearer ${account}` }))
  // The host's side (index.ts `onNoCredential`): the account goes out, and the pick is the other one.
  const lacked: string[] = []
  vi.spyOn(g.control, 'onNoCredential').mockImplementation(async (info) => {
    lacked.push(info.account)
    return info.account === 'a' ? 'b' : 'a'
  })
  return { core: g.core, control: g.control, sent: g.sent, lacked, kill: (account) => void dead.add(account) }
}

it('an unpinned thread whose account has no credential moves to one that has and gets its answer', async () => {
  const { core, sent, lacked } = await deadA()
  const response = await fetch(`${core.url('claude')}/~t=moves;a=a/v1/messages`, { method: 'POST', body: '{"model":"claude-opus-5-5"}' })
  expect(response.status).toBe(200)
  expect(await response.text()).toBe('ok')
  expect(lacked).toEqual(['a'])
  expect(sent).toEqual(['Bearer b'])
})

it('a Codex thread moves the same way', async () => {
  const { core, sent, lacked } = await deadA('codex')
  const response = await fetch(`${core.url('codex')}/~t=cx;a=a/v1/responses`, { method: 'POST', body: '{"model":"gpt-6.3-astra"}' })
  expect(response.status).toBe(200)
  expect(lacked).toEqual(['a'])
  expect(sent).toEqual(['Bearer b'])
})

it('a pinned thread whose account has no credential stays put and stops with the card, told not to retry', async () => {
  const { core, sent, lacked } = await deadA()
  const response = await fetch(`${core.url('claude')}/~t=pinned;a=a;pin=1/v1/messages`, { method: 'POST', body: '{}' })
  expect(response.status).toBe(503)
  expect(response.headers.get('x-should-retry')).toBe('false')
  expect(((await response.json()) as { error: { message: string } }).error.message).toMatch(/no usable sign-in/)
  // never moved, never marked: a pin is his choice of account
  expect(lacked).toEqual([])
  expect(sent).toEqual([])
})

it('with every account dead an unpinned thread tries each once and stops with one refusal', async () => {
  const t = await deadA()
  t.kill('b')
  const response = await fetch(`${t.core.url('claude')}/~t=alldead;a=a/v1/messages`, { method: 'POST', body: '{}' })
  expect(response.status).toBe(503)
  expect(response.headers.get('x-should-retry')).toBe('false')
  expect(((await response.json()) as { error: { message: string } }).error.message).toMatch(/no usable sign-in/)
  // a, then b; b's pick names a again, already tried: no third try, no loop
  expect(t.lacked).toEqual(['a', 'b'])
  expect(t.sent).toEqual([])
})

it('a host that cannot answer leaves the refusal as one 503 the CLI does not retry, never a 500', async () => {
  const t = await deadA()
  vi.spyOn(t.control, 'onNoCredential').mockRejectedValue(new Error('main did not answer in 30 s'))
  const response = await fetch(`${t.core.url('claude')}/~t=hostdown;a=a/v1/messages`, { method: 'POST', body: '{}' })
  expect(response.status).toBe(503)
  expect(response.headers.get('x-should-retry')).toBe('false')
  expect(t.sent).toEqual([])
})
