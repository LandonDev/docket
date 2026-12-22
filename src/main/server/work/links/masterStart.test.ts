import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import { AFTER_HERE_ONLY, appStartThread, appToolsMcp, MASTER_HERE_ONLY, MASTER_PARAM_DESCRIPTION, setAppCrossHost, setAppToolsRegistry } from '../../apptools'
import { openDb, Store } from '../../db'
import type { DriverCtx, DriverHandle } from '../../drivers/types'
import { cancelMirrors } from '../../mirror'
import { setOrchestrationRegistry } from '../../orchestration'
import { SessionRegistry } from '../../sessions'
import { marked, setLinkSource } from '../scope'
import { addLink, allLinks, ensureLinksRows } from './store'
import { loadClaudeSdk } from '../../claudeSdk'

// The in-process servers build from the SDK a Claude start loads (claudeSdk.ts).
beforeAll(() => loadClaudeSdk())

/**
 * `app_start_thread {master: true}` (docs/agents/master-threads.md): a thread starts a master, in its own workspace
 * and across a workspace link, pinned before its first spawn, with no more tools than a master he pins: a Work master
 * its batch rules and no gate, a marked code master the code tools without the gate (docs/agents/workspace-links.md).
 */

/** Each thread's session as its first spawn saw it. */
const spawned = new Map<string, SessionMeta>()
vi.mock('../../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      if (!spawned.has(ctx.session.id)) spawned.set(ctx.session.id, { ...ctx.session })
      return {
        confirmsSteers: true,
        send: async () => ctx.emit({ type: 'status', status: 'running' }),
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse'), cursor: fake('cursor') } }
})

const HERE = 'env_here'
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry

const realHome = process.env.HOME
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-master-start-'))
  process.env.HOME = root
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  ensureLinksRows(db)
  setLinkSource({ host: HERE, rows: () => allLinks(db) })
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  setAppToolsRegistry(registry)
  spawned.clear()
})
afterEach(async () => {
  process.env.HOME = realHome
  setAppCrossHost(null)
  setLinkSource({ host: '', rows: () => [] })
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const folder = (name: string): string => {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  return path
}
const checkout = (name: string): string => {
  const path = folder(name)
  const git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'ignore' })
  git('init', '-q', '-b', 'master')
  writeFileSync(join(path, 'README'), 'site\n')
  git('add', '.')
  git('commit', '-q', '-m', 'first')
  return path
}
async function setup() {
  const job = await registry.createWorkspace(folder('Work/purdue'), 'Purdue', { kind: 'work', sector: 'purdue' })
  const code = await registry.createWorkspace(checkout('site'), 'Site')
  const project = await registry.createProject(code.id, 'main', 'local')
  addLink(db, { workHost: HERE, workWorkspaceId: job.id, workName: job.name, workSector: 'purdue', codeHost: HERE, codeWorkspaceId: code.id, codeLinkId: null, codeName: code.name })
  const workThread = await registry.startWith({ threadType: 'chat', workspaceId: job.id }, 'mind the job')
  const codeThread = await registry.startWith({ threadType: 'chat', projectId: project.id }, 'mind the code')
  return { job, code, project, workThread, codeThread }
}
const start = (callerId: string, over: Record<string, unknown>) =>
  appStartThread(registry, registry.get(callerId)!, { threadType: 'chat', provider: 'claude', firstMessage: 'run this batch', master: true, ...over } as never)
const made = async (callerId: string, over: Record<string, unknown> = {}): Promise<SessionMeta> => {
  const result = await start(callerId, over)
  if (typeof result === 'string') throw new Error(result)
  await vi.waitFor(() => expect(spawned.has(result.threadId)).toBe(true))
  return registry.get(result.threadId)!
}
const toolNames = (session: SessionMeta): string[] =>
  Object.keys((appToolsMcp(session) as unknown as { instance: { _registeredTools: Record<string, unknown> } }).instance._registeredTools)

