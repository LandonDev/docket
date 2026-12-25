import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { configure } from 'aliax-core'
import { WebSocket } from 'ws'
import { SERVERS_ANSWERS } from '@shared/contract-servers'
import { FakeServers, sampleServers } from '@shared/servers/fake'
import { SERVER_STREAM_PATH } from '@shared/servers/wire'
import { windowText } from '@shared/windowProof'
import { openDoor, type Door } from '../../servers/door'
import type { RunningServer } from '../index'

/** Servers on a real host's real sockets, with no service and with the fake behind its real door: who gets past, and what they hear. */
const WINDOW_SECRET = 'isolated-servers-test-window'
let root: string
let desk: RunningServer

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-servers-server-'))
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
  // Work's context first, or Vitest may wait on one import cycle from both sides (video.server.test.ts).
  await import('../work/ctx')
  const { startServer } = await import('../index')
  desk = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, desktop: true, windowSecret: WINDOW_SECRET, operator: () => false })
}, 120_000)
afterAll(async () => {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

type Answer = { ok: boolean; result?: unknown; error?: string }
/** The answers of one socket, in order; `window` says this start's window secret first. */
async function ask(calls: [method: string, params: unknown][], window: boolean): Promise<Answer[]> {
  const ws = new WebSocket(`ws://127.0.0.1:${desk.port}`)
  await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject))
  if (window) ws.send(windowText(WINDOW_SECRET))
  const out: Answer[] = []
  for (const [method, params] of calls) {
    const id = `${out.length}`
    const answer = new Promise<Answer>((resolve) =>
      ws.on('message', (d) => {
        const frame = JSON.parse(String(d))
        if (!frame.push && frame.id === id) resolve(frame)
      })
    )
    ws.send(JSON.stringify({ id, method, params }))
    out.push(await answer)
  }
  ws.close()
  return out
}
const refusedUpgrade = (port: number): Promise<number | undefined> =>
  new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${SERVER_STREAM_PATH}stream_12345?ticket=x`)
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode))
    ws.on('error', () => {})
  })

describe('Servers on a host where it is not set up', () => {
  it('says so to his window, in the state and to every other call', async () => {
    const [state, run, remove] = await ask([['servers.state', { watch: true }], ['servers.run', { serverId: 's', command: 'id' }], ['servers.remove', { id: 's' }]], true)
    expect(SERVERS_ANSWERS['servers.state'].parse(state.result).service).toMatchObject({ state: 'absent', why: 'Servers is not set up on this computer.' })
    for (const answer of [run, remove]) expect(answer).toMatchObject({ ok: false, error: 'servers/not-set-up: Servers is not set up on this computer.' })
  })

  it("gives a thread's shell nothing, and the bridge's calls only to a proved thread", async () => {
    const [state, run, tools] = await ask([['servers.state', {}], ['servers.run', { serverId: 's', command: 'id' }], ['app.serverTools', { sessionId: 'someone' }]], false)
    expect(state.error).toMatch(/^forbidden: servers\.state is the owner's own press/)
    expect(run.error).toMatch(/^forbidden: servers\.run is the owner's own press/)
    expect(tools.error).toMatch(/^forbidden: app\.serverTools needs the calling thread's own app token/)
  })

  it('answers a stream nobody opened 404', async () => {
    expect(await refusedUpgrade(desk.port)).toBe(404)
    if (desk.remote) expect(await refusedUpgrade(desk.remote.port)).toBe(404)
  })
})

describe('Servers on a host that keeps one', () => {
  let host: RunningServer
  let door: Door
  let dir: string
  const fake = new FakeServers({ state: sampleServers() })
  const said: string[] = []
  const MARK = 'marked-secret-7f3a'

  interface Line {
    ws: WebSocket
    pushes: any[]
    request(method: string, params?: unknown): Promise<Answer>
  }
  const line = async (url: string, first?: string): Promise<Line> => {
    const ws = new WebSocket(url)
    await new Promise((resolve, reject) => ws.once('open', resolve).once('error', reject))
    if (first) ws.send(first)
    const waiting = new Map<string, (a: Answer) => void>()
    const pushes: any[] = []
    let n = 0
    ws.on('message', (d) => {
      const f = JSON.parse(String(d))
      if (f.push) pushes.push(f)
      else waiting.get(f.id)?.(f)
    })
    return { ws, pushes, request: (method, params = {}) => new Promise((r) => (waiting.set(`${++n}`, r), ws.send(JSON.stringify({ id: `${n}`, method, params })))) }
  }
  const mine = (): Promise<Line> => line(`ws://127.0.0.1:${host.port}`, windowText(WINDOW_SECRET))
  const keyed = async (caps: string[]): Promise<Line> => {
    const { token } = await host.remoteAuth.createKey({ name: caps.join(), audience: 'client', caps: caps as never, createdBy: 'local' })
    const res = await fetch(`http://127.0.0.1:${host.remote!.port}/api/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
    const { ticket, error } = (await res.json()) as { ticket: string; error?: string }
    if (!ticket) throw new Error(`no ticket: ${error}`)
    return line(`ws://127.0.0.1:${host.remote!.port}/ws?ticket=${ticket}`)
  }

  beforeAll(async () => {
    // one host a process, as it is everywhere else
    await desk.close()
    dir = join(root, 'second')
    mkdirSync(join(dir, 'servers'), { recursive: true })
    const socket = join(dir, 'servers', 's.sock')
    door = await openDoor(fake, socket)
    for (const to of ['log', 'warn', 'error'] as const) vi.spyOn(console, to).mockImplementation((...a: unknown[]) => void said.push(a.map(String).join(' ')))
    const { startServer } = await import('../index')
    host = await startServer(join(dir, 'app.db'), {
      claimShim: false, remotePort: 0, appPath: root, desktop: true, windowSecret: WINDOW_SECRET, operator: () => false, workAfter: new Promise<void>(() => {}),
      servers: { place: { by: 'docket', socket, dir: join(dir, 'servers') }, carried: () => null }
    })
    await host.remotePublished
  }, 120_000)
  afterAll(async () => {
    vi.restoreAllMocks()
    await host?.close()
    await door?.close()
  })

  it('refuses every caller that is not him, on every call, whatever its key holds', async () => {
    const calls: [string, unknown][] = [['servers.state', {}], ['servers.run', { serverId: 'server_c', command: 'id' }], ['servers.remove', { id: 'server_c' }], ['servers.waits.decide', { waitId: 'w', allow: true }], ['servers.secret.set', { of: { at: 'server', id: 'server_d' }, secret: MARK, keep: true }]]
    const peer = await keyed(['admin'])
    expect(await peer.request('peer.register', { from: 'env_peer', offers: [], name: 'Peer' })).toMatchObject({ ok: true })
    const callers: Record<string, Line> = {
      'a shell on the local socket': await line(`ws://127.0.0.1:${host.port}`),
      'a key that may not approve': await keyed(['read', 'operate']),
      "a given computer's window": await keyed(['read', 'operate', 'approve', 'device']),
      "a computer's own link": peer
    }
    for (const [who, c] of Object.entries(callers)) for (const [m, p] of calls) expect(await c.request(m, p), `${who}: ${m}`).toMatchObject({ ok: false, error: expect.stringMatching(/^forbidden/) })
    // a link that registered as no computer, and a window, speak for none
    for (const c of [await keyed(['admin']), callers['a shell on the local socket'], await mine()]) expect(await c.request('peer.servers', { op: 'call', method: 'servers.state', params: {}, sessionId: 't' })).toMatchObject({ ok: false, error: expect.stringMatching(/^forbidden/) })
    expect(fake.record.filter((r) => r.act !== 'servers.state')).toEqual([])
    expect([...fake.secrets]).toEqual([])
    for (const c of Object.values(callers)) c.ws.close()
  }, 60_000)

  it('answers his window and his phone, and tells a watcher what changed', async () => {
    const [desk1, phone] = [await mine(), await keyed(['read', 'operate', 'approve'])]
    const state = await desk1.request('servers.state', { watch: true })
    expect(SERVERS_ANSWERS['servers.state'].parse(state.result)).toMatchObject({ service: { state: 'ready' } })
    expect(await phone.request('servers.run', { serverId: 'server_c', command: 'whoami' })).toMatchObject({ ok: true, result: { state: 'done', by: { who: 'owner', via: expect.stringMatching(/^key:/) } } })
    await expect.poll(() => desk1.pushes.filter((p) => p.push === 'servers').flatMap((p) => Object.keys(p.change)).includes('runs')).toBe(true)
    expect(phone.pushes.filter((p) => p.push === 'servers')).toEqual([])
    expect(await desk1.request('servers.run', { serverId: 'gone', command: 'x' })).toMatchObject({ ok: false, error: 'servers/not-found: There is no such server here now.' })
    desk1.ws.close()
    phone.ws.close()
  })

  it('keeps a typed password and a key out of every log, error, push and file', async () => {
    const c = await mine()
    await c.request('servers.state', { watch: true })
    expect(await c.request('servers.secret.set', { of: { at: 'server', id: 'server_d' }, secret: MARK, keep: true })).toMatchObject({ ok: true, result: null })
    const asked = [
      await c.request('servers.keys.import', { name: 'k', privateKey: `${MARK} no key`, passphrase: MARK }),
      // requests it cannot read, one here and one at the service
      await c.request('servers.secret.set', { of: { at: 'nowhere', id: MARK }, secret: { [MARK]: MARK }, keep: MARK }),
      await c.request('servers.keys.import', { name: MARK.repeat(20), privateKey: MARK, [MARK]: 1 })
    ]
    for (const a of asked) expect(a.ok).toBe(false)
    expect([...fake.secrets]).toEqual(['server:server_d'])
    await new Promise((r) => setTimeout(r, 200))
    expect(JSON.stringify([asked, c.pushes])).not.toContain(MARK)
    expect(said.filter((l) => l.includes(MARK))).toEqual([])
    const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    expect(files.length).toBeGreaterThan(1)
    expect(files.filter((f) => readFileSync(join(f.parentPath, f.name)).includes(MARK)).map((f) => f.name)).toEqual([])
    c.ws.close()
  })

  it('asks the computer a server is reached from, and says so when it drops under the call', async () => {
    const c = await mine()
    await c.request('servers.state', { watch: true })
    const saved = await c.request('servers.save', { patch: { host: '10.0.0.7', user: 'root', name: 'studio', reachFrom: 'env_mac', auth: { by: 'openssh', configHost: null } } })
    const id = (saved.result as { id: string }).id
    const live = async (): Promise<any> => ((await c.request('servers.state')).result as any).live.find((l: any) => l.serverId === id)
    await expect.poll(async () => (await live())?.error?.code).toBe('unreachable')
    // the Mac: a real link that registers and answers by hand
    const mac = await keyed(['admin'])
    const there = new FakeServers({ ids: 'mac_' })
    let hold = false
    mac.ws.on('message', (d) => {
      const f = JSON.parse(String(d))
      if (f.push !== 'peer.call' || f.method !== 'servers.far') return
      expect(f.params.from).toBe(host.environmentId)
      const { args } = f.params
      if (args.op === 'call' && hold) return void mac.ws.terminate()
      void (async () => {
        if (args.op === 'rows') there.mirror(args.rows)
        const result = args.op === 'call' ? await there.call(args.call) : args.op === 'rows' ? there.state() : null
        await mac.request('peer.reply', { callId: f.callId, ok: true, result })
      })().catch((err: Error) => mac.request('peer.reply', { callId: f.callId, ok: false, error: err.message }))
    })
    expect(await mac.request('peer.register', { from: 'env_mac', offers: [], name: 'Studio Mac' })).toMatchObject({ ok: true })
    await expect.poll(async () => (await live())?.error ?? null).toBe(null)
    expect(there.state().servers).toMatchObject([{ id, access: 'ask' }])
    expect(await c.request('servers.run', { serverId: id, command: 'whoami' })).toMatchObject({ ok: true, result: { state: 'done' } })
    expect(await c.request('servers.run', { serverId: id, command: 'ls', folder: '~/none' })).toMatchObject({ ok: true })
    expect(await c.request('servers.files.read', { serverId: id, file: '/none' })).toMatchObject({ ok: false, error: 'servers/no-file: /none is not there.' })
    // its own thread's call comes to home as that computer's, and its push is joined
    expect(await mac.request('peer.servers', { op: 'call', method: 'servers.run', params: { serverId: 'server_a', command: 'ls' }, sessionId: 'm1' })).toMatchObject({ ok: true, result: { waits: { sessionId: 'env_mac:m1' } } })
    expect(await mac.request('peer.servers', { op: 'call', method: 'servers.keys.import', params: { name: 'k', privateKey: 'x' }, sessionId: 'm1' })).toMatchObject({ ok: false, error: expect.stringMatching(/^servers\/his-press/) })
    hold = true
    expect(await c.request('servers.run', { serverId: id, command: 'reboot' })).toMatchObject({ ok: false, error: expect.stringMatching(/^servers\/dropped: The link to .* dropped before it answered\. What this did there is not known\.$/) })
    await expect.poll(async () => (await live())?.error?.code).toBe('unreachable')
    c.ws.close()
  }, 30_000)

  it("marks a thread whose act waits, Away or not, and starts its turn with one line when he decides", async () => {
    const woke = vi.spyOn(host.registry, 'deliverAgentReport').mockReturnValue(true)
    const thread = await host.registry.create({ cwd: root }, { eager: false })
    const child = await host.registry.create({ cwd: root, parentId: thread.id }, { eager: false })
    const c = await mine()
    expect(await c.request('away.set', { enabled: true })).toMatchObject({ ok: true })
    const w = await host.servers.agent(child.id, 'servers.run', { serverId: 'server_a', command: 'reboot' })
    if (!('waits' in w)) throw new Error('it ran')
    expect(w.waits.sessionId).toBe(thread.id)
    const asks = (): boolean => host.registry.list().find((s) => s.id === thread.id)?.agentAsks === true
    await expect.poll(asks).toBe(true)
    await new Promise((r) => setTimeout(r, 200))
    expect([asks(), fake.state().waits.length, woke.mock.calls.length]).toEqual([true, 2, 0])
    expect(await c.request('servers.waits.decide', { waitId: w.waits.id, allow: false })).toMatchObject({ ok: true })
    await expect.poll(() => woke.mock.calls.length).toBe(1)
    expect(woke.mock.calls[0]).toEqual([thread.id, expect.objectContaining({ agentId: 'servers', text: expect.stringContaining('The owner refused "reboot" on web-1') })])
    await expect.poll(asks).toBe(false)
    await c.request('away.set', { enabled: false })
    c.ws.close()
  })

  it('is found again after its door closed, and says it is away meanwhile', async () => {
    const c = await mine()
    await c.request('servers.state', { watch: true })
    await door.close()
    await expect.poll(async () => ((await c.request('servers.state')).result as any).service.state, { timeout: 10_000 }).toBe('away')
    expect(await c.request('servers.test', { id: 'server_c' })).toMatchObject({ ok: false, error: expect.stringMatching(/^servers\/service-away/) })
    door = await openDoor(fake, join(dir, 'servers', 's.sock'))
    await expect.poll(async () => ((await c.request('servers.state')).result as any).service.state, { timeout: 15_000 }).toBe('ready')
    c.ws.close()
  }, 40_000)
})
