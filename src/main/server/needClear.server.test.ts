import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { localUrl, openClient, remoteSocketUrl, type ProbeClient } from '../../../scripts/lib/connectProbe'
import type { Capability, Principal } from '@shared/capabilities'
import type { BatchState, MasterBriefs } from '@shared/contract-batch'
import type { SessionMeta } from '@shared/events'
import type { RunningServer } from './index'
import { NEED_CLEAR_NOT_HIM } from './needClear'
import { notHisWords } from './localCaller'
import { windowText } from '@shared/windowProof'

/** A local socket that proved nothing is refused at the door (localCaller.ts) before this rule is asked; a key, by the rule. */
const notHim = (error: string): boolean => error.includes(NEED_CLEAR_NOT_HIM) || error === notHisWords('session.clearNeed')

/** What the main process would hand its own window over IPC; no socket learns it from the server. */
const SECRET = 'this-boot-window-secret'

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
  // The bridge's script is where the host looks for it, so a thread's own tools (`needs_you`) are on.
  mkdirSync(join(root, 'scripts'))
  writeFileSync(join(root, 'scripts', 'app-mcp-bridge.mjs'), '')
  const { startServer } = await import('./index')
  // His desktop, and Work never loaded: the call is the code host's own.
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, desktop: true, windowSecret: SECRET, workAfter: new Promise<void>(() => {}) })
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
    window.say(windowText(SECRET))
    const shell = await openClient(`${localUrl(server)}/?thread=${thread.id}`, 10000, { hello: true })
    clients.push(window, shell)
    const phone = await remote(['read', 'operate', 'approve'])
    const operator = await remote(['read', 'operate'])

    // Nothing that can raise a need may hide one. A key of the MCP facade never gets this far: it cannot hold
    // approve or open this socket (remote/auth.ts); needClear.test.ts holds the audience check itself.
    expect(await refused(shell)).toSatisfy(notHim)
    // A thread's shell that learned the word all the same is still the thread: its socket named it.
    shell.say(windowText(SECRET))
    expect(await refused(shell)).toSatisfy(notHim)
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

it('takes the local socket for his window only once it says this boot secret', async () => {
  const thread = await server.registry.create({ cwd: root }, { eager: false })
  server.store.updateSession(thread.id, { status: 'waiting' })
  const press = { items: [{ sessionId: thread.id, own: 'waiting' }] }
  const clients: ProbeClient[] = []
  const open = async (path = ''): Promise<ProbeClient> => {
    const c = await openClient(`${localUrl(server)}${path}`, 10000, { hello: true })
    clients.push(c)
    return c
  }
  const clear = async (c: ProbeClient): Promise<{ ok?: boolean; error?: unknown }> =>
    (await c.request('session.clearNeed', press, 5000)).frame as { ok?: boolean; error?: unknown }
  try {
    // Any process on the machine can open the port: bare, or with a thread name the host does not know.
    for (const path of ['', '/?thread=not-a-thread', '/?window=1']) {
      const anyone = await open(path)
      const answer = await clear(anyone)
      expect(answer.ok, path).toBe(false)
      expect(String(answer.error)).toSatisfy(notHim)
    }
    expect(server.registry.get(thread.id)?.clearedNeed).toBeUndefined()

    // A wrong word is refused, and the socket goes on serving every other call as before.
    const guesser = await open()
    for (const word of ['', 'guess', SECRET.slice(0, -1), `${SECRET} `, SECRET.toUpperCase()]) {
      guesser.say(windowText(word))
      expect(String((await clear(guesser)).error), word).toSatisfy(notHim)
    }
    guesser.say('#window')
    guesser.say('#no-such-word')
    expect((await guesser.request('session.list', undefined, 5000)).frame).toMatchObject({ ok: true })
    expect(server.registry.get(thread.id)?.clearedNeed).toBeUndefined()

    // The right word marks that socket alone: the next bare socket is still anyone's.
    const window = await open()
    window.say(windowText(SECRET))
    expect(await clear(window)).toMatchObject({ ok: true })
    expect(server.registry.get(thread.id)?.clearedNeed).toMatchObject({ own: 'waiting' })
    expect(String((await clear(await open())).error)).toSatisfy(notHim)

    // A new socket of the same window (a reconnect) says it again.
    expect((await window.request('session.clearNeed', { ...press, undo: true }, 5000)).frame).toMatchObject({ ok: true })
    window.close()
    const again = await open()
    expect(String((await clear(again)).error)).toSatisfy(notHim)
    again.say(windowText(SECRET))
    expect(await clear(again)).toMatchObject({ ok: true })
  } finally {
    for (const c of clients) c.close()
  }
}, 30_000)

// His case of 2026-12-22: a master he started in a repo of a job raises an item, and a window on another computer clears it.
it("drops a job master's raised item at his press, from a paired key and over a relayed lane, and it stays gone", async () => {
  const { bridgeMcpConfig } = await import('./apptools')
  const linkFrom = { host: 'env_mac', workspaceId: 'job', by: 'thread', projectSector: 'lab' } as const
  // The row as his box holds it: the repo and job it was started from are another computer's to say.
  const plain = await server.registry.create({ cwd: root }, { eager: false })
  const master = { ...plain, id: 'job-master', isMaster: true, linkFrom }
  server.store.insertSession(master)
  expect(server.registry.get(master.id)).toMatchObject({ isMaster: true, linkFrom })
  const appToken = (bridgeMcpConfig(master.id) as { env: Record<string, string> }).env.TEMP_CODE_APP_TOKEN
  const clients: ProbeClient[] = []
  const caps: Capability[] = ['read', 'operate', 'approve']
  // The lane as this host sees one: the carrier's socket, his key's caps on it, its method checked here again.
  const lane = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  const relayed: Principal = { kind: 'remote', keyId: 'k-relayed', name: 'his MacBook', audience: 'client', caps, via: 'env_carrier', farCaller: 'giver' }
  lane.on('connection', (socket) => server.attach(socket as never, relayed))
  try {
    await new Promise<void>((resolve) => (lane.address() ? resolve() : lane.once('listening', () => resolve())))
    const window = await openClient(localUrl(server), 10000, { hello: true })
    window.say(windowText(SECRET))
    const { token } = await server.remoteAuth.createKey({ name: 'his MacBook', audience: 'client', caps, createdBy: 'local' })
    const direct = await openClient(await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, token), 10000, { hello: true })
    const far = await openClient(`ws://127.0.0.1:${(lane.address() as AddressInfo).port}`, 10000, { hello: true })
    clients.push(window, direct, far)
    const open = async (): Promise<string[]> => {
      const { frame } = await window.request('batch.get', { masterId: master.id }, 5000)
      return ((frame as unknown as { result: BatchState }).result.needs ?? []).map((need) => need.id)
    }
    for (const c of [direct, far]) {
      const said = (await window.request('app.needsYou', { sessionId: master.id, appToken, title: 'Add the add-on to this workspace', detail: 'In Settings' }, 5000)).frame as unknown as { result: string }
      expect(said.result).toMatch(/^raised n/)
      const [id] = await open()
      expect((await c.request('batch.clearNeed', { masterId: master.id, id }, 5000)).frame).toMatchObject({ ok: true })
      expect(await open()).toEqual([])
      // Every window's rows read the brief: it has let go of the item too.
      const { result } = (await c.request('batch.masters', {}, 5000)).frame as unknown as { result: MasterBriefs }
      expect(result.masters.find((brief) => brief.id === master.id)?.needs ?? []).toEqual([])
    }
  } finally {
    for (const c of clients) c.close()
    lane.close()
  }
}, 30_000)
