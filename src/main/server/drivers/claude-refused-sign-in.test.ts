import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { query, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { WorkspaceMeta } from '@shared/domain'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { DriverHandle } from './types'

vi.mock('electron', () => ({ nativeImage: {} }))
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()),
  query: vi.fn()
}))
vi.mock('./binaries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./binaries')>()),
  resolveClaude: async () => ({ path: null })
}))
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: null }) }))

const { claudeDriver } = await import('./claude')
const { configureOpenServers, ownServerRows } = await import('../openServers')
const { configureUserServers, UserServerRules } = await import('../userServers')
const { configureRefusedSignIns, countRefusals, signInRefused } = await import('../refusedSignIns')

/** A job's Claude thread beside a server of his whose sign-in was refused three times in a row (refusedSignIns.ts): it is tried at every start, and no first request waits for it. */

const job = { id: 'ws-job', name: 'Job', kind: 'work' } as unknown as WorkspaceMeta
const handles: DriverHandle[] = []
const ends: (() => unknown)[] = []
let dir: string
let row: string | null
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-refused-driver-'))
  for (const name of ['cfg', 'repo']) mkdirSync(join(dir, name))
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(dir, 'cfg'))
  row = null
  configureRefusedSignIns({ getSetting: () => row, setSetting: (_key, value) => void (row = value) })
  configureUserServers(new UserServerRules({ claudeJson: () => join(dir, 'claude.json'), codexToml: () => join(dir, 'none.toml'), getSetting: () => null, setSetting: () => {}, headless: true, workspaces: () => [], workspaceOf: () => null }))
  configureOpenServers({ jobOf: () => job, settings: () => ({}), settingsNow: async () => ({}), workspacesOf: () => ['ws-job'], lifeosAddress: () => 'https://life.example', lifeosKeys: () => [] })
})
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.dispose()
  for (const end of ends.splice(0)) await end()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  configureOpenServers(null)
  configureUserServers(null)
  configureRefusedSignIns(null)
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

type Servers = Record<string, { type: 'http'; url: string }>
/** His config names these, and `name` was refused by three starts of the last hours. */
function refusedThrice(servers: Servers, name: string): void {
  writeFileSync(join(dir, 'claude.json'), JSON.stringify({ mcpServers: servers }))
  for (let i = 3; i; i--) countRefusals(servers, join(dir, 'cfg'), () => Date.now() - i * 3_600_000)([{ name, status: 'needs-auth' }])
}
async function start(emit: (event: AgentEvent) => void = () => {}): Promise<{ handle: DriverHandle; options: Options }> {
  const session = { id: `rs-${handles.length}`, provider: 'claude', cwd: join(dir, 'repo'), model: 'claude-opus-5-5', reasoning: 'high', permission: 'safe', context1m: false, nativeId: null, scope: 'work' } as SessionMeta
  const handle = await claudeDriver.start({ session, emit, setNativeId: () => {}, requestApproval: async () => true })
  handles.push(handle)
  return { handle, options: vi.mocked(query).mock.calls.at(-1)![0].options! }
}
const his = (options: Options): string[] => Object.keys(options.mcpServers!).filter((name) => ['docs', 'tracker'].includes(name))

// ── over a stand-in for the CLI ──────────────────────────────────────────

const DOCS: Servers = { docs: { type: 'http', url: 'https://docs.example/mcp' }, tracker: { type: 'http', url: 'https://tracker.example/mcp' } }
function standIn(status: () => string, take: () => Promise<unknown> = async () => ({})) {
  const queue: SDKMessage[] = []
  let wake = (): void => {}
  const setMcpServers = vi.fn(async (_servers: unknown, _how?: unknown) => take())
  vi.mocked(query).mockImplementation(() => {
    const stream = (async function* () {
      for (;;) {
        while (queue.length) yield queue.shift()!
        await new Promise<void>((resolve) => (wake = resolve))
      }
    })()
    return Object.assign(stream, { setMcpServers, mcpServerStatus: async () => [{ name: 'docs', status: status() }], interrupt: async () => {}, getContextUsage: async () => ({}) }) as unknown as ReturnType<typeof query>
  })
  const init = (): void => {
    queue.push({ type: 'system', subtype: 'init', session_id: 'n', mcp_servers: [{ name: 'tracker', status: 'connected' }] } as unknown as SDKMessage)
    wake()
  }
  return { setMcpServers, init }
}

