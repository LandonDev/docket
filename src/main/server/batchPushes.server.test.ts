import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo, Socket } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { configure } from 'aliax-core'
import type { Capability, Principal } from '@shared/capabilities'
import type { BatchChild, BatchState, BatchStep, MasterBriefs } from '@shared/contract-batch'
import type { RunningServer } from './index'
import type { StoredBatch } from './batch'
import { localUrl, remoteSocketUrl, seedConnectHost, type ProbeSeed } from '../../../scripts/lib/connectProbe'

/**
 * Who hears a master's batch over a real server's sockets: a linked computer (a socket that registered with
 * `peer.register`) hears nothing before it asked `batch.masters`, and then only what moved beside its steps' output.
 * Every other socket hears every change, whole.
 */
type Push = { push: string; state: BatchState }
interface Client {
  pushes: Push[]
  /** what the batch pushes weigh as JSON */
  raw: number
  /** what the socket has read, compressed as it came */
  wire(): number
  request(method: string, params?: unknown): Promise<{ ok: boolean; result?: unknown; error?: string }>
  close(): void
}
/** The engine's own parts the test moves by hand, one push at a time. */
type Engine = {
  row(masterId: string): StoredBatch
  save(row: StoredBatch): void
  logLine(row: StoredBatch, id: string, line: string): void
}

let root: string
let server: RunningServer
let seed: ProbeSeed
let engine: Engine
let lane: WebSocketServer
const clients: Client[] = []
/** Laid over the children the engine answers. */
let child: Partial<BatchChild> = {}

async function open(url: string): Promise<Client> {
  const ws = new WebSocket(url)
  const waits = new Map<string, (frame: never) => void>()
  let next = 0
  const client: Client = {
    pushes: [],
    raw: 0,
    wire: () => (ws as unknown as { _socket: Socket })._socket.bytesRead,
    request: (method, params = {}) =>
      new Promise((resolve) => {
        const id = String(++next)
        waits.set(id, resolve)
        ws.send(JSON.stringify({ id, method, params }))
      }),
    close: () => ws.close()
  }
  ws.on('message', (data) => {
    const text = String(data)
    const frame = JSON.parse(text)
    if (frame.id) return waits.get(frame.id)?.(frame as never)
    if (frame.push !== 'batch' && frame.push !== 'batch-delta') return
    client.pushes.push(frame)
    client.raw += text.length
  })
  await new Promise<void>((resolve, reject) => ws.once('open', resolve).once('error', reject))
  clients.push(client)
  return client
}
async function withKey(name: string, caps: Capability[]): Promise<Client> {
  const { token } = await server.remoteAuth.createKey({ name, audience: 'client', caps, createdBy: 'local' })
  return open(await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, token))
}
let computers = 0
async function computer(): Promise<Client> {
  const c = await withKey(`Computer ${++computers}`, ['admin'])
  const answer = await c.request('peer.register', { from: `env_computer_${computers}`, offers: [], name: `Computer ${computers}`, hardware: String(computers).repeat(64), model: 'Mac17,11', bundle: '1.0.510' })
  expect(answer).toMatchObject({ ok: true })
  return c
}
const ask = async (c: Client): Promise<MasterBriefs> => (await c.request('batch.masters')).result as MasterBriefs
/** One change of the batch, pushed now. */
function move(change: (row: StoredBatch) => void = () => {}): void {
  const row = engine.row(seed.masterId)
  change(row)
  engine.save(row)
  server.batches.flush()
}
const step = (row: StoredBatch, id: string): BatchStep => row.steps.find((s) => s.id === id)!
const printed = (id: string, i: number): string => `✓ src/main/server/${id}/part${i}.test.ts (${(i * 31) % 97} tests) ${(i * 7919) % 9973} ms, a line of a step`
function line(i: number): void {
  engine.logLine(engine.row(seed.masterId), 'gate', printed('gate', i))
  server.batches.flush()
}
/** The pushes since the last look: a socket is read in order, so an answer comes behind every push before it. */
async function heard(c: Client): Promise<Push[]> {
  await c.request('batch.log', { masterId: seed.masterId })
  return c.pushes.splice(0)
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-batch-pushes-'))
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
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, workAfter: new Promise<void>(() => {}) })
  await server.remotePublished
  seed = await seedConnectHost(server, root)
  engine = server.batches as unknown as Engine
  const get = server.batches.get.bind(server.batches)
  vi.spyOn(server.batches, 'get').mockImplementation((id) => {
    const state = get(id)
    return { ...state, children: state.children?.map((c, i) => (i === 0 ? { ...c, ...child } : c)) }
  })
  lane = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  const relayed: Principal = { kind: 'remote', keyId: 'k-relayed', name: 'a relayed window', audience: 'client', caps: ['read'], via: 'env_carrier', farCaller: 'giver' }
  lane.on('connection', (socket) => server.attach(socket as never, relayed))
  await new Promise<void>((resolve) => (lane.address() ? resolve() : lane.once('listening', () => resolve())))
}, 60_000)

afterEach(() => {
  for (const c of clients.splice(0)) c.close()
  child = {}
})

afterAll(async () => {
  lane?.close()
  await server?.close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
}, 30_000)

