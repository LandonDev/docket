import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { ServerOffer } from '@shared/servers/peer'
import { FakeServers, sampleServers } from '@shared/servers/fake'
import { openDoor, type Door } from '../../servers/door'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { ServersHost, type ServersCaller } from './host'
import { serversCame, SERVER_TOOL_NAMES, SERVERS_LATER } from './toolShapes'
import { bridgeServerTools, followServerTools, offersServerTools, setServerTools } from './tools'

/**
 * A server opened to a thread that is already open: the first one is added, or one goes from Off to Ask. By its next
 * turn the thread has the tools and knows it, on every harness (docs/agents/servers.md "The tools").
 */

interface Seen {
  emit: (event: AgentEvent) => void
  /** what each harness of this thread was listed as it started, and is listed now on Claude */
  lists: string[][]
  sent: string[]
}
const seen = new Map<string, Seen>()
vi.mock('../drivers', () => {
  // each asks for the list where its real driver does: Claude's is followed, every other's is read once
  const driver = (id: string) => ({
    id,
    start: async ({ session, emit }: { session: SessionMeta; emit: Seen['emit'] }) => {
      const me = seen.get(session.id) ?? { emit, lists: [], sent: [] }
      seen.set(session.id, Object.assign(me, { emit }))
      const names: string[] = []
      me.lists.push(names)
      const end = id === 'claude' ? followServerTools(session, { registerTool: (name: string) => (names.push(name), { remove: () => void names.splice(names.indexOf(name), 1) }) } as never) : () => {}
      if (id !== 'claude' && offersServerTools(session)) names.push(...(await bridgeServerTools(session)).tools.map((t) => t.name))
      return { send: async (text: string) => void me.sent.push(text), interrupt: () => {}, dispose: async () => end() }
    }
  })
  return { BUILT_IN_DRIVERS: Object.fromEntries(['claude', 'codex', 'muse', 'antigravity'].map((id) => [id, driver(id)])) }
})

