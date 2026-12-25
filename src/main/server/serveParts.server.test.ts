// A request's way through the socket is three functions (index.ts `serve`, `serveShared`, `answer`), each handing on
// what it does not answer. Every request still gets one answer, and what any of them throws comes back as its words.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { localUrl } from '../../../scripts/lib/connectProbe'
import type { RunningServer } from './index'

interface Answer {
  id?: string
  ok?: boolean
  error?: string
}

let server: RunningServer
let root: string
const OWNER_KEY = 'k'.repeat(43)

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'serve-parts-'))
  vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  mkdirSync(join(root, 'out', 'renderer'), { recursive: true })
  writeFileSync(join(root, 'out', 'renderer', 'index.html'), '<!doctype html>')
  const { startServer } = await import('./index')
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, ownerKey: OWNER_KEY, workAfter: Promise.resolve() })
}, 120_000)

afterAll(async () => {
  await server?.close()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
})

it('answers a request of each part once, and says what each part threw', async () => {
  const asks: { id: string; method: string; params: unknown; ok: boolean; says?: string }[] = [
    { id: 'serve-ok', method: 'devices.giver', params: {}, ok: true },
    { id: 'serve-throws', method: 'devices.ticket', params: {}, ok: false, says: 'given computer' },
    { id: 'shared-ok', method: 'batch.masters', params: {}, ok: true },
    { id: 'shared-throws', method: 'batch.summarize', params: { masterId: 'none' }, ok: false, says: 'Only a master posts' },
    { id: 'answer-ok', method: 'workspace.list', params: {}, ok: true },
    { id: 'answer-throws', method: 'review.override', params: { sessionId: 'none', runId: 'none' }, ok: false, says: 'no held review' }
  ]
  const ws = new WebSocket(localUrl(server))
  const answers: Answer[] = []
  ws.on('message', (data) => {
    const frame = JSON.parse(String(data)) as Answer
    if (asks.some((a) => a.id === frame.id)) answers.push(frame)
  })
  await new Promise((open, failed) => ws.once('open', open).once('error', failed))
  ws.send(`#owner ${OWNER_KEY}`)
  for (const { id, method, params } of asks) ws.send(JSON.stringify({ id, method, params }))
  await vi.waitFor(() => expect(new Set(answers.map((a) => a.id)).size).toBe(asks.length), 20_000)
  await new Promise((later) => setTimeout(later, 200))
  ws.close()
  expect(answers.map((a) => [a.id, a.ok]).sort()).toEqual(asks.map((a) => [a.id, a.ok]).sort())
  for (const { id, says } of asks) if (says !== undefined) expect(answers.find((a) => a.id === id)?.error).toContain(says)
}, 30_000)
