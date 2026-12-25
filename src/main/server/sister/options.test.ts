import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CATALOG } from '@shared/catalog'
import type { SisterRuns } from '@shared/contract-sister'
import type { AgentEvent, SessionMeta, UserTextBy } from '@shared/events'
import { setAppToolsRegistry } from '../apptools'
import { openDb, Store } from '../db'
import { applyClaudeTiers } from '../drivers/claudeTiers'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { SessionRegistry } from '../sessions'
import { Sisters } from './open'
import { movedClock } from '../testClock'

/**
 * Her options (docs/agents/sister.md "Her model"): each one he picks is kept, refused when her model does not serve
 * it, and is what her harness boots with at her next answer: the model, its effort, the 1M window and fast mode.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const started = new Map<string, SessionMeta[]>()

vi.mock('../drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      const id = ctx.session.id
      emits.set(id, ctx.emit)
      started.set(id, [...(started.get(id) ?? []), { ...ctx.session }])
      return {
        confirmsSteers: true,
        send: async () => ctx.emit({ type: 'status', status: 'running' }),
        whisper: async () => true,
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex') } }
})

const OWNER: UserTextBy = { kind: 'owner' }
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let sisters: Sisters
let detach: () => void
let heard: [string, SisterRuns][]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-sister-options-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  registry = new SessionRegistry(store)
  setAppToolsRegistry(registry)
  registry.sisterReady = () => true
  registry.sisterLead = async () => ({ text: '<batch-now>\nthe batch\n</batch-now>', heard: () => {} })
  sisters = new Sisters({ registry: registry as never, store })
  detach = sisters.attach()
  heard = []
  sisters.onRuns((masterId, runs) => heard.push([masterId, runs]))
  // Fast mode on Fable alone, as the CLI would say.
  applyClaudeTiers({ 'claude-fable-5-2': ['fast'] })
  emits.clear()
  started.clear()
})
afterEach(async () => {
  applyClaudeTiers({})
  detach()
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const moveClock = movedClock()
const settle = (ms = 30): Promise<void> => moveClock(ms)
async function masterThread(): Promise<SessionMeta> {
  const m = await registry.create({ threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', title: 'Ship it', master: true })
  return registry.get(m.id)!
}
/** His question, after her last answer ended; what her harness booted with for it. */
async function ask(master: SessionMeta): Promise<SessionMeta> {
  const was = store.sisterFor(master.id)
  if (was && emits.get(was)) {
    emits.get(was)!({ type: 'status', status: 'idle' })
    await settle()
  }
  await sisters.open(master.id, 'Where is the build at?', OWNER)
  await settle()
  const boots = started.get(store.sisterFor(master.id)!)!
  return boots[boots.length - 1]!
}

