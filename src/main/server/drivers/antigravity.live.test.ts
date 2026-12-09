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
//
// With TEMP_CODE_AGY_LIVE_HOST=<userData> the checks run on that running
// host instead (the box's Docket, signed in through Aliax), over its local
// socket as tc-local does; its agy is its own, so nothing is teed.
const LIVE = process.env.TEMP_CODE_AGY_LIVE ?? ''
const HOST = process.env.TEMP_CODE_AGY_LIVE_HOST ?? ''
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
  mkdirSync(join(LIVE, 'runs'), { recursive: true })
  if (HOST) return connect(JSON.parse(readFileSync(join(HOST, 'server.json'), 'utf8')).port)
  const host = join(LIVE, 'server')
  const app = join(host, 'app')
  mkdirSync(join(app, 'out', 'renderer'), { recursive: true })
  mkdirSync(join(app, 'scripts'), { recursive: true })
  writeFileSync(join(app, 'out', 'renderer', 'index.html'), '<!doctype html><html><body></body></html>')
  // a copy: the bridge runs only as its own main module, which a symlink's path is not
  copyFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs'), join(app, 'scripts', 'app-mcp-bridge.mjs'))
  // the profiles Landon signed in, where the host looks for them
  if (!existsSync(join(host, 'antigravity-accounts'))) symlinkSync(join(LIVE, 'antigravity-accounts'), join(host, 'antigravity-accounts'))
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
  await connect(server.port)
}, 120_000)

async function connect(port: number): Promise<void> {
  ws = new WebSocket(`ws://127.0.0.1:${port}`)
  await once(ws, 'open')
  ws.on('message', (d) => {
    const frame = JSON.parse(String(d))
    if (!frame.push) pending.get(frame.id)?.(frame)
  })
}

// On a running host the proof's threads are archived when it ends, so his rail keeps none of them.
const made: string[] = []
afterAll(async () => {
  if (HOST) for (const sessionId of made) await request('session.archive', { sessionId, archived: true }).catch(() => undefined)
  ws?.close()
  await server?.close()
})

