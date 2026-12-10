/**
 * The live proof's raw ACP capture (docs/agents/antigravity.md, "Live proof"):
 * the box's agy, on a profile Landon signed in through Aliax, run through the
 * proof's tee (<proof>/bin/agy-tee), with no MCP server and no host, so the
 * profile's skills link is never touched. It says initialize, authenticate,
 * session/new (the model list, configOptions); with `--models` it chooses each
 * model in turn for its thinking levels, as the catalog probe does; with `--prompt`, one short
 * turn that runs a shell command, the permission answered allow-once; with `--mcp`, one
 * short turn that calls `echo_back` on a loopback HTTP MCP server of its own (`echoServer`);
 * with `--subagent`, one short turn that hands a shell command to agy's own
 * `invoke_subagent` (on a profile holding Docket's hooks.json, agy refuses it);
 * with `--edit`, one turn of file edits on seeded files (one replace, two in one
 * call, a new file, an append) and a second turn whose command fails; with
 * `--question`, one turn asked to put a choice to the user through agy's own ask, the first
 * option chosen; with `--background`, one turn asked to start a shell command that outlives it and
 * end at once, then a minute of listening for what agy sends with no prompt open (the command's
 * end, a reply it starts by itself); with `--no-auth`, the start with no `authenticate`, each call timed;
 * with `--slow-mcp <seconds>`, `--mcp`'s turn with `echo_back` answering only after that long,
 * printing when agy gave up on the call (how long a bridge call may wait, Gemini G); `--mcp-timeout <seconds>`
 * puts agy's `timeoutSeconds` on the server's entry; with `--ask`, the app bridge itself (HTTP mode, ask_user_question
 * listed) before a stand-in app socket that answers each question with its first option, Docket's hooks written into
 * the profile first, and a turn told to ask as an agy thread is told (Gemini G).
 * `--level <level>` sets the thinking level before the turn and `--text <prompt>`
 * replaces `--prompt`'s words (the step-time runs).
 *
 *   bun scripts/agy-live/acp-capture.ts <proof root> <profile> [--models|--prompt|--mcp|--slow-mcp <seconds>|--ask|--subagent|--edit|--question|--background|--no-auth] [--level <level>] [--text <prompt>]
 *
 * Prints the models and their efforts; the tee log is cut into a fixture
 * with scripts/agy-live/fixture.ts.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { agyAcpArgs, agyEnv, writeAgyHooks } from '../../src/main/server/antigravityProfiles'
import { AGY_AUTH_METHOD, configOptionsOf, initializeParams } from '../../src/main/server/drivers/harness/antigravityProtocol'

type Option = { optionId: string; kind?: string }

/** The option a permission ask is answered with: allow once, else the first allow. */
export function allowOnce(options: Option[]): string | null {
  return (options.find((o) => o.kind === 'allow_once') ?? options.find((o) => o.kind?.startsWith('allow')))?.optionId ?? null
}

/** One JSON-RPC message to a one-tool MCP server (`echo_back`): its answer, or null for a notification. */
export function echoAnswer(message: { id?: unknown; method?: string; params?: { protocolVersion?: string; arguments?: { text?: unknown } } }): Record<string, unknown> | null {
  if (message.id === undefined) return null
  const reply = (result: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id: message.id, result })
  if (message.method === 'initialize') return reply({ protocolVersion: message.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'capture', version: '1' } })
  if (message.method === 'tools/list')
    return reply({ tools: [{ name: 'echo_back', description: 'Returns the text it is given.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] })
  if (message.method === 'tools/call') return reply({ content: [{ type: 'text', text: String(message.params?.arguments?.text ?? '') }] })
  return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'not offered' } }
}

/** `echoAnswer` on loopback, plain JSON answers (MCP's streamable HTTP without a stream); a call answers after `delayMs`. */
function echoServer(delayMs = 0): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    if (req.method !== 'POST') return void res.writeHead(405).end()
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const message = JSON.parse(body || '{}')
      const answer = echoAnswer(message)
      if (!answer) return void res.writeHead(202).end()
      const slow = message.method === 'tools/call' && delayMs > 0
      const at = performance.now()
      const timer = setTimeout(() => {
        if (slow) console.log(`slow call answered after ${Math.round((performance.now() - at) / 1000)} s`)
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
      }, slow ? delayMs : 0)
      if (slow) res.on('close', () => !res.writableEnded && (clearTimeout(timer), console.log(`slow call given up by agy after ${Math.round((performance.now() - at) / 1000)} s`)))
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp` })))
}

/**
 * The app bridge in its HTTP mode with ask_user_question listed, before a stand-in app socket: each app.askUser is
 * answered with every question's first option, as Away would pick a recommended one. Prints what the bridge asked.
 */
async function askBridge(): Promise<{ url: string; token: string; close: () => void }> {
  const token = 'capture-token'
  const app = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (req, server) => (server.upgrade(req) ? undefined : new Response('ws only', { status: 400 })),
    websocket: {
      message(ws, data) {
        const { id, method, params } = JSON.parse(String(data)) as { id: string; method: string; params: { questions?: { question: string; options: { label: string }[] }[] } }
        console.log(`app: ${method} ${JSON.stringify(params.questions ?? params)}`)
        if (method !== 'app.askUser') return void ws.send(JSON.stringify({ id, ok: false, error: 'not offered here' }))
        const lines = (params.questions ?? []).map((q) => `- ${q.question} → ${q.options[0]?.label ?? ''}`)
        ws.send(JSON.stringify({ id, ok: true, result: `The user answered:\n${lines.join('\n')}` }))
      }
    }
  })
  const bridge = spawn(process.execPath.endsWith('bun') ? 'node' : process.execPath, [join(import.meta.dirname, '..', 'app-mcp-bridge.mjs')], {
    env: { PATH: process.env.PATH ?? '', TEMP_CODE_PORT: String(app.port), TEMP_CODE_SESSION: 'capture', TEMP_CODE_APP_TOKEN: token, TEMP_CODE_MCP_HTTP: '1', TEMP_CODE_ASK: '1' },
    stdio: ['pipe', 'pipe', 'inherit']
  })
  const port = await new Promise<number>((resolve) => createInterface({ input: bridge.stdout! }).on('line', (line) => /^listening (\d+)$/.test(line) && resolve(Number(line.split(' ')[1]))))
  return { url: `http://127.0.0.1:${port}/mcp`, token, close: () => (bridge.stdin?.end(), bridge.kill(), app.stop(true)) }
}

