import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { localUrl, openClient, remoteSocketUrl, type ProbeClient } from '../../../scripts/lib/connectProbe'
import type { Capability } from '@shared/capabilities'
import type { SessionMeta } from '@shared/events'
import type { RunningServer } from './index'
import { NEED_CLEAR_NOT_HIM } from './needClear'

let server: RunningServer
let root: string
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'need-clear-'))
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
  // His desktop, and Work never loaded: the call is the code host's own.
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, desktop: true, workAfter: new Promise<void>(() => {}) })
}, 60_000)

afterAll(async () => {
  await server?.close()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
})

it('lets his window clear a need and take it back, and refuses a thread and a key without approve', async () => {
  const thread = await server.registry.create({ cwd: root }, { eager: false })
  server.store.updateSession(thread.id, { status: 'waiting' })
  const before = server.registry.get(thread.id)!
  const clients: ProbeClient[] = []
  const heard: SessionMeta[] = []
  const remote = async (caps: Capability[]): Promise<ProbeClient> => {
    const { token } = await server.remoteAuth.createKey({ name: caps.join('+'), audience: 'client', caps, createdBy: 'local' })
    const c = await openClient(await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, token), 10000, {
      hello: true,
      onPush: (frame) => {
        if (!caps.includes('approve')) return
        if (frame.push === 'session') heard.push((frame as unknown as { session: SessionMeta }).session)
        if (frame.push === 'sessions') heard.push(...(frame as unknown as { sessions: SessionMeta[] }).sessions)
      }
    })
    clients.push(c)
    return c
  }
  const press = { items: [{ sessionId: thread.id, own: 'waiting' }] }
  const refused = async (c: ProbeClient): Promise<string> => {
    const { frame } = await c.request('session.clearNeed', press, 5000)
    expect(frame).toMatchObject({ ok: false })
    return String((frame as { error?: unknown }).error)
  }
  try {
    const window = await openClient(localUrl(server), 10000, { hello: true })
    const shell = await openClient(`${localUrl(server)}/?thread=${thread.id}`, 10000, { hello: true })
    clients.push(window, shell)
    const phone = await remote(['read', 'operate', 'approve'])
    const operator = await remote(['read', 'operate'])

    // Nothing that can raise a need may hide one. A key of the MCP facade never gets this far: it cannot hold
    // approve or open this socket (remote/auth.ts); needClear.test.ts holds the audience check itself.
    expect(await refused(shell)).toContain(NEED_CLEAR_NOT_HIM)
    expect(await refused(operator)).toContain('forbidden')
    expect(server.registry.get(thread.id)?.clearedNeed).toBeUndefined()

    // A press about a status the thread no longer has stores nothing.
    expect((await window.request('session.clearNeed', { items: [{ sessionId: thread.id, own: 'error' }] }, 5000)).frame).toMatchObject({ ok: true })
    expect(server.registry.get(thread.id)?.clearedNeed).toBeUndefined()

    // His press: the record is the host's, heard by his other window, and the thread is not edited.
    expect((await window.request('session.clearNeed', press, 5000)).frame).toMatchObject({ ok: true })
    const cleared = server.registry.get(thread.id)!
    expect(cleared.clearedNeed).toMatchObject({ own: 'waiting' })
    expect(cleared).toMatchObject({ status: 'waiting', updatedAt: before.updatedAt, readAt: before.readAt })
    await vi.waitFor(() => expect(heard.at(-1)?.clearedNeed?.own).toBe('waiting'))

    // Undo from the phone takes the same mark back.
    const undone = (await phone.request('session.clearNeed', { ...press, undo: true }, 5000)).frame
    expect(undone).toEqual({ id: expect.anything(), ok: true, result: null })
    expect(server.registry.get(thread.id)?.clearedNeed).toBeUndefined()
    await vi.waitFor(() => expect(heard.at(-1)?.clearedNeed).toBeUndefined())

    // A new need shows: the mark lapses when the status moves, the sends he cleared stay.
    expect((await phone.request('session.clearNeed', { items: [{ sessionId: thread.id, own: 'waiting', sends: ['item-1'] }] }, 5000)).frame).toMatchObject({ ok: true })
    server.store.updateSession(thread.id, { status: 'running' })
    server.store.updateSession(thread.id, { status: 'waiting' })
    expect(server.registry.get(thread.id)?.clearedNeed).toEqual({ at: expect.any(Number), sends: ['item-1'] })
  } finally {
    for (const c of clients) c.close()
  }
}, 30_000)
