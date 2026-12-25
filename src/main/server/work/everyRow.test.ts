import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { DEFAULT_PLAN_SETTINGS } from '@shared/plans'
import { WORK_SETTING_KEY } from '@shared/work'
import { Batches, setBatches } from '../batch'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { setOrchestrationRegistry } from '../orchestration'
import { plannerOf, resetPlanFlowForTests, setPlanSettings, type PlanFlowRegistry } from '../planFlow'
import { claimLanding, tombstone, type MoveHost } from '../sessionMove'
import { SessionRegistry } from '../sessions'

/**
 * A build from a plan, a pause, a pin and a playbook save read the registry's index (sessions.ts `everyRow`,
 * `byMaster`), never the sessions table; and the rows are the table's own, so each answer is the one it was.
 */

const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
vi.mock('../drivers/title', () => ({ generateTitle: async () => null }))
vi.mock('../drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        emits.set(id, (e) => ctx.emit(e))
        return {
          confirmsSteers: true,
          whisper: async () => true,
          send: async (text: string) => {
            sends.set(id, [...(sends.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: () => {},
          alive: () => true,
          dispose: async () => {}
        }
      }
    }
  }
}))

type Inner = { planFlow(): PlanFlowRegistry; everyRow(): SessionMeta[]; pauseTree(id: string, forBatch?: boolean): Promise<void>; workspaceIdOf(s: SessionMeta): string | null }
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let inner: Inner
let batches: Batches
let job: string
let project: string

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-every-row-'))
  vi.stubEnv('HOME', root)
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  registry = new SessionRegistry(store)
  inner = registry as unknown as Inner
  setOrchestrationRegistry(registry)
  batches = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master' })
  batches.attach()
  setBatches(batches)
  const folder = (name: string): string => {
    mkdirSync(join(root, name), { recursive: true })
    return join(root, name)
  }
  job = (await registry.createWorkspace(folder('Work/purdue'), 'Purdue', { kind: 'work', sector: 'purdue' })).id
  project = (await registry.createProject((await registry.createWorkspace(folder('site'), 'Site')).id, 'main', 'local')).id
  // The archive runs on after the start answers; the one test that wants it waits for it.
  archiveAfterStart(false)
  emits.clear()
  sends.clear()
})
afterEach(async () => {
  vi.restoreAllMocks()
  resetPlanFlowForTests()
  cancelMirrors()
  setBatches(null)
  batches.dispose()
  await registry.close()
  db.close()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

const archiveAfterStart = (on: boolean): void => setPlanSettings(inner.planFlow(), null, { ...DEFAULT_PLAN_SETTINGS, archiveAfterStart: on })
const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** A row as a store holds one, written straight in. */
const put = (id: string, over: Partial<SessionMeta> = {}): SessionMeta => {
  store.insertSession({
    id, parentId: null, projectId: project, workspaceId: null, threadType: 'implementation', planPath: null, provider: 'claude', model: 'claude-opus-5-6', reasoning: 'high',
    agentType: 'implementer', title: id, cwd: root, status: 'idle', pinned: false, archived: false, fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null,
    frozenActiveElapsed: null, threadRules: null, permission: 'edits', nativeId: null, createdAt: 1, updatedAt: 1, ...over
  } as SessionMeta)
  return store.getSession(id)!
}
const planned = async (over: Parameters<SessionRegistry['create']>[0]): Promise<SessionMeta> => {
  const planner = await registry.create({ threadType: 'planning', ...over })
  mkdirSync(dirname(planner.planPath!), { recursive: true })
  writeFileSync(planner.planPath!, '# Fix the shop\n\n- [ ] do it\n')
  return planner
}
const PLAN = '/made/up/plan.md'
const planner = (id: string, over: Partial<SessionMeta> = {}): SessionMeta => put(id, { threadType: 'planning', planPath: PLAN, ...over })
/** The planner of a code build of PLAN, as every place in the registry asks for it. */
const found = (over: Partial<SessionMeta> = {}): string | null =>
  plannerOf(inner.planFlow().listSessions(), { id: 'build', planPath: PLAN, projectId: project, workspaceId: null, ...over } as SessionMeta, (s) => inner.workspaceIdOf(s))?.id ?? null
const move = (): MoveHost => ({ db, dataDir: root, forget: (ids: readonly string[]) => store.forgetSessions(ids) }) as unknown as MoveHost

describe('no read of every thread', () => {
  it('a build from a plan, through its first message', async () => {
    const plan = await planned({ projectId: project })
    archiveAfterStart(true)
    store.setSessionNotes(plan.id, '# Notes\n\n## Goal\nKeep the shop open.\n', 1)
    const lists = vi.spyOn(store, 'listSessions')
    const build = await registry.implementPlan(plan.id)
    await vi.waitFor(() => expect(sends.get(build.id)?.[0]).toContain('Keep the shop open.'))
    expect(store.getSession(build.id)?.planThreadId).toBe(plan.id)
    await vi.waitFor(() => expect(store.getSession(plan.id)).toMatchObject({ implementationId: build.id, archived: true }))
    expect(lists).not.toHaveBeenCalled()
  })

  it('a Work build', async () => {
    const plan = await planned({ workspaceId: job })
    const lists = vi.spyOn(store, 'listSessions')
    const build = await registry.implementPlan(plan.id)
    await vi.waitFor(() => expect(sends.get(build.id)).toHaveLength(1))
    expect(store.getSession(build.id)).toMatchObject({ scope: 'work', workspaceId: job, planThreadId: plan.id })
    expect(lists).not.toHaveBeenCalled()
  })

  it('a build whose master is on another host: its planner is named to that host', async () => {
    const plan = await planned({ projectId: project })
    const joined: string[][] = []
    registry.joinFarMaster = (_thread, starters) => void joined.push(starters)
    const lists = vi.spyOn(store, 'listSessions')
    await registry.create({ threadType: 'implementation', projectId: project, planPath: plan.planPath!, masterId: 'far-master' })
    expect(joined).toEqual([[plan.id]])
    expect(lists).not.toHaveBeenCalled()
  })

  it('a pause and a resume of a master', async () => {
    const m = await registry.create({ threadType: 'chat', master: true, projectId: project })
    const child = await registry.startWith({ threadType: 'research', projectId: project, masterId: m.id }, 'go')
    await vi.waitFor(() => expect(store.getSession(child.id)?.status).toBe('running'))
    const lists = vi.spyOn(store, 'listSessions')
    await registry.pauseRun(m.id)
    expect(store.getSession(child.id)?.status).toBe('paused')
    await registry.resumePausedRun(m.id)
    await vi.waitFor(() => expect(store.getSession(child.id)?.status).not.toBe('paused'))
    expect(lists).not.toHaveBeenCalled()
  })

  it('a playbook save reaches the open masters alone', async () => {
    put('m', { isMaster: true })
    put('shelved', { isMaster: true, archived: true })
    put('plain')
    const told = vi.spyOn((registry as unknown as { masterRules: { pageChanged(apply: () => void, masters: readonly string[]): void } }).masterRules, 'pageChanged')
    const lists = vi.spyOn(store, 'listSessions')
    registry.setPlaybook(null, { lines: [], floor: 'off' })
    expect(told.mock.calls.map((c) => c[1])).toEqual([['m']])
    expect(lists).not.toHaveBeenCalled()
  })
})

describe('a pin', () => {
  it('a Work chat takes the threads it started, archived and other starters\' left out', async () => {
    const chat = await registry.create({ threadType: 'chat', workspaceId: job })
    const start = async (startedBy?: string): Promise<string> => {
      const t = await registry.startWith({ threadType: 'research', workspaceId: job, ...(startedBy ? { startedBy } : {}) }, 'look into it')
      await vi.waitFor(() => expect(store.getSession(t.id)?.status).toBe('running'))
      emits.get(t.id)!({ type: 'turn-complete' } as AgentEvent)
      emits.get(t.id)!({ type: 'status', status: 'idle' })
      await settle()
      return t.id
    }
    const mine = [await start(chat.id), await start(chat.id)]
    const shelved = await start(chat.id)
    await registry.setArchived(shelved, true)
    const other = await start()
    const lists = vi.spyOn(store, 'listSessions')
    registry.setMaster(chat.id, true)
    await settle()
    expect(mine.map((id) => store.getSession(id)?.masterId)).toEqual([chat.id, chat.id])
    expect([shelved, other].map((id) => store.getSession(id)?.masterId ?? null)).toEqual([null, null])
    expect(lists).not.toHaveBeenCalled()
  })

  it('a code chat takes none and walks no row', async () => {
    const chat = await registry.create({ threadType: 'chat', projectId: project })
    put('old', { startedBy: chat.id, status: 'done' })
    const lists = vi.spyOn(store, 'listSessions')
    const walked = vi.spyOn(inner, 'everyRow')
    registry.setMaster(chat.id, true)
    await settle()
    expect(store.getSession('old')?.masterId ?? null).toBeNull()
    expect(lists).not.toHaveBeenCalled()
    expect(walked).not.toHaveBeenCalled()
  })
})

describe('which planner', () => {
  it('an archived one is found; one in use wins over it, however old', () => {
    planner('shelved', { archived: true, updatedAt: 9 })
    expect(found()).toBe('shelved')
    planner('open', { updatedAt: 2 })
    expect(found()).toBe('open')
  })

  it('of two touched at the same time, the newest, whichever row came first', () => {
    planner('b-new', { createdAt: 5 })
    planner('a-old', { createdAt: 3 })
    expect(found()).toBe('b-new')
    planner('c-newest', { createdAt: 7 })
    expect(found()).toBe('c-newest')
  })

  it('one written in this tick is found; one that moved away is not; one that just landed is', () => {
    expect(found()).toBeNull()
    planner('p')
    expect(found()).toBe('p')
    tombstone(move(), ['p'], 'env_far')
    expect(found()).toBeNull()
    planner('q')
    db.prepare(`UPDATE sessions SET moving_from = 'env_far', move_id = 'mv' WHERE id = 'q'`).run()
    store.forgetSessions(['q'])
    expect(found()).toBeNull()
    expect(claimLanding(move(), { moveId: 'mv' })).toEqual(['q'])
    expect(found()).toBe('q')
  })

  it('the rows are the table\'s own: subagents, archived, retitled, deleted and moved ones alike', () => {
    const same = (): void => {
      const by = (a: SessionMeta, b: SessionMeta): number => (a.id < b.id ? -1 : 1)
      expect(inner.everyRow().sort(by)).toEqual(store.listSessions().sort(by))
    }
    planner('p')
    put('m', { isMaster: true })
    put('kid', { masterId: 'm', archived: true })
    put('sub', { parentId: 'kid' })
    put('sister')
    store.setSisterOf('sister', 'm')
    same()
    store.updateSession('p', { title: 'Renamed', archived: true })
    store.setSessionContext('kid', { tokens: 5, window: null })
    store.requireProjectPress('kid')
    same()
    store.deleteSessionTree('kid')
    tombstone(move(), ['p'], 'env_far')
    same()
  })
})

describe('the fence', () => {
  it('a Work build is refused a plan of code, of another job, and one that has moved away', async () => {
    mkdirSync(join(root, 'Work/cosmic'), { recursive: true })
    const other = (await registry.createWorkspace(join(root, 'Work/cosmic'), 'Cosmic', { kind: 'work', sector: 'cosmic' })).id
    const build = (planPath: string) => registry.create({ scope: 'work', threadType: 'implementation', workspaceId: job, planPath })
    for (const plan of [await planned({ projectId: project }), await planned({ workspaceId: other })]) {
      await expect(build(plan.planPath!)).rejects.toThrow(/works only from a plan of its own workspace/)
      expect(store.getSession(plan.id)?.implementationId ?? null).toBeNull()
    }
    const mine = await planned({ workspaceId: job })
    expect(store.getSession((await build(mine.planPath!)).id)?.planThreadId).toBe(mine.id)
    tombstone(move(), [mine.id], 'env_far')
    await expect(build(mine.planPath!)).rejects.toThrow(/works only from a plan of its own workspace/)
  })

  it('a code build never binds to a Work planner of the same file', () => {
    planner('work', { scope: 'work', projectId: null, workspaceId: job })
    expect(found()).toBeNull()
    expect(found({ scope: 'work', projectId: null, workspaceId: job })).toBe('work')
  })

  it('a planner that needs his press hands that on to the build', async () => {
    const free = await planned({ projectId: project })
    const held = await planned({ projectId: project })
    store.requireProjectPress(held.id)
    const build = async (plan: SessionMeta) => store.getSession((await registry.create({ threadType: 'implementation', projectId: project, planPath: plan.planPath! })).id)!
    expect((await build(free)).projectPress ?? false).toBe(false)
    expect((await build(held)).projectPress).toBe(true)
  })
})

describe('a pause of a master', () => {
  it('holds its queued and picked threads first, oldest first, and no archived one', async () => {
    put('m', { isMaster: true })
    const at = (id: string, createdAt: number, over: Partial<SessionMeta> = {}): SessionMeta => put(id, { masterId: 'm', createdAt, ...over })
    at('third', 30, { status: 'queued' })
    at('first', 10, { status: 'queued' })
    at('picked', 20, { status: 'starting' })
    store.putOwedStart('picked', { kind: 'brief', input: {}, state: 'picked' })
    at('shelved', 5, { status: 'queued', archived: true })
    at('resting', 1)
    put('sub', { parentId: 'first', masterId: 'm', status: 'queued', createdAt: 2 })
    put('stranger', { masterId: 'other', status: 'queued', createdAt: 3 })
    const paused = vi.spyOn(inner, 'pauseTree')
    await registry.pauseRun('m')
    const order = paused.mock.calls.map((c) => c[0])
    expect(order.slice(0, 4)).toEqual(['first', 'picked', 'third', 'm'])
    // The cascade then goes over the whole batch, the resting one too.
    expect(order.slice(4)).toEqual(['resting', 'first', 'picked', 'third'])
    expect(['first', 'picked', 'third', 'm'].map((id) => store.getSession(id)?.status)).toEqual(['paused', 'paused', 'paused', 'paused'])
    expect(store.getSession('shelved')?.status).toBe('queued')
  })
})
