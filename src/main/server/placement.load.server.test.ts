import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { expect, it, vi } from 'vitest'
import type { HostsAnswer } from '@shared/hostFacts'
import { numbersOf } from '@shared/hostPressure'
import { ownerText } from '@shared/windowProof'
import type { RunningServer } from './index'
import { pickHost, type ListedHost } from './placement'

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

// Placement by load over two real headless servers and a real registration (docs/agents/host-load.md "Tight,
// measured"): one made tight by the proof's seam on what it says of itself, the other free. What is proven here is
// the wire the unit tests fake: the seam, the collector, the presence the peer registers with, the box's table,
// list_hosts' words and the pick.
it('a tight box and a free peer: the facts say why, list_hosts says it in words, and a batch start is placed on the peer', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tc-load-placement-'))
  const servers: RunningServer[] = []
  vi.stubEnv('TEMP_CODE_HEADLESS', '1')
  vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
  vi.stubEnv('TEMP_CODE_NO_PROVIDER_CLI', '1')
  vi.stubEnv('HOME', root)
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  const { startServer } = await import('./index')
  const { orchListHosts } = await import('./orchestration')
  const seam = join(root, 'pressure.json')
  async function start(name: string) {
    const dataDir = join(root, name)
    mkdirSync(join(dataDir, 'out', 'renderer'), { recursive: true })
    writeFileSync(join(dataDir, 'out', 'renderer', 'index.html'), '<!doctype html>')
    const server = await startServer(join(dataDir, 'app.db'), { dataDir, appPath: dataDir, claimShim: false, remotePort: 0, ownerKey: OWNER_KEY })
    servers.push(server)
    return server
  }
  try {
    // Each says a file's numbers in place of this machine's own: the peer an idle Mac, the box the night of 2026-12-21.
    const free = JSON.stringify({ memShare: 0.3, lagMs: 5, load1: 1, cpu: 1, memTotal: 32 * 2 ** 30 })
    writeFileSync(join(root, 'peer.json'), free)
    vi.stubEnv('TEMP_CODE_TEST_PRESSURE_FILE', join(root, 'peer.json'))
    const peer = await start('peer')
    writeFileSync(seam, JSON.stringify({ memShare: 0.97, lagMs: 700, load1: 1, cpu: 1, memTotal: 96 * 2 ** 30 }))
    vi.stubEnv('TEMP_CODE_TEST_PRESSURE_FILE', seam)
    const box = await start('box') // the last server owns the in-process orchestrator
    vi.stubEnv('TEMP_CODE_TEST_PRESSURE_FILE', '')
    const { token } = await box.remoteAuth.createKey({ name: 'peer', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'], createdBy: 'local' })
    await rpc(peer, 'remote.environments.add', { name: 'box', url: `http://127.0.0.1:${box.remote!.port}`, key: token })

    await vi.waitFor(
      async () => {
        // a read of its own numbers, as the box makes each 15 s
        box.hostFacts.tick()
        const { hosts, order } = await rpc<HostsAnswer>(box, 'hosts.facts')
        expect(hosts.map((h) => h.environmentId)).toEqual([box.environmentId, peer.environmentId])
        const [own, far] = hosts
        expect(own.facts.load?.tight).toEqual(['cpu', 'memory'])
        expect(numbersOf(own.facts)).toMatchObject({ pressure: ['memory', 'lag'], lagMs: 700, load1: 1 })
        // The peer's numbers came over the link with its registration: a load part and a pressure part.
        expect(far.facts.load?.tight).toEqual([])
        expect(numbersOf(far.facts)).toMatchObject({ pressure: [], lagMs: 5, load1: 1 })
        const listed = JSON.parse(orchListHosts()) as { hosts: ListedHost[] }
        expect(listed.hosts[0].load).toMatchObject({ memory: 0.97, tight: ['cpu', 'memory'], why: 'at 97% memory and 700 ms behind' })
        expect(listed.hosts[1].load?.why).toBeUndefined()
        // Both servers run on this one machine under one name: his order says which is the box.
        expect(order).toEqual([])
        const placed = pickHost({ asker: true, balance: true }, hosts, [box.environmentId, peer.environmentId], box.environmentId)
        expect(placed).toEqual({ host: peer.environmentId, why: `${far.name}: ${own.name} is at 97% memory and 700 ms behind` })
      },
      { timeout: 15_000, interval: 100 }
    )

    // The pressure gone (the file says an idle computer now): two of the box's own reads later it is open again, and first
    // in the order, so the same start stays on it.
    writeFileSync(seam, free)
    await vi.waitFor(
      async () => {
        box.hostFacts.tick()
        const { hosts } = await rpc<HostsAnswer>(box, 'hosts.facts')
        expect(hosts[0].facts.load?.tight).toEqual([])
        expect(pickHost({ asker: true, balance: true }, hosts, [box.environmentId, peer.environmentId], box.environmentId).host).toBe(box.environmentId)
      },
      { timeout: 60_000, interval: 100 }
    )
  } finally {
    for (const server of servers) await server.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}, 120_000)
