import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { configure } from 'aliax-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PortControl } from './gatewayChild'
import { GatewayCore } from './gatewayCore'
import { seamsFromEnv } from './gatewayHost'
import type { AccountsState } from './gatewayWire'
import { GzipBodies } from './gzipBodies'
import { Upstream } from './upstream'

const closers: (() => Promise<void> | void)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of closers.splice(0).reverse()) await close()
})

interface Got { encoding: string; length: number; bytes: number; chunked: boolean; auth: string; text: string }
const UNSUPPORTED = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'no', details: { error_code: 'request_body_encoding_unsupported' } } })

/** A server that keeps what came, unpacked, and answers as `answer` says (200 `ok` by default). */
async function api(answer: (got: Got) => [number, string] = () => [200, 'ok']) {
  const got: Got[] = []
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part as Buffer)
    const raw = Buffer.concat(parts)
    const encoding = String(req.headers['content-encoding'] ?? 'plain')
    const one = { encoding, length: Number(req.headers['content-length']), bytes: raw.length, chunked: 'transfer-encoding' in req.headers, auth: String(req.headers.authorization), text: (encoding === 'gzip' ? gunzipSync(raw) : raw).toString('latin1') }
    got.push(one)
    const [status, text] = answer(one)
    const reset = String(Math.floor(Date.now() / 1000) + 3_600)
    const limit = status === 429 ? { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-representative-claim': 'five_hour', 'anthropic-ratelimit-unified-reset': reset } : {}
    res.writeHead(status, { 'content-type': 'application/json', 'request-id': `r${got.length}`, ...limit })
    res.end(text)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  closers.push(() => new Promise<void>((ok) => void (server.closeAllConnections(), server.close(() => ok()))))
  return { got, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}
function client(gzip: GzipBodies | boolean | undefined, more: Partial<ConstructorParameters<typeof Upstream>[0]> = {}) {
  const up = new Upstream({ chromiumFetch: () => Promise.reject(new Error('not this path')), pooled: () => true, gzip, ...more })
  closers.push(() => up.destroy())
  return up
}
const history = JSON.stringify({ model: 'claude-opus-5-6', messages: [{ role: 'user', content: 'a long history '.repeat(20_000) }] })
const post = (up: Upstream, url: string, text = history, headers: Record<string, string> = {}): Promise<Response> =>
  up.fetch(`${url}/v1/messages`, { method: 'POST', headers: { authorization: 'Bearer one', ...headers }, body: new Uint8Array(Buffer.from(text, 'latin1')) })

describe('large bodies as gzip', () => {
  it('sends the same bytes smaller, with their own length, and logs sizes alone', async () => {
    const { got, url } = await api()
    const lines: string[] = []
    let now = 0
    const up = client(new GzipBodies((line) => lines.push(line), () => now))
    expect(await (await post(up, url)).text()).toBe('ok')
    expect(got[0]).toMatchObject({ encoding: 'gzip', chunked: false, auth: 'Bearer one', text: history })
    expect(got[0].length).toBe(got[0].bytes)
    expect(got[0].bytes).toBeLessThan(history.length / 2)
    await post(up, url)
    now = 10 * 60_000
    await post(up, url)
    expect(lines).toEqual([expect.stringMatching(/^gzip: 1 bodies, 0\.3 -> 0\.0 MB$/), expect.stringMatching(/^gzip: 2 bodies, 0\.6 -> 0\.0 MB$/)])
  })

  it.each([
    ['a small body', 'x'.repeat(60 * 1024), {}, true],
    ['a body in an encoding of its own', history, { 'content-encoding': 'zstd' }, true],
    ['any body with it off', history, {}, undefined]
  ] as const)('leaves %s as it came', async (_what, text, headers, gzip) => {
    const { got, url } = await api()
    await post(client(gzip), url, text, headers)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ encoding: 'content-encoding' in headers ? 'zstd' : 'plain', text })
  })

  it.each([
    ['its code', 400, UNSUPPORTED],
    ['words not known here', 403, '{"error":{"message":"Request not allowed"}}'],
    ['a complaint about the JSON it could not read', 400, '{"error":{"message":"The request body is not valid JSON: invalid character"}}']
  ])('refused with %s: that body goes again plain, and so does every later one', async (_how, status, words) => {
    const { got, url } = await api((one) => (one.encoding === 'gzip' ? [status, words] : [200, 'ok']))
    const lines: string[] = []
    const up = client(new GzipBodies((line) => lines.push(line)))
    // Three at once: each is answered, and it is said once.
    const three = await Promise.all([post(up, url), post(up, url), post(up, url)])
    expect(await Promise.all(three.map((r) => r.text()))).toEqual(['ok', 'ok', 'ok'])
    expect(got.filter((g) => g.encoding === 'plain').map((g) => g.text === history)).toEqual([true, true, true])
    const before = got.length
    expect(await (await post(up, url)).text()).toBe('ok')
    expect(got.slice(before).map((g) => g.encoding)).toEqual(['plain'])
    expect(lines.filter((l) => l.includes('refused'))).toHaveLength(1)
  })

  const WRONG = '{"error":{"type":"invalid_request_error","message":"prompt is too long: 1000001 tokens"}}'
  it.each([400, 403, 415])('a wrong call (%s) before any gzip body passed goes again plain once, its answer is passed on, and gzip stays on', async (status) => {
    const { got, url } = await api((one) => (one.text === history ? [status, WRONG] : [200, 'ok']))
    const lines: string[] = []
    const up = client(new GzipBodies((line) => lines.push(line)))
    const two = await Promise.all([post(up, url), post(up, url)])
    expect(await Promise.all(two.map(async (r) => [r.status, await r.text()]))).toEqual([[status, WRONG], [status, WRONG]])
    expect(got.map((g) => g.encoding).sort()).toEqual(['gzip', 'gzip', 'plain', 'plain'])
    expect(await (await post(up, url, history + ' ')).text()).toBe('ok')
    expect(got[4].encoding).toBe('gzip')
    expect(lines.filter((l) => l.includes('refused'))).toEqual([])
  })

  it.each([400, 403, 415])('a wrong call (%s) after one passed is passed on whole and sends nothing again', async (status) => {
    const { got, url } = await api((one) => (one.text === history ? [status, WRONG] : [200, 'ok']))
    const up = client(true)
    await post(up, url, history + ' ')
    const res = await post(up, url)
    expect([res.status, await res.text(), res.headers.get('request-id')]).toEqual([status, WRONG, 'r2'])
    await post(up, url)
    expect(got.map((g) => g.encoding)).toEqual(['gzip', 'gzip', 'gzip'])
  })

  it('the known words count after one passed too', async () => {
    const { got, url } = await api((one) => (one.encoding === 'gzip' && one.text === history ? [400, UNSUPPORTED] : [200, 'ok']))
    const up = client(true)
    await post(up, url, history + ' ')
    expect(await (await post(up, url)).text()).toBe('ok')
    await post(up, url, history + ' ')
    expect(got.map((g) => g.encoding)).toEqual(['gzip', 'gzip', 'plain', 'plain'])
  })

  it.each([
    [413, '{"error":{"message":"request_body_too_large_after_decoding"}}'],
    [429, '{"error":{"type":"rate_limit_error"}}'],
    [500, UNSUPPORTED]
  ])('any other refusal (%s) is passed on whole and sends nothing again', async (status, words) => {
    const { got, url } = await api(() => [status, words])
    const up = client(true)
    const res = await post(up, url)
    expect([res.status, await res.text(), res.headers.get('request-id')]).toEqual([status, words, 'r1'])
    await post(up, url)
    expect(got.map((g) => g.encoding)).toEqual(['gzip', 'gzip'])
  })

  it('a call stopped while its body is made smaller sends nothing', async () => {
    const { got, url } = await api()
    const stop = new AbortController()
    const call = client(true).fetch(`${url}/v1/messages`, { method: 'POST', body: new Uint8Array(Buffer.from(history)), signal: stop.signal })
    stop.abort(new Error('he pressed Stop'))
    await expect(call).rejects.toThrow('he pressed Stop')
    expect(got).toEqual([])
  })

  it('through the real gateway: the model is read, and a 429 sends the whole body again under the next account', async () => {
    const { got, url } = await api((one) => (one.auth === 'Bearer a' ? [429, '{"error":{"type":"rate_limit_error"}}'] : [200, 'ok']))
    const up = client(true, { rewrite: (u) => u.replace('https://api.anthropic.com', url) })
    const dir = mkdtempSync(join(tmpdir(), 'tc-gzip-'))
    closers.push(() => rmSync(dir, { recursive: true, force: true }))
    configure({ dataDir: dir, fetch: up.fetch, secrets: { mode: 'fileKey' } })
    const state: AccountsState = { profiles: { 'claude-code': ['a', 'b'] }, pinned: { 'claude-code': 'a' }, reports: {}, out: [] }
    const control = new PortControl({ call: () => Promise.reject(new Error('no control RPC expected')) }, () => {}, state)
    vi.spyOn(control, 'credentialFor').mockImplementation(async (_service, account) => ({ authorization: `Bearer ${account}` }))
    vi.spyOn(control, 'substitute').mockResolvedValue(null)
    const next = vi.spyOn(control, 'pickNext').mockResolvedValue('b')
    const core = new GatewayCore({ control, tls: null })
    await core.listen()
    closers.push(() => core.close())
    const res = await fetch(`http://127.0.0.1:${core.status().port}/claude/~t=T1;a=a/v1/messages`, { method: 'POST', body: history })
    expect([res.status, await res.text()]).toEqual([200, 'ok'])
    expect(got.map((g) => [g.auth, g.encoding, g.text === history])).toEqual([['Bearer a', 'gzip', true], ['Bearer b', 'gzip', true]])
    expect(JSON.stringify(next.mock.calls)).toContain('claude-opus-5-6')
  })
})

describe('where it is on', () => {
  it.each([
    ['a Mac', {}, 'darwin', true],
    ['a PC', {}, 'win32', true],
    ['the box, whose service has a display', { DISPLAY: ':99' }, 'linux', false],
    ['a headless Mac', { TEMP_CODE_HEADLESS: '1' }, 'darwin', false],
    ['a Mac that switched it off', { TEMP_CODE_UPSTREAM_GZIP: '0' }, 'darwin', false],
    ['an instance on a stand-in provider', { TEMP_CODE_USER_DATA: '/x', TEMP_CODE_FAKE_PROVIDERS: 'http://127.0.0.1:1' }, 'darwin', false]
  ] as const)('%s: %s', (_what, env, platform, on) => {
    expect(seamsFromEnv(env as NodeJS.ProcessEnv, platform).gzip).toBe(on)
  })
})
