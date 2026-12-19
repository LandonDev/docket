import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { sessionScopeOf, WORK_SETTING_KEY } from '@shared/work'
import { appStartThread, appToolsMcp, batchToolsFor, setAppCrossHost, setAppToolsRegistry, workBridgeRefusal } from '../apptools'
import { Batches, setBatches } from '../batch'
import { loadClaudeSdk } from '../claudeSdk'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { chatPinsItself, masterToolsDeferred, setOrchestrationRegistry } from '../orchestration'
import { SessionRegistry } from '../sessions'
import { addLink, allLinks, ensureLinksRows } from './links/store'
import { earlierStarts, marked, setLinkSource, type ScopeFacts } from './scope'

// The in-process servers build from the SDK a Claude start loads (claudeSdk.ts).
beforeAll(() => loadClaudeSdk())

/**
 * A Work chat that starts a thread is a master from that start, as a code chat is (docs/agents/master-threads.md
 * "A chat pins itself"), under the fence it was born with; and a Work chat pinned as a master, by its own start or
 * by his Make master, takes the threads it started before into its batch (sessions.ts `bringIn`). Each wall here
 * has its test: take the check out and one fails.
 */

const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()
/** Host lines the registry put into a live turn (DriverHandle.whisper). */
const whispers = new Map<string, string[]>()
vi.mock('../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      const sid = ctx.session.id
      emits.set(sid, (e) => ctx.emit(e))
      return {
        confirmsSteers: true,
        whisper: async (text: string) => {
          whispers.set(sid, [...(whispers.get(sid) ?? []), text])
          return true
        },
        send: async (text: string) => {
          sends.set(sid, [...(sends.get(sid) ?? []), text])
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex') } }
})

const HERE = 'env_here'
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let batches: Batches

const realHome = process.env.HOME
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-chat-master-'))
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
  batches = new Batches({ registry, store, runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }), branchOf: async () => 'master' })
  batches.attach()
  setBatches(batches)
  emits.clear()
  sends.clear()
  whispers.clear()
})
afterEach(async () => {
  process.env.HOME = realHome
  setAppCrossHost(null)
  setLinkSource({ host: '', rows: () => [] })
  cancelMirrors()
  setBatches(null)
  batches.dispose()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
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
const get = (id: string): SessionMeta => registry.get(id)!
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
/** A turn ends the way the real driver ends it: turn-complete, then idle. */
const finish = (id: string): void => {
  emit(id, { type: 'turn-complete' } as AgentEvent)
  emit(id, { type: 'status', status: 'idle' })
}
const toolNames = (session: SessionMeta): string[] =>
  Object.keys((appToolsMcp(session) as unknown as { instance: { _registeredTools: Record<string, unknown> } }).instance._registeredTools)

/** A job with a linked code workspace, and a Work chat in the job, one turn in and still running. */
async function world() {
  const job = await registry.createWorkspace(folder('Work/purdue'), 'Purdue', { kind: 'work', sector: 'purdue' })
  const other = await registry.createWorkspace(folder('Work/cosmic'), 'Cosmic', { kind: 'work', sector: 'cosmic' })
  const code = await registry.createWorkspace(checkout('site'), 'Site')
  const project = await registry.createProject(code.id, 'main', 'local')
  addLink(db, { workHost: HERE, workWorkspaceId: job.id, workName: job.name, workSector: 'purdue', codeHost: HERE, codeWorkspaceId: code.id, codeLinkId: null, codeName: code.name })
  const chat = await registry.startWith({ threadType: 'chat', workspaceId: job.id }, 'look into these')
  await settle()
  return { job, other, code, project, chat: chat.id }
}
const startFrom = (id: string, over: Record<string, unknown> = {}) =>
  appStartThread(registry, get(id), { threadType: 'research', provider: 'claude', firstMessage: 'look into it', ...over } as never)
const started = async (id: string, over: Record<string, unknown> = {}): Promise<SessionMeta> => {
  const result = await startFrom(id, over)
  if (typeof result === 'string') throw new Error(result)
  await settle()
  return get(result.threadId)
}
/** The chat at rest: its turn over, and each wake a started thread's settle owed it over too. */
async function rest(id: string): Promise<void> {
  for (let i = 0; i < 6 && get(id).status !== 'idle'; i++) {
    finish(id)
    await settle()
  }
  expect(get(id).status).toBe('idle')
}
/** A root thread the chat started before any pin, as its row stands on his data: its starter named, no master. Done
 *  unless `open`. */
async function earlier(starter: string, over: Record<string, unknown> = {}, open = false): Promise<string> {
  const base = get(starter)
  const t = await registry.startWith({ threadType: 'research', workspaceId: base.workspaceId ?? undefined, scope: base.workspaceId ? undefined : 'work', startedBy: starter, ...over } as never, 'look into it')
  await settle()
  if (!open) finish(t.id)
  await settle()
  return t.id
}
/** A row no start makes (birth refuses a Work chat's start outside its job, scope.ts `scopeAtBirth`): a done thread
 *  somewhere else whose starter is written onto it afterwards, for the walls that must hold whatever a row says. */
async function stray(starter: string, at: Record<string, unknown>): Promise<string> {
  const t = await registry.startWith({ threadType: 'research', ...at } as never, 'look into it')
  await settle()
  finish(t.id)
  await settle()
  store.updateSession(t.id, { startedBy: starter })
  return t.id
}
const master = (id: string): string | null => get(id).masterId ?? null

describe('a Work chat pins itself', () => {
  it('in a job with no project: its first app_start_thread pins it, the thread is in its batch, and it hears where a Work master\'s tools are and no code tool', async () => {
    const { job, chat } = await world()
    expect(get(chat)).toMatchObject({ scope: 'work', projectId: null, workspaceId: job.id })
    expect(chatPinsItself(get(chat))).toBe(true)
    const child = await started(chat)
    expect(registry.isMaster(chat)).toBe(true)
    expect(child).toMatchObject({ scope: 'work', workspaceId: job.id, masterId: chat, startedBy: chat })
    // Into the live turn, never a message of its own.
    expect(sends.get(chat)).toHaveLength(1)
    const heard = whispers.get(chat)?.at(-1) ?? ''
    expect(heard).toContain('<master-pinned>')
    expect(heard).toContain(masterToolsDeferred(batchToolsFor({ master: false, fenced: true, mayPin: true })))
    expect(heard).toContain('mcp__app__batch_rules')
    for (const name of ['batch_gate', 'deploy_watch', 'move_thread', 'merge_branch']) expect(heard).not.toContain(`mcp__app__${name}`)
  })

  it('the pin leaves its fence as it was born: Work scope, a Work master\'s tools, the land step alone, and every code step refused', async () => {
    const { chat } = await world()
    const before = { ...get(chat) }
    await started(chat)
    const now = get(chat)
    expect(now).toMatchObject({ scope: 'work', workspaceId: before.workspaceId, projectId: null, cwd: before.cwd, permission: before.permission })
    expect(now.linkFrom ?? null).toBe(before.linkFrom ?? null)
    expect(sessionScopeOf(now)).toBe('work')
    const tools = toolNames(now)
    expect(tools).toEqual(expect.arrayContaining(['batch_rules', 'adopt_thread', 'archive_threads', 'app_start_thread']))
    for (const name of ['batch_gate', 'deploy_watch', 'move_thread', 'merge_branch']) expect(tools).not.toContain(name)
    // Its end is the land step alone, which runs in no checkout: no step of a repo is added by the pin, or by its own word.
    expect(batches.get(chat).steps.map((s) => s.id)).toEqual(['land'])
    expect(batches.rulesTool(now)).toMatch(/^Rules: land as they finish · then notify\./)
    expect(batches.rulesTool(now, { steps: [{ id: 'land', name: 'Land', kind: 'land' }, { id: 'gate', name: 'Gate', kind: 'gate' }] })).toMatch(/^refused: a Work master's batch has the land step alone/)
    expect(batches.rulesTool(now, { steps: [{ id: 'deploy', name: 'Deploy', kind: 'shell', run: 'bun run deploy' }] })).toMatch(/"deploy" is a shell step/)
    expect(batches.rulesTool(now, { land: 'all-at-once' })).toMatch(/^refused: a Work master's batch lands as they finish/)
    await expect(batches.gate(now)).resolves.toMatch(/^refused: batch_gate is not offered/)
    // The host's check on a bridge call says the same for a Codex or Muse Work chat.
    for (const method of ['app.batchGate', 'app.deployWatch', 'app.moveThread', 'app.mergeBranch']) expect(workBridgeRefusal(method, { sessionId: chat }, (id) => registry.get(id)), method).toMatch(/^refused: /)
    expect(workBridgeRefusal('app.batchRules', { sessionId: chat }, (id) => registry.get(id))).toBeNull()
  })

  it('a Work chat that has not pinned is listed the batch tools and each one refuses: the list is no grant', async () => {
    const { chat } = await world()
    expect(registry.isMaster(chat)).toBe(false)
    expect(workBridgeRefusal('app.batchRules', { sessionId: chat }, (id) => registry.get(id))).toBe("refused: app.batchRules is not a Work thread's tool")
    expect(batches.rulesTool(get(chat))).toMatch(/^refused: /)
    await expect(batches.adoptTool(get(chat), { threadId: 'x' })).resolves.toMatch(/^refused: /)
    await expect(batches.archiveTool(get(chat), { which: 'done' })).resolves.toMatch(/^refused: /)
    // What a chat that may pin is listed: a Work master's tools, never the code batch's.
    const listed = batchToolsFor({ master: false, fenced: true, mayPin: true })
    expect(listed).toEqual(batchToolsFor({ master: true, fenced: true, mayPin: false }))
    for (const name of ['batch_gate', 'deploy_watch']) expect(listed).not.toContain(name)
  })

  it('a Work Chat, in no job: it pins the same way and its thread is a Work Chat of its batch', async () => {
    const chat = await registry.create({ scope: 'work', threadType: 'chat' })
    await registry.send(chat.id, 'look into these')
    await settle()
    expect(get(chat.id)).toMatchObject({ scope: 'work', workspaceId: null, projectId: null })
    const child = await started(chat.id)
    expect(registry.isMaster(chat.id)).toBe(true)
    expect(child).toMatchObject({ scope: 'work', workspaceId: null, projectId: null, masterId: chat.id, startedBy: chat.id })
    expect(toolNames(get(chat.id))).not.toContain('batch_gate')
    expect(batches.get(chat.id).steps.map((s) => s.id)).toEqual(['land'])
  })

  it('Remove as master stays his: a Work chat he unpinned does not pin itself again, and its next thread has no master', async () => {
    const { chat } = await world()
    await started(chat)
    registry.setMaster(chat, false)
    expect(store.getSetting(`master-declined:${chat}`)).toBe('1')
    const later = await started(chat)
    expect(registry.isMaster(chat)).toBe(false)
    expect(registry.selfPin(chat)).toBe(null)
    expect(later).toMatchObject({ startedBy: chat })
    expect(master(later.id)).toBe(null)
  })

  it('a start that is refused leaves a Work chat a chat, and brings in nothing it started before', async () => {
    const { chat } = await world()
    const old = await earlier(chat)
    const refuse = vi.spyOn(registry, 'startWith').mockRejectedValueOnce(new Error('the first message was refused'))
    await expect(startFrom(chat)).rejects.toThrow(/refused/)
    refuse.mockRestore()
    await settle()
    expect(registry.isMaster(chat)).toBe(false)
    expect(whispers.get(chat) ?? []).toEqual([])
    expect(master(old)).toBe(null)
    expect(registry.batchChildren(chat)).toEqual([])
  })

  it('a start across a link pins nothing: the Work chat stays a chat and the code thread has no master', async () => {
    const { code, project, chat } = await world()
    const across = await started(chat, { threadType: 'implementation', workspaceId: code.id, projectId: project.id })
    expect(marked(across)).toBe(true)
    expect(registry.isMaster(chat)).toBe(false)
    expect(master(across.id)).toBe(null)
  })

  it('a marked code chat never pins itself: what it starts has no master', async () => {
    const { code, project, chat } = await world()
    const across = await started(chat, { threadType: 'chat', workspaceId: code.id, projectId: project.id })
    expect(marked(across)).toBe(true)
    expect(chatPinsItself(across)).toBe(false)
    expect(registry.selfPin(across.id)).toBe(null)
    const child = await started(across.id, { threadType: 'implementation' })
    expect(registry.isMaster(across.id)).toBe(false)
    expect(master(child.id)).toBe(null)
  })
})

describe('a new Work master takes in the threads it started', () => {
  it('his Make master: the done threads it started join, no end runs, and nothing is sent to it', async () => {
    const { chat } = await world()
    const a = await earlier(chat)
    const b = await earlier(chat)
    await rest(chat)
    const said = sends.get(chat)?.length ?? 0
    registry.setMaster(chat, true)
    await settle(80)
    expect([master(a), master(b)]).toEqual([chat, chat])
    expect(registry.batchChildren(chat).map((s) => s.id).sort()).toEqual([a, b].sort())
    // Work done before the pin is no batch's end: the batch is closed, the master idle and not told.
    expect(batches.open(chat)).toBe(false)
    expect(get(chat).status).toBe('idle')
    expect(sends.get(chat)?.length ?? 0).toBe(said)
    expect(whispers.get(chat) ?? []).toEqual([])
    expect(batches.get(chat).blocked ?? null).toBe(null)
    for (const s of batches.get(chat).steps) expect(s.status, s.id).not.toBe('running')
  })

  it('its own pin: the threads it started before join once the start went through, beside the new one', async () => {
    const { chat } = await world()
    registry.setMaster(chat, true)
    registry.setMaster(chat, false)
    const old = await started(chat)
    expect(master(old.id)).toBe(null)
    finish(old.id)
    // He pins it again by hand elsewhere in this file; here the mark is cleared so its own start pins it.
    store.setSetting(`master-declined:${chat}`, '')
    const fresh = await started(chat)
    expect(registry.isMaster(chat)).toBe(true)
    expect(master(fresh.id)).toBe(chat)
    expect(master(old.id)).toBe(chat)
  })

  it('never a thread outside its fence, an archived one, one in a batch, a master, a subagent, or one it did not start', async () => {
    const { other, code, project, chat } = await world()
    const mine = await earlier(chat)
    const elsewhere = await stray(chat, { workspaceId: other.id })
    const codeThread = await stray(chat, { threadType: 'implementation', projectId: project.id })
    const across = await started(chat, { threadType: 'implementation', workspaceId: code.id, projectId: project.id })
    finish(across.id)
    const shelved = await earlier(chat)
    await registry.setArchived(shelved, true)
    const otherMaster = await registry.create({ threadType: 'chat', workspaceId: get(chat).workspaceId!, master: true })
    const held = await earlier(chat, { masterId: otherMaster.id })
    const aMaster = await registry.create({ threadType: 'chat', workspaceId: get(chat).workspaceId!, master: true, startedBy: chat })
    const sub = await registry.create({ provider: 'claude', parentId: chat, title: 'Sub' })
    const otherChat = await registry.create({ threadType: 'chat', workspaceId: get(chat).workspaceId! })
    const stranger = await earlier(otherChat.id)
    const noStarter = await registry.startWith({ threadType: 'research', workspaceId: get(chat).workspaceId! }, 'on its own')
    await settle()
    finish(noStarter.id)
    await settle()
    expect(sessionScopeOf(get(codeThread))).toBe('code')
    expect(marked(across)).toBe(true)
    registry.setMaster(chat, true)
    await settle(80)
    expect(master(mine)).toBe(chat)
    expect({ elsewhere: master(elsewhere), codeThread: master(codeThread), across: master(across.id), shelved: master(shelved), aMaster: master(aMaster.id), sub: master(sub.id), stranger: master(stranger), noStarter: master(noStarter.id) }).toEqual({
      elsewhere: null,
      codeThread: null,
      across: null,
      shelved: null,
      aMaster: null,
      sub: null,
      stranger: null,
      noStarter: null
    })
    // One another master holds stays that master's.
    expect(master(held)).toBe(otherMaster.id)
    expect(registry.batchChildren(chat).map((s) => s.id)).toEqual([mine])
  })

  it('a thread that failed, was stopped or never finished a turn stays out: the pin wakes the master about none of them', async () => {
    const { chat } = await world()
    const done = await earlier(chat)
    const failed = await earlier(chat, {}, true)
    emit(failed, { type: 'error', message: 'stream ended: overloaded' })
    emit(failed, { type: 'status', status: 'idle' })
    const stopped = await earlier(chat, {}, true)
    await registry.stopRun(stopped, { person: true })
    emit(stopped, { type: 'status', status: 'idle' })
    const cut = await earlier(chat, {}, true)
    emit(cut, { type: 'status', status: 'idle' })
    await rest(chat)
    const said = sends.get(chat)?.length ?? 0
    registry.setMaster(chat, true)
    await settle(80)
    expect(master(done)).toBe(chat)
    expect({ failed: master(failed), stopped: master(stopped), cut: master(cut) }).toEqual({ failed: null, stopped: null, cut: null })
    expect(batches.get(chat).blocked ?? null).toBe(null)
    expect(sends.get(chat)?.length ?? 0).toBe(said)
    expect(get(chat).status).toBe('idle')
  })

  it('a thread still at work joins, and the batch ends on it as on any thread of a batch', async () => {
    const { chat } = await world()
    const done = await earlier(chat)
    const busy = await earlier(chat, {}, true)
    await rest(chat)
    registry.setMaster(chat, true)
    await settle(80)
    expect([master(done), master(busy)]).toEqual([chat, chat])
    expect(batches.open(chat)).toBe(true)
    const said = sends.get(chat)?.length ?? 0
    finish(busy)
    await settle(120)
    // Its settle reaches the master like any batch thread's.
    expect((sends.get(chat) ?? []).slice(said).some((t) => t.includes('<subagent-report>') || t.includes('<batch-report>'))).toBe(true)
  })

  it('a code master takes none: its end lands and gates branches, which old threads never asked for', async () => {
    const { project } = await world()
    const chat = await registry.startWith({ threadType: 'chat', projectId: project.id }, 'mind the code')
    await settle()
    const old = await registry.startWith({ threadType: 'implementation', projectId: project.id, startedBy: chat.id }, 'fix it')
    await settle()
    finish(old.id)
    finish(chat.id)
    await settle()
    expect(master(old.id)).toBe(null)
    registry.setMaster(chat.id, true)
    await settle(80)
    expect(master(old.id)).toBe(null)
    // The engine's own door says the same, whoever calls it.
    expect(batches.joinEarlier(chat.id, [old.id])).toEqual([])
    expect(master(old.id)).toBe(null)
  })

  it("the engine's door checks again: no join into a chat that is no master, and none across a fence whatever ids it is handed", async () => {
    const { other, project, chat } = await world()
    const mine = await earlier(chat)
    const elsewhere = await stray(chat, { workspaceId: other.id })
    const codeThread = await stray(chat, { threadType: 'implementation', projectId: project.id })
    const shelved = await earlier(chat)
    await registry.setArchived(shelved, true)
    const otherMaster = await registry.create({ threadType: 'chat', workspaceId: get(chat).workspaceId!, master: true })
    const held = await earlier(chat, { masterId: otherMaster.id })
    const aMaster = await registry.create({ threadType: 'chat', workspaceId: get(chat).workspaceId!, master: true })
    const sub = await registry.create({ provider: 'claude', parentId: chat, title: 'Sub' })
    expect(batches.joinEarlier(chat, [mine])).toEqual([])
    expect(master(mine)).toBe(null)
    // Pinned with nothing to bring: the starter is cleared so the pin's own pick finds none, then the door is handed every id.
    for (const id of [mine, elsewhere, codeThread, shelved, held]) store.updateSession(id, { startedBy: null })
    registry.setMaster(chat, true)
    await settle()
    expect(registry.batchChildren(chat)).toEqual([])
    expect(batches.joinEarlier(chat, [elsewhere, codeThread, chat, 'nope'])).toEqual([])
    expect([master(elsewhere), master(codeThread)]).toEqual([null, null])
    // Its own job's rows the pick leaves out stay out at the door too: archived, in another batch, a master, a subagent.
    expect(batches.joinEarlier(chat, [shelved, held, aMaster.id, sub.id])).toEqual([])
    expect([master(shelved), master(held), master(aMaster.id), master(sub.id)]).toEqual([null, otherMaster.id, null, null])
    // Nor into a master that sits in another's batch.
    store.updateSession(chat, { masterId: otherMaster.id })
    expect(batches.joinEarlier(chat, [mine])).toEqual([])
    store.updateSession(chat, { masterId: null })
    expect(batches.joinEarlier(chat, [mine, mine])).toEqual([mine])
    expect(master(mine)).toBe(chat)
  })
})

describe('earlierStarts, the pick alone', () => {
  const ws = (id: string, sector: string) => ({ id, name: id, path: `/w/${id}`, git: false, createdAt: 1, kind: 'work', sector }) as never
  const facts: ScopeFacts = { workspaces: () => [ws('purdue', 'purdue'), ws('cosmic', 'cosmic')], project: () => null, session: (id) => rows.find((s) => s.id === id) ?? null }
  const row = (id: string, over: Partial<SessionMeta> = {}): SessionMeta =>
    ({ id, parentId: null, projectId: null, workspaceId: 'purdue', threadType: 'research', scope: 'work', startedBy: 'm', masterId: null, isMaster: false, archived: false, ...over }) as SessionMeta
  const m = row('m', { threadType: 'chat', startedBy: null, isMaster: true })
  const rows: SessionMeta[] = [
    m,
    row('mine'),
    row('other-job', { workspaceId: 'cosmic' }),
    row('code', { scope: undefined, workspaceId: null }),
    row('archived', { archived: true }),
    row('held', { masterId: 'x' }),
    row('a-master', { isMaster: true }),
    row('sub', { parentId: 'm' }),
    row('not-mine', { startedBy: 'x' }),
    row('no-starter', { startedBy: null })
  ]
  const picked = (master: SessionMeta): string[] => earlierStarts(facts, master, rows).map((s) => s.id)

  it('a Work master picks the live root Work threads of its own job that it started and nobody holds', () => {
    expect(picked(m)).toEqual(['mine'])
  })
  it("none for a chat that is no master, a subagent, a master in another's batch, an archived master, or a code master", () => {
    expect(picked({ ...m, isMaster: false })).toEqual([])
    expect(picked({ ...m, masterId: 'x' })).toEqual([])
    expect(picked({ ...m, parentId: 'p' })).toEqual([])
    expect(picked({ ...m, archived: true })).toEqual([])
    expect(picked({ ...m, scope: undefined })).toEqual([])
  })
})
