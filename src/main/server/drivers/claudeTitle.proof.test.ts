import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'

/**
 * A thread's title keeps the CLI from asking a model for one, proven on the real CLI through the driver. Without a
 * title the CLI sends the whole first message a second time, uncached, to name the session. A stand-in API on the
 * loopback answers every request and keeps its body: no model is called and nothing leaves the machine.
 */

vi.mock('electron', () => ({ nativeImage: {} }))
let origin = ''
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: origin }) }))

const { claudeDriver } = await import('./claude')

interface Body { system?: unknown; messages: unknown; tools?: unknown[] }
interface Seen { bytes: number; body: Body }

let dir: string
let api: Server
const seen: Seen[] = []

/** The stand-in's whole answer to a streamed request. */
const reply = (): string =>
  [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '{"title":"Stand-in"}' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: 'message_stop' }
  ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')

beforeAll(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-claude-title-')))
  api = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks)
      if (req.method !== 'POST' || !/\/v1\/messages(\?|$)/.test(req.url ?? '')) {
        res.writeHead(404, { 'content-type': 'application/json' }).end('{}')
        return
      }
      seen.push({ bytes: raw.length, body: JSON.parse(raw.toString()) as Body })
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(reply())
    })
  })
  await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok))
  origin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`
  // Nothing of the shell's own Claude session, sign-in or settings reaches the CLI.
  for (const key of Object.keys(process.env)) if (/^(CLAUDE|ANTHROPIC|TEMP_CODE)/.test(key)) vi.stubEnv(key, undefined)
  const config = join(dir, 'config')
  mkdirSync(config)
  mkdirSync(join(dir, 'repo'))
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }))
  vi.stubEnv('HOME', join(dir, 'home'))
  vi.stubEnv('CLAUDE_CONFIG_DIR', config)
  vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'routed')
})

afterAll(async () => {
  vi.unstubAllEnvs()
  await new Promise((ok) => api.close(ok))
  rmSync(dir, { recursive: true, force: true })
})

const BRIEF = `Say hello. ${'The rest of a long brief. '.repeat(400)}`

/** What the stand-in saw of one first message under `title`. */
async function firstMessage(title: string): Promise<Seen[]> {
  const from = seen.length
  let done = (): void => {}
  const idle = new Promise<void>((ok) => { done = ok })
  const handle = await claudeDriver.start({
    session: { id: 'title-proof', title, provider: 'claude', cwd: join(dir, 'repo'), model: 'claude-opus-5-5', reasoning: 'high', permission: 'safe', context1m: false, nativeId: null } as SessionMeta,
    emit: (e: AgentEvent) => { if (e.type === 'status' && e.status === 'idle') done() },
    setNativeId: () => {},
    requestApproval: async () => false
  })
  try {
    await handle.send(BRIEF)
    await idle
    // The title request runs beside the turn: give a late one its time.
    await new Promise((ok) => setTimeout(ok, 3_000))
  } finally {
    await handle.dispose()
  }
  return seen.slice(from)
}

/** The turn's own request carries the tools; the title's carries none. */
const turnOf = (all: Seen[]): Seen => all.find((s) => s.body.tools?.length)!
const sidesOf = (all: Seen[]): Seen[] => all.filter((s) => !s.body.tools?.length)

it('a titled thread sends its first message once; an untitled one sends it again for a title', async () => {
  const without = await firstMessage('')
  const titled = await firstMessage('Zebra crossing')
  const line = (all: Seen[]): string => `${all.length} requests; beside the turn: ${sidesOf(all).map((s) => `${s.bytes} bytes`).join(', ') || 'none'}`
  console.log(`no title:   ${line(without)}\nwith title: ${line(titled)}`)
  // The control: without it a CLI that dropped the title request would pass for ours.
  expect(sidesOf(without)).toHaveLength(1)
  expect(JSON.stringify(sidesOf(without)[0].body)).toContain('The rest of a long brief.')
  expect(sidesOf(titled)).toHaveLength(0)
  // The title is the CLI's record alone: no word of it is in what the model reads.
  expect(JSON.stringify(turnOf(titled).body)).not.toContain('Zebra crossing')
  for (const part of ['system', 'messages', 'tools'] as const) expect(turnOf(titled).body[part]).toEqual(turnOf(without).body[part])
}, 120_000)
