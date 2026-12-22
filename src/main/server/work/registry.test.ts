import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAntigravityHost } from '@shared/antigravity'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { WORK_HOME, WORK_SETTING_KEY } from '@shared/work'
import { ownProjectPlanPathFor, projectPlanPathFor } from '@shared/projectPlan'
import { configureAddonScope, visibleAddons, workspaceIdOf } from '../addons/scope'
import { appListThreads, appReadThread, appStartThread, setAppCrossHost, setAppSkillTools, setAppToolsRegistry, WORK_SKILL_REFUSAL, workSkillRefusal } from '../apptools'
import { skillWrite } from '../skills/tools'
import { openDb, Store } from '../db'
import { setReadGate } from '../fleet/keptJobs'
import { gateFor } from '../fleet/readGate.fixture'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { orchSendToAgent, orchSpawnAgent, setCrossHostAgents, setOrchestrationRegistry } from '../orchestration'
import { SessionRegistry } from '../sessions'
import { WORK_PREAMBLE_HEADING, workPreambleHead } from './preamble'
import { WORK_CHATS_FOLDER, WORK_OFF, WORK_ORPHAN, WorkRefused, workAddonScope, scopeFactsOf } from './scope'

/**
 * Work scope on a real registry and a real database, with fake harnesses:
 * what is made with the switch off and on, that scope follows the parent on
 * every path that makes a thread here, what a Work thread's first message
 * carries, and that a code thread's row and first message are what they
 * were.
 */

/** What each harness was handed as its messages. */
const sent = new Map<string, string[]>()
const emits = new Map<string, (e: AgentEvent) => void>()
const booted: string[] = []
vi.mock('../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      booted.push(`${id}:${ctx.session.id}`)
      emits.set(ctx.session.id, ctx.emit)
      return {
        confirmsSteers: true,
        send: async (text: string) => {
          sent.set(ctx.session.id, [...(sent.get(ctx.session.id) ?? []), text])
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse'), cursor: fake('cursor') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
const switchWork = (enabled: boolean): void => store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled }))
const settle = async (id: string): Promise<void> => {
  // the fake turn ends: the thread is idle again
  emits.get(id)?.({ type: 'turn-complete' } as AgentEvent)
  emits.get(id)?.({ type: 'status', status: 'idle' })
  await new Promise((r) => setTimeout(r, 0))
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-work-registry-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  gateFor('', store, db)
  sent.clear()
  emits.clear()
  booted.length = 0
})
afterEach(async () => {
  setCrossHostAgents(null)
  setAppCrossHost(null)
  configureAddonScope(null)
  setReadGate(null)
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const codeWorkspace = async (): Promise<{ workspaceId: string; projectId: string; path: string }> => {
  const path = join(root, 'repo')
  await import('node:fs/promises').then((fs) => fs.mkdir(path, { recursive: true }))
  const workspace = await registry.createWorkspace(path)
  const project = await registry.createProject(workspace.id, 'main', 'local')
  return { workspaceId: workspace.id, projectId: project.id, path }
}
const workWorkspace = async (name: string, sector: string | null = name): Promise<{ id: string; path: string }> => {
  const path = join(root, 'Work', name)
  await import('node:fs/promises').then((fs) => fs.mkdir(path, { recursive: true }))
  const workspace = await registry.createWorkspace(path, name, { kind: 'work', sector })
  return { id: workspace.id, path: workspace.path }
}
const first = (id: string): string => sent.get(id)?.[0] ?? ''

describe('with the Work switch off', () => {
  it('no Work workspace, Work Chat or Work thread can be made', async () => {
    await expect(registry.createWorkspace(join(root, 'Work', 'purdue'), 'purdue', { kind: 'work', sector: 'purdue' })).rejects.toThrow(WORK_OFF)
    await expect(registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })).rejects.toThrow(WORK_OFF)
    expect(registry.listWorkspaces()).toEqual([])
    expect(registry.list()).toEqual([])
  })

  it('rows made while it was on keep their fence: the row decides, never the switch', async () => {
    switchWork(true)
    const purdue = await workWorkspace('purdue')
    const thread = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
    switchWork(false)
    expect(registry.get(thread.id)?.scope).toBe('work')
    // and no new one joins it
    await expect(registry.create({ threadType: 'chat', workspaceId: purdue.id })).rejects.toThrow(WORK_OFF)
    await expect(registry.create({ parentId: thread.id, cwd: purdue.path })).rejects.toThrow(WORK_OFF)
  })

  it("a code thread's row and first message are the same with the switch off and on", async () => {
    const { projectId, path } = await codeWorkspace()
    const shape = async (): Promise<unknown> => {
      const loose = await registry.startWith({ threadType: 'chat', cwd: path, workspaceId: null, title: 'Loose' }, 'hello there')
      const inProject = await registry.startWith({ threadType: 'implementation', projectId, title: 'Build' }, 'build it')
      const child = await registry.startWith({ parentId: inProject.id, projectId, cwd: path, title: 'Child' }, 'look into it')
      // The row as stored, less what differs from run to run.
      const strip = (m: SessionMeta): Record<string, unknown> => {
        const { id: _id, createdAt: _c, updatedAt: _u, busySince: _b, parentId, planPath: _p, ...rest } = m as SessionMeta & Record<string, unknown>
        return { ...rest, hasParent: !!parentId }
      }
      const out = [loose, inProject, child].map((m) => ({ meta: strip(store.getSession(m.id)!), first: first(m.id).replaceAll(m.id, '<id>').replaceAll(inProject.id, '<parent>') }))
      for (const m of [child, inProject, loose]) await registry.delete(m.id)
      return out
    }
    switchWork(false)
    const off = await shape()
    switchWork(true)
    const on = await shape()
    expect(on).toEqual(off)
    for (const row of off as { meta: Record<string, unknown>; first: string }[]) {
      expect(row.meta).not.toHaveProperty('scope')
      expect(row.first).not.toContain(WORK_PREAMBLE_HEADING)
    }
  })
})

