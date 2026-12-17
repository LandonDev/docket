import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { configure } from 'aliax-core'
import { buildSync } from 'esbuild'
import { expect, it, vi } from 'vitest'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { ServerPush } from '@shared/contract'
import type { ProbeClient } from '../../../scripts/lib/connectProbe'
import type { RunningServer } from './index'

// v1.0.524. Exercise the shipped feature check, sync state and projection
// together. A source archive or shallow clone may lack that release.
const release = '5f7b021f4f25eb44df216a71c377a61e1baf3a3f'
const available = spawnSync('git', ['cat-file', '-e', release]).status === 0
type Hello = Extract<ServerPush, { push: 'hello' }>

function desktop524(root: string) {
  const features = 'src/renderer/src/oneDocket/features'
  const archive = join(root, 'desktop.tar')
  execFileSync('git', ['archive', '--output', archive, release, '--', 'src/shared',
    ...['catalogSync/entry', 'catalogSync/client', 'catalog/catalog', 'catalog/shared'].map(f => `${features}/${f}.ts`)])
  execFileSync('tar', ['-xf', archive, '-C', root])
  // Supply just the registry boundary. The socket below supplies its actual hello.
  const registry = join(root, 'src/renderer/src/lib/connection')
  mkdirSync(registry, { recursive: true })
  writeFileSync(join(registry, 'registry.ts'), `
    export const registry = {}, LOCAL_ENVIRONMENT_ID = 'local', WEB_ENVIRONMENT_ID = 'web'
  `)
  const outfile = join(root, 'desktop.cjs')
  buildSync({
    stdin: { resolveDir: root, contents: `
      export { registry } from './src/renderer/src/lib/connection/registry'
      export { connect, boxConnection } from './${features}/catalogSync/entry'
      export { projectCatalog } from './${features}/catalog/catalog'
      export { WORKSPACE_CATALOG_FEATURE as feature } from '@shared/capabilities'
    ` },
    alias: { '@shared': join(root, 'src/shared') },
    nodePaths: [resolve('node_modules')],
    bundle: true, platform: 'node', outfile
  })
  return createRequire(import.meta.url)(outfile) as {
    registry: object
    feature: string
    boxConnection(): { session?: unknown }
    connect(): { getStatus(): { state: string }; getSnapshot(): unknown; dispose(): void }
    projectCatalog(input: object): {
      revision: number | null
      workspaces: { copies: { workspaceId: string }[] }[]
      projects: { copies: { projectId: string }[] }[]
    }
  }
}

it.skipIf(!available)('524 sees an unsupported layout and uses the box’s native workspaces and projects', async () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop524-'))
  const sockets: ProbeClient[] = []
  let host: RunningServer | undefined
  try {
    const desktop = desktop524(root)
    vi.stubEnv('TEMP_CODE_NO_PROVIDER_CLI', '1')
    vi.stubEnv('TEMP_CODE_HEADLESS', '1')
    vi.stubEnv('TEMP_CODE_BUILD_PLATFORM', 'linux')
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    configure({
      dataDir: join(root, 'aliax'),
      fetch: async () => { throw new Error('no network in tests') },
      secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
      appName: 'temp-code-test'
    })
    mkdirSync(join(root, 'out', 'renderer'), { recursive: true })
    writeFileSync(join(root, 'out', 'renderer', 'index.html'), '<!doctype html>')
    const { startServer } = await import('./index')
    const { openClient, remoteSocketUrl } = await import('../../../scripts/lib/connectProbe')
    host = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root })
    host.store.insertWorkspace({ id: 'repo', name: 'Code', git: true, path: root, createdAt: 1 })
    host.store.insertWorkspace({ id: 'job', name: 'Job', kind: 'work', sector: 'life', git: false, path: join(root, 'job'), createdAt: 2 })
    host.store.insertProject({ id: 'p', workspaceId: 'repo', name: 'Project', mode: 'local', branch: null, cwd: root, archived: false, createdAt: 3 })

    const { token } = await host.remoteAuth.createKey({ name: 'Desktop', audience: 'client', caps: ['admin'], createdBy: 'local' })
    const url = new URL(await remoteSocketUrl('http://127.0.0.1:' + host.remote!.port, token))
    const peer = await openClient(url.href, 10000, { hello: true })
    sockets.push(peer)
    const { frame } = await peer.request('remote.ticket', {}, 5000)
    url.searchParams.set('ticket', (frame!.result as { ticket: string }).ticket)
    let hello!: Hello
    const socket = await openClient(url.href, 10000, {
      hello: true, onPush(push) { if (push.push === 'hello') hello = push as Hello }
    })
    sockets.push(socket)
    const { environmentId, features } = hello
    const transport = { hello }
    const request = vi.fn(async (method: string, params?: unknown) => {
      const { frame } = await socket.request(method, params, 5000)
      expect(frame, method).toMatchObject({ ok: true })
      return frame!.result
    })
    Object.assign(desktop.registry, {
      environmentsSnapshot: () => [{ id: environmentId, keyId: hello.key!.id }],
      statusOf: () => ({ lastHello: hello, transport: 'open' }),
      link: () => ({ connected: true, transport, request }),
      subscribe: () => () => {},
      onLink: () => () => {}
    })
    // Prove no other check (contract, owner, headless, host ID) caused the fallback.
    expect(features).not.toContain(desktop.feature)
    transport.hello = { ...hello, features: [...features!, desktop.feature] }
    expect(desktop.boxConnection().session).toBe(transport)
    transport.hello = hello
    const sync = desktop.connect()
    try {
      expect(sync.getStatus().state).toBe('unsupported')
      expect(sync.getSnapshot()).toBeNull()
      expect(request).not.toHaveBeenCalled()
      const workspaces = await request('workspace.list') as WorkspaceMeta[]
      const projects = await request('project.list') as ProjectMeta[]
      const native = desktop.projectCatalog({
        shared: sync.getSnapshot(),
        hosts: [{ host: environmentId, environmentId, state: 'online', build: hello.build }],
        workspaces: workspaces.map(w => ({ ...w, environmentId })),
        projects: projects.map(p => ({ ...p, environmentId })),
        links: [], lifeosProjects: []
      })
      expect(native.revision).toBeNull()
      expect(native.workspaces.flatMap(w => w.copies.map(c => c.workspaceId))).toEqual(['repo', 'job'])
      expect(native.projects.flatMap(p => p.copies.map(c => c.projectId))).toEqual(['p'])
    } finally {
      sync.dispose()
    }
  } finally {
    for (const socket of sockets) socket.close()
    await host?.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
}, 60000)