async function thread(title: string, permission: 'safe' | 'edits' | 'auto' = 'safe', workspace?: { id: string; path: string }): Promise<string> {
  const cwd = workspace?.path ?? join(LIVE, 'work')
  mkdirSync(cwd, { recursive: true })
  // a Work thread must say its type (work/scope.ts); a chat is the lightest
  const at = workspace ? { workspaceId: workspace.id, threadType: 'chat' } : {}
  const { id } = (await ok('session.create', { provider: 'antigravity', model: '', cwd, title: `AG proof: ${title}`, permission, ...at })) as { id: string }
  made.push(id)
  return id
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
    // agy streams deltas, then the block whole (delta false): the whole ones are the reply
    .filter((r) => r.event.type === 'assistant-text' && r.event.delta !== true)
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

// A handful of short turns on his account, no more: one thread streams, is
// killed and resumed, then compacted; one turn calls an app tool and the
// shell at Full access; then a card, a cancel, a steer and a Work turn.
describe.skipIf(!LIVE || CHECKS.size === 0)('Antigravity live, against Google', () => {
  it.skipIf(!want('signed-out'))('signed out: the thread fails as not signed in', async () => {
    const id = await thread('signed out')
    await request('session.send', { sessionId: id, text: 'Say hi.' })
    const seen = await until(id, (s) => s.some((r) => r.event.type === 'error'), 60_000)
    keep('signed-out', seen)
    expect(JSON.stringify(seen)).toMatch(/not signed in/i)
  }, 120_000)

  it.skipIf(!want('core'))('a streamed turn, resume after the child is killed, then /compact', async () => {
    const id = await thread('stream, resume, compact')
    await ok('session.send', { sessionId: id, text: 'Remember the word "heron". Reply only with: pong' })
    const first = await until(id, ended)
    // the first request's size (prompt-overhead.md): the input tokens of the thread's first turn
    const firstRequest = first.find((r) => r.event.type === 'usage')?.event ?? null
    keep('stream', first, { reply: text(first), firstRequest })
    expect(types(first)).toContain('turn-complete')

    const pids = agyPids(id)
    for (const pid of pids) process.kill(pid, 'SIGKILL')
    await new Promise((r) => setTimeout(r, 2_000))
    await ok('session.send', { sessionId: id, text: 'What word did I ask you to remember? Reply with that word alone.' })
    const second = await until(id, ended, 180_000, first.at(-1)?.seq ?? 0)
    keep('resume', second, { killed: pids.length, reply: text(second) })
    expect(text(second).toLowerCase()).toContain('heron')

    await ok('session.compact', { sessionId: id })
    const squeezed = await until(id, (s) => s.some((r) => r.event.type === 'compaction' && r.event.phase !== 'start') || s.some((r) => r.event.type === 'error'), 180_000, second.at(-1)?.seq ?? 0)
    keep('compact', squeezed)
    expect(squeezed.some((r) => r.event.type === 'compaction' && r.event.phase === 'done')).toBe(true)
  }, 720_000)

  it.skipIf(!want('tools'))("an app tool through agy's MCP, and the shell at Full access with no card", async () => {
    const id = await thread('tools at full access', 'auto')
    await ok('session.send', {
      sessionId: id,
      text: 'Call the post_status tool of the "app" MCP server with status "Checking the app tools from Antigravity." Then run the shell command `echo full-access` in the terminal. Reply with what the tool answered and the command printed, nothing else.'
    })
    const seen = await until(id, ended)
    keep('tools', seen, { reply: text(seen) })
    expect(types(seen)).toContain('turn-complete')
    expect(types(seen)).not.toContain('approval-request')
  }, 240_000)

  it.skipIf(!want('plan'))("agy's checklist lands on the board: update_plan calls, and the host's own tally done", async () => {
    const id = await thread('checklist on the board', 'auto')
    await ok('session.send', {
      sessionId: id,
      text: 'Keep a step list with your own checklist tool: exactly two steps, "Say the word" and "Finish up". Work them one at a time — mark each in progress, do it, mark it done — and when both are done reply only with: planned'
    })
    const seen = await until(id, ended, 240_000)
    const plans = seen.filter((r) => r.event.type === 'tool-call' && r.event.name === 'update_plan')
    const summaries = (await ok('session.list')) as { id: string; tasks?: { done: number; total: number } | null }[]
    const tally = summaries.find((s) => s.id === id)?.tasks ?? null
    keep('plan', seen, { reply: text(seen), plans: plans.map((r) => r.event.input), tally })
    expect(types(seen)).toContain('turn-complete')
    // The checklist reached the event log as the todo tool every other harness uses…
    expect(plans.length).toBeGreaterThanOrEqual(2)
    // …and the host's own tally — what the board, the master and the phone read — counted it to done.
    expect(tally).toBeTruthy()
    expect(tally!.total).toBeGreaterThanOrEqual(2)
    expect(tally!.done).toBe(tally!.total)
  }, 300_000)

  it.skipIf(!want('approval'))('an approval asked and answered', async () => {
    const id = await thread('approval', 'safe')
    await ok('session.send', { sessionId: id, text: 'Run the shell command `echo live-proof` in the terminal and reply with its output.' })
    const asked = await until(id, (s) => s.some((r) => r.event.type === 'approval-request') || ended(s))
    const card = asked.find((r) => r.event.type === 'approval-request')
    if (card) await ok('session.approve', { sessionId: id, requestId: card.event.requestId, allow: true })
    const rest = card ? await until(id, ended, 180_000, asked.at(-1)?.seq ?? 0) : []
    const seen = [...asked, ...rest]
    keep('approval', seen, { reply: text(seen) })
    // with his Code Away on, Away answers the ask and no card is drawn (away.ts decideAsk)
    const away = (await ok('away.get')) as { code?: boolean }
    if (away.code) expect(seen.some((r) => r.event.type === 'notice' && r.event.kind === 'away')).toBe(true)
    else expect(card).toBeTruthy()
  }, 300_000)

  it.skipIf(!want('cancel'))('cancel mid-turn', async () => {
    const id = await thread('cancel')
    await ok('session.send', { sessionId: id, text: 'Write the numbers from 1 to 300, one per line, with nothing else.' })
    const started = await until(id, saidSomething, 60_000)
    const at = Date.now()
    await ok('session.interrupt', { sessionId: id })
    const rest = await until(id, (s) => s.some((r) => r.event.type === 'turn-complete' || r.event.type === 'interrupted' || (r.event.type === 'status' && r.event.status === 'idle')), 30_000, started.at(-1)?.seq ?? 0)
    keep('cancel', [...started, ...rest], { stopMs: Date.now() - at })
    expect(Date.now() - at).toBeLessThan(15_000)
  }, 240_000)

  it.skipIf(!want('steer'))('a steer mid-turn', async () => {
    const id = await thread('steer')
    await ok('session.send', { sessionId: id, text: 'Write a list of 40 fruits, one per line, with nothing else.' })
    const started = await until(id, saidSomething, 60_000)
    const steered = await ok('queue.add', { sessionId: id, text: 'Stop the list now and reply only with the word: steered', steer: true })
    const rest = await until(id, ended, 180_000, started.at(-1)?.seq ?? 0)
    keep('steer', [...started, ...rest], { steered, reply: text(rest) })
  }, 300_000)

  // TEMP_CODE_AGY_LIVE_WORK=<workspace id> names a Work workspace of the host (G13's fenced start).
  it.skipIf(!want('work') || !process.env.TEMP_CODE_AGY_LIVE_WORK)('a Work thread turn, fenced', async () => {
    const wid = process.env.TEMP_CODE_AGY_LIVE_WORK ?? ''
    const spaces = (await ok('workspace.list')) as { id: string; path: string }[]
    const space = spaces.find((w) => w.id === wid)
    if (!space) throw new Error(`no workspace ${wid}`)
    const id = await thread('Work turn', 'safe', space)
    await ok('session.send', { sessionId: id, text: 'Reply only with: work-ok' })
    const seen = await until(id, ended)
    keep('work', seen, { reply: text(seen) })
    expect(types(seen)).toContain('turn-complete')
  }, 240_000)
})