describe('with the Work switch on', () => {
  beforeEach(() => switchWork(true))

  it('a Work workspace is the app\'s own folder, never a checkout, and one per code folder', async () => {
    const purdue = await workWorkspace('purdue')
    const row = registry.listWorkspaces().find((w) => w.id === purdue.id)!
    expect(row).toMatchObject({ kind: 'work', sector: 'purdue', git: false, name: 'purdue' })
    expect(statSync(row.path).isDirectory()).toBe(true)
    const { path } = await codeWorkspace()
    await expect(registry.createWorkspace(path, 'x', { kind: 'work' })).rejects.toThrow(/repo's workspace at that folder/)
    // and a code workspace's own row carries no kind at all
    expect(registry.listWorkspaces().find((w) => w.path === path)).not.toHaveProperty('kind')
  })

  it('a thread of a Work workspace is stamped once, and a Work Chat runs in its own folder outside every workspace', async () => {
    const purdue = await workWorkspace('purdue')
    const inWorkspace = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
    expect(inWorkspace).toMatchObject({ scope: 'work', workspaceId: purdue.id, cwd: purdue.path })
    const chat = await registry.create({ scope: 'work', threadType: 'research', workspaceId: null, cwd: '/somewhere/a/client/named' })
    expect(chat).toMatchObject({ scope: 'work', workspaceId: null, projectId: null, cwd: join(root, 'Work', WORK_CHATS_FOLDER) })
    expect(existsSync(chat.cwd)).toBe(true)
    expect(store.getSession(chat.id)?.scope).toBe('work')
  })

  // Every Work Chat runs in the one Work Chats folder, and every chat outside a workspace in a folder it shares:
  // a project plan there is the thread's own file, or two would overwrite each other.
  it('gives a project plan outside every workspace a file of its own: two Work Chats, a retype, and a chat at home', async () => {
    const chats = join(root, 'Work', WORK_CHATS_FOLDER)
    const one = await registry.create({ scope: 'work', threadType: 'project-plan' })
    const two = await registry.create({ scope: 'work', threadType: 'project-plan' })
    expect(one).toMatchObject({ scope: 'work', workspaceId: null, cwd: chats, planPath: ownProjectPlanPathFor(chats, one.id) })
    expect(two.planPath).toBe(ownProjectPlanPathFor(chats, two.id))
    expect(two.planPath).not.toBe(one.planPath)
    const chat = await registry.create({ scope: 'work', threadType: 'chat' })
    await registry.retype(chat.id, 'project-plan')
    expect(registry.get(chat.id)).toMatchObject({ scope: 'work', threadType: 'project-plan', cwd: chats, planPath: ownProjectPlanPathFor(chats, chat.id) })
    // back to a chat the file is let go, as a project's is
    await registry.retype(chat.id, 'chat')
    expect(registry.get(chat.id)?.planPath ?? null).toBeNull()
    // a code chat outside every workspace, whatever folder it names
    const loose = await registry.create({ threadType: 'project-plan', workspaceId: null, cwd: root })
    const other = await registry.create({ threadType: 'project-plan', workspaceId: null, cwd: root })
    expect(loose).toMatchObject({ workspaceId: null, projectId: null, planPath: ownProjectPlanPathFor(root, loose.id) })
    expect(other.planPath).not.toBe(loose.planPath)
    expect(loose).not.toHaveProperty('scope', 'work')
    // a job's plan and a project's stay the one file of their folder
    const purdue = await workWorkspace('purdue')
    expect((await registry.create({ threadType: 'project-plan', workspaceId: purdue.id })).planPath).toBe(projectPlanPathFor(purdue.path))
    const { projectId } = await codeWorkspace()
    const filed = await registry.create({ threadType: 'project-plan', projectId })
    expect(filed.planPath).toBe(projectPlanPathFor(filed.cwd))
  })

  it('makes a Work thread of every type a new thread may take, refuses the retired one, and one on a harness with no fence', async () => {
    const purdue = await workWorkspace('purdue')
    expect(await registry.create({ threadType: 'implementation', workspaceId: purdue.id })).toMatchObject({ scope: 'work', threadType: 'implementation' })
    expect(await registry.create({ threadType: 'planning', workspaceId: purdue.id })).toMatchObject({ scope: 'work', threadType: 'planning' })
    // a project plan of the job and a prototype of its things: Work threads in the job's own folder, their file there
    expect(await registry.create({ threadType: 'project-plan', workspaceId: purdue.id })).toMatchObject({ scope: 'work', threadType: 'project-plan', workspaceId: purdue.id, cwd: purdue.path, planPath: projectPlanPathFor(purdue.path) })
    expect(await registry.create({ threadType: 'prototype', workspaceId: purdue.id })).toMatchObject({ scope: 'work', threadType: 'prototype', workspaceId: purdue.id, cwd: purdue.path })
    await expect(registry.create({ threadType: 'orchestration', workspaceId: purdue.id })).rejects.toThrow(/a chat, a research, a planning, a project-plan, an implementation or a prototype thread/)
    await expect(registry.create({ threadType: 'chat', workspaceId: purdue.id, provider: 'cursor', model: 'composer-2.5' })).rejects.toThrow(/not offered in a job/)
    // Codex and Muse are offered: the bridge answers only as its own thread (docs/agents/app-bridge.md), and each harness is fenced
    expect(await registry.create({ threadType: 'chat', workspaceId: purdue.id, provider: 'codex', model: 'gpt-6.1-sol' })).toMatchObject({ scope: 'work', provider: 'codex' })
    expect(await registry.create({ threadType: 'chat', workspaceId: purdue.id, provider: 'muse', model: 'muse-wonder-full-1.0' })).toMatchObject({ scope: 'work', provider: 'muse' })
    // Antigravity is fenced too (antigravityWork.ts), offered only where agy is installed and signed in
    await expect(registry.create({ threadType: 'chat', workspaceId: purdue.id, provider: 'antigravity', model: 'gemini-4-carbon' })).rejects.toThrow(/Antigravity is not offered in a job: agy is not installed and signed in/)
    setAntigravityHost({ installed: true, signedIn: true })
    try {
      expect(await registry.create({ threadType: 'chat', workspaceId: purdue.id, provider: 'antigravity', model: 'gemini-4-carbon' })).toMatchObject({ scope: 'work', provider: 'antigravity' })
    } finally {
      setAntigravityHost({ installed: false, signedIn: false })
    }
    // nor does a Work thread become one later
    const thread = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
    await expect(registry.retype(thread.id, 'orchestration')).rejects.toThrow(WorkRefused)
    // a retype keeps the row's scope, workspace and folder, whatever the type
    for (const threadType of ['project-plan', 'prototype', 'implementation', 'chat'] as const) {
      await registry.retype(thread.id, threadType)
      expect(registry.get(thread.id)).toMatchObject({ threadType, scope: 'work', workspaceId: purdue.id, cwd: purdue.path })
    }
    await registry.retype(thread.id, 'planning')
    expect(registry.get(thread.id)).toMatchObject({ threadType: 'planning', scope: 'work' })
    await registry.retype(thread.id, 'research')
    expect(registry.get(thread.id)?.threadType).toBe('research')
    await expect(registry.send(thread.id, 'hi', { provider: 'cursor', model: 'composer-2.5' })).rejects.toThrow(/not offered in a job/)
    expect(registry.get(thread.id)?.provider).toBe('claude')
    expect(booted.some((b) => b.startsWith('cursor:'))).toBe(false)
  })

  it("a Work plan's completion starts a Work build: in its workspace, and from a Work Chat in Work Chats", async () => {
    const purdue = await workWorkspace('purdue')
    const doc = '# Tidy the drive\n\n## Tasks\n- [ ] list the folders\n  Needs: his pick of what to keep\n'
    // a Work chat starts the plan (app_start_thread), the plan completes, the build follows in the same workspace
    const parent = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id }, 'tidy the drive')
    const started = (await appStartThread(registry, registry.get(parent.id)!, { threadType: 'planning', provider: 'claude', firstMessage: 'plan the tidy' } as never)) as { threadId: string }
    const plan = registry.get(started.threadId)!
    expect(plan).toMatchObject({ scope: 'work', threadType: 'planning', workspaceId: purdue.id, startedBy: parent.id })
    mkdirSync(dirname(plan.planPath!), { recursive: true })
    writeFileSync(plan.planPath!, doc)
    expect(typeof (await registry.completePlan(plan.id))).toBe('object')
    // the planner's turn ends: auto-start makes the build, with no call of ours
    await settle(plan.id)
    await vi.waitFor(() => expect(registry.get(plan.id)?.implementationId).toBeTruthy())
    const build = registry.get(registry.get(plan.id)!.implementationId!)!
    expect(build).toMatchObject({ scope: 'work', threadType: 'implementation', workspaceId: purdue.id, planPath: plan.planPath, startedBy: parent.id, planThreadId: plan.id })
    // a Work Chat's plan names no workspace: its build is still a Work thread, in Work Chats' folder
    const loose = await registry.create({ scope: 'work', threadType: 'planning', workspaceId: null })
    mkdirSync(dirname(loose.planPath!), { recursive: true })
    writeFileSync(loose.planPath!, doc)
    const looseBuild = await registry.implementPlan(loose.id)
    expect(looseBuild).toMatchObject({ scope: 'work', threadType: 'implementation', workspaceId: null, projectId: null, cwd: join(root, 'Work', WORK_CHATS_FOLDER) })
  })

  it("a Work build takes no plan from code, another job or Work Chats: refused before it is stored or seeded; planless builds stay", async () => {
    const purdue = await workWorkspace('purdue')
    const hypixel = await workWorkspace('hypixel')
    const { projectId } = await codeWorkspace()
    const codePlan = await registry.create({ threadType: 'planning', projectId })
    mkdirSync(dirname(codePlan.planPath!), { recursive: true })
    writeFileSync(codePlan.planPath!, '# His plan\n\n## Tasks\n- [ ] x\n')
    const otherJob = await registry.create({ scope: 'work', threadType: 'planning', workspaceId: hypixel.id })
    const parent = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id }, 'go')
    const before = registry.list().length
    for (const planPath of [codePlan.planPath!, otherJob.planPath!, join(root, 'anywhere.md')]) {
      const refused = await appStartThread(registry, registry.get(parent.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'do it', planPath } as never)
      expect(refused).toBe(`refused: a build in a job works only from a plan of its own workspace (purdue); ${planPath} is not one. Leave planPath out, or name the plan one of its planning threads wrote.`)
    }
    expect(registry.list()).toHaveLength(before)
    expect(registry.get(codePlan.id)?.implementationId ?? null).toBeNull()
    // his own create from a window is held to the same rule
    await expect(registry.create({ scope: 'work', threadType: 'implementation', workspaceId: purdue.id, planPath: codePlan.planPath! })).rejects.toThrow(/works only from a plan of its own workspace/)
    const planless = (await appStartThread(registry, registry.get(parent.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'do it' } as never)) as { threadId: string }
    expect(registry.get(planless.threadId)).toMatchObject({ scope: 'work', planPath: null })
  })

  it('a build from a plan of a job on another computer gets the text of the plan, since its file is on this one', async () => {
    const purdue = await workWorkspace('purdue')
    const plan = await registry.startWith({ threadType: 'planning', workspaceId: purdue.id }, 'plan it')
    const far = vi.fn(async () => ({ threadId: 'far', title: 'far' }))
    setAppCrossHost({ place: () => ({ host: 'mac' }), startThread: far } as never)
    const ask = (over: Record<string, unknown>) => appStartThread(registry, registry.get(plan.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'do it', environmentId: 'mac', ...over } as never)
    // no file yet: nothing goes, and it says so
    expect(await ask({ planPath: plan.planPath })).toMatch(/^refused: the plan .* could not be read/)
    expect(far).not.toHaveBeenCalled()
    mkdirSync(dirname(plan.planPath!), { recursive: true })
    writeFileSync(plan.planPath!, '# Outreach\n\n- [ ] one\n')
    // the planner's own plan, named or not: its text goes with the start
    for (const over of [{ planPath: plan.planPath }, {}]) {
      await ask(over)
      expect(far).toHaveBeenLastCalledWith(expect.anything(), 'mac', expect.objectContaining({ firstMessage: '', work: expect.objectContaining({ message: expect.stringContaining('# Outreach') }) }))
    }
  })

  it("a Work plan binds a build in one of its job's projects; a Work research thread's report is no plan for a build", async () => {
    const purdue = await workWorkspace('purdue')
    const own = await registry.createProject(purdue.id, 'esports', 'local')
    const plan = await registry.startWith({ threadType: 'planning', workspaceId: purdue.id }, 'plan it')
    mkdirSync(dirname(plan.planPath!), { recursive: true })
    writeFileSync(plan.planPath!, '# Tidy\n\n## Tasks\n- [ ] x\n')
    const built = (await appStartThread(registry, registry.get(plan.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'do it', projectId: own.id } as never)) as { threadId: string }
    expect(registry.get(built.threadId)).toMatchObject({ scope: 'work', projectId: own.id, planPath: plan.planPath, planThreadId: plan.id })
    expect(registry.get(plan.id)?.implementationId).toBe(built.threadId)
    const research = await registry.startWith({ threadType: 'research', workspaceId: purdue.id }, 'look into it')
    expect(research.planPath).toBeTruthy()
    const fromResearch = (await appStartThread(registry, registry.get(research.id)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'do it' } as never)) as { threadId: string }
    expect(registry.get(fromResearch.threadId)?.planPath ?? null).toBeNull()
  })

  it('a row that is Work on a harness with no fence boots nothing', async () => {
    const purdue = await workWorkspace('purdue')
    const thread = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
    await new Promise((r) => setTimeout(r, 0))
    db.prepare(`UPDATE sessions SET provider = 'cursor', model = 'composer-2.5' WHERE id = ?`).run(thread.id)
    ;(registry as unknown as { handles: Map<string, unknown> }).handles.delete(thread.id)
    await expect(registry.send(thread.id, 'hi')).rejects.toThrow(/not offered in a job/)
    expect(booted.filter((b) => b.startsWith('cursor:'))).toEqual([])
  })

  describe('scope follows the parent', () => {
    it('spawn_agent: the child is a Work thread of the parent\'s workspace, here or through the cross-host calls', async () => {
      const purdue = await workWorkspace('purdue')
      const parent = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id }, 'do the thing')
      const answer = JSON.parse(await orchSpawnAgent(registry.get(parent.id)!, { task: 'look at the budget', model: 'claude-opus-5-5', provider: 'claude', agentType: 'explorer' }))
      const child = registry.get(answer.agentId)!
      expect(child).toMatchObject({ scope: 'work', parentId: parent.id, workspaceId: purdue.id, cwd: purdue.path })
      // another host: the spawn goes to CrossHostAgents, whose own calls carry the workspace (crossHostAgents.ts, work/hosts.test.ts)
      const far = vi.fn(async () => [{ agentId: 'mac:c1', title: 't', cwd: '/w', host: 'mac' }])
      setCrossHostAgents({ place: () => ({ host: 'mac' }), children: () => [], spawnedTotal: () => 0, spawn: far } as never)
      await orchSpawnAgent(registry.get(parent.id)!, { task: 'on the mac', model: 'claude-opus-5-5', provider: 'claude', environmentId: 'mac' })
      expect(far).toHaveBeenCalledWith(expect.objectContaining({ id: parent.id, scope: 'work' }), 'mac', expect.any(Array))
    })

    it('app_start_thread: a code project is refused, another job is refused, and with no project the thread is the parent\'s workspace\'s', async () => {
      const purdue = await workWorkspace('purdue')
      const cosmic = await workWorkspace('cosmic')
      const { projectId } = await codeWorkspace()
      const cosmicProject = await registry.createProject(cosmic.id, 'budget', 'local')
      const parent = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id }, 'do the thing')
      const start = (over: Record<string, unknown>) => appStartThread(registry, registry.get(parent.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'carry on', ...over } as never)
      const before = registry.list().length
      expect(await start({ projectId })).toMatch(/^refused: repo is not linked to purdue\. Only he links them/)
      expect(await start({ projectId: cosmicProject.id })).toMatch(/^refused: cosmic is another job\./)
      expect(await start({ provider: 'cursor', model: 'auto' })).toMatch(/not offered in a job/)
      expect(registry.list()).toHaveLength(before)
      const started = (await start({})) as { threadId: string }
      expect(registry.get(started.threadId)).toMatchObject({ scope: 'work', workspaceId: purdue.id, startedBy: parent.id, parentId: null, cwd: purdue.path })
      // a project of its own workspace is fine
      const own = await registry.createProject(purdue.id, 'esports', 'local')
      const inProject = (await start({ projectId: own.id })) as { threadId: string }
      expect(registry.get(inProject.threadId)).toMatchObject({ scope: 'work', projectId: own.id })
    })

    it('a raw create with a Work parent cannot name a code project either', async () => {
      const purdue = await workWorkspace('purdue')
      const { projectId, path } = await codeWorkspace()
      const parent = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
      await expect(registry.create({ parentId: parent.id, projectId, cwd: path })).rejects.toThrow(/is outside it/)
      await expect(registry.create({ startedBy: parent.id, threadType: 'chat', projectId })).rejects.toThrow(WorkRefused)
      await expect(registry.create({ startedBy: parent.id, threadType: 'chat', scope: 'code' })).rejects.toThrow(/is a thread of that job/)
      // a child whose cwd is a code folder still belongs to the parent's workspace
      const child = await registry.create({ parentId: parent.id, cwd: path })
      expect(child).toMatchObject({ scope: 'work', workspaceId: purdue.id })
    })

    it('a Work Chat\'s child is a Work Chat', async () => {
      const chat = await registry.startWith({ scope: 'work', threadType: 'chat', workspaceId: null }, 'what is on today')
      const answer = JSON.parse(await orchSpawnAgent(registry.get(chat.id)!, { task: 'check the agenda', model: 'claude-opus-5-5', provider: 'claude', agentType: 'explorer' }))
      expect(registry.get(answer.agentId)).toMatchObject({ scope: 'work', workspaceId: null, projectId: null, cwd: chat.cwd })
    })
  })

  describe('the fence between threads', () => {
    it('a Work thread seeds from and sends to its own workspace\'s threads only, and reads his others; a kept job\'s are read by its own', async () => {
      const purdue = await workWorkspace('purdue')
      const cosmic = await workWorkspace('cosmic')
      const { projectId } = await codeWorkspace()
      const mine = await registry.startWith({ threadType: 'chat', workspaceId: cosmic.id, title: 'Mine' }, 'a')
      const sibling = await registry.startWith({ threadType: 'chat', workspaceId: cosmic.id, title: 'Sibling' }, 'b')
      const code = await registry.startWith({ threadType: 'chat', projectId, title: 'Code' }, 'c')
      const caller = registry.get(mine.id)!
      expect((await appListThreads(registry, caller, true)).map((t) => t.threadId).sort()).toEqual([mine.id, sibling.id, code.id].sort())
      expect(await appReadThread(registry, code.id, caller)).not.toMatch(/refused/)
      expect(await appReadThread(registry, sibling.id, caller)).not.toMatch(/refused/)
      expect(await appStartThread(registry, caller, { threadType: 'chat', provider: 'claude', firstMessage: 'x', seedThreadIds: [code.id] })).toMatch(/^refused: seed thread/)
      expect(await orchSendToAgent(caller, code.id, 'do my bidding')).toMatch(/^refused/)
      const kept = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id, title: 'Kept' }, 'd')
      // Purdue keeps its threads to itself, and its threads to it (docs/agents/workspace-links.md "Who reads what")
      expect((await appListThreads(registry, registry.get(code.id)!, true)).map((t) => t.threadId)).not.toContain(kept.id)
      expect(await appReadThread(registry, kept.id, registry.get(code.id)!)).toMatch(/is in purdue, and "Keep threads to this job" is on/)
      expect((await appListThreads(registry, registry.get(kept.id)!, true)).flatMap((t) => t.threadId ?? [])).toEqual([kept.id])
      for (const other of [code.id, mine.id]) expect(await appReadThread(registry, other, registry.get(kept.id)!)).toMatch(/is outside what this thread may read/)
    })

    it('a batch holds one scope: a Work master takes no code thread, a code master no Work thread', async () => {
      const purdue = await workWorkspace('purdue')
      const { projectId } = await codeWorkspace()
      const workMaster = await registry.create({ threadType: 'chat', workspaceId: purdue.id, master: true })
      const codeMaster = await registry.create({ threadType: 'chat', projectId, master: true })
      const code = await registry.create({ threadType: 'chat', projectId })
      const work = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
      expect(() => registry.setBatchMembership(code.id, workMaster.id)).toThrow(/holds the threads of its own job/)
      expect(() => registry.setBatchMembership(work.id, codeMaster.id)).toThrow(WorkRefused)
      expect(() => registry.setBatchMembership(work.id, 'a-master-on-another-host')).toThrow(WorkRefused)
      registry.setBatchMembership(work.id, workMaster.id)
      registry.setBatchMembership(code.id, codeMaster.id)
      expect(registry.get(work.id)?.masterId).toBe(workMaster.id)
      await expect(registry.create({ threadType: 'chat', projectId, masterId: workMaster.id })).rejects.toThrow(/holds the threads of its own job/)
    })
  })

  describe('the preamble', () => {
    it('a Work Chat, a workspace thread and a child each open with the fixed head, whatever would switch a project preamble off', async () => {
      const purdue = await workWorkspace('purdue')
      const chat = await registry.startWith({ scope: 'work', threadType: 'chat', workspaceId: null }, 'what is on today')
      const head = workPreambleHead({ workspace: null, sector: null, child: false })
      expect(first(chat.id)).toContain(`${WORK_PREAMBLE_HEADING}\n\n${head}\n\n## The task\n\nwhat is on today`)
      expect(store.firstUserPreamble(chat.id)?.text).toBe(head)

      const thread = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id }, 'draft the reply')
      expect(first(thread.id)).toContain(workPreambleHead({ workspace: 'purdue', sector: 'purdue', child: false }))
      expect(first(thread.id)).toContain('This workspace is purdue (purdue).')

      // the spawner opts out, and the parent's own first row is beside the point
      const child = await registry.startWith({ parentId: thread.id, cwd: purdue.path }, 'look into it', { preamble: false })
      expect(first(child.id)).toContain(workPreambleHead({ workspace: 'purdue', sector: 'purdue', child: true }))
      expect(first(child.id)).toContain("Another of the owner's threads started this one")
      // and its user row shows the task alone, the rules folded behind it
      const row = registry.eventsAfter(child.id, 0).find((r) => r.event.type === 'user-text')!
      expect(row.event).toMatchObject({ text: 'look into it', preamble: { text: workPreambleHead({ workspace: 'purdue', sector: 'purdue', child: true }) } })
    })

    it("the modules' parts follow the head, then the workspace's own project preamble", async () => {
      const purdue = await workWorkspace('purdue')
      const project = await registry.createProject(purdue.id, 'esports', 'local')
      registry.setProjectPreamble(project.id, 'Sign as the Assistant Director.', true)
      registry.workPreambleParts = (session) => [`House rule for ${session.id}.`]
      const thread = await registry.startWith({ threadType: 'chat', projectId: project.id }, 'draft it')
      const text = store.firstUserPreamble(thread.id)!.text
      expect(text).toBe(`${workPreambleHead({ workspace: 'purdue', sector: 'purdue', child: false })}\n\nHouse rule for ${thread.id}.\n\nSign as the Assistant Director.`)
      // a part that throws never costs the thread its head
      registry.workPreambleParts = () => {
        throw new Error('a pillar broke')
      }
      const other = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id }, 'again')
      expect(store.firstUserPreamble(other.id)!.text).toBe(workPreambleHead({ workspace: 'purdue', sector: 'purdue', child: false }))
    })

    it('a later message carries no preamble', async () => {
      const chat = await registry.startWith({ scope: 'work', threadType: 'chat', workspaceId: null }, 'one')
      await settle(chat.id)
      await registry.send(chat.id, 'two')
      expect(sent.get(chat.id)?.[1]).not.toContain(WORK_PREAMBLE_HEADING)
    })
  })

  describe('add-ons', () => {
    it('a Work thread sees its own workspace\'s rows and the global rows marked for Work; its child never sees more', async () => {
      const purdue = await workWorkspace('purdue')
      const { workspaceId: repoId, path } = await codeWorkspace()
      const facts = scopeFactsOf(registry)
      const marked = new Set(['g-marked'])
      configureAddonScope({ scopeOf: (s) => workAddonScope(facts, s), isWork: (id) => id === WORK_HOME || id === WORK_ORPHAN || id === purdue.id, forWork: (id) => marked.has(id) })
      const rows = [
        { id: 'g-own', name: 'lifeos-own', workspaceId: null },
        { id: 'g-marked', name: 'weather', workspaceId: null },
        { id: 'w-purdue', name: 'lifeos', workspaceId: purdue.id },
        { id: 'w-repo', name: 'repo-tool', workspaceId: repoId },
        { id: 'w-home', name: 'lifeos-all', workspaceId: WORK_HOME }
      ]
      const seen = (session: SessionMeta): string[] => visibleAddons({ list: () => rows as never, status: () => ({}), tools: () => null }, workspaceIdOf(registry, session)).map((r) => r.id).sort()
      const thread = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
      const child = await registry.create({ parentId: thread.id, cwd: path })
      const chat = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })
      const code = await registry.create({ threadType: 'chat', workspaceId: repoId })
      expect(seen(thread)).toEqual(['g-marked', 'w-purdue'])
      expect(seen(child)).toEqual(['g-marked', 'w-purdue'])
      expect(seen(chat)).toEqual(['g-marked', 'w-home'])
      // a code thread: every global row and its workspace's, as before
      expect(seen(code)).toEqual(['g-marked', 'g-own', 'w-repo'])
      // a Work thread whose workspace is no longer a Work workspace: the marked globals and nothing of any workspace
      db.prepare(`UPDATE workspaces SET kind = 'code' WHERE id = ?`).run(purdue.id)
      expect(seen(thread)).toEqual(['g-marked'])
      expect(seen(child)).toEqual(['g-marked'])
    })
  })

  describe('skills', () => {
    it('a Work thread writes a skill for its own workspace only: a skill for every workspace would be read by code threads', async () => {
      const purdue = await workWorkspace('purdue')
      const cosmic = await workWorkspace('cosmic')
      const { projectId } = await codeWorkspace()
      const thread = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
      const child = await registry.create({ parentId: thread.id, cwd: purdue.path })
      const chat = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })
      const code = await registry.create({ threadType: 'chat', projectId })
      const wrote: unknown[] = []
      const deps = {
        environmentId: 'env_box',
        rootOf: (s: SessionMeta) => registry.get(registry.rootSessionOf(s.id))!,
        workspaceOf: (s: SessionMeta) => {
          const id = (s.projectId ? registry.getProject(s.projectId)?.workspaceId : null) ?? s.workspaceId
          const w = registry.listWorkspaces().find((x) => x.id === id)
          return w ? { id: w.id, name: w.name } : null
        },
        requestApproval: async () => true,
        skills: { list: () => [], byName: () => null, files: () => [] },
        write: async (input: unknown) => (wrote.push(input), { skill: { name: 'x', version: 1, fileCount: 1, bytes: 1, harnesses: 'all' } }),
        remove: async () => ({ removed: true }),
        settle: async () => true,
        scopeRefusal: workSkillRefusal
      } as never
      setAppToolsRegistry(registry)
      setAppSkillTools(deps)
      const files = [{ path: 'SKILL.md', text: '---\nname: x\ndescription: d\n---\nbody' }]
      const write = (caller: SessionMeta, scope?: 'workspace' | 'global') => skillWrite(deps, registry.get(caller.id)!, { name: 'x', files, ...(scope ? { scope } : {}) })
      expect(await write(thread, 'global')).toBe(WORK_SKILL_REFUSAL)
      expect(await write(child, 'global')).toBe(WORK_SKILL_REFUSAL)
      expect(await write(chat)).toBe(WORK_SKILL_REFUSAL)
      expect(await write(chat, 'global')).toBe(WORK_SKILL_REFUSAL)
      expect(wrote).toEqual([])
      // its own workspace: written, by the thread at the top of its tree
      expect(await write(child)).toMatch(/^wrote x/)
      expect(wrote).toHaveLength(1)
      expect(wrote[0]).toMatchObject({ workspaceId: purdue.id, writtenBy: { kind: 'thread', sessionId: thread.id } })
      // a code thread writes where it always could
      expect(await write(code, 'global')).toMatch(/^wrote x/)
      expect(wrote[1]).toMatchObject({ workspaceId: null })
      void cosmic
      setAppSkillTools(null)
    })
  })

  describe('a move to another host', () => {
    // create() returns while its eager harness can still be starting. Wait for the
    // same idle subtree the move needs before testing the separate Work checks.
    const readyToMove = (id: string) => vi.waitFor(() => expect(registry.moveBlocker(id)).toBeNull(), { timeout: 5_000, interval: 10 })
    const frozen: string[][] = []
    const freeze = (ids: string[]): void => {
      frozen.push(ids)
      db.prepare(`UPDATE sessions SET moving_to = 'env_mac', move_id = 'm1' WHERE id = ?`).run(ids[0])
    }
    const movingTo = (id: string): unknown => (db.prepare(`SELECT moving_to FROM sessions WHERE id = ?`).get(id) as { moving_to: string | null }).moving_to

    it('a code thread freezes and goes, asked nothing', async () => {
      const { projectId } = await codeWorkspace()
      const code = await registry.create({ threadType: 'chat', projectId })
      await readyToMove(code.id)
      const asked = vi.fn(async () => 'never asked')
      registry.workMove = { refusal: asked, thaw: () => {} }
      expect(await registry.freezeForMove(code.id, freeze)).toEqual([code.id])
      expect(asked).not.toHaveBeenCalled()
    })

    it('a Work thread goes only when the other host says it keeps it one; refused, the freeze lifts', async () => {
      const purdue = await workWorkspace('purdue')
      const thread = await registry.create({ threadType: 'chat', workspaceId: purdue.id })
      await readyToMove(thread.id)
      // nobody to ask: it stays, and is never frozen
      registry.workMove = null
      frozen.length = 0
      await expect(registry.freezeForMove(thread.id, freeze)).rejects.toThrow(/cannot check/)
      expect(frozen).toEqual([])
      // the other host is a build from before Work
      const thawed: string[][] = []
      registry.workMove = {
        refusal: async (to, root) => `${to} runs a build from before Work (asked about ${root.id})`,
        thaw: (ids) => {
          thawed.push(ids)
          for (const id of ids) db.prepare(`UPDATE sessions SET moving_to = NULL, move_id = NULL WHERE id = ?`).run(id)
        }
      }
      await expect(registry.freezeForMove(thread.id, freeze)).rejects.toThrow(`this thread stays here: env_mac runs a build from before Work (asked about ${thread.id})`)
      expect(thawed).toEqual([[thread.id]])
      expect(movingTo(thread.id)).toBeNull()
      // a check that throws is a refusal too
      registry.workMove = { ...registry.workMove, refusal: async () => Promise.reject(new Error('the link dropped')) }
      await expect(registry.freezeForMove(thread.id, freeze)).rejects.toThrow(/the link dropped/)
      expect(movingTo(thread.id)).toBeNull()
      // it keeps Work threads: the move goes on
      registry.workMove = { ...registry.workMove, refusal: async () => null }
      expect(await registry.freezeForMove(thread.id, freeze)).toEqual([thread.id])
      expect(movingTo(thread.id)).toBe('env_mac')
    })

    it('a code thread with a Work thread anywhere in its tree is asked about too', async () => {
      const { projectId } = await codeWorkspace()
      const code = await registry.create({ threadType: 'chat', projectId })
      await readyToMove(code.id)
      const child = await registry.create({ parentId: code.id, projectId })
      await readyToMove(code.id)
      db.prepare(`UPDATE sessions SET scope = 'work' WHERE id = ?`).run(child.id)
      ;(registry as unknown as { indexCache: unknown }).indexCache = null
      registry.workMove = null
      await expect(registry.freezeForMove(code.id, freeze)).rejects.toThrow(/cannot check/)
    })
  })
})

describe('a Work workspace is never linked across hosts (architecture §19)', () => {
  it('linkCatalog stamps no Work workspace, whoever asks, and unlinkWorkWorkspaces clears one that carries a link', async () => {
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const purdue = await workWorkspace('purdue')
    const { workspaceId: code } = await codeWorkspace()
    registry.linkCatalog({ workspaces: [{ id: purdue.id, linkId: 'wl_peer' }, { id: code, linkId: 'wl_code' }], projects: [] })
    const linkOf = (id: string): string | null => registry.listWorkspaces().find((w) => w.id === id)?.linkId ?? null
    expect([linkOf(purdue.id), linkOf(code)]).toEqual([null, 'wl_code'])
    // a link from before F1, written straight to the store
    store.setWorkspaceLink(purdue.id, 'wl_old')
    expect(registry.unlinkWorkWorkspaces()).toBe(1)
    expect([linkOf(purdue.id), linkOf(code)]).toEqual([null, 'wl_code'])
    expect(registry.unlinkWorkWorkspaces()).toBe(0)
  })
})