describe('a Work thread starts a master', () => {
  it("in its own workspace: a Work master, pinned at its first spawn, with a Work master's tools and no code batch's", async () => {
    const { job, workThread } = await setup()
    const master = await made(workThread.id)
    expect(master).toMatchObject({ isMaster: true, scope: 'work', workspaceId: job.id, startedBy: workThread.id, masterId: null })
    expect(spawned.get(master.id)?.isMaster).toBe(true)
    const tools = toolNames(master)
    expect(tools).toEqual(expect.arrayContaining(['batch_rules', 'adopt_thread', 'archive_threads', 'app_start_thread']))
    for (const name of ['batch_gate', 'merge_branch']) expect(tools).not.toContain(name)
    // what it starts is a Work thread of its own batch
    const child = await made(master.id, { master: false })
    expect(child).toMatchObject({ scope: 'work', workspaceId: job.id, masterId: master.id })
    expect(child.isMaster).toBeFalsy()
  })

  it('across a link: a marked code master with the code tools but the gate, whose batch refuses an unmarked thread', async () => {
    const { job, code, project, workThread } = await setup()
    const master = await made(workThread.id, { workspaceId: code.id, projectId: project.id })
    expect(master).toMatchObject({ isMaster: true, projectId: project.id, linkFrom: { host: HERE, workspaceId: job.id, by: 'thread' } })
    expect(marked(master)).toBe(true)
    expect(spawned.get(master.id)?.isMaster).toBe(true)
    const tools = toolNames(master)
    // It keeps the code tools inside the rest of the fence (landing.test.ts); what its list may hold is batch.ts's rule,
    // and the gate early is no fenced master's.
    expect(tools).toEqual(expect.arrayContaining(['adopt_thread', 'batch_rules', 'merge_branch']))
    expect(tools).not.toContain('batch_gate')
    const unmarked = await registry.startWith({ threadType: 'chat', projectId: project.id }, 'his own')
    expect(() => registry.setBatchMembership(unmarked.id, master.id)).toThrow(/a job's master holds the threads of its own job/)
    // a thread it starts is marked and in its batch
    const child = await made(master.id, { master: false })
    expect(child).toMatchObject({ masterId: master.id })
    expect(marked(child)).toBe(true)
  })

  it("carries its `after` across the link: the start waits for the sibling of its batch; another thread, or a far start, is refused", async () => {
    const { code, workThread } = await setup()
    const master = await made(workThread.id)
    const first = await made(master.id, { master: false, workspaceId: code.id })
    expect(first).toMatchObject({ masterId: master.id, status: 'running' })
    const second = await start(master.id, { master: false, workspaceId: code.id, after: first.id })
    if (typeof second === 'string') throw new Error(second)
    expect(registry.get(second.threadId)).toMatchObject({ masterId: master.id, after: first.id, status: 'queued' })
    expect(second.status).toMatch(/^queued/)
    expect(await start(master.id, { master: false, workspaceId: code.id, after: workThread.id })).toBe(
      `refused: after names "${workThread.id}", which is not a thread of this batch on this host; name one app_list_threads lists. Nothing was started.`
    )
    const far = vi.fn()
    setAppCrossHost({ place: () => ({ host: 'env_mac' }), startThread: far } as never)
    expect(await start(master.id, { master: false, workspaceId: code.id, environmentId: 'mac', after: first.id })).toBe(AFTER_HERE_ONLY)
    expect(far).not.toHaveBeenCalled()
  })

  it('a master born in Work Chats starts every type, and each stays a Work Chat in its batch: no job, no repo, nothing lands', async () => {
    const master = await registry.create({ scope: 'work', threadType: 'chat', master: true })
    expect(master).toMatchObject({ scope: 'work', isMaster: true, workspaceId: null, projectId: null })
    for (const threadType of ['chat', 'research', 'planning', 'project-plan', 'implementation', 'prototype'] as const) {
      const child = await made(master.id, { master: false, threadType })
      expect(child, threadType).toMatchObject({ scope: 'work', threadType, workspaceId: null, projectId: null, cwd: master.cwd, masterId: master.id, startedBy: master.id })
      expect(child.linkFrom ?? null, threadType).toBeNull()
      expect(toolNames(child), threadType).not.toContain('merge_branch')
      // a Work Chat has no job to link from: no repo is opened and none is listed
      expect(toolNames(child), threadType).not.toContain('repo_open')
    }
    // a Work Chat reaches into no job: a start naming one is refused
    const job = await registry.createWorkspace(folder('Work/elsewhere'), 'Elsewhere', { kind: 'work', sector: 'cosmic' })
    expect(await start(master.id, { master: false, workspaceId: job.id })).toMatch(/^refused: /)
    // He started it, so it has a batch's tools; the gate has no repo to run in, and says so.
    expect(toolNames(registry.get(master.id)!)).toEqual(expect.arrayContaining(['batch_rules', 'batch_gate']))
  })

  it('a Work master in a job with no repo starts every type, each a Work thread of its job in its batch, and none lands', async () => {
    const job = await registry.createWorkspace(folder('Work/solo'), 'Solo', { kind: 'work', sector: 'cosmic' })
    const master = await registry.create({ threadType: 'chat', workspaceId: job.id, master: true })
    expect(master).toMatchObject({ scope: 'work', isMaster: true, workspaceId: job.id, projectId: null, cwd: job.path })
    for (const threadType of ['chat', 'research', 'planning', 'project-plan', 'implementation', 'prototype'] as const) {
      const child = await made(master.id, { master: false, threadType })
      expect(child, threadType).toMatchObject({ scope: 'work', threadType, workspaceId: job.id, projectId: null, cwd: job.path, masterId: master.id, startedBy: master.id })
      expect(spawned.get(child.id), threadType).toMatchObject({ scope: 'work' })
      // nothing of a job lands: no merge tool on any type, the master included
      expect(toolNames(child), threadType).not.toContain('merge_branch')
      expect(toolNames(child), threadType).not.toContain('batch_gate')
    }
    expect(toolNames(registry.get(master.id)!)).toEqual(expect.arrayContaining(['batch_rules', 'app_start_thread']))
    expect(toolNames(registry.get(master.id)!)).not.toContain('merge_branch')
    // the retired type is an implementation thread here as everywhere
    expect(await made(master.id, { master: false, threadType: 'orchestration' })).toMatchObject({ scope: 'work', threadType: 'implementation' })
  })
})

describe('a code thread starts a master', () => {
  it("in its own project: a code master with the batch steps, out of its starter's batch", async () => {
    const { project, codeThread } = await setup()
    const master = await made(codeThread.id)
    expect(master).toMatchObject({ isMaster: true, projectId: project.id, masterId: null, startedBy: codeThread.id })
    expect(master.scope).toBeUndefined()
    expect(spawned.get(master.id)?.isMaster).toBe(true)
    expect(toolNames(master)).toEqual(expect.arrayContaining(['batch_rules', 'batch_gate', 'adopt_thread', 'merge_branch']))
  })

  it("from a master: a batch thread of the starter, and a master itself, as he can nest them by hand", async () => {
    const { codeThread } = await setup()
    const outer = await made(codeThread.id)
    const inner = await made(outer.id)
    expect(inner).toMatchObject({ isMaster: true, masterId: outer.id })
    expect(registry.batchChildren(outer.id).map((s) => s.id)).toContain(inner.id)
  })

  it('across a link: a Work master in the linked job', async () => {
    const { job, code, codeThread } = await setup()
    const master = await made(codeThread.id, { workspaceId: job.id })
    expect(master).toMatchObject({ isMaster: true, scope: 'work', workspaceId: job.id, linkFrom: { host: HERE, workspaceId: code.id, by: 'thread' } })
    expect(toolNames(master)).toContain('batch_rules')
    for (const name of ['batch_gate', 'merge_branch']) expect(toolNames(master)).not.toContain(name)
  })

  it('a master on another host is refused, in its own words or across a link, and nothing is made', async () => {
    const { job, codeThread, workThread } = await setup()
    const before = registry.list().length
    const far = vi.fn()
    setAppCrossHost({ place: () => ({ host: 'env_mac' }), startThread: far } as never)
    expect(await start(codeThread.id, { environmentId: 'mac' })).toBe(MASTER_HERE_ONLY)
    expect(await start(workThread.id, { environmentId: 'mac' })).toBe(MASTER_HERE_ONLY)
    expect(await start(codeThread.id, { workspaceId: job.id, environmentId: 'mac' })).toBe(MASTER_HERE_ONLY)
    expect(far).not.toHaveBeenCalled()
    expect(registry.list()).toHaveLength(before)
  })

  it('without master, the thread it starts is no master', async () => {
    const { codeThread } = await setup()
    const plain = await made(codeThread.id, { master: false })
    expect(plain.isMaster).toBeFalsy()
  })
})

describe('what a thread cannot do', () => {
  it('pin or unpin an existing thread: no tool a thread lists does it', async () => {
    const { codeThread, workThread } = await setup()
    for (const t of [codeThread, workThread]) {
      const tools = toolNames(registry.get(t.id)!)
      expect(tools.filter((n) => /master/i.test(n))).toEqual([])
    }
  })
})

describe('the bridge', () => {
  it("declares master on app_start_thread with the in-process tool's words, so its call is not refused as undeclared", async () => {
    const bridge = (await import(join(import.meta.dirname, '..', '..', '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs'))) as {
      TOOLS: { name: string; inputSchema: { properties: Record<string, { type?: string; description?: string }> } }[]
      argumentRefusal: (name: string, args: unknown) => string | null
    }
    const startTool = bridge.TOOLS.find((t) => t.name === 'app_start_thread')!
    expect(startTool.inputSchema.properties.master).toEqual({ type: 'boolean', description: MASTER_PARAM_DESCRIPTION })
    expect(bridge.argumentRefusal('app_start_thread', { threadType: 'chat', provider: 'codex', firstMessage: 'go', master: true })).toBeNull()
  })
})