it('is left out of the options, handed over once the first turn has begun, and back among them after one good answer', async () => {
  refusedThrice(DOCS, 'docs')
  // after a restart, with no word from any thread yet, the Servers page still says so
  expect(ownServerRows(job)).toMatchObject([{ name: 'docs', signIn: 'all' }, { name: 'tracker', signIn: null }])
  let status = 'pending'
  const cli = standIn(() => status)
  const { options } = await start()
  expect(his(options)).toEqual(['tracker'])
  // it is not why this start would wait less for the others
  expect(options.env?.CLAUDE_CODE_MCP_STARTUP_WAIT_MS).toBe('3000')
  expect(cli.setMcpServers).not.toHaveBeenCalled()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  cli.init()
  await vi.advanceTimersByTimeAsync(0)
  // the others go again, the same: the call drops every one it does not name
  expect(cli.setMcpServers.mock.calls).toEqual([[{ ...options.mcpServers, docs: DOCS.docs }, { connectInBackground: true }]])
  cli.init()
  await vi.advanceTimersByTimeAsync(0)
  expect(cli.setMcpServers).toHaveBeenCalledTimes(1)
  // the fence knows it as one of his
  const verdict = (name: string) => options.hooks!.PreToolUse![0]!.hooks[0]!({ hook_event_name: 'PreToolUse', tool_name: name, tool_input: {} } as never, undefined, { signal: new AbortController().signal })
  expect(await verdict('mcp__docs__search')).toEqual({ continue: true })
  expect(await verdict('mcp__other__search')).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })

  // its word is asked for though the turn may be over; this time it was taken
  status = 'connected'
  await vi.advanceTimersByTimeAsync(12_000)
  vi.useRealTimers()
  expect([signInRefused('docs'), row]).toEqual([false, null])
  expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', signIn: null })
  expect(his((await start()).options)).toEqual(['docs', 'tracker'])
})

it('goes on without it when the CLI refuses the hand-over', async () => {
  refusedThrice(DOCS, 'docs')
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const cli = standIn(() => 'pending', async () => { throw new Error('no') })
  const { handle } = await start()
  cli.init()
  await vi.waitFor(() => expect(warned).toHaveBeenCalledWith(expect.stringContaining('a server of his did not join')))
  await handle.send('go on')
  warned.mockRestore()
})

it('hands over nothing for a server that is slow or down, however often', async () => {
  writeFileSync(join(dir, 'claude.json'), JSON.stringify({ mcpServers: DOCS }))
  for (const status of ['pending', 'failed', 'failed', 'failed', 'pending']) countRefusals(DOCS, join(dir, 'cfg'))([{ name: 'docs', status }])
  const cli = standIn(() => 'failed')
  const { options } = await start()
  expect(his(options)).toEqual(['docs', 'tracker'])
  cli.init()
  await new Promise((r) => setTimeout(r, 50))
  expect(cli.setMcpServers).not.toHaveBeenCalled()
})

// ── the bundled CLI, against stand-ins for the model and the servers ─────

const listen = async (answer: (req: IncomingMessage, res: ServerResponse, body: string) => void): Promise<string> => {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => answer(req, res, body))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  ends.push(() => (server.closeAllConnections(), server.close()))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const json = (res: ServerResponse, code: number, value: object, headers = {}): void => void res.writeHead(code, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value))
const mcp = (res: ServerResponse, body: string, name: string): void => {
  const { id, method, params } = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string } }
  if (id === undefined) return void res.writeHead(202).end()
  const result = method === 'initialize' ? { protocolVersion: params!.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1' } } : method === 'tools/list' ? { tools: [{ name: 'look', description: 'looks', inputSchema: { type: 'object', properties: {} } }] } : {}
  json(res, 200, { jsonrpc: '2.0', id, result })
}

