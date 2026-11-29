import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThreadStartArgsSchema } from '@shared/contract-crosshost'
import type { AgentEvent } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import { appStartThread, setAppCrossHost, setAppToolsRegistry } from '../../apptools'
import { openDb, Store } from '../../db'
import type { DriverCtx, DriverHandle } from '../../drivers/types'
import { cancelMirrors } from '../../mirror'
import { orchSpawnAgent, setCrossHostAgents, setOrchestrationRegistry } from '../../orchestration'
import { SessionRegistry } from '../../sessions'
import { fenced, marked, setLinkSource } from '../scope'
import { notLinkedWords } from './rule'
import { addLink, allLinks, ensureLinksRows } from './store'

/**
 * Threads across a workspace link on a real registry and database, with fake harnesses
 * (docs/agents/workspace-links.md "Threads across the link"): the stamp each start path gives, the refusal of
 * an unlinked one, and the cross-host start an older host refuses.
 */

const sent = new Map<string, string[]>()
const emits = new Map<string, (e: AgentEvent) => void>()
vi.mock('../../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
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

const HERE = 'env_here'
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-links-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  ensureLinksRows(db)
  setLinkSource({ host: HERE, rows: () => allLinks(db) })
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  setAppToolsRegistry(registry)
  sent.clear()
  emits.clear()
})
afterEach(async () => {
  setCrossHostAgents(null)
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
async function setup(linkedToo = true) {
  const job = await registry.createWorkspace(folder('Work/purdue'), 'Purdue', { kind: 'work', sector: 'purdue' })
  const code = await registry.createWorkspace(folder('site'), 'Site')
  const other = await registry.createWorkspace(folder('other'), 'Other')
  const project = await registry.createProject(code.id, 'main', 'local')
  if (linkedToo) addLink(db, { workHost: HERE, workWorkspaceId: job.id, workName: job.name, workSector: 'purdue', codeHost: HERE, codeWorkspaceId: code.id, codeLinkId: null, codeName: code.name })
  const workThread = await registry.startWith({ threadType: 'chat', workspaceId: job.id }, 'mind the job')
  const codeThread = await registry.startWith({ threadType: 'chat', workspaceId: code.id }, 'mind the code')
  return { job, code, other, project, workThread, codeThread }
}
const start = (callerId: string, over: Record<string, unknown>) =>
  appStartThread(registry, registry.get(callerId)!, { threadType: 'chat', provider: 'claude', firstMessage: 'over to you', ...over } as never)

describe('Work → code across a link', () => {
  it('a Work thread starts a code thread of any type in a linked code workspace: marked, in that workspace, its first message the Work thread\'s', async () => {
    const { job, code, project, workThread } = await setup()
    const into = (await start(workThread.id, { workspaceId: code.id, threadType: 'implementation' })) as { threadId: string }
    const made = registry.get(into.threadId)!
    expect(made).toMatchObject({ workspaceId: code.id, threadType: 'implementation', startedBy: workThread.id, linkFrom: { host: HERE, workspaceId: job.id, by: 'thread' } })
    expect(made.scope).toBeUndefined()
    expect(marked(made)).toBe(true)
    expect(fenced(made)).toBe(true)
    const inProject = (await start(workThread.id, { workspaceId: code.id, projectId: project.id })) as { threadId: string }
    expect(registry.get(inProject.threadId)).toMatchObject({ projectId: project.id, linkFrom: { by: 'thread' } })
    // the row, read back from the database, keeps its stamp
    expect(store.getSession(into.threadId)?.linkFrom).toEqual({ host: HERE, workspaceId: job.id, by: 'thread' })
  })

  it('an unlinked code workspace is refused with the named sentence, and nothing is made', async () => {
    const { other, workThread } = await setup()
    const before = registry.list().length
    expect(await start(workThread.id, { workspaceId: other.id })).toBe(notLinkedWords('Other', 'Purdue'))
    expect(notLinkedWords('Other', 'Purdue')).toBe("refused: Other is not linked to Purdue; he links them in the job's settings.")
    expect(registry.list()).toHaveLength(before)
  })

  it("the mark follows the marked thread's subagents and the threads it starts; spawn_agent from a Work thread is still a Work thread", async () => {
    const { job, code, workThread } = await setup()
    const into = (await start(workThread.id, { workspaceId: code.id })) as { threadId: string }
    const child = JSON.parse(await orchSpawnAgent(registry.get(into.threadId)!, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }
    expect(registry.get(child.agentId)).toMatchObject({ parentId: into.threadId, linkFrom: { host: HERE, workspaceId: job.id, by: 'thread' } })
    const next = (await start(into.threadId, {})) as { threadId: string }
    expect(marked(registry.get(next.threadId))).toBe(true)
    const workChild = JSON.parse(await orchSpawnAgent(registry.get(workThread.id)!, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }
    expect(registry.get(workChild.agentId)).toMatchObject({ scope: 'work', workspaceId: job.id })
  })
})

describe('code → Work across a link', () => {
  it('a code thread starts a Work thread in a linked job: a Work thread in every way, stamped with where it came from', async () => {
    const { job, code, codeThread } = await setup()
    const into = (await start(codeThread.id, { workspaceId: job.id, threadType: 'research' })) as { threadId: string }
    const made = registry.get(into.threadId)!
    expect(made).toMatchObject({ scope: 'work', workspaceId: job.id, threadType: 'research', linkFrom: { host: HERE, workspaceId: code.id, by: 'thread' } })
    expect(await start(codeThread.id, { workspaceId: job.id, threadType: 'implementation' })).toMatch(/^refused: a Work thread is a chat or a research thread/)
  })

  it('a code thread naming an unlinked job, or a job\'s project, is refused', async () => {
    const { job, codeThread } = await setup(false)
    expect(await start(codeThread.id, { workspaceId: job.id })).toBe(notLinkedWords('Site', 'Purdue'))
    const jobProject = await registry.createProject(job.id, 'esports', 'local')
    expect(await start(codeThread.id, { projectId: jobProject.id })).toBe(notLinkedWords('Site', 'Purdue'))
  })
})

describe('his own create from the job', () => {
  it('into a linked code workspace is listed with the job and not marked; into an unlinked one it is refused', async () => {
    const { job, code, other } = await setup()
    const mine = await registry.create({ threadType: 'chat', workspaceId: code.id, fromJob: { host: HERE, workspaceId: job.id } })
    expect(mine.linkFrom).toEqual({ host: HERE, workspaceId: job.id, by: 'owner' })
    expect(marked(mine)).toBe(false)
    expect(fenced(mine)).toBe(false)
    await expect(registry.create({ threadType: 'chat', workspaceId: other.id, fromJob: { host: HERE, workspaceId: job.id } })).rejects.toThrow(notLinkedWords('Other', 'Purdue'))
  })
})

describe('across hosts', () => {
  const linkStart = {
    threadType: 'chat',
    provider: 'claude',
    cwd: '/w',
    firstMessage: '',
    link: { kind: 'code', message: 'over to you', from: { host: 'box', workspaceId: 'job' }, workspaceId: 'code' }
  }
  it("a Work thread's start of a code thread rides `link` with an empty firstMessage, which a host from before links refuses", () => {
    expect(ThreadStartArgsSchema.safeParse(linkStart).success).toBe(true)
    // an older host's schema drops `link`: what is left is a start with no message
    const { link: _dropped, ...old } = linkStart
    const refused = ThreadStartArgsSchema.safeParse(old)
    expect(refused.success).toBe(false)
    expect(refused.error?.issues[0]?.message).toBe('a thread starts with a message')
    expect(ThreadStartArgsSchema.safeParse({ ...linkStart, firstMessage: 'sneak' }).success).toBe(false)
  })

  it('a start into a host that is away says it is offline and that nothing was started', async () => {
    const { workThread } = await setup()
    setAppCrossHost({ children: () => [], startThread: async () => { throw new Error('host offline: mac is not connected') } } as never)
    expect(await start(workThread.id, { workspaceId: 'far-code', environmentId: 'mac' })).toBe('refused: mac is offline; nothing was started. Retry when it is back.')
  })
})
