import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import type { ClientRequest } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { longUpload } from './longUpload'
import { CODEX_STREAM_HEADERS_MS, LONG_UPLOAD_BYTES, newTrace, Upstream, upstreamTrace, type UpstreamTrace } from './upstream'

/** The clock alone: Electron's request is a stand-in whose count of bytes that left moves when the test says so. */
class Out extends EventEmitter {
  headers: Record<string, string> = {}
  current = 0
  sent: Buffer | null = null
  aborted = 0
  constructor(readonly options: Record<string, unknown>) {
    super()
  }
  setHeader(name: string, value: string): void {
    this.headers[name] = value
  }
  getUploadProgress(): { active: boolean; started: boolean; current: number; total: number } {
    return { active: true, started: true, current: this.current, total: LONG_UPLOAD_BYTES }
  }
  end(body: Buffer): void {
    this.sent = body
  }
  abort(): void {
    this.aborted++
  }
  answer(statusCode: number, headers: Record<string, string | string[]> = {}, body = 'ok'): void {
    this.emit('response', Object.assign(Readable.from([Buffer.from(body)]), { statusCode, statusMessage: 'Said', headers }))
  }
}

const STREAM = 'https://chatgpt.com/backend-api/codex/responses'
const long = new Uint8Array(LONG_UPLOAD_BYTES)
let outs: Out[]
let fetched: string[]
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  outs = []
  fetched = []
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})
const upstream = (): Upstream =>
  new Upstream({
    chromiumFetch: async (url) => (fetched.push(url), new Response('')),
    chromiumRequest: (options) => {
      const out = new Out(options as Record<string, unknown>)
      outs.push(out)
      return out as unknown as ClientRequest
    }
  })
const settled = (): Promise<void> => new Promise((ok) => setImmediate(ok))
const start = async (init: RequestInit = {}, trace = newTrace()): Promise<{ end: { error?: unknown; response?: Response }; out: Out; trace: UpstreamTrace }> => {
  const end: { error?: unknown; response?: Response } = {}
  void upstreamTrace.run(trace, () => upstream().fetch(STREAM, { method: 'POST', body: long, ...init })).then((response) => (end.response = response), (error) => (end.error = error))
  await settled()
  return { end, out: outs[0], trace }
}

it('an upload that takes longer than the wait for headers lives while it leaves, and the provider then has the whole wait', async () => {
  const { end, out, trace } = await start()
  for (let i = 0; i < 30; i++) {
    out.current += 100_000
    await vi.advanceTimersByTimeAsync(60_000)
  }
  expect(end).toEqual({})
  expect(trace.leftAt).toBeGreaterThan(0)
  // The last growth was read one second after it.
  await vi.advanceTimersByTimeAsync(CODEX_STREAM_HEADERS_MS - 60_000)
  expect(end).toEqual({})
  await vi.advanceTimersByTimeAsync(1_000)
  expect(end.error).toMatchObject({ stage: 'headers', message: 'Upstream headers timed out after 300000 ms' })
  expect(out.aborted).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('an upload that stands still is cut after the wait, as before', async () => {
  const { end, out } = await start()
  out.current = 1_000_000
  await vi.advanceTimersByTimeAsync(1_000)
  await vi.advanceTimersByTimeAsync(CODEX_STREAM_HEADERS_MS - 1)
  expect(end).toEqual({})
  await vi.advanceTimersByTimeAsync(1)
  expect(end.error).toMatchObject({ stage: 'headers' })
  expect(out.aborted).toBe(1)
})

it("gives the answer as fetch does, and stops looking at its headers", async () => {
  const { end, out } = await start({ headers: { Authorization: 'Bearer one', 'Content-Encoding': 'zstd' } })
  expect(out.options).toMatchObject({ method: 'POST', url: STREAM, credentials: 'include', redirect: 'follow', cache: 'default' })
  expect(out.headers).toEqual({ authorization: 'Bearer one', 'content-encoding': 'zstd' })
  expect(out.sent?.byteLength).toBe(long.byteLength)
  out.answer(429, { 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'] }, '{"error":1}')
  await settled()
  // The body's own idle deadline is the only one left.
  expect(vi.getTimerCount()).toBe(1)
  expect(end.response).toMatchObject({ status: 429, statusText: 'Said' })
  expect(end.response!.headers.get('content-type')).toBe('application/json')
  expect(await end.response!.text()).toBe('{"error":1}')
  expect(vi.getTimerCount()).toBe(0)
})

it('leaves no timer after an error or an abort', async () => {
  const failed = await start()
  failed.out.emit('error', new Error('net::ERR_CONNECTION_RESET'))
  await settled()
  expect(failed.end.error).toMatchObject({ message: 'net::ERR_CONNECTION_RESET' })
  expect(vi.getTimerCount()).toBe(0)
  const stop = new AbortController()
  outs = []
  const stopped = await start({ signal: stop.signal })
  stop.abort(new Error('client hung up'))
  await settled()
  expect(stopped.end.error).toMatchObject({ message: 'client hung up' })
  expect(stopped.out.aborted).toBe(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('sends nothing for a signal that has already fired', async () => {
  const asked = vi.fn()
  await expect(longUpload(asked, STREAM, { method: 'POST', body: long, signal: AbortSignal.abort(new Error('client hung up')) }, () => {})).rejects.toThrow('client hung up')
  expect(asked).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('takes only the large sends of a Codex turn; the switch puts those back on fetch', async () => {
  const up = upstream()
  await up.fetch(STREAM, { method: 'POST', body: long.subarray(1) })
  await up.fetch(`${STREAM}/compact`, { method: 'POST', body: long })
  await up.fetch('https://api.meta.ai/v1/responses', { method: 'POST', body: long })
  vi.stubEnv('TEMP_CODE_LONG_UPLOADS', '0')
  await up.fetch(STREAM, { method: 'POST', body: long })
  expect(fetched).toHaveLength(4)
  expect(outs).toHaveLength(0)
})
