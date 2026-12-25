import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import type { ServerOffer } from '@shared/servers/peer'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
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