async function main(): Promise<void> {
  const [root, profile, flag, ...rest] = process.argv.slice(2)
  const level = rest[rest.indexOf('--level') + 1]
  const own = rest.includes('--text') ? rest[rest.indexOf('--text') + 1] : undefined
  const cwd = join(root, 'work')
  mkdirSync(cwd, { recursive: true })
  // The hooks a thread's start writes, from this tree: agy's own ask_question refused.
  if (flag === '--ask') writeAgyHooks(join(profile, 'config'))
  const child = spawn(join(root, 'bin', 'agy-tee'), agyAcpArgs(profile), { cwd, env: agyEnv(profile), stdio: ['pipe', 'pipe', 'inherit'] })
  let next = 1
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>()
  const send = (frame: Record<string, unknown>): void => void child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
  const request = (method: string, params: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = next++
      waiting.set(id, { resolve, reject })
      send({ id, method, params })
    })
  createInterface({ input: child.stdout }).on('line', (line) => {
    let frame: { id?: number; method?: string; params?: { options?: Option[] }; result?: unknown; error?: unknown }
    try {
      frame = JSON.parse(line)
    } catch {
      return
    }
    if (frame.method === 'session/request_permission' && frame.id !== undefined) {
      const optionId = allowOnce(frame.params?.options ?? [])
      send({ id: frame.id, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } })
    } else if (frame.method && frame.id !== undefined) {
      send({ id: frame.id, error: { code: -32601, message: 'not offered' } })
    } else if (frame.id !== undefined && waiting.has(frame.id)) {
      const w = waiting.get(frame.id)!
      waiting.delete(frame.id)
      if (frame.error) w.reject(frame.error)
      else w.resolve(frame.result)
    }
  })
  const slowSeconds = flag === '--slow-mcp' ? Number(rest[0]) : 0
  const echo = flag === '--mcp' || flag === '--slow-mcp' ? await echoServer(slowSeconds * 1000) : null
  try {
    const timed = async <T>(label: string, call: () => Promise<T>): Promise<T> => {
      const at = performance.now()
      try {
        return await call()
      } finally {
        console.log(`${label}: ${Math.round(performance.now() - at)} ms`)
      }
    }
    await timed('initialize', () => request('initialize', initializeParams('capture')))
    if (flag !== '--no-auth') await timed('authenticate', () => request('authenticate', { methodId: AGY_AUTH_METHOD }).catch(() => undefined))
    // `--mcp-timeout <seconds>` tries agy's own per-server deadline field on the session's entry.
    const mcpTimeout = rest.includes('--mcp-timeout') ? Number(rest[rest.indexOf('--mcp-timeout') + 1]) : 0
    const asker = flag === '--ask' ? await askBridge() : null
    const mcpServers = echo
      ? [{ type: 'http', name: 'probe', url: echo.url, headers: [], ...(mcpTimeout ? { timeoutSeconds: mcpTimeout } : {}) }]
      : asker
        ? [{ type: 'http', name: 'app', url: asker.url, headers: [{ name: 'Authorization', value: `Bearer ${asker.token}` }] }]
        : []
    const made = (await timed('session/new', () => request('session/new', { cwd, mcpServers }))) as { sessionId: string; configOptions?: unknown }
    // read as the driver reads them: a shape it cannot parse prints nothing here
    for (const option of configOptionsOf(made.configOptions)) console.log(`${option.id} (${option.category}): ${option.choices.map((c) => c.value).join(', ')}`)
    if (rest.includes('--level') && level) {
      const set = (await request('session/set_config_option', { sessionId: made.sessionId, configId: 'thought_level', value: level })) as { configOptions?: unknown }
      console.log('level:', configOptionsOf(set.configOptions).find((o) => o.id === 'thought_level')?.current)
    }
    if (flag === '--models') {
      // each model chosen in turn, as the catalog probe does, then agy's own pick again
      const options = configOptionsOf(made.configOptions)
      const picker = options.find((o) => o.id === 'model')
      // (readModels in harness/antigravityCatalog.ts: the current model is not chosen again first)
      let current = picker?.current ?? null
      for (const choice of [...(picker?.choices ?? []), ...(picker?.current ? [{ value: picker.current }] : [])]) {
        if (choice.value === current) continue
        current = choice.value
        const set = (await request('session/set_config_option', { sessionId: made.sessionId, configId: 'model', value: choice.value })) as { configOptions?: unknown }
        const levels = configOptionsOf(set.configOptions).find((o) => o.id === 'thought_level')
        console.log(`${choice.value}: ${levels?.choices.map((c) => c.value).join(', ') ?? '(none)'} (${levels?.current ?? '-'})`)
      }
    }
    if (flag === '--prompt') {
      const end = await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text: own ?? 'Run the shell command `echo capture` in the terminal and reply with its output.' }] })
      console.log('prompt:', JSON.stringify(end))
    }
    if (flag === '--mcp' || flag === '--slow-mcp') {
      const at = performance.now()
      const end = await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text: own ?? 'Call the echo_back tool of the "probe" MCP server with text "mcp-capture" and reply with what it answered.' }] })
      console.log(`mcp (${Math.round((performance.now() - at) / 1000)} s):`, JSON.stringify(end))
    }
    if (flag === '--edit') {
      rmSync(join(cwd, 'new.txt'), { force: true })
      writeFileSync(join(cwd, 'notes.txt'), 'alpha\nbeta\ngamma\n')
      writeFileSync(join(cwd, 'list.txt'), 'one\ntwo\nthree\n')
      const text =
        'Use your file tools, never the shell, one call per step: 1) in notes.txt replace the line beta with BETA; 2) in list.txt change one to ONE and three to THREE in a single call; 3) create new.txt holding the line hello; 4) append the line delta to the end of notes.txt. Reply done.'
      console.log('edit:', JSON.stringify(await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text }] })))
      const fail = 'Run the shell command `ls /no-such-capture-dir` in the terminal and reply with its exit code.'
      console.log('fail:', JSON.stringify(await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text: fail }] })))
    }
    if (flag === '--subagent') {
      const text = 'Use your invoke_subagent tool to start one subagent whose only task is to run the shell command `echo sub-capture` and report its output. Do not run the command yourself. Reply with what the subagent reported.'
      const end = await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text }] })
      console.log('subagent:', JSON.stringify(end))
    }
    if (flag === '--background') {
      const text = own ?? 'Start the shell command `sleep 20 && echo bg-capture` so that it keeps running in the background, without waiting for it to finish. Then end your turn at once by replying "started". Do not check on it.'
      const end = await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text }] })
      console.log('background:', JSON.stringify(end))
      // What agy sends with no prompt of ours open: the tee log keeps every frame.
      await new Promise((r) => setTimeout(r, 60_000))
    }
    if (flag === '--ask') {
      // The words an agy thread with the bridge reads (threads.ts questionToolNote), then the ask.
      const rule =
        'To ask the user anything with options, you MUST call the ask_user_question tool of the MCP server named "app" (through call_mcp_tool), never your own ask_question, whose options never reach the user.'
      const text = `${rule}\n\nBefore you do anything else, ask the user one question with two options: "Tabs" or "Spaces" for indentation. Then reply with the one word they chose.`
      const at = performance.now()
      const end = await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text }] })
      console.log(`ask (${Math.round((performance.now() - at) / 1000)} s):`, JSON.stringify(end))
      asker?.close()
    }
    if (flag === '--question') {
      const text = 'Before you do anything else, ask the user one question with two options: "Tabs" or "Spaces" for indentation. Use your own tool for asking the user, not plain text. Then reply with the one word they chose.'
      const end = await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text }] })
      console.log('question:', JSON.stringify(end))
    }
  } finally {
    child.kill('SIGTERM')
    echo?.server.close()
  }
}

if (import.meta.main) await main()
