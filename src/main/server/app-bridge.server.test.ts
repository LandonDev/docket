import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { configure } from 'aliax-core'
import { WebSocket } from 'ws'
import type { RunningServer } from './index'

/**
 * The app bridge's token on a real server: an app.* call answers only for the
 * thread whose own token it carries, and the real bridge script never lets a
 * tool argument name another thread.
 */
const bridgePath = join(import.meta.dirname, '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs')
let root: string
let server: RunningServer
let bridgeEnv: (sessionId: string) => Record<string, string>

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-app-bridge-server-'))
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  mkdirSync(join(root, 'out', 'renderer'), { recursive: true })
  writeFileSync(join(root, 'out', 'renderer', 'index.html'), '<!doctype html><html><body></body></html>')
  // the server sets the bridge up only when its script is where the app is
  mkdirSync(join(root, 'scripts'))
  writeFileSync(join(root, 'scripts', 'app-mcp-bridge.mjs'), '')
  const { startServer } = await import('./index')
  const { bridgeMcpConfig } = await import('./apptools')
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, workAfter: Promise.resolve() })
  bridgeEnv = (sessionId) => (bridgeMcpConfig(sessionId) as { env: Record<string, string> }).env
}, 60_000)
afterAll(async () => {
  await server.close()
  rmSync(root, { recursive: true, force: true })
})

type Frame = { ok: boolean; result?: unknown; error?: string }
async function local(): Promise<{ request: (method: string, params?: unknown) => Promise<Frame>; close: () => void }> {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`)
  await once(ws, 'open')
  let next = 1
  const pending = new Map<string, (frame: Frame) => void>()
  ws.on('message', (d) => {
    const frame = JSON.parse(String(d))
    if (!frame.push) pending.get(frame.id)?.(frame)
  })
  return {
    request: (method, params) =>
      new Promise((r) => {
        const id = String(next++)
        pending.set(id, r)
        ws.send(JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) }))
      }),
    close: () => ws.close()
  }
}

async function thread(title: string): Promise<string> {
  const me = await local()
  const made = await me.request('session.create', { provider: 'codex', model: 'gpt-6.1-sol', cwd: root, title })
  me.close()
  expect(made.ok, made.error).toBe(true)
  return (made.result as { id: string }).id
}

describe('the app bridge token on a running host', () => {
  it("answers an app.* call only with the named thread's own token", async () => {
    const a = await thread('A')
    const b = await thread('B')
    const tokenA = bridgeEnv(a).TEMP_CODE_APP_TOKEN
    expect(tokenA).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(bridgeEnv(b).TEMP_CODE_APP_TOKEN).not.toBe(tokenA)
    const me = await local()
    expect(await me.request('app.listThreads', { sessionId: a, appToken: tokenA })).toMatchObject({ ok: true })
    expect(bridgeEnv(a).TEMP_CODE_LINKS_PROPOSE).toBe('1')
    const proposal = await me.request('app.linksPropose', { sessionId: a, appToken: tokenA, pairs: [{ repo: 'Missing', job: 'Unknown' }] })
    expect(proposal).toMatchObject({ ok: true, result: expect.stringContaining('was not found') })
    // A's token naming B: B's notes, B's threads, B's agents are never A's to reach
    for (const [method, params] of [
      ['app.listThreads', {}],
      ['app.linksPropose', { pairs: [] }],
      ['app.updateNotes', { section: 'State', content: 'written as B' }],
      ['app.listAgents', {}]
    ] as const) {
      expect(await me.request(method, { ...params, sessionId: b, appToken: tokenA })).toEqual({
        id: expect.any(String),
        ok: false,
        error: `forbidden: ${method} needs the calling thread's own app token`
      })
    }
    expect(await me.request('app.listThreads', { sessionId: a })).toMatchObject({ ok: false, error: "forbidden: app.listThreads needs the calling thread's own app token" })
    expect(await me.request('app.listThreads', { sessionId: a, appToken: 'guess' })).toMatchObject({ ok: false })
    // every other method is as it was
    expect(await me.request('session.list', {})).toMatchObject({ ok: true })
    me.close()
  })

  it('the real bridge answers as its own thread, whatever a tool argument names', async () => {
    const a = await thread('Bridge A')
    const b = await thread('Bridge B')
    const child = spawn(process.execPath, [bridgePath], { env: { ...process.env, ...bridgeEnv(a) }, stdio: ['pipe', 'pipe', 'pipe'] })
    const replies = new Map<number, (reply: { result: { content: { text: string }[]; isError?: boolean } }) => void>()
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => {
      const reply = JSON.parse(line)
      replies.get(reply.id)?.(reply)
    })
    onTestFinished(async () => {
      const exited = once(child, 'exit')
      child.kill()
      await exited
      lines.close()
    })
    let id = 0
    const call = (name: string, args: Record<string, unknown>) =>
      new Promise<{ result: { content: { text: string }[]; isError?: boolean } }>((resolve) => {
        replies.set(++id, resolve)
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) + '\n')
      })
    const named = await call('update_notes', { section: 'State', content: 'as B', sessionId: b })
    expect(named.result).toEqual({
      content: [{ type: 'text', text: 'refused: update_notes has no argument "sessionId". It takes section, mode, content.' }],
      isError: true
    })
    const token = await call('app_list_threads', { appToken: bridgeEnv(b).TEMP_CODE_APP_TOKEN })
    expect(token.result.isError).toBe(true)
    // a status it posts is its own thread's, through the bridge's own method
    expect((await call('post_status', { status: 'The left road is paved; laying the right one.' })).result).toEqual({ content: [{ type: 'text', text: 'posted' }] })
    const poster = await local()
    const again = { status: 'The left road is paved; laying the right one.' }
    expect(await poster.request('app.postStatus', { sessionId: a, appToken: bridgeEnv(a).TEMP_CODE_APP_TOKEN, ...again })).toMatchObject({ result: 'not posted: that is already your status.' })
    expect(await poster.request('app.postStatus', { sessionId: b, appToken: bridgeEnv(b).TEMP_CODE_APP_TOKEN, ...again })).toMatchObject({ result: 'posted' })
    poster.close()
    // its own call reaches the app as its own thread: the decision is A's, and B has none
    expect((await call('note_decision', { decision: 'chose the left road' })).result).toEqual({ content: [{ type: 'text', text: 'noted' }] })
    const me = await local()
    expect(await me.request('app.noteDecision', { sessionId: a, appToken: bridgeEnv(a).TEMP_CODE_APP_TOKEN, decision: 'chose the left road' })).toMatchObject({ result: 'already noted' })
    expect(await me.request('app.noteDecision', { sessionId: b, appToken: bridgeEnv(b).TEMP_CODE_APP_TOKEN, decision: 'chose the left road' })).toMatchObject({ result: 'noted' })
    me.close()
  })
})

