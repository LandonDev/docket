import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { openClient, localUrl, remoteSocketUrl, stubHarness, type ProbeClient } from '../../../scripts/lib/connectProbe'
import type { Capability } from '@shared/capabilities'
import type { SessionMeta } from '@shared/events'
import type { SessionPage } from '@shared/wire'
import type { RunningServer } from './index'

/**
 * `session.list { ids }` over real sockets: whatever a caller is, the threads it gets by id are threads its own whole
 * list holds. A key carries capabilities and no workspace or job, so the list is the measure: the day a kind of key is
 * listed less, this holds the ids to the same.
 */
let server: RunningServer
let root: string
let ids: Record<'thread' | 'child' | 'master' | 'live' | 'elsewhere' | 'sister', string>
const clients: ProbeClient[] = []

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'list-ids-'))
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
  // Work never loads: nothing here is Work's.
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, workAfter: new Promise<void>(() => {}) })
  stubHarness(server)
  const { registry, store } = server
  const place = async (name: string): Promise<{ workspaceId: string; projectId: string; cwd: string }> => {
    const cwd = join(root, name)
    mkdirSync(cwd)
    const workspace = await registry.createWorkspace(cwd, name)
    return { workspaceId: workspace.id, projectId: (await registry.createProject(workspace.id, name, 'local')).id, cwd }
  }
  const [one, other] = [await place('one'), await place('other')]
  const lazy = { eager: false } as const
  const master = await registry.create({ cwd: one.cwd, projectId: one.projectId, master: true, threadType: 'chat' }, lazy)
  const thread = await registry.create({ cwd: one.cwd, projectId: one.projectId, masterId: master.id }, lazy)
  const child = await registry.create({ cwd: one.cwd, parentId: thread.id }, lazy)
  const live = await registry.create({ cwd: one.cwd, projectId: one.projectId }, lazy)
  const elsewhere = await registry.create({ cwd: other.cwd, projectId: other.projectId }, lazy)
  const sister = await registry.create({ cwd: one.cwd, provider: 'claude', model: 'claude-opus-5-5', threadType: 'chat', agentType: 'explorer' }, { sisterOf: master.id, eager: false, handoff: false })
  ids = { thread: thread.id, child: child.id, master: master.id, live: live.id, elsewhere: elsewhere.id, sister: sister.id }
  for (const id of [ids.thread, ids.child, ids.master, ids.elsewhere, ids.sister]) store.updateSession(id, { archived: true })
}, 60_000)

afterAll(async () => {
  for (const c of clients) c.close()
  await server?.close()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
})

const keyed = async (caps: Capability[]): Promise<ProbeClient> => {
  const { token } = await server.remoteAuth.createKey({ name: caps.join('+'), audience: 'client', caps, createdBy: 'local' })
  const c = await openClient(await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, token), 10_000, { hello: true })
  clients.push(c)
  return c
}
const list = async (c: ProbeClient, params: object): Promise<string[]> => {
  const { frame } = await c.request('session.list', params, 5_000)
  expect(frame).toMatchObject({ ok: true })
  const answer = frame!.result as SessionMeta[] | SessionPage
  return (Array.isArray(answer) ? answer : answer.sessions).map((s) => s.id)
}

it('answers by id no thread, family or master that the same caller would not find in its list', async () => {
  const local = await openClient(localUrl(server), 10_000, { hello: true })
  clients.push(local)
  const callers: [string, ProbeClient][] = [
    ['his window', local],
    ['a reader', await keyed(['read'])],
    ['an operator', await keyed(['operate'])],
    ['his desktop', await keyed(['operate', 'approve', 'admin'])]
  ]
  for (const [who, c] of callers) {
    const whole = new Set([...(await list(c, {})), ...(await list(c, { archived: true }))])
    expect(whole.has(ids.sister), who).toBe(false)
    for (const id of [...Object.values(ids), 'nobody']) {
      const got = await list(c, { archived: true, ids: [id] })
      expect(got.includes(id), `${who}: ${id}`).toBe(whole.has(id))
      expect(got.filter((each) => !whole.has(each)), `${who}: beside ${id}`).toEqual([])
    }
    expect((await list(c, { ids: [ids.child] })).sort(), who).toEqual([ids.thread, ids.child, ids.master].sort())
    expect(await list(c, { ids: [ids.elsewhere] }), who).toEqual([ids.elsewhere])
    expect(await list(c, { ids: [ids.sister, 'nobody'] }), who).toEqual([])
  }
})

it('answers by id in pages to this computer\'s own window too, which gets its lists whole', async () => {
  const local = await openClient(localUrl(server), 10_000, { hello: true })
  clients.push(local)
  const answer = async (params: object): Promise<unknown> => (await local.request('session.list', params, 5_000)).frame!.result
  expect(await answer({ archived: true, ids: [ids.thread] })).toMatchObject({ cursor: null })
  expect(Array.isArray(await answer({ archived: true }))).toBe(true)
})

it('answers a window that knows no ids as before: the live threads, or the whole archive', async () => {
  const c = await keyed(['operate', 'approve', 'admin'])
  expect(await list(c, {})).toEqual([ids.live])
  expect((await list(c, { archived: true })).sort()).toEqual([ids.thread, ids.child, ids.master, ids.elsewhere].sort())
})

it('opens no socket for a key that may not read yet', async () => {
  await expect(keyed(['pending'])).rejects.toThrow('403')
})
