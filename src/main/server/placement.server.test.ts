import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { expect, it, vi } from 'vitest'
import type { HostsAnswer } from '@shared/hostFacts'
import type { RunningServer } from './index'
import { pickHost, type ListedHost } from './placement'
import { FakeLifeos } from './work/lifeos/fakeLifeos'
import { memoryDeviceToken } from './work/lifeos/deviceToken'
import { ownerText } from '@shared/windowProof'

/** What an isolated copy's launcher names (src/main/ownerKey.ts): the test's own socket says it, as his window would. */
const OWNER_KEY = 'this-copy-owner-key-0123456789'

async function rpc<T = unknown>(server: RunningServer, method: string, params = {}): Promise<T> {
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`)
  try {
    return await new Promise<T>((resolve, reject) => {
      ws.onopen = () => {
        ws.send(ownerText(OWNER_KEY))
        ws.send(JSON.stringify({ id: 'ask', method, params }))
      }
      ws.onerror = () => reject(new Error(`socket error on ${method}`))
      ws.onmessage = (event) => {
        const frame = JSON.parse(String(event.data))
        if (frame.id !== 'ask') return
        if (frame.ok) resolve(frame.result)
        else reject(new Error(frame.error))
      }
    })
  } finally {
    ws.close()
  }
}

// Two headless servers, a real registration and presence changes. Only the LifeOS backend is in memory.
it('places Work on the connected peer and stops as soon as it signs out or switches off', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tc-work-placement-'))
  const servers: RunningServer[] = []
  vi.stubEnv('TEMP_CODE_HEADLESS', '1')
  vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
  vi.stubEnv('TEMP_CODE_NO_PROVIDER_CLI', '1')
  vi.stubEnv('HOME', root)
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => { throw new Error('no network in tests') },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  const { startServer } = await import('./index')
  const { lifeosSeamsFor } = await import('./work/lifeos/ctx')
  const { orchListHosts } = await import('./orchestration')
  const transport = new FakeLifeos()
  async function start(name: string) {
    const dataDir = join(root, name)
    mkdirSync(join(dataDir, 'out', 'renderer'), { recursive: true })
    writeFileSync(join(dataDir, 'out', 'renderer', 'index.html'), '<!doctype html>')
    lifeosSeamsFor.current = { transport, tokens: memoryDeviceToken(), hostName: name }
    const server = await startServer(join(dataDir, 'app.db'), { dataDir, appPath: dataDir, claimShim: false, remotePort: 0, ownerKey: OWNER_KEY })
    servers.push(server)
    return server
  }
  try {
    const peer = await start('peer')
    const box = await start('box') // the last server owns the in-process orchestrator
    await rpc(box, 'work.set', { enabled: false })
    await rpc(peer, 'work.set', { enabled: true })
    const { token } = await box.remoteAuth.createKey({ name: 'peer', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'], createdBy: 'local' })
    await rpc(peer, 'remote.environments.add', { name: 'box', url: `http://127.0.0.1:${box.remote!.port}`, key: token })

    async function check(ready: boolean) {
      await vi.waitFor(async () => {
        const { hosts, order } = await rpc<HostsAnswer>(box, 'hosts.facts')
        expect(hosts.map((h) => [h.environmentId, h.facts.has?.work])).toEqual([[box.environmentId, false], [peer.environmentId, ready]])
        const listed = JSON.parse(orchListHosts()) as { hosts: ListedHost[] }
        expect(listed.hosts.map((h) => h.has.work)).toEqual([false, ready])
        const placed = pickHost({ asker: true, needs: ['work'] }, hosts, order, box.environmentId)
        expect(placed.host).toBe(ready ? peer.environmentId : null)
        expect(placed.why).toContain(ready ? 'Work is on and LifeOS is connected' : 'no computer online reports Work')
      }, { timeout: 10_000, interval: 100 })
    }
    await check(false) // Work is on, still signed out
    await rpc(peer, 'work.lifeos.setToken', { token: transport.device() })
    await check(true)
    await rpc(peer, 'work.lifeos.signOut')
    await check(false)
    await rpc(peer, 'work.lifeos.setToken', { token: transport.device() })
    await check(true)
    await rpc(peer, 'work.set', { enabled: false })
    await check(false)
  } finally {
    lifeosSeamsFor.current = null
    for (const server of servers) await server.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}, 90_000)
