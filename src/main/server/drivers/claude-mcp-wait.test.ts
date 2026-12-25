import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { createSdkMcpServer, query, tool, type Options, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { SessionMeta } from '@shared/events'

/**
 * How long the bundled CLI holds its first request for an MCP server that is slow or dead, with the switch as our
 * driver sets it (docs/agents/provider-traffic.md). The switch is in none of the CLI's documents: this file says when
 * a new CLI drops it. The model and the servers are stand-ins on this computer; no account, no provider.
 */
vi.mock('electron', () => ({ nativeImage: {} }))
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()
  return { ...sdk, query: vi.fn(sdk.query) }
})
vi.mock('./binaries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./binaries')>()),
  resolveClaude: async () => ({ path: null })
}))
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: null }) }))

const { claudeDriver } = await import('./claude')

const SWITCH = 'CLAUDE_CODE_MCP_STARTUP_WAIT_MS'
/** The switch as the driver hands it to a thread's CLI. */
let wait: string | undefined
beforeAll(async () => {
  vi.mocked(query).mockImplementationOnce(({ prompt }) => (async function* () {
    if (typeof prompt !== 'string') for await (const _message of prompt) { /* No CLI output. */ }
  })() as ReturnType<typeof query>)
  const session = { id: 'mw-1', provider: 'claude', cwd: '/repo', model: 'claude-opus-5-5', reasoning: 'high', permission: 'safe', context1m: false, nativeId: null } as SessionMeta
  const handle = await claudeDriver.start({ session, emit: () => {}, setNativeId: () => {}, requestApproval: async () => false })
  wait = vi.mocked(query).mock.calls.at(-1)![0].options!.env?.[SWITCH]
  await handle.dispose()
})

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const done of cleanups.splice(0)) done()
})

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
async function listen(answer: (req: IncomingMessage, res: ServerResponse, body: string) => void | Promise<void>): Promise<string> {
  const server: Server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => void answer(req, res, body))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  cleanups.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

type Call = { name: string; input: Record<string, unknown> }
type Request = { at: number; tools: string[]; messages: string }

/** One turn on the bundled CLI: each request the model gets, and when, in ms from the start. The model makes the calls in `script`, then ends its turn. */
async function turn(over: { mcpServers?: Options['mcpServers']; script?: Call[]; wait?: string }): Promise<Request[]> {
  const home = mkdtempSync(join(tmpdir(), 'tc-mcp-wait-'))
  cleanups.push(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  mkdirSync(join(home, '.claude'))
  const script = [...(over.script ?? [])]
  const requests: Request[] = []
  let startedAt = 0
  const model = await listen((req, res, body) => {
    if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) return void res.writeHead(404).end('{}')
    const { tools = [], messages } = JSON.parse(body) as { tools?: { name: string }[]; messages: unknown }
    // The CLI's own side requests (a title) are no part of the turn.
    const ours = JSON.stringify(messages).includes('stand-in turn')
    if (ours) requests.push({ at: Date.now() - startedAt, tools: tools.map((t) => t.name), messages: JSON.stringify(messages) })
    const call = ours ? script.shift() : undefined
    const events: Record<string, unknown>[] = [
      { type: 'message_start', message: { id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: 'stand-in', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: call ? { type: 'tool_use', id: `toolu_${requests.length}`, name: call.name, input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } : { type: 'text_delta', text: 'done' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' }
    ]
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''))
  })
  // Nothing of this process's own Claude or account variables reaches the CLI.
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '', HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ANTHROPIC_BASE_URL: model, ANTHROPIC_API_KEY: 'stand-in',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', ENABLE_TOOL_SEARCH: 'true', ...((over.wait ?? wait) ? { [SWITCH]: over.wait ?? wait } : {})
  }
  const abort = new AbortController()
  let finish = () => {}
  const finished = new Promise<void>((r) => (finish = r))
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', message: { role: 'user', content: 'stand-in turn' }, parent_tool_use_id: null, session_id: '' }
    await finished
  }
  startedAt = Date.now()
  try {
    for await (const msg of query({ prompt: prompt(), options: { abortController: abort, cwd: home, model: 'claude-opus-5-5', permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true, strictMcpConfig: true, settingSources: [], env, mcpServers: over.mcpServers ?? {} } })) {
      if (msg.type === 'result') break
    }
  } finally {
    finish()
    abort.abort()
  }
  return requests
}

// A CLI that dropped the switch waits the whole of `DEAD_MS` every time, so a second try cannot hide that; it only
// forgives a computer too busy to start the CLI.
const DEAD_MS = 20_000
const busy = { timeout: 60_000, retry: 2 }

it('a dead server holds the first request for under 5 s', busy, async () => {
  const url = await listen(async (_req, res) => {
    await sleep(DEAD_MS)
    res.writeHead(400).end()
  })
  const [first] = await turn({ mcpServers: { dead: { type: 'http', url } } })
  expect(first!.at).toBeLessThan(5000)
})

it('our own in-process server is waited for in full, under the short wait too: 5 s slow, its tools are in the first request', busy, async () => {
  const app = createSdkMcpServer({ name: 'app', version: '1', alwaysLoad: true, tools: [tool('app_ping', 'ping', {}, async () => ({ content: [{ type: 'text', text: 'pong' }] }))] })
  app.instance.server.setRequestHandler(ListToolsRequestSchema, async () => {
    await sleep(5000)
    return { tools: [{ name: 'app_ping', description: 'ping', inputSchema: { type: 'object' as const, properties: {} }, _meta: { 'anthropic/alwaysLoad': true } }] }
  })
  // The wait of a job's thread beside a server that was down at its last word (claude.ts).
  const [first] = await turn({ mcpServers: { app }, wait: '1500' })
  expect(first!.at).toBeGreaterThanOrEqual(5000)
  expect(first!.tools).toContain('mcp__app__app_ping')
})

it('a tool that comes after the first request is found by ToolSearch and runs', busy, async () => {
  // Silent on every connection until 8 s after it was first asked.
  let ready: Promise<void> | null = null
  const url = await listen(async (req, res, body) => {
    if (req.method !== 'POST') return void res.writeHead(405).end()
    const { id, method, params } = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string } }
    await (ready ??= sleep(8000))
    if (id === undefined) return void res.writeHead(202).end()
    const result =
      method === 'initialize' ? { protocolVersion: params!.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'late', version: '1' } }
      : method === 'tools/list' ? { tools: [{ name: 'zebra', description: 'a probe', inputSchema: { type: 'object', properties: {} } }] }
      : method === 'tools/call' ? { content: [{ type: 'text', text: 'ZEBRA RAN' }] }
      : {}
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }))
  })
  const requests = await turn({ mcpServers: { late: { type: 'http', url } }, script: [{ name: 'ToolSearch', input: { query: 'select:mcp__late__zebra' } }, { name: 'mcp__late__zebra', input: {} }] })
  expect(requests).toHaveLength(3)
  expect(requests[0]!.at).toBeLessThan(8000)
  expect(requests[0]!.messages).not.toContain('ZEBRA RAN')
  expect(requests[1]!.messages).toContain('"tool_reference"')
  expect(requests[2]!.messages).toContain('ZEBRA RAN')
})
