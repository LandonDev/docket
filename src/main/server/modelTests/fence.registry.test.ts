import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { appToolsMcp, bridgeCallRefusal, offersComputerTools, setAppToolsRegistry } from '../apptools'
import { loadClaudeSdk } from '../claudeSdk'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { landsNothing } from '../landsNothing'
import { cancelMirrors } from '../mirror'
import { orchSpawnAgent, setOrchestrationRegistry } from '../orchestration'
import { SessionRegistry } from '../sessions'
import { isTrial, loadTrialMarks, resetTrialMarks, TRIAL_APP_TOOLS, TRIAL_NO_ANSWER } from './fence'
import { TestStore } from './store'

beforeAll(() => loadClaudeSdk())

const emits = new Map<string, (e: AgentEvent) => void>()
vi.mock('../drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      emits.set(ctx.session.id, ctx.emit)
      return {
        confirmsSteers: true,
        whisper: async () => true,
        send: async () => ctx.emit({ type: 'status', status: 'running' }),
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {},
        answerQuestion: () => true
      } as DriverHandle
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let tests: TestStore
let registry: SessionRegistry
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-trial-fence-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  tests = new TestStore(db)
  loadTrialMarks(tests.trialMarks(), (id, attempt) => tests.setTrialMark(id, attempt))
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  setAppToolsRegistry(registry)
  emits.clear()
})
afterEach(async () => {
  cancelMirrors()
  await registry.close()
  db.close()
  resetTrialMarks()
  await rm(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function attempt(provider: 'claude' | 'codex' = 'claude'): Promise<SessionMeta> {
  const scratch = join(root, 'scratch')
  await mkdir(scratch, { recursive: true })
  return registry.startWith({ workspaceId: null, provider, model: provider === 'claude' ? 'claude-opus-5-5' : 'gpt-6.3-astra', threadType: 'implementation', permission: 'auto', title: 'Model test · x' }, 'do the work', { trial: { attemptId: 'att1', cwd: scratch } })
}

async function toolNames(session: SessionMeta): Promise<string[]> {
  const server = appToolsMcp(session).instance
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'trial', version: '0' })
  await Promise.all([server.connect(a), client.connect(b)])
  const names = (await client.listTools()).tools.map((tool) => tool.name)
  await client.close()
  return names
}

describe('the trial mark', () => {
  it('is set by the host at create, kept on disk, and runs the attempt in its scratch folder', async () => {
    const t = await attempt()
    expect(isTrial(t.id)).toBe(true)
    expect(t.cwd).toBe(join(root, 'scratch'))
    expect(t.projectId ?? null).toBeNull()
    expect(t.workspaceId).toBeNull()
    expect(tests.trialMarks()).toEqual([{ sessionId: t.id, attemptId: 'att1' }])
  })

  it('cannot be set by a client: a create naming a trial or a folder makes an ordinary thread', async () => {
    const t = await registry.createSession({ workspaceId: null, provider: 'claude', threadType: 'chat', title: 'his', trial: { attemptId: 'x', cwd: '/tmp/x' }, internal: { trial: 'x' } } as never)
    expect(isTrial(t.id)).toBe(false)
    expect(t.cwd).not.toBe('/tmp/x')
  })

  it('is refused on a harness its fence is not proven on', async () => {
    await expect(registry.startWith({ workspaceId: null, provider: 'muse', model: 'muse-wonder-1.0', threadType: 'chat', title: 't' }, 'x', { trial: { attemptId: 'a', cwd: root } })).rejects.toThrow(/fence is not proven/)
  })

  it('follows a helper: a subagent the attempt starts is marked too, and runs on the attempt\'s own model in its folder', async () => {
    const t = await attempt()
    await settle()
    const answer = await orchSpawnAgent(t, { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'low', agentType: 'implementer', task: 'help', environmentId: 'mac', useWorktree: true })
    const child = registry.childRows(t.id)[0]!
    expect(answer).not.toMatch(/refused/)
    expect(isTrial(child.id)).toBe(true)
    expect(child.provider).toBe('claude')
    expect(child.model).toBe('claude-opus-5-5')
    expect(child.cwd).toBe(t.cwd)
  })
})

describe('an attempt cannot be mistaken for real work', () => {
  it('is on no list, pushes to no ordinary listener, and is heard by one that asked for attempts', async () => {
    const plain: string[] = []
    const seer: string[] = []
    const events: string[] = []
    registry.onMeta((m) => plain.push(m.id))
    registry.onMeta((m) => seer.push(m.id), { trials: true })
    registry.onEvent((row) => events.push(row.sessionId))
    const real = await registry.create({ workspaceId: null, provider: 'claude', threadType: 'chat', title: 'real' })
    const t = await attempt()
    await settle()
    emits.get(t.id)!({ type: 'status', status: 'idle' })
    await settle()
    expect(registry.list({ archived: undefined }).map((s) => s.id)).toEqual([real.id])
    expect(registry.listRaw({ archived: undefined }).map((s) => s.id)).toEqual([real.id])
    expect(registry.listRaw({ archived: undefined, trials: true }).map((s) => s.id)).toContain(t.id)
    expect(plain).not.toContain(t.id)
    expect(events).not.toContain(t.id)
    expect(seer).toContain(t.id)
    expect(seer).toContain(real.id)
    // Real work waiting for a slot is counted without it.
    expect(registry.realQueued()).toBe(0)
  })

  it('a question is answered at once and never waits on him', async () => {
    const t = await attempt()
    await settle()
    const answered = vi.spyOn(registry, 'answer')
    emits.get(t.id)!({ type: 'question-request', requestId: 'q1', questions: [{ question: 'Which?', header: 'Pick', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiSelect: false }] } as AgentEvent)
    await settle()
    expect(answered).toHaveBeenCalledWith(t.id, 'q1', [[TRIAL_NO_ANSWER]])
  })

  it('its decisions stay in its own transcript and out of his Away review', async () => {
    const counted: string[] = []
    ;(registry as unknown as { away: { count(id: string): void } }).away = { count: (id) => counted.push(id) } as never
    const t = await attempt()
    const real = await registry.create({ workspaceId: null, provider: 'claude', threadType: 'chat', title: 'real' })
    registry.awayNotice(t.id, 'decision', 'picked the shorter path')
    registry.awayNotice(real.id, 'decision', 'picked the longer path')
    expect(counted).toEqual([real.id])
  })

  it('cannot move to another computer', async () => {
    const t = await attempt()
    emits.get(t.id)!({ type: 'status', status: 'idle' })
    await settle()
    expect(registry.moveBlocker(t.id)).toMatch(/model-test attempt/)
  })
})

describe('an attempt lands nothing, starts nothing, sends nothing', () => {
  it('lands nothing, nor does its helper', async () => {
    const t = await attempt()
    const deps = { get: (id: string) => registry.get(id), getSetting: () => null }
    expect(landsNothing(t, deps)).toBe(true)
    const real = await registry.create({ workspaceId: null, provider: 'claude', threadType: 'implementation', title: 'real' })
    expect(landsNothing(real, deps)).toBe(false)
  })

  it('is listed its few app tools on Claude, and a real thread all of its own', async () => {
    const t = await attempt()
    const names = await toolNames(registry.get(t.id)!)
    expect(names.sort()).toEqual([...TRIAL_APP_TOOLS].filter((n) => n !== 'cite_source').sort())
    const real = await registry.create({ workspaceId: null, provider: 'claude', threadType: 'implementation', title: 'real' })
    const theirs = await toolNames(registry.get(real.id)!)
    expect(theirs).toEqual(expect.arrayContaining(['app_start_thread', 'app_read_thread', 'merge_branch', 'html_render']))
  })

  it('is refused every bridge call but its few, with its own token', async () => {
    const t = await attempt('codex')
    const info = { tokens: { check: () => true } } as never
    for (const method of ['app.startThread', 'app.mergeBranch', 'app.readThread', 'app.listThreads', 'app.htmlRender', 'app.addonAdd', 'app.skillWrite', 'app.computer', 'app.planComplete', 'mac.run', 'app.askUser'])
      expect(bridgeCallRefusal(method, { sessionId: t.id, appToken: 'x' }, info, () => []), method).toMatch(/forbidden/)
    for (const method of ['app.updateNotes', 'app.postStatus', 'app.addonCall', 'app.spawnAgent', 'app.waitForAgent'])
      expect(bridgeCallRefusal(method, { sessionId: t.id, appToken: 'x' }, info, () => []), method).toBeNull()
    const real = await registry.create({ workspaceId: null, provider: 'codex', threadType: 'chat', title: 'real' })
    expect(bridgeCallRefusal('app.startThread', { sessionId: real.id, appToken: 'x' }, info, () => [])).toBeNull()
  })

  it('drives no computer', async () => {
    const t = await attempt()
    const host = { available: () => true } as never
    expect(offersComputerTools(registry.get(t.id)!, host, () => true)).toBe(false)
    const real = await registry.create({ workspaceId: null, provider: 'claude', threadType: 'chat', title: 'real' })
    expect(offersComputerTools(registry.get(real.id)!, host, () => true)).toBe(true)
  })
})