describe("the app's HTTP endpoint, an Antigravity thread's tools, on a running host", () => {
  async function serve(sessionId: string) {
    const { startAppTools } = await import('./drivers/harness/antigravityTools')
    const tools = await startAppTools(sessionId, { env: bridgeEnv(sessionId) })
    onTestFinished(() => tools?.close())
    const [entry] = tools!.servers
    const auth = entry.headers[0].value
    const post = (body: unknown, headers: Record<string, string> = { authorization: auth }) =>
      fetch(entry.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    let id = 0
    const rpc = async (method: string, params?: unknown) => (await (await post({ jsonrpc: '2.0', id: ++id, method, ...(params === undefined ? {} : { params }) })).json()) as { result?: Record<string, unknown>; error?: unknown }
    return { tools: tools!, entry, auth, post, rpc }
  }

  it("lists the same tools as stdio, and a call reaches the app as the thread's own", async () => {
    const a = await thread('HTTP A')
    const { entry, auth, rpc, post } = await serve(a)
    // The entry agy is given: loopback, the token in a header and never in the URL.
    expect(entry).toMatchObject({ type: 'http', name: 'app', url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/) })
    expect(auth).toBe(`Bearer ${bridgeEnv(a).TEMP_CODE_APP_TOKEN}`)
    expect(entry.url).not.toContain(bridgeEnv(a).TEMP_CODE_APP_TOKEN)
    expect((await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agy', version: '1.5.26' } })).result).toMatchObject({ serverInfo: { name: 'temp-code-app' } })
    // A notification has no answer: 202 and no body.
    const note = await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect([note.status, await note.text()]).toEqual([202, ''])
    const listed = ((await rpc('tools/list')).result!.tools as Array<{ name: string }>).map((t) => t.name)
    const stdio = spawn(process.execPath, [bridgePath], { env: { ...process.env, ...bridgeEnv(a) }, stdio: ['pipe', 'pipe', 'pipe'] })
    stdio.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n')
    const [line] = (await once(createInterface({ input: stdio.stdout }), 'line')) as [string]
    stdio.kill()
    expect(listed).toEqual(JSON.parse(line).result.tools.map((t: { name: string }) => t.name))
    expect(listed).toContain('note_decision')
    expect((await rpc('tools/call', { name: 'note_decision', arguments: { decision: 'took the HTTP road' } })).result).toEqual({ content: [{ type: 'text', text: 'noted' }] })
    const me = await local()
    expect(await me.request('app.noteDecision', { sessionId: a, appToken: bridgeEnv(a).TEMP_CODE_APP_TOKEN, decision: 'took the HTTP road' })).toMatchObject({ result: 'already noted' })
    me.close()
    // A batch of two answers as an array.
    const both = await post([{ jsonrpc: '2.0', id: 'x', method: 'ping' }, { jsonrpc: '2.0', id: 'y', method: 'ping' }])
    expect(((await both.json()) as Array<{ id: string }>).map((r) => r.id)).toEqual(['x', 'y'])
  })

  it('refuses before any tool runs: no token, a wrong one, another thread\'s, a browser, another host name, another path or verb', async () => {
    const a = await thread('HTTP guard A')
    const b = await thread('HTTP guard B')
    const { entry, post } = await serve(a)
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'note_decision', arguments: { decision: 'should never land' } } }
    const status = async (res: Promise<Response>) => (await res).status
    expect(await status(post(call, {}))).toBe(401)
    expect(await status(post(call, { authorization: 'Bearer guess' }))).toBe(401)
    expect(await status(post(call, { authorization: bridgeEnv(a).TEMP_CODE_APP_TOKEN }))).toBe(401)
    expect(await status(post(call, { authorization: `Bearer ${bridgeEnv(b).TEMP_CODE_APP_TOKEN}` }))).toBe(401)
    const auth = `Bearer ${bridgeEnv(a).TEMP_CODE_APP_TOKEN}`
    // A page in a browser on this machine sends Origin; a rebound name sends its own Host.
    expect(await status(post(call, { authorization: auth, origin: 'http://127.0.0.1:5173' }))).toBe(403)
    expect(await status(post(call, { authorization: auth, origin: 'null' }))).toBe(403)
    const port = new URL(entry.url).port
    const raw = (path: string, method: string, host: string) =>
      new Promise<number>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port, path, method, headers: { host, authorization: auth, 'content-type': 'application/json' } }, (res) => (res.resume(), resolve(res.statusCode!)))
        req.on('error', reject)
        req.end(method === 'POST' ? JSON.stringify(call) : undefined)
      })
    expect(await raw('/mcp', 'POST', `evil.example:${port}`)).toBe(403)
    expect(await raw('/mcp', 'POST', '127.0.0.1')).toBe(403)
    expect(await raw('/mcp', 'GET', `127.0.0.1:${port}`)).toBe(405)
    expect(await raw('/other', 'POST', `127.0.0.1:${port}`)).toBe(404)
    expect(await raw('/mcp', 'POST', `localhost:${port}`)).toBe(200)
    // Only the last, guarded right, reached the app.
    const me = await local()
    expect(await me.request('app.noteDecision', { sessionId: a, appToken: bridgeEnv(a).TEMP_CODE_APP_TOKEN, decision: 'should never land' })).toMatchObject({ result: 'already noted' })
    expect(await me.request('app.noteDecision', { sessionId: b, appToken: bridgeEnv(b).TEMP_CODE_APP_TOKEN, decision: 'should never land' })).toMatchObject({ result: 'noted' })
    me.close()
  })

  it("a body that is not JSON is a parse error, and the last thread's close ends the endpoint", async () => {
    const a = await thread('HTTP close A')
    const { tools, entry, auth } = await serve(a)
    const bad = await fetch(entry.url, { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: '{nope' })
    expect([bad.status, await bad.json()]).toEqual([400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: expect.any(String) } }])
    const { appMcpHttpState } = await import('./appMcpHttp')
    const before = appMcpHttpState().threads
    tools.close()
    expect(appMcpHttpState().threads).toBe(before - 1)
    if (before === 1) expect(appMcpHttpState().serving).toBe(false)
    // Its token is refused from then on: the endpoint is gone, or (a Codex thread of this host on it) answers 401.
    const after = await fetch(entry.url, { method: 'POST', headers: { authorization: auth }, body: '{}' }).then((r) => r.status, () => 'closed')
    expect([401, 'closed']).toContain(after)
  })
})