const MODELS = { claude: 'claude-opus-5-6', codex: 'gpt-6.3-astra', muse: 'muse-spark-1.3', antigravity: 'gemini-4-neon' } as const
const ALL = [...SERVER_TOOL_NAMES]
let offer: ServerOffer
let heard: Set<() => void>
let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
const opens = (next: ServerOffer): void => {
  offer = next
  for (const fn of heard) fn()
}
beforeEach(async () => {
  seen.clear()
  heard = new Set()
  offer = 'first'
  root = await mkdtemp(join(tmpdir(), 'tc-servers-open-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
  setServerTools({ env: 'env_here', host: { agent: async () => ({}) as never, offersTo: () => offer, offersSoon: () => false, onOffers: (fn) => (heard.add(fn), () => void heard.delete(fn)), raise: () => {} } })
})
afterEach(async () => {
  await registry.close()
  setServerTools(null)
  db.close()
  await rm(root, { recursive: true, force: true })
})

async function open(provider: keyof typeof MODELS): Promise<{ id: string; now: Seen; say(text: string): Promise<string>; rest(): void }> {
  const { id } = await registry.create({ cwd: root, provider, model: MODELS[provider] })
  const say = async (text: string): Promise<string> => {
    await registry.send(id, text)
    return seen.get(id)!.sent.at(-1)!
  }
  const rest = (): void => seen.get(id)!.emit({ type: 'status', status: 'idle' })
  expect(await say('hello')).not.toContain('server_*')
  rest()
  return { id, now: seen.get(id)!, say, rest }
}
const last = (t: Seen): string[] => t.lists.at(-1)!

for (const provider of ['codex', 'muse', 'antigravity'] as const)
  for (const before of ['first', 'none'] as const)
    it(`${provider} has them at its next turn, on a fresh harness, when ${before === 'first' ? 'the first server is added' : 'one goes from Off to Ask'}`, async () => {
      offer = before
      const t = await open(provider)
      expect(t.now.lists).toEqual([[]])
      opens('all')
      const text = await t.say('use my new server')
      expect(t.now.lists).toEqual([[], ALL])
      // agy reads the line in its own prompt, which a fresh harness has anew
      expect(text.includes(serversCame(false))).toBe(provider !== 'antigravity')
      t.rest()
      // told once, and the harness stays; a second server, or a while with all of them Off, changes nothing
      opens('none')
      opens('all')
      expect(await t.say('and again')).not.toContain('server_*')
      expect(t.now.lists).toHaveLength(2)
    })

it('claude has them at once on the harness it has, and is told at its next turn', async () => {
  const t = await open('claude')
  expect(t.now.lists).toEqual([['server_setup']])
  opens('all')
  expect(new Set(last(t.now))).toEqual(new Set(ALL))
  expect(await t.say('use my new server')).toContain(serversCame(true))
  t.rest()
  expect(await t.say('and again')).not.toContain('server_*')
  expect(t.now.lists).toHaveLength(1)
})

it('a turn under way is not cut: a message that steers it says they come later, once, and the next turn has them', async () => {
  const t = await open('muse')
  await t.say('a long job')
  t.now.emit({ type: 'status', status: 'running' })
  opens('all')
  expect(await t.say('use my new server')).toContain(SERVERS_LATER)
  expect(await t.say('and hurry')).not.toContain('server_*')
  expect(t.now.lists).toEqual([[]])
  t.rest()
  expect(await t.say('now?')).toContain(serversCame(false))
  expect(last(t.now)).toEqual(ALL)
})

it('a command the thread left running is not ended for them: it is told, and has them once that is over', async () => {
  const t = await open('codex')
  const watching = (registry as unknown as { watching: Map<string, unknown[]> }).watching
  watching.set(t.id, [{ id: 'bg1' }])
  opens('all')
  expect(await t.say('use my new server')).toContain(SERVERS_LATER)
  expect(t.now.lists).toEqual([[]])
  t.rest()
  watching.delete(t.id)
  expect(await t.say('now?')).toContain(serversCame(false))
  expect(last(t.now)).toEqual(ALL)
})

it('a harness put to rest meanwhile starts with them, and the thread is told all the same', async () => {
  const t = await open('codex')
  opens('all')
  await (registry as unknown as { dropHandle(id: string): Promise<void> }).dropHandle(t.id)
  expect(await t.say('use my new server')).toContain(serversCame(false))
  expect(t.now.lists).toEqual([[], ALL])
})

/** The same over the host itself and a service on a real socket, as the box's root keeps one: `up` and `down` are its unit's. */
describe('a thread that starts while the service is away', () => {
  const OTHERS = ['codex', 'muse', 'antigravity'] as const
  let host: ServersHost
  let door: Door | null
  const dir = (): string => join(root, 'unit')
  const up = async (): Promise<void> => void (door = await openDoor(new FakeServers({ state: sampleServers() }), join(dir(), 's.sock')))
  const down = async (): Promise<void> => {
    await door?.close()
    door = null
  }
  const window: ServersCaller = { press: () => ({ via: 'window' }), connection: {}, holder: { local: '1' }, push: () => {}, alive: () => true }
  const asked = (): Promise<unknown> => host.call('servers.state', {}, window)
  /** A new thread and its first message: what its harness was listed, and how long that took. */
  const begin = async (provider: keyof typeof MODELS): Promise<{ id: string; now: Seen; ms: number }> => {
    const { id } = await registry.create({ cwd: root, provider, model: MODELS[provider] })
    const t0 = performance.now()
    await registry.send(id, 'hello')
    return { id, now: seen.get(id)!, ms: performance.now() - t0 }
  }
  /** Its next turn has them, though it began with none. */
  const hasThemNext = async (t: { id: string; now: Seen }): Promise<void> => {
    seen.get(t.id)!.emit({ type: 'status', status: 'idle' })
    await registry.send(t.id, 'use my server')
    expect(last(seen.get(t.id)!)).toEqual(ALL)
  }
  beforeEach(async () => {
    door = null
    await mkdir(dir())
    host = new ServersHost({
      env: 'env_here', build: '1.0.2', runtime: { place: { by: 'unit', socket: join(dir(), 's.sock'), dir: dir() }, carried: () => null }, home: () => null,
      far: { mayServe: () => false, online: () => false, name: (id) => id, call: () => Promise.reject(new Error('no')) },
      threads: { root: (id) => id, barred: () => false, wake: () => {}, raise: () => {}, mark: () => {} },
      streams: { offer: (a) => a, expect: () => Promise.reject(new Error('no')) as never, dial: () => Promise.reject(new Error('no')), drop: () => {}, end: () => {} }, judgeFile: () => {}, log: () => {}
    })
    setServerTools({ env: 'env_here', host })
  })
  afterEach(async () => {
    vi.useRealTimers()
    host.close()
    await down()
  })
  const later = (ms: number): void => void vi.setSystemTime(Date.now() + ms)
  const clock = (): void => void vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })

  it.each(OTHERS)('%s does not wait for one that was set up since and nobody asked yet, and has the tools by its next turn', async (provider) => {
    clock()
    host.start()
    later(60_000)
    await up()
    const t = await begin(provider)
    expect(t.now.lists).toEqual([[]])
    expect(t.ms).toBeLessThan(3_000)
    await asked()
    await hasThemNext(t)
  })

  it.each(OTHERS)('%s does not wait for one that went hours ago, and has the tools by its next turn once it is back', async (provider) => {
    await up()
    host.start()
    await asked()
    clock()
    await down()
    await expect.poll(() => host.service().state).toBe('away')
    later(2 * 3_600_000)
    const t = await begin(provider)
    expect(t.now.lists).toEqual([[]])
    expect(t.ms).toBeLessThan(3_000)
    await up()
    await asked()
    await hasThemNext(t)
  })

  it.each(OTHERS)('%s waits for one that went a second ago, and starts with the tools as it comes back', async (provider) => {
    await up()
    host.start()
    await asked()
    await down()
    await expect.poll(() => host.service().state).toBe('away')
    const [t] = await Promise.all([begin(provider), new Promise((r) => setTimeout(r, 700)).then(up)])
    expect(t.now.lists).toEqual([ALL])
    expect(t.ms).toBeGreaterThan(600)
  })

  it.each(OTHERS)('%s, resumed by the boot before Docket has looked for its service, starts with the tools', async (provider) => {
    await up()
    const [t] = await Promise.all([begin(provider), new Promise((r) => setTimeout(r, 300)).then(() => host.start())])
    expect(t.now.lists).toEqual([ALL])
  })

  it('waits five seconds after the loss at most, then has the tools by its next turn', async () => {
    await up()
    host.start()
    await asked()
    await down()
    await expect.poll(() => host.service().state).toBe('away')
    clock()
    later(4_000)
    const [t] = await Promise.all([begin('codex'), new Promise((r) => setTimeout(r, 300)).then(() => later(2_000))])
    expect(t.now.lists).toEqual([[]])
    await up()
    await asked()
    await hasThemNext(t)
  })

  it('ends five seconds after the ask at most, though Docket never comes to look for a service it knows', async () => {
    await up()
    clock()
    const t0 = Date.now()
    const ticks = setInterval(() => later(1_000), 100)
    const t = await begin('codex').finally(() => clearInterval(ticks))
    expect(t.now.lists).toEqual([[]])
    expect(Date.now() - t0).toBeGreaterThanOrEqual(5_000)
    host.start()
    await asked()
    await hasThemNext(t)
  })

  it('claude waits in none of these, and is listed them on its running harness as the service answers', async () => {
    host.start()
    await up()
    const t = await begin('claude')
    expect(t.ms).toBeLessThan(3_000)
    expect(last(t.now)).toEqual([])
    await asked()
    await expect.poll(() => new Set(last(t.now))).toEqual(new Set(ALL))
    expect(t.now.lists).toHaveLength(1)
  })
})
