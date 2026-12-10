import { once } from 'node:events'
import { request } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import { MacThreadTokens } from './macTools'
import { setAppBridge } from './apptools'
import { appMcpHttpState, appToolsOverHttp, capToolResult, disposeAppMcpHttp, registerAppMcpThread, type AppMcpThread } from './appMcpHttp'

/**
 * The app's one HTTP endpoint for every Antigravity thread: the bridge
 * script's code in this process, a thread per token, its calls to the app on
 * one socket. The real host's answers are app-bridge.server.test.ts's.
 */
type Frame = { id: string; method: string; params: Record<string, unknown> }
let app: WebSocketServer
let frames: Frame[]
let sockets: number
/** Methods the fake app never answers, as a card waiting on him. */
const held = new Set(['app.askUser', 'app.computer'])

beforeEach(async () => {
  frames = []
  sockets = 0
  app = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(app, 'listening')
  app.on('connection', (ws: WebSocket) => {
    sockets++
    ws.on('message', (data) => {
      const frame = JSON.parse(String(data)) as Frame
      frames.push(frame)
      if (held.has(frame.method)) return
      const result = frame.method === 'app.noteDecision' ? (frame.params.sessionId === 'big' ? 'x'.repeat(100 * 1024) : `noted for ${frame.params.sessionId}`) : 'ok'
      ws.send(JSON.stringify({ id: frame.id, ok: true, result }))
    })
  })
})
afterEach(async () => {
  disposeAppMcpHttp()
  for (const ws of app.clients) ws.terminate()
  await new Promise<void>((resolve) => app.close(() => resolve()))
})

const appPort = (): number => (app.address() as { port: number }).port
const env = (session: string, more: Record<string, string> = {}) => ({
  env: { TEMP_CODE_PORT: String(appPort()), TEMP_CODE_SESSION: session, TEMP_CODE_APP_TOKEN: `token-${session}`, ...more }
})
const url = (t: AppMcpThread): string => `http://127.0.0.1:${t.port}/mcp`
const post = (t: AppMcpThread, body: unknown, headers: Record<string, string> = { authorization: `Bearer ${t.token}` }, signal?: AbortSignal) =>
  fetch(url(t), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body), signal })
const rpc = async (t: AppMcpThread, id: number, method: string, params?: unknown) =>
  (await (await post(t, { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })).json()) as { result: { tools?: Array<{ name: string; inputSchema: unknown }>; content?: unknown } }
const names = async (t: AppMcpThread) => (await rpc(t, 1, 'tools/list')).result.tools!.map((x) => x.name)
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10))
  expect(ok()).toBe(true)
}

