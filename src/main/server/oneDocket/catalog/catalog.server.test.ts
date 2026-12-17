import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { RunningServer } from '../../index'
import { WORKSPACE_CATALOG_FEATURE } from '@shared/capabilities'

let server: RunningServer
const root = mkdtempSync(join(tmpdir(), 'docket-catalog-'))
const clients: WebSocket[] = []
beforeAll(async () => {
  vi.stubEnv('TEMP_CODE_NO_PROVIDER_CLI', '1')
  vi.stubEnv('TEMP_CODE_HEADLESS', '1')
  vi.stubEnv('TEMP_CODE_BUILD_PLATFORM', 'linux')
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  const { startServer } = await import('../../index')
  server = await startServer(join(root, 'app.db'), {
    claimShim: false,
    remotePort: 0,
    appPath: root
  })
}, 60000)
afterAll(async () => {
  for (const client of clients) client.terminate()
  await server?.close()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

async function client() {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`)
  clients.push(ws)
  const pushes: number[] = []
  let id = 0
  await new Promise<void>((resolve, reject) => {
    ws.on('error', reject)
    ws.on('message', (raw) => {
      const frame = JSON.parse(raw.toString())
      if (frame.push === 'hello') {
        if (!frame.features.includes(WORKSPACE_CATALOG_FEATURE)) reject(Error('Catalog missing'))
        resolve()
      }
      if (frame.push === 'workspaceCatalog.changed') pushes.push(frame.revision)
    })
  })
  function rpc(method: string, params: unknown) {
    const key = String(++id)
    return new Promise<unknown>((resolve, reject) => {
      function done(raw: Buffer) {
        const frame = JSON.parse(raw.toString())
        if (frame.id !== key) return
        ws.off('message', done)
        if (frame.ok) resolve(frame.result)
        else reject(Error(frame.error))
      }
      ws.on('message', done)
      ws.send(JSON.stringify({ id: key, method, params }))
    })
  }
  return { pushes, rpc }
}

it('routes the two new requests on the live box socket, watches only on demand and stops on rollback', async () => {
  const a = await client()
  const b = await client()
  const get = 'workspaceCatalog.get'
  const apply = 'workspaceCatalog.apply'
  expect(await b.rpc(get, { watch: true })).toMatchObject({ revision: 0 })
  const setup = {
    baseRevision: 0,
    operationId: 'one',
    change: {
      type: 'import',
      workspaces: [{ source: ['repo', 'wl_team'], label: 'Team', repoKeys: [['repo', 'wl_team']] }],
      projects: []
    }
  }
  const result = await a.rpc(apply, setup)
  expect(result).toMatchObject({ ok: true, revision: 1 })
  expect(await a.rpc(apply, setup)).toEqual(result)
  expect(await b.rpc(get, {})).toMatchObject({ revision: 1, workspaces: [{ label: 'Team' }] })
  expect(b.pushes).toEqual([1])
  expect(a.pushes).toEqual([])
  expect(await b.rpc(get, { watch: false })).toBeNull()
  expect(
    await a.rpc(apply, {
      baseRevision: 1,
      operationId: 'two',
      change: { type: 'workspace.create', label: 'Next' }
    })
  ).toMatchObject({
    ok: true,
    revision: 2
  })
  expect(await b.rpc(get, {})).toMatchObject({ revision: 2 })
  expect(b.pushes).toEqual([1])
})
