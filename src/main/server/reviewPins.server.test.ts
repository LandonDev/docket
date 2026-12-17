import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import {
  localUrl,
  openClient,
  remoteSocketUrl,
  type ProbeClient
} from '../../../scripts/lib/connectProbe'
import { RELAY_METHODS } from '@shared/contract-relay'
import type { RunningServer } from './index'

let server: RunningServer
let root: string
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'review-pins-'))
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

it('carries both review methods through a linked computer', () => {
  expect(RELAY_METHODS['reviewPins.list']).toBe('link')
  expect(RELAY_METHODS['reviewPins.set']).toBe('link')
})

it('syncs two devices, refuses a read key’s writes and releases watches without changing reads', async () => {
  const thread = await server.registry.create({ cwd: root }, { eager: false })
  const row = server.store.appendEvent(thread.id, {
    type: 'assistant-text',
    delta: false,
    text: 'first answer'
  })
  const ref = { host: server.environmentId, sessionId: thread.id, seq: row.seq }
  const first = { ref, saved: true, expectedRevision: 0, operationId: 'first' }
  const clients: ProbeClient[] = []
  const pushes: string[] = []
  const features: string[][] = []
  async function remote(operate: boolean) {
    const { token } = await server.remoteAuth.createKey({
      name: operate ? 'writer' : 'reader',
      audience: 'client',
      caps: operate ? ['operate'] : ['read'],
      createdBy: 'local'
    })
    const url = await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, token)
    const c = await openClient(url, 10000, {
      hello: true,
      onPush: (frame) => {
        if (frame.push === 'hello') features.push((frame as { features?: string[] }).features ?? [])
        if (!operate && frame.push) pushes.push(frame.push)
      }
    })
    clients.push(c)
    return c
  }
  try {
    const desktop = await openClient(localUrl(server), 10000, { hello: true })
    clients.push(desktop)
    const writer = await remote(true)
    const reader = await remote(false)
    expect(features).toHaveLength(2)
    for (const offered of features) expect(offered).toContain('reviewPins')
    expect(await ask(reader, 'reviewPins.list')).toEqual({ revision: 0, pins: [] })
    expect((await reader.request('reviewPins.set', first, 5000)).frame?.ok).toBe(false)
    expect(await ask(desktop, 'reviewPins.set', first)).toEqual({ state: 'applied', revision: 1 })
    expect(
      await ask(writer, 'reviewPins.set', { ...first, operationId: 'writer', saved: false })
    ).toEqual({ state: 'conflict', revision: 1 })
    expect(await ask(reader, 'reviewPins.list')).toEqual({
      revision: 1,
      pins: [{ ref, ts: row.ts, available: true }]
    })
    expect(pushes.filter((p) => p === 'review-pins-changed')).toHaveLength(1)
    expect(server.registry.get(thread.id)?.readAt).toBe(0)

    const seen = { sessionId: thread.id, at: thread.updatedAt, unreadVersion: 0 }
    await ask(desktop, 'session.markRead', { items: [seen] })
    expect(server.registry.get(thread.id)?.readAt).toBe(thread.updatedAt)
    await ask(writer, 'session.markUnread', { sessionIds: [thread.id] })
    await ask(desktop, 'session.markRead', { items: [seen] })
    expect(server.registry.get(thread.id)).toMatchObject({ readAt: 0, unreadVersion: 1 })
    expect(await ask(writer, 'reviewPins.list')).toMatchObject({ revision: 1, pins: [{ ref }] })

    writer.close()
    const reconnected = await remote(true)
    expect(await ask(reconnected, 'reviewPins.list')).toEqual({
      revision: 1,
      pins: [{ ref, ts: row.ts, available: true }]
    })
    await ask(reader, 'reviewPins.list', { watch: false })
    expect(
      await ask(reconnected, 'reviewPins.set', {
        ...first,
        operationId: 'remove',
        saved: false,
        expectedRevision: 1
      })
    ).toEqual({ state: 'applied', revision: 2 })
    expect(await ask(reader, 'reviewPins.list')).toEqual({ revision: 2, pins: [] })
    expect(pushes.filter((p) => p === 'review-pins-changed')).toHaveLength(1)
    expect(server.registry.get(thread.id)?.readAt).toBe(0)
  } finally {
    for (const c of clients) c.close()
  }
}, 30_000)
