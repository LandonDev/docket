/**
 * The live proof's raw ACP capture (docs/agents/antigravity.md, "Live proof"):
 * the box's agy, on a profile Landon signed in through Aliax, run through the
 * proof's tee (<proof>/bin/agy-tee), with no MCP server and no host, so the
 * profile's skills link is never touched. It says initialize, authenticate,
 * session/new (the model list, configOptions) and, with `--prompt`, one short
 * turn that runs a shell command, the permission answered allow-once.
 *
 *   bun scripts/agy-live/acp-capture.ts <proof root> <profile> [--prompt]
 *
 * Prints the models and their efforts; the tee log is cut into a fixture
 * with scripts/agy-live/fixture.ts.
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { agyAcpArgs, agyEnv } from '../../src/main/server/antigravityProfiles'
import { AGY_AUTH_METHOD, configOptionsOf, initializeParams } from '../../src/main/server/drivers/harness/antigravityProtocol'

type Option = { optionId: string; kind?: string }

/** The option a permission ask is answered with: allow once, else the first allow. */
export function allowOnce(options: Option[]): string | null {
  return (options.find((o) => o.kind === 'allow_once') ?? options.find((o) => o.kind?.startsWith('allow')))?.optionId ?? null
}

async function main(): Promise<void> {
  const [root, profile, flag] = process.argv.slice(2)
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
  try {
    await request('initialize', initializeParams('capture'))
    await request('authenticate', { methodId: AGY_AUTH_METHOD }).catch(() => undefined)
    const made = (await request('session/new', { cwd, mcpServers: [] })) as { sessionId: string; configOptions?: unknown }
    // read as the driver reads them: a shape it cannot parse prints nothing here
    for (const option of configOptionsOf(made.configOptions)) console.log(`${option.id} (${option.category}): ${option.choices.map((c) => c.value).join(', ')}`)
    if (flag === '--prompt') {
      const end = await request('session/prompt', { sessionId: made.sessionId, prompt: [{ type: 'text', text: 'Run the shell command `echo capture` in the terminal and reply with its output.' }] })
      console.log('prompt:', JSON.stringify(end))
    }
  } finally {
    child.kill('SIGTERM')
  }
}

if (import.meta.main) await main()
