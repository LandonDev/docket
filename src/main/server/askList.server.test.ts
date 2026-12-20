import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from 'aliax-core'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { localUrl, openClient, remoteSocketUrl, type ProbeClient } from '../../../scripts/lib/connectProbe'
import type { AskEvent } from '@shared/askList'
import { foldAsks } from '@shared/askList'
import type { Capability } from '@shared/capabilities'
import { RELAY_METHODS, RELAY_NOT_CARRIED } from '@shared/contract-relay'
import { windowText } from '@shared/windowProof'
import { ASKS_REFUSED, askTools } from './askList'
import { notHisWords } from './localCaller'
import type { RunningServer } from './index'

const SECRET = 'this-boot-window-secret'

let server: RunningServer
let root: string
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'ask-list-'))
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
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, desktop: true, windowSecret: SECRET, workAfter: new Promise<void>(() => {}) })
}, 60_000)

afterAll(async () => {
  await server?.close()
  vi.unstubAllEnvs()
  if (root) rmSync(root, { recursive: true, force: true })
})

type Answer = { ok?: boolean; error?: unknown; result?: { askList: AskEvent[] } }
const call = async (client: ProbeClient, method: string, params: unknown = {}): Promise<Answer> => (await client.request(method, params, 5000)).frame as Answer

it('keeps the list between his computers alone: no relayed lane carries it', () => {
  for (const method of ['askList.get', 'askList.set', 'askList.press'] as const) {
    expect(RELAY_NOT_CARRIED, method).toContain(method)
    expect(RELAY_METHODS[method], method).toBeUndefined()
  }
})

it('records through the tool, pushes only the new events to his watching window, and takes a read and a press from his window alone', async () => {
  const thread = await server.registry.create({ cwd: root }, { eager: false })
  const clients: ProbeClient[] = []
  const pushed: AskEvent[][] = []
  const features: string[][] = []
  const local = async (path = '', watch = false): Promise<ProbeClient> => {
    const c = await openClient(`${localUrl(server)}${path}`, 10000, {
      hello: true,
      onPush: (frame) => {
        if (watch && frame.push === 'askList') pushed.push((frame as unknown as { askList: AskEvent[] }).askList)
      }
    })
    clients.push(c)
    return c
  }
  const remote = async (caps: Capability[]): Promise<ProbeClient> => {
    const { token } = await server.remoteAuth.createKey({ name: caps.join('+'), audience: 'client', caps, createdBy: 'local' })
    const c = await openClient(await remoteSocketUrl(`http://127.0.0.1:${server.remote!.port}`, token), 10000, {
      hello: true,
      onPush: (frame) => {
        if (frame.push === 'hello') features.push((frame as { features?: string[] }).features ?? [])
      }
    })
    clients.push(c)
    return c
  }
  try {
    const window = await local('', true)
    window.say(windowText(SECRET))
    expect((await call(window, 'askList.get', { watch: true })).result).toEqual({ askList: [] })

    // A thread records what he asked: nothing asked it to, and a call it gets wrong is told why.
    const tool = askTools()!
    expect(await tool.note(thread, { asks: [{ said: 'no words' }] })).toMatch(/^refused: asks\[0\]\.words/)
    const told = await tool.note(thread, { asks: [{ words: 'Plant cards the same height', said: 'the cards are all different heights' }, { words: 'Move Save to the right' }] })
    expect(told.split('\n')).toHaveLength(2)
    await vi.waitFor(() => expect(pushed).toHaveLength(1))
    expect(pushed[0].map((event) => event.kind)).toEqual(['said', 'said'])
    const [cards, save] = foldAsks(pushed[0])
    expect(cards).toMatchObject({ words: 'Plant cards the same height', state: 'heard', thread: { host: server.environmentId, sessionId: thread.id }, place: { key: 'chats', name: 'Chats' } })
    expect(await tool.note(thread, {})).toContain(`${cards.id} [heard] Plant cards the same height`)

    // A press: refused to every other socket of this machine and to every key, his phone's included.
    const press = { press: 'wrong', id: cards.id, said: 'still uneven' }
    // The local door (localCaller.ts) answers a socket that is not his window before the list's own check does.
    for (const path of ['', `/?thread=${thread.id}`]) {
      const anyone = await local(path)
      const answer = await call(anyone, 'askList.press', press)
      expect(answer.ok, path).toBe(false)
      expect(String(answer.error)).toContain(notHisWords('askList.press'))
      // And no read: a thread's shell can open this port, and would read his words from every workspace.
      for (const params of [{}, { watch: true }]) {
        const read = await call(anyone, 'askList.get', params)
        expect(read.ok, path).toBe(false)
        expect(String(read.error)).toContain(notHisWords('askList.get'))
      }
    }
    // A wrong word marks nothing; the socket stays as bare as it was.
    const guesser = await local()
    guesser.say(windowText('not-the-secret'))
    expect((await call(guesser, 'askList.get')).ok).toBe(false)
    expect((await call(guesser, 'askList.press', press)).ok).toBe(false)

    const reader = await remote(['read'])
    expect((await call(reader, 'askList.press', press)).ok).toBe(false)
    expect((await call(reader, 'askList.get')).ok).toBe(false)
    expect(features[0]).toContain('askList')
    // A key a bare socket made is a key: refused like any other, whatever it holds.
    for (const caps of [['read', 'operate', 'approve'], ['read', 'operate', 'approve', 'admin']] as Capability[][]) {
      const key = await remote(caps)
      const answer = await call(key, 'askList.press', press)
      expect(answer.ok, caps.join('+')).toBe(false)
      expect((await call(key, 'askList.get')).ok, caps.join('+')).toBe(false)
    }
    await new Promise((done) => setTimeout(done, 50))
    expect(pushed).toHaveLength(1)

    // His window: Still wrong counts once more, and the list keeps his words.
    expect((await call(window, 'askList.press', press)).result?.askList).toMatchObject([{ kind: 'wrong', by: 'him', ask: cards.id }])
    await vi.waitFor(() => expect(pushed).toHaveLength(2))
    expect((await call(window, 'askList.press', { press: 'remove', id: save.id })).ok).toBe(true)
    await vi.waitFor(() => expect(pushed).toHaveLength(3))

    // A full key that is no computer of his cannot merge either; his own window reads what stands.
    const admin = await remote(['read', 'operate', 'approve', 'admin'])
    const forged: AskEvent = { id: 'forged', ask: cards.id, at: Date.now() + 5, by: 'him', kind: 'removed' }
    const merge = await call(admin, 'askList.set', { askList: [forged] })
    expect(merge.ok).toBe(false)
    expect(String(merge.error)).toContain(ASKS_REFUSED)
    const now = foldAsks((await call(window, 'askList.get')).result!.askList)
    expect(now.map((ask) => [ask.words, ask.times])).toEqual([['Plant cards the same height', 2]])

    // Unwatched, a window hears no more.
    expect((await call(window, 'askList.get', { watch: false })).ok).toBe(true)
    await tool.note(thread, { asks: [{ words: 'One more' }] })
    await new Promise((done) => setTimeout(done, 50))
    expect(pushed).toHaveLength(3)

    // A thread that says shipped is told the app says that itself, and the list does not move.
    expect(await tool.note(thread, { moves: [{ id: cards.id, state: 'shipped', release: '9.9.9' }] })).toContain('the app marks landed and shipped itself')
  } finally {
    for (const c of clients) c.close()
  }
}, 30_000)
