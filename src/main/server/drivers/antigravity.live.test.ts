import { once } from 'node:events'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { configure } from 'aliax-core'
import { WebSocket } from 'ws'
import { scrub } from '../../../../scripts/agy-live/scrub'
import type { RunningServer } from '../index'

// The live proof (docs/agents/antigravity.md, "Live proof"): Google's real
// agy, signed in by Landon in the proof folder, through a real host — the
// registry, the driver and the app's HTTP tools — over its own WebSocket.
// Opt-in twice: the proof folder, and the checks to run, so no run makes
// more turns on his account than it names:
//
//   TEMP_CODE_AGY_LIVE=~/agy-proof TEMP_CODE_AGY_LIVE_CHECKS=stream NODE_ENV=test bunx vitest run src/main/server/drivers/antigravity.live.test.ts
//
// agy runs as <proof>/bin/agy-tee (scripts/agy-live/tee.mjs), which logs
// every ACP line to <proof>/tee; each check writes its rows, scrubbed, to
// <proof>/runs/<check>.json. The host's own data is <proof>/server, apart
// from the installed app's and from the real Aliax vault.
const LIVE = process.env.TEMP_CODE_AGY_LIVE ?? ''
const CHECKS = new Set((process.env.TEMP_CODE_AGY_LIVE_CHECKS ?? '').split(',').filter(Boolean))
const want = (check: string): boolean => !!LIVE && CHECKS.has(check)

vi.mock('./binaries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./binaries')>()),
  resolveAgyBinary: async () => ({ path: join(process.env.TEMP_CODE_AGY_LIVE ?? '', 'bin', 'agy-tee'), version: '1.5.26' })
}))

type Frame = { ok: boolean; result?: unknown; error?: string }
type Row = { seq: number; event: { type: string; [k: string]: unknown } }
let server: RunningServer
let ws: WebSocket
let next = 1
const pending = new Map<string, (frame: Frame) => void>()
const request = (method: string, params?: unknown): Promise<Frame> =>
  new Promise((resolve) => {
    const id = String(next++)
    pending.set(id, resolve)
    ws.send(JSON.stringify({ id, method, ...(params === undefined ? {} : { params }) }))
  })
const ok = async (method: string, params?: unknown): Promise<unknown> => {
  const frame = await request(method, params)
  if (!frame.ok) throw new Error(`${method}: ${frame.error}`)
  return frame.result
}

