import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { expect, it, vi } from 'vitest'
import type { ProbeClient } from '../../../../../scripts/lib/connectProbe'
import type { RunningServer } from '../../index'

it('limits both catalog calls to direct admins and commits only one simultaneous setup', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-owner-'))
  const clients: ProbeClient[] = []
  let server: RunningServer | undefined
  try {
    vi.stubEnv('TEMP_CODE_NO_PROVIDER_CLI', '1')
    vi.stubEnv('TEMP_CODE_HEADLESS', '1')
    vi.stubEnv('TEMP_CODE_BUILD_PLATFORM', 'linux')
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
    const { startServer } = await import('../../index')
    const { openClient, remoteSocketUrl } = await import('../../../../../scripts/lib/connectProbe')
    const host = await startServer(join(root, 'app.db'), {
      claimShim: false,
      remotePort: 0,
      appPath: root
    })
    server = host
    const setup = (id: string) => ({
      baseRevision: 0,
      operationId: id,
      change: {
        type: 'import',
        workspaces: [
          { source: ['repo', 'wl_shared'], label: id, repoKeys: [['repo', 'wl_shared']] }
        ],
        projects: []
      }
    })
    async function connect(cap: 'admin' | 'operate' | 'read') {
      const { token } = await host.remoteAuth.createKey({
        name: cap,
        audience: 'client',
        caps: [cap],
        createdBy: 'local'
      })
      const url = await remoteSocketUrl('http://127.0.0.1:' + host.remote!.port, token)
      // Node sends no Origin. This first socket is the peer endpoint, even for an admin.
      const peer = await openClient(url, 10000, { hello: true })
      clients.push(peer)
      if (cap === 'admin') {
        expect(
          (await peer.request('workspaceCatalog.get', { watch: true }, 5000)).frame
        ).toMatchObject({ ok: false })
        expect(
          (await peer.request('workspaceCatalog.apply', setup('peer'), 5000)).frame
        ).toMatchObject({ ok: false })
      }
      const { frame } = await peer.request('remote.ticket', {}, 5000)
      expect(frame).toMatchObject({ ok: true, result: { ticket: expect.any(String) } })
      const windowUrl = new URL(url)
      windowUrl.searchParams.set('ticket', (frame!.result as { ticket: string }).ticket)
      const changes: number[] = []
      const socket = await openClient(windowUrl.href, 10000, {
        hello: true,
        onPush: (frame) => {
          if (frame.push === 'workspaceCatalog.changed' && 'revision' in frame)
            changes.push(Number(frame.revision))
        }
      })
      clients.push(socket)
      return {
        changes,
        ask: async (method: string, params: unknown) =>
          (await socket.request(method, params, 5000)).frame,
        read: async () =>
          (await socket.request('workspaceCatalog.get', { watch: true }, 5000)).frame,
        setup: async (id: string) =>
          (await socket.request('workspaceCatalog.apply', setup(id), 5000)).frame
      }
    }
    const reader = await connect('read')
    const operator = await connect('operate')
    for (const client of [reader, operator]) {
      expect(await client.read()).toMatchObject({ ok: false })
      expect(await client.setup('untrusted')).toMatchObject({ ok: false })
    }
    // A phone can still read saved results without catalog access. A saved event,
    // a thread's read mark and the shared layout each have their own revision.
    const thread = await host.registry.create({ cwd: root }, { eager: false })
    const row = host.store.appendEvent(thread.id, {
      type: 'assistant-text',
      delta: false,
      text: 'first'
    })
    const ref = { host: host.environmentId, sessionId: thread.id, seq: row.seq }
    const save = { ref, saved: true, expectedRevision: 0, operationId: 'first' }
    expect(await operator.ask('reviewPins.set', save)).toMatchObject({
      ok: true,
      result: { state: 'applied', revision: 1 }
    })
    const pins = await reader.ask('reviewPins.list', {})
    expect(pins).toMatchObject({
      ok: true,
      result: { revision: 1, pins: [{ ref, available: true }] }
    })
    const observed = { items: [{ sessionId: thread.id, at: thread.updatedAt, unreadVersion: 0 }] }
    expect(await operator.ask('session.markUnread', { sessionIds: [thread.id] })).toMatchObject({
      ok: true
    })
    expect(await operator.ask('session.markRead', observed)).toMatchObject({ ok: true })
    expect(await reader.ask('session.markRead', observed)).toMatchObject({ ok: false })
    expect(
      await reader.ask('reviewPins.set', {
        ...save,
        saved: false,
        expectedRevision: 1,
        operationId: 'remove'
      })
    ).toMatchObject({ ok: false })
    const a = await connect('admin')
    const b = await connect('admin')
    for (const client of [a, b])
      expect(await client.read()).toMatchObject({
        ok: true,
        result: expect.objectContaining({ revision: 0 })
      })
    const results = (await Promise.all([a.setup('first'), b.setup('second')])).map((r) => r?.result)
    const success = { ok: true, revision: 1 }
    expect(results).toContainEqual(success)
    expect(results).toContainEqual({ ok: false, reason: 'conflict' })
    const label = (results[0] as { ok: boolean }).ok ? 'first' : 'second'
    expect(host.registry.get(thread.id)).toMatchObject({
      readAt: 0,
      unreadVersion: 1,
      pinned: false
    })
    expect((await reader.ask('reviewPins.list', {}))?.result).toEqual(pins!.result)
    for (const client of [a, b]) {
      expect(await client.read()).toMatchObject({
        ok: true,
        result: { revision: 1, workspaces: [{ label }] }
      })
      expect(client.changes).toEqual([1])
    }
    for (const client of [reader, operator]) {
      expect(await client.read()).toMatchObject({ ok: false })
      expect(client.changes).toEqual([])
    }
  } finally {
    for (const socket of clients) socket.close()
    await server?.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
}, 60000)
