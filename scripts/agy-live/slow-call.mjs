/**
 * How long the real agy lets an MCP call run, and what its model reads when one outlasts that
 * (docs/agents/app-bridge.md "agy's limit on a call"). No account and no Google: agy signs in to a stub model gateway
 * on loopback, its HOME and profile are an empty scratch folder, and its other traffic goes to a dead proxy.
 *
 *   bun scripts/agy-live/slow-call.mjs [--slow <seconds>] [--entry-timeout <s> | --file-timeout <s> | --door]
 *
 * The one tool answers after `--slow` seconds (200). `--entry-timeout` puts `timeoutSeconds` on the session's server
 * entry, `--file-timeout` in the profile's mcp_config.json, and `--door` serves the tool through Docket's own hold
 * (callHold.ts), whose report is then sent as the next prompt. AGY_BIN names another agy.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { heldBridge } from '../../src/main/server/callHold'

const flag = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const slowMs = Number(flag('--slow') ?? 200) * 1000
const entryTimeout = flag('--entry-timeout')
const fileTimeout = flag('--file-timeout')
const door = process.argv.includes('--door')

const root = mkdtempSync(join(tmpdir(), 'agy-slow-call-'))
const [home, profile, work] = ['home', 'profile', 'work'].map((d) => join(root, d))
for (const d of [home, join(profile, 'config'), work]) mkdirSync(d, { recursive: true, mode: 0o700 })
const from = performance.now()
const log = (...words) => console.log(`[${((performance.now() - from) / 1000).toFixed(1)}s]`, ...words)

// ── the slow tool ────────────────────────────────────────────────────
const ANSWER = 'SLOW-ANSWER'
let report
const reported = new Promise((resolve) => (report = resolve))
const tool = {
  async reply(m) {
    await Bun.sleep(slowMs)
    log('the tool answers')
    return { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: ANSWER }] } }
  },
  close() {}
}
const served = door ? heldBridge(tool, { sessionId: 'proof', late: (a) => report(a.text) }) : tool
const mcp = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  async fetch(req) {
    if (req.method !== 'POST') return new Response(null, { status: 405 })
    const m = await req.json()
    if (m.id === undefined) return new Response(null, { status: 202 })
    const ok = (result) => Response.json({ jsonrpc: '2.0', id: m.id, result })
    if (m.method === 'initialize') return ok({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'slow', version: '1' } })
    if (m.method === 'tools/list') return ok({ tools: [{ name: 'slow_wait', description: 'Waits.', inputSchema: { type: 'object', properties: {} } }] })
    if (m.method !== 'tools/call') return Response.json({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not offered' } })
    const at = performance.now()
    const after = () => `${((performance.now() - at) / 1000).toFixed(1)} s`
    log('the call begins')
    req.signal.addEventListener('abort', () => log(`agy CUT the call after ${after()}`))
    const answer = await served.reply(m)
    log(`the call is answered after ${after()}`)
    return Response.json(answer)
  }
})
const url = `http://127.0.0.1:${mcp.port}/mcp`

// ── the stub model: calls the tool once, then says done ──────────────
let turns = 0
const model = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  async fetch(req) {
    const text = await req.text()
    const body = text ? JSON.parse(text) : {}
    if (!body.contents) return Response.json({ models: [{ name: 'models/gemini-4-neon', displayName: 'Gemini 4 Neon', supportedGenerationMethods: ['generateContent'] }] })
    if (++turns > 8) return Response.json({ error: { code: 400, message: 'the proof is over' } }, { status: 400 })
    const last = JSON.stringify(body.contents.at(-1))
    const read = last.match(/(timed out after [^"]*|STILL RUNNING[^"]*?you|<tool-report.*?tool-report>|SLOW-ANSWER)/)
    if (body.tools && read) log('the model reads:', read[0].slice(0, 400))
    const part = !body.tools || read ? { text: 'done' } : { functionCall: { name: 'call_mcp_tool', args: { ServerName: 'probe', ToolName: 'slow_wait', Arguments: {} } } }
    const out = { candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }
    return req.url.includes('stream') ? new Response(`data: ${JSON.stringify(out)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : Response.json(out)
  }
})

// ── agy ──────────────────────────────────────────────────────────────
if (fileTimeout) writeFileSync(join(profile, 'config', 'mcp_config.json'), JSON.stringify({ mcpServers: { probe: { serverUrl: url, timeoutSeconds: Number(fileTimeout) } } }))
const dead = 'http://127.0.0.1:9'
const child = spawn(process.env.AGY_BIN ?? join(homedir(), '.local/bin/agy'), ['acp', '--gemini-dir', profile, '--app-data-dir', 'antigravity-acp'], {
  cwd: work,
  // The scrubbed environment a thread's agy has (antigravityProfiles.ts agyEnv), the gateway sign-in switched on.
  env: {
    PATH: '/usr/bin:/bin',
    HOME: home,
    GEMINI_HOME: profile,
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1',
    AGY_ACP_FORCE_FILE_STORAGE: '1',
    AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    AGY_ACP_ENABLE_GATEWAY_AUTH: '1',
    SSH_CONNECTION: '127.0.0.1 1 127.0.0.1 22',
    HTTP_PROXY: dead,
    HTTPS_PROXY: dead,
    NO_PROXY: '127.0.0.1,localhost'
  },
  stdio: ['pipe', 'pipe', 'ignore']
})
let next = 1
const waiting = new Map()
const send = (frame) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
const ask = (method, params) =>
  new Promise((resolve, reject) => {
    waiting.set(next, { resolve, reject })
    send({ id: next++, method, params })
  })
createInterface({ input: child.stdout }).on('line', (line) => {
  let f
  try {
    f = JSON.parse(line)
  } catch {
    return
  }
  if (f.method === 'session/request_permission') {
    const option = f.params.options.find((o) => o.kind === 'allow_once') ?? f.params.options[0]
    send({ id: f.id, result: { outcome: { outcome: 'selected', optionId: option.optionId } } })
  } else if (f.method && f.id !== undefined) send({ id: f.id, error: { code: -32601, message: 'not offered' } })
  else if (waiting.has(f.id)) {
    const { resolve, reject } = waiting.get(f.id)
    waiting.delete(f.id)
    if (f.error) reject(new Error(f.error.message))
    else resolve(f.result)
  }
})

try {
  const { agentInfo } = await ask('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, auth: { _meta: { gateway: true } } }, clientInfo: { name: 'docket', version: 'proof' } })
  log(`agy ${agentInfo.version}`)
  await ask('authenticate', { methodId: 'gateway', _meta: { gateway: { baseUrl: `http://127.0.0.1:${model.port}`, headers: {} } } })
  const mcpServers = fileTimeout ? [] : [{ type: 'http', name: 'probe', url, headers: [], ...(entryTimeout ? { timeoutSeconds: Number(entryTimeout) } : {}) }]
  const { sessionId } = await ask('session/new', { cwd: work, mcpServers })
  await Bun.sleep(3000)
  const prompt = async (text) => log('the turn ends:', (await ask('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })).stopReason)
  await prompt('Call slow_wait of the probe server.')
  if (door) await prompt(await reported)
} finally {
  child.kill('SIGTERM')
  await new Promise((resolve) => child.once('exit', resolve))
  rmSync(root, { recursive: true, force: true })
  process.exit()
}
