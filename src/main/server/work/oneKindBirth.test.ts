import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import { WORK_SETTING_KEY } from '@shared/work'
import { cancelMirrors } from '../mirror'
import { NOT_A_PERSON } from '../ownerAccess'
import { localRefusal, type LocalAt } from '../localCaller'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { SessionRegistry } from '../sessions'
import { startWork, type Work } from './ctx'
import { oneKindInstructionsOf, oneKindOf } from './oneKind'
import type { ScopeFacts } from './scope'

/**
 * One kind of thread on a real registry and database (docs/agents/workspace-links.md): his flip through the Work
 * mount, and the kind a thread is born with, kept for good. Fake harnesses; made-up workspaces.
 */

vi.mock('../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (_ctx: DriverCtx): Promise<DriverHandle> => ({ confirmsSteers: true, send: async () => {}, interrupt: () => {}, alive: () => true, dispose: async () => {} })
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse'), cursor: fake('cursor') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let work: Work
const req = (method: string, params?: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
const call = async <T>(method: string, params: unknown, principal: Principal = LOCAL_PRINCIPAL): Promise<T> => {
  const answer = await work.handle(req(method, params), principal)
  if (!answer.handled) throw new Error(`not handled: ${method}`)
  return answer.result as T
}
const flip = (workspaceId: string, oneKind: boolean, principal?: Principal) => call('work.workspace.set', { workspaceId, patch: { oneKind } }, principal)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-one-kind-birth-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  registry = new SessionRegistry(store)
  work = startWork({ db, store, registry, environmentId: 'env_test', dataDir: root, log: () => {} }, [])
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
})
afterEach(async () => {
  work.close()
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const job = async (name: string): Promise<string> => {
  const path = join(root, 'Work', name)
  mkdirSync(path, { recursive: true })
  return (await registry.createWorkspace(path, name, { kind: 'work', sector: name })).id
}

describe('his flip, through the Work mount', () => {
  it('his window sets it and reads it back; it is off until he does', async () => {
    const id = await job('cosmic')
    expect((await call<{ oneKind?: boolean }>('work.workspace.get', { workspaceId: id })).oneKind).toBeUndefined()
    expect(await flip(id, true)).toMatchObject({ oneKind: true })
    expect(await flip(id, false)).toMatchObject({ oneKind: false })
  })

  it('a thread, a bare socket on this computer or another agent\'s key cannot set it, on or off', async () => {
    const id = await job('cosmic')
    const others: Principal[] = [
      { kind: 'local', thread: 'some-thread' },
      { kind: 'local', socket: true },
      { kind: 'remote', keyId: 'k', name: 'agent', audience: 'mcp', caps: ['read', 'operate', 'approve', 'admin'] } as Principal
    ]
    for (const principal of others)
      for (const on of [true, false]) await expect(flip(id, on, principal), JSON.stringify(principal)).rejects.toThrow(NOT_A_PERSON)
    expect((await call<{ oneKind?: boolean }>('work.workspace.get', { workspaceId: id })).oneKind).toBeUndefined()
  })

  it("A1's door refuses the whole method to a bare socket before the mount is asked", () => {
    const refused = localRefusal({ kind: 'local', socket: true }, { method: 'work.workspace.set', params: { workspaceId: 'w', patch: { oneKind: true } } }, { operator: false, copy: false, doorClosed: false, capsOf: () => undefined } as unknown as LocalAt)
    expect(refused).toMatch(/^forbidden: work\.workspace\.set is the owner's own press/)
  })
})

describe('his limit on who reads a job\'s threads, through the Work mount', () => {
  const keep = (workspaceId: string, on: boolean, principal?: Principal) => call('work.workspace.set', { workspaceId, patch: { keepThreads: on } }, principal)
  it('his window sets it and reads it back, for Purdue too; it is unset until he does', async () => {
    for (const name of ['cosmic', 'purdue']) {
      const id = await job(name)
      expect((await call<{ keepThreads?: boolean }>('work.workspace.get', { workspaceId: id })).keepThreads).toBeUndefined()
      expect(await keep(id, false)).toMatchObject({ keepThreads: false })
      expect(await keep(id, true)).toMatchObject({ keepThreads: true })
    }
  })

  it("a thread, a bare socket, a peer or another agent's key cannot set it, on or off, and no module's write carries it", async () => {
    const id = await job('purdue')
    const others: Principal[] = [
      { kind: 'local', thread: 'some-thread' },
      { kind: 'local', socket: true },
      { kind: 'remote', keyId: 'k', name: 'agent', audience: 'mcp', caps: ['read', 'operate', 'approve', 'admin'] } as Principal
    ]
    for (const principal of others)
      for (const on of [true, false]) await expect(keep(id, on, principal), JSON.stringify(principal)).rejects.toThrow(NOT_A_PERSON)
    await expect(work.handle(req('work.workspace.set', { workspaceId: id, patch: { keepThreads: false } }), LOCAL_PRINCIPAL, { peer: null })).rejects.toThrow(NOT_A_PERSON)
    work.settings.setWorkspace(id, { keepThreads: false, voice: true })
    expect(await call('work.workspace.get', { workspaceId: id })).not.toHaveProperty('keepThreads')
  })
})

describe('turning it off takes back what the kind adds', () => {
  it('a thread born the kind acts as the older kind once he flips it off, and as the kind again when he flips it on', async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    const born = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const live = (id: string): boolean => (registry as unknown as { scopeFacts(): ScopeFacts }).scopeFacts().oneKind!(id)
    expect(live(born.id)).toBe(true)
    await flip(cosmic, false)
    // its starts into a repo are the older marked thread (scope.ts reads `oneKind`), and its master's batch the older rule
    expect(live(born.id)).toBe(false)
    // its new subagent is born the older kind
    const child = await registry.create({ parentId: born.id, cwd: born.cwd })
    expect(store.isOneKind(child.id)).toBe(false)
    await flip(cosmic, true)
    expect(live(born.id)).toBe(true)
  })

  it('no module sets the flip through the store: only the handler past his press does', async () => {
    const cosmic = await job('cosmic')
    work.settings.setWorkspace(cosmic, { oneKind: true, voice: true })
    expect(work.settings.workspace(cosmic)).toMatchObject({ voice: true })
    expect(work.settings.workspace(cosmic).oneKind).toBeUndefined()
  })
})

describe("Purdue's rules", () => {
  it('his flip on is refused there, and a flip stored before is never read: its threads are born the older kind', async () => {
    const purdue = await job('purdue')
    await expect(flip(purdue, true)).rejects.toThrow(/keeps its own rules/)
    expect(await flip(purdue, false)).toMatchObject({ oneKind: false })
    store.setWorkspaceWorkSettings(purdue, JSON.stringify({ mayUseDesktop: [], voice: false, oneKind: true }))
    const s = await registry.create({ threadType: 'chat', workspaceId: purdue })
    expect(store.isOneKind(s.id)).toBe(false)
  })
})

describe('the kind a thread is born with', () => {
  it('a Work thread of a flipped job is the one kind; of a job he did not flip, the older kind', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    await flip(cosmic, true)
    const a = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const b = await registry.create({ threadType: 'chat', workspaceId: unify })
    expect([store.isOneKind(a.id), store.isOneKind(b.id)]).toEqual([true, false])
    expect(oneKindOf(a.id)).toBe(true)
  })

  it('keeps its stamp; a subagent is its parent\'s kind while the flip is on, the older kind while it is off', async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    const born = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    await flip(cosmic, false)
    const after = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const child = await registry.create({ parentId: born.id, cwd: born.cwd })
    expect([born, after, child].map((s) => store.isOneKind(s.id))).toEqual([true, false, false])
    await flip(cosmic, true)
    expect(store.isOneKind((await registry.create({ parentId: born.id, cwd: born.cwd })).id)).toBe(true)
    expect(store.isOneKind((await registry.create({ parentId: after.id, cwd: after.cwd })).id)).toBe(false)
  })

  it("a subagent reads its root's repo instructions, stored once, and only while the chain is of the kind", async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    const root = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const child = await registry.create({ parentId: root.id, cwd: root.cwd })
    const grandchild = await registry.create({ parentId: child.id, cwd: child.cwd })
    db.prepare('UPDATE session_one_kind SET instructions = ? WHERE session_id = ?').run('Run the tests.', root.id)
    expect([root, child, grandchild].map((s) => oneKindInstructionsOf(s.id))).toEqual(['Run the tests.', 'Run the tests.', 'Run the tests.'])
    expect(db.prepare('SELECT count(*) AS n FROM session_one_kind WHERE instructions IS NOT NULL').get()).toEqual({ n: 1 })
    await flip(cosmic, false)
    const older = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    expect(oneKindInstructionsOf(older.id)).toBeNull()
  })

  it('never a Work Chat, a reviewer or a thread outside the fence', async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    const chat = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })
    const repo = join(root, 'repo')
    mkdirSync(repo, { recursive: true })
    const code = await registry.create({ threadType: 'chat', workspaceId: (await registry.createWorkspace(repo)).id })
    const parent = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const reviewer = await registry.create({ parentId: parent.id, cwd: parent.cwd, agentType: 'reviewer' })
    expect([chat, code, reviewer].map((s) => store.isOneKind(s.id))).toEqual([false, false, false])
  })

  it('a home that answers late leaves the thread the older kind, and the start goes on', async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const row = registry.listWorkspaces().find((w) => w.id === cosmic)!
      ;(row as { home?: string }).home = 'far-home'
      registry.withJobSettings = () => new Promise(() => {})
      const asked = registry.oneKindAt!(row)
      await vi.advanceTimersByTimeAsync(3_000)
      expect(await asked).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a home that cannot say leaves the thread the older kind: the fence is the same, nothing is given', async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    registry.oneKindAt = async () => {
      throw new Error('the home is away')
    }
    const s = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    expect(store.isOneKind(s.id)).toBe(false)
    expect(registry.get(s.id)?.scope).toBe('work')
  })

  it('on the wire the thread is what a Work thread is today: no field names its kind', async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    const s = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    expect(JSON.stringify(registry.get(s.id))).not.toMatch(/oneKind|one_kind/)
  })
})
