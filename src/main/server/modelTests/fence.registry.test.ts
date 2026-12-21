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
import { implementPlan, settlePlan } from '../planFlow'
import { SessionRegistry } from '../sessions'
import { CrossHostAgents } from '../crossHostAgents'
import { configureTrials, isFenced, isTrial, loadTrialMarks, resetTrialMarks, TRIAL_APP_TOOLS, TRIAL_NO_ANSWER, TRIAL_NO_APPROVAL, TRIAL_PLAN_BUILDS_NOTHING, TRIAL_STAYS_HERE, trialThreadsOf } from './fence'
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
  return registry.startWith({ workspaceId: null, provider, model: provider === 'claude' ? 'claude-opus-5-5' : 'gpt-6.3-astra', threadType: 'implementation', title: 'Model test · x' }, 'do the work', { trial: { attemptId: 'att1', cwd: scratch } })
}

/** An attempt of a test with the fence off (his default): the runner's start says so. */
async function openAttempt(provider: 'claude' | 'codex' | 'muse' = 'claude'): Promise<SessionMeta> {
  const scratch = join(root, 'scratch-open')
  await mkdir(scratch, { recursive: true })
  const model = provider === 'claude' ? 'claude-opus-5-5' : provider === 'codex' ? 'gpt-6.3-astra' : 'muse-wonder-1.0'
  return registry.startWith({ workspaceId: null, provider, model, threadType: 'implementation', title: 'Model test · x' }, 'do the work', { trial: { attemptId: 'att2', cwd: scratch, fenced: false } })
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
    // Fenced unless the runner says not: a start that does not say is walled.
    expect(isFenced(t.id)).toBe(true)
    expect(tests.trialMarks()).toEqual([{ sessionId: t.id, attemptId: 'att1', fenced: true }])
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

describe('an attempt with the fence off is a thread like any he starts, and still an attempt', () => {
  afterEach(() => configureTrials({ wall: null }))

  it('is marked an attempt and not fenced, on disk too, on any harness he can start a thread on', async () => {
    const t = await openAttempt('muse')
    expect(isTrial(t.id)).toBe(true)
    expect(isFenced(t.id)).toBe(false)
    expect(t.cwd).toBe(join(root, 'scratch-open'))
    expect(tests.trialMarks()).toEqual([{ sessionId: t.id, attemptId: 'att2', fenced: false }])
    // Read again as a boot reads it: still open, and a mark from before the column still fenced.
    db.exec("INSERT INTO trial_sessions (session_id, attempt_id) VALUES ('old', 'att0')")
    loadTrialMarks(tests.trialMarks(), (id, mark) => tests.setTrialMark(id, mark))
    expect(isFenced(t.id)).toBe(false)
    expect(isFenced('old')).toBe(true)
  })

  it('keeps every app tool, every bridge call and the computer a real thread has', async () => {
    const t = await openAttempt()
    const names = await toolNames(registry.get(t.id)!)
    expect(names).toEqual(expect.arrayContaining(['app_start_thread', 'app_read_thread', 'html_render']))
    const info = { tokens: { check: () => true } } as never
    for (const method of ['app.startThread', 'app.readThread', 'app.htmlRender', 'app.computer', 'mac.run']) expect(bridgeCallRefusal(method, { sessionId: t.id, appToken: 'x' }, info, () => []), method).toBeNull()
    expect(offersComputerTools(registry.get(t.id)!, { available: () => true } as never, () => true)).toBe(true)
  })

  it('is still on no list, lands nothing, cannot move, and has its question answered at once', async () => {
    const plain: string[] = []
    registry.onMeta((m) => plain.push(m.id))
    const t = await openAttempt()
    await settle()
    expect(registry.list({ archived: undefined }).map((s) => s.id)).toEqual([])
    expect(plain).not.toContain(t.id)
    expect(landsNothing(t, { get: (id: string) => registry.get(id), getSetting: () => null })).toBe(true)
    const answered = vi.spyOn(registry, 'answer')
    emits.get(t.id)!({ type: 'question-request', requestId: 'q1', questions: [{ question: 'Which?', header: 'Pick', options: [{ label: 'A', description: '' }, { label: 'B', description: '' }], multiSelect: false }] } as AgentEvent)
    await settle()
    expect(answered).toHaveBeenCalledWith(t.id, 'q1', [[TRIAL_NO_ANSWER]])
    emits.get(t.id)!({ type: 'status', status: 'idle' })
    await settle()
    expect(registry.moveBlocker(t.id)).toMatch(/model-test attempt/)
  })

  it('is told no at once when its access asks first: nobody is there to press Allow', async () => {
    const t = await openAttempt()
    await settle()
    const approved = vi.spyOn(registry, 'approve')
    emits.get(t.id)!({ type: 'approval-request', requestId: 'p1', toolName: 'Bash', input: { command: 'rm -rf build' } } as AgentEvent)
    await settle()
    expect(approved).toHaveBeenCalledWith(t.id, 'p1', false, TRIAL_NO_APPROVAL)
  })

  it('spawns its helpers as any thread does, and each takes the attempt\'s mark, open like it', async () => {
    configureTrials({ wall: { bwrap: null, dataDir: root, trialsRoot: join(root, 'trials'), ownModelHelpers: () => false, signInVisible: false, runOf: () => null } })
    const t = await openAttempt()
    await settle()
    const answer = await orchSpawnAgent(t, { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high', agentType: 'implementer', task: 'help', useWorktree: false })
    expect(answer).not.toMatch(/refused/)
    const child = registry.childRows(t.id)[0]!
    expect(child.provider).toBe('codex')
    expect(isTrial(child.id)).toBe(true)
    expect(isFenced(child.id)).toBe(false)
  })

  it('keeps an open attempt\'s helper on its own computer, whatever computer it names: a thread elsewhere would carry no mark', async () => {
    configureTrials({ wall: { bwrap: null, dataDir: root, trialsRoot: join(root, 'trials'), ownModelHelpers: () => false, signInVisible: false, runOf: () => null } })
    const t = await openAttempt()
    await settle()
    const answer = await orchSpawnAgent(t, { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high', agentType: 'implementer', task: 'help', environmentId: 'mac', needs: ['screen'], useWorktree: false })
    expect(answer).not.toMatch(/refused/)
    const child = registry.childRows(t.id)[0]!
    // Here, marked, on the model it asked for.
    expect(child.provider).toBe('codex')
    expect(isTrial(child.id)).toBe(true)
    // And the doors to another computer refuse any attempt themselves.
    const agents = new CrossHostAgents({ environmentId: 'env-box', store: { getSetting: () => null, setSetting: () => {} }, sessions: { get: (id: string) => registry.get(id), append: () => {}, deliverAgentReport: () => {} }, links: { reachable: () => [{ id: 'env-mini', via: 'link' as const }], via: () => 'link' as const, refusal: () => null, call: async () => ({}) as never, offers: () => true }, macPeerOf: () => null, workRoot: () => root })
    await expect(agents.startThread(registry.get(t.id)!, 'env-mini', { threadType: 'chat', provider: 'claude', firstMessage: 'go' } as never)).rejects.toThrow(TRIAL_STAYS_HERE)
    await expect(agents.spawn(registry.get(t.id)!, 'env-mini', [])).rejects.toThrow(TRIAL_STAYS_HERE)
  })

  it('a planning attempt\'s finished plan starts no build, by the auto-start or by any other way in', async () => {
    const scratch = join(root, 'scratch-plan')
    await mkdir(scratch, { recursive: true })
    const t = await registry.startWith({ workspaceId: null, provider: 'claude', model: 'claude-opus-5-5', threadType: 'planning', title: 'Model test · plan' }, 'plan it', { trial: { attemptId: 'att3', cwd: scratch, fenced: false } })
    await settle()
    const before = registry.listRaw({ archived: undefined, trials: true }).length
    // As it stands once the attempt called plan_complete: a plan file, completed, with auto-start on by his settings.
    const plan = { ...registry.get(t.id)!, planPath: join(scratch, 'plan.md'), planCompletedAt: Date.now() }
    expect(await settlePlan(registry as never, plan)).toBeNull()
    await expect(implementPlan(registry as never, t.id)).rejects.toThrow(TRIAL_PLAN_BUILDS_NOTHING)
    expect(registry.listRaw({ archived: undefined, trials: true }).length).toBe(before)
    expect(registry.list({ archived: undefined })).toEqual([])
  })

  it('a thread an attempt starts for itself carries its mark: off his lists, and the runner can find it', async () => {
    const t = await openAttempt()
    await settle()
    const started = await registry.create({ workspaceId: null, provider: 'claude', threadType: 'chat', title: 'started by the attempt', startedBy: t.id })
    expect(isTrial(started.id)).toBe(true)
    expect(isFenced(started.id)).toBe(false)
    expect(trialThreadsOf('att2').sort()).toEqual([t.id, started.id].sort())
    expect(registry.list({ archived: undefined })).toEqual([])
  })

  it('a fenced attempt\'s thread cannot be moved to a harness its fence is not proven on; an open one\'s can', async () => {
    const refusal = (meta: SessionMeta, opts: object): string | null => (registry as unknown as { runSettingsRefusal(m: SessionMeta, o: object): string | null }).runSettingsRefusal(meta, opts)
    const t = await attempt()
    expect(refusal(registry.get(t.id)!, { provider: 'muse', model: 'muse-wonder-full-1.0' })).toMatch(/fence is not proven on muse/)
    expect(refusal(registry.get(t.id)!, { provider: 'antigravity' })).toMatch(/fence is not proven on antigravity/)
    expect(refusal(registry.get(t.id)!, { provider: 'codex', model: 'gpt-6.3-astra' })).toBeNull()
    const o = await openAttempt()
    expect(refusal(registry.get(o.id)!, { provider: 'muse', model: 'muse-wonder-full-1.0' })).toBeNull()
  })

  it('a fenced attempt\'s helper is fenced, whatever it is asked to be', async () => {
    configureTrials({ wall: { bwrap: null, dataDir: root, trialsRoot: join(root, 'trials'), ownModelHelpers: () => false, signInVisible: false, runOf: () => null } })
    const t = await attempt()
    await settle()
    await orchSpawnAgent(t, { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high', agentType: 'implementer', task: 'help', useWorktree: false })
    const child = registry.childRows(t.id)[0]!
    expect(isFenced(child.id)).toBe(true)
    // A Muse model asked of it runs on the fenced harness that serves it, inside the fence.
    await orchSpawnAgent(t, { provider: 'muse', model: 'muse-wonder-1.0', reasoning: 'high', agentType: 'implementer', task: 'help', useWorktree: false })
    expect(registry.childRows(t.id).map((c) => [c.provider, isFenced(c.id)])).toEqual(expect.arrayContaining([['claude', true], ['codex', true]]))
    // And never a thread under it on a harness the fence is not proven on.
    await expect(registry.create({ workspaceId: null, provider: 'muse', model: 'muse-wonder-1.0', threadType: 'chat', title: 'under', parentId: t.id })).rejects.toThrow(/fence is not proven/)
  })
})