describe('her options', () => {
  it('keeps each option he picks and boots her next answer with all of them', async () => {
    const master = await masterThread()
    const first = await ask(master)
    expect(first).toMatchObject({ model: 'claude-opus-5-5', reasoning: 'high', context1m: false, fast: false })

    sisters.setPick(master.id, { same: false, model: 'claude-fable-5-2', reasoning: 'max', context1m: true, fast: true })
    expect(sisters.pick(master.id)).toEqual({ same: false, model: 'claude-fable-5-2', reasoning: 'max', context1m: true, fast: true })
    const next = await ask(master)
    expect(next).toMatchObject({ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'max', context1m: true, fast: true })
    expect(store.getSession(store.sisterFor(master.id)!)).toMatchObject({ model: 'claude-fable-5-2', reasoning: 'max', context1m: true, fast: true })

    // Each option turned off again holds at the answer after.
    sisters.setPick(master.id, { same: false, model: 'claude-fable-5-2', reasoning: 'low', context1m: false, fast: false })
    expect(await ask(master)).toMatchObject({ model: 'claude-fable-5-2', reasoning: 'low', context1m: false, fast: false })
  })

  it('a first answer starts on the options already picked', async () => {
    const master = await masterThread()
    sisters.setPick(master.id, { same: false, model: 'claude-fable-5-2', reasoning: 'xhigh', context1m: true, fast: true })
    expect(await ask(master)).toMatchObject({ model: 'claude-fable-5-2', reasoning: 'xhigh', context1m: true, fast: true })
  })

  it('following the master takes his model and options, and tells the window when they change', async () => {
    const master = await masterThread()
    store.updateSession(master.id, { context1m: true })
    expect(sisters.runsOn(registry.get(master.id)!)).toEqual({ provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: true, fast: false })
    sisters.setPick(master.id, { same: false, model: 'claude-fable-5-2' })
    sisters.setPick(master.id, { same: true })
    expect(heard.map(([id, runs]) => [id, runs.pick.same, runs.runsOn.model])).toEqual([
      [master.id, false, 'claude-fable-5-2'],
      [master.id, true, 'claude-opus-5-5']
    ])
    expect(await ask(master)).toMatchObject({ model: 'claude-opus-5-5', context1m: true, fast: false })

    // His model moves: she follows, and the window hears it once.
    heard = []
    await registry.tune(master.id, { model: 'claude-fable-5-2', fast: true })
    await settle()
    expect(heard.map(([, runs]) => runs.runsOn)).toEqual([{ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', context1m: true, fast: true }])
    expect(await ask(master)).toMatchObject({ model: 'claude-fable-5-2', context1m: true, fast: true })
  })

  it('the first change of his model after a boot reaches a window that only read her view', async () => {
    const master = await masterThread()
    // A fresh host: nothing picked, the window reads her view and nothing else.
    expect(sisters.view(master.id).runsOn.model).toBe('claude-opus-5-5')
    await registry.tune(master.id, { model: 'claude-fable-5-2' })
    await settle()
    expect(heard.map(([id, runs]) => [id, runs.runsOn.model])).toEqual([[master.id, 'claude-fable-5-2']])
    // His title moving is not hers.
    heard = []
    await registry.rename(master.id, 'Ship it now')
    await settle()
    expect(heard).toEqual([])
  })

  it('a master no window has read is not weighed', async () => {
    const master = await masterThread()
    await registry.tune(master.id, { model: 'claude-fable-5-2' })
    await settle()
    expect(heard).toEqual([])
  })

  it('an option her model does not serve is refused, and the pick before it stays', async () => {
    const master = await masterThread()
    sisters.setPick(master.id, { same: false, model: 'claude-fable-5-2', reasoning: 'high' })
    expect(() => sisters.setPick(master.id, { same: false, model: 'gpt-6.3-astra' })).toThrow(/Claude models only/)
    expect(() => sisters.setPick(master.id, { same: false, model: 'claude-nothing-9' })).toThrow(/not on this computer/)
    expect(() => sisters.setPick(master.id, { same: false, model: 'claude-opus-5-5', reasoning: 'ultra' })).toThrow(/no ultra effort/)
    expect(() => sisters.setPick(master.id, { same: false, model: 'claude-opus-5-5', fast: true })).toThrow(/no fast mode/)
    const opus = CATALOG.claude.models.find((m) => m.id === 'claude-opus-5-5')!
    const window = opus.context
    opus.context = 200_000
    try {
      expect(() => sisters.setPick(master.id, { same: false, model: 'claude-opus-5-5', context1m: true })).toThrow(/no 1M window/)
    } finally {
      opus.context = window
    }
    expect(sisters.pick(master.id)).toEqual({ same: false, model: 'claude-fable-5-2', reasoning: 'high' })
    expect(heard).toHaveLength(1)
  })

  it('a Codex master gets her on his New threads Claude model, else the newest current one, never an older default', async () => {
    const codex = await registry.create({ threadType: 'chat', provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high', title: 'Codex master', master: true })
    const master = registry.get(codex.id)!
    // No New threads set saved: the newest he runs, at its own effort.
    expect(sisters.runsOn(master)).toEqual({ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', context1m: false, fast: false })
    // His New threads on Codex: no Claude model named, so the newest he runs, at its own effort.
    registry.setThreadDefaults(null, { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'xhigh', permission: 'edits' })
    expect(sisters.runsOn(master)).toEqual({ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high', context1m: false, fast: false })
    expect(await ask(master)).toMatchObject({ provider: 'claude', model: 'claude-fable-5-2', reasoning: 'high' })
    // Claude with no model named: still the newest, at its own effort.
    registry.setThreadDefaults(null, { provider: 'claude', model: '', reasoning: 'low', permission: 'edits' })
    expect(sisters.runsOn(master)).toMatchObject({ model: 'claude-fable-5-2', reasoning: 'high' })
    // A Claude model he named: his, at his effort, held to the model's ladder (an effort it lacks is its own default).
    registry.setThreadDefaults(null, { provider: 'claude', model: 'claude-opus-5-6', reasoning: 'ultra', permission: 'edits' })
    expect(sisters.runsOn(master)).toMatchObject({ model: 'claude-opus-5-6', reasoning: 'medium' })
    registry.setThreadDefaults(null, { provider: 'claude', model: 'claude-opus-5-6', reasoning: 'xhigh', permission: 'edits' })
    expect(await ask(master)).toMatchObject({ provider: 'claude', model: 'claude-opus-5-6', reasoning: 'xhigh' })
    // A model the catalog does not list, or an older one he no longer runs: the newest current one, at its own effort.
    registry.setThreadDefaults(null, { provider: 'claude', model: 'claude-nothing-9', reasoning: 'low', permission: 'edits' })
    expect(sisters.runsOn(master)).toMatchObject({ model: 'claude-fable-5-2', reasoning: 'high' })
    registry.setThreadDefaults(null, { provider: 'claude', model: 'claude-fable-5-1', reasoning: 'low', permission: 'edits' })
    expect(sisters.runsOn(master)).toMatchObject({ model: 'claude-fable-5-2', reasoning: 'high' })
    // The master's workspace set wins over the global one.
    registry.setThreadDefaults('ws-1', { provider: 'claude', model: 'claude-opus-5-6', reasoning: 'low', permission: 'edits' })
    expect(sisters.runsOn({ ...registry.get(master.id)!, workspaceId: 'ws-1' })).toMatchObject({ model: 'claude-opus-5-6', reasoning: 'low' })
  })

  it("a Codex master in a project gets her on his set for the project's workspace", async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    const codex = await registry.create({ cwd: root, threadType: 'chat', provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'high', title: 'Codex master', projectId: project.id, master: true })
    registry.setThreadDefaults(null, { provider: 'claude', model: 'claude-fable-5-2', reasoning: 'max', permission: 'edits' })
    registry.setThreadDefaults(ws.id, { provider: 'claude', model: 'claude-opus-5-6', reasoning: 'xhigh', permission: 'edits' })
    expect(sisters.runsOn(registry.get(codex.id)!)).toMatchObject({ model: 'claude-opus-5-6', reasoning: 'xhigh' })
  })

  it('an option the catalog stops serving does not run', async () => {
    const master = await masterThread()
    sisters.setPick(master.id, { same: false, model: 'claude-fable-5-2', fast: true })
    applyClaudeTiers({})
    expect(await ask(master)).toMatchObject({ model: 'claude-fable-5-2', fast: false })
  })
})
