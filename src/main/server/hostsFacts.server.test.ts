import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { configure } from 'aliax-core'
import type { HostsAnswer } from '@shared/hostFacts'
import type { RunningServer } from './index'
import { ownerText } from '@shared/windowProof'

/** What an isolated copy's launcher names (src/main/ownerKey.ts): the test's own socket says it, as his window would. */
const OWNER_KEY = 'this-copy-owner-key-0123456789'

/**
 * B2's wiring in index.ts on a real server (docs/agents/host-load.md "Host facts"): `hosts.facts` answers this host's
 * own row first with its facts, and a socket that asked hears his order of computers whole when `hosts.set` moves it,
 * once; a socket that never asked hears nothing of it, nor one that asked and then sent `hosts.unwatch`.
 */
type Frame = { id?: string; ok?: boolean; result?: unknown; error?: string; push?: string; order?: string[] }

let root: string
let server: RunningServer

async function socket(): Promise<{ send: (frame: object) => void; frames: Frame[]; pushes: Frame[]; answer: (id: string) => Promise<Frame>; close: () => void }> {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`)
  const frames: Frame[] = []
  const pushes: Frame[] = []
  const hello = Promise.withResolvers<void>()
  ws.onmessage = (m) => {
    const frame = JSON.parse(String(m.data)) as Frame
    if (frame.push === 'hello') hello.resolve()
    ;(frame.push ? pushes : frames).push(frame)
  }
  ws.onerror = () => hello.reject(new Error('socket error'))
  await hello.promise
  ws.send(ownerText(OWNER_KEY))
  const answer = async (id: string): Promise<Frame> => {
    const end = Date.now() + 5_000
    while (Date.now() < end) {
      const frame = frames.find((f) => f.id === id)
      if (frame) return frame
      await new Promise((r) => setTimeout(r, 20))
    }
    throw new Error(`no answer to ${id}`)
  }
  return { send: (frame) => ws.send(JSON.stringify(frame)), frames, pushes, answer, close: () => ws.close() }
}

const settle = (ms = 200): Promise<void> => new Promise((r) => setTimeout(r, ms))

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-hosts-facts-'))
  process.env.TEMP_CODE_WARM_HARNESS = '0'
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
  const { startServer } = await import('./index')
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, ownerKey: OWNER_KEY })
}, 60_000)

afterAll(async () => {
  await server?.close()
  if (root) rmSync(root, { recursive: true, force: true })
})

describe('hosts.facts on a real server', () => {
  it('answers its own row first with its facts, and pushes his order to the sockets that asked when it moves', async () => {
    const asker = await socket()
    const other = await socket()
    asker.send({ id: 'f1', method: 'hosts.facts', params: {} })
    const answer = (await asker.answer('f1')).result as HostsAnswer
    expect(answer.order).toEqual([])
    expect(answer.hosts[0]).toMatchObject({ own: true, link: 'up' })
    expect(answer.hosts[0].facts.docket?.version).toEqual(expect.any(String))

    asker.send({ id: 's1', method: 'hosts.set', params: { settings: { order: ['env_b', 'env_a'], releaseMac: null } } })
    expect((await asker.answer('s1')).ok).toBe(true)
    await settle()
    // Saved again unchanged: nothing more.
    asker.send({ id: 's2', method: 'hosts.set', params: { settings: { order: ['env_b', 'env_a'], releaseMac: null } } })
    await asker.answer('s2')
    await settle()
    expect(asker.pushes.filter((p) => p.push === 'hosts-order').map((p) => p.order)).toEqual([['env_b', 'env_a']])
    expect(other.pushes.some((p) => p.push === 'hosts-order')).toBe(false)

    asker.send({ id: 'f2', method: 'hosts.facts', params: {} })
    expect(((await asker.answer('f2')).result as HostsAnswer).order).toEqual(['env_b', 'env_a'])
    asker.close()
    other.close()
  }, 30_000)

  it('stops pushing to a socket after its hosts.unwatch, and pushes again once it asks again', async () => {
    const asker = await socket()
    asker.send({ id: 'f1', method: 'hosts.facts', params: {} })
    await asker.answer('f1')
    asker.send({ id: 'u1', method: 'hosts.unwatch', params: {} })
    expect((await asker.answer('u1')).result).toEqual({ ok: true })
    asker.send({ id: 's1', method: 'hosts.set', params: { settings: { order: ['env_c'], releaseMac: null } } })
    await asker.answer('s1')
    await settle()
    expect(asker.pushes.some((p) => p.push === 'hosts-order')).toBe(false)

    asker.send({ id: 'f2', method: 'hosts.facts', params: {} })
    await asker.answer('f2')
    asker.send({ id: 's2', method: 'hosts.set', params: { settings: { order: ['env_d'], releaseMac: null } } })
    await asker.answer('s2')
    await settle()
    expect(asker.pushes.filter((p) => p.push === 'hosts-order').map((p) => p.order)).toEqual([['env_d']])
    asker.close()
  }, 30_000)
})
