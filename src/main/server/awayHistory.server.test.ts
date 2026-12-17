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
import { AwayHistoryPage } from '@shared/contract-awayHistory'
import type { RunningServer } from './index'

let server: RunningServer
let root: string
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'away-history-'))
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

it('serves one record per source event, including cold, read and repeated choices, through a read key', async () => {
  expect(RELAY_METHODS['away.history']).toBe('link')
  const { token } = await server.remoteAuth.createKey({
    name: 'reader',
    audience: 'client',
    caps: ['read'],
    createdBy: 'local'
  })
  const url = await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, token)
  const reader = await openClient(url, 10000, { hello: true })
  const local = await openClient(localUrl(server), 10000, { hello: true })
  try {
    const { registry, store } = server
    const { id } = await registry.create({ cwd: root }, { eager: false })
    const text = 'Kept the draft because the name is unclear.'
    expect(registry.awayNotice(id, 'decision', text)).toBe(true)
    expect(registry.awayNotice(id, 'decision', text)).toBe(false)
    store.appendEvent(id, { type: 'user-text', text })
    store.appendEvent(id, { type: 'notice', kind: 'away', message: 'no structured decision' })
    store.appendEvent(id, {
      type: 'assistant-text',
      delta: false,
      text: 'Decisions made while you were away'
    })
    const get = async (client: ProbeClient, params = {}) =>
      AwayHistoryPage.parse(await ask(client, 'away.history', params))
    const first = await get(reader)
    expect(first.host).toBe(server.environmentId)
    expect(first.rows).toHaveLength(1)
    expect(first.rows[0]).toMatchObject({ sessionId: id, away: { kind: 'decision', text } })
    expect(first.rows[0].ts).toBeGreaterThan(0)
    expect(await get(local)).toEqual(first)
    registry.markRead([{ sessionId: id, at: first.rows[0].ts }])
    for (let i = 0; i < 99; i++) registry.awayNotice(id, 'allowed', 'Run tests')
    const exact = await get(reader)
    expect(exact.rows).toHaveLength(100)
    expect(exact.next).toBeNull()
    for (let i = 0; i < 2; i++) registry.awayNotice(id, 'allowed', 'Run tests')
    const page = await get(local)
    expect(page.rows).toHaveLength(100)
    const tail = await get(reader, { before: page.next })
    expect(tail.rows).toHaveLength(2)
    expect(tail.rows[1]).toEqual(first.rows[0])
    expect(new Set([...page.rows, ...tail.rows].map((r) => r.seq)).size).toBe(102)
    const other = await registry.create({ cwd: root }, { eager: false })
    registry.awayNotice(other.id, 'approval', 'Do not pay')
    registry.awayNotice(other.id, 'question', 'Mode: local')
    await registry.setArchived(other.id, true)
    store.moveToCold(other.id)
    expect(store.coldRowCount(other.id)).toBeGreaterThan(0)
    const cold = await get(reader)
    expect(cold.rows.filter((r) => r.sessionId === other.id).map((r) => r.away.kind)).toEqual([
      'question',
      'approval'
    ])
  } finally {
    reader.close()
    local.close()
  }
})
