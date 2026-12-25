import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { configure } from 'aliax-core'
import { WebSocket } from 'ws'
import { SERVERS_ANSWERS } from '@shared/contract-servers'
import { SERVER_STREAM_PATH } from '@shared/servers/wire'
import { windowText } from '@shared/windowProof'
import type { RunningServer } from '../index'

/** Servers' seam on a real host with nothing behind it yet: who gets past the door, and what they hear. */
const WINDOW_SECRET = 'isolated-servers-test-window'
let root: string
let desk: RunningServer

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-servers-server-'))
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
  // Work's context first, or Vitest may wait on one import cycle from both sides (video.server.test.ts).
  await import('../work/ctx')
  const { startServer } = await import('../index')
  desk = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, desktop: true, windowSecret: WINDOW_SECRET, operator: () => false })
}, 120_000)
afterAll(async () => {
  await desk?.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

type Answer = { ok: boolean; result?: unknown; error?: string }
/** The answers of one socket, in order; `window` says this start's window secret first. */
async function ask(calls: [method: string, params: unknown][], window: boolean): Promise<Answer[]> {
  const ws = new WebSocket(`ws://127.0.0.1:${desk.port}`)
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject))
  if (window) ws.send(windowText(WINDOW_SECRET))
  const out: Answer[] = []
  for (const [method, params] of calls) {
    const id = `${out.length}`
    const answer = new Promise<Answer>((resolve) =>
      ws.on('message', (d) => {
        const frame = JSON.parse(String(d))
        if (!frame.push && frame.id === id) resolve(frame)
      })
    )
    ws.send(JSON.stringify({ id, method, params }))
    out.push(await answer)
  }
  ws.close()
  return out
}
const refusedUpgrade = (port: number): Promise<number | undefined> =>
  new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${SERVER_STREAM_PATH}stream_12345?ticket=x`)
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode))
    ws.on('error', () => {})
  })

describe('Servers on a host where it is not set up', () => {
  it('says so to his window, in the state and to every other call', async () => {
    const [state, run, remove] = await ask([['servers.state', { watch: true }], ['servers.run', { serverId: 's', command: 'id' }], ['servers.remove', { id: 's' }]], true)
    expect(SERVERS_ANSWERS['servers.state'].parse(state.result).service).toMatchObject({ state: 'absent', why: 'Servers is not set up on this computer.' })
    for (const answer of [run, remove]) expect(answer).toMatchObject({ ok: false, error: 'servers/not-set-up: Servers is not set up on this computer.' })
  })

  it("gives a thread's shell nothing, and the bridge's calls only to a proved thread", async () => {
    const [state, run, tools] = await ask([['servers.state', {}], ['servers.run', { serverId: 's', command: 'id' }], ['app.serverTools', { sessionId: 'someone' }]], false)
    expect(state.error).toMatch(/^forbidden: servers\.state is the owner's own press/)
    expect(run.error).toMatch(/^forbidden: servers\.run is the owner's own press/)
    expect(tools.error).toMatch(/^forbidden: app\.serverTools needs the calling thread's own app token/)
  })

  it('answers a stream nobody opened 404', async () => {
    expect(await refusedUpgrade(desk.port)).toBe(404)
    if (desk.remote) expect(await refusedUpgrade(desk.remote.port)).toBe(404)
  })
})
