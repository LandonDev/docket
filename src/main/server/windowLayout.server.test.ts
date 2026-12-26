import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { configure } from 'aliax-core'
import { WebSocket } from 'ws'
import { WORKSPACE_SNAPSHOT_MAX_BYTES } from '@shared/contract-m3a'
import type { RunningServer } from './index'

/** A window with thousands of tabs keeps them all over a restart: the save, the socket, the database and the read, for real. */
let root: string
let server: RunningServer
const start = async (): Promise<void> => {
  const { startServer } = await import('./index')
  server = await startServer(join(root, 'app.db'), { claimShim: false, appPath: root })
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-window-layout-'))
  process.env.TEMP_CODE_WARM_HARNESS = '0'
  mkdirSync(join(root, 'aliax'), { recursive: true })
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
  await start()
}, 60_000)

afterAll(async () => {
  await server?.close()
  rmSync(root, { recursive: true, force: true })
})

async function ask(method: string, params: unknown): Promise<{ ok: boolean; result?: unknown; error?: unknown }> {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`)
  await once(ws, 'open')
  ws.send(JSON.stringify({ id: '1', method, params }))
  for (;;) {
    const [data] = (await once(ws, 'message')) as [Buffer]
    const frame = JSON.parse(String(data)) as { id?: string; ok: boolean; result?: unknown; error?: unknown }
    if (frame.id !== '1') continue
    ws.close()
    return frame
  }
}

/** A window with `n` tabs, each on a thread of its own, as the renderer saves them (lib/workspaceSnapshot.ts). */
const layout = (n: number, title = 'A thread with a title of about the usual length, which is some ten words'): Record<string, unknown> => ({
  tabs: Array.from({ length: n }, (_, i) => ({ kind: 'session', id: `tab-${i}-0123456789abcdef01234567`, layout: { type: 'leaf', id: `thread${i}` }, focusedId: `thread${i}`, editorPanes: [], terminalPanes: [] })),
  sessions: Array.from({ length: n }, (_, i) => ({
    id: `thread${i}`, persisted: true, environmentId: 'env_0123456789abcdef012345', cwd: '/home/me/code/a-project', harness: 'claude', model: 'claude:opus-5.6',
    modelSettings: { effort: 'high', fast: 'off', ultrafast: 'off', context: '1m' }, runtimeMode: 'full-access', title: `${title} ${i}`, providerSessionId: '01234567-89ab-cdef-0123-456789abcdef', projectId: 'project-0123456'
  })),
  activeTabId: `tab-${n - 7}-0123456789abcdef01234567`,
  projectCwd: '/home/me/code/a-project',
  projectTerminals: []
})

it('3,400 tabs come back after a restart, in their order, with the same one on screen; one over the cap is refused and costs nothing', async () => {
  const kept = layout(3_400)
  expect(Buffer.byteLength(JSON.stringify(kept))).toBeGreaterThan(2_000_000)
  expect(await ask('workspace.setSnapshot', { snapshot: kept, window: 'main' })).toMatchObject({ ok: true })
  await server.close()
  await start()
  expect((await ask('workspace.getSnapshot', { window: 'main' })).result).toEqual(kept)

  const over = layout(400, 'x'.repeat(WORKSPACE_SNAPSHOT_MAX_BYTES / 400))
  const refused = await ask('workspace.setSnapshot', { snapshot: over, window: 'main' })
  expect(refused.ok).toBe(false)
  expect(JSON.stringify(refused.error)).toContain('workspace snapshot is too large')
  expect((await ask('workspace.getSnapshot', { window: 'main' })).result).toEqual(kept)
}, 60_000)
