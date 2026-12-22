/**
 * His lowest effort on the start paths that meet the real registry (shared/playbook/floor.ts): a start another
 * computer relays here, his own pick, an app_start_thread sent to another computer on a model with no default of its
 * own, and a spawn_agent there on a model only that computer's catalog lists. A plan's build and a restart elsewhere
 * are tested in planFlow.test.ts and startAgain.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { floorHeld } from '../apptools'
import { orchSpawnAgent, resolveSpawnSpecs, setCrossHostAgents, setOrchestrationRegistry, setPeerCatalogs, type CatalogView } from '../orchestration'
import { DEFAULT_RULES } from '@shared/rulesValues'
import type { CrossHostAgents } from '../crossHostAgents'
import type { ModelInfo } from '@shared/catalog'
import type { HostCatalog } from '../peerCatalogs'
import type { SessionMeta } from '@shared/events'

let db: ReturnType<typeof openDb>
let registry: SessionRegistry

beforeEach(() => {
  db = openDb(':memory:')
  const store = new Store(db)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: '/tmp/repo', git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: null, cwd: '/tmp/repo', archived: false, createdAt: 1 })
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
})

afterEach(async () => {
  setCrossHostAgents(null)
  setPeerCatalogs(null)
  await registry.close()
  db.close()
})

const start = { projectId: 'p1', provider: 'claude' as const, model: 'claude-opus-5-5', threadType: 'implementation' as const }

describe('a start on this host', () => {
  it('relayed from another computer is raised on receipt, and the thread and its starter hear why', async () => {
    const made = await registry.create({ ...start, reasoning: 'low' }, { writer: { kind: 'thread', sessionId: 'far-master', environmentId: 'env_mac' } })
    expect(made.reasoning).toBe('high')
    expect(registry.floorNoteOf(made.id)).toBe("raised from low to high: his playbook's lowest effort is high")
    expect(registry.floorNoteOf(made.id)).toBe('')
  })

  it('stands as he picked it, from his window or a device of his', async () => {
    const mine = await registry.createSession({ ...start, reasoning: 'low' }, { kind: 'owner' })
    expect(mine.reasoning).toBe('low')
    const device = await registry.create({ ...start, reasoning: 'medium' }, { writer: { kind: 'key', keyId: 'k', owner: true } })
    expect(device.reasoning).toBe('medium')
  })

  it("leaves his own settings as he set them: his Review effort's reviewer and a routine's thread", async () => {
    expect((await registry.create({ ...start, reasoning: 'low', agentType: 'reviewer' }, { hisPick: true })).reasoning).toBe('low')
    expect((await registry.create({ ...start, reasoning: 'medium' }, { routineRunId: 'run-1' })).reasoning).toBe('medium')
  })

  it('holds nothing once he turns it off', async () => {
    registry.setPlaybook(null, { lines: [], floor: 'off' })
    expect((await registry.create({ ...start, reasoning: 'low' })).reasoning).toBe('low')
    registry.setPlaybook(null, { lines: [], floor: 'xhigh' })
    expect((await registry.create({ ...start, reasoning: 'high' })).reasoning).toBe('xhigh')
  })
})

describe('a start sent to another computer', () => {
  const noDefault: ModelInfo = { id: 'far-model', label: 'Far', reasoning: ['low', 'medium', 'high', 'xhigh'] } as ModelInfo
  const farCatalog = { muse: { id: 'muse', label: 'Muse Code', models: [noDefault], defaultModel: 'far-model' } } as unknown as HostCatalog
  const view: CatalogView = { providers: farCatalog, info: (p, id) => farCatalog[p]?.models.find((m) => m.id === id) }

  it('app_start_thread with no effort, on a model with no default, is raised from the default the start would take', () => {
    const held = floorHeld(registry, { threadType: 'implementation', provider: 'muse', model: 'far-model', firstMessage: 'x', environmentId: 'env_mac' } as never, view)
    expect(held.args.reasoning).toBe('high')
    expect(held.note).toBe("raised from medium to high: his playbook's lowest effort is high")
  })

  it('spawn_agent there says why in its answer and tells the child in its task', async () => {
    registry.setOrchestrationRules(null, { ...DEFAULT_RULES, models: { 'muse:far-model': { approved: true } } })
    setPeerCatalogs({ get: () => farCatalog, probedRows: () => [] })
    let sentTasks: string[] = []
    setCrossHostAgents({
      resolveHost: () => 'env_mac',
      children: () => [],
      spawnedTotal: () => 0,
      spawn: async (_p: SessionMeta, host: string, resolved: { task: string }[]) => ((sentTasks = resolved.map((r) => r.task)), resolved.map((_, i) => ({ agentId: `${host}:c${i}`, title: 't', host }))),
      isRemote: () => false
    } as unknown as CrossHostAgents)
    const parent = await registry.create({ ...start, reasoning: 'high' })
    const answer = JSON.parse(await orchSpawnAgent(parent, { task: 'do it', provider: 'muse', model: 'far-model', reasoning: 'low', environmentId: 'env_mac' } as never))
    expect(answer.floor).toBe("effort raised from low to high: his playbook's lowest effort is high")
    expect(sentTasks[0]).toContain("Your effort was raised from low to high: his playbook's lowest effort is high.")
  })

  it('spawn_agent there reads that computer\'s ladder, which this host\'s catalog does not have', () => {
    registry.setOrchestrationRules(null, { ...DEFAULT_RULES, models: { 'muse:far-model': { approved: true } } })
    setPeerCatalogs({ get: () => farCatalog, probedRows: () => [] })
    setCrossHostAgents({ resolveHost: () => 'env_mac' } as unknown as CrossHostAgents)
    const parent = { id: 'parent', parentId: null, projectId: 'p1', provider: 'claude', threadType: 'implementation', permission: 'auto', cwd: '/tmp/repo' } as unknown as SessionMeta
    const out = resolveSpawnSpecs(parent, { task: 'do it', provider: 'muse', model: 'far-model', reasoning: 'low', environmentId: 'env_mac' } as never)
    if (typeof out === 'string') throw new Error(out)
    expect(out.resolved[0].reasoning).toBe('high')
    expect(out.resolved[0].floor).toBe("raised from low to high: his playbook's lowest effort is high")
  })
})