describe("the app's HTTP endpoint", () => {
  it('serves many threads on one port, each listed its own tools and calling as itself', async () => {
    const a = (await registerAppMcpThread('a', env('a', { TEMP_CODE_REVIEWER: '1', TEMP_CODE_PROVIDERS: 'claude,codex' })))!
    const b = (await registerAppMcpThread('b', env('b', { TEMP_CODE_PROVIDERS: 'claude,codex,antigravity' })))!
    expect(a.port).toBe(b.port)
    expect(await names(a)).toContain('report_findings')
    expect(await names(b)).not.toContain('report_findings')
    // the providers each thread's tools may name, as its own bridge would list them
    const provider = async (t: AppMcpThread) =>
      ((await rpc(t, 1, 'tools/list')).result.tools!.find((x) => x.name === 'app_start_thread')!.inputSchema as { properties: { provider: { enum: string[] } } }).properties.provider.enum
    expect(await provider(a)).toEqual(['claude', 'codex'])
    expect(await provider(b)).toEqual(['claude', 'codex', 'antigravity'])
    expect((await rpc(a, 2, 'tools/call', { name: 'note_decision', arguments: { decision: 'x' } })).result.content).toEqual([{ type: 'text', text: 'noted for a' }])
    expect((await rpc(b, 2, 'tools/call', { name: 'note_decision', arguments: { decision: 'x' } })).result.content).toEqual([{ type: 'text', text: 'noted for b' }])
    // every call carries its thread's own session and token, last; one socket carries them all
    expect(frames.filter((f) => f.method === 'app.noteDecision').map((f) => [f.params.sessionId, f.params.appToken])).toEqual([
      ['a', 'token-a'],
      ['b', 'token-b']
    ])
    expect(sockets).toBe(1)
  })

  it("a thread registered with a cap gets a long answer cut there, with a line that says so; a thread without one gets it all", async () => {
    const capped = (await registerAppMcpThread('big', env('big'), { maxResultBytes: 40 * 1024 }))!
    const [part] = (await rpc(capped, 2, 'tools/call', { name: 'note_decision', arguments: { decision: 'x' } })).result.content as Array<{ type: string; text: string }>
    expect(part.text.startsWith('x'.repeat(40 * 1024))).toBe(true)
    expect(part.text.slice(40 * 1024)).toBe('\n\n[Cut at 40 KB of 100 KB. Ask for less (a narrower call, fewer rows), or read the source by section with grep -n and sed -n.]')
    capped.close()
    const whole = (await registerAppMcpThread('big', env('big')))!
    expect(((await rpc(whole, 2, 'tools/call', { name: 'note_decision', arguments: { decision: 'x' } })).result.content as Array<{ text: string }>)[0].text).toHaveLength(100 * 1024)
  })

  it('capToolResult: text parts share the bytes, a character is never split, images and short answers pass', () => {
    const image = { type: 'image', data: 'AAAA', mimeType: 'image/png' }
    const short = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'ok' }] } }
    expect(capToolResult(short, 10)).toBe(short)
    expect(capToolResult({ jsonrpc: '2.0', id: 1, error: { code: 1, message: 'no' } }, 1)).toEqual({ jsonrpc: '2.0', id: 1, error: { code: 1, message: 'no' } })
    const cut = capToolResult({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'ab' }, image, { type: 'text', text: 'éééé' }, { type: 'text', text: 'gone' }], isError: false } }, 5) as {
      result: { content: Array<{ type: string; text?: string }>; isError: boolean }
    }
    // 'ab' takes 2 bytes; 3 are left, so one 'é' (2 bytes) fits and the next is not split; 'gone' has no room.
    expect(cut.result.content.map((p) => p.text ?? p.type)).toEqual(['ab', 'image', 'é\n\n[Cut at 0 KB of 0 KB. Ask for less (a narrower call, fewer rows), or read the source by section with grep -n and sed -n.]'])
    expect(cut.result.isError).toBe(false)
  })

  it('refuses as a bridge child does: no token, an unknown one, a browser, another host name, another path or verb, too large', async () => {
    const a = (await registerAppMcpThread('a', env('a')))!
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'note_decision', arguments: { decision: 'never' } } }
    expect((await post(a, call, {})).status).toBe(401)
    expect((await post(a, call, { authorization: 'Bearer token-b' })).status).toBe(401)
    expect((await post(a, call, { authorization: 'token-a' })).status).toBe(401)
    expect((await post(a, call, { authorization: 'Bearer token-a', origin: 'null' })).status).toBe(403)
    // a browser is refused before the token is looked at, a known one or not
    expect((await post(a, call, { authorization: 'Bearer nope', origin: 'http://127.0.0.1:5173' })).status).toBe(403)
    const raw = (path: string, method: string, host: string) =>
      new Promise<number>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port: a.port, path, method, headers: { host, authorization: 'Bearer token-a' } }, (res) => (res.resume(), resolve(res.statusCode!)))
        req.on('error', reject)
        req.end(method === 'POST' ? JSON.stringify(call) : undefined)
      })
    expect(await raw('/mcp', 'POST', `evil.example:${a.port}`)).toBe(403)
    expect(await raw('/mcp', 'GET', `127.0.0.1:${a.port}`)).toBe(405)
    expect(await raw('/other', 'POST', `127.0.0.1:${a.port}`)).toBe(404)
    expect((await post(a, 'x'.repeat(9 * 1024 * 1024))).status).toBe(413)
    expect(frames.filter((f) => f.method === 'app.noteDecision')).toEqual([])
  })

  it("a request the client drops cancels the call it carried: a question's card is withdrawn", async () => {
    const a = (await registerAppMcpThread('a', env('a', { TEMP_CODE_ASK: '1' })))!
    const stop = new AbortController()
    const asked = post(a, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'ask_user_question', arguments: { questions: [] } } }, undefined, stop.signal)
    await until(() => frames.some((f) => f.method === 'app.askUser'))
    stop.abort()
    await expect(asked).rejects.toThrow()
    await until(() => frames.some((f) => f.method === 'app.askCancel'))
    expect(frames.find((f) => f.method === 'app.askCancel')!.params).toEqual({ call: 7, sessionId: 'a', appToken: 'token-a' })
  })

  it("a thread's close cancels its running calls and refuses its token; the last close ends the endpoint and its socket", async () => {
    const a = (await registerAppMcpThread('a', env('a', { TEMP_CODE_COMPUTER_TOKEN: 'ct-a' })))!
    const b = (await registerAppMcpThread('b', env('b')))!
    const running = post(a, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'computer_click', arguments: {} } })
    await until(() => frames.some((f) => f.method === 'app.computer'))
    a.close()
    await until(() => frames.some((f) => f.method === 'app.computerCancel'))
    expect(frames.find((f) => f.method === 'app.computerCancel')!.params).toEqual({ call: 3, token: 'ct-a', sessionId: 'a', appToken: 'token-a' })
    expect((await post(a, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401)
    expect((await rpc(b, 1, 'ping')).result).toEqual({})
    expect(appMcpHttpState()).toMatchObject({ threads: 1, serving: true })
    b.close()
    // the held call ends with the endpoint, answered or cut, and nothing is left waiting
    await running.then((r) => r.text()).catch(() => '')
    await until(() => app.clients.size === 0)
    expect(appMcpHttpState()).toEqual({ threads: 0, serving: false, pending: 0 })
    await expect(fetch(url(b), { method: 'POST', body: '{}' })).rejects.toThrow()
  })

  it('opens again for the next thread, and goes when the app bridge is set again', async () => {
    const a = (await registerAppMcpThread('a', env('a')))!
    a.close()
    const b = (await registerAppMcpThread('b', env('b')))!
    expect((await rpc(b, 1, 'ping')).result).toEqual({})
    setAppBridge({ port: appPort(), scriptPath: 'x', command: 'node', env: {}, tokens: new MacThreadTokens(null, 'app-bridge') })
    expect(appMcpHttpState()).toEqual({ threads: 0, serving: false, pending: 0 })
    setAppBridge(null)
    expect(await registerAppMcpThread('c')).toBeNull()
  })

  it("a Codex or Muse thread's entry moves onto the endpoint, unless it names no thread or the switch asks for the child", async () => {
    const entry = { command: 'node', args: ['bridge.mjs'], ...env('a') }
    const t = (await appToolsOverHttp('a', entry))!
    expect(t.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    expect(t.token).toBe('token-a')
    expect(appMcpHttpState()).toMatchObject({ threads: 1, serving: true })
    t.close()
    expect(appMcpHttpState()).toEqual({ threads: 0, serving: false, pending: 0 })
    expect(await appToolsOverHttp('a', null)).toBeNull()
    expect(await appToolsOverHttp('a', { command: 'node', env: {} })).toBeNull()
    process.env.TEMP_CODE_APP_TOOLS_STDIO = '1'
    try {
      expect(await appToolsOverHttp('a', entry)).toBeNull()
    } finally {
      delete process.env.TEMP_CODE_APP_TOOLS_STDIO
    }
    expect(appMcpHttpState().threads).toBe(0)
  })
})