describe("a master's batch on a linked computer's socket", () => {
  it('sends nothing for 200 lines of a step, where a phone, a relayed window and an open board hear each', async () => {
    const mac = await computer()
    const phone = await withKey('Phone', ['read'])
    const relayed = await open(`ws://127.0.0.1:${(lane.address() as AddressInfo).port}`)
    const board = await open(localUrl(server))
    await ask(mac)
    await board.request('batch.board', { masterId: seed.masterId })
    // Two steps with a full log each: a push of 40 kB, the middle of what a real batch's weigh.
    move((row) => {
      for (const id of ['gate', 'smoke']) for (let i = 0; i < 200; i++) engine.logLine(row, id, printed(id, i * 7919))
    })
    for (const c of [mac, phone, relayed, board]) {
      await heard(c)
      c.raw = 0
    }
    const wire = mac.wire()
    for (let i = 0; i < 200; i++) line(i)
    const [onMac, onPhone, onRelayed, onBoard] = [await heard(mac), await heard(phone), await heard(relayed), await heard(board)]
    console.log(`[figure] 200 log lines, a linked computer: ${onMac.length} pushes, ${mac.raw} bytes of JSON, ${mac.wire() - wire} bytes read off its socket`)
    expect(onPhone.map((p) => p.push)).toEqual(Array(200).fill('batch'))
    expect(onPhone.at(-1)!.state).toEqual(server.batches.get(seed.masterId))
    expect(onPhone.at(-1)!.state.steps.find((s) => s.id === 'gate')!.log.at(-1)).toContain('part199.test.ts')
    expect(onRelayed).toEqual(onPhone)
    expect(onBoard.map((p) => p.push)).toEqual(Array(200).fill('batch-delta'))
    expect(onMac).toEqual([])
  })

  it('sends one push for each thing its reader shows, once it has asked', async () => {
    const mac = await computer()
    move((row) => void (step(row, 'gate').at = 1))
    expect(await heard(mac)).toEqual([])
    await ask(mac)
    move()
    await heard(mac)

    const told = async (change: (row: StoredBatch) => void): Promise<BatchState> => {
      move(change)
      // Said again with a line more: nothing its reader shows moved.
      line(1)
      const pushes = await heard(mac)
      expect(pushes.map((p) => p.push)).toEqual(['batch'])
      return pushes[0].state
    }
    const now = Date.now()
    await told((row) => void Object.assign(step(row, 'release'), { status: 'running', startedAt: now, at: now }))
    const failed = await told((row) => void Object.assign(step(row, 'release'), { status: 'failed', endedAt: now + 1, at: now + 1, detail: 'the last line it printed' }))
    expect(failed.steps.find((s) => s.id === 'release')).toMatchObject({ status: 'failed', endedAt: now + 1, detail: '', log: [] })
    expect(failed.steps.every((s) => !('logCount' in s) && !('progress' in s))).toBe(true)
    await told((row) => void (step(row, 'release').resolved = true))
    // A need's own detail is his to read: it stays.
    const need = { id: 'n1', title: 'Press Allow', detail: 'In Settings', at: now }
    expect((await told((row) => void row.needs.push(need))).needs).toEqual([need])
    expect((await told((row) => void (row.needs[0] = { ...need, detail: 'In System Settings' }))).needs![0].detail).toBe('In System Settings')
    expect((await told(() => void (child = { status: 'waiting' }))).children![0].status).toBe('waiting')
    expect((await told(() => void (child = { status: 'waiting', asks: true }))).children![0].asks).toBe(true)
    expect((await told((row) => void row.landed.push(seed.children[1]))).landed).toEqual([seed.children[1]])
    const blocked = { sessionId: seed.children[2], why: 'stopped' as const }
    expect((await told((row) => void (row.blocked = blocked))).blocked).toEqual(blocked)
    expect((await told((row) => void (row.finishedAt = now + 2))).finishedAt).toBe(now + 2)

    // When a far thread was last heard of, how far a step is and what its row says: none is shown there.
    move(() => void (child = { ...child, seenAt: 5 }))
    move(() => void (child = { ...child, seenAt: 6 }))
    move((row) => void Object.assign(step(row, 'gate'), { progress: { done: 3, total: 9 }, detail: 'build' }))
    expect(await heard(mac)).toEqual([])
  })

  it('sends a change that lands while its ask is on its way, and the next change after it asks again', async () => {
    const mac = await computer()
    const list = server.registry.listRaw.bind(server.registry)
    const spy = vi.spyOn(server.registry, 'listRaw').mockImplementationOnce((...args) => {
      const rows = list(...args)
      move((row) => void (step(row, 'gate').startedAt = 77))
      return rows
    })
    await ask(mac)
    spy.mockRestore()
    expect((await heard(mac)).map((p) => p.state.steps.find((s) => s.id === 'gate')!.startedAt)).toEqual([77])
    line(1)
    expect(await heard(mac)).toEqual([])

    // The host shed pushes (`resync`), so the computer asks again: what it was sent before counts for nothing.
    await ask(mac)
    line(2)
    line(3)
    expect(await heard(mac)).toHaveLength(1)
  })
})