beforeAll(async () => {
  if (!LIVE || CHECKS.size === 0) return
  const host = join(LIVE, 'server')
  const app = join(host, 'app')
  mkdirSync(join(app, 'out', 'renderer'), { recursive: true })
  mkdirSync(join(app, 'scripts'), { recursive: true })
  writeFileSync(join(app, 'out', 'renderer', 'index.html'), '<!doctype html><html><body></body></html>')
  // a copy: the bridge runs only as its own main module, which a symlink's path is not
  copyFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs'), join(app, 'scripts', 'app-mcp-bridge.mjs'))
  // the profiles Landon signed in, where the host looks for them
  if (!existsSync(join(host, 'antigravity-accounts'))) symlinkSync(join(LIVE, 'antigravity-accounts'), join(host, 'antigravity-accounts'))
  mkdirSync(join(LIVE, 'runs'), { recursive: true })
  configure({
    dataDir: join(LIVE, 'aliax'),
    fetch: async () => {
      throw new Error('no network for the proof vault')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Docket Proof Safe Storage' },
    appName: 'docket-agy-proof'
  })
  const { startServer } = await import('../index')
  server = await startServer(join(host, 'app.db'), { claimShim: false, remotePort: 0, appPath: app, dataDir: host })
  // G1's offered rule, as the Doctor row and the sign-in check would set it
  const { setAntigravityHost } = await import('@shared/antigravity')
  setAntigravityHost({ installed: true, signedIn: true })
  ws = new WebSocket(`ws://127.0.0.1:${server.port}`)
  await once(ws, 'open')
  ws.on('message', (d) => {
    const frame = JSON.parse(String(d))
    if (!frame.push) pending.get(frame.id)?.(frame)
  })
}, 120_000)
afterAll(async () => {
  ws?.close()
  await server?.close()
})

async function thread(title: string, permission: 'safe' | 'edits' | 'auto' = 'safe'): Promise<string> {
  const cwd = join(LIVE, 'work')
  mkdirSync(cwd, { recursive: true })
  const made = (await ok('session.create', { provider: 'antigravity', model: '', cwd, title, permission })) as { id: string }
  return made.id
}

async function rows(sessionId: string, afterSeq = 0): Promise<Row[]> {
  const result = (await ok('session.events', { sessionId, afterSeq })) as Row[] | { rows?: Row[]; events?: Row[] }
  return Array.isArray(result) ? result : (result.rows ?? result.events ?? [])
}

/** Rows until `done` says so, or the time is up; every row the thread wrote in that time. */
async function until(sessionId: string, done: (seen: Row[]) => boolean, ms = 180_000, from = 0): Promise<Row[]> {
  const seen: Row[] = []
  let after = from
  const end = Date.now() + ms
  while (Date.now() < end) {
    for (const row of await rows(sessionId, after)) {
      seen.push(row)
      after = Math.max(after, row.seq)
    }
    if (done(seen)) return seen
    await new Promise((r) => setTimeout(r, 400))
  }
  return seen
}

const ended = (seen: Row[]): boolean => seen.some((r) => r.event.type === 'turn-complete' || (r.event.type === 'status' && r.event.status === 'idle' && seen.some((s) => s.event.type === 'error')))
const saidSomething = (seen: Row[]): boolean => seen.some((r) => r.event.type === 'assistant-text' || r.event.type === 'thinking')
const types = (seen: Row[]): string[] => seen.map((r) => r.event.type)
const text = (seen: Row[]): string =>
  seen
    .filter((r) => r.event.type === 'assistant-text')
    .map((r) => String(r.event.text ?? ''))
    .join('')

function keep(check: string, seen: Row[], extra: Record<string, unknown> = {}): void {
  const body = JSON.stringify({ check, at: new Date().toISOString(), ...extra, rows: seen.map((r) => r.event) }, null, 2)
  writeFileSync(join(LIVE, 'runs', `${check}.json`), body.split('\n').map(scrub).join('\n'), { mode: 0o600 })
  console.log(`[agy live] ${check}: ${[...new Set(types(seen))].join(' ')}`)
}

/** The agy a thread runs, by the thread mark the driver gives its child. */
function agyPids(sessionId: string): number[] {
  const pids: number[] = []
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    try {
      const environ = readFileSync(`/proc/${name}/environ`, 'utf8')
      const cmd = readFileSync(`/proc/${name}/cmdline`, 'utf8')
      if (environ.includes(`TEMP_CODE_THREAD=${sessionId}\0`) && cmd.includes('agy')) pids.push(Number(name))
    } catch {
      // gone, or not ours
    }
  }
  return pids
}

