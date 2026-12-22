import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import type { CheckpointStore } from '../checkpoint'
import type { CrossHostAgents } from '../crossHostAgents'
import type { DriverCtx } from '../drivers/types'
import { orchSpawnAgent, setCrossHostAgents, setOrchestrationRegistry } from '../orchestration'
import { Etas, setEtas } from './host'
import { plansFor } from './plans'

/**
 * A subagent's brief on the real spawn path (docs/agents/etas-briefs.md "Subagents"): the registry, the spawn
 * handler every provider's tool reaches, and the estimator, with a harness that keeps what it was sent.
 */
const sends = new Map<string, string[]>()
vi.mock('../drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => ({
        send: async (text: string) => {
          sends.set(ctx.session.id, [...(sends.get(ctx.session.id) ?? []), text])
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        dispose: async () => {}
      })
    }
  }
}))

const MIN = 60_000
const SAYS = 'If it will run past 10 min, keep a task list with your own minutes, as in "Read the diff (4m)", and rename it when that changes.'

let root: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
let etas: Etas
let parent: SessionMeta

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-brief-'))
  db = openDb(join(root, 'test.db'))
  const store = new Store(db)
  registry = new SessionRegistry(store)
  // His lowest effort would raise these starts and tell each in its first message; this file tests other things.
  registry.setPlaybook(null, { lines: [], floor: 'off' })
  registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
  store.insertWorkspace({ id: 'w', name: 'w', path: root, git: true, createdAt: 1 } as never)
  store.insertProject({ id: 'p', workspaceId: 'w', name: 'Rail', mode: 'local', branch: null, cwd: root, archived: false, createdAt: 1 })
  setOrchestrationRegistry(registry)
  etas = new Etas({
    db,
    meta: (id) => registry.get(id) ?? null,
    children: () => [],
    readRows: async () => []
  })
  setEtas(etas)
  sends.clear()
  parent = await registry.create({ projectId: 'p', provider: 'claude', title: 'Parent', permission: 'auto' })
  await registry.send(parent.id, 'orchestrate')
})

afterEach(async () => {
  setEtas(null)
  setCrossHostAgents(null)
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const spawn = async (args: Record<string, unknown>): Promise<{ agentId: string; title: string }> => {
  const out = await orchSpawnAgent(registry.get(parent.id)!, { useWorktree: false, model: 'claude-sonnet-5-5', ...args } as never)
  expect(out).not.toMatch(/^refused/)
  return JSON.parse(out) as { agentId: string; title: string }
}
const task = (id: string): string =>
  registry.eventsAfter(id, 0).map((r) => r.event).find((e): e is AgentEvent & { type: 'user-text' } => e.type === 'user-text')?.text ?? ''

describe("a subagent's brief on the spawn path", () => {
  it("reads the minutes its parent ended the title with, keeps them off the title, and says them at the end of the child's task", async () => {
    const child = await spawn({ task: 'Read the payment diff and report.', title: 'Review the payment flow (10m)', agentType: 'reviewer' })
    expect(child.title).toBe('Review the payment flow')
    expect(registry.get(child.agentId)?.title).toBe('Review the payment flow')
    // One reviewer run on this model in the seed is no role to speak of.
    expect(task(child.agentId)).toBe(`Read the payment diff and report.\n\nYour parent expects this in about 10 min. ${SAYS}`)
    // The harness read the same words.
    expect(sends.get(child.agentId)?.[0]).toContain(`Your parent expects this in about 10 min. ${SAYS}`)
    // The minutes are one row of the plans said, and stand for the child until it has a list of its own.
    const rows = plansFor(db).of(child.agentId, 0, Number.MAX_SAFE_INTEGER)
    expect(rows.map((r) => [r.kind, r.buildMin, r.family])).toEqual([['parent', 10, 'sonnet']])
    expect((etas as unknown as { plannedMinutes: Map<string, number> }).plannedMinutes.get(child.agentId)).toBe(10)
  })

  it('adds nothing where the parent gave no minutes and too few of its role have finished', async () => {
    const child = await spawn({ task: 'Look around.', title: 'Look around', agentType: 'orchestrator' })
    expect(task(child.agentId)).toBe('Look around.')
    expect(plansFor(db).of(child.agentId, 0, Number.MAX_SAFE_INTEGER)).toEqual([])
    // An agent the parent did not name is titled from its task, not from the brief.
    const bare = await spawn({ task: 'Count the tests', agentType: 'orchestrator' })
    expect(registry.get(bare.agentId)?.title).toBe('Count the tests')
  })

  it('says what past agents of its role took on its model once twenty have finished', async () => {
    // The seed holds one reviewer run on this model: eighteen more make nineteen.
    for (let i = 0; i < 18; i++) etas.model.add('sub-runAll/agent-reviewer/sonnet', 6 * MIN)
    expect(task((await spawn({ task: 'Review a.', agentType: 'reviewer' })).agentId)).toBe('Review a.')
    etas.model.add('sub-runAll/agent-reviewer/sonnet', 6 * MIN)
    const text = task((await spawn({ task: 'Review b.', title: 'Review b (15m)', agentType: 'reviewer' })).agentId)
    expect(text).toMatch(new RegExp(`^Review b\\.\\n\\nYour parent expects this in about 15 min\\. Past reviewers on your model took \\d+ min \\(\\d+ to \\d+ for 8 in 10\\)\\. If it will run past 10 min`))
    expect(Buffer.byteLength(text.split('\n\n')[1])).toBeLessThanOrEqual(320)
  })

  it('briefs a child on another host the same way: the task it is sent there ends with the line and its title holds no minutes', async () => {
    const sent: { title?: string; task: string }[] = []
    setCrossHostAgents({
      children: () => [],
      spawnedTotal: () => 0,
      spawn: async (_caller: SessionMeta, _env: string, specs: { title?: string; task: string }[]) => (sent.push(...specs), specs.map((s, i) => ({ agentId: `far${i}`, title: s.title ?? '', cwd: '/x', host: 'box' })))
    } as unknown as CrossHostAgents)
    await spawn({ task: 'Build it there.', title: 'Build the importer (25m)', environmentId: `env_${'b'.repeat(22)}` })
    expect(sent).toHaveLength(1)
    expect(sent[0].title).toBe('Build the importer')
    // Implementers on this model have finished runs in the seed: their line stands between the two.
    expect(sent[0].task).toMatch(/^Build it there\.\n\nYour parent expects this in about 25 min\. Past implementers on your model took \d+ min \(\d+ to \d+ for 8 in 10\)\. If it will run past 10 min/)
    expect(sent[0].task.endsWith(SAYS)).toBe(true)
  })

  it("is reached by the bridge's spawn_agent too: Codex, Muse and Antigravity call the same handler with their arguments whole", () => {
    const bridge = readFileSync(join(__dirname, '../../../../scripts/app-mcp-bridge.mjs'), 'utf8')
    expect(bridge).toContain("spawn_agent: 'app.spawnAgent'")
    const index = readFileSync(join(__dirname, '../index.ts'), 'utf8')
    const at = index.indexOf("case 'app.spawnAgent':")
    expect(at).toBeGreaterThan(0)
    expect(index.slice(at, at + 260)).toContain('await orchSpawnAgent(callerOf(registry, req.params.sessionId), req.params)')
  })
})
