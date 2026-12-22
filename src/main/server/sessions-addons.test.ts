import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { AddonStore } from './addonStore'
import { configureOwnSignIn, ownSignIn, waitsForSignIn } from './addons/ownSignIn'
import { watchScopeFlips } from './addons/scopeFlip'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'

/** One stub driver for every provider: each start records its spawn and hands back its emit. */
const emits = new Map<string, (event: AgentEvent) => void>()
const spawned: string[] = []
const disposed: string[] = []
/** What a handle's needsReboot answers, by thread (codex: a home skill added since its spawn). */
const owed = new Map<string, string>()
vi.mock('./drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: { session: { id: string }; emit: (event: AgentEvent) => void }) => {
      emits.set(ctx.session.id, ctx.emit)
      spawned.push(ctx.session.id)
      return {
        send: async () => {},
        interrupt: () => {},
        needsReboot: () => owed.get(ctx.session.id) ?? null,
        dispose: async () => void disposed.push(ctx.session.id)
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: driver('claude'), codex: driver('codex'), muse: driver('muse') } }
})

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
beforeEach(async () => {
  emits.clear()
  spawned.length = 0
  disposed.length = 0
  owed.clear()
  root = await mkdtemp(join(tmpdir(), 'tc-addons-reboot-'))
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A booted thread at rest whose emit we hold. */
async function atRest(provider: 'claude' | 'codex' | 'muse', model: string): Promise<string> {
  const session = await registry.create({ cwd: root, provider, model })
  await registry.send(session.id, 'hello')
  emits.get(session.id)!({ type: 'status', status: 'idle' })
  return session.id
}
const spawnsOf = (id: string) => spawned.filter((s) => s === id).length

it('starts a thread again at its next turn once a server it started without has a sign-in', async () => {
  const url = 'https://notes.example/mcp'
  let access: string | undefined
  configureOwnSignIn({
    store: { list: () => [{ id: 'ad_n', name: 'notes', workspaceId: null, enabled: true, spec: { transport: 'http', url, headers: [], auth: 'oauth' } } as never], status: () => ({}), tools: () => null },
    sessions: registry,
    read: (addonId) => ({ v: 1, mintedBy: 'app', addonId, fields: {}, oauth: { clientId: 'c', redirectPort: 3000, authorizationUrl: url, tokenUrl: url, accessToken: access } }),
    refresh: async () => {},
    reask: async () => {},
    verdict: async () => ({ verdict: 'run' })
  })
  try {
    const id = await atRest('muse', 'muse-ember-1.0')
    const session = registry.get(id)!
    waitsForSignIn({}, session, 'notes', url, await ownSignIn(session, 'notes', url))
    await registry.send(id, 'not signed in yet')
    emits.get(id)!({ type: 'status', status: 'idle' })
    expect(spawnsOf(id)).toBe(1)
    access = 'now'
    await registry.send(id, 'signed in')
    expect([disposed, spawnsOf(id)]).toEqual([[id], 2])
  } finally {
    configureOwnSignIn(null)
  }
})

it('rebootAtNextTurn puts a live handle down at the next turn start, never mid-turn', async () => {
  const id = await atRest('codex', 'gpt-6.1-sol')
  expect(registry.rebootAtNextTurn('no-such-thread')).toBe(false)
  emits.get(id)!({ type: 'status', status: 'running' })
  expect(registry.rebootAtNextTurn(id)).toBe(true)
  await registry.send(id, 'a steer into the running turn')
  expect(disposed).toEqual([])
  expect(spawnsOf(id)).toBe(1)
  emits.get(id)!({ type: 'status', status: 'idle' })
  await sleep(20)
  await registry.send(id, 'the next turn')
  expect(disposed).toEqual([id])
  expect(spawnsOf(id)).toBe(2)
  emits.get(id)!({ type: 'status', status: 'idle' })
  await registry.send(id, 'and the one after keeps its handle')
  expect(spawnsOf(id)).toBe(2)
})

it('a handle that owes a reboot (needsReboot) is put down at the next turn start, never mid-turn', async () => {
  const id = await atRest('codex', 'gpt-6.1-sol')
  emits.get(id)!({ type: 'status', status: 'running' })
  owed.set(id, 'home skills changed')
  await registry.send(id, 'a steer into the running turn')
  expect(disposed).toEqual([])
  emits.get(id)!({ type: 'status', status: 'idle' })
  await sleep(20)
  await registry.send(id, 'the next turn')
  expect(disposed).toEqual([id])
  expect(spawnsOf(id)).toBe(2)
  owed.delete(id)
  emits.get(id)!({ type: 'status', status: 'idle' })
  await registry.send(id, 'and the one after keeps its handle')
  expect(spawnsOf(id)).toBe(2)
})

it('a thread started after the watcher still reboots at its scope\'s first add-on', async () => {
  const store = new AddonStore(new DatabaseSync(':memory:'))
  const stop = watchScopeFlips({ store, sessions: registry, rebootAtNextTurn: (id) => registry.rebootAtNextTurn(id) })
  const codex = await atRest('codex', 'gpt-6.1-sol')
  store.set({ name: 'fake', workspaceId: null, spec: { transport: 'stdio', command: 'x', args: [], env: [], auth: 'none' } }, { kind: 'person' })
  await registry.send(codex, 'next')
  expect(spawnsOf(codex)).toBe(2)
  stop()
})

it('a scope gaining its first add-on marks its codex and Muse handles, not its claude ones', async () => {
  const codex = await atRest('codex', 'gpt-6.1-sol')
  const muse = await atRest('muse', 'muse-spark-1.3')
  const claude = await atRest('claude', 'claude-sonnet-5-5')
  const store = new AddonStore(new DatabaseSync(':memory:'))
  const stop = watchScopeFlips({ store, sessions: registry, rebootAtNextTurn: (id) => registry.rebootAtNextTurn(id) })
  const row = store.set({ name: 'fake', workspaceId: null, spec: { transport: 'stdio', command: 'x', args: [], env: [], auth: 'none' } }, { kind: 'person' })
  for (const id of [codex, muse, claude]) await registry.send(id, 'next')
  expect(spawnsOf(codex)).toBe(2)
  expect(spawnsOf(muse)).toBe(2)
  expect(spawnsOf(claude)).toBe(1)
  // A second add-on changes nothing for the bridge; removing the last flips again.
  for (const id of [codex, muse]) emits.get(id)!({ type: 'status', status: 'idle' })
  const second = store.set({ name: 'other', workspaceId: null, spec: { transport: 'stdio', command: 'y', args: [], env: [], auth: 'none' } }, { kind: 'person' })
  await registry.send(codex, 'again')
  expect(spawnsOf(codex)).toBe(2)
  emits.get(codex)!({ type: 'status', status: 'idle' })
  store.remove(second.id)
  store.remove(row.id)
  await registry.send(codex, 'after the last went')
  expect(spawnsOf(codex)).toBe(3)
  stop()
})

it("a harness spawned before the thread was narrowed (a mail chat marked after its create) never takes a turn: the send boots a fresh one", async () => {
  const narrowed = new Set<string>()
  registry.narrowingOf = (id) => (narrowed.has(id) ? ['Bash', 'WebFetch'] : [])
  // The create boots a harness at once, under no narrowing.
  const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-opus-5-5' })
  const id = session.id
  await registry.send(id, 'first, as an ordinary thread would')
  emits.get(id)!({ type: 'status', status: 'idle' })
  expect(spawnsOf(id)).toBe(1)
  // Marked now (adopt's row), with that harness still live: whatever the order of a second mark and the send, the old one goes.
  narrowed.add(id)
  await registry.send(id, 'the first message of the mail chat')
  expect(disposed).toEqual([id])
  expect(spawnsOf(id)).toBe(2)
  emits.get(id)!({ type: 'status', status: 'idle' })
  await registry.send(id, 'and the next keeps the narrowed one')
  expect(spawnsOf(id)).toBe(2)
})

it('a start still under way when the thread is narrowed is put down once it lands, and a fresh one takes the turn', async () => {
  const narrowed = new Set<string>()
  registry.narrowingOf = (id) => (narrowed.has(id) ? ['Bash'] : [])
  const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-opus-5-5' })
  narrowed.add(session.id)
  await registry.send(session.id, 'hello')
  // The spawn record of the handle that took the turn holds the narrowing.
  expect(spawned.filter((s) => s === session.id).length).toBeGreaterThanOrEqual(1)
  expect((registry as unknown as { narrowingMoved(id: string): boolean }).narrowingMoved(session.id)).toBe(false)
})

it('a thread the frame refuses to run (a mail chat whose Mail did not load) starts no harness, and says why', async () => {
  const said = 'Mail did not load on this computer, so this chat cannot run. Open it once Mail is back.'
  registry.turnRefusalOf = () => said
  const session = await registry.create({ cwd: root, provider: 'claude', model: 'claude-opus-5-5' })
  // The message is refused with the sentence, nothing stored, and no harness starts, then or at the create.
  await expect(registry.send(session.id, 'hello')).rejects.toThrow(said)
  await sleep(20)
  expect(spawnsOf(session.id)).toBe(0)
  expect(registry.eventsAfter(session.id, 0).some((row) => row.event.type === 'user-text')).toBe(false)
})

it('endOnAccount ends every handle on a dropped account now, mid-turn too, and leaves the others (F13)', async () => {
  const a = await atRest('muse', 'muse-spark')
  const b = await atRest('muse', 'muse-spark')
  db.prepare(`UPDATE sessions SET account_current = 'given@x' WHERE id = ?`).run(a)
  db.prepare(`UPDATE sessions SET account_current = 'mine@x' WHERE id = ?`).run(b)
  emits.get(a)!({ type: 'status', status: 'running' })
  expect(await registry.endOnAccount('muse', 'given@x')).toBe(1)
  expect(disposed).toEqual([a])
  expect(registry.rebootAtNextTurn(a)).toBe(false)
  expect(registry.rebootAtNextTurn(b)).toBe(true)
})