describe.skipIf(!LIVE || CHECKS.size === 0)('Antigravity live, against Google', () => {
  it.skipIf(!want('signed-out'))('signed out: the thread fails as not signed in', async () => {
    const id = await thread('Live: signed out')
    await request('session.send', { sessionId: id, text: 'Say hi.' })
    const seen = await until(id, (s) => s.some((r) => r.event.type === 'error'), 60_000)
    keep('signed-out', seen)
    expect(JSON.stringify(seen)).toMatch(/not signed in/i)
  }, 120_000)

  it.skipIf(!want('stream'))('a streamed turn', async () => {
    const id = await thread('Live: stream')
    await ok('session.send', { sessionId: id, text: 'Reply with the single word: pong' })
    const seen = await until(id, ended)
    keep('stream', seen, { reply: text(seen) })
    expect(types(seen)).toContain('turn-complete')
  }, 240_000)

  it.skipIf(!want('tools'))("an app tool through agy's MCP", async () => {
    const id = await thread('Live: tools', 'auto')
    await ok('session.send', {
      sessionId: id,
      text: 'Call the post_status tool of the "app" MCP server with status "Checking the app tools from Antigravity." Then reply with what the tool answered, nothing else.'
    })
    const seen = await until(id, ended)
    keep('tools', seen, { reply: text(seen) })
    expect(types(seen)).toContain('turn-complete')
  }, 240_000)

  it.skipIf(!want('approval'))('an approval asked and answered, then Full access answering by itself', async () => {
    const id = await thread('Live: approval', 'safe')
    await ok('session.send', { sessionId: id, text: 'Run the shell command `echo live-proof` in the terminal and reply with its output.' })
    const asked = await until(id, (s) => s.some((r) => r.event.type === 'approval-request') || ended(s))
    const card = asked.find((r) => r.event.type === 'approval-request')
    if (card) await ok('session.approve', { sessionId: id, requestId: card.event.requestId, allow: true })
    const rest = await until(id, ended, 180_000, asked.at(-1)?.seq ?? 0)
    keep('approval', [...asked, ...rest], { reply: text(rest) })
    expect(card).toBeTruthy()

    const full = await thread('Live: full access', 'auto')
    await ok('session.send', { sessionId: full, text: 'Run the shell command `echo full-access` in the terminal and reply with its output.' })
    const seen = await until(full, ended)
    keep('full-access', seen, { reply: text(seen) })
    expect(types(seen)).not.toContain('approval-request')
  }, 480_000)

  it.skipIf(!want('cancel'))('cancel mid-turn', async () => {
    const id = await thread('Live: cancel')
    await ok('session.send', { sessionId: id, text: 'Write the numbers from 1 to 300, one per line, with nothing else.' })
    const started = await until(id, saidSomething, 60_000)
    const at = Date.now()
    await ok('session.interrupt', { sessionId: id })
    const rest = await until(id, (s) => s.some((r) => r.event.type === 'turn-complete' || r.event.type === 'interrupted' || (r.event.type === 'status' && r.event.status === 'idle')), 30_000, started.at(-1)?.seq ?? 0)
    keep('cancel', [...started, ...rest], { stopMs: Date.now() - at })
    expect(Date.now() - at).toBeLessThan(15_000)
  }, 240_000)

  it.skipIf(!want('steer'))('a steer mid-turn', async () => {
    const id = await thread('Live: steer')
    await ok('session.send', { sessionId: id, text: 'Write a list of 40 fruits, one per line, with nothing else.' })
    const started = await until(id, saidSomething, 60_000)
    const steered = await ok('queue.add', { sessionId: id, text: 'Stop the list now and reply only with the word: steered', steer: true })
    const rest = await until(id, ended, 180_000, started.at(-1)?.seq ?? 0)
    keep('steer', [...started, ...rest], { steered, reply: text(rest) })
  }, 300_000)

  it.skipIf(!want('resume'))('resume after the child is killed', async () => {
    const id = await thread('Live: resume')
    await ok('session.send', { sessionId: id, text: 'Remember the word "heron". Reply only with: ok' })
    const first = await until(id, ended)
    const pids = agyPids(id)
    for (const pid of pids) process.kill(pid, 'SIGKILL')
    await new Promise((r) => setTimeout(r, 2_000))
    await ok('session.send', { sessionId: id, text: 'What word did I ask you to remember? Reply with that word alone.' })
    const second = await until(id, ended, 180_000, first.at(-1)?.seq ?? 0)
    keep('resume', [...first, ...second], { killed: pids.length, reply: text(second) })
    expect(text(second).toLowerCase()).toContain('heron')
  }, 420_000)

  it.skipIf(!want('compact'))('/compact', async () => {
    const id = await thread('Live: compact')
    await ok('session.send', { sessionId: id, text: 'Reply only with: ready' })
    const first = await until(id, ended)
    await ok('session.compact', { sessionId: id })
    const rest = await until(id, (s) => s.some((r) => r.event.type === 'compaction' && r.event.phase !== 'start') || s.some((r) => r.event.type === 'error'), 180_000, first.at(-1)?.seq ?? 0)
    keep('compact', [...first, ...rest])
    expect(rest.some((r) => r.event.type === 'compaction' && r.event.phase === 'done')).toBe(true)
  }, 420_000)
})
