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
 * end, a reply it starts by itself); with `--no-auth`, the start with no `authenticate`, each call timed.
 * `--level <level>` sets the thinking level before the turn and `--text <prompt>`
 * replaces `--prompt`'s words (the step-time runs).
 *
 *   bun scripts/agy-live/acp-capture.ts <proof root> <profile> [--models|--prompt|--mcp|--subagent|--edit|--question|--background|--no-auth] [--level <level>] [--text <prompt>]
 *
 * Prints the models and their efforts; the tee log is cut into a fixture
 * with scripts/agy-live/fixture.ts.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { agyAcpArgs, agyEnv } from '../../src/main/server/antigravityProfiles'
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

/** `echoAnswer` on loopback, plain JSON answers (MCP's streamable HTTP without a stream). */
function echoServer(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    if (req.method !== 'POST') return void res.writeHead(405).end()
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const answer = echoAnswer(JSON.parse(body || '{}'))
      if (!answer) return void res.writeHead(202).end()
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp` })))
}

async function main(): Promise<void> {
  const [root, profile, flag, ...rest] = process.argv.slice(2)
  const level = rest[rest.indexOf('--level') + 1]
  const own = rest.includes('--text') ? rest[rest.indexOf('--text') + 1] : undefined
  const cwd = join(root, 'work')
  mkdirSync(cwd, { recursive: true })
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
  const echo = flag === '--mcp' ? await echoServer() : null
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
    const mcpServers = echo ? [{ type: 'http', name: 'probe', url: echo.url, headers: [] }] : []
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
    if (flag === '--mcp') {
      const end = await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text: 'Call the echo_back tool of the "probe" MCP server with text "mcp-capture" and reply with what it answered.' }] })
      console.log('mcp:', JSON.stringify(end))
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