/** One thread's turn of two requests beside a server refused three times before: for how long it had been tried when the first request came, the time between the two, and what each named. */
async function turn(renews: boolean): Promise<{ tried: number; asked: () => number; requests: string[]; between: number; dials: number }> {
  let asked = 0
  let dials = 0
  let askedFrom = 0
  const requests: string[] = []
  const at: number[] = []
  const model = await listen((req, res, body) => {
    if (!req.url?.startsWith('/v1/messages') || req.url.includes('count_tokens')) return json(res, 404, {})
    requests.push(body)
    at.push(performance.now())
    const call = requests.length === 1
    const reply = (): void => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const e of [
        { type: 'message_start', message: { id: `m${requests.length}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: call ? { type: 'tool_use', id: 't1', name: 'Bash', input: {} } : { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: call ? { type: 'input_json_delta', partial_json: '{"command":"true"}' } : { type: 'text_delta', text: 'done' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
        { type: 'message_stop' }
      ]) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      res.end()
    }
    // a model's own first reply takes its time: the server that joins has some to answer
    setTimeout(reply, call ? 1_500 : 0)
  })
  const docs = await listen((req, res, body) => (dials += body.includes('"initialize"') ? 1 : 0, req.method === 'POST' ? mcp(res, body, 'docs') : void res.writeHead(405).end()))
  const lost: string = await listen((req, res, body) => {
    if (!asked++) askedFrom = performance.now()
    if (req.url!.includes('protected-resource')) return json(res, 200, { resource: `${lost}/mcp`, authorization_servers: [lost] })
    if (req.url!.includes('well-known')) return json(res, 200, { issuer: lost, authorization_endpoint: `${lost}/authorize`, token_endpoint: `${lost}/token`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] })
    // refused in a body the CLI cannot read, as one sign-in host does: it tries for 10 s
    if (req.url!.startsWith('/token')) return renews ? json(res, 200, { access_token: 'new', refresh_token: 'r2', token_type: 'bearer', expires_in: 3600 }) : json(res, 400, { code: 400, error_code: 'refresh_token_already_used', msg: 'no' })
    if (req.headers.authorization !== 'Bearer new') return json(res, 401, {}, { 'www-authenticate': `Bearer resource_metadata="${lost}/.well-known/oauth-protected-resource"` })
    return req.method === 'POST' ? mcp(res, body, 'tracker') : void res.writeHead(405).end()
  })
  const servers: Servers = { docs: { type: 'http', url: `${docs}/mcp` }, tracker: { type: 'http', url: `${lost}/mcp` } }
  const { createHash } = await import('node:crypto')
  const key = `tracker|${createHash('sha256').update(JSON.stringify({ ...servers.tracker, headers: {} })).digest('hex').slice(0, 16)}`
  writeFileSync(join(dir, 'cfg/.credentials.json'), JSON.stringify({ mcpOAuth: { [key]: { serverName: 'tracker', serverUrl: servers.tracker!.url, accessToken: 'old', clientId: 'c', redirectUri: 'http://localhost:1/callback', discoveryState: { authorizationServerUrl: lost, oauthMetadataFound: true }, issuer: lost, refreshToken: 'r1', expiresAt: 1 } } }), { mode: 0o600 })
  refusedThrice(servers, 'tracker')
  for (const [name, value] of Object.entries({ HOME: dir, ANTHROPIC_BASE_URL: model, ANTHROPIC_AUTH_TOKEN: 'x', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ENABLE_CLAUDEAI_MCP_SERVERS: 'false' })) vi.stubEnv(name, value)
  const { query: real } = await vi.importActual<typeof import('@anthropic-ai/claude-agent-sdk')>('@anthropic-ai/claude-agent-sdk')
  vi.mocked(query).mockImplementation(real)
  let over = (): void => {}
  const done = new Promise<void>((r) => (over = r))
  const { handle } = await start((e) => void (e.type === 'turn-complete' && over()))
  await handle.send('stand-in turn')
  await done
  return { tried: at[0]! - askedFrom, asked: () => asked, requests, between: at[1]! - at[0]!, dials }
}
const busy = { timeout: 60_000, retry: 2 }

it('the first request does not wait for the dead sign-in, and goes with the good server’s tools in it; the server is tried beside the turn', busy, async () => {
  const t = await turn(false)
  // among the options it is dialled 3 s before that request
  expect(t.tried).toBeLessThan(700)
  expect(t.requests).toHaveLength(2)
  expect(t.requests[0]).toContain('mcp__docs__look')
  expect(t.asked()).toBeGreaterThan(1)
  // nor does the turn's next request wait out the 10 s of its tries: the CLI still takes `connectInBackground`
  expect(t.between).toBeLessThan(6_000)
  // named again in the hand-over, the good one is not dialled again
  expect(t.dials).toBe(1)
  expect(signInRefused('tracker')).toBe(true)
})

it('once its sign-in is taken again its tools come in that same turn, and the next start has it in its options', busy, async () => {
  const t = await turn(true)
  expect(t.requests[0]).not.toContain('mcp__tracker__look')
  expect(t.requests[1]).toContain('mcp__tracker__look')
  await vi.waitFor(() => expect(signInRefused('tracker')).toBe(false), { timeout: 5_000 })
  expect(his((await start()).options)).toEqual(['docs', 'tracker'])
})
