import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { openClient, remoteSocketUrl, type ProbeClient } from '../../../../scripts/lib/connectProbe'
import type { RunningServer } from '../index'

let server: RunningServer
let root: string

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'sister-server-'))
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
  const { startServer } = await import('../index')
  server = await startServer(join(root, 'app.db'), {
    claimShim: false,
    remotePort: 0,
    appPath: root
  })
}, 60_000)

afterAll(async () => {
  await server?.close()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
})

async function ask(client: ProbeClient, method: string, params: unknown = {}) {
  const { frame } = await client.request(method, params, 5000)
  expect(frame, method).toMatchObject({ ok: true })
  return frame!.result
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

it('gates sister.get warm on operate capability while still serving the read view to read-only keys', async () => {
  const { registry } = server
  const master = await registry.create({ cwd: root, provider: 'claude', model: 'claude-fable-5-2', master: true }, { eager: false })
  const sister = await registry.create(
    { cwd: root, provider: 'claude', model: 'claude-opus-5-5', threadType: 'chat', agentType: 'explorer' },
    { sisterOf: master.id, eager: false, handoff: false }
  )

  const preconnectIdleSpy = vi.spyOn(registry, 'preconnectIdle').mockImplementation(() => true)
  const tuneSpy = vi.spyOn(registry, 'tune').mockResolvedValue(undefined)

  const { token: readToken } = await server.remoteAuth.createKey({
    name: 'reader',
    audience: 'client',
    caps: ['read'],
    createdBy: 'local'
  })
  const { token: operateToken } = await server.remoteAuth.createKey({
    name: 'operator',
    audience: 'client',
    caps: ['read', 'operate'],
    createdBy: 'local'
  })
  const baseUrl = `http://127.0.0.1:${server.remote!.port}`
  const reader = await openClient(await remoteSocketUrl(baseUrl, readToken), 10000, { hello: true })
  const operator = await openClient(await remoteSocketUrl(baseUrl, operateToken), 10000, { hello: true })
  try {
    const readView = (await ask(reader, 'sister.get', { masterId: master.id, warm: true, deltas: true })) as { masterId: string; exists: boolean }
    expect(readView.masterId).toBe(master.id)
    expect(readView.exists).toBe(true)
    await sleep(20)
    expect(tuneSpy).not.toHaveBeenCalled()
    expect(preconnectIdleSpy).not.toHaveBeenCalled()

    await ask(operator, 'sister.get', { masterId: master.id, warm: true, deltas: true })
    await sleep(20)
    expect(tuneSpy).toHaveBeenCalledWith(sister.id, expect.objectContaining({ model: 'claude-fable-5-2' }))
    expect(preconnectIdleSpy).toHaveBeenCalledWith(sister.id, { boot: true })
  } finally {
    reader.close()
    operator.close()
    preconnectIdleSpy.mockRestore()
    tuneSpy.mockRestore()
  }
})

it('preserves legacy socket streaming across repeated sister.get calls mid-stream without stranding legacyTimer', async () => {
  const { registry } = server
  const master = await registry.create({ cwd: root, provider: 'claude', model: 'claude-fable-5-2', master: true }, { eager: false })
  const sister = await registry.create(
    { cwd: root, provider: 'claude', model: 'claude-fable-5-2', threadType: 'chat', agentType: 'explorer' },
    { sisterOf: master.id, eager: false, handoff: false }
  )

  const { token } = await server.remoteAuth.createKey({
    name: 'legacy-client',
    audience: 'client',
    caps: ['read'],
    createdBy: 'local'
  })
  const baseUrl = `http://127.0.0.1:${server.remote!.port}`
  const pushes: { push?: string; masterId?: string; exchange?: { answer: string } }[] = []
  const legacy = await openClient(await remoteSocketUrl(baseUrl, token), 10000, {
    hello: true,
    onPush: (frame) => {
      if (frame.push === 'sister' || frame.push === 'sister.delta') pushes.push(frame as never)
    }
  })
  try {
    // Watch without deltas: true (legacy socket).
    await ask(legacy, 'sister.get', { masterId: master.id })
    registry.append(sister.id, { type: 'user-text', text: 'Status?' })
    registry.append(sister.id, { type: 'assistant-text', text: 'One', delta: true, msgId: 'm1', blockIndex: 0 })
    await sleep(45)
    // Second delta schedules the 120ms legacyTimer on the watch entry.
    registry.append(sister.id, { type: 'assistant-text', text: ' Two', delta: true, msgId: 'm1', blockIndex: 0 })
    await sleep(40)
    // Repeated sister.get while legacyTimer is pending must mutate in place, not clone and strand legacyTimer.
    await ask(legacy, 'sister.get', { masterId: master.id })
    await sleep(160)
    // Trailing flush fired cleanly AND a subsequent delta continues streaming on the same watch entry.
    registry.append(sister.id, { type: 'assistant-text', text: ' Three', delta: true, msgId: 'm1', blockIndex: 0 })
    await sleep(180)

    const answers = pushes.filter((p) => p.push === 'sister' && p.masterId === master.id).map((p) => p.exchange?.answer)
    expect(pushes.some((p) => p.push === 'sister.delta')).toBe(false)
    expect(answers.at(-1)).toBe('One Two Three')
  } finally {
    legacy.close()
  }
})

it("pushes her meter to the sockets that watch her master, by its id alone, and refuses a read-only key's compact", async () => {
  const { registry } = server
  const master = await registry.create({ cwd: root, provider: 'claude', model: 'claude-fable-5-2', master: true }, { eager: false })
  const sister = await registry.create(
    { cwd: root, provider: 'claude', model: 'claude-fable-5-2', threadType: 'chat', agentType: 'explorer' },
    { sisterOf: master.id, eager: false, handoff: false }
  )
  const compactSpy = vi.spyOn(registry, 'compact').mockResolvedValue(undefined)
  const { token: readToken } = await server.remoteAuth.createKey({ name: 'meter-reader', audience: 'client', caps: ['read'], createdBy: 'local' })
  const { token: operateToken } = await server.remoteAuth.createKey({ name: 'meter-operator', audience: 'client', caps: ['read', 'operate'], createdBy: 'local' })
  const baseUrl = `http://127.0.0.1:${server.remote!.port}`
  const frames: Record<string, unknown>[] = []
  const elsewhere: Record<string, unknown>[] = []
  const reader = await openClient(await remoteSocketUrl(baseUrl, readToken), 10000, { hello: true, onPush: (frame) => frames.push(frame as never) })
  // A socket that never asked for her hears nothing of her.
  const other = await openClient(await remoteSocketUrl(baseUrl, operateToken), 10000, { hello: true, onPush: (frame) => elsewhere.push(frame as never) })
  try {
    const view = (await ask(reader, 'sister.get', { masterId: master.id, deltas: true })) as { meter?: { usage: unknown; compact: unknown } }
    expect(view.meter).toEqual({ usage: null, compact: 'now', compacting: false, compactedAt: null })

    registry.append(sister.id, { type: 'context', tokens: 62_000, window: 200_000 })
    await sleep(60)
    const meters = frames.filter((f) => f.push === 'sister.meter')
    expect(meters.at(-1)).toMatchObject({ push: 'sister.meter', masterId: master.id, usage: { used: 62_000, window: 200_000 }, compact: 'now', compacting: false })
    // Her id is on no frame either socket got.
    expect(JSON.stringify([...frames, ...elsewhere])).not.toContain(sister.id)
    expect(elsewhere.some((f) => String(f.push).startsWith('sister'))).toBe(false)

    // Her breakdown is a read; her compact spends his accounts, so a read-only key is refused before her session is touched.
    expect(await ask(reader, 'sister.context', { masterId: master.id })).toBeNull()
    const refused = await reader.request('sister.compact', { masterId: master.id }, 5000)
    expect(refused.frame).toMatchObject({ ok: false })
    expect(compactSpy).not.toHaveBeenCalled()

    await ask(other, 'sister.compact', { masterId: master.id })
    expect(compactSpy).toHaveBeenCalledWith(sister.id)
  } finally {
    reader.close()
    other.close()
    compactSpy.mockRestore()
  }
})
